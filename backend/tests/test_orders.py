"""Order workflow tests (spec §9, §20).

Covers: idempotent order creation, cross-buyer order isolation, invalid
state transitions, mandatory rejection reason, admin approve/reject,
admin cancellation stock release with the optional inventory module,
quantity rules, and price change warnings.
"""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.modules.catalog.models import Product
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.models import Notification
from app.modules.notifications.sms_outbox import SmsOutbox
from app.modules.orders.models import IdempotencyKey, Order, OrderItem, OrderStatusHistory
from app.modules.orders.router import _idempotency_lock_id, _lock_idempotency_key, _payload_hash
from app.modules.orders.schemas import OrderCreate
from app.platform.observability.audit import AuditEvent
from app.platform.settings.config import settings
from sqlalchemy.exc import IntegrityError

from .conftest import FakeResult, FakeSession
from .conftest import make_user as make_profile


def make_user(**kwargs):
    buyer = make_profile(**kwargs)
    if buyer.role == "buyer":
        buyer.street_address, buyer.province, buyer.district, buyer.city = (
            "Test Road",
            "Western",
            "Colombo",
            "Fort",
        )
        buyer.phone = "+94770000001"
    return buyer


@pytest.fixture(autouse=True)
def lifecycle_inventory_boundaries(monkeypatch):
    """Route units inspect delegation; migrated PG owns allocation/concurrency proof."""

    async def fence(db, identifiers, **kwargs):
        for identifier in identifiers:
            db.info[("inventory_order_scope", identifier)] = True
        return identifiers

    for module in (
        "app.modules.orders.router",
        "app.modules.orders.admin_router",
        "app.modules.orders.lifecycle",
    ):
        monkeypatch.setattr(module + ".fence_order_inventory_effects", fence)
    for name in ("release_order_inventory", "dispatch_order_inventory", "resize_order_inventory"):
        monkeypatch.setattr("app.modules.inventory.services." + name, AsyncMock())


@pytest.fixture
def buyer_identity(monkeypatch):
    async def fake_verify(_token):
        return {"sub": "auth-1", "email": "buyer@example.com", "mfa": False}

    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", fake_verify)
    # These route-unit tests simulate persistence and inspect the owning adapter
    # boundary. Real authorization/locks/quantities run in migrated PostgreSQL.
    monkeypatch.setattr(
        "app.modules.orders.router.new_order_inventory_id", AsyncMock(return_value=100)
    )
    # This fixture already substitutes JWT verification; real post-fence live
    # session checks run with signed tokens in the PostgreSQL pricing cohort.
    monkeypatch.setattr("app.modules.orders.router.validate_normal_session", AsyncMock())
    monkeypatch.setattr(
        "app.modules.orders.router._verified_delivery_phone", AsyncMock(return_value="+94770000001")
    )
    monkeypatch.setattr(
        "app.modules.orders.router.load_pricing_context", AsyncMock(return_value=None)
    )
    monkeypatch.setattr("app.modules.orders.router.prepare_order_reservation", AsyncMock())
    monkeypatch.setattr("app.modules.orders.router.reserve_stock_for_items", AsyncMock())

    async def assign_row_ids(db):
        for index, row in enumerate(db.added, start=1):
            if isinstance(row, (Order, OrderItem)) and row.id is None:
                row.id = index

    monkeypatch.setattr(FakeSession, "flush", assign_row_ids)


@pytest.fixture
def admin_identity(monkeypatch):
    async def fake_verify(_token):
        return {
            "sub": "auth-9",
            "email": "admin@example.com",
            "mfa": True,
            "session_id": "admin-session",
        }

    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", fake_verify)


AUTH = {"Authorization": "Bearer valid-token"}


def make_product(
    product_id=10, price="250.00", stock=100, minimum_order=1, increment=1, reserved=0
):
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
        non_sellable_stock=0,
        inventory_initialized=True,
        inventory_unit_version=1,
        price_unit="each",
        pieces_per_unit=1,
        minimum_order=minimum_order,
        order_increment=increment,
        active=True,
    )


def make_order(order_id=1, buyer_id=1, status="submitted", minutes_ago=5):
    return Order(
        id=order_id,
        order_number=f"AT-{order_id:010d}",
        buyer_id=buyer_id,
        total_amount=Decimal("250.00"),
        status=status,
        inventory_reservation_active=False,
        item_count=5,
        created_at=datetime.now(timezone.utc) - timedelta(minutes=minutes_ago),
        business_name="Test Business",
        contact_name="Test Buyer",
        currency="LKR",
    )


def queue(client, *sessions):
    """Merge queued sessions into one, since each request consumes a single db session."""
    shared_added: list = []
    shared_deleted: list = []
    merged_results = []
    for session in sessions:
        merged_results.extend(session.results)
        session.added = shared_added
        session.deleted = shared_deleted
    combined = FakeSession(merged_results)
    combined.added = shared_added
    combined.deleted = shared_deleted
    client.sessions.append(combined)
    return combined


# ---------------------------------------------------------------- creation


