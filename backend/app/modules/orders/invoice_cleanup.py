"""Retryable cleanup for archived invoice cache objects."""

import asyncio
from collections import defaultdict

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.modules.media.public import (
    claim_archived_invoice_cache_assets,
    claim_pending_invoice_cache_assets,
    finalize_invoice_cache_batch,
    mark_invoice_cache_deleted,
    restore_archived_invoice_cache_asset,
)
from app.modules.orders.invoice_generator import generate_order_invoice_pdf, invoice_render_inputs
from app.modules.orders.models import Order, OrderItem
from app.platform.concurrency import run_cpu_bound
from app.platform.database.database import async_session
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.storage.object_storage import delete_storage_object, get_s3_client


async def cache_pending_invoices(db: AsyncSession, *, batch_size: int = 10) -> int:
    """Claim invoice assets briefly, then render/upload without row locks."""
    claims = await claim_pending_invoice_cache_assets(db, batch_size=batch_size)
    # Release claim locks before CPU rendering and object-storage network I/O.
    await db.commit()

    claim_asset_ids = [claim.asset_id for claim in claims]
    orders_by_asset_id: dict[int, Order] = {}
    items_by_order_id: dict[int, list[OrderItem]] = defaultdict(list)
    if claim_asset_ids:
        claimed_orders = list(
            (await db.execute(select(Order).where(Order.invoice_asset_id.in_(claim_asset_ids))))
            .scalars()
            .all()
        )
        orders_by_asset_id = {
            int(order.invoice_asset_id): order
            for order in claimed_orders
            if order.invoice_asset_id is not None
        }
        order_ids = [order.id for order in claimed_orders]
        if order_ids:
            claimed_items = list(
                (
                    await db.execute(
                        select(OrderItem)
                        .where(OrderItem.order_id.in_(order_ids))
                        .order_by(OrderItem.order_id, OrderItem.product_id, OrderItem.id)
                    )
                )
                .scalars()
                .all()
            )
            for item in claimed_items:
                items_by_order_id[item.order_id].append(item)

    uploaded: dict[int, tuple[Order, int]] = {}
    pending_ids: list[int] = []
    archived_ids: list[int] = []
    for claim in claims:
        order = orders_by_asset_id.get(claim.asset_id)
        cacheable = bool(
            order
            and order.status in {"approved", "processing", "dispatched", "delivered"}
            and order.invoice_revoked_at is None
            and int(order.invoice_version or 0) > 0
        )
        if not cacheable or order is None:
            archived_ids.append(claim.asset_id)
            continue
        claimed_invoice_version = int(order.invoice_version)
        items = items_by_order_id.get(order.id, [])
        order_snapshot, item_snapshots = invoice_render_inputs(order, items)
        pdf_bytes = await run_cpu_bound(generate_order_invoice_pdf, order_snapshot, item_snapshots)
        try:
            await run_in_threadpool(
                get_s3_client().put_object,
                Bucket=settings.rustfs_bucket,
                Key=claim.object_key,
                Body=pdf_bytes,
                ContentType="application/pdf",
            )
        except Exception as error:  # noqa: BLE001 - pending row remains durable for retry
            pending_ids.append(claim.asset_id)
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
        uploaded[claim.asset_id] = (order, len(pdf_bytes))

    current_orders: dict[int, Order] = {}
    if uploaded:
        current_orders = {
            current.id: current
            for current in (
                await db.execute(
                    select(Order)
                    .where(Order.id.in_([order.id for order, _size in uploaded.values()]))
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            )
            .scalars()
            .all()
        }

    active_sizes: dict[int, int] = {}
    obsolete_keys: list[str] = []
    claim_by_asset = {claim.asset_id: claim for claim in claims}
    for asset_id, (snapshot, size_bytes) in uploaded.items():
        current = current_orders.get(snapshot.id)
        cache_still_current = bool(
            current
            and current.invoice_asset_id == asset_id
            and int(current.invoice_version or 0) == int(snapshot.invoice_version or 0)
            and current.status in {"approved", "processing", "dispatched", "delivered"}
            and current.invoice_revoked_at is None
        )
        if cache_still_current:
            active_sizes[asset_id] = size_bytes
        else:
            archived_ids.append(asset_id)
            obsolete_keys.append(claim_by_asset[asset_id].object_key)

    await finalize_invoice_cache_batch(
        db,
        active_sizes=active_sizes,
        pending_ids=pending_ids,
        archived_ids=archived_ids,
    )
    await db.commit()
    for object_key in obsolete_keys:
        # The invoice was revoked or superseded while rendering. Remove the
        # just-uploaded cache; business state remains authoritative.
        await delete_storage_object(object_key)
    return len(active_sizes)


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
