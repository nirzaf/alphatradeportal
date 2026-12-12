"""Committed PostgreSQL transactions at the Buyer grant/action boundary; no transport."""

import asyncio
import hashlib
import secrets
import time
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from app.modules.catalog.public import lock_pricing_context, read_buyer_catalog
from app.modules.whatsapp import actions, authority, buyer_router, worker
from app.modules.whatsapp.models import (
    WhatsAppBuyerLink,
    WhatsAppCampaign,
    WhatsAppCampaignRecipient,
    WhatsAppCheckoutIntent,
    WhatsAppConversation,
    WhatsAppLinkChallenge,
    WhatsAppOutbox,
)
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import async_session, engine
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret
from fastapi import HTTPException, Response
from pydantic import SecretStr
from sqlalchemy import select, text

pytestmark = pytest.mark.integration
PHONE = "+94770000001"
OTHER = "+94770000002"


@dataclass
class Channel:
    buyer: AuthenticatedUser
    identity: dict
    conversation: UUID
    link: UUID


async def challenge(conversation: UUID):
    token = secrets.token_urlsafe(32)
    now = datetime.now(UTC)
    async with async_session.begin() as db:
        db.add(
            WhatsAppLinkChallenge(
                conversation_id=conversation,
                issued_at=now,
                expires_at=now + timedelta(minutes=10),
                challenge_hash=hashlib.sha256(token.encode()).hexdigest(),
            )
        )
    return token


@pytest.fixture
async def channel(reset_database, monkeypatch):
    for key, value in {
        "environment": "test",
        "whatsapp_enabled": True,
        "whatsapp_phone_number_id": "901",
        "whatsapp_waba_id": "902",
        "whatsapp_access_token": SecretStr("fixture"),
        "whatsapp_app_secret": SecretStr("fixture"),
        "whatsapp_webhook_verify_token": SecretStr("fixture"),
        "whatsapp_pilot_recipients": SecretStr(PHONE + "," + OTHER),
        "runtime_settings_encryption_key": "fixture",
    }.items():
        monkeypatch.setattr(settings, key, value)
    conversation = uuid4()
    async with async_session.begin() as db:
        buyer_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
        await db.execute(
            text("""INSERT INTO auth_users(id,name,email,email_verified,phone_number,phone_number_verified)
                                VALUES ('integration-buyer','Buyer','b@example.test',false,:phone,true)"""),
            {"phone": PHONE},
        )
        session_expiry = await db.scalar(
            text("""INSERT INTO auth_sessions(id,user_id,token,updated_at,expires_at)
            VALUES ('channel-test','integration-buyer','local-only',now(),now()+interval '1 hour') RETURNING expires_at""")
        )
        db.add(
            WhatsAppConversation(
                id=conversation,
                phone_number_id="901",
                sender_ciphertext=encrypt_secret(PHONE),
                sender_digest=authority.sender_digest(PHONE, config=settings),
            )
        )
    buyer = AuthenticatedUser(id=buyer_id, business_name="Fixture", contact_name="Buyer")
    identity = {
        "sub": "integration-buyer",
        "session_id": "channel-test",
        "exp": int(time.time()) + 300,
    }
    token = await challenge(conversation)
    async with async_session.begin() as db:
        expires, masked = await authority.inspect_or_link(db, buyer, identity, token, confirm=True)
        assert expires == session_expiry and PHONE not in masked
        link = await db.scalar(
            select(WhatsAppBuyerLink.id).where(WhatsAppBuyerLink.conversation_id == conversation)
        )
    return Channel(buyer, identity, conversation, link)


async def issue(channel, purpose="view_product", **kwargs):
    async with async_session.begin() as db:
        conversation = await db.get(WhatsAppConversation, channel.conversation)
        return await actions.issue_action(db, conversation, PHONE, purpose=purpose, **kwargs)


async def resolve(channel, token, *, sender=PHONE, purpose=None, consume=False):
    async with async_session.begin() as db:
        row = await db.get(WhatsAppConversation, channel.conversation)
        result = await actions.resolve_action(db, row, sender, token, purpose=purpose)
        if consume:
            actions.consume_action(result)
        return result


async def wait_until_blocked(holder, task):
    # Observe a real waiter for our own backend, not a timing assumption.
    async with asyncio.timeout(5):
        while not await holder.scalar(
            text("""SELECT EXISTS(SELECT 1 FROM pg_stat_activity
            WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid)))""")
        ):
            if task.done():
                raise AssertionError(
                    "operation finished before the lock wait"
                ) from task.exception()
            await asyncio.sleep(0.01)


