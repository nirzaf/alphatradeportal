from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest
from sqlalchemy.dialects import postgresql

from app.modules.orders.models import Order, OrderItem, OrderStatusHistory
from app.modules.catalog.models import Product
from app.modules.orders import reservation_expiry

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
async def test_expired_reservations_are_released_once_under_skip_locked(monkeypatch):
    now = datetime(2026, 8, 14, tzinfo=timezone.utc)
    order = Order(
        id=1,
        order_number="AT-EXP-1",
        buyer_id=2,
        total_amount=Decimal("50.00"),
        item_count=5,
        status="submitted",
        created_at=now - timedelta(days=8),
    )
    item = OrderItem(id=2, order_id=1, product_id=10, quantity=5, fulfilled_quantity=1, unit_price=Decimal("10.00"))
    product = make_product()
    session = RecordingSession([
        FakeResult(rows=[order]),
        FakeResult(rows=[item]),
        FakeResult(rows=[product]),
        FakeResult(make_user(user_id=2)),
    ])

    async def inventory_enabled(_db):
        return {"enable_inventory": True}

    monkeypatch.setattr(reservation_expiry, "get_values", inventory_enabled)
    released = await reservation_expiry.release_expired_reservations(session, now=now)

    assert released == 1
    assert product.reserved_stock == 3
    assert order.status == "cancelled"
    assert order.cancel_reason == reservation_expiry.EXPIRY_REASON
    history = next(entry for entry in session.added if isinstance(entry, OrderStatusHistory))
    assert history.from_status == "submitted"
    assert history.to_status == "cancelled"
    assert history.actor_role == "system"
    order_sql = str(session.statements[0].compile(dialect=postgresql.dialect()))
    assert "FOR UPDATE SKIP LOCKED" in order_sql
    product_sql = str(session.statements[2].compile(dialect=postgresql.dialect()))
    assert "ORDER BY products.id" in product_sql
    assert "FOR UPDATE" in product_sql


@pytest.mark.asyncio
async def test_reservation_expiry_is_inert_when_inventory_is_disabled(monkeypatch):
    session = RecordingSession([])

    async def inventory_disabled(_db):
        return {"enable_inventory": False}

    monkeypatch.setattr(reservation_expiry, "get_values", inventory_disabled)
    assert await reservation_expiry.release_expired_reservations(session) == 0
    assert session.statements == []
