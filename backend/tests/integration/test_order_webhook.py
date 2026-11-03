"""Disposable PostgreSQL evidence for the disabled order webhook preparation."""

import asyncio
import hmac
import importlib
import json
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.modules.notifications import order_webhook
from app.modules.orders.lifecycle import OrderLifecycleError, transition_order_lifecycle
from app.modules.orders.models import OrderStatusHistory
from app.platform.database.database import async_session, engine
from app.platform.settings.config import settings
from pydantic import SecretStr
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

pytestmark = pytest.mark.integration
TEST_SECRET = "local-test-signing-key-at-least-32-bytes"
RECEIVER = "local-receiver"


@pytest.fixture
async def configured(monkeypatch, reset_database):
    monkeypatch.setattr(settings, "environment", "test")
    monkeypatch.setattr(settings, "order_webhook_enabled", True)
    monkeypatch.setattr(settings, "order_webhook_receiver_id", RECEIVER)
    monkeypatch.setattr(settings, "order_webhook_signing_secret", SecretStr(TEST_SECRET))


async def seed_order(db, reference):
    return await db.scalar(
        text(
            "INSERT INTO orders(order_number,buyer_id,total_amount,item_count,status,currency,"
            "business_name,contact_name,phone,notes) "
            "SELECT :reference,id,123.45,0,'submitted','LKR',"
            "'PRIVATE BUSINESS','PRIVATE CONTACT','PRIVATE PHONE','PRIVATE NOTES' "
            "FROM portal_users WHERE auth_user_id='integration-buyer' RETURNING id"
        ),
        {"reference": reference},
    )


async def transition(db, order_id, **kwargs):
    return await transition_order_lifecycle(
        db,
        order_id=order_id,
        to_status=kwargs.pop("to_status", "rejected"),
        actor_id=None,
        actor_role="system",
        reason="PRIVATE REASON",
        runtime_values={"enable_inventory": False},
        **kwargs,
    )


async def create_rejected(reference):
    async with async_session() as db, db.begin():
        order_id = await seed_order(db, reference)
        await transition(db, order_id)
        return order_id


async def test_saved_super_admin_receiver_does_not_enable_delivery(api_client, monkeypatch):
    monkeypatch.setattr(settings, "order_webhook_enabled", False)
    receiver_url = "https://receiver.example/orders"
    body = {
        "values": {"order_webhook_receiver_url": receiver_url},
        "reason": "Prepare a future receiver",
        "confirmation": "APPLY SETTINGS",
    }
    endpoint = "/api/v1/super-admin/settings"
    denied = await api_client.patch(
        endpoint, headers={"Authorization": "Bearer admin-token"}, json=body
    )
    assert denied.status_code == 403
    saved = await api_client.patch(
        endpoint, headers={"Authorization": "Bearer super-token"}, json=body
    )
    assert saved.status_code == 200, saved.text
    loaded = await api_client.get(endpoint, headers={"Authorization": "Bearer super-token"})
    assert loaded.status_code == 200
    assert loaded.json()["values"]["order_webhook_receiver_url"] == receiver_url

    await create_rejected("AT-DISABLED-RECEIVER")
    receiver = LocalReceiver()
    assert await order_webhook.process_order_webhook_once(receiver) is None
    assert not receiver.attempts
    async with async_session() as db:
        assert await db.scalar(text("SELECT count(*) FROM order_webhook_outbox")) == 0


