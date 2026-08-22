from decimal import Decimal

import pytest

from app.modules.orders.lifecycle import OrderLifecycleError, transition_order_lifecycle
from app.modules.orders.models import Order
from app.modules.orders.reservation_reconciliation import (
    ReservationReconciliationError,
    reconcile_inventory_reservation,
)
from app.platform.observability.audit import AuditEvent
from .conftest import FakeResult, FakeSession


def make_legacy_order(*, status: str = "submitted") -> Order:
    return Order(
        id=71,
        order_number="AT-LEGACY-71",
        buyer_id=5,
        total_amount=Decimal("100.00"),
        status=status,
        item_count=1,
        inventory_reservation_active=None,
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("reservation_active", [True, False])
async def test_reconciliation_sets_only_unknown_marker_and_records_audit(
    reservation_active,
):
    order = make_legacy_order()
    session = FakeSession([FakeResult(order)])

    reconciled = await reconcile_inventory_reservation(
        session,
        order_id=order.id,
        reservation_active=reservation_active,
        actor_id=9,
        reason="Historical reservation ledger confirms ownership",
        request_id="req-reconcile",
        ip_address="127.0.0.1",
    )

    assert reconciled is order
    assert order.inventory_reservation_active is reservation_active
    audit = next(item for item in session.added if isinstance(item, AuditEvent))
    assert audit.event_type == "order_inventory_reservation_reconciled"
    assert audit.previous_values == {"inventory_reservation_active": None}
    assert audit.new_values == {
        "inventory_reservation_active": reservation_active,
        "order_status": "submitted",
    }
    assert audit.reason == "Historical reservation ledger confirms ownership"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("order", "expected_code"),
    [
        (
            Order(
                id=72,
                order_number="AT-KNOWN-72",
                buyer_id=5,
                total_amount=Decimal("100.00"),
                status="submitted",
                item_count=1,
                inventory_reservation_active=False,
            ),
            "INVENTORY_RESERVATION_STATE_ALREADY_RECONCILED",
        ),
        (
            make_legacy_order(status="cancelled"),
            "INVENTORY_RESERVATION_RECONCILIATION_NOT_ALLOWED",
        ),
    ],
)
async def test_reconciliation_rejects_known_or_terminal_orders(order, expected_code):
    session = FakeSession([FakeResult(order)])
    with pytest.raises(ReservationReconciliationError) as error:
        await reconcile_inventory_reservation(
            session,
            order_id=order.id,
            reservation_active=False,
            actor_id=9,
            reason="Historical evidence was reviewed by operations",
            request_id=None,
            ip_address=None,
        )
    assert error.value.code == expected_code
    assert not session.added


@pytest.mark.asyncio
async def test_reconciliation_rejects_missing_order():
    session = FakeSession([FakeResult(None)])
    with pytest.raises(ReservationReconciliationError) as error:
        await reconcile_inventory_reservation(
            session,
            order_id=999,
            reservation_active=False,
            actor_id=9,
            reason="Historical evidence was reviewed by operations",
            request_id=None,
            ip_address=None,
        )
    assert error.value.code == "ORDER_NOT_FOUND"
    assert not session.added


@pytest.mark.asyncio
@pytest.mark.parametrize("destination", ["approved", "processing"])
async def test_unknown_marker_blocks_pre_invoice_lifecycle_progress(destination):
    status = "submitted" if destination == "approved" else "approved"
    order = make_legacy_order(status=status)
    session = FakeSession([FakeResult(order)])

    with pytest.raises(OrderLifecycleError) as error:
        await transition_order_lifecycle(
            session,
            order_id=order.id,
            to_status=destination,
            actor_id=4,
            actor_role="admin",
        )

    assert error.value.code == "INVENTORY_RESERVATION_STATE_UNKNOWN"
    assert order.status == status
    assert order.invoice_version in {None, 0}
    assert not session.added
