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
from typing import Annotated, Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response, status
from fastapi.exceptions import RequestValidationError
from sqlalchemy import delete, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.analytics.public import best_effort_conversion
from app.modules.buyers.public import (
    User,
    capture_sales_snapshot,
    clear_buyer_draft_cart,
    normalize_business_type,
    read_draft_cart,
    validate_sri_lankan_location,
)
from app.modules.catalog.public import load_pricing_context, lock_pricing_context
from app.modules.inventory.public import (
    ReservationDemand,
    fence_order_inventory_effects,
    get_current_reorder_items,
    lock_and_validate_products_for_order,
    new_order_inventory_id,
    prepare_order_reservation,
    reserve_stock_for_items,
)
from app.modules.media.public import get_active_invoice_cache_asset
from app.modules.notifications.public import create_notification, queue_email
from app.modules.orders.activity_service import history_actor_snapshot
from app.modules.orders.detail import build_order_detail
from app.modules.orders.invoice_generator import generate_order_invoice_pdf, invoice_render_inputs
from app.modules.orders.invoice_tokens import verify_invoice_token
from app.modules.orders.lifecycle import (
    OrderLifecycleError,
    invoice_is_available,
    transition_order_lifecycle,
)
from app.modules.orders.models import (
    IdempotencyKey,
    Order,
    OrderItem,
    OrderStatusHistory,
)
from app.modules.orders.schemas import (
    OrderCancelRequest,
    OrderCreate,
    OrderCreateResponse,
    OrderDetailOut,
    OrderListResponse,
    OrderOut,
    PriceWarning,
    ReorderItemOut,
    ReorderResponse,
)
from app.platform.auth.access import require_active_user, require_buyer_owner, require_role
from app.platform.auth.buyer_commerce_authority import BuyerCommerceAuthority
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.jwt_verifier import oauth2_scheme, verify_access_token
from app.platform.auth.normal_session import validate_normal_session
from app.platform.auth.policy import current_policy, policy_lock, require_permissions
from app.platform.concurrency import run_cpu_bound
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.database.pagination import page_params
from app.platform.database.search import SEARCH_MAX_LENGTH
from app.platform.notification_hooks import publish_optional_order_update
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.settings.runtime_values import buyer_writes_blocked
from app.platform.settings.runtime_values import get_runtime_values as get_values
from app.platform.storage.object_storage import read_storage_object

router = APIRouter(prefix="/api/v1", tags=["orders"])


async def _invoice_pdf_bytes(db: AsyncSession, order: Order) -> bytes:
    cache_asset = await get_active_invoice_cache_asset(db, order.invoice_asset_id)
    if cache_asset is not None:
        try:
            cached, mime_type = await read_storage_object(
                cache_asset.object_key,
                bucket=settings.rustfs_bucket,
                max_bytes=16 * 1024 * 1024,
            )
            if (mime_type in {None, "application/pdf"}) and cached.startswith(b"%PDF"):
                return cached
        except Exception:  # noqa: BLE001 - dynamic rendering is the availability fallback
            log_event(
                action="order.invoice.cache_read_failed",
                status=200,
                level="WARN",
                component="orders",
                order_id=order.order_number,
                message="Invoice cache unavailable; rendering dynamically",
            )

    items = list(
        (
            await db.execute(
                select(OrderItem)
                .where(OrderItem.order_id == order.id)
                .order_by(OrderItem.product_id, OrderItem.id)
            )
        )
        .scalars()
        .all()
    )
    order_snapshot, item_snapshots = invoice_render_inputs(order, items)
    return await run_cpu_bound(generate_order_invoice_pdf, order_snapshot, item_snapshots)


