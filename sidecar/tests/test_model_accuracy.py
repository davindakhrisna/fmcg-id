import json
import math
import os
from collections import defaultdict
from pathlib import Path

import numpy as np
import pytest
from open_fmcg_forecast.config import default_model_path
from open_fmcg_forecast.model import QUANTILE_KEYS, TimesFmOnnx

ROOT = Path(__file__).resolve().parents[2]
SEED_SNAPSHOT = ROOT / "data" / "seed-dashboard.json"


def _require_model() -> Path:
    model_path = default_model_path()
    if model_path.is_file():
        return model_path
    if os.environ.get("OPEN_FMCG_REQUIRE_REAL_MODEL") == "1":
        pytest.fail(
            f"TimesFM model is required for the accuracy gate but is missing at {model_path}"
        )
    pytest.skip(
        "TimesFM ONNX model not downloaded (run open-fmcg-fetch-model); "
        "set OPEN_FMCG_REQUIRE_REAL_MODEL=1 in CI"
    )


def test_timesfm_daily_30_day_backtest_accuracy() -> None:
    model_path = _require_model()
    snapshot = json.loads(SEED_SNAPSHOT.read_text(encoding="utf-8"))
    metadata = {item["id"]: item for item in snapshot["series"]}
    observations: dict[str, list[tuple[str, float]]] = defaultdict(list)
    for row in snapshot["observations"]:
        observations[row["series_id"]].append((row["ts"], float(row["value"])))
    model = TimesFmOnnx(model_path, threads=2)
    horizon = 30
    errors: list[float] = []
    for series_id, meta in metadata.items():
        if meta["frequency"] != "daily":
            continue
        rows = sorted(observations[series_id])
        values = [value for _, value in rows]
        if len(values) < 128 + horizon:
            continue
        context = values[-(128 + horizon) : -horizon]
        actual = np.asarray(values[-horizon:], dtype=float)
        forecast = model.forecast(context, horizon)
        assert len(forecast) == horizon
        for point in forecast:
            ordered = [point[key] for key in QUANTILE_KEYS]
            assert ordered == sorted(ordered)
            assert all(math.isfinite(value) for value in ordered)
            assert point["q10"] <= point["q50"] <= point["q90"]
        median = np.asarray([point["q50"] for point in forecast], dtype=float)
        smape = (
            np.mean(
                2.0 * np.abs(median - actual) / (np.abs(median) + np.abs(actual) + 1e-9)
            )
            * 100.0
        )
        errors.append(float(smape))
    assert len(errors) >= 15
    mean_smape = float(np.mean(errors))
    median_smape = float(np.median(errors))
    max_smape = float(np.max(errors))
    print(
        f"TimesFM daily 30-day holdout: n={len(errors)} "
        f"mean_sMAPE={mean_smape:.2f}% median={median_smape:.2f}% max={max_smape:.2f}%"
    )
    assert mean_smape <= 6.0
    assert median_smape <= 5.0
    assert max_smape <= 12.0
