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
import json
import time
import uuid
import warnings
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

from botocore.exceptions import BotoCoreError, ClientError
from PIL import Image, ImageOps, UnidentifiedImageError

try:
    import pillow_heif

    pillow_heif.register_heif_opener()
except Exception:
    pass
from sqlalchemy import and_, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload, selectinload
from starlette.concurrency import run_in_threadpool

from app.modules.catalog.models import ProductImage, ProductImageEnhancement, ProductImageJob
from app.platform.concurrency import run_cpu_bound
from app.platform.database.database import async_session
from app.platform.http.client import get_http_client
from app.platform.notification_hooks import publish_image_enhancement_ready
from app.platform.observability.observability import context as observability_context
from app.platform.observability.observability import log_event, new_correlation_id
from app.platform.queueing import (
    DISPATCH_CONFIRMED_NOT_SENT_CODES,
    bind_source_content_hash,
    build_image_execution_spec,
    execution_spec_hash,
    new_claim_token,
    record_job_failure,
    record_job_terminal,
    retry_delay_seconds,
    source_content_hash_matches,
    worker_identity,
)
from app.platform.settings.config import settings
from app.platform.settings.runtime_values import (
    get_gemini_api_key,
    get_image_provider_api_key,
    image_provider_auth_configured,
)
from app.platform.settings.runtime_values import (
    get_runtime_values as get_values,
)
from app.platform.storage.image_processing import (
    MAX_ANIMATED_FRAMES,
    MAX_DECODED_PIXELS,
    NON_RETRYABLE_ERROR_CODES,
    ImageEnhancementError,
    clear_image_generation_evidence,
    derived_object_key,
    enqueue_derived_asset_cleanup,
    fetch_image_source,
    generate_gemini_image,
    get_image_generation_evidence,
    is_safe_derived_object_key,
    mark_derived_asset_attached,
    poll_gemini_batch,
    prepare_gemini_input,
    prepare_image_provider_input,
    submit_gemini_batch,
)
from app.platform.storage.image_provenance import (
    MODEL_VERIFICATION_MISMATCH,
    MODEL_VERIFICATION_PENDING,
    ImageGenerationEvidence,
    ModelProvenanceError,
    apply_model_provenance,
    execution_spec_matches_provider,
    provider_id_for_model,
    verification_methods_for_job,
)
from app.platform.storage.image_provider_rate_limit import reserve_image_provider_slot
from app.platform.storage.image_provider_registry import supports_batch_image
from app.platform.storage.object_storage import get_s3_client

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
JOB_SUPERSEDED = "superseded"
DISPATCH_NOT_SENT = "not_dispatched"
DISPATCHING = "dispatching"
DISPATCHED = "dispatched"
DISPATCH_UNCERTAIN = "uncertain"
IMAGE_JOB_LEASE_SECONDS = 120
IMAGE_JOB_HEARTBEAT_SECONDS = 30
MAX_SOURCE_BYTES = 15 * 1024 * 1024
MAX_MODEL_BYTES = 25 * 1024 * 1024


def _log_product_claim_lost(
    *,
    operation: str,
    job_id: int,
    generation: int,
    product_image_id: int | None = None,
    product_id: int | None = None,
) -> None:
    """Record a bounded claim-fence miss without logging image content."""
    log_event(
        action="product.image.enhancement.claim_lost",
        status=409,
        level="WARN",
        status_code=409,
        outcome="failure",
        message="Product image enhancement claim was no longer current",
        component="image_enhancement",
        job_id=str(job_id),
        generation=generation,
        operation=operation,
        product_image_id=product_image_id,
        product_id=product_id,
    )


@dataclass(frozen=True, slots=True)
class ProductImageJobClaim:
    job_id: int
    claim_token: str
    generation: int
    execution_spec: dict[str, Any]
    terminal: bool = False


