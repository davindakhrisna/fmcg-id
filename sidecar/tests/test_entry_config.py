from pathlib import Path

from open_fmcg_forecast.config import (
    DEFAULT_MODEL_FILENAME,
    default_db_path,
    default_model_path,
    model_dir,
)
from open_fmcg_forecast.entry import main
from open_fmcg_forecast.model import _resolve_target


def test_data_dir_overrides_db_and_model_paths(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.setenv("OPEN_FMCG_DATA_DIR", str(tmp_path))
    monkeypatch.delenv("OPEN_FMCG_DB_PATH", raising=False)
    monkeypatch.delenv("OPEN_FMCG_ONNX_MODEL", raising=False)
    assert default_db_path() == tmp_path / "open-fmcg.duckdb"
    assert model_dir() == tmp_path / "models"
    assert default_model_path() == tmp_path / "models" / DEFAULT_MODEL_FILENAME
    assert _resolve_target(None, DEFAULT_MODEL_FILENAME) == (
        tmp_path / "models" / DEFAULT_MODEL_FILENAME
    )


def test_explicit_db_and_model_overrides(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.setenv("OPEN_FMCG_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("OPEN_FMCG_DB_PATH", str(tmp_path / "custom.duckdb"))
    monkeypatch.setenv("OPEN_FMCG_ONNX_MODEL", str(tmp_path / "custom.onnx"))
    assert default_db_path() == tmp_path / "custom.duckdb"
    assert default_model_path() == tmp_path / "custom.onnx"


def test_sidecar_entry_help_and_unknown_command(capsys) -> None:
    assert main(["--help"]) == 0
    assert "forecast" in capsys.readouterr().out
    assert main([]) == 2
    assert "usage" in capsys.readouterr().err
    assert main(["unknown"]) == 2
    assert "unknown command" in capsys.readouterr().err