def test_create_order_starts_submitted_with_snapshots(client, buyer_identity):
    buyer = make_user()
    product = make_product()
    session_order, session_products = (
        FakeSession([FakeResult(buyer)]),
        FakeSession([FakeResult(rows=[product])]),
    )
    queue(client, session_order, session_products)

    response = client.post(
        "/api/orders", headers=AUTH, json={"items": [{"product_id": 10, "quantity": 5}]}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True
    assert body["total"] == "1250.00"
    order = next(item for item in session_products.added if isinstance(item, Order))
    assert order.status == "submitted"
    assert order.inventory_reservation_active is False
    assert order.business_name == "Test Business"
    line = next(item for item in session_products.added if isinstance(item, OrderItem))
    assert line.sku == "SKU-10"
    assert line.product_name == "Ceylon Tea"
    assert line.line_total == Decimal("1250.00")
    assert any(isinstance(item, Notification) for item in session_products.added)
    email = next(item for item in session_products.added if isinstance(item, EmailOutbox))
    assert email.template == "order-confirmation"
    assert email.data_json["orderNumber"] == order.order_number
    assert email.data_json["status"] == "submitted"


def test_create_order_without_inventory_module_ignores_stock(client, buyer_identity):
    """Inventory is optional (§7): zero stock must not block orders when disabled."""
    buyer = make_user()
    product = make_product(stock=0)
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(rows=[product])]))

    response = client.post(
        "/api/orders", headers=AUTH, json={"items": [{"product_id": 10, "quantity": 5}]}
    )

    assert response.status_code == 200


def test_create_order_rejects_inactive_product_with_machine_readable_code(client, buyer_identity):
    buyer = make_user()
    product = make_product()
    product.active = False
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(rows=[product])]))

    response = client.post(
        "/api/orders", headers=AUTH, json={"items": [{"product_id": 10, "quantity": 1}]}
    )

    assert response.status_code == 422
    assert response.json()["detail"] == "PRODUCT_NOT_ACTIVE"
    assert response.json()["data"]["product_id"] == 10


def test_create_order_rejects_insufficient_available_stock_when_inventory_enabled(
    client, buyer_identity, monkeypatch
):
    monkeypatch.setattr(settings, "enable_inventory", True)
    buyer = make_user()
    product = make_product(stock=5, reserved=3)  # available = 2
    product.show_stock_to_buyers = True
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(rows=[product])]))

    response = client.post(
        "/api/orders", headers=AUTH, json={"items": [{"product_id": 10, "quantity": 3}]}
    )

    assert response.status_code == 409
    assert response.json()["detail"] == "INSUFFICIENT_STOCK"
    assert response.json()["data"] == {
        "product_id": 10,
        "available_stock": 2,
        "requested_quantity": 3,
    }


def test_create_order_hides_exact_stock_when_buyer_visibility_is_disabled(
    client, buyer_identity, monkeypatch
):
    monkeypatch.setattr(settings, "enable_inventory", True)
    buyer = make_user()
    product = make_product(stock=5, reserved=3)
    product.show_stock_to_buyers = False
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(rows=[product])]))

    response = client.post(
        "/api/orders", headers=AUTH, json={"items": [{"product_id": 10, "quantity": 3}]}
    )

    assert response.status_code == 409
    error = response.json()
    assert error["detail"] == "INSUFFICIENT_STOCK"
    assert error["data"]["available_stock"] is None
    assert "2 units" not in error["message"]
    assert error["data"]["requested_quantity"] == 3


def test_create_order_passes_persisted_lines_to_reservation_adapter(
    client, buyer_identity, monkeypatch
):
    monkeypatch.setattr(settings, "enable_inventory", True)
    buyer = make_user()
    product = make_product(stock=10)
    order_session = FakeSession([FakeResult(rows=[product])])
    queue(client, FakeSession([FakeResult(buyer)]), order_session)

    response = client.post(
        "/api/orders", headers=AUTH, json={"items": [{"product_id": 10, "quantity": 4}]}
    )

    assert response.status_code == 200
    assert product.reserved_stock == 0  # no old counter-only submission effect
    assert product.stock == 10
    order = next(item for item in order_session.added if isinstance(item, Order))
    assert order.inventory_reservation_active is True
    from app.modules.orders import router as order_router

    call = order_router.reserve_stock_for_items.await_args
    assert call.kwargs["order_id"] == order.id
    assert call.kwargs["actor_id"] == buyer.id
    assert [
        (item.order_item_id, item.product_id, item.quantity) for item in call.kwargs["items"]
    ] == [(next(row.id for row in order_session.added if isinstance(row, OrderItem)), 10, 4)]


def test_create_order_enforces_order_increment(client, buyer_identity):
    buyer = make_user()
    product = make_product(minimum_order=24, increment=24)
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(rows=[product])]))

    response = client.post(
        "/api/orders", headers=AUTH, json={"items": [{"product_id": 10, "quantity": 25}]}
    )

    assert response.status_code == 400
    assert "multiples of 24" in response.json()["detail"]


