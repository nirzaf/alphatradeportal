"""Focused safety-path coverage for the durable image queues.

The production queue code intentionally has more failure branches than the
happy-path worker tests need.  These tests exercise those branches with small
in-memory ORM objects so the lease, provenance, and cleanup invariants remain
covered without contacting a provider or object storage.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from app.modules.catalog import image_enhancement as product_queue
from app.modules.catalog.models import ProductImage, ProductImageEnhancement, ProductImageJob
from app.modules.media import media_enhancement as media_queue
from app.modules.media.models import MediaAsset, MediaAssetJob
from app.platform.observability import worker_heartbeat
from app.platform.queueing import build_image_execution_spec, execution_spec_hash
from app.platform.storage.image_processing import ImageEnhancementError
from app.platform.storage.image_provenance import ImageGenerationEvidence

from .conftest import FakeResult, FakeSession


class WorkerSession(FakeSession):
    def __init__(self, results=None, objects=None, *, dialect="sqlite"):
        super().__init__(results or [])
        self.objects = objects or {}
        self.commits = 0
        self.rollbacks = 0
        self.bind = SimpleNamespace(dialect=SimpleNamespace(name=dialect))

    def get_bind(self):
        return self.bind

    async def get(self, model, object_id):
        return self.objects.get((model, object_id))

    async def commit(self):
        self.commits += 1

    async def rollback(self):
        self.rollbacks += 1


class AsyncSessionContext:
    def __init__(self, session):
        self.session = session

    async def __aenter__(self):
        return self.session

    async def __aexit__(self, *_args):
        return False


def product_values(**overrides):
    values = {
        "image_enhancement_enabled": True,
        "image_enhancement_worker_enabled": True,
        "image_enhancement_model": "gemini-3.1-flash-lite-image",
        "image_enhancement_prompt": "Keep the product unchanged on a white background",
        "image_enhancement_batch_enabled": False,
        "image_enhancement_batch_poll_interval_seconds": 30,
        "image_enhancement_batch_max_age_hours": 26,
        "image_enhancement_input_max_dimension": 1024,
        "image_enhancement_output_size": 1024,
        "image_enhancement_quality": 88,
        "image_enhancement_max_attempts": 3,
    }
    values.update(overrides)
    return values


def media_values(**overrides):
    values = product_values()
    values.pop("image_enhancement_enabled", None)
    values.pop("image_enhancement_worker_enabled", None)
    values.update(overrides)
    return values


async def resolved(value):
    return value


def product_job(*, status="queued", generation=1, spec=None, enhancement=None):
    image = ProductImage(
        id=11,
        product_id=7,
        url="https://cdn.test/source.jpg",
        position=0,
    )
    enhancement = enhancement or ProductImageEnhancement(
        id=12,
        product_image_id=image.id,
        generation=generation,
        status="queued",
        model="gemini-3.1-flash-lite-image",
        prompt_version="prompt-v1",
    )
    image.enhancement = enhancement
    enhancement.product_image = image
    job = ProductImageJob(
        id=13,
        enhancement_id=enhancement.id,
        idempotency_key="product-job-key",
        status=status,
        generation=generation,
        model="gemini-3.1-flash-lite-image",
        provider="google-gemini",
        attempts=1,
    )
    job.enhancement = enhancement
    if spec is not None:
        job.execution_spec = spec
        job.execution_spec_hash = execution_spec_hash(spec)
    return job, enhancement, image


def media_job(*, status="queued", generation=1, spec=None, asset=None):
    asset = asset or MediaAsset(
        id=21,
        actor_user_id=1,
        filename="source.png",
        object_key="media/source.png",
        public_url="https://cdn.test/source.png",
        mime_type="image/png",
        size_bytes=10,
        status="active",
        generation=generation,
        enhancement_status="queued",
    )
    job = MediaAssetJob(
        id=22,
        media_asset_id=asset.id,
        status=status,
        generation=generation,
        model="gemini-3.1-flash-lite-image",
        provider="google-gemini",
        attempts=1,
    )
    job.asset = asset
    if spec is not None:
        job.execution_spec = spec
        job.execution_spec_hash = execution_spec_hash(spec)
    return job, asset


def execution_spec(
    *,
    source_hash=None,
    generation=1,
    model="gemini-3.1-flash-lite-image",
    source_url="https://cdn.test/source.jpg",
):
    return build_image_execution_spec(
        model=model,
        provider="google-gemini" if model.startswith("gemini") else "azure-mai",
        prompt="Keep the product unchanged.",
        prompt_version="prompt-v1",
        source_url=source_url,
        source_sha256=source_hash,
        input_max_dimension=1024,
        output_size=1024,
        quality=88,
        batch_enabled=False,
        generation=generation,
    )


@pytest.mark.asyncio
async def test_product_claim_fences_missing_deleted_uncertain_and_malformed_jobs(monkeypatch):
    values = product_values()

    missing, _enhancement, _image = product_job()
    missing.enhancement = None
    missing_session = WorkerSession([FakeResult(missing)])
    claim = await product_queue._claim_product_image_job(
        missing_session, values=values, worker_id="product-image:test"
    )
    assert claim is not None and claim.terminal
    assert missing.status == product_queue.JOB_SUPERSEDED

    deleted, deleted_enhancement, deleted_image = product_job()
    deleted_image.deleted_at = datetime.now(timezone.utc)
    deleted_session = WorkerSession([FakeResult(deleted)])
    claim = await product_queue._claim_product_image_job(
        deleted_session, values=values, worker_id="product-image:test"
    )
    assert claim is not None and claim.terminal
    assert deleted.status == product_queue.JOB_SUPERSEDED
    assert deleted_enhancement.leased_until is None

    uncertain, uncertain_enhancement, _image = product_job(status=product_queue.STATUS_PROCESSING)
    uncertain.dispatch_status = product_queue.DISPATCHING
    uncertain_session = WorkerSession([FakeResult(uncertain)])
    claim = await product_queue._claim_product_image_job(
        uncertain_session, values=values, worker_id="product-image:test"
    )
    assert claim is not None and claim.terminal
    assert uncertain.status == product_queue.JOB_FAILED
    assert uncertain_enhancement.status == product_queue.STATUS_FAILED
    assert uncertain.last_error == "IMAGE_DISPATCH_UNCERTAIN"

    no_model, no_model_enhancement, _image = product_job(spec=None)
    no_model.model = None
    no_model_enhancement.model = ""
    no_model_session = WorkerSession([FakeResult(no_model)])
    claim = await product_queue._claim_product_image_job(
        no_model_session,
        values=product_values(image_enhancement_model=""),
        worker_id="product-image:test",
    )
    assert claim is not None and claim.terminal
    assert no_model.last_error == "IMAGE_MODEL_PROVENANCE_UNAVAILABLE"

    malformed, malformed_enhancement, _image = product_job(spec={"schemaVersion": 1})
    malformed_session = WorkerSession([FakeResult(malformed)])
    claim = await product_queue._claim_product_image_job(
        malformed_session, values=values, worker_id="product-image:test"
    )
    assert claim is not None and claim.terminal
    assert malformed.last_error == "IMAGE_EXECUTION_SPEC_INVALID"
    assert malformed_enhancement.status == product_queue.STATUS_FAILED

    stale, _stale_enhancement, _image = product_job(generation=2, spec=execution_spec(generation=1))
    stale_session = WorkerSession([FakeResult(stale)])
    claim = await product_queue._claim_product_image_job(
        stale_session, values=values, worker_id="product-image:test"
    )
    assert claim is not None and claim.terminal
    assert stale.status == product_queue.JOB_SUPERSEDED


@pytest.mark.asyncio
async def test_product_claim_hydrates_missing_relationship_and_claims_valid_job():
    job, enhancement, image = product_job(spec=execution_spec())
    job.enhancement = None
    session = WorkerSession(
        [FakeResult(job)],
        {(ProductImageEnhancement, enhancement.id): enhancement},
    )

    claim = await product_queue._claim_product_image_job(
        session, values=product_values(), worker_id="product-image:test"
    )

    assert claim is not None and not claim.terminal
    assert claim.generation == 1
    assert job.status == product_queue.STATUS_PROCESSING
    assert job.claim_token == claim.claim_token
    assert enhancement.product_image is image
    assert enhancement.status == product_queue.STATUS_PROCESSING


@pytest.mark.asyncio
async def test_product_lease_helpers_fence_lost_source_and_finalize_safely(monkeypatch):
    claim = product_queue.ProductImageJobClaim(13, "claim-token", 1, execution_spec())
    job, enhancement, image = product_job(spec=claim.execution_spec)
    job.claim_token = claim.claim_token
    job.status = product_queue.STATUS_PROCESSING
    session = WorkerSession()

    async def current_job(*_args, **_kwargs):
        return job

    monkeypatch.setattr(product_queue, "_load_claimed_product_job", current_job)
    assert await product_queue._mark_product_dispatching(
        session, job_id=13, claim_token=claim.claim_token, generation=1
    )
    assert job.dispatch_status == product_queue.DISPATCHING

    assert await product_queue._persist_claimed_product_source(
        session,
        claim=claim,
        source_url=image.url,
        source_sha256="a" * 64,
    )
    assert enhancement.source_sha256 == "a" * 64
    assert job.execution_spec["sourceSha256"] == "a" * 64

    image.url = "https://cdn.test/replaced.jpg"
    assert not await product_queue._persist_claimed_product_source(
        session, claim=claim, source_url="https://cdn.test/source.jpg", source_sha256="b" * 64
    )
    image.url = "https://cdn.test/source.jpg"

    bad_job, bad_enhancement, _image = product_job(spec=execution_spec(source_hash="a" * 64))
    bad_job.claim_token = claim.claim_token

    async def bad_current(*_args, **_kwargs):
        return bad_job

    monkeypatch.setattr(product_queue, "_load_claimed_product_job", bad_current)
    assert not await product_queue._persist_claimed_product_source(
        session,
        claim=claim,
        source_url=bad_job.enhancement.product_image.url,
        source_sha256="b" * 64,
    )
    assert bad_job.last_error == "IMAGE_SOURCE_CHANGED"
    assert bad_enhancement.status == product_queue.STATUS_FAILED

    # Lost claims are a no-op and must not publish a candidate.
    async def no_current(*_args, **_kwargs):
        return None

    monkeypatch.setattr(product_queue, "_load_claimed_product_job", no_current)
    assert not await product_queue._mark_product_dispatching(
        session, job_id=13, claim_token=claim.claim_token, generation=1
    )
    assert not await product_queue._persist_claimed_product_source(
        session, claim=claim, source_url=image.url, source_sha256="a" * 64
    )
    assert await product_queue._finalize_claimed_product_job(
        session,
        job_id=13,
        claim_token=claim.claim_token,
        generation=1,
        source_url=image.url,
        source_sha256="a" * 64,
        uploaded_url="https://cdn.test/candidate.webp",
        width=1024,
        height=1024,
        evidence=None,
        requested_model="gemini-3.1-flash-lite-image",
    ) == (False, None)


@pytest.mark.asyncio
async def test_product_finalize_handles_target_generation_hash_and_provenance_conflicts(
    monkeypatch,
):
    claim_spec = execution_spec()
    claim = product_queue.ProductImageJobClaim(13, "claim-token", 1, claim_spec)
    session = WorkerSession()
    job, enhancement, image = product_job(spec=claim_spec)
    job.claim_token = claim.claim_token
    job.status = product_queue.STATUS_PROCESSING

    async def current_job(*_args, **_kwargs):
        return job

    monkeypatch.setattr(product_queue, "_load_claimed_product_job", current_job)
    monkeypatch.setattr(
        product_queue, "enqueue_derived_asset_cleanup", lambda *_args, **_kwargs: resolved(True)
    )
    monkeypatch.setattr(
        product_queue, "mark_derived_asset_attached", lambda *_args, **_kwargs: resolved(True)
    )
    monkeypatch.setattr(
        product_queue, "publish_image_enhancement_ready", lambda *_args, **_kwargs: resolved(None)
    )

    image.deleted_at = datetime.now(timezone.utc)
    finalized, previous = await product_queue._finalize_claimed_product_job(
        session,
        job_id=13,
        claim_token=claim.claim_token,
        generation=1,
        source_url=image.url,
        source_sha256="a" * 64,
        uploaded_url="https://cdn.test/candidate.webp",
        width=1024,
        height=1024,
        evidence=None,
        requested_model=claim_spec["model"],
    )
    assert (finalized, previous) == (False, None)
    image.deleted_at = None

    image.url = "https://cdn.test/replaced.jpg"
    finalized, previous = await product_queue._finalize_claimed_product_job(
        session,
        job_id=13,
        claim_token=claim.claim_token,
        generation=1,
        source_url="https://cdn.test/source.jpg",
        source_sha256="a" * 64,
        uploaded_url="https://cdn.test/candidate.webp",
        width=1024,
        height=1024,
        evidence=None,
        requested_model=claim_spec["model"],
    )
    assert (finalized, previous) == (False, None)
    image.url = "https://cdn.test/source.jpg"

    enhancement.source_sha256 = "a" * 64
    finalized, _ = await product_queue._finalize_claimed_product_job(
        session,
        job_id=13,
        claim_token=claim.claim_token,
        generation=1,
        source_url=image.url,
        source_sha256="",
        uploaded_url="https://cdn.test/candidate.webp",
        width=1024,
        height=1024,
        evidence=None,
        requested_model=claim_spec["model"],
    )
    assert not finalized
    assert job.last_error == "IMAGE_SOURCE_CHECKSUM_MISSING"

    job, enhancement, image = product_job(spec=execution_spec(source_hash="b" * 64))
    job.claim_token = claim.claim_token
    job.status = product_queue.STATUS_PROCESSING
    monkeypatch.setattr(
        product_queue, "_load_claimed_product_job", lambda *_args, **_kwargs: resolved(job)
    )
    finalized, _ = await product_queue._finalize_claimed_product_job(
        session,
        job_id=13,
        claim_token=claim.claim_token,
        generation=1,
        source_url=image.url,
        source_sha256="a" * 64,
        uploaded_url="https://cdn.test/candidate.webp",
        width=1024,
        height=1024,
        evidence=None,
        requested_model=claim_spec["model"],
    )
    assert not finalized
    assert job.last_error == "IMAGE_SOURCE_CHANGED"

    job, enhancement, image = product_job(spec=claim_spec)
    job.claim_token = claim.claim_token
    job.status = product_queue.STATUS_PROCESSING
    monkeypatch.setattr(
        product_queue, "_load_claimed_product_job", lambda *_args, **_kwargs: resolved(job)
    )
    mismatch = ImageGenerationEvidence(
        provider="azure-mai",
        executed_model="mai-image-2-5-flash",
        provider_model="mai-image-2-5-flash",
    )
    finalized, _ = await product_queue._finalize_claimed_product_job(
        session,
        job_id=13,
        claim_token=claim.claim_token,
        generation=1,
        source_url=image.url,
        source_sha256="a" * 64,
        uploaded_url="https://cdn.test/candidate.webp",
        width=1024,
        height=1024,
        evidence=mismatch,
        requested_model=claim_spec["model"],
    )
    assert not finalized
    assert job.last_error == "IMAGE_MODEL_PROVENANCE_MISMATCH"


@pytest.mark.asyncio
async def test_product_finalize_reschedule_and_failure_paths(monkeypatch):
    session = WorkerSession()
    claim_spec = execution_spec()
    claim = product_queue.ProductImageJobClaim(13, "claim-token", 1, claim_spec)
    job, enhancement, image = product_job(spec=claim_spec)
    job.claim_token = claim.claim_token
    job.status = product_queue.STATUS_PROCESSING

    monkeypatch.setattr(
        product_queue, "_load_claimed_product_job", lambda *_args, **_kwargs: resolved(job)
    )
    assert await product_queue._reschedule_claimed_product_job(
        session,
        claim=claim,
        available_at=datetime.now(timezone.utc) + timedelta(seconds=30),
        provider_batch_name="batches/one",
        provider_batch_submitted_at=datetime.now(timezone.utc),
        attempts_delta=1,
    )
    assert job.status == product_queue.JOB_PROVIDER_PENDING
    assert enhancement.status == product_queue.STATUS_PROCESSING
    assert job.attempts == 2

    job.status = product_queue.STATUS_PROCESSING
    job.dispatch_status = product_queue.DISPATCHING
    job.provider_batch_name = None
    assert await product_queue._persist_claimed_product_failure(
        session, claim=claim, error_code="GEMINI_AUTH_FAILED", max_attempts=3
    )
    assert job.status == product_queue.JOB_FAILED
    assert job.dispatch_status == product_queue.DISPATCH_NOT_SENT

    job, enhancement, image = product_job(spec=claim_spec)
    job.claim_token = claim.claim_token
    job.status = product_queue.STATUS_PROCESSING
    job.dispatch_status = product_queue.DISPATCHING
    job.attempts = 1
    monkeypatch.setattr(
        product_queue, "_load_claimed_product_job", lambda *_args, **_kwargs: resolved(job)
    )
    assert await product_queue._persist_claimed_product_failure(
        session, claim=claim, error_code="GEMINI_RATE_LIMITED", max_attempts=3
    )
    assert job.status == product_queue.STATUS_QUEUED
    assert enhancement.status == product_queue.STATUS_QUEUED
    assert job.dispatch_status == product_queue.DISPATCH_NOT_SENT

    job, enhancement, _image = product_job(spec=claim_spec)
    job.claim_token = claim.claim_token
    job.status = product_queue.STATUS_PROCESSING
    enhancement.product_image = None
    monkeypatch.setattr(
        product_queue, "_load_claimed_product_job", lambda *_args, **_kwargs: resolved(job)
    )
    assert await product_queue._persist_claimed_product_failure(
        session, claim=claim, error_code="MODEL_UNAVAILABLE", max_attempts=3
    )
    assert job.status == product_queue.JOB_SUPERSEDED


@pytest.mark.asyncio
async def test_product_heartbeat_updates_and_stops_after_claim_loss(monkeypatch):
    claim = product_queue.ProductImageJobClaim(13, "claim-token", 1, execution_spec())
    lost_result = FakeResult(None)
    lost_result.rowcount = 0
    lost_session = WorkerSession([lost_result])
    monkeypatch.setattr(product_queue, "async_session", lambda: AsyncSessionContext(lost_session))

    async def one_sleep(_seconds):
        return None

    monkeypatch.setattr(product_queue.asyncio, "sleep", one_sleep)
    await product_queue._heartbeat_product_image_job(claim)
    assert lost_session.commits == 1

    healthy_session = WorkerSession([FakeResult(None)])
    healthy_session.results[0].rowcount = 1
    monkeypatch.setattr(
        product_queue, "async_session", lambda: AsyncSessionContext(healthy_session)
    )
    sleeps = 0

    async def cancel_after_one(_seconds):
        nonlocal sleeps
        sleeps += 1
        if sleeps > 1:
            raise asyncio.CancelledError

    monkeypatch.setattr(product_queue.asyncio, "sleep", cancel_after_one)
    with pytest.raises(asyncio.CancelledError):
        await product_queue._heartbeat_product_image_job(claim)
    assert healthy_session.commits == 1


@pytest.mark.asyncio
async def test_media_claim_fences_missing_deleted_uncertain_and_malformed_jobs():
    values = media_values()

    missing, _asset = media_job()
    missing.asset = None
    missing_session = WorkerSession([FakeResult(missing)])
    claim = await media_queue._claim_media_job(
        missing_session, values=values, worker_id="media-asset:test"
    )
    assert claim is not None and claim.terminal
    assert missing.status == media_queue.JOB_SUPERSEDED

    deleted, deleted_asset = media_job()
    deleted_asset.status = "deleted"
    deleted_session = WorkerSession([FakeResult(deleted)])
    claim = await media_queue._claim_media_job(
        deleted_session, values=values, worker_id="media-asset:test"
    )
    assert claim is not None and claim.terminal
    assert deleted.status == media_queue.JOB_SUPERSEDED

    uncertain, uncertain_asset = media_job(status="processing")
    uncertain.dispatch_status = media_queue.DISPATCH_UNCERTAIN
    uncertain_session = WorkerSession([FakeResult(uncertain)])
    claim = await media_queue._claim_media_job(
        uncertain_session, values=values, worker_id="media-asset:test"
    )
    assert claim is not None and claim.terminal
    assert uncertain.status == "failed"
    assert uncertain_asset.enhancement_status == "failed"
    assert uncertain.last_error == "IMAGE_DISPATCH_UNCERTAIN"

    no_model, no_model_asset = media_job(spec=None)
    no_model.model = None
    no_model_session = WorkerSession([FakeResult(no_model)])
    # Keep the call separate so the fixture is explicit about the missing
    # runtime model and cannot accidentally consume a prior result.
    claim = await media_queue._claim_media_job(
        no_model_session,
        values=media_values(image_enhancement_model=""),
        worker_id="media-asset:test",
    )
    assert claim is not None and claim.terminal
    assert no_model.last_error == "IMAGE_MODEL_PROVENANCE_UNAVAILABLE"
    assert no_model_asset.enhancement_status == "failed"

    malformed, malformed_asset = media_job(spec={"schemaVersion": 1})
    malformed_session = WorkerSession([FakeResult(malformed)])
    claim = await media_queue._claim_media_job(
        malformed_session, values=values, worker_id="media-asset:test"
    )
    assert claim is not None and claim.terminal
    assert malformed.last_error == "IMAGE_EXECUTION_SPEC_INVALID"
    assert malformed_asset.enhancement_status == "failed"

    stale, _stale_asset = media_job(
        generation=2, spec=execution_spec(generation=1, source_url="https://cdn.test/source.png")
    )
    stale_session = WorkerSession([FakeResult(stale)])
    claim = await media_queue._claim_media_job(
        stale_session, values=values, worker_id="media-asset:test"
    )
    assert claim is not None and claim.terminal
    assert stale.status == media_queue.JOB_SUPERSEDED


@pytest.mark.asyncio
async def test_media_claim_hydrates_missing_asset_and_claims_valid_job():
    job, asset = media_job(spec=execution_spec(source_url="https://cdn.test/source.png"))
    job.asset = None
    session = WorkerSession([FakeResult(job)], {(MediaAsset, asset.id): asset})

    claim = await media_queue._claim_media_job(
        session, values=media_values(), worker_id="media-asset:test"
    )

    assert claim is not None and not claim.terminal
    assert job.status == "processing"
    assert job.claim_token == claim.claim_token
    assert job.asset is asset
    assert asset.enhancement_status == "processing"


@pytest.mark.asyncio
async def test_media_enqueue_handles_missing_asset_legacy_replay_and_fresh_attempt(monkeypatch):
    asset = media_job()[1]
    missing_session = WorkerSession([FakeResult(None)])
    assert (
        await media_queue.enqueue_media_asset(
            missing_session,
            asset,
            model="gemini-3.1-flash-lite-image",
            execution_values=media_values(),
        )
        is None
    )

    previous_job, asset = media_job(status="failed")
    previous_job.id = 41
    previous_job.idempotency_key = "previous"
    session = WorkerSession([FakeResult(previous_job)])
    replay_id = await media_queue.enqueue_media_asset(session, asset)
    assert replay_id is None
    assert asset.generation == 2
    assert asset.enhancement_status == "queued"
    replacement = session.added[-1]
    assert replacement.replay_of_job_id == previous_job.id

    fresh_asset = media_job()[1]
    fresh_session = WorkerSession([FakeResult(fresh_asset), FakeResult(None)])
    fresh_id = await media_queue.enqueue_media_asset(
        fresh_session,
        fresh_asset,
        model="gemini-3.1-flash-lite-image",
        execution_values=media_values(),
    )
    assert fresh_id is None
    assert fresh_asset.generation == 1
    assert fresh_asset.enhancement_status == "queued"
    assert isinstance(fresh_session.added[-1], MediaAssetJob)

    uncertain_job, uncertain_asset = media_job(status="failed")
    uncertain_job.dispatch_status = media_queue.DISPATCH_UNCERTAIN
    uncertain_session = WorkerSession([FakeResult(uncertain_asset), FakeResult(uncertain_job)])
    with pytest.raises(ImageEnhancementError, match="IMAGE_DISPATCH_UNCERTAIN"):
        await media_queue.enqueue_media_asset(
            uncertain_session,
            uncertain_asset,
            model="gemini-3.1-flash-lite-image",
            execution_values=media_values(),
        )
    assert uncertain_session.added == []

    monkeypatch.setattr(media_queue.settings, "gemini_model", "")
    with pytest.raises(ImageEnhancementError, match="IMAGE_MODEL_PROVENANCE_UNAVAILABLE"):
        await media_queue.enqueue_media_asset(
            WorkerSession([]),
            fresh_asset,
            model="",
            execution_values=media_values(image_enhancement_model=""),
        )


@pytest.mark.asyncio
async def test_media_lease_helpers_cover_lost_source_reschedule_and_finalize(monkeypatch):
    claim_spec = execution_spec(source_url="https://cdn.test/source.png")
    claim = media_queue.MediaAssetJobClaim(22, "claim-token", 1, claim_spec)
    job, asset = media_job(spec=claim_spec)
    job.claim_token = claim.claim_token
    job.status = "processing"
    session = WorkerSession()

    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(job)
    )
    assert await media_queue._mark_media_dispatching(
        session, job_id=22, claim_token=claim.claim_token, generation=1
    )
    assert job.dispatch_status == media_queue.DISPATCHING

    assert await media_queue._persist_claimed_media_source(
        session,
        claim=claim,
        source_url=asset.public_url,
        source_sha256="a" * 64,
    )
    assert asset.source_sha256 == "a" * 64

    asset.status = "deleted"
    assert not await media_queue._persist_claimed_media_source(
        session, claim=claim, source_url=asset.public_url, source_sha256="b" * 64
    )
    asset.status = "active"
    asset.public_url = "https://cdn.test/replaced.png"
    assert not await media_queue._persist_claimed_media_source(
        session, claim=claim, source_url="https://cdn.test/source.png", source_sha256="b" * 64
    )

    bad_asset_url = "https://cdn.test/source.png"
    bad_job, bad_asset = media_job(
        spec=execution_spec(source_hash="a" * 64, source_url=bad_asset_url)
    )
    bad_job.claim_token = claim.claim_token
    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(bad_job)
    )
    assert not await media_queue._persist_claimed_media_source(
        session, claim=claim, source_url=bad_asset_url, source_sha256="b" * 64
    )
    assert bad_job.last_error == "IMAGE_SOURCE_CHANGED"
    assert bad_asset.enhancement_status == "failed"

    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(job)
    )
    assert await media_queue._reschedule_claimed_media_job(
        session,
        claim=claim,
        available_at=datetime.now(timezone.utc) + timedelta(seconds=30),
        provider_batch_name="batches/media-22",
        provider_batch_submitted_at=datetime.now(timezone.utc),
        attempts_delta=1,
    )
    assert job.status == media_queue.JOB_PROVIDER_PENDING
    assert asset.enhancement_status == "processing"

    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(None)
    )
    assert not await media_queue._mark_media_dispatching(
        session, job_id=22, claim_token=claim.claim_token, generation=1
    )
    assert not await media_queue._reschedule_claimed_media_job(
        session, claim=claim, available_at=datetime.now(timezone.utc)
    )
    assert await media_queue._finalize_claimed_media_job(
        session,
        claim=claim,
        source_url=bad_asset_url,
        source_sha256="a" * 64,
        uploaded_url="https://cdn.test/result.webp",
        evidence=None,
        requested_model=claim_spec["model"],
    ) == (False, None)


@pytest.mark.asyncio
async def test_media_finalize_and_failure_paths_preserve_approved_projection(monkeypatch):
    session = WorkerSession()
    spec = execution_spec(source_url="https://cdn.test/source.png")
    claim = media_queue.MediaAssetJobClaim(22, "claim-token", 1, spec)
    job, asset = media_job(spec=spec)
    job.claim_token = claim.claim_token
    job.status = "processing"
    asset.candidate_url = "https://cdn.test/old-candidate.webp"
    asset.approved_url = "https://cdn.test/approved.webp"
    asset.enhancement_status = "ready"
    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(job)
    )
    monkeypatch.setattr(
        media_queue, "enqueue_derived_asset_cleanup", lambda *_args, **_kwargs: resolved(True)
    )
    monkeypatch.setattr(
        media_queue, "mark_derived_asset_attached", lambda *_args, **_kwargs: resolved(True)
    )
    monkeypatch.setattr(
        media_queue, "publish_image_enhancement_ready", lambda *_args, **_kwargs: resolved(None)
    )

    finalized, previous = await media_queue._finalize_claimed_media_job(
        session,
        claim=claim,
        source_url=asset.public_url,
        source_sha256="a" * 64,
        uploaded_url="https://cdn.test/new-candidate.webp",
        evidence=ImageGenerationEvidence(
            provider="google-gemini",
            executed_model="gemini-3.1-flash-lite-image",
            provider_model="gemini-3.1-flash-lite-image-001",
        ),
        requested_model=spec["model"],
    )
    assert finalized
    assert previous == "https://cdn.test/old-candidate.webp"
    assert asset.candidate_url == "https://cdn.test/new-candidate.webp"
    assert asset.approved_url == "https://cdn.test/approved.webp"
    assert asset.enhanced_url == asset.approved_url
    assert job.status == "completed"

    # Each terminal guard is evaluated against the current claim, not an
    # object that a previous call may have mutated.
    missing_asset_job, _missing_asset = media_job(spec=spec)
    missing_asset_job.claim_token = claim.claim_token
    missing_asset_job.status = "processing"
    missing_asset_job.asset = None
    monkeypatch.setattr(
        media_queue,
        "_load_claimed_media_job",
        lambda *_args, **_kwargs: resolved(missing_asset_job),
    )
    assert not (
        await media_queue._finalize_claimed_media_job(
            session,
            claim=claim,
            source_url=spec["sourceUrl"],
            source_sha256="a" * 64,
            uploaded_url="https://cdn.test/result.webp",
            evidence=None,
            requested_model=spec["model"],
        )
    )[0]

    mismatch_job, mismatch_asset = media_job(spec=spec)
    mismatch_job.claim_token = claim.claim_token
    mismatch_job.status = "processing"
    mismatch_asset.generation = 2
    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(mismatch_job)
    )
    assert not (
        await media_queue._finalize_claimed_media_job(
            session,
            claim=claim,
            source_url=spec["sourceUrl"],
            source_sha256="a" * 64,
            uploaded_url="https://cdn.test/result.webp",
            evidence=None,
            requested_model=spec["model"],
        )
    )[0]

    missing_hash_job, missing_hash_asset = media_job(spec=spec)
    missing_hash_job.claim_token = claim.claim_token
    missing_hash_job.status = "processing"
    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(missing_hash_job)
    )
    assert not (
        await media_queue._finalize_claimed_media_job(
            session,
            claim=claim,
            source_url=missing_hash_asset.public_url,
            source_sha256="",
            uploaded_url="https://cdn.test/result.webp",
            evidence=None,
            requested_model=spec["model"],
        )
    )[0]
    assert missing_hash_job.last_error == "IMAGE_SOURCE_CHECKSUM_MISSING"

    provenance_job, provenance_asset = media_job(spec=spec)
    provenance_job.claim_token = claim.claim_token
    provenance_job.status = "processing"
    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(provenance_job)
    )
    assert not (
        await media_queue._finalize_claimed_media_job(
            session,
            claim=claim,
            source_url=provenance_asset.public_url,
            source_sha256="a" * 64,
            uploaded_url="https://cdn.test/result.webp",
            evidence=ImageGenerationEvidence(
                provider="azure-mai",
                executed_model="mai-image-2-5-flash",
                provider_model="mai-image-2-5-flash",
            ),
            requested_model=spec["model"],
        )
    )[0]
    assert provenance_job.last_error == "IMAGE_MODEL_PROVENANCE_MISMATCH"


@pytest.mark.asyncio
async def test_media_failure_paths_classify_uncertain_retry_batch_and_superseded(monkeypatch):
    session = WorkerSession()
    spec = execution_spec(source_url="https://cdn.test/source.png")
    claim = media_queue.MediaAssetJobClaim(22, "claim-token", 1, spec)

    uncertain_job, uncertain_asset = media_job(spec=spec)
    uncertain_job.claim_token = claim.claim_token
    uncertain_job.status = "processing"
    uncertain_job.dispatch_status = media_queue.DISPATCHING
    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(uncertain_job)
    )
    assert await media_queue._persist_claimed_media_failure(
        session, claim=claim, error_code="MODEL_UNAVAILABLE", max_attempts=3
    )
    assert uncertain_job.status == "failed"
    assert uncertain_job.dispatch_status == media_queue.DISPATCH_UNCERTAIN
    assert uncertain_asset.enhancement_status == "failed"

    retry_job, retry_asset = media_job(spec=spec)
    retry_job.claim_token = claim.claim_token
    retry_job.status = "processing"
    retry_job.dispatch_status = media_queue.DISPATCHING
    retry_job.attempts = 1
    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(retry_job)
    )
    assert await media_queue._persist_claimed_media_failure(
        session, claim=claim, error_code="GEMINI_RATE_LIMITED", max_attempts=3
    )
    assert retry_job.status == "queued"
    assert retry_job.dispatch_status == media_queue.DISPATCH_NOT_SENT
    assert retry_asset.enhancement_status == "queued"

    batch_job, batch_asset = media_job(spec=spec)
    batch_job.claim_token = claim.claim_token
    batch_job.status = "processing"
    batch_job.provider_batch_name = "batches/stale"
    batch_job.provider_batch_submitted_at = datetime.now(timezone.utc)
    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(batch_job)
    )
    assert await media_queue._persist_claimed_media_failure(
        session, claim=claim, error_code="GEMINI_BATCH_FAILED", max_attempts=3
    )
    assert batch_job.provider_batch_name is None
    assert batch_job.status == "queued"
    assert batch_asset.enhancement_status == "queued"

    pending_job, pending_asset = media_job(spec=spec)
    pending_job.claim_token = claim.claim_token
    pending_job.status = "processing"
    pending_job.provider_batch_name = "batches/pending"
    pending_job.provider_batch_submitted_at = datetime.now(timezone.utc).replace(tzinfo=None)
    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(pending_job)
    )
    assert await media_queue._persist_claimed_media_failure(
        session, claim=claim, error_code="GEMINI_PROVIDER_UNAVAILABLE", max_attempts=3
    )
    assert pending_job.status == media_queue.JOB_PROVIDER_PENDING
    assert pending_asset.enhancement_status == "processing"

    dead_job, _dead_asset = media_job(spec=spec)
    dead_job.claim_token = claim.claim_token
    dead_job.status = "processing"
    dead_job.asset = None
    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(dead_job)
    )
    assert await media_queue._persist_claimed_media_failure(
        session, claim=claim, error_code="MODEL_UNAVAILABLE", max_attempts=3
    )
    assert dead_job.status == media_queue.JOB_SUPERSEDED

    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(None)
    )
    assert not await media_queue._persist_claimed_media_failure(
        session, claim=claim, error_code="MODEL_UNAVAILABLE", max_attempts=3
    )


@pytest.mark.asyncio
async def test_hardened_media_processing_covers_direct_and_batch_paths(monkeypatch):
    session = WorkerSession()
    spec = execution_spec(source_url="https://cdn.test/source.png")
    claim = media_queue.MediaAssetJobClaim(22, "claim-token", 1, spec)
    job, asset = media_job(spec=spec)
    job.claim_token = claim.claim_token
    job.status = "processing"
    monkeypatch.setattr(media_queue, "get_values", lambda _db: resolved(media_values()))
    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(job)
    )
    monkeypatch.setattr(media_queue, "get_image_provider_api_key", lambda *_args: resolved("key"))
    monkeypatch.setattr(
        media_queue, "_download_original", lambda _url: resolved((b"source", "image/png"))
    )
    monkeypatch.setattr(
        media_queue, "_prepare_provider_input", lambda data, _size, _model: (data, "image/png")
    )
    monkeypatch.setattr(
        media_queue, "run_cpu_bound", lambda function, *args: resolved(function(*args))
    )
    monkeypatch.setattr(media_queue, "reserve_image_provider_slot", lambda *_args: resolved(None))
    monkeypatch.setattr(
        media_queue, "_mark_media_dispatching", lambda *_args, **_kwargs: resolved(True)
    )
    monkeypatch.setattr(media_queue, "clear_image_generation_evidence", lambda: None)
    monkeypatch.setattr(media_queue, "_generate_image", lambda *_args: resolved(b"generated"))
    monkeypatch.setattr(media_queue, "_prepare_web_image", lambda *_args: (b"webp", 1024, 1024))
    monkeypatch.setattr(
        media_queue,
        "_upload_optimized",
        lambda *_args, **_kwargs: resolved("https://cdn.test/result.webp"),
    )
    monkeypatch.setattr(
        media_queue, "_finalize_claimed_media_job", lambda *_args, **_kwargs: resolved((True, None))
    )

    await media_queue._process_media_job_hardened(session, claim=claim)
    assert asset.public_url == spec["sourceUrl"]

    pending_spec = {**spec, "batchEnabled": True}
    pending_job, pending_asset = media_job(spec=pending_spec)
    pending_job.claim_token = claim.claim_token
    pending_job.execution_spec_hash = execution_spec_hash(pending_spec)
    pending_job.provider_batch_name = "batches/pending"
    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(pending_job)
    )
    monkeypatch.setattr(
        media_queue,
        "poll_gemini_batch",
        lambda *_args: resolved(SimpleNamespace(pending=True, image=None, provider_model=None)),
    )
    await media_queue._process_media_job_hardened(
        session,
        claim=media_queue.MediaAssetJobClaim(22, claim.claim_token, 1, pending_spec),
    )
    assert pending_job.status == media_queue.JOB_PROVIDER_PENDING

    batch_job, batch_asset = media_job(spec=pending_spec)
    batch_job.claim_token = claim.claim_token
    batch_job.execution_spec_hash = execution_spec_hash(pending_spec)
    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(batch_job)
    )
    monkeypatch.setattr(
        media_queue, "_download_original", lambda _url: resolved((b"source", "image/png"))
    )
    monkeypatch.setattr(
        media_queue, "submit_gemini_batch", lambda *_args, **_kwargs: resolved("batches/new")
    )
    monkeypatch.setattr(
        media_queue, "_persist_claimed_media_source", lambda *_args, **_kwargs: resolved(True)
    )
    monkeypatch.setattr(
        media_queue, "_mark_media_dispatching", lambda *_args, **_kwargs: resolved(True)
    )
    await media_queue._process_media_job_hardened(
        session,
        claim=media_queue.MediaAssetJobClaim(22, claim.claim_token, 1, pending_spec),
    )
    assert batch_job.status == media_queue.JOB_PROVIDER_PENDING
    assert batch_job.provider_batch_name == "batches/new"


@pytest.mark.asyncio
async def test_valid_mai_claim_reaches_provider_adapter_with_exact_contract(monkeypatch):
    session = WorkerSession()
    spec = execution_spec(
        source_url="https://cdn.test/source.png",
        model="mai-image-2-5-flash",
    )
    claim = media_queue.MediaAssetJobClaim(22, "mai-claim-token", 1, spec)
    job, _asset = media_job(spec=spec)
    job.model = "mai-image-2-5-flash"
    job.provider = "azure-mai"
    job.claim_token = claim.claim_token
    job.status = "processing"
    provider_calls = []

    monkeypatch.setattr(media_queue, "get_values", lambda _db: resolved(media_values()))
    monkeypatch.setattr(
        media_queue, "_load_claimed_media_job", lambda *_args, **_kwargs: resolved(job)
    )
    monkeypatch.setattr(media_queue, "get_image_provider_api_key", lambda *_args: resolved("key"))
    monkeypatch.setattr(
        media_queue, "_download_original", lambda _url: resolved((b"source", "image/png"))
    )
    monkeypatch.setattr(
        media_queue, "_persist_claimed_media_source", lambda *_args, **_kwargs: resolved(True)
    )
    monkeypatch.setattr(
        media_queue, "_prepare_provider_input", lambda data, _size, _model: (data, "image/png")
    )
    monkeypatch.setattr(
        media_queue, "run_cpu_bound", lambda function, *args: resolved(function(*args))
    )
    monkeypatch.setattr(media_queue, "reserve_image_provider_slot", lambda *_args: resolved(None))
    monkeypatch.setattr(
        media_queue, "_mark_media_dispatching", lambda *_args, **_kwargs: resolved(True)
    )
    monkeypatch.setattr(media_queue, "clear_image_generation_evidence", lambda: None)

    async def generate(*args):
        provider_calls.append(args)
        return b"generated"

    monkeypatch.setattr(media_queue, "_generate_image", generate)
    monkeypatch.setattr(media_queue, "get_image_generation_evidence", lambda: None)
    monkeypatch.setattr(media_queue, "_prepare_web_image", lambda *_args: (b"webp", 1024, 1024))
    monkeypatch.setattr(
        media_queue,
        "_upload_optimized",
        lambda *_args, **_kwargs: resolved("https://cdn.test/result.webp"),
    )
    monkeypatch.setattr(
        media_queue, "_finalize_claimed_media_job", lambda *_args, **_kwargs: resolved((True, None))
    )

    await media_queue._process_media_job_hardened(session, claim=claim)

    assert len(provider_calls) == 1
    assert provider_calls[0][2] == "mai-image-2-5-flash"
    assert claim.execution_spec is spec


@pytest.mark.asyncio
async def test_media_heartbeat_and_worker_entrypoint_are_bounded(monkeypatch):
    claim = media_queue.MediaAssetJobClaim(
        22, "claim-token", 1, execution_spec(source_url="https://cdn.test/source.png")
    )
    lost_result = FakeResult(None)
    lost_result.rowcount = 0
    lost_session = WorkerSession([lost_result])
    monkeypatch.setattr(media_queue, "async_session", lambda: AsyncSessionContext(lost_session))
    monkeypatch.setattr(media_queue.asyncio, "sleep", lambda _seconds: resolved(None))
    await media_queue._heartbeat_media_job(claim)
    assert lost_session.commits == 1

    entry_session = WorkerSession()
    monkeypatch.setattr(media_queue, "async_session", lambda: AsyncSessionContext(entry_session))
    monkeypatch.setattr(
        media_queue,
        "get_values",
        lambda _db: resolved(media_values(image_enhancement_enabled=True)),
    )
    monkeypatch.setattr(media_queue, "_claim_media_job", lambda *_args, **_kwargs: resolved(None))
    assert await media_queue.process_one_available_media_job() is False

    claim = media_queue.MediaAssetJobClaim(
        22, "claim-token", 1, execution_spec(source_url="https://cdn.test/source.png")
    )
    monkeypatch.setattr(media_queue, "_claim_media_job", lambda *_args, **_kwargs: resolved(claim))
    processed_claims = []

    async def process_claim(_db, *, claim):
        processed_claims.append(claim)

    monkeypatch.setattr(media_queue, "_process_media_job_hardened", process_claim)
    monkeypatch.setattr(media_queue, "_heartbeat_media_job", lambda *_args: resolved(None))
    assert await media_queue.process_one_available_media_job() is True
    assert processed_claims == [claim]
    assert processed_claims[0].execution_spec is claim.execution_spec


@pytest.mark.asyncio
async def test_worker_heartbeat_owned_session_commits_a_durable_upsert(monkeypatch):
    session = WorkerSession([FakeResult()])
    monkeypatch.setattr(worker_heartbeat, "async_session", lambda: AsyncSessionContext(session))

    await worker_heartbeat.touch_worker_heartbeat("media", worker_name="mobile-test-worker")

    assert session.commits == 1
    assert len(session.statements) == 1
