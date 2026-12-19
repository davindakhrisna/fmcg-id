from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import duckdb

from .config import default_db_path
from .db import open_database

CLI_ERRORS = (OSError, TypeError, ValueError, RuntimeError, duckdb.Error)


def _sql_path(path: Path) -> str:
    return str(path.resolve()).replace("'", "''")


def export_database(db_path: Path, out_dir: Path) -> dict[str, object]:
    if not db_path.is_file():
        raise FileNotFoundError(f"DuckDB database not found at {db_path}")
    out_dir.mkdir(parents=True, exist_ok=True)
    if any(out_dir.iterdir()):
        raise RuntimeError(f"Direktori backup tidak kosong: {out_dir}")
    with open_database(db_path) as conn:
        conn.execute(f"EXPORT DATABASE '{_sql_path(out_dir)}' (FORMAT PARQUET)")
    files = sorted(path.name for path in out_dir.iterdir())
    return {"db": str(db_path), "out": str(out_dir), "files": files}


def import_database(
    db_path: Path, in_dir: Path, *, force: bool = False
) -> dict[str, object]:
    if not in_dir.is_dir() or not (in_dir / "load.sql").is_file():
        raise FileNotFoundError(f"Direktori backup tidak valid: {in_dir}")
    if db_path.exists() and db_path.stat().st_size > 0 and not force:
        raise RuntimeError(
            f"Database tujuan sudah ada: {db_path}. Gunakan --force untuk menimpa."
        )
    if force:
        for suffix in ("", ".wal", ".tmp"):
            candidate = Path(f"{db_path}{suffix}")
            if candidate.exists():
                candidate.unlink()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with open_database(db_path) as conn:
        conn.execute(f"IMPORT DATABASE '{_sql_path(in_dir)}'")
        counts = {
            "series": conn.execute("SELECT COUNT(*) FROM series").fetchone()[0],
            "observations": conn.execute(
                "SELECT COUNT(*) FROM observations"
            ).fetchone()[0],
            "forecasts": conn.execute("SELECT COUNT(*) FROM forecasts").fetchone()[0],
        }
    return {"db": str(db_path), "in": str(in_dir), "counts": counts}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="fmcg-backup",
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
        print(f"backup failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(summary, indent=2))
    return 0
