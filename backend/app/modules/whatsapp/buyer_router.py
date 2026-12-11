"""Buyer-owned WhatsApp link endpoints."""

from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import Field, StringConstraints
from sqlalchemy import func, select
from sqlalchemy import update as sqlalchemy_update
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

from .authority import inspect_or_link, sender_digest, verified_buyer_phone
from .models import WhatsAppBuyerLink, WhatsAppConsent, WhatsAppOutbox
from .schemas import Payload

router = APIRouter(prefix="/api/v1/buyer/whatsapp", tags=["buyer-whatsapp"])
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
    phone, _ = await verified_buyer_phone(db, buyer, identity, lock=False)
    result = await db.scalar(
        select(WhatsAppBuyerLink).where(
            WhatsAppBuyerLink.buyer_id == buyer.id,
            WhatsAppBuyerLink.auth_subject == identity["sub"],
            WhatsAppBuyerLink.sender_digest == sender_digest(phone, config=settings),
            WhatsAppBuyerLink.revoked_at.is_(None),
            WhatsAppBuyerLink.expires_at > datetime.now(UTC),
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
    await lock_normal_session(identity, db)
    link = await db.scalar(
        select(WhatsAppBuyerLink)
        .where(WhatsAppBuyerLink.buyer_id == buyer.id, WhatsAppBuyerLink.revoked_at.is_(None))
        .with_for_update()
    )
    await recheck_normal_session(identity, db)
    if link is not None:
        link.revoked_at = datetime.now(UTC)
        link.version += 1
        link.session_ciphertext = None
        await db.execute(
            sqlalchemy_update(WhatsAppOutbox)
            .where(
                WhatsAppOutbox.link_id == link.id,
                WhatsAppOutbox.status.in_(("queued", "claimed")),
            )
            .values(status="cancelled", payload_ciphertext=None)
        )
        db.add(
            AuthAuditLog(
                auth_user_id=identity["sub"],
                portal_user_id=buyer.id,
                event_type="whatsapp_unlinked",
                outcome="success",
            )
        )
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
    phone, _ = await verified_buyer_phone(db, buyer, identity, lock=update is not None)
    digest = sender_digest(phone, config=settings)
    query = select(WhatsAppBuyerLink).where(
        WhatsAppBuyerLink.buyer_id == buyer.id,
        WhatsAppBuyerLink.auth_subject == identity["sub"],
        WhatsAppBuyerLink.sender_digest == digest,
        WhatsAppBuyerLink.revoked_at.is_(None),
        WhatsAppBuyerLink.expires_at > func.clock_timestamp(),
    )
    link = await db.scalar(query.with_for_update() if update else query)
    await recheck_normal_session(identity, db)
    if (
        link is None
        or link.expires_at <= datetime.now(UTC)
        or decrypt_secret(link.session_ciphertext) != identity["session_id"]
    ):
        raise HTTPException(404, detail="WHATSAPP_LINK_UNAVAILABLE")
    rows = (
        await db.scalars(
            select(WhatsAppConsent).where(
                WhatsAppConsent.buyer_id == buyer.id,
                WhatsAppConsent.sender_digest == digest,
            )
        )
    ).all()
    by_purpose = {row.purpose: row for row in rows}
    version = max((row.version for row in rows), default=0)
    if update is not None:
        if version != update.expected_version:
            raise HTTPException(409, detail="WA_CONSENT_VERSION_CONFLICT")
        now = datetime.now(UTC)
        version += 1
        for purpose in ("order_updates", "marketing"):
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
                await db.execute(
                    sqlalchemy_update(WhatsAppOutbox)
                    .where(
                        WhatsAppOutbox.link_id == link.id,
                        WhatsAppOutbox.purpose == purpose,
                        WhatsAppOutbox.status.in_(("queued", "claimed")),
                    )
                    .values(status="cancelled", payload_ciphertext=None)
                )
        db.add(
            AuthAuditLog(
                auth_user_id=identity["sub"],
                portal_user_id=buyer.id,
                event_type="whatsapp_preferences_changed",
                outcome="success",
            )
        )

    def enabled(purpose: str) -> bool:
        row = by_purpose.get(purpose)
        return bool(row and row.granted_at is not None and row.revoked_at is None)

    response.headers["Cache-Control"] = "no-store"
    return ConsentRead(
        order_updates=enabled("order_updates"), marketing=enabled("marketing"), version=version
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
