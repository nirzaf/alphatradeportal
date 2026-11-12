from decimal import Decimal

import pytest
from app.modules.buyers.public import User
from app.modules.orders.admin_router import alter_order, update_fulfillment
from app.modules.orders.models import Order, OrderItem, OrderItemAdjustment
from app.modules.orders.schemas import (
    FulfillmentItem,
    FulfillmentUpdate,
    OrderAlterationRequest,
    OrderItemAlteration,
)

from .conftest import FakeResult, FakeSession


@pytest.fixture(autouse=True)
def order_fence_boundary(monkeypatch):
    async def fence(db, identifiers, **kwargs):
        for identifier in identifiers:
            db.info[("inventory_order_scope", identifier)] = True
        return identifiers

    monkeypatch.setattr("app.modules.orders.admin_router.fence_order_inventory_effects", fence)


@pytest.mark.asyncio
async def test_order_item_adjustment_records_audit_on_alteration():
    admin = User(
        id=99, email="admin@alphatrade.com", role="admin", status="active", contact_name="Admin"
    )
    order = Order(
        id=1,
        order_number="AT-2026-0001",
        buyer_id=10,
        status="submitted",
        inventory_reservation_active=False,
        total_amount=Decimal("1000.00"),
        currency="LKR",
        item_count=10,
        business_name="Buyer Corp",
        contact_name="Buyer",
    )
    item1 = OrderItem(
        id=101,
        order_id=1,
        product_id=5,
        sku="SKU-5",
        product_name="Product 5",
        pack="1 box",
        quantity=6,
        unit_price=Decimal("100.00"),
        line_total=Decimal("600.00"),
        fulfilled_quantity=0,
    )
    item2 = OrderItem(
        id=102,
        order_id=1,
        product_id=6,
        sku="SKU-6",
        product_name="Product 6",
        pack="1 box",
        quantity=4,
        unit_price=Decimal("100.00"),
        line_total=Decimal("400.00"),
        fulfilled_quantity=0,
    )

    body = OrderAlterationRequest(
        items=[
            OrderItemAlteration(item_id=101, quantity=3),  # Reduced from 6 to 3
            OrderItemAlteration(item_id=102, quantity=0),  # Removed
        ],
        reason_code="out_of_stock",
        custom_reason="Supplier short shipment",
    )

    class MockRequest:
        headers = {"x-request-id": "req-123"}
        client = None

    class MockDB(FakeSession):
        def __init__(self):
            super().__init__([])
            self.added = []
            self.deleted = []

        def add(self, obj):
            self.added.append(obj)

        async def delete(self, obj):
            self.deleted.append(obj)

        async def execute(self, query):
            # First execute: select Order with_for_update
            # Second execute: select OrderItem
            if "orders.id" in str(query):
                return FakeResult(order)
            if "order_items.order_id" in str(query):
                return FakeResult(rows=[item1, item2])
            return FakeResult(rows=[])

    mock_db = MockDB()
    res = await alter_order(
        order_id=1,
        body=body,
        request=MockRequest(),
        db=mock_db,
        admin=admin,
    )

    assert res["ok"] is True
    assert order.item_count == 3
    assert order.total_amount == Decimal("300.00")

    adjustments = [item for item in mock_db.added if isinstance(item, OrderItemAdjustment)]
    assert len(adjustments) == 2

    # item1 reduction
    adj1 = next(a for a in adjustments if a.order_item_id == 101)
    assert adj1.original_quantity == 6
    assert adj1.final_quantity == 3
    assert adj1.adjustment_type == "reduced"
    assert adj1.reason_code == "out_of_stock"
    assert adj1.custom_reason == "Supplier short shipment"

    # item2 removal
    adj2 = next(a for a in adjustments if a.order_item_id == 102)
    assert adj2.original_quantity == 4
    assert adj2.final_quantity == 0
    assert adj2.adjustment_type == "removed"
    assert adj2.reason_code == "out_of_stock"
    assert adj2.custom_reason == "Supplier short shipment"


