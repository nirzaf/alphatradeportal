from typing import Annotated, Callable

from fastapi import Depends, HTTPException, status
from app.modules.buyers.dependencies import get_current_portal_user
from app.modules.buyers.models import User
from app.platform.auth.jwt_verifier import CurrentIdentity


async def require_active_user(current_user: Annotated[User, Depends(get_current_portal_user)]) -> User:
    if current_user.status != "active":
        detail = {
            "pending": "ACCOUNT_PENDING_APPROVAL",
            "pending_approval": "ACCOUNT_PENDING_APPROVAL",
            "suspended": "ACCOUNT_SUSPENDED",
            "disabled": "ACCOUNT_DISABLED",
        }.get(current_user.status, "ACCOUNT_NOT_ACTIVE")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)
    return current_user


ActiveUser = Annotated[User, Depends(require_active_user)]


def require_role(role: str) -> Callable[..., object]:
    async def _check(current_user: ActiveUser, identity: CurrentIdentity) -> User:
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


Admin = Annotated[User, Depends(require_role("admin"))]
