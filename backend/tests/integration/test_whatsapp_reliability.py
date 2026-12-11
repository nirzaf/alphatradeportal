"""Committed-transaction WhatsApp reliability checks. All sends use local test transports."""

import hashlib
import hmac
import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
import pytest
from app.modules.whatsapp import dispatch, webhook_router, worker
from app.modules.whatsapp.authority import sender_digest
from app.modules.whatsapp.events import InboundEvent, store_inbound_events
from app.modules.whatsapp.models import (
    WhatsAppAction,
    WhatsAppBuyerLink,
    WhatsAppCampaign,
    WhatsAppCampaignRecipient,
    WhatsAppCheckoutIntent,
    WhatsAppConversation,
    WhatsAppInboundEvent,
    WhatsAppLinkChallenge,
    WhatsAppMessage,
    WhatsAppOutbox,
)
from app.modules.whatsapp.provider import SendResult, WhatsAppProviderClient
from app.modules.whatsapp.schemas import TextMessage
from app.platform.database.database import async_session
from app.platform.settings.config import settings
from app.platform.settings.secrets import encrypt_secret
from pydantic import SecretStr
from sqlalchemy import func, select, text

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]
_PHONE = "+94770000001"


@pytest.fixture
def configured(monkeypatch):
    for key, value in {
        "environment": "test",
        "whatsapp_enabled": True,
        "whatsapp_phone_number_id": "901",
        "whatsapp_waba_id": "902",
        "whatsapp_access_token": SecretStr("fixture"),
        "whatsapp_app_secret": SecretStr("fixture"),
        "whatsapp_webhook_verify_token": SecretStr("fixture"),
        "whatsapp_pilot_recipients": SecretStr(_PHONE + ",+94770000002"),
        "runtime_settings_encryption_key": "test-channel-encryption-key",
    }.items():
        monkeypatch.setattr(settings, key, value)


async def _seed_conversation(db, *, phone=_PHONE, number="901", human=False):
    now = datetime.now(UTC)
    conversation = WhatsAppConversation(
        id=uuid4(),
        sender_digest=sender_digest(phone, config=settings),
        sender_ciphertext=encrypt_secret(phone),
        phone_number_id=number,
        last_inbound_at=now,
        human_mode=human,
    )
    db.add(conversation)
    await db.flush()
    return conversation


def _event(kind, ref, subtype, *, phone=_PHONE, at=None, value=None):
    return InboundEvent(
        kind,
        uuid4().hex,
        at or datetime.now(UTC),
        {
            "sender": phone,
            "id": "wamid." + ref,
            "type": subtype,
            **({"value": value} if value is not None else {}),
        },
    )


async def _queue(db, conversation, *, payload=None, **overrides):
    payload = payload or TextMessage(body="Synthetic reply")
    job = WhatsAppOutbox(
        **{
            "id": uuid4(),
            "phone_number_id": conversation.phone_number_id,
            "conversation_id": conversation.id,
            "delivery_key": uuid4().hex,
            "purpose": "service",
            "payload_kind": payload.kind,
            "payload_ciphertext": encrypt_secret(payload.model_dump_json()),
            "expires_at": datetime.now(UTC) + timedelta(minutes=5),
            **overrides,
        }
    )
    db.add(job)
    await db.flush()
    return job


async def _receipt(db, job):
    record = await db.get(WhatsAppOutbox, job.id, populate_existing=True)
    msg = (
        await db.scalars(select(WhatsAppMessage).where(WhatsAppMessage.outbox_id == job.id))
    ).one()
    assert (msg.status, msg.provider_message_id, msg.error_code) == (
        record.status,
        record.provider_message_id,
        record.error_code,
    )
    return record


