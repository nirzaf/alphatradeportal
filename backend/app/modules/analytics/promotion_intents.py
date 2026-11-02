"""Short-lived, purpose-separated promotion intent tokens; no intent is persisted."""

from __future__ import annotations

import hashlib
import hmac
from typing import Any
from uuid import UUID, uuid4

import jwt
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.settings.config import settings

INTENT_LIFETIME_SECONDS = 15 * 60
_DOMAIN = b"alphatrade:promotion-intents:v1"


class InvalidPromotionIntent(ValueError):
    pass


class PromotionIntentUnavailable(RuntimeError):
    pass


async def _lock_generation(db: AsyncSession) -> None:
    # Transaction-scoped and non-persistent: GET can take this lock in a
    # read-only transaction before reading the consent-state snapshot.
    try:
        row = (
            await db.execute(
                text(
                    "SELECT pg_advisory_xact_lock_shared(hashtextextended('promotion-proof-generation', 0)), "
                    "current_setting('transaction_isolation')"
                )
            )
        ).one()
    except SQLAlchemyError as exc:
        raise PromotionIntentUnavailable("Promotion proof fence is unavailable") from exc
    # A transaction with an older repeatable-read snapshot could otherwise
    # observe the pre-reset generation after the exclusive lock is released.
    if row[1] != "read committed":
        raise PromotionIntentUnavailable("Promotion proof isolation is unavailable")


async def _signing_key(db: AsyncSession) -> bytes:
    # The existing invoice key is required in production. A domain-separated
    # subkey prevents these short-lived tokens from being valid as invoices.
    material = settings.invoice_signing_secret.strip()
    if not material:
        raise PromotionIntentUnavailable("Promotion intent signing is not configured")
    await _lock_generation(db)
    try:
        generation = (
            await db.execute(
                text("SELECT generation FROM public.promotion_proof_generation WHERE id=1")
            )
        ).scalar_one_or_none()
    except SQLAlchemyError as exc:
        raise PromotionIntentUnavailable("Promotion proof generation is unavailable") from exc
    if not isinstance(generation, UUID):
        raise PromotionIntentUnavailable("Promotion proof generation is unavailable")
    return hmac.new(material.encode(), _DOMAIN + b"\0" + generation.bytes, hashlib.sha256).digest()


async def database_seconds(db: AsyncSession) -> int:
    # issue_consent_state_proof calls this before reading consent state. The
    # shared fence prevents a reset from rotating between that read and signing.
    await _lock_generation(db)
    value = await db.scalar(text("SELECT clock_timestamp()"))
    return int(value.timestamp())


async def require_live_preparation_identity(db: AsyncSession, identity: dict[str, Any]) -> None:
    # Authentication happened before the subject lock. Recheck expiry after
    # waiting, and bound the original bearer token's lifetime as well.
    now = await database_seconds(db)
    issued, expires = identity.get("iat"), identity.get("exp")
    session_id = identity.get("session_id")
    if (
        not isinstance(session_id, str)
        or not session_id
        or len(session_id) > 256
        or type(issued) is not int
        or type(expires) is not int
        or issued > now + 30
        or expires <= now
        or not 0 < expires - issued <= INTENT_LIFETIME_SECONDS
    ):
        raise InvalidPromotionIntent("Expired or invalid preparation session")


async def issue_intent(
    db: AsyncSession,
    subject: str,
    session_id: str,
    purpose: str,
    context: dict[str, Any],
    *,
    issued_at: int | None = None,
) -> str:
    now = issued_at if issued_at is not None else await database_seconds(db)
    return jwt.encode(
        {
            "sub": subject,
            "session_id": session_id,
            "purpose": purpose,
            "context": context,
            "nonce": str(uuid4()),
            "iat": now,
            "exp": now + INTENT_LIFETIME_SECONDS,
        },
        await _signing_key(db),
        algorithm="HS256",
    )


async def verify_intent(
    db: AsyncSession, token: str, subject: str, session_id: str, purpose: str
) -> dict[str, Any]:
    try:
        payload = jwt.decode(
            token,
            await _signing_key(db),
            algorithms=["HS256"],
            options={
                "require": ["sub", "session_id", "purpose", "context", "nonce", "iat", "exp"],
                "verify_iat": False,
                "verify_exp": False,
            },
        )
    except jwt.PyJWTError as exc:
        raise InvalidPromotionIntent("Invalid promotion intent") from exc
    issued, expires = payload.get("iat"), payload.get("exp")
    now = await database_seconds(db)
    if (
        payload.get("sub") != subject
        or payload.get("session_id") != session_id
        or payload.get("purpose") != purpose
        or not isinstance(payload.get("context"), dict)
        or type(issued) is not int
        or type(expires) is not int
        or issued > now
        or expires <= now
        or expires - issued != INTENT_LIFETIME_SECONDS
    ):
        raise InvalidPromotionIntent("Expired or invalid promotion intent")
    return payload["context"]
