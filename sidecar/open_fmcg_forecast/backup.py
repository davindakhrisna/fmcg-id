from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

import duckdb

from .config import default_db_path
from .db import open_database
from .errors import (
    LocalizedError,
    LocalizedFileNotFoundError,
    LocalizedRuntimeError,
    LocalizedValueError,
    report_error,
)

CLI_ERRORS = (
    OSError,
    TypeError,
    ValueError,
    RuntimeError,
    LocalizedError,
    duckdb.Error,
)


def _sql_path(path: Path) -> str:
    return str(path.resolve()).replace("'", "''")


def _remove_database_files(path: Path) -> None:
    for suffix in ("", ".wal", ".tmp"):
        Path(f"{path}{suffix}").unlink(missing_ok=True)


def export_database(db_path: Path, out_dir: Path) -> dict[str, object]:
    if not db_path.is_file():
        raise LocalizedFileNotFoundError(
            "backup.databaseMissing",
            f"DuckDB database not found at {db_path}",
            path=str(db_path),
        )
    out_dir.mkdir(parents=True, exist_ok=True)
    if any(out_dir.iterdir()):
        raise LocalizedRuntimeError(
            "backup.outputNotEmpty",
            f"Backup directory is not empty: {out_dir}",
            path=str(out_dir),
        )
    with open_database(db_path) as conn:
        conn.execute(f"EXPORT DATABASE '{_sql_path(out_dir)}' (FORMAT PARQUET)")
    files = sorted(path.name for path in out_dir.iterdir())
    return {"db": str(db_path), "out": str(out_dir), "files": files}


def import_database(
    db_path: Path, in_dir: Path, *, force: bool = False
) -> dict[str, object]:
    if not in_dir.is_dir() or not (in_dir / "load.sql").is_file():
        raise LocalizedFileNotFoundError(
            "backup.invalidDirectory",
            f"Invalid backup directory: {in_dir}",
            path=str(in_dir),
        )
    if db_path.exists() and not db_path.is_file():
        raise LocalizedValueError(
            "backup.targetNotFile",
            f"Target database is not a file: {db_path}",
            path=str(db_path),
        )
    if db_path.exists() and db_path.stat().st_size > 0 and not force:
        raise LocalizedRuntimeError(
            "backup.destinationExists",
            f"Destination database already exists: {db_path}. Use --force to overwrite.",
            path=str(db_path),
        )
    db_path.parent.mkdir(parents=True, exist_ok=True)
    staging = db_path.with_name(f".{db_path.name}.restore-{os.getpid()}")
    backup = db_path.with_name(f".{db_path.name}.backup-{os.getpid()}")
    _remove_database_files(staging)
    _remove_database_files(backup)
    try:
        with open_database(staging) as conn:
            conn.execute(f"IMPORT DATABASE '{_sql_path(in_dir)}'")
            counts = {
                "series": conn.execute("SELECT COUNT(*) FROM series").fetchone()[0],
                "observations": conn.execute(
                    "SELECT COUNT(*) FROM observations"
                ).fetchone()[0],
                "forecasts": conn.execute("SELECT COUNT(*) FROM forecasts").fetchone()[
                    0
                ],
            }
        existing_db = db_path.exists()
        existing_wal = Path(f"{db_path}.wal").exists()
        try:
            if existing_db:
                os.replace(db_path, backup)
            if existing_wal:
                os.replace(Path(f"{db_path}.wal"), Path(f"{backup}.wal"))
            os.replace(staging, db_path)
        except OSError:
            if backup.exists():
                os.replace(backup, db_path)
            if Path(f"{backup}.wal").exists():
                os.replace(Path(f"{backup}.wal"), Path(f"{db_path}.wal"))
            raise
        _remove_database_files(backup)
        _remove_database_files(staging)
        return {"db": str(db_path), "in": str(in_dir), "counts": counts}
    except Exception:
        _remove_database_files(staging)
        raise


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="open-fmcg-backup",
        description="Backup/restore penuh DuckDB (semua tabel) dalam format Parquet.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)
    export = subparsers.add_parser("export")
    export.add_argument("--db", type=Path, default=default_db_path())
    export.add_argument("--out", type=Path, required=True)
    restore = subparsers.add_parser("import")
    restore.add_argument("--db", type=Path, default=default_db_path())
    restore.add_argument("--in", dest="in_dir", type=Path, required=True)
    restore.add_argument("--force", action="store_true")
    args = parser.parse_args(argv)
    try:
        if args.command == "export":
            summary = export_database(args.db, args.out)
        else:
            summary = import_database(args.db, args.in_dir, force=args.force)
    except CLI_ERRORS as error:
        report_error("backup", error)
        return 1
    print(json.dumps(summary, indent=2))
    return 0
