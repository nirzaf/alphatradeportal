"""Asynchronous Gemini product-image enhancement.

Original product images remain the source of truth. Gemini output is stored as
an independent candidate and is selected for buyers only after admin approval.
"""
from __future__ import annotations

import asyncio
import base64
import binascii
import hashlib
import io
import uuid
from datetime import datetime, timedelta, timezone
import time
from typing import Any

import httpx
from botocore.exceptions import BotoCoreError, ClientError
from PIL import Image, ImageOps, UnidentifiedImageError

try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except Exception:
    pass
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload, selectinload
from starlette.concurrency import run_in_threadpool
from app.platform.concurrency import run_cpu_bound

from app.platform.settings.config import settings
from app.platform.storage.image_processing import (
    ImageEnhancementError,
    NON_RETRYABLE_ERROR_CODES,
    clear_image_generation_evidence,
    generate_gemini_image,
    get_image_generation_evidence,
    poll_gemini_batch,
    prepare_gemini_input,
    prepare_image_provider_input,
    submit_gemini_batch,
)
from app.platform.storage.image_provider_registry import (
    requires_committed_rate_limit,
    supports_batch_image,
)
from app.platform.storage.image_provenance import (
    ImageGenerationEvidence,
    MODEL_VERIFICATION_MISMATCH,
    MODEL_VERIFICATION_PENDING,
    ModelProvenanceError,
    apply_model_provenance,
    provider_id_for_model,
    verification_methods_for_job,
)
from app.platform.storage.image_provider_rate_limit import reserve_image_provider_slot
from app.platform.storage.object_storage import get_s3_client
from app.modules.catalog.models import DerivedAssetCleanupJob, ProductImage, ProductImageEnhancement, ProductImageJob
from app.platform.notification_hooks import publish_image_enhancement_ready
from sqlalchemy.dialects.postgresql import insert as pg_insert
from app.platform.observability.observability import context as observability_context, log_event, new_correlation_id
from app.platform.settings.runtime_values import (
    get_gemini_api_key,
    get_image_provider_api_key,
    get_runtime_values as get_values,
    image_provider_auth_configured,
)
from app.platform.http.client import get_http_client

STATUS_QUEUED = "queued"
STATUS_PROCESSING = "processing"
STATUS_PENDING_APPROVAL = "pending_approval"
STATUS_APPROVED = "approved"
STATUS_REJECTED = "rejected"
STATUS_FAILED = "failed"
STATUS_PAUSED = "paused"
JOB_DONE = "completed"
JOB_FAILED = "failed"
JOB_PROVIDER_PENDING = "provider_pending"
IMAGE_JOB_LEASE_SECONDS = 120
MAX_SOURCE_BYTES = 15 * 1024 * 1024
MAX_MODEL_BYTES = 25 * 1024 * 1024
def _prompt_version(prompt: str) -> str:
    return hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:16]


def _prepare_provider_input(data: bytes, max_dimension: int, model: str) -> tuple[bytes, str]:
    if supports_batch_image(model):
        return prepare_gemini_input(data, max_dimension)
    return prepare_image_provider_input(data, max_dimension, model)


async def _get_provider_api_key(db: AsyncSession, model: str) -> str:
    if supports_batch_image(model):
        return await get_gemini_api_key(db)
    return await get_image_provider_api_key(db, model)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _idempotency_key(image: ProductImage, values: dict[str, Any]) -> str:
    source_identity = hashlib.sha256(image.url.encode("utf-8")).hexdigest()
    prompt_version = _prompt_version(str(values["image_enhancement_prompt"]))
    model = str(values["image_enhancement_model"])
    return ":".join(
        (
            str(image.id),
            source_identity,
            model,
            prompt_version,
            str(values["image_enhancement_input_max_dimension"]),
            str(values["image_enhancement_output_size"]),
            str(values["image_enhancement_quality"]),
            "batch" if values["image_enhancement_batch_enabled"] and supports_batch_image(model) else "standard",
        )
    )


