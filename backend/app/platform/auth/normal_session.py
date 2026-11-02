"""Normal JWT/session binding, including profile-less onboarding identities."""

from typing import Any

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def validate_normal_session(identity: dict[str, Any], db: AsyncSession) -> None:
    if identity.get("support_session_id"):
        return  # Validated separately through the operator/grant/target chain.
    staff = identity.get("role") in {"admin", "catalog_staff", "super_admin"}
    session_id = identity.get("session_id")
    if not isinstance(session_id, str) or not session_id:
        raise HTTPException(
            status_code=401, detail="STAFF_SESSION_REQUIRED" if staff else "SESSION_REQUIRED"
        )
    found = (
        await db.execute(
            text("""
        SELECT s.id FROM auth_sessions s
        LEFT JOIN portal_users p ON p.auth_user_id=s.user_id
        WHERE s.id=:sid AND s.user_id=:subject AND s.expires_at>NOW()
          AND (p.sessions_valid_after IS NULL OR s.created_at>p.sessions_valid_after)
    """),
            {"sid": session_id, "subject": identity.get("sub")},
        )
    ).scalar_one_or_none()
    if found is None:
        raise HTTPException(
            status_code=401, detail="STAFF_SESSION_REVOKED" if staff else "SESSION_REVOKED"
        )


def _fenced_session_values(identity: dict[str, Any]) -> tuple[str, str, int]:
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="BUYER_ONLY")
    session_id, subject, expires = (
        identity.get("session_id"),
        identity.get("sub"),
        identity.get("exp"),
    )
    if (
        not isinstance(session_id, str)
        or not session_id
        or not isinstance(subject, str)
        or not subject
        or type(expires) is not int
        or not 0 < expires <= 253402300799
    ):
        raise HTTPException(status_code=401, detail="SESSION_REQUIRED")
    return session_id, subject, expires


async def recheck_normal_session(identity: dict[str, Any], db: AsyncSession) -> None:
    """Recheck a normal session and JWT using wall time, including after lock waits."""
    session_id, subject, expires = _fenced_session_values(identity)
    found = await db.scalar(
        text("""
        SELECT s.id FROM auth_sessions s
        LEFT JOIN portal_users p ON p.auth_user_id=s.user_id
        WHERE s.id=:sid AND s.user_id=:subject
          AND s.expires_at > clock_timestamp()
          AND CAST(:jwt_exp AS bigint) > EXTRACT(EPOCH FROM clock_timestamp())
          AND (p.sessions_valid_after IS NULL OR s.created_at>p.sessions_valid_after)
    """),
        {"sid": session_id, "subject": subject, "jwt_exp": expires},
    )
    if found is None:
        raise HTTPException(status_code=401, detail="SESSION_REVOKED")


async def lock_normal_session(identity: dict[str, Any], db: AsyncSession) -> None:
    """Serialize with session deletion and recheck expiry after acquiring the row lock."""
    session_id, subject, _ = _fenced_session_values(identity)
    found = await db.scalar(
        text("SELECT id FROM auth_sessions WHERE id=:sid AND user_id=:subject FOR SHARE"),
        {"sid": session_id, "subject": subject},
    )
    if found is None:
        raise HTTPException(status_code=401, detail="SESSION_REVOKED")
    await recheck_normal_session(identity, db)
