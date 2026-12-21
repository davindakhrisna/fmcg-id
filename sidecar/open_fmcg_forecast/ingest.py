from __future__ import annotations

import argparse
import csv
import json
import math
import os
import re
import ssl
import time
from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from html import unescape
from html.parser import HTMLParser
from http.cookiejar import CookieJar
from pathlib import Path
from typing import Any, Literal
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlparse
from urllib.request import (
    HTTPCookieProcessor,
    HTTPSHandler,
    Request,
    build_opener,
    urlopen,
)

import certifi
import duckdb
import polars as pl

from .config import default_db_path
from .db import open_database
from .errors import (
    LocalizedError,
    LocalizedFileNotFoundError,
    LocalizedRuntimeError,
    LocalizedTypeError,
    LocalizedValueError,
    error_text,
    report_error,
)
from .seed import SCHEMA_SQL

ENSURE_SCHEMA_SQL = SCHEMA_SQL.replace(
    "CREATE OR REPLACE TABLE", "CREATE TABLE IF NOT EXISTS"
)
USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) open-fmcg/0.2 (personal research)"
SERIES_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9:_.-]{0,80}$")
JSON_LD_RE = re.compile(
    r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
    re.IGNORECASE | re.DOTALL,
)
LENSES = ("A", "B", "C")
FREQUENCIES = ("daily", "monthly", "quarterly")
RETRYABLE_HTTP = {429, 500, 502, 503, 504}
SAMPLE_MARKERS = ("(sample)", "(seed demo)")
CLI_ERRORS = (
    OSError,
    TypeError,
    ValueError,
    RuntimeError,
    LocalizedError,
    csv.Error,
    duckdb.Error,
)


def _now_iso() -> str:
    return datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _today_utc() -> date:
    return datetime.now(UTC).date()


def _require_text(
    value: object, label: str, max_length: int, *, allow_empty: bool = False
) -> str:
    if not isinstance(value, str):
        raise TypeError(f"{label} must be a string")
    cleaned = value.strip()
    if not cleaned and not allow_empty:
        raise ValueError(f"{label} must not be empty")
    if len(cleaned) > max_length:
        raise ValueError(f"{label} is too long (max {max_length})")
    return cleaned


def _validate_series_meta(meta: dict[str, str]) -> dict[str, str]:
    series_id = meta.get("id", "")
    lens = meta.get("lens", "")
    frequency = meta.get("frequency", "")
    if not isinstance(series_id, str) or not SERIES_ID_RE.match(series_id):
        raise ValueError(f"invalid series_id: {series_id!r}")
    if lens not in LENSES:
        raise ValueError(f"lens must be one of {LENSES}")
    if frequency not in FREQUENCIES:
        raise ValueError(f"frequency must be one of {FREQUENCIES}")
    expected_prefix = f"{lens.lower()}:"
    if not series_id.startswith(expected_prefix):
        raise ValueError(
            f"series_id {series_id} must start with '{expected_prefix}' for lens {lens}"
        )
    cleaned = dict(meta)
    cleaned["id"] = series_id
    cleaned["lens"] = lens
    cleaned["frequency"] = frequency
    cleaned["title"] = _require_text(meta.get("title"), "title", 200)
    cleaned["unit"] = _require_text(meta.get("unit"), "unit", 80)
    cleaned["source"] = _require_text(meta.get("source"), "source", 200)
    cleaned["category"] = _require_text(
        meta.get("category", "") or "", "category", 200, allow_empty=True
    )
    calendar = _require_text(
        meta.get("calendar", "") or "", "calendar", 16, allow_empty=True
    )
    if calendar not in ("", "trading", "calendar"):
        raise ValueError("calendar must be 'trading', 'calendar', or empty")
    cleaned["calendar"] = calendar
    return cleaned


def _is_sample_source(source: object) -> bool:
    text = str(source).lower()
    return any(marker in text for marker in SAMPLE_MARKERS)


class RateLimitedFetcher:
    def __init__(
        self,
        *,
        min_interval: float = 1.5,
        timeout: float = 20.0,
        retries: int = 2,
        backoff: float = 1.5,
        sleep: Callable[[float], None] = time.sleep,
        monotonic: Callable[[], float] = time.monotonic,
        open_url: Callable[..., Any] = urlopen,
        ssl_context: ssl.SSLContext | None = None,
    ) -> None:
        if min_interval < 0:
            raise ValueError("min_interval must not be negative")
        self._ssl_context = ssl_context or ssl.create_default_context(
            cafile=certifi.where()
        )
        self.min_interval = min_interval
        self.timeout = timeout
        self.retries = retries
        self.backoff = backoff
        self._sleep = sleep
        self._monotonic = monotonic
        self._open_url = open_url
        self._last_request: dict[str, float] = {}

    def _wait_for_host(self, host: str) -> None:
        last = self._last_request.get(host)
        if last is None:
            return
        wait = last + self.min_interval - self._monotonic()
        if wait > 0:
            self._sleep(wait)

    def fetch(self, url: str) -> bytes:
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise ValueError(f"invalid URL: {url}")
        host = parsed.netloc
        self._wait_for_host(host)

        last_error: object = "unknown"
        for attempt in range(self.retries + 1):
            self._last_request[host] = self._monotonic()
            try:
                request = Request(
                    url,
                    headers={"User-Agent": USER_AGENT, "Accept": "*/*"},
                )
                with self._open_url(
                    request, timeout=self.timeout, context=self._ssl_context
                ) as response:
                    payload = response.read()
                if not isinstance(payload, (bytes, bytearray)):
                    raise TypeError(f"response is not bytes for {url}")
                return bytes(payload)
            except HTTPError as error:
                last_error = f"HTTP {error.code}"
                if error.code not in RETRYABLE_HTTP or attempt == self.retries:
                    break
                retry_after = (
                    error.headers.get("Retry-After") if error.headers else None
                )
                if retry_after and retry_after.strip().isdigit():
                    delay = float(retry_after.strip())
                else:
                    delay = self.backoff ** (attempt + 1)
                self._sleep(min(delay, 30.0))
            except (URLError, TimeoutError, OSError) as error:
                last_error = error
                if attempt == self.retries:
                    break
                self._sleep(min(self.backoff ** (attempt + 1), 30.0))
            self._wait_for_host(host)
        raise LocalizedRuntimeError(
            "ingest.fetchFailed",
            f"Failed to fetch {url}: {last_error}",
            url=url,
            error=str(last_error),
        )


def _upsert_points(
    conn: duckdb.DuckDBPyConnection,
    meta: dict[str, str],
    points: list[tuple[date, float]],
    *,
    source: str,
    mode: Literal["replace", "upsert"],
) -> None:
    full_meta = _validate_series_meta({**meta, "source": source})
    series_id = full_meta["id"]
    if not points:
        raise ValueError(f"No observations for {series_id}")
    latest_allowed = _today_utc() + timedelta(days=1)
    seen: set[date] = set()
    for ts, value in points:
        if not isinstance(ts, date):
            raise TypeError(f"invalid date for {series_id}: {ts!r}")
        if ts > latest_allowed:
            raise ValueError(
                f"observation date {ts.isoformat()} is in the future for {series_id}"
            )
        if ts in seen:
            raise ValueError(f"duplicate date {ts.isoformat()} for {series_id}")
        seen.add(ts)
        if not math.isfinite(value):
            raise ValueError(f"non-finite value for {series_id} {ts.isoformat()}")
    ordered = sorted(points, key=lambda item: item[0])

    existing = conn.execute(
        "SELECT lens, frequency, source FROM series WHERE id = ?", [series_id]
    ).fetchone()
    if existing is not None:
        existing_lens, existing_frequency, existing_source = existing
        if (
            existing_lens != full_meta["lens"]
            or existing_frequency != full_meta["frequency"]
        ):
            raise ValueError(
                f"Series {series_id} already exists with a different lens/frequency "
                f"({existing_lens}/{existing_frequency}); not overwritten"
            )
        if (
            mode == "replace"
            or _is_sample_source(existing_source) != _is_sample_source(source)
            or _is_sample_source(existing_source)
            and not _is_sample_source(source)
        ):
            conn.execute("DELETE FROM observations WHERE series_id = ?", [series_id])
    conn.execute("DELETE FROM forecasts WHERE series_id = ?", [series_id])

    conn.execute(
        "INSERT INTO series (id, lens, frequency, title, unit, source, category, updated_at, calendar) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT (id) DO UPDATE SET lens = EXCLUDED.lens, frequency = EXCLUDED.frequency, "
        "title = EXCLUDED.title, unit = EXCLUDED.unit, source = EXCLUDED.source, "
        "category = EXCLUDED.category, updated_at = EXCLUDED.updated_at, "
        "calendar = EXCLUDED.calendar",
        [
            series_id,
            full_meta["lens"],
            full_meta["frequency"],
            full_meta["title"],
            full_meta["unit"],
            full_meta["source"],
            full_meta["category"],
            full_meta["updated_at"],
            full_meta["calendar"],
        ],
    )
    frame = pl.DataFrame(
        {
            "series_id": [series_id] * len(ordered),
            "ts": [item[0] for item in ordered],
            "value": [float(item[1]) for item in ordered],
        },
        schema={"series_id": pl.Utf8, "ts": pl.Date, "value": pl.Float64},
    )
    conn.register("_ingest_batch", frame)
    try:
        conn.execute(
            "INSERT INTO observations SELECT * FROM _ingest_batch "
            "ON CONFLICT (series_id, ts) DO UPDATE SET value = EXCLUDED.value"
        )
    finally:
        conn.unregister("_ingest_batch")


