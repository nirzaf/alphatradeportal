"""PostgreSQL checks for additive WhatsApp storage and retained receipts."""

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from app.modules.whatsapp.authority import sender_digest
from app.platform.database.database import engine
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

pytestmark = pytest.mark.integration


@pytest.mark.asyncio
async def test_whatsapp_storage_enforces_event_and_delivery_identity():
    async with engine.connect() as db:
        transaction = await db.begin()
        try:
            conversation = uuid4()
            await db.execute(
                text(
                    "INSERT INTO whatsapp_conversations (id, phone_number_id, sender_digest) "
                    "VALUES (:id, '901', :digest)"
                ),
                {"id": conversation, "digest": "b" * 64},
            )
            event = text(
                "INSERT INTO whatsapp_inbound_events "
                "(id, phone_number_id, event_key, conversation_id, event_type, provider_at) "
                "VALUES (:id, '901', :key, :conversation, 'message', :observed)"
            )
            args = {
                "id": uuid4(),
                "key": "a" * 64,
                "conversation": conversation,
                "observed": datetime.now(UTC),
            }
            await db.execute(event, args)
            with pytest.raises(IntegrityError):
                async with db.begin_nested():
                    await db.execute(event, {**args, "id": uuid4()})
            count = await db.scalar(
                text("SELECT count(*) FROM whatsapp_inbound_events WHERE id = :id"),
                {"id": args["id"]},
            )
            assert count == 1
            with pytest.raises(IntegrityError):
                async with db.begin_nested():
                    await db.execute(
                        text(
                            "INSERT INTO whatsapp_outbox "
                            "(id, delivery_key, phone_number_id, conversation_id, purpose, "
                            "payload_kind, expires_at, status) VALUES "
                            "(:id, :key, '901', :conversation, 'service', 'text', now(), 'sent')"
                        ),
                        {"id": uuid4(), "key": "d" * 64, "conversation": conversation},
                    )
        finally:
            await transaction.rollback()


@pytest.mark.asyncio
async def test_signed_webhook_commits_before_ack_and_deduplicates(api_client, monkeypatch):
    import asyncio
    import hashlib
    import hmac
    import json

    from app.modules.whatsapp import authority, webhook_router, worker
    from app.platform.settings.config import settings
    from pydantic import SecretStr

    phone_id = "901"
    signing_secret = "test-wa-signing-secret"
    active = settings.model_copy(
        update={
            "whatsapp_enabled": True,
            "whatsapp_phone_number_id": phone_id,
            "whatsapp_waba_id": "902",
            "whatsapp_pilot_recipients": SecretStr("+94770000001"),
            "whatsapp_webhook_verify_token": SecretStr("test-wa-verify"),
            "whatsapp_app_secret": SecretStr(signing_secret),
            "whatsapp_access_token": SecretStr("test-wa-token"),
            "runtime_settings_encryption_key": "test-wa-encryption-key",
        }
    )
    monkeypatch.setattr(authority, "settings", active)
    monkeypatch.setattr(webhook_router, "settings", active)
    monkeypatch.setattr(worker, "settings", active)
    monkeypatch.setattr(settings, "runtime_settings_encryption_key", "test-wa-encryption-key")
    path = "/api/v1/webhooks/whatsapp"
    verify = await api_client.get(
        path,
        params={
            "hub.mode": "subscribe",
            "hub.verify_token": "test-wa-verify",
            "hub.challenge": "abc",
        },
    )
    assert verify.status_code == 200 and verify.text == "abc"
    assert (await api_client.post(path, content=b"not json")).status_code == 403

    payload = {
        "object": "whatsapp_business_account",
        "entry": [
            {
                "id": "902",
                "changes": [
                    {
                        "field": "messages",
                        "value": {
                            "metadata": {"phone_number_id": phone_id},
                            "messages": [
                                {
                                    "id": "wamid.signed-event",
                                    "timestamp": str(int(datetime.now(UTC).timestamp())),
                                    "from": "94770000001",
                                    "type": "text",
                                    "text": {"body": "sentinel private message"},
                                }
                            ],
                        },
                    }
                ],
            }
        ],
    }
    raw = json.dumps(payload).encode()
    signature = "sha256=" + hmac.new(signing_secret.encode(), raw, hashlib.sha256).hexdigest()
    headers = {"X-Hub-Signature-256": signature}
    assert (await api_client.post(path, content=raw + b" ", headers=headers)).status_code == 403
    results = await asyncio.gather(
        api_client.post(path, content=raw, headers=headers),
        api_client.post(path, content=raw, headers=headers),
    )
    assert all(response.status_code == 200 for response in results)
    async with engine.connect() as db:
        stored = (
            (
                await db.execute(
                    text(
                        "SELECT payload_ciphertext FROM whatsapp_inbound_events WHERE phone_number_id = '901'"
                    )
                )
            )
            .scalars()
            .all()
        )
    assert len(stored) == 1
    assert stored[0].startswith("v1:")
    assert "sentinel private message" not in stored[0]
    claimed = await asyncio.gather(worker.process_whatsapp_batch(), worker.process_whatsapp_batch())
    assert sum(claimed) == 1
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM whatsapp_messages WHERE direction='inbound'")
            )
            == 1
        )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM whatsapp_outbox WHERE purpose='public_menu'")
            )
            == 1
        )
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM whatsapp_inbound_events WHERE processed_at IS NOT NULL AND payload_ciphertext IS NULL"
                )
            )
            == 1
        )


