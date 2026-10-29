"""Live, revocable support grants; the Super Admin never becomes the Buyer session."""

from typing import Any

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def validate_support_grant(identity: dict[str, Any], db: AsyncSession) -> None:
    if "support_session_id" not in identity:
        return
    grant_id = identity.get("support_session_id")
    if (
        not isinstance(grant_id, str)
        or len(grant_id) != 36
        or type(identity.get("support_actor_id")) is not int
        or type(identity.get("support_target_id")) is not int
        or identity.get("support_role") not in {"admin", "buyer", "catalog_staff"}
        or identity.get("super_admin_elevated") is not False
    ):
        raise HTTPException(status_code=401, detail="INVALID_SUPPORT_SESSION")
    result = await db.execute(
        text("""
            WITH support_grant AS MATERIALIZED (
                SELECT id,value,expires_at FROM auth_verifications
                WHERE id=:grant_id AND identifier='support-session:' || id
            ) SELECT actor.id
            FROM support_grant v
            JOIN auth_sessions s ON s.id=v.value::jsonb->>'actor_session_id'
            JOIN portal_users actor ON actor.auth_user_id=s.user_id
            JOIN portal_users target ON target.auth_user_id=v.value::jsonb->>'target_auth_id'
            WHERE v.expires_at > NOW() AND s.expires_at > NOW()
              AND s."superAdminVerifiedAt" BETWEEN NOW() - INTERVAL '7 days' AND NOW()
              AND (actor.sessions_valid_after IS NULL OR s.created_at>actor.sessions_valid_after)
              AND actor.role='super_admin' AND actor.status='active'
              AND actor.id=:actor_id AND target.id=:target_id
              AND target.auth_user_id=:subject AND target.role=:role
              AND v.value::jsonb->>'role'=:role
        """),
        {
            "grant_id": grant_id,
            "actor_id": identity["support_actor_id"],
            "target_id": identity["support_target_id"],
            "subject": identity["sub"],
            "role": identity["support_role"],
        },
    )
    if result.scalar_one_or_none() is None:
        raise HTTPException(status_code=401, detail="SUPPORT_SESSION_EXPIRED")