async def enqueue_product_images(
    db: AsyncSession,
    product_id: int,
    *,
    image_ids: list[int] | None = None,
    force: bool = False,
    requested_by: int | None = None,
) -> int:
    """Create idempotent queue entries for the product's original images."""
    values = await get_values(db)
    model = str(values["image_enhancement_model"])
    if not values["image_enhancement_enabled"]:
        return 0
    api_key = await _get_provider_api_key(db, model)
    if not image_provider_auth_configured(model, api_key):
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
                model=model,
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
            enhancement.model = model
            enhancement.prompt_version = _prompt_version(str(values["image_enhancement_prompt"]))
            enhancement.next_attempt_at = _utcnow()
            enhancement.last_error = None
            enhancement.reviewed_at = None
            enhancement.reviewed_by = None

        key = _idempotency_key(image, values)
        existing_job = (await db.execute(select(ProductImageJob).where(ProductImageJob.idempotency_key == key))).scalar_one_or_none()
        if existing_job is None:
            db.add(ProductImageJob(
                enhancement_id=enhancement.id,
                idempotency_key=key,
                model=model,
                provider=provider_id_for_model(model),
                model_verification_status=MODEL_VERIFICATION_PENDING,
                status=STATUS_QUEUED,
                requested_by=requested_by,
            ))
            queued += 1
        elif existing_job.status in {STATUS_FAILED, STATUS_PAUSED, JOB_DONE} or force:
            existing_job.status = STATUS_QUEUED
            existing_job.available_at = _utcnow()
            existing_job.model = model
            existing_job.provider = provider_id_for_model(model)
            existing_job.executed_model = None
            existing_job.provider_model = None
            existing_job.model_verification_status = MODEL_VERIFICATION_PENDING
            existing_job.model_verified_at = None
            existing_job.attempts = 0
            existing_job.last_error = None
            existing_job.provider_batch_name = None
            existing_job.provider_batch_submitted_at = None
            existing_job.requested_by = requested_by
            enhancement.attempts = 0
            queued += 1
    return queued


async def enhancement_status(db: AsyncSession, product_id: int) -> list[dict[str, Any]]:
    images = (
        await db.execute(
            select(ProductImage)
            .options(selectinload(ProductImage.enhancement).selectinload(ProductImageEnhancement.jobs))
            .where(ProductImage.product_id == product_id)
            .order_by(ProductImage.position, ProductImage.id)
        )
    ).scalars().all()
    result: list[dict[str, Any]] = []
    now = _utcnow()
    for image in images:
        enhancement = image.enhancement
        jobs = enhancement.jobs if enhancement else []
        current_job = max(jobs, key=lambda job: job.id, default=None)
        lease = current_job.locked_until if current_job else enhancement.leased_until if enhancement else None
        if lease and lease.tzinfo is None:
            lease = lease.replace(tzinfo=timezone.utc)
        stale = bool(enhancement and enhancement.status == STATUS_PROCESSING and lease and lease < now)
        result.append({
            "imageId": image.id,
            "position": image.position,
            "originalUrl": image.url,
            "optimizedUrl": enhancement.optimized_url if enhancement else None,
            "candidateUrl": enhancement.candidate_url if enhancement else None,
            "status": enhancement.status if enhancement else "not_started",
            "model": enhancement.model if enhancement else None,
            "requestedModel": current_job.model if current_job else enhancement.model if enhancement else None,
            "executedModel": current_job.executed_model if current_job else None,
            "providerModel": current_job.provider_model if current_job else None,
            "provider": current_job.provider if current_job else None,
            "modelVerificationStatus": current_job.model_verification_status if current_job else "unverified",
            "modelVerificationMethods": verification_methods_for_job(current_job) if current_job else [],
            "attempts": enhancement.attempts if enhancement else 0,
            "lastError": enhancement.last_error if enhancement else None,
            "processedAt": enhancement.processed_at if enhancement else None,
            "reviewedAt": enhancement.reviewed_at if enhancement else None,
            "reviewedBy": enhancement.reviewed_by if enhancement else None,
            "jobStatus": current_job.status if current_job else None,
            "leasedUntil": lease,
            "nextAttemptAt": current_job.available_at if current_job else None,
            "stale": stale,
        })
    return result


def preferred_image_url(image: ProductImage) -> str:
    enhancement = image.__dict__.get("enhancement")
    if enhancement and enhancement.optimized_url:
        return enhancement.optimized_url
    return image.url


