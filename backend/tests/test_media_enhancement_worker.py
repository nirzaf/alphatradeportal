from datetime import datetime, timedelta, timezone

import pytest
from app.modules.media import media_enhancement
from app.modules.media.media_enhancement import (
    JOB_PROVIDER_PENDING,
    _process_media_job,
    enqueue_media_asset,
)
from app.modules.media.models import MediaAsset, MediaAssetJob
from app.platform.storage.gemini_image import BatchImagePoll
from app.platform.storage.image_processing import ImageEnhancementError
from app.platform.storage.image_provenance import ImageGenerationEvidence

from .conftest import FakeResult, FakeSession


class WorkerSession(FakeSession):
    def __init__(self, results, objects=None):
        super().__init__(results)
        self.objects = objects or {}
        self.commits = 0
        self.rollbacks = 0

    async def get(self, model, object_id):
        return self.objects.get((model, object_id))

    async def commit(self):
        self.commits += 1

    async def rollback(self):
        self.rollbacks += 1


def values(**overrides):
    result = {
        "image_enhancement_batch_enabled": True,
        "image_enhancement_batch_poll_interval_seconds": 30,
        "image_enhancement_batch_max_age_hours": 26,
        "image_enhancement_input_max_dimension": 1024,
        "image_enhancement_output_size": 1024,
        "image_enhancement_quality": 88,
        "image_enhancement_max_attempts": 3,
        "image_enhancement_model": "gemini-3.1-flash-lite-image",
        "image_enhancement_prompt": "Keep the product unchanged on a white background",
    }
    result.update(overrides)
    return result


async def async_value(value):
    return value


def make_job():
    asset = MediaAsset(
        id=7,
        actor_user_id=1,
        filename="product.png",
        object_key="media/product.png",
        public_url="https://cdn.test/product.png",
        mime_type="image/png",
        size_bytes=100,
        status="active",
        enhancement_status="processing",
    )
    job = MediaAssetJob(id=8, media_asset_id=7, status="processing", attempts=1)
    job.asset = asset
    return job, asset


@pytest.mark.asyncio
async def test_media_job_persists_batch_reference_before_returning(monkeypatch):
    job, asset = make_job()
    session = WorkerSession([FakeResult(job)])
    submitted = datetime(2026, 8, 27, tzinfo=timezone.utc)
    monkeypatch.setattr(media_enhancement, "_utcnow", lambda: submitted)
    monkeypatch.setattr(media_enhancement, "get_values", lambda _db: async_value(values()))
    monkeypatch.setattr(media_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))
    monkeypatch.setattr(
        media_enhancement, "_download_original", lambda _url: async_value((b"source", "image/png"))
    )
    monkeypatch.setattr(
        media_enhancement, "prepare_gemini_input", lambda data, _size: (data, "image/webp")
    )
    monkeypatch.setattr(
        media_enhancement,
        "submit_gemini_batch",
        lambda *_args, **_kwargs: async_value("batches/media-8"),
    )

    await _process_media_job(session, job.id)

    assert job.status == JOB_PROVIDER_PENDING
    assert job.provider_batch_name == "batches/media-8"
    assert job.provider_batch_submitted_at == submitted
    assert asset.enhancement_status == "processing"
    # The provider call is bracketed by a pre-I/O commit, dispatch commit, and
    # the short transaction that stores the batch reference.
    assert session.commits == 3


@pytest.mark.asyncio
async def test_enqueue_does_not_mutate_existing_active_provider_batch():
    job, asset = make_job()
    job.provider_batch_name = "batches/old"
    job.provider_batch_submitted_at = datetime.now(timezone.utc)
    session = WorkerSession([FakeResult(job)])

    await enqueue_media_asset(session, asset)

    assert job.status == "processing"
    assert job.provider_batch_name == "batches/old"
    assert asset.enhancement_status == "processing"
    assert session.added == []