def _payload_hash(body: OrderCreate) -> str:
    canonical = json.dumps(
        {
            "items": sorted(
                (
                    {
                        "product_id": item.product_id,
                        "quantity": item.quantity,
                        "expected_unit_price": str(item.expected_unit_price)
                        if item.expected_unit_price is not None
                        else None,
                        "expected_price_unit": item.expected_price_unit,
                        "expected_pieces_per_unit": item.expected_pieces_per_unit,
                        "expected_custom_unit_label": item.expected_custom_unit_label,
                        **{
                            field: getattr(item, field)
                            for field in (
                                "expected_price_source",
                                "expected_price_rule_id",
                                "expected_price_rule_version",
                                "expected_pricing_revision",
                                "expected_inventory_unit_version",
                            )
                            if getattr(item, field) is not None
                        },
                    }
                    for item in body.items
                ),
                key=lambda row: (row["product_id"], row["quantity"]),
            ),
            "po_reference": body.po_reference,
            "payment_terms": body.payment_terms,
            "requested_delivery_date": body.requested_delivery_date.isoformat()
            if body.requested_delivery_date
            else None,
            **({"delivery": body.delivery.model_dump(exclude_unset=True)} if body.delivery else {}),
            "delivery_address": body.delivery_address,
            "billing_address": body.billing_address,
            "notes": body.notes,
        },
        sort_keys=True,
    )
    return hashlib.sha256(canonical.encode()).hexdigest()


def _idempotency_lock_id(key: str) -> int:
    """Return a stable signed PostgreSQL advisory-lock ID for the full key."""
    digest = hashlib.sha256(f"alphatrade:idempotency:{key}".encode()).digest()
    return int.from_bytes(digest[:8], byteorder="big", signed=True)


async def _lock_idempotency_key(db: AsyncSession, key: str) -> None:
    """Serialize same-key submissions when the database supports advisory locks."""
    get_bind = getattr(db, "get_bind", None)
    if get_bind is None:
        return
    bind = get_bind()
    if getattr(getattr(bind, "dialect", None), "name", None) != "postgresql":
        return
    await db.execute(
        text("SELECT pg_advisory_xact_lock(:lock_id)"),
        {"lock_id": _idempotency_lock_id(key)},
    )


async def _notify_admins_new_order(db: AsyncSession, order: Order, total_items: int) -> None:
    admin_result = await db.execute(
        select(User).where(User.role == "admin", User.status == "active")
    )
    admins = admin_result.scalars().all()
    for admin in admins:
        await create_notification(
            db,
            user_id=admin.id,
            notification_type="new_order",
            title=f"New Order #{order.order_number}",
            body=f"Buyer {order.business_name or 'Buyer'} ({order.contact_name or 'contact unavailable'}) placed order #{order.order_number} ({total_items} items, LKR {order.total_amount:.2f}).",
            title_key="notificationNewOrderTitle",
            body_key="notificationNewOrderBody",
            variables={
                "orderNumber": order.order_number,
                "businessName": order.business_name or "Buyer",
            },
            entity_type="order",
            entity_id=order.order_number,
        )
        if admin.email and "@" in admin.email and not admin.email.endswith("@alphatrade.invalid"):
            await queue_email(
                db,
                "admin-order-submitted",
                admin.email,
                {
                    "name": admin.contact_name or "Administrator",
                    "businessName": order.business_name or "Buyer",
                    "orderNumber": order.order_number,
                    "totalAmount": str(order.total_amount),
                    "currency": "LKR",
                    "itemCount": total_items,
                    "contactName": order.contact_name or "",
                    "deliveryAddress": order.delivery_address or "",
                },
                entity_type="order",
                entity_id=order.order_number,
                language=admin.language_preference,
            )