async def _download_original(url: str) -> tuple[bytes, str]:
    if not url.startswith(("http://", "https://")):
        raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
    client = await get_http_client(
        "product-image-download",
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


def _detect_image_format(data: bytes) -> str:
    try:
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            return (image.format or "").upper()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as exc:
        raise ImageEnhancementError("SOURCE_IMAGE_INVALID") from exc


def _extract_generated_image(response: Any) -> bytes:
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


def _prepare_web_image(data: bytes, output_size: int, quality: int) -> tuple[bytes, int, int]:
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


_get_s3_client = get_s3_client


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
    except (BotoCoreError, ClientError) as exc:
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


async def _generate_image(data: bytes, mime_type: str, model: str, api_key: str, prompt: str) -> bytes:
    return await generate_gemini_image(data, mime_type, model, api_key, prompt)


def _batch_is_expired(job: ProductImageJob, max_age_hours: int) -> bool:
    submitted_at = job.provider_batch_submitted_at
    if submitted_at is None:
        return False
    if submitted_at.tzinfo is None:
        submitted_at = submitted_at.replace(tzinfo=timezone.utc)
    return submitted_at + timedelta(hours=max_age_hours) <= _utcnow()


async def _process_job(db: AsyncSession, job_id: int) -> None:
    started = time.perf_counter()
    values = await get_values(db)
    job = (
        await db.execute(
            select(ProductImageJob)
            .options(
                joinedload(ProductImageJob.enhancement)
                .joinedload(ProductImageEnhancement.product_image)
                .joinedload(ProductImage.product)
            )
            .where(ProductImageJob.id == job_id)
        )
    ).scalar_one_or_none()
    if job is None:
        return
    enhancement = job.enhancement
    image = enhancement.product_image if enhancement is not None else None
    product_image_id = image.id if image is not None else None
    product_id = image.product_id if image is not None else None
    source_sha256: str | None = None
    uploaded_url: str | None = None
    attempt = job.attempts
    if image is not None and enhancement is not None:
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
            product_image_id=product_image_id,
            product_id=product_id,
            template=enhancement.model,
        )
    try:
        if enhancement is None or image is None:
            raise ImageEnhancementError("IMAGE_SOURCE_NOT_FOUND")
        requested_model = (job.model or enhancement.model or "").strip()
        if not requested_model:
            raise ImageEnhancementError("IMAGE_MODEL_PROVENANCE_UNAVAILABLE")
        if job.model is None:
            # Compatibility for jobs created before model provenance was
            # introduced.  This uses the immutable enhancement record, not
            # the current runtime default.
            job.model = requested_model
            job.provider = provider_id_for_model(requested_model)
            job.model_verification_status = MODEL_VERIFICATION_PENDING
        api_key = await _get_provider_api_key(db, requested_model)
        prompt = str(values["image_enhancement_prompt"])
        if values["image_enhancement_batch_enabled"] and supports_batch_image(requested_model):
            if job.provider_batch_name:
                if _batch_is_expired(job, int(values["image_enhancement_batch_max_age_hours"])):
                    job.provider_batch_name = None
                    job.provider_batch_submitted_at = None
                    raise ImageEnhancementError("GEMINI_BATCH_FAILED")
                poll = await poll_gemini_batch(job.provider_batch_name, api_key)
                if poll.pending:
                    job.status = JOB_PROVIDER_PENDING
                    job.available_at = _utcnow() + timedelta(
                        seconds=int(values["image_enhancement_batch_poll_interval_seconds"])
                    )
                    job.locked_until = None
                    enhancement.leased_until = None
                    await db.commit()
                    return
                generated = poll.image
                if generated is None:
                    raise ImageEnhancementError("MODEL_RETURNED_NO_IMAGE")
                try:
                    apply_model_provenance(
                        job,
                        requested_model=requested_model,
                        evidence=ImageGenerationEvidence(
                            provider=job.provider or provider_id_for_model(requested_model) or "unknown",
                            executed_model=job.executed_model or requested_model,
                            provider_model=getattr(poll, "provider_model", None),
                        ),
                        verified_at=_utcnow(),
                    )
                except ModelProvenanceError as error:
                    raise ImageEnhancementError(error.code) from error
            else:
                original, mime_type = await _download_original(image.url)
                source_sha256 = hashlib.sha256(original).hexdigest()
                enhancement.source_sha256 = source_sha256
                prepared_input, prepared_mime_type = await run_cpu_bound(
                    _prepare_provider_input,
                    original,
                    int(values["image_enhancement_input_max_dimension"]),
                    requested_model,
                )
                job.provider_batch_name = await submit_gemini_batch(
                    prepared_input,
                    prepared_mime_type,
                    requested_model,
                    api_key,
                    prompt,
                    display_name=f"alphatrade-product-image-{job.id}",
                )
                job.provider_batch_submitted_at = _utcnow()
                job.model = requested_model
                job.provider = provider_id_for_model(requested_model)
                job.executed_model = requested_model
                job.provider_model = None
                job.model_verification_status = MODEL_VERIFICATION_PENDING
                job.model_verified_at = None
                job.status = JOB_PROVIDER_PENDING
                job.available_at = _utcnow() + timedelta(
                    seconds=int(values["image_enhancement_batch_poll_interval_seconds"])
                )
                job.locked_until = None
                enhancement.leased_until = None
                await db.commit()
                log_event(
                    action="product.image.enhancement.batch_submitted",
                    status=202,
                    level="INFO",
                    message="Product image enhancement batch submitted",
                    component="image_enhancement",
                    job_id=str(job.id),
                    job_type="product_image_enhancement",
                    attempt=attempt,
                    product_image_id=product_image_id,
                    product_id=product_id,
                )
                return
        else:
            original, mime_type = await _download_original(image.url)
            source_sha256 = hashlib.sha256(original).hexdigest()
            enhancement.source_sha256 = source_sha256
            prepared_input, prepared_mime_type = await run_cpu_bound(
                _prepare_provider_input,
                original,
                int(values["image_enhancement_input_max_dimension"]),
                requested_model,
            )
            next_slot = await reserve_image_provider_slot(db, requested_model)
            if next_slot is not None:
                job.status = STATUS_QUEUED
                job.available_at = next_slot
                job.locked_until = None
                job.attempts = max(0, job.attempts - 1)
                enhancement.status = STATUS_QUEUED
                enhancement.attempts = job.attempts
                enhancement.leased_until = None
                await db.commit()
                return
            if requires_committed_rate_limit(requested_model):
                await db.commit()
            clear_image_generation_evidence()
            generated = await _generate_image(
                prepared_input,
                prepared_mime_type,
                requested_model,
                api_key,
                prompt,
            )
            try:
                apply_model_provenance(
                    job,
                    requested_model=requested_model,
                    evidence=get_image_generation_evidence(),
                    verified_at=_utcnow(),
                )
            except ModelProvenanceError as error:
                raise ImageEnhancementError(error.code) from error
        optimized, width, height = await run_cpu_bound(
            _prepare_web_image,
            generated,
            int(values["image_enhancement_output_size"]),
            int(values["image_enhancement_quality"]),
        )
        optimized_url = await _upload_optimized(optimized)
        uploaded_url = optimized_url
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
        await publish_image_enhancement_ready(
            db,
            requested_by=job.requested_by,
            entity_type="product_image",
            entity_id=image.id,
            product_id=image.product_id,
            image_id=image.id,
            original_url=image.url,
            enhanced_url=optimized_url,
            label=getattr(image.__dict__.get("product"), "name", "Product image"),
        )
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
            product_image_id=product_image_id,
            product_id=product_id,
            candidate_url=optimized_url,
            duration_ms=round((time.perf_counter() - started) * 1000, 2),
        )
        if previous_candidate_url and previous_candidate_url != optimized_url:
            await delete_derived_asset(previous_candidate_url)
    except Exception as exc:  # noqa: BLE001 - provider/storage failures are isolated per job
        if uploaded_url:
            await delete_derived_asset(uploaded_url)
        try:
            await db.rollback()
        except Exception:  # noqa: BLE001 - preserve the worker loop on rollback failure
            log_event(
                action="product.image.enhancement.rollback_failed",
                status=500,
                level="ERROR",
                status_code=500,
                message="Could not roll back failed image enhancement transaction",
                component="image_enhancement",
                job_id=str(job_id),
                job_type="product_image_enhancement",
                product_image_id=product_image_id,
                product_id=product_id,
            )
        try:
            job = await db.get(ProductImageJob, job_id)
            enhancement_id = job.enhancement_id if job is not None else None
            enhancement = await db.get(ProductImageEnhancement, enhancement_id) if enhancement_id is not None else None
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
                if safe_error == ModelProvenanceError.code:
                    job.model_verification_status = MODEL_VERIFICATION_MISMATCH
                    job.model_verified_at = None
                provider_batch_active = bool(job.provider_batch_name) and safe_error in {
                    "GEMINI_PROVIDER_UNAVAILABLE",
                    "GEMINI_RATE_LIMITED",
                } and not _batch_is_expired(job, int(values["image_enhancement_batch_max_age_hours"]))
                if provider_batch_active:
                    job.status = JOB_PROVIDER_PENDING
                    job.available_at = _utcnow() + timedelta(
                        seconds=int(values["image_enhancement_batch_poll_interval_seconds"])
                    )
                    enhancement.status = STATUS_PROCESSING
                    exhausted = False
                else:
                    if safe_error == "GEMINI_BATCH_FAILED":
                        job.provider_batch_name = None
                        job.provider_batch_submitted_at = None
                    exhausted = attempts >= max_attempts or safe_error in NON_RETRYABLE_ERROR_CODES
                if exhausted:
                    job.status = JOB_FAILED
                    enhancement.status = STATUS_FAILED
                elif not provider_batch_active:
                    job.status = STATUS_QUEUED
                    backoff_seconds = min(300, 15 * (2 ** max(0, attempts - 1)))
                    job.available_at = _utcnow() + timedelta(seconds=backoff_seconds)
                    enhancement.status = STATUS_QUEUED
                log_event(
                    action="product.image.enhancement.failed",
                    status=500,
                    level="WARN" if not exhausted else "ERROR",
                    status_code=500,
                    outcome="failure",
                    message="Product image enhancement job failed",
                    component="image_enhancement",
                    job_id=str(job.id),
                    job_type="product_image_enhancement",
                    attempt=attempts,
                    product_image_id=product_image_id,
                    product_id=product_id,
                    error_type=type(exc).__name__,
                    error_code=safe_error,
                    max_attempts=max_attempts,
                )
                try:
                    await db.commit()
                except Exception:  # noqa: BLE001 - the expired lease remains recoverable
                    await db.rollback()
                    log_event(
                        action="product.image.enhancement.failure_persist_failed",
                        status=500,
                        level="ERROR",
                        status_code=500,
                        message="Could not persist image enhancement failure state",
                        component="image_enhancement",
                        job_id=str(job_id),
                        job_type="product_image_enhancement",
                        product_image_id=product_image_id,
                        product_id=product_id,
                        error_code=safe_error,
                    )
        except Exception:  # noqa: BLE001 - never let one broken job kill the worker
            try:
                await db.rollback()
            finally:
                log_event(
                    action="product.image.enhancement.failure_handler_failed",
                    status=500,
                    level="ERROR",
                    status_code=500,
                    message="Image enhancement failure handler could not update the job",
                    component="image_enhancement",
                    job_id=str(job_id),
                    job_type="product_image_enhancement",
                    product_image_id=product_image_id,
                    product_id=product_id,
                )