@pytest.mark.asyncio
async def test_abandoned_sending_attempt_becomes_unknown_without_resend():
    from app.modules.whatsapp.worker import _retire_expired_rows

    conversation = uuid4()
    attempt = uuid4()
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO whatsapp_conversations (id, phone_number_id, sender_digest) "
                "VALUES (:conversation, '901', :digest)"
            ),
            {"conversation": conversation, "digest": "c" * 64},
        )
        await db.execute(
            text(
                "INSERT INTO whatsapp_outbox "
                "(id, delivery_key, phone_number_id, conversation_id, purpose, payload_kind, "
                "expires_at, status, attempts, send_attempt_id, lease_token, lease_expires_at) "
                "VALUES (:id, :key, '901', :conversation, 'service', 'text', "
                "now() + interval '1 hour', 'sending', 1, :attempt, :lease, "
                "now() - interval '1 minute')"
            ),
            {
                "id": uuid4(),
                "key": "f" * 64,
                "conversation": conversation,
                "attempt": attempt,
                "lease": uuid4(),
            },
        )
    await _retire_expired_rows()
    await _retire_expired_rows()
    async with engine.connect() as db:
        row = (
            await db.execute(
                text(
                    "SELECT status, attempts, send_attempt_id, lease_token, error_code "
                    "FROM whatsapp_outbox WHERE send_attempt_id = :attempt"
                ),
                {"attempt": attempt},
            )
        ).one()
    assert tuple(row) == ("unknown", 1, attempt, None, "dispatch_unconfirmed")


@pytest.mark.asyncio
async def test_service_dispatch_commits_attempt_and_never_replays_timeout(monkeypatch):
    import asyncio

    import httpx
    from app.modules.whatsapp import dispatch
    from app.modules.whatsapp.provider import WhatsAppProviderClient
    from app.modules.whatsapp.schemas import TextMessage
    from app.platform.settings.config import settings
    from app.platform.settings.secrets import encrypt_secret
    from pydantic import SecretStr

    active = settings.model_copy(
        update={
            "environment": "test",
            "whatsapp_enabled": True,
            "whatsapp_waba_id": "902",
            "whatsapp_phone_number_id": "901",
            "whatsapp_access_token": SecretStr("fixture"),
            "whatsapp_app_secret": SecretStr("fixture"),
            "whatsapp_webhook_verify_token": SecretStr("fixture"),
            "whatsapp_pilot_recipients": SecretStr("+94770000001"),
            "runtime_settings_encryption_key": "fixture",
        }
    )
    monkeypatch.setattr(dispatch, "settings", active)
    monkeypatch.setattr(settings, "runtime_settings_encryption_key", "fixture")
    conversation, outbox = uuid4(), uuid4()
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO whatsapp_conversations "
                "(id, phone_number_id, sender_digest, sender_ciphertext, last_inbound_at) "
                "VALUES (:id, '901', :digest, :sender, now())"
            ),
            {
                "id": conversation,
                "digest": sender_digest("+94770000001", config=active),
                "sender": encrypt_secret("+94770000001"),
            },
        )
        await db.execute(
            text(
                "INSERT INTO whatsapp_outbox "
                "(id, delivery_key, phone_number_id, conversation_id, purpose, payload_kind, "
                "expires_at, payload_ciphertext) VALUES "
                "(:id, :key, '901', :conversation, 'service', 'text', "
                "now() + interval '1 hour', :body)"
            ),
            {
                "id": outbox,
                "key": "f" * 64,
                "conversation": conversation,
                "body": encrypt_secret(TextMessage(body="Hello").model_dump_json()),
            },
        )
    attempts = []

    async def fail(request):
        async with engine.connect() as db:
            receipt = (
                await db.execute(
                    text("SELECT status, send_attempt_id FROM whatsapp_outbox WHERE id = :id"),
                    {"id": outbox},
                )
            ).one()
        assert receipt.status == "sending"
        assert receipt.send_attempt_id is not None
        attempts.append(receipt.send_attempt_id)
        raise httpx.ReadTimeout("synthetic lost receipt", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(fail)) as http:
        provider = WhatsAppProviderClient(active, test_client=http)
        first = await asyncio.gather(
            dispatch.dispatch_service_replies(test_provider=provider),
            dispatch.dispatch_service_replies(test_provider=provider),
        )
        assert sum(first) == 1
        assert await dispatch.dispatch_service_replies(test_provider=provider) == 0
    async with engine.connect() as db:
        final = (
            await db.execute(
                text(
                    "SELECT status, attempts, send_attempt_id FROM whatsapp_outbox WHERE id = :id"
                ),
                {"id": outbox},
            )
        ).one()
    assert tuple(final) == ("unknown", 1, attempts[0])
    assert len(attempts) == 1