async def _notify_admins_cancelled_order(
    db: AsyncSession, order: Order, reason: str | None
) -> None:
    admin_result = await db.execute(
        select(User).where(User.role == "admin", User.status == "active")
    )
    admins = admin_result.scalars().all()
    for admin in admins:
        await create_notification(
            db,
            user_id=admin.id,
            notification_type="order_cancelled",
            title=f"Order #{order.order_number} Cancelled",
            body=f"Order #{order.order_number} by {order.business_name or 'Buyer'} ({order.contact_name or 'contact unavailable'}) was cancelled: {reason or 'Cancelled by buyer'}.",
            title_key="notificationOrderCancelledTitle",
            body_key="notificationOrderCancelledBody",
            variables={"orderNumber": order.order_number},
            entity_type="order",
            entity_id=order.order_number,
        )
        if admin.email and "@" in admin.email and not admin.email.endswith("@alphatrade.invalid"):
            await queue_email(
                db,
                "admin-order-cancelled",
                admin.email,
                {
                    "name": admin.contact_name or "Administrator",
                    "businessName": order.business_name or "Buyer",
                    "orderNumber": order.order_number,
                    "totalAmount": str(order.total_amount),
                    "currency": "LKR",
                    "reason": reason or "Cancelled by buyer",
                },
                entity_type="order",
                entity_id=order.order_number,
            )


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
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="IDEMPOTENCY_KEY_OWNED_BY_ANOTHER_BUYER",
        )
    if _is_expired(entry):
        # A bulk delete tolerates the retention worker having already purged
        # this row; an ORM delete would raise StaleDataError and fail the order.
        await db.execute(delete(IdempotencyKey).where(IdempotencyKey.id == entry.id))
        await db.flush()
        return None
    if entry.request_hash != request_hash:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="IDEMPOTENCY_KEY_CONFLICT")
    return entry.response_json or {}


@router.post("/orders")
async def create_order(
    body: OrderCreate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    buyer: Annotated[User, Depends(require_role("buyer"))],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key", max_length=100)] = None,
) -> OrderCreateResponse:
    return await submit_buyer_order(
        body,
        db,
        buyer,
        idempotency_key=idempotency_key,
        request_id=request.headers.get("x-request-id"),
        client_host=request.client.host if request.client else None,
    )


async def _submission_buyer(
    db: AsyncSession, buyer: User | AuthenticatedUser, authority: BuyerCommerceAuthority | None
) -> User | AuthenticatedUser:
    if authority is not None:
        if authority.buyer.id != buyer.id:
            raise HTTPException(403, detail="INSUFFICIENT_PERMISSION")
        return await authority.require_current(db)
    refreshed = (await current_policy(buyer, db, refresh=True))["user"]
    if refreshed is None:
        raise HTTPException(403, detail="INSUFFICIENT_PERMISSION")
    await require_active_user(refreshed)
    await require_buyer_owner(refreshed, db.info.get("request_identity", {}))
    await validate_normal_session(db.info.get("request_identity", {}), db)
    return refreshed


def _invalid_delivery(field: str) -> RequestValidationError:
    return RequestValidationError(
        [
            {
                "loc": ("body", "delivery", field),
                "type": "value_error",
                "msg": "Check this delivery detail",
            }
        ]
    )


def _delivery_snapshot(
    body: OrderCreate, buyer: User | AuthenticatedUser, *, channel: bool
) -> tuple[str, str]:
    details = body.delivery
    recipient = (details.recipient_name if details else buyer.contact_name or "").strip()
    if not recipient:
        raise _invalid_delivery("recipient_name")
    # Preserve confirmed private chat addresses and existing complete address overrides.
    if not details and body.delivery_address and body.delivery_address.strip():
        address = body.delivery_address.strip()
        if len(address) < 5 or "\x00" in address:
            raise _invalid_delivery("street_address")
        if channel:
            return recipient, address
    elif channel:
        raise _invalid_delivery("street_address")
    source = details or buyer
    for field in ("street_address", "province", "district", "city"):
        if not (getattr(source, field, None) or "").strip():
            raise _invalid_delivery(field)
    try:
        province, district, city = validate_sri_lankan_location(
            source.province, source.district, source.city
        )
    except ValueError as exc:
        field = (
            "city"
            if str(exc).startswith("City")
            else "province"
            if str(exc).startswith("Unknown province")
            else "district"
        )
        raise _invalid_delivery(field) from None
    address = ", ".join(
        part.strip() for part in (source.street_address, city, district, province) if part
    )
    if len(address) > 500:
        raise _invalid_delivery("street_address")
    if details:
        if body.delivery_address and body.delivery_address.strip() != address:
            raise _invalid_delivery("street_address")
        if details.save_for_future:
            # capture_sales_snapshot has refreshed and locked this profile in the order transaction.
            buyer.contact_name = recipient
            buyer.street_address = details.street_address
            buyer.province, buyer.district, buyer.city = province, district, city
    else:
        address = (body.delivery_address or "").strip() or address
    return recipient, address


