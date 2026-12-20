from datetime import date
from pathlib import Path

import duckdb
import pytest
from open_fmcg_forecast.backup import export_database, import_database, main
from open_fmcg_forecast.seed import run_seed


def test_export_and_import_roundtrip(tmp_path: Path) -> None:
    source = tmp_path / "source.duckdb"
    run_seed(source, as_of=date(2026, 12, 19))
    backup_dir = tmp_path / "backup"
    summary = export_database(source, backup_dir)
    assert "load.sql" in summary["files"]
    assert "schema.sql" in summary["files"]
    assert any(name.endswith(".parquet") for name in summary["files"])

    with pytest.raises(RuntimeError, match="not empty"):
        export_database(source, backup_dir)

    restored = tmp_path / "restored.duckdb"
    result = import_database(restored, backup_dir)
    assert result["counts"]["series"] == 32
    assert result["counts"]["observations"] > 50_000

    conn = duckdb.connect(str(restored), read_only=True)
    try:
        first = conn.execute("SELECT MIN(ts), MAX(ts) FROM observations").fetchone()
        assert first == (date(2016, 1, 1), date(2026, 12, 19))
        events = conn.execute("SELECT COUNT(*) FROM calendar_events").fetchone()[0]
        assert events > 200
    finally:
        conn.close()

    with pytest.raises(RuntimeError, match="already exists"):
        import_database(restored, backup_dir)
    replaced = import_database(restored, backup_dir, force=True)
    assert replaced["counts"]["series"] == 32

    with pytest.raises(FileNotFoundError):
        export_database(tmp_path / "missing.duckdb", tmp_path / "out")
    with pytest.raises(FileNotFoundError):
        import_database(tmp_path / "x.duckdb", tmp_path / "missing-dir")


def test_backup_cli(tmp_path: Path, capsys) -> None:
    source = tmp_path / "source.duckdb"
    run_seed(source, as_of=date(2026, 12, 19))
    backup_dir = tmp_path / "backup"
    assert main(["export", "--db", str(source), "--out", str(backup_dir)]) == 0
    capsys.readouterr()
    restored = tmp_path / "restored.duckdb"
    assert main(["import", "--db", str(restored), "--in", str(backup_dir)]) == 0
    assert '"series": 32' in capsys.readouterr().out
    assert main(["import", "--db", str(restored), "--in", str(backup_dir)]) == 1
    assert "backup failed" in capsys.readouterr().err


def test_import_force_failure_preserves_existing_database(tmp_path: Path) -> None:
    source = tmp_path / "source.duckdb"
    run_seed(source, as_of=date(2026, 12, 19))
    backup_dir = tmp_path / "backup"
    export_database(source, backup_dir)
    restored = tmp_path / "restored.duckdb"
    import_database(restored, backup_dir)

    corrupt_dir = tmp_path / "corrupt-backup"
    corrupt_dir.mkdir()
    (corrupt_dir / "load.sql").write_text(
        "CREATE TABLE broken AS SELECT * FROM 'missing.parquet';\n"
    )
    with pytest.raises(duckdb.Error):
        import_database(restored, corrupt_dir, force=True)

    conn = duckdb.connect(str(restored), read_only=True)
    try:
        assert conn.execute("SELECT COUNT(*) FROM series").fetchone()[0] == 32
        assert conn.execute("SELECT COUNT(*) FROM observations").fetchone()[0] > 50_000
    finally:
        conn.close()
    leftovers = [
        path.name
        for path in tmp_path.iterdir()
        if ".restore-" in path.name or ".backup-" in path.name
    ]
    assert leftovers == []


def test_import_swap_and_rollback_failure_preserves_backup(
    tmp_path: Path, monkeypatch
) -> None:
    import open_fmcg_forecast.backup as backup_module

    source = tmp_path / "source.duckdb"
    run_seed(source, as_of=date(2026, 12, 19))
    backup_dir = tmp_path / "backup"
    export_database(source, backup_dir)
    restored = tmp_path / "restored.duckdb"
    import_database(restored, backup_dir)

    real_replace = backup_module.os.replace

    def failing_replace(src, dst):
        destination = str(dst)
        source_path = str(src)
        if destination == str(restored):
            if ".backup-" in source_path:
                raise OSError("simulated rollback failure")
            raise OSError("simulated swap failure")
        return real_replace(src, dst)

    monkeypatch.setattr(backup_module.os, "replace", failing_replace)
    with pytest.raises(OSError, match="simulated"):
        import_database(restored, backup_dir, force=True)

    backups = list(tmp_path.glob(".restored.duckdb.backup-*"))
    assert len(backups) == 1
    conn = duckdb.connect(str(backups[0]), read_only=True)
    try:
        assert conn.execute("SELECT COUNT(*) FROM series").fetchone()[0] == 32
    finally:
        conn.close()
    assert list(tmp_path.glob(".restored.duckdb.restore-*")) == []
