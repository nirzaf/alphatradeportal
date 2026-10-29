"""Immutable report-only reductions and exact reversals, under the delivery lock."""

import hashlib
import json
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import authorize_sales_write
from app.modules.orders.models import OrderClaim, OrderItem, SalesPerformanceAdjustment
from app.modules.orders.sales_attribution import get_sales_order
from app.modules.orders.sales_schemas import (
    SalesAdjustmentCreate,
    SalesAdjustmentHistory,
    SalesAdjustmentLineContext,
    SalesAdjustmentOut,
    SalesAdjustmentReversal,
)
from app.platform.observability.audit import record_event


def adjustment_projection(row: SalesPerformanceAdjustment) -> SalesAdjustmentOut:
    return SalesAdjustmentOut(
        **{
            key: getattr(row, key)
            for key in SalesAdjustmentOut.model_fields
            if key != "value_reduction"
        },
        value_reduction=format(row.value_reduction, ".2f"),
    )


def command_hash(order_id: int, body, adjustment_id: int | None = None) -> str:
    payload = {"order_id": order_id, "adjustment_id": adjustment_id, **body.model_dump(mode="json")}
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


async def _lock_operation(db: AsyncSession, operation_id: str) -> None:
    key = int.from_bytes(
        hashlib.sha256(f"sales-adjustment:{operation_id}".encode()).digest()[:8], "big", signed=True
    )
    await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})


async def _replay(db, operation_id, request_hash, actor_id):
    row = (
        await db.execute(
            select(SalesPerformanceAdjustment).where(
                SalesPerformanceAdjustment.operation_id == operation_id
            )
        )
    ).scalar_one_or_none()
    if row and (row.request_hash != request_hash or row.actor_id != actor_id):
        raise HTTPException(status_code=409, detail="SALES_OPERATION_CONFLICT")
    return row


def known_shipped_units(line: OrderItem) -> int | None:
    # Historical positive fulfillment is known. Untouched zero is not explicit zero.
    if line.fulfilled_quantity_explicit or line.fulfilled_quantity > 0:
        return line.fulfilled_quantity
    return None


def historical_pieces(line: OrderItem) -> int | None:
    if line.pieces_per_unit is not None and line.pieces_per_unit > 0:
        return line.pieces_per_unit
    fixed = {"each": 1, "10pc": 10, "12pc": 12, "24pc": 24, "40pc": 40, "60pc": 60}
    return fixed.get(line.price_unit) if line.price_unit is not None else None


def line_context(line: OrderItem, units: int, value: Decimal) -> SalesAdjustmentLineContext:
    shipped = known_shipped_units(line)
    pieces = historical_pieces(line)
    return SalesAdjustmentLineContext(
        order_item_id=line.id,
        remaining_selling_units=None if shipped is None else shipped - units,
        remaining_value=None
        if shipped is None
        else format(line.unit_price * shipped - value, ".2f"),
        pieces_per_unit=pieces,
        value_complete=shipped is not None,
        quantity_complete=shipped is not None and pieces is not None,
    )


async def _line_totals(db, order_id: int, line_id: int):
    rows = (
        (
            await db.execute(
                select(SalesPerformanceAdjustment)
                .where(
                    SalesPerformanceAdjustment.order_id == order_id,
                    SalesPerformanceAdjustment.order_item_id == line_id,
                )
                .order_by(SalesPerformanceAdjustment.id)
                .with_for_update()
            )
        )
        .scalars()
        .all()
    )
    return sum(row.selling_units_reduction for row in rows), sum(
        (row.value_reduction for row in rows), Decimal("0.00")
    )


async def post_sales_adjustment(
    db: AsyncSession, order_id: int, body: SalesAdjustmentCreate, actor, *, request_id=None
) -> SalesPerformanceAdjustment:
    await authorize_sales_write(db, actor, "sales.adjustments.manage")
    await _lock_operation(db, body.operation_id)
    order = await get_sales_order(db, order_id, lock=True)
    replay = await _replay(db, body.operation_id, command_hash(order_id, body), actor.id)
    if replay:
        return replay
    if order.status != "delivered":
        raise HTTPException(status_code=409, detail="ORDER_NOT_DELIVERED")
    line = (
        await db.execute(
            select(OrderItem).where(
                OrderItem.id == body.order_item_id, OrderItem.order_id == order_id
            )
        )
    ).scalar_one_or_none()
    if line is None:
        raise HTTPException(status_code=422, detail="ORDER_LINE_MISMATCH")
    if body.currency != order.currency:
        raise HTTPException(status_code=422, detail="CURRENCY_MISMATCH")
    if body.claim_id is not None:
        claim = (
            await db.execute(
                select(OrderClaim).where(OrderClaim.id == body.claim_id).with_for_update()
            )
        ).scalar_one_or_none()
        if claim is None or claim.order_id != order_id or claim.status != "approved":
            raise HTTPException(status_code=422, detail="CLAIM_NOT_APPROVED_FOR_ORDER")
    units, value = await _line_totals(db, order_id, line.id)
    shipped = known_shipped_units(line)
    if shipped is None:
        raise HTTPException(status_code=409, detail="FULFILLMENT_UNKNOWN")
    reduction = Decimal(body.value_reduction)
    if (
        units + body.selling_units_reduction > shipped
        or value + reduction > line.unit_price * shipped
    ):
        raise HTTPException(status_code=409, detail="SALES_ADJUSTMENT_LIMIT_EXCEEDED")
    row = SalesPerformanceAdjustment(
        order_id=order_id,
        order_item_id=line.id,
        kind=body.kind,
        selling_units_reduction=body.selling_units_reduction,
        value_reduction=reduction,
        currency=order.currency,
        claim_id=body.claim_id,
        reason_code=body.reason_code,
        reason=body.reason,
        external_reference=body.external_reference,
        operation_id=body.operation_id,
        request_hash=command_hash(order_id, body),
        actor_id=actor.id,
        request_id=request_id,
    )
    db.add(row)
    await db.flush()
    await record_event(
        db,
        event_type="sales_adjustment_created",
        actor_id=actor.id,
        target_type="order",
        target_id=order_id,
        new={
            "adjustment_id": row.id,
            "order_item_id": line.id,
            "kind": row.kind,
            "selling_units_reduction": row.selling_units_reduction,
            "value_reduction": format(reduction, ".2f"),
            "currency": order.currency,
        },
        reason=body.reason,
        request_id=request_id,
    )
    return row