async def test_action_is_single_use_and_context_is_bounded_and_private(channel):
    token = await issue(channel, context={"search": "fixture filter", "cursor": "x" * 257})
    resolved = await resolve(channel, token)
    assert len(token) == 43
    assert resolved.row.action_hash == hashlib.sha256(token.encode()).hexdigest()
    assert resolved.context == {"search": "fixture filter", "cursor": "x" * 257}
    assert "fixture filter" not in resolved.row.context_ciphertext
    assert resolved.row.link_id == channel.link and resolved.row.link_version == 1
    assert datetime.now(UTC) < resolved.row.expires_at <= datetime.now(UTC) + timedelta(minutes=10)
    with pytest.raises(ValueError):
        await issue(channel, context={"search": "x" * 81})
    with pytest.raises(HTTPException, match="WHATSAPP_LINK_UNAVAILABLE"):
        await resolve(channel, token, sender=OTHER)
    with pytest.raises(HTTPException, match="WA_ACTION_STALE"):
        await resolve(channel, token, purpose="menu")
    # A failed domain effect does not burn the action or its context.
    with pytest.raises(RuntimeError):
        async with async_session.begin() as db:
            ctx = await db.get(WhatsAppConversation, channel.conversation)
            actions.consume_action(await actions.resolve_action(db, ctx, PHONE, token))
            raise RuntimeError("fixture failure before commit")
    results = await asyncio.gather(
        resolve(channel, token, consume=True),
        resolve(channel, token, consume=True),
        return_exceptions=True,
    )
    assert sum(isinstance(r, actions.ResolvedAction) for r in results) == 1
    assert [r.detail for r in results if isinstance(r, HTTPException)] == ["WA_ACTION_STALE"]


async def test_consumed_checkout_only_recovers_same_owned_committed_intent(channel):
    intent_id = uuid4()
    boundary = datetime.now(UTC) + timedelta(minutes=1)
    token = await issue(channel, "confirm_checkout", target_id=str(intent_id), expires_at=boundary)
    async with async_session.begin() as db:
        ctx = await db.get(WhatsAppConversation, channel.conversation)
        action = await actions.resolve_action(db, ctx, PHONE, token, purpose="confirm_checkout")
        assert action.row.expires_at == boundary and not action.replay
        # Canonical commerce has its own submission tests. Here seed only its
        # committed receipt and verify that the action can never become a second command.
        order_id = await db.scalar(
            text("""INSERT INTO orders(order_number,buyer_id,total_amount,item_count,status,currency)
                 VALUES ('WA-RECEIPT',:buyer,100,1,'submitted','LKR') RETURNING id"""),
            {"buyer": channel.buyer.id},
        )
        db.add(
            WhatsAppCheckoutIntent(
                id=intent_id,
                link_id=channel.link,
                buyer_id=channel.buyer.id,
                conversation_id=ctx.id,
                cart_version=1,
                idempotency_key=uuid4(),
                quote_revision="1",
                order_id=order_id,
                expires_at=boundary,
            )
        )
        actions.consume_action(action, result_id=intent_id)
        await actions.advance_conversation(db, ctx, state="order_lookup")
    async with engine.begin() as db:
        await db.execute(text("UPDATE whatsapp_actions SET expires_at=now()"))
    receipt = await resolve(channel, token)
    assert (
        receipt.replay
        and receipt.row.result_id == intent_id
        and receipt.row.context_ciphertext is None
    )
    with pytest.raises(HTTPException, match="WA_ACTION_STALE"):
        await resolve(channel, token, consume=True)
    async with engine.begin() as db:
        assert await db.scalar(text("SELECT count(*) FROM orders")) == 1
        await db.execute(text("DELETE FROM auth_sessions WHERE id='channel-test'"))
    with pytest.raises(HTTPException, match="WHATSAPP_LINK_UNAVAILABLE"):
        await resolve(channel, token)


async def test_prompted_text_is_single_use_and_cannot_stand_in_for_confirmation(channel):
    await issue(channel, "set_quantity", context={"product_id": 12, "cart_version": 7})
    async with async_session.begin() as db:
        ctx = await db.get(WhatsAppConversation, channel.conversation)
        pending = await actions.resolve_pending_action(db, ctx, PHONE, purpose="set_quantity")
        assert pending.context == {"product_id": 12, "cart_version": 7}
        actions.consume_action(pending)
        with pytest.raises(HTTPException, match="WA_ACTION_STALE"):
            await actions.resolve_pending_action(db, ctx, PHONE, purpose="set_quantity")
        with pytest.raises(HTTPException, match="WA_ACTION_STALE"):
            await actions.resolve_pending_action(db, ctx, PHONE, purpose="confirm_checkout")


async def test_old_link_even_same_version_and_public_context_cannot_authorize_private_action(
    channel,
):
    token = await issue(channel)
    # Same state/version, isolating link identity rather than relying on action invalidation.
    async with async_session.begin() as db:
        old = await db.get(WhatsAppBuyerLink, channel.link)
        old.revoked_at = datetime.now(UTC)
        await db.flush()
        db.add(
            WhatsAppBuyerLink(
                id=uuid4(),
                conversation_id=channel.conversation,
                buyer_id=old.buyer_id,
                auth_subject=old.auth_subject,
                sender_digest=old.sender_digest,
                session_ciphertext=old.session_ciphertext,
                authorized_at=old.authorized_at,
                expires_at=old.expires_at,
            )
        )
    with pytest.raises(HTTPException, match="WA_ACTION_STALE"):
        await resolve(channel, token)
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='channel-test'"))
    public = await issue(channel, "menu")
    assert (await resolve(channel, public)).row.link_id is None
    with pytest.raises(HTTPException, match="WA_ACTION_STALE"):
        await resolve(channel, public, purpose="view_product")
    with pytest.raises(HTTPException, match="WHATSAPP_LINK_UNAVAILABLE"):
        await issue(channel)