@pytest.mark.asyncio
async def test_hardened_enqueue_locks_the_asset_before_checking_active_work():
    job, asset = make_job()
    session = WorkerSession([FakeResult(asset), FakeResult(job)])

    queued_job_id = await enqueue_media_asset(
        session,
        asset,
        model="gemini-3.1-flash-lite-image",
        execution_values=values(),
    )

    assert queued_job_id == job.id
    assert session.added == []
    assert len(session.statements) == 2
    assert "FOR UPDATE" in str(session.statements[0])


@pytest.mark.asyncio
async def test_media_batch_pending_is_rescheduled_without_downloading(monkeypatch):
    job, asset = make_job()
    submitted = datetime(2026, 8, 27, tzinfo=timezone.utc)
    job.provider_batch_name = "batches/media-8"
    job.provider_batch_submitted_at = submitted
    session = WorkerSession([FakeResult(job)])
    monkeypatch.setattr(media_enhancement, "_utcnow", lambda: submitted)
    monkeypatch.setattr(media_enhancement, "get_values", lambda _db: async_value(values()))
    monkeypatch.setattr(media_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))
    monkeypatch.setattr(
        media_enhancement,
        "poll_gemini_batch",
        lambda *_args: async_value(BatchImagePoll(state="JOB_STATE_RUNNING")),
    )
    monkeypatch.setattr(
        media_enhancement,
        "_download_original",
        lambda _url: pytest.fail("provider polling must not download the source again"),
    )

    await _process_media_job(session, job.id)

    assert job.status == JOB_PROVIDER_PENDING
    assert job.available_at == submitted + timedelta(seconds=30)
    assert job.locked_until is None
    assert asset.enhancement_status == "processing"


@pytest.mark.asyncio
async def test_media_batch_success_uploads_candidate_and_replaces_old_object(monkeypatch):
    job, asset = make_job()
    now = datetime(2026, 8, 27, tzinfo=timezone.utc)
    job.provider_batch_name = "batches/media-8"
    job.provider_batch_submitted_at = now
    asset.enhanced_url = "https://cdn.test/old.webp"
    session = WorkerSession([FakeResult(job)])
    deleted = []
    monkeypatch.setattr(media_enhancement, "_utcnow", lambda: now)
    monkeypatch.setattr(media_enhancement, "get_values", lambda _db: async_value(values()))
    monkeypatch.setattr(media_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))
    monkeypatch.setattr(
        media_enhancement,
        "poll_gemini_batch",
        lambda *_args: async_value(BatchImagePoll(state="JOB_STATE_SUCCEEDED", image=b"generated")),
    )

    async def direct_cpu(function, *args):
        return function(*args)

    monkeypatch.setattr(media_enhancement, "run_cpu_bound", direct_cpu)
    monkeypatch.setattr(
        media_enhancement, "_prepare_web_image", lambda *_args: (b"webp", 1024, 1024)
    )
    monkeypatch.setattr(
        media_enhancement,
        "_upload_optimized",
        lambda _data: async_value("https://cdn.test/new.webp"),
    )
    monkeypatch.setattr(
        media_enhancement,
        "delete_derived_asset",
        lambda url: deleted.append(url) or async_value(None),
    )

    await _process_media_job(session, job.id)

    assert job.status == "completed"
    assert asset.enhancement_status == "ready"
    assert asset.enhanced_url == "https://cdn.test/new.webp"
    assert deleted == ["https://cdn.test/old.webp"]