def _write_series(
    db_path: Path,
    items: list[tuple[dict[str, str], list[tuple[date, float]], str]],
    *,
    mode: Literal["replace", "upsert"] = "replace",
) -> None:
    if not items:
        return
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with open_database(db_path) as conn:
        conn.execute("BEGIN TRANSACTION")
        try:
            conn.execute(ENSURE_SCHEMA_SQL)
            for meta, points, source in items:
                _upsert_points(conn, meta, points, source=source, mode=mode)
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise


@dataclass(frozen=True)
class YahooSpec:
    symbol: str
    series_id: str
    lens: str
    title: str
    unit: str
    category: str


YAHOO_SPECS: dict[str, YahooSpec] = {
    spec.symbol: spec
    for spec in (
        YahooSpec(
            "ICBP.JK", "b:ICBP:harga", "B", "ICBP - harga saham", "IDR/share", "saham"
        ),
        YahooSpec(
            "INDF.JK", "b:INDF:harga", "B", "INDF - harga saham", "IDR/share", "saham"
        ),
        YahooSpec(
            "UNVR.JK", "b:UNVR:harga", "B", "UNVR - harga saham", "IDR/share", "saham"
        ),
        YahooSpec(
            "MYOR.JK", "b:MYOR:harga", "B", "MYOR - harga saham", "IDR/share", "saham"
        ),
        YahooSpec(
            "KLBF.JK", "b:KLBF:harga", "B", "KLBF - harga saham", "IDR/share", "saham"
        ),
        YahooSpec(
            "IDR=X",
            "a:global:usd-idr",
            "A",
            "Kurs USD/IDR (Yahoo)",
            "IDR/USD",
            "komoditas global & kurs",
        ),
        YahooSpec(
            "ZW=F",
            "a:global:gandum",
            "A",
            "Gandum (wheat)",
            "US cents/bushel",
            "komoditas global & kurs",
        ),
        YahooSpec(
            "SB=F",
            "a:global:gula",
            "A",
            "Gula mentah (sugar #11)",
            "US cents/lb",
            "komoditas global & kurs",
        ),
        YahooSpec(
            "KC=F",
            "a:global:kopi-arabika",
            "A",
            "Kopi arabika",
            "US cents/lb",
            "komoditas global & kurs",
        ),
    )
}


def parse_yahoo_chart(payload: bytes, symbol: str) -> list[tuple[date, float]]:
    try:
        document = json.loads(payload)
        chart = document["chart"]
        if not isinstance(chart, dict):
            raise TypeError("chart is not an object")
        if chart.get("error"):
            raise ValueError(str(chart["error"]))
        result = chart["result"][0]
        timestamps = result["timestamp"]
        closes = result["indicators"]["quote"][0]["close"]
        adjusted = result["indicators"].get("adjclose")
        if isinstance(adjusted, list) and adjusted and isinstance(adjusted[0], dict):
            adj_values = adjusted[0].get("adjclose")
            if (
                isinstance(adj_values, list)
                and len(adj_values) == len(timestamps)
                and any(value is not None for value in adj_values)
            ):
                closes = adj_values
    except (KeyError, IndexError, TypeError, json.JSONDecodeError) as error:
        raise ValueError(
            f"Invalid Yahoo response format for {symbol}: {error}"
        ) from error
    if len(timestamps) != len(closes):
        raise ValueError(f"timestamp and close length differ for {symbol}")
    values: dict[date, float] = {}
    for timestamp, close in zip(timestamps, closes, strict=True):
        if close is None or isinstance(close, bool):
            continue
        if not isinstance(close, (int, float)) or not math.isfinite(close):
            continue
        if close <= 0:
            continue
        day = datetime.fromtimestamp(int(timestamp), tz=UTC).date()
        values[day] = float(close)
    if not values:
        raise ValueError(f"Yahoo returned no close data for {symbol}")
    return sorted(values.items())


def fetch_yahoo(
    fetcher: RateLimitedFetcher,
    spec: YahooSpec,
    range_: str = "10y",
    interval: str = "1d",
) -> list[tuple[date, float]]:
    url = (
        f"https://query1.finance.yahoo.com/v8/finance/chart/{quote(spec.symbol)}"
        f"?range={quote(range_)}&interval={quote(interval)}"
    )
    return parse_yahoo_chart(fetcher.fetch(url), spec.symbol)


def ingest_yahoo(
    db_path: Path | None = None,
    symbols: Sequence[str] | None = None,
    fetcher: RateLimitedFetcher | None = None,
    range_: str = "10y",
) -> dict[str, object]:
    if symbols:
        unique_symbols = list(dict.fromkeys(symbols))
        unknown = [symbol for symbol in unique_symbols if symbol not in YAHOO_SPECS]
        if unknown:
            raise ValueError(f"Unknown Yahoo symbols: {', '.join(unknown)}")
        specs = [YAHOO_SPECS[symbol] for symbol in unique_symbols]
    else:
        specs = list(YAHOO_SPECS.values())
    client = fetcher or RateLimitedFetcher()
    fetched: list[tuple[YahooSpec, list[tuple[date, float]]]] = []
    for spec in specs:
        fetched.append((spec, fetch_yahoo(client, spec, range_=range_)))

    updated_at = _now_iso()
    items: list[tuple[dict[str, str], list[tuple[date, float]], str]] = []
    details: list[dict[str, object]] = []
    for spec, points in fetched:
        meta = {
            "id": spec.series_id,
            "lens": spec.lens,
            "frequency": "daily",
            "title": spec.title,
            "unit": spec.unit,
            "category": spec.category,
            "updated_at": updated_at,
            "calendar": "trading",
        }
        items.append((meta, points, f"Yahoo Finance ({spec.symbol})"))
        details.append(
            {
                "symbol": spec.symbol,
                "series_id": spec.series_id,
                "observations": len(points),
                "from": points[0][0].isoformat(),
                "to": points[-1][0].isoformat(),
            }
        )
    _write_series(db_path or default_db_path(), items, mode="replace")
    return {
        "source": "Yahoo Finance",
        "series": len(items),
        "observations": sum(len(points) for _, points in fetched),
        "details": details,
    }


IDN_FINANCIAL_BASE = "https://www.idnfinancials.com"
IDN_FINANCIAL_SOURCE = "IDNFinancials | laporan keuangan emiten kuartalan"
IDN_FINANCIAL_PAGES = {
    "ICBP": "pt-indofood-cbp-sukses-makmur-tbk",
    "INDF": "pt-indofood-sukses-makmur-tbk",
    "UNVR": "pt-unilever-indonesia-tbk",
    "MYOR": "pt-mayora-indah-tbk",
    "KLBF": "pt-kalbe-farma-tbk",
}
FINANCIAL_PERIOD_RE = re.compile(r"Q([1-4])\s*[-–—]\s*(\d{4})", re.IGNORECASE)


@dataclass(frozen=True)
class FinancialSpec:
    ticker: str
    url: str


FINANCIAL_SPECS = {
    ticker: FinancialSpec(
        ticker=ticker,
        url=f"{IDN_FINANCIAL_BASE}/{ticker.lower()}/{slug}",
    )
    for ticker, slug in IDN_FINANCIAL_PAGES.items()
}


