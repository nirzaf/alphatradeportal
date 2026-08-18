"""Buyer order endpoints (spec §8, §9, §13).

- Idempotent order creation via Idempotency-Key header (§8.2)
- Immutable snapshots of buyer and product data at submission (§8.3)
- Stock reservation instead of permanent deduction, only when the optional
  inventory module is enabled (§7.2)
- New orders start as `submitted` and await administrative review; buyers
  cannot modify them after submission (§9)
- Buyer order list and ownership-enforced detail (§9)
"""
import hashlib
import json
import secrets
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.settings.config import settings
from app.platform.database.database import get_db
from app.modules.notifications.models import Notification
from app.modules.orders.models import IdempotencyKey, Order, OrderItem, OrderStatusHistory
from app.modules.catalog.models import Product
from app.modules.buyers.models import User
from app.modules.orders.schemas import (
    OrderCreate,
    OrderCreateResponse,
    OrderDetailOut,
    OrderItemOut,
    OrderListResponse,
    OrderOut,
    PriceWarning,
    StatusHistoryOut,
)
from app.modules.administration.permissions import require_role
from app.modules.administration import audit as audit_service
from app.modules.notifications import outbox as outbox_service
from app.platform.observability.observability import log_event
from app.modules.administration.runtime_settings import buyer_writes_blocked, get_values
from app.platform.database.pagination import page_params

router = APIRouter(prefix="/api/v1", tags=["orders"])


def _payload_hash(body: OrderCreate) -> str:
    canonical = json.dumps(
        {
            "items": sorted(
                (
                    {
                        "product_id": item.product_id,
                        "quantity": item.quantity,
                        "expected_unit_price": str(item.expected_unit_price) if item.expected_unit_price is not None else None,
                    }
                    for item in body.items
                ),
                key=lambda row: (row["product_id"], row["quantity"]),
            ),
            "po_reference": body.po_reference,
            "payment_terms": body.payment_terms,
            "requested_delivery_date": body.requested_delivery_date.isoformat() if body.requested_delivery_date else None,
        },
        sort_keys=True,
    )
    return hashlib.sha256(canonical.encode()).hexdigest()


def _is_expired(entry: IdempotencyKey) -> bool:
    expires_at = entry.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    return expires_at < datetime.now(timezone.utc)


async def _lookup_idempotency(
    db: AsyncSession, key: str, buyer_id: int, request_hash: str
) -> dict[str, Any] | None:
    """Returns the stored response for a replay, or raises on conflict/foreign key."""
    result = await db.execute(select(IdempotencyKey).where(IdempotencyKey.key == key))
    entry = result.scalar_one_or_none()
    if entry is None:
        return None
    if entry.buyer_id != buyer_id:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="IDEMPOTENCY_KEY_OWNED_BY_ANOTHER_BUYER")
    if _is_expired(entry):
        await db.delete(entry)
        await db.flush()
        return None
    if entry.request_hash != request_hash:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="IDEMPOTENCY_KEY_CONFLICT")
    return entry.response_json or {}


