"""Admin order processing suite (spec §10.2, §13.1).

- Admin order list with filters and pagination
- Order detail with snapshot data and status timeline
- Approve / reject submitted orders (rejection reason mandatory)
- Fulfilment status updates for approved orders via the §9 state machine
- Fulfillment quantity edits before dispatch
- Shipment information recording
"""
from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.settings.config import settings
from app.platform.database.database import get_db
from app.modules.notifications.models import Notification
from app.modules.orders.models import Order, OrderItem, OrderStatusHistory
from app.modules.catalog.models import Product
from app.modules.buyers.models import User
from app.modules.orders.schemas import (
    AdminOrderStatusUpdate,
    FulfillmentUpdate,
    OrderDetailOut,
    OrderItemOut,
    OrderRejectRequest,
    ShipmentInfo,
    StatusHistoryOut,
)
from app.modules.administration.permissions import require_role
from app.modules.administration import audit as audit_service
from app.modules.notifications import outbox as outbox_service
from app.modules.orders.state_machine import transition_order, validate_transition
from app.platform.database.pagination import page_params
from app.platform.observability.observability import log_event

router = APIRouter(prefix="/api/v1/admin/orders", tags=["admin-orders"])

SORTABLE_FIELDS = {"created_at", "total_amount", "status"}


