"""In-app notification HTTP boundary."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.models import Notification
from app.modules.notifications.schemas import NotificationListResponse, NotificationOut
from app.platform.auth.access import require_active_user
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_db
from app.platform.database.pagination import page_params

router = APIRouter(prefix="/api/v1/notifications", tags=["notifications"])


@router.get("", response_model=NotificationListResponse)
async def list_notifications(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: Annotated[AuthenticatedUser, Depends(require_active_user)],
    page: int = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> NotificationListResponse:
    offset, limit = page_params(page, limit)
    total = (
        await db.execute(
            select(func.count()).select_from(Notification).where(Notification.user_id == user.id)
        )
    ).scalar_one()
    unread = (
        await db.execute(
            select(func.count())
            .select_from(Notification)
            .where(Notification.user_id == user.id, Notification.read_at.is_(None))
        )
    ).scalar_one()
    result = await db.execute(
        select(Notification)
        .where(Notification.user_id == user.id)
        .order_by(Notification.created_at.desc())
        .offset(offset)
        .limit(limit)
    )
    notifications = [
        NotificationOut(
            id=item.id,
            type=item.type,
            title=item.title,
            body=item.body,
            title_key=item.title_key,
            body_key=item.body_key,
            variables=item.variables_json,
            entity_type=item.entity_type,
            entity_id=item.entity_id,
            read=item.read_at is not None,
            created_at=item.created_at.isoformat() if item.created_at else "",
        )
        for item in result.scalars().all()
    ]
    has_more = page * limit < total
    return NotificationListResponse(
        notifications=notifications,
        unreadCount=unread,
        totalCount=total,
        nextPage=page + 1 if has_more else None,
    )


@router.patch("/{notification_id}/read")
async def mark_read(
    notification_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: Annotated[AuthenticatedUser, Depends(require_active_user)],
) -> dict[str, bool]:
    result = await db.execute(
        select(Notification).where(
            Notification.id == notification_id, Notification.user_id == user.id
        )
    )
    notification = result.scalar_one_or_none()
    if notification is None:
        raise HTTPException(status_code=404, detail="Notification not found")
    if notification.read_at is None:
        from datetime import datetime, timezone

        notification.read_at = datetime.now(timezone.utc)
    return {"ok": True}