async def test_non_test_activation_cannot_commit_transition_or_dispatch(configured, monkeypatch):
    async with async_session() as db, db.begin():
        order_id = await seed_order(db, "AT-PRODUCTION-GUARD")
    monkeypatch.setattr(settings, "environment", "production")

    async with async_session() as db:
        with pytest.raises(ValueError, match="only in the test environment"):
            async with db.begin():
                await transition(db, order_id)
    receiver = LocalReceiver()
    with pytest.raises(ValueError, match="only in the test environment"):
        await order_webhook.process_order_webhook_once(receiver)
    assert not receiver.attempts
    async with async_session() as db:
        assert (
            await db.scalar(text("SELECT status FROM orders WHERE id=:id"), {"id": order_id})
            == "submitted"
        )
        assert await db.scalar(text("SELECT count(*) FROM order_status_history")) == 0
        assert await db.scalar(text("SELECT count(*) FROM order_webhook_outbox")) == 0

    monkeypatch.setattr(settings, "order_webhook_enabled", False)
    async with async_session() as db, db.begin():
        assert (await transition(db, order_id)).changed
    async with async_session() as db:
        assert (
            await db.scalar(text("SELECT status FROM orders WHERE id=:id"), {"id": order_id})
            == "rejected"
        )
        assert await db.scalar(text("SELECT count(*) FROM order_status_history")) == 1
        assert await db.scalar(text("SELECT count(*) FROM order_webhook_outbox")) == 0


class LocalReceiver:
    def __init__(self, *, lose_first_ack=False, always_fail=False):
        self.lose_first_ack = lose_first_ack
        self.always_fail = always_fail
        self.attempts = []
        self.received = {}

    async def deliver(self, *, receiver_id, event_id, body, signature):
        assert receiver_id == RECEIVER
        assert hmac.compare_digest(
            signature, order_webhook.sign_event_body(body, TEST_SECRET.encode())
        )
        assert json.loads(body)["event_id"] == str(event_id)
        # A separate session can see the committed claim before transport begins.
        async with async_session() as db:
            assert (
                await db.scalar(
                    text("SELECT delivery_status FROM order_webhook_outbox WHERE event_id=:id"),
                    {"id": event_id},
                )
                == "processing"
            )
        self.attempts.append((event_id, body, signature))
        if self.always_fail:
            raise RuntimeError("PRIVATE provider error and signing material")
        if event_id in self.received:
            assert self.received[event_id] == body
        else:
            self.received[event_id] = body
        if self.lose_first_ack and len(self.attempts) == 1:
            raise RuntimeError("PRIVATE lost acknowledgement")


async def make_due():
    async with async_session() as db, db.begin():
        await db.execute(
            text(
                "UPDATE order_webhook_outbox SET next_attempt_at=clock_timestamp()-interval '1 second' "
                "WHERE delivery_status='pending'"
            )
        )


async def test_transition_commit_rollback_denial_and_stable_event(configured, api_client):
    async with async_session() as db, db.begin():
        committed_order = await seed_order(db, "AT-EVENT-COMMIT")
        rolled_back_order = await seed_order(db, "AT-EVENT-ROLLBACK")
        denied_order = await seed_order(db, "AT-EVENT-DENIED")
        await db.execute(
            text(
                "INSERT INTO buyer_notification_preferences "
                "(buyer_id,order_update_in_app,order_update_email,order_update_sms) "
                "SELECT id,false,false,false FROM portal_users "
                "WHERE auth_user_id='integration-buyer'"
            )
        )

    denied = await api_client.post(
        f"/api/v1/admin/orders/{denied_order}/reject",
        headers={"Authorization": "Bearer buyer-token"},
        json={"reason": "Not authorized"},
    )
    assert denied.status_code == 403

    async with async_session() as db:
        assert (await transition(db, committed_order)).changed
        assert await db.scalar(text("SELECT count(*) FROM order_webhook_outbox")) == 1
        async with async_session() as other:
            assert await other.scalar(text("SELECT count(*) FROM order_webhook_outbox")) == 0
        await db.commit()

    async with async_session() as db:
        stored = (
            await db.execute(
                text(
                    "SELECT e.event_id,e.order_reference,e.event_status,e.occurred_at,e.history_id,"
                    "h.created_at FROM order_webhook_outbox e "
                    "JOIN order_status_history h ON h.id=e.history_id"
                )
            )
        ).one()
        history = await db.get(OrderStatusHistory, stored.history_id)
        replay = await order_webhook.queue_order_status_event(
            db, history=history, order_reference=stored.order_reference
        )
        assert replay.event_id == stored.event_id
        assert replay.occurred_at == stored.occurred_at == stored.created_at
        with pytest.raises(ValueError, match="does not match"):
            await order_webhook.queue_order_status_event(
                db, history=history, order_reference="AT-DIFFERENT"
            )
        body = order_webhook.event_body(replay)
        payload = json.loads(body)
        assert set(payload) == {"event_id", "order_reference", "status", "occurred_at"}
        assert payload["event_id"] == str(stored.event_id)
        assert payload["order_reference"] == "AT-EVENT-COMMIT"
        assert payload["status"] == "rejected"
        assert payload["occurred_at"].endswith("Z")
        assert b"PRIVATE" not in body and b"123.45" not in body
        assert await db.scalar(text("SELECT count(*) FROM notifications")) == 0
        assert await db.scalar(text("SELECT count(*) FROM email_outbox")) == 0
        assert await db.scalar(text("SELECT count(*) FROM sms_outbox")) == 0
        assert not (await transition(db, committed_order)).changed
        with pytest.raises(OrderLifecycleError) as invalid:
            await transition(db, committed_order, to_status="processing")
        assert invalid.value.code == "INVALID_ORDER_STATUS_TRANSITION"
        await db.rollback()

    async with async_session() as db:
        await transition(db, rolled_back_order)
        assert await db.scalar(text("SELECT count(*) FROM order_webhook_outbox")) == 2
        await db.rollback()

    async with async_session() as db:
        assert await db.scalar(text("SELECT count(*) FROM order_webhook_outbox")) == 1
        assert (
            await db.scalar(text("SELECT status FROM orders WHERE id=:id"), {"id": denied_order})
            == "submitted"
        )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM order_status_history WHERE order_id=:id"),
                {"id": rolled_back_order},
            )
            == 0
        )