@pytest.mark.parametrize(
    "change,expected",
    [
        ("UPDATE whatsapp_actions SET context_ciphertext=NULL", "WA_ACTION_STALE"),
        ("UPDATE whatsapp_actions SET link_id=NULL", "WA_ACTION_STALE"),
        ("UPDATE whatsapp_actions SET expires_at=now()", "WA_ACTION_EXPIRED"),
        ("UPDATE whatsapp_conversations SET state='quantity'", "WA_ACTION_STALE"),
        ("UPDATE whatsapp_conversations SET version=version+1", "WA_ACTION_STALE"),
        ("UPDATE whatsapp_conversations SET human_mode=true", "WA_ACTION_STALE"),
    ],
)
async def test_unqualified_action_never_consumes_or_mutates(channel, change, expected):
    token = await issue(channel)
    async with engine.begin() as db:
        await db.execute(text(change))
    with pytest.raises(HTTPException, match=expected):
        await resolve(channel, token, consume=True)
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM whatsapp_actions WHERE consumed_at IS NOT NULL")
            )
            == 0
        )
        assert await db.scalar(text("SELECT count(*) FROM whatsapp_outbox")) == 0


async def test_relink_race_consumes_one_challenge_and_unlink_invalidates_waiting_action(channel):
    token = await challenge(channel.conversation)

    async def relink(identity):
        async with async_session.begin() as db:
            return await authority.inspect_or_link(db, channel.buyer, identity, token, confirm=True)

    with pytest.raises(HTTPException, match="BUYER_ONLY"):
        await relink({**channel.identity, "support_session_id": "support-fixture"})
    results = await asyncio.gather(
        relink(channel.identity), relink(channel.identity), return_exceptions=True
    )
    assert sum(isinstance(r, tuple) for r in results) == 1
    assert [r.detail for r in results if isinstance(r, HTTPException)] == [
        "WHATSAPP_LINK_UNAVAILABLE"
    ]
    token = await issue(channel)
    async with async_session.begin() as db:
        link = await db.scalar(
            select(WhatsAppBuyerLink).where(WhatsAppBuyerLink.revoked_at.is_(None))
        )
        assert link.id != channel.link and link.version == 1
        db.add(
            WhatsAppCheckoutIntent(
                id=uuid4(),
                link_id=link.id,
                buyer_id=link.buyer_id,
                conversation_id=channel.conversation,
                cart_version=1,
                quote_revision="1",
                snapshot_ciphertext=encrypt_secret("review"),
                idempotency_key=uuid4(),
                expires_at=link.expires_at,
            )
        )
        for status in ["queued", "claimed", "sending"]:
            db.add(
                WhatsAppOutbox(
                    id=uuid4(),
                    delivery_key=uuid4().hex,
                    conversation_id=channel.conversation,
                    link_id=link.id,
                    phone_number_id="901",
                    purpose="service",
                    payload_kind="text",
                    payload_ciphertext=encrypt_secret("private"),
                    expires_at=link.expires_at,
                    status=status,
                    send_attempt_id=uuid4() if status == "sending" else None,
                )
            )
    async with async_session.begin() as holder:
        await buyer_router.unlink(channel.buyer, channel.identity, holder, Response())
        waiting = asyncio.create_task(resolve(channel, token, consume=True))
        await wait_until_blocked(holder, waiting)
    with pytest.raises(HTTPException, match="WA_ACTION_STALE|WHATSAPP_LINK_UNAVAILABLE"):
        await asyncio.wait_for(waiting, 5)
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM whatsapp_buyer_links WHERE session_ciphertext IS NOT NULL"
                )
            )
            == 0
        )
        assert (
            await db.scalar(text("SELECT snapshot_ciphertext FROM whatsapp_checkout_intents"))
            is None
        )
        assert (
            await db.scalars(text("SELECT status FROM whatsapp_outbox ORDER BY status"))
        ).all() == ["cancelled", "cancelled", "sending"]
        assert await db.scalar(text("SELECT count(*) FROM orders")) == 0


async def test_portal_confirm_rechecks_real_session_after_conversation_wait(channel):
    token = await challenge(channel.conversation)

    async def confirm():
        async with async_session.begin() as db:
            await authority.inspect_or_link(
                db, channel.buyer, channel.identity, token, confirm=True
            )

    async with async_session.begin() as holder:
        await holder.get(WhatsAppConversation, channel.conversation, with_for_update=True)
        waiting = asyncio.create_task(confirm())
        await wait_until_blocked(holder, waiting)
        # Session invalidation need not wait for an unrelated worker to finish.
        async with asyncio.timeout(3), engine.begin() as security:
            await security.execute(text("DELETE FROM auth_sessions WHERE id='channel-test'"))
    with pytest.raises(HTTPException, match="SESSION_REVOKED"):
        await asyncio.wait_for(waiting, 5)
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM whatsapp_buyer_links")) == 1
        assert (
            await db.scalar(
                text("SELECT count(*) FROM whatsapp_link_challenges WHERE consumed_at IS NULL")
            )
            == 1
        )