@router.post("/orders")
async def create_order(
    body: OrderCreate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[User, Depends(require_role("buyer"))],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key", max_length=100)] = None,
) -> OrderCreateResponse:
    # Keep scalar identity values across a rollback. SQLAlchemy expires ORM
    # instances on rollback, and reading buyer.id afterwards can trigger async
    # lazy-loading outside the greenlet context during an idempotency race.
    buyer_id = buyer.id
    if await buyer_writes_blocked(db):
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="BUYER_MAINTENANCE_MODE")
    runtime_values = await get_values(db)
    request_hash = _payload_hash(body)

    if idempotency_key:
        replay = await _lookup_idempotency(db, idempotency_key, buyer_id, request_hash)
        if replay is not None:
            return OrderCreateResponse(**replay)

    # Lock product rows in ascending ID order to prevent deadlocks (§7.2)
    product_ids = sorted({item.product_id for item in body.items})
    result = await db.execute(
        select(Product)
        .where(Product.id.in_(product_ids))
        .order_by(Product.id)
        .with_for_update()
    )
    products = {product.id: product for product in result.scalars().all()}

    total = Decimal("0")
    total_items = 0
    price_warnings: list[PriceWarning] = []
    order_items_data: list[dict[str, Any]] = []

    for item in body.items:
        product = products.get(item.product_id)
        if product is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={
                    "code": "PRODUCT_NOT_FOUND",
                    "message": f"Product {item.product_id} was not found",
                    "product_id": item.product_id,
                },
            )
        if not product.active:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail={
                    "code": "PRODUCT_NOT_ACTIVE",
                    "message": f"Product {product.name} is no longer available",
                    "product_id": product.id,
                },
            )
        if item.quantity < product.minimum_order:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product {product.name} requires a minimum order of {product.minimum_order}",
            )
        if product.order_increment > 1 and item.quantity % product.order_increment != 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product {product.name} must be ordered in multiples of {product.order_increment}",
            )
        if product.max_quantity is not None and item.quantity > product.max_quantity:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product {product.name} has a maximum order quantity of {product.max_quantity}",
            )
        requested_for_product = sum(
            data["quantity"] for data in order_items_data if data["product_id"] == product.id
        )
        if runtime_values["enable_inventory"] and item.quantity + requested_for_product > product.available_stock:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "INSUFFICIENT_STOCK",
                    "message": f"Insufficient stock for {product.name}",
                    "product_id": product.id,
                    "available_stock": max(product.available_stock - requested_for_product, 0),
                    "requested_quantity": item.quantity,
                },
            )
        if item.expected_unit_price is not None and item.expected_unit_price != product.price:
            price_warnings.append(
                PriceWarning(
                    product_id=product.id,
                    name=product.name,
                    expected=item.expected_unit_price,
                    current=product.price,
                )
            )
        line_total = product.price * item.quantity
        total += line_total
        total_items += item.quantity
        order_items_data.append(
            {
                "product_id": product.id,
                "quantity": item.quantity,
                "unit_price": product.price,
                "sku": product.sku,
                "product_name": product.name,
                "pack": product.pack,
                "original_price": product.old_price,
                "line_total": line_total,
                "fulfilled_quantity": 0,
            }
        )

    if price_warnings:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "PRICE_CHANGED",
                "message": "One or more product prices changed; review the current prices before submitting",
                "priceWarnings": [warning.model_dump(mode="json") for warning in price_warnings],
            },
        )

    if runtime_values["enable_inventory"]:
        for item_data in order_items_data:
            products[item_data["product_id"]].reserved_stock += item_data["quantity"]

    order_number = f"AT-{secrets.token_hex(5).upper()}"
    order = Order(
        order_number=order_number,
        buyer_id=buyer_id,
        total_amount=total,
        status="submitted",
        item_count=total_items,
        business_name=buyer.business_name,
        contact_name=buyer.contact_name,
        phone=buyer.phone,
        billing_address=body.billing_address,
        delivery_address=body.delivery_address,
        po_reference=body.po_reference,
        payment_terms=body.payment_terms,
        requested_delivery_date=body.requested_delivery_date,
        notes=body.notes,
        idempotency_key=idempotency_key,
    )
    db.add(order)
    try:
        await db.flush()
    except IntegrityError as exc:
        # Handle concurrent duplicate idempotency-key requests.
        if idempotency_key:
            await db.rollback()
            replay = await _lookup_idempotency(db, idempotency_key, buyer_id, request_hash)
            if replay is not None:
                return OrderCreateResponse(**replay)
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="IDEMPOTENCY_KEY_CONFLICT",
            ) from exc
        raise

    for item_data in order_items_data:
        db.add(OrderItem(order_id=order.id, **item_data))

    db.add(
        OrderStatusHistory(
            order_id=order.id,
            from_status=None,
            to_status="submitted",
            actor_id=buyer.id,
            actor_role="buyer",
            request_id=request.headers.get("x-request-id"),
        )
    )

    response_payload = OrderCreateResponse(
        ok=True,
        order_number=order_number,
        total=total,
        items=total_items,
        priceWarnings=price_warnings,
    )
    request_id = request.headers.get("x-request-id")
    log_event(
        action="order.submitted",
        status=200,
        level="INFO",
        status_code=200,
        message="Order submitted",
        order_id=order_number,
        order_total=str(total),
        items=total_items,
        buyer_id=buyer.id,
        request_id=request_id,
    )

    if idempotency_key:
        new_entry = IdempotencyKey(
            key=idempotency_key,
            buyer_id=buyer_id,
            request_hash=request_hash,
            order_id=order.id,
            response_status=200,
            response_json=response_payload.model_dump(mode="json"),
            expires_at=datetime.now(timezone.utc) + timedelta(hours=runtime_values["idempotency_ttl_hours"]),
        )
        db.add(new_entry)
        try:
            await db.flush()
        except IntegrityError as exc:
            # Lost a race with a concurrent submission using the same key;
            # roll back this transaction's claim and replay the winner's result.
            await db.rollback()
            replay = await _lookup_idempotency(db, idempotency_key, buyer_id, request_hash)
            if replay is not None:
                return OrderCreateResponse(**replay)
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="IDEMPOTENCY_KEY_CONFLICT",
            ) from exc

    db.add(
        Notification(
            user_id=buyer.id,
            type="order_created",
            title=f"Order {order_number} received",
            body="Your order is awaiting administrative review.",
            entity_type="order",
            entity_id=order_number,
        )
    )
    await audit_service.record_event(
        db,
        event_type="order_created",
        actor_id=buyer.id,
        target_type="order",
        target_id=order_number,
        new={"total": str(total), "items": total_items},
        request_id=request_id,
        ip_address=request.client.host if request.client else None,
    )
    await outbox_service.queue_email(
        db,
        "order-confirmation",
        buyer.email,
        {
            "name": buyer.contact_name,
            "businessName": buyer.business_name,
            "orderNumber": order_number,
            "status": "submitted",
        },
        entity_type="order",
        entity_id=order_number,
    )
    log_event(
        action="email.outbox.queued",
        status=200,
        level="INFO",
        status_code=200,
        message="Order confirmation queued",
        order_id=order_number,
        template="order-confirmation",
        request_id=request_id,
        actor_id=buyer.id,
    )
    return response_payload