@pytest.mark.asyncio
async def test_media_batch_transient_poll_failure_keeps_provider_reference(monkeypatch):
    job, asset = make_job()
    now = datetime(2026, 8, 27, tzinfo=timezone.utc)
    job.provider_batch_name = "batches/media-8"
    job.provider_batch_submitted_at = now.replace(tzinfo=None)
    session = WorkerSession(
        [FakeResult(job)],
        {(MediaAssetJob, job.id): job, (MediaAsset, asset.id): asset},
    )
    monkeypatch.setattr(media_enhancement, "_utcnow", lambda: now)
    monkeypatch.setattr(media_enhancement, "get_values", lambda _db: async_value(values()))
    monkeypatch.setattr(media_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))

    async def provider_unavailable(*_args):
        raise ImageEnhancementError(
            "GEMINI_PROVIDER_UNAVAILABLE",
            {
                "stage": "provider_request",
                "provider": "google-gemini",
                "provider_http_status": 503,
                "provider_duration_ms": 88,
            },
        )

    monkeypatch.setattr(media_enhancement, "poll_gemini_batch", provider_unavailable)

    await _process_media_job(session, job.id)

    assert session.rollbacks == 1
    assert job.status == JOB_PROVIDER_PENDING
    assert job.provider_batch_name == "batches/media-8"
    assert asset.enhancement_status == "processing"
    assert asset.enhancement_error == "GEMINI_PROVIDER_UNAVAILABLE"
    assert job.diagnostics[-1]["providerHttpStatus"] == 503
    assert job.diagnostics[-1]["providerDurationMs"] == 88


@pytest.mark.asyncio
async def test_expired_media_batch_is_cleared_and_requeued(monkeypatch):
    job, asset = make_job()
    now = datetime(2026, 8, 27, tzinfo=timezone.utc)
    job.provider_batch_name = "batches/media-8"
    job.provider_batch_submitted_at = now - timedelta(hours=27)
    session = WorkerSession(
        [FakeResult(job)],
        {(MediaAssetJob, job.id): job, (MediaAsset, asset.id): asset},
    )
    monkeypatch.setattr(media_enhancement, "_utcnow", lambda: now)
    monkeypatch.setattr(media_enhancement, "get_values", lambda _db: async_value(values()))
    monkeypatch.setattr(media_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))

    await _process_media_job(session, job.id)

    assert job.provider_batch_name is None
    assert job.provider_batch_submitted_at is None
    assert job.status == "queued"
    assert asset.enhancement_status == "queued"
    assert asset.enhancement_error == "GEMINI_BATCH_FAILED"


@pytest.mark.asyncio
async def test_media_sync_fallback_still_generates_with_bounded_input(monkeypatch):
    job, asset = make_job()
    session = WorkerSession([FakeResult(job)])
    monkeypatch.setattr(
        media_enhancement,
        "get_values",
        lambda _db: async_value(values(image_enhancement_batch_enabled=False)),
    )
    monkeypatch.setattr(media_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))
    monkeypatch.setattr(
        media_enhancement, "_download_original", lambda _url: async_value((b"source", "image/png"))
    )
    monkeypatch.setattr(
        media_enhancement, "prepare_gemini_input", lambda data, _size: (data, "image/webp")
    )
    monkeypatch.setattr(
        media_enhancement, "_generate_image", lambda *_args: async_value(b"generated")
    )
    monkeypatch.setattr(
        media_enhancement,
        "get_image_generation_evidence",
        lambda: ImageGenerationEvidence(
            provider="google-gemini",
            executed_model="gemini-3.1-flash-lite-image",
            provider_model="gemini-3.1-flash-lite-image-001",
        ),
    )

    async def direct_cpu(function, *args):
        return function(*args)

    monkeypatch.setattr(media_enhancement, "run_cpu_bound", direct_cpu)
    monkeypatch.setattr(
        media_enhancement, "_prepare_web_image", lambda *_args: (b"webp", 1024, 1024)
    )
    monkeypatch.setattr(
        media_enhancement,
        "_upload_optimized",
        lambda _data: async_value("https://cdn.test/new.webp"),
    )

    await _process_media_job(session, job.id)

    assert job.status == "completed"
    assert asset.enhancement_status == "ready"
    assert job.model == "gemini-3.1-flash-lite-image"
    assert job.provider == "google-gemini"
    assert job.executed_model == "gemini-3.1-flash-lite-image"
    assert job.provider_model == "gemini-3.1-flash-lite-image-001"
    assert job.model_verification_status == "verified"
