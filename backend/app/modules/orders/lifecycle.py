"""Canonical Orders-owned lifecycle application service."""

from dataclasses import dataclass
from datetime import datetime, timezone
import uuid

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import User
from app.modules.inventory.public import (
    InventoryError,
    adjust_stock_for_decision_override,
    apply_transition_stock_effects,
)
from app.modules.notifications.public import (
    create_notification,
    order_approval_sms,
    order_status_sms,
    queue_email,
    queue_sms,
)
from app.modules.orders.invoice_tokens import generate_invoice_token
from app.modules.orders.models import Order, OrderItem, OrderStatusHistory
from app.modules.orders.state_machine import validate_transition_values
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.settings.runtime_values import get_runtime_values


INVOICE_STATUSES = {"approved", "processing", "dispatched", "delivered"}


class OrderLifecycleError(RuntimeError):
    def __init__(self, code: str, message: str | None = None) -> None:
        super().__init__(message or code)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class OrderTransitionResult:
    order: Order
    changed: bool
    previous_status: str
    revoked_object_key: str | None = None


def invoice_is_available(order: Order) -> bool:
    return bool(
        order.status in INVOICE_STATUSES
        and order.invoice_generated_at
        and order.invoice_asset_id
        and order.invoice_revoked_at is None
        and int(order.invoice_version or 0) > 0
    )


async def _archive_current_invoice(db: AsyncSession, order: Order) -> str | None:
    if not order.invoice_asset_id:
        return None
    object_key = await db.scalar(
        text("SELECT object_key FROM media_assets WHERE id=:asset_id"),
        {"asset_id": order.invoice_asset_id},
    )
    await db.execute(
        text("UPDATE media_assets SET status='archived', updated_at=NOW() WHERE id=:asset_id"),
        {"asset_id": order.invoice_asset_id},
    )
    return str(object_key) if object_key else None


async def _revoke_invoice(
    db: AsyncSession,
    order: Order,
    *,
    actor_id: int | None,
    request_id: str | None,
    ip_address: str | None,
) -> str | None:
    if int(order.invoice_version or 0) <= 0 or order.invoice_revoked_at is not None:
        return None
    object_key = await _archive_current_invoice(db, order)
    order.invoice_revoked_at = datetime.now(timezone.utc)
    order.invoice_url = None
    await record_audit_event(
        db,
        event_type="order_invoice_revoked",
        actor_id=actor_id,
        target_type="order",
        target_id=order.order_number,
        previous={"invoice_version": order.invoice_version},
        new={"invoice_revoked": True},
        request_id=request_id,
        ip_address=ip_address,
    )
    return object_key


