import json

from open_fmcg_forecast.errors import (
    ERROR_PREFIX,
    LocalizedTypeError,
    LocalizedValueError,
    report_error,
)


def test_report_error_emits_structured_token_when_protocol_enabled(
    monkeypatch, capsys
) -> None:
    monkeypatch.setenv("OPEN_FMCG_ERROR_PROTOCOL", "1")
    report_error("ingest", LocalizedValueError("csv.empty", "CSV contains no data"))
    stderr = capsys.readouterr().err.strip()
    assert stderr.startswith(ERROR_PREFIX)
    payload = json.loads(stderr[len(ERROR_PREFIX) :])
    assert payload == {"code": "csv.empty", "params": {}}


def test_report_error_keeps_human_message_without_protocol(monkeypatch, capsys) -> None:
    monkeypatch.delenv("OPEN_FMCG_ERROR_PROTOCOL", raising=False)
    report_error(
        "ingest",
        LocalizedTypeError("sku.priceInvalid", "Invalid price", value="true"),
    )
    assert "ingest failed: Invalid price" in capsys.readouterr().err


def test_report_error_wraps_unexpected_errors_with_protocol(
    monkeypatch, capsys
) -> None:
    monkeypatch.setenv("OPEN_FMCG_ERROR_PROTOCOL", "1")
    report_error("forecast", RuntimeError("boom"))
    stderr = capsys.readouterr().err.strip()
    payload = json.loads(stderr[len(ERROR_PREFIX) :])
    assert payload["code"] == "sidecar.failed"
    assert payload["params"] == {"command": "forecast", "detail": "boom"}