def make_order(status="submitted", total="1000.00", item_count=10):
    return Order(
        id=1,
        order_number="AT-2026-0001",
        buyer_id=10,
        status=status,
        inventory_reservation_active=False,
        total_amount=Decimal(total),
        currency="LKR",
        item_count=item_count,
        business_name="Buyer Corp",
        contact_name="Buyer",
    )


def make_item(item_id=101, product_id=5, quantity=6, price="100.00"):
    return OrderItem(
        id=item_id,
        order_id=1,
        product_id=product_id,
        sku=f"SKU-{product_id}",
        product_name=f"Product {product_id}",
        pack="1 box",
        quantity=quantity,
        unit_price=Decimal(price),
        line_total=Decimal(price) * quantity,
        fulfilled_quantity=0,
    )


def make_admin():
    return User(
        id=99, email="admin@alphatrade.com", role="admin", status="active", contact_name="Admin"
    )


class MockRequest:
    headers = {"x-request-id": "req-123"}
    client = None


class AlterMockDB(FakeSession):
    def __init__(self, order, items):
        super().__init__([])
        self._order = order
        self._items = items
        self.added = []
        self.deleted = []
        self.executed_statements = []

    def add(self, obj):
        self.added.append(obj)

    async def delete(self, obj):
        self.deleted.append(obj)

    async def execute(self, query):
        statement_str = str(query)
        self.executed_statements.append(statement_str)
        if "orders.id" in statement_str:
            return FakeResult(self._order)
        if "order_items.order_id" in statement_str:
            return FakeResult(rows=self._items)
        return FakeResult(rows=[])


@pytest.mark.asyncio
async def test_per_item_reason_overrides_request_reason():
    admin = make_admin()
    order = make_order()
    item1 = make_item(item_id=101, product_id=5, quantity=6)
    item2 = make_item(item_id=102, product_id=6, quantity=4)

    body = OrderAlterationRequest(
        items=[
            OrderItemAlteration(
                item_id=101,
                quantity=3,
                reason_code="insufficient_stock",
                custom_reason="Only 3 left",
            ),
            OrderItemAlteration(item_id=102, quantity=0),
        ],
        reason_code="customer_request",
        custom_reason="Buyer renegotiated",
    )

    mock_db = AlterMockDB(order, [item1, item2])
    res = await alter_order(order_id=1, body=body, request=MockRequest(), db=mock_db, admin=admin)

    assert res["ok"] is True
    adjustments = [item for item in mock_db.added if isinstance(item, OrderItemAdjustment)]
    adj1 = next(a for a in adjustments if a.order_item_id == 101)
    adj2 = next(a for a in adjustments if a.order_item_id == 102)
    assert adj1.reason_code == "insufficient_stock"
    assert adj1.custom_reason == "Only 3 left"
    assert adj2.reason_code == "customer_request"
    assert adj2.custom_reason == "Buyer renegotiated"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("request_reason", "item_reason", "field"),
    [
        ("other", None, "custom_reason"),
        ("out_of_stock", "other", "items.0.custom_reason"),
    ],
)
async def test_other_reason_requires_custom_explanation(request_reason, item_reason, field):
    admin = make_admin()
    order = make_order()
    item1 = make_item()

    body = OrderAlterationRequest(
        items=[OrderItemAlteration(item_id=101, quantity=3, reason_code=item_reason)],
        reason_code=request_reason,
    )

    mock_db = AlterMockDB(order, [item1])
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as exc:
        await alter_order(order_id=1, body=body, request=MockRequest(), db=mock_db, admin=admin)
    assert exc.value.status_code == 422
    assert "custom explanation is required" in exc.value.detail["detail"]
    assert exc.value.detail["code"] == "VALIDATION_ERROR"
    assert exc.value.detail["errors"] == [{"field": field}]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("request_reason", "item_reason", "field"),
    [
        ("made_up_code", None, "reason_code"),
        ("out_of_stock", "made_up_code", "items.0.reason_code"),
    ],
)
async def test_unknown_reason_code_rejected(request_reason, item_reason, field):
    admin = make_admin()
    order = make_order()
    item1 = make_item()

    body = OrderAlterationRequest(
        items=[OrderItemAlteration(item_id=101, quantity=3, reason_code=item_reason)],
        reason_code=request_reason,
    )

    mock_db = AlterMockDB(order, [item1])
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as exc:
        await alter_order(order_id=1, body=body, request=MockRequest(), db=mock_db, admin=admin)
    assert exc.value.status_code == 422
    assert "not supported" in exc.value.detail["detail"]
    assert exc.value.detail["code"] == "VALIDATION_ERROR"
    assert exc.value.detail["errors"] == [{"field": field}]


