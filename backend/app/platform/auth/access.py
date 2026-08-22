from typing import Annotated, Callable
import time

from fastapi import Depends, HTTPException, status
from app.platform.auth.dependencies import get_current_portal_user
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.jwt_verifier import CurrentIdentity


SUPER_ADMIN_ELEVATION_TTL_SECONDS = 60 * 60 * 24 * 7
SUPER_ADMIN_STEP_UP_TTL_SECONDS = 15 * 60


async def require_active_user(current_user: Annotated[AuthenticatedUser, Depends(get_current_portal_user)]) -> AuthenticatedUser:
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


ActiveUser = Annotated[AuthenticatedUser, Depends(require_active_user)]


def require_role(role: str) -> Callable[..., object]:
    async def _check(current_user: ActiveUser, identity: CurrentIdentity) -> AuthenticatedUser:
        accepted_roles = {role}
        if role == "admin":
            accepted_roles.add("super_admin")
        if current_user.role not in accepted_roles:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="INSUFFICIENT_PERMISSION")
        super_admin_has_email_elevation = (
            current_user.role == "super_admin"
            and identity.get("super_admin_elevated") is True
        )
        if role == "admin" and identity.get("mfa") is not True and not super_admin_has_email_elevation:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="ADMIN_MFA_REQUIRED")
        return current_user

    return _check


Admin = Annotated[AuthenticatedUser, Depends(require_role("admin"))]


async def require_super_admin(current_user: ActiveUser, identity: CurrentIdentity) -> AuthenticatedUser:
    elevated_until = identity.get("super_admin_elevated_until")
    if current_user.role != "super_admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="INSUFFICIENT_PERMISSION")
    if identity.get("super_admin_elevated") is not True or not isinstance(elevated_until, int):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="SUPER_ADMIN_ELEVATION_REQUIRED")
    if elevated_until <= int(time.time()):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="SUPER_ADMIN_ELEVATION_EXPIRED")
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
        and now - SUPER_ADMIN_STEP_UP_TTL_SECONDS <= elevated_at <= now + 30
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
    "Admin",
    "RecentSuperAdmin",
    "SuperAdmin",
    "require_active_user",
    "require_recent_super_admin",
    "require_role",
    "require_super_admin",
    "SUPER_ADMIN_ELEVATION_TTL_SECONDS",
    "SUPER_ADMIN_STEP_UP_TTL_SECONDS",
]