@pytest.mark.parametrize(
    "change",
    [
        "DELETE FROM auth_sessions WHERE id='channel-test'",
        "UPDATE auth_users SET phone_number='+94770000002' WHERE id='integration-buyer'",
        "UPDATE portal_users SET sessions_valid_after=clock_timestamp() WHERE auth_user_id='integration-buyer'",
        "UPDATE portal_users SET status='suspended' WHERE auth_user_id='integration-buyer'",
        "UPDATE portal_users SET role='admin' WHERE auth_user_id='integration-buyer'",
        "UPDATE whatsapp_buyer_links SET expires_at=clock_timestamp()",
    ],
)
async def test_private_catalog_rereads_authority_after_actual_pricing_wait(channel, change):
    async def read():
        async with async_session.begin() as db:
            conversation = await db.get(WhatsAppConversation, channel.conversation)
            grant = await authority.linked_buyer_authority(db, conversation, PHONE, lock=False)
            return await read_buyer_catalog(db, grant)

    async with async_session.begin() as holder:
        await lock_pricing_context(holder)
        waiting = asyncio.create_task(read())
        await wait_until_blocked(holder, waiting)
        await holder.execute(text(change))
    with pytest.raises(HTTPException, match="WHATSAPP_LINK_UNAVAILABLE"):
        await asyncio.wait_for(waiting, 5)
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM whatsapp_outbox")) == 0


async def preferences(channel, *, choices=None):
    patch = (
        None
        if choices is None
        else buyer_router.ConsentPatch(
            expected_version=choices[0], order_updates=choices[1], marketing=choices[2]
        )
    )
    async with async_session.begin() as db:
        return await buyer_router._preferences(
            channel.buyer, channel.identity, db, Response(), patch
        )


async def consent_snapshot():
    async with engine.connect() as db:
        rows = await db.execute(
            text("SELECT purpose,granted_at,revoked_at,version FROM whatsapp_consents")
        )
        return {r.purpose: (r.granted_at, r.revoked_at, r.version) for r in rows}


async def stop(channel, occurred_at):
    async with async_session.begin() as db:
        conversation = await db.get(
            WhatsAppConversation, channel.conversation, with_for_update=True
        )
        await worker._withdraw_optional_messages(db, conversation, occurred_at)


async def test_saving_one_consent_keeps_other_grant_and_revoke_times(channel):
    async with engine.begin() as db:
        await db.execute(
            text("INSERT INTO buyer_notification_preferences(buyer_id) VALUES (:id)"),
            {"id": channel.buyer.id},
        )
        email_sms = await db.scalar(
            text("SELECT to_jsonb(p) FROM buyer_notification_preferences p")
        )
    assert (await preferences(channel)).model_dump() == {
        "marketing": False,
        "order_updates": False,
        "version": 0,
    }
    assert (await preferences(channel, choices=(0, False, False))).version == 0
    assert (await preferences(channel, choices=(0, True, False))).version == 1
    first = (await consent_snapshot())["order_updates"]
    assert (await preferences(channel, choices=(1, True, True))).version == 2
    second = (await consent_snapshot())["marketing"]
    assert (await consent_snapshot())["order_updates"] == first
    assert (await preferences(channel, choices=(2, True, True))).version == 2
    assert (await preferences(channel, choices=(2, False, True))).version == 3
    assert (await consent_snapshot())["marketing"] == second
    revoked = (await consent_snapshot())["order_updates"]
    assert revoked[0] == first[0] and revoked[1] is not None
    assert (await preferences(channel, choices=(3, False, False))).version == 4
    assert (await consent_snapshot())["order_updates"] == revoked
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT to_jsonb(p) FROM buyer_notification_preferences p"))
            == email_sms
        )
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM auth_audit_logs WHERE event_type='whatsapp_preferences_changed'"
                )
            )
            == 4
        )


async def test_patch_stop_and_relink_are_serialized(channel):
    results = await asyncio.gather(
        preferences(channel, choices=(0, True, True)),
        preferences(channel, choices=(0, True, True)),
        return_exceptions=True,
    )
    assert [r.detail for r in results if isinstance(r, HTTPException)] == [
        "WA_CONSENT_VERSION_CONFLICT"
    ]
    assert [r.version for r in results if isinstance(r, buyer_router.ConsentRead)] == [1]
    async with async_session.begin() as holder:
        ctx = await holder.get(WhatsAppConversation, channel.conversation, with_for_update=True)
        await worker._withdraw_optional_messages(holder, ctx, datetime.now(UTC))
        waiting = asyncio.create_task(preferences(channel, choices=(1, True, False)))
        await wait_until_blocked(holder, waiting)
    with pytest.raises(HTTPException, match="WA_CONSENT_VERSION_CONFLICT"):
        await asyncio.wait_for(waiting, 5)
    assert (await preferences(channel, choices=(2, True, True))).version == 3
    token = await challenge(channel.conversation)
    async with async_session.begin() as holder:
        await authority.inspect_or_link(
            holder, channel.buyer, channel.identity, token, confirm=True
        )
        waiting = asyncio.create_task(preferences(channel, choices=(3, True, False)))
        await wait_until_blocked(holder, waiting)
    with pytest.raises(HTTPException, match="WA_CONSENT_VERSION_CONFLICT"):
        await asyncio.wait_for(waiting, 5)
    assert (await preferences(channel)).model_dump() == {
        "version": 4,
        "order_updates": False,
        "marketing": False,
    }