async def test_concurrent_same_transition_produces_one_event(configured):
    async with async_session() as db, db.begin():
        order_id = await seed_order(db, "AT-EVENT-RACE")
    started = asyncio.Event()

    async def second_transition():
        async with async_session() as db:
            started.set()
            result = await transition(db, order_id)
            await db.commit()
            return result.changed

    async with async_session() as first:
        assert (await transition(first, order_id)).changed
        task = asyncio.create_task(second_transition())
        await asyncio.wait_for(started.wait(), timeout=5)
        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(asyncio.shield(task), timeout=0.1)
        await first.commit()
        assert await asyncio.wait_for(task, timeout=5) is False
    async with async_session() as db:
        assert await db.scalar(text("SELECT count(*) FROM order_webhook_outbox")) == 1
        assert await db.scalar(text("SELECT count(*) FROM order_status_history")) == 1


async def test_distinct_override_transitions_have_distinct_events(configured, api_client):
    async with async_session() as db, db.begin():
        order_id = await seed_order(db, "AT-EVENT-OVERRIDE")
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
        await transition(db, order_id)
    for to_status in ("approved", "rejected"):
        response = await api_client.post(
            f"/api/super-admin/orders/{order_id}/override-decision",
            headers={"Authorization": "Bearer super-token"},
            json={
                "decision": to_status,
                "reason": "Synthetic independent decision",
                "confirmation": "AT-EVENT-OVERRIDE",
            },
        )
        assert response.status_code == 200, response.text
    async with async_session() as db:
        rows = (
            await db.execute(
                text("SELECT event_id,event_status FROM order_webhook_outbox ORDER BY history_id")
            )
        ).all()
        assert [row.event_status for row in rows] == ["rejected", "approved", "rejected"]
        assert len({row.event_id for row in rows}) == 3


