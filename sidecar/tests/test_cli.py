import json
from pathlib import Path

from open_fmcg_forecast.cli import fetch_model_main, main, seed_main, snapshot_main


def test_seed_cli_creates_database_and_requires_force(tmp_path: Path, capsys) -> None:
    db_path = tmp_path / "open-fmcg.duckdb"
    code = seed_main(["--db", str(db_path), "--as-of", "2026-12-19"])
    assert code == 0
    output = json.loads(capsys.readouterr().out)
    assert output["series"] == 32
    assert db_path.is_file()

    code = seed_main(["--db", str(db_path), "--as-of", "2026-12-19"])
    assert code == 1
    assert "sudah berisi data" in capsys.readouterr().err

    code = seed_main(["--db", str(db_path), "--as-of", "2026-12-19", "--force"])
    assert code == 0
    assert json.loads(capsys.readouterr().out)["series"] == 32

    code = seed_main(["--db", str(tmp_path / "bad.duckdb"), "--as-of", "2015-01-01"])
    assert code == 1
    assert "seed failed" in capsys.readouterr().err


def test_snapshot_cli_cloud_vs_dashboard(tmp_path: Path, capsys) -> None:
    db_path = tmp_path / "open-fmcg.duckdb"
    assert seed_main(["--db", str(db_path), "--as-of", "2026-12-19"]) == 0
    capsys.readouterr()

    cloud_path = tmp_path / "cloud.json"
    full_path = tmp_path / "full.json"
    dashboard_path = tmp_path / "dashboard.json"
    assert snapshot_main(["--db", str(db_path), "--out", str(cloud_path)]) == 0
    capsys.readouterr()
    assert (
        snapshot_main(
            ["--db", str(db_path), "--full", "--out", str(full_path)]
        )
        == 1
    )
    assert "Terlalu banyak observasi" in capsys.readouterr().err
    assert (
        snapshot_main(
            ["--db", str(db_path), "--dashboard", "--out", str(dashboard_path)]
        )
        == 0
    )
    capsys.readouterr()

    cloud = json.loads(cloud_path.read_text())
    dashboard = json.loads(dashboard_path.read_text())
    assert cloud["snapshot_version"] == 1
    assert "events" not in cloud
    assert dashboard["events"]
    assert dashboard["series"] == cloud["series"]
    assert len(cloud["observations"]) < len(dashboard["observations"])
    assert len(dashboard["observations"]) == 57057

    code = snapshot_main(["--db", str(tmp_path / "missing.duckdb")])
    assert code == 1
    assert "snapshot failed" in capsys.readouterr().err

    blocker = tmp_path / "blocker"
    blocker.write_text("file")
    code = snapshot_main(
        ["--db", str(db_path), "--out", str(blocker / "nested" / "out.json")]
    )
    assert code == 1
    assert "snapshot failed" in capsys.readouterr().err


def test_forecast_cli_reports_errors_cleanly(tmp_path: Path, capsys) -> None:
    db_path = tmp_path / "open-fmcg.duckdb"
    assert seed_main(["--db", str(db_path), "--as-of", "2026-12-19"]) == 0
    capsys.readouterr()

    code = main(["--db", str(db_path), "--model", str(tmp_path / "missing.onnx")])
    assert code == 1
    error = capsys.readouterr().err
    assert "forecast failed" in error
    assert "Traceback" not in error
    assert "open-fmcg-fetch-model" in error

    code = main(["--db", str(db_path), "--threads", "0"])
    assert code == 1
    assert "threads" in capsys.readouterr().err


def test_fetch_model_cli_rejects_unknown_filename(tmp_path: Path, capsys) -> None:
    code = fetch_model_main(["--filename", "unknown.onnx", "--out", str(tmp_path)])
    assert code == 1
    assert "download failed" in capsys.readouterr().err