async def test_expired_link_stop_cancels_only_optional_unsent_and_does_not_recall(
    channel, approved_promotion_revision
):
    await preferences(channel, choices=(0, True, True))
    async with async_session.begin() as db:
        ctx = await db.get(WhatsAppConversation, channel.conversation)
        ctx.human_mode, ctx.locale = True, "si"
        link = await db.get(WhatsAppBuyerLink, channel.link)
        link.expires_at = datetime.now(UTC)
        admin = await db.scalar(text("SELECT id FROM portal_users WHERE role='admin'"))
        revision = await approved_promotion_revision(db, created_by=admin)
        for purpose, status in [
            ("service", "queued"),
            ("order_updates", "claimed"),
            ("marketing", "queued"),
            ("marketing", "sending"),
        ]:
            row = WhatsAppOutbox(
                id=uuid4(),
                delivery_key=uuid4().hex,
                phone_number_id="901",
                conversation_id=ctx.id,
                link_id=channel.link,
                purpose=purpose,
                payload_kind="text",
                status=status,
                payload_ciphertext=encrypt_secret("placeholder"),
                expires_at=datetime.now(UTC) + timedelta(minutes=5),
                send_attempt_id=uuid4() if status == "sending" else None,
            )
            db.add(row)
            if purpose == "marketing":
                campaign = WhatsAppCampaign(
                    id=uuid4(),
                    revision_id=revision,
                    operator_id=admin,
                    revision_hash="b" * 64,
                    template_name="fixture",
                    template_locale="en",
                    preview_digest="c" * 64,
                    status="queued",
                )
                db.add(campaign)
                await db.flush()
                db.add(
                    WhatsAppCampaignRecipient(
                        campaign_id=campaign.id,
                        buyer_id=channel.buyer.id,
                        link_id=channel.link,
                        link_version=1,
                        locale="en",
                        consent_version=1,
                        status="enqueued",
                        outbox_id=row.id,
                    )
                )
        pending = WhatsAppCampaign(
            id=uuid4(),
            revision_id=revision,
            operator_id=admin,
            revision_hash="b" * 64,
            template_name="fixture",
            template_locale="en",
            preview_digest="c" * 64,
            status="queued",
        )
        db.add(pending)
        await db.flush()
        db.add(
            WhatsAppCampaignRecipient(
                campaign_id=pending.id,
                buyer_id=channel.buyer.id,
                link_id=channel.link,
                link_version=1,
                locale="en",
                consent_version=1,
                status="queued",
            )
        )
    at = datetime.now(UTC)
    await stop(channel, at)
    stopped = await consent_snapshot()
    assert len(stopped) == 2 and all(r[1] is not None and r[2] == 2 for r in stopped.values())
    await stop(channel, at)
    assert await consent_snapshot() == stopped
    async with engine.connect() as db:
        assert (
            await db.scalars(
                text("SELECT status FROM whatsapp_campaign_recipients ORDER BY status")
            )
        ).all() == ["cancelled", "cancelled", "enqueued"]
        rows = (
            await db.execute(
                text("SELECT purpose,status FROM whatsapp_outbox ORDER BY purpose,status")
            )
        ).all()
        assert rows == [
            ("marketing", "cancelled"),
            ("marketing", "sending"),
            ("opt_out_ack", "queued"),
            ("order_updates", "cancelled"),
            ("service", "queued"),
        ]
        ack = (
            await db.execute(
                text(
                    "SELECT link_id,payload_ciphertext,payload_digest FROM whatsapp_outbox WHERE purpose='opt_out_ack'"
                )
            )
        ).one()
        assert ack.link_id is None and len(ack.payload_digest) == 64
        assert "ඉල්ලීම" in decrypt_secret(ack.payload_ciphertext) and PHONE not in decrypt_secret(
            ack.payload_ciphertext
        )
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM whatsapp_outbox WHERE status='cancelled' AND payload_ciphertext IS NOT NULL"
                )
            )
            == 0
        )


@pytest.mark.parametrize("ambiguous", [False, True])
async def test_history_only_stop_requires_unambiguous_sender_and_respects_later_grant(
    channel, ambiguous
):
    await preferences(channel, choices=(0, True, False))
    at = datetime.now(UTC)
    await preferences(channel, choices=(1, True, True))
    before = await consent_snapshot()
    async with async_session.begin() as db:
        link = await db.get(WhatsAppBuyerLink, channel.link)
        link.revoked_at, link.session_ciphertext = datetime.now(UTC), None
        if ambiguous:
            other = await db.scalar(
                text("SELECT id FROM portal_users WHERE auth_user_id='integration-suspended'")
            )
            db.add(
                WhatsAppBuyerLink(
                    id=uuid4(),
                    conversation_id=link.conversation_id,
                    sender_digest=link.sender_digest,
                    buyer_id=other,
                    auth_subject="integration-suspended",
                    authorized_at=link.authorized_at,
                    revoked_at=link.revoked_at,
                    expires_at=link.expires_at,
                )
            )
    await stop(channel, at)
    after = await consent_snapshot()
    assert after["marketing"] == before["marketing"]
    if ambiguous:
        assert after == before
    else:
        assert after["order_updates"][1] is not None and after["order_updates"][2] == 3


