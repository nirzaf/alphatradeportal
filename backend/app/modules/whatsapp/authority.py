"""Authorize explicit account linking against the live Buyer session and phone."""

import hashlib
import hmac
import re
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import func, or_, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.admin_client import AuthAuditLog
from app.platform.auth.buyer_commerce_authority import BuyerCommerceAuthority
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.normal_session import lock_normal_session, recheck_normal_session
from app.platform.auth.policy import policy_lock
from app.platform.settings.config import Settings, settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

from .control import current as current_config
from .control import still_current
from .models import (
    WhatsAppAction,
    WhatsAppBuyerLink,
    WhatsAppCampaignRecipient,
    WhatsAppCheckoutIntent,
    WhatsAppConsent,
    WhatsAppConversation,
    WhatsAppLinkChallenge,
    WhatsAppMessage,
    WhatsAppOutbox,
)


def sender_digest(sender: str, *, config: Settings) -> str:
    return hmac.new(
        config.runtime_settings_encryption_key.encode(),
        f"whatsapp-sender\0{config.whatsapp_phone_number_id}\0{sender}".encode(),
        hashlib.sha256,
    ).hexdigest()


def _unavailable() -> HTTPException:
    return HTTPException(404, detail="WHATSAPP_LINK_UNAVAILABLE")


def require_sender(conversation: WhatsAppConversation, sender: str) -> None:
    config = current_config(settings)
    if (
        not config.whatsapp_recipient_allowed(sender)
        or conversation.phone_number_id != config.whatsapp_phone_number_id
        or not hmac.compare_digest(conversation.sender_digest, sender_digest(sender, config=config))
        or decrypt_secret(conversation.sender_ciphertext) != sender
    ):
        raise _unavailable()


async def cancel_unsent(db: AsyncSession, *scope) -> None:
    """Caller owns the conversation lock. Never recall an in-flight attempt."""
    cancelled_ids = (
        update(WhatsAppOutbox)
        .where(
            *scope,
            WhatsAppOutbox.status.in_(("queued", "claimed")),
            WhatsAppOutbox.send_attempt_id.is_(None),
        )
        .values(
            status="cancelled", payload_ciphertext=None, lease_token=None, lease_expires_at=None
        )
        .returning(WhatsAppOutbox.id)
        .cte("newly_cancelled")
    )
    await db.execute(
        update(WhatsAppMessage)
        .where(
            WhatsAppMessage.outbox_id.in_(select(cancelled_ids.c.id)),
            WhatsAppMessage.direction == "outbound",
        )
        .values(status="cancelled", content_ciphertext=None)
    )


async def consent_rows(db: AsyncSession, buyer_id: int, digest: str, *, lock: bool):
    query = (
        select(WhatsAppConsent)
        .where(WhatsAppConsent.buyer_id == buyer_id, WhatsAppConsent.sender_digest == digest)
        .order_by(WhatsAppConsent.purpose)
        .execution_options(populate_existing=True)
    )
    return {
        row.purpose: row for row in await db.scalars(query.with_for_update() if lock else query)
    }


def consent_enabled(row: WhatsAppConsent | None) -> bool:
    return bool(row is not None and row.granted_at is not None and row.revoked_at is None)


async def cancel_optional(db: AsyncSession, buyer_id: int, digest: str, purposes: set[str]) -> None:
    """Cancel only work not handed off to the provider, including not-yet-enqueued recipients."""
    if not purposes:
        return
    links = select(WhatsAppBuyerLink.id).where(
        WhatsAppBuyerLink.buyer_id == buyer_id, WhatsAppBuyerLink.sender_digest == digest
    )
    await cancel_unsent(db, WhatsAppOutbox.link_id.in_(links), WhatsAppOutbox.purpose.in_(purposes))
    if "marketing" in purposes:
        cancelled = select(WhatsAppOutbox.id).where(
            WhatsAppOutbox.link_id.in_(links),
            WhatsAppOutbox.purpose == "marketing",
            WhatsAppOutbox.status == "cancelled",
            WhatsAppOutbox.send_attempt_id.is_(None),
        )
        await db.execute(
            update(WhatsAppCampaignRecipient)
            .where(
                WhatsAppCampaignRecipient.link_id.in_(links),
                WhatsAppCampaignRecipient.buyer_id == buyer_id,
                WhatsAppCampaignRecipient.status.in_(("queued", "enqueued")),
                or_(
                    WhatsAppCampaignRecipient.outbox_id.is_(None),
                    WhatsAppCampaignRecipient.outbox_id.in_(cancelled),
                ),
            )
            .values(status="cancelled")
        )


