from typing import Annotated

from fastapi import Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.database.database import get_db
from app.platform.auth.dependencies import CurrentUser, get_current_portal_user
from app.modules.buyers.models import User


async def load_user_for_auth(auth_user_id: str, db: AsyncSession) -> User | None:
    """Resolve the authoritative User ORM instance for platform auth."""
    result = await db.execute(select(User).where(User.auth_user_id == auth_user_id))
    return result.scalar_one_or_none()


async def get_current_buyer_model(
    current_user: Annotated[User, Depends(get_current_portal_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> User:
    """Resolve the authoritative User ORM model for the current request."""
    if isinstance(current_user, User):
        return current_user
    result = await db.execute(select(User).where(User.id == current_user.id))
    user = result.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="PORTAL_PROFILE_REQUIRED")
    return user


CurrentBuyerModel = Annotated[User, Depends(get_current_buyer_model)]

__all__ = [
    "CurrentBuyerModel",
    "CurrentUser",
    "get_current_buyer_model",
    "get_current_portal_user",
    "load_user_for_auth",
]
