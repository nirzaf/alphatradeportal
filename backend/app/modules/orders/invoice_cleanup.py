"""Retryable cleanup for archived invoice cache objects."""

import asyncio

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.platform.database.database import async_session
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.storage.object_storage import delete_storage_object, get_s3_client
from app.modules.orders.invoice_generator import generate_order_invoice_pdf
from app.modules.orders.models import Order, OrderItem


async def cache_pending_invoices(db: AsyncSession, *, batch_size: int = 10) -> int:
    """Cache queued invoice PDFs after approval has committed."""
    rows = (
        await db.execute(
            text(
                """
                SELECT m.id AS asset_id, m.object_key, o.id AS order_id,
                       o.order_number, o.invoice_version
                FROM media_assets m
                JOIN orders o ON o.invoice_asset_id = m.id
                WHERE m.status = 'invoice_cache_pending'
                  AND o.status IN ('approved','processing','dispatched','delivered')
                  AND o.invoice_revoked_at IS NULL
                  AND o.invoice_version > 0
                ORDER BY m.id
                LIMIT :batch_size
                FOR UPDATE OF m, o SKIP LOCKED
                """
            ),
            {"batch_size": batch_size},
        )
    ).all()
    cached = 0
    for row in rows:
        order = (
            await db.execute(select(Order).where(Order.id == row.order_id))
        ).scalar_one()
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
                Key=row.object_key,
                Body=pdf_bytes,
                ContentType="application/pdf",
            )
        except Exception as error:  # noqa: BLE001 - pending row remains durable for retry
            log_event(
                action="order.invoice.cache_failed",
                status=503,
                level="WARN",
                component="invoice_cleanup",
                order_id=row.order_number,
                invoice_version=row.invoice_version,
                error_type=type(error).__name__,
                message="Invoice cache upload failed; dynamic invoice remains available",
            )
            continue
        await db.execute(
            text(
                """
                UPDATE media_assets
                SET status = 'active', size_bytes = :size_bytes, updated_at = NOW()
                WHERE id = :asset_id AND status = 'invoice_cache_pending'
                """
            ),
            {"asset_id": row.asset_id, "size_bytes": len(pdf_bytes)},
        )
        cached += 1
    return cached


async def cleanup_archived_invoices(db: AsyncSession, *, batch_size: int = 25) -> int:
    """Delete archived invoice objects, leaving failures queued for the next sweep."""
    assets = (
        await db.execute(
            text(
                """
                SELECT id, object_key
                FROM media_assets
                WHERE status = 'archived' AND object_key LIKE 'invoices/%'
                ORDER BY id
                LIMIT :batch_size
                FOR UPDATE SKIP LOCKED
                """
            ),
            {"batch_size": batch_size},
        )
    ).all()
    cleaned = 0
    for asset in assets:
        if not await delete_storage_object(asset.object_key):
            continue
        await db.execute(
            text(
                """
                UPDATE media_assets
                SET status = 'deleted', public_url = '', updated_at = NOW()
                WHERE id = :asset_id AND status = 'archived'
                """
            ),
            {"asset_id": asset.id},
        )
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
