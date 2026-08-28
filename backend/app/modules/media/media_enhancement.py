"""Durable Gemini enhancement queue for centralized media assets."""
from __future__ import annotations

import asyncio
import time
from datetime import datetime, timedelta, timezone

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.platform.concurrency import run_cpu_bound
from sqlalchemy.orm import joinedload

from app.platform.database.database import async_session
from app.platform.settings.config import settings
from app.modules.media.models import MediaAsset, MediaAssetJob
from app.platform.notification_hooks import publish_image_enhancement_ready
from app.platform.observability.observability import context as observability_context, log_event, new_correlation_id
from app.platform.storage.image_processing import (
    ImageEnhancementError,
    NON_RETRYABLE_ERROR_CODES,
    clear_image_generation_evidence,
    _download_original,
    _generate_image,
    _prepare_web_image,
    _upload_optimized,
    delete_derived_asset,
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
)
from app.platform.storage.image_provider_rate_limit import reserve_image_provider_slot
from app.platform.settings.runtime_values import (
    get_gemini_api_key,
    get_image_provider_api_key,
    get_runtime_values as get_values,
)

MEDIA_JOB_LEASE_SECONDS = 120
JOB_PROVIDER_PENDING = "provider_pending"


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _prepare_provider_input(data: bytes, max_dimension: int, model: str) -> tuple[bytes, str]:
    if supports_batch_image(model):
        return prepare_gemini_input(data, max_dimension)
    return prepare_image_provider_input(data, max_dimension, model)


async def _get_provider_api_key(db: AsyncSession, model: str) -> str:
    if supports_batch_image(model):
        return await get_gemini_api_key(db)
    return await get_image_provider_api_key(db, model)


async def enqueue_media_asset(
    db: AsyncSession,
    asset: MediaAsset,
    *,
    model: str | None = None,
    requested_by: int | None = None,
) -> None:
    """Create or reset the single durable job associated with an asset."""
    job = (
        await db.execute(
            select(MediaAssetJob).where(MediaAssetJob.media_asset_id == asset.id).with_for_update()
        )
    ).scalar_one_or_none()
    if job is None:
        job = MediaAssetJob(
            media_asset_id=asset.id,
            status="queued",
            available_at=_utcnow(),
            requested_by=requested_by,
        )
        db.add(job)
    else:
        job.status = "queued"
        job.available_at = _utcnow()
        job.locked_until = None
        job.attempts = 0
        job.last_error = None
        job.provider_batch_name = None
        job.provider_batch_submitted_at = None
        job.requested_by = requested_by
    if model:
        job.model = model
        job.provider = provider_id_for_model(model)
        job.executed_model = None
        job.provider_model = None
        job.model_verification_status = MODEL_VERIFICATION_PENDING
        job.model_verified_at = None
    asset.enhancement_status = "queued"
    asset.enhancement_error = None
    await db.flush()


