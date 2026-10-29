"""Domain-neutral current-actor checks for security administration."""

from datetime import datetime, timedelta, timezone
from typing import Any, NoReturn

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.access import (
    AUTH_SESSIONS,
    require_recent_super_admin,
    require_role,
    require_super_admin,
)
from app.platform.auth.policy import current_policy, require_permissions


def _error(code: str, status: int = 422) -> NoReturn:
    raise HTTPException(status_code=status, detail=code)


async def authorize_security_actor(
    actor: Any | None,
    identity: dict,
    db: AsyncSession,
    permission: str | None = None,
    *,
    recent: bool = False,
    super_only: bool = False,
) -> Any:
    if identity.get("support_session_id"):
        _error("SUPPORT_SECURITY_ACTION_FORBIDDEN", 403)
    if actor is None:
        _error("INSUFFICIENT_PERMISSION", 403)
    if actor.role == "super_admin":
        await require_super_admin(actor, identity, db)
        if recent:
            await require_recent_super_admin(actor, identity)
        return actor
    if super_only:
        _error("INSUFFICIENT_PERMISSION", 403)
    await require_role("admin")(actor, identity, db)
    await current_policy(actor, db, refresh=True)
    if permission:
        await require_permissions(actor, db, permission)
    if recent:
        verified = (
            await db.execute(
                select(AUTH_SESSIONS.c.mfaVerifiedAt).where(
                    AUTH_SESSIONS.c.id == identity.get("session_id"),
                    AUTH_SESSIONS.c.user_id == actor.auth_user_id,
                    AUTH_SESSIONS.c.expires_at > func.now(),
                )
            )
        ).scalar_one_or_none()
        now = datetime.now(timezone.utc)
        if (
            not isinstance(verified, datetime)
            or verified.tzinfo is None
            or not now - timedelta(minutes=15) <= verified <= now
        ):
            _error("ADMIN_STEP_UP_REQUIRED", 403)
    return actor