async def withdraw_consent(
    db: AsyncSession,
    buyer_id: int,
    digest: str,
    *,
    source: str,
    occurred_at: datetime | None = None,
) -> None:
    """Under the sender conversation lock, preserve later explicit grants and unrelated versions."""
    rows = await consent_rows(db, buyer_id, digest, lock=True)
    next_version = max((row.version for row in rows.values()), default=0) + 1
    now = datetime.now(UTC)
    cancel = set()
    for purpose in ("order_updates", "marketing"):
        row = rows.get(purpose)
        if row is not None and consent_enabled(row):
            if (
                occurred_at is not None
                and row.granted_at is not None
                and row.granted_at > occurred_at
            ):
                continue
            row.revoked_at, row.source, row.version = now, source, next_version
        cancel.add(purpose)
    await cancel_optional(db, buyer_id, digest, cancel)


async def advance_conversation(
    db: AsyncSession, conversation: WhatsAppConversation, *, state: str
) -> None:
    """Under the conversation lock, retire superseded UI; keep completed receipts and the cart."""
    conversation.version += 1
    conversation.state = state
    await db.execute(
        update(WhatsAppAction)
        .where(
            WhatsAppAction.conversation_id == conversation.id, WhatsAppAction.consumed_at.is_(None)
        )
        .values(consumed_at=func.clock_timestamp(), context_ciphertext=None)
    )
    await db.execute(
        update(WhatsAppCheckoutIntent)
        .where(
            WhatsAppCheckoutIntent.conversation_id == conversation.id,
            WhatsAppCheckoutIntent.order_id.is_(None),
            WhatsAppCheckoutIntent.snapshot_ciphertext.is_not(None),
        )
        .values(snapshot_ciphertext=None, rejection_code="WHATSAPP_CHECKOUT_STALE")
    )
    await cancel_unsent(
        db,
        WhatsAppOutbox.conversation_id == conversation.id,
        WhatsAppOutbox.link_id.is_not(None),
        WhatsAppOutbox.purpose == "service",
    )


