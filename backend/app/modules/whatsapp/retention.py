"""Bounded, local-only erasure. Keep durable evidence and never send, confirm or revoke."""

from datetime import timedelta

from sqlalchemy import case, delete, func, or_, select, text, update

from app.platform.database.database import async_session

from .models import (
    WhatsAppAction as Action,
)
from .models import (
    WhatsAppBuyerLink as Link,
)
from .models import (
    WhatsAppCheckoutIntent as Intent,
)
from .models import (
    WhatsAppConversation as Conversation,
)
from .models import (
    WhatsAppInboundEvent as Event,
)
from .models import (
    WhatsAppLinkChallenge as Challenge,
)
from .models import (
    WhatsAppMessage as Message,
)
from .models import (
    WhatsAppOutbox as Outbox,
)
from .receipts import finish_outbox

_BATCH = 25
_UNSENT = ("queued", "claimed")


def _batch(key, *criteria, order):
    return (
        select(key)
        .where(*criteria)
        .order_by(order, key)
        .limit(_BATCH)
        .with_for_update(skip_locked=True)
    )


async def _retire_temporary(db, now):
    expired_link = or_(Link.expires_at <= now, Link.revoked_at.is_not(None))
    await db.execute(
        update(Link)
        .where(
            Link.id.in_(
                _batch(
                    Link.id,
                    Link.session_ciphertext.is_not(None),
                    expired_link,
                    order=Link.expires_at,
                )
            )
        )
        .values(session_ciphertext=None)
    )
    # Hash-only challenges have at most ten minutes of usefulness. Allow ten
    # additional minutes of inert replay diagnostics, then delete the hash.
    await db.execute(
        delete(Challenge).where(
            Challenge.challenge_hash.in_(
                _batch(
                    Challenge.challenge_hash,
                    Challenge.expires_at <= now - timedelta(minutes=10),
                    order=Challenge.expires_at,
                )
            )
        )
    )
    await db.execute(
        update(Action)
        .where(
            Action.action_hash.in_(
                _batch(
                    Action.action_hash,
                    Action.context_ciphertext.is_not(None),
                    or_(
                        Action.expires_at <= now,
                        Action.consumed_at.is_not(None),
                        Action.link_id.in_(select(Link.id).where(expired_link)),
                    ),
                    order=Action.expires_at,
                )
            )
        )
        .values(context_ciphertext=None)
    )
    # Do not delete even an expired intent. The order FK, unique operation key,
    # and successful confirmation's action/result binding are replay evidence.
    await db.execute(
        update(Intent)
        .where(
            Intent.id.in_(
                _batch(
                    Intent.id,
                    Intent.snapshot_ciphertext.is_not(None),
                    or_(
                        Intent.expires_at <= now,
                        Intent.order_id.is_not(None),
                        Intent.rejection_code.is_not(None),
                        Intent.link_id.in_(select(Link.id).where(expired_link)),
                    ),
                    order=Intent.expires_at,
                )
            )
        )
        .values(snapshot_ciphertext=None)
    )


async def _retire_outbox(db, now):
    expired_unsent = (
        Outbox.status.in_(_UNSENT)
        & Outbox.send_attempt_id.is_(None)
        & (Outbox.expires_at <= now)
        & (Outbox.lease_expires_at.is_(None) | (Outbox.lease_expires_at <= now))
    )
    abandoned = (Outbox.status == "sending") & (Outbox.lease_expires_at <= now)
    terminal_payload = ~Outbox.status.in_((*_UNSENT, "sending")) & Outbox.payload_ciphertext.is_not(
        None
    )
    query = (
        select(Outbox)
        .join(Conversation, Conversation.id == Outbox.conversation_id)
        .where(or_(expired_unsent, abandoned, terminal_payload))
        .order_by(Outbox.expires_at, Outbox.id)
        .limit(_BATCH)
        .with_for_update(of=Conversation, skip_locked=True)
    )
    for row in await db.scalars(query):
        locked = await db.scalar(
            select(Outbox)
            .where(
                Outbox.id == row.id,
                or_(expired_unsent, abandoned, terminal_payload),
            )
            .with_for_update(skip_locked=True)
            .execution_options(populate_existing=True)
        )
        if locked is None:
            continue
        if locked.status == "sending":
            await finish_outbox(db, locked, "unknown", "dispatch_unconfirmed")
        elif locked.status in _UNSENT:
            await finish_outbox(db, locked, "cancelled", "expired")
        else:
            await finish_outbox(db, locked, locked.status, locked.error_code)