@pytest.mark.parametrize(
    "outcome",
    [
        "accepted",
        "unknown",
        "cancelled",
        "withdrawn",
        "paused",
        "disabled",
        "in_flight",
        "worker_lost",
        "renewed_consent_before_commit",
        "channel_disabled_before_commit",
    ],
)
async def test_reviewed_campaign_fanout_and_dispatch(
    channel, approved_promotion_revision, monkeypatch, outcome, api_client
):
    import json
    from unittest.mock import AsyncMock, Mock

    from app.modules.administration.promotion_service import (
        approved_promotion_revision as read_promotion,
    )
    from app.modules.whatsapp import campaigns, dispatch, qualification, templates
    from app.modules.whatsapp.provider import SendResult

    monkeypatch.setattr(settings, "whatsapp_marketing_enabled", True)
    monkeypatch.setattr(campaigns, "_read_promotion", read_promotion)
    monkeypatch.setattr(
        settings,
        "whatsapp_template_mappings",
        SecretStr(
            json.dumps(
                {
                    "version": 1,
                    "purposes": {
                        "marketing_promotion": {
                            "en": {
                                "name": "fixture_offer",
                                "language": "en",
                                "category": "MARKETING",
                                "variables": ["promotion_caption", "promotion_link"],
                            }
                        }
                    },
                }
            )
        ),
    )
    metadata = Mock(
        settings=settings,
        account_metadata=AsyncMock(
            return_value=(
                "not_verified",
                [
                    {
                        "name": "fixture_offer",
                        "language": "en",
                        "category": "MARKETING",
                        "status": "APPROVED",
                        "parameter_format": "POSITIONAL",
                        "components": [{"type": "BODY", "text": "{{1}} — {{2}}"}],
                    }
                ],
            )
        ),
    )
    snapshot = await templates.template_inventory(settings, test_provider=metadata)
    monkeypatch.setattr(templates, "template_inventory", AsyncMock(return_value=snapshot))
    monkeypatch.setattr(dispatch, "template_inventory", AsyncMock(return_value=snapshot))
    monkeypatch.setattr(templates, "current_inventory", lambda config: snapshot)
    monkeypatch.setattr(qualification, "current_evidence", lambda config: Mock(member=True))
    prefs = await preferences(channel)
    await preferences(channel, choices=(prefs.version, False, True))
    async with async_session.begin() as db:
        actor = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        revision = await approved_promotion_revision(db, created_by=actor)
    from app.platform.auth import jwt_verifier

    verify = jwt_verifier.verify_access_token

    async def verify_with_expiry(token):
        return {**await verify(token), "exp": int(time.time()) + 300}

    monkeypatch.setattr(jwt_verifier, "verify_access_token", verify_with_expiry)
    path = "/api/v1/admin/whatsapp/campaigns"
    headers = {"Authorization": "Bearer admin-token"}
    operation = uuid4()
    ids = {"operation_id": str(operation), "revision_id": revision}
    preview = await api_client.post(f"{path}/preview", headers=headers, json=ids)
    assert preview.status_code == 200, preview.text
    assert preview.json()["recipient_count"] == 1
    assert preview.json()["asset_url"] == "https://cdn.example.test/int-tea-front.jpg"
    assert preview.json()["excluded_template"] == 0
    assert preview.json()["excluded_eligibility"] >= 0
    assert PHONE not in preview.text
    request = {**ids, "preview": preview.json()["preview"]}
    if outcome != "accepted":
        request["reason"] = "Reviewed fixture campaign"
    if outcome == "channel_disabled_before_commit":
        # A saved but unreadable owner setting takes precedence over static pilot flags.
        async with async_session.begin() as db:
            await db.execute(
                text("""INSERT INTO system_settings (key,value,updated_by,updated_at)
                 VALUES ('whatsapp_control_secret','"invalid"',:actor,now())"""),
                {"actor": actor},
            )
        for endpoint, payload in [(path, request), (f"{path}/preview", ids)]:
            denied = await api_client.post(endpoint, headers=headers, json=payload)
            assert denied.status_code == 409
            assert "WA_CAMPAIGN_UNAVAILABLE" in denied.text
        async with async_session.begin() as db:
            assert await db.scalar(text("SELECT count(*) FROM whatsapp_campaigns")) == 0
        return
    if outcome == "renewed_consent_before_commit":
        latest = await preferences(channel)
        revoked = await preferences(channel, choices=(latest.version, False, False))
        await preferences(channel, choices=(revoked.version, False, True))
        refreshed = await api_client.post(f"{path}/preview", headers=headers, json=ids)
        assert refreshed.status_code == 200
        assert refreshed.json()["recipient_count"] == preview.json()["recipient_count"]
        stale = await api_client.post(path, headers=headers, json=request)
        assert stale.status_code == 409
        assert "WA_CAMPAIGN_PREVIEW_STALE" in stale.text
        async with async_session.begin() as db:
            assert await db.scalar(text("SELECT count(*) FROM whatsapp_campaigns")) == 0
            assert await db.scalar(text("SELECT count(*) FROM whatsapp_campaign_recipients")) == 0
            assert await db.scalar(text("SELECT count(*) FROM whatsapp_outbox")) == 0
        return
    commits = await asyncio.gather(
        *(api_client.post(path, headers=headers, json=request) for _ in range(2))
    )
    for commit in commits:
        assert commit.status_code == 200, commit.text
        assert commit.json()["recipient_counts"] == {"queued": 1}
    conflict = await api_client.post(
        path, headers=headers, json={**request, "reason": "Changed fixture campaign"}
    )
    assert conflict.status_code == 409
    listing = await api_client.get(path, headers=headers)
    assert listing.status_code == 200
    assert len(listing.json()) == 1

    counts = await asyncio.gather(
        campaigns.fanout_campaign_batch(), campaigns.fanout_campaign_batch()
    )
    assert sum(counts) == 1
    if outcome == "cancelled":
        cancelled = await api_client.post(f"{path}/{operation}/cancel", headers=headers)
        assert cancelled.status_code == 200, cancelled.text
        assert cancelled.json()["recipient_counts"] == {"cancelled": 1}
        replay = await api_client.post(f"{path}/{operation}/cancel", headers=headers)
        assert replay.json() == cancelled.json()
        async with async_session.begin() as db:
            assert (
                await db.scalar(
                    text("""SELECT count(*) FROM audit_events
                WHERE event_type='whatsapp_campaign_cancelled' AND target_id=:id"""),
                    {"id": str(operation)},
                )
                == 1
            )
    if outcome == "withdrawn":
        latest = await preferences(channel)
        await preferences(channel, choices=(latest.version, False, False))
    if outcome == "paused":
        replacement = templates.TemplateInventorySnapshot(
            snapshot.status, (), snapshot.scope, snapshot.expires_at
        )
        monkeypatch.setattr(dispatch, "template_inventory", AsyncMock(return_value=replacement))
    if outcome == "disabled":
        monkeypatch.setattr(settings, "whatsapp_marketing_enabled", False)
    sends = outcome in {"accepted", "unknown", "in_flight", "worker_lost"}
    provider = Mock(
        send=AsyncMock(
            return_value=SendResult(
                outcome if sends else "unknown",
                message_id="wamid.campaign_fixture" if outcome == "accepted" else None,
            )
        )
    )
    if outcome == "worker_lost":
        provider.send.side_effect = asyncio.CancelledError
        with pytest.raises(asyncio.CancelledError):
            await dispatch._dispatch_one(provider)
        async with async_session.begin() as db:
            row = await db.scalar(select(WhatsAppOutbox))
            assert row.status == "sending"
            assert row.send_attempt_id is not None
            await db.execute(text("UPDATE whatsapp_outbox SET lease_expires_at=clock_timestamp()"))
        await worker._retire_expired_rows()
    elif outcome == "in_flight":
        started, release = asyncio.Event(), asyncio.Event()

        async def send(*args, **kwargs):
            started.set()
            await release.wait()
            return SendResult("unknown")

        provider.send.side_effect = send
        pending = asyncio.create_task(dispatch._dispatch_one(provider))
        try:
            await asyncio.wait_for(started.wait(), 5)
            cancelled = await api_client.post(f"{path}/{operation}/cancel", headers=headers)
            assert cancelled.status_code == 200, cancelled.text
            assert cancelled.json()["recipient_counts"] == {"enqueued": 1}
            assert not await dispatch._dispatch_one(provider)
        finally:
            release.set()
            await asyncio.wait_for(pending, 5)
    else:
        await asyncio.gather(dispatch._dispatch_one(provider), dispatch._dispatch_one(provider))
    assert provider.send.await_count == int(sends)
    assert await dispatch._dispatch_one(provider) is False
    async with async_session() as db:
        rows = (await db.scalars(select(WhatsAppOutbox))).all()
        assert len(rows) == 1
        expected = {
            "withdrawn": "cancelled",
            "paused": "failed",
            "disabled": "cancelled",
            "in_flight": "unknown",
            "worker_lost": "unknown",
        }
        assert rows[0].status == expected.get(outcome, outcome)
    result = await api_client.get(f"{path}/{operation}", headers=headers)
    assert result.status_code == 200
    assert result.json()["recipient_counts"] == {expected.get(outcome, outcome): 1}
    if outcome == "disabled":
        assert await campaigns.fanout_campaign_batch() == 0
        monkeypatch.setattr(settings, "whatsapp_marketing_enabled", True)
    await campaigns.fanout_campaign_batch()
    settled = await api_client.get(f"{path}/{operation}", headers=headers)
    assert settled.status_code == 200
    if outcome == "accepted":
        late = await api_client.post(f"{path}/{operation}/cancel", headers=headers)
        assert late.status_code == 409
        assert (
            await api_client.get(f"{path}/{operation}", headers=headers)
        ).json() == settled.json()
    assert settled.json()["status"] == (
        "cancelled" if outcome in {"cancelled", "in_flight"} else "completed"
    )