async def test_uncertain_ack_retries_same_signed_body_and_receiver_deduplicates(configured):
    await create_rejected("AT-RETRY")
    receiver = LocalReceiver(lose_first_ack=True)
    assert await order_webhook.process_order_webhook_once(receiver) is False
    async with async_session() as db:
        row = (
            await db.execute(
                text(
                    "SELECT delivery_status,attempt_count,last_error_code,"
                    "next_attempt_at>clock_timestamp() AS delayed FROM order_webhook_outbox"
                )
            )
        ).one()
        assert row == ("pending", 1, "delivery_failed", True)
        assert "PRIVATE" not in str(row)
    assert await order_webhook.process_order_webhook_once(receiver) is None
    assert len(receiver.attempts) == 1
    await make_due()
    assert await order_webhook.process_order_webhook_once(receiver) is True
    assert len(receiver.attempts) == 2
    assert receiver.attempts[0] == receiver.attempts[1]
    assert len(receiver.received) == 1
    async with async_session() as db:
        assert await order_webhook.order_webhook_status_counts(db) == {
            "pending": 0,
            "processing": 0,
            "sent": 1,
            "failed": 0,
        }
        assert (
            await db.execute(text("SELECT attempt_count,last_error_code FROM order_webhook_outbox"))
        ).one() == (2, None)


async def test_retry_exhaustion_is_terminal_and_observable(configured):
    await create_rejected("AT-FAIL")
    receiver = LocalReceiver(always_fail=True)
    for attempt in range(1, order_webhook.MAX_ATTEMPTS + 1):
        assert await order_webhook.process_order_webhook_once(receiver) is False
        if attempt < order_webhook.MAX_ATTEMPTS:
            await make_due()
    assert await order_webhook.process_order_webhook_once(receiver) is None
    assert len(receiver.attempts) == order_webhook.MAX_ATTEMPTS
    assert len({entry[0] for entry in receiver.attempts}) == 1
    assert len({entry[1] for entry in receiver.attempts}) == 1
    async with async_session() as db:
        assert (await order_webhook.order_webhook_status_counts(db))["failed"] == 1
        assert (
            await db.execute(
                text(
                    "SELECT delivery_status,attempt_count,last_error_code,terminal_at IS NOT NULL "
                    "FROM order_webhook_outbox"
                )
            )
        ).one() == ("failed", 5, "delivery_failed", True)


async def test_concurrent_workers_do_not_claim_the_same_event(configured):
    await create_rejected("AT-CLAIM-RACE")
    started, release = asyncio.Event(), asyncio.Event()

    class BlockingReceiver(LocalReceiver):
        async def deliver(self, **kwargs):
            started.set()
            await release.wait()
            await super().deliver(**kwargs)

    receiver = BlockingReceiver()
    first = asyncio.create_task(order_webhook.process_order_webhook_once(receiver))
    await asyncio.wait_for(started.wait(), timeout=5)
    assert await order_webhook.process_order_webhook_once(receiver) is None
    release.set()
    assert await asyncio.wait_for(first, timeout=5) is True
    assert len(receiver.attempts) == 1


async def test_cancelled_attempt_waits_for_lease_expiry_before_retry(configured):
    await create_rejected("AT-CANCELLED-ATTEMPT")
    started = asyncio.Event()

    class InterruptedReceiver:
        async def deliver(self, **_kwargs):
            started.set()
            await asyncio.Event().wait()

    task = asyncio.create_task(order_webhook.process_order_webhook_once(InterruptedReceiver()))
    await asyncio.wait_for(started.wait(), timeout=5)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    receiver = LocalReceiver()
    assert await order_webhook.process_order_webhook_once(receiver) is None
    async with async_session() as db, db.begin():
        assert (await order_webhook.order_webhook_status_counts(db))["processing"] == 1
        await db.execute(
            text(
                "UPDATE order_webhook_outbox SET claim_until=clock_timestamp()-interval '1 second'"
            )
        )
    assert await order_webhook.process_order_webhook_once(receiver) is True
    async with async_session() as db:
        assert await db.scalar(text("SELECT attempt_count FROM order_webhook_outbox")) == 2


