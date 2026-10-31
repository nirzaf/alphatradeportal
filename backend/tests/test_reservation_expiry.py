import asyncio
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import AsyncMock

import pytest
from app.modules.catalog.models import Product
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.models import Notification
from app.modules.notifications.sms_outbox import SmsOutbox
from app.modules.orders import reservation_expiry
from app.modules.orders.models import Order, OrderItem, OrderStatusHistory
from app.platform.observability.audit import AuditEvent
from sqlalchemy.dialects import postgresql

from .conftest import FakeResult, FakeSession, make_user


@pytest.fixture(autouse=True)
def expiry_inventory_boundaries(monkeypatch):
    async def fence(db, identifiers, **kwargs):
        for identifier in identifiers:
            db.info[("inventory_order_scope", identifier)] = True
        return identifiers

    monkeypatch.setattr(reservation_expiry, "fence_order_inventory_effects", fence)
    monkeypatch.setattr(reservation_expiry, "prepare_order_inventory_batch", AsyncMock())
    monkeypatch.setattr("app.modules.inventory.services.release_order_inventory", AsyncMock())


class RecordingSession(FakeSession):
    def __init__(self, results):
        super().__init__(results)
        self.statements = []

    async def execute(self, statement, *args, **kwargs):
        self.statements.append(statement)
        return await super().execute(statement, *args, **kwargs)


def make_product() -> Product:
    return Product(
        id=10,
        sku="EXP-10",
        name="Reserved product",
        category="Test",
        pack="case",
        price=Decimal("10.00"),
        stock=20,
        reserved_stock=8,
        active=True,
    )


@pytest.mark.asyncio
async def test_owned_reservation_expires_after_runtime_inventory_is_disabled(monkeypatch):
    now = datetime(2026, 8, 14, tzinfo=timezone.utc)
    order = Order(
        id=1,
        order_number="AT-EXP-1",
        buyer_id=2,
        total_amount=Decimal("50.00"),
        item_count=5,
        status="submitted",
        inventory_reservation_active=True,
        created_at=now - timedelta(days=8),
        phone="+94770000002",
    )
    item = OrderItem(
        id=2,
        order_id=1,
        product_id=10,
        quantity=5,
        fulfilled_quantity=1,
        unit_price=Decimal("10.00"),
    )
    product = make_product()
    session = RecordingSession(
        [
            FakeResult(rows=[order.id]),
            FakeResult(rows=[order]),
            FakeResult(rows=[item]),
            FakeResult(make_user(user_id=2)),
        ]
    )

    async def inventory_disabled(_db):
        return {"enable_inventory": False}

    monkeypatch.setattr(
        "app.modules.orders.lifecycle.get_runtime_values",
        inventory_disabled,
    )
    released = await reservation_expiry.release_expired_reservations(session, now=now)

    assert released == 1
    assert product.reserved_stock == 8  # no legacy counter mutation in this unit
    from app.modules.inventory import services as inventory

    assert inventory.release_order_inventory.await_args.kwargs == {
        "order_id": 1,
        "actor_id": None,
        "request_id": None,
    }
    assert order.status == "cancelled"
    assert order.cancel_reason == reservation_expiry.EXPIRY_REASON
    history = next(entry for entry in session.added if isinstance(entry, OrderStatusHistory))
    assert history.from_status == "submitted"
    assert history.to_status == "cancelled"
    assert history.actor_role == "system"
    assert order.inventory_reservation_active is False
    assert len([entry for entry in session.added if isinstance(entry, OrderStatusHistory)]) == 1
    assert len([entry for entry in session.added if isinstance(entry, AuditEvent)]) == 1
    assert len([entry for entry in session.added if isinstance(entry, Notification)]) == 1
    assert len([entry for entry in session.added if isinstance(entry, EmailOutbox)]) == 1
    assert len([entry for entry in session.added if isinstance(entry, SmsOutbox)]) == 1
    reads = [statement for statement in session.statements if "FROM orders" in str(statement)]
    candidate_sql = str(reads[0].compile(dialect=postgresql.dialect()))
    locked_sql = next(
        str(statement.compile(dialect=postgresql.dialect()))
        for statement in reads
        if getattr(statement, "_for_update_arg", None) is not None
    )
    assert "inventory_reservation_active IS true" in candidate_sql
    assert "FOR UPDATE" not in candidate_sql
    assert "FOR UPDATE SKIP LOCKED" in locked_sql and "ORDER BY orders.id" in locked_sql
    reservation_expiry.prepare_order_inventory_batch.assert_awaited_once_with(session, [order.id])


@pytest.mark.asyncio
async def test_order_without_reservation_is_not_expired_when_runtime_inventory_is_enabled(
    monkeypatch,
):
    session = RecordingSession([FakeResult(rows=[])])

    async def inventory_enabled(_db):
        return {"enable_inventory": True}

    monkeypatch.setattr(
        "app.modules.orders.lifecycle.get_runtime_values",
        inventory_enabled,
    )
    assert await reservation_expiry.release_expired_reservations(session) == 0
    candidate = next(
        statement for statement in session.statements if "FROM orders" in str(statement)
    )
    order_sql = str(candidate.compile(dialect=postgresql.dialect()))
    assert "inventory_reservation_active IS true" in order_sql


@pytest.mark.asyncio
async def test_reservation_worker_commits_between_bounded_chunks(monkeypatch):
    sessions = [FakeSession([]), FakeSession([])]

    class Context:
        def __init__(self, session):
            self.session = session

        async def __aenter__(self):
            return self.session

        async def __aexit__(self, *_args):
            return False

    contexts = [Context(session) for session in sessions]
    monkeypatch.setattr(reservation_expiry, "async_session", lambda: contexts.pop(0))
    release = AsyncMock(side_effect=[20, 5])
    monkeypatch.setattr(reservation_expiry, "release_expired_reservations", release)
    monkeypatch.setattr(reservation_expiry.settings, "reservation_expiry_batch_size", 25)

    async def stop_after_cycle(_seconds):
        raise asyncio.CancelledError

    monkeypatch.setattr(reservation_expiry.asyncio, "sleep", stop_after_cycle)
    with pytest.raises(asyncio.CancelledError):
        await reservation_expiry.worker_loop()

    assert [call.kwargs["batch_size"] for call in release.await_args_list] == [20, 5]
