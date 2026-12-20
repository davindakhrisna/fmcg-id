import json
from pathlib import Path

import duckdb
import pytest
from open_fmcg_forecast.seed import init_database

ROOT = Path(__file__).resolve().parents[2]


def test_bundled_seed_dashboard_imports_real_data(tmp_path: Path) -> None:
    seed_path = ROOT / "data" / "seed-dashboard.json"
    db_path = tmp_path / "seeded.duckdb"
    summary = init_database(db_path, purge_sample=True, seed_json=seed_path)
    seeded = summary["seeded"]
    assert isinstance(seeded, dict)
    assert seeded["series"] >= 60
    assert seeded["observations"] > 40_000
    assert seeded["forecasts"] > 500
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        assert (
            conn.execute("SELECT COUNT(*) FROM series").fetchone()[0]
            == seeded["series"]
        )
        assert (
            conn.execute("SELECT COUNT(*) FROM observations").fetchone()[0]
            == seeded["observations"]
        )
        assert (
            conn.execute("SELECT COUNT(*) FROM forecasts").fetchone()[0]
            == seeded["forecasts"]
        )
        bps = conn.execute(
            "SELECT COUNT(*) FROM series WHERE id LIKE 'a:makro:%'"
        ).fetchone()[0]
        assert bps == 2
        skus = conn.execute("SELECT COUNT(*) FROM series WHERE lens = 'C'").fetchone()[
            0
        ]
        assert skus == 12
        sample_count = conn.execute(
            "SELECT COUNT(*) FROM series WHERE source LIKE '%(sample)%' OR source LIKE '%(seed demo)%'"
        ).fetchone()[0]
        assert sample_count == 0
    finally:
        conn.close()


def _minimal_snapshot(source: str) -> dict[str, object]:
    return {
        "snapshot_version": 1,
        "series": [
            {
                "id": "a:test:series",
                "lens": "A",
                "frequency": "daily",
                "title": "Test series",
                "unit": "IDR/kg",
                "source": source,
                "category": "harga pangan",
                "updated_at": "2026-12-20T00:00:00Z",
                "calendar": "calendar",
            }
        ],
        "observations": [
            {"series_id": "a:test:series", "ts": "2026-12-19", "value": 100.0}
        ],
        "forecasts": [
            {
                "series_id": "a:test:series",
                "ts": "2026-12-20",
                "horizon": 1,
                "q10": 90.0,
                "q20": 92.0,
                "q30": 94.0,
                "q40": 96.0,
                "q50": 100.0,
                "q60": 102.0,
                "q70": 104.0,
                "q80": 106.0,
                "q90": 110.0,
                "model": "test-model",
                "generated_at": "2026-12-20T00:00:00Z",
            }
        ],
    }


def test_seed_import_rejects_sample_markers(tmp_path: Path) -> None:
    seed_path = tmp_path / "sample.json"
    seed_path.write_text(
        json.dumps(_minimal_snapshot("(sample) fake source")), encoding="utf-8"
    )
    with pytest.raises(ValueError, match="sample data"):
        init_database(tmp_path / "db.duckdb", seed_json=seed_path)


def test_seed_import_validates_quantile_order(tmp_path: Path) -> None:
    payload = _minimal_snapshot("BPS test")
    payload["forecasts"][0]["q10"] = 200.0
    seed_path = tmp_path / "bad.json"
    seed_path.write_text(json.dumps(payload), encoding="utf-8")
    with pytest.raises(ValueError, match="quantiles must be ordered"):
        init_database(tmp_path / "db.duckdb", seed_json=seed_path)
