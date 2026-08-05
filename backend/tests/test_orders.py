"""Phase 2 order workflow tests (spec §20).

Covers: idempotent order creation (test 9), cross-buyer order isolation
(test 6), invalid state transitions (test 12), cancellation stock release
with the optional inventory module (test 10), quantity rules, and price
change warnings.
"""
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest

from app.config import settings
from app.models.notification import Notification
from app.models.order import IdempotencyKey, Order, OrderItem, OrderStatusHistory
from app.models.product import Product

from .conftest import FakeResult, FakeSession, make_user


@pytest.fixture
def buyer_identity(monkeypatch):
    async def fake_verify(_token):
        return {"sub": "auth-1", "email": "buyer@example.com", "mfa": False}

    monkeypatch.setattr("app.security.jwt_verifier.verify_access_token", fake_verify)


@pytest.fixture
def admin_identity(monkeypatch):
    async def fake_verify(_token):
        return {"sub": "auth-9", "email": "admin@example.com", "mfa": True}

    monkeypatch.setattr("app.security.jwt_verifier.verify_access_token", fake_verify)


AUTH = {"Authorization": "Bearer valid-token"}


def make_product(product_id=10, price="250.00", stock=100, minimum_order=1, increment=1, reserved=0):
    return Product(
        id=product_id,
        sku=f"SKU-{product_id}",
        name="Ceylon Tea",
        category="Beverages",
        pack="12 boxes",
        price=Decimal(price),
        old_price=None,
        stock=stock,
        reserved_stock=reserved,
        minimum_order=minimum_order,
        order_increment=increment,
        active=True,
    )


def make_order(order_id=1, buyer_id=1, status="pending", minutes_ago=5):
    return Order(
        id=order_id,
        order_number=f"AT-{order_id:010d}",
        buyer_id=buyer_id,
        total_amount=Decimal("250.00"),
        status=status,
        item_count=5,
        created_at=datetime.now(timezone.utc) - timedelta(minutes=minutes_ago),
        business_name="Test Business",
        contact_name="Test Buyer",
        currency="LKR",
    )


def queue(client, *sessions):
    for session in sessions:
        client.sessions.append(session)
    return sessions


# ---------------------------------------------------------------- creation


def test_create_order_starts_pending_with_snapshots(client, buyer_identity):
    buyer = make_user()
    product = make_product()
    session_order, session_products = FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(rows=[product])])
    queue(client, session_order, session_products)

    response = client.post("/api/orders", headers=AUTH, json={"items": [{"product_id": 10, "quantity": 5}]})

    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True
    assert body["total"] == "1250.00"
    order = next(item for item in session_products.added if isinstance(item, Order))
    assert order.status == "pending"
    assert order.business_name == "Test Business"
    line = next(item for item in session_products.added if isinstance(item, OrderItem))
    assert line.sku == "SKU-10"
    assert line.product_name == "Ceylon Tea"
    assert line.line_total == Decimal("1250.00")
    assert any(isinstance(item, Notification) for item in session_products.added)


def test_create_order_without_inventory_module_ignores_stock(client, buyer_identity):
    """Inventory is optional (§7): zero stock must not block orders when disabled."""
    buyer = make_user()
    product = make_product(stock=0)
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(rows=[product])]))

    response = client.post("/api/orders", headers=AUTH, json={"items": [{"product_id": 10, "quantity": 5}]})

    assert response.status_code == 200


def test_create_order_rejects_insufficient_available_stock_when_inventory_enabled(client, buyer_identity, monkeypatch):
    monkeypatch.setattr(settings, "enable_inventory", True)
    buyer = make_user()
    product = make_product(stock=5, reserved=3)  # available = 2
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(rows=[product])]))

    response = client.post("/api/orders", headers=AUTH, json={"items": [{"product_id": 10, "quantity": 3}]})

    assert response.status_code == 409
    assert "Insufficient stock" in response.json()["detail"]


def test_create_order_reserves_stock_when_inventory_enabled(client, buyer_identity, monkeypatch):
    monkeypatch.setattr(settings, "enable_inventory", True)
    buyer = make_user()
    product = make_product(stock=10)
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(rows=[product])]))

    response = client.post("/api/orders", headers=AUTH, json={"items": [{"product_id": 10, "quantity": 4}]})

    assert response.status_code == 200
    assert product.reserved_stock == 4
    assert product.stock == 10  # on-hand untouched until shipment


def test_create_order_enforces_order_increment(client, buyer_identity):
    buyer = make_user()
    product = make_product(minimum_order=24, increment=24)
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(rows=[product])]))

    response = client.post("/api/orders", headers=AUTH, json={"items": [{"product_id": 10, "quantity": 25}]})

    assert response.status_code == 400
    assert "multiples of 24" in response.json()["detail"]


