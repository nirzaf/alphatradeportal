"""Request-local policy hooks. The composition root supplies the data owner."""

from collections.abc import Awaitable, Callable
from typing import Any

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.permissions import PERMISSIONS, EffectiveAccess

# All security writers take exclusive; business writes take shared before policy
# loading. This is the serialization point, before user/role/domain row locks.
POLICY_LOCK = 6401042901
PolicyLoader = Callable[[Any, AsyncSession], Awaitable[dict[str, Any]]]
_loader: PolicyLoader | None = None
UserLocker = Callable[[AsyncSession, list[int]], Awaitable[dict[int, Any]]]
_locker: UserLocker | None = None


def register_policy_loader(loader: PolicyLoader) -> None:
    global _loader
    _loader = loader


async def policy_lock(db: AsyncSession, *, exclusive: bool = False) -> None:
    name = "pg_advisory_xact_lock" if exclusive else "pg_advisory_xact_lock_shared"
    await db.execute(text(f"SELECT {name}(:key)"), {"key": POLICY_LOCK})


async def current_policy(user: Any, db: AsyncSession, *, refresh: bool = False) -> dict[str, Any]:
    key = ("access_policy", user.id)
    if refresh:
        db.info.pop(key, None)
    if key not in db.info:
        if _loader is None:
            raise HTTPException(status_code=503, detail="ACCESS_POLICY_UNAVAILABLE")
        try:
            db.info[key] = await _loader(user, db)
        except SQLAlchemyError as exc:
            raise HTTPException(status_code=503, detail="ACCESS_POLICY_UNAVAILABLE") from exc
    return db.info[key]


async def require_permissions(user: Any, db: AsyncSession, *permissions: str) -> dict[str, Any]:
    if any(key not in PERMISSIONS for key in permissions):
        raise RuntimeError("Unregistered permission declaration")
    policy = await current_policy(user, db)
    result: EffectiveAccess = policy["result"]
    if not result.valid:
        raise HTTPException(status_code=403, detail="ACCESS_POLICY_INVALID")
    if not set(permissions) <= result.permissions:
        raise HTTPException(status_code=403, detail="INSUFFICIENT_PERMISSION")
    return policy


def register_security_user_locker(locker: UserLocker) -> None:
    global _locker
    _locker = locker


async def lock_security_users(
    db: AsyncSession, actor_id: int, target_id: int | None = None
) -> dict[int, Any]:
    await policy_lock(db, exclusive=True)
    if _locker is None:
        raise HTTPException(status_code=503, detail="ACCESS_POLICY_UNAVAILABLE")
    return await _locker(db, sorted({actor_id, target_id} - {None}))
