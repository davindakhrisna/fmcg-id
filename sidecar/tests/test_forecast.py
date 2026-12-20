import calendar
from datetime import date
from pathlib import Path

import duckdb
import pytest
from open_fmcg_forecast.forecast import add_months, future_periods, run_forecast
from open_fmcg_forecast.model import QUANTILE_KEYS
from open_fmcg_forecast.seed import run_seed


def test_add_months_handles_year_rollover() -> None:
    assert add_months(date(2026, 11, 1), 3) == date(2027, 2, 1)
    assert add_months(date(2026, 12, 1), 1) == date(2027, 1, 1)


def test_future_periods_anchors_to_period_start() -> None:
    assert future_periods(date(2026, 12, 19), "daily", 2) == [
        date(2026, 12, 20),
        date(2026, 12, 21),
    ]
    assert future_periods(date(2026, 11, 1), "monthly", 2) == [
        date(2026, 12, 1),
        date(2027, 1, 1),
    ]
    assert future_periods(date(2026, 11, 30), "monthly", 2) == [
        date(2026, 12, 1),
        date(2027, 1, 1),
    ]
    assert future_periods(date(2026, 9, 30), "quarterly", 3) == [
        date(2026, 10, 1),
        date(2027, 1, 1),
        date(2027, 4, 1),
    ]
    assert future_periods(date(2026, 2, 14), "quarterly", 2) == [
        date(2026, 4, 1),
        date(2026, 7, 1),
    ]
    assert future_periods(date(2026, 12, 18), "daily", 2, skip_weekends=True) == [
        date(2026, 12, 21),
        date(2026, 12, 22),
    ]
    assert future_periods(date(2026, 12, 16), "daily", 3, skip_weekends=True) == [
        date(2026, 12, 17),
        date(2026, 12, 18),
        date(2026, 12, 21),
    ]
    with pytest.raises(ValueError):
        future_periods(date(2026, 1, 1), "weekly", 1)


class FakeModel:
    model_name = "fake-timesfm"

    def __init__(self, _path: Path, threads: int = 2) -> None:
        self.threads = threads
        self.calls: list[tuple[int, int]] = []

    def forecast(self, values: list[float], horizon: int) -> list[dict[str, float]]:
        self.calls.append((len(values), horizon))
        last = values[-1]
        return [
            {
                key: last + index + position * 0.1
                for position, key in enumerate(QUANTILE_KEYS)
            }
            for index in range(horizon)
        ]