@pytest.mark.asyncio
async def test_buyer_link_requires_verified_matching_phone_and_live_session(
    api_client, monkeypatch
):
    import hashlib
    import time

    from app.modules.whatsapp import authority, buyer_router
    from app.platform.settings.config import settings
    from app.platform.settings.secrets import encrypt_secret
    from pydantic import SecretStr

    active = settings.model_copy(
        update={
            "whatsapp_enabled": True,
            "whatsapp_waba_id": "902",
            "whatsapp_phone_number_id": "901",
            "whatsapp_access_token": SecretStr("fixture"),
            "whatsapp_app_secret": SecretStr("fixture"),
            "whatsapp_webhook_verify_token": SecretStr("fixture"),
            "whatsapp_pilot_recipients": SecretStr("+94770000001,+94770000002"),
            "runtime_settings_encryption_key": "fixture",
        }
    )
    monkeypatch.setattr(authority, "settings", active)
    monkeypatch.setattr(buyer_router, "settings", active)
    monkeypatch.setattr(settings, "runtime_settings_encryption_key", "fixture")
    from app.platform.auth import jwt_verifier

    original = jwt_verifier.verify_access_token

    async def verify(token):
        if token != "wa-buyer-token":
            return await original(token)
        return {
            "sub": "integration-buyer",
            "session_id": "wa-session",
            "exp": int(time.time()) + 600,
        }

    monkeypatch.setattr(jwt_verifier, "verify_access_token", verify)
    phone = "+94770000001"
    secret = "A" * 43
    digest = hashlib.sha256(secret.encode()).hexdigest()
    conversation = uuid4()
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users (id,name,email,email_verified,phone_number,phone_number_verified) "
                "VALUES ('integration-buyer','Buyer','buyer@example.com',true,'+94770000002',true)"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions (id,user_id,token,expires_at,updated_at) "
                "VALUES ('wa-session','integration-buyer','synthetic-wa',now()+interval '1 hour',now())"
            )
        )
        await db.execute(
            text(
                "INSERT INTO whatsapp_conversations "
                "(id, phone_number_id, sender_digest, sender_ciphertext) VALUES (:id,'901',:digest,:secret)"
            ),
            {
                "id": conversation,
                "digest": authority.sender_digest(phone, config=active),
                "secret": encrypt_secret(phone),
            },
        )
        await db.execute(
            text(
                "INSERT INTO whatsapp_link_challenges (challenge_hash,conversation_id,expires_at) "
                "VALUES (:digest,:conversation,now()+interval '9 minutes')"
            ),
            {"digest": digest, "conversation": conversation},
        )
    path = "/api/v1/buyer/whatsapp/link"
    body = {"challenge": secret}
    headers = {"Authorization": "Bearer wa-buyer-token"}
    assert (await api_client.post(path + "/inspect", json=body, headers=headers)).status_code == 404
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE auth_users SET phone_number='+94770000001' WHERE id='integration-buyer'")
        )
    inspected = await api_client.post(path + "/inspect", json=body, headers=headers)
    assert inspected.status_code == 200 and not inspected.json()["linked"]
    confirmed = await api_client.post(path + "/confirm", json=body, headers=headers)
    assert confirmed.status_code == 200 and confirmed.json()["linked"], confirmed.text
    assert (await api_client.post(path + "/confirm", json=body, headers=headers)).status_code == 404
    preferences = "/api/v1/buyer/whatsapp/preferences"
    initial = await api_client.get(preferences, headers=headers)
    assert initial.json() == {"order_updates": False, "marketing": False, "version": 0}
    choice = {"order_updates": True, "marketing": False, "expected_version": 0}
    opted_in = await api_client.patch(preferences, json=choice, headers=headers)
    assert opted_in.json() == {"order_updates": True, "marketing": False, "version": 1}
    stale = await api_client.patch(preferences, json=choice, headers=headers)
    assert stale.status_code == 409
    opted_out = await api_client.patch(
        preferences,
        json={"order_updates": False, "marketing": False, "expected_version": 1},
        headers=headers,
    )
    assert opted_out.json() == {"order_updates": False, "marketing": False, "version": 2}
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='wa-session'"))
    assert (await api_client.get(path, headers=headers)).status_code == 401
    from app.modules.whatsapp.models import WhatsAppConversation
    from app.platform.database.database import async_session
    from fastapi import HTTPException

    async with async_session() as db:
        row = await db.get(WhatsAppConversation, conversation)
        assert row is not None
        with pytest.raises(HTTPException, match="WHATSAPP_LINK_UNAVAILABLE"):
            await authority.linked_buyer_authority(db, row, phone, lock=False)


