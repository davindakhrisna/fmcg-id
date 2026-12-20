from __future__ import annotations

from collections.abc import Iterable, Mapping
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import polars as pl

from .config import FREQUENCY_HORIZONS, default_db_path, default_model_path
from .db import open_database
from .model import CONTEXT_LENGTH, QUANTILE_KEYS, TimesFmOnnx

FORECAST_COLUMNS = (
    "series_id, ts, horizon, " + ", ".join(QUANTILE_KEYS) + ", model, generated_at"
)

CREATE_FORECASTS_SQL = f"""
CREATE TABLE IF NOT EXISTS forecasts (
  series_id VARCHAR NOT NULL,
  ts DATE NOT NULL,
  horizon INTEGER NOT NULL,
  {", ".join(f"{key} DOUBLE NOT NULL" for key in QUANTILE_KEYS)},
  model VARCHAR NOT NULL,
  generated_at VARCHAR NOT NULL,
  PRIMARY KEY (series_id, ts)
)
"""


def add_months(ts: date, months: int) -> date:
    index = ts.year * 12 + (ts.month - 1) + months
    return date(index // 12, index % 12 + 1, 1)


def future_periods(
    last_ts: date, frequency: str, count: int, *, skip_weekends: bool = False
) -> list[date]:
    if count < 1:
        raise ValueError("count must be positive")
    if frequency == "daily":
        if not skip_weekends:
            return [
                last_ts + timedelta(days=step) for step in range(1, count + 1)
            ]
        periods: list[date] = []
        cursor = last_ts
        while len(periods) < count:
            cursor += timedelta(days=1)
            if cursor.weekday() < 5:
                periods.append(cursor)
        return periods
    if frequency == "monthly":
        anchor = date(last_ts.year, last_ts.month, 1)
        return [add_months(anchor, step) for step in range(1, count + 1)]
    if frequency == "quarterly":
        quarter_month = ((last_ts.month - 1) // 3) * 3 + 1
        anchor = date(last_ts.year, quarter_month, 1)
        return [add_months(anchor, step * 3) for step in range(1, count + 1)]
    raise ValueError(f"Unsupported frequency: {frequency}")


def _as_date(value: object) -> date:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return date.fromisoformat(str(value)[:10])


def run_forecast(
    db_path: Path | None = None,
    model_path: Path | None = None,
    series_ids: Iterable[str] | None = None,
    horizons: Mapping[str, int] | None = None,
    threads: int = 2,
) -> dict[str, object]:
    db_path = Path(db_path) if db_path is not None else default_db_path()
    model_path = Path(model_path) if model_path is not None else default_model_path()
    if not db_path.is_file():
        message = (
            f"DuckDB database not found at {db_path}. "
            "Run `uv run --project sidecar open-fmcg-seed` first."
        )
        raise FileNotFoundError(message)
    horizon_map = dict(FREQUENCY_HORIZONS)
    if horizons:
        horizon_map.update(horizons)

    model = TimesFmOnnx(model_path, threads=threads)

    inputs: list[tuple[str, str, int, list[date], list[float]]] = []
    skipped: list[dict[str, object]] = []
    target_ids: list[str] = []
    with open_database(db_path, read_only=True) as conn:
        available = conn.execute(
            "SELECT id, frequency FROM series ORDER BY lens, category, id"
        ).fetchall()
        if not available:
            raise ValueError("No series found in DuckDB")
        if series_ids:
            wanted = set(series_ids)
            missing = sorted(wanted - {str(row[0]) for row in available})
            if missing:
                raise ValueError(f"Unknown series ids: {', '.join(missing)}")
            available = [row for row in available if str(row[0]) in wanted]

        for raw_id, raw_frequency in available:
            series_id = str(raw_id)
            frequency = str(raw_frequency)
            target_ids.append(series_id)
            if frequency not in horizon_map:
                raise ValueError(f"Unsupported frequency '{frequency}' for {series_id}")
            horizon = int(horizon_map[frequency])
            if horizon < 1 or horizon > 64:
                raise ValueError(f"Horizon for {frequency} must be between 1 and 64")
            rows = conn.execute(
                "SELECT ts, value FROM observations WHERE series_id = ? "
                "ORDER BY ts DESC LIMIT ?",
                [series_id, CONTEXT_LENGTH],
            ).fetchall()
            if len(rows) < CONTEXT_LENGTH:
                skipped.append(
                    {
                        "series_id": series_id,
                        "reason": "insufficient_history",
                        "observations": len(rows),
                        "required": CONTEXT_LENGTH,
                    }
                )
                continue
            rows.reverse()
            observation_dates = [_as_date(row[0]) for row in rows]
            last_ts = observation_dates[-1]
            values = [float(row[1]) for row in rows]
            skip_weekends = False
            if frequency == "daily":
                recent = observation_dates[-min(len(observation_dates), 64) :]
                skip_weekends = len(recent) >= 5 and all(
                    item.weekday() < 5 for item in recent
                )
            periods = future_periods(
                last_ts, frequency, horizon, skip_weekends=skip_weekends
            )
            inputs.append((series_id, frequency, horizon, periods, values))

    generated_at = (
        datetime.now(timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )

    rows_to_insert: list[tuple[object, ...]] = []
    used_horizons: dict[str, int] = {}
    for series_id, frequency, horizon, periods, values in inputs:
        quantiles = model.forecast(values, horizon)
        for step, (period, point) in enumerate(
            zip(periods, quantiles, strict=True), start=1
        ):
            rows_to_insert.append(
                (
                    series_id,
                    period,
                    step,
                    *(point[key] for key in QUANTILE_KEYS),
                    model.model_name,
                    generated_at,
                )
            )
        used_horizons[frequency] = horizon

    frame = (
        pl.DataFrame(
            rows_to_insert,
            schema=[
                "series_id",
                "ts",
                "horizon",
                *QUANTILE_KEYS,
                "model",
                "generated_at",
            ],
            orient="row",
        )
        if rows_to_insert
        else None
    )

    with open_database(db_path) as conn:
        conn.execute(CREATE_FORECASTS_SQL)
        conn.execute("BEGIN TRANSACTION")
        try:
            for series_id in target_ids:
                conn.execute("DELETE FROM forecasts WHERE series_id = ?", [series_id])
            if frame is not None:
                conn.register("_forecast_batch", frame)
                try:
                    conn.execute(
                        f"INSERT INTO forecasts ({FORECAST_COLUMNS}) "
                        f"SELECT {FORECAST_COLUMNS} FROM _forecast_batch"
                    )
                finally:
                    conn.unregister("_forecast_batch")
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise

    return {
        "series": len(inputs),
        "skipped": skipped,
        "points": len(rows_to_insert),
        "model": model.model_name,
        "model_path": str(model_path),
        "generated_at": generated_at,
        "horizons": used_horizons,
    }
