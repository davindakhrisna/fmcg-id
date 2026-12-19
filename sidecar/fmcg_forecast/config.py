from __future__ import annotations

import os
from pathlib import Path

DEFAULT_MODEL_FILENAME = "timesfm3-mixed_int8_16of20-c128-h64.onnx"
FULL_INT8_MODEL_FILENAME = "timesfm3-int8-full-c128-h64.onnx"
MODEL_REPO = "yasserrmd/timesfm-3.0-onnx"

FREQUENCY_HORIZONS = {"daily": 30, "monthly": 12, "quarterly": 8}


def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def default_db_path() -> Path:
    return repo_root() / "desktop" / "data" / "fmcg.duckdb"


def default_model_path() -> Path:
    override = os.environ.get("FMCG_ONNX_MODEL")
    if override:
        return Path(override).expanduser()
    return repo_root() / ".cache" / "models" / DEFAULT_MODEL_FILENAME