async def _process_media_job(db: AsyncSession, job_id: int) -> None:
    started = time.perf_counter()
    values = await get_values(db)
    job = (
        await db.execute(
            select(MediaAssetJob)
            .options(joinedload(MediaAssetJob.asset))
            .where(MediaAssetJob.id == job_id)
        )
    ).scalar_one_or_none()
    if job is None or job.asset is None:
        return

    asset_id = job.media_asset_id
    asset = job.asset
    source_url = asset.public_url
    uploaded_url: str | None = None
    try:
        requested_model = (job.model or "").strip()
        if not requested_model:
            # Compatibility for a queued job created before provenance was
            # introduced.  The exact model is persisted before the provider
            # request and is then verified at that request boundary.
            requested_model = str(values.get("image_enhancement_model") or "").strip()
            if not requested_model:
                raise ImageEnhancementError("IMAGE_MODEL_PROVENANCE_UNAVAILABLE")
            job.model = requested_model
            job.provider = provider_id_for_model(requested_model)
            job.model_verification_status = MODEL_VERIFICATION_PENDING
        api_key = await _get_provider_api_key(db, requested_model)
        if values["image_enhancement_batch_enabled"] and supports_batch_image(requested_model):
            if job.provider_batch_name:
                submitted_at = job.provider_batch_submitted_at
                if submitted_at is not None and submitted_at.tzinfo is None:
                    submitted_at = submitted_at.replace(tzinfo=timezone.utc)
                if submitted_at is not None and submitted_at + timedelta(
                    hours=int(values["image_enhancement_batch_max_age_hours"])
                ) <= _utcnow():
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
                original, _mime_type = await _download_original(source_url)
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
                    str(values["image_enhancement_prompt"]),
                    display_name=f"alphatrade-media-asset-{job.id}",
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
                await db.commit()
                log_event(
                    action="media.asset.enhancement.batch_submitted",
                    status=202,
                    level="INFO",
                    message="Media asset enhancement batch submitted",
                    component="media_enhancement",
                    job_id=str(job_id),
                    job_type="media_asset_enhancement",
                    media_asset_id=asset_id,
                )
                return
        else:
            original, _mime_type = await _download_original(source_url)
            prepared_input, prepared_mime_type = await run_cpu_bound(
                _prepare_provider_input,
                original,
                int(values["image_enhancement_input_max_dimension"]),
                requested_model,
            )
            next_slot = await reserve_image_provider_slot(db, requested_model)
            if next_slot is not None:
                job.status = "queued"
                job.available_at = next_slot
                job.locked_until = None
                job.attempts = max(0, job.attempts - 1)
                asset.enhancement_status = "queued"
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
                str(values["image_enhancement_prompt"]),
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
        prepared_webp, _, _ = await run_cpu_bound(
            _prepare_web_image,
            generated,
            int(values["image_enhancement_output_size"]),
            int(values["image_enhancement_quality"]),
        )
        uploaded_url = await _upload_optimized(prepared_webp)
        previous_candidate = asset.enhanced_url
        asset.enhanced_url = uploaded_url
        asset.enhancement_status = "ready"
        asset.enhancement_error = None
        job.status = "completed"
        job.locked_until = None
        job.last_error = None
        await publish_image_enhancement_ready(
            db,
            requested_by=job.requested_by,
            entity_type="media_asset",
            entity_id=asset.id,
            original_url=asset.public_url,
            enhanced_url=uploaded_url,
            label=asset.title or asset.filename,
        )
        await db.commit()
        if previous_candidate and previous_candidate != uploaded_url:
            await delete_derived_asset(previous_candidate)
        log_event(
            action="media.asset.enhancement.completed",
            status=200,
            level="INFO",
            status_code=200,
            message="Media asset enhancement completed",
            component="media_enhancement",
            job_id=str(job_id),
            job_type="media_asset_enhancement",
            media_asset_id=asset_id,
            duration_ms=round((time.perf_counter() - started) * 1000, 2),
        )
    except Exception as error:  # noqa: BLE001 - isolate one media job
        if uploaded_url:
            await delete_derived_asset(uploaded_url)
        await db.rollback()
        job = await db.get(MediaAssetJob, job_id)
        asset = await db.get(MediaAsset, asset_id)
        if job is None or asset is None:
            return
        safe_error = str(error)[:240] if isinstance(error, ImageEnhancementError) else "MEDIA_ENHANCEMENT_FAILED"
        max_attempts = int(values["image_enhancement_max_attempts"])
        job.locked_until = None
        job.last_error = safe_error
        if safe_error == ModelProvenanceError.code:
            job.model_verification_status = MODEL_VERIFICATION_MISMATCH
            job.model_verified_at = None
        submitted_at = job.provider_batch_submitted_at
        if submitted_at is not None and submitted_at.tzinfo is None:
            submitted_at = submitted_at.replace(tzinfo=timezone.utc)
        provider_batch_active = bool(job.provider_batch_name) and safe_error in {
            "GEMINI_PROVIDER_UNAVAILABLE",
            "GEMINI_RATE_LIMITED",
        } and (
            submitted_at is None
            or submitted_at + timedelta(hours=int(values["image_enhancement_batch_max_age_hours"])) > _utcnow()
        )
        non_retryable = safe_error in NON_RETRYABLE_ERROR_CODES
        if provider_batch_active:
            job.status = JOB_PROVIDER_PENDING
            job.available_at = _utcnow() + timedelta(
                seconds=int(values["image_enhancement_batch_poll_interval_seconds"])
            )
            asset.enhancement_status = "processing"
            exhausted = False
        else:
            if safe_error == "GEMINI_BATCH_FAILED":
                job.provider_batch_name = None
                job.provider_batch_submitted_at = None
            exhausted = job.attempts >= max_attempts or non_retryable
        if exhausted:
            job.status = "failed"
            asset.enhancement_status = "failed"
        elif not provider_batch_active:
            job.status = "queued"
            job.available_at = _utcnow() + timedelta(seconds=min(300, 15 * (2 ** max(0, job.attempts - 1))))
            asset.enhancement_status = "queued"
        asset.enhancement_error = safe_error
        await db.commit()
        log_event(
            action="media.asset.enhancement.failed",
            status=500,
            level="WARN" if not exhausted else "ERROR",
            status_code=500,
            message="Media asset enhancement failed",
            component="media_enhancement",
            job_id=str(job_id),
            job_type="media_asset_enhancement",
            media_asset_id=asset_id,
            error_code=safe_error,
        )