@pytest.mark.asyncio
async def test_processing_order_cannot_be_altered():
    admin = make_admin()
    order = make_order(status="processing")

    body = OrderAlterationRequest(
        items=[OrderItemAlteration(item_id=101, quantity=3)],
        reason_code="out_of_stock",
    )

    mock_db = AlterMockDB(order, [])
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as exc:
        await alter_order(order_id=1, body=body, request=MockRequest(), db=mock_db, admin=admin)
    assert exc.value.status_code == 409
    assert exc.value.detail["code"] == "ORDER_ITEMS_FROZEN_AFTER_APPROVAL"


@pytest.mark.asyncio
async def test_approved_order_commercial_state_and_invoice_remain_frozen():
    admin = make_admin()
    order = make_order(status="approved")
    order.inventory_reservation_active = True
    order.invoice_version = 3
    order.invoice_asset_id = 44
    item = make_item(quantity=6)
    original = (
        order.total_amount,
        order.item_count,
        order.inventory_reservation_active,
        order.invoice_version,
        order.invoice_asset_id,
        item.quantity,
    )
    body = OrderAlterationRequest(
        items=[OrderItemAlteration(item_id=item.id, quantity=3)],
        reason_code="out_of_stock",
    )
    mock_db = AlterMockDB(order, [item])

    from fastapi import HTTPException

    with pytest.raises(HTTPException) as exc:
        await alter_order(order_id=1, body=body, request=MockRequest(), db=mock_db, admin=admin)

    assert exc.value.status_code == 409
    assert exc.value.detail["code"] == "ORDER_ITEMS_FROZEN_AFTER_APPROVAL"
    assert (
        order.total_amount,
        order.item_count,
        order.inventory_reservation_active,
        order.invoice_version,
        order.invoice_asset_id,
        item.quantity,
    ) == original
    assert len(mock_db.executed_statements) == 1


@pytest.mark.asyncio
async def test_approved_order_fulfillment_remains_editable_and_uses_row_locks():
    admin = make_admin()
    order = make_order(status="approved")
    item = make_item(quantity=6)
    mock_db = AlterMockDB(order, [item])
    body = FulfillmentUpdate(items=[FulfillmentItem(item_id=item.id, fulfilled_quantity=4)])

    result = await update_fulfillment(
        order_id=order.id,
        body=body,
        request=MockRequest(),
        db=mock_db,
        admin=admin,
    )

    assert result["ok"] is True
    assert item.fulfilled_quantity == 4
    order_statement, item_statement = mock_db.executed_statements[:2]
    assert "FOR UPDATE" in order_statement
    assert "ORDER BY order_items.product_id, order_items.id" in item_statement
    assert "FOR UPDATE" in item_statement


@pytest.mark.asyncio
async def test_approved_order_can_explicitly_record_zero_fulfilled():
    admin = make_admin()
    order = make_order(status="approved")
    item = make_item(quantity=6)
    mock_db = AlterMockDB(order, [item])

    result = await update_fulfillment(
        order_id=order.id,
        body=FulfillmentUpdate(items=[FulfillmentItem(item_id=item.id, fulfilled_quantity=0)]),
        request=MockRequest(),
        db=mock_db,
        admin=admin,
    )

    assert result["ok"] is True
    assert item.fulfilled_quantity == 0
    assert item.fulfilled_quantity_explicit is True


