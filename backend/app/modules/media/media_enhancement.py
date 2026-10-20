"""Durable Gemini enhancement queue for centralized media assets."""

from __future__ import annotations

import asyncio
import hashlib
import json
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import and_, case, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from app.modules.media.models import MediaAsset, MediaAssetJob
from app.platform.concurrency import run_cpu_bound
from app.platform.database.database import async_session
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
)
from app.platform.settings.runtime_values import (
    get_runtime_values as get_values,
)
from app.platform.storage.image_processing import (
    NON_RETRYABLE_ERROR_CODES,
    ImageEnhancementError,
    _download_original,
    _generate_image,
    _prepare_web_image,
    _upload_optimized,
    append_image_failure_diagnostic,
    build_image_failure_diagnostic,
    clear_image_generation_evidence,
    delete_derived_asset,
    enqueue_derived_asset_cleanup,
    get_image_generation_evidence,
    image_failure_diagnostic_log_fields,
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
)
from app.platform.storage.image_provider_rate_limit import reserve_image_provider_slot
from app.platform.storage.image_provider_registry import (
    requires_committed_rate_limit,
    supports_batch_image,
)

MEDIA_JOB_LEASE_SECONDS = 120
MEDIA_JOB_HEARTBEAT_SECONDS = 30
JOB_PROVIDER_PENDING = "provider_pending"
JOB_SUPERSEDED = "superseded"
DISPATCH_NOT_SENT = "not_dispatched"
DISPATCHING = "dispatching"
DISPATCHED = "dispatched"
DISPATCH_UNCERTAIN = "uncertain"
DEFAULT_MEDIA_PROMPT = "Create a clean square product image while preserving the original."


def _log_media_claim_lost(
    *,
    operation: str,
    job_id: int,
    generation: int,
    media_asset_id: int | None = None,
) -> None:
    """Record a bounded claim-fence miss without logging media content."""
    log_event(
        action="media.asset.enhancement.claim_lost",
        status=409,
        level="WARN",
        status_code=409,
        outcome="failure",
        message="Media asset enhancement claim was no longer current",
        component="media_enhancement",
        job_id=str(job_id),
        generation=generation,
        operation=operation,
        media_asset_id=media_asset_id,
    )


@dataclass(frozen=True, slots=True)
class MediaAssetJobClaim:
    job_id: int
    claim_token: str
    generation: int
    execution_spec: dict[str, object]
    terminal: bool = False


def _execution_int(values: dict[str, object], key: str, default: int) -> int:
    value = values.get(key, default)
    return value if isinstance(value, int) and not isinstance(value, bool) else default


def _media_execution_spec(
    asset: MediaAsset, values: dict[str, object], model: str, generation: int
) -> dict[str, object]:
    prompt = str(values.get("image_enhancement_prompt") or DEFAULT_MEDIA_PROMPT)
    prompt_version = hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:16]
    return build_image_execution_spec(
        model=model,
        provider=provider_id_for_model(model),
        prompt=prompt,
        prompt_version=prompt_version,
        source_url=asset.public_url,
        source_sha256=asset.source_sha256,
        input_max_dimension=_execution_int(values, "image_enhancement_input_max_dimension", 1024),
        output_size=_execution_int(values, "image_enhancement_output_size", 1024),
        quality=_execution_int(values, "image_enhancement_quality", 88),
        batch_enabled=bool(
            values.get("image_enhancement_batch_enabled", False) and supports_batch_image(model)
        ),
        generation=generation,
    )


