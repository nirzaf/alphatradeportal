"""Authorize explicit account linking against the live Buyer session and phone."""

import hashlib
import hmac
import re
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.admin_client import AuthAuditLog
from app.platform.auth.buyer_commerce_authority import BuyerCommerceAuthority
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.normal_session import lock_normal_session, recheck_normal_session
from app.platform.auth.policy import policy_lock
from app.platform.settings.config import Settings, settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

from .models import WhatsAppBuyerLink, WhatsAppConversation, WhatsAppLinkChallenge


def sender_digest(sender: str, *, config: Settings) -> str:
    return hmac.new(
        config.runtime_settings_encryption_key.encode(),
        f"whatsapp-sender\0{config.whatsapp_phone_number_id}\0{sender}".encode(),
        hashlib.sha256,
    ).hexdigest()


def _unavailable() -> HTTPException:
    return HTTPException(404, detail="WHATSAPP_LINK_UNAVAILABLE")


async def verified_buyer_phone(
    db: AsyncSession, buyer: AuthenticatedUser, identity: dict[str, Any], *, lock: bool
) -> tuple[str, datetime]:
    if settings.whatsapp_configuration_issue is not None:
        raise _unavailable()
    if lock:
        await policy_lock(db)
        await lock_normal_session(identity, db)
    else:
        await recheck_normal_session(identity, db)
    query = """
        SELECT a.phone_number, s.expires_at
        FROM portal_users p
        JOIN auth_users a ON a.id = p.auth_user_id
        JOIN auth_sessions s ON s.user_id = a.id
        WHERE p.id = :buyer AND a.id = :subject AND p.role = 'buyer' AND p.status = 'active'
          AND a.phone_number_verified IS TRUE AND s.id = :session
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
    if not settings.whatsapp_recipient_allowed(row.phone_number):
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
    phone, session_expires_at = await verified_buyer_phone(db, buyer, identity, lock=confirm)
    digest = hashlib.sha256(token.encode()).hexdigest()
    challenge = await db.get(WhatsAppLinkChallenge, digest)
    if challenge is None:
        raise _unavailable()
    conversation = await db.get(
        WhatsAppConversation, challenge.conversation_id, with_for_update=confirm
    )
    if confirm:
        challenge = await db.get(
            WhatsAppLinkChallenge, digest, with_for_update=True, populate_existing=True
        )
        await recheck_normal_session(identity, db)
    now = datetime.now(UTC)
    if (
        challenge is None
        or challenge.consumed_at is not None
        or challenge.expires_at <= now
        or conversation is None
        or conversation.phone_number_id != settings.whatsapp_phone_number_id
        or not hmac.compare_digest(
            conversation.sender_digest, sender_digest(phone, config=settings)
        )
        or decrypt_secret(conversation.sender_ciphertext) != phone
    ):
        raise _unavailable()
    if not confirm:
        return challenge.expires_at, "••••" + phone[-4:]
    # Serialize distinct conversations that both try to link the same buyer.
    await db.execute(text("SELECT id FROM portal_users WHERE id=:id FOR UPDATE"), {"id": buyer.id})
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
        link.revoked_at = now
        link.version += 1
        link.session_ciphertext = None
    await db.flush()
    expires = min(now + timedelta(days=7), session_expires_at)
    challenge.consumed_at = now
    conversation.locale = (
        buyer.language_preference if buyer.language_preference in {"en", "ta", "si"} else "en"
    )
    conversation.version += 1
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
) -> BuyerCommerceAuthority:
    """Resolve a delegated grant from an already verified channel command."""
    if (
        not settings.whatsapp_recipient_allowed(verified_sender)
        or conversation.phone_number_id != settings.whatsapp_phone_number_id
        or not hmac.compare_digest(
            conversation.sender_digest, sender_digest(verified_sender, config=settings)
        )
        or decrypt_secret(conversation.sender_ciphertext) != verified_sender
    ):
        raise _unavailable()
    if lock:
        await policy_lock(db)
    link = await db.scalar(
        select(WhatsAppBuyerLink).where(
            WhatsAppBuyerLink.conversation_id == conversation.id,
            WhatsAppBuyerLink.revoked_at.is_(None),
        )
    )
    if link is None:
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
        JOIN portal_users p ON p.id=l.buyer_id AND p.auth_user_id=l.auth_subject
        JOIN auth_users a ON a.id=l.auth_subject
        JOIN auth_sessions s ON s.user_id=a.id
        WHERE l.id=:link AND l.version=:version AND l.auth_subject=:subject
          AND l.sender_digest=:digest AND l.revoked_at IS NULL
          AND l.expires_at > clock_timestamp()
          AND p.role='buyer' AND p.status='active' AND p.password_change_required IS FALSE
          AND a.phone_number_verified IS TRUE AND a.phone_number=:sender
          AND s.id=:session AND s.expires_at > clock_timestamp()
          AND (p.sessions_valid_after IS NULL OR s.created_at > p.sessions_valid_after)
    """)

    async def read(session_db: AsyncSession):
        if not settings.whatsapp_recipient_allowed(verified_sender):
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
