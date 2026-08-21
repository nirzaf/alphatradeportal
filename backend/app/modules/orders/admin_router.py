"""Admin order processing suite (spec §10.2, §13.1).

- Admin order list with filters and pagination
- Order detail with snapshot data and status timeline
- Approve / reject submitted orders (rejection reason mandatory)
- Fulfilment status updates for approved orders via the §9 state machine
- Fulfillment quantity edits before dispatch
- Shipment information recording
"""
from datetime import date, datetime, timezone
from typing import Annotated, Any
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.platform.settings.config import settings
from app.platform.database.database import get_db
from app.modules.notifications.public import Notification, order_approval_sms, queue_email, queue_sms
from app.modules.orders.invoice_generator import generate_order_invoice_pdf
from app.modules.orders.invoice_tokens import generate_invoice_token
from app.modules.orders.models import Order, OrderItem, OrderItemAdjustment, OrderStatusHistory
from app.platform.auth.access import require_role
from app.modules.buyers.public import User
from app.modules.inventory.public import (
    re_reserve_stock_on_fulfillment_reduction,
    release_reservations_for_items,
)
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.storage.object_storage import get_s3_client
from app.modules.orders.schemas import (
    AdminOrderStatusUpdate,
    FulfillmentUpdate,
    OrderAlterationRequest,
    OrderDetailOut,
    OrderItemAdjustmentOut,
    OrderItemAlteration,
    OrderItemOut,
    OrderRejectRequest,
    ShipmentInfo,
    StatusHistoryOut,
)
from app.modules.orders.state_machine import transition_order, validate_transition
from app.platform.database.pagination import page_params
from app.platform.observability.observability import log_event

_get_s3_client = get_s3_client

router = APIRouter(prefix="/api/v1/admin/orders", tags=["admin-orders"])

SORTABLE_FIELDS = {"created_at", "total_amount", "status"}

REASON_LABELS: dict[str, str] = {
    "out_of_stock": "Out of Stock",
    "insufficient_stock": "Insufficient Stock",
    "customer_request": "Customer Request",
    "buyer_request": "Buyer Request",
    "quality_issue": "Quality Issue",
    "pricing_discrepancy": "Pricing Discrepancy",
    "pricing_issue": "Pricing Issue",
    "discontinued": "Discontinued Product",
    "logistics_limit": "Logistics Limit",
    "logistics_limitation": "Logistics Limitation",
    "other": "Other / Custom Reason",
}


def _resolve_item_reason(
    reason_code: str | None,
    custom_reason: str | None,
    fallback_code: str | None,
    fallback_custom: str | None,
) -> tuple[str | None, str | None]:
    """Applies the per-item reason when given, otherwise the request-level reason."""
    code = (reason_code or fallback_code or "").strip() or None
    custom = (custom_reason or fallback_custom or "").strip() or None
    return code, custom


def _validate_reason(code: str | None, custom: str | None, *, label: str) -> None:
    """Rejects unknown reason codes and requires an explanation for 'other'."""
    code = (code or "").strip()
    if code and code not in REASON_LABELS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"{label}: reason code '{code}' is not supported",
        )
    if code == "other" and not (custom or "").strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"{label}: a custom explanation is required for 'other'",
        )


def _format_modification_reason(
    reason_code: str | None,
    custom_reason: str | None,
    raw_reason: str | None,
) -> str:
    code = (reason_code or "").strip()
    custom = (custom_reason or "").strip()
    raw = (raw_reason or "").strip()

    if not code and not custom and not raw:
        return ""

    label = REASON_LABELS.get(code, code)

    if label and custom:
        return f"[{label}] {custom}"
    if custom:
        return custom
    if label and raw and raw != label:
        return f"[{label}] {raw}"
    if raw:
        return raw
    if label:
        return f"[{label}] Order modified by administration"
    return ""


async def _build_detail(db: AsyncSession, order: Order) -> OrderDetailOut:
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


