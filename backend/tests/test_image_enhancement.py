import base64
import io
from datetime import datetime, timezone

import pytest
from app.modules.catalog import image_enhancement
from app.modules.catalog.image_enhancement import (
    DISPATCH_UNCERTAIN,
    JOB_DONE,
    JOB_FAILED,
    JOB_PROVIDER_PENDING,
    STATUS_APPROVED,
    STATUS_FAILED,
    STATUS_PENDING_APPROVAL,
    STATUS_PROCESSING,
    STATUS_QUEUED,
    ImageEnhancementError,
    _download_original,
    _generate_image,
    _process_job,
    _upload_optimized,
    delete_derived_asset,
    enhancement_status,
    enqueue_product_images,
    preferred_image_url,
    process_one_available_job,
    review_product_images,
)
from app.modules.catalog.models import ProductImage, ProductImageEnhancement, ProductImageJob
from app.platform.settings.config import settings
from app.platform.storage.image_processing import (
    detect_image_format,
    extract_generated_image,
    prepare_web_image,
)
from app.platform.storage.image_provenance import ImageGenerationEvidence
from botocore.exceptions import ClientError
from PIL import Image

from .conftest import FakeResult, FakeSession


class InlineData:
    data = b"generated-image"


class Part:
    inline_data = InlineData()


class Content:
    parts = [Part()]


class Candidate:
    content = Content()


class Response:
    candidates = [Candidate()]


def test_generated_image_is_extracted_from_inline_response_data():
    assert extract_generated_image(Response()) == b"generated-image"


def test_image_format_is_detected_by_the_platform_helper():
    source = io.BytesIO()
    Image.new("RGB", (20, 20), "white").save(source, format="PNG")

    assert detect_image_format(source.getvalue()) == "PNG"


def test_web_output_is_square_webp_with_white_canvas():
    source = io.BytesIO()
    Image.new("RGBA", (800, 400), (230, 20, 30, 255)).save(source, format="PNG")

    output, width, height = prepare_web_image(source.getvalue(), 1200, 88)

    assert (width, height) == (1200, 1200)
    with Image.open(io.BytesIO(output)) as image:
        assert image.format == "WEBP"
        assert image.size == (1200, 1200)
        assert image.getpixel((0, 0)) == (255, 255, 255)