async def _claim_product_image_job(
    db: AsyncSession,
    *,
    values: dict[str, Any],
    worker_id: str,
) -> ProductImageJobClaim | None:
    """Claim one image job and persist its immutable execution snapshot.

    The transaction ends before the provider or object store is touched. A
    later finalization must present the returned token and generation.
    """
    now = _utcnow()
    result = await db.execute(
        select(ProductImageJob)
        .options(
            joinedload(ProductImageJob.enhancement).joinedload(
                ProductImageEnhancement.product_image
            )
        )
        .where(
            ProductImageJob.available_at <= now,
            or_(
                ProductImageJob.status.in_((STATUS_QUEUED, JOB_PROVIDER_PENDING)),
                and_(
                    ProductImageJob.status == STATUS_PROCESSING,
                    or_(ProductImageJob.locked_until.is_(None), ProductImageJob.locked_until < now),
                ),
            ),
        )
        .order_by(ProductImageJob.available_at, ProductImageJob.id)
        .limit(1)
        .with_for_update(of=ProductImageJob, skip_locked=True)
    )
    job = result.scalar_one_or_none()
    if job is None:
        return None
    # Prefer the eagerly-loaded relationship so compatibility callers that
    # provide an already hydrated job do not need a second query. Fall back to
    # an explicit lookup when the relationship is genuinely absent; this also
    # lets the worker fence a missing target before any provider I/O.
    enhancement = job.enhancement
    if enhancement is None:
        enhancement = await db.get(ProductImageEnhancement, job.enhancement_id)
        if enhancement is not None:
            job.enhancement = enhancement
    image = enhancement.product_image if enhancement is not None else None
    if enhancement is None or image is None or getattr(image, "deleted_at", None) is not None:
        # A deleted source is a tombstone, not a successfully processed job.
        # Keep the attempt history while making it impossible for a late worker
        # to publish a result for a source that is no longer user-visible.
        job.status = JOB_SUPERSEDED
        job.claim_token = None
        job.claimed_by = None
        job.claimed_at = None
        job.heartbeat_at = None
        job.locked_until = None
        if enhancement is not None:
            enhancement.leased_until = None
        record_job_terminal(job, now)
        await db.commit()
        return ProductImageJobClaim(
            job_id=int(job.id), claim_token="", generation=1, execution_spec={}, terminal=True
        )

    generation = max(1, int(job.generation or enhancement.generation or 1))

    # A worker that died after marking the provider request as dispatching
    # cannot safely be replayed automatically: the provider may already have
    # accepted the request. Fail closed and require an explicit new generation
    # from the operator instead of risking a duplicate paid generation.
    if job.status == STATUS_PROCESSING and job.dispatch_status in {DISPATCHING, DISPATCH_UNCERTAIN}:
        job.status = JOB_FAILED
        job.last_error = "IMAGE_DISPATCH_UNCERTAIN"
        job.claim_token = None
        job.claimed_by = None
        job.claimed_at = None
        job.heartbeat_at = None
        job.locked_until = None
        enhancement.status = STATUS_FAILED
        enhancement.leased_until = None
        record_job_failure(job, now, terminal=True)
        await db.commit()
        return ProductImageJobClaim(
            job_id=int(job.id),
            claim_token="",
            generation=generation,
            execution_spec={},
            terminal=True,
        )

    spec = job.execution_spec
    if spec is None:
        requested_model = (
            job.model or enhancement.model or str(values.get("image_enhancement_model") or "")
        ).strip()
        if not requested_model:
            job.status = JOB_FAILED
            job.last_error = "IMAGE_MODEL_PROVENANCE_UNAVAILABLE"
            job.claim_token = None
            job.claimed_by = None
            job.claimed_at = None
            job.heartbeat_at = None
            job.locked_until = None
            enhancement.status = STATUS_FAILED
            record_job_failure(job, now, terminal=True)
            await db.commit()
            return ProductImageJobClaim(
                job_id=int(job.id),
                claim_token="",
                generation=generation,
                execution_spec={},
                terminal=True,
            )
        spec = _build_execution_spec(image, values, model=requested_model, generation=generation)
        job.execution_spec = spec
        job.execution_spec_hash = execution_spec_hash(spec)
        job.model = requested_model
        job.provider = provider_id_for_model(requested_model)
        job.model_verification_status = MODEL_VERIFICATION_PENDING
    if not execution_spec_matches_provider(
        spec,
        persisted_model=job.model,
        persisted_provider=job.provider,
    ) or job.execution_spec_hash != execution_spec_hash(spec):
        job.status = JOB_FAILED
        job.last_error = "IMAGE_EXECUTION_SPEC_INVALID"
        job.claim_token = None
        job.claimed_by = None
        job.claimed_at = None
        job.heartbeat_at = None
        job.locked_until = None
        enhancement.status = STATUS_FAILED
        record_job_failure(job, now, terminal=True)
        await db.commit()
        return ProductImageJobClaim(
            job_id=int(job.id),
            claim_token="",
            generation=generation,
            execution_spec={},
            terminal=True,
        )

    if int(spec.get("generation", generation)) != generation or generation != int(
        enhancement.generation or 1
    ):
        job.status = JOB_SUPERSEDED
        job.claim_token = None
        job.claimed_by = None
        job.claimed_at = None
        job.heartbeat_at = None
        job.locked_until = None
        record_job_terminal(job, now)
        await db.commit()
        return ProductImageJobClaim(
            job_id=int(job.id),
            claim_token="",
            generation=generation,
            execution_spec={},
            terminal=True,
        )

    claim_token = new_claim_token()
    job.status = STATUS_PROCESSING
    job.claim_token = claim_token
    job.claimed_by = worker_id
    job.claimed_at = now
    job.heartbeat_at = now
    job.locked_until = now + timedelta(seconds=IMAGE_JOB_LEASE_SECONDS)
    if not job.provider_batch_name:
        job.attempts += 1
    enhancement.status = STATUS_PROCESSING
    enhancement.attempts = job.attempts
    enhancement.leased_until = job.locked_until
    await db.commit()
    return ProductImageJobClaim(
        job_id=int(job.id),
        claim_token=claim_token,
        generation=generation,
        execution_spec=spec,
    )


async def _heartbeat_product_image_job(claim: ProductImageJobClaim) -> None:
    """Extend a claim using a separate short transaction while I/O runs."""
    while True:
        await asyncio.sleep(IMAGE_JOB_HEARTBEAT_SECONDS)
        now = _utcnow()
        async with async_session() as heartbeat_db:
            result = await heartbeat_db.execute(
                update(ProductImageJob)
                .where(
                    ProductImageJob.id == claim.job_id,
                    ProductImageJob.claim_token == claim.claim_token,
                    ProductImageJob.generation == claim.generation,
                    ProductImageJob.status == STATUS_PROCESSING,
                )
                .values(
                    heartbeat_at=now,
                    locked_until=now + timedelta(seconds=IMAGE_JOB_LEASE_SECONDS),
                )
            )
            await heartbeat_db.commit()
            if getattr(result, "rowcount", 0) != 1:
                _log_product_claim_lost(
                    operation="heartbeat",
                    job_id=claim.job_id,
                    generation=claim.generation,
                )
                return


async def _load_claimed_product_job(
    db: AsyncSession,
    *,
    job_id: int,
    claim_token: str,
    generation: int,
) -> ProductImageJob | None:
    """Start a short fenced transaction and return the locked current row."""
    await db.rollback()
    result = await db.execute(
        select(ProductImageJob)
        .options(
            joinedload(ProductImageJob.enhancement)
            .joinedload(ProductImageEnhancement.product_image)
            .joinedload(ProductImage.product)
        )
        .where(
            ProductImageJob.id == job_id,
            ProductImageJob.claim_token == claim_token,
            ProductImageJob.generation == generation,
            ProductImageJob.status == STATUS_PROCESSING,
        )
        .with_for_update(of=ProductImageJob)
    )
    return result.scalar_one_or_none()


async def _mark_product_dispatching(
    db: AsyncSession,
    *,
    job_id: int,
    claim_token: str,
    generation: int,
) -> bool:
    current = await _load_claimed_product_job(
        db, job_id=job_id, claim_token=claim_token, generation=generation
    )
    if current is None:
        _log_product_claim_lost(operation="dispatching", job_id=job_id, generation=generation)
        return False
    current.dispatch_status = DISPATCHING
    current.provider_started_at = _utcnow()
    current.provider_completed_at = None
    await db.commit()
    return True


async def _persist_claimed_product_source(
    db: AsyncSession,
    *,
    claim: ProductImageJobClaim,
    source_url: str,
    source_sha256: str,
) -> bool:
    """Persist the fetched source checksum before a deferred provider request."""
    current = await _load_claimed_product_job(
        db, job_id=claim.job_id, claim_token=claim.claim_token, generation=claim.generation
    )
    if current is None:
        _log_product_claim_lost(
            operation="source_checksum", job_id=claim.job_id, generation=claim.generation
        )
        return False
    if (
        current.enhancement is None
        or current.enhancement.product_image is None
        or current.enhancement.product_image.deleted_at is not None
    ):
        current.status = JOB_SUPERSEDED
        current.claim_token = None
        current.claimed_by = None
        current.claimed_at = None
        current.heartbeat_at = None
        current.locked_until = None
        if current.enhancement is not None:
            current.enhancement.leased_until = None
        record_job_terminal(current, _utcnow())
        await db.commit()
        return False
    if current.enhancement.product_image.url != source_url:
        return False
    bound_spec = bind_source_content_hash(current.execution_spec or {}, source_sha256)
    if bound_spec is None:
        current.status = JOB_FAILED
        current.last_error = "IMAGE_SOURCE_CHANGED"
        current.claim_token = None
        current.claimed_by = None
        current.claimed_at = None
        current.heartbeat_at = None
        current.locked_until = None
        current.enhancement.status = STATUS_FAILED
        current.enhancement.leased_until = None
        record_job_failure(current, _utcnow(), terminal=True)
        await db.commit()
        return False
    current.execution_spec = bound_spec
    current.execution_spec_hash = execution_spec_hash(bound_spec)
    current.enhancement.source_sha256 = source_sha256
    await db.commit()
    return True


