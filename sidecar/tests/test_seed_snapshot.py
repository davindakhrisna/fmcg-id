from datetime import date
from pathlib import Path

import duckdb
import pytest
from open_fmcg_forecast.seed import run_seed
from open_fmcg_forecast.snapshot import build_cloud_snapshot, build_dashboard


def test_seed_covers_three_lenses_and_separates_frequencies(tmp_path: Path) -> None:
    db_path = tmp_path / "open-fmcg.duckdb"
    summary = run_seed(db_path, as_of=date(2026, 12, 19))
    assert summary["series"] == 32
    assert summary["observations"] > 50_000
    assert summary["events"] > 200

    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        lens_counts = dict(
            conn.execute("SELECT lens, COUNT(*) FROM series GROUP BY lens").fetchall()
        )
        assert lens_counts == {"A": 12, "B": 15, "C": 5}

        frequency_counts = dict(
            conn.execute(
                "SELECT frequency, COUNT(*) FROM series GROUP BY frequency"
            ).fetchall()
        )
        assert frequency_counts == {"daily": 19, "monthly": 3, "quarterly": 10}

        mixed = conn.execute(
            "SELECT COUNT(*) FROM observations o "
            "JOIN series s ON s.id = o.series_id "
            "WHERE s.frequency = 'quarterly' AND day(o.ts) != 1"
        ).fetchone()[0]
        assert mixed == 0

        sku_range = conn.execute(
            "SELECT MIN(ts), MAX(ts) FROM observations WHERE series_id LIKE 'c:sku:%'"
        ).fetchone()
        assert sku_range == (date(2026, 11, 20), date(2026, 12, 19))

        updated_at = conn.execute("SELECT DISTINCT updated_at FROM series").fetchall()
        assert updated_at == [("2026-12-19T00:00:00Z",)]

        monthly_points = conn.execute(
            "SELECT COUNT(*) FROM observations WHERE series_id = 'a:makro:inflasi-ihk'"
        ).fetchone()[0]
        assert monthly_points == 131
    finally:
        conn.close()

    other = tmp_path / "other.duckdb"
    run_seed(other, as_of=date(2026, 12, 19))
    cloud = build_cloud_snapshot(db_path)
    second = build_cloud_snapshot(other)
    assert cloud["series"] == second["series"]
    assert cloud["observations"] == second["observations"]
    assert cloud["forecasts"] == []
    assert "events" not in cloud

    daily_ids = {
        row["id"] for row in cloud["series"] if row["frequency"] == "daily"
    }
    cloud_counts: dict[str, int] = {}
    for row in cloud["observations"]:
        cloud_counts[row["series_id"]] = cloud_counts.get(row["series_id"], 0) + 1
    for series_id in daily_ids:
        assert cloud_counts[series_id] <= 365
    assert cloud_counts["a:pangan:beras-medium"] == 365
    assert cloud_counts["a:makro:inflasi-ihk"] == 131
    assert cloud_counts["b:ICBP:pendapatan"] == 43
    assert len(cloud["observations"]) == 6083
    beras_cloud = [
        row["ts"]
        for row in cloud["observations"]
        if row["series_id"] == "a:pangan:beras-medium"
    ]
    assert beras_cloud[0] == "2025-12-20"
    assert beras_cloud[-1] == "2026-12-19"

    dashboard = build_dashboard(db_path)
    assert dashboard["series"] == cloud["series"]
    assert len(dashboard["observations"]) == summary["observations"]
    assert len(dashboard["observations"]) > len(cloud["observations"])
    events = dashboard["events"]
    assert isinstance(events, list)
    assert len(events) == summary["events"]
    assert {"lebaran", "ramadan", "nataru", "payday"} <= {
        event["kind"] for event in events
    }


def test_seed_refuses_overwrite_without_force(tmp_path: Path) -> None:
    db_path = tmp_path / "open-fmcg.duckdb"
    run_seed(db_path, as_of=date(2026, 12, 19))
    with pytest.raises(RuntimeError, match="sudah berisi data"):
        run_seed(db_path, as_of=date(2026, 12, 20))
    summary = run_seed(db_path, as_of=date(2026, 12, 20), force=True)
    assert summary["series"] == 32
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        latest = conn.execute("SELECT MAX(ts) FROM observations").fetchone()[0]
        assert latest == date(2026, 12, 20)
    finally:
        conn.close()


def test_seed_transaction_rolls_back_on_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "open-fmcg.duckdb"
    run_seed(db_path, as_of=date(2026, 12, 19))
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        before = conn.execute("SELECT COUNT(*) FROM observations").fetchone()[0]
    finally:
        conn.close()

    import open_fmcg_forecast.seed as seed_module

    original_insert = seed_module._insert_frame

    def failing_insert(connection, table, frame):
        if table == "observations":
            raise RuntimeError("simulated insert failure")
        original_insert(connection, table, frame)

    monkeypatch.setattr(seed_module, "_insert_frame", failing_insert)
    with pytest.raises(RuntimeError, match="simulated"):
        run_seed(db_path, as_of=date(2026, 12, 20), force=True)

    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        after = conn.execute("SELECT COUNT(*) FROM observations").fetchone()[0]
        latest = conn.execute("SELECT MAX(ts) FROM observations").fetchone()[0]
        series_count = conn.execute("SELECT COUNT(*) FROM series").fetchone()[0]
    finally:
        conn.close()
    assert after == before
    assert latest == date(2026, 12, 19)
    assert series_count == 32


def test_seed_rejects_dates_before_history_window(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="2016-01-01"):
        run_seed(tmp_path / "open-fmcg.duckdb", as_of=date(2015, 12, 31))


def test_seed_rejects_future_dates(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="masa depan"):
        run_seed(tmp_path / "open-fmcg.duckdb", as_of=date(2099, 1, 1))


def test_snapshot_rejects_non_finite_values(tmp_path: Path) -> None:
    db_path = tmp_path / "open-fmcg.duckdb"
    run_seed(db_path, as_of=date(2026, 12, 19))
    conn = duckdb.connect(str(db_path))
    conn.execute(
        "UPDATE observations SET value = 'NaN'::DOUBLE "
        "WHERE series_id = 'a:pangan:beras-medium' AND ts = DATE '2026-12-19'"
    )
    conn.close()
    with pytest.raises(ValueError, match="non-finite"):
        build_cloud_snapshot(db_path)


def test_snapshot_requires_existing_database(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError):
        build_cloud_snapshot(tmp_path / "missing.duckdb")


def test_cloud_snapshot_preflight_rejects_bad_metadata_and_limits(
    tmp_path: Path,
) -> None:
    db_path = tmp_path / "open-fmcg.duckdb"
    run_seed(db_path, as_of=date(2026, 12, 19))
    conn = duckdb.connect(str(db_path))
    conn.execute("UPDATE series SET unit = ? WHERE id = 'a:pangan:beras-medium'", ["x" * 81])
    conn.close()
    with pytest.raises(ValueError, match="terlalu panjang"):
        build_cloud_snapshot(db_path)

    db_path2 = tmp_path / "future.duckdb"
    run_seed(db_path2, as_of=date(2026, 12, 19))
    conn = duckdb.connect(str(db_path2))
    conn.execute(
        "INSERT INTO observations VALUES ('a:pangan:beras-medium', DATE '2099-01-01', 1.0)"
    )
    conn.close()
    with pytest.raises(ValueError, match="masa depan"):
        build_cloud_snapshot(db_path2)

    with pytest.raises(ValueError, match="daily_limit"):
        build_cloud_snapshot(db_path2, daily_limit=0)