def _parse_idn_amount(value: str) -> float:
    text = re.sub(r"\s+", "", value)
    if not text:
        raise ValueError("empty financial statement amount")
    negative = False
    if text.startswith("(") and text.endswith(")"):
        negative = True
        text = text[1:-1]
    if text.startswith("-"):
        negative = not negative
        text = text[1:]
    if not text or not re.fullmatch(r"[\d.,]+", text) or not re.search(r"\d", text):
        raise ValueError(f"invalid financial statement amount: {value!r}")
    if "," in text and "." in text:
        if text.rfind(",") > text.rfind("."):
            text = text.replace(".", "").replace(",", ".")
        else:
            text = text.replace(",", "")
    elif "." in text:
        if re.fullmatch(r"\d{1,3}(?:\.\d{3})+", text):
            text = text.replace(".", "")
    elif "," in text:
        if re.fullmatch(r"\d{1,3}(?:,\d{3})+", text):
            text = text.replace(",", "")
        else:
            text = text.replace(",", ".")
    amount = float(text)
    if not math.isfinite(amount):
        raise ValueError(f"invalid financial statement amount: {value!r}")
    return -amount if negative else amount


def _parse_idn_financial_cell(cell_html: str) -> float:
    unit_match = re.search(
        r"<em\b[^>]*\btitle=[\"']([^\"']+)[\"']", cell_html, re.IGNORECASE
    )
    if unit_match is None:
        raise ValueError("financial statement amount unit not found")
    unit = unescape(unit_match.group(1)).strip().lower()
    if unit in {"million idr", "millions idr", "juta idr"}:
        multiplier = 0.001
    elif unit in {"billion idr", "miliar idr"}:
        multiplier = 1.0
    elif unit in {"thousand idr", "ribu idr"}:
        multiplier = 0.000001
    else:
        raise ValueError(f"unsupported financial statement amount unit: {unit}")
    without_unit = re.sub(
        r"<em\b[^>]*>.*?</em>", " ", cell_html, flags=re.IGNORECASE | re.DOTALL
    )
    text = unescape(re.sub(r"<[^>]+>", " ", without_unit)).strip()
    return _parse_idn_amount(text) * multiplier


def parse_idn_financials(html: str) -> list[tuple[date, float, float]]:
    table_match = re.search(
        r"<table\b[^>]*\bid=[\"']table-financial[\"'][^>]*>(.*?)</table>",
        html,
        re.IGNORECASE | re.DOTALL,
    )
    if table_match is None:
        raise ValueError("IDNFinancials financial table not found")
    table_html = table_match.group(1)
    body_match = re.search(
        r"<tbody\b[^>]*>(.*?)</tbody>",
        table_html,
        re.IGNORECASE | re.DOTALL,
    )
    rows_html = body_match.group(1) if body_match else table_html
    row_matches = re.findall(
        r"<tr\b[^>]*>(.*?)</tr>", rows_html, re.IGNORECASE | re.DOTALL
    )
    if not row_matches:
        raise ValueError("IDNFinancials financial table is empty")
    rows: list[tuple[date, float, float]] = []
    seen: set[date] = set()
    for row_html in row_matches:
        cells = re.findall(
            r"<td\b[^>]*>(.*?)</td>", row_html, re.IGNORECASE | re.DOTALL
        )
        if len(cells) < 3:
            continue
        period_text = unescape(re.sub(r"<[^>]+>", " ", cells[0])).strip()
        period_match = FINANCIAL_PERIOD_RE.search(period_text)
        if period_match is None:
            raise ValueError(f"unrecognized quarter period: {period_text!r}")
        quarter = int(period_match.group(1))
        year = int(period_match.group(2))
        ts = date(year, (quarter - 1) * 3 + 1, 1)
        if ts in seen:
            raise ValueError(f"duplicate quarter in table: {period_text}")
        seen.add(ts)
        revenue = _parse_idn_financial_cell(cells[1])
        profit = _parse_idn_financial_cell(cells[2])
        rows.append((ts, round(revenue, 3), round(profit, 3)))
    if not rows:
        raise ValueError("IDNFinancials financial table has no quarters")
    return sorted(rows, key=lambda item: item[0])


def ingest_financials(
    db_path: Path | None = None,
    tickers: Sequence[str] | None = None,
    *,
    fetcher: RateLimitedFetcher | None = None,
) -> dict[str, object]:
    if tickers:
        unique_tickers = list(
            dict.fromkeys(
                ticker.strip().upper() for ticker in tickers if ticker.strip()
            )
        )
        unknown = [ticker for ticker in unique_tickers if ticker not in FINANCIAL_SPECS]
        if unknown:
            raise ValueError(
                f"Unsupported financial tickers: {', '.join(unknown)} "
                f"(options: {', '.join(FINANCIAL_SPECS)})"
            )
        specs = [FINANCIAL_SPECS[ticker] for ticker in unique_tickers]
    else:
        specs = list(FINANCIAL_SPECS.values())
    client = fetcher or RateLimitedFetcher(min_interval=2.0, retries=2)
    updated_at = _now_iso()
    items: list[tuple[dict[str, str], list[tuple[date, float]], str]] = []
    details: list[dict[str, object]] = []
    failed: list[dict[str, str]] = []
    for spec in specs:
        try:
            html = client.fetch(spec.url).decode("utf-8", errors="replace")
            rows = parse_idn_financials(html)
        except (RuntimeError, ValueError, TypeError, OSError) as error:
            failed.append({"ticker": spec.ticker, "error": str(error)})
            continue
        revenue_points = [(ts, revenue) for ts, revenue, _ in rows]
        profit_points = [(ts, profit) for ts, _, profit in rows]
        for suffix, title, points in (
            ("pendapatan", f"{spec.ticker} - Pendapatan kuartalan", revenue_points),
            ("laba-bersih", f"{spec.ticker} - Laba bersih kuartalan", profit_points),
        ):
            meta = {
                "id": f"b:{spec.ticker}:{suffix}",
                "lens": "B",
                "frequency": "quarterly",
                "title": title,
                "unit": "IDR miliar",
                "category": "laporan keuangan",
                "updated_at": updated_at,
                "calendar": "calendar",
            }
            items.append((meta, points, IDN_FINANCIAL_SOURCE))
        details.append(
            {
                "ticker": spec.ticker,
                "series": [
                    f"b:{spec.ticker}:pendapatan",
                    f"b:{spec.ticker}:laba-bersih",
                ],
                "quarters": len(rows),
                "from": rows[0][0].isoformat(),
                "to": rows[-1][0].isoformat(),
                "latest_revenue_idr_billion": rows[-1][1],
                "latest_profit_idr_billion": rows[-1][2],
            }
        )
    _write_series(db_path or default_db_path(), items, mode="upsert")
    return {
        "source": "IDNFinancials",
        "series": len(items),
        "observations": sum(len(points) for _, points, _ in items),
        "details": details,
        "failed": len(failed),
        "errors": failed,
    }


def parse_csv_points(content: str, frequency: str) -> list[tuple[date, float]]:
    if frequency not in FREQUENCIES:
        raise LocalizedValueError(
            "csv.frequencyInvalid",
            f"frequency must be one of {FREQUENCIES}",
        )
    reader = csv.DictReader(content.splitlines())
    fields = set(reader.fieldnames or [])
    if not {"ts", "value"}.issubset(fields):
        raise LocalizedValueError(
            "csv.missingColumns", "CSV must contain ts and value columns"
        )
    latest_allowed = _today_utc() + timedelta(days=1)
    points: dict[date, float] = {}
    for line_number, row in enumerate(reader, start=2):
        raw_ts = (row.get("ts") or "").strip()
        raw_value = (row.get("value") or "").strip()
        try:
            ts = date.fromisoformat(raw_ts)
        except ValueError as error:
            raise LocalizedValueError(
                "csv.invalidDate",
                f"Row {line_number}: invalid date {raw_ts!r}",
                line=line_number,
                value=raw_ts,
            ) from error
        if ts > latest_allowed:
            raise LocalizedValueError(
                "csv.futureDate",
                f"Row {line_number}: future date {raw_ts}",
                line=line_number,
                value=raw_ts,
            )
        if frequency == "monthly" and ts.day != 1:
            raise LocalizedValueError(
                "csv.monthlyNotFirst",
                f"Row {line_number}: monthly data must use day 1",
                line=line_number,
            )
        if frequency == "quarterly" and (ts.day != 1 or ts.month not in (1, 4, 7, 10)):
            raise LocalizedValueError(
                "csv.quarterlyNotStart",
                f"Row {line_number}: quarterly data must start a quarter (Jan/Apr/Jul/Oct day 1)",
                line=line_number,
            )
        try:
            value = float(raw_value)
        except ValueError as error:
            raise LocalizedValueError(
                "csv.invalidValue",
                f"Row {line_number}: invalid value {raw_value!r}",
                line=line_number,
                value=raw_value,
            ) from error
        if not math.isfinite(value):
            raise LocalizedValueError(
                "csv.nonFinite",
                f"Row {line_number}: non-finite value",
                line=line_number,
            )
        if ts in points:
            raise LocalizedValueError(
                "csv.duplicateDate",
                f"Row {line_number}: duplicate date {ts.isoformat()}",
                line=line_number,
                date=ts.isoformat(),
            )
        points[ts] = value
    if not points:
        raise LocalizedValueError("csv.empty", "CSV contains no data")
    return sorted(points.items())


