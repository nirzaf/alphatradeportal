"""Buyer-owned WhatsApp link endpoints."""

from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import Field, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.access import require_buyer_owner
from app.platform.auth.admin_client import AuthAuditLog
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.auth.normal_session import lock_normal_session, recheck_normal_session
from app.platform.auth.policy import policy_lock
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret

from .authority import (
    cancel_optional,
    consent_enabled,
    consent_rows,
    inspect_or_link,
    linked_buyer_authority,
    lock_owner_conversations,
    revoke_link,
    sender_digest,
    verified_buyer_phone,
)
from .control import bind_channel
from .control import current as current_config
from .models import WhatsAppBuyerLink, WhatsAppConsent, WhatsAppConversation
from .schemas import Payload

router = APIRouter(
    dependencies=[Depends(bind_channel)], prefix="/api/v1/buyer/whatsapp", tags=["buyer-whatsapp"]
)
Buyer = Annotated[AuthenticatedUser, Depends(require_buyer_owner)]
WriteDb = Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")]
ReadDb = Annotated[AsyncSession, Depends(get_db)]


class LinkInput(Payload):
    challenge: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{43}$")]


class LinkStatus(Payload):
    linked: bool
    expires_at: datetime | None = None
    masked_number: str | None = None


@router.post("/link/inspect", response_model=LinkStatus)
async def inspect_link(
    body: LinkInput, buyer: Buyer, identity: CurrentIdentity, db: ReadDb, response: Response
) -> LinkStatus:
    expires, masked = await inspect_or_link(db, buyer, identity, body.challenge, confirm=False)
    response.headers["Cache-Control"] = "no-store"
    return LinkStatus(linked=False, expires_at=expires, masked_number=masked)


@router.post("/link/confirm", response_model=LinkStatus)
async def confirm_link(
    body: LinkInput, buyer: Buyer, identity: CurrentIdentity, db: WriteDb, response: Response
) -> LinkStatus:
    expires, masked = await inspect_or_link(db, buyer, identity, body.challenge, confirm=True)
    response.headers["Cache-Control"] = "no-store"
    return LinkStatus(linked=True, expires_at=expires, masked_number=masked)


@router.get("/link", response_model=LinkStatus)
async def read_link(
    buyer: Buyer, identity: CurrentIdentity, db: ReadDb, response: Response
) -> LinkStatus:
    config = current_config(settings)
    phone, _ = await verified_buyer_phone(db, buyer, identity, lock=False)
    result = await db.scalar(
        select(WhatsAppBuyerLink)
        .join(WhatsAppConversation, WhatsAppConversation.id == WhatsAppBuyerLink.conversation_id)
        .where(
            WhatsAppBuyerLink.buyer_id == buyer.id,
            WhatsAppBuyerLink.auth_subject == identity["sub"],
            WhatsAppBuyerLink.sender_digest == sender_digest(phone, config=config),
            WhatsAppBuyerLink.revoked_at.is_(None),
            WhatsAppBuyerLink.expires_at > func.clock_timestamp(),
            WhatsAppConversation.phone_number_id == config.whatsapp_phone_number_id,
            WhatsAppConversation.sender_digest == WhatsAppBuyerLink.sender_digest,
        )
    )
    response.headers["Cache-Control"] = "no-store"
    if result is None:
        return LinkStatus(linked=False)
    # Status is for the grant owned by this actual normal session.
    if decrypt_secret(result.session_ciphertext) != identity["session_id"]:
        return LinkStatus(linked=False)
    return LinkStatus(linked=True, expires_at=result.expires_at, masked_number="••••" + phone[-4:])