async def _retire_history(db, now):
    inactive = or_(Event.lease_token.is_(None), Event.lease_expires_at <= now)
    stale_deferred = (Event.outcome == "awaiting_receipt") & (
        Event.received_at <= now - timedelta(minutes=5)
    )
    await db.execute(
        update(Event)
        .where(
            Event.id.in_(
                _batch(
                    Event.id,
                    inactive,
                    Event.payload_ciphertext.is_not(None),
                    or_(Event.received_at <= now - timedelta(days=7), stale_deferred),
                    order=Event.received_at,
                )
            )
        )
        .values(
            payload_ciphertext=None,
            processed_at=func.coalesce(Event.processed_at, now),
            outcome=case((Event.outcome == "awaiting_receipt", "unmatched"), else_="expired"),
            lease_token=None,
            lease_expires_at=None,
        )
    )
    old = now - timedelta(days=30)
    await db.execute(
        update(Message)
        .where(
            Message.id.in_(
                _batch(
                    Message.id,
                    Message.content_ciphertext.is_not(None),
                    Message.created_at <= old,
                    order=Message.created_at,
                )
            )
        )
        .values(content_ciphertext=None)
    )
    ids = (
        await db.scalars(
            _batch(Event.id, inactive, Event.received_at <= old, order=Event.received_at)
        )
    ).all()
    if ids:
        await db.execute(update(Message).where(Message.event_id.in_(ids)).values(event_id=None))
        await db.execute(delete(Event).where(Event.id.in_(ids)))
    # A human/assigned conversation or uncertain send may still need investigation.
    # Otherwise use the keyed sender identifier only. A new verified inbound
    # restores the encrypted address, never an inferred account or live grant.
    needed = (
        select(Link.id)
        .where(
            Link.conversation_id == Conversation.id,
            Link.revoked_at.is_(None),
            Link.expires_at > now,
        )
        .exists(),
        select(Outbox.id)
        .where(
            Outbox.conversation_id == Conversation.id,
            Outbox.status.in_((*_UNSENT, "sending", "unknown")),
        )
        .exists(),
        select(Message.id)
        .where(Message.conversation_id == Conversation.id, Message.content_ciphertext.is_not(None))
        .exists(),
        select(Intent.id)
        .where(Intent.conversation_id == Conversation.id, Intent.snapshot_ciphertext.is_not(None))
        .exists(),
    )
    await db.execute(
        update(Conversation)
        .where(
            Conversation.id.in_(
                _batch(
                    Conversation.id,
                    Conversation.sender_ciphertext.is_not(None),
                    Conversation.last_activity_at <= old,
                    Conversation.human_mode.is_(False),
                    Conversation.assignee_id.is_(None),
                    *(~q for q in needed),
                    order=Conversation.last_activity_at,
                )
            )
        )
        .values(sender_ciphertext=None)
    )


async def retire_expired_rows() -> None:
    async with async_session() as db, db.begin():
        # Disabled workers may start on an older or not-yet-migrated DB. Probe
        # the completion schema capability, not a brittle equality to Alembic head.
        available = await db.scalar(
            text("""
            SELECT EXISTS (SELECT 1 FROM pg_attribute
            WHERE attrelid = to_regclass('whatsapp_actions') AND attname = 'context_ciphertext'
            AND NOT attisdropped)
        """)
        )
        if not available:
            return
        now = (await db.execute(select(func.clock_timestamp()))).scalar_one()
        await _retire_outbox(db, now)
        await _retire_temporary(db, now)
        await _retire_history(db, now)
