from __future__ import annotations

import json
import math
import re
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import duckdb
import numpy as np
import polars as pl

from .calendar_id import (
    LEBARAN_DATES,
    CalendarEvent,
    calendar_events,
    daily_event_pressure,
)
from .config import default_db_path
from .db import open_database
from .errors import LocalizedRuntimeError, LocalizedValueError
from .forecast import add_months

SCHEMA_SQL = """
CREATE OR REPLACE TABLE series (
  id VARCHAR PRIMARY KEY,
  lens VARCHAR NOT NULL,
  frequency VARCHAR NOT NULL,
  title VARCHAR NOT NULL,
  unit VARCHAR NOT NULL,
  source VARCHAR NOT NULL,
  category VARCHAR NOT NULL,
  updated_at VARCHAR NOT NULL,
  calendar VARCHAR NOT NULL DEFAULT ''
);
ALTER TABLE series ADD COLUMN IF NOT EXISTS calendar VARCHAR DEFAULT '';
CREATE OR REPLACE TABLE observations (
  series_id VARCHAR NOT NULL,
  ts DATE NOT NULL,
  value DOUBLE NOT NULL,
  PRIMARY KEY (series_id, ts)
);
CREATE OR REPLACE TABLE forecasts (
  series_id VARCHAR NOT NULL,
  ts DATE NOT NULL,
  horizon INTEGER NOT NULL,
  q10 DOUBLE NOT NULL,
  q20 DOUBLE NOT NULL,
  q30 DOUBLE NOT NULL,
  q40 DOUBLE NOT NULL,
  q50 DOUBLE NOT NULL,
  q60 DOUBLE NOT NULL,
  q70 DOUBLE NOT NULL,
  q80 DOUBLE NOT NULL,
  q90 DOUBLE NOT NULL,
  model VARCHAR NOT NULL,
  generated_at VARCHAR NOT NULL,
  PRIMARY KEY (series_id, ts)
);
CREATE OR REPLACE TABLE calendar_events (
  ts DATE NOT NULL,
  kind VARCHAR NOT NULL,
  label VARCHAR NOT NULL,
  PRIMARY KEY (ts, kind)
);
"""


def date_range(start: date, end: date) -> list[date]:
    return [start + timedelta(days=offset) for offset in range((end - start).days + 1)]


def month_starts(start: date, end_exclusive: date) -> list[date]:
    months: list[date] = []
    cursor = date(start.year, start.month, 1)
    limit = date(end_exclusive.year, end_exclusive.month, 1)
    while cursor < limit:
        months.append(cursor)
        cursor = add_months(cursor, 1)
    return months