async def _issue_invoice(
    db: AsyncSession,
    order: Order,
    items: list[OrderItem],
    *,
    actor_id: int | None,
    buyer: User | None,
    request_id: str | None,
    ip_address: str | None,
) -> str:
    if order.invoice_asset_id and order.invoice_revoked_at is None:
        await _archive_current_invoice(db, order)

    order.invoice_version = int(order.invoice_version or 0) + 1
    order.invoice_revoked_at = None
    asset_uuid = str(uuid.uuid4())
    object_key = f"invoices/{order.order_number}_v{order.invoice_version}_{asset_uuid[:8]}.pdf"
    api_url = f"/api/v1/orders/{order.order_number}/invoice"
    asset_id = (
        await db.execute(
            text(
                """
                INSERT INTO media_assets
                    (actor_user_id, filename, object_key, public_url, mime_type,
                     size_bytes, title, status, enhancement_status, created_at, updated_at)
                VALUES
                    (:actor_id, :filename, :object_key, :public_url, 'application/pdf',
                     :size_bytes, :title, 'invoice_cache_pending', 'not_started', NOW(), NOW())
                RETURNING id
                """
            ),
            {
                "actor_id": actor_id,
                "filename": f"Invoice_{order.order_number}_v{order.invoice_version}.pdf",
                "object_key": object_key,
                "public_url": api_url,
                # The worker fills the exact size after rendering and caching.
                # Keeping rendering out of this transaction prevents CPU and
                # object-storage work from extending the order row lock.
                "size_bytes": 0,
                "title": f"Invoice for Order #{order.order_number} (v{order.invoice_version})",
            },
        )
    ).scalar_one()
    order.invoice_asset_id = asset_id
    order.invoice_url = api_url
    order.invoice_generated_at = datetime.now(timezone.utc)
    await db.flush()

    token = generate_invoice_token(
        order.order_number,
        order.id,
        order.invoice_version,
        expires_in_days=7,
    )
    download_link = f"{settings.buyer_portal_url}/api/v1/invoices/{token}"
    language = buyer.language_preference if buyer and buyer.language_preference in {"en", "si", "ta"} else "en"
    phone = order.phone or (buyer.phone if buyer else None)
    await queue_sms(
        db,
        phone,
        order_approval_sms(
            order.order_number,
            download_link,
            settings.buyer_portal_url,
            language,
        ),
        purpose="order-approval",
        language=language,
        entity_type="order",
        entity_id=order.order_number,
    )
    await record_audit_event(
        db,
        event_type="order_invoice_issued",
        actor_id=actor_id,
        target_type="order",
        target_id=order.order_number,
        new={"invoice_version": order.invoice_version, "invoice_asset_id": asset_id},
        request_id=request_id,
        ip_address=ip_address,
    )
    return download_link