def test_create_order_surfaces_price_change_warnings(client, buyer_identity):
    buyer = make_user()
    product = make_product(price="250.00")
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(rows=[product])]))

    response = client.post(
        "/api/orders",
        headers=AUTH,
        json={"items": [{"product_id": 10, "quantity": 1, "expected_unit_price": "200.00"}]},
    )

    assert response.status_code == 200
    warnings = response.json()["priceWarnings"]
    assert len(warnings) == 1
    assert warnings[0]["expected"] == "200.00"
    assert warnings[0]["current"] == "250.00"


# ----------------------------------------------------------- idempotency


def test_idempotent_replay_returns_original_order(client, buyer_identity):
    buyer = make_user()
    product = make_product()
    stored_response = {"ok": True, "order_number": "AT-ORIGINAL01", "total": "1250.00", "items": 5, "priceWarnings": []}
    entry = IdempotencyKey(
        key="key-1",
        buyer_id=1,
        request_hash="whatever",
        order_id=77,
        response_status=200,
        response_json=stored_response,
        expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
    )

    # First submission processes normally
    first_session = FakeSession([FakeResult(None), FakeResult(rows=[product])])
    queue(client, FakeSession([FakeResult(buyer)]), first_session)
    first = client.post(
        "/api/orders",
        headers={**AUTH, "Idempotency-Key": "key-1"},
        json={"items": [{"product_id": 10, "quantity": 5}]},
    )
    assert first.status_code == 200

    # Replay with the same key and payload returns the stored result without touching products
    stored_key = next(item for item in first_session.added if isinstance(item, IdempotencyKey))
    entry.request_hash = stored_key.request_hash
    queue(
        client,
        FakeSession([FakeResult(buyer)]),
        FakeSession([FakeResult(entry)]),
    )
    second = client.post(
        "/api/orders",
        headers={**AUTH, "Idempotency-Key": "key-1"},
        json={"items": [{"product_id": 10, "quantity": 5}]},
    )

    assert second.status_code == 200
    assert second.json()["order_number"] == "AT-ORIGINAL01"


def test_idempotency_key_conflict_on_different_payload(client, buyer_identity):
    buyer = make_user()
    payload = '{"items": [{"product_id": 10, "quantity": 1}]}'
    entry = IdempotencyKey(
        key="key-2",
        buyer_id=1,
        request_hash="hash-of-other-payload",
        order_id=77,
        response_status=200,
        response_json={},
        expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
    )
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(entry)]))

    response = client.post(
        "/api/orders",
        headers={**AUTH, "Idempotency-Key": "key-2"},
        json={"items": [{"product_id": 10, "quantity": 9}]},
    )

    assert response.status_code == 409
    assert response.json()["detail"] == "IDEMPOTENCY_KEY_CONFLICT"
    assert payload  # payload exercised above


def test_idempotency_key_owned_by_another_buyer_is_rejected(client, buyer_identity):
    buyer = make_user()
    entry = IdempotencyKey(
        key="key-3",
        buyer_id=999,
        request_hash="x",
        order_id=1,
        response_status=200,
        response_json={},
        expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
    )
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(entry)]))

    response = client.post(
        "/api/orders",
        headers={**AUTH, "Idempotency-Key": "key-3"},
        json={"items": [{"product_id": 10, "quantity": 1}]},
    )

    assert response.status_code == 422
    assert response.json()["detail"] == "IDEMPOTENCY_KEY_OWNED_BY_ANOTHER_BUYER"


def test_new_submission_stores_idempotency_record(client, buyer_identity):
    buyer = make_user()
    product = make_product()
    products_session = FakeSession([FakeResult(None), FakeResult(rows=[product])])
    queue(client, FakeSession([FakeResult(buyer)]), products_session)

    response = client.post(
        "/api/orders",
        headers={**AUTH, "Idempotency-Key": "key-new"},
        json={"items": [{"product_id": 10, "quantity": 2}]},
    )

    assert response.status_code == 200
    keys = [item for item in products_session.added if isinstance(item, IdempotencyKey)]
    assert len(keys) == 1
    assert keys[0].key == "key-new"
    assert keys[0].buyer_id == 1
    assert keys[0].response_json["order_number"] == response.json()["order_number"]


# ------------------------------------------------------- detail & isolation


def test_buyer_cannot_view_another_buyers_order(client, buyer_identity):
    buyer = make_user(user_id=1)
    foreign_order = make_order(buyer_id=2)
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(foreign_order)]))

    response = client.get(f"/api/orders/{foreign_order.order_number}", headers=AUTH)

    assert response.status_code == 404


