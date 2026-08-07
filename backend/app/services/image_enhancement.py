"""Asynchronous Gemini product-image enhancement.

Original product images remain the source of truth. Gemini output is stored as
an independent derived asset and is only selected for buyers after validation.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import boto3
import httpx
from botocore.exceptions import ClientError
from google import genai
from google.genai import types
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from starlette.concurrency import run_in_threadpool

from app.config import settings
from app.models.product import ProductImage, ProductImageEnhancement, ProductImageJob
from app.services.runtime_settings import get_values

STATUS_QUEUED = "queued"
STATUS_PROCESSING = "processing"
STATUS_READY = "ready"
STATUS_FAILED = "failed"
STATUS_PAUSED = "paused"
JOB_DONE = "completed"
JOB_FAILED = "failed"
PROMPT = """Edit the supplied product photograph for an ecommerce catalog.

Preserve the exact product and its original aspects: geometry, proportions,
packaging, labels, logos, printed text, colors, quantity, and brand identity.
Do not invent, remove, repaint, or redesign any product detail. Remove only
the existing background. Place the unchanged product centered on a pure white
background with balanced whitespace. Produce a clean square 1:1 catalog image
with no props, added text, decorative elements, reflections, or dramatic
shadows. If any requested change would alter the product, preserve the product
and leave that detail unchanged.
"""


class ImageEnhancementError(RuntimeError):
    """A safe, user-facing processing failure without provider details."""


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _idempotency_key(image: ProductImage, values: dict[str, Any]) -> str:
    source_identity = hashlib.sha256(image.url.encode("utf-8")).hexdigest()
    prompt_version = settings.gemini_prompt_version
    model = str(values["image_enhancement_model"])
    return f"{image.id}:{source_identity}:{model}:{prompt_version}:{values['image_enhancement_output_size']}:{values['image_enhancement_quality']}"


async def enqueue_product_images(
    db: AsyncSession,
    product_id: int,
    *,
    image_ids: list[int] | None = None,
    force: bool = False,
) -> int:
    """Create idempotent queue entries for the product's original images."""
    values = await get_values(db)
    if not values["image_enhancement_enabled"] or not settings.gemini_api_key:
        return 0
    query = select(ProductImage).options(selectinload(ProductImage.enhancement)).where(ProductImage.product_id == product_id)
    if image_ids:
        query = query.where(ProductImage.id.in_(image_ids))
    images = (await db.execute(query)).scalars().all()
    queued = 0
    for image in images:
        enhancement = image.enhancement
        if enhancement is None:
            enhancement = ProductImageEnhancement(
                product_image_id=image.id,
                source_sha256=hashlib.sha256(image.url.encode("utf-8")).hexdigest(),
                status=STATUS_QUEUED,
                model=str(values["image_enhancement_model"]),
                prompt_version=settings.gemini_prompt_version,
            )
            db.add(enhancement)
            await db.flush()
        elif not force and enhancement.status in {STATUS_QUEUED, STATUS_PROCESSING, STATUS_READY}:
            continue
        else:
            enhancement.status = STATUS_QUEUED
            enhancement.model = str(values["image_enhancement_model"])
            enhancement.prompt_version = settings.gemini_prompt_version
            enhancement.next_attempt_at = _utcnow()
            enhancement.last_error = None

        key = _idempotency_key(image, values)
        existing_job = (await db.execute(select(ProductImageJob).where(ProductImageJob.idempotency_key == key))).scalar_one_or_none()
        if existing_job is None:
            db.add(ProductImageJob(enhancement_id=enhancement.id, idempotency_key=key, status=STATUS_QUEUED))
            queued += 1
        elif existing_job.status in {STATUS_FAILED, STATUS_PAUSED} or force:
            existing_job.status = STATUS_QUEUED
            existing_job.available_at = _utcnow()
            existing_job.last_error = None
            queued += 1
    return queued