async def process_one_available_media_job() -> bool:
    async with async_session() as db:
        values = await get_values(db)
        if not values["image_enhancement_enabled"]:
            return False
        now = _utcnow()
        job = (
            await db.execute(
                select(MediaAssetJob)
                .where(
                    MediaAssetJob.available_at <= now,
                    or_(
                        MediaAssetJob.status == "queued",
                        MediaAssetJob.status == JOB_PROVIDER_PENDING,
                        and_(MediaAssetJob.status == "processing", MediaAssetJob.locked_until < now),
                    ),
                )
                .order_by(MediaAssetJob.id)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
        ).scalar_one_or_none()
        if job is None:
            return False
        job.status = "processing"
        job.locked_until = now + timedelta(seconds=MEDIA_JOB_LEASE_SECONDS)
        if not job.provider_batch_name:
            job.attempts += 1
        asset = await db.get(MediaAsset, job.media_asset_id)
        if asset is None or asset.status != "active":
            job.status = "completed"
            job.locked_until = None
            await db.commit()
            return True
        asset.enhancement_status = "processing"
        await db.commit()
        await _process_media_job(db, job.id)
        return True


async def worker_loop() -> None:
    attempt = 0
    while True:
        attempt += 1
        cycle_id = new_correlation_id()
        processed = False
        try:
            with observability_context(correlation_id=cycle_id):
                processed = await process_one_available_media_job()
                if processed:
                    log_event(
                        action="media.asset.worker_cycle.completed",
                        status=200,
                        level="INFO",
                        status_code=200,
                        message="Media enhancement worker cycle completed",
                        component="media_enhancement",
                        job_id=cycle_id,
                        job_type="media_asset_enhancement_worker",
                        attempt=attempt,
                    )
        except asyncio.CancelledError:
            raise
        except Exception as error:  # noqa: BLE001 - worker must continue polling
            log_event(
                action="media.asset.worker_cycle.failed",
                status=500,
                level="ERROR",
                status_code=500,
                message="Media enhancement worker cycle failed",
                component="media_enhancement",
                job_id=cycle_id,
                job_type="media_asset_enhancement_worker",
                attempt=attempt,
                error=error,
            )
        await asyncio.sleep(2 if processed else 5)
