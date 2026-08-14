"""Asynchronous Gemini product-image enhancement.

Original product images remain the source of truth. Gemini output is stored as
an independent candidate and is selected for buyers only after admin approval.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import uuid
from datetime import datetime, timedelta, timezone
import time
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
from app.security.observability import context as observability_context, log_event, new_correlation_id
from app.services.runtime_settings import get_gemini_api_key, get_values

STATUS_QUEUED = "queued"
STATUS_PROCESSING = "processing"
STATUS_PENDING_APPROVAL = "pending_approval"
STATUS_APPROVED = "approved"
STATUS_REJECTED = "rejected"
STATUS_FAILED = "failed"
STATUS_PAUSED = "paused"
JOB_DONE = "completed"
JOB_FAILED = "failed"


def _prompt_version(prompt: str) -> str:
    return hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:16]


class ImageEnhancementError(RuntimeError):
    """A safe, user-facing processing failure without provider details."""


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _idempotency_key(image: ProductImage, values: dict[str, Any]) -> str:
    source_identity = hashlib.sha256(image.url.encode("utf-8")).hexdigest()
    prompt_version = _prompt_version(str(values["image_enhancement_prompt"]))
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
    if not values["image_enhancement_enabled"] or not await get_gemini_api_key(db):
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
                prompt_version=_prompt_version(str(values["image_enhancement_prompt"])),
            )
            db.add(enhancement)
            await db.flush()
        elif not force and enhancement.status in {
            STATUS_QUEUED, STATUS_PROCESSING, STATUS_PENDING_APPROVAL, STATUS_APPROVED
        }:
            continue
        else:
            enhancement.status = STATUS_QUEUED
            enhancement.model = str(values["image_enhancement_model"])
            enhancement.prompt_version = _prompt_version(str(values["image_enhancement_prompt"]))
            enhancement.next_attempt_at = _utcnow()
            enhancement.last_error = None
            enhancement.reviewed_at = None
            enhancement.reviewed_by = None

        key = _idempotency_key(image, values)
        existing_job = (await db.execute(select(ProductImageJob).where(ProductImageJob.idempotency_key == key))).scalar_one_or_none()
        if existing_job is None:
            db.add(ProductImageJob(enhancement_id=enhancement.id, idempotency_key=key, status=STATUS_QUEUED))
            queued += 1
        elif existing_job.status in {STATUS_FAILED, STATUS_PAUSED, JOB_DONE} or force:
            existing_job.status = STATUS_QUEUED
            existing_job.available_at = _utcnow()
            existing_job.attempts = 0
            existing_job.last_error = None
            enhancement.attempts = 0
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
            "candidateUrl": image.enhancement.candidate_url if image.enhancement else None,
            "status": image.enhancement.status if image.enhancement else "not_started",
            "model": image.enhancement.model if image.enhancement else None,
            "attempts": image.enhancement.attempts if image.enhancement else 0,
            "lastError": image.enhancement.last_error if image.enhancement else None,
            "processedAt": image.enhancement.processed_at if image.enhancement else None,
            "reviewedAt": image.enhancement.reviewed_at if image.enhancement else None,
            "reviewedBy": image.enhancement.reviewed_by if image.enhancement else None,
        }
        for image in images
    ]


def preferred_image_url(image: ProductImage) -> str:
    enhancement = image.__dict__.get("enhancement")
    if enhancement and enhancement.optimized_url:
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


async def delete_derived_asset(url: str) -> None:
    """Best-effort cleanup for a superseded or rejected generated object."""
    prefix = f"{settings.rustfs_public_url.rstrip('/')}/"
    if not url.startswith(prefix):
        return
    key = url.removeprefix(prefix)
    if not key.startswith("products/optimized/"):
        return
    try:
        await run_in_threadpool(_get_s3_client().delete_object, Bucket=settings.rustfs_bucket, Key=key)
    except Exception:  # noqa: BLE001 - cleanup must never fail the review or worker
        return


async def _generate_image(data: bytes, mime_type: str, model: str, api_key: str, prompt: str) -> bytes:
    if not api_key:
        raise ImageEnhancementError("GEMINI_NOT_CONFIGURED")
    client = genai.Client(api_key=api_key)
    response = await asyncio.to_thread(
        client.models.generate_content,
        model=model,
        contents=[types.Part.from_bytes(data=data, mime_type=mime_type), prompt],
        config=types.GenerateContentConfig(
            response_modalities=["IMAGE"],
            image_config=types.ImageConfig(aspect_ratio="1:1"),
        ),
    )
    return _extract_generated_image(response)


async def _process_job(db: AsyncSession, job_id: int) -> None:
    started = time.perf_counter()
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
    attempt = job.attempts
    if image is not None:
        log_event(
            action="product.image.enhancement.started",
            status=200,
            level="INFO",
            status_code=200,
            message="Product image enhancement job started",
            component="image_enhancement",
            job_id=str(job.id),
            job_type="product_image_enhancement",
            attempt=attempt,
            product_image_id=image.id,
            product_id=image.product_id,
            template=enhancement.model,
        )
    try:
        original, mime_type = await _download_original(image.url)
        source_sha256 = hashlib.sha256(original).hexdigest()
        enhancement.source_sha256 = source_sha256
        generated = await _generate_image(
            original,
            mime_type,
            enhancement.model,
            await get_gemini_api_key(db),
            str(values["image_enhancement_prompt"]),
        )
        optimized, width, height = _prepare_web_image(
            generated,
            int(values["image_enhancement_output_size"]),
            int(values["image_enhancement_quality"]),
        )
        optimized_url = await _upload_optimized(optimized)
        previous_candidate_url = enhancement.candidate_url
        enhancement.candidate_url = optimized_url
        enhancement.width = width
        enhancement.height = height
        enhancement.mime_type = "image/webp"
        enhancement.status = STATUS_PENDING_APPROVAL
        enhancement.processed_at = _utcnow()
        enhancement.leased_until = None
        enhancement.last_error = None
        job.status = JOB_DONE
        job.locked_until = None
        job.last_error = None
        await db.commit()
        log_event(
            action="product.image.enhancement.completed",
            status=200,
            level="INFO",
            status_code=200,
            message="Product image enhancement job completed",
            component="image_enhancement",
            job_id=str(job.id),
            job_type="product_image_enhancement",
            attempt=attempt,
            product_image_id=image.id,
            product_id=image.product_id,
            candidate_url=optimized_url,
            duration_ms=round((time.perf_counter() - started) * 1000, 2),
        )
        if previous_candidate_url and previous_candidate_url != optimized_url:
            await delete_derived_asset(previous_candidate_url)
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
            log_event(
                action="product.image.enhancement.failed",
                status=200,
                level="WARN" if job.status == STATUS_QUEUED else "ERROR",
                status_code=200 if job.status == STATUS_QUEUED else 500,
                message="Product image enhancement job failed",
                component="image_enhancement",
                job_id=str(job.id),
                job_type="product_image_enhancement",
                attempt=attempts,
                product_image_id=image.id if image else None,
                product_id=image.product_id if image else None,
                error_type=type(exc).__name__,
                error=str(exc),
                max_attempts=max_attempts,
            )
            await db.commit()


async def process_one_available_job(db: AsyncSession, *, worker_cycle_id: str | None = None, cycle_attempt: int | None = None) -> bool:
    values = await get_values(db)
    if not await get_gemini_api_key(db) or not values["image_enhancement_enabled"] or not values["image_enhancement_worker_enabled"]:
        return False
    now = _utcnow()
    scan_started = time.perf_counter()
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
        if worker_cycle_id is not None:
            log_event(
                action="product.image.job.idle",
                status=200,
                level="DEBUG",
                status_code=200,
                message="No image enhancement jobs available",
                component="image_enhancement",
                job_id=worker_cycle_id,
                job_type="product_image_enhancement",
                attempt=cycle_attempt,
                duration_ms=round((time.perf_counter() - scan_started) * 1000, 2),
            )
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
    log_event(
        action="product.image.job.claimed",
        status=200,
        level="DEBUG",
        status_code=200,
        message="Product image enhancement job claimed",
        component="image_enhancement",
        job_id=str(job.id),
        job_type="product_image_enhancement",
        attempt=job.attempts,
        cycle_id=worker_cycle_id,
        queue_id=job.id,
    )
    await db.commit()
    await _process_job(db, job.id)
    return True


async def review_product_images(
    db: AsyncSession,
    product_id: int,
    image_ids: list[int],
    decision: str,
    reviewer_id: int,
) -> list[str]:
    """Atomically approve or reject pending candidates and return stale assets to clean up."""
    enhancements = (
        await db.execute(
            select(ProductImageEnhancement)
            .join(ProductImage, ProductImage.id == ProductImageEnhancement.product_image_id)
            .where(ProductImage.product_id == product_id, ProductImage.id.in_(image_ids))
            .with_for_update()
        )
    ).scalars().all()
    if len(enhancements) != len(image_ids) or any(
        item.status != STATUS_PENDING_APPROVAL or not item.candidate_url for item in enhancements
    ):
        raise ImageEnhancementError("IMAGE_ENHANCEMENT_REVIEW_CONFLICT")

    discarded_urls: list[str] = []
    reviewed_at = _utcnow()
    for enhancement in enhancements:
        candidate_url = enhancement.candidate_url
        if decision == "approve":
            if enhancement.optimized_url and enhancement.optimized_url != candidate_url:
                discarded_urls.append(enhancement.optimized_url)
            enhancement.optimized_url = candidate_url
            enhancement.status = STATUS_APPROVED
        else:
            discarded_urls.append(candidate_url)
            enhancement.status = STATUS_REJECTED
        enhancement.candidate_url = None
        enhancement.reviewed_at = reviewed_at
        enhancement.reviewed_by = reviewer_id
    await db.flush()
    return discarded_urls


async def worker_loop() -> None:
    """Poll the durable queue; each FastAPI worker safely claims distinct jobs."""
    from app.database import async_session

    attempt = 0
    while True:
        attempt += 1
        cycle_id = new_correlation_id()
        started = time.perf_counter()
        try:
            with observability_context(correlation_id=cycle_id):
                async with async_session() as db:
                    processed = await process_one_available_job(db, worker_cycle_id=cycle_id, cycle_attempt=attempt)
                if processed:
                    log_event(
                        action="product.image.worker_cycle.completed",
                        status=200,
                        level="INFO",
                        status_code=200,
                        message="Image enhancement worker cycle completed",
                        component="image_enhancement",
                        job_id=cycle_id,
                        job_type="image_enhancement_worker",
                        attempt=attempt,
                        duration_ms=round((time.perf_counter() - started) * 1000, 2),
                    )
                else:
                    log_event(
                        action="product.image.worker_cycle.idle",
                        status=200,
                        level="DEBUG",
                        status_code=200,
                        message="Image enhancement worker cycle found no work",
                        component="image_enhancement",
                        job_id=cycle_id,
                        job_type="image_enhancement_worker",
                        attempt=attempt,
                        duration_ms=round((time.perf_counter() - started) * 1000, 2),
                    )
            await asyncio.sleep(0.5 if processed else 5)
        except asyncio.CancelledError:
            raise
        except Exception:
            log_event(
                action="product.image.worker_cycle.failed",
                status=500,
                level="ERROR",
                status_code=500,
                message="Image enhancement worker cycle failed",
                component="image_enhancement",
                job_id=cycle_id,
                job_type="image_enhancement_worker",
                attempt=attempt,
                duration_ms=round((time.perf_counter() - started) * 1000, 2),
            )
            await asyncio.sleep(5)