def test_preferred_image_falls_back_to_original_until_candidate_is_approved():
    image = ProductImage(url="https://cdn.example/original.jpg")
    enhancement = ProductImageEnhancement(
        product_image=image,
        candidate_url="https://cdn.example/candidate.webp",
        status="queued",
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    image.enhancement = enhancement
    assert preferred_image_url(image) == image.url

    enhancement.status = STATUS_PENDING_APPROVAL
    assert preferred_image_url(image) == image.url

    enhancement.optimized_url = enhancement.candidate_url
    enhancement.candidate_url = None
    enhancement.status = STATUS_APPROVED
    assert preferred_image_url(image) == enhancement.optimized_url


def test_previous_approved_image_remains_live_during_reprocessing():
    image = ProductImage(url="https://cdn.example/original.jpg")
    enhancement = ProductImageEnhancement(
        product_image=image,
        optimized_url="https://cdn.example/approved.webp",
        candidate_url="https://cdn.example/new-candidate.webp",
        status=STATUS_PENDING_APPROVAL,
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    image.enhancement = enhancement

    assert preferred_image_url(image) == enhancement.optimized_url


@pytest.mark.asyncio
async def test_review_approval_promotes_candidate_atomically():
    image = ProductImage(id=1, product_id=10, url="https://cdn.example/original.jpg", position=0)
    enhancement = ProductImageEnhancement(
        product_image_id=1,
        optimized_url="https://cdn.example/old-approved.webp",
        candidate_url="https://cdn.example/candidate.webp",
        status=STATUS_PENDING_APPROVAL,
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    session = FakeSession([FakeResult(rows=[(enhancement, image)])])

    discarded = await review_product_images(session, 10, [1], "approve", 7)

    assert enhancement.optimized_url == "https://cdn.example/candidate.webp"
    assert enhancement.candidate_url is None
    assert enhancement.status == STATUS_APPROVED
    assert enhancement.reviewed_by == 7
    assert discarded == ["https://cdn.example/old-approved.webp"]


@pytest.mark.asyncio
async def test_review_rejection_keeps_previous_approved_image():
    image = ProductImage(id=1, product_id=10, url="https://cdn.example/original.jpg", position=0)
    enhancement = ProductImageEnhancement(
        product_image_id=1,
        optimized_url="https://cdn.example/approved.webp",
        candidate_url="https://cdn.example/rejected.webp",
        status=STATUS_PENDING_APPROVAL,
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    session = FakeSession([FakeResult(rows=[(enhancement, image)])])

    discarded = await review_product_images(session, 10, [1], "reject", 7)

    assert enhancement.optimized_url == "https://cdn.example/approved.webp"
    assert enhancement.candidate_url is None
    assert enhancement.status == "rejected"
    assert discarded == ["https://cdn.example/rejected.webp"]


@pytest.mark.asyncio
async def test_review_rejects_stale_or_partial_selection_without_changes():
    image = ProductImage(id=1, product_id=10, url="https://cdn.example/original.jpg", position=0)
    enhancement = ProductImageEnhancement(
        product_image_id=1,
        candidate_url="https://cdn.example/candidate.webp",
        status="processing",
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    session = FakeSession([FakeResult(rows=[(enhancement, image)])])

    with pytest.raises(ImageEnhancementError, match="IMAGE_ENHANCEMENT_REVIEW_CONFLICT"):
        await review_product_images(session, 10, [1], "approve", 7)

    assert enhancement.candidate_url == "https://cdn.example/candidate.webp"


@pytest.mark.asyncio
async def test_review_requires_the_current_completed_generation_when_identity_is_supplied():
    image = ProductImage(id=1, product_id=10, url="https://cdn.example/original.jpg", position=0)
    enhancement = ProductImageEnhancement(
        product_image_id=1,
        generation=2,
        candidate_url="https://cdn.example/candidate.webp",
        status=STATUS_PENDING_APPROVAL,
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    job = ProductImageJob(
        id=22,
        enhancement_id=1,
        generation=2,
        status=JOB_DONE,
        idempotency_key="b" * 64,
    )
    enhancement.jobs = [job]

    await review_product_images(
        FakeSession([FakeResult(rows=[(enhancement, image)])]),
        10,
        [1],
        "approve",
        7,
        expected_generations={1: 2},
        expected_job_ids={1: 22},
    )
    assert enhancement.status == STATUS_APPROVED

    stale_enhancement = ProductImageEnhancement(
        product_image_id=1,
        generation=3,
        candidate_url="https://cdn.example/next.webp",
        status=STATUS_PENDING_APPROVAL,
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    stale_enhancement.jobs = [job]
    with pytest.raises(ImageEnhancementError, match="IMAGE_ENHANCEMENT_REVIEW_CONFLICT"):
        await review_product_images(
            FakeSession([FakeResult(rows=[(stale_enhancement, image)])]),
            10,
            [1],
            "approve",
            7,
            expected_generations={1: 3},
            expected_job_ids={1: 22},
        )


def enhancement_values(**overrides):
    values = {
        "image_enhancement_enabled": True,
        "image_enhancement_worker_enabled": True,
        "image_enhancement_model": "gemini-3.1-flash-lite-image",
        "image_enhancement_prompt": "Create a faithful square catalog image",
        "image_enhancement_batch_enabled": False,
        "image_enhancement_batch_poll_interval_seconds": 30,
        "image_enhancement_batch_max_age_hours": 26,
        "image_enhancement_input_max_dimension": 1024,
        "image_enhancement_output_size": 1200,
        "image_enhancement_quality": 88,
        "image_enhancement_max_attempts": 3,
    }
    values.update(overrides)
    return values


async def async_value(value):
    return value


@pytest.mark.asyncio
@pytest.mark.parametrize(("enabled", "api_key"), [(False, "key"), (True, "")])
async def test_enqueue_skips_when_feature_or_credentials_are_unavailable(
    monkeypatch, enabled, api_key
):
    monkeypatch.setattr(
        image_enhancement,
        "get_values",
        lambda _db: async_value(enhancement_values(image_enhancement_enabled=enabled)),
    )
    monkeypatch.setattr(image_enhancement, "get_gemini_api_key", lambda _db: async_value(api_key))
    assert await enqueue_product_images(enqueue_session([]), 1) == 0


@pytest.mark.asyncio
async def test_enqueue_allows_mai_entra_authentication_without_api_key(monkeypatch):
    monkeypatch.setattr(
        image_enhancement,
        "get_values",
        lambda _db: async_value(enhancement_values(image_enhancement_model="mai-image-2-5-flash")),
    )
    monkeypatch.setattr(
        image_enhancement, "get_image_provider_api_key", lambda _db, _model: async_value("")
    )
    monkeypatch.setattr(image_enhancement.settings, "azure_mai_use_entra_id", True)
    image = ProductImage(id=1, product_id=7, url="https://cdn.test/source.jpg", position=0)
    session = enqueue_session([FakeResult(rows=[image]), FakeResult(None)])

    assert await enqueue_product_images(session, 7, image_ids=[1]) == 1


@pytest.mark.asyncio
async def test_enqueue_creates_new_enhancement_and_idempotent_job(monkeypatch):
    monkeypatch.setattr(
        image_enhancement, "get_values", lambda _db: async_value(enhancement_values())
    )
    monkeypatch.setattr(image_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))
    image = ProductImage(id=1, product_id=7, url="https://cdn.test/source.jpg", position=0)
    session = enqueue_session([FakeResult(rows=[image]), FakeResult(None)])

    queued = await enqueue_product_images(session, 7, image_ids=[1])

    assert queued == 1
    assert any(isinstance(item, ProductImageEnhancement) for item in session.added)
    assert any(isinstance(item, ProductImageJob) for item in session.added)


@pytest.mark.asyncio
async def test_enqueue_skips_active_work_and_replays_failed_work(monkeypatch):
    monkeypatch.setattr(
        image_enhancement, "get_values", lambda _db: async_value(enhancement_values())
    )
    monkeypatch.setattr(image_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))
    image = ProductImage(id=1, product_id=7, url="https://cdn.test/source.jpg", position=0)
    enhancement = ProductImageEnhancement(
        id=2,
        product_image_id=1,
        source_sha256="a" * 64,
        status=STATUS_QUEUED,
        model="old-model",
        prompt_version="old",
        attempts=2,
    )
    image.enhancement = enhancement
    assert await enqueue_product_images(enqueue_session([FakeResult(rows=[image])]), 7) == 0

    enhancement.status = STATUS_FAILED
    existing_job = ProductImageJob(
        id=3,
        enhancement_id=2,
        idempotency_key="existing",
        status=JOB_FAILED,
        attempts=3,
    )
    session = enqueue_session([FakeResult(rows=[image]), FakeResult(existing_job)])
    assert await enqueue_product_images(session, 7, force=True) == 1
    assert enhancement.status == STATUS_QUEUED
    assert enhancement.attempts == 0
    assert existing_job.status == JOB_FAILED
    assert existing_job.attempts == 3
    replay = next(item for item in session.added if isinstance(item, ProductImageJob))
    assert replay.replay_of_job_id == existing_job.id
    assert replay.status == STATUS_QUEUED
    assert replay.generation == 2


@pytest.mark.asyncio
async def test_force_replay_rejects_unresolved_uncertain_dispatch(monkeypatch):
    monkeypatch.setattr(
        image_enhancement, "get_values", lambda _db: async_value(enhancement_values())
    )
    monkeypatch.setattr(image_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))
    image = ProductImage(id=1, product_id=7, url="https://cdn.test/source.jpg", position=0)
    enhancement = ProductImageEnhancement(
        id=2,
        product_image_id=1,
        generation=3,
        source_sha256="a" * 64,
        status=STATUS_FAILED,
        model="old-model",
        prompt_version="old",
    )
    uncertain_job = ProductImageJob(
        id=3,
        enhancement_id=2,
        generation=3,
        idempotency_key="uncertain",
        status=JOB_FAILED,
        dispatch_status=DISPATCH_UNCERTAIN,
        last_error="IMAGE_DISPATCH_UNCERTAIN",
    )
    enhancement.jobs = [uncertain_job]
    image.enhancement = enhancement
    session = enqueue_session([FakeResult(rows=[image])])

    with pytest.raises(ImageEnhancementError, match="IMAGE_DISPATCH_UNCERTAIN"):
        await enqueue_product_images(session, 7, force=True)

    assert session.added == []
    assert enhancement.status == STATUS_FAILED
    assert enhancement.generation == 3


@pytest.mark.asyncio
async def test_force_replay_does_not_supersede_an_active_provider_attempt(monkeypatch):
    monkeypatch.setattr(
        image_enhancement, "get_values", lambda _db: async_value(enhancement_values())
    )
    monkeypatch.setattr(image_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))
    image = ProductImage(id=11, product_id=7, url="https://cdn.test/active.jpg", position=0)
    enhancement = ProductImageEnhancement(
        id=12,
        product_image_id=image.id,
        generation=4,
        source_sha256="a" * 64,
        status=STATUS_PROCESSING,
        model="gemini-3.1-flash-lite-image",
        prompt_version="old",
    )
    active_job = ProductImageJob(
        id=13,
        enhancement_id=enhancement.id,
        generation=4,
        idempotency_key="active",
        status=JOB_PROVIDER_PENDING,
        provider_batch_name="batches/active",
    )
    enhancement.jobs = [active_job]
    image.enhancement = enhancement

    queued = await enqueue_product_images(
        enqueue_session([FakeResult(rows=[image])]),
        image.product_id,
        force=True,
    )

    assert queued == 0
    assert active_job.status == JOB_PROVIDER_PENDING
    assert active_job.provider_batch_name == "batches/active"
    assert enhancement.generation == 4


@pytest.mark.asyncio
async def test_enhancement_status_serializes_images_with_and_without_state():
    original = ProductImage(id=1, product_id=7, url="https://cdn.test/one.jpg", position=0)
    enhanced = ProductImage(id=2, product_id=7, url="https://cdn.test/two.jpg", position=1)
    enhanced.enhancement = ProductImageEnhancement(
        product_image_id=2,
        source_sha256="a" * 64,
        status=STATUS_APPROVED,
        model="gemini-3.1-flash-lite-image",
        prompt_version="test",
        optimized_url="https://cdn.test/two.webp",
        attempts=2,
        reviewed_by=9,
    )
    rows = await enhancement_status(FakeSession([FakeResult(rows=[original, enhanced])]), 7)
    assert rows[0]["status"] == "not_started"
    assert rows[0]["attempts"] == 0
    assert rows[1]["optimizedUrl"] == "https://cdn.test/two.webp"
    assert rows[1]["reviewedBy"] == 9


class HttpResponse:
    def __init__(self, status_code=200, content=b"image", content_type="image/png"):
        self.status_code = status_code
        self.content = content
        self.headers = {"content-type": content_type}


class HttpClient:
    def __init__(self, response):
        self.response = response

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    async def get(self, _url):
        return self.response


@pytest.mark.asyncio
async def test_original_download_rejects_unsafe_or_unavailable_sources(monkeypatch):
    with pytest.raises(ImageEnhancementError, match="SOURCE_IMAGE_UNAVAILABLE"):
        await _download_original("s3://private/source.jpg")

    async def unavailable_client(*_args, **_kwargs):
        return HttpClient(HttpResponse(status_code=503))

    monkeypatch.setattr(image_enhancement, "get_http_client", unavailable_client)
    with pytest.raises(ImageEnhancementError, match="SOURCE_IMAGE_UNAVAILABLE"):
        await _download_original("https://cdn.test/source.jpg")

    async def oversized_client(*_args, **_kwargs):
        return HttpClient(HttpResponse(content=b"x" * (15 * 1024 * 1024 + 1)))

    monkeypatch.setattr(image_enhancement, "get_http_client", oversized_client)
    with pytest.raises(ImageEnhancementError, match="SOURCE_IMAGE_UNAVAILABLE"):
        await _download_original("https://cdn.test/source.jpg")


@pytest.mark.asyncio
async def test_original_download_detects_image_format_instead_of_trusting_header(monkeypatch):
    source = io.BytesIO()
    Image.new("RGB", (20, 20), "white").save(source, format="PNG")

    async def png_client(*_args, **_kwargs):
        return HttpClient(
            HttpResponse(content=source.getvalue(), content_type="text/plain; charset=utf-8")
        )

    monkeypatch.setattr(image_enhancement, "get_http_client", png_client)
    data, content_type = await _download_original("http://cdn.test/source")
    assert data == source.getvalue()
    assert content_type == "image/png"


def test_generated_image_handles_base64_and_missing_candidates():
    encoded = base64.b64encode(b"decoded-image").decode()
    response = type(
        "Generated",
        (),
        {
            "candidates": [
                type(
                    "Candidate",
                    (),
                    {
                        "content": type(
                            "Content",
                            (),
                            {
                                "parts": [
                                    type(
                                        "Part",
                                        (),
                                        {"inline_data": type("Data", (), {"data": encoded})()},
                                    )()
                                ]
                            },
                        )()
                    },
                )()
            ]
        },
    )()
    assert extract_generated_image(response) == b"decoded-image"
    with pytest.raises(ImageEnhancementError, match="MODEL_RETURNED_NO_IMAGE"):
        extract_generated_image(type("Empty", (), {"candidates": None})())


def test_web_output_rejects_invalid_provider_bytes():
    with pytest.raises(ImageEnhancementError, match="MODEL_RETURNED_INVALID_IMAGE"):
        prepare_web_image(b"not-an-image", 1200, 88)


@pytest.mark.asyncio
async def test_optimized_upload_and_cleanup_cover_success_and_provider_failure(monkeypatch):
    calls = []

    async def successful_thread_call(function, **kwargs):
        calls.append((function, kwargs))

    monkeypatch.setattr(image_enhancement, "run_in_threadpool", successful_thread_call)
    uploaded = await _upload_optimized(b"webp")
    assert uploaded.startswith(settings.rustfs_public_url.rstrip("/") + "/products/optimized/")

    await delete_derived_asset("https://elsewhere.test/file.webp")
    await delete_derived_asset(
        f"{settings.rustfs_public_url.rstrip('/')}/products/original/file.jpg"
    )
    await delete_derived_asset(uploaded)
    assert len(calls) == 2

    async def failed_thread_call(*_args, **_kwargs):
        raise ClientError({"Error": {"Code": "AccessDenied", "Message": "denied"}}, "PutObject")

    monkeypatch.setattr(image_enhancement, "run_in_threadpool", failed_thread_call)
    with pytest.raises(ImageEnhancementError, match="OPTIMIZED_IMAGE_STORAGE_FAILED"):
        await _upload_optimized(b"webp")
    await delete_derived_asset(uploaded)


@pytest.mark.asyncio
async def test_generation_requires_key_and_extracts_model_response(monkeypatch):
    with pytest.raises(ImageEnhancementError, match="IMAGE_MODEL_NOT_ALLOWED"):
        await _generate_image(b"image", "image/png", "model", "", "prompt")

    monkeypatch.setattr(
        image_enhancement,
        "generate_gemini_image",
        lambda *_args: async_value(b"generated-image"),
    )
    assert (
        await _generate_image(b"image", "image/png", "model", "key", "prompt") == b"generated-image"
    )

    async def provider_failure(*_args):
        raise ImageEnhancementError("GEMINI_RATE_LIMITED")

    monkeypatch.setattr(image_enhancement, "generate_gemini_image", provider_failure)
    with pytest.raises(ImageEnhancementError, match="GEMINI_RATE_LIMITED"):
        await _generate_image(b"image", "image/png", "model", "key", "prompt")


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


def make_job(attempts=1):
    image = ProductImage(id=1, product_id=7, url="https://cdn.test/source.jpg", position=0)
    enhancement = ProductImageEnhancement(
        id=2,
        product_image_id=1,
        source_sha256="a" * 64,
        status=STATUS_QUEUED,
        model="gemini-3.1-flash-lite-image",
        prompt_version="test",
        attempts=attempts,
        candidate_url="https://cdn.test/previous.webp",
    )
    enhancement.product_image = image
    job = ProductImageJob(
        id=3,
        enhancement_id=2,
        idempotency_key="job-key",
        status=STATUS_QUEUED,
        attempts=attempts,
    )
    job.enhancement = enhancement
    return job, enhancement


@pytest.mark.asyncio
async def test_process_job_commits_candidate_and_removes_superseded_asset(monkeypatch):
    job, enhancement = make_job()
    session = WorkerSession([FakeResult(job)])
    deleted = []
    monkeypatch.setattr(
        image_enhancement, "get_values", lambda _db: async_value(enhancement_values())
    )
    monkeypatch.setattr(image_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))
    monkeypatch.setattr(
        image_enhancement, "_download_original", lambda _url: async_value((b"source", "image/png"))
    )
    monkeypatch.setattr(
        image_enhancement, "prepare_gemini_input", lambda data, _size: (data, "image/png")
    )
    monkeypatch.setattr(
        image_enhancement, "_generate_image", lambda *_args: async_value(b"generated")
    )
    monkeypatch.setattr(
        image_enhancement,
        "get_image_generation_evidence",
        lambda: ImageGenerationEvidence(
            provider="google-gemini",
            executed_model="gemini-3.1-flash-lite-image",
            provider_model="gemini-3.1-flash-lite-image-001",
        ),
    )
    monkeypatch.setattr(
        image_enhancement, "prepare_web_image", lambda *_args: (b"webp", 1200, 1200)
    )
    monkeypatch.setattr(
        image_enhancement,
        "_upload_optimized",
        lambda _data: async_value("https://cdn.test/new.webp"),
    )
    monkeypatch.setattr(
        image_enhancement,
        "delete_derived_asset",
        lambda url: deleted.append(url) or async_value(None),
    )

    await _process_job(session, job.id)

    assert job.status == JOB_DONE
    assert enhancement.status == STATUS_PENDING_APPROVAL
    assert enhancement.candidate_url == "https://cdn.test/new.webp"
    assert job.model == "gemini-3.1-flash-lite-image"
    assert job.provider == "google-gemini"
    assert job.executed_model == "gemini-3.1-flash-lite-image"
    assert job.provider_model == "gemini-3.1-flash-lite-image-001"
    assert job.model_verification_status == "verified"
    assert deleted == ["https://cdn.test/previous.webp"]
    # One commit closes the pre-I/O transaction, one records dispatch, and the
    # final commit publishes the candidate.
    assert session.commits == 3


@pytest.mark.asyncio
async def test_process_job_persists_batch_reference_before_polling(monkeypatch):
    job, enhancement = make_job()
    session = WorkerSession([FakeResult(job)])
    submitted = datetime(2026, 8, 27, tzinfo=timezone.utc)
    monkeypatch.setattr(image_enhancement, "_utcnow", lambda: submitted)
    monkeypatch.setattr(
        image_enhancement,
        "get_values",
        lambda _db: async_value(enhancement_values(image_enhancement_batch_enabled=True)),
    )
    monkeypatch.setattr(image_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))
    monkeypatch.setattr(
        image_enhancement, "_download_original", lambda _url: async_value((b"source", "image/png"))
    )
    monkeypatch.setattr(
        image_enhancement, "prepare_gemini_input", lambda data, _size: (data, "image/webp")
    )
    monkeypatch.setattr(
        image_enhancement,
        "submit_gemini_batch",
        lambda *_args, **_kwargs: async_value("batches/product-3"),
    )

    await _process_job(session, job.id)

    assert job.status == JOB_PROVIDER_PENDING
    assert job.provider_batch_name == "batches/product-3"
    assert job.provider_batch_submitted_at == submitted
    assert enhancement.status == "queued"
    # The provider reference is committed only after the pre-I/O and
    # dispatch-boundary commits have completed.
    assert session.commits == 3


@pytest.mark.asyncio
async def test_process_job_finishes_existing_batch_without_redownloading_source(monkeypatch):
    job, enhancement = make_job()
    job.provider_batch_name = "batches/product-3"
    job.provider_batch_submitted_at = datetime.now(timezone.utc)
    session = WorkerSession([FakeResult(job)])
    monkeypatch.setattr(
        image_enhancement,
        "get_values",
        lambda _db: async_value(enhancement_values(image_enhancement_batch_enabled=True)),
    )
    monkeypatch.setattr(image_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))
    monkeypatch.setattr(
        image_enhancement,
        "poll_gemini_batch",
        lambda *_args: async_value(type("Poll", (), {"pending": False, "image": b"generated"})()),
    )
    monkeypatch.setattr(
        image_enhancement,
        "_download_original",
        lambda _url: pytest.fail("persisted batches must not re-download the source"),
    )
    monkeypatch.setattr(
        image_enhancement, "prepare_web_image", lambda *_args: (b"webp", 1024, 1024)
    )
    monkeypatch.setattr(
        image_enhancement,
        "_upload_optimized",
        lambda _data: async_value("https://cdn.test/new.webp"),
    )
    monkeypatch.setattr(image_enhancement, "delete_derived_asset", lambda _url: async_value(None))

    await _process_job(session, job.id)

    assert job.status == JOB_DONE
    assert enhancement.status == STATUS_PENDING_APPROVAL
    assert enhancement.candidate_url == "https://cdn.test/new.webp"