async def lock_owner_conversations(db: AsyncSession, buyer_id: int, include: UUID | None = None):
    # Fence distinct portal sessions linking the same buyer, including first link
    # (there may not be a link row to lock). No portal row before commerce pricing locks.
    await db.execute(select(func.pg_advisory_xact_lock(18718, func.hashint8(buyer_id))))
    active = select(WhatsAppBuyerLink.conversation_id).where(
        WhatsAppBuyerLink.buyer_id == buyer_id, WhatsAppBuyerLink.revoked_at.is_(None)
    )
    rows = await db.scalars(
        select(WhatsAppConversation)
        .where(or_(WhatsAppConversation.id.in_(active), WhatsAppConversation.id == include))
        .order_by(WhatsAppConversation.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    return {row.id: row for row in rows}


async def revoke_link(
    db: AsyncSession, conversation: WhatsAppConversation, link: WhatsAppBuyerLink
) -> None:
    """Caller holds both conversation and link locks, in that order."""
    link.revoked_at = datetime.now(UTC)
    link.version += 1
    link.session_ciphertext = None
    await withdraw_consent(db, link.buyer_id, link.sender_digest, source="whatsapp_unlink")
    await advance_conversation(
        db, conversation, state="human" if conversation.human_mode else "unlinked"
    )
    await cancel_unsent(db, WhatsAppOutbox.link_id == link.id)
    await db.execute(
        update(WhatsAppLinkChallenge)
        .where(
            WhatsAppLinkChallenge.conversation_id == conversation.id,
            WhatsAppLinkChallenge.consumed_at.is_(None),
        )
        .values(consumed_at=func.clock_timestamp())
    )
    db.add(
        AuthAuditLog(
            auth_user_id=link.auth_subject,
            portal_user_id=link.buyer_id,
            event_type="whatsapp_unlinked",
            outcome="success",
        )
    )


async def unlink_sender(db: AsyncSession, conversation: WhatsAppConversation, sender: str) -> None:
    """Signed channel unlink is restrictive only; an expired session is not an obstacle."""
    await policy_lock(db)
    await db.refresh(conversation, with_for_update=True)
    require_sender(conversation, sender)
    link = await db.scalar(
        select(WhatsAppBuyerLink)
        .where(
            WhatsAppBuyerLink.conversation_id == conversation.id,
            WhatsAppBuyerLink.sender_digest == conversation.sender_digest,
            WhatsAppBuyerLink.revoked_at.is_(None),
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if link:
        await revoke_link(db, conversation, link)


async def verified_buyer_phone(
    db: AsyncSession, buyer: AuthenticatedUser, identity: dict[str, Any], *, lock: bool
) -> tuple[str, datetime]:
    config = current_config(settings)
    if config.whatsapp_configuration_issue is not None:
        raise _unavailable()
    if lock:
        await policy_lock(db)
        await lock_normal_session(identity, db)
    else:
        await recheck_normal_session(identity, db)
    if not await still_current(db):
        raise _unavailable()
    query = """
        SELECT a.phone_number, s.expires_at
        FROM portal_users p
        JOIN auth_users a ON a.id = p.auth_user_id
        JOIN auth_sessions s ON s.user_id = a.id
        WHERE p.id = :buyer AND a.id = :subject AND p.role = 'buyer' AND p.status = 'active'
          AND p.password_change_required IS FALSE AND a.phone_number_verified IS TRUE AND s.id = :session
          AND s.expires_at > clock_timestamp()
          AND (p.sessions_valid_after IS NULL OR s.created_at > p.sessions_valid_after)
    """
    if lock:
        query += " FOR SHARE OF a"
    row = (
        await db.execute(
            text(query),
            {"buyer": buyer.id, "subject": identity["sub"], "session": identity["session_id"]},
        )
    ).one_or_none()
    if (
        row is None
        or not isinstance(row.phone_number, str)
        or not re.fullmatch(r"\+[1-9][0-9]{1,14}", row.phone_number)
    ):
        raise _unavailable()
    if not config.whatsapp_recipient_allowed(row.phone_number):
        raise _unavailable()
    if lock:
        await recheck_normal_session(identity, db)
    return row.phone_number, row.expires_at


async def inspect_or_link(
    db: AsyncSession,
    buyer: AuthenticatedUser,
    identity: dict[str, Any],
    token: str,
    *,
    confirm: bool,
) -> tuple[datetime, str]:
    config = current_config(settings)
    if confirm:
        await policy_lock(db)
    phone, _ = await verified_buyer_phone(db, buyer, identity, lock=False)
    digest = hashlib.sha256(token.encode()).hexdigest()
    challenge = await db.get(WhatsAppLinkChallenge, digest)
    if challenge is None:
        raise _unavailable()
    if confirm:
        locked = await lock_owner_conversations(db, buyer.id, challenge.conversation_id)
        conversation = locked.get(challenge.conversation_id)
        challenge = await db.get(
            WhatsAppLinkChallenge, digest, with_for_update=True, populate_existing=True
        )
        # Same order as inbound/dispatch: policy -> conversation -> actual
        # normal session/phone -> link. Never hold a share lock on the auth row
        # while waiting for a worker that must acquire that same share lock.
        phone, _ = await verified_buyer_phone(db, buyer, identity, lock=True)
    else:
        conversation = await db.get(
            WhatsAppConversation, challenge.conversation_id, populate_existing=True
        )
    now = datetime.now(UTC)
    if (
        challenge is None
        or challenge.consumed_at is not None
        or challenge.expires_at <= now
        or conversation is None
        or conversation.phone_number_id != config.whatsapp_phone_number_id
        or not hmac.compare_digest(conversation.sender_digest, sender_digest(phone, config=config))
        or decrypt_secret(conversation.sender_ciphertext) != phone
    ):
        raise _unavailable()
    if not confirm:
        return challenge.expires_at, "••••" + phone[-4:]
    links = (
        await db.scalars(
            select(WhatsAppBuyerLink)
            .where(
                WhatsAppBuyerLink.revoked_at.is_(None),
                or_(
                    WhatsAppBuyerLink.buyer_id == buyer.id,
                    WhatsAppBuyerLink.conversation_id == conversation.id,
                ),
            )
            .order_by(WhatsAppBuyerLink.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).all()
    await recheck_normal_session(identity, db)
    now = datetime.now(UTC)
    if challenge.expires_at <= now:
        raise _unavailable()
    for link in links:
        if link.buyer_id != buyer.id or link.conversation_id != conversation.id:
            if link.expires_at > now:
                raise HTTPException(409, detail="WHATSAPP_LINK_CONFLICT")
        await revoke_link(db, locked[link.conversation_id], link)
    await db.flush()
    # Even 078 history revoked/retained by an older writer may have active
    # per-sender consents. A new grant never inherits that authorization.
    if not any(
        link.buyer_id == buyer.id and link.sender_digest == conversation.sender_digest
        for link in links
    ):
        await withdraw_consent(db, buyer.id, conversation.sender_digest, source="whatsapp_relink")
    conversation.locale = (
        buyer.language_preference if buyer.language_preference in {"en", "ta", "si"} else "en"
    )
    if not any(link.conversation_id == conversation.id for link in links):
        await advance_conversation(
            db, conversation, state="human" if conversation.human_mode else "menu"
        )
    elif not conversation.human_mode:
        conversation.state = "menu"
    # Cancellation can itself wait for a downstream row (e.g. retention).
    # Do not commit the replacement on an expired session, JWT, or challenge.
    phone, session_expires_at = await verified_buyer_phone(db, buyer, identity, lock=False)
    require_sender(conversation, phone)
    now = datetime.now(UTC)
    if now >= min(challenge.expires_at, session_expires_at):
        raise _unavailable()
    expires = min(now + timedelta(days=7), session_expires_at)
    challenge.consumed_at = now
    db.add(
        WhatsAppBuyerLink(
            id=uuid4(),
            conversation_id=conversation.id,
            buyer_id=buyer.id,
            auth_subject=identity["sub"],
            sender_digest=conversation.sender_digest,
            session_ciphertext=encrypt_secret(identity["session_id"]),
            authorized_at=now,
            expires_at=expires,
        )
    )
    db.add(
        AuthAuditLog(
            auth_user_id=identity["sub"],
            portal_user_id=buyer.id,
            event_type="whatsapp_linked",
            outcome="success",
        )
    )
    return expires, "••••" + phone[-4:]


async def linked_buyer_authority(
    db: AsyncSession,
    conversation: WhatsAppConversation,
    verified_sender: str,
    *,
    lock: bool,
    expected_link_id: UUID | None = None,
) -> BuyerCommerceAuthority:
    """Resolve a delegated grant from an already verified channel command."""
    config = current_config(settings)
    require_sender(conversation, verified_sender)
    if lock:
        await policy_lock(db)
    link = await db.scalar(
        select(WhatsAppBuyerLink)
        .where(
            WhatsAppBuyerLink.conversation_id == conversation.id,
            WhatsAppBuyerLink.revoked_at.is_(None),
        )
        .execution_options(populate_existing=True)
    )
    if link is None or (expected_link_id is not None and link.id != expected_link_id):
        raise _unavailable()
    link_id, version, subject = link.id, link.version, link.auth_subject
    session = decrypt_secret(link.session_ciphertext)
    if not session:
        raise _unavailable()
    parameters = {
        "link": link_id,
        "version": version,
        "subject": subject,
        "session": session,
        "sender": verified_sender,
        "digest": conversation.sender_digest,
        "conversation": conversation.id,
        "number": config.whatsapp_phone_number_id,
        "bound_sender": conversation.sender_ciphertext,
        "bound_session": link.session_ciphertext,
    }
    if lock:
        found = await db.scalar(
            text("SELECT id FROM auth_sessions WHERE id=:session AND user_id=:subject FOR SHARE"),
            {"session": session, "subject": subject},
        )
        if found is None:
            raise _unavailable()
        found = await db.scalar(
            text("SELECT id FROM auth_users WHERE id=:subject FOR SHARE"),
            {"subject": subject},
        )
        if found is None:
            raise _unavailable()
        found = await db.scalar(
            text("SELECT id FROM whatsapp_buyer_links WHERE id=:link FOR SHARE"),
            {"link": link_id},
        )
        if found is None:
            raise _unavailable()
    current = text("""
        SELECT p.id, p.business_name, p.contact_name, p.language_preference,
               p.email, p.street_address, p.city, p.district, p.province
        FROM whatsapp_buyer_links l
        JOIN whatsapp_conversations c ON c.id=l.conversation_id AND c.sender_digest=l.sender_digest
        JOIN portal_users p ON p.id=l.buyer_id AND p.auth_user_id=l.auth_subject
        JOIN auth_users a ON a.id=l.auth_subject
        JOIN auth_sessions s ON s.user_id=a.id
        WHERE l.id=:link AND l.version=:version AND l.auth_subject=:subject
          AND l.sender_digest=:digest AND l.revoked_at IS NULL
          AND l.conversation_id=:conversation AND c.phone_number_id=:number AND c.sender_ciphertext=:bound_sender
          AND l.session_ciphertext=:bound_session
          AND l.expires_at > clock_timestamp()
          AND p.role='buyer' AND p.status='active' AND p.password_change_required IS FALSE
          AND a.phone_number_verified IS TRUE AND a.phone_number=:sender
          AND s.id=:session AND s.expires_at > clock_timestamp()
          AND (p.sessions_valid_after IS NULL OR s.created_at > p.sessions_valid_after)
    """)

    async def read(session_db: AsyncSession):
        if not config.whatsapp_recipient_allowed(verified_sender):
            raise _unavailable()
        row = (await session_db.execute(current, parameters)).one_or_none()
        if row is None:
            raise _unavailable()
        return row

    async def recheck(session_db: AsyncSession) -> None:
        await read(session_db)

    row = await read(db)
    return BuyerCommerceAuthority(
        AuthenticatedUser(
            id=row.id,
            business_name=row.business_name,
            contact_name=row.contact_name,
            auth_user_id=subject,
            phone=verified_sender,
            status="active",
            language_preference=row.language_preference,
            email=row.email,
            street_address=row.street_address,
            city=row.city,
            district=row.district,
            province=row.province,
        ),
        recheck,
    )
