"""Platform image processing and Gemini transformation infrastructure."""
from __future__ import annotations

import asyncio
import base64
import binascii
import io
import uuid
from typing import Any

import httpx
from botocore.exceptions import BotoCoreError, ClientError
from PIL import Image, ImageOps, UnidentifiedImageError
from starlette.concurrency import run_in_threadpool

from app.platform.google_genai import genai, types
from app.platform.settings.config import settings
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
    "SOURCE_IMAGE_INVALID",
    "SOURCE_IMAGE_UNSUPPORTED_FORMAT",
    "MODEL_RETURNED_INVALID_IMAGE",
}


class ImageEnhancementError(RuntimeError):
    """A safe, user-facing processing failure without provider details."""


_get_s3_client = get_s3_client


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
    if not api_key:
        raise ImageEnhancementError("GEMINI_NOT_CONFIGURED")
    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(timeout=settings.gemini_request_timeout_seconds * 1000),
    )
    try:
        response = await asyncio.to_thread(
            client.models.generate_content,
            model=model,
            contents=[types.Part.from_bytes(data=data, mime_type=mime_type), prompt],
            config=types.GenerateContentConfig(
                response_modalities=["IMAGE"],
                image_config=types.ImageConfig(aspect_ratio="1:1"),
            ),
        )
    except Exception as exc:  # noqa: BLE001 - provider SDK errors need safe retry codes
        provider_code = getattr(exc, "code", None)
        if provider_code in {401, 403}:
            error_code = "GEMINI_AUTH_FAILED"
        elif provider_code == 429:
            error_code = "GEMINI_RATE_LIMITED"
        elif isinstance(provider_code, int) and provider_code >= 500:
            error_code = "GEMINI_PROVIDER_UNAVAILABLE"
        else:
            error_code = "GEMINI_REQUEST_REJECTED"
        raise ImageEnhancementError(error_code) from exc
    return extract_generated_image(response)


_generate_image = generate_gemini_image
