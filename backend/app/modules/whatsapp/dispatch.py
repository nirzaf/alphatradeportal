"""Durable dispatch for service replies and opted-in order updates."""

import asyncio
import hashlib
import hmac
import re
from datetime import timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import TypeAdapter, ValidationError
from sqlalchemy import func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.policy import policy_lock
from app.platform.database.database import async_session
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret

from .actions import resolve_action
from .authority import linked_buyer_authority, sender_digest
from .campaigns import render_campaign_delivery
from .control import current as current_config
from .control import dispatch_current, still_current
from .flows import validate_flow_launch
from .messages import text as message_text
from .messages import validate_public_reply
from .models import WhatsAppConversation, WhatsAppLinkChallenge, WhatsAppOutbox
from .order_updates import OrderReadBusy, render_order_update
from .persistence import payload_digest
from .pilot import render_pilot
from .provider import SendResult, WhatsAppProviderClient
from .qualification import refresh_evidence
from .receipts import finish_outbox, project_receipt
from .schemas import (
    ButtonsMessage,
    FlowMessage,
    ImageMessage,
    ListMessage,
    TemplateMessage,
    TextMessage,
)
from .staff_dispatch import read_staff_reply
from .templates import template_inventory

_ServicePayload = TypeAdapter(
    TextMessage | ButtonsMessage | ListMessage | ImageMessage | FlowMessage
)
_WINDOW = timedelta(hours=24)
_LEASE = timedelta(seconds=120)


async def _check_prompt(db, row, conversation, recipient, payload):
    if isinstance(payload, ButtonsMessage):
        tokens = [button.id for button in payload.buttons]
    elif isinstance(payload, ListMessage):
        tokens = [item.id for item in payload.rows]
    else:
        tokens = []
    for token in tokens:
        action = await resolve_action(db, conversation, recipient, token)
        if action.replay or (action.row.link_id is not None and action.row.link_id != row.link_id):
            raise HTTPException(403)
    if isinstance(payload, TextMessage) and "#whatsapp-link=" in payload.body:
        match = re.search(r"#whatsapp-link=([A-Za-z0-9_-]{43})\Z", payload.body)
        if not match or not await db.scalar(
            select(WhatsAppLinkChallenge.challenge_hash).where(
                WhatsAppLinkChallenge.challenge_hash
                == hashlib.sha256(match[1].encode()).hexdigest(),
                WhatsAppLinkChallenge.conversation_id == conversation.id,
                WhatsAppLinkChallenge.consumed_at.is_(None),
                WhatsAppLinkChallenge.expires_at > func.clock_timestamp(),
            )
        ):
            raise HTTPException(403)


async def _authorized_payload(db: AsyncSession, row, conversation, recipient, *, inventory=None):
    config = current_config(settings)
    if not hmac.compare_digest(conversation.sender_digest, sender_digest(recipient, config=config)):
        raise HTTPException(403)
    if row.purpose != "opt_out_ack" and conversation.human_mode != (
        row.purpose in {"staff", "handover_ack"}
    ):
        raise HTTPException(403)
    grant = None
    if row.link_id is not None:
        grant = await linked_buyer_authority(
            db, conversation, recipient, lock=True, expected_link_id=row.link_id
        )
    if row.purpose == "pilot_test":
        if grant is None or row.payload_kind != "template":
            raise HTTPException(403)
        payload = await render_pilot(db, row, inventory)
    elif row.purpose == "marketing":
        if grant is None or row.payload_kind != "template":
            raise HTTPException(403)
        payload = await render_campaign_delivery(db, row, conversation, recipient, inventory)
    elif row.purpose == "order_updates":
        if grant is None or row.payload_kind not in (
            "order_event",
            "order_preflight",
            "order_template",
        ):
            raise HTTPException(403)
        preflight = row.payload_kind == "order_preflight"
        payload = await render_order_update(db, row, conversation, grant, inventory=inventory)
        if payload is None:
            if preflight and row.payload_kind == "order_template":
                await grant.require_current(db)
                return None  # approval-bound work, claimed in a separate transaction
            raise HTTPException(403)
    else:
        raw = decrypt_secret(row.payload_ciphertext) or ""
        if row.purpose == "staff":
            if conversation.assignee_id is None:
                raise HTTPException(403)
            payload = await read_staff_reply(db, conversation, raw)
        elif row.purpose == "checkout_receipt":
            if grant is None or row.payload_digest is None:
                raise HTTPException(403)
            payload = TextMessage.model_validate_json(raw)
        elif row.purpose == "public_menu":
            payload = _ServicePayload.validate_json(raw)
            if row.link_id is not None or not validate_public_reply(conversation, payload, config):
                raise HTTPException(403)
            await _check_prompt(db, row, conversation, recipient, payload)
        elif row.purpose == "handover_ack":
            payload = TextMessage.model_validate_json(raw)
            if row.link_id is not None or payload.body != message_text(
                conversation.locale, "handover_ack"
            ):
                raise HTTPException(403)
        elif row.purpose == "opt_out_ack":
            if row.link_id is not None:
                raise HTTPException(403)
            payload = TextMessage.model_validate_json(raw)
        else:
            payload = _ServicePayload.validate_json(raw)
            if isinstance(payload, ImageMessage) and grant is None:
                raise HTTPException(403)
            if isinstance(payload, FlowMessage) and (
                grant is None
                or not await validate_flow_launch(db, conversation, recipient, payload)
            ):
                raise HTTPException(403)
            await _check_prompt(db, row, conversation, recipient, payload)
        if payload.kind != row.payload_kind or (
            row.payload_digest is not None
            and not hmac.compare_digest(row.payload_digest, payload_digest(payload, config=config))
        ):
            raise ValueError("stored payload identity mismatch")
    if grant is not None:
        await grant.require_current(db)
    return payload


