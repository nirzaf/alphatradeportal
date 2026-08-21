"""Retryable cleanup for archived invoice cache objects."""

import asyncio

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.modules.media.public import (
    archive_invoice_cache_asset,
    claim_archived_invoice_cache_assets,
    claim_pending_invoice_cache_assets,
    mark_invoice_cache_active,
    mark_invoice_cache_deleted,
    mark_invoice_cache_pending,
    restore_archived_invoice_cache_asset,
)
from app.platform.database.database import async_session
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.storage.object_storage import delete_storage_object, get_s3_client
from app.modules.orders.invoice_generator import generate_order_invoice_pdf
from app.modules.orders.models import Order, OrderItem


async def cache_pending_invoices(db: AsyncSession, *, batch_size: int = 10) -> int:
    """Claim invoice assets briefly, then render/upload without row locks."""
    claims = await claim_pending_invoice_cache_assets(db, batch_size=batch_size)
    # Release claim locks before CPU rendering and object-storage network I/O.
    await db.commit()

    cached = 0
    for claim in claims:
        order = (
            await db.execute(
                select(Order).where(Order.invoice_asset_id == claim.asset_id)
            )
        ).scalar_one_or_none()
        cacheable = bool(
            order
            and order.status in {"approved", "processing", "dispatched", "delivered"}
            and order.invoice_revoked_at is None
            and int(order.invoice_version or 0) > 0
        )
        if not cacheable or order is None:
            await archive_invoice_cache_asset(db, claim.asset_id)
            await db.commit()
            continue
        claimed_invoice_version = int(order.invoice_version)
        items = list(
            (
                await db.execute(
                    select(OrderItem)
                    .where(OrderItem.order_id == order.id)
                    .order_by(OrderItem.product_id, OrderItem.id)
                )
            ).scalars().all()
        )
        pdf_bytes = await run_in_threadpool(generate_order_invoice_pdf, order, items)
        try:
            await run_in_threadpool(
                get_s3_client().put_object,
                Bucket=settings.rustfs_bucket,
                Key=claim.object_key,
                Body=pdf_bytes,
                ContentType="application/pdf",
            )
        except Exception as error:  # noqa: BLE001 - pending row remains durable for retry
            await mark_invoice_cache_pending(db, claim.asset_id)
            await db.commit()
            log_event(
                action="order.invoice.cache_failed",
                status=503,
                level="WARN",
                component="invoice_cleanup",
                order_id=order.order_number,
                invoice_version=claimed_invoice_version,
                error_type=type(error).__name__,
                message="Invoice cache upload failed; dynamic invoice remains available",
            )
            continue
        current_order = (
            await db.execute(
                select(Order)
                .where(Order.id == order.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        cache_still_current = bool(
            current_order
            and current_order.invoice_asset_id == claim.asset_id
            and int(current_order.invoice_version or 0) == claimed_invoice_version
            and current_order.status in {"approved", "processing", "dispatched", "delivered"}
            and current_order.invoice_revoked_at is None
        )
        if cache_still_current:
            finalized = await mark_invoice_cache_active(
                db,
                claim.asset_id,
                size_bytes=len(pdf_bytes),
            )
        else:
            await archive_invoice_cache_asset(db, claim.asset_id)
            finalized = False
        await db.commit()
        if finalized:
            cached += 1
        else:
            # The invoice was revoked or superseded while rendering. Remove
            # the just-uploaded cache; business state remains authoritative.
            await delete_storage_object(claim.object_key)
    return cached


async def cleanup_archived_invoices(db: AsyncSession, *, batch_size: int = 25) -> int:
    """Claim archived objects briefly and delete them outside database locks."""
    assets = await claim_archived_invoice_cache_assets(db, batch_size=batch_size)
    await db.commit()

    cleaned = 0
    for asset in assets:
        if not await delete_storage_object(asset.object_key):
            await restore_archived_invoice_cache_asset(db, asset.asset_id)
            await db.commit()
            continue
        await mark_invoice_cache_deleted(db, asset.asset_id)
        await db.commit()
        cleaned += 1
    return cleaned


async def worker_loop() -> None:
    while True:
        try:
            async with async_session() as session:
                cached = await cache_pending_invoices(session)
                cleaned = await cleanup_archived_invoices(session)
                await session.commit()
            if cached or cleaned:
                log_event(
                    action="order.invoice.cleanup_completed",
                    status=200,
                    component="invoice_cleanup",
                    cached=cached,
                    cleaned=cleaned,
                    message="Invoice cache maintenance completed",
                )
        except asyncio.CancelledError:
            raise
        except Exception as error:  # noqa: BLE001 - a later sweep retries durable archived rows
            log_event(
                action="order.invoice.cleanup_failed",
                status=500,
                level="ERROR",
                component="invoice_cleanup",
                error_type=type(error).__name__,
                message="Archived invoice cleanup sweep failed",
            )
        await asyncio.sleep(60)
