from __future__ import annotations

import math
import re
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from .config import default_db_path
from .db import open_database
from .errors import (
    LocalizedFileNotFoundError,
    LocalizedTypeError,
    LocalizedValueError,
)
from .model import QUANTILE_KEYS

DAILY_CLOUD_LIMIT = 365
MAX_SERIES = 300
MAX_OBSERVATIONS = 15_000
MAX_FORECASTS = 4_000
MAX_HORIZON = 1_000
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIMESTAMP_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$"
)
SERIES_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9:_.-]{0,80}$")
LENSES = ("A", "B", "C")
FREQUENCIES = ("daily", "monthly", "quarterly")


def _iso_date(value: object) -> str:
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    return str(value)[:10]


def _finite(value: object, label: str) -> float:
    number = float(value)
    if not math.isfinite(number):
        raise LocalizedValueError(
            "snapshot.nonFinite",
            f"Non-finite value at {label}: {value!r}",
            label=label,
            value=repr(value),
        )
    return number


def _valid_date(value: str) -> bool:
    if not DATE_RE.match(value):
        return False
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        return False
    return parsed.isoformat() == value


def _valid_timestamp(value: object) -> bool:
    if not isinstance(value, str) or not TIMESTAMP_RE.match(value):
        return False
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return False
    return True


def _require_text(
    value: object, label: str, max_length: int, *, allow_empty: bool = False
) -> None:
    if not isinstance(value, str):
        raise LocalizedTypeError(
            "snapshot.fieldNotString", f"{label} must be a string", label=label
        )
    if not allow_empty and not value.strip():
        raise LocalizedValueError(
            "snapshot.fieldEmpty", f"{label} must not be empty", label=label
        )
    if len(value) > max_length:
        raise LocalizedValueError(
            "snapshot.fieldTooLong",
            f"{label} is too long (max {max_length})",
            label=label,
            max=max_length,
        )