async def test_webhook_envelope_limits_disabled_and_failed_transaction(
    api_client, configured, monkeypatch
):
    path = "/api/v1/webhooks/whatsapp"

    async def signed(raw):
        signature = "sha256=" + hmac.digest(b"fixture", raw, hashlib.sha256).hex()
        return await api_client.post(path, content=raw, headers={"X-Hub-Signature-256": signature})

    for bad in [b"{", b"null", b"{}", b'{"object":"whatsapp_business_account","entry":[null]}']:
        response = await signed(bad)
        assert response.status_code == 400
    assert (await signed(b"a" * (1024 * 1024 + 1))).status_code == 413
    change = {"metadata": {"phone_number_id": "other"}, "messages": [{}]}

    def envelope():
        return json.dumps(
            {
                "object": "whatsapp_business_account",
                "entry": [{"id": "902", "changes": [{"field": "messages", "value": change}]}],
            }
        ).encode()

    assert (await signed(envelope())).status_code == 200
    change["metadata"]["phone_number_id"] = "901"
    change["messages"] = [{}] * 501
    assert (await signed(envelope())).status_code == 400
    base = {
        "id": "wamid.one",
        "from": _PHONE[1:],
        "timestamp": str(int(datetime.now(UTC).timestamp())),
    }
    change["messages"] = [{**base, "type": "location"}]
    assert (await signed(envelope())).status_code == 200
    change["messages"] = [{**base, "type": "text", "text": {"body": "synthetic"}}]
    monkeypatch.setattr(settings, "whatsapp_enabled", False)
    assert (await signed(envelope())).status_code == 404
    monkeypatch.setattr(settings, "whatsapp_enabled", True)

    async def fail(db, number, events):
        await store_inbound_events(db, number, events)
        # A real failed transaction, after insertion and before acknowledgement.
        await db.execute(text("select 1/0"))

    monkeypatch.setattr(webhook_router, "store_inbound_events", fail)
    assert (await signed(envelope())).status_code == 503
    async with async_session() as db:
        assert await db.scalar(select(func.count()).select_from(WhatsAppInboundEvent)) == 0


async def test_poison_rolls_back_event_only_and_expired_claim_recovers(configured):
    now = datetime.now(UTC)
    async with async_session() as db, db.begin():
        conv = await _seed_conversation(db, human=True)
        # Invalid retained input triggers a failure after taking conversation lock.
        bad = _event("message", "bad", "text", at=now)
        del bad.payload["type"]
        await store_inbound_events(
            db,
            "901",
            [bad, _event("message", "good", "text", at=now + timedelta(seconds=2), value="ok")],
        )
        await db.execute(
            text(
                "UPDATE whatsapp_inbound_events SET lease_token=gen_random_uuid(), lease_expires_at=now()-interval '1 second', attempts=1"
            )
        )
    assert await worker.process_whatsapp_batch() == 2
    async with async_session() as db, db.begin():
        results = (
            await db.scalars(
                select(WhatsAppInboundEvent).order_by(WhatsAppInboundEvent.provider_at)
            )
        ).all()
        assert [(r.outcome, r.attempts, r.payload_ciphertext) for r in results] == [
            ("invalid_event", 2, None),
            ("recorded", 2, None),
        ]
        assert await db.scalar(select(func.count()).select_from(WhatsAppMessage)) == 1
        await store_inbound_events(
            db,
            "901",
            [_event("message", "older", "text", at=now - timedelta(hours=1), value="old")],
        )
    assert await worker.process_whatsapp_batch() == 1
    async with async_session() as db:
        assert (await db.get(WhatsAppConversation, conv.id)).last_inbound_at == now + timedelta(
            seconds=2
        )


