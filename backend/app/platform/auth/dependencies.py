from datetime import datetime, timezone
from typing import Annotated, Any, Awaitable, Callable

from fastapi import BackgroundTasks, Depends, HTTPException, Request, status
from sqlalchemy import String, column, select, table, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.database.database import async_session, get_db
from app.platform.observability.observability import log_event, set_context

UserLoader = Callable[[str, AsyncSession], Awaitable[Any | None]]
_user_loader: UserLoader | None = None


def register_user_loader(loader: UserLoader | None) -> None:
    global _user_loader
    _user_loader = loader


async def resolve_current_portal_user(
    identity: CurrentIdentity, db: AsyncSession, request: Request | None = None
) -> Any:
    auth_user_id = identity.get("sub")
    if not auth_user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing subject")

    if _user_loader is not None:
        user = await _user_loader(auth_user_id, db)
    else:
        t = table(
            "portal_users",
            column("id"),
            column("auth_user_id", String),
            column("role", String),
            column("status", String),
            column("password_change_required"),
            column("business_name", String),
            column("email", String),
            column("contact_name", String),
            column("language_preference", String),
            column("last_active_at"),
        )
        result = await db.execute(select(t).where(t.c.auth_user_id == auth_user_id))
        user = result.scalar_one_or_none()

    if user is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="PORTAL_PROFILE_REQUIRED")

    set_context(user_id=str(user.id))
    if identity.get("support_session_id"):
        if user.role != identity.get("support_role") or user.id != identity.get(
            "support_target_id"
        ):
            raise HTTPException(status_code=401, detail="SUPPORT_TARGET_CHANGED")
        # Business audit records retain the real operator. Support browsing must
        # not make the target appear to have logged in or been active themselves.
        db.info["support_identity"] = {
            "actor_id": identity["support_actor_id"],
            "target_id": user.id,
            "support_session_id": identity["support_session_id"],
        }
        log_event(
            action="support.access",
            outcome="success",
            user_id=str(user.id),
            actor_id=identity["support_actor_id"],
            support_session_id=identity["support_session_id"],
        )
        if request is not None:
            from app.platform.auth.route_policy import authorize_request_user

            await authorize_request_user(user, identity, db, request)
        return user
    if request is not None:
        from app.platform.auth.route_policy import authorize_request_user

        await authorize_request_user(user, identity, db, request)
        return user
    now = datetime.now(timezone.utc)
    last_active_at = getattr(user, "last_active_at", None)
    should_update = True
    if isinstance(last_active_at, datetime):
        if last_active_at.tzinfo is None:
            last_active_at = last_active_at.replace(tzinfo=timezone.utc)
        should_update = (now - last_active_at).total_seconds() >= 60

    if should_update:
        user.last_active_at = now
        await db.flush()
        if getattr(user, "role", None) == "buyer":
            log_event(
                action="buyer.activity.heartbeat",
                message=f"Buyer activity tracked for user {user.id} ({getattr(user, 'business_name', '') or getattr(user, 'email', '')})",
                outcome="success",
                user_id=str(user.id),
                business=getattr(user, "business_name", ""),
                buyer_status=getattr(user, "status", ""),
            )

    return user


async def _activity_heartbeat(user_id: int) -> None:
    # A separate best-effort transaction cannot pre-lock an actor row before
    # security services acquire their documented ascending user-row locks.
    try:
        async with async_session() as db:
            await db.execute(
                text(
                    "UPDATE portal_users SET last_active_at=NOW() WHERE id=:id AND (last_active_at IS NULL OR last_active_at < NOW()-INTERVAL '60 seconds')"
                ),
                {"id": user_id},
            )
            await db.commit()
    except Exception as exc:
        log_event(action="auth.activity_unavailable", level="WARN", error_type=type(exc).__name__)


async def get_current_portal_user(
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
    request: Request,
    background_tasks: BackgroundTasks,
) -> Any:
    user = await resolve_current_portal_user(identity, db, request)
    if not identity.get("support_session_id"):
        background_tasks.add_task(_activity_heartbeat, user.id)
    return user


async def get_current_stream_user(identity: CurrentIdentity, request: Request) -> Any:
    """Resolve and close the auth DB session before an SSE body starts."""
    async with async_session() as db:
        try:
            user = await resolve_current_portal_user(identity, db, request)
            await db.commit()
            return user
        except Exception:
            await db.rollback()
            raise


CurrentUser = Annotated[Any, Depends(get_current_portal_user)]

__all__ = [
    "CurrentUser",
    "get_current_portal_user",
    "get_current_stream_user",
    "register_user_loader",
    "resolve_current_portal_user",
]