@router.get("/orders")
async def list_orders(
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[User, Depends(require_role("buyer"))],
    page: int = Query(1, ge=1),
    limit: int = Query(10, ge=1, le=10),
) -> OrderListResponse:
    offset, limit = page_params(page, limit)
    count_result = await db.execute(
        select(func.count()).select_from(Order).where(Order.buyer_id == buyer.id)
    )
    total = count_result.scalar_one()
    result = await db.execute(
        select(Order)
        .where(Order.buyer_id == buyer.id)
        .order_by(Order.created_at.desc())
        .offset(offset)
        .limit(limit)
    )
    orders_page = result.scalars().all()
    orders = [
        OrderOut(
            id=order.order_number,
            date=order.created_at.strftime("%d %b %Y") if order.created_at else "",
            amount=order.total_amount,
            status=order.status,
            items=order.item_count,
            buyer=buyer.contact_name,
        )
        for order in orders_page
    ]
    has_more = page * limit < total
    return OrderListResponse(orders=orders, page=page, limit=limit, totalCount=total, nextPage=page + 1 if has_more else None)


async def _get_owned_order(db: AsyncSession, buyer: User, order_number: str) -> Order:
    result = await db.execute(select(Order).where(Order.order_number == order_number))
    order = result.scalar_one_or_none()
    # Do not leak existence of other buyers' orders (§20 test 6)
    if order is None or order.buyer_id != buyer.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
    return order


@router.get("/orders/{order_number}", response_model=OrderDetailOut)
async def order_detail(
    order_number: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[User, Depends(require_role("buyer"))],
) -> OrderDetailOut:
    order = await _get_owned_order(db, buyer, order_number)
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