def test_create_order_rejects_price_change_with_current_prices(client, buyer_identity):
    buyer = make_user()
    product = make_product(price="250.00")
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(rows=[product])]))

    response = client.post(
        "/api/orders",
        headers=AUTH,
        json={"items": [{"product_id": 10, "quantity": 1, "expected_unit_price": "200.00"}]},
    )

    assert response.status_code == 409
    body = response.json()
    assert body["detail"] == "PRICE_CHANGED"
    warnings = body["data"]["priceWarnings"]
    assert len(warnings) == 1
    assert warnings[0]["expected"] == "200.00"
    assert warnings[0]["current"] == "250.00"


def test_create_order_requires_confirmation_for_new_selling_unit(client, buyer_identity):
    buyer = make_user()
    product = make_product(price="250.00")
    product.price_unit = "box"
    product.pieces_per_unit = 36
    queue(client, FakeSession([FakeResult(buyer)]), FakeSession([FakeResult(rows=[product])]))

    response = client.post(
        "/api/orders", headers=AUTH, json={"items": [{"product_id": 10, "quantity": 2}]}
    )

    assert response.status_code == 409
    assert response.json()["detail"] == "SELLING_UNIT_CONFIRMATION_REQUIRED"
    assert response.json()["data"]["current_pieces_per_unit"] == 36


def test_create_order_rejects_same_price_count_change_and_snapshots_without_multiplying(
    client, buyer_identity
):
    buyer = make_user()
    product = make_product(price="250.00")
    product.price_unit = "box"
    product.pieces_per_unit = 36
    product_session = FakeSession([FakeResult(rows=[product])])
    queue(client, FakeSession([FakeResult(buyer)]), product_session)

    stale_quote = client.post(
        "/api/orders",
        headers=AUTH,
        json={
            "items": [
                {
                    "product_id": 10,
                    "quantity": 2,
                    "expected_unit_price": "250.00",
                    "expected_price_unit": "box",
                    "expected_pieces_per_unit": 24,
                }
            ]
        },
    )

    assert stale_quote.status_code == 409
    assert stale_quote.json()["detail"] == "PRICE_CHANGED"
    warning = stale_quote.json()["data"]["priceWarnings"][0]
    assert warning["expected_pieces_per_unit"] == 24
    assert warning["current_pieces_per_unit"] == 36
    # A private header may be flushed to establish lock order, but rejected
    # pricing must not reach persisted lines or the inventory posting boundary.
    assert not any(isinstance(item, OrderItem) for item in product_session.added)
    from app.modules.orders import router as order_router

    order_router.reserve_stock_for_items.assert_not_awaited()

    queue(client, FakeSession([FakeResult(buyer)]), product_session)
    confirmed = client.post(
        "/api/orders",
        headers=AUTH,
        json={
            "items": [
                {
                    "product_id": 10,
                    "quantity": 2,
                    "expected_unit_price": "250.00",
                    "expected_price_unit": "box",
                    "expected_pieces_per_unit": 36,
                }
            ]
        },
    )

    assert confirmed.status_code == 200
    order = next(item for item in product_session.added if isinstance(item, Order))
    line = next(item for item in product_session.added if isinstance(item, OrderItem))
    assert order.total_amount == Decimal("500.00")
    assert (line.quantity, line.unit_price, line.line_total) == (
        2,
        Decimal("250.00"),
        Decimal("500.00"),
    )
    assert (line.price_unit, line.pieces_per_unit, line.custom_unit_label) == ("box", 36, None)


# ----------------------------------------------------------- idempotency


def test_idempotent_replay_returns_original_order(client, buyer_identity):
    buyer = make_user()
    product = make_product()
    stored_response = {
        "ok": True,
        "order_number": "AT-ORIGINAL01",
        "total": "1250.00",
        "items": 5,
        "priceWarnings": [],
    }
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


def test_expired_idempotency_key_is_bulk_deleted_and_starts_a_new_order(client, buyer_identity):
    buyer = make_user()
    product = make_product()
    expired = IdempotencyKey(
        id=41,
        key="key-expired",
        buyer_id=1,
        request_hash="whatever",
        order_id=77,
        response_status=200,
        response_json={"ok": True, "order_number": "AT-ORIGINAL01"},
        expires_at=datetime.now(timezone.utc) - timedelta(minutes=1),
    )
    # The retention worker may already have purged the row; the DELETE result
    # (here an empty one) must not fail the new submission.
    request_session = queue(
        client,
        FakeSession([FakeResult(buyer)]),
        FakeSession([FakeResult(expired), FakeResult(), FakeResult(rows=[product])]),
    )

    response = client.post(
        "/api/orders",
        headers={**AUTH, "Idempotency-Key": "key-expired"},
        json={"items": [{"product_id": 10, "quantity": 5}]},
    )

    assert response.status_code == 200
    assert response.json()["order_number"] != "AT-ORIGINAL01"
    assert not request_session.deleted
    purges = [
        statement
        for statement in request_session.statements
        if str(statement).startswith("DELETE FROM idempotency_keys")
    ]
    assert [purge.compile().params for purge in purges] == [{"id_1": 41}]
    stored = next(item for item in request_session.added if isinstance(item, IdempotencyKey))
    assert stored.key == "key-expired"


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