async def _dispatch_one(provider: WhatsAppProviderClient) -> bool:
    config = current_config(settings)
    if config.whatsapp_configuration_issue is not None:
        return False
    async with async_session() as db, db.begin():
        await policy_lock(db)
        now = (await db.execute(select(func.clock_timestamp()))).scalar_one()
        cooling = (
            select(WhatsAppOutbox.id)
            .where(
                WhatsAppOutbox.phone_number_id == config.whatsapp_phone_number_id,
                # Literal fixed predicate matches the partial index even on a
                # PostgreSQL generic plan. The number and clock stay bound.
                text("status='failed' AND error_code='rate_limited'"),
                WhatsAppOutbox.due_at > now,
            )
            .exists()
        )
        if not await still_current(db) or await db.scalar(select(cooling)):
            return False
        # Peek without holding any transaction over read-only provider I/O.
        statement = (
            select(WhatsAppOutbox)
            .join(WhatsAppConversation, WhatsAppConversation.id == WhatsAppOutbox.conversation_id)
            .where(
                WhatsAppOutbox.phone_number_id == config.whatsapp_phone_number_id,
                WhatsAppOutbox.purpose.in_(
                    (
                        "service",
                        "staff",
                        "order_updates",
                        "pilot_test",
                        "marketing",
                        "opt_out_ack",
                        "handover_ack",
                        "public_menu",
                        "checkout_receipt",
                    )
                ),
                or_(
                    WhatsAppOutbox.status == "queued",
                    (WhatsAppOutbox.status == "claimed") & (WhatsAppOutbox.lease_expires_at <= now),
                ),
                WhatsAppOutbox.due_at <= now,
                WhatsAppOutbox.send_attempt_id.is_(None),
            )
            .order_by(WhatsAppOutbox.due_at, WhatsAppOutbox.id)
            .limit(1)
        )
        candidate = await db.scalar(statement)
        if candidate is None:
            return False
        candidate_id, kind, purpose = candidate.id, candidate.payload_kind, candidate.purpose
    inventory = None
    test_provider = provider if config.environment.lower() == "test" else None
    if purpose in ("pilot_test", "marketing") or (
        purpose == "order_updates" and kind in ("order_preflight", "order_template")
    ):
        inventory = await template_inventory(config, test_provider=test_provider, fresh=True)
    if purpose == "pilot_test" or kind == "flow":
        await refresh_evidence(config, test_provider=test_provider)
    async with async_session() as db, db.begin():
        await policy_lock(db)
        now = (await db.execute(select(func.clock_timestamp()))).scalar_one()
        if not await still_current(db) or await db.scalar(select(cooling)):
            return False
        row = await db.scalar(
            statement.where(WhatsAppOutbox.id == candidate_id).with_for_update(
                of=WhatsAppConversation, skip_locked=True
            )
        )
        if row is None:
            return False
        await db.refresh(row, with_for_update=True)
        if row.status not in ("queued", "claimed") or row.send_attempt_id is not None:
            return True
        conversation = await db.get(WhatsAppConversation, row.conversation_id)
        recipient = decrypt_secret(conversation.sender_ciphertext) if conversation else None
        window_required = not (
            purpose in ("pilot_test", "marketing")
            or purpose == "order_updates"
            and kind in ("order_preflight", "order_template")
        )
        if (
            conversation is None
            or conversation.phone_number_id != row.phone_number_id
            or (
                window_required
                and (
                    conversation.last_inbound_at is None
                    or conversation.last_inbound_at + _WINDOW <= now
                )
            )
            or row.expires_at <= now
            or row.attempts >= 5
            or not config.whatsapp_recipient_allowed(recipient or "")
            or recipient is None
        ):
            await finish_outbox(db, row, "cancelled", "service_window_or_access")
            return True
        try:
            payload = await _authorized_payload(
                db, row, conversation, recipient, inventory=inventory
            )
            if payload is None:
                return True
            now = (await db.execute(select(func.clock_timestamp()))).scalar_one()
            if row.expires_at <= now or (
                not isinstance(payload, TemplateMessage)
                and (
                    not conversation.last_inbound_at
                    or conversation.last_inbound_at + _WINDOW <= now
                )
            ):
                raise HTTPException(403)
        except OrderReadBusy:
            # No send attempt exists. Recheck the entire grant, consent and
            # latest status on a later worker pass, within the original TTL.
            row.due_at = min(row.expires_at, now + timedelta(seconds=1))
            return True
        except HTTPException as exc:
            if exc.detail == "WA_TEMPLATE_UNAVAILABLE":
                await finish_outbox(db, row, "failed", "WA_TEMPLATE_UNAVAILABLE")
                return True
            await finish_outbox(db, row, "cancelled", "service_window_or_access")
            return True
        except (ValidationError, ValueError):
            await finish_outbox(db, row, "failed", "invalid_message")
            return True

        row.status = "sending"
        row.attempts += 1
        attempt = uuid4()
        row.send_attempt_id = attempt
        row.lease_token = attempt
        row.lease_expires_at = now + _LEASE
        row_id = row.id
        number = row.phone_number_id
        await project_receipt(db, row)

    # The sending record is committed before any provider call. An interruption
    # leaves it fenced for terminal unknown recovery, never eligible for retry.
    try:
        if (
            not await dispatch_current()
            or config.whatsapp_phone_number_id != number
            or not config.whatsapp_recipient_allowed(recipient)
            or (purpose == "marketing" and not config.whatsapp_marketing_enabled)
        ):
            result = SendResult("confirmed_rejection", error="recipient_not_authorized")
        else:
            result = await provider.send(recipient, payload, attempt_id=attempt)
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
        if row is None or row.send_attempt_id != attempt:
            return
        if row.status not in {"sending", "unknown"}:
            # A verified delivered/read/failed receipt is newer evidence than a
            # late POST response. Don't reset projections or retry cooldowns.
            return
        if (
            result.status == "accepted"
            and result.message_id
            and (row.provider_message_id is None or row.provider_message_id == result.message_id)
        ):
            row.provider_message_id = result.message_id
            await finish_outbox(db, row, "accepted", None)
        elif result.status == "confirmed_rejection":
            seconds = result.retry_after_seconds
            if result.error == "rate_limited" and type(seconds) is int and 1 <= seconds <= 3600:
                now = (await db.execute(select(func.clock_timestamp()))).scalar_one()
                row.due_at = now + timedelta(seconds=seconds)
            await finish_outbox(db, row, "failed", result.error)
        else:
            await finish_outbox(db, row, "unknown", result.error or "dispatch_unconfirmed")


async def dispatch_service_replies(*, test_provider: WhatsAppProviderClient | None = None) -> int:
    config = current_config(settings)
    if config.whatsapp_configuration_issue is not None:
        return 0
    if test_provider is not None and config.environment.lower() != "test":
        raise ValueError("WhatsApp test dispatch requires the test environment")
    provider = test_provider or WhatsAppProviderClient(config)
    completed = 0
    for _ in range(25):
        if not await _dispatch_one(provider):
            break
        completed += 1
    return completed