def ingest_csv(
    db_path: Path | None,
    csv_path: Path,
    *,
    series_id: str,
    lens: str,
    frequency: str,
    title: str,
    unit: str,
    source: str = "CSV import",
    category: str = "",
    calendar: str = "calendar",
) -> dict[str, object]:
    meta = _validate_series_meta(
        {
            "id": series_id,
            "lens": lens,
            "frequency": frequency,
            "title": title,
            "unit": unit,
            "source": source,
            "category": category,
            "updated_at": _now_iso(),
            "calendar": calendar,
        }
    )
    if not csv_path.is_file():
        raise LocalizedFileNotFoundError(
            "csv.fileMissing",
            f"CSV file not found: {csv_path}",
            path=str(csv_path),
        )
    points = parse_csv_points(csv_path.read_text(encoding="utf-8-sig"), frequency)
    _write_series(
        db_path or default_db_path(), [(meta, points, meta["source"])], mode="replace"
    )
    return {
        "source": meta["source"],
        "series": 1,
        "series_id": meta["id"],
        "observations": len(points),
        "from": points[0][0].isoformat(),
        "to": points[-1][0].isoformat(),
    }


def _iter_ld_nodes(value: object) -> Iterator[dict[str, Any]]:
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from _iter_ld_nodes(child)
    elif isinstance(value, list):
        for child in value:
            yield from _iter_ld_nodes(child)


def _parse_price(value: object) -> float:
    if isinstance(value, bool):
        raise LocalizedTypeError(
            "sku.priceInvalid", "Invalid boolean price", value=str(value)
        )
    if isinstance(value, (int, float)):
        price = float(value)
    elif isinstance(value, str):
        text = re.sub(r"[^0-9.,-]", "", value.strip())
        if not text:
            raise LocalizedValueError(
                "sku.priceInvalid", f"Invalid price: {value!r}", value=repr(value)
            )
        if "," in text and "." in text:
            if text.rfind(",") > text.rfind("."):
                text = text.replace(".", "").replace(",", ".")
            else:
                text = text.replace(",", "")
        elif "," in text:
            if re.search(r",\d{1,2}$", text):
                text = text.replace(".", "").replace(",", ".")
            else:
                text = text.replace(",", "")
        elif re.fullmatch(r"-?\d{1,3}(?:\.\d{3})+", text):
            text = text.replace(".", "")
        price = float(text)
    else:
        raise LocalizedTypeError(
            "sku.priceInvalid", f"Invalid price: {value!r}", value=repr(value)
        )
    if not math.isfinite(price) or price <= 0:
        raise LocalizedValueError(
            "sku.priceInvalid", f"Invalid price: {value!r}", value=repr(value)
        )
    return price


def _offer_price(offer: object) -> float | None:
    if not isinstance(offer, dict):
        return None
    currency = offer.get("priceCurrency")
    for key in ("price", "lowPrice"):
        if key in offer:
            if currency and str(currency).upper() != "IDR":
                raise LocalizedValueError(
                    "sku.currencyUnsupported",
                    f"Unsupported currency: {currency}",
                    currency=str(currency),
                )
            return _parse_price(offer[key])
    specification = offer.get("priceSpecification")
    if isinstance(specification, dict) and "price" in specification:
        spec_currency = specification.get("priceCurrency") or currency
        if spec_currency and str(spec_currency).upper() != "IDR":
            raise LocalizedValueError(
                "sku.currencyUnsupported",
                f"Unsupported currency: {spec_currency}",
                currency=str(spec_currency),
            )
        return _parse_price(specification["price"])
    return None


def extract_jsonld_price(html: str) -> float:
    for match in JSON_LD_RE.finditer(html):
        raw = match.group(1).strip()
        if not raw:
            continue
        try:
            document = json.loads(raw)
        except json.JSONDecodeError:
            continue
        for node in _iter_ld_nodes(document):
            raw_types = node.get("@type")
            types = [raw_types] if isinstance(raw_types, str) else raw_types
            if not isinstance(types, list):
                continue
            if not any(
                isinstance(item, str) and item.lower() == "product" for item in types
            ):
                continue
            offers = node.get("offers")
            candidates = offers if isinstance(offers, list) else [offers]
            for offer in candidates:
                price = _offer_price(offer)
                if price is not None:
                    return price
    raise LocalizedValueError(
        "sku.priceNotFound", "Product/offers JSON-LD price not found"
    )


PRODUCT_PRICE_META_KEYS = ("product:price:amount", "og:price:amount")
PRODUCT_CURRENCY_META_KEYS = ("product:price:currency", "og:price:currency")


class _ProductMetaParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.amount: str | None = None
        self.currency: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() != "meta":
            return
        values = {key.lower(): (value or "") for key, value in attrs}
        key = (values.get("property") or values.get("name") or "").strip().lower()
        content = values.get("content", "").strip()
        if not content:
            return
        if self.amount is None and key in PRODUCT_PRICE_META_KEYS:
            self.amount = content
        elif self.currency is None and key in PRODUCT_CURRENCY_META_KEYS:
            self.currency = content


def extract_meta_price(html: str) -> float:
    parser = _ProductMetaParser()
    parser.feed(html)
    parser.close()
    if not parser.amount:
        raise LocalizedValueError(
            "sku.priceNotFound", "Product price metadata not found"
        )
    if parser.currency and parser.currency.upper() not in ("IDR", "RP"):
        raise LocalizedValueError(
            "sku.currencyUnsupported",
            f"Unsupported currency: {parser.currency}",
            currency=parser.currency,
        )
    return _parse_price(parser.amount)


def extract_product_price(html: str) -> tuple[float, str]:
    try:
        return extract_jsonld_price(html), "JSON-LD harga"
    except LocalizedValueError as error:
        if error.code != "sku.priceNotFound":
            raise
    return extract_meta_price(html), "Meta produk"


