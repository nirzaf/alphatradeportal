"""Persist verified channel history and reconcile provider receipts."""

import asyncio
import hashlib
import json
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import DataError, DBAPIError, IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.policy import policy_lock
from app.platform.database.database import async_session
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

from .authority import (
    linked_buyer_authority,
    require_sender,
    sender_digest,
    unlink_sender,
    withdraw_consent,
)
from .campaigns import fanout_campaign_batch
from .campaigns import register_campaign_promotion_reader as register_campaign_promotion_reader
from .control import channel_context, still_current
from .control import current as current_config
from .conversation import Chat, Reply, command_for
from .dispatch import dispatch_service_replies
from .messages import error_key, portal_origin
from .messages import text as message_text
from .models import (
    WhatsAppBuyerLink,
    WhatsAppConversation,
    WhatsAppInboundEvent,
    WhatsAppLinkChallenge,
    WhatsAppMessage,
    WhatsAppOutbox,
)
from .persistence import payload_digest
from .qualification import refresh_evidence
from .receipts import enqueue_with_history, finish_outbox, project_receipt
from .retention import retire_expired_rows
from .schemas import TextMessage

_BATCH = 25
_STATUS = {"sent": "accepted", "delivered": "delivered", "read": "read", "failed": "failed"}
_UPGRADES = {
    "accepted": {"unknown", "sending"},
    "delivered": {"unknown", "sending", "accepted"},
    "read": {"unknown", "sending", "accepted", "delivered"},
    "failed": {"unknown", "sending", "accepted"},
}


async def _queue_link_challenge(
    db: AsyncSession, event: WhatsAppInboundEvent, conversation: WhatsAppConversation
) -> None:
    config = current_config(settings)
    now = datetime.now(UTC)
    portal = portal_origin(config)
    if not portal or conversation.human_mode or event.provider_at <= now - timedelta(hours=24):
        return
    await db.execute(
        update(WhatsAppLinkChallenge)
        .where(
            WhatsAppLinkChallenge.conversation_id == conversation.id,
            WhatsAppLinkChallenge.consumed_at.is_(None),
        )
        .values(consumed_at=now)
    )
    secret = secrets.token_urlsafe(32)
    expires = now + timedelta(minutes=10)
    db.add(
        WhatsAppLinkChallenge(
            challenge_hash=hashlib.sha256(secret.encode()).hexdigest(),
            conversation_id=conversation.id,
            issued_at=now,
            expires_at=expires,
        )
    )
    template = message_text(conversation.locale, "link_prompt")
    payload = TextMessage(body=f"{template}\n{portal}/#whatsapp-link={secret}")
    await enqueue_with_history(
        db,
        id=uuid4(),
        delivery_key=hashlib.sha256(f"link:{event.id}".encode()).hexdigest(),
        phone_number_id=event.phone_number_id,
        conversation_id=conversation.id,
        purpose="service",
        payload_kind="text",
        payload_ciphertext=encrypt_secret(payload.model_dump_json()),
        payload_digest=payload_digest(payload, config=config),
        expires_at=expires,
    )


async def _store_message(
    db: AsyncSession, event: WhatsAppInboundEvent, payload: dict[str, str]
) -> None:
    config = current_config(settings)
    await policy_lock(db)
    sender = payload["sender"]
    digest = sender_digest(sender, config=config)
    await db.execute(
        insert(WhatsAppConversation)
        .values(
            id=uuid4(),
            phone_number_id=event.phone_number_id,
            sender_digest=digest,
            sender_ciphertext=encrypt_secret(sender),
        )
        .on_conflict_do_nothing(constraint="uq_wa_conversation_sender")
    )
    conversation = (
        await db.scalars(
            select(WhatsAppConversation)
            .where(
                WhatsAppConversation.phone_number_id == event.phone_number_id,
                WhatsAppConversation.sender_digest == digest,
            )
            .with_for_update()
        )
    ).one()
    # A claim may expire while waiting for the conversation. No mutation from
    # that worker may survive the wait (including a just-created conversation).
    await _require_fresh_claim(db, event)
    if conversation.sender_ciphertext is None:
        conversation.sender_ciphertext = encrypt_secret(sender)
    event.conversation_id = conversation.id
    current = (
        conversation.last_inbound_at is None or event.provider_at >= conversation.last_inbound_at
    )
    if current:
        conversation.last_inbound_at = event.provider_at
        conversation.last_activity_at = max(conversation.last_activity_at, event.provider_at)
    # Only human-readable text is history. Action capabilities and Flow payloads
    # stay out of staff message history.
    content = payload.get("value") if payload["type"] == "text" else None
    opt_out = bool(content and content.strip().casefold() in {"stop", "நிறுத்து", "නවත්වන්න"})
    db.add(
        WhatsAppMessage(
            id=uuid4(),
            conversation_id=conversation.id,
            event_id=event.id,
            phone_number_id=event.phone_number_id,
            direction="inbound",
            message_type=payload["type"],
            provider_message_id=payload["id"],
            content_ciphertext=encrypt_secret(content)
            if content and conversation.state != "checkout_field"
            else None,
            status="received",
            created_at=event.provider_at,
        )
    )
    if opt_out:
        await _withdraw_optional_messages(db, conversation, event.provider_at)
    elif content and command_for(content.strip()) == "unlink":
        await unlink_sender(db, conversation, sender)
        if event.provider_at > datetime.now(UTC) - timedelta(hours=24):
            chat = Chat(db, conversation, sender, config)
            await _queue_reply(
                db, event, conversation, chat.say(chat.t("unlink_ack"), "opt_out_ack")
            )
    elif current and not conversation.human_mode:
        await _apply_commerce_command(db, event, conversation, payload)


