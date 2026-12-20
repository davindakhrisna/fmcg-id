from __future__ import annotations

import argparse
import json
from datetime import date, datetime, timezone
from pathlib import Path

import duckdb
from huggingface_hub.errors import HfHubHTTPError, LocalEntryNotFoundError

from .config import DEFAULT_MODEL_FILENAME, default_db_path, default_model_path
from .errors import (
    LocalizedError,
    LocalizedValueError,
    report_error,
)
from .forecast import run_forecast
from .model import fetch_model
from .seed import init_database, run_seed
from .snapshot import build_cloud_snapshot, build_dashboard

CLI_ERRORS = (
    OSError,
    TypeError,
    ValueError,
    RuntimeError,
    LocalizedError,
    duckdb.Error,
    HfHubHTTPError,
    LocalEntryNotFoundError,
)


def _date_arg(value: str) -> date:
    try:
        return date.fromisoformat(value)
    except ValueError as error:
        raise argparse.ArgumentTypeError(f"invalid date: {value}") from error


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="open-fmcg-forecast",
        description="Run local TimesFM 3.0 ONNX quantile forecasts into DuckDB.",
    )
    parser.add_argument("--db", type=Path, default=default_db_path())
    parser.add_argument("--model", type=Path, default=default_model_path())
    parser.add_argument("--series", action="append", dest="series_ids")
    parser.add_argument("--threads", type=int, default=2)
    args = parser.parse_args(argv)
    if args.threads < 1:
        report_error(
            "forecast",
            LocalizedValueError("cli.threadsInvalid", "threads must be at least 1"),
        )
        return 1
    try:
        summary = run_forecast(
            db_path=args.db,
            model_path=args.model,
            series_ids=args.series_ids,
            threads=args.threads,
        )
    except CLI_ERRORS as error:
        report_error("forecast", error)
        return 1
    print(json.dumps(summary, indent=2))
    return 0


def fetch_model_main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="open-fmcg-fetch-model",
        description="Download and verify a pinned TimesFM 3.0 ONNX model into .cache/models.",
    )
    parser.add_argument("--filename", default=DEFAULT_MODEL_FILENAME)
    parser.add_argument("--out", type=Path, default=None)
    args = parser.parse_args(argv)
    try:
        path = fetch_model(args.out, args.filename)
    except CLI_ERRORS as error:
        report_error("download", error)
        return 1
    print(path)
    return 0


def init_main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="open-fmcg-init",
        description="Create the empty Open FMCG DuckDB schema without sample data.",
    )
    parser.add_argument("--db", type=Path, default=default_db_path())
    parser.add_argument(
        "--purge-sample",
        action="store_true",
        help="Hapus seri sampel (sample)/(seed demo) setelah inisialisasi schema.",
    )
    parser.add_argument(
        "--seed-json",
        type=Path,
        default=None,
        help="Impor snapshot dashboard berisi data nyata ke database yang baru dibuat.",
    )
    args = parser.parse_args(argv)
    try:
        summary = init_database(
            args.db, purge_sample=args.purge_sample, seed_json=args.seed_json
        )
    except CLI_ERRORS as error:
        report_error("init", error)
        return 1
    print(json.dumps(summary, indent=2))
    return 0


def seed_main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="open-fmcg-seed",
        description="Generate deterministic sample data across all three FMCG lenses into DuckDB.",
    )
    parser.add_argument("--db", type=Path, default=default_db_path())
    parser.add_argument(
        "--as-of",
        type=_date_arg,
        default=datetime.now(timezone.utc).date(),
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Timpa database yang sudah berisi data.",
    )
    args = parser.parse_args(argv)
    try:
        summary = run_seed(args.db, args.as_of, force=args.force)
    except CLI_ERRORS as error:
        report_error("seed", error)
        return 1
    print(json.dumps({"db": str(args.db), **summary}, indent=2))
    return 0


def snapshot_main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="open-fmcg-snapshot",
        description="Export snapshot JSON from DuckDB (compact cloud contract, atau dashboard dengan events).",
    )
    parser.add_argument("--db", type=Path, default=default_db_path())
    parser.add_argument("--desktop-id", default="desktop-local")
    parser.add_argument(
        "--dashboard",
        action="store_true",
        help="Sertakan events kalender dan seluruh observasi (pratinjau desktop/web).",
    )
    parser.add_argument(
        "--full",
        action="store_true",
        help="Ekspor cloud snapshot tanpa pemadatan harian 365 titik.",
    )
    parser.add_argument("--out", type=Path, default=None)
    args = parser.parse_args(argv)
    try:
        if args.dashboard:
            snapshot = build_dashboard(args.db, args.desktop_id)
        else:
            daily_limit = None if args.full else 365
            snapshot = build_cloud_snapshot(
                args.db, args.desktop_id, daily_limit=daily_limit
            )
        text = json.dumps(snapshot, separators=(",", ":"), allow_nan=False)
        if args.out:
            args.out.parent.mkdir(parents=True, exist_ok=True)
            args.out.write_text(text)
            print(
                json.dumps(
                    {
                        "out": str(args.out),
                        "series": len(snapshot["series"]),
                        "observations": len(snapshot["observations"]),
                        "forecasts": len(snapshot["forecasts"]),
                    },
                    indent=2,
                )
            )
        else:
            print(text)
    except CLI_ERRORS as error:
        report_error("snapshot", error)
        return 1
    return 0
