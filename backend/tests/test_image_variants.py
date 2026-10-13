import asyncio
import io
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.modules.catalog import image_variants
from app.modules.catalog.image_variants import (
    VARIANT_WIDTHS,
    _variant_object_key,
    build_responsive_variants,
    build_webp_variants,
)
from app.modules.catalog.models import DerivedAssetCleanupJob, ProductImage
from app.platform.storage.image_processing import is_safe_storage_object_key
from PIL import Image
from sqlalchemy.dialects import postgresql


class Result:
    def __init__(self, *, value=None, rows=None, rowcount=1):
        self.value = value
        self.rows = list(rows or [])
        self.rowcount = rowcount

    def scalar_one_or_none(self):
        return self.value

    def scalars(self):
        return self

    def all(self):
        return self.rows


class Session:
    def __init__(self, results=(), *, objects=None):
        self.results = list(results)
        self.objects = objects or {}
        self.commits = 0
        self.statements = []

    async def execute(self, statement, *_args, **_kwargs):
        self.statements.append(statement)
        return self.results.pop(0) if self.results else Result()

    async def commit(self):
        self.commits += 1

    async def rollback(self):
        pass

    async def get(self, model, object_id):
        return self.objects.get((model, object_id))


def test_original_cleanup_keys_cannot_target_derived_namespaces():
    assert is_safe_storage_object_key("media/1/original.png", object_kind="original")
    assert is_safe_storage_object_key("catalog/item.jpg", object_kind="original")
    assert is_safe_storage_object_key("products/source.jpg", object_kind="original")
    assert not is_safe_storage_object_key("media/optimized/1.webp", object_kind="original")
    assert not is_safe_storage_object_key("products/optimized/1.webp", object_kind="original")
    assert not is_safe_storage_object_key("products/variants/1/a/320.webp", object_kind="original")


class SessionContext:
    def __init__(self, session):
        self.session = session

    async def __aenter__(self):
        return self.session

    async def __aexit__(self, *_args):
        return False


def install_sessions(monkeypatch, *sessions):
    remaining = list(sessions)
    monkeypatch.setattr(image_variants, "async_session", lambda: SessionContext(remaining.pop(0)))


def test_responsive_variants_are_bounded_webp_images():
    source = io.BytesIO()
    Image.new("RGB", (1600, 800), "red").save(source, format="PNG")

    variants = build_webp_variants(source.getvalue())

    assert [width for width, _height, _content in variants] == list(VARIANT_WIDTHS)
    assert [height for _width, height, _content in variants] == [160, 320, 480]
    for width, height, content in variants:
        with Image.open(io.BytesIO(content)) as image:
            assert image.format == "WEBP"
            assert image.size == (width, height)


def test_responsive_variants_include_avif_and_webp_for_each_width():
    source = io.BytesIO()
    Image.new("RGB", (700, 350), "green").save(source, format="PNG")

    variants = build_responsive_variants(source.getvalue())

    assert [(mime_type, width) for mime_type, width, _height, _content in variants] == [
        (mime_type, width)
        for width in (320, 640, 700)
        for mime_type in ("image/avif", "image/webp")
    ]
    for mime_type, width, height, content in variants:
        with Image.open(io.BytesIO(content)) as image:
            assert image.format == ("AVIF" if mime_type == "image/avif" else "WEBP")
            assert image.size == (width, height)


def test_responsive_variants_reject_corrupt_sources():
    with pytest.raises(ValueError, match="IMAGE_VARIANT_SOURCE_INVALID"):
        build_webp_variants(b"not-an-image")


def test_responsive_variants_reject_animated_sources_over_the_frame_limit():
    output = io.BytesIO()
    frames = [Image.new("RGB", (32, 32), color=(index, 0, 0)) for index in range(17)]
    frames[0].save(output, format="GIF", save_all=True, append_images=frames[1:], loop=0)

    with pytest.raises(ValueError, match="IMAGE_FRAME_LIMIT_EXCEEDED"):
        build_responsive_variants(output.getvalue())


def test_variant_keys_are_immutable_and_owned_by_one_product_image():
    first = _variant_object_key(41, "a" * 64, 320)
    second = _variant_object_key(42, "a" * 64, 320)

    assert first == f"products/variants/41/{'a' * 64}/320.webp"
    assert first != second
    assert _variant_object_key(41, "a" * 64, 320, "image/avif").endswith("/320.avif")


def test_small_sources_do_not_create_duplicate_width_variants():
    source = io.BytesIO()
    Image.new("RGB", (200, 100), "blue").save(source, format="PNG")

    variants = build_webp_variants(source.getvalue())

    assert [(width, height) for width, height, _content in variants] == [(200, 100)]


