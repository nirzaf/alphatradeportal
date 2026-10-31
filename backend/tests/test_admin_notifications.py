"""Admin in-app notification behavior (P1).

New orders and cancellations must fan out only to active Admin accounts
as in-app notifications (plus email where a real address exists), and
idempotent replays must never duplicate notifications.
"""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import AsyncMock

import pytest
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.models import Notification
from app.modules.notifications.schemas import NotificationReadBatch
from app.modules.orders.models import IdempotencyKey, Order
from app.modules.orders.router import _notify_admins_cancelled_order, _notify_admins_new_order
from app.modules.orders.schemas import OrderCreateResponse

from .conftest import FakeResult, FakeSession, make_user


@pytest.mark.parametrize("ids", [[], [0], [-1], [1.5], [True], [9_007_199_254_740_992]])
def test_notification_batch_read_rejects_invalid_or_unsafe_ids(ids):
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        NotificationReadBatch.model_validate({"ids": ids})


@pytest.fixture
def buyer_identity(monkeypatch):
    async def fake_verify(_token):
        return {"sub": "auth-1", "email": "buyer@example.com", "mfa": False}

    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", fake_verify)
    # This unit substitutes JWT verification; signed PG tests exercise live revocation.
    monkeypatch.setattr("app.modules.orders.router.validate_normal_session", AsyncMock())


def make_admin(admin_id=1, email="admin@example.com", role="admin", status="active"):
    return make_user(user_id=admin_id, role=role, email=email, status=status)


def make_order(order_id=1):
    return Order(
        id=order_id,
        order_number=f"AT-{order_id:010d}",
        buyer_id=10,
        total_amount=Decimal("250.00"),
        status="submitted",
        item_count=5,
        created_at=datetime.now(timezone.utc),
        business_name="Test Business",
        contact_name="Test Buyer",
        currency="LKR",
    )


class AdminNotifyDB(FakeSession):
    def __init__(self, admins):
        super().__init__([FakeResult(rows=admins)])
        self.added = []
        self.executed = []

    def add(self, instance):
        self.added.append(instance)

    async def execute(self, statement, *args, **kwargs):
        self.executed.append(statement)
        return await super().execute(statement, *args, **kwargs)


async def run_new_order_notify(admins, order=None):
    db = AdminNotifyDB(admins)
    await _notify_admins_new_order(db, order or make_order(), 5)
    return db


def notifications_of(db):
    return [item for item in db.added if isinstance(item, Notification)]


def emails_of(db):
    return [item for item in db.added if isinstance(item, EmailOutbox)]


async def test_new_order_notifies_single_admin():
    db = await run_new_order_notify([make_admin()])
    notifications = notifications_of(db)
    assert len(notifications) == 1
    assert notifications[0].type == "new_order"
    assert notifications[0].user_id == 1
    assert "AT-0000000001" in notifications[0].title
    assert notifications[0].entity_type == "order"
    emails = emails_of(db)
    assert len(emails) == 1
    assert emails[0].template == "admin-order-submitted"
    assert emails[0].recipient == "admin@example.com"


async def test_new_order_notifies_every_selected_active_admin():
    admins = [
        make_admin(admin_id=1, email="a@example.com", role="admin"),
        make_admin(admin_id=2, email="b@example.com", role="admin"),
    ]
    db = await run_new_order_notify(admins)
    assert {n.user_id for n in notifications_of(db)} == {1, 2}
    assert {email.recipient for email in emails_of(db)} == {"a@example.com", "b@example.com"}


@pytest.mark.parametrize("event", ["new_order", "cancelled_order"])
async def test_order_staff_selection_requires_exact_active_admin_role(event):
    db = AdminNotifyDB([make_admin()])
    if event == "new_order":
        await _notify_admins_new_order(db, make_order(), 5)
    else:
        await _notify_admins_cancelled_order(db, make_order(), "Buyer changed plan")
    assert "role = :role_1" in str(db.executed[0])
    assert db.executed[0].compile().params == {"role_1": "admin", "status_1": "active"}
    assert {n.user_id for n in notifications_of(db)} == {1}


@pytest.mark.parametrize("event", ["new_order", "cancelled_order"])
async def test_order_staff_selection_has_no_fallback_when_no_admins_are_returned(event):
    db = AdminNotifyDB([])
    if event == "new_order":
        await _notify_admins_new_order(db, make_order(), 5)
    else:
        await _notify_admins_cancelled_order(db, make_order(), "Buyer changed plan")
    assert notifications_of(db) == []
    assert emails_of(db) == []


async def test_new_order_notifies_without_email_when_address_missing():
    db = await run_new_order_notify([make_admin(admin_id=1, email=None)])
    assert len(notifications_of(db)) == 1
    assert emails_of(db) == []


async def test_new_order_skips_email_for_placeholder_domain():
    db = await run_new_order_notify([make_admin(admin_id=1, email="admin@alphatrade.invalid")])
    assert len(notifications_of(db)) == 1
    assert emails_of(db) == []