async def test_campaign_http_routes_reject_buyer_before_reading_campaigns(channel, api_client):
    path = "/api/v1/admin/whatsapp/campaigns"
    operation = str(uuid4())
    revision = str(uuid4())
    headers = {"Authorization": "Bearer buyer-token"}
    for method, url, payload in (
        ("GET", path, None),
        ("GET", f"{path}/{operation}", None),
        ("POST", f"{path}/preview", {"operation_id": operation, "revision_id": revision}),
        (
            "POST",
            path,
            {
                "operation_id": operation,
                "revision_id": revision,
                "preview": "synthetic",
                "reason": "Reviewed fixture campaign",
            },
        ),
        ("POST", f"{path}/{operation}/cancel", None),
    ):
        response = await api_client.request(method, url, headers=headers, json=payload)
        assert response.status_code == 403


@pytest.mark.parametrize("withdraw", [False, True])
async def test_outside_window_utility_template_rechecks_consent(
    channel, initialized_inventory_ledger, monkeypatch, withdraw, api_client
):
    import json
    from unittest.mock import AsyncMock

    from app.modules.whatsapp import dispatch, templates
    from app.modules.whatsapp.provider import SendResult

    from .test_whatsapp_navigation import click, send

    monkeypatch.setattr(
        settings,
        "whatsapp_template_mappings",
        SecretStr(
            json.dumps(
                {
                    "version": 1,
                    "purposes": {
                        "approved": {
                            "en": {
                                "name": "fixture_order_approved",
                                "language": "en",
                                "category": "UTILITY",
                                "variables": ["order_reference"],
                            }
                        }
                    },
                }
            )
        ),
    )
    prefs = await preferences(channel)
    await preferences(channel, choices=(prefs.version, True, False))
    await click(channel, await send(channel.conversation, "Browse"), "Integration Tea")
    await send(channel.conversation, "2")
    async with async_session.begin() as db:
        await db.execute(
            text("""
          UPDATE portal_users SET street_address='Fixture delivery address'
          WHERE auth_user_id='integration-buyer'
        """)
        )
    review = await send(channel.conversation, "Checkout")
    # The canonical order writer owns enqueueing. A cold worker must bind the
    # current approved utility template before any outside-window send.
    await click(channel, review, "Confirm order")
    async with async_session() as db:
        order_id = await db.scalar(
            text("SELECT o.id FROM orders o JOIN whatsapp_order_attributions a ON a.order_id=o.id")
        )
    approval = await api_client.post(
        f"/api/v1/admin/orders/{order_id}/approve",
        headers={"Authorization": "Bearer admin-token"},
    )
    assert approval.status_code == 200, approval.text

    async with async_session() as db:
        job = await db.scalar(
            select(WhatsAppOutbox).where(WhatsAppOutbox.purpose == "order_updates")
        )
        assert job is not None and job.payload_kind == "order_preflight"
    from unittest.mock import Mock

    metadata = Mock(
        settings=settings,
        account_metadata=AsyncMock(
            return_value=(
                "not_verified",
                [
                    {
                        "name": "fixture_order_approved",
                        "language": "en",
                        "category": "UTILITY",
                        "status": "APPROVED",
                        "parameter_format": "POSITIONAL",
                        "components": [{"type": "BODY", "text": "Order {{1}} approved"}],
                    }
                ],
            )
        ),
    )
    inventory = await templates.template_inventory(settings, test_provider=metadata)
    monkeypatch.setattr(dispatch, "template_inventory", AsyncMock(return_value=inventory))
    provider = Mock(
        send=AsyncMock(return_value=SendResult("accepted", message_id="wamid.utility_fixture"))
    )
    # A concurrent delivery/sales reader can hold the order lock. A skipped
    # lock is not evidence of a missing order or a revoked grant.
    async with async_session.begin() as reader:
        await reader.execute(
            text("SELECT id FROM orders WHERE id=:id FOR UPDATE"), {"id": order_id}
        )
        assert await asyncio.wait_for(dispatch._dispatch_one(provider), 3)
        provider.send.assert_not_awaited()
        waiting = await reader.get(WhatsAppOutbox, job.id)
        assert waiting.status == "queued" and waiting.send_attempt_id is None
        assert waiting.attempts == 0 and waiting.payload_kind == "order_preflight"
        assert waiting.due_at > await reader.scalar(text("SELECT now()"))
        waiting.due_at = datetime.now(UTC)
    assert await dispatch._dispatch_one(provider)
    provider.send.assert_not_awaited()
    async with async_session() as db:
        row = await db.get(WhatsAppOutbox, job.id)
        assert row.payload_kind == "order_template"
        assert row.status == "queued"
    if withdraw:
        latest = await preferences(channel)
        await preferences(channel, choices=(latest.version, False, False))
    await dispatch._dispatch_one(provider)
    assert provider.send.await_count == int(not withdraw)
    async with async_session() as db:
        row = await db.get(WhatsAppOutbox, job.id)
        assert row.status == ("cancelled" if withdraw else "accepted")