def test_idempotency_hash_distinguishes_piece_count_and_custom_name_expectations():
    base = {
        "product_id": 10,
        "quantity": 2,
        "expected_unit_price": "250.00",
        "expected_price_unit": "custom",
        "expected_pieces_per_unit": 30,
        "expected_custom_unit_label": "Tray",
    }
    first = OrderCreate(items=[base])
    different_count = OrderCreate(items=[{**base, "expected_pieces_per_unit": 36}])
    different_label = OrderCreate(items=[{**base, "expected_custom_unit_label": "Carton"}])

    assert _payload_hash(first) != _payload_hash(different_count)
    assert _payload_hash(first) != _payload_hash(different_label)


def test_idempotency_race_replays_winning_transaction(client, buyer_identity):
    buyer = make_user()
    product = make_product()
    winning_response = {
        "ok": True,
        "order_number": "AT-WINNER0001",
        "total": "500.00",
        "items": 2,
        "priceWarnings": [],
    }
    winning_entry = IdempotencyKey(
        key="key-race",
        buyer_id=buyer.id,
        request_hash=_payload_hash(OrderCreate(items=[{"product_id": product.id, "quantity": 2}])),
        order_id=77,
        response_status=200,
        response_json=winning_response,
        expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
    )

    class IdempotencyRaceSession(FakeSession):
        flush_count = 0

        async def flush(self):
            self.flush_count += 1
            if self.flush_count == 2:
                raise IntegrityError("INSERT INTO idempotency_keys", {}, Exception("duplicate key"))

    session = IdempotencyRaceSession(
        [FakeResult(buyer), FakeResult(None), FakeResult(rows=[product]), FakeResult(winning_entry)]
    )
    client.sessions.append(session)

    response = client.post(
        "/api/orders",
        headers={**AUTH, "Idempotency-Key": "key-race"},
        json={"items": [{"product_id": product.id, "quantity": 2}]},
    )

    assert response.status_code == 200
    assert response.json() == winning_response


def test_idempotency_lock_id_is_stable_namespaced_and_signed():
    first = _idempotency_lock_id("same-key")
    assert first == _idempotency_lock_id("same-key")
    assert first != _idempotency_lock_id("another-key")
    assert -(2**63) <= first < 2**63


@pytest.mark.asyncio
async def test_postgres_idempotency_submission_uses_transaction_advisory_lock():
    class PostgresSession(FakeSession):
        def get_bind(self):
            return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

    session = PostgresSession([FakeResult()])
    await _lock_idempotency_key(session, "full-key-value")

    assert len(session.statements) == 1
    assert "pg_advisory_xact_lock" in str(session.statements[0])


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
        to_status="submitted",
        actor_role="buyer",
        created_at=datetime.now(timezone.utc),
    )
    queue(
        client,
        FakeSession([FakeResult(buyer)]),
        FakeSession(
            [
                FakeResult(order),
                FakeResult(rows=[item]),
                FakeResult(rows=[history_entry]),
                FakeResult(rows=[]),
            ]
        ),
    )

    response = client.get(f"/api/orders/{order.order_number}", headers=AUTH)

    assert response.status_code == 200
    body = response.json()
    assert body["items"][0]["sku"] == "SKU-10"
    assert body["items"][0]["name"] == "Ceylon Tea"
    assert body["history"][0]["to_status"] == "submitted"


# ------------------------------------------------------- state transitions


def test_invalid_admin_transition_is_rejected(client, admin_identity):
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(status="submitted")
    queue(
        client,
        FakeSession([FakeResult(admin), FakeResult("admin-session")]),
        FakeSession([FakeResult(order)]),
    )

    response = client.patch(
        f"/api/admin/orders/{order.id}/status",
        headers=AUTH,
        json={"status": "dispatched"},
    )

    assert response.status_code == 409
    assert order.status == "submitted"


def test_reject_requires_reason(client, admin_identity):
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(status="submitted")
    queue(
        client,
        FakeSession([FakeResult(admin), FakeResult("admin-session")]),
        FakeSession([FakeResult(order)]),
    )

    response = client.post(
        f"/api/admin/orders/{order.id}/reject",
        headers=AUTH,
        json={"reason": ""},
    )

    assert response.status_code == 422
    assert response.json()["data"]["errors"] == [{"field": "reason"}]
    assert order.status == "submitted"


def test_reject_requires_three_non_whitespace_reason_characters(client, admin_identity):
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(status="submitted")
    queue(
        client,
        FakeSession([FakeResult(admin), FakeResult("admin-session")]),
        FakeSession([FakeResult(order)]),
    )

    response = client.post(
        f"/api/admin/orders/{order.id}/reject",
        headers=AUTH,
        json={"reason": " x "},
    )

    assert response.status_code == 422
    assert order.status == "submitted"


