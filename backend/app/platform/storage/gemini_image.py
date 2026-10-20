"""Cost-bounded Gemini image editing transport.

The application queues non-urgent image edits, so Batch API is the default.
Provider batch names are persisted by the owning domain job before polling.
This module never logs provider responses or credentials.
"""

from __future__ import annotations

import asyncio
import io
import re
import time
import warnings
from dataclasses import dataclass
from typing import Any

from PIL import Image, ImageOps, UnidentifiedImageError

from app.platform.google_genai import genai, types
from app.platform.settings.config import settings
from app.platform.storage.image_provenance import ImageProviderResult, safe_provider_model

MINIMUM_PROVIDER_IMAGE_SIZE = "1K"
TERMINAL_FAILURE_STATES = {
    "JOB_STATE_CANCELLED",
    "JOB_STATE_EXPIRED",
    "JOB_STATE_FAILED",
}
SUCCESS_STATES = {"JOB_STATE_SUCCEEDED", "JOB_STATE_PARTIALLY_SUCCEEDED"}
_SAFE_PROVIDER_ERROR_CODE = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")


class GeminiImageProviderError(RuntimeError):
    """Safe provider classification without provider payloads."""

    def __init__(self, code: str, diagnostics: dict[str, object] | None = None):
        super().__init__(code)
        self.code = code
        self.diagnostics = diagnostics or {}


@dataclass(frozen=True)
class BatchImagePoll:
    state: str
    image: bytes | None = None
    provider_model: str | None = None

    @property
    def pending(self) -> bool:
        return self.image is None


def _provider_error_code(error: Exception) -> str:
    status_code = getattr(error, "code", None) or getattr(error, "status_code", None)
    if status_code in {401, 403}:
        return "GEMINI_AUTH_FAILED"
    if status_code == 429:
        return "GEMINI_RATE_LIMITED"
    if isinstance(status_code, int) and status_code >= 500:
        return "GEMINI_PROVIDER_UNAVAILABLE"
    return "GEMINI_REQUEST_REJECTED"


def _provider_http_status(error: Exception) -> int | None:
    status = getattr(error, "code", None) or getattr(error, "status_code", None)
    return status if isinstance(status, int) and 100 <= status <= 599 else None


def _provider_error_detail(error: Exception) -> str | None:
    """Keep only the provider's token-like status, never exception text/details."""
    status = getattr(error, "status", None)
    if isinstance(status, str) and _SAFE_PROVIDER_ERROR_CODE.fullmatch(status):
        return status
    return None


def _client(api_key: str):
    if not api_key:
        raise GeminiImageProviderError(
            "GEMINI_NOT_CONFIGURED",
            {"stage": "provider_request", "provider": "google-gemini"},
        )
    return genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(timeout=settings.gemini_request_timeout_seconds * 1000),
    )


def _generation_config() -> types.GenerateContentConfig:
    # Flash Lite Image supports only 1K. Explicitly selecting it prevents a
    # future provider default from silently increasing output-token cost.
    return types.GenerateContentConfig(
        response_modalities=["IMAGE"],
        image_config=types.ImageConfig(
            aspect_ratio="1:1",
            image_size=MINIMUM_PROVIDER_IMAGE_SIZE,
        ),
    )


def _extract_image(response: Any) -> bytes:
    for candidate in getattr(response, "candidates", None) or []:
        content = getattr(candidate, "content", None)
        for part in getattr(content, "parts", None) or []:
            inline_data = getattr(part, "inline_data", None)
            data = getattr(inline_data, "data", None) if inline_data else None
            if isinstance(data, bytes) and data:
                return data
            if isinstance(data, str) and data:
                import base64
                import binascii

                try:
                    return base64.b64decode(data, validate=True)
                except (binascii.Error, TypeError, ValueError) as error:
                    raise GeminiImageProviderError("MODEL_RETURNED_INVALID_IMAGE") from error
    raise GeminiImageProviderError("MODEL_RETURNED_NO_IMAGE")


def prepare_model_input(data: bytes, max_dimension: int) -> tuple[bytes, str]:
    """Bound provider input dimensions and inline Batch API payload size."""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as source:
                source.load()
                image = ImageOps.exif_transpose(source).convert("RGBA")
    except (
        UnidentifiedImageError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        OSError,
        ValueError,
    ) as error:
        raise GeminiImageProviderError("SOURCE_IMAGE_INVALID") from error

    image.thumbnail((max_dimension, max_dimension), Image.Resampling.LANCZOS)
    background = Image.new("RGBA", image.size, (255, 255, 255, 255))
    background.alpha_composite(image)
    output = io.BytesIO()
    background.convert("RGB").save(output, format="WEBP", quality=85, method=4)
    return output.getvalue(), "image/webp"


async def generate_image(
    data: bytes,
    mime_type: str,
    model: str,
    api_key: str,
    prompt: str,
) -> bytes:
    return (await generate_image_with_evidence(data, mime_type, model, api_key, prompt)).image


def _response_model(response: Any) -> str | None:
    """Read only the bounded model identifier echoed by the provider."""
    for field_name in ("model_version", "model"):
        value = safe_provider_model(getattr(response, field_name, None))
        if value:
            return value
    return None


