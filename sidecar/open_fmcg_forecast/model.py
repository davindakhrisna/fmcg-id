from __future__ import annotations

import hashlib
import os
import shutil
import time
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import onnxruntime as ort

from .config import (
    DEFAULT_MODEL_FILENAME,
    FULL_INT8_MODEL_FILENAME,
    MODEL_REPO,
    default_model_path,
    model_dir,
)
from .errors import (
    LocalizedFileNotFoundError,
    LocalizedRuntimeError,
    LocalizedValueError,
)

CONTEXT_LENGTH = 128
MAX_HORIZON = 64
QUANTILE_KEYS: tuple[str, ...] = (
    "q10",
    "q20",
    "q30",
    "q40",
    "q50",
    "q60",
    "q70",
    "q80",
    "q90",
)
INPUT_NAME = "target"
OUTPUT_NAME = "forecast_quantiles"
HF_REVISION = "e2a9b1eea600c16c58428f420987128cf89fe8bd"


@dataclass(frozen=True)
class ModelSpec:
    filename: str
    revision: str
    sha256: str
    size: int


MODEL_SPECS: dict[str, ModelSpec] = {
    DEFAULT_MODEL_FILENAME: ModelSpec(
        filename=DEFAULT_MODEL_FILENAME,
        revision=HF_REVISION,
        sha256="5e928550a1782478ab5af575a247c18a3444dc9d71743f91f9fb3ff27d59353e",
        size=533522942,
    ),
    FULL_INT8_MODEL_FILENAME: ModelSpec(
        filename=FULL_INT8_MODEL_FILENAME,
        revision=HF_REVISION,
        sha256="24b41f1e72ca5c980b21ba336e7ee1f8319dd91fbcfda0944ba22784649ffb61",
        size=338353269,
    ),
}


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_model_file(path: Path, spec: ModelSpec) -> None:
    if not path.is_file():
        raise LocalizedFileNotFoundError(
            "model.notFound", f"Model not found: {path}", path=str(path)
        )
    size = path.stat().st_size
    if size != spec.size:
        message = (
            f"Model file {path} has the wrong size ({size} != {spec.size}). "
            "Delete the file and download it again with `open-fmcg-fetch-model`."
        )
        raise LocalizedValueError(
            "model.sizeMismatch",
            message,
            path=str(path),
            size=size,
            expected=spec.size,
        )
    actual = file_sha256(path)
    if actual != spec.sha256:
        message = (
            f"SHA-256 checksum mismatch for model {path}. "
            "Delete the file and download it again with `open-fmcg-fetch-model`."
        )
        raise LocalizedValueError("model.checksumMismatch", message, path=str(path))