async def _buyer_user(db: AsyncSession, order: Order) -> User | None:
    result = await db.execute(select(User).where(User.id == order.buyer_id))
    return result.scalar_one_or_none()


async def _buyer_email(db: AsyncSession, order: Order, buyer: User | None = None) -> str | None:
    if buyer is None:
        buyer = await _buyer_user(db, order)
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

    serialized_orders = [
        {
            "id": o.id,
            "order_number": o.order_number,
            "buyer_id": o.buyer_id,
            "date": o.created_at.strftime("%d %b %Y") if o.created_at else "",
            "created_at": o.created_at.isoformat() if o.created_at else "",
            "amount": float(o.total_amount),
            "total": str(o.total_amount),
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
    ]

    return {
        "items": serialized_orders,
        "orders": serialized_orders,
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
            title_key={
                "approved": "notificationOrderApprovedTitle",
                "rejected": "notificationOrderRejectedTitle",
                "processing": "notificationOrderProcessingTitle",
                "dispatched": "notificationOrderDispatchedTitle",
                "delivered": "notificationOrderDeliveredTitle",
                "cancelled": "notificationOrderCancelledTitle",
            }.get(to_status),
            body_key={
                "approved": "notificationOrderApprovedBody",
                "rejected": "notificationOrderRejectedBody",
                "processing": "notificationOrderProcessingBody",
                "dispatched": "notificationOrderDispatchedBody",
                "delivered": "notificationOrderDeliveredBody",
                "cancelled": "notificationOrderCancelledBody",
            }.get(to_status),
            variables_json={"orderNumber": order.order_number, "reason": reason or ""},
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
    buyer_user = await _buyer_user(db, order)
    await queue_email(
        db,
        "order-status-update",
        await _buyer_email(db, order, buyer=buyer_user),
        {
            "name": order.contact_name or "",
            "businessName": order.business_name or "",
            "orderNumber": order.order_number,
            "status": to_status,
            "reason": reason or "",
        },
        entity_type="order",
        entity_id=order.order_number,
        language=buyer_user.language_preference if buyer_user else "en",
    )
    if to_status == "approved":
        await _process_order_approval_invoice_and_sms(db, order, admin, request, buyer=buyer_user)
    return {"ok": True, "order_number": order.order_number, "status": to_status}


async def _process_order_approval_invoice_and_sms(
    db: AsyncSession,
    order: Order,
    admin: User,
    request: Request,
    buyer: User | None = None,
) -> None:
    # 1. Fetch line items
    items_stmt = select(OrderItem).where(OrderItem.order_id == order.id)
    items = list((await db.execute(items_stmt)).scalars().all())

    # 2. Generate PDF
    pdf_bytes = generate_order_invoice_pdf(order, items)

    # 3. Store PDF in object storage / media library
    asset_uuid = str(uuid.uuid4())
    object_key = f"invoices/{order.order_number}_{asset_uuid[:8]}.pdf"

    try:
        await run_in_threadpool(
            _get_s3_client().put_object,
            Bucket=settings.rustfs_bucket,
            Key=object_key,
            Body=pdf_bytes,
            ContentType="application/pdf",
        )
        public_url = f"{settings.rustfs_public_url.rstrip('/')}/{object_key}"
    except Exception:
        public_url = f"/api/v1/orders/{order.order_number}/invoice"

    media_asset_stmt = text(
        """
        INSERT INTO media_assets (actor_user_id, filename, object_key, public_url, mime_type, size_bytes, title, status, enhancement_status, created_at, updated_at)
        VALUES (:actor_id, :filename, :object_key, :public_url, :mime_type, :size_bytes, :title, 'active', 'not_started', NOW(), NOW())
        RETURNING id
        """
    )
    asset_res = await db.execute(
        media_asset_stmt,
        {
            "actor_id": admin.id,
            "filename": f"Invoice_{order.order_number}.pdf",
            "object_key": object_key,
            "public_url": public_url,
            "mime_type": "application/pdf",
            "size_bytes": len(pdf_bytes),
            "title": f"Invoice for Order #{order.order_number}",
        },
    )
    asset_id = asset_res.scalar_one_or_none()

    # 4. Update order with invoice linkage
    order.invoice_asset_id = asset_id
    order.invoice_url = public_url
    order.invoice_generated_at = datetime.now(timezone.utc)
    db.add(order)
    await db.flush()

    # 5. Generate secure 7-day token
    token = generate_invoice_token(order.order_number, order.id, expires_in_days=7)

    # 6. Derive base URL and direct invoice download link
    base_url = settings.buyer_portal_url
    download_link = f"{base_url}/api/v1/invoices/{token}"

    # 7. Queue Text.lk SMS to buyer
    buyer_phone = order.phone
    if not buyer_phone and buyer:
        buyer_phone = buyer.phone if isinstance(buyer, User) else getattr(buyer, "phone", None)
    if not buyer_phone and buyer is None:
        user_res = await db.execute(select(User).where(User.id == order.buyer_id))
        user_row = user_res.scalar_one_or_none()
        buyer_phone = user_row.phone if user_row else None

    if buyer_phone:
        sms_msg = order_approval_sms(order.order_number, download_link, base_url, buyer.language_preference if buyer else "en")
        await queue_sms(
            db,
            recipient=buyer_phone,
            message=sms_msg,
            purpose="order-approval",
            language=buyer.language_preference if buyer else "en",
            entity_type="order",
            entity_id=order.order_number,
        )

    # 8. Record audit event for invoice generation
    await record_audit_event(
        db,
        event_type="order_invoice_generated",
        actor_id=admin.id,
        target_type="order",
        target_id=order.order_number,
        previous=None,
        new={
            "invoice_url": public_url,
            "invoice_asset_id": asset_id,
            "recipient_phone": buyer_phone,
            "download_link": download_link,
        },
        request_id=request.headers.get("x-request-id"),
        ip_address=request.client.host if request.client else None,
    )


@router.post("/{order_id}/approve")
async def approve_order(
    order_id: int,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    """Approve a submitted order (`submitted` → `approved`)."""
    result = await db.execute(select(Order).where(Order.id == order_id).with_for_update())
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
    formatted_reason = _format_modification_reason(
        body.reason_code, body.custom_reason, body.reason
    )
    if not formatted_reason or len(formatted_reason.strip()) < 3:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="A rejection reason is required",
        )
    result = await db.execute(select(Order).where(Order.id == order_id).with_for_update())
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
        reason=formatted_reason,
        request_id=request.headers.get("x-request-id"),
    )
    return await _apply_status_update(db, order, "rejected", admin, request, reason=formatted_reason)


@router.post("/{order_id}/alter")
async def alter_order(
    order_id: int,
    body: OrderAlterationRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    """Modify submitted or approved order items (partial quantity reduction / complete removal)."""
    result = await db.execute(select(Order).where(Order.id == order_id).with_for_update())
    order = result.scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")

    if order.status not in {"submitted", "approved"}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Order in '{order.status}' status cannot be modified",
        )

    _validate_reason(body.reason_code, body.custom_reason or body.reason, label="Modification reason")

    formatted_reason = _format_modification_reason(
        body.reason_code, body.custom_reason, body.reason
    )
    if not formatted_reason or len(formatted_reason.strip()) < 3:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="A modification reason is required",
        )

    items_result = await db.execute(
        select(OrderItem).where(OrderItem.order_id == order.id).with_for_update()
    )
    current_items = items_result.scalars().all()
    items_by_id = {item.id: item for item in current_items}

    if len({item.item_id for item in body.items}) != len(body.items):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Each order item may be altered only once per request",
        )

    if not items_by_id:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Order has no items to modify")

    # Validate the complete request before mutating any ORM objects. This keeps
    # direct service callers and transaction wrappers from observing a partial
    # alteration when a later line is invalid.
    for alt in body.items:
        item = items_by_id.get(alt.item_id)
        if item is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Unknown item {alt.item_id}",
            )
        if alt.quantity > item.quantity:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Quantity cannot be increased for item {item.product_name or item.id} (max {item.quantity})",
            )
        if alt.quantity == item.quantity:
            continue
        item_code, item_custom = _resolve_item_reason(
            alt.reason_code, alt.custom_reason, body.reason_code, body.custom_reason or body.reason
        )
        _validate_reason(item_code, item_custom, label=f"Item '{item.product_name or item.sku}'")

    previous_snapshot = [
        {
            "id": item.id,
            "product_id": item.product_id,
            "name": item.product_name,
            "quantity": item.quantity,
            "unit_price": str(item.unit_price),
            "line_total": str(item.line_total),
        }
        for item in current_items
    ]
    previous_total = order.total_amount
    changes_made: list[str] = []
    released_items: list[dict[str, Any]] = []

    for alt in body.items:
        item = items_by_id.get(alt.item_id)
        if item is None:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=f"Unknown item {alt.item_id}")

        if alt.quantity > item.quantity:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Quantity cannot be increased for item {item.product_name or item.id} (max {item.quantity})",
            )

        if alt.quantity == item.quantity:
            continue

        item_code, item_custom = _resolve_item_reason(
            alt.reason_code, alt.custom_reason, body.reason_code, body.custom_reason or body.reason
        )
        _validate_reason(item_code, item_custom, label=f"Item '{item.product_name or item.sku}'")

        prev_qty = item.quantity
        diff = prev_qty - alt.quantity

        if diff > 0:
            released_items.append({"product_id": item.product_id, "quantity": diff, "fulfilled_quantity": 0})

        if alt.quantity == 0:
            changes_made.append(f"Removed '{item.product_name or item.sku}' (was {prev_qty})")
            db.add(
                OrderItemAdjustment(
                    order_id=order.id,
                    order_item_id=item.id,
                    product_id=item.product_id,
                    sku=item.sku,
                    product_name=item.product_name,
                    original_quantity=prev_qty,
                    final_quantity=0,
                    adjustment_type="removed",
                    reason_code=item_code,
                    custom_reason=item_custom,
                    actor_id=admin.id,
                )
            )
            await db.delete(item)
            del items_by_id[item.id]
        else:
            db.add(
                OrderItemAdjustment(
                    order_id=order.id,
                    order_item_id=item.id,
                    product_id=item.product_id,
                    sku=item.sku,
                    product_name=item.product_name,
                    original_quantity=prev_qty,
                    final_quantity=alt.quantity,
                    adjustment_type="reduced",
                    reason_code=item_code,
                    custom_reason=item_custom,
                    actor_id=admin.id,
                )
            )
            item.quantity = alt.quantity
            from decimal import Decimal
            item.line_total = (item.unit_price * alt.quantity).quantize(Decimal("0.01"))
            if (item.fulfilled_quantity or 0) > alt.quantity:
                item.fulfilled_quantity = alt.quantity
            changes_made.append(f"Reduced '{item.product_name or item.sku}' from {prev_qty} to {alt.quantity}")

    if not changes_made:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="No item quantities were changed or removed",
        )

    if settings.enable_inventory and released_items:
        await release_reservations_for_items(db, released_items)

    # Recalculate remaining items
    remaining_items = list(items_by_id.values())
    if not remaining_items:
        # Full removal follows the canonical state machine: a submitted order
        # is rejected, while an already approved order is cancelled.
        from decimal import Decimal
        terminal_status = "rejected" if order.status == "submitted" else "cancelled"
        order.total_amount = Decimal("0.00")
        order.item_count = 0
        if terminal_status == "rejected":
            order.rejection_reason = formatted_reason
        else:
            order.cancel_reason = formatted_reason
        modifications_summary = "; ".join(changes_made)
        history_reason = f"{formatted_reason} — {modifications_summary}"
        await record_audit_event(
            db,
            event_type="order_items_altered",
            actor_id=admin.id,
            target_type="order",
            target_id=order.order_number,
            previous={"total": str(previous_total), "items": previous_snapshot},
            new={"total": "0.00", "items": []},
            reason=history_reason,
            request_id=request.headers.get("x-request-id"),
            ip_address=request.client.host if request.client else None,
        )
        log_event(
            action="order.items.altered_by_admin",
            status=200,
            level="INFO",
            status_code=200,
            message="All order items removed by admin",
            order_id=order.order_number,
            actor_id=admin.id,
            reason=history_reason,
            request_id=request.headers.get("x-request-id"),
        )
        return await _apply_status_update(db, order, terminal_status, admin, request, reason=formatted_reason)

    from decimal import Decimal
    order.item_count = sum(item.quantity for item in remaining_items)
    order.total_amount = sum((item.unit_price * item.quantity).quantize(Decimal("0.01")) for item in remaining_items)

    modifications_summary = "; ".join(changes_made)
    history_reason = f"{formatted_reason} — {modifications_summary}"

    db.add(
        OrderStatusHistory(
            order_id=order.id,
            from_status=order.status,
            to_status=order.status,
            actor_id=admin.id,
            actor_role="admin",
            reason=history_reason,
            request_id=request.headers.get("x-request-id"),
        )
    )

    new_snapshot = [
        {
            "id": item.id,
            "product_id": item.product_id,
            "name": item.product_name,
            "quantity": item.quantity,
            "unit_price": str(item.unit_price),
            "line_total": str(item.line_total),
        }
        for item in remaining_items
    ]

    await record_audit_event(
        db,
        event_type="order_items_altered",
        actor_id=admin.id,
        target_type="order",
        target_id=order.order_number,
        previous={"total": str(previous_total), "items": previous_snapshot},
        new={"total": str(order.total_amount), "items": new_snapshot},
        reason=history_reason,
        request_id=request.headers.get("x-request-id"),
        ip_address=request.client.host if request.client else None,
    )

    log_event(
        action="order.items.altered_by_admin",
        status=200,
        level="INFO",
        status_code=200,
        message="Order items altered by admin",
        order_id=order.order_number,
        actor_id=admin.id,
        reason=history_reason,
        request_id=request.headers.get("x-request-id"),
    )

    # Queue in-app notification & email for buyer
    modified_buyer = await _buyer_user(db, order)
    db.add(
        Notification(
            user_id=order.buyer_id,
            type="order_status",
            title=f"Order {order.order_number} modified by administration",
            body=history_reason,
            title_key="notificationOrderProcessingTitle",
            body_key="notificationOrderProcessingBody",
            variables_json={"orderNumber": order.order_number},
            entity_type="order",
            entity_id=order.order_number,
        )
    )

    await queue_email(
        db,
        "order-status-update",
        await _buyer_email(db, order, buyer=modified_buyer),
        {
            "name": order.contact_name or "",
            "businessName": order.business_name or "",
            "orderNumber": order.order_number,
            "status": f"{order.status} (modified)",
            "reason": history_reason or "",
        },
        entity_type="order",
        entity_id=order.order_number,
        language=modified_buyer.language_preference if modified_buyer else "en",
    )

    return {
        "ok": True,
        "order_number": order.order_number,
        "status": order.status,
        "total": str(order.total_amount),
        "items": order.item_count,
        "reason": history_reason,
    }


@router.patch("/{order_id}/status")
async def update_order_status(
    order_id: int,
    body: AdminOrderStatusUpdate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    """Update the fulfilment status of an approved order (processing/dispatched/delivered/cancelled)."""
    result = await db.execute(select(Order).where(Order.id == order_id).with_for_update())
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
    target_status = getattr(body, "status", None)
    if target_status:
        err = validate_transition(order, target_status, None)
        if err:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=err)
        await transition_order(
            db,
            order,
            target_status,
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