async def test_receipt_before_finalize_then_read_cannot_regress(configured):
    async with async_session() as db, db.begin():
        conv = await _seed_conversation(db)
        job = await _queue(db, conv)
    calls = []

    async def answer(request):
        calls.append(request.method)
        async with async_session() as db, db.begin():
            assert (await _receipt(db, job)).status == "sending"
            await store_inbound_events(db, "901", [_event("status", "early", "delivered")])
        assert await worker.process_whatsapp_batch() == 1
        assert await worker.process_whatsapp_batch() == 0
        async with async_session() as db:
            event = (await db.scalars(select(WhatsAppInboundEvent))).one()
            assert (event.outcome, event.attempts, event.lease_token, event.processed_at) == (
                "awaiting_receipt",
                1,
                None,
                None,
            )
            assert event.payload_ciphertext and "wamid." not in event.payload_ciphertext
        return httpx.Response(200, json={"messages": [{"id": "wamid.early"}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as http:
        provider = WhatsAppProviderClient(settings, test_client=http)
        assert await dispatch.dispatch_service_replies(test_provider=provider) == 1
        async with async_session() as db, db.begin():
            row = await _receipt(db, job)
            assert row.status == "accepted" and row.send_attempt_id is not None
            attempt = row.send_attempt_id
            await db.execute(
                text("UPDATE whatsapp_inbound_events SET lease_expires_at=clock_timestamp()")
            )
        assert await worker.process_whatsapp_batch() == 1
        async with async_session() as db, db.begin():
            assert (await _receipt(db, job)).status == "delivered"
            events = [
                _event("status", "early", state)
                for state in ("read", "sent", "failed", "delivered")
            ]
            await store_inbound_events(db, "901", events + events)
        assert await worker.process_whatsapp_batch() == 4
        await dispatch._finalize(
            job.id, attempt, SendResult("unknown", error="dispatch_unconfirmed")
        )
        await dispatch._finalize(job.id, attempt, SendResult("accepted", message_id="wamid.early"))
        assert await dispatch.dispatch_service_replies(test_provider=provider) == 0
    async with async_session() as db:
        row = await _receipt(db, job)
        assert (row.status, row.error_code, row.attempts) == ("read", None, 1)
        assert (
            await db.scalar(
                select(func.count())
                .select_from(WhatsAppInboundEvent)
                .where(WhatsAppInboundEvent.payload_ciphertext.is_not(None))
            )
            == 0
        )
    assert calls == ["POST"]


async def test_expired_holder_waiting_on_conversation_rolls_back_then_recovers(
    configured, monkeypatch
):
    import asyncio

    token = uuid4()
    async with async_session() as db, db.begin():
        conv = await _seed_conversation(db, human=True)
        await store_inbound_events(
            db, "901", [_event("message", "waiting", "text", value="review")]
        )
        event = (await db.scalars(select(WhatsAppInboundEvent))).one()
        event.attempts, event.lease_token = 1, token
        event.lease_expires_at = datetime.now(UTC) + timedelta(milliseconds=700)
    async with async_session() as holder, holder.begin():
        await holder.get(WhatsAppConversation, conv.id, with_for_update=True)
        waiter_pid = asyncio.get_running_loop().create_future()
        store = worker._store_message

        async def observe(db, event, payload):
            waiter_pid.set_result(await db.scalar(text("SELECT pg_backend_pid()")))
            return await store(db, event, payload)

        monkeypatch.setattr(worker, "_store_message", observe)
        wait = asyncio.create_task(worker._apply_one(event.id, token))
        async with asyncio.timeout(3):
            pid = await waiter_pid
            while not await holder.scalar(
                text("SELECT pg_backend_pid()=ANY(pg_blocking_pids(:pid))"), {"pid": pid}
            ):
                assert not wait.done()
                await asyncio.sleep(0.01)
            # Block until PG (not the test process's clock) has expired the lease.
            await holder.execute(
                text(
                    "SELECT pg_sleep(greatest(0,extract(epoch FROM lease_expires_at-clock_timestamp()))) FROM whatsapp_inbound_events WHERE id=:id"
                ),
                {"id": event.id},
            )
    await asyncio.wait_for(wait, 3)
    monkeypatch.setattr(worker, "_store_message", store)
    async with async_session() as db:
        assert await db.scalar(select(func.count()).select_from(WhatsAppMessage)) == 0
        assert not (await db.get(WhatsAppInboundEvent, event.id)).processed_at
    assert await worker.process_whatsapp_batch() == 1
    async with async_session() as db:
        assert (await db.get(WhatsAppInboundEvent, event.id)).outcome == "recorded"
        assert await db.scalar(select(func.count()).select_from(WhatsAppMessage)) == 1


async def test_committed_attempt_survives_worker_loss_before_finalize(configured):
    import asyncio

    async with async_session() as db, db.begin():
        conv = await _seed_conversation(db)
        job = await _queue(db, conv)
    sent = asyncio.Event()
    calls = []

    async def interrupted(request):
        calls.append(request.method)
        sent.set()
        await asyncio.Event().wait()
        pytest.fail("Interrupted worker must not regain the request")

    async with httpx.AsyncClient(transport=httpx.MockTransport(interrupted)) as http:
        provider = WhatsAppProviderClient(settings, test_client=http)
        running = asyncio.create_task(dispatch.dispatch_service_replies(test_provider=provider))
        await asyncio.wait_for(sent.wait(), 3)
        running.cancel()
        with pytest.raises(asyncio.CancelledError):
            await running
        async with async_session() as db, db.begin():
            row = await _receipt(db, job)
            assert row.status == "sending" and row.send_attempt_id
            row.lease_expires_at = await db.scalar(select(func.clock_timestamp()))
        await worker._retire_expired_rows()
        assert await dispatch.dispatch_service_replies(test_provider=provider) == 0
        async with async_session() as db:
            recovered = await _receipt(db, job)
            assert (recovered.status, recovered.attempts, recovered.send_attempt_id) == (
                "unknown",
                1,
                row.send_attempt_id,
            )
    assert calls == ["POST"]


@pytest.mark.parametrize("consumed", [False, True])
async def test_queued_link_challenge_display_never_contains_capability(
    configured, consumed, monkeypatch
):
    monkeypatch.setattr(settings, "base_domain", "example.test")
    monkeypatch.setattr(settings, "buyer_base_url", "https://example.test")
    async with async_session() as db, db.begin():
        await store_inbound_events(
            db, "901", [_event("message", "link", "text", value="Link account")]
        )
    assert await worker.process_whatsapp_batch() == 1
    async with async_session() as db, db.begin():
        job = (await db.scalars(select(WhatsAppOutbox))).one()
        summary = (
            await db.scalars(select(WhatsAppMessage).where(WhatsAppMessage.outbox_id == job.id))
        ).one()
        assert summary.status == "queued" and summary.content_ciphertext is None
        if consumed:
            challenge = (await db.scalars(select(WhatsAppLinkChallenge))).one()
            challenge.consumed_at = await db.scalar(select(func.clock_timestamp()))
    calls = []

    def reply(request):
        calls.append(request.method)
        return httpx.Response(200, json={"messages": [{"id": "wamid.challenge"}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as http:
        assert (
            await dispatch.dispatch_service_replies(
                test_provider=WhatsAppProviderClient(settings, test_client=http)
            )
            == 1
        )
    async with async_session() as db:
        assert (await _receipt(db, job)).status == ("cancelled" if consumed else "accepted")
        assert calls == ([] if consumed else ["POST"])


async def test_disabled_retention_preserves_leases_and_permanent_receipts(configured, monkeypatch):
    now = datetime.now(UTC)
    async with async_session() as db, db.begin():
        conv = await _seed_conversation(db)
        buyer = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
        link = WhatsAppBuyerLink(
            id=uuid4(),
            conversation_id=conv.id,
            buyer_id=buyer,
            sender_digest=conv.sender_digest,
            auth_subject="integration-buyer",
            authorized_at=now - timedelta(days=1),
            expires_at=now,
            session_ciphertext=encrypt_secret("old session"),
        )
        db.add(link)
        await db.flush()
        challenge = WhatsAppLinkChallenge(
            challenge_hash="a" * 64,
            conversation_id=conv.id,
            issued_at=now - timedelta(minutes=21),
            expires_at=now - timedelta(minutes=11),
        )
        action = WhatsAppAction(
            action_hash="b" * 64,
            conversation_id=conv.id,
            purpose="confirm_checkout",
            conversation_version=1,
            link_version=1,
            link_id=link.id,
            target_id=str(uuid4()),
            result_id=uuid4(),
            expires_at=now,
            context_ciphertext=encrypt_secret("old context"),
        )
        intent = WhatsAppCheckoutIntent(
            id=uuid4(),
            link_id=link.id,
            buyer_id=buyer,
            conversation_id=conv.id,
            cart_version=1,
            quote_revision="1",
            idempotency_key=uuid4(),
            expires_at=now,
            snapshot_ciphertext=encrypt_secret("address"),
        )
        db.add_all([challenge, action, intent])
        await db.flush()
        stale = await _queue(db, conv, expires_at=now)
        claimed = await _queue(
            db,
            conv,
            expires_at=now,
            status="claimed",
            lease_token=uuid4(),
            lease_expires_at=now + timedelta(minutes=1),
        )
        for idx, (days, active) in enumerate([(8, False), (31, False), (31, True)]):
            e = WhatsAppInboundEvent(
                id=uuid4(),
                event_key=str(idx),
                phone_number_id="901",
                event_type="message",
                received_at=now - timedelta(days=days),
                provider_at=now - timedelta(days=days),
                payload_ciphertext=encrypt_secret("old event"),
                lease_token=uuid4() if active else None,
                lease_expires_at=now + timedelta(minutes=1) if active else None,
            )
            db.add(e)
            await db.flush()
            db.add(
                WhatsAppMessage(
                    id=uuid4(),
                    phone_number_id="901",
                    direction="inbound",
                    status="received",
                    event_id=e.id,
                    message_type="text",
                    conversation_id=conv.id,
                    created_at=e.received_at,
                    content_ciphertext=encrypt_secret("old display"),
                )
            )
    monkeypatch.setattr(settings, "whatsapp_enabled", False)
    # Drive one iteration of the actual disabled supervisor without sleeping or
    # constructing any provider. Cancellation must not be swallowed.
    import asyncio

    class SingleCycle:
        CancelledError = asyncio.CancelledError

        @staticmethod
        async def sleep(seconds):
            assert seconds == 5
            raise asyncio.CancelledError

    monkeypatch.setattr(worker, "asyncio", SingleCycle)

    async def forbidden(*args, **kwargs):
        pytest.fail("Disabled channel must not apply business work or dispatch")

    monkeypatch.setattr(worker, "dispatch_service_replies", forbidden)
    monkeypatch.setattr(worker, "process_whatsapp_batch", forbidden)
    with pytest.raises(asyncio.CancelledError):
        await worker.whatsapp_worker_loop()
    async with async_session() as db:
        assert not (await db.get(WhatsAppBuyerLink, link.id)).session_ciphertext
        assert not await db.get(WhatsAppLinkChallenge, challenge.challenge_hash)
        a = await db.get(WhatsAppAction, action.action_hash)
        assert a.context_ciphertext is None and a.result_id == action.result_id
        i = await db.get(WhatsAppCheckoutIntent, intent.id)
        assert i.snapshot_ciphertext is None and i.idempotency_key == intent.idempotency_key
        assert (await _receipt(db, stale)).status == "cancelled"
        held = await db.get(WhatsAppOutbox, claimed.id)
        assert held.lease_token == claimed.lease_token and held.payload_ciphertext
        events = (
            await db.scalars(select(WhatsAppInboundEvent).order_by(WhatsAppInboundEvent.event_key))
        ).all()
        assert (
            len(events) == 2
            and events[0].outcome == "expired"
            and events[0].payload_ciphertext is None
        )
        assert events[1].event_key == "2" and events[1].payload_ciphertext
        msgs = (
            await db.scalars(
                select(WhatsAppMessage)
                .where(WhatsAppMessage.direction == "inbound")
                .order_by(WhatsAppMessage.created_at)
            )
        ).all()
        assert len(msgs) == 3 and sum(m.content_ciphertext is not None for m in msgs) == 1
        assert sum(m.event_id is None for m in msgs) == 1


async def test_retention_skips_locked_context_and_bounds_batch(configured):
    now = datetime.now(UTC)
    async with async_session() as db, db.begin():
        conv = await _seed_conversation(db)
        conv.last_activity_at = now - timedelta(days=31)
        for i in range(28):
            db.add(
                WhatsAppAction(
                    action_hash=f"{i:064x}",
                    conversation_id=conv.id,
                    conversation_version=1,
                    purpose="help",
                    expires_at=now,
                    context_ciphertext=encrypt_secret("tmp"),
                )
            )
    async with async_session() as owner, owner.begin():
        await owner.get(WhatsAppAction, "0" * 64, with_for_update=True)
        await worker._retire_expired_rows()
        remaining = (
            await owner.scalars(
                select(WhatsAppAction.action_hash)
                .where(WhatsAppAction.context_ciphertext.is_not(None))
                .order_by(WhatsAppAction.action_hash)
            )
        ).all()
        assert remaining == [f"{i:064x}" for i in (0, 26, 27)]
        assert not (await owner.get(WhatsAppConversation, conv.id)).sender_ciphertext
    await worker._retire_expired_rows()
    async with async_session() as db, db.begin():
        assert not await db.scalar(
            select(func.count())
            .select_from(WhatsAppAction)
            .where(WhatsAppAction.context_ciphertext.is_not(None))
        )
        await store_inbound_events(
            db, "901", [_event("message", "renewed", "text", value="synthetic")]
        )
    assert await worker.process_whatsapp_batch() == 1
    async with async_session() as db:
        assert (await db.get(WhatsAppConversation, conv.id)).sender_ciphertext


async def test_reconciliation_requires_number_sender_id_and_expires(configured):
    async with async_session() as db, db.begin():
        conv = await _seed_conversation(db)
        own = await _queue(
            db, conv, status="accepted", send_attempt_id=uuid4(), provider_message_id="wamid.known"
        )
        foreign = await _seed_conversation(db, number="999")
        other = await _queue(
            db,
            foreign,
            status="accepted",
            send_attempt_id=uuid4(),
            provider_message_id="wamid.foreign",
        )
        await store_inbound_events(
            db,
            "901",
            [
                _event("status", "known", "read", phone="+94770000002"),
                _event("status", "foreign", "read"),
            ],
        )
    for attempt, delay in enumerate([5, 15, 45, 120, None], start=1):
        assert await worker.process_whatsapp_batch() == 2
        async with async_session() as db, db.begin():
            now = await db.scalar(select(func.clock_timestamp()))
            for e in await db.scalars(select(WhatsAppInboundEvent)):
                assert e.attempts == attempt and e.lease_token is None
                if delay:
                    assert e.outcome == "awaiting_receipt" and e.payload_ciphertext
                    assert delay - 2 <= (e.lease_expires_at - now).total_seconds() <= delay
                    e.lease_expires_at = now
                else:
                    assert e.outcome == "unmatched" and not e.payload_ciphertext and e.processed_at
    async with async_session() as db, db.begin():
        assert (
            (await db.get(WhatsAppOutbox, own.id)).status
            == (await db.get(WhatsAppOutbox, other.id)).status
            == "accepted"
        )
        beyond = _event("status", "missing", "sent")
        await store_inbound_events(db, "901", [beyond])
        await db.execute(
            text(
                "UPDATE whatsapp_inbound_events SET received_at=now()-interval '5 minutes' WHERE processed_at IS NULL"
            )
        )
    assert await worker.process_whatsapp_batch() == 1
    async with async_session() as db:
        done = await db.scalar(
            select(WhatsAppInboundEvent).where(WhatsAppInboundEvent.event_key == beyond.key)
        )
        assert done.outcome == "unmatched" and not done.payload_ciphertext and done.attempts == 1


async def test_signed_callback_reconciles_lost_post_only_by_exact_attempt(configured, api_client):
    async with async_session() as db, db.begin():
        conv = await _seed_conversation(db)
        job = await _queue(db, conv)
    attempts = []

    async def lose_response(request):
        attempts.append(json.loads(request.content)["biz_opaque_callback_data"])
        raise httpx.ReadTimeout("test response unavailable", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(lose_response)) as http:
        assert (
            await dispatch.dispatch_service_replies(
                test_provider=WhatsAppProviderClient(settings, test_client=http)
            )
            == 1
        )
        assert (
            await dispatch.dispatch_service_replies(
                test_provider=WhatsAppProviderClient(settings, test_client=http)
            )
            == 0
        )
    async with async_session() as db:
        row = await _receipt(db, job)
        assert (
            attempts == [str(row.send_attempt_id)]
            and row.status == "unknown"
            and not row.provider_message_id
        )

    async def callback(attempt, sender, state, message_id="wamid.lost"):
        raw = json.dumps(
            {
                "object": "whatsapp_business_account",
                "entry": [
                    {
                        "id": "902",
                        "changes": [
                            {
                                "field": "messages",
                                "value": {
                                    "metadata": {"phone_number_id": "901"},
                                    "statuses": [
                                        {
                                            "id": message_id,
                                            "status": state,
                                            "timestamp": str(int(datetime.now(UTC).timestamp())),
                                            "recipient_id": sender[1:],
                                            "biz_opaque_callback_data": attempt,
                                        }
                                    ],
                                },
                            }
                        ],
                    }
                ],
            }
        ).encode()
        return await api_client.post(
            "/api/v1/webhooks/whatsapp",
            content=raw,
            headers={
                "X-Hub-Signature-256": "sha256=" + hmac.digest(b"fixture", raw, "sha256").hex()
            },
        )

    assert (await callback(attempts[0], "+94770000002", "sent", "wamid.wrong")).status_code == 200
    assert await worker.process_whatsapp_batch() == 1
    async with async_session() as db:
        assert (await _receipt(db, job)).status == "unknown"
    assert (await callback(attempts[0], _PHONE, "delivered")).status_code == 200
    assert await worker.process_whatsapp_batch() == 1
    assert (await callback(str(uuid4()), _PHONE, "read")).status_code == 200
    assert await worker.process_whatsapp_batch() == 1
    async with async_session() as db:
        row = await _receipt(db, job)
        assert (row.status, row.provider_message_id, row.attempts) == ("delivered", "wamid.lost", 1)


async def test_late_success_after_abandoned_attempt_projects_campaign(
    configured, approved_promotion_revision
):
    async with async_session() as db, db.begin():
        now = datetime.now(UTC)
        conv = await _seed_conversation(db)
        job = await _queue(
            db,
            conv,
            purpose="marketing",
            status="sending",
            attempts=1,
            send_attempt_id=uuid4(),
            lease_expires_at=now,
        )
        buyer = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
        operator = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        link = WhatsAppBuyerLink(
            id=uuid4(),
            conversation_id=conv.id,
            buyer_id=buyer,
            auth_subject="integration-buyer",
            sender_digest=conv.sender_digest,
            authorized_at=now,
            expires_at=now + timedelta(days=1),
        )
        campaign = WhatsAppCampaign(
            id=uuid4(),
            revision_id=await approved_promotion_revision(db, created_by=operator),
            revision_hash="a" * 64,
            template_name="fixture",
            template_locale="en",
            operator_id=operator,
            preview_digest="b" * 64,
            status="completed",
        )
        db.add_all([link, campaign])
        await db.flush()
        db.add(
            WhatsAppCampaignRecipient(
                campaign_id=campaign.id,
                buyer_id=buyer,
                link_id=link.id,
                link_version=1,
                outbox_id=job.id,
                status="enqueued",
            )
        )
    await worker._retire_expired_rows()
    async with async_session() as db, db.begin():
        assert (await _receipt(db, job)).status == "unknown"
        assert await db.scalar(select(WhatsAppCampaignRecipient.status)) == "unknown"
        await store_inbound_events(db, "901", [_event("status", "late", "read")])
    assert await worker.process_whatsapp_batch() == 1
    await dispatch._finalize(job.id, uuid4(), SendResult("accepted", message_id="wamid.wrong"))
    await dispatch._finalize(
        job.id, job.send_attempt_id, SendResult("accepted", message_id="wamid.late")
    )
    async with async_session() as db, db.begin():
        assert (await _receipt(db, job)).status == "accepted"
        assert await db.scalar(select(WhatsAppCampaignRecipient.status)) == "accepted"
        await db.execute(
            text("UPDATE whatsapp_inbound_events SET lease_expires_at=clock_timestamp()")
        )
    assert await worker.process_whatsapp_batch() == 1
    async with async_session() as db:
        assert (await _receipt(db, job)).status == "read"
        assert await db.scalar(select(WhatsAppCampaignRecipient.status)) == "read"


async def test_confirmed_throttle_blocks_only_new_sends_for_same_number(configured):
    async with async_session() as db, db.begin():
        conv = await _seed_conversation(db)
        first = await _queue(db, conv, due_at=datetime.now(UTC) - timedelta(seconds=5))
        next_job = await _queue(db, conv)
    statuses = [429, 400]

    def reject(_request):
        code = statuses.pop(0)
        return httpx.Response(code, json={"error": {"code": 1}}, headers={"Retry-After": "60"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(reject)) as http:
        provider = WhatsAppProviderClient(settings, test_client=http)
        assert await dispatch.dispatch_service_replies(test_provider=provider) == 1
        assert await dispatch.dispatch_service_replies(test_provider=provider) == 0
        async with async_session() as db, db.begin():
            row = await _receipt(db, first)
            assert (row.status, row.error_code, row.attempts) == ("failed", "rate_limited", 1)
            now = await db.scalar(select(func.clock_timestamp()))
            assert row.due_at >= now + timedelta(seconds=57)
            assert (await db.get(WhatsAppOutbox, next_job.id)).send_attempt_id is None
            row.due_at = now
            other = await _seed_conversation(db, number="999")
            await _queue(
                db,
                other,
                status="failed",
                send_attempt_id=uuid4(),
                error_code="rate_limited",
                due_at=now + timedelta(hours=1),
            )
        assert await dispatch.dispatch_service_replies(test_provider=provider) == 1
        assert await dispatch.dispatch_service_replies(test_provider=provider) == 0
    assert not statuses
    async with async_session() as db:
        row = await _receipt(db, next_job)
        assert (row.status, row.error_code, row.attempts) == ("failed", "provider_rejected", 1)


async def test_cooldown_probe_uses_partial_index_in_generic_plan(configured):
    async with async_session() as db:
        conversation = await _seed_conversation(db)
        await db.execute(
            text("""
            INSERT INTO whatsapp_outbox(id,conversation_id,phone_number_id,delivery_key,purpose,payload_kind,expires_at,due_at,status,error_code)
            SELECT gen_random_uuid(),:conversation,'901',i::text,'service','text',now()+interval '1 hour',now()+interval '60 seconds',
                   CASE WHEN i<=5 THEN 'failed' ELSE 'accepted' END,CASE WHEN i<=5 THEN 'rate_limited' END
            FROM generate_series(1,10000) i
        """),
            {"conversation": conversation.id},
        )
        await db.execute(text("ANALYZE whatsapp_outbox"))
        await db.execute(text("SET LOCAL plan_cache_mode=force_generic_plan"))
        await db.execute(
            text("""PREPARE wa_cooldown_probe(varchar,timestamptz) AS SELECT EXISTS(
            SELECT id FROM whatsapp_outbox WHERE phone_number_id=$1 AND due_at>$2
            AND status='failed' AND error_code='rate_limited')""")
        )
        try:
            plan = await db.scalar(
                text("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) EXECUTE wa_cooldown_probe('901',now())")
            )
            assert '"Index Name": "ix_wa_outbox_cooldown"' in json.dumps(plan)
        finally:
            await db.execute(text("DEALLOCATE wa_cooldown_probe"))


@pytest.mark.parametrize("revoked", ["session", "assignment", "grant"])
async def test_reviewed_staff_job_does_not_survive_authority_loss(
    configured, api_client, monkeypatch, revoked
):
    from app.platform.auth import jwt_verifier

    original = jwt_verifier.verify_access_token

    async def authenticated(token):
        return {**(await original(token)), "exp": int(datetime.now(UTC).timestamp()) + 60}

    monkeypatch.setattr(jwt_verifier, "verify_access_token", authenticated)
    async with async_session() as db, db.begin():
        conv = await _seed_conversation(db, human=True)
        conv.assignee_id = await db.scalar(text("SELECT id FROM portal_users WHERE role='admin'"))
    path = f"/api/v1/admin/whatsapp/conversations/{conv.id}/reply"
    queued = await api_client.post(
        path,
        headers={"Authorization": "Bearer admin-token"},
        json={
            "text": "synthetic reviewed text",
            "expected_version": 1,
            "operation_id": str(uuid4()),
        },
    )
    assert queued.status_code == 200
    async with async_session() as db, db.begin():
        if revoked == "session":
            await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
        elif revoked == "assignment":
            await db.execute(
                text("UPDATE whatsapp_conversations SET version=version+1,assignee_id=NULL")
            )
        else:
            await db.execute(
                text(
                    "UPDATE portal_users SET status='suspended' WHERE auth_user_id='integration-admin'"
                )
            )
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(
            lambda _: pytest.fail("staff authority loss must suppress provider")
        )
    ) as http:
        assert (
            await dispatch.dispatch_service_replies(
                test_provider=WhatsAppProviderClient(settings, test_client=http)
            )
            == 1
        )
    async with async_session() as db:
        job = (await db.scalars(select(WhatsAppOutbox))).one()
        assert (job.status, job.attempts, job.send_attempt_id, job.payload_ciphertext) == (
            "cancelled",
            0,
            None,
            None,
        )
        assert (await _receipt(db, job)).error_code == "service_window_or_access"


async def test_dispatch_stale_interactive_and_disabled_between_jobs(configured, monkeypatch):
    from app.modules.whatsapp.actions import issue_action
    from app.modules.whatsapp.schemas import ButtonsMessage, ReplyButton

    async with async_session() as db, db.begin():
        conv = await _seed_conversation(db)
        token = await issue_action(db, conv, _PHONE, purpose="help")
        prompt = ButtonsMessage(body="Menu", buttons=(ReplyButton(id=token, title="Help"),))
        stale = await _queue(
            db, conv, payload=prompt, due_at=datetime.now(UTC) - timedelta(seconds=5)
        )
        conv.version += 1
        first = await _queue(db, conv, due_at=datetime.now(UTC) - timedelta(seconds=2))
        second = await _queue(db, conv)
    calls = []

    def disable(request):
        calls.append(request.method)
        monkeypatch.setattr(settings, "whatsapp_enabled", False)
        return httpx.Response(200, json={"messages": [{"id": "wamid.once"}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(disable)) as http:
        assert (
            await dispatch.dispatch_service_replies(
                test_provider=WhatsAppProviderClient(settings, test_client=http)
            )
            == 2
        )
    async with async_session() as db:
        assert (await _receipt(db, stale)).status == "cancelled"
        assert (await _receipt(db, first)).status == "accepted"
        assert (await db.get(WhatsAppOutbox, second.id)).send_attempt_id is None
        assert not await db.scalar(
            select(func.count())
            .select_from(WhatsAppMessage)
            .where(WhatsAppMessage.content_ciphertext.is_not(None))
        )
    assert calls == ["POST"]
