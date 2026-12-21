import json
from datetime import date
from pathlib import Path
from typing import Self
from urllib.error import HTTPError

import duckdb
import pytest
from open_fmcg_forecast.ingest import (
    IDN_FINANCIAL_SOURCE,
    PIHPS_SPECS,
    RateLimitedFetcher,
    TrendSpec,
    _parse_price,
    extract_jsonld_price,
    extract_pihps_temp_id,
    extract_product_price,
    ingest_csv,
    ingest_financials,
    ingest_pihps,
    ingest_sku,
    ingest_trends,
    ingest_yahoo,
    load_watchlist,
    main,
    parse_csv_points,
    parse_idn_financials,
    parse_pihps_chart,
    parse_pihps_grid,
    parse_pihps_ref,
    parse_trends_timeline,
    parse_yahoo_chart,
)
from open_fmcg_forecast.seed import init_database, run_seed


class FakeResponse:
    def __init__(self, payload: bytes) -> None:
        self.payload = payload

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *args: object) -> bool:
        return False

    def read(self) -> bytes:
        return self.payload


def test_rate_limited_fetcher_spaces_hosts_and_retries() -> None:
    clock = {"now": 0.0}
    sleeps: list[float] = []
    calls: list[str] = []

    def sleep(seconds: float) -> None:
        sleeps.append(seconds)
        clock["now"] += seconds

    def open_url(request, timeout: float = 0.0, context=None) -> FakeResponse:
        calls.append(request.full_url)
        if len(calls) == 1:
            raise HTTPError(request.full_url, 429, "slow down", {}, None)
        return FakeResponse(b"ok")

    fetcher = RateLimitedFetcher(
        min_interval=1.0,
        retries=2,
        sleep=sleep,
        monotonic=lambda: clock["now"],
        open_url=open_url,
    )
    assert fetcher.fetch("https://example.com/a") == b"ok"
    assert sleeps == [1.5]
    assert fetcher.fetch("https://example.com/b") == b"ok"
    assert sleeps == [1.5, 1.0]
    assert fetcher.fetch("https://example.com/c") == b"ok"
    assert sleeps == [1.5, 1.0, 1.0]
    assert fetcher.fetch("https://other.example/d") == b"ok"
    assert sleeps == [1.5, 1.0, 1.0]
    assert calls[0] == "https://example.com/a"


def test_rate_limited_fetcher_raises_after_retries() -> None:
    def open_url(request, timeout: float = 0.0, context=None) -> FakeResponse:
        raise HTTPError(request.full_url, 503, "unavailable", {}, None)

    fetcher = RateLimitedFetcher(
        retries=1,
        sleep=lambda _: None,
        open_url=open_url,
    )
    with pytest.raises(RuntimeError, match="HTTP 503"):
        fetcher.fetch("https://example.com/x")
    with pytest.raises(ValueError, match="invalid URL"):
        fetcher.fetch("ftp://example.com/x")


def _yahoo_payload(closes: list[float | None]) -> bytes:
    timestamps = [1704067200, 1704153600, 1704240000][: len(closes)]
    return json.dumps(
        {
            "chart": {
                "result": [
                    {
                        "timestamp": timestamps,
                        "indicators": {"quote": [{"close": closes}]},
                    }
                ],
                "error": None,
            }
        }
    ).encode()


def test_parse_yahoo_chart_filters_invalid_closes() -> None:
    points = parse_yahoo_chart(_yahoo_payload([100.0, None, 102.5]), "TEST")
    assert points == [
        (date(2024, 1, 1), 100.0),
        (date(2024, 1, 3), 102.5),
    ]
    with pytest.raises(ValueError, match="Invalid Yahoo"):
        parse_yahoo_chart(b'{"chart": {}}', "TEST")
    with pytest.raises(ValueError, match="returned no close data"):
        parse_yahoo_chart(_yahoo_payload([None, None, None]), "TEST")


class FakeFetcher:
    def __init__(self, payloads: dict[str, bytes]) -> None:
        self.payloads = payloads

    def fetch(self, url: str) -> bytes:
        for fragment, payload in self.payloads.items():
            if fragment in url:
                return payload
        raise RuntimeError(f"no fixture for {url}")