def test_run_forecast_skips_short_series_and_writes_quantiles(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "open-fmcg.duckdb"
    run_seed(db_path, as_of=date(2026, 12, 19))
    monkeypatch.setattr("open_fmcg_forecast.forecast.TimesFmOnnx", FakeModel)

    summary = run_forecast(
        db_path=db_path,
        model_path=tmp_path / "unused.onnx",
        series_ids=[
            "a:pangan:beras-medium",
            "a:makro:inflasi-ihk",
            "b:ICBP:pendapatan",
            "c:sku:indomie-goreng-85g",
        ],
    )
    assert summary["series"] == 2
    assert summary["points"] == 42
    assert summary["horizons"] == {"daily": 30, "monthly": 12}
    skipped = summary["skipped"]
    assert isinstance(skipped, list)
    assert {item["series_id"] for item in skipped} == {
        "b:ICBP:pendapatan",
        "c:sku:indomie-goreng-85g",
    }
    assert all(item["reason"] == "insufficient_history" for item in skipped)
    assert all(item["required"] == 128 for item in skipped)

    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        rows = conn.execute(
            "SELECT series_id, ts, horizon, q10, q90, model FROM forecasts "
            "WHERE series_id = 'a:pangan:beras-medium' ORDER BY ts"
        ).fetchall()
        assert len(rows) == 30
        assert [row[1] for row in rows[:2]] == [
            date(2026, 12, 20),
            date(2026, 12, 21),
        ]
        assert [row[2] for row in rows[:2]] == [1, 2]
        assert all(row[4] > row[3] for row in rows)
        assert rows[0][5] == "fake-timesfm"

        monthly = conn.execute(
            "SELECT ts FROM forecasts WHERE series_id = 'a:makro:inflasi-ihk' ORDER BY ts"
        ).fetchall()
        assert [row[0] for row in monthly[:2]] == [
            date(2026, 12, 1),
            date(2027, 1, 1),
        ]
        assert len(monthly) == 12

        skipped_counts = dict(
            conn.execute(
                "SELECT series_id, COUNT(*) FROM forecasts "
                "WHERE series_id IN ('b:ICBP:pendapatan', 'c:sku:indomie-goreng-85g') "
                "GROUP BY series_id"
            ).fetchall()
        )
        assert skipped_counts == {}
    finally:
        conn.close()

    again = run_forecast(
        db_path=db_path,
        model_path=tmp_path / "unused.onnx",
        series_ids=["a:pangan:beras-medium"],
    )
    assert again["points"] == 30
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        count = conn.execute("SELECT COUNT(*) FROM forecasts").fetchone()[0]
        assert count == 42
    finally:
        conn.close()


def _quarter_end(index: int) -> date:
    year = index // 4
    month = (index % 4) * 3 + 3
    return date(year, month, calendar.monthrange(year, month)[1])


def test_run_forecast_quarterly_accepts_quarter_end_timestamps(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "quarterly.duckdb"
    end_index = 2026 * 4 + 2
    start_index = end_index - 139
    conn = duckdb.connect(str(db_path))
    conn.execute(
        "CREATE TABLE series (id VARCHAR, lens VARCHAR, frequency VARCHAR, title VARCHAR, "
        "unit VARCHAR, source VARCHAR, category VARCHAR, updated_at VARCHAR)"
    )
    conn.execute("CREATE TABLE observations (series_id VARCHAR, ts DATE, value DOUBLE)")
    conn.execute(
        "INSERT INTO series VALUES ('b:TEST:pendapatan', 'B', 'quarterly', 'Test', "
        "'IDR miliar', 'test', 'laporan keuangan', '2026-12-19T00:00:00Z')"
    )
    rows = [
        ("b:TEST:pendapatan", _quarter_end(index), 1000.0 + index)
        for index in range(start_index, end_index + 1)
    ]
    conn.executemany("INSERT INTO observations VALUES (?, ?, ?)", rows)
    conn.close()

    monkeypatch.setattr("open_fmcg_forecast.forecast.TimesFmOnnx", FakeModel)
    summary = run_forecast(db_path=db_path, model_path=tmp_path / "unused.onnx")
    assert summary["series"] == 1
    assert summary["points"] == 8
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        dates = [
            row[0]
            for row in conn.execute("SELECT ts FROM forecasts ORDER BY ts").fetchall()
        ]
        assert dates[:3] == [
            date(2026, 10, 1),
            date(2027, 1, 1),
            date(2027, 4, 1),
        ]
        assert len(dates) == 8
    finally:
        conn.close()


def test_run_forecast_rejects_unknown_series(tmp_path: Path) -> None:
    db_path = tmp_path / "open-fmcg.duckdb"
    run_seed(db_path, as_of=date(2026, 12, 19))
    with pytest.raises(ValueError, match="Unknown series"):
        run_forecast(
            db_path=db_path,
            model_path=tmp_path / "missing-model.onnx",
            series_ids=["does:not:exist"],
        )


def test_run_forecast_uses_trading_days_for_weekday_only_daily_series(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "trading.duckdb"
    conn = duckdb.connect(str(db_path))
    conn.execute(
        "CREATE TABLE series (id VARCHAR, lens VARCHAR, frequency VARCHAR, title VARCHAR, "
        "unit VARCHAR, source VARCHAR, category VARCHAR, updated_at VARCHAR)"
    )
    conn.execute("CREATE TABLE observations (series_id VARCHAR, ts DATE, value DOUBLE)")
    conn.execute(
        "INSERT INTO series VALUES ('b:TEST:harga', 'B', 'daily', 'Test', "
        "'IDR/share', 'test', 'saham', '2026-12-19T00:00:00Z')"
    )
    trading_days: list[date] = []
    cursor = date(2026, 12, 18)
    while len(trading_days) < 140:
        if cursor.weekday() < 5:
            trading_days.append(cursor)
        cursor -= __import__("datetime").timedelta(days=1)
    trading_days.reverse()
    conn.executemany(
        "INSERT INTO observations VALUES ('b:TEST:harga', ?, ?)",
        [(day, 1000.0 + index) for index, day in enumerate(trading_days)],
    )
    conn.close()

    monkeypatch.setattr("open_fmcg_forecast.forecast.TimesFmOnnx", FakeModel)
    summary = run_forecast(db_path=db_path, model_path=tmp_path / "unused.onnx")
    assert summary["points"] == 30
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        dates = [
            row[0]
            for row in conn.execute("SELECT ts FROM forecasts ORDER BY ts").fetchall()
        ]
        assert all(day.weekday() < 5 for day in dates)
        assert dates[0] == date(2026, 12, 21)
        cursor = date(2026, 12, 21)
        expected: list[date] = []
        while len(expected) < 30:
            if cursor.weekday() < 5:
                expected.append(cursor)
            cursor += __import__("datetime").timedelta(days=1)
        assert dates == expected
    finally:
        conn.close()