async def _finalize_claimed_product_job(
    db: AsyncSession,
    *,
    job_id: int,
    claim_token: str,
    generation: int,
    source_url: str,
    source_sha256: str,
    uploaded_url: str,
    width: int,
    height: int,
    evidence: ImageGenerationEvidence | None,
    requested_model: str,
) -> tuple[bool, str | None]:
    """Persist a result only while the exact claim and generation still own it."""
    current = await _load_claimed_product_job(
        db, job_id=job_id, claim_token=claim_token, generation=generation
    )
    if current is None:
        _log_product_claim_lost(operation="finalize", job_id=job_id, generation=generation)
        return False, None
    if (
        current.enhancement is None
        or current.enhancement.product_image is None
        or current.enhancement.product_image.deleted_at is not None
    ):
        current.status = JOB_SUPERSEDED
        current.claim_token = None
        current.claimed_by = None
        current.claimed_at = None
        current.heartbeat_at = None
        current.locked_until = None
        if current.enhancement is not None:
            current.enhancement.leased_until = None
        record_job_terminal(current, _utcnow())
        await db.commit()
        return False, None
    enhancement = current.enhancement
    image = enhancement.product_image
    if image.url != source_url or int(enhancement.generation or 1) != generation:
        current.status = JOB_SUPERSEDED
        current.claim_token = None
        current.claimed_by = None
        current.claimed_at = None
        current.heartbeat_at = None
        current.locked_until = None
        enhancement.leased_until = None
        enhancement.status = STATUS_APPROVED if enhancement.optimized_url else STATUS_REJECTED
        record_job_terminal(current, _utcnow())
        await db.commit()
        return False, None

    if not source_sha256 or not source_content_hash_matches(
        current.execution_spec or {}, source_sha256
    ):
        current.status = JOB_FAILED
        current.last_error = (
            "IMAGE_SOURCE_CHANGED" if source_sha256 else "IMAGE_SOURCE_CHECKSUM_MISSING"
        )
        current.claim_token = None
        current.claimed_by = None
        current.claimed_at = None
        current.heartbeat_at = None
        current.locked_until = None
        enhancement.status = STATUS_FAILED
        enhancement.leased_until = None
        record_job_failure(current, _utcnow(), terminal=True)
        await db.commit()
        return False, None

    if evidence is not None:
        try:
            apply_model_provenance(
                current,
                requested_model=requested_model,
                evidence=evidence,
                verified_at=_utcnow(),
            )
        except ModelProvenanceError as error:
            current.status = JOB_FAILED
            current.last_error = error.code
            current.model_verification_status = MODEL_VERIFICATION_MISMATCH
            current.claim_token = None
            current.claimed_by = None
            current.claimed_at = None
            current.heartbeat_at = None
            current.locked_until = None
            enhancement.status = STATUS_FAILED
            enhancement.leased_until = None
            record_job_failure(current, _utcnow(), terminal=True)
            await db.commit()
            return False, None
    previous_candidate_url = enhancement.candidate_url
    enhancement.source_sha256 = source_sha256
    enhancement.candidate_url = uploaded_url
    enhancement.width = width
    enhancement.height = height
    enhancement.mime_type = "image/webp"
    enhancement.status = STATUS_PENDING_APPROVAL
    enhancement.processed_at = _utcnow()
    enhancement.leased_until = None
    enhancement.last_error = None
    current.status = JOB_DONE
    current.dispatch_status = DISPATCHED
    completed_at = _utcnow()
    current.provider_completed_at = completed_at
    record_job_terminal(current, completed_at)
    current.locked_until = None
    current.claim_token = None
    current.claimed_by = None
    current.claimed_at = None
    current.heartbeat_at = None
    current.last_error = None
    if previous_candidate_url and previous_candidate_url != uploaded_url:
        await enqueue_derived_asset_cleanup(db, previous_candidate_url)
    await mark_derived_asset_attached(db, uploaded_url)
    await publish_image_enhancement_ready(
        db,
        requested_by=current.requested_by,
        entity_type="product_image",
        entity_id=image.id,
        product_id=image.product_id,
        image_id=image.id,
        original_url=image.url,
        enhanced_url=uploaded_url,
        label=getattr(image.__dict__.get("product"), "name", "Product image"),
    )
    await db.commit()
    return True, previous_candidate_url


async def _reschedule_claimed_product_job(
    db: AsyncSession,
    *,
    claim: ProductImageJobClaim,
    available_at: datetime,
    provider_batch_name: str | None = None,
    provider_batch_submitted_at: datetime | None = None,
    attempts_delta: int = 0,
) -> bool:
    current = await _load_claimed_product_job(
        db, job_id=claim.job_id, claim_token=claim.claim_token, generation=claim.generation
    )
    if current is None:
        _log_product_claim_lost(
            operation="reschedule", job_id=claim.job_id, generation=claim.generation
        )
        return False
    enhancement = current.enhancement
    if attempts_delta:
        current.attempts = max(0, int(current.attempts or 0) + attempts_delta)
        if enhancement is not None:
            enhancement.attempts = current.attempts
    current.status = (
        JOB_PROVIDER_PENDING
        if provider_batch_name or current.provider_batch_name
        else STATUS_QUEUED
    )
    if provider_batch_name is not None:
        current.provider_batch_name = provider_batch_name
        current.provider_batch_submitted_at = provider_batch_submitted_at
        current.dispatch_status = DISPATCHED
    current.available_at = available_at
    current.locked_until = None
    current.claim_token = None
    current.claimed_by = None
    current.claimed_at = None
    current.heartbeat_at = None
    if enhancement is not None:
        enhancement.leased_until = None
        enhancement.status = (
            STATUS_PROCESSING if current.status == JOB_PROVIDER_PENDING else STATUS_QUEUED
        )
    await db.commit()
    return True