def test_ingest_yahoo_upserts_and_fails_before_writing(tmp_path: Path) -> None:
    db_path = tmp_path / "open-fmcg.duckdb"
    fetcher = FakeFetcher({"IDR%3DX": _yahoo_payload([15000.0, 15100.0, 15200.0])})
    summary = ingest_yahoo(db_path, symbols=["IDR=X"], fetcher=fetcher)
    assert summary["series"] == 1
    assert summary["observations"] == 3

    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        meta = conn.execute(
            "SELECT source, updated_at, frequency FROM series WHERE id = 'a:global:usd-idr'"
        ).fetchone()
        assert meta[0] == "Yahoo Finance (IDR=X)"
        assert meta[1].endswith("Z")
        assert meta[2] == "daily"
        assert conn.execute("SELECT COUNT(*) FROM observations").fetchone()[0] == 3
    finally:
        conn.close()

    updated = FakeFetcher({"IDR%3DX": _yahoo_payload([16000.0, 15100.0, 15300.0])})
    ingest_yahoo(db_path, symbols=["IDR=X"], fetcher=updated)
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        values = conn.execute(
            "SELECT ts, value FROM observations ORDER BY ts"
        ).fetchall()
        assert values == [
            (date(2024, 1, 1), 16000.0),
            (date(2024, 1, 2), 15100.0),
            (date(2024, 1, 3), 15300.0),
        ]
    finally:
        conn.close()

    fresh = tmp_path / "fresh.duckdb"
    with pytest.raises(RuntimeError, match="no fixture"):
        ingest_yahoo(fresh, symbols=["IDR=X"], fetcher=FakeFetcher({}))
    assert not fresh.exists()
    with pytest.raises(ValueError, match="Unknown Yahoo"):
        ingest_yahoo(db_path, symbols=["NOPE"], fetcher=fetcher)


def test_parse_csv_points_validates_frequency_and_values(tmp_path: Path) -> None:
    assert parse_csv_points("ts,value\n2026-01-03,12.5\n2026-01-01,10\n", "daily") == [
        (date(2026, 1, 1), 10.0),
        (date(2026, 1, 3), 12.5),
    ]
    assert parse_csv_points("ts,value\n2026-03-01,2.4\n", "monthly") == [
        (date(2026, 3, 1), 2.4)
    ]
    with pytest.raises(ValueError, match="day 1"):
        parse_csv_points("ts,value\n2026-03-31,2.4\n", "monthly")
    with pytest.raises(ValueError, match="start a quarter"):
        parse_csv_points("ts,value\n2026-02-01,1\n", "quarterly")
    with pytest.raises(ValueError, match="duplicate"):
        parse_csv_points("ts,value\n2026-01-01,1\n2026-01-01,2\n", "daily")
    with pytest.raises(ValueError, match="non-finite"):
        parse_csv_points("ts,value\n2026-01-01,nan\n", "daily")
    with pytest.raises(ValueError, match="contain ts and value"):
        parse_csv_points("date,value\n2026-01-01,1\n", "daily")

    csv_path = tmp_path / "macro.csv"
    csv_path.write_text("ts,value\n2026-01-01,2.1\n2026-02-01,2.3\n", encoding="utf-8")
    db_path = tmp_path / "open-fmcg.duckdb"
    summary = ingest_csv(
        db_path,
        csv_path,
        series_id="a:makro:inflasi-ihk",
        lens="A",
        frequency="monthly",
        title="Inflasi IHK (YoY)",
        unit="%",
        source="BPS",
        category="makro",
    )
    assert summary["observations"] == 2
    csv_path.write_text("ts,value\n2026-01-01,2.5\n2026-02-01,2.3\n", encoding="utf-8")
    ingest_csv(
        db_path,
        csv_path,
        series_id="a:makro:inflasi-ihk",
        lens="A",
        frequency="monthly",
        title="Inflasi IHK (YoY)",
        unit="%",
        source="BPS",
        category="makro",
    )
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        assert conn.execute(
            "SELECT value FROM observations WHERE ts = DATE '2026-01-01'"
        ).fetchone() == (2.5,)
        assert conn.execute("SELECT source FROM series").fetchone() == ("BPS",)
    finally:
        conn.close()


def test_price_and_jsonld_extraction() -> None:
    assert _parse_price("Rp 3.500,00") == 3500.0
    assert _parse_price("15,900.50") == 15900.5
    assert _parse_price("3500") == 3500.0
    assert _parse_price("Rp 1.500") == 1500.0
    with pytest.raises(ValueError):
        _parse_price("-5")
    with pytest.raises(TypeError):
        _parse_price(True)

    html = """
    <html><head><script type="application/ld+json">
    {"@context":"https://schema.org","@graph":[
      {"@type":"BreadcrumbList"},
      {"@type":"Product","name":"Indomie","offers":{"@type":"Offer","priceCurrency":"IDR","price":"3.500,00"}}
    ]}
    </script></head><body></body></html>
    """
    assert extract_jsonld_price(html) == 3500.0

    usd_html = html.replace('"IDR"', '"USD"')
    with pytest.raises(ValueError, match="Unsupported currency"):
        extract_jsonld_price(usd_html)
    with pytest.raises(ValueError, match="not found"):
        extract_jsonld_price("<html><body>no price</body></html>")


