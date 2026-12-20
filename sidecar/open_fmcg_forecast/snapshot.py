from __future__ import annotations

import math
import re
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from .config import default_db_path
from .db import open_database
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
        raise ValueError(f"Nilai non-finite pada {label}: {value!r}")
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
        raise TypeError(f"{label} harus berupa string")
    if not allow_empty and not value.strip():
        raise ValueError(f"{label} tidak boleh kosong")
    if len(value) > max_length:
        raise ValueError(f"{label} terlalu panjang (maks {max_length})")


def _validate_cloud_snapshot(snapshot: dict[str, object]) -> None:
    series = snapshot["series"]
    observations = snapshot["observations"]
    forecasts = snapshot["forecasts"]
    if (
        not isinstance(series, list)
        or not isinstance(observations, list)
        or not isinstance(forecasts, list)
    ):
        raise TypeError("Struktur snapshot tidak valid")
    if not series:
        raise ValueError("Snapshot tidak berisi seri")
    if len(series) > MAX_SERIES:
        raise ValueError(
            f"Terlalu banyak seri untuk snapshot cloud (maks {MAX_SERIES})"
        )
    if len(observations) > MAX_OBSERVATIONS:
        raise ValueError(
            f"Terlalu banyak observasi untuk snapshot cloud ({len(observations)} > {MAX_OBSERVATIONS})"
        )
    if len(forecasts) > MAX_FORECASTS:
        raise ValueError(
            f"Terlalu banyak forecast untuk snapshot cloud ({len(forecasts)} > {MAX_FORECASTS})"
        )
    if not _valid_timestamp(snapshot.get("generated_at")):
        raise ValueError("generated_at snapshot harus timestamp ISO 8601")
    _require_text(snapshot.get("desktop_id"), "desktop_id", 200)

    series_ids: set[str] = set()
    for index, row in enumerate(series):
        if not isinstance(row, dict):
            raise TypeError(f"series[{index}] bukan objek")
        series_id = row.get("id")
        if not isinstance(series_id, str) or not SERIES_ID_RE.match(series_id):
            raise ValueError(f"series[{index}].id tidak valid")
        if series_id in series_ids:
            raise ValueError(f"series id duplikat: {series_id}")
        series_ids.add(series_id)
        if row.get("lens") not in LENSES:
            raise ValueError(f"series[{index}].lens tidak valid")
        if row.get("frequency") not in FREQUENCIES:
            raise ValueError(f"series[{index}].frequency tidak valid")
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
            raise ValueError(f"series[{index}].updated_at harus timestamp ISO 8601")

    latest_allowed = datetime.now(UTC).date() + timedelta(days=1)
    for index, row in enumerate(observations):
        if not isinstance(row, dict):
            raise TypeError(f"observations[{index}] bukan objek")
        if row.get("series_id") not in series_ids:
            raise ValueError(f"observations[{index}].series_id tidak dikenal")
        ts = row.get("ts")
        if not isinstance(ts, str) or not _valid_date(ts):
            raise ValueError(f"observations[{index}].ts tidak valid")
        if date.fromisoformat(ts) > latest_allowed:
            raise ValueError(f"observations[{index}].ts berada di masa depan")
        _finite(row.get("value"), f"observations[{index}].value")

    forecast_meta: dict[str, tuple[str, str]] = {}
    for index, row in enumerate(forecasts):
        if not isinstance(row, dict):
            raise TypeError(f"forecasts[{index}] bukan objek")
        series_id = row.get("series_id")
        if series_id not in series_ids:
            raise ValueError(f"forecasts[{index}].series_id tidak dikenal")
        ts = row.get("ts")
        if not isinstance(ts, str) or not _valid_date(ts):
            raise ValueError(f"forecasts[{index}].ts tidak valid")
        horizon = row.get("horizon")
        if (
            not isinstance(horizon, int)
            or isinstance(horizon, bool)
            or not 1 <= horizon <= MAX_HORIZON
        ):
            raise ValueError(f"forecasts[{index}].horizon tidak valid")
        previous = -math.inf
        for key in QUANTILE_KEYS:
            value = _finite(row.get(key), f"forecasts[{index}].{key}")
            if value < previous:
                raise ValueError(f"forecasts[{index}].{key} tidak monoton")
            previous = value
        model = row.get("model")
        _require_text(model, f"forecasts[{index}].model", 200)
        generated_at = row.get("generated_at")
        if not _valid_timestamp(generated_at):
            raise ValueError(
                f"forecasts[{index}].generated_at harus timestamp ISO 8601"
            )
        assert (
            isinstance(series_id, str)
            and isinstance(model, str)
            and isinstance(generated_at, str)
        )
        meta = forecast_meta.setdefault(series_id, (model, generated_at))
        if meta != (model, generated_at):
            raise ValueError(
                f"Metadata model/generated_at forecast berbeda untuk seri {series_id}"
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
        raise FileNotFoundError(f"DuckDB database not found at {target}")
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
        raise ValueError("daily_limit harus >= 1 atau None")
    snapshot = _build_snapshot(
        db_path, desktop_id, include_events=False, daily_limit=daily_limit
    )
    _validate_cloud_snapshot(snapshot)
    return snapshot


def build_dashboard(
    db_path: Path | None = None, desktop_id: str = "desktop-local"
) -> dict[str, object]:
    return _build_snapshot(db_path, desktop_id, include_events=True, daily_limit=None)