async def generate_image_with_evidence(
    data: bytes,
    mime_type: str,
    model: str,
    api_key: str,
    prompt: str,
) -> ImageProviderResult:
    client = _client(api_key)
    provider_started = time.perf_counter()
    try:
        response = await asyncio.to_thread(
            client.models.generate_content,
            model=model,
            contents=[types.Part.from_bytes(data=data, mime_type=mime_type), prompt],
            config=_generation_config(),
        )
    except GeminiImageProviderError:
        raise
    except Exception as error:  # noqa: BLE001 - map provider SDK failures to safe codes
        raise GeminiImageProviderError(
            _provider_error_code(error),
            {
                "stage": "provider_request",
                "provider": "google-gemini",
                "provider_http_status": _provider_http_status(error),
                "provider_error_code": _provider_error_detail(error),
                "provider_duration_ms": round((time.perf_counter() - provider_started) * 1000),
            },
        ) from error
    try:
        image = _extract_image(response)
    except GeminiImageProviderError as error:
        error.diagnostics = {
            "stage": "output_validation",
            "provider": "google-gemini",
            "provider_duration_ms": round((time.perf_counter() - provider_started) * 1000),
        }
        raise
    return ImageProviderResult(image=image, provider_model=_response_model(response))


async def submit_batch_image(
    data: bytes,
    mime_type: str,
    model: str,
    api_key: str,
    prompt: str,
    *,
    display_name: str,
) -> str:
    client = _client(api_key)
    request = types.InlinedRequest(
        contents=[
            types.Content(
                role="user",
                parts=[
                    types.Part.from_bytes(data=data, mime_type=mime_type),
                    types.Part.from_text(text=prompt),
                ],
            )
        ],
        config=_generation_config(),
    )
    provider_started = time.perf_counter()
    try:
        batch_job = await asyncio.to_thread(
            client.batches.create,
            model=model,
            src=[request],
            config=types.CreateBatchJobConfig(display_name=display_name[:128]),
        )
    except Exception as error:  # noqa: BLE001 - map provider SDK failures to safe codes
        raise GeminiImageProviderError(
            _provider_error_code(error),
            {
                "stage": "provider_request",
                "provider": "google-gemini",
                "provider_http_status": _provider_http_status(error),
                "provider_error_code": _provider_error_detail(error),
                "provider_duration_ms": round((time.perf_counter() - provider_started) * 1000),
            },
        ) from error
    batch_name = getattr(batch_job, "name", None)
    if not isinstance(batch_name, str) or not batch_name.startswith("batches/"):
        raise GeminiImageProviderError("GEMINI_BATCH_SUBMISSION_FAILED")
    return batch_name


def _state_name(state: Any) -> str:
    name = getattr(state, "name", None)
    if isinstance(name, str):
        return name
    value = getattr(state, "value", None)
    if isinstance(value, str):
        return value
    return str(state or "JOB_STATE_UNSPECIFIED")


async def poll_batch_image(batch_name: str, api_key: str) -> BatchImagePoll:
    if not batch_name.startswith("batches/") or len(batch_name) > 255:
        raise GeminiImageProviderError("GEMINI_BATCH_REFERENCE_INVALID")
    client = _client(api_key)
    provider_started = time.perf_counter()
    try:
        batch_job = await asyncio.to_thread(client.batches.get, name=batch_name)
    except Exception as error:  # noqa: BLE001 - map provider SDK failures to safe codes
        raise GeminiImageProviderError(
            _provider_error_code(error),
            {
                "stage": "provider_request",
                "provider": "google-gemini",
                "provider_http_status": _provider_http_status(error),
                "provider_error_code": _provider_error_detail(error),
                "provider_duration_ms": round((time.perf_counter() - provider_started) * 1000),
            },
        ) from error

    state = _state_name(getattr(batch_job, "state", None))
    provider_duration_ms = round((time.perf_counter() - provider_started) * 1000)
    if state in TERMINAL_FAILURE_STATES:
        raise GeminiImageProviderError(
            "GEMINI_BATCH_FAILED",
            {
                "stage": "provider_request",
                "provider": "google-gemini",
                "provider_duration_ms": provider_duration_ms,
            },
        )
    if state not in SUCCESS_STATES:
        if state == "JOB_STATE_UNSPECIFIED":
            raise GeminiImageProviderError(
                "GEMINI_PROVIDER_UNAVAILABLE",
                {
                    "stage": "provider_request",
                    "provider": "google-gemini",
                    "provider_duration_ms": provider_duration_ms,
                },
            )
        return BatchImagePoll(state=state)

    destination = getattr(batch_job, "dest", None)
    responses = getattr(destination, "inlined_responses", None) or []
    if len(responses) != 1 or getattr(responses[0], "error", None):
        raise GeminiImageProviderError(
            "GEMINI_BATCH_FAILED",
            {
                "stage": "provider_request",
                "provider": "google-gemini",
                "provider_duration_ms": provider_duration_ms,
            },
        )
    response = getattr(responses[0], "response", None)
    if response is None:
        raise GeminiImageProviderError(
            "MODEL_RETURNED_NO_IMAGE",
            {
                "stage": "output_validation",
                "provider": "google-gemini",
                "provider_duration_ms": provider_duration_ms,
            },
        )
    provider_model = _response_model(response) or safe_provider_model(
        getattr(batch_job, "model", None)
    )
    try:
        image = _extract_image(response)
    except GeminiImageProviderError as error:
        error.diagnostics = {
            "stage": "output_validation",
            "provider": "google-gemini",
            "provider_duration_ms": provider_duration_ms,
        }
        raise
    return BatchImagePoll(state=state, image=image, provider_model=provider_model)


__all__ = [
    "BatchImagePoll",
    "GeminiImageProviderError",
    "generate_image",
    "generate_image_with_evidence",
    "poll_batch_image",
    "prepare_model_input",
    "submit_batch_image",
]