async def test_expired_claims_are_fenced_and_final_expiry_becomes_failed(configured):
    await create_rejected("AT-EXPIRED-CLAIM")
    first = await order_webhook._claim_order_webhook(RECEIVER)
    async with async_session() as db, db.begin():
        await db.execute(
            text(
                "UPDATE order_webhook_outbox SET claim_until=clock_timestamp()-interval '1 second'"
            )
        )
    second = await order_webhook._claim_order_webhook(RECEIVER)
    assert second.token != first.token and second.attempt_count == 2
    assert await order_webhook._finish_order_webhook(first, success=True) is False
    assert await order_webhook._finish_order_webhook(second, success=True) is True

    await create_rejected("AT-FINAL-EXPIRY")
    final = await order_webhook._claim_order_webhook(RECEIVER)
    async with async_session() as db, db.begin():
        await db.execute(
            text(
                "UPDATE order_webhook_outbox SET attempt_count=5,"
                "claim_until=clock_timestamp()-interval '1 second' WHERE event_id=:id"
            ),
            {"id": final.event.event_id},
        )
    receiver = LocalReceiver()
    assert await order_webhook.process_order_webhook_once(receiver) is None
    assert not receiver.attempts
    async with async_session() as db:
        assert (
            await db.execute(
                text(
                    "SELECT delivery_status,attempt_count,last_error_code FROM order_webhook_outbox "
                    "WHERE event_id=:id"
                ),
                {"id": final.event.event_id},
            )
        ).one() == ("failed", 5, "claim_expired")


async def test_receiver_change_cannot_redirect_an_existing_event(configured, monkeypatch):
    await create_rejected("AT-RECEIVER")
    receiver = LocalReceiver()
    monkeypatch.setattr(settings, "order_webhook_receiver_id", "another-receiver")
    assert await order_webhook.process_order_webhook_once(receiver) is None
    assert receiver.attempts == []
    monkeypatch.setattr(settings, "order_webhook_receiver_id", RECEIVER)
    assert await order_webhook.process_order_webhook_once(receiver) is True


async def test_retention_removes_only_old_terminal_rows_in_bounded_batches(configured, monkeypatch):
    for reference in ("AT-OLD-1", "AT-OLD-2", "AT-RECENT", "AT-PENDING", "AT-PROCESSING"):
        await create_rejected(reference)
    async with async_session() as db, db.begin():
        await db.execute(
            text(
                "UPDATE order_webhook_outbox SET delivery_status='sent',attempt_count=1,"
                "next_attempt_at=NULL,terminal_at=clock_timestamp()-interval '31 days' "
                "WHERE order_reference IN ('AT-OLD-1','AT-OLD-2')"
            )
        )
        await db.execute(
            text(
                "UPDATE order_webhook_outbox SET delivery_status='failed',attempt_count=5,"
                "next_attempt_at=NULL,terminal_at=clock_timestamp()-interval '29 days',"
                "last_error_code='delivery_failed' WHERE order_reference='AT-RECENT'"
            )
        )
        await db.execute(
            text(
                "UPDATE order_webhook_outbox SET delivery_status='processing',attempt_count=1,"
                "next_attempt_at=NULL,claim_token=:token,"
                "claim_until=clock_timestamp()-interval '31 days' "
                "WHERE order_reference='AT-PROCESSING'"
            ),
            {"token": uuid4()},
        )
        for statement in (
            "DELETE FROM order_webhook_outbox WHERE order_reference='AT-PENDING'",
            "UPDATE order_webhook_outbox SET event_status='cancelled' WHERE order_reference='AT-PENDING'",
            "UPDATE order_webhook_outbox SET receiver_id='other' WHERE order_reference='AT-PENDING'",
        ):
            with pytest.raises(DBAPIError):
                async with db.begin_nested():
                    await db.execute(text(statement))
    monkeypatch.setattr(order_webhook, "MAINTENANCE_BATCH_SIZE", 1)
    for _ in range(2):
        async with async_session() as db, db.begin():
            assert await order_webhook.cleanup_order_webhook_terminal(db) == 1
    async with async_session() as db:
        assert (
            await db.execute(text("SELECT order_reference FROM order_webhook_outbox ORDER BY 1"))
        ).scalars().all() == ["AT-PENDING", "AT-PROCESSING", "AT-RECENT"]