def test_buyer_sees_own_order_detail_with_snapshot(client, buyer_identity):
    buyer = make_user(user_id=1)
    order = make_order(buyer_id=1)
    item = OrderItem(
        id=1,
        order_id=1,
        product_id=10,
        quantity=5,
        unit_price=Decimal("250.00"),
        sku="SKU-10",
        product_name="Ceylon Tea",
        pack="12 boxes",
        line_total=Decimal("1250.00"),
        fulfilled_quantity=0,
    )
    history_entry = OrderStatusHistory(
        id=1,
        order_id=1,
        from_status=None,
        to_status="pending",
        actor_role="buyer",
        created_at=datetime.now(timezone.utc),
    )
    queue(
        client,
        FakeSession([FakeResult(buyer)]),
        FakeSession([FakeResult(order), FakeResult(rows=[item]), FakeResult(rows=[history_entry])]),
    )

    response = client.get(f"/api/orders/{order.order_number}", headers=AUTH)

    assert response.status_code == 200
    body = response.json()
    assert body["items"][0]["sku"] == "SKU-10"
    assert body["items"][0]["name"] == "Ceylon Tea"
    assert body["history"][0]["to_status"] == "pending"


# ------------------------------------------------------- state transitions


def test_invalid_admin_transition_is_rejected(client, admin_identity):
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(status="pending")
    queue(client, FakeSession([FakeResult(admin)]), FakeSession([FakeResult(order)]))

    response = client.patch(
        f"/api/admin/orders/{order.id}/status",
        headers=AUTH,
        json={"status": "shipped"},
    )

    assert response.status_code == 409
    assert order.status == "pending"


def test_reject_transition_requires_reason(client, admin_identity):
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(status="pending")
    queue(client, FakeSession([FakeResult(admin)]), FakeSession([FakeResult(order)]))

    response = client.patch(
        f"/api/admin/orders/{order.id}/status",
        headers=AUTH,
        json={"status": "rejected"},
    )

    assert response.status_code == 409
    assert "reason is required" in response.json()["detail"]


def test_admin_confirm_transition_records_history(client, admin_identity):
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(status="pending", buyer_id=1)
    buyer_row = make_user(user_id=1)
    order_session = FakeSession([FakeResult(order), FakeResult(buyer_row)])
    queue(client, FakeSession([FakeResult(admin)]), order_session)

    response = client.patch(
        f"/api/admin/orders/{order.id}/status",
        headers=AUTH,
        json={"status": "confirmed"},
    )

    assert response.status_code == 200
    assert order.status == "confirmed"
    history = [item for item in order_session.added if isinstance(item, OrderStatusHistory)]
    assert history and history[0].from_status == "pending" and history[0].to_status == "confirmed"


# -------------------------------------------------------------- cancellation


def test_buyer_cancels_pending_order_within_cutoff(client, buyer_identity):
    buyer = make_user(user_id=1)
    order = make_order(buyer_id=1, status="pending", minutes_ago=5)
    order_session = FakeSession([FakeResult(order)])
    queue(client, FakeSession([FakeResult(buyer)]), order_session)

    response = client.post(
        f"/api/orders/{order.order_number}/cancel",
        headers=AUTH,
        json={"reason": "Ordered by mistake"},
    )

    assert response.status_code == 200
    assert order.status == "cancelled"
    assert order.cancel_reason == "Ordered by mistake"


def test_buyer_cannot_cancel_confirmed_order(client, buyer_identity):
    buyer = make_user(user_id=1)
    order = make_order(buyer_id=1, status="confirmed")
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(order)]))

    response = client.post(
        f"/api/orders/{order.order_number}/cancel",
        headers=AUTH,
        json={"reason": "Changed my mind"},
    )

    assert response.status_code == 409
    assert order.status == "confirmed"


def test_cancellation_releases_reserved_stock_when_inventory_enabled(client, buyer_identity, monkeypatch):
    monkeypatch.setattr(settings, "enable_inventory", True)
    buyer = make_user(user_id=1)
    order = make_order(buyer_id=1, status="pending")
    item = OrderItem(
        id=1, order_id=1, product_id=10, quantity=5, unit_price=Decimal("250.00"), fulfilled_quantity=0
    )
    product = make_product(stock=10, reserved=5)
    order_session = FakeSession([FakeResult(order), FakeResult(rows=[item]), FakeResult(rows=[product])])
    queue(client, FakeSession([FakeResult(buyer)]), order_session)

    response = client.post(
        f"/api/orders/{order.order_number}/cancel",
        headers=AUTH,
        json={"reason": "No longer needed"},
    )

    assert response.status_code == 200
    assert product.reserved_stock == 0
    assert product.stock == 10  # on-hand stock is untouched by cancellation