async def reverse_adjustment(
    db: AsyncSession,
    order_id: int,
    adjustment_id: int,
    body: SalesAdjustmentReversal,
    actor,
    *,
    request_id=None,
) -> SalesPerformanceAdjustment:
    await authorize_sales_write(db, actor, "sales.adjustments.manage")
    await _lock_operation(db, body.operation_id)
    order = await get_sales_order(db, order_id, lock=True)
    request_hash = command_hash(order_id, body, adjustment_id)
    replay = await _replay(db, body.operation_id, request_hash, actor.id)
    if replay:
        return replay
    if order.status != "delivered":
        raise HTTPException(status_code=409, detail="ORDER_NOT_DELIVERED")
    rows = (
        (
            await db.execute(
                select(SalesPerformanceAdjustment)
                .where(SalesPerformanceAdjustment.order_id == order_id)
                .order_by(SalesPerformanceAdjustment.id)
                .with_for_update()
            )
        )
        .scalars()
        .all()
    )
    original = next((row for row in rows if row.id == adjustment_id), None)
    if original is None:
        raise HTTPException(status_code=404, detail="SALES_ADJUSTMENT_NOT_FOUND")
    if original.kind == "reversal":
        raise HTTPException(status_code=409, detail="REVERSAL_OF_REVERSAL_FORBIDDEN")
    if any(row.reverses_adjustment_id == adjustment_id for row in rows):
        raise HTTPException(status_code=409, detail="SALES_ADJUSTMENT_ALREADY_REVERSED")
    row = SalesPerformanceAdjustment(
        order_id=order_id,
        order_item_id=original.order_item_id,
        kind="reversal",
        selling_units_reduction=-original.selling_units_reduction,
        value_reduction=-original.value_reduction,
        currency=original.currency,
        claim_id=original.claim_id,
        reverses_adjustment_id=original.id,
        reason_code=original.reason_code,
        reason=body.reason,
        external_reference=original.external_reference,
        operation_id=body.operation_id,
        request_hash=request_hash,
        actor_id=actor.id,
        request_id=request_id,
    )
    db.add(row)
    await db.flush()
    await record_event(
        db,
        event_type="sales_adjustment_reversed",
        actor_id=actor.id,
        target_type="order",
        target_id=order_id,
        new={"adjustment_id": row.id, "reverses_adjustment_id": original.id},
        reason=body.reason,
        request_id=request_id,
    )
    return row


async def adjustment_history(
    db: AsyncSession, order_id: int, page: int, limit: int
) -> SalesAdjustmentHistory:
    # Share the order lock with mutations to return history/caps from one coherent point.
    await get_sales_order(db, order_id, lock=True)
    base = select(SalesPerformanceAdjustment).where(SalesPerformanceAdjustment.order_id == order_id)
    total = (await db.execute(select(func.count()).select_from(base.subquery()))).scalar_one()
    rows = (
        (
            await db.execute(
                base.order_by(SalesPerformanceAdjustment.id.desc())
                .offset((page - 1) * limit)
                .limit(limit)
            )
        )
        .scalars()
        .all()
    )
    lines = (
        (
            await db.execute(
                select(OrderItem).where(OrderItem.order_id == order_id).order_by(OrderItem.id)
            )
        )
        .scalars()
        .all()
    )
    totals = (
        await db.execute(
            select(
                SalesPerformanceAdjustment.order_item_id,
                func.sum(SalesPerformanceAdjustment.selling_units_reduction),
                func.sum(SalesPerformanceAdjustment.value_reduction),
            )
            .where(SalesPerformanceAdjustment.order_id == order_id)
            .group_by(SalesPerformanceAdjustment.order_item_id)
        )
    ).all()
    by_line = {line_id: (units, value) for line_id, units, value in totals}
    return SalesAdjustmentHistory(
        items=[adjustment_projection(row) for row in rows],
        lines=[line_context(line, *by_line.get(line.id, (0, Decimal("0.00")))) for line in lines],
        page=page,
        limit=limit,
        total=total,
    )