def _media_idempotency_key(spec: dict[str, object], asset_id: int) -> str:
    canonical = json.dumps({"assetId": asset_id, **spec}, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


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


async def _claim_media_job(
    db: AsyncSession,
    *,
    values: dict[str, object],
    worker_id: str,
) -> MediaAssetJobClaim | None:
    """Claim one Media Gallery job and end the transaction before I/O."""
    now = _utcnow()
    result = await db.execute(
        select(MediaAssetJob)
        .options(joinedload(MediaAssetJob.asset))
        .where(
            MediaAssetJob.available_at <= now,
            or_(
                MediaAssetJob.status.in_(("queued", JOB_PROVIDER_PENDING)),
                and_(
                    MediaAssetJob.status == "processing",
                    or_(MediaAssetJob.locked_until.is_(None), MediaAssetJob.locked_until < now),
                ),
            ),
        )
        .order_by(MediaAssetJob.available_at, MediaAssetJob.id)
        .limit(1)
        .with_for_update(of=MediaAssetJob, skip_locked=True)
    )
    job = result.scalar_one_or_none()
    if job is None:
        return None
    # Prefer the eagerly-loaded relationship and only fall back to an explicit
    # lookup when it is absent. This keeps the claim transaction bounded while
    # still allowing missing/deleted targets to be fenced safely.
    asset = job.asset
    if asset is None:
        asset = await db.get(MediaAsset, job.media_asset_id)
        if asset is not None:
            job.asset = asset
    if asset is None or asset.status != "active":
        # A deleted/missing target is a superseded attempt, never a successful
        # enhancement. Preserve the queue history while preventing any late
        # provider result from being treated as usable output.
        job.status = JOB_SUPERSEDED
        job.claim_token = None
        job.claimed_by = None
        job.claimed_at = None
        job.heartbeat_at = None
        job.locked_until = None
        record_job_terminal(job, now)
        await db.commit()
        return MediaAssetJobClaim(
            int(job.id), "", max(1, int(job.generation or 1)), {}, terminal=True
        )

    if job.status == "processing" and job.dispatch_status in {DISPATCHING, DISPATCH_UNCERTAIN}:
        job.status = "failed"
        job.last_error = "IMAGE_DISPATCH_UNCERTAIN"
        job.claim_token = None
        job.claimed_by = None
        job.claimed_at = None
        job.heartbeat_at = None
        job.locked_until = None
        asset.enhancement_status = "failed"
        asset.enhancement_error = "IMAGE_DISPATCH_UNCERTAIN"
        record_job_failure(job, now, terminal=True)
        await db.commit()
        return MediaAssetJobClaim(
            int(job.id), "", max(1, int(job.generation or asset.generation or 1)), {}, terminal=True
        )

    generation = max(1, int(job.generation or asset.generation or 1))
    spec = job.execution_spec
    if spec is None:
        requested_model = (job.model or str(values.get("image_enhancement_model") or "")).strip()
        if not requested_model:
            job.status = "failed"
            job.last_error = "IMAGE_MODEL_PROVENANCE_UNAVAILABLE"
            job.claim_token = None
            job.claimed_by = None
            job.claimed_at = None
            job.heartbeat_at = None
            job.locked_until = None
            asset.enhancement_status = "failed"
            record_job_failure(job, now, terminal=True)
            await db.commit()
            return MediaAssetJobClaim(int(job.id), "", generation, {}, terminal=True)
        spec = _media_execution_spec(asset, values, requested_model, generation)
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
        job.status = "failed"
        job.last_error = "IMAGE_EXECUTION_SPEC_INVALID"
        job.claim_token = None
        job.claimed_by = None
        job.claimed_at = None
        job.heartbeat_at = None
        job.locked_until = None
        asset.enhancement_status = "failed"
        record_job_failure(job, now, terminal=True)
        await db.commit()
        return MediaAssetJobClaim(int(job.id), "", generation, {}, terminal=True)
    spec_generation = _execution_int(spec, "generation", generation)
    if spec_generation != generation or generation != int(asset.generation or 1):
        job.status = JOB_SUPERSEDED
        job.claim_token = None
        job.claimed_by = None
        job.claimed_at = None
        job.heartbeat_at = None
        job.locked_until = None
        record_job_terminal(job, now)
        await db.commit()
        return MediaAssetJobClaim(int(job.id), "", generation, {}, terminal=True)

    token = new_claim_token()
    job.status = "processing"
    job.claim_token = token
    job.claimed_by = worker_id
    job.claimed_at = now
    job.heartbeat_at = now
    job.locked_until = now + timedelta(seconds=MEDIA_JOB_LEASE_SECONDS)
    if not job.provider_batch_name:
        job.attempts += 1
    asset.enhancement_status = "processing"
    await db.commit()
    return MediaAssetJobClaim(int(job.id), token, generation, spec)


async def _heartbeat_media_job(claim: MediaAssetJobClaim) -> None:
    while True:
        await asyncio.sleep(MEDIA_JOB_HEARTBEAT_SECONDS)
        now = _utcnow()
        async with async_session() as heartbeat_db:
            result = await heartbeat_db.execute(
                update(MediaAssetJob)
                .where(
                    MediaAssetJob.id == claim.job_id,
                    MediaAssetJob.claim_token == claim.claim_token,
                    MediaAssetJob.generation == claim.generation,
                    MediaAssetJob.status == "processing",
                )
                .values(
                    heartbeat_at=now,
                    locked_until=now + timedelta(seconds=MEDIA_JOB_LEASE_SECONDS),
                )
            )
            await heartbeat_db.commit()
            if getattr(result, "rowcount", 0) != 1:
                _log_media_claim_lost(
                    operation="heartbeat",
                    job_id=claim.job_id,
                    generation=claim.generation,
                )
                return


async def enqueue_media_asset(
    db: AsyncSession,
    asset: MediaAsset,
    *,
    model: str | None = None,
    requested_by: int | None = None,
    execution_values: dict[str, object] | None = None,
) -> int | None:
    """Create one durable attempt using a snapshot of the selected settings.

    The Media Gallery used to enforce one physical row per asset.  That made
    retries overwrite the only evidence of a failed attempt.  New requests
    retain terminal history and create a new generation; the small legacy
    branch keeps pre-045 unit fixtures and old rows usable during rollout.
    """
    hardened = execution_values is not None or model is not None
    if hardened:
        values = execution_values or {}
        selected_model = str(
            model or values.get("image_enhancement_model") or settings.gemini_model
        ).strip()
        if not selected_model:
            raise ImageEnhancementError("IMAGE_MODEL_PROVENANCE_UNAVAILABLE")
    else:
        selected_model = model
    if not selected_model:
        selected_model = str(settings.gemini_model).strip()

    active_statuses = ("queued", "processing", JOB_PROVIDER_PENDING)
    if hardened:
        # The route normally locks the asset before calling this function, but
        # queue creation is also used by maintenance/replay callers. Lock the
        # source row here as the concurrency boundary so two callers cannot
        # both observe no active job and submit two paid provider requests.
        locked_asset = (
            await db.execute(select(MediaAsset).where(MediaAsset.id == asset.id).with_for_update())
        ).scalar_one_or_none()
        if locked_asset is None:
            return None
        asset = locked_asset
    job = (
        await db.execute(
            select(MediaAssetJob)
            .where(MediaAssetJob.media_asset_id == asset.id)
            .order_by(
                case((MediaAssetJob.status.in_(active_statuses), 0), else_=1),
                MediaAssetJob.id.desc(),
            )
            .limit(1)
            .with_for_update()
        )
    ).scalar_one_or_none()

    # An interrupted request may have reached the provider even when no
    # response was persisted. Never create a replay from that evidence: doing
    # so could submit a second paid generation for the same source. Operators
    # must resolve uncertain dispatches explicitly from the audit trail.
    if job is not None and job.dispatch_status == DISPATCH_UNCERTAIN:
        raise ImageEnhancementError("IMAGE_DISPATCH_UNCERTAIN")

    if not hardened:
        # Compatibility path for rows created before migration 045 and the
        # immutable execution values below. Never reset an active row here:
        # doing so could release another worker's claim or discard an accepted
        # provider batch. Once migration 045 is present, a retry gets a new
        # history row even when this legacy call shape is used.
        if job is not None and job.status in active_statuses:
            return int(job.id) if job.id is not None else None
        generation = max(1, int(asset.generation or 1))
        if job is not None:
            generation += 1
        replacement = MediaAssetJob(
            media_asset_id=asset.id,
            status="queued",
            available_at=_utcnow(),
            generation=generation,
            replay_of_job_id=job.id if job is not None else None,
            requested_by=requested_by,
        )
        db.add(replacement)
        asset.generation = generation
        asset.enhancement_status = "queued"
        asset.enhancement_error = None
        await db.flush()
        return int(replacement.id) if replacement.id is not None else None

    now = _utcnow()
    active_job = (
        job if job and job.status in {"queued", "processing", JOB_PROVIDER_PENDING} else None
    )
    if active_job is not None:
        return int(active_job.id) if active_job.id is not None else None

    previous_generation = max(1, int(asset.generation or 1))
    has_prior_attempt = bool(
        job
        or asset.candidate_url
        or asset.approved_url
        or asset.enhanced_url
        or asset.enhancement_status == "failed"
    )
    generation = previous_generation + 1 if has_prior_attempt else previous_generation
    asset.generation = generation
    values = {
        "image_enhancement_prompt": DEFAULT_MEDIA_PROMPT,
        "image_enhancement_input_max_dimension": 1024,
        "image_enhancement_output_size": 1024,
        "image_enhancement_quality": 88,
        "image_enhancement_batch_enabled": False,
        **(execution_values or {}),
    }
    spec = _media_execution_spec(asset, values, selected_model, generation)
    job = MediaAssetJob(
        media_asset_id=asset.id,
        idempotency_key=_media_idempotency_key(spec, int(asset.id)),
        model=selected_model,
        provider=provider_id_for_model(selected_model),
        model_verification_status=MODEL_VERIFICATION_PENDING,
        status="queued",
        available_at=now,
        generation=generation,
        execution_spec=spec,
        execution_spec_hash=execution_spec_hash(spec),
        dispatch_status=DISPATCH_NOT_SENT,
        replay_of_job_id=job.id if job is not None else None,
        requested_by=requested_by,
    )
    db.add(job)
    asset.enhancement_status = "queued"
    asset.enhancement_error = None
    await db.flush()
    return int(job.id) if job.id is not None else None


async def _load_claimed_media_job(
    db: AsyncSession,
    *,
    job_id: int,
    claim_token: str,
    generation: int,
) -> MediaAssetJob | None:
    """Load a claimed row in a short transaction and fence its ownership."""
    await db.rollback()
    result = await db.execute(
        select(MediaAssetJob)
        .options(joinedload(MediaAssetJob.asset))
        .where(
            MediaAssetJob.id == job_id,
            MediaAssetJob.claim_token == claim_token,
            MediaAssetJob.generation == generation,
            MediaAssetJob.status == "processing",
        )
        .with_for_update(of=MediaAssetJob)
    )
    return result.scalar_one_or_none()


async def _mark_media_dispatching(
    db: AsyncSession,
    *,
    job_id: int,
    claim_token: str,
    generation: int,
) -> bool:
    current = await _load_claimed_media_job(
        db, job_id=job_id, claim_token=claim_token, generation=generation
    )
    if current is None:
        _log_media_claim_lost(operation="dispatching", job_id=job_id, generation=generation)
        return False
    current.dispatch_status = DISPATCHING
    current.provider_started_at = _utcnow()
    current.provider_completed_at = None
    await db.commit()
    return True


async def _persist_claimed_media_source(
    db: AsyncSession,
    *,
    claim: MediaAssetJobClaim,
    source_url: str,
    source_sha256: str,
) -> bool:
    """Persist the fetched source checksum before submitting a batch job."""
    current = await _load_claimed_media_job(
        db, job_id=claim.job_id, claim_token=claim.claim_token, generation=claim.generation
    )
    if current is None:
        _log_media_claim_lost(
            operation="source_checksum", job_id=claim.job_id, generation=claim.generation
        )
        return False
    if (
        current.asset is None
        or current.asset.status != "active"
        or current.asset.public_url != source_url
    ):
        return False
    bound_spec = bind_source_content_hash(current.execution_spec or {}, source_sha256)
    if bound_spec is None:
        current.status = "failed"
        current.last_error = "IMAGE_SOURCE_CHANGED"
        current.claim_token = None
        current.claimed_by = None
        current.claimed_at = None
        current.heartbeat_at = None
        current.locked_until = None
        current.asset.enhancement_status = "failed"
        current.asset.enhancement_error = current.last_error
        record_job_failure(current, _utcnow(), terminal=True)
        await db.commit()
        return False
    current.execution_spec = bound_spec
    current.execution_spec_hash = execution_spec_hash(bound_spec)
    current.asset.source_sha256 = source_sha256
    await db.commit()
    return True


async def _reschedule_claimed_media_job(
    db: AsyncSession,
    *,
    claim: MediaAssetJobClaim,
    available_at: datetime,
    provider_batch_name: str | None = None,
    provider_batch_submitted_at: datetime | None = None,
    attempts_delta: int = 0,
) -> bool:
    current = await _load_claimed_media_job(
        db, job_id=claim.job_id, claim_token=claim.claim_token, generation=claim.generation
    )
    if current is None:
        _log_media_claim_lost(
            operation="reschedule", job_id=claim.job_id, generation=claim.generation
        )
        return False
    if attempts_delta:
        current.attempts = max(0, int(current.attempts or 0) + attempts_delta)
    current.status = (
        JOB_PROVIDER_PENDING if provider_batch_name or current.provider_batch_name else "queued"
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
    if current.asset is not None:
        current.asset.enhancement_status = (
            "processing" if current.status == JOB_PROVIDER_PENDING else "queued"
        )
    await db.commit()
    return True


async def _finalize_claimed_media_job(
    db: AsyncSession,
    *,
    claim: MediaAssetJobClaim,
    source_url: str,
    source_sha256: str,
    uploaded_url: str,
    evidence: ImageGenerationEvidence | None,
    requested_model: str,
) -> tuple[bool, str | None]:
    """Publish only a result owned by the current claim and asset generation."""
    current = await _load_claimed_media_job(
        db, job_id=claim.job_id, claim_token=claim.claim_token, generation=claim.generation
    )
    if current is None:
        _log_media_claim_lost(
            operation="finalize", job_id=claim.job_id, generation=claim.generation
        )
        return False, None
    if current.asset is None or current.asset.status != "active":
        current.status = JOB_SUPERSEDED
        current.claim_token = None
        current.claimed_by = None
        current.claimed_at = None
        current.heartbeat_at = None
        current.locked_until = None
        record_job_terminal(current, _utcnow())
        await db.commit()
        return False, None
    asset = current.asset
    if asset.public_url != source_url or int(asset.generation or 1) != claim.generation:
        current.status = JOB_SUPERSEDED
        current.claim_token = None
        current.claimed_by = None
        current.claimed_at = None
        current.heartbeat_at = None
        current.locked_until = None
        record_job_terminal(current, _utcnow())
        await db.commit()
        return False, None

    if not source_sha256 or not source_content_hash_matches(
        current.execution_spec or {}, source_sha256
    ):
        current.status = "failed"
        current.last_error = (
            "IMAGE_SOURCE_CHANGED" if source_sha256 else "IMAGE_SOURCE_CHECKSUM_MISSING"
        )
        current.claim_token = None
        current.claimed_by = None
        current.claimed_at = None
        current.heartbeat_at = None
        current.locked_until = None
        asset.enhancement_status = "failed"
        asset.enhancement_error = current.last_error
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
            current.status = "failed"
            current.last_error = error.code
            current.model_verification_status = MODEL_VERIFICATION_MISMATCH
            current.claim_token = None
            current.claimed_by = None
            current.claimed_at = None
            current.heartbeat_at = None
            current.locked_until = None
            asset.enhancement_status = "failed"
            asset.enhancement_error = error.code
            record_job_failure(current, _utcnow(), terminal=True)
            await db.commit()
            return False, None

    previous_candidate = asset.candidate_url
    if not previous_candidate and asset.enhancement_status == "ready":
        previous_candidate = asset.enhanced_url
    asset.source_sha256 = source_sha256
    asset.candidate_url = uploaded_url
    # Compatibility projection; approval moves this value to approved_url.
    # Keep the legacy projection on the currently approved derivative. A new
    # candidate must not become buyer-visible merely because it was generated.
    asset.enhanced_url = asset.approved_url or uploaded_url
    asset.enhancement_status = "ready"
    asset.enhancement_error = None
    current.status = "completed"
    current.dispatch_status = DISPATCHED
    completed_at = _utcnow()
    current.provider_completed_at = completed_at
    record_job_terminal(current, completed_at)
    current.claim_token = None
    current.claimed_by = None
    current.claimed_at = None
    current.heartbeat_at = None
    current.locked_until = None
    current.last_error = None
    if previous_candidate and previous_candidate != uploaded_url:
        await enqueue_derived_asset_cleanup(db, previous_candidate)
    await mark_derived_asset_attached(db, uploaded_url)
    await publish_image_enhancement_ready(
        db,
        requested_by=current.requested_by,
        entity_type="media_asset",
        entity_id=asset.id,
        original_url=asset.public_url,
        enhanced_url=uploaded_url,
        label=asset.title or asset.filename,
    )
    await db.commit()
    return True, previous_candidate


async def _persist_claimed_media_failure(
    db: AsyncSession,
    *,
    claim: MediaAssetJobClaim,
    error_code: str,
    max_attempts: int,
    diagnostic: dict[str, object] | None = None,
) -> bool:
    current = await _load_claimed_media_job(
        db, job_id=claim.job_id, claim_token=claim.claim_token, generation=claim.generation
    )
    if current is None:
        _log_media_claim_lost(operation="failure", job_id=claim.job_id, generation=claim.generation)
        return False
    asset = current.asset
    if asset is None or asset.status != "active":
        current.status = JOB_SUPERSEDED
        current.claim_token = None
        current.claimed_by = None
        current.claimed_at = None
        current.heartbeat_at = None
        current.locked_until = None
        record_job_terminal(current, _utcnow())
        await db.commit()
        return True
    current.last_error = error_code
    if diagnostic is not None:
        current.diagnostics = append_image_failure_diagnostic(current.diagnostics, diagnostic)
    if current.dispatch_status == DISPATCHING:
        current.dispatch_status = (
            DISPATCH_NOT_SENT
            if error_code in DISPATCH_CONFIRMED_NOT_SENT_CODES
            else DISPATCH_UNCERTAIN
        )
    if error_code == "GEMINI_BATCH_FAILED":
        current.provider_batch_name = None
        current.provider_batch_submitted_at = None
        current.dispatch_status = DISPATCH_NOT_SENT
    current.claim_token = None
    current.claimed_by = None
    current.claimed_at = None
    current.heartbeat_at = None
    current.locked_until = None
    attempts = int(current.attempts or 0)
    submitted_at = current.provider_batch_submitted_at
    if submitted_at is not None and submitted_at.tzinfo is None:
        submitted_at = submitted_at.replace(tzinfo=timezone.utc)
    provider_batch_active = (
        bool(current.provider_batch_name)
        and error_code in {"GEMINI_PROVIDER_UNAVAILABLE", "GEMINI_RATE_LIMITED"}
        and (submitted_at is None or submitted_at + timedelta(hours=24) > _utcnow())
    )
    if provider_batch_active:
        current.status = JOB_PROVIDER_PENDING
        current.available_at = _utcnow() + timedelta(seconds=30)
        if asset is not None:
            asset.enhancement_status = "processing"
    elif (
        current.dispatch_status == DISPATCH_UNCERTAIN
        or attempts >= max_attempts
        or error_code in NON_RETRYABLE_ERROR_CODES
    ):
        current.status = "failed"
        if asset is not None:
            asset.enhancement_status = "failed"
    else:
        current.status = "queued"
        current.available_at = _utcnow() + timedelta(seconds=retry_delay_seconds(attempts))
        if asset is not None:
            asset.enhancement_status = "queued"
    if asset is not None:
        asset.enhancement_error = error_code
    if current.status == JOB_SUPERSEDED:
        record_job_terminal(current, _utcnow())
    elif current.status == "failed":
        record_job_failure(current, _utcnow(), terminal=True)
    await db.commit()
    return True


async def _process_media_job_hardened(
    db: AsyncSession,
    *,
    claim: MediaAssetJobClaim,
) -> None:
    started = time.perf_counter()
    values = await get_values(db)
    job = await _load_claimed_media_job(
        db, job_id=claim.job_id, claim_token=claim.claim_token, generation=claim.generation
    )
    if job is None or job.asset is None:
        return
    asset = job.asset
    if asset.status != "active":
        job.status = JOB_SUPERSEDED
        job.claim_token = None
        job.claimed_by = None
        job.claimed_at = None
        job.heartbeat_at = None
        job.locked_until = None
        record_job_terminal(job, _utcnow())
        await db.commit()
        return
    asset_id = int(asset.id)
    asset_public_url = asset.public_url
    asset_source_sha256 = asset.source_sha256
    provider_batch_name = job.provider_batch_name
    provider_batch_submitted_at = job.provider_batch_submitted_at
    job_provider = job.provider
    job_executed_model = job.executed_model
    spec = claim.execution_spec
    uploaded_url: str | None = None
    source_sha256: str | None = None
    try:
        if not execution_spec_matches_provider(
            spec,
            persisted_model=job.model,
            persisted_provider=job.provider,
        ) or job.execution_spec_hash != execution_spec_hash(spec):
            raise ImageEnhancementError("IMAGE_EXECUTION_SPEC_INVALID")
        requested_model = str(spec["model"]).strip()
        source_url = str(spec["sourceUrl"])
        if asset_public_url != source_url:
            raise ImageEnhancementError("IMAGE_SOURCE_CHANGED")
        api_key = await _get_provider_api_key(db, requested_model)
        prompt = str(spec["prompt"])
        batch_enabled = bool(spec["batchEnabled"] and supports_batch_image(requested_model))
        input_max_dimension = _execution_int(spec, "inputMaxDimension", 1024)
        output_size = _execution_int(spec, "outputSize", 1024)
        output_quality = _execution_int(spec, "quality", 88)
        generated: bytes | None = None
        evidence: ImageGenerationEvidence | None = None

        # Configuration reads above may have opened a transaction. End it
        # before any provider, object-store, download, or CPU work; all later
        # state changes are performed through short fenced transactions.
        await db.commit()

        if batch_enabled and supports_batch_image(requested_model):
            if provider_batch_name:
                submitted_at = provider_batch_submitted_at
                if submitted_at is not None and submitted_at.tzinfo is None:
                    submitted_at = submitted_at.replace(tzinfo=timezone.utc)
                if (
                    submitted_at
                    and submitted_at
                    + timedelta(hours=int(values["image_enhancement_batch_max_age_hours"]))
                    <= _utcnow()
                ):
                    raise ImageEnhancementError("GEMINI_BATCH_FAILED")
                poll = await poll_gemini_batch(provider_batch_name, api_key)
                if poll.pending:
                    await _reschedule_claimed_media_job(
                        db,
                        claim=claim,
                        available_at=_utcnow()
                        + timedelta(
                            seconds=int(values["image_enhancement_batch_poll_interval_seconds"])
                        ),
                    )
                    return
                generated = poll.image
                evidence = ImageGenerationEvidence(
                    provider=job_provider or provider_id_for_model(requested_model) or "unknown",
                    executed_model=job_executed_model or requested_model,
                    provider_model=getattr(poll, "provider_model", None),
                )
                if generated is None:
                    raise ImageEnhancementError("MODEL_RETURNED_NO_IMAGE")
            else:
                original, _mime_type = await _download_original(asset_public_url)
                source_sha256 = hashlib.sha256(original).hexdigest()
                if not source_content_hash_matches(spec, source_sha256):
                    raise ImageEnhancementError("IMAGE_SOURCE_CHANGED")
                if not await _persist_claimed_media_source(
                    db, claim=claim, source_url=asset_public_url, source_sha256=source_sha256
                ):
                    return
                prepared_input, prepared_mime_type = await run_cpu_bound(
                    _prepare_provider_input, original, input_max_dimension, requested_model
                )
                if not await _mark_media_dispatching(
                    db,
                    job_id=claim.job_id,
                    claim_token=claim.claim_token,
                    generation=claim.generation,
                ):
                    return
                batch_name = await submit_gemini_batch(
                    prepared_input,
                    prepared_mime_type,
                    requested_model,
                    api_key,
                    prompt,
                    display_name=f"alphatrade-media-asset-{claim.job_id}",
                )
                await _reschedule_claimed_media_job(
                    db,
                    claim=claim,
                    available_at=_utcnow()
                    + timedelta(
                        seconds=int(values["image_enhancement_batch_poll_interval_seconds"])
                    ),
                    provider_batch_name=batch_name,
                    provider_batch_submitted_at=_utcnow(),
                )
                return
        else:
            original, _mime_type = await _download_original(asset_public_url)
            source_sha256 = hashlib.sha256(original).hexdigest()
            if not source_content_hash_matches(spec, source_sha256):
                raise ImageEnhancementError("IMAGE_SOURCE_CHANGED")
            if not await _persist_claimed_media_source(
                db, claim=claim, source_url=asset_public_url, source_sha256=source_sha256
            ):
                return
            prepared_input, prepared_mime_type = await run_cpu_bound(
                _prepare_provider_input, original, input_max_dimension, requested_model
            )
            next_slot = await reserve_image_provider_slot(db, requested_model)
            if next_slot is not None:
                await _reschedule_claimed_media_job(
                    db, claim=claim, available_at=next_slot, attempts_delta=-1
                )
                return
            if requires_committed_rate_limit(requested_model):
                await db.commit()
            if not await _mark_media_dispatching(
                db, job_id=claim.job_id, claim_token=claim.claim_token, generation=claim.generation
            ):
                return
            clear_image_generation_evidence()
            generated = await _generate_image(
                prepared_input, prepared_mime_type, requested_model, api_key, prompt
            )
            evidence = get_image_generation_evidence()

        prepared_webp, _width, _height = await run_cpu_bound(
            _prepare_web_image, generated, output_size, output_quality
        )
        reserved_key = f"media/optimized/{uuid.uuid4()}.webp"
        reserved_url = f"{settings.rustfs_public_url.rstrip('/')}/{reserved_key}"
        await enqueue_derived_asset_cleanup(db, reserved_url, status="reserved")
        await db.commit()
        uploaded_url = await _upload_optimized(
            prepared_webp,
            "media/optimized",
            object_key=reserved_key,
        )
        finalized_source_sha256 = source_sha256 or asset_source_sha256
        if finalized_source_sha256 is None:
            raise ImageEnhancementError("IMAGE_SOURCE_CHECKSUM_MISSING")
        finalized, previous_candidate = await _finalize_claimed_media_job(
            db,
            claim=claim,
            source_url=source_url,
            source_sha256=finalized_source_sha256,
            uploaded_url=uploaded_url,
            evidence=evidence,
            requested_model=requested_model,
        )
        if not finalized:
            await enqueue_derived_asset_cleanup(db, uploaded_url)
            await db.commit()
            return
        log_event(
            action="media.asset.enhancement.completed",
            status=200,
            level="INFO",
            status_code=200,
            message="Media asset enhancement completed",
            component="media_enhancement",
            job_id=str(claim.job_id),
            job_type="media_asset_enhancement",
            media_asset_id=asset_id,
            duration_ms=round((time.perf_counter() - started) * 1000, 2),
        )
    except asyncio.CancelledError:
        if uploaded_url:
            try:
                await enqueue_derived_asset_cleanup(db, uploaded_url)
                await db.commit()
            except Exception:  # noqa: BLE001 - preserve cancellation semantics
                await db.rollback()
        raise
    except Exception as error:  # noqa: BLE001 - isolate one media job
        if uploaded_url:
            if claim:
                await enqueue_derived_asset_cleanup(db, uploaded_url)
                await db.commit()
            else:
                await delete_derived_asset(uploaded_url)
        safe_error = (
            error.code[:240]
            if isinstance(error, ImageEnhancementError)
            else "MEDIA_ENHANCEMENT_FAILED"
        )
        diagnostic = build_image_failure_diagnostic(
            error,
            error_code=safe_error,
            attempt=max(1, int(job.attempts)),
            attempt_duration_ms=(time.perf_counter() - started) * 1000,
        )
        await _persist_claimed_media_failure(
            db,
            claim=claim,
            error_code=safe_error,
            max_attempts=int(values["image_enhancement_max_attempts"]),
            diagnostic=diagnostic,
        )
        log_event(
            action="media.asset.enhancement.failed",
            status=500,
            level="WARN",
            status_code=500,
            message="Media asset enhancement failed",
            component="media_enhancement",
            job_id=str(claim.job_id),
            job_type="media_asset_enhancement",
            media_asset_id=asset_id,
            error_code=safe_error,
            attempt=max(1, int(job.attempts)),
            **image_failure_diagnostic_log_fields(diagnostic),
        )


async def _process_media_job_legacy(db: AsyncSession, job_id: int) -> None:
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
    if asset.status != "active":
        job.status = JOB_SUPERSEDED
        job.claim_token = None
        job.claimed_by = None
        job.claimed_at = None
        job.heartbeat_at = None
        job.locked_until = None
        record_job_terminal(job, _utcnow())
        await db.commit()
        return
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
        # The compatibility path must obey the same transaction boundary as
        # claimed jobs: persist the resolved model before any source/provider
        # I/O and close the session transaction first.
        await db.commit()
        if values["image_enhancement_batch_enabled"] and supports_batch_image(requested_model):
            if job.provider_batch_name:
                submitted_at = job.provider_batch_submitted_at
                if submitted_at is not None and submitted_at.tzinfo is None:
                    submitted_at = submitted_at.replace(tzinfo=timezone.utc)
                if (
                    submitted_at is not None
                    and submitted_at
                    + timedelta(hours=int(values["image_enhancement_batch_max_age_hours"]))
                    <= _utcnow()
                ):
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
                            provider=job.provider
                            or provider_id_for_model(requested_model)
                            or "unknown",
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
                job.dispatch_status = DISPATCHING
                job.provider_started_at = _utcnow()
                job.provider_completed_at = None
                await db.commit()
                job.provider_batch_name = await submit_gemini_batch(
                    prepared_input,
                    prepared_mime_type,
                    requested_model,
                    api_key,
                    str(values["image_enhancement_prompt"]),
                    display_name=f"alphatrade-media-asset-{job.id}",
                )
                job.provider_batch_submitted_at = _utcnow()
                job.dispatch_status = DISPATCHED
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
                str(values["image_enhancement_prompt"]),
            )
            job.dispatch_status = DISPATCHED
            job.provider_completed_at = _utcnow()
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
        completed_at = _utcnow()
        job.provider_completed_at = completed_at
        record_job_terminal(job, completed_at)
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
        safe_error = (
            error.code[:240]
            if isinstance(error, ImageEnhancementError)
            else "MEDIA_ENHANCEMENT_FAILED"
        )
        diagnostic = build_image_failure_diagnostic(
            error,
            error_code=safe_error,
            attempt=max(1, int(job.attempts)),
            attempt_duration_ms=(time.perf_counter() - started) * 1000,
        )
        max_attempts = int(values["image_enhancement_max_attempts"])
        job.locked_until = None
        job.last_error = safe_error
        job.diagnostics = append_image_failure_diagnostic(job.diagnostics, diagnostic)
        if job.dispatch_status == DISPATCHING:
            job.dispatch_status = (
                DISPATCH_NOT_SENT
                if safe_error in DISPATCH_CONFIRMED_NOT_SENT_CODES
                else DISPATCH_UNCERTAIN
            )
        if safe_error == ModelProvenanceError.code:
            job.model_verification_status = MODEL_VERIFICATION_MISMATCH
            job.model_verified_at = None
        submitted_at = job.provider_batch_submitted_at
        if submitted_at is not None and submitted_at.tzinfo is None:
            submitted_at = submitted_at.replace(tzinfo=timezone.utc)
        provider_batch_active = (
            bool(job.provider_batch_name)
            and safe_error
            in {
                "GEMINI_PROVIDER_UNAVAILABLE",
                "GEMINI_RATE_LIMITED",
            }
            and (
                submitted_at is None
                or submitted_at
                + timedelta(hours=int(values["image_enhancement_batch_max_age_hours"]))
                > _utcnow()
            )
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
            record_job_failure(job, _utcnow(), terminal=True)
        elif not provider_batch_active:
            job.status = "queued"
            job.available_at = _utcnow() + timedelta(
                seconds=min(300, 15 * (2 ** max(0, job.attempts - 1)))
            )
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
            attempt=max(1, int(job.attempts)),
            **image_failure_diagnostic_log_fields(diagnostic),
        )


async def _process_media_job(
    db: AsyncSession,
    job_id: int,
) -> None:
    """Process a legacy job that predates immutable execution contracts.

    New jobs must enter through ``_process_media_job_hardened`` with the exact
    immutable claim returned by ``_claim_media_job``. Keeping this wrapper
    legacy-only makes an execution-spec-dropping reconstruction impossible.
    """
    await _process_media_job_legacy(db, job_id)


async def process_one_available_media_job() -> bool:
    async with async_session() as db:
        values = await get_values(db)
        if not values["image_enhancement_enabled"]:
            return False
        claim = await _claim_media_job(
            db,
            values=values,
            worker_id=worker_identity("media-asset"),
        )
        if claim is None:
            return False
        if claim.terminal:
            return True
        heartbeat = asyncio.create_task(_heartbeat_media_job(claim))
        try:
            await _process_media_job_hardened(db, claim=claim)
        finally:
            heartbeat.cancel()
            await asyncio.gather(heartbeat, return_exceptions=True)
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