async def test_idle_dispatch_poll_runs_terminal_retention(configured):
    await create_rejected("AT-TERMINAL-RETENTION")
    async with async_session() as db, db.begin():
        await db.execute(
            text(
                "UPDATE order_webhook_outbox SET delivery_status='sent',attempt_count=1,"
                "next_attempt_at=NULL,terminal_at=clock_timestamp()-interval '31 days'"
            )
        )
    receiver = LocalReceiver()
    assert await order_webhook.process_order_webhook_once(receiver) is None
    assert receiver.attempts == []
    async with async_session() as db:
        assert await db.scalar(text("SELECT count(*) FROM order_webhook_outbox")) == 0


async def test_no_backfill_and_later_lifecycle_failure_roll_back(configured, monkeypatch):
    monkeypatch.setattr(settings, "order_webhook_enabled", False)
    old_order = await create_rejected("AT-OLD-HISTORY")
    monkeypatch.setattr(settings, "order_webhook_enabled", True)
    async with async_session() as db:
        history_id = await db.scalar(
            text("SELECT id FROM order_status_history WHERE order_id=:id"), {"id": old_order}
        )
        history = await db.get(OrderStatusHistory, history_id)
        with pytest.raises(ValueError, match="previously persisted history"):
            await order_webhook.queue_order_status_event(
                db, history=history, order_reference="AT-OLD-HISTORY"
            )
    async with async_session() as db, db.begin():
        order_id = await seed_order(db, "AT-EVENT-LATER-FAILURE")

    async def fail_audit(*_args, **_kwargs):
        raise RuntimeError("synthetic audit failure")

    monkeypatch.setattr("app.modules.orders.lifecycle.record_audit_event", fail_audit)
    async with async_session() as db:
        with pytest.raises(RuntimeError, match="synthetic audit failure"):
            async with db.begin():
                await transition(db, order_id)
    async with async_session() as db:
        assert await db.scalar(text("SELECT count(*) FROM order_webhook_outbox")) == 0
        assert (
            await db.scalar(text("SELECT status FROM orders WHERE id=:id"), {"id": order_id})
            == "submitted"
        )


async def test_migration_preserves_facts_on_downgrade_and_reupgrade():
    migration = importlib.import_module("app.migrations.versions.073_order_webhook_outbox")
    schema = f"order_webhook_{uuid4().hex}"
    async with engine.connect() as db:
        tx = await db.begin()
        try:
            await db.execute(text(f'CREATE SCHEMA "{schema}"'))
            await db.execute(text(f'SET LOCAL search_path TO "{schema}"'))
            await db.execute(text("CREATE TABLE order_status_history(id BIGINT PRIMARY KEY)"))
            await db.execute(text("INSERT INTO order_status_history(id) VALUES (42)"))

            def run_migration(connection, operation):
                with Operations.context(MigrationContext.configure(connection)):
                    operation()

            await db.run_sync(run_migration, migration.upgrade)
            assert await db.scalar(text("SELECT count(*) FROM order_webhook_outbox")) == 0
            await db.execute(
                text(
                    "INSERT INTO order_webhook_outbox "
                    "(event_id,history_id,receiver_id,order_reference,event_status,occurred_at,next_attempt_at) "
                    "VALUES (:event,42,'local-receiver','AT-PRESERVED','rejected',now(),now())"
                ),
                {"event": uuid4()},
            )
            before = (await db.execute(text("SELECT * FROM order_webhook_outbox"))).one()
            await db.run_sync(run_migration, migration.downgrade)
            await db.run_sync(run_migration, migration.upgrade)
            assert (await db.execute(text("SELECT * FROM order_webhook_outbox"))).one() == before
            assert await db.scalar(text("SELECT count(*) FROM order_status_history")) == 1
            with pytest.raises(DBAPIError, match="ORDER_WEBHOOK_EVENT_IMMUTABLE"):
                async with db.begin_nested():
                    await db.execute(
                        text("UPDATE order_webhook_outbox SET event_status='cancelled'")
                    )
        finally:
            await tx.rollback()