def test_product_price_falls_back_to_meta_tags() -> None:
    meta_html = """
    <html><head>
      <meta property="product:price:amount" content="76100"/>
      <meta property="product:price:currency" content="Rp"/>
    </head></html>
    """
    assert extract_product_price(meta_html) == (76100.0, "Meta produk")

    og_html = """
    <meta content="15.900" property="og:price:amount">
    <meta content="IDR" property="og:price:currency">
    """
    assert extract_product_price(og_html) == (15900.0, "Meta produk")

    jsonld_html = """
    <meta property="product:price:amount" content="1"/>
    <script type="application/ld+json">
    {"@type":"Product","offers":{"priceCurrency":"IDR","price":3500}}
    </script>
    """
    assert extract_product_price(jsonld_html) == (3500.0, "JSON-LD harga")

    usd_html = meta_html.replace('"Rp"', '"USD"')
    with pytest.raises(ValueError, match="Unsupported currency"):
        extract_product_price(usd_html)
    with pytest.raises(ValueError, match="not found"):
        extract_product_price("<html><body>no price</body></html>")


def test_watchlist_and_sku_ingest_partial_success(tmp_path: Path) -> None:
    good_html = """
    <script type="application/ld+json">
    {"@type":"Product","offers":[{"@type":"Offer","priceCurrency":"IDR","price":3500}]}
    </script>
    """
    watchlist = tmp_path / "watchlist.json"
    watchlist.write_text(
        json.dumps(
            [
                {
                    "series_id": "c:sku:indomie-goreng-85g",
                    "title": "Indomie Goreng 85g",
                    "unit": "IDR/pcs",
                    "url": "https://shop.example/indomie",
                },
                {
                    "series_id": "c:sku:aqua-600ml",
                    "title": "Aqua 600ml",
                    "unit": "IDR/botol",
                    "url": "https://shop.example/aqua",
                },
            ]
        ),
        encoding="utf-8",
    )
    assert len(load_watchlist(watchlist)) == 2

    fetcher = FakeFetcher(
        {
            "indomie": good_html.encode(),
            "aqua": b"<html>blocked</html>",
        }
    )
    db_path = tmp_path / "open-fmcg.duckdb"
    summary = ingest_sku(
        db_path,
        watchlist,
        fetcher=fetcher,
        as_of=date(2026, 12, 19),
    )
    assert summary["series"] == 1
    assert summary["failed"] == 1
    assert summary["errors"][0]["series_id"] == "c:sku:aqua-600ml"
    assert summary["prices"] == [
        {"series_id": "c:sku:indomie-goreng-85g", "price": 3500.0}
    ]

    assert (
        ingest_sku(db_path, watchlist, fetcher=fetcher, as_of=date(2026, 12, 20))[
            "series"
        ]
        == 1
    )
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        rows = conn.execute(
            "SELECT ts, value FROM observations WHERE series_id = 'c:sku:indomie-goreng-85g' ORDER BY ts"
        ).fetchall()
        assert rows == [(date(2026, 12, 19), 3500.0), (date(2026, 12, 20), 3500.0)]
        meta = conn.execute(
            "SELECT lens, frequency, source FROM series WHERE id = 'c:sku:indomie-goreng-85g'"
        ).fetchone()
        assert meta[0] == "C"
        assert meta[1] == "daily"
        assert meta[2] == "JSON-LD harga | shop.example"
    finally:
        conn.close()

    duplicate = tmp_path / "duplicate.json"
    duplicate.write_text(
        json.dumps(
            [
                {
                    "series_id": "c:sku:x",
                    "title": "X",
                    "unit": "IDR/pcs",
                    "url": "https://shop.example/x",
                },
                {
                    "series_id": "c:sku:x",
                    "title": "X2",
                    "unit": "IDR/pcs",
                    "url": "https://shop.example/x2",
                },
            ]
        ),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="duplicate"):
        load_watchlist(duplicate)

    bad_url = tmp_path / "bad.json"
    bad_url.write_text(
        json.dumps(
            [
                {
                    "series_id": "c:sku:x",
                    "title": "X",
                    "unit": "IDR/pcs",
                    "url": "ftp://shop.example/x",
                }
            ]
        ),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="invalid watchlist URL"):
        load_watchlist(bad_url)


