"""In-app notification HTTP boundary."""

import asyncio
from typing import Annotated, AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.models import Notification
from app.modules.notifications.realtime import (
    NOTIFICATION_EVENT,
    NOTIFICATION_STREAM_HEARTBEAT_SECONDS,
    notification_broker,
    stream_lifetime_seconds,
)
from app.modules.notifications.schemas import NotificationListResponse, NotificationOut
from app.platform.auth.access import require_active_stream_user, require_active_user
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.database.database import get_db
from app.platform.database.pagination import page_params

router = APIRouter(prefix="/api/v1/notifications", tags=["notifications"])


def _sse_event() -> str:
    return f"event: {NOTIFICATION_EVENT}\ndata: {{}}\n\n"


async def _notification_stream(
    request: Request,
    *,
    user_id: int,
    max_lifetime_seconds: int,
) -> AsyncIterator[str]:
    queue = notification_broker.subscribe(user_id)
    started_at = asyncio.get_running_loop().time()
    try:
        yield ": connected\n\n"
        while True:
            if await request.is_disconnected():
                return
            remaining = max_lifetime_seconds - (asyncio.get_running_loop().time() - started_at)
            if remaining <= 0:
                return
            try:
                await asyncio.wait_for(
                    queue.get(), timeout=min(NOTIFICATION_STREAM_HEARTBEAT_SECONDS, remaining)
                )
            except asyncio.TimeoutError:
                yield ": keep-alive\n\n"
                continue
            if await request.is_disconnected():
                return
            yield _sse_event()
    finally:
        notification_broker.unsubscribe(user_id, queue)


@router.get("/stream", include_in_schema=False)
async def stream_notifications(
    request: Request,
    user: Annotated[AuthenticatedUser, Depends(require_active_stream_user)],
    identity: CurrentIdentity,
):
    from fastapi.responses import StreamingResponse

    return StreamingResponse(
        _notification_stream(
            request,
            user_id=int(user.id),
            max_lifetime_seconds=stream_lifetime_seconds(identity),
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-store",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
            "Vary": "Authorization",
        },
    )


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
        from app.modules.notifications.realtime import publish_notification_changed

        await publish_notification_changed(db, user.id)
    return {"ok": True}
