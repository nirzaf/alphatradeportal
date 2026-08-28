"""Platform image processing and Gemini transformation infrastructure."""
from __future__ import annotations

import base64
import binascii
import io
import uuid
from contextvars import ContextVar
from typing import Any

import httpx
from botocore.exceptions import BotoCoreError, ClientError
from PIL import Image, ImageOps, UnidentifiedImageError
from starlette.concurrency import run_in_threadpool

from app.platform.settings.config import settings
from app.platform.storage.gemini_image import (
    BatchImagePoll,
    GeminiImageProviderError,
    generate_image_with_evidence,
    poll_batch_image,
    prepare_model_input,
    submit_batch_image,
)
from app.platform.storage.image_provider_registry import image_provider_for_model
from app.platform.storage.mai_image import MaiImageProviderError, edit_image_with_evidence
from app.platform.storage.image_provenance import ImageGenerationEvidence
from app.platform.storage.object_storage import get_s3_client
from app.platform.observability.observability import log_event
from app.platform.http.client import get_http_client
from app.platform.concurrency import run_cpu_bound

try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except Exception:
    pass

MAX_SOURCE_BYTES = 15 * 1024 * 1024
MAX_MODEL_BYTES = 25 * 1024 * 1024
NON_RETRYABLE_ERROR_CODES = {
    "GEMINI_AUTH_FAILED",
    "GEMINI_REQUEST_REJECTED",
    "MAI_AUTH_FAILED",
    "MAI_REQUEST_REJECTED",
    "SOURCE_IMAGE_INVALID",
    "SOURCE_IMAGE_UNSUPPORTED_FORMAT",
    "MODEL_RETURNED_INVALID_IMAGE",
    "IMAGE_MODEL_PROVENANCE_MISMATCH",
}


class ImageEnhancementError(RuntimeError):
    """A safe, user-facing processing failure without provider details."""


_get_s3_client = get_s3_client
_image_generation_evidence: ContextVar[ImageGenerationEvidence | None] = ContextVar(
    "image_generation_evidence", default=None
)


def clear_image_generation_evidence() -> None:
    """Clear provider evidence before a worker starts a new direct request."""
    _image_generation_evidence.set(None)


def get_image_generation_evidence() -> ImageGenerationEvidence | None:
    """Return only the current async task's bounded provider evidence."""
    return _image_generation_evidence.get()


def _detect_image_format(data: bytes) -> str:
    try:
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            return (image.format or "").upper()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as exc:
        raise ImageEnhancementError("SOURCE_IMAGE_INVALID") from exc


async def download_original_image(url: str) -> tuple[bytes, str]:
    if not url.startswith(("http://", "https://")):
        raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
    client = await get_http_client(
        "media-image-download",
        timeout=httpx.Timeout(15.0, connect=5.0),
        follow_redirects=False,
    )
    response = await client.get(url)
    if response.status_code != 200 or not response.content or len(response.content) > MAX_SOURCE_BYTES:
        raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
    detected_format = await run_cpu_bound(_detect_image_format, response.content)
    mime_type = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp", "AVIF": "image/avif"}.get(detected_format)
    if mime_type is None:
        raise ImageEnhancementError("SOURCE_IMAGE_UNSUPPORTED_FORMAT")
    return response.content, mime_type


_download_original = download_original_image


def extract_generated_image(response: Any) -> bytes:
    for candidate in response.candidates or []:
        content = getattr(candidate, "content", None)
        for part in getattr(content, "parts", []) or []:
            inline_data = getattr(part, "inline_data", None)
            data = getattr(inline_data, "data", None) if inline_data else None
            if data:
                try:
                    generated = base64.b64decode(data, validate=True) if isinstance(data, str) else data
                except (binascii.Error, TypeError, ValueError) as exc:
                    raise ImageEnhancementError("MODEL_RETURNED_INVALID_IMAGE") from exc
                if not generated or len(generated) > MAX_MODEL_BYTES:
                    raise ImageEnhancementError("MODEL_RETURNED_INVALID_IMAGE")
                return generated
    raise ImageEnhancementError("MODEL_RETURNED_NO_IMAGE")


_extract_generated_image = extract_generated_image


