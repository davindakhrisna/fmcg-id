from __future__ import annotations

import os
from pathlib import Path

DEFAULT_MODEL_FILENAME = "timesfm3-mixed_int8_16of20-c128-h64.onnx"
FULL_INT8_MODEL_FILENAME = "timesfm3-int8-full-c128-h64.onnx"
MODEL_REPO = "yasserrmd/timesfm-3.0-onnx"

FREQUENCY_HORIZONS = {"daily": 30, "monthly": 12, "quarterly": 8}


def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def data_dir() -> Path | None:
    value = os.environ.get("OPEN_FMCG_DATA_DIR")
    return Path(value).expanduser() if value else None


def default_db_path() -> Path:
    override = os.environ.get("OPEN_FMCG_DB_PATH")
    if override:
        return Path(override).expanduser()
    root = data_dir()
    if root is not None:
        return root / "open-fmcg.duckdb"
    return repo_root() / "desktop" / "data" / "open-fmcg.duckdb"


def model_dir() -> Path:
    root = data_dir()
    if root is not None:
        return root / "models"
    return repo_root() / ".cache" / "models"


def default_model_path() -> Path:
    override = os.environ.get("OPEN_FMCG_ONNX_MODEL")
    if override:
        return Path(override).expanduser()
    return model_dir() / DEFAULT_MODEL_FILENAME
