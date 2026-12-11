"""Durable dispatch for service replies and opted-in order updates."""

import asyncio
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import TypeAdapter, ValidationError
from sqlalchemy import or_, select, update

from app.modules.buyers.public import User
from app.platform.auth.policy import policy_lock, require_permissions
from app.platform.database.database import async_session
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret

from .authority import linked_buyer_authority
from .models import WhatsAppBuyerLink, WhatsAppConversation, WhatsAppMessage, WhatsAppOutbox
from .order_updates import render_order_update
from .provider import SendResult, WhatsAppProviderClient
from .schemas import ButtonsMessage, ListMessage, TextMessage

_ServicePayload = TypeAdapter(TextMessage | ButtonsMessage | ListMessage)
_WINDOW = timedelta(hours=24)
_LEASE = timedelta(seconds=120)


async def _dispatch_one(provider: WhatsAppProviderClient) -> bool:
    async with async_session() as db, db.begin():
        now = datetime.now(UTC)
        await policy_lock(db)
        row = await db.scalar(
            select(WhatsAppOutbox)
            .join(WhatsAppConversation, WhatsAppConversation.id == WhatsAppOutbox.conversation_id)
            .where(
                WhatsAppOutbox.phone_number_id == settings.whatsapp_phone_number_id,
                WhatsAppOutbox.purpose.in_(("service", "staff", "order_updates")),
                or_(
                    WhatsAppOutbox.status == "queued",
                    (WhatsAppOutbox.status == "claimed") & (WhatsAppOutbox.lease_expires_at <= now),
                ),
                WhatsAppOutbox.due_at <= now,
                WhatsAppOutbox.send_attempt_id.is_(None),
            )
            .order_by(WhatsAppOutbox.due_at, WhatsAppOutbox.id)
            .limit(1)
            .with_for_update(of=WhatsAppConversation, skip_locked=True)
        )
        if row is None:
            return False
        await db.refresh(row, with_for_update=True)
        if row.status not in ("queued", "claimed") or row.send_attempt_id is not None:
            return True
        conversation = await db.get(WhatsAppConversation, row.conversation_id)
        recipient = decrypt_secret(conversation.sender_ciphertext) if conversation else None
        now = datetime.now(UTC)
        if (
            conversation is None
            or conversation.phone_number_id != row.phone_number_id
            or conversation.human_mode != (row.purpose == "staff")
            or conversation.last_inbound_at is None
            or conversation.last_inbound_at + _WINDOW <= now
            or row.expires_at <= now
            or row.attempts >= 5
            or not settings.whatsapp_recipient_allowed(recipient or "")
            or recipient is None
        ):
            row.status = "cancelled"
            row.error_code = "service_window_or_access"
            row.payload_ciphertext = None
            return True
        try:
            if row.purpose == "staff":
                assignee = (
                    await db.get(User, conversation.assignee_id)
                    if conversation.assignee_id
                    else None
                )
                if assignee is None or assignee.status != "active":
                    raise HTTPException(403)
                await require_permissions(
                    assignee, db, "business.settings.manage", "buyers.read", "orders.manage"
                )
            grant = None
            if row.link_id is not None:
                link = await db.get(WhatsAppBuyerLink, row.link_id)
                if link is None or link.conversation_id != conversation.id or link.revoked_at:
                    raise HTTPException(404)
                grant = await linked_buyer_authority(db, conversation, recipient, lock=False)
            if row.purpose == "order_updates":
                if grant is None or row.payload_kind != "order_event":
                    raise HTTPException(403)
                payload = await render_order_update(db, row, conversation, grant)
                if payload is None:
                    raise HTTPException(403)
            else:
                payload = _ServicePayload.validate_json(
                    decrypt_secret(row.payload_ciphertext) or ""
                )
                if payload.kind != row.payload_kind:
                    raise ValueError("stored payload kind mismatch")
        except HTTPException:
            row.status = "cancelled"
            row.error_code = "service_window_or_access"
            row.payload_ciphertext = None
            return True
        except (ValidationError, ValueError):
            row.status = "failed"
            row.error_code = "invalid_message"
            row.payload_ciphertext = None
            return True

        row.status = "sending"
        row.attempts += 1
        attempt = uuid4()
        row.send_attempt_id = attempt
        row.lease_token = attempt
        row.lease_expires_at = now + _LEASE
        row_id = row.id

    # The sending record is committed before any provider call. An interruption
    # leaves it fenced for terminal unknown recovery, never eligible for retry.
    try:
        result = await provider.send(recipient, payload)
    except asyncio.CancelledError:
        # The expiry sweep can finish this attempt even after process death.
        raise
    except Exception:
        result = SendResult("unknown", error="dispatch_unconfirmed")
    await _finalize(row_id, attempt, result)
    return True


async def _finalize(row_id: UUID, attempt: UUID, result: SendResult) -> None:
    async with async_session() as db, db.begin():
        row = await db.get(WhatsAppOutbox, row_id, with_for_update=True)
        if (
            row is None
            or row.send_attempt_id != attempt
            or row.status not in ("sending", "unknown")
        ):
            return
        row.lease_token = None
        row.lease_expires_at = None
        row.payload_ciphertext = None
        row.error_code = result.error
        if result.status == "accepted" and result.message_id:
            row.status = "accepted"
            row.provider_message_id = result.message_id
        elif result.status == "confirmed_rejection" and row.status == "sending":
            row.status = "failed"
        else:
            row.status = "unknown"
        await db.execute(
            update(WhatsAppMessage)
            .where(WhatsAppMessage.outbox_id == row.id)
            .values(
                status=row.status,
                provider_message_id=row.provider_message_id,
                error_code=row.error_code,
            )
        )


async def dispatch_service_replies(*, test_provider: WhatsAppProviderClient | None = None) -> int:
    if settings.whatsapp_configuration_issue is not None:
        return 0
    if test_provider is not None and settings.environment.lower() != "test":
        raise ValueError("WhatsApp test dispatch requires the test environment")
    provider = test_provider or WhatsAppProviderClient(settings)
    completed = 0
    for _ in range(25):
        if not await _dispatch_one(provider):
            break
        completed += 1
    return completed
