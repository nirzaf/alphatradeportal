"""Microsoft Foundry MAI image-edit transport with bounded, safe responses."""

from __future__ import annotations

import asyncio
import base64
import binascii
from typing import Any

import httpx

from app.platform.http.client import get_http_client
from app.platform.settings.config import settings
from app.platform.storage.image_provenance import ImageProviderResult, safe_provider_model
from app.platform.storage.image_provider_registry import (
    image_provider_for_model,
    supports_batch_image,
)

MAX_PROVIDER_RESPONSE_BYTES = 35 * 1024 * 1024
MAX_GENERATED_IMAGE_BYTES = 25 * 1024 * 1024
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
ENTRA_SCOPE = "https://cognitiveservices.azure.com/.default"
_entra_credential: Any = None


class MaiImageProviderError(RuntimeError):
    """Safe provider classification without credentials or response payloads."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def is_mai_image_model(model: str) -> bool:
    try:
        return image_provider_for_model(model).id == "azure-mai"
    except ValueError:
        return False


async def _auth_headers(api_key: str) -> dict[str, str]:
    global _entra_credential
    if settings.azure_mai_use_entra_id:
        if _entra_credential is None:
            from azure.identity import (  # pyright: ignore[reportMissingImports]
                DefaultAzureCredential,  # pyright: ignore[reportMissingImports]
            )

            _entra_credential = DefaultAzureCredential()
        try:
            token = await asyncio.to_thread(_entra_credential.get_token, ENTRA_SCOPE)
        except Exception as error:  # noqa: BLE001 - never expose credential-chain diagnostics
            raise MaiImageProviderError("MAI_AUTH_FAILED") from error
        if not token.token:
            raise MaiImageProviderError("MAI_AUTH_FAILED")
        return {"Authorization": f"Bearer {token.token}"}
    if api_key:
        return {"api-key": api_key}
    raise MaiImageProviderError("MAI_NOT_CONFIGURED")


def _provider_error_code(status_code: int) -> str:
    if status_code in {401, 403}:
        return "MAI_AUTH_FAILED"
    if status_code == 429:
        return "MAI_RATE_LIMITED"
    if status_code >= 500:
        return "MAI_PROVIDER_UNAVAILABLE"
    return "MAI_REQUEST_REJECTED"


def _extract_image(payload: Any) -> bytes:
    data = payload.get("data") if isinstance(payload, dict) else None
    encoded = (
        data[0].get("b64_json")
        if isinstance(data, list) and data and isinstance(data[0], dict)
        else None
    )
    if not isinstance(encoded, str) or not encoded:
        raise MaiImageProviderError("MODEL_RETURNED_NO_IMAGE")
    try:
        image = base64.b64decode(encoded, validate=True)
    except (binascii.Error, TypeError, ValueError) as error:
        raise MaiImageProviderError("MODEL_RETURNED_INVALID_IMAGE") from error
    if not image.startswith(PNG_SIGNATURE) or len(image) > MAX_GENERATED_IMAGE_BYTES:
        raise MaiImageProviderError("MODEL_RETURNED_INVALID_IMAGE")
    return image


def _response_model(payload: Any) -> str | None:
    """Read an optional bounded model echo without retaining provider payloads."""
    if not isinstance(payload, dict):
        return None
    return safe_provider_model(payload.get("model"))


async def edit_image(
    data: bytes,
    mime_type: str,
    model: str,
    api_key: str,
    prompt: str,
) -> bytes:
    return (await edit_image_with_evidence(data, mime_type, model, api_key, prompt)).image


async def edit_image_with_evidence(
    data: bytes,
    mime_type: str,
    model: str,
    api_key: str,
    prompt: str,
) -> ImageProviderResult:
    if not is_mai_image_model(model):
        raise MaiImageProviderError("MAI_MODEL_NOT_ALLOWED")
    if mime_type not in {"image/jpeg", "image/png"}:
        raise MaiImageProviderError("SOURCE_IMAGE_UNSUPPORTED_FORMAT")
    client = await get_http_client(
        "azure-mai-image",
        timeout=httpx.Timeout(settings.gemini_request_timeout_seconds, connect=10.0),
        follow_redirects=False,
    )
    endpoint = settings.azure_mai_endpoint.rstrip("/")
    try:
        response = await client.post(
            f"{endpoint}/mai/v1/images/edits",
            headers=await _auth_headers(api_key),
            data={"model": model, "prompt": prompt},
            files={
                "image": (
                    "source.png" if mime_type == "image/png" else "source.jpg",
                    data,
                    mime_type,
                )
            },
        )
    except httpx.TimeoutException as error:
        raise MaiImageProviderError("MAI_PROVIDER_UNAVAILABLE") from error
    except httpx.HTTPError as error:
        raise MaiImageProviderError("MAI_PROVIDER_UNAVAILABLE") from error
    if response.status_code < 200 or response.status_code >= 300:
        raise MaiImageProviderError(_provider_error_code(response.status_code))
    if len(response.content) > MAX_PROVIDER_RESPONSE_BYTES:
        raise MaiImageProviderError("MODEL_RETURNED_INVALID_IMAGE")
    try:
        payload = response.json()
    except ValueError as error:
        raise MaiImageProviderError("MODEL_RETURNED_INVALID_IMAGE") from error
    return ImageProviderResult(
        image=_extract_image(payload), provider_model=_response_model(payload)
    )


__all__ = [
    "MaiImageProviderError",
    "edit_image",
    "edit_image_with_evidence",
    "is_mai_image_model",
    "supports_batch_image",
]
