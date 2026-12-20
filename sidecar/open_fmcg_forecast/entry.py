from __future__ import annotations

import sys
from collections.abc import Sequence

COMMANDS = (
    "forecast",
    "fetch-model",
    "init",
    "seed",
    "snapshot",
    "ingest",
    "backup",
)


def main(argv: Sequence[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if not args or args[0] in {"-h", "--help"}:
        print(
            f"usage: open-fmcg-sidecar <command> [options]\ncommands: {', '.join(COMMANDS)}",
            file=sys.stdout if args else sys.stderr,
        )
        return 0 if args else 2
    command, rest = args[0], args[1:]
    if command == "forecast":
        from .cli import main as forecast_main

        return forecast_main(rest)
    if command == "fetch-model":
        from .cli import fetch_model_main

        return fetch_model_main(rest)
    if command == "init":
        from .cli import init_main

        return init_main(rest)
    if command == "seed":
        from .cli import seed_main

        return seed_main(rest)
    if command == "snapshot":
        from .cli import snapshot_main

        return snapshot_main(rest)
    if command == "ingest":
        from .ingest import main as ingest_main

        return ingest_main(rest)
    if command == "backup":
        from .backup import main as backup_main

        return backup_main(rest)
    print(
        f"open-fmcg-sidecar: unknown command '{command}'. "
        f"Expected one of: {', '.join(COMMANDS)}",
        file=sys.stderr,
    )
    return 2