@pytest.mark.asyncio
async def test_generate_variant_batch_uploads_and_persists_sources(monkeypatch):
    image = ProductImage(
        id=7,
        product_id=3,
        url="https://cdn.example.test/source.png",
        position=0,
        responsive_sources=None,
        responsive_attempts=0,
        responsive_next_attempt_at=datetime.now(timezone.utc),
    )
    select_session = Session([Result(rows=[image])])
    update_session = Session([Result(value=image)])
    install_sessions(monkeypatch, select_session, update_session)
    monkeypatch.setattr(
        image_variants, "download_original_image", AsyncMock(return_value=(b"source", "image/png"))
    )
    monkeypatch.setattr(
        image_variants,
        "run_cpu_bound",
        AsyncMock(
            return_value=[
                ("image/avif", 320, 160, b"avif-320"),
                ("image/webp", 320, 160, b"webp-320"),
            ]
        ),
    )
    put_object = AsyncMock()

    async def run_threadpool(function, **kwargs):
        await put_object(**kwargs)

    monkeypatch.setattr(image_variants, "run_in_threadpool", run_threadpool)
    monkeypatch.setattr(
        image_variants, "get_s3_client", lambda: SimpleNamespace(put_object=object())
    )

    assert await image_variants.generate_variant_batch() == 1
    assert put_object.await_count == 2
    assert [source["type"] for source in image.responsive_sources] == ["image/avif", "image/webp"]
    assert image.responsive_source_url == "https://cdn.example.test/source.png"
    assert image.responsive_source_sha256
    assert image.responsive_attempts == 0
    assert update_session.commits == 1
    locked_query = str(update_session.statements[0].compile(dialect=postgresql.dialect()))
    assert "FOR UPDATE OF product_images" in locked_query


@pytest.mark.asyncio
async def test_generate_variant_batch_skips_changed_source_and_records_failure(monkeypatch):
    snapshot = ProductImage(
        id=9,
        product_id=3,
        url="https://cdn.example.test/original.png",
        position=0,
        responsive_sources=None,
        responsive_attempts=0,
        responsive_next_attempt_at=datetime.now(timezone.utc),
    )
    changed = ProductImage(
        id=9,
        product_id=3,
        url="https://cdn.example.test/replaced.png",
        position=0,
        responsive_sources=None,
        responsive_attempts=0,
        responsive_next_attempt_at=datetime.now(timezone.utc),
    )
    select_session = Session([Result(rows=[snapshot])])
    changed_session = Session([Result(value=changed)])
    install_sessions(monkeypatch, select_session, changed_session)
    monkeypatch.setattr(
        image_variants, "download_original_image", AsyncMock(return_value=(b"source", "image/png"))
    )
    monkeypatch.setattr(image_variants, "run_cpu_bound", AsyncMock(return_value=[]))

    assert await image_variants.generate_variant_batch() == 0
    assert changed.responsive_sources is None

    failed = ProductImage(
        id=10,
        product_id=3,
        url="https://cdn.example.test/failure.png",
        position=0,
        responsive_sources=None,
        responsive_attempts=0,
        responsive_next_attempt_at=datetime.now(timezone.utc),
    )
    failure_select = Session([Result(rows=[failed])])
    failure_update = Session(objects={(ProductImage, failed.id): failed})
    install_sessions(monkeypatch, failure_select, failure_update)
    monkeypatch.setattr(
        image_variants, "download_original_image", AsyncMock(side_effect=OSError("offline"))
    )
    monkeypatch.setattr(image_variants, "log_event", lambda **_kwargs: None)

    assert await image_variants.generate_variant_batch() == 0
    assert failed.responsive_last_error == "OSError"
    assert failed.responsive_attempts == 1
    assert failed.responsive_next_attempt_at is not None
    assert failure_update.commits == 1


@pytest.mark.asyncio
async def test_generate_variant_batch_cleans_derivatives_when_source_changes(monkeypatch):
    snapshot = ProductImage(
        id=14,
        product_id=3,
        url="https://cdn.example.test/original.png",
        position=0,
        responsive_sources=None,
        responsive_attempts=0,
        responsive_next_attempt_at=datetime.now(timezone.utc),
    )
    changed = ProductImage(
        id=14,
        product_id=3,
        url="https://cdn.example.test/replaced.png",
        position=0,
        responsive_sources=None,
        responsive_attempts=0,
        responsive_next_attempt_at=datetime.now(timezone.utc),
    )
    install_sessions(
        monkeypatch, Session([Result(rows=[snapshot])]), Session([Result(value=changed)])
    )
    monkeypatch.setattr(
        image_variants, "download_original_image", AsyncMock(return_value=(b"source", "image/png"))
    )
    monkeypatch.setattr(
        image_variants,
        "run_cpu_bound",
        AsyncMock(return_value=[("image/webp", 320, 160, b"webp-320")]),
    )
    monkeypatch.setattr(image_variants, "run_in_threadpool", AsyncMock())
    cleanup = AsyncMock()
    monkeypatch.setattr(image_variants, "enqueue_derived_asset_cleanup", cleanup)

    assert await image_variants.generate_variant_batch() == 0
    assert cleanup.await_count == 1