async def test_cancelled_order_notifies_admins_with_email():
    admins = [
        make_admin(admin_id=1, email="a@example.com", role="admin"),
        make_admin(admin_id=2, email="b@example.com", role="admin"),
    ]
    db = AdminNotifyDB(admins)
    await _notify_admins_cancelled_order(db, make_order(), "Buyer changed plan")
    assert {n.user_id for n in notifications_of(db)} == {1, 2}
    assert all(n.type == "order_cancelled" for n in notifications_of(db))
    emails = emails_of(db)
    assert len(emails) == 2
    assert all(e.template == "admin-order-cancelled" for e in emails)
    assert emails[0].data_json["reason"] == "Buyer changed plan"


async def test_idempotent_replay_returns_stored_response_without_notifications(
    client, buyer_identity
):
    from app.modules.orders.router import _payload_hash
    from app.modules.orders.schemas import OrderCreate

    buyer = make_user()
    order_body = OrderCreate(items=[{"product_id": 10, "quantity": 2}])
    stored = OrderCreateResponse(
        ok=True, order_number="AT-REPLAY000", total=Decimal("100.00"), items=2
    )
    entry = IdempotencyKey(
        key="replay-key-1",
        buyer_id=1,
        request_hash=_payload_hash(order_body),
        order_id=999,
        response_status=200,
        response_json=stored.model_dump(mode="json"),
        expires_at=datetime.now(timezone.utc) + timedelta(hours=24),
    )
    session = FakeSession([FakeResult(buyer), FakeResult(entry)])
    client.sessions.append(session)

    response = client.post(
        "/api/orders",
        headers={"Authorization": "Bearer valid-token", "Idempotency-Key": "replay-key-1"},
        json={"items": [{"product_id": 10, "quantity": 2}]},
    )

    assert response.status_code == 200
    assert response.json()["order_number"] == "AT-REPLAY000"
    assert notifications_of(session) == []
    assert emails_of(session) == []
    assert all(not isinstance(item, IdempotencyKey) for item in session.added)


async def test_unread_count_and_mark_read(client, buyer_identity):
    buyer = make_user()
    notification = Notification(
        id=7,
        user_id=buyer.id,
        type="new_order",
        title="New Order #AT-1",
        body="Body",
        entity_type="order",
        entity_id="AT-1",
        created_at=datetime.now(timezone.utc),
    )
    client.sessions.append(
        FakeSession(
            [
                FakeResult(buyer),
                FakeResult(value=1),  # total count
                FakeResult(value=1),  # unread count
                FakeResult(rows=[notification]),
            ]
        )
    )

    response = client.get("/api/v1/notifications", headers={"Authorization": "Bearer valid-token"})
    assert response.status_code == 200
    body = response.json()
    assert body["unreadCount"] == 1
    assert body["totalCount"] == 1
    assert body["notifications"][0]["read"] is False

    client.sessions.append(FakeSession([FakeResult(buyer), FakeResult(notification)]))
    mark_response = client.patch(
        "/api/v1/notifications/7/read", headers={"Authorization": "Bearer valid-token"}
    )
    assert mark_response.status_code == 200
    assert notification.read_at is not None


async def test_notification_cursor_uses_exact_stable_boundary_and_global_unread(
    client, buyer_identity
):
    buyer = make_user()
    first = Notification(
        id=12,
        user_id=buyer.id,
        type="new_order",
        title="New order",
        entity_type="order",
        entity_id="AT-0000000012",
        created_at=datetime(2026, 10, 21, tzinfo=timezone.utc),
    )
    client.sessions.append(
        FakeSession(
            [
                FakeResult(buyer),
                FakeResult(value=2),
                FakeResult(value=2),
                FakeResult(rows=[first]),
            ]
        )
    )

    response = client.get(
        "/api/v1/notifications?limit=1&unreadOnly=true",
        headers={"Authorization": "Bearer valid-token"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["unreadCount"] == 2
    assert body["totalCount"] == 2
    assert body["notifications"][0]["target"] == {
        "version": 1,
        "kind": "order",
        "orderNumber": "AT-0000000012",
    }
    assert body["nextCursor"]
    assert body["asOfUtc"].endswith("+00:00")


async def test_batch_read_is_owner_scoped_and_returns_global_unread_count(client, buyer_identity):
    buyer = make_user()
    session = FakeSession(
        [
            FakeResult(buyer),
            FakeResult(rows=[7, 8]),
            FakeResult(rows=[7, 8]),
            FakeResult(value=3),
        ]
    )
    client.sessions.append(session)

    response = client.patch(
        "/api/v1/notifications/read",
        headers={"Authorization": "Bearer valid-token"},
        json={"ids": [7, 8, 99]},
    )

    assert response.status_code == 200
    assert response.json() == {"acknowledged": [7, 8], "unavailable": [99], "unreadCount": 3}
    update_statement = next(
        statement
        for statement in session.statements
        if str(statement).startswith("UPDATE notifications")
    )
    compiled = update_statement.compile()
    assert "user_id" in str(update_statement)
    assert "RETURNING notifications.id" in str(update_statement)
    assert 1 in compiled.params.values()