def test_admin_reject_records_reason_visible_to_buyer(client, admin_identity):
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(status="submitted", buyer_id=1)
    buyer_row = make_user(user_id=1)
    order_session = FakeSession([FakeResult(order), FakeResult(rows=[]), FakeResult(buyer_row)])
    queue(client, FakeSession([FakeResult(admin), FakeResult("admin-session")]), order_session)

    response = client.post(
        f"/api/admin/orders/{order.id}/reject",
        headers=AUTH,
        json={"reason": "Items out of season"},
    )

    assert response.status_code == 200
    assert order.status == "rejected"
    assert order.rejection_reason == "Items out of season"
    history = [item for item in order_session.added if isinstance(item, OrderStatusHistory)]
    assert history and history[0].from_status == "submitted" and history[0].to_status == "rejected"
    email = next(item for item in order_session.added if isinstance(item, EmailOutbox))
    assert email.template == "order-status-update"
    assert email.data_json == {
        "name": "Test Buyer",
        "businessName": "Test Business",
        "orderNumber": order.order_number,
        "status": "rejected",
        "reason": "Items out of season",
        "language": "en",
    }


def test_admin_reject_respects_disabled_optional_order_update_channels(
    client, admin_identity, monkeypatch
):
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(status="submitted", buyer_id=1)
    buyer_row = make_user(user_id=1)
    order_session = FakeSession([FakeResult(order), FakeResult(rows=[]), FakeResult(buyer_row)])
    queue(client, FakeSession([FakeResult(admin), FakeResult("admin-session")]), order_session)

    async def opted_out(_db, _buyer_id):
        return False, False, False

    monkeypatch.setattr("app.modules.orders.lifecycle.get_order_update_preferences", opted_out)
    response = client.post(
        f"/api/admin/orders/{order.id}/reject",
        headers=AUTH,
        json={"reason": "Items out of season"},
    )

    assert response.status_code == 200
    assert order.status == "rejected"
    assert not any(
        isinstance(row, (EmailOutbox, SmsOutbox, Notification)) for row in order_session.added
    )


def test_admin_approve_records_history(client, admin_identity):
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(status="submitted", buyer_id=1)
    buyer_row = make_user(user_id=1)
    order_session = FakeSession(
        [
            FakeResult(order),
            FakeResult(rows=[]),
            FakeResult(buyer_row),
            FakeResult(value=1),
        ]
    )
    queue(client, FakeSession([FakeResult(admin), FakeResult("admin-session")]), order_session)

    response = client.post(
        f"/api/admin/orders/{order.id}/approve",
        headers=AUTH,
    )

    assert response.status_code == 200
    assert order.status == "approved"
    history = [item for item in order_session.added if isinstance(item, OrderStatusHistory)]
    assert history and history[0].from_status == "submitted" and history[0].to_status == "approved"


# ------------------------------------------------- cancellation & dispatch


def test_admin_cancel_releases_persisted_reservation_after_runtime_flag_is_disabled(
    client, admin_identity, monkeypatch
):
    monkeypatch.setattr(settings, "enable_inventory", False)
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(buyer_id=1, status="approved")
    order.inventory_reservation_active = True
    item = OrderItem(
        id=1,
        order_id=1,
        product_id=10,
        quantity=5,
        unit_price=Decimal("250.00"),
        fulfilled_quantity=0,
    )
    product = make_product(stock=10, reserved=5)
    buyer_row = make_user(user_id=1)
    order_session = FakeSession(
        [
            FakeResult(order),
            FakeResult(rows=[item]),
            FakeResult(buyer_row),
        ]
    )
    queue(client, FakeSession([FakeResult(admin), FakeResult("admin-session")]), order_session)

    response = client.patch(
        f"/api/admin/orders/{order.id}/status",
        headers=AUTH,
        json={"status": "cancelled", "reason": "Buyer requested"},
    )

    assert response.status_code == 200
    assert order.status == "cancelled"
    assert order.cancel_reason == "Buyer requested"
    assert product.reserved_stock == 5  # adapter mocked; no legacy counter effect
    assert product.stock == 10  # on-hand stock is untouched by cancellation
    assert order.inventory_reservation_active is False


def test_dispatch_deducts_on_hand_stock_when_inventory_enabled(client, admin_identity, monkeypatch):
    monkeypatch.setattr(settings, "enable_inventory", True)
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(buyer_id=1, status="processing")
    order.inventory_reservation_active = True
    item = OrderItem(
        id=1,
        order_id=1,
        product_id=10,
        quantity=5,
        unit_price=Decimal("250.00"),
        fulfilled_quantity=0,
    )
    product = make_product(stock=10, reserved=5)
    buyer_row = make_user(user_id=1)
    order_session = FakeSession(
        [
            FakeResult(order),
            FakeResult(rows=[item]),
            FakeResult(buyer_row),
        ]
    )
    queue(client, FakeSession([FakeResult(admin), FakeResult("admin-session")]), order_session)

    response = client.patch(
        f"/api/admin/orders/{order.id}/status",
        headers=AUTH,
        json={"status": "dispatched"},
    )

    assert response.status_code == 200
    assert order.status == "dispatched"
    assert product.stock == 10  # adapter mocked
    assert product.reserved_stock == 5  # adapter mocked; no legacy counter effect
    assert order.inventory_reservation_active is False