@pytest.mark.parametrize("endpoint", ["connection/check", "templates"])
@pytest.mark.parametrize("revoke", [False, True])
async def test_metadata_reads_reauthorize_after_provider_io(
    channel, api_client, monkeypatch, endpoint, revoke
):
    from app.modules.whatsapp import admin_router, templates
    from app.platform.auth import jwt_verifier

    verify = jwt_verifier.verify_access_token
    calls = []

    async def expiring_identity(token):
        return {**await verify(token), "exp": int(time.time()) + 300}

    async def read_inventory(config):
        calls.append(config.whatsapp_phone_number_id)
        if revoke:
            async with async_session.begin() as db:
                await db.execute(
                    text(
                        "UPDATE auth_sessions SET expires_at=now()-interval '1 minute' "
                        "WHERE id='integration-admin-session'"
                    )
                )
        return templates.TemplateInventorySnapshot(
            "not_verified", (), b"fixture", time.monotonic() + 60
        )

    async def probe(config):
        assert config.whatsapp_phone_number_id == "901"

    monkeypatch.setattr(jwt_verifier, "verify_access_token", expiring_identity)
    monkeypatch.setattr(admin_router, "template_inventory", read_inventory)
    monkeypatch.setattr(admin_router, "refresh_evidence", probe)
    result = await api_client.request(
        "GET" if endpoint == "templates" else "POST",
        f"/api/v1/admin/whatsapp/{endpoint}",
        headers={"Authorization": "Bearer admin-token"},
    )
    assert calls == ["901"]
    if revoke:
        assert result.status_code == 401
        assert "SESSION_REVOKED" in result.text
        assert "pilot_options" not in result.text
    else:
        assert result.status_code == 200
        assert result.headers["cache-control"] == "no-store"
        assert result.json()["status"] == "not_verified"
