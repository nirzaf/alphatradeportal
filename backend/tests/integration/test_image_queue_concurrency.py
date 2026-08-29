import asyncio

import pytest
from sqlalchemy import select, text

from app.database import async_session
from app.modules.catalog import image_enhancement
from app.modules.catalog.image_enhancement import enqueue_product_images
from app.modules.media.media_enhancement import enqueue_media_asset
from app.modules.media.models import MediaAsset, MediaAssetJob
from app.platform.observability.worker_heartbeat import WorkerHeartbeat, touch_worker_heartbeat
from app.platform.storage.image_processing import storage_object_is_referenced


pytestmark = pytest.mark.integration


def enhancement_values() -> dict[str, object]:
    return {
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


async def _enqueue_product_once(product_id: int, image_id: int) -> int:
    async with async_session() as session:
        queued = await enqueue_product_images(session, product_id, image_ids=[image_id])
        await session.commit()
        return queued


async def _enqueue_media_once(asset_id: int) -> int | None:
    async with async_session() as session:
        asset = (
            await session.execute(
                select(MediaAsset).where(MediaAsset.id == asset_id)
            )
        ).scalar_one()
        job_id = await enqueue_media_asset(
            session,
            asset,
            model="gemini-3.1-flash-lite-image",
            execution_values=enhancement_values(),
        )
        await session.commit()
        return job_id


@pytest.mark.asyncio
async def test_concurrent_product_enqueue_creates_one_active_attempt(monkeypatch):
    async def values(_db):
        return enhancement_values()

    async def provider_key(_db, _model):
        return "integration-only-key"

    monkeypatch.setattr(image_enhancement, "get_values", values)
    monkeypatch.setattr(image_enhancement, "_get_provider_api_key", provider_key)

    async with async_session() as session:
        image_id, product_id = (
            await session.execute(
                text(
                    "SELECT id, product_id FROM product_images "
                    "WHERE url = 'https://cdn.example.test/int-tea-back.jpg'"
                )
            )
        ).one()

    outcomes = await asyncio.gather(
        *(_enqueue_product_once(product_id, image_id) for _ in range(12)),
        return_exceptions=True,
    )

    errors = [outcome for outcome in outcomes if isinstance(outcome, Exception)]
    assert errors == []
    assert sum(outcome for outcome in outcomes if isinstance(outcome, int)) == 1

    async with async_session() as session:
        # Use a direct query for the FK lookup so this assertion remains clear
        # across PostgreSQL's BigInteger identity representation.
        active_count = await session.scalar(
            text(
                "SELECT count(*) FROM product_image_jobs jobs "
                "JOIN product_image_enhancements enhancements "
                "ON enhancements.id = jobs.enhancement_id "
                "WHERE enhancements.product_image_id = :image_id "
                "AND jobs.status IN ('queued', 'processing', 'provider_pending')"
            ),
            {"image_id": image_id},
        )
        assert active_count == 1


@pytest.mark.asyncio
async def test_concurrent_media_enqueue_uses_asset_lock_and_one_active_attempt():
    async with async_session.begin() as session:
        asset_id = await session.scalar(
            text(
                "INSERT INTO media_assets "
                "(filename, object_key, public_url, mime_type, size_bytes, status, enhancement_status) "
                "VALUES (:filename, :object_key, :public_url, 'image/png', 100, 'active', 'not_started') "
                "RETURNING id"
            ),
            {
                "filename": "queue-race.png",
                "object_key": "media/queue-race.png",
                "public_url": "https://cdn.example.test/queue-race.png",
            },
        )

    outcomes = await asyncio.gather(
        *(_enqueue_media_once(asset_id) for _ in range(12)),
        return_exceptions=True,
    )

    errors = [outcome for outcome in outcomes if isinstance(outcome, Exception)]
    assert errors == []
    job_ids = [outcome for outcome in outcomes if isinstance(outcome, int)]
    assert len(set(job_ids)) == 1

    async with async_session() as session:
        jobs = (
            await session.execute(
                select(MediaAssetJob).where(MediaAssetJob.media_asset_id == asset_id)
            )
        ).scalars().all()
        active_jobs = [
            job for job in jobs
            if job.status in {"queued", "processing", "provider_pending"}
        ]
        assert len(jobs) == 1
        assert len(active_jobs) == 1


@pytest.mark.asyncio
async def test_worker_heartbeat_is_durable_and_idempotent():
    worker_name = "integration-queue-worker"
    await touch_worker_heartbeat("media", worker_name=worker_name)
    await touch_worker_heartbeat("media", worker_name=worker_name)

    async with async_session() as session:
        heartbeat = await session.get(WorkerHeartbeat, worker_name)

    assert heartbeat is not None
    assert heartbeat.worker_group == "media"


@pytest.mark.asyncio
async def test_original_media_reservation_lifecycle_is_allowed_by_cleanup_constraint():
    """The upload path must be able to reserve and then attach an original.

    This is intentionally exercised against PostgreSQL rather than a fake
    session. Migration 045 widens the legacy cleanup check to include the
    reservation states used around an object-storage upload.
    """
    object_key = "media/integration-reservation.png"
    async with async_session.begin() as session:
        await session.execute(
            text(
                "INSERT INTO derived_asset_cleanup_jobs "
                "(object_key, object_kind, status) "
                "VALUES (:object_key, 'original', 'reserved')"
            ),
            {"object_key": object_key},
        )
        await session.execute(
            text(
                "UPDATE derived_asset_cleanup_jobs "
                "SET status = 'attached' "
                "WHERE object_key = :object_key"
            ),
            {"object_key": object_key},
        )

    async with async_session() as session:
        lifecycle_status = await session.scalar(
            text(
                "SELECT status FROM derived_asset_cleanup_jobs "
                "WHERE object_key = :object_key"
            ),
            {"object_key": object_key},
        )

    assert lifecycle_status == "attached"


@pytest.mark.asyncio
async def test_cleanup_reference_guard_protects_product_approved_derivative():
    """A product-approved derivative remains protected from cleanup."""
    async with async_session() as session:
        referenced = await storage_object_is_referenced(
            session,
            "products/optimized/int-tea-approved.webp",
            "https://cdn.example.test/int-tea-approved.webp",
            object_kind="derived",
        )

    assert referenced is True