@pytest.mark.asyncio
@pytest.mark.parametrize("signed_chat", [False, True])
async def test_channel_confirm_has_one_canonical_order_and_reservation(
    initialized_inventory_ledger, api_client, monkeypatch, signed_chat
):
    import asyncio
    import hashlib
    import hmac
    import json
    from datetime import timedelta

    from app.modules.whatsapp import (
        authority,
        checkout,
        dispatch,
        order_updates,
        webhook_router,
        worker,
    )
    from app.modules.whatsapp.models import WhatsAppConversation
    from app.platform.database.database import async_session
    from app.platform.settings.config import settings
    from app.platform.settings.secrets import decrypt_secret, encrypt_secret
    from pydantic import SecretStr

    phone = "+94770000001"
    active = settings.model_copy(
        update={
            "whatsapp_enabled": True,
            "whatsapp_waba_id": "902",
            "whatsapp_phone_number_id": "901",
            "whatsapp_access_token": SecretStr("fixture"),
            "whatsapp_app_secret": SecretStr("fixture"),
            "whatsapp_webhook_verify_token": SecretStr("fixture"),
            "whatsapp_pilot_recipients": SecretStr(phone),
            "runtime_settings_encryption_key": "fixture",
        }
    )
    monkeypatch.setattr(authority, "settings", active)
    monkeypatch.setattr(worker, "settings", active)
    monkeypatch.setattr(webhook_router, "settings", active)
    monkeypatch.setattr(order_updates, "settings", active)
    monkeypatch.setattr(dispatch, "settings", active)
    monkeypatch.setattr(settings, "runtime_settings_encryption_key", "fixture")
    conversation, link = uuid4(), uuid4()
    digest = authority.sender_digest(phone, config=active)
    async with engine.begin() as db:
        buyer = await db.scalar(
            text(
                "UPDATE portal_users SET street_address='Fixture Street',city='Colombo' "
                "WHERE auth_user_id='integration-buyer' RETURNING id"
            )
        )
        product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
        await db.execute(
            text(
                "INSERT INTO auth_users (id,name,email,email_verified,phone_number,phone_number_verified) "
                "VALUES ('integration-buyer','Buyer','buyer@example.com',true,:phone,true)"
            ),
            {"phone": phone},
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions (id,user_id,token,expires_at,updated_at) "
                "VALUES ('wa-order-session','integration-buyer','synthetic-wa-order',now()+interval '1 hour',now())"
            )
        )
        await db.execute(
            text(
                "INSERT INTO whatsapp_conversations (id,phone_number_id,sender_digest,sender_ciphertext) "
                "VALUES (:id,'901',:digest,:sender)"
            ),
            {"id": conversation, "digest": digest, "sender": encrypt_secret(phone)},
        )
        await db.execute(
            text(
                "INSERT INTO whatsapp_buyer_links (id,conversation_id,buyer_id,auth_subject,sender_digest,"
                "session_ciphertext,authorized_at,expires_at) VALUES "
                "(:id,:conversation,:buyer,'integration-buyer',:digest,:session,now(),now()+interval '1 hour')"
            ),
            {
                "id": link,
                "conversation": conversation,
                "buyer": buyer,
                "digest": digest,
                "session": encrypt_secret("wa-order-session"),
            },
        )
        await db.execute(
            text(
                "INSERT INTO buyer_draft_carts (buyer_id,items_json,version) VALUES "
                "(:buyer,json_build_array(json_build_object('product_id',CAST(:product AS bigint),'quantity',2)),1)"
            ),
            {"buyer": buyer, "product": product},
        )

    async with async_session() as db, db.begin():
        ctx = await db.get(WhatsAppConversation, conversation)
        assert ctx is not None
        intent, quote = await checkout.prepare_checkout(db, ctx, phone)
        intent_id = intent.id
        assert str(quote.total) == "200.00"
        assert await db.scalar(text("SELECT count(*) FROM orders")) == 0

    if not signed_chat:
        # The checkout transaction must observe a committed website edit after
        # waiting for the same Buyer row that serializes DraftCart writes.
        from app.modules.buyers.public import DraftCartMutation, write_draft_cart
        from fastapi import HTTPException

        async def attempt_after_wait(waiter_pid):
            async with async_session.begin() as db:
                waiter_pid.set_result(await db.scalar(text("SELECT pg_backend_pid()")))
                ctx = await db.get(WhatsAppConversation, conversation)
                return await checkout.confirm_checkout(db, ctx, phone, intent_id)

        async def wait_for_blocker(holder, task, waiter_pid):
            pid = await waiter_pid
            async with asyncio.timeout(5):
                while not await holder.scalar(
                    text("SELECT pg_backend_pid()=ANY(pg_blocking_pids(:pid))"), {"pid": pid}
                ):
                    assert not task.done()
                    await asyncio.sleep(0.01)

        async with async_session.begin() as holder:
            await write_draft_cart(
                holder,
                buyer,
                DraftCartMutation.model_validate(
                    {"expectedVersion": 1, "items": [{"productId": product, "quantity": 3}]}
                ),
            )
            waiter_pid = asyncio.get_running_loop().create_future()
            task = asyncio.create_task(attempt_after_wait(waiter_pid))
            await wait_for_blocker(holder, task, waiter_pid)
        with pytest.raises(HTTPException, match="WHATSAPP_CART_REVIEW_REQUIRED"):
            await task
        async with async_session.begin() as db:
            assert await db.scalar(text("SELECT count(*) FROM orders")) == 0
            await write_draft_cart(
                db,
                buyer,
                DraftCartMutation.model_validate(
                    {"expectedVersion": 2, "items": [{"productId": product, "quantity": 2}]}
                ),
            )
            ctx = await db.get(WhatsAppConversation, conversation)
            current, _ = await checkout.prepare_checkout(db, ctx, phone)
            intent_id = current.id
        async with async_session.begin() as holder:
            await holder.execute(
                text("UPDATE portal_users SET street_address='New Street' WHERE id=:buyer"),
                {"buyer": buyer},
            )
            waiter_pid = asyncio.get_running_loop().create_future()
            task = asyncio.create_task(attempt_after_wait(waiter_pid))
            await wait_for_blocker(holder, task, waiter_pid)
        with pytest.raises(HTTPException, match="WHATSAPP_CHECKOUT_STALE"):
            await task
        async with async_session.begin() as db:
            assert (
                await db.scalar(
                    text("SELECT count(*) FROM inventory_commands WHERE kind='reserve'")
                )
                == 0
            )
            assert await db.scalar(text("SELECT count(*) FROM order_status_history")) == 0
            ctx = await db.get(WhatsAppConversation, conversation)
            # Old unconfirmed bodies are not promoted to versioned review evidence.
            await db.execute(
                text("UPDATE whatsapp_checkout_intents SET snapshot_ciphertext=:old WHERE id=:id"),
                {"id": intent_id, "old": encrypt_secret('{"items":[]}')},
            )
            with pytest.raises(HTTPException, match="WHATSAPP_CHECKOUT_STALE"):
                await checkout.confirm_checkout(db, ctx, phone, intent_id)
            details = checkout.CheckoutDetails(
                delivery_address="Warehouse A",
                billing_address="Office B",
                po_reference="PO 123",
                payment_terms="As agreed",
                notes="Call on arrival",
            )
            current, _ = await checkout.prepare_checkout(db, ctx, phone, details=details)
            intent_id = current.id
            reviewed = checkout.reviewed_order(current)
            assert (
                reviewed.delivery_address == "Warehouse A"
                and reviewed.billing_address == "Office B"
            )
            assert current.snapshot_ciphertext and "Warehouse A" not in current.snapshot_ciphertext
        async with engine.begin() as db:
            await db.execute(
                text("UPDATE portal_users SET street_address='Newer Street' WHERE id=:buyer"),
                {"buyer": buyer},
            )

    async def confirm():
        async with async_session() as db, db.begin():
            ctx = await db.get(WhatsAppConversation, conversation)
            assert ctx is not None
            order = await checkout.confirm_checkout(db, ctx, phone, intent_id)
            return order.id, order.status

    if signed_chat:

        async def deliver(message, provider_at):
            payload = {
                "object": "whatsapp_business_account",
                "entry": [
                    {
                        "id": "902",
                        "changes": [
                            {
                                "field": "messages",
                                "value": {
                                    "metadata": {"phone_number_id": "901"},
                                    "messages": [
                                        {
                                            **message,
                                            "timestamp": str(int(provider_at.timestamp())),
                                            "from": phone[1:],
                                        }
                                    ],
                                },
                            }
                        ],
                    }
                ],
            }
            raw = json.dumps(payload).encode()
            signature = hmac.new(b"fixture", raw, hashlib.sha256).hexdigest()
            return await api_client.post(
                "/api/v1/webhooks/whatsapp",
                content=raw,
                headers={"X-Hub-Signature-256": "sha256=" + signature},
            )

        provider_at = datetime.now(UTC) - timedelta(seconds=3)
        response = await deliver(
            {"id": "wamid.browse", "type": "text", "text": {"body": "Browse"}}, provider_at
        )
        assert response.status_code == 200
        assert await worker.process_whatsapp_batch() == 1
        async with engine.connect() as db:
            encrypted = await db.scalar(
                text("SELECT payload_ciphertext FROM whatsapp_outbox WHERE payload_kind='list'")
            )
            options = json.loads(decrypt_secret(encrypted) or "{}")
            product_option = next(row for row in options["rows"] if "Tea" in row["title"])
        action = {"type": "list_reply", "list_reply": {"id": product_option["id"]}}
        for inbound in (
            {"id": "wamid.product", "type": "interactive", "interactive": action},
            {"id": "wamid.quantity", "type": "text", "text": {"body": "2"}},
        ):
            response = await deliver(inbound, provider_at)
            assert response.status_code == 200
            assert await worker.process_whatsapp_batch() == 1
        async with engine.connect() as db:
            assert (
                await db.scalar(
                    text("SELECT version FROM buyer_draft_carts WHERE buyer_id=:buyer"),
                    {"buyer": buyer},
                )
                == 2
            )
        response = await deliver(
            {"id": "wamid.checkout", "type": "text", "text": {"body": "Checkout"}},
            provider_at,
        )
        assert response.status_code == 200
        assert await worker.process_whatsapp_batch() == 1
        async with engine.connect() as db:
            assert await db.scalar(text("SELECT count(*) FROM orders")) == 0
            encrypted = await db.scalar(
                text("SELECT payload_ciphertext FROM whatsapp_outbox WHERE payload_kind='buttons'")
            )
            review = json.loads(decrypt_secret(encrypted) or "{}")
            assert "Fixture Street" in review["body"] and "LKR 200.00" in review["body"]
        action = {"type": "button_reply", "button_reply": {"id": review["buttons"][0]["id"]}}
        results = await asyncio.gather(
            *(
                deliver(
                    {"id": message_id, "type": "interactive", "interactive": action},
                    provider_at + timedelta(seconds=1),
                )
                for message_id in ("wamid.confirm1", "wamid.confirm1", "wamid.confirm2")
            )
        )
        assert all(result.status_code == 200 for result in results)
        assert await worker.process_whatsapp_batch() == 2
        async with engine.connect() as db:
            assert (
                await db.scalar(
                    text("SELECT count(*) FROM whatsapp_outbox WHERE purpose='checkout_receipt'")
                )
                == 1
            )
    else:
        one, two = await asyncio.gather(confirm(), confirm())
        assert one == two and one[1] == "submitted"
        async with engine.begin() as db:
            record = (
                await db.execute(
                    text(
                        "SELECT delivery_address,billing_address,po_reference,payment_terms,notes FROM orders WHERE id=:id"
                    ),
                    {"id": one[0]},
                )
            ).one()
            assert tuple(record) == (
                "Warehouse A",
                "Office B",
                "PO 123",
                "As agreed",
                "Call on arrival",
            )
            await db.execute(
                text("DELETE FROM idempotency_keys WHERE buyer_id=:buyer"), {"buyer": buyer}
            )
            await db.execute(
                text("UPDATE whatsapp_checkout_intents SET expires_at=now() WHERE id=:id"),
                {"id": intent_id},
            )
            assert (
                await db.scalar(
                    text("SELECT snapshot_ciphertext FROM whatsapp_checkout_intents WHERE id=:id"),
                    {"id": intent_id},
                )
                is None
            )
        await worker._retire_expired_rows()
        assert await confirm() == one
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM orders")) == 1
        assert await db.scalar(text("SELECT count(*) FROM whatsapp_order_attributions")) == 1
        assert (
            await db.scalar(text("SELECT count(*) FROM inventory_commands WHERE kind='reserve'"))
            == 1
        )
        assert await db.scalar(text("SELECT reserved_stock FROM products WHERE sku='INT-TEA'")) == 2

    from app.modules.orders.public import read_channel_order_tracking
    from app.modules.whatsapp.messages import tracking_text
    from fastapi import HTTPException

    async with async_session() as db, db.begin():
        ctx = await db.get(WhatsAppConversation, conversation)
        assert ctx is not None
        grant = await authority.linked_buyer_authority(db, ctx, phone, lock=False)
        rows = await read_channel_order_tracking(db, grant)
        assert len(rows) == 1 and rows[0][1] == "submitted"
        assert await read_channel_order_tracking(db, grant, rows[0][0]) == rows
        assert "ஒப்புதலுக்குச் சமர்ப்பிக்கப்பட்டது" in tracking_text("ta", rows, "https://buyer.test")
        with pytest.raises(HTTPException) as missing:
            await read_channel_order_tracking(db, grant, "AT-0000000000")
        assert missing.value.status_code == 404

    async with engine.begin() as db:
        if signed_chat:
            await db.execute(
                text(
                    "INSERT INTO whatsapp_consents (buyer_id,sender_digest,purpose,granted_at,source,policy_version,version) "
                    "SELECT buyer_id,sender_digest,'order_updates',now(),'fixture','1',1 FROM whatsapp_buyer_links"
                )
            )
            await db.execute(text("UPDATE orders SET status='approved'"))
            await db.execute(
                text(
                    "INSERT INTO order_status_history (order_id,from_status,to_status) SELECT id,'submitted','approved' FROM orders"
                )
            )
    if signed_chat:
        from app.modules.orders.public import Order, OrderStatusHistory
        from sqlalchemy import select

        async with async_session() as db, db.begin():
            order = (await db.scalars(select(Order))).one()
            history = (
                await db.scalars(
                    select(OrderStatusHistory).where(OrderStatusHistory.to_status == "approved")
                )
            ).one()
            await order_updates.enqueue_order_update(db, order=order, history=history)
            await order_updates.enqueue_order_update(db, order=order, history=history)
        async with engine.begin() as db:
            assert (
                await db.scalar(
                    text("SELECT count(*) FROM whatsapp_outbox WHERE purpose='order_updates'")
                )
                == 1
            )
            await db.execute(text("UPDATE whatsapp_consents SET revoked_at=now()"))
            await db.execute(
                text(
                    "UPDATE whatsapp_outbox SET status='cancelled' WHERE purpose IN ('service','checkout_receipt')"
                )
            )
        import httpx
        from app.modules.whatsapp.provider import WhatsAppProviderClient

        def must_not_send(_request):
            pytest.fail("withdrawn order update reached provider")

        async with httpx.AsyncClient(transport=httpx.MockTransport(must_not_send)) as client:
            provider = WhatsAppProviderClient(
                active.model_copy(update={"environment": "test"}), test_client=client
            )
            monkeypatch.setattr(dispatch, "settings", provider.settings)
            assert await dispatch.dispatch_service_replies(test_provider=provider) == 1
        async with engine.connect() as db:
            assert (
                await db.scalar(
                    text("SELECT status FROM whatsapp_outbox WHERE purpose='order_updates'")
                )
                == "cancelled"
            )
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='wa-order-session'"))
    async with async_session() as db:
        ctx = await db.get(WhatsAppConversation, conversation)
        assert ctx is not None
        with pytest.raises(HTTPException):
            await authority.linked_buyer_authority(db, ctx, phone, lock=False)