def prepare_web_image(data: bytes, output_size: int, quality: int) -> tuple[bytes, int, int]:
    try:
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            rgb_image = image.convert("RGBA")
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as exc:
        raise ImageEnhancementError("MODEL_RETURNED_INVALID_IMAGE") from exc

    background = Image.new("RGBA", rgb_image.size, (255, 255, 255, 255))
    if "A" in rgb_image.getbands():
        background.alpha_composite(rgb_image)
    else:
        background.paste(rgb_image)
    square = ImageOps.contain(background.convert("RGB"), (output_size, output_size), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (output_size, output_size), "white")
    canvas.paste(square, ((output_size - square.width) // 2, (output_size - square.height) // 2))
    output = io.BytesIO()
    canvas.save(output, format="WEBP", quality=quality, method=6)
    return output.getvalue(), output_size, output_size


_prepare_web_image = prepare_web_image


async def upload_optimized_image(data: bytes, prefix: str = "products/optimized") -> str:
    key = f"{prefix.strip('/')}/{uuid.uuid4()}.webp"
    try:
        await run_in_threadpool(
            _get_s3_client().put_object,
            Bucket=settings.rustfs_bucket,
            Key=key,
            Body=data,
            ContentType="image/webp",
            CacheControl="public, max-age=31536000, immutable",
        )
    except (BotoCoreError, ClientError) as exc:
        raise ImageEnhancementError("OPTIMIZED_IMAGE_STORAGE_FAILED") from exc
    return f"{settings.rustfs_public_url.rstrip('/')}/{key}"


_upload_optimized = upload_optimized_image


async def delete_derived_asset(url: str, prefix_folder: str = "products/optimized/") -> None:
    """Best-effort cleanup for a superseded or rejected generated object."""
    prefix = f"{settings.rustfs_public_url.rstrip('/')}/"
    if not url.startswith(prefix):
        return
    key = url.removeprefix(prefix)
    try:
        await run_in_threadpool(_get_s3_client().delete_object, Bucket=settings.rustfs_bucket, Key=key)
    except Exception as exc:  # noqa: BLE001 - cleanup must never fail the review or worker
        log_event(
            action="storage.derived_asset.delete_failed",
            status=503,
            level="WARN",
            component="object_storage",
            dependency="rustfs",
            operation="delete_object",
            object_key=key,
            error_type=type(exc).__name__,
            message="Derived asset cleanup failed",
        )
        return


async def generate_gemini_image(data: bytes, mime_type: str, model: str, api_key: str, prompt: str) -> bytes:
    clear_image_generation_evidence()
    try:
        try:
            provider_id = image_provider_for_model(model).id
        except ValueError as error:
            raise ImageEnhancementError("IMAGE_MODEL_NOT_ALLOWED") from error
        if provider_id == "azure-mai":
            result = await edit_image_with_evidence(data, mime_type, model, api_key, prompt)
        elif provider_id == "google-gemini":
            result = await generate_image_with_evidence(data, mime_type, model, api_key, prompt)
        else:
            raise ImageEnhancementError("IMAGE_PROVIDER_NOT_IMPLEMENTED")
        _image_generation_evidence.set(
            ImageGenerationEvidence(
                provider=provider_id,
                executed_model=model,
                provider_model=result.provider_model,
            )
        )
        return result.image
    except (GeminiImageProviderError, MaiImageProviderError) as error:
        raise ImageEnhancementError(error.code) from error


_generate_image = generate_gemini_image


def prepare_gemini_input(data: bytes, max_dimension: int) -> tuple[bytes, str]:
    try:
        return prepare_model_input(data, max_dimension)
    except GeminiImageProviderError as error:
        raise ImageEnhancementError(error.code) from error


def prepare_image_provider_input(data: bytes, max_dimension: int, model: str) -> tuple[bytes, str]:
    prepared, mime_type = prepare_gemini_input(data, max_dimension)
    try:
        provider_id = image_provider_for_model(model).id
    except ValueError as error:
        raise ImageEnhancementError("IMAGE_MODEL_NOT_ALLOWED") from error
    if provider_id != "azure-mai":
        return prepared, mime_type
    try:
        with Image.open(io.BytesIO(prepared)) as image:
            image.load()
            output = io.BytesIO()
            image.convert("RGB").save(output, format="PNG", optimize=True)
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as error:
        raise ImageEnhancementError("SOURCE_IMAGE_INVALID") from error
    return output.getvalue(), "image/png"


async def submit_gemini_batch(
    data: bytes,
    mime_type: str,
    model: str,
    api_key: str,
    prompt: str,
    *,
    display_name: str,
) -> str:
    try:
        return await submit_batch_image(
            data,
            mime_type,
            model,
            api_key,
            prompt,
            display_name=display_name,
        )
    except GeminiImageProviderError as error:
        raise ImageEnhancementError(error.code) from error


async def poll_gemini_batch(batch_name: str, api_key: str) -> BatchImagePoll:
    try:
        return await poll_batch_image(batch_name, api_key)
    except GeminiImageProviderError as error:
        raise ImageEnhancementError(error.code) from error
