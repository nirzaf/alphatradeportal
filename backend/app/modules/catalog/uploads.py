"""Lifecycle operations for staged product image objects."""

from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.models import Product, StagedProductUpload
from app.platform.database.database import async_session
from app.platform.observability.observability import context as observability_context
from app.platform.observability.observability import get_context, log_event, new_correlation_id
from app.platform.settings.config import settings
from app.platform.storage.object_storage import delete_storage_object


async def delete_object(
    object_key: str,
    *,
    job_id: str | None = None,
    job_type: str = "product_upload_cleanup",
    attempt: int | None = None,
) -> bool:
    started = time.perf_counter()
    active_job_id = job_id or get_context().correlation_id
    success = await delete_storage_object(object_key)
    if success:
        log_event(
            action="product.upload.storage_deleted",
            status=200,
            level="INFO",
            status_code=200,
            message="Deleted staged object",
            component="product_uploads",
            duration_ms=round((time.perf_counter() - started) * 1000, 2),
            job_id=active_job_id,
            job_type=job_type,
            attempt=attempt,
            object_key=object_key,
        )
        return True
    else:
        log_event(
            action="product.upload.storage_delete_failed",
            status=200,
            level="WARN",
            status_code=200,
            message="Failed to delete staged object",
            component="product_uploads",
            job_id=active_job_id,
            job_type=job_type,
            attempt=attempt,
            object_key=object_key,
        )
        return False


async def claim_uploads(
    db: AsyncSession,
    *,
    actor_user_id: int,
    product: Product,
    upload_ids: list[str],
) -> list[str]:
    unique_ids = list(dict.fromkeys(upload_ids))
    if not unique_ids:
        return []
    now = datetime.now(timezone.utc)
    records = (
        (
            await db.execute(
                select(StagedProductUpload)
                .where(
                    StagedProductUpload.id.in_(unique_ids),
                    StagedProductUpload.actor_user_id == actor_user_id,
                    StagedProductUpload.status == "pending",
                )
                .with_for_update()
            )
        )
        .scalars()
        .all()
    )
    by_id = {record.id: record for record in records}
    if len(by_id) != len(unique_ids):
        from fastapi import HTTPException

        raise HTTPException(status_code=422, detail="INVALID_PRODUCT_UPLOAD")
    if any(
        (
            record.expires_at
            if record.expires_at.tzinfo
            else record.expires_at.replace(tzinfo=timezone.utc)
        )
        <= now
        for record in records
    ):
        from fastapi import HTTPException

        raise HTTPException(status_code=422, detail="EXPIRED_UPLOAD")
    log_event(
        action="product.upload.claim_started",
        status=200,
        level="DEBUG",
        status_code=200,
        message="Product upload claim started",
        actor_user_id=actor_user_id,
        product_id=product.id,
        requested_count=len(unique_ids),
        component="product_uploads",
    )
    claimed_at = datetime.now(timezone.utc)
    for upload_id in unique_ids:
        record = by_id[upload_id]
        record.status = "claimed"
        record.product_id = product.id
        record.claimed_at = claimed_at
    log_event(
        action="product.upload.claim_completed",
        status=200,
        level="INFO",
        status_code=200,
        message="Product uploads claimed",
        actor_user_id=actor_user_id,
        product_id=product.id,
        claimed_count=len(unique_ids),
        component="product_uploads",
    )
    return [by_id[upload_id].public_url for upload_id in unique_ids]


async def release_pending_uploads(
    db: AsyncSession, actor_user_id: int, upload_ids: list[str]
) -> int:
    unique_ids = list(dict.fromkeys(upload_ids))
    if not unique_ids:
        return 0
    records = (
        (
            await db.execute(
                select(StagedProductUpload).where(
                    StagedProductUpload.id.in_(unique_ids),
                    StagedProductUpload.actor_user_id == actor_user_id,
                    StagedProductUpload.status == "pending",
                )
            )
        )
        .scalars()
        .all()
    )
    released = 0
    log_event(
        action="product.upload.release_started",
        status=200,
        level="DEBUG",
        status_code=200,
        message="Product upload release started",
        actor_user_id=actor_user_id,
        requested_count=len(unique_ids),
        component="product_uploads",
    )
    for record in records:
        if await delete_object(record.object_key):
            await db.delete(record)
            released += 1
    log_event(
        action="product.upload.release_completed",
        status=200,
        level="INFO",
        status_code=200,
        message="Product uploads released",
        actor_user_id=actor_user_id,
        released=released,
        component="product_uploads",
    )
    return released