@pytest.mark.asyncio
async def test_worker_poll_claim_does_not_increment_provider_submission_attempts(monkeypatch):
    job, enhancement = make_job(attempts=1)
    job.status = JOB_PROVIDER_PENDING
    job.provider_batch_name = "batches/product-3"
    session = WorkerSession(
        [FakeResult(job)], {(ProductImageEnhancement, enhancement.id): enhancement}
    )
    monkeypatch.setattr(
        image_enhancement, "get_values", lambda _db: async_value(enhancement_values())
    )
    monkeypatch.setattr(image_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))
    monkeypatch.setattr(image_enhancement, "_process_job", lambda *_args: async_value(None))

    assert await process_one_available_job(session) is True
    assert job.attempts == 1


@pytest.mark.asyncio
@pytest.mark.parametrize(("attempts", "expected_status"), [(1, STATUS_QUEUED), (3, STATUS_FAILED)])
async def test_process_job_rolls_back_and_retries_or_exhausts(
    monkeypatch, attempts, expected_status
):
    job, enhancement = make_job(attempts)
    session = WorkerSession(
        [FakeResult(job)],
        {(ProductImageJob, job.id): job, (ProductImageEnhancement, enhancement.id): enhancement},
    )
    monkeypatch.setattr(
        image_enhancement, "get_values", lambda _db: async_value(enhancement_values())
    )
    monkeypatch.setattr(
        image_enhancement, "_download_original", lambda _url: async_value((b"source", "image/png"))
    )
    monkeypatch.setattr(
        image_enhancement, "prepare_gemini_input", lambda data, _size: (data, "image/png")
    )

    async def fail_generation(*_args):
        raise ImageEnhancementError(
            "MODEL_UNAVAILABLE",
            {
                "stage": "provider_request",
                "provider": "google-gemini",
                "provider_http_status": 503,
                "provider_duration_ms": 45,
            },
        )

    monkeypatch.setattr(image_enhancement, "_generate_image", fail_generation)
    monkeypatch.setattr(image_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))

    await _process_job(session, job.id)

    assert session.rollbacks == 1
    assert job.status == (JOB_FAILED if expected_status == STATUS_FAILED else STATUS_QUEUED)
    assert enhancement.status == expected_status
    assert enhancement.source_sha256
    assert enhancement.last_error == "MODEL_UNAVAILABLE"
    assert job.diagnostics[-1]["errorCode"] == "MODEL_UNAVAILABLE"
    assert job.diagnostics[-1]["providerHttpStatus"] == 503
    assert job.diagnostics[-1]["providerDurationMs"] == 45


