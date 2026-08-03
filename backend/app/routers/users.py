from typing import Annotated

from fastapi import APIRouter, Depends

from app.dependencies import CurrentUser
from app.schemas.users import UserOut
from app.security.permissions import ActiveUser

router = APIRouter(prefix="/api/users", tags=["users"])


def to_user_out(user: object) -> UserOut:
    return UserOut(
        id=user.id,
        email=user.email,
        name=user.contact_name,
        role=user.role,
        status=user.status,
    )


@router.get("/me", response_model=UserOut)
async def me(current_user: CurrentUser) -> UserOut:
    return to_user_out(current_user)


@router.get("/active", response_model=UserOut)
async def active_me(current_user: ActiveUser) -> UserOut:
    return to_user_out(current_user)