class TimesFmOnnx:
    def __init__(self, model_path: Path, threads: int = 2) -> None:
        model_path = Path(model_path)
        if threads < 1:
            raise LocalizedValueError(
                "model.threadsInvalid", "threads must be at least 1"
            )
        if not model_path.is_file():
            message = (
                f"TimesFM ONNX model not found at {model_path}. "
                "Run `uv run --project sidecar open-fmcg-fetch-model` first or set OPEN_FMCG_ONNX_MODEL."
            )
            raise LocalizedFileNotFoundError(
                "model.notFound", message, path=str(model_path)
            )
        spec = MODEL_SPECS.get(model_path.name)
        if spec is not None:
            verify_model_file(model_path, spec)
        options = ort.SessionOptions()
        options.intra_op_num_threads = threads
        options.inter_op_num_threads = 1
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        try:
            self._session = ort.InferenceSession(
                str(model_path),
                sess_options=options,
                providers=["CPUExecutionProvider"],
            )
        except Exception as error:
            message = f"Failed to load ONNX model {model_path}: {error}"
            raise LocalizedRuntimeError(
                "model.loadFailed", message, path=str(model_path), error=str(error)
            ) from error
        inputs = self._session.get_inputs()
        outputs = self._session.get_outputs()
        if len(inputs) != 1 or inputs[0].name != INPUT_NAME:
            names = [item.name for item in inputs]
            message = f"Unrecognized ONNX inputs {names}; expected '{INPUT_NAME}'"
            raise LocalizedRuntimeError(
                "model.inputInvalid",
                message,
                names=", ".join(names),
                expected=INPUT_NAME,
            )
        if len(outputs) != 1 or outputs[0].name != OUTPUT_NAME:
            names = [item.name for item in outputs]
            message = f"Unrecognized ONNX outputs {names}; expected '{OUTPUT_NAME}'"
            raise LocalizedRuntimeError(
                "model.outputInvalid",
                message,
                names=", ".join(names),
                expected=OUTPUT_NAME,
            )
        self.model_path = model_path
        self.model_name = f"timesfm-3.0-onnx:{model_path.name}"

    def forecast(self, values: Sequence[float], horizon: int) -> list[dict[str, float]]:
        if horizon < 1 or horizon > MAX_HORIZON:
            raise LocalizedValueError(
                "model.horizonInvalid",
                f"horizon must be between 1 and {MAX_HORIZON}",
                max=MAX_HORIZON,
            )
        series = np.asarray(values, dtype=np.float32)
        if series.ndim != 1 or series.size == 0:
            raise LocalizedValueError(
                "model.valuesInvalid", "values must be a non-empty 1D sequence"
            )
        if series.size < CONTEXT_LENGTH:
            message = (
                f"TimesFM ONNX requires at least {CONTEXT_LENGTH} observations, "
                f"got {series.size}"
            )
            raise LocalizedValueError(
                "model.contextTooShort",
                message,
                min=CONTEXT_LENGTH,
                count=series.size,
            )
        if not np.all(np.isfinite(series)):
            raise LocalizedValueError("model.valuesNonFinite", "values must be finite")
        context = series[-CONTEXT_LENGTH:].reshape(1, 1, CONTEXT_LENGTH)
        try:
            (raw,) = self._session.run(
                [OUTPUT_NAME], {INPUT_NAME: context.astype(np.float32)}
            )
        except Exception as error:
            message = f"ONNX inference failed: {error}"
            raise LocalizedRuntimeError(
                "model.inferenceFailed", message, error=str(error)
            ) from error
        output = np.asarray(raw, dtype=np.float64)
        expected = (1, 1, MAX_HORIZON, len(QUANTILE_KEYS))
        if output.shape != expected:
            message = f"ONNX output shape {output.shape}, expected {expected}"
            raise LocalizedRuntimeError(
                "model.outputShapeInvalid",
                message,
                shape=str(output.shape),
                expected=str(expected),
            )
        quantiles = np.sort(output[0, 0, :horizon, :], axis=-1)
        if not np.all(np.isfinite(quantiles)):
            raise LocalizedRuntimeError(
                "model.nonFiniteOutput", "ONNX model produced non-finite values"
            )
        return [
            {key: float(value) for key, value in zip(QUANTILE_KEYS, row, strict=True)}
            for row in quantiles
        ]


def _resolve_target(model_path: Path | None, filename: str) -> Path:
    if model_path is not None:
        if model_path.suffix != ".onnx":
            return model_path / filename
        return model_path
    if filename == DEFAULT_MODEL_FILENAME and os.environ.get("OPEN_FMCG_ONNX_MODEL"):
        return default_model_path()
    return model_dir() / filename


def fetch_model(
    model_path: Path | None = None,
    filename: str = DEFAULT_MODEL_FILENAME,
) -> Path:
    spec = MODEL_SPECS.get(filename)
    if spec is None:
        allowed = ", ".join(sorted(MODEL_SPECS))
        raise LocalizedValueError(
            "model.unknownName",
            f"Unknown model: {filename}. Allowed: {allowed}",
            filename=filename,
            allowed=allowed,
        )
    target = _resolve_target(
        Path(model_path) if model_path is not None else None, filename
    )
    if target.exists():
        verify_model_file(target, spec)
        return target

    from huggingface_hub import hf_hub_download

    target.parent.mkdir(parents=True, exist_ok=True)
    cache_dir = target.parent / ".cache" / "huggingface" / "download"
    last_error: Exception | None = None
    for attempt in range(3):
        try:
            downloaded = Path(
                hf_hub_download(
                    repo_id=MODEL_REPO,
                    filename=filename,
                    revision=spec.revision,
                    local_dir=str(target.parent),
                    cache_dir=str(target.parent / ".cache" / "huggingface"),
                )
            )
            if downloaded.resolve() != target.resolve():
                verify_model_file(downloaded, spec)
                os.replace(downloaded, target)
            verify_model_file(target, spec)
            if cache_dir.exists():
                shutil.rmtree(cache_dir, ignore_errors=True)
            return target
        except (OSError, TimeoutError) as error:
            last_error = error
            if attempt < 2:
                time.sleep(1.5 ** (attempt + 1))
        except Exception as error:
            name = type(error).__name__
            if name in {"HfHubHTTPError", "LocalEntryNotFoundError", "ConnectionError"}:
                last_error = error
                if attempt < 2:
                    time.sleep(1.5 ** (attempt + 1))
                continue
            raise
    assert last_error is not None
    raise LocalizedRuntimeError(
        "model.downloadFailed",
        f"Model download failed after 3 attempts: {last_error}. "
        "Progress is cached and will resume on the next try.",
        error=str(last_error),
    ) from last_error
