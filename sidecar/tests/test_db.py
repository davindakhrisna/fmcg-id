from pathlib import Path

import duckdb
import open_fmcg_forecast.db as db_module
import pytest


def test_connect_retries_lock_and_stops_sleeping_after_last_attempt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    attempts: list[tuple[Path, bool]] = []
    sleeps: list[float] = []

    def fake_connect(path: object, read_only: bool = False) -> None:
        attempts.append((Path(str(path)), read_only))
        raise duckdb.IOException("Could not set lock on file")

    monkeypatch.setattr(db_module.duckdb, "connect", fake_connect)
    monkeypatch.setattr(db_module.time, "sleep", lambda seconds: sleeps.append(seconds))

    with pytest.raises(RuntimeError, match="sedang dipakai"):
        db_module.connect(Path("x.duckdb"))

    assert len(attempts) == db_module.LOCK_RETRY_ATTEMPTS
    assert len(sleeps) == db_module.LOCK_RETRY_ATTEMPTS - 1
    assert sleeps == [
        db_module.LOCK_RETRY_BASE_DELAY_SECONDS * (2**index)
        for index in range(db_module.LOCK_RETRY_ATTEMPTS - 1)
    ]


def test_connect_succeeds_after_lock_released(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = {"count": 0}
    sleeps: list[float] = []
    connection = object()

    def fake_connect(path: object, read_only: bool = False) -> object:
        calls["count"] += 1
        if calls["count"] < 3:
            raise duckdb.IOException("Could not set lock on file")
        return connection

    monkeypatch.setattr(db_module.duckdb, "connect", fake_connect)
    monkeypatch.setattr(db_module.time, "sleep", lambda seconds: sleeps.append(seconds))

    assert db_module.connect(Path("x.duckdb"), read_only=True) is connection
    assert len(sleeps) == 2


def test_connect_does_not_retry_unrelated_io_errors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = {"count": 0}

    def fake_connect(path: object, read_only: bool = False) -> object:
        calls["count"] += 1
        raise duckdb.IOException("unrelated disk error")

    monkeypatch.setattr(db_module.duckdb, "connect", fake_connect)

    with pytest.raises(duckdb.IOException, match="unrelated"):
        db_module.connect(Path("x.duckdb"))
    assert calls["count"] == 1