async def process_one_available_job(db: AsyncSession, *, worker_cycle_id: str | None = None, cycle_attempt: int | None = None) -> bool:
    values = await get_values(db)
    if not values["image_enhancement_enabled"] or not values["image_enhancement_worker_enabled"]:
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
                    ProductImageJob.status == JOB_PROVIDER_PENDING,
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
    job.locked_until = now + timedelta(seconds=IMAGE_JOB_LEASE_SECONDS)
    if not job.provider_batch_name:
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
    rows = (
        await db.execute(
            select(ProductImageEnhancement, ProductImage)
            .join(ProductImage, ProductImage.id == ProductImageEnhancement.product_image_id)
            .where(ProductImage.product_id == product_id, ProductImage.id.in_(image_ids))
            .with_for_update()
        )
    ).all()
    enhancements = [enhancement for enhancement, _image in rows]
    if len(enhancements) != len(image_ids) or any(
        item.status != STATUS_PENDING_APPROVAL or not item.candidate_url for item in enhancements
    ):
        raise ImageEnhancementError("IMAGE_ENHANCEMENT_REVIEW_CONFLICT")

    discarded_urls: list[str] = []
    reviewed_at = _utcnow()
    images_by_id = {image.id: image for _enhancement, image in rows}
    for enhancement in enhancements:
        candidate_url = enhancement.candidate_url
        if decision == "approve":
            if enhancement.optimized_url and enhancement.optimized_url != candidate_url:
                discarded_urls.append(enhancement.optimized_url)
            enhancement.optimized_url = candidate_url
            enhancement.status = STATUS_APPROVED
            image = images_by_id[enhancement.product_image_id]
            old_keys = [
                source.get("objectKey")
                for source in (image.responsive_sources or [])
                if isinstance(source, dict) and isinstance(source.get("objectKey"), str)
            ]
            if old_keys:
                await db.execute(
                    pg_insert(DerivedAssetCleanupJob)
                    .values([{"object_key": key} for key in old_keys])
                    .on_conflict_do_nothing(index_elements=[DerivedAssetCleanupJob.object_key])
                )
            image.responsive_sources = None
            image.responsive_source_url = None
            image.responsive_source_sha256 = None
            image.responsive_last_error = None
            image.responsive_attempts = 0
            image.responsive_next_attempt_at = reviewed_at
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
    from app.platform.database.database import async_session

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