async def transition_order_lifecycle(
    db: AsyncSession,
    *,
    order_id: int,
    to_status: str,
    actor_id: int | None,
    actor_role: str,
    reason: str | None = None,
    request_id: str | None = None,
    ip_address: str | None = None,
    expected_buyer_id: int | None = None,
    allow_override: bool = False,
    runtime_values: dict[str, object] | None = None,
    job_id: str | None = None,
    job_type: str | None = None,
    attempt: int | None = None,
    locked_order: Order | None = None,
    order_lock_held: bool = False,
) -> OrderTransitionResult:
    if locked_order is not None and locked_order.id != order_id:
        raise OrderLifecycleError("ORDER_NOT_FOUND")
    if locked_order is not None:
        if not order_lock_held:
            raise OrderLifecycleError("ORDER_ROW_LOCK_REQUIRED")
        order = locked_order
    else:
        order = (
            await db.execute(
                select(Order)
                .where(Order.id == order_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
    if order is None or (expected_buyer_id is not None and order.buyer_id != expected_buyer_id):
        raise OrderLifecycleError("ORDER_NOT_FOUND")
    previous_status = order.status
    if previous_status == to_status:
        return OrderTransitionResult(order, False, previous_status)

    normalized_reason = (reason or "").strip() or None
    validation_error = validate_transition_values(
        previous_status,
        to_status,
        normalized_reason,
        allow_override=allow_override,
    )
    if validation_error:
        raise OrderLifecycleError("INVALID_ORDER_STATUS_TRANSITION", validation_error)

    effective_values = (
        runtime_values if runtime_values is not None else await get_runtime_values(db)
    )
    enable_inventory = bool(effective_values.get("enable_inventory", False))
    reservation_active = (
        enable_inventory
        if order.inventory_reservation_active is None
        else bool(order.inventory_reservation_active)
    )
    items = list(
        (
            await db.execute(
                select(OrderItem)
                .where(OrderItem.order_id == order.id)
                .order_by(OrderItem.product_id, OrderItem.id)
            )
        ).scalars().all()
    )
    try:
        if allow_override and previous_status == "rejected" and to_status == "approved":
            await adjust_stock_for_decision_override(
                db,
                items,
                previous_status,
                to_status,
                enable_inventory=enable_inventory,
            )
        await apply_transition_stock_effects(
            db,
            items,
            to_status,
            order_id=order.id,
            request_id=request_id or job_id,
            enable_inventory=reservation_active,
        )
    except InventoryError as error:
        raise OrderLifecycleError(error.code) from error

    buyer = (
        await db.execute(select(User).where(User.id == order.buyer_id))
    ).scalar_one_or_none()
    revoked_object_key: str | None = None
    # The generated invoice represents the newly approved state, not the old
    # submitted/rejected state held by the locked ORM object.
    order.status = to_status
    if to_status in {"cancelled", "rejected", "dispatched"}:
        order.inventory_reservation_active = False
    elif allow_override and previous_status == "rejected" and to_status == "approved":
        order.inventory_reservation_active = enable_inventory
    if to_status == "approved":
        await _issue_invoice(
            db,
            order,
            items,
            actor_id=actor_id,
            buyer=buyer,
            request_id=request_id or job_id,
            ip_address=ip_address,
        )
    elif to_status in {"cancelled", "rejected"} and previous_status in {"approved", "processing"}:
        revoked_object_key = await _revoke_invoice(
            db,
            order,
            actor_id=actor_id,
            request_id=request_id or job_id,
            ip_address=ip_address,
        )

    if to_status == "cancelled":
        order.cancel_reason = normalized_reason
    if to_status == "rejected":
        order.rejection_reason = normalized_reason
    elif to_status == "approved":
        order.rejection_reason = None
    db.add(
        OrderStatusHistory(
            order_id=order.id,
            from_status=previous_status,
            to_status=to_status,
            actor_id=actor_id,
            actor_role=actor_role,
            reason=normalized_reason,
            request_id=request_id or job_id,
        )
    )
    await record_audit_event(
        db,
        event_type="order_status_changed",
        actor_id=actor_id,
        target_type="order",
        target_id=order.order_number,
        previous={"status": previous_status},
        new={"status": to_status},
        reason=normalized_reason,
        request_id=request_id or job_id,
        ip_address=ip_address,
    )

    title_keys = {
        "approved": "notificationOrderApprovedTitle",
        "rejected": "notificationOrderRejectedTitle",
        "processing": "notificationOrderProcessingTitle",
        "dispatched": "notificationOrderDispatchedTitle",
        "delivered": "notificationOrderDeliveredTitle",
        "cancelled": "notificationOrderCancelledTitle",
    }
    body_keys = {key: value.replace("Title", "Body") for key, value in title_keys.items()}
    await create_notification(
        db,
        user_id=order.buyer_id,
        notification_type="order_status",
        title=f"Order {order.order_number} is now {to_status.replace('_', ' ')}",
        body=normalized_reason or "Order status updated.",
        title_key=title_keys.get(to_status),
        body_key=body_keys.get(to_status),
        variables={"orderNumber": order.order_number, "reason": normalized_reason or ""},
        entity_type="order",
        entity_id=order.order_number,
    )
    language = buyer.language_preference if buyer and buyer.language_preference in {"en", "si", "ta"} else "en"
    await queue_email(
        db,
        "order-status-update",
        buyer.email if buyer else None,
        {
            "name": order.contact_name or "",
            "businessName": order.business_name or "",
            "orderNumber": order.order_number,
            "status": to_status,
            "reason": normalized_reason or "",
        },
        language=language,
        entity_type="order",
        entity_id=order.order_number,
        job_id=job_id,
        job_type=job_type,
        attempt=attempt,
    )
    if to_status != "approved":
        await queue_sms(
            db,
            order.phone or (buyer.phone if buyer else None),
            order_status_sms(order.order_number, to_status, normalized_reason, language),
            purpose="order-status",
            language=language,
            entity_type="order",
            entity_id=order.order_number,
            job_id=job_id,
            job_type=job_type,
            attempt=attempt,
        )

    log_event(
        action="order.status.changed",
        status=200,
        level="INFO",
        status_code=200,
        message="Order status transition completed",
        order_id=order.order_number,
        from_status=previous_status,
        to_status=to_status,
        actor_id=actor_id,
        actor_role=actor_role,
        request_id=request_id or job_id,
        job_id=job_id,
        job_type=job_type,
        attempt=attempt,
    )
    return OrderTransitionResult(order, True, previous_status, revoked_object_key)