def test_ingest_sku_uses_meta_price_and_reports_error_tokens(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OPEN_FMCG_ERROR_PROTOCOL", "1")
    watchlist = tmp_path / "watchlist.json"
    watchlist.write_text(
        json.dumps(
            [
                {
                    "series_id": "c:sku:meta",
                    "title": "Meta SKU",
                    "unit": "IDR/pcs",
                    "url": "https://shop.example/meta",
                    "category": "makanan & minuman",
                },
                {
                    "series_id": "c:sku:blocked",
                    "title": "Blocked SKU",
                    "unit": "IDR/pcs",
                    "url": "https://shop.example/blocked",
                    "category": "makanan & minuman",
                },
            ]
        ),
        encoding="utf-8",
    )
    meta_html = b"""
    <meta property="product:price:amount" content="76100"/>
    <meta property="product:price:currency" content="Rp"/>
    """
    fetcher = FakeFetcher(
        {"meta": meta_html, "blocked": b"<html><body>no price</body></html>"}
    )
    db_path = tmp_path / "open-fmcg.duckdb"
    summary = ingest_sku(db_path, watchlist, fetcher=fetcher, as_of=date(2026, 12, 20))
    assert summary["series"] == 1
    assert summary["failed"] == 1
    assert summary["errors"][0]["series_id"] == "c:sku:blocked"
    raw_error = str(summary["errors"][0]["error"])
    assert raw_error.startswith("openfmcg-error-v1:")
    assert '"code":"sku.priceNotFound"' in raw_error
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        assert conn.execute(
            "SELECT source FROM series WHERE id = 'c:sku:meta'"
        ).fetchone() == ("Meta produk | shop.example",)
    finally:
        conn.close()


def test_ingest_cli_exit_codes(tmp_path: Path, capsys) -> None:
    csv_path = tmp_path / "data.csv"
    csv_path.write_text("ts,value\n2026-01-01,10\n", encoding="utf-8")
    db_path = tmp_path / "open-fmcg.duckdb"
    code = main(
        [
            "csv",
            "--db",
            str(db_path),
            "--file",
            str(csv_path),
            "--series-id",
            "a:test:series",
            "--lens",
            "A",
            "--frequency",
            "daily",
            "--title",
            "Test",
            "--unit",
            "IDR/kg",
        ]
    )
    assert code == 0
    assert json.loads(capsys.readouterr().out)["observations"] == 1

    code = main(
        [
            "csv",
            "--db",
            str(db_path),
            "--file",
            str(tmp_path / "missing.csv"),
            "--series-id",
            "a:test:series",
            "--lens",
            "A",
            "--frequency",
            "daily",
            "--title",
            "Test",
            "--unit",
            "IDR/kg",
        ]
    )
    assert code == 1
    assert "ingest failed" in capsys.readouterr().err


def test_parse_price_handles_large_indonesian_amounts() -> None:
    assert _parse_price("Rp 1.250.000") == 1_250_000.0
    assert _parse_price("1.250.000,50") == 1_250_000.5
    assert _parse_price("Rp 15.900") == 15_900.0
    assert _parse_price("1234.567") == 1234.567


def test_parse_yahoo_chart_prefers_adjusted_close() -> None:
    payload = json.dumps(
        {
            "chart": {
                "result": [
                    {
                        "timestamp": [1704067200, 1704153600, 1704240000],
                        "indicators": {
                            "quote": [{"close": [100.0, 100.0, 100.0]}],
                            "adjclose": [{"adjclose": [50.0, 101.0, None]}],
                        },
                    }
                ],
                "error": None,
            }
        }
    ).encode()
    assert parse_yahoo_chart(payload, "TEST") == [
        (date(2024, 1, 1), 50.0),
        (date(2024, 1, 2), 101.0),
    ]


def test_ingest_yahoo_deduplicates_symbols(tmp_path: Path) -> None:
    class CountingFetcher:
        def __init__(self) -> None:
            self.calls = 0

        def fetch(self, url: str) -> bytes:
            self.calls += 1
            return _yahoo_payload([15000.0, 15100.0, 15200.0])

    db_path = tmp_path / "dedupe.duckdb"
    fetcher = CountingFetcher()
    summary = ingest_yahoo(db_path, symbols=["IDR=X", "IDR=X"], fetcher=fetcher)
    assert fetcher.calls == 1
    assert summary["series"] == 1
    assert summary["observations"] == 3
    assert len(summary["details"]) == 1


def test_ingest_replaces_sample_series_and_invalidates_forecasts(
    tmp_path: Path,
) -> None:
    db_path = tmp_path / "open-fmcg.duckdb"
    run_seed(db_path, as_of=date(2026, 12, 19))
    conn = duckdb.connect(str(db_path))
    conn.execute(
        "INSERT INTO forecasts VALUES ('a:global:usd-idr', DATE '2026-12-20', 1, "
        "1,2,3,4,5,6,7,8,9, 'old-model', '2026-12-19T00:00:00Z')"
    )
    conn.close()

    csv_path = tmp_path / "usd.csv"
    csv_path.write_text(
        "ts,value\n2026-12-18,16000\n2026-12-19,16100\n", encoding="utf-8"
    )
    summary = ingest_csv(
        db_path,
        csv_path,
        series_id="a:global:usd-idr",
        lens="A",
        frequency="daily",
        title="Kurs USD/IDR (JISDOR)",
        unit="IDR/USD",
        source="BI JISDOR",
        category="komoditas global & kurs",
    )
    assert summary["observations"] == 2
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        rows = conn.execute(
            "SELECT ts, value FROM observations WHERE series_id = 'a:global:usd-idr' ORDER BY ts"
        ).fetchall()
        assert rows == [(date(2026, 12, 18), 16000.0), (date(2026, 12, 19), 16100.0)]
        source = conn.execute(
            "SELECT source FROM series WHERE id = 'a:global:usd-idr'"
        ).fetchone()
        assert source == ("BI JISDOR",)
        forecasts = conn.execute(
            "SELECT COUNT(*) FROM forecasts WHERE series_id = 'a:global:usd-idr'"
        ).fetchone()[0]
        assert forecasts == 0
        other_samples = conn.execute(
            "SELECT COUNT(*) FROM observations WHERE series_id = 'a:pangan:beras-medium'"
        ).fetchone()[0]
        assert other_samples > 3000
    finally:
        conn.close()


def test_ingest_rejects_prefix_mismatch_metadata_and_future_dates(
    tmp_path: Path,
) -> None:
    db_path = tmp_path / "open-fmcg.duckdb"
    run_seed(db_path, as_of=date(2026, 12, 19))
    csv_path = tmp_path / "data.csv"
    csv_path.write_text("ts,value\n2026-12-19,10\n", encoding="utf-8")

    common = {
        "db_path": db_path,
        "csv_path": csv_path,
        "series_id": "a:test:series",
        "lens": "A",
        "frequency": "daily",
        "title": "Test",
        "unit": "IDR/kg",
        "source": "Test source",
        "category": "",
    }
    with pytest.raises(ValueError, match="must start with"):
        ingest_csv(**{**common, "lens": "B"})
    with pytest.raises(ValueError, match="too long"):
        ingest_csv(**{**common, "title": "x" * 201})
    with pytest.raises(ValueError, match="must not be empty"):
        ingest_csv(**{**common, "unit": ""})
    with pytest.raises(ValueError, match="already exists"):
        ingest_csv(
            **{
                **common,
                "series_id": "a:makro:inflasi-ihk",
                "frequency": "daily",
                "title": "Hijack",
            }
        )

    future_csv = tmp_path / "future.csv"
    future_csv.write_text("ts,value\n2099-01-01,10\n", encoding="utf-8")
    with pytest.raises(ValueError, match="future"):
        ingest_csv(**{**common, "csv_path": future_csv})


def test_watchlist_rejects_cross_lens_ids_and_reports_type_errors(
    tmp_path: Path,
) -> None:
    hijack = tmp_path / "hijack.json"
    hijack.write_text(
        json.dumps(
            [
                {
                    "series_id": "a:makro:inflasi-ihk",
                    "title": "Hijack",
                    "unit": "IDR/pcs",
                    "url": "https://shop.example/x",
                }
            ]
        ),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="c:sku:"):
        load_watchlist(hijack)

    good_html = (
        '<script type="application/ld+json">'
        '{"@type":"Product","offers":{"price":3500,"priceCurrency":"IDR"}}'
        "</script>"
    )
    bool_html = (
        '<script type="application/ld+json">'
        '{"@type":"Product","offers":{"price":true,"priceCurrency":"IDR"}}'
        "</script>"
    )
    watchlist = tmp_path / "watchlist.json"
    watchlist.write_text(
        json.dumps(
            [
                {
                    "series_id": "c:sku:good",
                    "title": "Good",
                    "unit": "IDR/pcs",
                    "url": "https://shop.example/good",
                },
                {
                    "series_id": "c:sku:bool",
                    "title": "Bool",
                    "unit": "IDR/pcs",
                    "url": "https://shop.example/bool",
                },
            ]
        ),
        encoding="utf-8",
    )
    db_path = tmp_path / "open-fmcg.duckdb"
    summary = ingest_sku(
        db_path,
        watchlist,
        fetcher=FakeFetcher({"good": good_html.encode(), "bool": bool_html.encode()}),
        as_of=date(2026, 12, 19),
    )
    assert summary["series"] == 1
    assert summary["failed"] == 1
    assert summary["errors"][0]["series_id"] == "c:sku:bool"


def test_ingest_write_is_atomic_on_fresh_database(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import open_fmcg_forecast.ingest as ingest_module

    db_path = tmp_path / "fresh.duckdb"

    def failing_upsert(*args, **kwargs):
        raise RuntimeError("boom")

    monkeypatch.setattr(ingest_module, "_upsert_points", failing_upsert)
    meta = {
        "id": "a:test:series",
        "lens": "A",
        "frequency": "daily",
        "title": "Test",
        "unit": "IDR/kg",
        "source": "Test",
        "category": "",
        "updated_at": "2026-12-19T00:00:00Z",
    }
    with pytest.raises(RuntimeError, match="boom"):
        ingest_module._write_series(
            db_path, [(meta, [(date(2026, 12, 19), 1.0)], "Test")], mode="replace"
        )
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        tables = conn.execute(
            "SELECT COUNT(*) FROM information_schema.tables"
        ).fetchone()[0]
        assert tables == 0
    finally:
        conn.close()


def test_extract_and_parse_pihps_payload() -> None:
    html = '<input id="temp_id" name="temp_id" type="hidden" value="abc-123" />'
    assert extract_pihps_temp_id(html) == "abc-123"
    with pytest.raises(ValueError, match="temp_id"):
        extract_pihps_temp_id("<html></html>")
    payload = json.dumps(
        {
            "data": [
                {
                    "date": "2026-12-17T00:00:00",
                    "nominal": 91000.0,
                    "price_type_id": 1,
                },
                {
                    "date": "2026-12-18T00:00:00",
                    "nominal": 93200.0,
                    "price_type_id": 1,
                },
                {
                    "date": "2026-12-18T00:00:00",
                    "nominal": 99999.0,
                    "price_type_id": 2,
                },
                {"date": "2026-12-19T00:00:00", "nominal": None},
            ]
        }
    )
    assert parse_pihps_chart(payload) == [
        (date(2026, 12, 17), 91000.0),
        (date(2026, 12, 18), 93200.0),
    ]


class FakePihpsClient:
    def __init__(self) -> None:
        self.calls: list[str] = []

    def fetch_text(self, url: str, *, referer: str | None = None) -> str:
        self.calls.append(url)
        if "GetRefCommodityAndCategory" in url:
            return json.dumps(
                {
                    "data": [
                        {"id": "cat_7", "name": "Cabai Merah"},
                        {"id": "com_14", "name": "Cabai Merah Keriting "},
                    ]
                }
            )
        if "GetGridDataKomoditas" in url:
            return json.dumps(
                {
                    "data": [
                        {
                            "no": "I",
                            "name": "Semua Provinsi",
                            "level": 0,
                            "17/12/2026": "91,000",
                            "18/12/2026": "93,200",
                            "19/12/2026": "-",
                        }
                    ]
                }
            )
        raise AssertionError(f"unexpected URL: {url}")


def test_parse_pihps_grid_and_ref() -> None:
    refs = parse_pihps_ref(
        json.dumps(
            {
                "data": [
                    {"id": "cat_1", "name": "Beras"},
                    {"id": "com_3", "name": "Beras Kualitas Medium I"},
                ]
            }
        )
    )
    assert refs == {"beras kualitas medium i": "com_3"}
    points = parse_pihps_grid(
        json.dumps(
            {
                "data": [
                    {"no": "II", "name": "Aceh", "level": 1, "17/12/2026": "1"},
                    {
                        "no": "I",
                        "name": "Semua Provinsi",
                        "level": 0,
                        "16/12/2026": "16,500",
                        "17/12/2026": "16,800",
                        "18/12/2026": "-",
                    },
                ]
            }
        )
    )
    assert points == [(date(2026, 12, 16), 16500.0), (date(2026, 12, 17), 16800.0)]


def test_ingest_pihps_replaces_sample_and_records_real_source(
    tmp_path: Path,
) -> None:
    db_path = tmp_path / "pihps.duckdb"
    csv_path = tmp_path / "sample.csv"
    csv_path.write_text("ts,value\n2026-12-17,1000\n2026-12-18,1100\n")
    ingest_csv(
        db_path,
        csv_path,
        series_id="a:pangan:cabai-merah",
        lens="A",
        frequency="daily",
        title="Cabai merah keriting",
        unit="IDR/kg",
        source="PIHPS BI (sample)",
        category="harga pangan",
    )
    client = FakePihpsClient()
    summary = ingest_pihps(
        db_path,
        specs=[PIHPS_SPECS[1]],
        client=client,
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 20),
    )
    assert summary["series"] == 1
    assert summary["failed"] == []
    with duckdb.connect(str(db_path)) as conn:
        row = conn.execute(
            "SELECT source FROM series WHERE id = 'a:pangan:cabai-merah'"
        ).fetchone()
        values = conn.execute(
            "SELECT ts, value FROM observations "
            "WHERE series_id = 'a:pangan:cabai-merah' ORDER BY ts"
        ).fetchall()
    assert row == ("PIHPS BI | Pasar Tradisional",)
    assert [(str(ts), value) for ts, value in values] == [
        ("2026-12-17", 91000.0),
        ("2026-12-18", 93200.0),
    ]


def test_init_database_purges_sample_series(tmp_path: Path) -> None:
    db_path = tmp_path / "init.duckdb"
    run_seed(db_path, as_of=date(2026, 12, 19))
    summary = init_database(db_path, purge_sample=True)
    assert summary["purged_sample_series"] == 32
    with duckdb.connect(str(db_path)) as conn:
        assert conn.execute("SELECT COUNT(*) FROM series").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM observations").fetchone()[0] == 0


class FakeTrendsClient:
    def __init__(self) -> None:
        self.calls: list[str] = []

    def fetch_text(self, url: str) -> str:
        self.calls.append(url)
        if "/api/explore" in url:
            return ")]}'\n" + json.dumps(
                {
                    "widgets": [
                        {
                            "id": "TIMESERIES",
                            "request": {"time": "2016-01-01 2016-03-01"},
                            "token": "trend-token",
                        }
                    ]
                }
            )
        if "/widgetdata/multiline" in url:
            return ")]}'\n" + json.dumps(
                {
                    "default": {
                        "timelineData": [
                            {
                                "time": 1451606400,
                                "value": [50, 20],
                            },
                            {
                                "time": 1454284800,
                                "value": [100, 40],
                            },
                            {
                                "time": 1456790400,
                                "value": [75, 30],
                            },
                        ]
                    }
                }
            )
        raise AssertionError(f"unexpected URL: {url}")


def test_parse_trends_timeline_aggregates_and_scales() -> None:
    payload = ")]}'\n" + json.dumps(
        {
            "default": {
                "timelineData": [
                    {"time": 1451606400, "value": [40]},
                    {"time": 1452211200, "value": [60]},
                    {"time": 1454284800, "value": [100]},
                ]
            }
        }
    )
    result = parse_trends_timeline(payload, ["kopi"])
    assert result["kopi"] == [
        (date(2016, 1, 1), 50.0),
        (date(2016, 2, 1), 100.0),
    ]


def test_ingest_trends_writes_monthly_category_series(tmp_path: Path) -> None:
    db_path = tmp_path / "trends.duckdb"
    specs = [
        TrendSpec("kopi", "makanan & minuman", "masak-rumah"),
        TrendSpec("mi instan", "makanan & minuman", "masak-rumah"),
    ]
    client = FakeTrendsClient()
    summary = ingest_trends(
        db_path,
        specs=specs,
        client=client,
        start_date=date(2016, 1, 1),
        end_date=date(2016, 3, 1),
    )
    assert summary["series"] == 2
    assert summary["failed"] == []
    assert any("api/explore" in call for call in client.calls)
    assert any("api/widgetdata/multiline" in call for call in client.calls)
    with duckdb.connect(str(db_path)) as conn:
        rows = conn.execute(
            "SELECT id, lens, frequency, category, unit, source, calendar "
            "FROM series ORDER BY id"
        ).fetchall()
        observations = conn.execute(
            "SELECT series_id, ts, value FROM observations "
            "WHERE series_id LIKE '%kopi' ORDER BY ts"
        ).fetchall()
    assert rows[0] == (
        "a:trends:fnb:masak-rumah:kopi",
        "A",
        "monthly",
        "makanan & minuman",
        "indeks",
        'Google Trends | ID | keyword "kopi" | indeks relatif 0-100',
        "calendar",
    )
    assert [(str(ts), value) for _, ts, value in observations] == [
        ("2016-01-01", 50.0),
        ("2016-02-01", 100.0),
        ("2016-03-01", 75.0),
    ]


def _financial_html(
    rows: list[tuple[str, str, str]],
    *,
    unit: str = "Million IDR",
) -> str:
    body = "".join(
        f"<tr><td>{period}</td>"
        f'<td class="text-right"><div class="nowrap"><span>{revenue}</span>'
        f'<em title="{unit}">M</em></div></td>'
        f'<td class="text-right"><div class="nowrap"><span>{profit}</span>'
        f'<em title="{unit}">M</em></div></td></tr>'
        for period, revenue, profit in rows
    )
    return f'<table class="table" id="table-financial"><tbody>{body}</tbody></table>'


def test_parse_idn_financials_converts_million_idr_to_billion() -> None:
    html = _financial_html(
        [
            ("Q2 - 2026", "20.147.664", "1.128.660"),
            ("Q1 - 2026", "21.715.724", "-2.573.904"),
            ("Q4 - 2025", "18.584.141", "(120.000)"),
        ]
    )
    assert parse_idn_financials(html) == [
        (date(2025, 10, 1), 18584.141, -120.0),
        (date(2026, 1, 1), 21715.724, -2573.904),
        (date(2026, 4, 1), 20147.664, 1128.66),
    ]


def test_parse_idn_financials_rejects_unknown_units_and_missing_table() -> None:
    html = _financial_html([("Q1 - 2026", "1.000", "100")], unit="Other")
    with pytest.raises(ValueError, match="unsupported"):
        parse_idn_financials(html)
    with pytest.raises(ValueError, match="not found"):
        parse_idn_financials("<html></html>")


def test_ingest_financials_upserts_quarterly_series(tmp_path: Path) -> None:
    db_path = tmp_path / "financials.duckdb"
    first = _financial_html(
        [
            ("Q2 - 2026", "20.147.664", "1.128.660"),
            ("Q1 - 2026", "21.715.724", "2.573.904"),
        ]
    )
    summary = ingest_financials(
        db_path,
        ["icbp"],
        fetcher=FakeFetcher({"idnfinancials.com/icbp/": first.encode()}),
    )
    assert summary["series"] == 2
    assert summary["observations"] == 4
    assert summary["failed"] == 0
    with duckdb.connect(str(db_path)) as conn:
        series_rows = conn.execute(
            "SELECT id, lens, frequency, title, unit, source, category, calendar "
            "FROM series ORDER BY id"
        ).fetchall()
        values = conn.execute(
            "SELECT series_id, ts, value FROM observations ORDER BY series_id, ts"
        ).fetchall()
    assert series_rows == [
        (
            "b:ICBP:laba-bersih",
            "B",
            "quarterly",
            "ICBP - Laba bersih kuartalan",
            "IDR miliar",
            IDN_FINANCIAL_SOURCE,
            "laporan keuangan",
            "calendar",
        ),
        (
            "b:ICBP:pendapatan",
            "B",
            "quarterly",
            "ICBP - Pendapatan kuartalan",
            "IDR miliar",
            IDN_FINANCIAL_SOURCE,
            "laporan keuangan",
            "calendar",
        ),
    ]
    assert values == [
        ("b:ICBP:laba-bersih", date(2026, 1, 1), 2573.904),
        ("b:ICBP:laba-bersih", date(2026, 4, 1), 1128.66),
        ("b:ICBP:pendapatan", date(2026, 1, 1), 21715.724),
        ("b:ICBP:pendapatan", date(2026, 4, 1), 20147.664),
    ]

    second = _financial_html(
        [
            ("Q3 - 2026", "19.000.000", "1.500.000"),
            ("Q2 - 2026", "20.500.000", "1.200.000"),
        ]
    )
    ingest_financials(
        db_path,
        ["ICBP"],
        fetcher=FakeFetcher({"idnfinancials.com/icbp/": second.encode()}),
    )
    with duckdb.connect(str(db_path)) as conn:
        values = conn.execute(
            "SELECT ts, value FROM observations "
            "WHERE series_id = 'b:ICBP:pendapatan' ORDER BY ts"
        ).fetchall()
    assert values == [
        (date(2026, 1, 1), 21715.724),
        (date(2026, 4, 1), 20500.0),
        (date(2026, 7, 1), 19000.0),
    ]


def test_ingest_financials_reports_partial_failures_and_unknown_tickers(
    tmp_path: Path, capsys
) -> None:
    summary = ingest_financials(
        tmp_path / "partial.duckdb",
        ["ICBP"],
        fetcher=FakeFetcher({}),
    )
    assert summary["series"] == 0
    assert summary["failed"] == 1
    assert summary["errors"][0]["ticker"] == "ICBP"
    code = main(["financials", "--tickers", "NOPE"])
    assert code == 1
    assert "ingest failed" in capsys.readouterr().err


def test_default_watchlist_seed_has_twelve_items() -> None:
    from collections import Counter

    path = Path(__file__).resolve().parents[2] / "data" / "sku-watchlist.default.json"
    raw = json.loads(path.read_text(encoding="utf-8"))
    assert isinstance(raw, list)
    assert len(raw) == 12
    counts = Counter(item["category"] for item in raw)
    assert counts == {
        "makanan & minuman": 3,
        "kecantikan": 3,
        "kesehatan": 3,
        "ibu & bayi": 3,
    }
    units = {"IDR/pcs", "IDR/botol", "IDR/pack", "IDR/karton", "IDR/kg", "IDR/liter"}
    for item in raw:
        assert item["unit"] in units
        assert item["url"].startswith("https://www.astronauts.id/p/")
    entries = load_watchlist(path)
    assert len(entries) == 12
