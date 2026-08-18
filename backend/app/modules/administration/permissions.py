from typing import Annotated
import time

from fastapi import Depends, HTTPException, status
from app.modules.buyers.public import ActiveUser, Admin, User, require_active_user, require_role
from app.platform.auth.jwt_verifier import CurrentIdentity

__all__ = [
    "ActiveUser",
    "Admin",
    "RecentSuperAdmin",
    "SuperAdmin",
    "User",
    "require_active_user",
    "require_recent_super_admin",
    "require_role",
    "require_super_admin",
]


async def require_super_admin(current_user: ActiveUser, identity: CurrentIdentity) -> User:
    elevated_until = identity.get("super_admin_elevated_until")
    if current_user.role != "super_admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="INSUFFICIENT_PERMISSION")
    if identity.get("super_admin_elevated") is not True or not isinstance(elevated_until, int):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="SUPER_ADMIN_ELEVATION_REQUIRED")
    if elevated_until <= int(time.time()):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="SUPER_ADMIN_ELEVATION_EXPIRED")
    return current_user


SuperAdmin = Annotated[User, Depends(require_super_admin)]


async def require_recent_super_admin(
    current_user: Annotated[User, Depends(require_super_admin)],
    identity: CurrentIdentity,
) -> User:
    elevated_at = identity.get("super_admin_elevated_at")
    now = int(time.time())
    is_fresh = isinstance(elevated_at, int) and now - 300 <= elevated_at <= now + 30
    if not is_fresh:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="SUPER_ADMIN_STEP_UP_REQUIRED",
        )
    return current_user


RecentSuperAdmin = Annotated[User, Depends(require_recent_super_admin)]