async def enhancement_status(db: AsyncSession, product_id: int) -> list[dict[str, Any]]:
    images = (
        await db.execute(
            select(ProductImage)
            .options(selectinload(ProductImage.enhancement))
            .where(ProductImage.product_id == product_id)
            .order_by(ProductImage.position, ProductImage.id)
        )
    ).scalars().all()
    return [
        {
            "imageId": image.id,
            "position": image.position,
            "originalUrl": image.url,
            "optimizedUrl": image.enhancement.optimized_url if image.enhancement else None,
            "status": image.enhancement.status if image.enhancement else "not_started",
            "model": image.enhancement.model if image.enhancement else None,
            "attempts": image.enhancement.attempts if image.enhancement else 0,
            "lastError": image.enhancement.last_error if image.enhancement else None,
            "processedAt": image.enhancement.processed_at if image.enhancement else None,
        }
        for image in images
    ]


def preferred_image_url(image: ProductImage) -> str:
    enhancement = image.__dict__.get("enhancement")
    if enhancement and enhancement.status == STATUS_READY and enhancement.optimized_url:
        return enhancement.optimized_url
    return image.url


async def _download_original(url: str) -> tuple[bytes, str]:
    if not url.startswith(("http://", "https://")):
        raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
    async with httpx.AsyncClient(timeout=httpx.Timeout(15.0, connect=5.0), follow_redirects=False) as client:
        response = await client.get(url)
    if response.status_code != 200 or len(response.content) > 15 * 1024 * 1024:
        raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
    content_type = response.headers.get("content-type", "image/jpeg").split(";", 1)[0]
    return response.content, content_type if content_type.startswith("image/") else "image/jpeg"


def _extract_generated_image(response: Any) -> bytes:
    for candidate in response.candidates or []:
        content = getattr(candidate, "content", None)
        for part in getattr(content, "parts", []) or []:
            inline_data = getattr(part, "inline_data", None)
            data = getattr(inline_data, "data", None) if inline_data else None
            if data:
                return base64.b64decode(data) if isinstance(data, str) else data
    raise ImageEnhancementError("MODEL_RETURNED_NO_IMAGE")


def _prepare_web_image(data: bytes, output_size: int, quality: int) -> tuple[bytes, int, int]:
    try:
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            rgb_image = image.convert("RGBA")
    except (UnidentifiedImageError, OSError, ValueError) as exc:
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


def _get_s3_client():
    return boto3.client(
        "s3",
        endpoint_url=settings.rustfs_endpoint,
        aws_access_key_id=settings.rustfs_access_key,
        aws_secret_access_key=settings.rustfs_secret_key,
    )


async def _upload_optimized(data: bytes) -> str:
    key = f"products/optimized/{uuid.uuid4()}.webp"
    try:
        await run_in_threadpool(
            _get_s3_client().put_object,
            Bucket=settings.rustfs_bucket,
            Key=key,
            Body=data,
            ContentType="image/webp",
            CacheControl="public, max-age=31536000, immutable",
        )
    except ClientError as exc:
        raise ImageEnhancementError("OPTIMIZED_IMAGE_STORAGE_FAILED") from exc
    return f"{settings.rustfs_public_url.rstrip('/')}/{key}"


async def _generate_image(data: bytes, mime_type: str, model: str) -> bytes:
    if not settings.gemini_api_key:
        raise ImageEnhancementError("GEMINI_NOT_CONFIGURED")
    client = genai.Client(api_key=settings.gemini_api_key)
    response = await asyncio.to_thread(
        client.models.generate_content,
        model=model,
        contents=[types.Part.from_bytes(data=data, mime_type=mime_type), PROMPT],
        config=types.GenerateContentConfig(
            response_modalities=["IMAGE"],
            image_config=types.ImageConfig(aspect_ratio="1:1"),
        ),
    )
    return _extract_generated_image(response)


