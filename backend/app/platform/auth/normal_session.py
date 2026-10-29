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
