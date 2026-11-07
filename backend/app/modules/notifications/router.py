"""In-app notification HTTP boundary."""

import asyncio
import base64
import binascii
import json
import math
from datetime import datetime, timezone
from typing import Annotated, AsyncIterator, Awaitable, Callable

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.access import ENTITY_PERMISSIONS, notification_predicate
from app.modules.notifications.models import Notification
from app.modules.notifications.realtime import (
    APP_UPDATE_EVENT,
    NOTIFICATION_EVENT,
    NOTIFICATION_STREAM_HEARTBEAT_SECONDS,
    STOCK_CHANGE_EVENT,
    notification_broker,
    stream_lifetime_seconds,
)
from app.modules.notifications.schemas import (
    NotificationListResponse,
    NotificationOut,
    NotificationReadBatch,
    NotificationReadBatchResponse,
)
from app.platform.auth.access import require_active_stream_user, require_active_user
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.database.pagination import page_params

router = APIRouter(prefix="/api/v1/notifications", tags=["notifications"])


def _sse_event(event_type: str = NOTIFICATION_EVENT) -> str:
    if event_type not in {NOTIFICATION_EVENT, STOCK_CHANGE_EVENT, APP_UPDATE_EVENT}:
        raise ValueError("Unsupported notification stream event")
    return f"event: {event_type}\ndata: {{}}\n\n"


