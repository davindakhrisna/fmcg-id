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
        raise FileNotFoundError(f"Model tidak ditemukan: {path}")
    size = path.stat().st_size
    if size != spec.size:
        message = (
            f"Ukuran model {path} tidak sesuai ({size} != {spec.size}). "
            "Hapus file lalu unduh ulang dengan `open-fmcg-fetch-model`."
        )
        raise ValueError(message)
    actual = file_sha256(path)
    if actual != spec.sha256:
        message = (
            f"Checksum SHA-256 model {path} tidak cocok. "
            "Hapus file lalu unduh ulang dengan `open-fmcg-fetch-model`."
        )
        raise ValueError(message)


class TimesFmOnnx:
    def __init__(self, model_path: Path, threads: int = 2) -> None:
        model_path = Path(model_path)
        if threads < 1:
            raise ValueError("threads must be at least 1")
        if not model_path.is_file():
            message = (
                f"TimesFM ONNX model not found at {model_path}. "
                "Run `uv run --project sidecar open-fmcg-fetch-model` first or set OPEN_FMCG_ONNX_MODEL."
            )
            raise FileNotFoundError(message)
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
            message = f"Gagal memuat model ONNX {model_path}: {error}"
            raise RuntimeError(message) from error
        inputs = self._session.get_inputs()
        outputs = self._session.get_outputs()
        if len(inputs) != 1 or inputs[0].name != INPUT_NAME:
            names = [item.name for item in inputs]
            message = f"Input ONNX tidak dikenali {names}; diharapkan '{INPUT_NAME}'"
            raise RuntimeError(message)
        if len(outputs) != 1 or outputs[0].name != OUTPUT_NAME:
            names = [item.name for item in outputs]
            message = f"Output ONNX tidak dikenali {names}; diharapkan '{OUTPUT_NAME}'"
            raise RuntimeError(message)
        self.model_path = model_path
        self.model_name = f"timesfm-3.0-onnx:{model_path.name}"

    def forecast(self, values: Sequence[float], horizon: int) -> list[dict[str, float]]:
        if horizon < 1 or horizon > MAX_HORIZON:
            raise ValueError(f"horizon must be between 1 and {MAX_HORIZON}")
        series = np.asarray(values, dtype=np.float32)
        if series.ndim != 1 or series.size == 0:
            raise ValueError("values must be a non-empty 1D sequence")
        if series.size < CONTEXT_LENGTH:
            message = (
                f"TimesFM ONNX membutuhkan minimal {CONTEXT_LENGTH} observasi, "
                f"diterima {series.size}"
            )
            raise ValueError(message)
        if not np.all(np.isfinite(series)):
            raise ValueError("values must be finite")
        context = series[-CONTEXT_LENGTH:].reshape(1, 1, CONTEXT_LENGTH)
        try:
            (raw,) = self._session.run(
                [OUTPUT_NAME], {INPUT_NAME: context.astype(np.float32)}
            )
        except Exception as error:
            message = f"Inferensi ONNX gagal: {error}"
            raise RuntimeError(message) from error
        output = np.asarray(raw, dtype=np.float64)
        expected = (1, 1, MAX_HORIZON, len(QUANTILE_KEYS))
        if output.shape != expected:
            message = f"Bentuk output ONNX {output.shape}, diharapkan {expected}"
            raise RuntimeError(message)
        quantiles = np.sort(output[0, 0, :horizon, :], axis=-1)
        if not np.all(np.isfinite(quantiles)):
            raise RuntimeError("Model ONNX menghasilkan nilai non-finite")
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
        raise ValueError(f"Model tidak dikenal: {filename}. Pilihan: {allowed}")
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
    raise RuntimeError(
        f"Unduhan model gagal setelah 3 percobaan: {last_error}. "
        "Progres tersimpan di cache dan akan dilanjutkan saat dicoba lagi."
    ) from last_error