async def cleanup_expired_uploads(
    db: AsyncSession,
    *,
    job_id: str | None = None,
    job_type: str = "product_upload_cleanup",
    attempt: int | None = None,
    limit: int = 100,
) -> int:
    cleanup_id = job_id or get_context().correlation_id
    records = (
        (
            await db.execute(
                select(StagedProductUpload)
                .where(
                    StagedProductUpload.status == "pending",
                    StagedProductUpload.expires_at <= datetime.now(timezone.utc),
                )
                .order_by(StagedProductUpload.expires_at)
                .limit(limit)
                .with_for_update(skip_locked=True)
            )
        )
        .scalars()
        .all()
    )
    deleted = 0
    log_event(
        action="product.upload.cleanup_started",
        status=200,
        level="DEBUG",
        status_code=200,
        message="Product upload cleanup started",
        component="product_uploads",
        job_id=cleanup_id,
        job_type=job_type,
        attempt=attempt,
        limit=limit,
    )
    for record in records:
        if await delete_object(
            record.object_key, job_id=job_id, job_type=job_type, attempt=attempt
        ):
            await db.delete(record)
            deleted += 1
    if deleted:
        log_event(
            action="product.upload.cleanup_completed",
            status=200,
            level="INFO",
            status_code=200,
            message="Expired staged uploads deleted",
            component="product_uploads",
            job_id=cleanup_id,
            job_type=job_type,
            attempt=attempt,
            deleted=deleted,
        )
    else:
        log_event(
            action="product.upload.cleanup_empty",
            status=200,
            level="DEBUG",
            status_code=200,
            message="Product upload cleanup found no matches",
            component="product_uploads",
            job_id=cleanup_id,
            job_type=job_type,
            attempt=attempt,
            limit=limit,
        )
    return deleted


async def worker_loop() -> None:
    attempt = 0
    while True:
        # Delay the first sweep so process startup and short-lived commands do not
        # create an avoidable database connection solely for maintenance.
        await asyncio.sleep(settings.product_upload_cleanup_interval_seconds)
        attempt += 1
        job_id = new_correlation_id()
        started = time.perf_counter()
        try:
            with observability_context(correlation_id=job_id):
                log_event(
                    action="product.upload.cleanup_started",
                    status=200,
                    level="DEBUG",
                    status_code=200,
                    message="Product upload cleanup cycle started",
                    component="product_uploads",
                    job_id=job_id,
                    job_type="product_upload_cleanup",
                    attempt=attempt,
                )
                async with async_session() as session:
                    deleted = await cleanup_expired_uploads(
                        session, job_id=job_id, job_type="product_upload_cleanup", attempt=attempt
                    )
                    await session.commit()
                log_event(
                    action="product.upload.cleanup_cycle_completed",
                    status=200,
                    level="INFO" if deleted else "DEBUG",
                    status_code=200,
                    message="Product upload cleanup cycle completed",
                    component="product_uploads",
                    job_id=job_id,
                    job_type="product_upload_cleanup",
                    attempt=attempt,
                    cycle_ms=round((time.perf_counter() - started) * 1000, 2),
                    deleted=deleted,
                )
        except asyncio.CancelledError:
            raise
        except Exception:
            duration_ms = round((time.perf_counter() - started) * 1000, 2)
            log_event(
                action="product.upload.cleanup_failed",
                status=500,
                level="ERROR",
                status_code=500,
                message="Staged product upload cleanup failed",
                component="product_uploads",
                job_id=job_id,
                job_type="product_upload_cleanup",
                attempt=attempt,
                duration_ms=duration_ms,
            )