@pytest.mark.asyncio
async def test_process_job_does_not_retry_permanent_provider_auth_failure(monkeypatch):
    job, enhancement = make_job(attempts=1)
    session = WorkerSession(
        [FakeResult(job)],
        {(ProductImageJob, job.id): job, (ProductImageEnhancement, enhancement.id): enhancement},
    )
    monkeypatch.setattr(
        image_enhancement, "get_values", lambda _db: async_value(enhancement_values())
    )
    monkeypatch.setattr(
        image_enhancement, "_download_original", lambda _url: async_value((b"source", "image/png"))
    )
    monkeypatch.setattr(
        image_enhancement, "prepare_gemini_input", lambda data, _size: (data, "image/png")
    )

    async def fail_generation(*_args):
        raise ImageEnhancementError("GEMINI_AUTH_FAILED")

    monkeypatch.setattr(image_enhancement, "_generate_image", fail_generation)
    monkeypatch.setattr(image_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))

    await _process_job(session, job.id)

    assert job.status == JOB_FAILED
    assert enhancement.status == STATUS_FAILED
    assert enhancement.last_error == "GEMINI_AUTH_FAILED"


@pytest.mark.asyncio
async def test_process_job_failure_does_not_read_expired_image_after_rollback(monkeypatch):
    class ExpiringImage:
        def __init__(self):
            self.expired = False
            self.url = "https://cdn.test/source.jpg"
            self._id = 1
            self._product_id = 7

        @property
        def id(self):
            if self.expired:
                raise AssertionError("image attributes must not be read after rollback")
            return self._id

        @property
        def product_id(self):
            if self.expired:
                raise AssertionError("image attributes must not be read after rollback")
            return self._product_id

    job, enhancement = make_job()
    image = ExpiringImage()
    # Bypass SQLAlchemy's relationship instrumentation; this test only models
    # the expired scalar object that the async failure path must not revisit.
    enhancement.__dict__["product_image"] = image

    class ExpiringWorkerSession(WorkerSession):
        async def rollback(self):
            image.expired = True
            await super().rollback()

    session = ExpiringWorkerSession(
        [FakeResult(job)],
        {(ProductImageJob, job.id): job, (ProductImageEnhancement, enhancement.id): enhancement},
    )
    monkeypatch.setattr(
        image_enhancement, "get_values", lambda _db: async_value(enhancement_values())
    )

    async def fail_download(_url):
        raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")

    monkeypatch.setattr(image_enhancement, "_download_original", fail_download)

    await _process_job(session, job.id)

    assert job.status == STATUS_QUEUED
    assert enhancement.status == STATUS_QUEUED
    assert enhancement.last_error == "SOURCE_IMAGE_UNAVAILABLE"
    # Failure persistence is a separate transaction from the pre-I/O commit.
    assert session.commits == 2


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "values",
    [
        enhancement_values(image_enhancement_enabled=False),
        enhancement_values(image_enhancement_worker_enabled=False),
    ],
)
async def test_worker_skips_when_any_runtime_gate_is_closed(monkeypatch, values):
    monkeypatch.setattr(image_enhancement, "get_values", lambda _db: async_value(values))
    assert await process_one_available_job(FakeSession([])) is False


