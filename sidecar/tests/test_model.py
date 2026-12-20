import hashlib
import math
from datetime import date
from pathlib import Path

import duckdb
import open_fmcg_forecast.model as model_module
import pytest
from open_fmcg_forecast.config import (
    DEFAULT_MODEL_FILENAME,
    FULL_INT8_MODEL_FILENAME,
    default_model_path,
)
from open_fmcg_forecast.forecast import run_forecast
from open_fmcg_forecast.model import (
    CONTEXT_LENGTH,
    MAX_HORIZON,
    MODEL_SPECS,
    QUANTILE_KEYS,
    ModelSpec,
    TimesFmOnnx,
    _resolve_target,
    fetch_model,
    verify_model_file,
)
from open_fmcg_forecast.seed import run_seed


def test_model_requires_existing_file(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError):
        TimesFmOnnx(tmp_path / "missing.onnx")


def test_model_rejects_corrupt_pinned_filename(tmp_path: Path) -> None:
    fake = tmp_path / DEFAULT_MODEL_FILENAME
    fake.write_bytes(b"not-the-real-model")
    with pytest.raises(ValueError, match="wrong size|checksum mismatch"):
        TimesFmOnnx(fake)


def test_verify_model_file_detects_size_and_checksum_mismatch(tmp_path: Path) -> None:
    content = b"tiny-model"
    path = tmp_path / "model.onnx"
    path.write_bytes(content)
    spec = ModelSpec(
        filename="model.onnx",
        revision="rev",
        sha256=hashlib.sha256(content).hexdigest(),
        size=len(content),
    )
    verify_model_file(path, spec)

    with pytest.raises(ValueError, match="wrong size"):
        verify_model_file(path, ModelSpec("model.onnx", "rev", spec.sha256, 999))
    with pytest.raises(ValueError, match="checksum mismatch"):
        verify_model_file(path, ModelSpec("model.onnx", "rev", "0" * 64, len(content)))


def test_resolve_target_paths(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.delenv("OPEN_FMCG_ONNX_MODEL", raising=False)
    default_target = _resolve_target(None, DEFAULT_MODEL_FILENAME)
    assert default_target.name == DEFAULT_MODEL_FILENAME
    assert default_target.parent.name == "models"

    other_target = _resolve_target(None, FULL_INT8_MODEL_FILENAME)
    assert other_target.name == FULL_INT8_MODEL_FILENAME

    directory_target = _resolve_target(tmp_path / "models", DEFAULT_MODEL_FILENAME)
    assert directory_target == tmp_path / "models" / DEFAULT_MODEL_FILENAME

    exact_target = _resolve_target(tmp_path / "custom.onnx", DEFAULT_MODEL_FILENAME)
    assert exact_target == tmp_path / "custom.onnx"

    monkeypatch.setenv("OPEN_FMCG_ONNX_MODEL", str(tmp_path / "env-model.onnx"))
    assert _resolve_target(None, DEFAULT_MODEL_FILENAME) == tmp_path / "env-model.onnx"


def test_fetch_model_rejects_unknown_filename(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="Unknown model"):
        fetch_model(tmp_path, "unknown.onnx")


def test_fetch_model_rejects_corrupt_existing_file(tmp_path: Path) -> None:
    target = tmp_path / DEFAULT_MODEL_FILENAME
    target.write_bytes(b"corrupt")
    with pytest.raises(ValueError, match="wrong size"):
        fetch_model(tmp_path)


def test_fetch_model_downloads_verifies_and_moves_into_place(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    content = b"verified-test-model"
    spec = ModelSpec(
        filename="test-model.onnx",
        revision="pinned-revision",
        sha256=hashlib.sha256(content).hexdigest(),
        size=len(content),
    )
    monkeypatch.setitem(MODEL_SPECS, spec.filename, spec)
    calls: list[dict[str, object]] = []

    def fake_download(**kwargs):
        calls.append(kwargs)
        destination = Path(str(kwargs["local_dir"])) / str(kwargs["filename"])
        destination.write_bytes(content)
        return str(destination)

    monkeypatch.setattr("huggingface_hub.hf_hub_download", fake_download)
    target = fetch_model(tmp_path, spec.filename)
    assert target == tmp_path / spec.filename
    assert target.read_bytes() == content
    assert calls[0]["revision"] == "pinned-revision"
    assert calls[0]["repo_id"] == model_module.MODEL_REPO
    assert list(tmp_path.glob(".open-fmcg-model-*")) == []

    calls.clear()
    assert fetch_model(tmp_path, spec.filename) == target
    assert calls == []


@pytest.mark.skipif(
    not default_model_path().is_file(),
    reason="TimesFM ONNX model not downloaded (run open-fmcg-fetch-model)",
)
def test_real_onnx_model_forecast(tmp_path: Path) -> None:
    model = TimesFmOnnx(default_model_path(), threads=2)
    with pytest.raises(ValueError, match="at least 128"):
        model.forecast([100.0] * 127, 5)
    with pytest.raises(ValueError):
        model.forecast([100.0] * 128, 0)

    values = [100.0 + index * 0.2 + (index % 7) for index in range(200)]
    points = model.forecast(values, 30)
    assert len(points) == 30
    for point in points:
        assert tuple(point.keys()) == QUANTILE_KEYS
        ordered = [point[key] for key in QUANTILE_KEYS]
        assert ordered == sorted(ordered)
        assert all(math.isfinite(value) for value in ordered)
        assert 80.0 < point["q50"] < 240.0

    db_path = tmp_path / "open-fmcg.duckdb"
    run_seed(db_path, as_of=date(2026, 12, 19))
    summary = run_forecast(
        db_path=db_path,
        model_path=default_model_path(),
        series_ids=["a:pangan:beras-medium", "c:sku:indomie-goreng-85g"],
    )
    assert summary["series"] == 1
    assert summary["points"] == 30
    skipped = summary["skipped"]
    assert isinstance(skipped, list)
    assert skipped[0]["series_id"] == "c:sku:indomie-goreng-85g"
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        rows = conn.execute(
            "SELECT q10, q50, q90 FROM forecasts WHERE series_id = 'a:pangan:beras-medium'"
        ).fetchall()
        assert len(rows) == 30
        assert all(q10 <= q50 <= q90 for q10, q50, q90 in rows)
        assert CONTEXT_LENGTH == 128
        assert MAX_HORIZON == 64
    finally:
        conn.close()