def _validate_cloud_snapshot(snapshot: dict[str, object]) -> None:
    series = snapshot["series"]
    observations = snapshot["observations"]
    forecasts = snapshot["forecasts"]
    if (
        not isinstance(series, list)
        or not isinstance(observations, list)
        or not isinstance(forecasts, list)
    ):
        raise LocalizedTypeError(
            "snapshot.invalidStructure", "Invalid snapshot structure"
        )
    if not series:
        raise LocalizedValueError("snapshot.noSeries", "Snapshot has no series")
    if len(series) > MAX_SERIES:
        raise LocalizedValueError(
            "snapshot.tooManySeries",
            f"Too many series for cloud snapshot (max {MAX_SERIES})",
            max=MAX_SERIES,
        )
    if len(observations) > MAX_OBSERVATIONS:
        raise LocalizedValueError(
            "snapshot.tooManyObservations",
            f"Too many observations for cloud snapshot ({len(observations)} > {MAX_OBSERVATIONS})",
            count=len(observations),
            max=MAX_OBSERVATIONS,
        )
    if len(forecasts) > MAX_FORECASTS:
        raise LocalizedValueError(
            "snapshot.tooManyForecasts",
            f"Too many forecasts for cloud snapshot ({len(forecasts)} > {MAX_FORECASTS})",
            count=len(forecasts),
            max=MAX_FORECASTS,
        )
    if not _valid_timestamp(snapshot.get("generated_at")):
        raise LocalizedValueError(
            "snapshot.invalidTimestamp",
            "snapshot generated_at must be an ISO 8601 timestamp",
            field="generated_at",
        )
    _require_text(snapshot.get("desktop_id"), "desktop_id", 200)

    series_ids: set[str] = set()
    for index, row in enumerate(series):
        if not isinstance(row, dict):
            raise LocalizedTypeError(
                "snapshot.entryNotObject",
                f"series[{index}] is not an object",
                kind="series",
                index=index,
            )
        series_id = row.get("id")
        if not isinstance(series_id, str) or not SERIES_ID_RE.match(series_id):
            raise LocalizedValueError(
                "snapshot.invalidSeriesId",
                f"series[{index}].id is invalid",
                index=index,
            )
        if series_id in series_ids:
            raise LocalizedValueError(
                "snapshot.duplicateSeriesId",
                f"duplicate series id: {series_id}",
                id=series_id,
            )
        series_ids.add(series_id)
        if row.get("lens") not in LENSES:
            raise LocalizedValueError(
                "snapshot.invalidLens",
                f"series[{index}].lens is invalid",
                index=index,
            )
        if row.get("frequency") not in FREQUENCIES:
            raise LocalizedValueError(
                "snapshot.invalidFrequency",
                f"series[{index}].frequency is invalid",
                index=index,
            )
        _require_text(row.get("title"), f"series[{index}].title", 200)
        _require_text(row.get("unit"), f"series[{index}].unit", 80)
        _require_text(row.get("source"), f"series[{index}].source", 200)
        category = row.get("category", "")
        _require_text(
            category if isinstance(category, str) else None,
            f"series[{index}].category",
            200,
            allow_empty=True,
        )
        if not _valid_timestamp(row.get("updated_at")):
            raise LocalizedValueError(
                "snapshot.invalidTimestamp",
                f"series[{index}].updated_at must be an ISO 8601 timestamp",
                field=f"series[{index}].updated_at",
            )

    latest_allowed = datetime.now(UTC).date() + timedelta(days=1)
    for index, row in enumerate(observations):
        if not isinstance(row, dict):
            raise LocalizedTypeError(
                "snapshot.entryNotObject",
                f"observations[{index}] is not an object",
                kind="observations",
                index=index,
            )
        if row.get("series_id") not in series_ids:
            raise LocalizedValueError(
                "snapshot.unknownSeriesRef",
                f"observations[{index}].series_id is unknown",
                kind="observations",
                index=index,
            )
        ts = row.get("ts")
        if not isinstance(ts, str) or not _valid_date(ts):
            raise LocalizedValueError(
                "snapshot.invalidDate",
                f"observations[{index}].ts is invalid",
                field=f"observations[{index}].ts",
            )
        if date.fromisoformat(ts) > latest_allowed:
            raise LocalizedValueError(
                "snapshot.futureObservation",
                f"observations[{index}].ts is in the future",
                index=index,
            )
        _finite(row.get("value"), f"observations[{index}].value")

    forecast_meta: dict[str, tuple[str, str]] = {}
    for index, row in enumerate(forecasts):
        if not isinstance(row, dict):
            raise LocalizedTypeError(
                "snapshot.entryNotObject",
                f"forecasts[{index}] is not an object",
                kind="forecasts",
                index=index,
            )
        series_id = row.get("series_id")
        if series_id not in series_ids:
            raise LocalizedValueError(
                "snapshot.unknownSeriesRef",
                f"forecasts[{index}].series_id is unknown",
                kind="forecasts",
                index=index,
            )
        ts = row.get("ts")
        if not isinstance(ts, str) or not _valid_date(ts):
            raise LocalizedValueError(
                "snapshot.invalidDate",
                f"forecasts[{index}].ts is invalid",
                field=f"forecasts[{index}].ts",
            )
        horizon = row.get("horizon")
        if (
            not isinstance(horizon, int)
            or isinstance(horizon, bool)
            or not 1 <= horizon <= MAX_HORIZON
        ):
            raise LocalizedValueError(
                "snapshot.invalidHorizon",
                f"forecasts[{index}].horizon is invalid",
                index=index,
            )
        previous = -math.inf
        for key in QUANTILE_KEYS:
            value = _finite(row.get(key), f"forecasts[{index}].{key}")
            if value < previous:
                raise LocalizedValueError(
                    "snapshot.nonMonotonic",
                    f"forecasts[{index}].{key} is not monotonic",
                    field=f"forecasts[{index}].{key}",
                )
            previous = value
        model = row.get("model")
        _require_text(model, f"forecasts[{index}].model", 200)
        generated_at = row.get("generated_at")
        if not _valid_timestamp(generated_at):
            raise LocalizedValueError(
                "snapshot.invalidTimestamp",
                f"forecasts[{index}].generated_at must be an ISO 8601 timestamp",
                field=f"forecasts[{index}].generated_at",
            )
        assert (
            isinstance(series_id, str)
            and isinstance(model, str)
            and isinstance(generated_at, str)
        )
        meta = forecast_meta.setdefault(series_id, (model, generated_at))
        if meta != (model, generated_at):
            raise LocalizedValueError(
                "snapshot.metadataMismatch",
                f"Forecast model/generated_at metadata differs for series {series_id}",
                id=series_id,
            )


