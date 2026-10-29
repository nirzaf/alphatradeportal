import time
from datetime import timedelta
from typing import Annotated, Awaitable, Callable

from fastapi import Depends, HTTPException, status
from sqlalchemy import DateTime, String, column, func, select, table, true
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.dependencies import get_current_portal_user, get_current_stream_user
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.database.database import get_db

SUPER_ADMIN_ELEVATION_TTL_SECONDS = 60 * 60 * 24 * 7
SUPER_ADMIN_STEP_UP_TTL_SECONDS = 15 * 60
SUPER_ADMIN_CLOCK_SKEW_SECONDS = 30

# Better Auth's session table, read only to prove a staff JWT's session lives.
AUTH_SESSIONS = table(
    "auth_sessions",
    column("id", String),
    column("user_id", String),
    column("expires_at", DateTime(timezone=True)),
    column("created_at", DateTime(timezone=True)),
    column("mfaVerifiedAt", DateTime(timezone=True)),
    column("superAdminVerifiedAt", DateTime(timezone=True)),
)


def _super_admin_elevation_error(identity: CurrentIdentity, now: int | None = None) -> str | None:
    """Return a stable error for malformed, future, or expired elevation claims."""
    current_time = now if now is not None else int(time.time())
    elevated_at = identity.get("super_admin_elevated_at")
    elevated_until = identity.get("super_admin_elevated_until")
    if identity.get("super_admin_elevated") is not True:
        return "SUPER_ADMIN_ELEVATION_REQUIRED"
    if type(elevated_at) is not int or type(elevated_until) is not int:
        return "SUPER_ADMIN_ELEVATION_REQUIRED"
    if elevated_at > current_time + SUPER_ADMIN_CLOCK_SKEW_SECONDS:
        return "SUPER_ADMIN_ELEVATION_INVALID"
    if elevated_until <= current_time:
        return "SUPER_ADMIN_ELEVATION_EXPIRED"
    if (
        elevated_until < elevated_at
        or elevated_until
        > elevated_at + SUPER_ADMIN_ELEVATION_TTL_SECONDS + SUPER_ADMIN_CLOCK_SKEW_SECONDS
    ):
        return "SUPER_ADMIN_ELEVATION_INVALID"
    return None


def _require_valid_super_admin_elevation(identity: CurrentIdentity) -> None:
    error = _super_admin_elevation_error(identity)
    if error:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=error)


def _ensure_active_user(current_user: AuthenticatedUser) -> AuthenticatedUser:
    if current_user.status != "active":
        detail = {
            "pending": "ACCOUNT_PENDING_APPROVAL",
            "pending_approval": "ACCOUNT_PENDING_APPROVAL",
            "email_unverified": "ACCOUNT_PENDING_APPROVAL",
            "rejected": "ACCOUNT_REJECTED",
            "suspended": "ACCOUNT_SUSPENDED",
            "disabled": "ACCOUNT_DISABLED",
        }.get(current_user.status, "ACCOUNT_NOT_ACTIVE")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)
    return current_user


async def require_active_user(
    current_user: Annotated[AuthenticatedUser, Depends(get_current_portal_user)],
) -> AuthenticatedUser:
    return _ensure_active_user(current_user)


async def require_active_stream_user(
    current_user: Annotated[AuthenticatedUser, Depends(get_current_stream_user)],
) -> AuthenticatedUser:
    return _ensure_active_user(current_user)


ActiveUser = Annotated[AuthenticatedUser, Depends(require_active_user)]
ActiveStreamUser = Annotated[AuthenticatedUser, Depends(require_active_stream_user)]


async def _require_live_staff_session(
    current_user: AuthenticatedUser, identity: CurrentIdentity, db: AsyncSession
) -> None:
    """Deny an unexpired staff JWT once its email-OTP-verified session has ended."""
    support_target_matches = (
        identity.get("support_role") == current_user.role
        and identity.get("support_target_id") == current_user.id
        and isinstance(identity.get("support_session_id"), str)
        and len(identity["support_session_id"]) == 36
        and identity.get("super_admin_elevated") is False
    )
    if support_target_matches:
        # The JWT dependency has already verified this live grant against
        # PostgreSQL. It replaces only the target's own OTP session proof.
        return
    session_id = identity.get("session_id")
    if not isinstance(session_id, str) or not session_id:
        raise HTTPException(status_code=401, detail="STAFF_SESSION_REQUIRED")
    active_session = (
        await db.execute(
            select(AUTH_SESSIONS.c.id).where(
                AUTH_SESSIONS.c.id == session_id,
                AUTH_SESSIONS.c.user_id == current_user.auth_user_id,
                AUTH_SESSIONS.c.expires_at > func.now(),
                AUTH_SESSIONS.c.created_at > current_user.sessions_valid_after
                if getattr(current_user, "sessions_valid_after", None) is not None
                else true(),
                AUTH_SESSIONS.c.mfaVerifiedAt.is_not(None),
            )
        )
    ).scalar_one_or_none()
    if active_session is None:
        raise HTTPException(status_code=401, detail="STAFF_SESSION_REVOKED")