async def _verified_delivery_phone(db: AsyncSession, buyer: User | AuthenticatedUser) -> str:
    # Read the current verified number, never a browser-supplied phone or stale JWT.
    phone = await db.scalar(
        text(
            "SELECT phone_number FROM auth_users WHERE id=:subject AND phone_number_verified IS TRUE"
        ),
        {"subject": buyer.auth_user_id},
    )
    if not isinstance(phone, str) or not phone.strip():
        raise _invalid_delivery("phone")
    return phone


async def submit_buyer_order(
    body: OrderCreate,
    db: AsyncSession,
    buyer: User | AuthenticatedUser,
    *,
    idempotency_key: str | None,
    request_id: str | None = None,
    client_host: str | None = None,
    authority: BuyerCommerceAuthority | None = None,
    reviewed_cart_version: int | None = None,
    reviewed_until: datetime | None = None,
    reviewed_profile_address: str | None = None,
) -> OrderCreateResponse:
    # Keep scalar identity values across a rollback. SQLAlchemy expires ORM
    # instances on rollback, and reading buyer.id afterwards can trigger async
    # lazy-loading outside the greenlet context during an idempotency race.
    buyer_id = buyer.id
    await policy_lock(db)
    # A revoked session or changed account must not replay a prior receipt after
    # waiting for the policy fence. Replay still precedes mutable price reads.
    buyer = await _submission_buyer(db, buyer, authority)
    if await buyer_writes_blocked(db):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="BUYER_MAINTENANCE_MODE"
        )
    request_hash = _payload_hash(body)

    if idempotency_key:
        await _lock_idempotency_key(db, idempotency_key)
        if authority is not None:
            await authority.require_current(db)
        replay = await _lookup_idempotency(db, idempotency_key, buyer_id, request_hash)
        if replay is not None:
            return OrderCreateResponse(**replay)

    runtime_values = await get_values(db)

    if (
        body.requested_delivery_date is not None
        and body.requested_delivery_date < datetime.now(ZoneInfo("Asia/Colombo")).date()
    ):
        raise HTTPException(status_code=422, detail="REQUESTED_DELIVERY_DATE_IN_PAST")

    # Reserve the private effect UUID before taking the buyer/order/location/
    # product locks. Sequence gaps after a rejected submission are intentional.
    inventory_order_id = (
        await new_order_inventory_id(
            db, actor_id=buyer_id, **({"authority": authority} if authority is not None else {})
        )
        if runtime_values["enable_inventory"]
        else None
    )
    # Idempotent old-order replay and the inventory effect UUID are already
    # resolved. Shared pricing must precede buyer/order/product domain locks.
    await lock_pricing_context(db, shared=True)
    buyer = await _submission_buyer(db, buyer, authority)
    pricing_context = (
        await load_pricing_context(db, buyer, fence_held=True)
        if authority is None
        else await load_pricing_context(db, buyer, fence_held=True, authority=authority)
    )
    sales_snapshot = await capture_sales_snapshot(db, buyer_id)
    if reviewed_cart_version is not None:
        cart = await read_draft_cart(db, buyer_id)
        reviewed_lines = sorted((item.product_id, item.quantity) for item in body.items)
        actual_lines = sorted((item.product_id, item.quantity) for item in cart.items)
        if cart.version != reviewed_cart_version or cart.notices or actual_lines != reviewed_lines:
            raise HTTPException(409, detail="WHATSAPP_CART_REVIEW_REQUIRED")
        buyer = await _submission_buyer(db, buyer, authority)
        if reviewed_until is None or reviewed_until <= datetime.now(timezone.utc):
            raise HTTPException(409, detail="WHATSAPP_CHECKOUT_STALE")

    # Refresh after waiting for the buyer lock. Consent affects this profile only.
    if body.delivery is not None:
        if authority is not None:
            raise HTTPException(409, detail="WHATSAPP_CHECKOUT_STALE")
        profile = await db.get(User, buyer_id, populate_existing=True)
        if (
            profile is None
            or profile.auth_user_id != buyer.auth_user_id
            or profile.status != "active"
        ):
            raise HTTPException(403, detail="INSUFFICIENT_PERMISSION")
        buyer = profile
    recipient, delivery_address = _delivery_snapshot(body, buyer, channel=authority is not None)
    phone = await _verified_delivery_phone(db, buyer)
    billing_address = (body.billing_address or "").strip() or delivery_address
    if reviewed_cart_version is not None and reviewed_profile_address is not None:
        # capture_sales_snapshot holds the canonical Buyer row lock. The grant's
        # immutable Buyer view may predate a competing address edit; read the row
        # after acquiring the lock rather than comparing to that earlier object.
        fields = (
            await db.execute(
                select(User.street_address, User.city, User.district, User.province).where(
                    User.id == buyer_id
                )
            )
        ).one()
        current_address = ", ".join(part.strip() for part in fields if part and part.strip())
        if current_address != reviewed_profile_address:
            raise HTTPException(409, detail="WHATSAPP_CHECKOUT_STALE")
    business_name = buyer.business_name
    if body.delivery:
        for field in ("business_name", "business_type"):
            if field not in body.delivery.model_fields_set:
                continue
            value = getattr(body.delivery, field)
            if field == "business_name":
                business_name = value
            else:
                sales_snapshot["business_type_snapshot"], sales_snapshot["business_type_key"] = (
                    normalize_business_type(value)
                )
            if body.delivery.save_for_future:
                setattr(buyer, field, value)
    order_number = f"AT-{secrets.token_hex(5).upper()}"
    order = Order(
        order_number=order_number,
        buyer_id=buyer_id,
        **({"id": inventory_order_id} if inventory_order_id is not None else {}),
        total_amount=0,
        status="submitted",
        item_count=0,
        inventory_reservation_active=bool(runtime_values["enable_inventory"]),
        business_name=business_name,
        contact_name=recipient,
        phone=phone,
        billing_address=billing_address,
        delivery_address=delivery_address,
        po_reference=body.po_reference.strip() if body.po_reference else None,
        payment_terms=body.payment_terms.strip() if body.payment_terms else None,
        requested_delivery_date=body.requested_delivery_date,
        notes=body.notes,
        idempotency_key=idempotency_key,
        **sales_snapshot,
    )
    db.add(order)
    try:
        await db.flush()
    except IntegrityError as exc:
        # Handle concurrent duplicate idempotency-key requests.
        if idempotency_key and authority is None:
            await db.rollback()
            await _lock_idempotency_key(db, idempotency_key)
            replay = await _lookup_idempotency(db, idempotency_key, buyer_id, request_hash)
            if replay is not None:
                return OrderCreateResponse(**replay)
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="IDEMPOTENCY_KEY_CONFLICT",
            ) from exc
        raise

    if runtime_values["enable_inventory"]:
        await prepare_order_reservation(
            db,
            order_id=order.id,
            product_ids=[item.product_id for item in body.items],
            actor_id=buyer_id,
            **({"authority": authority} if authority is not None else {}),
        )

    (
        products,
        total,
        total_items,
        order_items_data,
        price_warnings,
    ) = await lock_and_validate_products_for_order(
        db, body.items, runtime_values, pricing_context=pricing_context
    )

    if price_warnings:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "PRICE_CHANGED",
                "message": "One or more product prices or units changed; review the current values before submitting",
                "priceWarnings": price_warnings,
            },
        )

    order.total_amount = total
    order.item_count = total_items
    order_lines = [OrderItem(order_id=order.id, **item_data) for item_data in order_items_data]
    db.add_all(order_lines)
    if runtime_values["enable_inventory"]:
        await db.flush()
        demands = []
        for line in order_lines:
            if line.price_unit is None or line.pieces_per_unit is None:
                raise HTTPException(
                    status_code=409, detail={"code": "INVENTORY_ALLOCATION_MISMATCH"}
                )
            demands.append(
                ReservationDemand(
                    order_item_id=line.id,
                    product_id=line.product_id,
                    quantity=line.quantity,
                    price_unit=line.price_unit,
                    pieces_per_unit=line.pieces_per_unit,
                    custom_unit_label=line.custom_unit_label,
                    inventory_unit_version=products[line.product_id].inventory_unit_version,
                )
            )
        await reserve_stock_for_items(
            db,
            order_id=order.id,
            items=demands,
            actor_id=buyer_id,
            request_id=request_id,
            enable_inventory=True,
            **({"authority": authority} if authority is not None else {}),
        )
        # Inventory owns the effect increment through a relational projection;
        # keep the owning Order ORM instance synchronized for later lifecycle use.
        await db.refresh(order, attribute_names=["inventory_effect_version"])

    history = OrderStatusHistory(
        order_id=order.id,
        from_status=None,
        to_status="submitted",
        actor_id=buyer.id,
        actor_role="buyer",
        **(await history_actor_snapshot(db, buyer.id)),
        request_id=request_id,
    )
    db.add(history)
    if authority is None:
        await publish_optional_order_update(db, order=order, history=history)

    response_payload = OrderCreateResponse(
        ok=True,
        order_number=order_number,
        total=total,
        items=total_items,
        priceWarnings=[PriceWarning(**warning) for warning in price_warnings],
    )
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
            expires_at=datetime.now(timezone.utc)
            + timedelta(hours=runtime_values["idempotency_ttl_hours"]),
        )
        db.add(new_entry)
        try:
            await db.flush()
        except IntegrityError as exc:
            if authority is not None:
                raise
            # Lost a race with a concurrent submission using the same key;
            # roll back this transaction's claim and replay the winner's result.
            await db.rollback()
            await _lock_idempotency_key(db, idempotency_key)
            replay = await _lookup_idempotency(db, idempotency_key, buyer_id, request_hash)
            if replay is not None:
                return OrderCreateResponse(**replay)
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="IDEMPOTENCY_KEY_CONFLICT",
            ) from exc

    await create_notification(
        db,
        user_id=buyer.id,
        notification_type="order_created",
        title=f"Order {order_number} received",
        body="Your order is awaiting administrative review.",
        title_key="notificationOrderReceivedTitle",
        body_key="notificationOrderReceivedBody",
        variables={"orderNumber": order_number},
        entity_type="order",
        entity_id=order_number,
    )
    await clear_buyer_draft_cart(db, buyer_id)
    await record_audit_event(
        db,
        event_type="order_created",
        actor_id=buyer.id,
        target_type="order",
        target_id=order_number,
        new={
            "total": str(total),
            "items": total_items,
            **(
                {"delivery_profile_saved": True}
                if body.delivery and body.delivery.save_for_future
                else {}
            ),
        },
        request_id=request_id,
        ip_address=client_host,
    )
    await queue_email(
        db,
        "order-confirmation",
        buyer.email,
        {
            "name": order.contact_name,
            "businessName": order.business_name or f"#{buyer_id}",
            "orderNumber": order_number,
            "status": "submitted",
        },
        entity_type="order",
        entity_id=order_number,
        language=buyer.language_preference,
    )
    await _notify_admins_new_order(db, order, total_items)
    if authority is None:
        await best_effort_conversion(db, db.info.get("request_identity", {}), "order", order.id)
    else:
        await authority.require_current(db)
        if reviewed_until is not None and reviewed_until <= datetime.now(timezone.utc):
            raise HTTPException(409, detail="WHATSAPP_CHECKOUT_STALE")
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
    search: Annotated[str | None, Query(max_length=SEARCH_MAX_LENGTH)] = None,
    delivered_only: Annotated[bool, Query(alias="deliveredOnly")] = False,
) -> OrderListResponse:
    return await _list_owned_orders(db, buyer, page, limit, search, delivered_only)