async def _notification_stream(
    request: Request,
    *,
    user_id: int,
    max_lifetime_seconds: int,
    validate: Callable[[], Awaitable[bool]] | None = None,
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
                if validate is not None and not await validate():
                    return
                yield ": keep-alive\n\n"
                continue
            if await request.is_disconnected():
                return
            if validate is not None and not await validate():
                return
            for event_type in notification_broker.take_pending_events(queue):
                yield _sse_event(event_type)
    finally:
        notification_broker.unsubscribe(user_id, queue)


@router.get("/stream", include_in_schema=False)
async def stream_notifications(
    request: Request,
    user: Annotated[AuthenticatedUser, Depends(require_active_stream_user)],
    identity: CurrentIdentity,
):
    from fastapi.responses import StreamingResponse

    from app.platform.auth.dependencies import resolve_current_portal_user
    from app.platform.auth.normal_session import validate_normal_session
    from app.platform.auth.policy import current_policy
    from app.platform.auth.support import validate_support_grant
    from app.platform.database.database import async_session

    async def validate() -> bool:
        try:
            async with async_session() as db:
                if identity.get("support_session_id"):
                    await validate_support_grant(identity, db)
                else:
                    await validate_normal_session(identity, db)
                current = await resolve_current_portal_user(identity, db, request)
                if current.id != user.id:
                    return False
                if current.role in {"admin", "catalog_staff"}:
                    policy = await current_policy(current, db)
                    permissions = policy["result"].permissions
                    return policy["result"].valid and bool(
                        (
                            set(ENTITY_PERMISSIONS.values())
                            | {"tasks.read", "catalog.read", "inventory.read"}
                        )
                        & permissions
                    )
                return True
        except Exception:
            return False

    return StreamingResponse(
        _notification_stream(
            request,
            user_id=int(user.id),
            max_lifetime_seconds=stream_lifetime_seconds(identity),
            validate=validate,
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
    unreadOnly: bool = False,
    cursor: str | None = None,
) -> NotificationListResponse:
    if cursor and page != 1:
        raise HTTPException(status_code=422, detail="Use either page or cursor pagination")
    cursor_created_at: datetime | None = None
    cursor_id: int | None = None
    if cursor:
        if len(cursor) > 512:
            raise HTTPException(status_code=422, detail="Invalid notification cursor")
        try:
            payload = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
            if (
                not isinstance(payload, dict)
                or payload.get("v") != 1
                or isinstance(payload.get("v"), bool)
                or not isinstance(payload.get("v"), int)
                or payload.get("u") is not bool(unreadOnly)
                or isinstance(payload.get("id"), bool)
                or not isinstance(payload.get("id"), int)
                or payload["id"] <= 0
            ):
                raise ValueError
            cursor_id = payload["id"]
            stamp = payload.get("at")
            if stamp is not None:
                if not isinstance(stamp, str):
                    raise ValueError
                cursor_created_at = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
                if cursor_created_at.tzinfo is None:
                    raise ValueError
        except (ValueError, TypeError, KeyError, binascii.Error, json.JSONDecodeError):
            raise HTTPException(status_code=422, detail="Invalid notification cursor") from None

    visibility = await notification_predicate(db, user)
    matching_predicates = [Notification.user_id == user.id, visibility]
    if unreadOnly:
        matching_predicates.append(Notification.read_at.is_(None))
    predicates = list(matching_predicates)
    if cursor_id is not None:
        if cursor_created_at is None:
            predicates.append(and_(Notification.created_at.is_(None), Notification.id < cursor_id))
        else:
            predicates.append(
                or_(
                    Notification.created_at < cursor_created_at,
                    and_(Notification.created_at == cursor_created_at, Notification.id < cursor_id),
                    Notification.created_at.is_(None),
                )
            )

    offset, limit = page_params(page, limit) if cursor is None else (0, limit)
    total = (
        await db.execute(select(func.count()).select_from(Notification).where(*matching_predicates))
    ).scalar_one()
    unread = (
        await db.execute(
            select(func.count())
            .select_from(Notification)
            .where(Notification.user_id == user.id, Notification.read_at.is_(None), visibility)
        )
    ).scalar_one()
    result = await db.execute(
        select(Notification)
        .where(*predicates)
        .order_by(Notification.created_at.desc().nullslast(), Notification.id.desc())
        .offset(offset)
        .limit(limit + (1 if cursor else 0))
    )
    rows = list(result.scalars().all())
    has_cursor_more = bool(cursor and len(rows) > limit)
    if cursor and has_cursor_more:
        rows = rows[:limit]
    notifications = [
        NotificationOut(
            id=item.id,
            type=item.type,
            title=item.title if isinstance(item.title, str) else "Notification",
            body=(item.body[:4000] if isinstance(item.body, str) else None),
            bodyTruncated=isinstance(item.body, str) and len(item.body) > 4000,
            title_key=item.title_key,
            body_key=item.body_key,
            variables=_safe_notification_variables(item.variables_json),
            entity_type=item.entity_type,
            entity_id=item.entity_id,
            read=item.read_at is not None,
            readAt=item.read_at.isoformat() if item.read_at else None,
            target=_notification_target(item),
            created_at=item.created_at.isoformat() if item.created_at else "",
        )
        for item in rows
    ]
    has_more = len(rows) > 0 and (has_cursor_more if cursor else page * limit < total)
    next_cursor = None
    if has_more and rows and cursor is not None:
        last = rows[-1]
        payload = {
            "v": 1,
            "u": bool(unreadOnly),
            "at": last.created_at.isoformat() if last.created_at else None,
            "id": last.id,
        }
        next_cursor = (
            base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
            .decode("ascii")
            .rstrip("=")
        )
    elif has_more and rows:
        last = rows[-1]
        payload = {
            "v": 1,
            "u": bool(unreadOnly),
            "at": last.created_at.isoformat() if last.created_at else None,
            "id": last.id,
        }
        next_cursor = (
            base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
            .decode("ascii")
            .rstrip("=")
        )
    return NotificationListResponse(
        notifications=notifications,
        unreadCount=unread,
        totalCount=total,
        nextPage=page + 1 if has_more and cursor is None else None,
        nextCursor=next_cursor,
        asOfUtc=datetime.now(timezone.utc).isoformat(),
    )


def _notification_target(item: Notification) -> dict[str, str | int | None] | None:
    entity_id = (item.entity_id or "").strip()
    if item.entity_type == "order" and entity_id:
        return {"version": 1, "kind": "order", "orderNumber": entity_id}
    if item.entity_type == "task":
        if not _is_canonical_task_id(entity_id):
            return None
        # Keep PostgreSQL BIGINT identifiers lossless on the JavaScript wire.
        return {"version": 1, "kind": "task", "id": entity_id}
    if item.entity_type == "inventory_product":
        if not _is_canonical_task_id(entity_id):
            return None
        return {"version": 1, "kind": "inventoryProduct", "productId": entity_id}
    if item.entity_type in {
        "buyer",
        "feedback",
        "product",
        "claim",
        "product_image",
        "media_asset",
    }:
        try:
            entity_number = int(entity_id)
        except (ValueError, TypeError):
            return None
        if entity_number <= 0:
            return None
        kind = {
            "buyer": "buyer",
            "feedback": "feedback",
            "product": "product",
            "claim": "claim",
            "product_image": "productImage",
            "media_asset": "mediaAsset",
        }[item.entity_type]
        target: dict[str, str | int | None] = {
            "version": 1,
            "kind": kind,
            "id": entity_number,
        }
        if kind == "productImage":
            image_id = (
                item.variables_json.get("imageId")
                if isinstance(item.variables_json, dict)
                else None
            )
            if isinstance(image_id, int) and not isinstance(image_id, bool) and image_id > 0:
                target["imageId"] = image_id
            target["productId"] = entity_number
            target.pop("id", None)
        return target
    return None


def _is_canonical_task_id(value: str) -> bool:
    return (
        bool(value)
        and value.isascii()
        and value.isdecimal()
        and value[0] != "0"
        and len(value) <= 19
        and (len(value) < 19 or value <= "9223372036854775807")
    )


def _safe_notification_variables(value: object) -> dict[str, str | int | float | None] | None:
    """Bound optional JSON metadata so one legacy/corrupt row cannot break the inbox."""
    if not isinstance(value, dict):
        return None
    safe: dict[str, str | int | float | None] = {}
    for key, item in list(value.items())[:32]:
        if not isinstance(key, str) or not key or len(key) > 80:
            continue
        if isinstance(item, bool):
            continue
        elif isinstance(item, int) and abs(item) <= 9_007_199_254_740_991:
            safe[key] = item
        elif isinstance(item, float) and math.isfinite(item):
            safe[key] = item
        elif isinstance(item, str):
            safe[key] = item[:500]
        elif item is None:
            safe[key] = None
    return safe


@router.patch("/read", response_model=NotificationReadBatchResponse)
async def mark_notifications_read(
    body: NotificationReadBatch,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    user: Annotated[AuthenticatedUser, Depends(require_active_user)],
) -> NotificationReadBatchResponse:
    visibility = await notification_predicate(db, user)
    requested_ids = list(dict.fromkeys(body.ids))
    owned_ids = list(
        (
            await db.execute(
                select(Notification.id).where(
                    Notification.user_id == user.id,
                    Notification.id.in_(requested_ids),
                    visibility,
                )
            )
        ).scalars()
    )
    if owned_ids:
        changed = await db.execute(
            update(Notification)
            .where(
                Notification.user_id == user.id,
                Notification.id.in_(owned_ids),
                Notification.read_at.is_(None),
                visibility,
            )
            .values(read_at=datetime.now(timezone.utc))
            .returning(Notification.id)
        )
        changed_ids = changed.scalars().all()
        if changed_ids:
            from app.modules.notifications.realtime import publish_notification_changed

            await publish_notification_changed(db, user.id)
    unread_count = (
        await db.execute(
            select(func.count())
            .select_from(Notification)
            .where(
                Notification.user_id == user.id,
                Notification.read_at.is_(None),
                visibility,
            )
        )
    ).scalar_one()
    return NotificationReadBatchResponse(
        acknowledged=sorted(owned_ids),
        unavailable=sorted(set(requested_ids) - set(owned_ids)),
        unreadCount=unread_count,
    )


@router.patch("/{notification_id}/read")
async def mark_read(
    notification_id: int,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    user: Annotated[AuthenticatedUser, Depends(require_active_user)],
) -> dict[str, bool]:
    visibility = await notification_predicate(db, user)
    result = await db.execute(
        select(Notification)
        .where(Notification.id == notification_id, Notification.user_id == user.id, visibility)
        .with_for_update()
    )
    notification = result.scalar_one_or_none()
    if notification is None:
        raise HTTPException(status_code=404, detail="Notification not found")
    if notification.read_at is None:
        notification.read_at = datetime.now(timezone.utc)
        from app.modules.notifications.realtime import publish_notification_changed

        await publish_notification_changed(db, user.id)
    return {"ok": True}
