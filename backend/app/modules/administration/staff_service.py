"""One versioned staff lifecycle; restrictions commit before bounded cleanup."""

from typing import Literal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.access_service import (
    authorize_security_actor,
    ensure_version,
    lock_security_users,
    security_error,
)
from app.modules.buyers.public import User
from app.platform.auth.admin_client import AuthAdminServiceError, invoke
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.policy import current_policy
from app.platform.observability.audit import record_event
from app.platform.observability.observability import log_event
from app.platform.observability.redaction import redact_text

TRANSITIONS = {
    "active": {"suspended", "disabled"},
    "suspended": {"active", "disabled"},
    "disabled": {"active"},
}


async def transition_staff_account(
    db: AsyncSession,
    actor: User | AuthenticatedUser,
    identity: dict,
    target_id: int,
    *,
    status: str,
    expected_version: int,
    reason: str,
    request_id: str | None,
    name: str | None = None,
) -> User:
    users = await lock_security_users(db, actor.id, target_id)
    actor = await authorize_security_actor(
        users.get(actor.id), identity, db, "staff.manage", recent=True
    )
    target = users.get(target_id)
    if target is None or target.role != "catalog_staff":
        security_error("STAFF_NOT_FOUND", 404)
    if actor.id == target.id:
        security_error("DELEGATION_NOT_ALLOWED", 403)
    ensure_version(target.access_version, expected_version)
    if status not in TRANSITIONS.get(target.status, set()):
        security_error("INVALID_STAFF_TRANSITION", 409)
    reason = reason.strip()
    if not 10 <= len(reason) <= 500:
        security_error("INVALID_SECURITY_REASON")
    if status == "active" and not (await current_policy(target, db, refresh=True))["result"].valid:
        security_error("ACCESS_POLICY_INVALID", 409)
    previous = {"status": target.status, "access_version": target.access_version}
    cutoff = (await db.execute(select(func.clock_timestamp()))).scalar_one()
    target.status = status
    target.status_reason = redact_text(reason) if status != "active" else None
    target.status_changed_at = cutoff
    target.sessions_valid_after = cutoff
    target.access_version += 1
    if name is not None:
        target.contact_name = name
    await record_event(
        db,
        event_type="catalog_staff_lifecycle_changed",
        actor_id=actor.id,
        target_type="portal_user",
        target_id=target.id,
        previous=previous,
        new={
            "status": status,
            "access_version": target.access_version,
            "sessions_valid_after": cutoff.isoformat(),
        },
        reason=reason,
        request_id=request_id,
    )
    return target


async def cleanup_sessions_after_commit(
    target: User, *, request_id: str | None
) -> Literal["success", "pending", "not_required"]:
    if not target.auth_user_id:
        return "not_required"
    if target.sessions_valid_after is None:
        raise RuntimeError("A captured session cutoff is required")
    try:
        await invoke(
            target.auth_user_id,
            "revoke-sessions",
            payload={"cutoff": target.sessions_valid_after.isoformat()},
        )
        return "success"
    except AuthAdminServiceError:
        log_event(
            action="security.sessions.cleanup_pending",
            outcome="failure",
            level="WARN",
            user_id=str(target.id),
            request_id=request_id,
        )
        return "pending"