def load_watchlist(watchlist_path: Path) -> list[dict[str, str]]:
    if not watchlist_path.is_file():
        raise LocalizedFileNotFoundError(
            "sku.watchlistNotFound",
            f"Watchlist not found: {watchlist_path}",
            path=str(watchlist_path),
        )
    try:
        raw = json.loads(watchlist_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise LocalizedValueError(
            "sku.watchlistInvalidJson",
            f"Watchlist is not valid JSON: {error}",
            error=str(error),
        ) from error
    if not isinstance(raw, list) or not raw or len(raw) > 100:
        raise LocalizedTypeError(
            "sku.watchlistInvalid", "Watchlist must be an array of 1-100 entries"
        )
    entries: list[dict[str, str]] = []
    seen_ids: set[str] = set()
    for index, item in enumerate(raw):
        if not isinstance(item, dict):
            raise LocalizedTypeError(
                "sku.watchlistEntryInvalid",
                f"Watchlist entry #{index + 1} must be an object",
                index=index + 1,
            )
        series_id = item.get("series_id")
        title = item.get("title")
        unit = item.get("unit")
        url = item.get("url")
        if (
            not isinstance(series_id, str)
            or not isinstance(title, str)
            or not isinstance(unit, str)
            or not isinstance(url, str)
        ):
            raise LocalizedTypeError(
                "sku.watchlistEntryInvalid",
                f"Watchlist entry #{index + 1} must have string series_id, title, unit, and url",
                index=index + 1,
            )
        if not all(value.strip() for value in (series_id, title, unit, url)):
            raise LocalizedValueError(
                "sku.watchlistEntryInvalid",
                f"Watchlist entry #{index + 1} must include series_id, title, unit, and url",
                index=index + 1,
            )
        if not series_id.startswith("c:sku:"):
            raise LocalizedValueError(
                "sku.watchlistIdPrefix", "watchlist series_id must start with 'c:sku:'"
            )
        if series_id in seen_ids:
            raise LocalizedValueError(
                "sku.watchlistDuplicateId",
                f"duplicate series_id in watchlist: {series_id}",
                id=series_id,
            )
        seen_ids.add(series_id)
        parsed = urlparse(url.strip())
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise LocalizedValueError(
                "sku.watchlistUrlInvalid",
                f"invalid watchlist URL: {url}",
                url=url,
            )
        category_value = item.get("category")
        category_raw = category_value if isinstance(category_value, str) else ""
        meta = _validate_series_meta(
            {
                "id": series_id,
                "lens": "C",
                "frequency": "daily",
                "title": title if isinstance(title, str) else "",
                "unit": unit if isinstance(unit, str) else "",
                "source": "watchlist",
                "category": category_raw or "SKU ritel",
                "updated_at": _now_iso(),
            }
        )
        entries.append(
            {
                "series_id": meta["id"],
                "title": meta["title"],
                "unit": meta["unit"],
                "url": url.strip(),
                "category": meta["category"],
            }
        )
    return entries


def ingest_sku(
    db_path: Path | None,
    watchlist_path: Path,
    *,
    fetcher: RateLimitedFetcher | None = None,
    as_of: date | None = None,
) -> dict[str, object]:
    entries = load_watchlist(watchlist_path)
    client = fetcher or RateLimitedFetcher(min_interval=2.0, retries=1)
    day = as_of or _today_utc()
    if day > _today_utc() + timedelta(days=1):
        raise LocalizedValueError(
            "sku.futureDate", "SKU ingest date must not be in the future"
        )
    updated_at = _now_iso()
    items: list[tuple[dict[str, str], list[tuple[date, float]], str]] = []
    errors: list[dict[str, str]] = []
    for entry in entries:
        try:
            html = client.fetch(entry["url"]).decode("utf-8", errors="replace")
            price, price_source = extract_product_price(html)
            host = urlparse(entry["url"]).netloc
            source = _require_text(f"{price_source} | {host}", "source", 200)
        except (RuntimeError, ValueError, TypeError, OSError) as error:
            errors.append({"series_id": entry["series_id"], "error": error_text(error)})
            continue
        meta = {
            "id": entry["series_id"],
            "lens": "C",
            "frequency": "daily",
            "title": entry["title"],
            "unit": entry["unit"],
            "category": entry["category"],
            "updated_at": updated_at,
            "calendar": "calendar",
        }
        items.append((meta, [(day, price)], source))
    _write_series(db_path or default_db_path(), items, mode="upsert")
    return {
        "date": day.isoformat(),
        "series": len(items),
        "failed": len(errors),
        "errors": errors,
        "prices": [
            {"series_id": meta["id"], "price": points[0][1]}
            for meta, points, _ in items
        ],
    }


PIHPS_HOME = "https://www.bi.go.id/hargapangan"
PIHPS_CHART_URL = "https://www.bi.go.id/hargapangan/WebSite/Home/GetChartData"
PIHPS_REF_URL = (
    "https://www.bi.go.id/hargapangan/WebSite/TabelHarga/GetRefCommodityAndCategory"
)
PIHPS_GRID_URL = (
    "https://www.bi.go.id/hargapangan/WebSite/TabelHarga/GetGridDataKomoditas"
)


@dataclass(frozen=True)
class PihpsSpec:
    series_id: str
    title: str
    unit: str
    commodity: str


PIHPS_SPECS: tuple[PihpsSpec, ...] = (
    PihpsSpec(
        "a:pangan:beras-medium",
        "Beras medium",
        "IDR/kg",
        "Beras Kualitas Medium I",
    ),
    PihpsSpec(
        "a:pangan:cabai-merah",
        "Cabai merah keriting",
        "IDR/kg",
        "Cabai Merah Keriting ",
    ),
    PihpsSpec(
        "a:pangan:telur-ayam",
        "Telur ayam ras",
        "IDR/kg",
        "Telur Ayam Ras Segar",
    ),
    PihpsSpec(
        "a:pangan:minyak-goreng",
        "Minyak goreng curah",
        "IDR/liter",
        "Minyak Goreng Curah",
    ),
    PihpsSpec(
        "a:pangan:bawang-merah",
        "Bawang merah",
        "IDR/kg",
        "Bawang Merah Ukuran Sedang",
    ),
    PihpsSpec(
        "a:pangan:bawang-putih",
        "Bawang putih",
        "IDR/kg",
        "Bawang Putih Ukuran Sedang",
    ),
    PihpsSpec(
        "a:pangan:gula-pasir",
        "Gula pasir lokal",
        "IDR/kg",
        "Gula Pasir Lokal",
    ),
    PihpsSpec(
        "a:pangan:cabai-rawit",
        "Cabai rawit merah",
        "IDR/kg",
        "Cabai Rawit Merah",
    ),
)


def extract_pihps_temp_id(html: str) -> str:
    for match in re.finditer(r"<input[^>]*>", html, re.IGNORECASE):
        tag = match.group(0)
        if not re.search(r'id=["\']temp_id["\']', tag, re.IGNORECASE):
            continue
        value = re.search(r'value=["\']([^"\']+)["\']', tag, re.IGNORECASE)
        if value:
            return value.group(1)
    raise ValueError("PIHPS temp_id not found on source page")


def parse_pihps_chart(payload: bytes | str) -> list[tuple[date, float]]:
    text = (
        payload.decode("utf-8", errors="replace")
        if isinstance(payload, bytes)
        else payload
    )
    try:
        document = json.loads(text)
    except json.JSONDecodeError as error:
        raise ValueError(f"PIHPS response is not valid JSON: {error}") from error
    rows = document.get("data") if isinstance(document, dict) else None
    if not isinstance(rows, list):
        raise TypeError("PIHPS response has no data array")
    points: dict[date, float] = {}
    for entry in rows:
        if not isinstance(entry, dict):
            continue
        price_type = entry.get("price_type_id")
        if price_type is not None and price_type != 1:
            continue
        raw_date = entry.get("date")
        raw_value = entry.get("nominal")
        if not isinstance(raw_date, str):
            continue
        try:
            ts = date.fromisoformat(raw_date[:10])
            value = float(raw_value)
        except (TypeError, ValueError):
            continue
        if not math.isfinite(value) or value <= 0:
            continue
        points[ts] = value
    if not points:
        raise ValueError("PIHPS returned no price observations")
    return sorted(points.items(), key=lambda item: item[0])


def normalize_commodity_name(value: str) -> str:
    return " ".join(value.strip().lower().split())


def parse_pihps_ref(payload: bytes | str) -> dict[str, str]:
    text = (
        payload.decode("utf-8", errors="replace")
        if isinstance(payload, bytes)
        else payload
    )
    try:
        document = json.loads(text)
    except json.JSONDecodeError as error:
        raise ValueError(
            f"PIHPS reference response is not valid JSON: {error}"
        ) from error
    rows = document.get("data") if isinstance(document, dict) else None
    if not isinstance(rows, list):
        raise TypeError("PIHPS reference response has no data array")
    mapping: dict[str, str] = {}
    for entry in rows:
        if not isinstance(entry, dict):
            continue
        ref_id = entry.get("id")
        name = entry.get("name")
        if (
            isinstance(ref_id, str)
            and ref_id.startswith("com_")
            and isinstance(name, str)
            and name.strip()
        ):
            mapping[normalize_commodity_name(name)] = ref_id
    if not mapping:
        raise ValueError("PIHPS commodity reference is empty")
    return mapping


def parse_pihps_grid(payload: bytes | str) -> list[tuple[date, float]]:
    text = (
        payload.decode("utf-8", errors="replace")
        if isinstance(payload, bytes)
        else payload
    )
    try:
        document = json.loads(text)
    except json.JSONDecodeError as error:
        raise ValueError(f"PIHPS grid response is not valid JSON: {error}") from error
    rows = document.get("data") if isinstance(document, dict) else None
    if not isinstance(rows, list):
        raise TypeError("PIHPS grid response has no data array")
    national = next(
        (
            entry
            for entry in rows
            if isinstance(entry, dict)
            and entry.get("level") == 0
            and isinstance(entry.get("name"), str)
            and "semua provinsi" in entry["name"].strip().lower()
        ),
        None,
    )
    if national is None:
        return []
    points: dict[date, float] = {}
    for raw_key, raw_value in national.items():
        if raw_key in {"no", "name", "level"} or not isinstance(raw_key, str):
            continue
        if not isinstance(raw_value, str):
            continue
        cleaned = raw_value.strip()
        if not cleaned or cleaned == "-":
            continue
        try:
            day_text, month_text, year_text = raw_key.split("/")
            ts = date(int(year_text), int(month_text), int(day_text))
            number = cleaned.replace(",", "").replace(" ", "")
            value = float(number)
        except ValueError:
            continue
        if math.isfinite(value) and value > 0:
            points[ts] = value
    return sorted(points.items(), key=lambda item: item[0])


def fetch_pihps_history(
    client: Any,
    ref_id: str,
    start_date: date,
    end_date: date,
    *,
    chunk_days: int = 365,
) -> list[tuple[date, float]]:
    points: dict[date, float] = {}
    cursor = start_date
    while cursor <= end_date:
        chunk_end = min(end_date, cursor + timedelta(days=chunk_days - 1))
        query = urlencode(
            {
                "price_type_id": 1,
                "comcat_id": ref_id,
                "province_id": 0,
                "regency_id": "",
                "showKota": "false",
                "showPasar": "false",
                "tipe_laporan": 1,
                "start_date": cursor.isoformat(),
                "end_date": chunk_end.isoformat(),
            }
        )
        try:
            payload = client.fetch_text(
                f"{PIHPS_GRID_URL}?{query}",
                referer=PIHPS_HOME,
            )
        except (RuntimeError, OSError):
            if chunk_days <= 90:
                raise
            middle = cursor + timedelta(days=(chunk_end - cursor).days // 2)
            first = fetch_pihps_history(
                client, ref_id, cursor, middle, chunk_days=chunk_days // 2
            )
            second = fetch_pihps_history(
                client,
                ref_id,
                middle + timedelta(days=1),
                chunk_end,
                chunk_days=chunk_days // 2,
            )
            for ts, value in first + second:
                if start_date <= ts <= end_date:
                    points[ts] = value
            cursor = chunk_end + timedelta(days=1)
            continue
        for ts, value in parse_pihps_grid(payload):
            if start_date <= ts <= end_date:
                points[ts] = value
        cursor = chunk_end + timedelta(days=1)
    return sorted(points.items(), key=lambda item: item[0])


class PihpsClient:
    def __init__(self, timeout: float = 40.0, retries: int = 2) -> None:
        self.timeout = timeout
        self.retries = retries
        context = ssl.create_default_context(cafile=certifi.where())
        self.opener = build_opener(
            HTTPSHandler(context=context),
            HTTPCookieProcessor(CookieJar()),
        )

    def fetch_text(self, url: str, *, referer: str | None = None) -> str:
        headers = {
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/json",
        }
        if referer:
            headers["Referer"] = referer
        request = Request(url, headers=headers)
        last_error: Exception | None = None
        for attempt in range(self.retries + 1):
            try:
                with self.opener.open(request, timeout=self.timeout) as response:
                    return response.read().decode("utf-8", errors="replace")
            except (HTTPError, URLError, TimeoutError, OSError, ValueError) as error:
                last_error = error
                if attempt < self.retries:
                    time.sleep(1.5 ** (attempt + 1))
        raise LocalizedRuntimeError(
            "ingest.fetchFailed",
            f"Failed to fetch PIHPS data {url}: {last_error}",
            url=url,
            error=str(last_error),
        ) from last_error


def fetch_pihps_chart(
    client: Any, temp_id: str, commodity: str
) -> list[tuple[date, float]]:
    query = urlencode({"tempId": temp_id, "comName": commodity})
    payload = client.fetch_text(
        f"{PIHPS_CHART_URL}?{query}",
        referer=PIHPS_HOME,
    )
    return parse_pihps_chart(payload)


def ingest_pihps(
    db_path: Path | None,
    *,
    specs: Sequence[PihpsSpec] | None = None,
    client: Any | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
) -> dict[str, object]:
    selected = list(specs) if specs is not None else list(PIHPS_SPECS)
    source_client = client or PihpsClient()
    refs = parse_pihps_ref(source_client.fetch_text(PIHPS_REF_URL))
    end = end_date or _today_utc()
    if end > _today_utc() + timedelta(days=1):
        raise LocalizedValueError(
            "pihps.endInFuture", "PIHPS end date must not be in the future"
        )
    start = start_date or date(2017, 1, 1)
    if start > end:
        raise LocalizedValueError(
            "pihps.startAfterEnd", "PIHPS start date must be before the end date"
        )
    updated_at = _now_iso()
    items: list[tuple[dict[str, str], list[tuple[date, float]], str]] = []
    details: list[dict[str, object]] = []
    failed: list[dict[str, str]] = []
    for spec in selected:
        ref_id = refs.get(normalize_commodity_name(spec.commodity))
        if ref_id is None:
            failed.append(
                {
                    "series_id": spec.series_id,
                    "error": f"PIHPS commodity not found: {spec.commodity.strip()}",
                }
            )
            continue
        try:
            points = fetch_pihps_history(source_client, ref_id, start, end)
        except (RuntimeError, ValueError, TypeError, OSError) as error:
            failed.append({"series_id": spec.series_id, "error": str(error)})
            continue
        if not points:
            failed.append(
                {
                    "series_id": spec.series_id,
                    "error": "PIHPS returned no price observations",
                }
            )
            continue
        meta = {
            "id": spec.series_id,
            "lens": "A",
            "frequency": "daily",
            "title": spec.title,
            "unit": spec.unit,
            "category": "harga pangan",
            "updated_at": updated_at,
            "calendar": "trading",
        }
        items.append((meta, points, "PIHPS BI | Pasar Tradisional"))
        details.append(
            {
                "series_id": spec.series_id,
                "commodity": spec.commodity.strip(),
                "pihps_id": ref_id,
                "observations": len(points),
                "from": points[0][0].isoformat(),
                "to": points[-1][0].isoformat(),
            }
        )
    _write_series(db_path or default_db_path(), items, mode="upsert")
    return {
        "source": "PIHPS BI",
        "series": len(items),
        "observations": sum(len(points) for _, points, _ in items),
        "details": details,
        "failed": failed,
    }


TRENDS_HOME = "https://trends.google.com/trends/?geo=ID"
TRENDS_EXPLORE_URL = "https://trends.google.com/trends/api/explore"
TRENDS_MULTILINE_URL = "https://trends.google.com/trends/api/widgetdata/multiline"
TRENDS_BATCH_SIZE = 5
TRENDS_CATEGORY_SLUGS = {
    "makanan & minuman": "fnb",
    "kecantikan": "beauty",
    "kesehatan": "health",
    "ibu & bayi": "mom-baby",
}


@dataclass(frozen=True)
class TrendSpec:
    keyword: str
    category: str
    theme: str


TREND_SPECS: tuple[TrendSpec, ...] = (
    TrendSpec("kopi", "makanan & minuman", "masak-rumah"),
    TrendSpec("minyak goreng", "makanan & minuman", "masak-rumah"),
    TrendSpec("mi instan", "makanan & minuman", "masak-rumah"),
    TrendSpec("susu", "makanan & minuman", "konsumsi-harian"),
    TrendSpec("snack", "makanan & minuman", "konsumsi-harian"),
    TrendSpec("minuman kemasan", "makanan & minuman", "konsumsi-harian"),
    TrendSpec("kafe", "makanan & minuman", "makan-luar"),
    TrendSpec("restoran", "makanan & minuman", "makan-luar"),
    TrendSpec("gofood", "makanan & minuman", "makan-luar"),
    TrendSpec("refill", "makanan & minuman", "kemasan-hemat"),
    TrendSpec("sachet", "makanan & minuman", "kemasan-hemat"),
    TrendSpec("isi ulang", "makanan & minuman", "kemasan-hemat"),
    TrendSpec("parfum", "kecantikan", "lipstick-effect"),
    TrendSpec("foundation", "kecantikan", "lipstick-effect"),
    TrendSpec("lip cream", "kecantikan", "lipstick-effect"),
    TrendSpec("suplemen kecantikan", "kecantikan", "lipstick-effect"),
    TrendSpec("skincare", "kecantikan", "perawatan-diri"),
    TrendSpec("sunscreen", "kecantikan", "perawatan-diri"),
    TrendSpec("serum wajah", "kecantikan", "perawatan-diri"),
    TrendSpec("vitamin", "kesehatan", "kebutuhan-pokok"),
    TrendSpec("suplemen", "kesehatan", "kebutuhan-pokok"),
    TrendSpec("obat", "kesehatan", "kesehatan-dasar"),
    TrendSpec("imunitas", "kesehatan", "kesehatan-dasar"),
    TrendSpec("susu bayi", "ibu & bayi", "kebutuhan-pokok"),
    TrendSpec("popok bayi", "ibu & bayi", "kebutuhan-pokok"),
    TrendSpec("mpasi", "ibu & bayi", "kebutuhan-pokok"),
    TrendSpec("susu formula", "ibu & bayi", "kebutuhan-pokok"),
    TrendSpec("mainan edukasi", "ibu & bayi", "tumbuh-kembang"),
)


def slugify_ascii(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug or "item"


def trends_series_id(spec: TrendSpec) -> str:
    category = TRENDS_CATEGORY_SLUGS.get(spec.category, slugify_ascii(spec.category))
    return (
        f"a:trends:{category}:{slugify_ascii(spec.theme)}:{slugify_ascii(spec.keyword)}"
    )


class TrendsClient:
    def __init__(self, timeout: float = 40.0, retries: int = 2) -> None:
        self.timeout = timeout
        self.retries = retries
        context = ssl.create_default_context(cafile=certifi.where())
        self.opener = build_opener(
            HTTPSHandler(context=context),
            HTTPCookieProcessor(CookieJar()),
        )
        self._warmed = False
        self.headers = {
            "User-Agent": USER_AGENT,
            "Accept": "application/json,text/html,*/*",
            "Accept-Language": "id-ID,id;q=0.9,en;q=0.8",
        }

    def warm(self) -> None:
        if self._warmed:
            return
        request = Request(TRENDS_HOME, headers={**self.headers, "Accept": "text/html"})
        with self.opener.open(request, timeout=self.timeout):
            pass
        self._warmed = True

    def fetch_text(self, url: str) -> str:
        self.warm()
        last_error: Exception | None = None
        for attempt in range(self.retries + 1):
            try:
                request = Request(url, headers=self.headers)
                with self.opener.open(request, timeout=self.timeout) as response:
                    return response.read().decode("utf-8", errors="replace")
            except (HTTPError, URLError, TimeoutError, OSError, ValueError) as error:
                last_error = error
                if (
                    isinstance(error, HTTPError)
                    and error.code == 429
                    and attempt == self.retries
                ):
                    break
                if attempt < self.retries:
                    time.sleep(2.0 ** (attempt + 1))
        raise LocalizedRuntimeError(
            "ingest.fetchFailed",
            f"Failed to fetch Google Trends data {url}: {last_error}",
            url=url,
            error=str(last_error),
        ) from last_error


def parse_trends_json(payload: str) -> dict[str, Any]:
    text = payload.strip()
    if text.startswith(")]}'"):
        text = text.split("\n", 1)[1] if "\n" in text else text[4:]
    document = json.loads(text)
    if not isinstance(document, dict):
        raise TypeError("Google Trends response is not a JSON object")
    return document


def parse_trends_timeline(
    payload: str, keywords: Sequence[str]
) -> dict[str, list[tuple[date, float]]]:
    document = parse_trends_json(payload)
    default = document.get("default")
    timeline = default.get("timelineData") if isinstance(default, dict) else None
    if not isinstance(timeline, list):
        raise TypeError("Google Trends response has no timelineData")
    buckets: dict[str, dict[date, list[float]]] = {keyword: {} for keyword in keywords}
    for entry in timeline:
        if not isinstance(entry, dict):
            continue
        raw_time = entry.get("time")
        values = entry.get("value")
        if not isinstance(values, list) or raw_time is None:
            continue
        try:
            timestamp = float(str(raw_time).strip())
            ts = datetime.fromtimestamp(timestamp, UTC).date()
        except (OverflowError, OSError, ValueError):
            continue
        month = date(ts.year, ts.month, 1)
        for index, keyword in enumerate(keywords):
            if index >= len(values):
                continue
            raw_value = values[index]
            if isinstance(raw_value, bool) or raw_value is None:
                continue
            try:
                value = float(str(raw_value).strip())
            except ValueError:
                continue
            if math.isfinite(value):
                buckets[keyword].setdefault(month, []).append(value)
    result: dict[str, list[tuple[date, float]]] = {}
    for keyword in keywords:
        points: list[tuple[date, float]] = []
        for month, samples in sorted(buckets[keyword].items()):
            if not samples:
                continue
            average = sum(samples) / len(samples)
            points.append((month, average))
        if points:
            peak = max(value for _, value in points)
            if peak > 0:
                points = [
                    (ts, float(round((value / peak) * 100.0, 2)))
                    for ts, value in points
                ]
        result[keyword] = points
    return result


def fetch_trends_batch(
    client: Any,
    keywords: Sequence[str],
    *,
    geo: str,
    timeframe: str,
) -> dict[str, list[tuple[date, float]]]:
    request_payload = {
        "comparisonItem": [
            {"keyword": keyword, "geo": geo, "time": timeframe} for keyword in keywords
        ],
        "category": 0,
        "property": "",
    }
    explore_url = f"{TRENDS_EXPLORE_URL}?" + urlencode(
        {
            "hl": "id",
            "tz": "0",
            "req": json.dumps(request_payload, separators=(",", ":")),
        }
    )
    explore = parse_trends_json(client.fetch_text(explore_url))
    widgets = explore.get("widgets")
    if not isinstance(widgets, list):
        raise TypeError("Google Trends explore response has no widgets")
    timeseries = next(
        (
            widget
            for widget in widgets
            if isinstance(widget, dict) and widget.get("id") == "TIMESERIES"
        ),
        None,
    )
    if timeseries is None:
        raise ValueError("Google Trends TIMESERIES widget not found")
    multiline_url = f"{TRENDS_MULTILINE_URL}?" + urlencode(
        {
            "hl": "id",
            "tz": "0",
            "req": json.dumps(timeseries["request"], separators=(",", ":")),
            "token": timeseries["token"],
        }
    )
    return parse_trends_timeline(client.fetch_text(multiline_url), keywords)


def ingest_trends(
    db_path: Path | None,
    *,
    specs: Sequence[TrendSpec] | None = None,
    client: Any | None = None,
    geo: str = "ID",
    start_date: date | None = None,
    end_date: date | None = None,
) -> dict[str, object]:
    selected = list(specs) if specs is not None else list(TREND_SPECS)
    source_client = client or TrendsClient()
    end = end_date or _today_utc()
    if end > _today_utc() + timedelta(days=1):
        raise LocalizedValueError(
            "trends.endInFuture", "Google Trends end date must not be in the future"
        )
    start = start_date or date(2016, 1, 1)
    if start > end:
        raise LocalizedValueError(
            "trends.startAfterEnd", "Start date must be before the end date"
        )
    timeframe = f"{start.isoformat()} {end.isoformat()}"
    updated_at = _now_iso()
    items: list[tuple[dict[str, str], list[tuple[date, float]], str]] = []
    details: list[dict[str, object]] = []
    failed: list[dict[str, str]] = []
    for offset in range(0, len(selected), TRENDS_BATCH_SIZE):
        batch = selected[offset : offset + TRENDS_BATCH_SIZE]
        keywords = [spec.keyword for spec in batch]
        try:
            timelines = fetch_trends_batch(
                source_client, keywords, geo=geo, timeframe=timeframe
            )
        except (
            RuntimeError,
            ValueError,
            TypeError,
            OSError,
            json.JSONDecodeError,
        ) as error:
            for spec in batch:
                failed.append(
                    {
                        "series_id": trends_series_id(spec),
                        "error": str(error),
                    }
                )
            continue
        for spec in batch:
            points = timelines.get(spec.keyword, [])
            points = [
                (ts, value)
                for ts, value in points
                if start.replace(day=1) <= ts <= end and value >= 0
            ]
            series_id = trends_series_id(spec)
            if not points:
                failed.append(
                    {
                        "series_id": series_id,
                        "error": "Google Trends returned no data for this keyword",
                    }
                )
                continue
            meta = {
                "id": series_id,
                "lens": "A",
                "frequency": "monthly",
                "title": f"Tren pencarian {spec.keyword}",
                "unit": "indeks",
                "category": spec.category,
                "updated_at": updated_at,
                "calendar": "calendar",
            }
            source = f'Google Trends | {geo} | keyword "{spec.keyword}" | indeks relatif 0-100'
            items.append((meta, points, source))
            details.append(
                {
                    "series_id": series_id,
                    "keyword": spec.keyword,
                    "category": spec.category,
                    "theme": spec.theme,
                    "observations": len(points),
                    "from": points[0][0].isoformat(),
                    "to": points[-1][0].isoformat(),
                }
            )
        if offset + TRENDS_BATCH_SIZE < len(selected):
            time.sleep(1.0)
    _write_series(db_path or default_db_path(), items, mode="upsert")
    return {
        "source": "Google Trends",
        "geo": geo,
        "series": len(items),
        "observations": sum(len(points) for _, points, _ in items),
        "details": details,
        "failed": failed,
    }


BPS_API_BASE = "https://webapi.bps.go.id/v1/api"


def parse_bps_monthly_inflation(payload: bytes | str, year: int) -> dict[date, float]:
    text = (
        payload.decode("utf-8", errors="replace")
        if isinstance(payload, bytes)
        else payload
    )
    try:
        document = json.loads(text)
    except json.JSONDecodeError as error:
        raise ValueError(f"Invalid BPS API JSON: {error}") from error
    if not isinstance(document, dict) or document.get("status") != "OK":
        message = (
            document.get("message") if isinstance(document, dict) else "unknown error"
        )
        raise RuntimeError(f"BPS API error: {message}")
    content = document.get("datacontent")
    if not isinstance(content, dict):
        raise TypeError("BPS API response has no datacontent")
    th_id = year - 1900
    prefix = f"999910{th_id:03d}"
    rows: dict[date, float] = {}
    for key, raw in content.items():
        if not isinstance(key, str) or not key.startswith(prefix):
            continue
        suffix = key[len(prefix) :]
        if not suffix.isdigit():
            continue
        month = int(suffix)
        if (
            not 1 <= month <= 12
            or isinstance(raw, bool)
            or not isinstance(raw, (int, float))
        ):
            continue
        value = float(raw)
        if math.isfinite(value):
            rows[date(year, month, 1)] = value
    return rows


def yoy_from_monthly_rates(monthly: dict[date, float]) -> dict[date, float]:
    yoy: dict[date, float] = {}
    for ts, _ in sorted(monthly.items()):
        factor = 1.0
        complete = True
        for offset in range(11, -1, -1):
            month_index = ts.year * 12 + (ts.month - 1) - offset
            key = date(month_index // 12, month_index % 12 + 1, 1)
            rate = monthly.get(key)
            if rate is None:
                complete = False
                break
            factor *= 1.0 + rate / 100.0
        if complete:
            yoy[ts] = round((factor - 1.0) * 100.0, 2)
    return yoy


def ingest_bps(
    db_path: Path | None = None,
    *,
    api_key: str | None = None,
    start_year: int = 2016,
    fetcher: RateLimitedFetcher | None = None,
) -> dict[str, object]:
    key = (api_key or os.environ.get("BPS_API_KEY") or "").strip()
    if not key:
        raise LocalizedValueError(
            "bps.keyMissing", "BPS API key is not set in Settings"
        )
    if start_year < 2000 or start_year > _today_utc().year:
        raise LocalizedValueError("bps.startYearInvalid", "invalid BPS start year")
    client = fetcher or RateLimitedFetcher(min_interval=0.4, retries=2)
    monthly: dict[date, float] = {}
    year_end = _today_utc().year
    for year in range(start_year, year_end + 1):
        th_id = year - 1900
        url = f"{BPS_API_BASE}/list/model/data/domain/0000/var/1/th/{th_id}/key/{quote(key, safe='')}"
        payload = client.fetch(url)
        monthly.update(parse_bps_monthly_inflation(payload, year))
    if not monthly:
        raise LocalizedRuntimeError(
            "bps.noRows", "BPS API returned no national inflation rows"
        )
    yoy = yoy_from_monthly_rates(monthly)
    updated_at = _now_iso()
    items: list[tuple[dict[str, str], list[tuple[date, float]], str]] = []
    if yoy:
        meta = {
            "id": "a:makro:inflasi-ihk",
            "lens": "A",
            "frequency": "monthly",
            "title": "Inflasi IHK (YoY)",
            "unit": "%",
            "category": "makro",
            "updated_at": updated_at,
            "calendar": "calendar",
        }
        items.append(
            (
                meta,
                sorted(yoy.items()),
                "BPS | Inflasi Bulanan (M-to-M) nasional, diolah YoY",
            )
        )
    meta_mtm = {
        "id": "a:makro:inflasi-mtm",
        "lens": "A",
        "frequency": "monthly",
        "title": "Inflasi IHK (M-to-M)",
        "unit": "%",
        "category": "makro",
        "updated_at": updated_at,
        "calendar": "calendar",
    }
    items.append(
        (
            meta_mtm,
            sorted(monthly.items()),
            "BPS | Inflasi Bulanan (M-to-M) nasional",
        )
    )
    _write_series(db_path or default_db_path(), items, mode="upsert")
    return {
        "source": "BPS Web API",
        "series": len(items),
        "observations": sum(len(points) for _, points, _ in items),
        "from": min(monthly).isoformat(),
        "to": max(monthly).isoformat(),
        "yoy_observations": len(yoy),
    }


def _date_arg(value: str) -> date:
    try:
        return date.fromisoformat(value)
    except ValueError as error:
        raise argparse.ArgumentTypeError(f"invalid date: {value}") from error


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="open-fmcg-ingest",
        description="Ingest data pasar nyata ke DuckDB lokal (Yahoo Finance, CSV, watchlist SKU).",
        epilog=(
            "CSV wajib memiliki kolom ts (YYYY-MM-DD) dan value; series_id harus diawali "
            "'a:'/'b:'/'c:' sesuai lensa. Watchlist adalah JSON array objek dengan field "
            "series_id (diawali 'c:sku:'), title, unit, url, dan category opsional."
        ),
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    yahoo = subparsers.add_parser(
        "yahoo", help="Ambil harga harian dari Yahoo Finance (adjclose bila ada)"
    )
    yahoo.add_argument("--db", type=Path, default=default_db_path())
    yahoo.add_argument("--symbols", help="Daftar simbol dipisah koma (default: semua)")
    yahoo.add_argument("--range", dest="range_", default="10y")

    csv_parser = subparsers.add_parser(
        "csv", help="Impor satu seri dari CSV (kolom ts,value)"
    )
    csv_parser.add_argument("--db", type=Path, default=default_db_path())
    csv_parser.add_argument("--file", type=Path, required=True)
    csv_parser.add_argument("--series-id", required=True)
    csv_parser.add_argument("--lens", choices=LENSES, required=True)
    csv_parser.add_argument("--frequency", choices=FREQUENCIES, required=True)
    csv_parser.add_argument("--title", required=True)
    csv_parser.add_argument("--unit", required=True)
    csv_parser.add_argument("--source", default="CSV import")
    csv_parser.add_argument("--category", default="")
    csv_parser.add_argument(
        "--calendar",
        choices=("trading", "calendar"),
        default="calendar",
        help="Kalender annualisasi: trading (252) atau calendar (365).",
    )

    sku = subparsers.add_parser(
        "sku", help="Scrape harga SKU dari watchlist JSON-LD/metadata"
    )
    sku.add_argument("--db", type=Path, default=default_db_path())
    sku.add_argument("--watchlist", type=Path, required=True)
    sku.add_argument("--date", type=_date_arg, default=None)
    pihps = subparsers.add_parser(
        "pihps",
        help="Ambil histori harga pangan harian nyata dari PIHPS Bank Indonesia",
    )
    pihps.add_argument("--db", type=Path, default=default_db_path())
    pihps.add_argument("--start", type=_date_arg, default=None)
    pihps.add_argument("--end", type=_date_arg, default=None)
    trends = subparsers.add_parser(
        "trends", help="Ambil indeks minat pencarian publik Google Trends per kategori"
    )
    trends.add_argument("--db", type=Path, default=default_db_path())
    trends.add_argument("--geo", default="ID")
    trends.add_argument("--start", type=_date_arg, default=None)
    trends.add_argument("--end", type=_date_arg, default=None)
    bps = subparsers.add_parser("bps", help="Fetch national inflation from BPS Web API")
    bps.add_argument("--db", type=Path, default=default_db_path())
    bps.add_argument("--start-year", type=int, default=2016)
    financials = subparsers.add_parser(
        "financials",
        help="Ambil pendapatan dan laba bersih kuartalan emiten dari IDNFinancials",
    )
    financials.add_argument("--db", type=Path, default=default_db_path())
    financials.add_argument(
        "--tickers",
        help="Daftar ticker dipisah koma (default: ICBP,INDF,UNVR,MYOR,KLBF)",
    )

    args = parser.parse_args(argv)
    try:
        if args.command == "yahoo":
            symbols = (
                [item.strip() for item in args.symbols.split(",") if item.strip()]
                if args.symbols
                else None
            )
            summary = ingest_yahoo(args.db, symbols, range_=args.range_)
        elif args.command == "csv":
            summary = ingest_csv(
                args.db,
                args.file,
                series_id=args.series_id,
                lens=args.lens,
                frequency=args.frequency,
                title=args.title,
                unit=args.unit,
                source=args.source,
                category=args.category,
                calendar=args.calendar,
            )
        elif args.command == "pihps":
            summary = ingest_pihps(args.db, start_date=args.start, end_date=args.end)
        elif args.command == "trends":
            summary = ingest_trends(
                args.db,
                geo=args.geo,
                start_date=args.start,
                end_date=args.end,
            )
        elif args.command == "bps":
            summary = ingest_bps(args.db, start_year=args.start_year)
        elif args.command == "financials":
            tickers = (
                [item.strip() for item in args.tickers.split(",") if item.strip()]
                if args.tickers
                else None
            )
            summary = ingest_financials(args.db, tickers)
        else:
            summary = ingest_sku(args.db, args.watchlist, as_of=args.date)
    except CLI_ERRORS as error:
        report_error("ingest", error)
        return 1
    print(json.dumps(summary, indent=2))
    if args.command in {"sku", "pihps", "trends", "financials"} and summary.get(
        "failed"
    ):
        return 1
    return 0
