"""Shared order detail projection for buyer and admin endpoints."""

from typing import cast

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.public import PriceUnit
from app.modules.orders.models import Order, OrderItem, OrderItemAdjustment, OrderStatusHistory
from app.modules.orders.schemas import (
    OrderDetailOut,
    OrderItemAdjustmentOut,
    OrderItemOut,
    StatusHistoryOut,
)

__all__ = ["build_order_detail"]


async def build_order_detail(db: AsyncSession, order: Order) -> OrderDetailOut:
    items_result = await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))
    history_result = await db.execute(
        select(OrderStatusHistory)
        .where(OrderStatusHistory.order_id == order.id)
        .order_by(OrderStatusHistory.created_at.asc())
    )
    adjustments_result = await db.execute(
        select(OrderItemAdjustment)
        .where(OrderItemAdjustment.order_id == order.id)
        .order_by(OrderItemAdjustment.created_at.asc())
    )
    return OrderDetailOut(
        order_number=order.order_number,
        status=order.status,
        total=order.total_amount,
        currency=order.currency,
        created_at=order.created_at.isoformat() if order.created_at else "",
        business=order.business_name,
        contact=order.contact_name,
        phone=order.phone,
        delivery_address=order.delivery_address,
        billing_address=order.billing_address,
        po_reference=order.po_reference,
        payment_terms=order.payment_terms,
        requested_delivery_date=(
            order.requested_delivery_date.isoformat() if order.requested_delivery_date else None
        ),
        carrier=order.carrier,
        tracking_reference=order.tracking_reference,
        cancel_reason=order.cancel_reason,
        rejection_reason=order.rejection_reason,
        notes=order.notes,
        invoice_url=order.invoice_url,
        invoice_generated_at=(
            order.invoice_generated_at.isoformat() if order.invoice_generated_at else None
        ),
        items=[
            OrderItemOut(
                id=item.id,
                product_id=item.product_id,
                sku=item.sku,
                name=item.product_name,
                pack=item.pack,
                quantity=item.quantity,
                unit_price=item.unit_price,
                price_unit=cast(PriceUnit | None, item.price_unit),
                pieces_per_unit=item.pieces_per_unit,
                custom_unit_label=item.custom_unit_label,
                original_price=item.original_price,
                line_total=item.line_total,
                fulfilled=item.fulfilled_quantity,
                fulfillment_explicit=bool(item.fulfilled_quantity_explicit),
            )
            for item in items_result.scalars().all()
        ],
        history=[
            StatusHistoryOut(
                from_status=entry.from_status,
                to_status=entry.to_status,
                actor_role=entry.actor_role,
                reason=entry.reason,
                created_at=entry.created_at.isoformat() if entry.created_at else "",
            )
            for entry in history_result.scalars().all()
        ],
        adjustments=[
            OrderItemAdjustmentOut(
                id=adj.id,
                order_item_id=adj.order_item_id,
                product_id=adj.product_id,
                sku=adj.sku,
                product_name=adj.product_name,
                original_quantity=adj.original_quantity,
                final_quantity=adj.final_quantity,
                adjustment_type=adj.adjustment_type,
                reason_code=adj.reason_code,
                custom_reason=adj.custom_reason,
                created_at=adj.created_at.isoformat() if adj.created_at else "",
            )
            for adj in adjustments_result.scalars().all()
        ],
    )