@pytest.mark.asyncio
async def test_alter_locks_order_row_with_for_update():
    admin = make_admin()
    order = make_order()
    item1 = make_item()

    body = OrderAlterationRequest(
        items=[OrderItemAlteration(item_id=101, quantity=3)],
        reason_code="out_of_stock",
    )

    mock_db = AlterMockDB(order, [item1])
    await alter_order(order_id=1, body=body, request=MockRequest(), db=mock_db, admin=admin)

    order_statement = next(
        s for s in mock_db.executed_statements if "orders.id" in s and "FROM orders" in s
    )
    assert "FOR UPDATE" in order_statement


@pytest.mark.asyncio
async def test_all_items_removed_records_audit_before_rejection():
    admin = make_admin()
    order = make_order()
    item1 = make_item(item_id=101, product_id=5, quantity=6)
    item2 = make_item(item_id=102, product_id=6, quantity=4)

    body = OrderAlterationRequest(
        items=[
            OrderItemAlteration(item_id=101, quantity=0),
            OrderItemAlteration(item_id=102, quantity=0),
        ],
        reason_code="discontinued",
        custom_reason="Line discontinued by supplier",
    )

    mock_db = AlterMockDB(order, [item1, item2])
    res = await alter_order(order_id=1, body=body, request=MockRequest(), db=mock_db, admin=admin)

    assert res["status"] == "rejected"
    assert order.total_amount == Decimal("0.00")
    assert order.item_count == 0

    adjustments = [item for item in mock_db.added if isinstance(item, OrderItemAdjustment)]
    assert len(adjustments) == 2

    audit_events = [
        item
        for item in mock_db.added
        if getattr(item, "__class__", None).__name__ == "AuditEvent"
        and getattr(item, "event_type", None) == "order_items_altered"
    ]
    assert len(audit_events) == 1
    previous = audit_events[0].previous_values
    assert previous["total"] == "1000.00"
    assert len(previous["items"]) == 2
    assert audit_events[0].new_values == {"total": "0.00", "items": []}


@pytest.mark.asyncio
async def test_alter_records_adjustment_without_fake_status_history():
    """Quantity adjustment is durable without inventing a status transition."""
    admin = make_admin()
    order = make_order()
    item1 = make_item()

    body = OrderAlterationRequest(
        items=[OrderItemAlteration(item_id=101, quantity=3)],
        reason_code="quality_issue",
        custom_reason="Damaged during packing",
    )

    mock_db = AlterMockDB(order, [item1])
    await alter_order(order_id=1, body=body, request=MockRequest(), db=mock_db, admin=admin)

    adjustments = [item for item in mock_db.added if isinstance(item, OrderItemAdjustment)]
    assert len(adjustments) == 1
    history_entries = [
        item
        for item in mock_db.added
        if getattr(item, "__class__", None).__name__ == "OrderStatusHistory"
    ]
    assert history_entries == []
    assert item1.quantity == 3
    assert item1.line_total == Decimal("300.00")


@pytest.mark.asyncio
async def test_invalid_later_line_does_not_partially_mutate_earlier_lines():
    """Validation completes before mutation so a failed request is rollback-safe."""
    from fastapi import HTTPException

    admin = make_admin()
    order = make_order()
    item1 = make_item(item_id=101, quantity=6)
    body = OrderAlterationRequest(
        items=[
            OrderItemAlteration(item_id=101, quantity=3),
            OrderItemAlteration(item_id=999, quantity=1),
        ],
        reason_code="out_of_stock",
    )

    mock_db = AlterMockDB(order, [item1])
    with pytest.raises(HTTPException) as exc:
        await alter_order(order_id=1, body=body, request=MockRequest(), db=mock_db, admin=admin)

    assert exc.value.status_code == 422
    assert item1.quantity == 6
    assert item1.line_total == Decimal("600.00")
    assert not [item for item in mock_db.added if isinstance(item, OrderItemAdjustment)]
    assert mock_db.deleted == []
    assert order.total_amount == Decimal("1000.00")
