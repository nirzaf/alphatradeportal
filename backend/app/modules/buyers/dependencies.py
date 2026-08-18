from datetime import datetime, timezone
from typing import Annotated

from fastapi import Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.database.database import get_db
from app.modules.buyers.models import User
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.observability.observability import log_event, set_context


async def get_current_portal_user(
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> User:
    auth_user_id = identity.get("sub")
    result = await db.execute(select(User).where(User.auth_user_id == auth_user_id))
    user = result.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="PORTAL_PROFILE_REQUIRED")
    set_context(user_id=str(user.id))
    now = datetime.now(timezone.utc)
    last_active_at = user.last_active_at
    should_update = True
    if isinstance(last_active_at, datetime):
        if last_active_at.tzinfo is None:
            last_active_at = last_active_at.replace(tzinfo=timezone.utc)
        should_update = (now - last_active_at).total_seconds() >= 60
    if should_update:
        user.last_active_at = now
        db.add(user)
        await db.flush()
        if user.role == "buyer":
            log_event(
                action="buyer.activity.heartbeat",
                message=f"Buyer activity tracked for user {user.id} ({user.business_name or user.email})",
                outcome="success",
                user_id=str(user.id),
                business=user.business_name,
                buyer_status=user.status,
            )
    return user


CurrentUser = Annotated[User, Depends(get_current_portal_user)]