@pytest.mark.asyncio
async def test_worker_handles_empty_queue_and_missing_enhancement(monkeypatch):
    monkeypatch.setattr(
        image_enhancement, "get_values", lambda _db: async_value(enhancement_values())
    )
    monkeypatch.setattr(image_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))
    assert await process_one_available_job(FakeSession([FakeResult(None)])) is False

    job, _enhancement = make_job()
    # Model the result of a genuinely missing enhancement row.  A hydrated
    # relationship is authoritative when the claim query returns one; using a
    # job that still points at an enhancement would contradict the scenario
    # and would allow a real worker to continue with a stale target.
    job.enhancement = None
    session = WorkerSession([FakeResult(job)], {})
    assert await process_one_available_job(session) is True
    assert job.status == "superseded"
    assert session.commits == 1


@pytest.mark.asyncio
async def test_worker_fences_deleted_source_and_clears_enhancement_lease(monkeypatch):
    job, enhancement = make_job()
    enhancement.leased_until = datetime(2026, 8, 27, tzinfo=timezone.utc)
    enhancement.product_image.deleted_at = datetime(2026, 8, 28, tzinfo=timezone.utc)
    session = WorkerSession([FakeResult(job)])
    monkeypatch.setattr(
        image_enhancement, "get_values", lambda _db: async_value(enhancement_values())
    )

    assert await process_one_available_job(session) is True
    assert job.status == "superseded"
    assert enhancement.leased_until is None
    assert session.commits == 1