async def _list_owned_orders(
    db: AsyncSession,
    buyer: User | AuthenticatedUser,
    page: int,
    limit: int,
    search: str | None = None,
    delivered_only: bool = False,
) -> OrderListResponse:
    offset, limit = page_params(page, limit)
    predicates = [Order.buyer_id == buyer.id]
    if delivered_only:
        predicates.append(Order.status == "delivered")
    if search and (search_term := search.strip()):
        predicates.append(Order.order_number.icontains(search_term, autoescape=True))
    count_result = await db.execute(select(func.count()).select_from(Order).where(*predicates))
    total = count_result.scalar_one()
    result = await db.execute(
        select(Order)
        .where(*predicates)
        .order_by(Order.created_at.desc(), Order.id.desc())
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
            buyer=order.contact_name or buyer.contact_name or f"#{buyer.id}",
            invoice_available=invoice_is_available(order),
            invoice_generated_at=(
                order.invoice_generated_at.isoformat() if order.invoice_generated_at else None
            ),
        )
        for order in orders_page
    ]
    has_more = page * limit < total
    return OrderListResponse(
        orders=orders,
        page=page,
        limit=limit,
        totalCount=total,
        nextPage=page + 1 if has_more else None,
    )


async def _get_owned_order(
    db: AsyncSession,
    buyer: User | AuthenticatedUser,
    order_number: str,
    *,
    for_update: bool = False,
) -> Order:
    query = select(Order).where(Order.order_number == order_number, Order.buyer_id == buyer.id)
    if for_update:
        query = query.with_for_update().execution_options(populate_existing=True)
    result = await db.execute(query)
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
    return await build_order_detail(db, order)