async def _process_job(db: AsyncSession, job_id: int) -> None:
    values = await get_values(db)
    job = (
        await db.execute(
            select(ProductImageJob)
            .options(selectinload(ProductImageJob.enhancement).selectinload(ProductImageEnhancement.product_image))
            .where(ProductImageJob.id == job_id)
        )
    ).scalar_one_or_none()
    if job is None:
        return
    enhancement = job.enhancement
    image = enhancement.product_image
    source_sha256: str | None = None
    try:
        original, mime_type = await _download_original(image.url)
        source_sha256 = hashlib.sha256(original).hexdigest()
        enhancement.source_sha256 = source_sha256
        generated = await _generate_image(original, mime_type, enhancement.model)
        optimized, width, height = _prepare_web_image(
            generated,
            int(values["image_enhancement_output_size"]),
            int(values["image_enhancement_quality"]),
        )
        optimized_url = await _upload_optimized(optimized)
        enhancement.optimized_url = optimized_url
        enhancement.width = width
        enhancement.height = height
        enhancement.mime_type = "image/webp"
        enhancement.status = STATUS_READY
        enhancement.processed_at = _utcnow()
        enhancement.leased_until = None
        enhancement.last_error = None
        job.status = JOB_DONE
        job.locked_until = None
        job.last_error = None
        await db.commit()
    except Exception as exc:  # noqa: BLE001 - provider/storage failures are isolated per job
        await db.rollback()
        job = await db.get(ProductImageJob, job_id)
        enhancement = await db.get(ProductImageEnhancement, job.enhancement_id) if job else None
        # The claim transaction increments attempts before handing the job to
        # the provider. Do not count the same attempt twice on failure.
        attempts = job.attempts if job else 0
        max_attempts = int(values["image_enhancement_max_attempts"])
        safe_error = str(exc)[:240] if isinstance(exc, ImageEnhancementError) else "IMAGE_ENHANCEMENT_FAILED"
        if job and enhancement:
            job.locked_until = None
            enhancement.leased_until = None
            if source_sha256:
                enhancement.source_sha256 = source_sha256
            job.last_error = safe_error
            enhancement.attempts = attempts
            enhancement.last_error = safe_error
            if attempts >= max_attempts:
                job.status = JOB_FAILED
                enhancement.status = STATUS_FAILED
            else:
                job.status = STATUS_QUEUED
                job.available_at = _utcnow() + timedelta(seconds=min(300, 15 * (2 ** (attempts - 1))))
                enhancement.status = STATUS_QUEUED
            await db.commit()


async def process_one_available_job(db: AsyncSession) -> bool:
    values = await get_values(db)
    if not settings.gemini_api_key or not values["image_enhancement_enabled"] or not values["image_enhancement_worker_enabled"]:
        return False
    now = _utcnow()
    job = (
        await db.execute(
            select(ProductImageJob)
            .where(
                ProductImageJob.available_at <= now,
                or_(
                    ProductImageJob.status == STATUS_QUEUED,
                    and_(ProductImageJob.status == STATUS_PROCESSING, ProductImageJob.locked_until < now),
                ),
            )
            .order_by(ProductImageJob.id)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
    ).scalar_one_or_none()
    if job is None:
        return False
    job.status = STATUS_PROCESSING
    job.locked_until = now + timedelta(minutes=10)
    job.attempts += 1
    enhancement = await db.get(ProductImageEnhancement, job.enhancement_id)
    if enhancement is None:
        job.status = JOB_DONE
        await db.commit()
        return True
    enhancement.status = STATUS_PROCESSING
    enhancement.attempts = job.attempts
    enhancement.leased_until = job.locked_until
    await db.commit()
    await _process_job(db, job.id)
    return True


async def worker_loop() -> None:
    """Poll the durable queue; each FastAPI worker safely claims distinct jobs."""
    from app.database import async_session

    while True:
        try:
            async with async_session() as db:
                processed = await process_one_available_job(db)
            await asyncio.sleep(0.5 if processed else 5)
        except asyncio.CancelledError:
            raise
        except Exception:
            await asyncio.sleep(5)