@pytest.mark.asyncio
async def test_worker_claims_enhancement_and_dispatches_processing(monkeypatch):
    job, enhancement = make_job()
    session = WorkerSession(
        [FakeResult(job)], {(ProductImageEnhancement, enhancement.id): enhancement}
    )
    dispatched = []
    from datetime import datetime, timezone

    claimed_at = datetime(2026, 8, 15, tzinfo=timezone.utc)
    monkeypatch.setattr(image_enhancement, "_utcnow", lambda: claimed_at)
    monkeypatch.setattr(
        image_enhancement, "get_values", lambda _db: async_value(enhancement_values())
    )
    monkeypatch.setattr(image_enhancement, "get_gemini_api_key", lambda _db: async_value("key"))
    monkeypatch.setattr(
        image_enhancement,
        "_process_job",
        lambda _db, job_id, *_args: dispatched.append(job_id) or async_value(None),
    )

    assert await process_one_available_job(session) is True
    assert job.status == "processing"
    assert enhancement.status == "processing"
    assert job.locked_until == claimed_at.replace(second=0) + image_enhancement.timedelta(
        seconds=120
    )
    assert dispatched == [job.id]


def enqueue_session(results, *, active=True):
    from app.modules.catalog.models import Product

    return FakeSession(
        [
            FakeResult(
                Product(
                    id=7,
                    sku="QUEUE",
                    name="Queue",
                    category="Beverages",
                    price=1,
                    stock=0,
                    active=active,
                )
            ),
            *results,
        ]
    )


@pytest.mark.asyncio
async def test_archived_product_cannot_enqueue_paid_work(monkeypatch):
    async def forbidden(*args):
        raise AssertionError("archived products cannot resolve a paid provider")

    monkeypatch.setattr(image_enhancement, "get_values", forbidden)
    assert await enqueue_product_images(enqueue_session([], active=False), 7, force=True) == 0