async def _persist_claimed_product_failure(
    db: AsyncSession,
    *,
    claim: ProductImageJobClaim,
    error_code: str,
    max_attempts: int,
) -> bool:
    current = await _load_claimed_product_job(
        db, job_id=claim.job_id, claim_token=claim.claim_token, generation=claim.generation
    )
    if current is None:
        _log_product_claim_lost(
            operation="failure", job_id=claim.job_id, generation=claim.generation
        )
        return False
    enhancement = current.enhancement
    if (
        enhancement is None
        or enhancement.product_image is None
        or enhancement.product_image.deleted_at is not None
    ):
        current.status = JOB_SUPERSEDED
        current.claim_token = None
        current.claimed_by = None
        current.claimed_at = None
        current.heartbeat_at = None
        current.locked_until = None
        record_job_terminal(current, _utcnow())
        await db.commit()
        return True
    attempts = int(current.attempts or 0)
    current.last_error = error_code
    if current.dispatch_status == DISPATCHING:
        current.dispatch_status = (
            DISPATCH_NOT_SENT
            if error_code in DISPATCH_CONFIRMED_NOT_SENT_CODES
            else DISPATCH_UNCERTAIN
        )
    current.claim_token = None
    current.claimed_by = None
    current.claimed_at = None
    current.heartbeat_at = None
    current.locked_until = None
    if enhancement is not None:
        enhancement.last_error = error_code
        enhancement.leased_until = None
        if error_code == "GEMINI_BATCH_FAILED":
            current.provider_batch_name = None
            current.provider_batch_submitted_at = None
            current.dispatch_status = DISPATCH_NOT_SENT
        if error_code == "IMAGE_SOURCE_CHANGED":
            current.status = JOB_SUPERSEDED
            enhancement.status = STATUS_APPROVED if enhancement.optimized_url else STATUS_REJECTED
        elif (
            current.dispatch_status == DISPATCH_UNCERTAIN
            or attempts >= max_attempts
            or error_code in NON_RETRYABLE_ERROR_CODES
        ):
            current.status = JOB_FAILED
            enhancement.status = STATUS_FAILED
        else:
            current.status = STATUS_QUEUED
            current.available_at = _utcnow() + timedelta(seconds=retry_delay_seconds(attempts))
            enhancement.status = STATUS_QUEUED
    else:
        current.status = JOB_FAILED
    if current.status == JOB_SUPERSEDED:
        record_job_terminal(current, _utcnow())
    elif current.status == JOB_FAILED:
        record_job_failure(current, _utcnow(), terminal=True)
    await db.commit()
    return True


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


