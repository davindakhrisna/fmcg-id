from __future__ import annotations

import json
import os
import sys

ERROR_PREFIX = "openfmcg-error-v1:"


class LocalizedError(Exception):
    def __init__(self, code: str, message: str, **params: object) -> None:
        super().__init__(message)
        self.code = code
        self.params = params

    def token(self) -> str:
        payload = {"code": self.code, "params": self.params}
        return ERROR_PREFIX + json.dumps(
            payload, separators=(",", ":"), ensure_ascii=False, default=str
        )


class LocalizedValueError(LocalizedError, ValueError):
    pass


class LocalizedTypeError(LocalizedError, TypeError):
    pass


class LocalizedRuntimeError(LocalizedError, RuntimeError):
    pass


class LocalizedFileNotFoundError(LocalizedError, FileNotFoundError):
    pass


def error_text(error: BaseException) -> str:
    if os.environ.get("OPEN_FMCG_ERROR_PROTOCOL") == "1" and isinstance(
        error, LocalizedError
    ):
        return error.token()
    return str(error)


def report_error(command: str, error: BaseException) -> None:
    if os.environ.get("OPEN_FMCG_ERROR_PROTOCOL") == "1":
        if isinstance(error, LocalizedError):
            print(error.token(), file=sys.stderr)
        else:
            fallback = LocalizedError(
                "sidecar.failed",
                str(error),
                command=command,
                detail=str(error),
            )
            print(fallback.token(), file=sys.stderr)
        return
    print(f"{command} failed: {error}", file=sys.stderr)