@pytest.mark.asyncio
async def test_admin_diagnostics_disabled_denies_buyer_and_avoids_provider(api_client, monkeypatch):
    import time

    from app.modules.whatsapp import admin_router
    from app.platform.auth import jwt_verifier
    from app.platform.settings.config import settings

    monkeypatch.setattr(
        admin_router, "settings", settings.model_copy(update={"whatsapp_enabled": False})
    )
    original = jwt_verifier.verify_access_token

    async def verify(token):
        return {**(await original(token)), "exp": int(time.time()) + 600}

    async def forbidden_provider(*args, **kwargs):
        pytest.fail("disabled or unauthorized diagnostics must not access the provider")

    monkeypatch.setattr(jwt_verifier, "verify_access_token", verify)
    monkeypatch.setattr(admin_router.WhatsAppProviderClient, "account_metadata", forbidden_provider)
    connection = "/api/v1/admin/whatsapp/connection"
    admin_headers = {"Authorization": "Bearer admin-token"}
    buyer_headers = {"Authorization": "Bearer buyer-token"}
    read = await api_client.get(connection, headers=admin_headers)
    assert read.status_code == 200 and read.json()["status"] == "disabled"
    assert read.headers["Cache-Control"] == "no-store"
    check = await api_client.post(connection + "/check", headers=admin_headers)
    assert check.status_code == 200 and check.json()["checked_at"] is None
    templates = await api_client.get("/api/v1/admin/whatsapp/templates", headers=admin_headers)
    assert templates.status_code == 200 and templates.json()["items"] == []
    assert (await api_client.get(connection, headers=buyer_headers)).status_code == 403
    analytics = "/api/v1/admin/whatsapp/analytics"
    assert (await api_client.get(analytics, headers=buyer_headers)).status_code == 403
    assert (await api_client.get(analytics + "?days=91", headers=admin_headers)).status_code == 422
    report = await api_client.get(analytics, headers=admin_headers)
    assert report.status_code == 200
    assert report.json()["order_statuses"] == [] and report.json()["buyers"] == 0


