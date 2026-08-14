"""Lifecycle operations for staged product image objects."""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone

from botocore.exceptions import BotoCoreError, ClientError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.config import settings
from app.database import async_session
from app.models.product import Product, StagedProductUpload
from app.services.object_storage import get_s3_client

logger = logging.getLogger("alphatrade.product_uploads")


async def delete_object(object_key: str) -> bool:
    try:
        await run_in_threadpool(get_s3_client().delete_object, Bucket=settings.rustfs_bucket, Key=object_key)
        return True
    except (BotoCoreError, ClientError):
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
    records = (
        await db.execute(
            select(StagedProductUpload)
            .where(
                StagedProductUpload.id.in_(unique_ids),
                StagedProductUpload.actor_user_id == actor_user_id,
                StagedProductUpload.status == "pending",
                StagedProductUpload.expires_at > datetime.now(timezone.utc),
            )
            .with_for_update()
        )
    ).scalars().all()
    by_id = {record.id: record for record in records}
    if len(by_id) != len(unique_ids):
        from fastapi import HTTPException
        raise HTTPException(status_code=422, detail="INVALID_OR_EXPIRED_PRODUCT_UPLOAD")
    claimed_at = datetime.now(timezone.utc)
    for upload_id in unique_ids:
        record = by_id[upload_id]
        record.status = "claimed"
        record.product_id = product.id
        record.claimed_at = claimed_at
    return [by_id[upload_id].public_url for upload_id in unique_ids]


async def release_pending_uploads(db: AsyncSession, actor_user_id: int, upload_ids: list[str]) -> int:
    unique_ids = list(dict.fromkeys(upload_ids))
    if not unique_ids:
        return 0
    records = (
        await db.execute(
            select(StagedProductUpload).where(
                StagedProductUpload.id.in_(unique_ids),
                StagedProductUpload.actor_user_id == actor_user_id,
                StagedProductUpload.status == "pending",
            )
        )
    ).scalars().all()
    released = 0
    for record in records:
        if await delete_object(record.object_key):
            await db.delete(record)
            released += 1
    return released


async def cleanup_expired_uploads(db: AsyncSession, *, limit: int = 100) -> int:
    records = (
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
    ).scalars().all()
    deleted = 0
    for record in records:
        if await delete_object(record.object_key):
            await db.delete(record)
            deleted += 1
    return deleted


async def worker_loop() -> None:
    while True:
        # Delay the first sweep so process startup and short-lived commands do
        # not create an avoidable database connection solely for maintenance.
        await asyncio.sleep(settings.product_upload_cleanup_interval_seconds)
        try:
            async with async_session() as session:
                await cleanup_expired_uploads(session)
                await session.commit()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Staged product upload cleanup failed")