def _build_snapshot(
    db_path: Path | None,
    desktop_id: str,
    *,
    include_events: bool,
    daily_limit: int | None,
) -> dict[str, object]:
    target = Path(db_path) if db_path is not None else default_db_path()
    if not target.is_file():
        raise LocalizedFileNotFoundError(
            "snapshot.databaseMissing",
            f"DuckDB database not found at {target}",
            path=str(target),
        )
    with open_database(target, read_only=True) as conn:
        series_rows = conn.execute(
            "SELECT id, lens, frequency, title, unit, source, category, updated_at, calendar "
            "FROM series ORDER BY lens, category, id"
        ).fetchall()
        observation_rows = conn.execute(
            "SELECT series_id, ts, value FROM observations ORDER BY series_id, ts"
        ).fetchall()
        forecast_rows = conn.execute(
            "SELECT series_id, ts, horizon, "
            + ", ".join(QUANTILE_KEYS)
            + ", model, generated_at FROM forecasts ORDER BY series_id, ts"
        ).fetchall()
        event_rows: list[tuple[object, ...]] = []
        if include_events:
            has_events = conn.execute(
                "SELECT COUNT(*) FROM duckdb_tables() WHERE table_name = 'calendar_events'"
            ).fetchone()
            if has_events and has_events[0]:
                event_rows = conn.execute(
                    "SELECT ts, kind, label FROM calendar_events ORDER BY ts, kind"
                ).fetchall()

    if daily_limit is not None:
        daily_ids = {row[0] for row in series_rows if row[2] == "daily"}
        if daily_ids:
            grouped: dict[str, list[tuple[object, ...]]] = {
                series_id: [] for series_id in daily_ids
            }
            others: list[tuple[object, ...]] = []
            for row in observation_rows:
                if row[0] in grouped:
                    grouped[row[0]].append(row)
                else:
                    others.append(row)
            trimmed = [
                row
                for rows_list in grouped.values()
                for row in rows_list[-daily_limit:]
            ]
            observation_rows = sorted(
                others + trimmed, key=lambda row: (str(row[0]), row[1])
            )

    snapshot: dict[str, object] = {
        "snapshot_version": 1,
        "generated_at": datetime.now(UTC)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z"),
        "desktop_id": desktop_id,
        "series": [
            {
                "id": row[0],
                "lens": row[1],
                "frequency": row[2],
                "title": row[3],
                "unit": row[4],
                "source": row[5],
                "category": row[6],
                "updated_at": row[7],
                "calendar": row[8],
            }
            for row in series_rows
        ],
        "observations": [
            {
                "series_id": row[0],
                "ts": _iso_date(row[1]),
                "value": _finite(row[2], f"observasi {row[0]} {_iso_date(row[1])}"),
            }
            for row in observation_rows
        ],
        "forecasts": [
            {
                "series_id": row[0],
                "ts": _iso_date(row[1]),
                "horizon": int(row[2]),
                **{
                    key: _finite(
                        row[3 + index],
                        f"forecast {row[0]} {_iso_date(row[1])} {key}",
                    )
                    for index, key in enumerate(QUANTILE_KEYS)
                },
                "model": row[12],
                "generated_at": row[13],
            }
            for row in forecast_rows
        ],
    }
    if include_events:
        snapshot["events"] = [
            {"ts": _iso_date(row[0]), "kind": row[1], "label": row[2]}
            for row in event_rows
        ]
    return snapshot


def build_cloud_snapshot(
    db_path: Path | None = None,
    desktop_id: str = "desktop-local",
    *,
    daily_limit: int | None = DAILY_CLOUD_LIMIT,
) -> dict[str, object]:
    if daily_limit is not None and daily_limit < 1:
        raise LocalizedValueError(
            "snapshot.dailyLimitInvalid", "daily_limit must be >= 1 or None"
        )
    snapshot = _build_snapshot(
        db_path, desktop_id, include_events=False, daily_limit=daily_limit
    )
    _validate_cloud_snapshot(snapshot)
    return snapshot


def build_dashboard(
    db_path: Path | None = None, desktop_id: str = "desktop-local"
) -> dict[str, object]:
    return _build_snapshot(db_path, desktop_id, include_events=True, daily_limit=None)