@pytest.mark.asyncio
async def test_inbox_keyset_ties_filters_principal_and_message_scope(api_client, monkeypatch):
    import time

    from app.modules.whatsapp import admin_router
    from app.platform.auth import jwt_verifier
    from app.platform.settings.config import settings

    monkeypatch.setattr(settings, "runtime_settings_encryption_key", "private-fixture-key")
    monkeypatch.setattr(
        admin_router, "settings", settings.model_copy(update={"whatsapp_phone_number_id": "901"})
    )
    original = jwt_verifier.verify_access_token

    async def verify(token):
        return {**(await original(token)), "exp": int(time.time()) + 600}

    monkeypatch.setattr(jwt_verifier, "verify_access_token", verify)
    ids = sorted(uuid4() for _ in range(5))
    stamps = sorted(uuid4() for _ in range(3))
    async with engine.begin() as db:
        for i, thread in enumerate(ids):
            await db.execute(
                text(
                    "INSERT INTO whatsapp_conversations (id, phone_number_id,sender_digest,human_mode,last_activity_at) VALUES (:id,:phone,:digest,:human,now())"
                ),
                {
                    "id": thread,
                    "phone": "902" if i == 4 else "901",
                    "digest": uuid4().hex,
                    "human": i != 3,
                },
            )
        for stamp in stamps:
            await db.execute(
                text(
                    "INSERT INTO whatsapp_messages(id,conversation_id,phone_number_id,direction,message_type,status,created_at) VALUES (:id,:conversation,'901','inbound','action','received',now())"
                ),
                {"id": stamp, "conversation": ids[2]},
            )
    path = "/api/v1/admin/whatsapp/conversations"
    headers = {"Authorization": "Bearer admin-token"}
    params = {"paged": "true", "limit": 2, "assignment": "unassigned", "human_mode": "true"}

    async def page(route, query):
        return await api_client.get(route, params=query, headers=headers)

    result = await page(path, params)
    assert result.status_code == 200 and result.headers["cache-control"] == "no-store"
    first = result.json()
    assert [r["id"] for r in first["items"]] == [str(ids[2]), str(ids[1])]
    more = {**params, "cursor": first["next_cursor"]}
    second = (await page(path, more)).json()
    assert [r["id"] for r in second["items"]] == [str(ids[0])] and second["next_cursor"] is None
    for change in (
        {"human_mode": "false"},
        {"assignment": "mine"},
        {"limit": 1},
        {"cursor": "invalid"},
        {"paged": "false"},
    ):
        assert (await page(path, {**more, **change})).status_code == 422
    assert (
        await api_client.get(path, params=more, headers={"Authorization": "Bearer buyer-token"})
    ).status_code == 403
    assert len((await page(path, {})).json()) == 4
    assert (await page(path, {"limit": 26})).status_code == 422
    messages = f"{path}/{ids[2]}/messages"
    options = {"paged": "true", "limit": 2}
    m = (await page(messages, options)).json()
    assert [r["id"] for r in m["items"]] == [str(stamps[2]), str(stamps[1])]
    assert all(r["content"] is None for r in m["items"])
    options["cursor"] = m["next_cursor"]
    assert (await page(messages, options)).json()["items"][0]["id"] == str(stamps[0])
    assert (await page(f"{path}/{ids[0]}/messages", options)).status_code == 422
    assert (await page(f"{path}/{ids[4]}/messages", {})).status_code == 404