@router.get("/orders/{order_number}/reorder", response_model=ReorderResponse)
async def reorder_preview(
    order_number: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[User, Depends(require_role("buyer"))],
) -> ReorderResponse:
    """Preview a delivered order using current price, rules, and availability."""
    pricing_context = await load_pricing_context(db, buyer)
    order = await _get_owned_order(db, buyer, order_number)
    if order.status != "delivered":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="REORDER_REQUIRES_DELIVERED_ORDER"
        )
    items = (
        (
            await db.execute(
                select(OrderItem).where(OrderItem.order_id == order.id).order_by(OrderItem.id)
            )
        )
        .scalars()
        .all()
    )
    values = await get_values(db)
    current = await get_current_reorder_items(
        db, list(items), values, pricing_context=pricing_context
    )
    return ReorderResponse(
        order_number=order.order_number,
        items=[ReorderItemOut(**item) for item in current],
    )


@router.post("/orders/{order_number}/cancel")
async def cancel_order(
    order_number: str,
    request: Request,
    body: OrderCancelRequest,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    buyer: Annotated[User, Depends(require_role("buyer"))],
) -> dict[str, Any]:
    """Allow a buyer to cancel their own order prior to dispatch."""
    if await buyer_writes_blocked(db):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="BUYER_MAINTENANCE_MODE"
        )
    order = await _get_owned_order(db, buyer, order_number)
    await fence_order_inventory_effects(db, [order.id], actor_id=buyer.id, action="release")
    order = await _get_owned_order(db, buyer, order_number, for_update=True)
    if order.status not in ("submitted", "approved", "processing"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Order cannot be cancelled in '{order.status}' status (cannot cancel after dispatch)",
        )

    reason = (body.reason or "").strip() or "Cancelled by buyer"
    request_id = request.headers.get("x-request-id")
    try:
        transition = await transition_order_lifecycle(
            db,
            order_id=order.id,
            to_status="cancelled",
            actor_id=buyer.id,
            actor_role="buyer",
            reason=reason,
            request_id=request_id,
            ip_address=request.client.host if request.client else None,
            expected_buyer_id=buyer.id,
            locked_order=order,
            order_lock_held=True,
        )
        order = transition.order
    except OrderLifecycleError as error:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND
            if error.code == "ORDER_NOT_FOUND"
            else status.HTTP_409_CONFLICT,
            detail={
                "detail": error.message or error.code,
                "code": error.code,
                "message": error.message or error.code,
            },
        ) from error

    await _notify_admins_cancelled_order(db, order, reason)

    log_event(
        action="order.cancelled_by_buyer",
        status=200,
        level="INFO",
        status_code=200,
        message="Order cancelled by buyer",
        order_id=order_number,
        buyer_id=buyer.id,
        reason=reason,
        request_id=request_id,
    )

    return {"ok": True, "order_number": order_number, "status": "cancelled", "reason": reason}