def quarter_starts(start: date, as_of: date) -> list[date]:
    quarters: list[date] = []
    cursor = date(start.year, ((start.month - 1) // 3) * 3 + 1, 1)
    while True:
        quarter_end = add_months(cursor, 3) - timedelta(days=1)
        if quarter_end > as_of:
            break
        quarters.append(cursor)
        cursor = add_months(cursor, 3)
    return quarters


def ar1(rng: np.random.Generator, n: int, rho: float, sigma: float) -> np.ndarray:
    values = np.zeros(n)
    shocks = rng.normal(0.0, sigma, n)
    for index in range(1, n):
        values[index] = rho * values[index - 1] + shocks[index]
    return values


def price_path(
    rng: np.random.Generator,
    n: int,
    base: float,
    annual_drift: float,
    volatility: float,
    pressure: np.ndarray | None = None,
    pressure_weight: float = 0.0,
    digits: int = 0,
) -> list[float]:
    years = np.arange(n) / 365.25
    trend = base * ((1.0 + annual_drift) ** years)
    multiplier = (
        1.0 + ar1(rng, n, 0.965, volatility) + rng.normal(0.0, volatility * 0.35, n)
    )
    if pressure is not None and pressure_weight:
        multiplier = multiplier + pressure * pressure_weight
    values = trend * np.clip(multiplier, 0.35, 3.0)
    return [float(round(value, digits)) for value in values]


def equity_path(
    rng: np.random.Generator,
    n: int,
    start_price: float,
    annual_drift: float,
    annual_vol: float,
    market: np.ndarray,
) -> list[float]:
    step = 1.0 / 252.0
    returns = annual_drift * step + annual_vol * np.sqrt(step) * (
        0.62 * market + 0.78 * rng.normal(0.0, 1.0, n)
    )
    prices = start_price * np.cumprod(1.0 + returns)
    return [float(round(value / 25.0) * 25) for value in prices]


def month_event_flags(months: list[date]) -> tuple[np.ndarray, np.ndarray]:
    lebaran_months = {(item.year, item.month) for item in LEBARAN_DATES}
    lebaran = np.array(
        [1.0 if (item.year, item.month) in lebaran_months else 0.0 for item in months]
    )
    nataru = np.array([1.0 if item.month == 12 else 0.0 for item in months])
    return lebaran, nataru


def generate_seed(db_path: Path, as_of: date, *, force: bool = False) -> dict[str, int]:
    if as_of < date(2016, 1, 1):
        raise ValueError("as_of must be on or after 2016-01-01")
    if as_of > datetime.now(UTC).date() + timedelta(days=1):
        raise LocalizedValueError("seed.dateFuture", "as_of must not be in the future")
    rng = np.random.default_rng(20261219)
    series_rows: list[tuple[str, str, str, str, str, str, str, str]] = []
    observations: list[tuple[str, date, float]] = []
    updated_at = f"{as_of.isoformat()}T00:00:00Z"

    def add_series(
        series_id: str,
        lens: str,
        frequency: str,
        title: str,
        unit: str,
        source: str,
        category: str,
        calendar: str | None = None,
    ) -> None:
        if calendar is None:
            if frequency == "daily":
                calendar = (
                    "trading"
                    if lens == "B" or series_id.startswith(("a:global:", "a:pangan:"))
                    else "calendar"
                )
                if series_id.startswith("a:pangan:"):
                    calendar = "trading"
            else:
                calendar = "calendar"
        series_rows.append(
            (
                series_id,
                lens,
                frequency,
                title,
                unit,
                source,
                category,
                updated_at,
                calendar,
            )
        )

    def add_points(series_id: str, dates: list[date], values: list[float]) -> None:
        if len(dates) != len(values):
            raise ValueError("dates and values length mismatch")
        observations.extend(
            (series_id, ts, float(value))
            for ts, value in zip(dates, values, strict=True)
        )

    # Lens A: daily food prices, commodities, FX
    daily_dates = date_range(date(2016, 1, 1), as_of)
    pressure = np.asarray(daily_event_pressure(daily_dates))

    add_series(
        "a:pangan:beras-medium",
        "A",
        "daily",
        "Beras medium",
        "IDR/kg",
        "PIHPS BI (sample)",
        "harga pangan",
    )
    add_points(
        "a:pangan:beras-medium",
        daily_dates,
        price_path(rng, len(daily_dates), 10800, 0.036, 0.004, pressure, 0.035),
    )

    add_series(
        "a:pangan:cabai-merah",
        "A",
        "daily",
        "Cabai merah keriting",
        "IDR/kg",
        "PIHPS BI (sample)",
        "harga pangan",
    )
    add_points(
        "a:pangan:cabai-merah",
        daily_dates,
        price_path(rng, len(daily_dates), 36000, 0.055, 0.022, pressure, 0.16),
    )

    add_series(
        "a:pangan:telur-ayam",
        "A",
        "daily",
        "Telur ayam ras",
        "IDR/kg",
        "PIHPS BI (sample)",
        "harga pangan",
    )
    add_points(
        "a:pangan:telur-ayam",
        daily_dates,
        price_path(rng, len(daily_dates), 21500, 0.038, 0.008, pressure, 0.07),
    )

    add_series(
        "a:pangan:minyak-goreng",
        "A",
        "daily",
        "Minyak goreng curah",
        "IDR/liter",
        "PIHPS BI (sample)",
        "harga pangan",
    )
    add_points(
        "a:pangan:minyak-goreng",
        daily_dates,
        price_path(rng, len(daily_dates), 12200, 0.042, 0.006, pressure, 0.045),
    )

    add_series(
        "a:global:usd-idr",
        "A",
        "daily",
        "Kurs USD/IDR (JISDOR)",
        "IDR/USD",
        "BI JISDOR (sample)",
        "komoditas global & kurs",
    )
    add_points(
        "a:global:usd-idr",
        daily_dates,
        price_path(rng, len(daily_dates), 13500, 0.021, 0.0045, None, 0.0),
    )

    add_series(
        "a:global:cpo",
        "A",
        "daily",
        "CPO (minyak sawit mentah)",
        "USD/ton",
        "Bursa global (sample)",
        "komoditas global & kurs",
    )
    add_points(
        "a:global:cpo",
        daily_dates,
        price_path(rng, len(daily_dates), 640, 0.052, 0.016, None, 0.0, digits=1),
    )

    add_series(
        "a:global:gandum",
        "A",
        "daily",
        "Gandum (wheat)",
        "US cents/bushel",
        "Bursa global (sample)",
        "komoditas global & kurs",
    )
    add_points(
        "a:global:gandum",
        daily_dates,
        price_path(rng, len(daily_dates), 455, 0.018, 0.013, None, 0.0, digits=1),
    )

    add_series(
        "a:global:gula",
        "A",
        "daily",
        "Gula mentah (sugar #11)",
        "US cents/lb",
        "Bursa global (sample)",
        "komoditas global & kurs",
    )
    add_points(
        "a:global:gula",
        daily_dates,
        price_path(rng, len(daily_dates), 16.5, 0.022, 0.015, None, 0.0, digits=2),
    )

    add_series(
        "a:global:kopi-arabika",
        "A",
        "daily",
        "Kopi arabika",
        "US cents/lb",
        "Bursa global (sample)",
        "komoditas global & kurs",
    )
    add_points(
        "a:global:kopi-arabika",
        daily_dates,
        price_path(rng, len(daily_dates), 145, 0.06, 0.018, None, 0.0, digits=1),
    )

    # Lens A: monthly macro
    months = month_starts(date(2016, 1, 1), date(as_of.year, as_of.month, 1))
    if not months:
        months = [date(as_of.year, as_of.month, 1)]
    lebaran_flag, nataru_flag = month_event_flags(months)
    month_index = np.arange(len(months))

    add_series(
        "a:makro:inflasi-ihk",
        "A",
        "monthly",
        "Inflasi IHK (YoY)",
        "%",
        "BPS (sample)",
        "makro",
    )
    inflation = (
        3.35
        + 0.5 * np.sin(month_index * 2.0 * np.pi / 12.0 + 0.4)
        + 0.75 * lebaran_flag
        + 0.2 * nataru_flag
        - 0.0075 * month_index
        + ar1(rng, len(months), 0.55, 0.12)
    )
    add_points(
        "a:makro:inflasi-ihk",
        months,
        [float(round(value, 2)) for value in np.clip(inflation, 1.2, 6.5)],
    )

    add_series(
        "a:makro:indeks-penjualan-riil",
        "A",
        "monthly",
        "Indeks Penjualan Riil (IPR)",
        "indeks",
        "BI (sample)",
        "makro",
    )
    ipr = (
        152.0
        * np.exp(0.0022 * month_index)
        * (
            1.0
            + 0.05 * lebaran_flag
            + 0.035 * nataru_flag
            + ar1(rng, len(months), 0.5, 0.012)
        )
    )
    add_points(
        "a:makro:indeks-penjualan-riil", months, [float(round(v, 1)) for v in ipr]
    )

    add_series(
        "a:makro:survei-konsumen",
        "A",
        "monthly",
        "Survei Konsumen (SK)",
        "indeks",
        "BI (sample)",
        "makro",
    )
    consumer = (
        101.0
        + 0.17 * month_index
        + 4.2 * np.sin(month_index * 2.0 * np.pi / 12.0 + 1.0)
        + 2.6 * lebaran_flag
        - 1.8 * nataru_flag
        + ar1(rng, len(months), 0.45, 0.9)
    )
    add_points(
        "a:makro:survei-konsumen", months, [float(round(v, 1)) for v in consumer]
    )

    # Lens B: IDX FMCG daily prices
    market = rng.normal(0.0, 1.0, len(daily_dates))
    equities = [
        ("ICBP", "Indofood CBP Sukses Makmur", 8200, 0.055, 0.19),
        ("INDF", "Indofood Sukses Makmur", 6200, 0.045, 0.21),
        ("UNVR", "Unilever Indonesia", 38000, -0.055, 0.21),
        ("MYOR", "Mayora Indah", 2100, 0.075, 0.24),
        ("KLBF", "Kalbe Farma", 1350, 0.035, 0.22),
    ]
    for ticker, name, start_price, drift, vol in equities:
        series_id = f"b:{ticker}:harga"
        add_series(
            series_id,
            "B",
            "daily",
            f"{ticker} - {name}",
            "IDR/share",
            "BEI (sample)",
            "saham",
        )
        add_points(
            series_id,
            daily_dates,
            equity_path(rng, len(daily_dates), start_price, drift, vol, market),
        )

    # Lens B: quarterly financials
    quarters = quarter_starts(date(2016, 1, 1), as_of)
    if not quarters:
        quarters = [date(2016, 1, 1)]
    seasonality = np.array([0.95, 1.0, 1.02, 1.07])
    financials = [
        ("ICBP", 2800.0, 0.115, 0.055),
        ("INDF", 4400.0, 0.065, 0.045),
        ("UNVR", 2500.0, 0.155, 0.02),
        ("MYOR", 1500.0, 0.065, 0.065),
        ("KLBF", 1300.0, 0.105, 0.05),
    ]
    for ticker, base_revenue, margin, growth in financials:
        count = len(quarters)
        noise = ar1(rng, count, 0.35, 0.02)
        growth_index = np.arange(count) / 4.0
        revenue = (
            base_revenue
            * np.exp(growth * growth_index)
            * seasonality[[(quarter.month - 1) // 3 for quarter in quarters]]
            * (1.0 + noise)
        )
        net_income = (
            revenue
            * margin
            * (1.0 + 0.0006 * np.arange(count) + ar1(rng, count, 0.3, 0.025))
        )
        revenue_id = f"b:{ticker}:pendapatan"
        income_id = f"b:{ticker}:laba-bersih"
        add_series(
            revenue_id,
            "B",
            "quarterly",
            f"{ticker} - Pendapatan kuartalan",
            "IDR miliar",
            "Laporan keuangan BEI (sample)",
            "laporan keuangan",
        )
        add_series(
            income_id,
            "B",
            "quarterly",
            f"{ticker} - Laba bersih kuartalan",
            "IDR miliar",
            "Laporan keuangan BEI (sample)",
            "laporan keuangan",
        )
        add_points(revenue_id, quarters, [float(round(value, 1)) for value in revenue])
        add_points(
            income_id, quarters, [float(round(value, 1)) for value in net_income]
        )

    # Lens C: daily SKU watchlist (short demo history)
    sku_dates = date_range(as_of - timedelta(days=29), as_of)
    sku_index = np.arange(len(sku_dates))
    skus = [
        ("indomie-goreng-85g", "Indomie Goreng 85g", "IDR/pcs", 3450.0, 0.0008),
        ("aqua-600ml", "Aqua 600ml", "IDR/botol", 3950.0, 0.0004),
        ("ultra-milk-1l", "Ultra Milk 1L", "IDR/karton", 19200.0, 0.0006),
        ("lifebuoy-110g", "Lifebuoy Sabun 110g", "IDR/pcs", 5150.0, 0.0005),
        ("kapal-api-380g", "Kapal Api 380g", "IDR/pack", 18300.0, 0.0007),
    ]
    for slug, title, unit, base_price, drift in skus:
        series_id = f"c:sku:{slug}"
        add_series(
            series_id,
            "C",
            "daily",
            title,
            unit,
            "Watchlist marketplace (seed demo)",
            "SKU ritel",
        )
        noise = ar1(rng, len(sku_dates), 0.4, 0.006)
        values = base_price * (1.0 + drift * sku_index) * (1.0 + noise)
        promo_days = {8, 22}
        values = [
            value * (0.91 if index in promo_days else 1.0)
            for index, value in enumerate(values)
        ]
        add_points(
            series_id, sku_dates, [float(round(value / 50.0) * 50) for value in values]
        )

    event_end = date(as_of.year + 4, 12, 31)
    events = calendar_events(date(2016, 1, 1), event_end)

    _write_seed(db_path, series_rows, observations, events, force)
    return {
        "series": len(series_rows),
        "observations": len(observations),
        "events": len(events),
    }


def _insert_frame(
    conn: duckdb.DuckDBPyConnection, table: str, frame: pl.DataFrame
) -> None:
    view = f"_seed_{table}"
    conn.register(view, frame)
    try:
        conn.execute(f"INSERT INTO {table} SELECT * FROM {view}")
    finally:
        conn.unregister(view)


def _existing_has_data(db_path: Path) -> bool:
    if not db_path.exists() or db_path.stat().st_size == 0:
        return False
    with open_database(db_path, read_only=True) as conn:
        tables = {
            str(row[0])
            for row in conn.execute(
                "SELECT table_name FROM information_schema.tables"
            ).fetchall()
        }
        if "series" not in tables:
            return False
        count = conn.execute("SELECT COUNT(*) FROM series").fetchone()
    return bool(count and count[0])


def _write_seed(
    db_path: Path,
    series_rows: list[tuple[str, str, str, str, str, str, str, str, str]],
    observations: list[tuple[str, date, float]],
    events: list[CalendarEvent],
    force: bool,
) -> None:
    if not force and _existing_has_data(db_path):
        message = (
            f"Database {db_path} already contains data. "
            "Run with --force to overwrite it."
        )
        raise LocalizedRuntimeError("seed.databaseHasData", message, path=str(db_path))
    series_frame = pl.DataFrame(
        series_rows,
        schema=[
            "id",
            "lens",
            "frequency",
            "title",
            "unit",
            "source",
            "category",
            "updated_at",
            "calendar",
        ],
        orient="row",
    )
    observations_frame = pl.DataFrame(
        observations,
        schema={"series_id": pl.Utf8, "ts": pl.Date, "value": pl.Float64},
        orient="row",
    )
    events_frame = pl.DataFrame(
        [(event.ts, event.kind, event.label) for event in events],
        schema={"ts": pl.Date, "kind": pl.Utf8, "label": pl.Utf8},
        orient="row",
    )
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with open_database(db_path) as conn:
        conn.execute("BEGIN TRANSACTION")
        try:
            conn.execute(SCHEMA_SQL)
            _insert_frame(conn, "series", series_frame)
            _insert_frame(conn, "observations", observations_frame)
            _insert_frame(conn, "calendar_events", events_frame)
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise


_SEED_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_SEED_QUANTILES = ("q10", "q20", "q30", "q40", "q50", "q60", "q70", "q80", "q90")
_SAMPLE_MARKERS = ("(sample)", "(seed demo)")


def _seed_text(
    value: object, label: str, *, max_length: int = 200, allow_empty: bool = False
) -> str:
    if not isinstance(value, str):
        raise TypeError(f"seed {label} must be a string")
    text = value.strip()
    if (not text and not allow_empty) or len(text) > max_length:
        raise ValueError(f"seed {label} is empty or too long")
    if any(ord(ch) < 32 for ch in text):
        raise ValueError(f"seed {label} contains control characters")
    return text


def _seed_date(value: object, label: str) -> date:
    text = _seed_text(value, label, max_length=10)
    if not _SEED_DATE_RE.fullmatch(text):
        raise ValueError(f"seed {label} must be YYYY-MM-DD")
    return date.fromisoformat(text)


def _seed_number(value: object, label: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise TypeError(f"seed {label} must be a finite number")
    number = float(value)
    if not math.isfinite(number):
        raise ValueError(f"seed {label} must be a finite number")
    return number


def _load_seed_snapshot(
    conn: duckdb.DuckDBPyConnection, seed_path: Path
) -> dict[str, int]:
    payload = json.loads(seed_path.read_text(encoding="utf-8"))
    if not isinstance(payload, dict) or payload.get("snapshot_version") != 1:
        raise ValueError("seed snapshot must be a version 1 JSON object")
    raw_series = payload.get("series")
    raw_observations = payload.get("observations")
    raw_forecasts = payload.get("forecasts", [])
    raw_events = payload.get("events", [])
    if not isinstance(raw_series, list) or not raw_series:
        raise ValueError("seed snapshot must contain series")
    if not isinstance(raw_observations, list):
        raise TypeError("seed snapshot observations must be an array")
    if not isinstance(raw_forecasts, list):
        raise TypeError("seed snapshot forecasts must be an array")
    if not isinstance(raw_events, list):
        raise TypeError("seed snapshot events must be an array")
    series_rows: list[tuple[object, ...]] = []
    series_ids: set[str] = set()
    for index, item in enumerate(raw_series):
        if not isinstance(item, dict):
            raise TypeError(f"seed series[{index}] must be an object")
        series_id = _seed_text(item.get("id"), f"series[{index}].id", max_length=81)
        if series_id in series_ids:
            raise ValueError(f"duplicate seed series id: {series_id}")
        lens = _seed_text(item.get("lens"), f"series[{index}].lens", max_length=1)
        frequency = _seed_text(
            item.get("frequency"), f"series[{index}].frequency", max_length=16
        )
        if lens not in ("A", "B", "C"):
            raise ValueError(f"invalid seed series lens: {lens}")
        if frequency not in ("daily", "monthly", "quarterly"):
            raise ValueError(f"invalid seed series frequency: {frequency}")
        source = _seed_text(
            item.get("source"), f"series[{index}].source", max_length=200
        )
        if any(marker in source.lower() for marker in _SAMPLE_MARKERS):
            raise ValueError(f"seed snapshot contains sample data: {series_id}")
        calendar = item.get("calendar") or ""
        if calendar not in ("", "calendar", "trading"):
            raise ValueError(f"invalid seed series calendar: {calendar}")
        series_rows.append(
            (
                series_id,
                lens,
                frequency,
                _seed_text(item.get("title"), f"series[{index}].title", max_length=200),
                _seed_text(item.get("unit"), f"series[{index}].unit", max_length=80),
                source,
                _seed_text(
                    item.get("category"),
                    f"series[{index}].category",
                    max_length=200,
                    allow_empty=True,
                ),
                _seed_text(
                    item.get("updated_at"), f"series[{index}].updated_at", max_length=40
                ),
                calendar,
            )
        )
        series_ids.add(series_id)
    observation_rows: list[tuple[object, ...]] = []
    for index, item in enumerate(raw_observations):
        if not isinstance(item, dict):
            raise TypeError(f"seed observations[{index}] must be an object")
        series_id = _seed_text(
            item.get("series_id"), f"observations[{index}].series_id", max_length=81
        )
        if series_id not in series_ids:
            raise ValueError(f"seed observation references unknown series: {series_id}")
        observation_rows.append(
            (
                series_id,
                _seed_date(item.get("ts"), f"observations[{index}].ts"),
                _seed_number(item.get("value"), f"observations[{index}].value"),
            )
        )
    forecast_rows: list[tuple[object, ...]] = []
    for index, item in enumerate(raw_forecasts):
        if not isinstance(item, dict):
            raise TypeError(f"seed forecasts[{index}] must be an object")
        series_id = _seed_text(
            item.get("series_id"), f"forecasts[{index}].series_id", max_length=81
        )
        if series_id not in series_ids:
            raise ValueError(f"seed forecast references unknown series: {series_id}")
        horizon = item.get("horizon")
        if isinstance(horizon, bool) or not isinstance(horizon, int) or horizon < 1:
            raise ValueError(
                f"seed forecasts[{index}].horizon must be a positive integer"
            )
        quantiles = [
            _seed_number(item.get(key), f"forecasts[{index}].{key}")
            for key in _SEED_QUANTILES
        ]
        if quantiles != sorted(quantiles):
            raise ValueError(f"seed forecasts[{index}] quantiles must be ordered")
        forecast_rows.append(
            (
                series_id,
                _seed_date(item.get("ts"), f"forecasts[{index}].ts"),
                horizon,
                *quantiles,
                _seed_text(
                    item.get("model"), f"forecasts[{index}].model", max_length=200
                ),
                _seed_text(
                    item.get("generated_at"),
                    f"forecasts[{index}].generated_at",
                    max_length=40,
                ),
            )
        )
    event_rows: list[tuple[object, ...]] = []
    for index, item in enumerate(raw_events):
        if not isinstance(item, dict):
            raise TypeError(f"seed events[{index}] must be an object")
        event_rows.append(
            (
                _seed_date(item.get("ts"), f"events[{index}].ts"),
                _seed_text(item.get("kind"), f"events[{index}].kind", max_length=80),
                _seed_text(item.get("label"), f"events[{index}].label", max_length=200),
            )
        )
    series_frame = pl.DataFrame(
        series_rows,
        schema={
            "id": pl.Utf8,
            "lens": pl.Utf8,
            "frequency": pl.Utf8,
            "title": pl.Utf8,
            "unit": pl.Utf8,
            "source": pl.Utf8,
            "category": pl.Utf8,
            "updated_at": pl.Utf8,
            "calendar": pl.Utf8,
        },
        orient="row",
    )
    observations_frame = pl.DataFrame(
        observation_rows,
        schema={"series_id": pl.Utf8, "ts": pl.Date, "value": pl.Float64},
        orient="row",
    )
    forecasts_frame = pl.DataFrame(
        forecast_rows,
        schema={
            "series_id": pl.Utf8,
            "ts": pl.Date,
            "horizon": pl.Int64,
            "q10": pl.Float64,
            "q20": pl.Float64,
            "q30": pl.Float64,
            "q40": pl.Float64,
            "q50": pl.Float64,
            "q60": pl.Float64,
            "q70": pl.Float64,
            "q80": pl.Float64,
            "q90": pl.Float64,
            "model": pl.Utf8,
            "generated_at": pl.Utf8,
        },
        orient="row",
    )
    events_frame = pl.DataFrame(
        event_rows,
        schema={"ts": pl.Date, "kind": pl.Utf8, "label": pl.Utf8},
        orient="row",
    )

    def insert_seed_frame(table: str, frame: pl.DataFrame) -> None:
        if frame.is_empty():
            return
        view = f"_seed_import_{table}"
        conn.register(view, frame)
        try:
            conn.execute(f"INSERT OR REPLACE INTO {table} SELECT * FROM {view}")
        finally:
            conn.unregister(view)

    conn.execute("BEGIN TRANSACTION")
    try:
        insert_seed_frame("series", series_frame)
        insert_seed_frame("observations", observations_frame)
        insert_seed_frame("forecasts", forecasts_frame)
        insert_seed_frame("calendar_events", events_frame)
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    return {
        "series": len(series_rows),
        "observations": len(observation_rows),
        "forecasts": len(forecast_rows),
        "events": len(event_rows),
    }


def init_database(
    db_path: Path | None = None,
    *,
    purge_sample: bool = False,
    seed_json: Path | None = None,
) -> dict[str, object]:
    target = Path(db_path) if db_path is not None else default_db_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    schema = SCHEMA_SQL.replace("CREATE OR REPLACE TABLE", "CREATE TABLE IF NOT EXISTS")
    purged = 0
    seeded: dict[str, int] | None = None
    with open_database(target) as conn:
        conn.execute(schema)
        if purge_sample:
            sample_filter = (
                "SELECT id FROM series "
                "WHERE source LIKE '%(sample)%' OR source LIKE '%(seed demo)%'"
            )
            conn.execute("BEGIN TRANSACTION")
            try:
                purged = conn.execute(
                    f"SELECT COUNT(*) FROM ({sample_filter})"
                ).fetchone()[0]
                conn.execute(
                    f"DELETE FROM observations WHERE series_id IN ({sample_filter})"
                )
                conn.execute(
                    f"DELETE FROM forecasts WHERE series_id IN ({sample_filter})"
                )
                conn.execute(
                    "DELETE FROM series "
                    "WHERE source LIKE '%(sample)%' OR source LIKE '%(seed demo)%'"
                )
                conn.execute("COMMIT")
            except Exception:
                conn.execute("ROLLBACK")
                raise
        if seed_json is not None:
            seeded = _load_seed_snapshot(conn, Path(seed_json))
    result: dict[str, object] = {"db": str(target), "purged_sample_series": purged}
    if seeded is not None:
        result["seeded"] = seeded
    return result


def run_seed(
    db_path: Path | None = None,
    as_of: date | None = None,
    *,
    force: bool = False,
) -> dict[str, int]:
    target = Path(db_path) if db_path is not None else default_db_path()
    return generate_seed(target, as_of or datetime.now(UTC).date(), force=force)
