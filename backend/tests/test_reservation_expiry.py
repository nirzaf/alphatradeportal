from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest
from sqlalchemy.dialects import postgresql

from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.models import Notification
from app.modules.notifications.sms_outbox import SmsOutbox
from app.modules.orders.models import Order, OrderItem, OrderStatusHistory
from app.modules.catalog.models import Product
from app.modules.orders import reservation_expiry
from app.platform.observability.audit import AuditEvent

from .conftest import FakeResult, FakeSession, make_user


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
        created_at=now - timedelta(days=8),
        inventory_reservation_active=True,
        phone="+94770000002",
    )
    item = OrderItem(id=2, order_id=1, product_id=10, quantity=5, fulfilled_quantity=1, unit_price=Decimal("10.00"))
    product = make_product()
    session = RecordingSession([
        FakeResult(0),
        FakeResult(rows=[order]),
        FakeResult(rows=[item]),
        FakeResult(rows=[product]),
        FakeResult(make_user(user_id=2)),
    ])

    async def inventory_disabled(_db):
        return {"enable_inventory": False}

    monkeypatch.setattr(
        "app.modules.orders.lifecycle.get_runtime_values",
        inventory_disabled,
    )
    released = await reservation_expiry.release_expired_reservations(session, now=now)

    assert released == 1
    assert product.reserved_stock == 3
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
    order_sql = str(session.statements[1].compile(dialect=postgresql.dialect()))
    assert "inventory_reservation_active IS true" in order_sql
    assert "FOR UPDATE SKIP LOCKED" in order_sql
    product_statement = next(
        statement for statement in session.statements if "FROM products" in str(statement)
    )
    product_sql = str(product_statement.compile(dialect=postgresql.dialect()))
    assert "ORDER BY products.id" in product_sql
    assert "FOR UPDATE" in product_sql


@pytest.mark.asyncio
async def test_order_without_reservation_is_not_expired_when_runtime_inventory_is_enabled(monkeypatch):
    session = RecordingSession([FakeResult(0), FakeResult(rows=[])])

    async def inventory_enabled(_db):
        return {"enable_inventory": True}

    monkeypatch.setattr(
        "app.modules.orders.lifecycle.get_runtime_values",
        inventory_enabled,
    )
    assert await reservation_expiry.release_expired_reservations(session) == 0
    order_sql = str(session.statements[1].compile(dialect=postgresql.dialect()))
    assert "inventory_reservation_active IS true" in order_sql


@pytest.mark.asyncio
async def test_legacy_null_reservation_marker_is_reported_but_not_mutated(monkeypatch):
    events = []
    session = RecordingSession([FakeResult(2), FakeResult(rows=[])])
    monkeypatch.setattr(
        reservation_expiry,
        "log_event",
        lambda **event: events.append(event),
    )

    assert await reservation_expiry.release_expired_reservations(
        session,
        job_id="reservation-job-1",
    ) == 0

    legacy_sql = str(session.statements[0].compile(dialect=postgresql.dialect()))
    assert "inventory_reservation_active IS NULL" in legacy_sql
    assert len(
        [event for event in events if event["action"] == "inventory.reservations.legacy_unknown_detected"]
    ) == 1
    warning = next(
        event for event in events if event["action"] == "inventory.reservations.legacy_unknown_detected"
    )
    assert warning["count"] == 2
    assert warning["job_id"] == "reservation-job-1"
    assert warning["cutoff"]