@pytest.mark.asyncio
async def test_cleanup_variant_batch_rejects_unsafe_keys_and_releases_claim(monkeypatch):
    job = DerivedAssetCleanupJob(
        id=4,
        object_key="not-a-derived-key",
        status="pending",
        attempts=0,
        available_at=datetime.now(timezone.utc),
    )
    claim = Session([Result(rows=[job])])
    update_session = Session(objects={(DerivedAssetCleanupJob, job.id): job})
    install_sessions(monkeypatch, claim, update_session)

    assert await image_variants.cleanup_variant_batch() == 0
    assert job.status == "pending"
    assert job.attempts == 1
    assert job.last_error == "ValueError"
    assert update_session.commits == 1


@pytest.mark.asyncio
async def test_cleanup_variant_batch_does_not_count_a_lost_claim_as_deleted(monkeypatch):
    job = DerivedAssetCleanupJob(
        id=5,
        object_key="products/variants/5/a/320.webp",
        status="pending",
        attempts=0,
        available_at=datetime.now(timezone.utc),
    )
    claim = Session([Result(rows=[job])])
    delete_row = Session([Result(rows=[]), Result(rows=[]), Result(rowcount=0)])
    install_sessions(monkeypatch, claim, delete_row)
    monkeypatch.setattr(
        image_variants, "storage_object_is_referenced", AsyncMock(return_value=False)
    )
    monkeypatch.setattr(image_variants, "run_in_threadpool", AsyncMock())
    monkeypatch.setattr(
        image_variants, "get_s3_client", lambda: SimpleNamespace(delete_object=object())
    )

    assert await image_variants.cleanup_variant_batch() == 0
    assert job.status == "processing"
    assert delete_row.commits == 0


@pytest.mark.asyncio
async def test_cleanup_variant_batch_deletes_and_retries_failed_objects(monkeypatch):
    now = datetime.now(timezone.utc)
    success = DerivedAssetCleanupJob(
        id=1,
        object_key="products/variants/1/a/320.webp",
        status="pending",
        attempts=0,
        available_at=now,
    )
    claim = Session([Result(rows=[success])])
    delete_row = Session([Result()])
    install_sessions(monkeypatch, claim, delete_row)

    async def successful_threadpool(_function, **_kwargs):
        return None

    monkeypatch.setattr(image_variants, "run_in_threadpool", successful_threadpool)
    monkeypatch.setattr(
        image_variants, "get_s3_client", lambda: SimpleNamespace(delete_object=object())
    )

    assert await image_variants.cleanup_variant_batch() == 1
    assert success.status == "deleted"
    assert claim.commits == 1
    assert delete_row.commits == 2

    failed = DerivedAssetCleanupJob(
        id=2,
        object_key="products/variants/2/a/320.webp",
        status="pending",
        attempts=0,
        available_at=now,
    )
    failed_claim = Session([Result(rows=[failed])])
    failed_update = Session(objects={(DerivedAssetCleanupJob, failed.id): failed})
    install_sessions(monkeypatch, failed_claim, failed_update)

    async def failing_threadpool(_function, **_kwargs):
        raise OSError("storage offline")

    monkeypatch.setattr(image_variants, "run_in_threadpool", failing_threadpool)

    assert await image_variants.cleanup_variant_batch() == 0
    assert failed.status == "pending"
    assert failed.claimed_at is None
    assert failed.attempts == 1
    assert failed.last_error == "OSError"
    assert failed_update.commits == 2


@pytest.mark.asyncio
async def test_cleanup_variant_batch_releases_claim_when_cancelled(monkeypatch):
    job = DerivedAssetCleanupJob(
        id=3,
        object_key="products/variants/3/a/320.webp",
        status="pending",
        attempts=0,
        available_at=datetime.now(timezone.utc),
    )
    claim = Session([Result(rows=[job])])
    release = Session(objects={(DerivedAssetCleanupJob, job.id): job})
    install_sessions(monkeypatch, claim, release)

    async def cancel_threadpool(_function, **_kwargs):
        raise asyncio.CancelledError

    monkeypatch.setattr(image_variants, "run_in_threadpool", cancel_threadpool)
    monkeypatch.setattr(
        image_variants, "get_s3_client", lambda: SimpleNamespace(delete_object=object())
    )

    with pytest.raises(asyncio.CancelledError):
        await image_variants.cleanup_variant_batch()
    assert job.status == "pending"
    assert job.claimed_at is None
    assert release.commits == 2


@pytest.mark.asyncio
async def test_image_variant_worker_uses_idle_and_busy_polling(monkeypatch):
    monkeypatch.setattr(image_variants, "generate_variant_batch", AsyncMock(side_effect=[1, 0]))
    monkeypatch.setattr(image_variants, "cleanup_variant_batch", AsyncMock(return_value=0))
    sleeps = []

    async def sleep(seconds):
        sleeps.append(seconds)
        if len(sleeps) == 2:
            raise asyncio.CancelledError

    monkeypatch.setattr(image_variants.asyncio, "sleep", sleep)
    with pytest.raises(asyncio.CancelledError):
        await image_variants.image_variant_worker_loop()
    assert sleeps == [0, 30]
