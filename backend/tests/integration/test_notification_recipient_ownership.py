from datetime import datetime, timezone
from decimal import Decimal

import pytest
from app.modules.buyers.lifecycle import transition_buyer_account
from app.modules.buyers.models import User
from app.modules.buyers.onboarding_router import create_profile
from app.modules.buyers.user_schemas import OnboardingProfile
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.image_enhancement_ready import notify_image_enhancement_ready
from app.modules.notifications.models import Notification
from app.modules.notifications.sms_outbox import SmsOutbox
from app.modules.orders.claims_router import create_claim
from app.modules.orders.models import Order, OrderItem
from app.modules.orders.router import _notify_admins_cancelled_order, _notify_admins_new_order
from app.modules.orders.schemas import ClaimCreate
from app.platform.database.database import async_session
from sqlalchemy import select, update

pytestmark = pytest.mark.integration


@pytest.fixture
async def mixed_recipients():
    async with async_session.begin() as db:
        buyer = (
            await db.scalars(select(User).where(User.auth_user_id == "integration-buyer"))
        ).one()
        admin = (
            await db.scalars(select(User).where(User.auth_user_id == "integration-admin"))
        ).one()
        supervisor = (
            await db.scalars(select(User).where(User.auth_user_id == "integration-super"))
        ).one()
        second_admin = User(
            business_name="Second Admin",
            contact_name="Admin Two",
            email="admin-two@example.test",
            role="admin",
            status="active",
        )
        db.add(second_admin)
        for role, status in [
            ("catalog_staff", "active"),
            ("admin", "suspended"),
            ("admin", "disabled"),
            ("admin", "pending_approval"),
        ]:
            db.add(
                User(
                    business_name="Excluded recipient",
                    contact_name="Excluded",
                    email=f"{role}-{status}@example.test",
                    role=role,
                    status=status,
                )
            )
        buyer.phone = "+94770000001"
        await db.flush()
        return (
            buyer.id,
            supervisor.id,
            {admin.id, second_admin.id},
            {admin.email, second_admin.email},
        )


async def emit_event(db, event, buyer_id, supervisor_id):
    if event == "buyer_application":
        body = OnboardingProfile(
            business_name="Ownership Buyer",
            contact_name="New Buyer",
            province="Western",
            district="Colombo",
            city="Pettah",
            business_type="retail",
            language_preference="en",
        )
        identity = {
            "sub": "ownership-new-buyer",
            "contact_email": "new-buyer@example.test",
            "phone_number": "+94770000002",
            "phone_number_verified": True,
        }
        result = await create_profile(body, identity, db)
        repeated = await create_profile(body, identity, db)
        assert result.status == repeated.status == "pending_approval"
        return (await db.scalars(select(User.id).where(User.auth_user_id == identity["sub"]))).one()

    buyer = await db.get(User, buyer_id)
    assert buyer is not None
    if event == "buyer_status":
        result = await transition_buyer_account(
            db,
            buyer=buyer,
            to_status="suspended",
            actor_id=supervisor_id,
            actor_role="super_admin",
            reason="Operational review",
        )
        assert result.changed and result.revoke_sessions
        return buyer.id

    order = Order(
        order_number=f"OWN-{event}",
        buyer_id=buyer_id,
        total_amount=Decimal("200.00"),
        item_count=2,
        status="delivered" if event == "order_claim" else "submitted",
        business_name=buyer.business_name,
        contact_name=buyer.contact_name,
    )
    db.add(order)
    await db.flush()
    if event == "new_order":
        await _notify_admins_new_order(db, order, 2)
    elif event == "order_cancelled":
        order.status = "cancelled"
        await _notify_admins_cancelled_order(db, order, "Buyer changed plan")
    else:
        item = OrderItem(
            order_id=order.id,
            product_id=1,
            quantity=2,
            fulfilled_quantity=2,
            unit_price=Decimal("100.00"),
        )
        db.add(item)
        await db.flush()
        body = ClaimCreate(reason="damaged", items=[{"order_item_id": item.id, "quantity": 1}])
        claim = await create_claim(order.order_number, body, db, buyer, "ownership-claim")
        replay = await create_claim(order.order_number, body, db, buyer, "ownership-claim")
        assert claim.id == replay.id
    return buyer_id


@pytest.mark.parametrize("without_admins", [False, True], ids=["mixed-roles", "no-active-admin"])
@pytest.mark.parametrize(
    ("event", "email_template"),
    [
        ("new_order", "admin-order-submitted"),
        ("order_cancelled", "admin-order-cancelled"),
        ("order_claim", "claim-notification"),
        ("buyer_application", None),
        ("buyer_status", None),
    ],
)
async def test_routine_producers_select_only_active_admins(
    mixed_recipients, event, email_template, without_admins
):
    buyer_id, supervisor_id, admin_ids, admin_emails = mixed_recipients
    async with async_session.begin() as db:
        if without_admins:
            await db.execute(update(User).where(User.id.in_(admin_ids)).values(status="disabled"))
        subject_id = await emit_event(db, event, buyer_id, supervisor_id)

    async with async_session() as db:
        rows = (await db.scalars(select(Notification))).all()
        expected = set() if without_admins else admin_ids.copy()
        if event == "buyer_status":
            expected.add(buyer_id)
        assert {row.user_id for row in rows} == expected
        assert len(rows) == len(expected)
        assert {row.type for row in rows} == ({event} if expected else set())
        emails = (await db.scalars(select(EmailOutbox))).all()
        if email_template:
            assert {(row.template, row.recipient) for row in emails} == (
                set() if without_admins else {(email_template, email) for email in admin_emails}
            )
            assert len(emails) == (0 if without_admins else 2)
        elif event == "buyer_status":
            assert [row.recipient for row in emails] == ["buyer@example.com"]
            assert len((await db.scalars(select(SmsOutbox))).all()) == 1
            assert (await db.get(User, buyer_id)).status == "suspended"
        else:
            assert emails == []
            assert (await db.get(User, subject_id)).status == "pending_approval"


