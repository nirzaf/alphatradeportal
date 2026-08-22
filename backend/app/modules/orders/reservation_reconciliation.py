"""Audited reconciliation for legacy orders with unknown reservation ownership."""

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.orders.models import Order
from app.platform.observability.audit import record_event as record_audit_event


RECONCILABLE_ORDER_STATUSES = {"submitted", "approved", "processing"}


@dataclass
class ReservationReconciliationError(RuntimeError):
    code: str


async def reconcile_inventory_reservation(
    db: AsyncSession,
    *,
    order_id: int,
    reservation_active: bool,
    actor_id: int,
    reason: str,
    request_id: str | None,
    ip_address: str | None,
) -> Order:
    """Resolve one legacy marker from reviewed evidence without changing stock."""
    order = (
        await db.execute(
            select(Order)
            .where(Order.id == order_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if order is None:
        raise ReservationReconciliationError("ORDER_NOT_FOUND")
    if order.inventory_reservation_active is not None:
        raise ReservationReconciliationError(
            "INVENTORY_RESERVATION_STATE_ALREADY_RECONCILED"
        )
    if order.status not in RECONCILABLE_ORDER_STATUSES:
        raise ReservationReconciliationError(
            "INVENTORY_RESERVATION_RECONCILIATION_NOT_ALLOWED"
        )

    order.inventory_reservation_active = reservation_active
    await record_audit_event(
        db,
        event_type="order_inventory_reservation_reconciled",
        actor_id=actor_id,
        target_type="order",
        target_id=order.order_number,
        previous={"inventory_reservation_active": None},
        new={
            "inventory_reservation_active": reservation_active,
            "order_status": order.status,
        },
        reason=reason,
        request_id=request_id,
        ip_address=ip_address,
    )
    return order