@router.get("/orders/{order_number}/invoice")
async def download_order_invoice(
    order_number: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    token: str | None = Query(default=None),
    auth_token: Annotated[str | None, Depends(oauth2_scheme)] = None,
) -> Response:
    """Download a PDF invoice using either a valid 7-day secure token or authenticated session."""
    order_res = await db.execute(select(Order).where(Order.order_number == order_number))
    order = order_res.scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
    if not invoice_is_available(order):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not available")

    authorized = False
    if token:
        try:
            verify_invoice_token(
                token,
                expected_order_number=order_number,
                expected_invoice_version=order.invoice_version,
            )
            authorized = True
        except ValueError as e:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(e)) from e

    if not authorized:
        if not auth_token:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required or valid token needed",
            )
        identity = await verify_access_token(auth_token)
        user_res = await db.execute(select(User).where(User.auth_user_id == identity.get("sub")))
        user = user_res.scalar_one_or_none()
        if user is None:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")
        authenticated_user = AuthenticatedUser(
            id=user.id,
            business_name=user.business_name or "",
            contact_name=user.contact_name or "",
            email=user.email,
            phone=user.phone,
            auth_user_id=user.auth_user_id,
            role=user.role,
            status=user.status,
            password_change_required=user.password_change_required,
        )
        authenticated_user = await require_active_user(authenticated_user)
        if authenticated_user.role == "buyer":
            await require_buyer_owner(authenticated_user, identity)
            if authenticated_user.id != order.buyer_id:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")
        elif authenticated_user.role in {"admin", "super_admin"}:
            await require_role("admin")(authenticated_user, identity, db)
            if authenticated_user.role == "admin":
                await require_permissions(authenticated_user, db, "orders.read")
        else:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN, detail="INSUFFICIENT_PERMISSION"
            )

    pdf_bytes = await _invoice_pdf_bytes(db, order)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'inline; filename="Invoice-{order.order_number}.pdf"',
            "Cache-Control": "private, no-store",
        },
    )


@router.get("/invoices/{token}")
async def download_invoice_by_token(
    token: str,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    """Direct time-limited 7-day invoice download entrypoint via signed token."""
    try:
        claims = verify_invoice_token(token)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(e)) from e

    order_number = claims.get("order_number")
    order_res = await db.execute(select(Order).where(Order.order_number == order_number))
    order = order_res.scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
    if not invoice_is_available(order):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not available")
    if claims.get("order_id") != order.id or claims.get("invoice_version") != order.invoice_version:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invoice download link is no longer valid",
        )

    pdf_bytes = await _invoice_pdf_bytes(db, order)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'inline; filename="Invoice-{order.order_number}.pdf"',
            "Cache-Control": "private, no-store",
        },
    )