@pytest.mark.asyncio
@pytest.mark.parametrize("initially_human", [False, True])
async def test_staff_takeover_cancels_pending_bot_action_and_requires_version(
    api_client, monkeypatch, initially_human
):
    import time

    from app.modules.whatsapp import admin_router, dispatch
    from app.platform.auth import jwt_verifier
    from app.platform.settings.config import settings
    from app.platform.settings.secrets import encrypt_secret
    from pydantic import SecretStr

    active = settings.model_copy(
        update={
            "environment": "test",
            "whatsapp_enabled": True,
            "whatsapp_phone_number_id": "901",
            "whatsapp_waba_id": "902",
            "whatsapp_access_token": SecretStr("fixture"),
            "whatsapp_app_secret": SecretStr("fixture"),
            "whatsapp_webhook_verify_token": SecretStr("fixture"),
            "whatsapp_pilot_recipients": SecretStr("+94770000001"),
            "runtime_settings_encryption_key": "fixture",
        }
    )
    monkeypatch.setattr(admin_router, "settings", active)
    monkeypatch.setattr(dispatch, "settings", active)
    monkeypatch.setattr(settings, "runtime_settings_encryption_key", "fixture")
    original = jwt_verifier.verify_access_token

    async def verify(token):
        return {**(await original(token)), "exp": int(time.time()) + 600}

    monkeypatch.setattr(jwt_verifier, "verify_access_token", verify)
    conversation = uuid4()
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO whatsapp_conversations (id,phone_number_id,sender_digest,sender_ciphertext,last_inbound_at,human_mode) VALUES (:id,'901',:digest,:sender,now(),:human)"
            ),
            {
                "id": conversation,
                "digest": sender_digest("+94770000001", config=active),
                "sender": encrypt_secret("+94770000001"),
                "human": initially_human,
            },
        )
        await db.execute(
            text(
                "INSERT INTO whatsapp_actions (action_hash,conversation_id,conversation_version,purpose,expires_at) "
                "VALUES (:key,:id,1,'view_product',now()+interval '5 minutes')"
            ),
            {"key": "b" * 64, "id": conversation},
        )
        await db.execute(
            text(
                "INSERT INTO whatsapp_outbox (id,delivery_key,phone_number_id,conversation_id,purpose,payload_kind,payload_ciphertext,expires_at) "
                "VALUES (:job,:key,'901',:id,'service','text',:body,now()+interval '5 minutes')"
            ),
            {
                "job": uuid4(),
                "key": "c" * 64,
                "id": conversation,
                "body": encrypt_secret("synthetic"),
            },
        )
    headers = {"Authorization": "Bearer admin-token"}
    buyer_headers = {"Authorization": "Bearer buyer-token"}
    path = f"/api/v1/admin/whatsapp/conversations/{conversation}"
    assert (await api_client.get(path + "/messages", headers=buyer_headers)).status_code == 403
    read = await api_client.get("/api/v1/admin/whatsapp/conversations", headers=headers)
    assert read.status_code == 200 and read.json()[0]["sender"] == "••••0001"
    if initially_human:
        unassigned_release = await api_client.post(
            path + "/mode", headers=headers, json={"human_mode": False, "expected_version": 1}
        )
        assert unassigned_release.status_code == 409
    result = await api_client.post(
        path + "/mode", headers=headers, json={"human_mode": True, "expected_version": 1}
    )
    assert (
        result.status_code == 200 and result.json()["human_mode"] and result.json()["version"] == 2
    )
    stale = await api_client.post(
        path + "/mode", headers=headers, json={"human_mode": False, "expected_version": 1}
    )
    assert stale.status_code == 409
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT status FROM whatsapp_outbox")) == "cancelled"
        assert await db.scalar(text("SELECT status FROM whatsapp_messages")) == "cancelled"
        assert await db.scalar(text("SELECT consumed_at FROM whatsapp_actions")) is not None
    payload = {"operation_id": str(uuid4()), "expected_version": 2, "text": "Synthetic reply"}
    queued = await api_client.post(path + "/reply", headers=headers, json=payload)
    assert queued.status_code == 200, queued.text
    # Exact retries remain distinguishable once authorized display text expires.
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE whatsapp_messages SET content_ciphertext=NULL WHERE direction='outbound'")
        )
    replay = await api_client.post(path + "/reply", headers=headers, json=payload)
    assert replay.json() == queued.json()
    conflict = await api_client.post(
        path + "/reply", headers=headers, json={**payload, "text": "Different reply"}
    )
    assert conflict.status_code == 409
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT count(*) FROM whatsapp_outbox WHERE purpose='staff'")) == 1
        )
    import httpx
    from app.modules.whatsapp.provider import WhatsAppProviderClient

    async def send(request):
        assert request.method == "POST"
        assert b"Synthetic reply" in request.content
        return httpx.Response(200, json={"messages": [{"id": "wamid.staff-reply"}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(send)) as client:
        provider = WhatsAppProviderClient(active, test_client=client)
        assert await dispatch.dispatch_service_replies(test_provider=provider) == 1
        assert await dispatch.dispatch_service_replies(test_provider=provider) == 0
    messages = await api_client.get(path + "/messages", headers=headers)
    assert messages.status_code == 200
    assert sorted(item["status"] for item in messages.json()) == ["accepted", "cancelled"]
    async with engine.begin() as db:
        peer = await db.scalar(
            text("""
            INSERT INTO portal_users (business_name,contact_name,email,role,status,access_role_id)
            SELECT 'Fixture peer','Peer','peer@example.test','admin','active',access_role_id
            FROM portal_users WHERE auth_user_id='integration-admin'
            RETURNING id
        """)
        )
    transfer = {
        "operation_id": str(uuid4()),
        "expected_version": 2,
        "staff_id": peer,
        "reason": "Transfer fixture conversation to eligible peer",
    }
    for invalid in (
        {"staff_id": 999999999},
        {"expected_version": 1},
    ):
        rejected = await api_client.post(
            path + "/assign", headers=headers, json={**transfer, **invalid}
        )
        assert rejected.status_code == 409
    rejected = await api_client.post(path + "/assign", headers=buyer_headers, json=transfer)
    assert rejected.status_code == 403
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE portal_users SET status='suspended' WHERE id=:id"), {"id": peer}
        )
    rejected = await api_client.post(path + "/assign", headers=headers, json=transfer)
    assert rejected.status_code == 409
    async with engine.begin() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='whatsapp_conversation_assigned'"
                )
            )
            == 0
        )
        await db.execute(text("UPDATE portal_users SET status='active' WHERE id=:id"), {"id": peer})
    result = await api_client.post(path + "/assign", headers=headers, json=transfer)
    assert result.status_code == 200, result.text
    assert result.json()["assignee_id"] == peer
    assert result.json()["version"] == 3
    replay = await api_client.post(path + "/assign", headers=headers, json=transfer)
    assert replay.json() == result.json()
    mismatch = await api_client.post(
        path + "/assign", headers=headers, json={**transfer, "reason": "Different fixture reason"}
    )
    assert mismatch.status_code == 409
    former_owner = await api_client.post(
        path + "/reply",
        headers=headers,
        json={**payload, "operation_id": str(uuid4()), "expected_version": 3},
    )
    assert former_owner.status_code == 403