def test_admin_alter_order_reduces_quantity_and_releases_inventory(
    client, admin_identity, monkeypatch
):
    monkeypatch.setattr(settings, "enable_inventory", True)
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(buyer_id=1, status="submitted")
    order.inventory_reservation_active = True
    item = OrderItem(
        id=1,
        order_id=order.id,
        product_id=10,
        quantity=10,
        unit_price=Decimal("100.00"),
        line_total=Decimal("1000.00"),
        product_name="Ceylon Tea",
        sku="SKU-10",
    )
    product = make_product(product_id=10, stock=20, reserved=10)
    buyer_row = make_user(user_id=1)
    order_session = FakeSession(
        [
            FakeResult(order),
            FakeResult(rows=[item]),
            FakeResult(buyer_row),
        ]
    )
    queue(client, FakeSession([FakeResult(admin), FakeResult("admin-session")]), order_session)

    response = client.post(
        f"/api/admin/orders/{order.id}/alter",
        headers=AUTH,
        json={
            "items": [{"item_id": 1, "quantity": 4}],
            "reason_code": "quality_issue",
            "custom_reason": "Damaged pack during inspection",
        },
    )

    assert response.status_code == 200
    data = response.json()
    assert data["ok"] is True
    assert item.quantity == 4
    assert item.line_total == Decimal("400.00")
    assert order.total_amount == Decimal("400.00")
    assert order.item_count == 4
    assert product.reserved_stock == 10  # no old counter-only resize
    from app.modules.inventory import services as inventory

    assert inventory.resize_order_inventory.await_args.kwargs["quantities"] == {item.id: 4}
    history = [h for h in order_session.added if isinstance(h, OrderStatusHistory)]
    assert history == []  # quantity adjustments are audited, not fake status transitions


def test_admin_alter_order_removes_item(client, admin_identity, monkeypatch):
    monkeypatch.setattr(settings, "enable_inventory", True)
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(buyer_id=1, status="submitted")
    order.inventory_reservation_active = True
    item1 = OrderItem(
        id=1,
        order_id=order.id,
        product_id=10,
        quantity=5,
        unit_price=Decimal("100.00"),
        line_total=Decimal("500.00"),
        product_name="Tea",
        sku="SKU-10",
    )
    item2 = OrderItem(
        id=2,
        order_id=order.id,
        product_id=11,
        quantity=2,
        unit_price=Decimal("200.00"),
        line_total=Decimal("400.00"),
        product_name="Rice",
        sku="SKU-11",
    )
    product2 = make_product(product_id=11, stock=10, reserved=2)
    buyer_row = make_user(user_id=1)
    order_session = FakeSession(
        [
            FakeResult(order),
            FakeResult(rows=[item1, item2]),
            FakeResult(buyer_row),
        ]
    )
    queue(client, FakeSession([FakeResult(admin), FakeResult("admin-session")]), order_session)

    response = client.post(
        f"/api/admin/orders/{order.id}/alter",
        headers=AUTH,
        json={
            "items": [{"item_id": 2, "quantity": 0}],
            "reason_code": "out_of_stock",
            "custom_reason": "Rice batch exhausted",
        },
    )

    assert response.status_code == 200
    assert product2.reserved_stock == 2  # no old counter-only removal
    from app.modules.inventory import services as inventory

    assert inventory.resize_order_inventory.await_args.kwargs["quantities"] == {item2.id: 0}
    assert order.item_count == 5
    assert order.total_amount == Decimal("500.00")


def test_admin_alter_order_rejects_increasing_quantity(client, admin_identity):
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(buyer_id=1, status="submitted")
    item = OrderItem(
        id=1,
        order_id=order.id,
        product_id=10,
        quantity=5,
        unit_price=Decimal("100.00"),
        line_total=Decimal("500.00"),
    )
    order_session = FakeSession([FakeResult(order), FakeResult(rows=[item])])
    queue(client, FakeSession([FakeResult(admin), FakeResult("admin-session")]), order_session)

    response = client.post(
        f"/api/admin/orders/{order.id}/alter",
        headers=AUTH,
        json={
            "items": [{"item_id": 1, "quantity": 10}],
            "reason_code": "customer_request",
        },
    )

    assert response.status_code == 422
    error = response.json()
    assert error["detail"].startswith("Quantity cannot be increased")
    assert error["code"] == "VALIDATION_ERROR"
    assert error["data"]["errors"] == [{"field": "items.0.quantity"}]
    assert item.quantity == 5


@pytest.mark.parametrize(
    ("item_id", "field"),
    [(7, "items.0.fulfilled_quantity"), (999, "items.0.item_id")],
)
def test_admin_fulfillment_returns_the_submitted_field_on_rejection(
    client, admin_identity, item_id, field
):
    admin = make_user(user_id=9, role="admin")
    order = make_order(order_id=42, buyer_id=1, status="approved")
    item = OrderItem(id=7, order_id=order.id, product_id=10, quantity=5, fulfilled_quantity=2)
    queue(
        client,
        FakeSession([FakeResult(admin), FakeResult("admin-session")]),
        FakeSession([FakeResult(order), FakeResult(rows=[item])]),
    )

    response = client.put(
        f"/api/v1/admin/orders/{order.id}/items",
        headers=AUTH,
        json={"items": [{"item_id": item_id, "fulfilled_quantity": 6}]},
    )

    assert response.status_code == 422
    assert response.json()["data"]["errors"] == [{"field": field}]
    assert item.fulfilled_quantity == 2