async def _build_detail(db: AsyncSession, order: Order) -> OrderDetailOut:
    items_result = await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))
    history_result = await db.execute(
        select(OrderStatusHistory)
        .where(OrderStatusHistory.order_id == order.id)
        .order_by(OrderStatusHistory.created_at.asc())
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
        items=[
            OrderItemOut(
                id=item.id,
                product_id=item.product_id,
                sku=item.sku,
                name=item.product_name,
                pack=item.pack,
                quantity=item.quantity,
                unit_price=item.unit_price,
                original_price=item.original_price,
                line_total=item.line_total,
                fulfilled=item.fulfilled_quantity,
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
    )


@router.get("")
async def list_orders_admin(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[User, Depends(require_role("admin"))],
    page: int = 1,
    limit: Annotated[int, Query(ge=1, le=10)] = 10,
    status_filter: Annotated[str | None, Query(alias="status")] = None,
    buyer_id: int | None = None,
    search: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    sort: str = "-created_at",
) -> dict[str, Any]:
    offset, limit = page_params(page, limit)
    query = select(Order)
    count_query = select(func.count()).select_from(Order)

    conditions = []
    if status_filter:
        conditions.append(Order.status == status_filter)
    if buyer_id is not None:
        conditions.append(Order.buyer_id == buyer_id)
    if search:
        conditions.append(
            or_(
                Order.order_number.ilike(f"%{search}%"),
                Order.business_name.ilike(f"%{search}%"),
                Order.po_reference.ilike(f"%{search}%"),
            )
        )
    if date_from:
        conditions.append(func.date(Order.created_at) >= date_from)
    if date_to:
        conditions.append(func.date(Order.created_at) <= date_to)

    if conditions:
        query = query.where(*conditions)
        count_query = count_query.where(*conditions)

    descending = sort.startswith("-")
    sort_field = sort.lstrip("-")
    if sort_field not in SORTABLE_FIELDS:
        raise HTTPException(status_code=422, detail=f"Unsupported sort field '{sort_field}'")
    sort_column = getattr(Order, sort_field)
    query = query.order_by(sort_column.desc() if descending else sort_column.asc())

    total = (await db.execute(count_query)).scalar_one()
    result = await db.execute(query.offset(offset).limit(limit))
    orders = result.scalars().all()
    items = [
        {
            "id": order.id,
            "order_number": order.order_number,
            "buyer_id": order.buyer_id,
            "business": order.business_name,
            "status": order.status,
            "total": str(order.total_amount),
            "items": order.item_count,
            "created_at": order.created_at.isoformat() if order.created_at else "",
        }
        for order in orders
    ]
    has_more = page * limit < total
    return {
        "items": items,
        "page": page,
        "limit": limit,
        "totalCount": total,
        "nextPage": page + 1 if has_more else None,
    }


@router.get("/{order_id}", response_model=OrderDetailOut)
async def order_detail_admin(
    order_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[User, Depends(require_role("admin"))],
) -> OrderDetailOut:
    order = (await db.execute(select(Order).where(Order.id == order_id))).scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    return await _build_detail(db, order)


async def _apply_admin_transition(
    db: AsyncSession,
    order: Order,
    to_status: str,
    *,
    admin: User,
    request: Request,
    reason: str | None = None,
) -> dict[str, Any]:
    """Validate and perform an admin-driven transition with audit + buyer notification."""
    error = validate_transition(order, to_status, reason)
    if error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=error)

    previous_status = order.status
    await transition_order(
        db,
        order,
        to_status,
        actor_id=admin.id,
        actor_role="admin",
        reason=reason,
        request_id=request.headers.get("x-request-id"),
    )
    log_event(
        action="order.status.changed",
        status=200,
        level="INFO",
        status_code=200,
        message="Order status changed by admin",
        order_id=order.order_number,
        from_status=previous_status,
        to_status=to_status,
        actor_id=admin.id,
        actor_role="admin",
        reason=reason,
        request_id=request.headers.get("x-request-id"),
    )
    await audit_service.record_event(
        db,
        event_type="order_status_changed",
        actor_id=admin.id,
        target_type="order",
        target_id=order.order_number,
        previous={"status": previous_status},
        new={"status": to_status},
        reason=reason,
        request_id=request.headers.get("x-request-id"),
        ip_address=request.client.host if request.client else None,
    )
    db.add(
        Notification(
            user_id=order.buyer_id,
            type="order_status",
            title=f"Order {order.order_number} is now {to_status.replace('_', ' ')}",
            body=reason,
            entity_type="order",
            entity_id=order.order_number,
        )
    )
    log_event(
        action="order.notification.queued",
        status=200,
        level="INFO",
        status_code=200,
        message="Order status email queued",
        order_id=order.order_number,
        next_status=to_status,
        request_id=request.headers.get("x-request-id"),
    )
    await outbox_service.queue_email(
        db,
        "order-status-update",
        await _buyer_email(db, order),
        {
            "name": order.contact_name or "",
            "businessName": order.business_name or "",
            "orderNumber": order.order_number,
            "status": to_status,
            "reason": reason,
        },
        entity_type="order",
        entity_id=order.order_number,
    )
    # Commit before returning the transition response. The request-scoped
    # dependency commits during teardown, which is after the response has
    # reached the caller; an immediate detail refetch could otherwise observe
    # the old status.
    await db.commit()
    return {"ok": True, "order_number": order.order_number, "status": order.status}


async def _get_order_or_404(db: AsyncSession, order_id: int) -> Order:
    order = (
        await db.execute(select(Order).where(Order.id == order_id).with_for_update())
    ).scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    return order


@router.post("/{order_id}/approve")
async def approve_order(
    order_id: int,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    """Approve a submitted order (`submitted` → `approved`)."""
    order = await _get_order_or_404(db, order_id)
    return await _apply_admin_transition(db, order, "approved", admin=admin, request=request)


@router.post("/{order_id}/reject")
async def reject_order(
    order_id: int,
    body: OrderRejectRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    """Reject a submitted order; the reason is mandatory and visible to the buyer."""
    order = await _get_order_or_404(db, order_id)
    return await _apply_admin_transition(
        db, order, "rejected", admin=admin, request=request, reason=body.reason
    )


@router.patch("/{order_id}/status")
async def update_order_status(
    order_id: int,
    body: AdminOrderStatusUpdate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    """Update the fulfilment status of an approved order (processing/dispatched/delivered/cancelled)."""
    order = await _get_order_or_404(db, order_id)
    return await _apply_admin_transition(
        db, order, body.status, admin=admin, request=request, reason=body.reason
    )


async def _buyer_email(db: AsyncSession, order: Order) -> str | None:
    buyer = (
        await db.execute(select(User).where(User.id == order.buyer_id))
    ).scalar_one_or_none()
    return buyer.email if buyer else None


@router.put("/{order_id}/items")
async def update_fulfillment(
    order_id: int,
    body: FulfillmentUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    """Edit fulfillment quantities before dispatch (spec §10.2)."""
    order = (await db.execute(select(Order).where(Order.id == order_id))).scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status not in {"approved", "processing"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Fulfillment quantities can only be edited before dispatch",
        )
    items_result = await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))
    items_by_id = {item.id: item for item in items_result.scalars().all()}

    for update in body.items:
        item = items_by_id.get(update.item_id)
        if item is None:
            raise HTTPException(status_code=422, detail=f"Unknown order item {update.item_id}")
        if update.fulfilled_quantity > item.quantity:
            raise HTTPException(
                status_code=422,
                detail=f"Fulfilled quantity cannot exceed ordered quantity for item {update.item_id}",
            )
        previous = item.fulfilled_quantity
        item.fulfilled_quantity = update.fulfilled_quantity
        if settings.enable_inventory and update.fulfilled_quantity < previous:
            # Shrinking fulfillment re-reserves the released units
            product = (
                await db.execute(
                    select(Product).where(Product.id == item.product_id).with_for_update()
                )
            ).scalar_one_or_none()
            if product is not None:
                product.reserved_stock += previous - update.fulfilled_quantity
                log_event(
                    action="inventory.stock.adjusted",
                    status=200,
                    level="INFO",
                    status_code=200,
                    message="Inventory adjusted from fulfillment change",
                    order_id=order.order_number,
                    product_id=item.product_id,
                    previous_fulfilled=previous,
                    new_fulfilled=update.fulfilled_quantity,
                    actor_id=admin.id,
                )

    await audit_service.record_event(
        db,
        event_type="order_fulfillment_updated",
        actor_id=admin.id,
        target_type="order",
        target_id=order.order_number,
        new={str(u.item_id): u.fulfilled_quantity for u in body.items},
    )
    log_event(
        action="order.fulfillment.updated",
        status=200,
        level="INFO",
        status_code=200,
        message="Order fulfillment quantities updated",
        order_id=order.order_number,
        request_id=request.headers.get("x-request-id"),
        actor_id=admin.id,
        updates=[{str(u.item_id): u.fulfilled_quantity} for u in body.items],
    )
    return {"ok": True, "order_number": order.order_number}


@router.post("/{order_id}/shipment")
async def record_shipment(
    order_id: int,
    body: ShipmentInfo,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    order = (await db.execute(select(Order).where(Order.id == order_id))).scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status not in {"dispatched", "delivered"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Shipment information can only be recorded once the order is dispatched",
        )
    order.carrier = body.carrier
    order.tracking_reference = body.tracking_reference
    log_event(
        action="order.shipment.recorded",
        status=200,
        level="INFO",
        status_code=200,
        message="Shipment details recorded",
        order_id=order.order_number,
        actor_id=admin.id,
        carrier=body.carrier,
        tracking_reference=body.tracking_reference,
        request_id=request.headers.get("x-request-id"),
    )
    await audit_service.record_event(
        db,
        event_type="order_shipment_recorded",
        actor_id=admin.id,
        target_type="order",
        target_id=order.order_number,
        new={"carrier": body.carrier, "tracking_reference": body.tracking_reference},
    )
    return {"ok": True, "order_number": order.order_number}
