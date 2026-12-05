"""OpenAI GPT Image edits with bounded responses and safe diagnostics."""

from __future__ import annotations

import base64
import binascii
import re
import time
from typing import Any

import httpx

from app.platform.http.client import get_http_client
from app.platform.settings.config import settings
from app.platform.storage.image_provenance import ImageProviderResult, safe_provider_model
from app.platform.storage.image_provider_registry import image_provider_for_model

MAX_PROVIDER_RESPONSE_BYTES = 35 * 1024 * 1024
MAX_GENERATED_IMAGE_BYTES = 25 * 1024 * 1024
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
_SAFE_DIAGNOSTIC_TOKEN = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
_SUPPORTED_MODELS = {"gpt-image-2.6-sunburst", "gpt-image-2.6-flare"}


class OpenAIImageProviderError(RuntimeError):
    """Safe provider classification without credentials or response payloads."""

    def __init__(self, code: str, diagnostics: dict[str, object] | None = None):
        super().__init__(code)
        self.code = code
        self.diagnostics = diagnostics or {}


def _safe_diagnostic_token(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    normalized = value.strip()
    return normalized if _SAFE_DIAGNOSTIC_TOKEN.fullmatch(normalized) else None


def _provider_error_code(status_code: int) -> str:
    if status_code in {401, 403}:
        return "OPENAI_AUTH_FAILED"
    if status_code == 429:
        return "OPENAI_RATE_LIMITED"
    if status_code == 408 or status_code >= 500:
        return "OPENAI_PROVIDER_UNAVAILABLE"
    return "OPENAI_REQUEST_REJECTED"


def _provider_request_id(response: httpx.Response) -> str | None:
    return _safe_diagnostic_token(response.headers.get("x-request-id"))


def _provider_error_detail(response: httpx.Response) -> str | None:
    """Retain a stable provider code, never the response message or body."""
    if len(response.content) > 8192:
        return None
    try:
        payload = response.json()
    except (UnicodeDecodeError, ValueError, TypeError):
        return None
    error = payload.get("error") if isinstance(payload, dict) else None
    if not isinstance(error, dict):
        return None
    return _safe_diagnostic_token(error.get("code")) or _safe_diagnostic_token(error.get("type"))


def _extract_image(payload: Any) -> bytes:
    data = payload.get("data") if isinstance(payload, dict) else None
    encoded = (
        data[0].get("b64_json")
        if isinstance(data, list) and data and isinstance(data[0], dict)
        else None
    )
    if not isinstance(encoded, str) or not encoded:
        raise OpenAIImageProviderError("MODEL_RETURNED_NO_IMAGE")
    try:
        image = base64.b64decode(encoded, validate=True)
    except (binascii.Error, TypeError, ValueError) as error:
        raise OpenAIImageProviderError("MODEL_RETURNED_INVALID_IMAGE") from error
    if not image.startswith(PNG_SIGNATURE) or len(image) > MAX_GENERATED_IMAGE_BYTES:
        raise OpenAIImageProviderError("MODEL_RETURNED_INVALID_IMAGE")
    return image


def _response_model(payload: Any) -> str | None:
    return safe_provider_model(payload.get("model")) if isinstance(payload, dict) else None


async def edit_image_with_evidence(
    data: bytes,
    mime_type: str,
    model: str,
    api_key: str,
    prompt: str,
) -> ImageProviderResult:
    try:
        provider = image_provider_for_model(model)
    except ValueError as error:
        raise OpenAIImageProviderError("OPENAI_MODEL_NOT_ALLOWED") from error
    if provider.id != "openai" or model not in _SUPPORTED_MODELS:
        raise OpenAIImageProviderError("OPENAI_MODEL_NOT_ALLOWED")
    if mime_type not in {"image/jpeg", "image/png", "image/webp"}:
        raise OpenAIImageProviderError("SOURCE_IMAGE_UNSUPPORTED_FORMAT")
    if not api_key:
        raise OpenAIImageProviderError(
            "OPENAI_NOT_CONFIGURED",
            {"stage": "provider_request", "provider": "openai"},
        )

    extension = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}[mime_type]
    client = await get_http_client(
        "openai-image",
        timeout=httpx.Timeout(settings.gemini_request_timeout_seconds, connect=10.0),
        follow_redirects=False,
    )
    provider_started = time.perf_counter()
    try:
        response = await client.post(
            "https://api.openai.com/v1/images/edits",
            headers={"Authorization": f"Bearer {api_key}"},
            data={
                "model": model,
                "prompt": prompt,
                "size": "1024x1024",
                "quality": "medium",
                "complexity": "medium",
                "output_format": "png",
            },
            files={"image[]": (f"source.{extension}", data, mime_type)},
        )
    except httpx.HTTPError as error:
        raise OpenAIImageProviderError(
            "OPENAI_PROVIDER_UNAVAILABLE",
            {
                "stage": "provider_request",
                "provider": "openai",
                "provider_duration_ms": round((time.perf_counter() - provider_started) * 1000),
            },
        ) from error

    duration_ms = round((time.perf_counter() - provider_started) * 1000)
    if response.status_code < 200 or response.status_code >= 300:
        raise OpenAIImageProviderError(
            _provider_error_code(response.status_code),
            {
                "stage": "provider_request",
                "provider": "openai",
                "provider_http_status": response.status_code,
                "provider_request_id": _provider_request_id(response),
                "provider_error_code": _provider_error_detail(response),
                "provider_duration_ms": duration_ms,
            },
        )
    if len(response.content) > MAX_PROVIDER_RESPONSE_BYTES:
        raise OpenAIImageProviderError(
            "MODEL_RETURNED_INVALID_IMAGE",
            {
                "stage": "output_validation",
                "provider": "openai",
                "provider_http_status": response.status_code,
                "provider_request_id": _provider_request_id(response),
                "provider_duration_ms": duration_ms,
            },
        )
    try:
        payload = response.json()
    except (UnicodeDecodeError, ValueError, TypeError) as error:
        raise OpenAIImageProviderError(
            "MODEL_RETURNED_INVALID_IMAGE",
            {
                "stage": "output_validation",
                "provider": "openai",
                "provider_http_status": response.status_code,
                "provider_request_id": _provider_request_id(response),
                "provider_duration_ms": duration_ms,
            },
        ) from error
    try:
        image = _extract_image(payload)
    except OpenAIImageProviderError as error:
        error.diagnostics = {
            "stage": "output_validation",
            "provider": "openai",
            "provider_http_status": response.status_code,
            "provider_request_id": _provider_request_id(response),
            "provider_duration_ms": duration_ms,
        }
        raise
    return ImageProviderResult(image=image, provider_model=_response_model(payload))


__all__ = ["OpenAIImageProviderError", "edit_image_with_evidence"]
