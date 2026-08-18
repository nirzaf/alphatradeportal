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
from app.modules.notifications.public import Notification, queue_email
from app.modules.orders.models import Order, OrderItem, OrderStatusHistory
from app.modules.buyers.public import User, require_role
from app.modules.inventory.public import re_reserve_stock_on_fulfillment_reduction
from app.modules.administration.public import record_event as record_audit_event
from app.modules.orders.schemas import (
    AdminOrderStatusUpdate,
    FulfillmentUpdate,
    OrderDetailOut,
    OrderItemOut,
    OrderRejectRequest,
    ShipmentInfo,
    StatusHistoryOut,
)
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


async def _buyer_email(db: AsyncSession, order: Order) -> str | None:
    result = await db.execute(select(User).where(User.id == order.buyer_id))
    buyer = result.scalar_one_or_none()
    if buyer is None:
        return None
    return buyer if isinstance(buyer, str) else getattr(buyer, "email", None)


@router.get("")
async def list_orders_admin(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[User, Depends(require_role("admin"))],
    page: int = 1,
    limit: int = Query(10, ge=1, le=10),
    status: str | None = None,
    buyer_id: int | None = None,
    search: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    sort: str = "-created_at",
) -> dict[str, Any]:
    offset, limit = page_params(page, limit)
    query = select(Order)
    if status:
        query = query.where(Order.status == status)
    if buyer_id:
        query = query.where(Order.buyer_id == buyer_id)
    if search:
        like = f"%{search}%"
        query = query.where(
            or_(
                Order.order_number.ilike(like),
                Order.business_name.ilike(like),
                Order.contact_name.ilike(like),
                Order.po_reference.ilike(like),
            )
        )
    if date_from:
        query = query.where(Order.created_at >= date_from)
    if date_to:
        query = query.where(Order.created_at <= date_to)

    sort_dir = "desc" if sort.startswith("-") else "asc"
    raw_field = sort.lstrip("+-")
    sort_field = getattr(Order, raw_field if raw_field in SORTABLE_FIELDS else "created_at")
    query = query.order_by(sort_field.asc() if sort_dir == "asc" else sort_field.desc())

    count_query = select(func.count()).select_from(query.subquery())
    total_count = (await db.execute(count_query)).scalar_one()

    result = await db.execute(query.offset(offset).limit(limit))
    orders = result.scalars().all()

    return {
        "orders": [
            {
                "id": o.order_number,
                "order_number": o.order_number,
                "date": o.created_at.strftime("%d %b %Y") if o.created_at else "",
                "created_at": o.created_at.isoformat() if o.created_at else "",
                "amount": float(o.total_amount),
                "total": float(o.total_amount),
                "status": o.status,
                "items": o.item_count,
                "item_count": o.item_count,
                "buyer": o.contact_name,
                "business": o.business_name,
                "contact_name": o.contact_name,
                "business_name": o.business_name,
                "phone": o.phone,
                "po_reference": o.po_reference,
                "payment_terms": o.payment_terms,
                "requested_delivery_date": (
                    o.requested_delivery_date.isoformat() if o.requested_delivery_date else None
                ),
            }
            for o in orders
        ],
        "page": page,
        "limit": limit,
        "totalCount": total_count,
        "totalPages": (total_count + limit - 1) // limit if limit else 0,
        "nextPage": page + 1 if page * limit < total_count else None,
    }


@router.get("/{order_id}", response_model=OrderDetailOut)
async def order_detail_admin(
    order_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[User, Depends(require_role("admin"))],
) -> OrderDetailOut:
    result = await db.execute(select(Order).where(Order.id == order_id))
    order = result.scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
    return await _build_detail(db, order)


async def _apply_status_update(
    db: AsyncSession,
    order: Order,
    to_status: str,
    admin: User,
    request: Request,
    reason: str | None = None,
) -> dict[str, Any]:
    err = validate_transition(order, to_status, reason)
    if err:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=err)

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
        action="order.status.changed_by_admin",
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
    await record_audit_event(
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
    await queue_email(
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
    return {"ok": True, "order_number": order.order_number, "status": to_status}


@router.post("/{order_id}/approve")
async def approve_order(
    order_id: int,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    """Approve a submitted order (`submitted` → `approved`)."""
    result = await db.execute(select(Order).where(Order.id == order_id))
    order = result.scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
    log_event(
        action="order.approved",
        status=200,
        level="INFO",
        status_code=200,
        message="Order approved by admin",
        order_id=order.order_number,
        actor_id=admin.id,
        request_id=request.headers.get("x-request-id"),
    )
    return await _apply_status_update(db, order, "approved", admin, request)


@router.post("/{order_id}/reject")
async def reject_order(
    order_id: int,
    body: OrderRejectRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    """Reject a submitted order; the reason is mandatory and visible to the buyer."""
    if not body.reason or not body.reason.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="A rejection reason is required",
        )
    result = await db.execute(select(Order).where(Order.id == order_id))
    order = result.scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
    log_event(
        action="order.rejected",
        status=200,
        level="INFO",
        status_code=200,
        message="Order rejected by admin",
        order_id=order.order_number,
        actor_id=admin.id,
        reason=body.reason.strip(),
        request_id=request.headers.get("x-request-id"),
    )
    return await _apply_status_update(db, order, "rejected", admin, request, reason=body.reason.strip())


@router.patch("/{order_id}/status")
async def update_order_status(
    order_id: int,
    body: AdminOrderStatusUpdate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    """Update the fulfilment status of an approved order (processing/dispatched/delivered/cancelled)."""
    result = await db.execute(select(Order).where(Order.id == order_id))
    order = result.scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
    return await _apply_status_update(
        db, order, body.status, admin, request, reason=body.reason.strip() if body.reason else None
    )


@router.put("/{order_id}/items")
async def update_fulfillment(
    order_id: int,
    body: FulfillmentUpdate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    """Edit fulfillment quantities before dispatch (spec §10.2)."""
    result = await db.execute(select(Order).where(Order.id == order_id))
    order = result.scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
    if order.status not in {"approved", "processing"}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Fulfillment can only be edited on approved or processing orders",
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
            await re_reserve_stock_on_fulfillment_reduction(
                db,
                product_id=item.product_id,
                additional_reserved=previous - update.fulfilled_quantity,
                order_number=order.order_number,
                previous_fulfilled=previous,
                new_fulfilled=update.fulfilled_quantity,
                actor_id=admin.id,
            )

    await record_audit_event(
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
        message="Fulfillment quantities updated",
        order_id=order.order_number,
        actor_id=admin.id,
        request_id=request.headers.get("x-request-id"),
    )
    return {"ok": True, "order_number": order.order_number}


@router.post("/{order_id}/shipment")
async def record_shipment(
    order_id: int,
    body: ShipmentInfo,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    result = await db.execute(select(Order).where(Order.id == order_id))
    order = result.scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")

    order.carrier = body.carrier.strip() if body.carrier else None
    order.tracking_reference = body.tracking_reference.strip() if body.tracking_reference else None
    if body.status:
        err = validate_transition(order, body.status, None)
        if err:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=err)
        await transition_order(
            db,
            order,
            body.status,
            actor_id=admin.id,
            actor_role="admin",
            request_id=request.headers.get("x-request-id"),
        )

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
    await record_audit_event(
        db,
        event_type="order_shipment_recorded",
        actor_id=admin.id,
        target_type="order",
        target_id=order.order_number,
        new={"carrier": body.carrier, "tracking_reference": body.tracking_reference},
    )
    return {"ok": True, "order_number": order.order_number}