def _idempotency_key(image: ProductImage, values: dict[str, Any], *, generation: int = 1) -> str:
    source_identity = hashlib.sha256(image.url.encode("utf-8")).hexdigest()
    prompt_version = _prompt_version(str(values["image_enhancement_prompt"]))
    model = str(values["image_enhancement_model"])
    canonical = json.dumps(
        {
            "imageId": image.id,
            "sourceIdentity": source_identity,
            "model": model,
            "promptVersion": prompt_version,
            "inputMaxDimension": int(values["image_enhancement_input_max_dimension"]),
            "outputSize": int(values["image_enhancement_output_size"]),
            "quality": int(values["image_enhancement_quality"]),
            "batch": bool(
                values["image_enhancement_batch_enabled"] and supports_batch_image(model)
            ),
            "generation": int(generation),
        },
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _build_execution_spec(
    image: ProductImage,
    values: dict[str, Any],
    *,
    model: str,
    generation: int,
) -> dict[str, Any]:
    return build_image_execution_spec(
        model=model,
        provider=provider_id_for_model(model),
        prompt=str(values["image_enhancement_prompt"]),
        prompt_version=_prompt_version(str(values["image_enhancement_prompt"])),
        source_url=image.url,
        source_sha256=getattr(image.__dict__.get("enhancement"), "source_sha256", None),
        input_max_dimension=int(values["image_enhancement_input_max_dimension"]),
        output_size=int(values["image_enhancement_output_size"]),
        quality=int(values["image_enhancement_quality"]),
        batch_enabled=bool(
            values["image_enhancement_batch_enabled"] and supports_batch_image(model)
        ),
        generation=generation,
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
    query = (
        select(ProductImage)
        .options(selectinload(ProductImage.enhancement).selectinload(ProductImageEnhancement.jobs))
        .where(ProductImage.product_id == product_id, ProductImage.deleted_at.is_(None))
    )
    if image_ids:
        query = query.where(ProductImage.id.in_(image_ids))
    # Force/replay decisions mutate the enhancement and its active job. Lock
    # the selected source rows so two concurrent requests cannot both create
    # a paid generation for the same image.
    query = query.with_for_update()
    images = (await db.execute(query)).scalars().all()
    queued = 0
    for image in images:
        enhancement = image.enhancement
        if enhancement is None:
            current_jobs: list[ProductImageJob] = []
            enhancement = ProductImageEnhancement(
                product_image_id=image.id,
                source_sha256=None,
                status=STATUS_QUEUED,
                generation=1,
                model=model,
                prompt_version=_prompt_version(str(values["image_enhancement_prompt"])),
            )
            db.add(enhancement)
            await db.flush()
        else:
            current_jobs = list(enhancement.jobs or [])
            active_job = next(
                (
                    item
                    for item in reversed(
                        sorted(
                            current_jobs,
                            key=lambda value: (int(value.generation or 1), int(value.id or 0)),
                        )
                    )
                    if item.status in {STATUS_QUEUED, STATUS_PROCESSING, JOB_PROVIDER_PENDING}
                ),
                None,
            )
            if not force and (
                enhancement.status
                in {STATUS_QUEUED, STATUS_PROCESSING, STATUS_PENDING_APPROVAL, STATUS_APPROVED}
                or active_job is not None
            ):
                continue
            # A force/replay request must never supersede work that may already
            # have reached a provider.  Replays are for terminal attempts;
            # active work is already the single authoritative attempt for this
            # enhancement generation and should be observed instead.
            if active_job is not None:
                continue
            if force or enhancement.status in {STATUS_FAILED, STATUS_REJECTED}:
                enhancement.generation = max(1, int(enhancement.generation or 1)) + 1
            enhancement.status = STATUS_QUEUED
            enhancement.model = model
            enhancement.prompt_version = _prompt_version(str(values["image_enhancement_prompt"]))
            enhancement.next_attempt_at = _utcnow()
            enhancement.last_error = None
            enhancement.reviewed_at = None
            enhancement.reviewed_by = None
        generation = max(1, int(enhancement.generation or 1))
        spec = _build_execution_spec(image, values, model=model, generation=generation)
        key = _idempotency_key(image, values, generation=generation)
        existing_job = (
            await db.execute(select(ProductImageJob).where(ProductImageJob.idempotency_key == key))
        ).scalar_one_or_none()
        if existing_job is None:
            db.add(
                ProductImageJob(
                    enhancement_id=enhancement.id,
                    idempotency_key=key,
                    model=model,
                    provider=provider_id_for_model(model),
                    model_verification_status=MODEL_VERIFICATION_PENDING,
                    status=STATUS_QUEUED,
                    generation=generation,
                    execution_spec=spec,
                    execution_spec_hash=execution_spec_hash(spec),
                    dispatch_status=DISPATCH_NOT_SENT,
                    replay_of_job_id=(
                        max((item.id or 0 for item in current_jobs), default=0) or None
                    ),
                    requested_by=requested_by,
                )
            )
            queued += 1
        elif (
            existing_job.status in {STATUS_FAILED, STATUS_PAUSED, JOB_DONE, JOB_SUPERSEDED} or force
        ):
            # Replay gets a new generation/key and is linked to the prior
            # attempt; the active worker is never reset in place.
            replay_generation = max(
                generation,
                max(1, int(existing_job.generation or 1)) + 1,
            )
            enhancement.generation = replay_generation
            spec = _build_execution_spec(image, values, model=model, generation=replay_generation)
            replay_key = _idempotency_key(image, values, generation=replay_generation)
            db.add(
                ProductImageJob(
                    enhancement_id=enhancement.id,
                    idempotency_key=replay_key,
                    model=model,
                    provider=provider_id_for_model(model),
                    model_verification_status=MODEL_VERIFICATION_PENDING,
                    status=STATUS_QUEUED,
                    generation=replay_generation,
                    execution_spec=spec,
                    execution_spec_hash=execution_spec_hash(spec),
                    dispatch_status=DISPATCH_NOT_SENT,
                    replay_of_job_id=existing_job.id,
                    requested_by=requested_by,
                )
            )
            enhancement.attempts = 0
            queued += 1
    return queued


async def enhancement_status(db: AsyncSession, product_id: int) -> list[dict[str, Any]]:
    images = (
        (
            await db.execute(
                select(ProductImage)
                .options(
                    selectinload(ProductImage.enhancement).selectinload(
                        ProductImageEnhancement.jobs
                    )
                )
                .where(ProductImage.product_id == product_id, ProductImage.deleted_at.is_(None))
                .order_by(ProductImage.position, ProductImage.id)
            )
        )
        .scalars()
        .all()
    )
    result: list[dict[str, Any]] = []
    now = _utcnow()
    for image in images:
        enhancement = image.enhancement
        jobs = enhancement.jobs if enhancement else []
        current_job = max(
            jobs,
            key=lambda job: (int(job.generation or 1), int(job.id or 0)),
            default=None,
        )
        lease = (
            current_job.locked_until
            if current_job
            else enhancement.leased_until
            if enhancement
            else None
        )
        if lease and lease.tzinfo is None:
            lease = lease.replace(tzinfo=timezone.utc)
        stale = bool(
            enhancement and enhancement.status == STATUS_PROCESSING and lease and lease < now
        )
        result.append(
            {
                "imageId": image.id,
                "position": image.position,
                "originalUrl": image.url,
                "optimizedUrl": enhancement.optimized_url if enhancement else None,
                "candidateUrl": enhancement.candidate_url if enhancement else None,
                "status": enhancement.status if enhancement else "not_started",
                "model": enhancement.model if enhancement else None,
                "requestedModel": current_job.model
                if current_job
                else enhancement.model
                if enhancement
                else None,
                "executedModel": current_job.executed_model if current_job else None,
                "providerModel": current_job.provider_model if current_job else None,
                "provider": current_job.provider if current_job else None,
                "modelVerificationStatus": current_job.model_verification_status
                if current_job
                else "unverified",
                "modelVerificationMethods": verification_methods_for_job(current_job)
                if current_job
                else [],
                "attempts": enhancement.attempts if enhancement else 0,
                "lastError": enhancement.last_error if enhancement else None,
                "processedAt": enhancement.processed_at if enhancement else None,
                "reviewedAt": enhancement.reviewed_at if enhancement else None,
                "reviewedBy": enhancement.reviewed_by if enhancement else None,
                "jobStatus": current_job.status if current_job else None,
                "generation": (
                    int(enhancement.generation or 1)
                    if enhancement is not None
                    else int(current_job.generation or 1)
                    if current_job is not None
                    else 1
                ),
                "jobId": current_job.id if current_job else None,
                "leasedUntil": lease,
                "nextAttemptAt": current_job.available_at if current_job else None,
                "stale": stale,
            }
        )
    return result


def preferred_image_url(image: ProductImage) -> str:
    enhancement = image.__dict__.get("enhancement")
    if enhancement and enhancement.optimized_url:
        return enhancement.optimized_url
    return image.url


async def _download_original(url: str) -> tuple[bytes, str]:
    # Keep the product-specific client name so its connection pool is isolated
    # from Media Gallery downloads, while sharing the same SSRF and body-size
    # protections as every other image source.
    return await fetch_image_source(
        url,
        client_name="product-image-download",
        client_getter=get_http_client,
    )


def _detect_image_format(data: bytes) -> str:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as image:
                if image.width * image.height > MAX_DECODED_PIXELS:
                    raise ImageEnhancementError("SOURCE_IMAGE_PIXEL_LIMIT_EXCEEDED")
                if getattr(image, "n_frames", 1) > MAX_ANIMATED_FRAMES:
                    raise ImageEnhancementError("SOURCE_IMAGE_FRAME_LIMIT_EXCEEDED")
                image.load()
                return (image.format or "").upper()
    except (
        ImageEnhancementError,
        UnidentifiedImageError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        OSError,
        ValueError,
    ) as exc:
        raise ImageEnhancementError("SOURCE_IMAGE_INVALID") from exc


def _extract_generated_image(response: Any) -> bytes:
    for candidate in response.candidates or []:
        content = getattr(candidate, "content", None)
        for part in getattr(content, "parts", []) or []:
            inline_data = getattr(part, "inline_data", None)
            data = getattr(inline_data, "data", None) if inline_data else None
            if data:
                try:
                    generated = (
                        base64.b64decode(data, validate=True) if isinstance(data, str) else data
                    )
                except (binascii.Error, TypeError, ValueError) as exc:
                    raise ImageEnhancementError("MODEL_RETURNED_INVALID_IMAGE") from exc
                if not generated or len(generated) > MAX_MODEL_BYTES:
                    raise ImageEnhancementError("MODEL_RETURNED_INVALID_IMAGE")
                return generated
    raise ImageEnhancementError("MODEL_RETURNED_NO_IMAGE")


def _prepare_web_image(data: bytes, output_size: int, quality: int) -> tuple[bytes, int, int]:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as image:
                if image.width * image.height > MAX_DECODED_PIXELS:
                    raise ImageEnhancementError("MODEL_IMAGE_PIXEL_LIMIT_EXCEEDED")
                if getattr(image, "n_frames", 1) > MAX_ANIMATED_FRAMES:
                    raise ImageEnhancementError("MODEL_IMAGE_FRAME_LIMIT_EXCEEDED")
                image.load()
                rgb_image = image.convert("RGBA")
    except (
        ImageEnhancementError,
        UnidentifiedImageError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        OSError,
        ValueError,
    ) as exc:
        raise ImageEnhancementError("MODEL_RETURNED_INVALID_IMAGE") from exc

    background = Image.new("RGBA", rgb_image.size, (255, 255, 255, 255))
    if "A" in rgb_image.getbands():
        background.alpha_composite(rgb_image)
    else:
        background.paste(rgb_image)
    square = ImageOps.contain(
        background.convert("RGB"), (output_size, output_size), Image.Resampling.LANCZOS
    )
    canvas = Image.new("RGB", (output_size, output_size), "white")
    canvas.paste(square, ((output_size - square.width) // 2, (output_size - square.height) // 2))
    output = io.BytesIO()
    canvas.save(output, format="WEBP", quality=quality, method=6)
    return output.getvalue(), output_size, output_size


_get_s3_client = get_s3_client


async def _upload_optimized(data: bytes, object_key: str | None = None) -> str:
    key = object_key or f"products/optimized/{uuid.uuid4()}.webp"
    if not is_safe_derived_object_key(key, allowed_prefixes=("products/optimized/",)):
        raise ImageEnhancementError("UNSAFE_DERIVED_OBJECT_KEY")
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
    key = derived_object_key(
        url, allowed_prefixes=("products/optimized/", "media/optimized/", "products/variants/")
    )
    if key is None:
        return
    try:
        await run_in_threadpool(
            _get_s3_client().delete_object, Bucket=settings.rustfs_bucket, Key=key
        )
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


async def _generate_image(
    data: bytes, mime_type: str, model: str, api_key: str, prompt: str
) -> bytes:
    return await generate_gemini_image(data, mime_type, model, api_key, prompt)


def _batch_is_expired(job: ProductImageJob, max_age_hours: int) -> bool:
    return _batch_timestamp_is_expired(job.provider_batch_submitted_at, max_age_hours)


def _batch_timestamp_is_expired(submitted_at: datetime | None, max_age_hours: int) -> bool:
    if submitted_at is None:
        return False
    if submitted_at.tzinfo is None:
        submitted_at = submitted_at.replace(tzinfo=timezone.utc)
    return submitted_at + timedelta(hours=max_age_hours) <= _utcnow()


async def _process_job(
    db: AsyncSession,
    job_id: int,
    claim_token: str | None = None,
    claim_generation: int | None = None,
) -> None:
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
    evidence: ImageGenerationEvidence | None = None
    claim: ProductImageJobClaim | None = None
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
    if enhancement is None or image is None or getattr(image, "deleted_at", None) is not None:
        job.status = JOB_SUPERSEDED
        job.claim_token = None
        job.claimed_by = None
        job.claimed_at = None
        job.heartbeat_at = None
        job.locked_until = None
        if enhancement is not None:
            enhancement.leased_until = None
        record_job_terminal(job, _utcnow())
        await db.commit()
        return
    try:
        expected_token = claim_token or job.claim_token
        expected_generation = claim_generation or int(job.generation or enhancement.generation or 1)
        spec = job.execution_spec
        persisted_execution_spec = spec is not None
        if spec is None:
            requested_model = (job.model or enhancement.model or "").strip()
            if not requested_model:
                raise ImageEnhancementError("IMAGE_MODEL_PROVENANCE_UNAVAILABLE")
            spec = _build_execution_spec(
                image, values, model=requested_model, generation=expected_generation
            )
        if not execution_spec_matches_provider(
            spec,
            persisted_model=job.model,
            persisted_provider=job.provider,
        ) or (
            job.execution_spec is not None and execution_spec_hash(spec) != job.execution_spec_hash
        ):
            raise ImageEnhancementError("IMAGE_EXECUTION_SPEC_INVALID")
        if expected_token and (
            job.claim_token != expected_token
            or int(job.generation or 1) != expected_generation
            or int(spec["generation"]) != expected_generation
        ):
            return
        claim = (
            ProductImageJobClaim(
                job_id=int(job.id),
                claim_token=expected_token,
                generation=expected_generation,
                execution_spec=spec,
            )
            if expected_token
            else None
        )
        source_sha256_fallback = enhancement.source_sha256
        provider_batch_name = job.provider_batch_name
        provider_batch_submitted_at = job.provider_batch_submitted_at
        job_provider = job.provider
        job_executed_model = job.executed_model
        requested_model = str(spec["model"]).strip()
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
        prompt = str(spec["prompt"])
        batch_enabled = bool(spec["batchEnabled"])
        input_max_dimension = int(spec["inputMaxDimension"])
        output_size = int(spec["outputSize"])
        output_quality = int(spec["quality"])
        source_url = str(spec["sourceUrl"])
        if image.url != source_url:
            raise ImageEnhancementError("IMAGE_SOURCE_CHANGED")
        # No source/provider/storage I/O may run in the claim transaction. The
        # compatibility path also commits here so old callers cannot keep a
        # request transaction open while using a provider.
        await db.commit()
        if batch_enabled and supports_batch_image(requested_model):
            if provider_batch_name:
                if _batch_timestamp_is_expired(
                    provider_batch_submitted_at,
                    int(values["image_enhancement_batch_max_age_hours"]),
                ):
                    raise ImageEnhancementError("GEMINI_BATCH_FAILED")
                poll = await poll_gemini_batch(provider_batch_name, api_key)
                if poll.pending:
                    next_poll_at = _utcnow() + timedelta(
                        seconds=int(values["image_enhancement_batch_poll_interval_seconds"])
                    )
                    if claim:
                        if not await _reschedule_claimed_product_job(
                            db, claim=claim, available_at=next_poll_at
                        ):
                            return
                        return
                    job.status = JOB_PROVIDER_PENDING
                    job.available_at = next_poll_at
                    job.locked_until = None
                    enhancement.leased_until = None
                    await db.commit()
                    return
                generated = poll.image
                if generated is None:
                    raise ImageEnhancementError("MODEL_RETURNED_NO_IMAGE")
                try:
                    evidence = ImageGenerationEvidence(
                        provider=job_provider
                        or provider_id_for_model(requested_model)
                        or "unknown",
                        executed_model=job_executed_model or requested_model,
                        provider_model=getattr(poll, "provider_model", None),
                    )
                    if not claim:
                        apply_model_provenance(
                            job,
                            requested_model=requested_model,
                            evidence=evidence,
                            verified_at=_utcnow(),
                        )
                except ModelProvenanceError as error:
                    raise ImageEnhancementError(error.code) from error
            else:
                original, mime_type = await _download_original(source_url)
                source_sha256 = hashlib.sha256(original).hexdigest()
                if persisted_execution_spec and not source_content_hash_matches(
                    spec, source_sha256
                ):
                    raise ImageEnhancementError("IMAGE_SOURCE_CHANGED")
                if claim:
                    if not await _persist_claimed_product_source(
                        db, claim=claim, source_url=source_url, source_sha256=source_sha256
                    ):
                        return
                else:
                    enhancement.source_sha256 = source_sha256
                prepared_input, prepared_mime_type = await run_cpu_bound(
                    _prepare_provider_input,
                    original,
                    input_max_dimension,
                    requested_model,
                )
                if claim and not await _mark_product_dispatching(
                    db,
                    job_id=claim.job_id,
                    claim_token=claim.claim_token,
                    generation=claim.generation,
                ):
                    return
                if not claim:
                    job.dispatch_status = DISPATCHING
                    job.provider_started_at = _utcnow()
                    job.provider_completed_at = None
                    await db.commit()
                batch_name = await submit_gemini_batch(
                    prepared_input,
                    prepared_mime_type,
                    requested_model,
                    api_key,
                    prompt,
                    display_name=f"alphatrade-product-image-{job_id}",
                )
                submitted_at = _utcnow()
                next_poll_at = _utcnow() + timedelta(
                    seconds=int(values["image_enhancement_batch_poll_interval_seconds"])
                )
                if claim:
                    if not await _reschedule_claimed_product_job(
                        db,
                        claim=claim,
                        available_at=next_poll_at,
                        provider_batch_name=batch_name,
                        provider_batch_submitted_at=submitted_at,
                    ):
                        return
                else:
                    job.provider_batch_name = batch_name
                    job.provider_batch_submitted_at = submitted_at
                    job.dispatch_status = DISPATCHED
                    job.model = requested_model
                    job.provider = provider_id_for_model(requested_model)
                    job.executed_model = requested_model
                    job.provider_model = None
                    job.model_verification_status = MODEL_VERIFICATION_PENDING
                    job.model_verified_at = None
                    job.status = JOB_PROVIDER_PENDING
                    job.available_at = next_poll_at
                    job.locked_until = None
                    enhancement.leased_until = None
                    await db.commit()
                log_event(
                    action="product.image.enhancement.batch_submitted",
                    status=202,
                    level="INFO",
                    message="Product image enhancement batch submitted",
                    component="image_enhancement",
                    job_id=str(job_id),
                    job_type="product_image_enhancement",
                    attempt=attempt,
                    product_image_id=product_image_id,
                    product_id=product_id,
                )
                return
        else:
            original, mime_type = await _download_original(source_url)
            source_sha256 = hashlib.sha256(original).hexdigest()
            if persisted_execution_spec and not source_content_hash_matches(spec, source_sha256):
                raise ImageEnhancementError("IMAGE_SOURCE_CHANGED")
            if claim:
                if not await _persist_claimed_product_source(
                    db, claim=claim, source_url=source_url, source_sha256=source_sha256
                ):
                    return
            else:
                enhancement.source_sha256 = source_sha256
            prepared_input, prepared_mime_type = await run_cpu_bound(
                _prepare_provider_input,
                original,
                input_max_dimension,
                requested_model,
            )
            next_slot = await reserve_image_provider_slot(db, requested_model)
            if next_slot is not None:
                if claim:
                    await _reschedule_claimed_product_job(
                        db, claim=claim, available_at=next_slot, attempts_delta=-1
                    )
                    return
                job.status = STATUS_QUEUED
                job.available_at = next_slot
                job.locked_until = None
                job.attempts = max(0, job.attempts - 1)
                enhancement.status = STATUS_QUEUED
                enhancement.attempts = job.attempts
                enhancement.leased_until = None
                await db.commit()
                return
            if claim:
                if not await _mark_product_dispatching(
                    db,
                    job_id=claim.job_id,
                    claim_token=claim.claim_token,
                    generation=claim.generation,
                ):
                    return
            else:
                # `reserve_image_provider_slot` may have opened a new
                # transaction. End it before the direct provider call too.
                job.dispatch_status = DISPATCHING
                job.provider_started_at = _utcnow()
                job.provider_completed_at = None
                await db.commit()
            clear_image_generation_evidence()
            generated = await _generate_image(
                prepared_input,
                prepared_mime_type,
                requested_model,
                api_key,
                prompt,
            )
            evidence = get_image_generation_evidence()
            if not claim:
                job.dispatch_status = DISPATCHED
                job.provider_completed_at = _utcnow()
            if not claim:
                try:
                    apply_model_provenance(
                        job,
                        requested_model=requested_model,
                        evidence=evidence,
                        verified_at=_utcnow(),
                    )
                except ModelProvenanceError as error:
                    raise ImageEnhancementError(error.code) from error
        optimized, width, height = await run_cpu_bound(
            _prepare_web_image,
            generated,
            output_size,
            output_quality,
        )
        if claim:
            reserved_key = f"products/optimized/{uuid.uuid4()}.webp"
            reserved_url = f"{settings.rustfs_public_url.rstrip('/')}/{reserved_key}"
            await enqueue_derived_asset_cleanup(db, reserved_url, status="reserved")
            await db.commit()
            optimized_url = await _upload_optimized(optimized, reserved_key)
        else:
            optimized_url = await _upload_optimized(optimized)
        uploaded_url = optimized_url
        if claim:
            finalized_source_sha256 = source_sha256 or source_sha256_fallback
            if finalized_source_sha256 is None:
                raise ImageEnhancementError("IMAGE_SOURCE_CHECKSUM_MISSING")
            finalized, previous_candidate_url = await _finalize_claimed_product_job(
                db,
                job_id=claim.job_id,
                claim_token=claim.claim_token,
                generation=claim.generation,
                source_url=source_url,
                source_sha256=finalized_source_sha256,
                uploaded_url=optimized_url,
                width=width,
                height=height,
                evidence=evidence or get_image_generation_evidence(),
                requested_model=requested_model,
            )
            if not finalized:
                await enqueue_derived_asset_cleanup(db, optimized_url)
                await db.commit()
                return
            return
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
        completed_at = _utcnow()
        job.provider_completed_at = completed_at
        record_job_terminal(job, completed_at)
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
    except asyncio.CancelledError:
        if uploaded_url and claim:
            try:
                await enqueue_derived_asset_cleanup(db, uploaded_url)
                await db.commit()
            except Exception:  # noqa: BLE001 - preserve cancellation semantics
                await db.rollback()
        elif uploaded_url:
            await delete_derived_asset(uploaded_url)
        raise
    except Exception as exc:  # noqa: BLE001 - provider/storage failures are isolated per job
        if uploaded_url and claim:
            await enqueue_derived_asset_cleanup(db, uploaded_url)
            await db.commit()
        elif uploaded_url:
            await delete_derived_asset(uploaded_url)
        if claim:
            safe_error = (
                str(exc)[:240]
                if isinstance(exc, ImageEnhancementError)
                else "IMAGE_ENHANCEMENT_FAILED"
            )
            await _persist_claimed_product_failure(
                db,
                claim=claim,
                error_code=safe_error,
                max_attempts=int(values["image_enhancement_max_attempts"]),
            )
            return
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
            enhancement = (
                await db.get(ProductImageEnhancement, enhancement_id)
                if enhancement_id is not None
                else None
            )
            attempts = job.attempts if job else 0
            max_attempts = int(values["image_enhancement_max_attempts"])
            safe_error = (
                str(exc)[:240]
                if isinstance(exc, ImageEnhancementError)
                else "IMAGE_ENHANCEMENT_FAILED"
            )
            if job and enhancement:
                job.locked_until = None
                enhancement.leased_until = None
                if source_sha256:
                    enhancement.source_sha256 = source_sha256
                job.last_error = safe_error
                if job.dispatch_status == DISPATCHING:
                    job.dispatch_status = (
                        DISPATCH_NOT_SENT
                        if safe_error in DISPATCH_CONFIRMED_NOT_SENT_CODES
                        else DISPATCH_UNCERTAIN
                    )
                enhancement.attempts = attempts
                enhancement.last_error = safe_error
                if safe_error == ModelProvenanceError.code:
                    job.model_verification_status = MODEL_VERIFICATION_MISMATCH
                    job.model_verified_at = None
                provider_batch_active = (
                    bool(job.provider_batch_name)
                    and safe_error
                    in {
                        "GEMINI_PROVIDER_UNAVAILABLE",
                        "GEMINI_RATE_LIMITED",
                    }
                    and not _batch_is_expired(
                        job, int(values["image_enhancement_batch_max_age_hours"])
                    )
                )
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
                    record_job_failure(job, _utcnow(), terminal=True)
                elif not provider_batch_active:
                    job.status = STATUS_QUEUED
                    backoff_seconds = retry_delay_seconds(attempts)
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


async def process_one_available_job(
    db: AsyncSession, *, worker_cycle_id: str | None = None, cycle_attempt: int | None = None
) -> bool:
    values = await get_values(db)
    if not values["image_enhancement_enabled"] or not values["image_enhancement_worker_enabled"]:
        return False
    scan_started = time.perf_counter()
    claim = await _claim_product_image_job(
        db,
        values=values,
        worker_id=worker_identity("product-image"),
    )
    if claim is None:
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
    if claim.terminal:
        return True
    log_event(
        action="product.image.job.claimed",
        status=200,
        level="DEBUG",
        status_code=200,
        message="Product image enhancement job claimed",
        component="image_enhancement",
        job_id=str(claim.job_id),
        job_type="product_image_enhancement",
        attempt=None,
        cycle_id=worker_cycle_id,
        queue_id=claim.job_id,
    )
    heartbeat = asyncio.create_task(_heartbeat_product_image_job(claim))
    try:
        # Pass the original claim explicitly. Reloading only by job ID could
        # let a late worker accidentally observe a newer claim after its lease
        # expires and then continue with the newer worker's token.
        await _process_job(db, claim.job_id, claim.claim_token, claim.generation)
    finally:
        heartbeat.cancel()
        await asyncio.gather(heartbeat, return_exceptions=True)
    return True


async def review_product_images(
    db: AsyncSession,
    product_id: int,
    image_ids: list[int],
    decision: str,
    reviewer_id: int,
    *,
    expected_generations: dict[int, int] | None = None,
    expected_job_ids: dict[int, int] | None = None,
) -> list[str]:
    """Atomically approve or reject pending candidates and return stale assets to clean up."""
    rows = (
        await db.execute(
            select(ProductImageEnhancement, ProductImage)
            .options(selectinload(ProductImageEnhancement.jobs))
            .join(ProductImage, ProductImage.id == ProductImageEnhancement.product_image_id)
            .where(
                ProductImage.product_id == product_id,
                ProductImage.id.in_(image_ids),
                ProductImage.deleted_at.is_(None),
            )
            .with_for_update()
        )
    ).all()
    enhancements = [enhancement for enhancement, _image in rows]
    if len(enhancements) != len(image_ids) or any(
        item.status != STATUS_PENDING_APPROVAL or not item.candidate_url for item in enhancements
    ):
        raise ImageEnhancementError("IMAGE_ENHANCEMENT_REVIEW_CONFLICT")

    selected_ids = set(image_ids)
    for supplied in (expected_generations, expected_job_ids):
        if supplied is not None and set(supplied) != selected_ids:
            raise ImageEnhancementError("IMAGE_ENHANCEMENT_REVIEW_CONFLICT")

    for enhancement in enhancements:
        image_id = int(enhancement.product_image_id)
        current_generation = max(1, int(enhancement.generation or 1))
        current_job = max(
            (
                job
                for job in (enhancement.jobs or [])
                if int(job.generation or 1) == current_generation
            ),
            key=lambda job: int(job.id or 0),
            default=None,
        )
        if expected_generations is not None and (
            current_job is None
            or expected_generations[image_id] != current_generation
            or current_job.status != JOB_DONE
        ):
            raise ImageEnhancementError("IMAGE_ENHANCEMENT_REVIEW_CONFLICT")
        if expected_job_ids is not None and (
            current_job is None
            or current_job.id != expected_job_ids[image_id]
            or current_job.status != JOB_DONE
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
            old_keys: list[str] = []
            for source in image.responsive_sources or []:
                if not isinstance(source, dict):
                    continue
                object_key = source.get("objectKey")
                if isinstance(object_key, str):
                    old_keys.append(object_key)
            valid_old_keys = [
                key
                for key in old_keys
                if key.startswith("products/variants/") and ".." not in key.split("/")
            ]
            if valid_old_keys:
                for key in valid_old_keys:
                    await enqueue_derived_asset_cleanup(
                        db,
                        f"{settings.rustfs_public_url.rstrip('/')}/{key}",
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
    for discarded_url in discarded_urls:
        await enqueue_derived_asset_cleanup(db, discarded_url)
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
                    processed = await process_one_available_job(
                        db, worker_cycle_id=cycle_id, cycle_attempt=attempt
                    )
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
