from typing import Annotated

from fastapi import Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.user import User
from app.security.jwt_verifier import CurrentIdentity


async def get_current_portal_user(
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> User:
    auth_user_id = identity.get("sub")
    result = await db.execute(select(User).where(User.auth_user_id == auth_user_id))
    user = result.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="PORTAL_PROFILE_REQUIRED")
    return user


CurrentUser = Annotated[User, Depends(get_current_portal_user)]