@router.delete("/link", response_model=LinkStatus)
async def unlink(
    buyer: Buyer, identity: CurrentIdentity, db: WriteDb, response: Response
) -> LinkStatus:
    await policy_lock(db)
    await recheck_normal_session(identity, db)
    conversations = await lock_owner_conversations(db, buyer.id)
    await lock_normal_session(identity, db)
    link = await db.scalar(
        select(WhatsAppBuyerLink)
        .where(WhatsAppBuyerLink.buyer_id == buyer.id, WhatsAppBuyerLink.revoked_at.is_(None))
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    await recheck_normal_session(identity, db)
    if link is not None:
        if link.auth_subject != identity["sub"]:
            raise HTTPException(404, detail="WHATSAPP_LINK_UNAVAILABLE")
        await revoke_link(db, conversations[link.conversation_id], link)
        await recheck_normal_session(identity, db)
    response.headers["Cache-Control"] = "no-store"
    return LinkStatus(linked=False)


class ConsentRead(Payload):
    order_updates: bool
    marketing: bool
    version: int


class ConsentPatch(Payload):
    order_updates: bool
    marketing: bool
    expected_version: Annotated[int, Field(ge=0)]


async def _preferences(
    buyer: AuthenticatedUser,
    identity: dict,
    db: AsyncSession,
    response: Response,
    update: ConsentPatch | None = None,
) -> ConsentRead:
    # STOP/dispatch/relink serialize on this conversation before link, consent,
    # outbox, and campaign recipient rows. Also locks absence of a consent row.
    config = current_config(settings)
    if update is not None:
        await policy_lock(db)
        await recheck_normal_session(identity, db)
        await lock_owner_conversations(db, buyer.id)
    phone, _ = await verified_buyer_phone(db, buyer, identity, lock=update is not None)
    digest = sender_digest(phone, config=config)
    query = select(WhatsAppBuyerLink).where(
        WhatsAppBuyerLink.buyer_id == buyer.id,
        WhatsAppBuyerLink.auth_subject == identity["sub"],
        WhatsAppBuyerLink.sender_digest == digest,
        WhatsAppBuyerLink.revoked_at.is_(None),
        WhatsAppBuyerLink.expires_at > func.clock_timestamp(),
    )
    query = query.execution_options(populate_existing=True)
    link = await db.scalar(query.with_for_update() if update else query)
    if (
        link is None
        or link.expires_at <= datetime.now(UTC)
        or decrypt_secret(link.session_ciphertext) != identity["session_id"]
    ):
        raise HTTPException(404, detail="WHATSAPP_LINK_UNAVAILABLE")
    by_purpose = await consent_rows(db, buyer.id, digest, lock=update is not None)
    await recheck_normal_session(identity, db)
    conversation = await db.get(WhatsAppConversation, link.conversation_id)
    if conversation is None:
        raise HTTPException(404, detail="WHATSAPP_LINK_UNAVAILABLE")
    grant = await linked_buyer_authority(
        db, conversation, phone, lock=False, expected_link_id=link.id
    )
    if grant.buyer.id != buyer.id or link.expires_at <= datetime.now(UTC):
        raise HTTPException(404, detail="WHATSAPP_LINK_UNAVAILABLE")
    version = max((row.version for row in by_purpose.values()), default=0)
    if update is not None:
        if version != update.expected_version:
            raise HTTPException(409, detail="WA_CONSENT_VERSION_CONFLICT")
        now = datetime.now(UTC)
        changes = {
            purpose
            for purpose in ("order_updates", "marketing")
            if consent_enabled(by_purpose.get(purpose)) != getattr(update, purpose)
        }
        version += int(bool(changes))
        for purpose in sorted(changes):
            selected = bool(getattr(update, purpose))
            row = by_purpose.get(purpose)
            if row is None:
                row = WhatsAppConsent(buyer_id=buyer.id, sender_digest=digest, purpose=purpose)
                db.add(row)
                by_purpose[purpose] = row
            row.version = version
            row.source = "buyer_portal"
            row.policy_version = "1"
            if selected:
                row.granted_at, row.revoked_at = now, None
            else:
                row.revoked_at = now
        if changes:
            await cancel_optional(
                db, buyer.id, digest, {p for p in changes if not getattr(update, p)}
            )
            await grant.require_current(db)
            await recheck_normal_session(identity, db)
            db.add(
                AuthAuditLog(
                    auth_user_id=identity["sub"],
                    portal_user_id=buyer.id,
                    event_type="whatsapp_preferences_changed",
                    outcome="success",
                )
            )

    response.headers["Cache-Control"] = "no-store"
    return ConsentRead(
        order_updates=consent_enabled(by_purpose.get("order_updates")),
        marketing=consent_enabled(by_purpose.get("marketing")),
        version=version,
    )


@router.get("/preferences", response_model=ConsentRead)
async def get_preferences(
    buyer: Buyer, identity: CurrentIdentity, db: ReadDb, response: Response
) -> ConsentRead:
    return await _preferences(buyer, identity, db, response)


@router.patch("/preferences", response_model=ConsentRead)
async def patch_preferences(
    body: ConsentPatch, buyer: Buyer, identity: CurrentIdentity, db: WriteDb, response: Response
) -> ConsentRead:
    return await _preferences(buyer, identity, db, response, body)