async def test_history_queued_mail_and_super_admin_requested_image_result_are_preserved(
    mixed_recipients, api_client
):
    buyer_id, supervisor_id, _, _ = mixed_recipients
    read_at = datetime(2026, 10, 20, tzinfo=timezone.utc)
    async with async_session.begin() as db:
        history = Notification(
            user_id=supervisor_id,
            type="new_order",
            title="Historical order",
            body="Existing operational message",
            entity_type="order",
            entity_id="OWN-OLD",
            read_at=read_at,
        )
        unread_history = Notification(
            user_id=supervisor_id,
            type="order_cancelled",
            title="Historical cancellation",
            entity_type="order",
            entity_id="OWN-OLDER",
        )
        queued = EmailOutbox(
            template="admin-order-submitted",
            recipient="integration-super@example.test",
            data_json={"orderNumber": "OWN-OLD"},
            status="pending",
            retry_count=2,
            next_attempt_at=read_at,
        )
        db.add_all([history, unread_history, queued])
        await db.flush()
        history_id, unread_id, queued_id = history.id, unread_history.id, queued.id
    async with async_session.begin() as db:
        await emit_event(db, "new_order", buyer_id, supervisor_id)
        await notify_image_enhancement_ready(
            db,
            requested_by=supervisor_id,
            entity_type="product_image",
            entity_id=1,
            product_id=1,
            image_id=1,
            original_url="https://cdn.example.test/original.jpg",
            enhanced_url="https://cdn.example.test/enhanced.webp",
            label="Tea image",
        )
    async with async_session() as db:
        history = await db.get(Notification, history_id)
        assert (
            history.user_id,
            history.type,
            history.title,
            history.body,
            history.entity_id,
            history.read_at,
        ) == (
            supervisor_id,
            "new_order",
            "Historical order",
            "Existing operational message",
            "OWN-OLD",
            read_at,
        )
        assert (await db.get(Notification, unread_id)).read_at is None
        queued = await db.get(EmailOutbox, queued_id)
        assert (
            queued.recipient,
            queued.status,
            queued.retry_count,
            queued.next_attempt_at,
            queued.data_json,
        ) == (
            "integration-super@example.test",
            "pending",
            2,
            read_at,
            {"orderNumber": "OWN-OLD"},
        )
        completion = (
            await db.scalars(
                select(Notification).where(
                    Notification.user_id == supervisor_id,
                    Notification.type == "image_enhancement_ready",
                )
            )
        ).one()
        assert (
            await db.scalars(
                select(EmailOutbox.recipient).where(
                    EmailOutbox.template == "image-enhancement-ready",
                )
            )
        ).one() == "integration-super@example.test"
        expected_ids = {history_id, unread_id, completion.id}

    seen = set()
    params: dict[str, str | int] = {"limit": 1}
    for _ in range(3):
        response = await api_client.get(
            "/api/v1/notifications", params=params, headers={"Authorization": "Bearer super-token"}
        )
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["totalCount"] == 3 and body["unreadCount"] == 2
        seen.update(row["id"] for row in body["notifications"])
        if not body["nextCursor"]:
            break
        assert len(seen) < 3
        params["cursor"] = body["nextCursor"]
    assert seen == expected_ids


async def test_role_changes_apply_to_next_event_without_reassigning_history(mixed_recipients):
    buyer_id, supervisor_id, admin_ids, _ = mixed_recipients
    async with async_session.begin() as db:
        await emit_event(db, "new_order", buyer_id, supervisor_id)
    promoted_id = min(admin_ids)
    async with async_session.begin() as db:
        await db.execute(
            update(User)
            .where(User.id == promoted_id)
            .values(role="super_admin", access_role_id=None)
        )
        await db.execute(update(User).where(User.id == supervisor_id).values(role="admin"))
    async with async_session.begin() as db:
        await emit_event(db, "order_cancelled", buyer_id, supervisor_id)
    async with async_session() as db:
        assert (
            set(
                await db.scalars(
                    select(Notification.user_id).where(Notification.type == "new_order")
                )
            )
            == admin_ids
        )
        assert set(
            await db.scalars(
                select(Notification.user_id).where(Notification.type == "order_cancelled")
            )
        ) == (admin_ids - {promoted_id}) | {supervisor_id}