async def _require_live_super_admin_session(
    current_user: AuthenticatedUser, identity: CurrentIdentity, db: AsyncSession
) -> None:
    """Deny an elevated JWT once its session is signed out, revoked, or expired.

    The rule matches the auth-service support-grant check: a live session whose
    Super Admin email OTP was verified within the elevation window.
    """
    session_id = identity.get("session_id")
    if not isinstance(session_id, str) or not session_id:
        raise HTTPException(status_code=401, detail="STAFF_SESSION_REQUIRED")
    verified_at = AUTH_SESSIONS.c.superAdminVerifiedAt
    active_session = (
        await db.execute(
            select(AUTH_SESSIONS.c.id).where(
                AUTH_SESSIONS.c.id == session_id,
                AUTH_SESSIONS.c.user_id == current_user.auth_user_id,
                AUTH_SESSIONS.c.expires_at > func.now(),
                AUTH_SESSIONS.c.created_at > current_user.sessions_valid_after
                if getattr(current_user, "sessions_valid_after", None) is not None
                else true(),
                verified_at <= func.now(),
                verified_at > func.now() - timedelta(seconds=SUPER_ADMIN_ELEVATION_TTL_SECONDS),
            )
        )
    ).scalar_one_or_none()
    if active_session is None:
        raise HTTPException(status_code=401, detail="STAFF_SESSION_REVOKED")


def require_role(role: str) -> Callable[..., Awaitable[AuthenticatedUser]]:
    async def _check(
        current_user: ActiveUser,
        identity: CurrentIdentity,
        db: Annotated[AsyncSession, Depends(get_db)],
    ) -> AuthenticatedUser:
        accepted_roles = {role}
        if role == "admin":
            accepted_roles.add("super_admin")
        if current_user.role not in accepted_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN, detail="INSUFFICIENT_PERMISSION"
            )
        if current_user.role == "super_admin":
            _require_valid_super_admin_elevation(identity)
            await _require_live_super_admin_session(current_user, identity, db)
            return current_user
        if role == "admin":
            if identity.get("mfa") is not True:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN, detail="ADMIN_MFA_REQUIRED"
                )
            await _require_live_staff_session(current_user, identity, db)
        return current_user

    return _check


async def require_catalog_manager(
    current_user: ActiveUser,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AuthenticatedUser:
    """Catalog Staff has an explicit capability, never general Admin access."""
    if current_user.role == "catalog_staff":
        if current_user.password_change_required:
            raise HTTPException(status_code=403, detail="PASSWORD_CHANGE_REQUIRED")
        if identity.get("mfa") is not True:
            raise HTTPException(status_code=403, detail="ADMIN_MFA_REQUIRED")
        await _require_live_staff_session(current_user, identity, db)
        return current_user
    return await require_role("admin")(current_user, identity, db)


CatalogManager = Annotated[AuthenticatedUser, Depends(require_catalog_manager)]


Admin = Annotated[AuthenticatedUser, Depends(require_role("admin"))]


async def require_super_admin(
    current_user: ActiveUser,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AuthenticatedUser:
    if current_user.role != "super_admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="INSUFFICIENT_PERMISSION")
    _require_valid_super_admin_elevation(identity)
    await _require_live_super_admin_session(current_user, identity, db)
    return current_user


async def require_buyer_portal_access(
    current_user: ActiveUser,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AuthenticatedUser:
    """Allow Buyers and elevated Super Admins to inspect the Buyer dashboard."""
    if current_user.role == "buyer":
        return current_user
    if current_user.role == "super_admin":
        _require_valid_super_admin_elevation(identity)
        await _require_live_super_admin_session(current_user, identity, db)
        return current_user
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="INSUFFICIENT_PERMISSION")


async def require_buyer_owner(
    current_user: ActiveUser, identity: CurrentIdentity
) -> AuthenticatedUser:
    """Require a real Buyer session for Buyer-owned mutations and private data."""
    if current_user.role != "buyer" or identity.get("support_session_id"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="BUYER_ONLY")
    return current_user


SuperAdmin = Annotated[AuthenticatedUser, Depends(require_super_admin)]


async def require_recent_super_admin(
    current_user: Annotated[AuthenticatedUser, Depends(require_super_admin)],
    identity: CurrentIdentity,
) -> AuthenticatedUser:
    elevated_at = identity.get("super_admin_elevated_at")
    now = int(time.time())
    is_fresh = (
        isinstance(elevated_at, int)
        and now - SUPER_ADMIN_STEP_UP_TTL_SECONDS
        <= elevated_at
        <= now + SUPER_ADMIN_CLOCK_SKEW_SECONDS
    )
    if not is_fresh:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="SUPER_ADMIN_STEP_UP_REQUIRED",
        )
    return current_user


RecentSuperAdmin = Annotated[AuthenticatedUser, Depends(require_recent_super_admin)]

__all__ = [
    "ActiveUser",
    "ActiveStreamUser",
    "Admin",
    "CatalogManager",
    "RecentSuperAdmin",
    "SuperAdmin",
    "require_active_user",
    "require_active_stream_user",
    "require_buyer_portal_access",
    "require_buyer_owner",
    "require_catalog_manager",
    "require_recent_super_admin",
    "require_role",
    "require_super_admin",
    "SUPER_ADMIN_ELEVATION_TTL_SECONDS",
    "SUPER_ADMIN_CLOCK_SKEW_SECONDS",
    "SUPER_ADMIN_STEP_UP_TTL_SECONDS",
]
