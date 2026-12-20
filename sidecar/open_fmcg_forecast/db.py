from __future__ import annotations

import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import duckdb

LOCK_RETRY_ATTEMPTS = 6
LOCK_RETRY_BASE_DELAY_SECONDS = 0.15


def connect(db_path: Path, *, read_only: bool = False) -> duckdb.DuckDBPyConnection:
    last_error: Exception | None = None
    for attempt in range(LOCK_RETRY_ATTEMPTS):
        try:
            return duckdb.connect(str(db_path), read_only=read_only)
        except duckdb.IOException as error:
            if "lock" not in str(error).lower():
                raise
            last_error = error
            if attempt < LOCK_RETRY_ATTEMPTS - 1:
                time.sleep(LOCK_RETRY_BASE_DELAY_SECONDS * (2**attempt))
    message = f"Database {db_path} is in use by another process: {last_error}"
    raise RuntimeError(message) from last_error


@contextmanager
def open_database(
    db_path: Path, *, read_only: bool = False
) -> Iterator[duckdb.DuckDBPyConnection]:
    connection = connect(db_path, read_only=read_only)
    try:
        yield connection
    finally:
        connection.close()