async def _withdraw_optional_messages(
    db: AsyncSession, conversation: WhatsAppConversation, occurred_at: datetime
) -> None:
    # _store_message owns the verified sender's conversation FOR UPDATE. Even
    # after session/lease expiry the retained grant history identifies the sender;
    # never infer a buyer from a portal phone or choose between different owners.
    config = current_config(settings)
    require_sender(conversation, decrypt_secret(conversation.sender_ciphertext) or "")
    scope = (
        WhatsAppBuyerLink.conversation_id == conversation.id,
        WhatsAppBuyerLink.sender_digest == conversation.sender_digest,
    )
    link = await db.scalar(
        select(WhatsAppBuyerLink)
        .where(*scope, WhatsAppBuyerLink.revoked_at.is_(None))
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if link is None or link.expires_at <= datetime.now(UTC):
        owners = (
            await db.scalars(select(WhatsAppBuyerLink.buyer_id).where(*scope).distinct().limit(2))
        ).all()
        buyer_id = owners[0] if len(owners) == 1 else None
    else:
        buyer_id = link.buyer_id
    if buyer_id is not None:
        await withdraw_consent(
            db,
            buyer_id,
            conversation.sender_digest,
            source="whatsapp_stop",
            occurred_at=occurred_at,
        )

    expires = occurred_at + timedelta(hours=24)
    if expires <= datetime.now(UTC):
        return
    # Same neutral acknowledgement even for unknown, reassigned or expired
    # senders. It confirms receipt, not account existence or recall of an attempt.
    ack = TextMessage(body=message_text(conversation.locale, "stop_ack"))
    key = hashlib.sha256(
        f"opt-out:{conversation.id}:{occurred_at.isoformat()}".encode()
    ).hexdigest()
    await enqueue_with_history(
        db,
        id=uuid4(),
        delivery_key=key,
        phone_number_id=conversation.phone_number_id,
        conversation_id=conversation.id,
        purpose="opt_out_ack",
        payload_kind="text",
        payload_ciphertext=encrypt_secret(ack.model_dump_json()),
        payload_digest=payload_digest(ack, config=config),
        expires_at=expires,
    )


async def _apply_commerce_command(
    db: AsyncSession,
    event: WhatsAppInboundEvent,
    conversation: WhatsAppConversation,
    inbound: dict[str, str],
) -> None:
    config = current_config(settings)
    now = datetime.now(UTC)
    if event.provider_at <= now - timedelta(hours=24):
        return
    chat = Chat(db, conversation, inbound["sender"], config)
    try:
        async with db.begin_nested():
            reply = await chat.route(inbound)
            if reply == "link_account":
                await _queue_link_challenge(db, event, conversation)
            elif reply is not None:
                await _queue_reply(db, event, conversation, reply)
    except HTTPException as error:
        # Roll back the whole command, including its consumption, on rejection.
        await db.refresh(conversation)
        key = error_key(error.detail)
        if key == "relink" or not await chat.linked():
            reply = await chat.menu("relink")
        else:
            if conversation.state == "awaiting_confirmation" and key != "stale":
                await chat.move("cart")
            reply = chat.say(chat.t(key))
        await _queue_reply(db, event, conversation, reply)


async def _queue_reply(db, event, conversation, reply):
    config = current_config(settings)
    if reply.scope in {"service", "checkout_receipt"}:
        return await _queue_linked_reply(db, event, conversation, reply)
    message = reply.message
    await enqueue_with_history(
        db,
        id=uuid4(),
        delivery_key=hashlib.sha256(f"reply:{event.id}".encode()).hexdigest(),
        phone_number_id=event.phone_number_id,
        conversation_id=conversation.id,
        purpose=reply.scope,
        payload_kind=message.kind,
        payload_ciphertext=encrypt_secret(message.model_dump_json()),
        payload_digest=payload_digest(message, config=config),
        expires_at=reply.expires,
    )


async def _queue_linked_reply(
    db: AsyncSession,
    event: WhatsAppInboundEvent,
    conversation: WhatsAppConversation,
    reply: Reply,
) -> None:
    config = current_config(settings)
    authority = await linked_buyer_authority(
        db, conversation, decrypt_secret(conversation.sender_ciphertext) or "", lock=True
    )
    link = await db.scalar(
        select(WhatsAppBuyerLink).where(
            WhatsAppBuyerLink.conversation_id == conversation.id,
            WhatsAppBuyerLink.buyer_id == authority.buyer.id,
            WhatsAppBuyerLink.revoked_at.is_(None),
        )
    )
    if link is None:
        raise HTTPException(404, "WHATSAPP_LINK_UNAVAILABLE")
    await authority.require_current(db)
    # Confirming again is an authorized read of the same durable receipt,
    # not another delivery. Never create a fresh job to retry an unknown POST.
    message = reply.message
    identity = (
        f"final-receipt:{reply.receipt_intent}"
        if reply.receipt_intent is not None
        else f"reply:{event.id}"
    )
    await enqueue_with_history(
        db,
        id=uuid4(),
        delivery_key=hashlib.sha256(identity.encode()).hexdigest(),
        phone_number_id=event.phone_number_id,
        conversation_id=conversation.id,
        link_id=link.id,
        purpose=reply.scope,
        payload_kind=message.kind,
        payload_ciphertext=encrypt_secret(message.model_dump_json()),
        payload_digest=payload_digest(message, config=config),
        expires_at=min(reply.expires, link.expires_at),
    )


async def _apply_status(
    db: AsyncSession, event: WhatsAppInboundEvent, payload: dict[str, str]
) -> bool:
    config = current_config(settings)
    destination = _STATUS.get(payload["type"])
    if destination is None:
        return False
    identity = WhatsAppOutbox.provider_message_id == payload["id"]
    if "attempt" in payload:
        # The signed callback binds this exact committed attempt. A supplied
        # conflicting attempt never falls back to a provider ID or sender alone.
        identity = (WhatsAppOutbox.send_attempt_id == UUID(payload["attempt"])) & or_(
            identity, WhatsAppOutbox.provider_message_id.is_(None)
        )
    receipt = (
        await db.scalars(
            select(WhatsAppOutbox)
            .join(WhatsAppConversation, WhatsAppConversation.id == WhatsAppOutbox.conversation_id)
            .where(
                WhatsAppOutbox.phone_number_id == event.phone_number_id,
                WhatsAppConversation.phone_number_id == event.phone_number_id,
                identity,
                WhatsAppConversation.sender_digest
                == sender_digest(payload["sender"], config=config),
            )
            .with_for_update(of=WhatsAppOutbox)
        )
    ).one_or_none()
    if receipt is None:
        return False
    if receipt.provider_message_id is None:
        if receipt.status not in {"sending", "unknown"}:
            return False
        receipt.provider_message_id = payload["id"]
    event.conversation_id = receipt.conversation_id
    if receipt.status in _UPGRADES[destination]:
        await finish_outbox(
            db,
            receipt,
            destination,
            "provider_delivery_failed" if destination == "failed" else None,
        )
    else:
        await project_receipt(db, receipt)
    return True


class _ClaimExpired(Exception):
    pass


async def _require_fresh_claim(db: AsyncSession, event: WhatsAppInboundEvent) -> datetime:
    now = (await db.execute(select(func.clock_timestamp()))).scalar_one()
    if event.lease_expires_at is None or event.lease_expires_at <= now:
        raise _ClaimExpired
    return now


def _finish_event(event: WhatsAppInboundEvent, outcome: str, now: datetime) -> None:
    event.processed_at = now
    event.payload_ciphertext = None
    event.outcome = outcome
    event.lease_token = None
    event.lease_expires_at = None


async def _apply_one(event_id: UUID, lease: UUID) -> None:
    config = current_config(settings)
    async with async_session() as db, db.begin():
        await policy_lock(db)
        if not await still_current(db):
            return
        event = (
            await db.scalars(
                select(WhatsAppInboundEvent)
                .where(
                    WhatsAppInboundEvent.id == event_id,
                    WhatsAppInboundEvent.lease_token == lease,
                    WhatsAppInboundEvent.lease_expires_at > func.clock_timestamp(),
                    WhatsAppInboundEvent.processed_at.is_(None),
                )
                .with_for_update()
            )
        ).one_or_none()
        if event is None:
            return
        try:
            async with db.begin_nested():
                payload = json.loads(decrypt_secret(event.payload_ciphertext) or "null")
                if not isinstance(payload, dict) or not all(
                    isinstance(v, str) for v in payload.values()
                ):
                    raise ValueError("invalid event")
                if (
                    event.phone_number_id != config.whatsapp_phone_number_id
                    or not config.whatsapp_recipient_allowed(payload["sender"])
                ):
                    outcome = "discarded"
                elif event.event_type == "message":
                    await _store_message(db, event, payload)
                    outcome = "recorded"
                else:
                    outcome = (
                        "reconciled" if await _apply_status(db, event, payload) else "unmatched"
                    )
                await db.flush()
                await _require_fresh_claim(db, event)
        except _ClaimExpired:
            return
        except HTTPException as exc:
            outcome = "dependency_unavailable" if exc.status_code >= 500 else "business_rejected"
        except (ValueError, KeyError, DataError, IntegrityError):
            outcome = "invalid_event"
        except DBAPIError:
            raise
        except Exception as exc:
            # A handler defect must not poison the rest of this claim batch.
            # Its savepoint is already rolled back; don't replay an unknown
            # failure or emit personal payload/exception text.
            outcome = "processing_failed"
            log_event(
                action="whatsapp.event.failed",
                status=500,
                level="ERROR",
                component="whatsapp",
                error_type=type(exc).__name__,
                message="WhatsApp event rejected",
            )
        # Nested rollback expires changed ORM objects. Reload before accessing
        # any of their fields; the parent transaction still owns the event lock.
        await db.refresh(event)
        now = (await db.execute(select(func.clock_timestamp()))).scalar_one()
        retry_delays = (5, 15, 45, 120)
        horizon = event.received_at + timedelta(minutes=5)
        if outcome == "unmatched" and 1 <= event.attempts <= len(retry_delays) and now < horizon:
            event.outcome = "awaiting_receipt"
            event.lease_token = None
            event.lease_expires_at = min(
                now + timedelta(seconds=retry_delays[event.attempts - 1]), horizon
            )
        else:
            _finish_event(event, outcome, now)


async def process_whatsapp_batch() -> int:
    config = current_config(settings)
    if config.whatsapp_configuration_issue is not None:
        return 0
    lease = uuid4()
    async with async_session() as db, db.begin():
        now = (await db.execute(select(func.clock_timestamp()))).scalar_one()
        rows = (
            await db.scalars(
                select(WhatsAppInboundEvent)
                .where(
                    WhatsAppInboundEvent.phone_number_id == config.whatsapp_phone_number_id,
                    WhatsAppInboundEvent.processed_at.is_(None),
                    or_(
                        WhatsAppInboundEvent.lease_expires_at.is_(None),
                        WhatsAppInboundEvent.lease_expires_at <= now,
                    ),
                )
                .order_by(WhatsAppInboundEvent.provider_at, WhatsAppInboundEvent.id)
                .limit(_BATCH)
                .with_for_update(skip_locked=True)
            )
        ).all()
        event_ids = []
        for row in rows:
            deferred = row.outcome == "awaiting_receipt"
            if (
                row.attempts >= 5
                or row.received_at <= now - timedelta(days=7)
                or (deferred and row.received_at <= now - timedelta(minutes=5))
            ):
                _finish_event(row, "unmatched" if deferred else "expired", now)
                continue
            row.lease_token = lease
            row.lease_expires_at = now + timedelta(seconds=120)
            row.attempts += 1
            event_ids.append(row.id)
    if event_ids and config.whatsapp_flow_configuration_valid:
        # The worker is a separate process: never depend on an Admin API cache
        # to show a qualified Flow. Metadata reads precede business transactions.
        await refresh_evidence(config)
    for event_id in event_ids:
        try:
            await _apply_one(event_id, lease)
        except DBAPIError as exc:
            # PostgreSQL aborted all effects in this transaction. Only an
            # explicitly retryable conflict keeps its bounded lease for replay.
            if getattr(exc.orig, "sqlstate", None) not in {"40001", "40P01", "55P03"}:
                raise
    return len(event_ids)


async def _retire_expired_rows() -> None:
    await retire_expired_rows()


async def whatsapp_worker_loop() -> None:
    while True:
        try:
            # Local erasure is independent of sending and of bad inbound work.
            await _retire_expired_rows()
            async with channel_context():
                if current_config(settings).whatsapp_configuration_issue is None:
                    await process_whatsapp_batch()
                    await fanout_campaign_batch()
                    await dispatch_service_replies()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log_event(
                action="whatsapp.worker.failed",
                status=500,
                level="ERROR",
                component="whatsapp",
                error_type=type(exc).__name__,
                message="WhatsApp queue cycle failed",
            )
        await asyncio.sleep(5)