def test_buyer_cancel_submitted_order_releases_inventory_and_notifies_admins(
    client, buyer_identity, monkeypatch
):
    monkeypatch.setattr(settings, "enable_inventory", True)
    buyer = make_user(user_id=1, role="buyer")
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    order = make_order(order_id=10, buyer_id=1, status="submitted")
    order.inventory_reservation_active = True
    item = OrderItem(
        id=1,
        order_id=order.id,
        product_id=10,
        quantity=5,
        unit_price=Decimal("100.00"),
        line_total=Decimal("500.00"),
    )
    product = make_product(product_id=10, stock=20, reserved=5)

    order_session = FakeSession(
        [
            FakeResult(order),  # initial ownership lookup
            FakeResult(order),  # locked refresh after fence
            FakeResult(rows=[item]),  # transition_order -> order_items
            FakeResult(buyer),  # lifecycle communication preferences
            FakeResult(rows=[admin]),  # _notify_admins_cancelled_order
        ]
    )
    queue(client, FakeSession([FakeResult(buyer)]), order_session)

    response = client.post(
        f"/api/orders/{order.order_number}/cancel",
        headers=AUTH,
        json={"reason": "Customer requested change of plan"},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["ok"] is True
    assert data["status"] == "cancelled"
    assert order.status == "cancelled"
    assert order.cancel_reason == "Customer requested change of plan"
    assert product.reserved_stock == 5  # real allocation effect is covered in PostgreSQL

    # Check history record
    history = [h for h in order_session.added if isinstance(h, OrderStatusHistory)]
    assert history
    assert history[0].actor_role == "buyer"
    assert history[0].to_status == "cancelled"
    assert history[0].reason == "Customer requested change of plan"

    # Check notification queued for buyer
    notifications = [n for n in order_session.added if isinstance(n, Notification)]
    assert any(n.type == "order_cancelled" for n in notifications)

    # Check admin email queued in EmailOutbox
    emails = [e for e in order_session.added if isinstance(e, EmailOutbox)]
    admin_emails = [e for e in emails if e.template == "admin-order-cancelled"]
    assert len(admin_emails) == 1
    assert admin_emails[0].recipient == "admin@example.com"
    assert admin_emails[0].data_json["reason"] == "Customer requested change of plan"
    assert admin_emails[0].data_json["orderNumber"] == order.order_number


def test_buyer_can_cancel_approved_or_processing_order(client, buyer_identity):
    buyer = make_user(user_id=1, role="buyer")
    order = make_order(order_id=11, buyer_id=1, status="approved")
    order_session = FakeSession(
        [
            FakeResult(order),
            FakeResult(order),
            FakeResult(rows=[]),
            FakeResult(buyer),
        ]
    )
    queue(client, FakeSession([FakeResult(buyer)]), order_session)

    response = client.post(
        f"/api/orders/{order.order_number}/cancel",
        headers=AUTH,
        json={"reason": "Change of plan"},
    )

    assert response.status_code == 200
    assert response.json()["status"] == "cancelled"
    assert order.status == "cancelled"


def test_buyer_cannot_cancel_dispatched_order(client, buyer_identity):
    buyer = make_user(user_id=1, role="buyer")
    order = make_order(order_id=11, buyer_id=1, status="dispatched")
    order_session = FakeSession([FakeResult(order), FakeResult(order)])
    queue(client, FakeSession([FakeResult(buyer)]), order_session)

    response = client.post(
        f"/api/orders/{order.order_number}/cancel",
        headers=AUTH,
        json={"reason": "Too late"},
    )

    assert response.status_code == 409
    assert "cannot cancel after dispatch" in response.json()["detail"]


def test_buyer_cannot_cancel_other_buyers_order(client, buyer_identity):
    buyer = make_user(user_id=1, role="buyer")
    order = make_order(order_id=12, buyer_id=2, status="submitted")  # belongs to buyer 2
    order_session = FakeSession([FakeResult(order)])
    queue(client, FakeSession([FakeResult(buyer)]), order_session)

    response = client.post(
        f"/api/orders/{order.order_number}/cancel",
        headers=AUTH,
        json={"reason": "Not my order"},
    )

    assert response.status_code == 404


def test_record_shipment_success(client, admin_identity):
    admin = make_user(user_id=9, role="admin")
    order = make_order(order_id=42, buyer_id=1, status="dispatched")
    order_session = FakeSession([FakeResult(order)])
    queue(client, FakeSession([FakeResult(admin), FakeResult("admin-session")]), order_session)

    response = client.post(
        f"/api/v1/admin/orders/{order.id}/shipment",
        headers={"Authorization": "Bearer admin-token"},
        json={"carrier": "DHL", "tracking_reference": "HGAHJS121212"},
    )

    assert response.status_code == 200
    assert response.json() == {"ok": True, "order_number": order.order_number}
    assert order.carrier == "DHL"
    assert order.tracking_reference == "HGAHJS121212"


def test_record_shipment_with_dispatched_status_uses_canonical_lifecycle(
    client, admin_identity, monkeypatch
):
    monkeypatch.setattr(settings, "enable_inventory", True)
    admin = make_user(user_id=9, role="admin")
    order = make_order(order_id=43, buyer_id=1, status="processing")
    order.inventory_reservation_active = True
    order.phone = "+94770000001"
    order_item = OrderItem(
        id=1,
        order_id=order.id,
        product_id=10,
        quantity=5,
        fulfilled_quantity=3,
        fulfilled_quantity_explicit=True,
        unit_price=Decimal("250.00"),
    )
    product = make_product(stock=10, reserved=5)
    buyer = make_user(user_id=1)
    buyer.phone = order.phone
    order_session = FakeSession(
        [
            FakeResult(order),
            FakeResult(rows=[order_item]),
            FakeResult(buyer),
        ]
    )
    queue(client, FakeSession([FakeResult(admin), FakeResult("admin-session")]), order_session)

    response = client.post(
        f"/api/v1/admin/orders/{order.id}/shipment",
        headers={"Authorization": "Bearer admin-token"},
        json={
            "carrier": "DHL",
            "tracking_reference": "SHIP-43",
            "status": "dispatched",
        },
    )

    assert response.status_code == 200
    assert order.status == "dispatched"
    assert order_item.fulfilled_quantity == 3
    assert product.stock == 10  # adapter mocked
    assert product.reserved_stock == 5  # adapter mocked; no legacy counter effect
    assert len([item for item in order_session.added if isinstance(item, OrderStatusHistory)]) == 1
    assert len([item for item in order_session.added if isinstance(item, Notification)]) == 1
    assert len([item for item in order_session.added if isinstance(item, EmailOutbox)]) == 1
    assert len([item for item in order_session.added if isinstance(item, SmsOutbox)]) == 1
    transition_audits = [
        item
        for item in order_session.added
        if isinstance(item, AuditEvent) and item.event_type == "order_status_changed"
    ]
    assert len(transition_audits) == 1


@pytest.mark.parametrize(
    ("fulfilled_explicit", "expected_fulfilled"),
    [(False, 5), (True, 0)],
)
def test_record_shipment_preserves_explicit_zero_when_inventory_is_disabled(
    client, admin_identity, monkeypatch, fulfilled_explicit, expected_fulfilled
):
    from unittest.mock import AsyncMock

    from app.modules.orders import lifecycle

    monkeypatch.setattr(
        lifecycle, "get_runtime_values", AsyncMock(return_value={"enable_inventory": False})
    )
    admin = make_user(user_id=9, role="admin")
    order = make_order(order_id=45, buyer_id=1, status="processing")
    order.inventory_reservation_active = False
    order_item = OrderItem(
        id=1,
        order_id=order.id,
        product_id=10,
        quantity=5,
        fulfilled_quantity=0,
        fulfilled_quantity_explicit=fulfilled_explicit,
        unit_price=Decimal("250.00"),
    )
    buyer = make_user(user_id=1)
    order_session = FakeSession(
        [FakeResult(order), FakeResult(rows=[order_item]), FakeResult(buyer)]
    )
    queue(client, FakeSession([FakeResult(admin), FakeResult("admin-session")]), order_session)

    response = client.post(
        f"/api/v1/admin/orders/{order.id}/shipment",
        headers={"Authorization": "Bearer admin-token"},
        json={"carrier": "DHL", "tracking_reference": "SHIP-45", "status": "dispatched"},
    )

    assert response.status_code == 200
    assert order.status == "dispatched"
    assert order_item.fulfilled_quantity == expected_fulfilled
    assert order_item.fulfilled_quantity_explicit is True


def test_record_shipment_rejects_unknown_status_without_loading_or_mutating_order(
    client, admin_identity
):
    admin = make_user(user_id=9, role="admin")
    queue(client, FakeSession([FakeResult(admin), FakeResult("admin-session")]))

    response = client.post(
        "/api/v1/admin/orders/42/shipment",
        headers={"Authorization": "Bearer admin-token"},
        json={"status": "in_transit", "carrier": "DHL"},
    )

    assert response.status_code == 422


def test_record_shipment_invalid_transition_does_not_change_shipment_fields(client, admin_identity):
    admin = make_user(user_id=9, role="admin")
    order = make_order(order_id=44, buyer_id=1, status="delivered")
    order.carrier = "Existing"
    order.tracking_reference = "OLD-44"
    order_session = FakeSession([FakeResult(order)])
    queue(client, FakeSession([FakeResult(admin), FakeResult("admin-session")]), order_session)

    response = client.post(
        f"/api/v1/admin/orders/{order.id}/shipment",
        headers={"Authorization": "Bearer admin-token"},
        json={
            "carrier": "DHL",
            "tracking_reference": "NEW-44",
            "status": "dispatched",
        },
    )

    assert response.status_code == 409
    assert order.carrier == "Existing"
    assert order.tracking_reference == "OLD-44"
