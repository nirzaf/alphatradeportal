"""Bounded profile/security projections and the sanitized auth-owned session bridge."""

from datetime import datetime, timedelta, timezone
from typing import Any, Literal, NoReturn

import httpx
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.access_schemas import (
    RevokeSessionCommand,
    SecurityActivityOut,
    SecurityEventOut,
    SessionActionOut,
    SessionListOut,
    SuperSessionCommand,
    TargetSessionCommand,
    UserSecurityOut,
)
from app.modules.administration.access_service import authorize_security_actor, effective_access_out
from app.modules.buyers.public import User
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.policy import current_policy
from app.platform.http.client import get_http_client
from app.platform.observability.audit import AuditEvent
from app.platform.observability.observability import request_headers
from app.platform.observability.redaction import redact_text
from app.platform.settings.config import settings

Scope = Literal["self", "staff", "super_admin"]
# Only event names emitted by current business writers. The metric counts
# recorded actions, not every UI operation or authentication/audit receipt.
BUSINESS_ACTIONS = frozenset(
    {
        "order_created",
        "order_status_changed",
        "order_items_altered",
        "order_fulfillment_updated",
        "order_shipment_recorded",
        "buyer_order_claim_submitted",
        "admin_order_claim_status_changed",
        "buyer_status_changed",
        "profile_updated",
        "buyer_application_received",
        "product_created",
        "product_updated",
        "product_replaced",
        "price_changed",
        "product_archived",
        "product_restored",
        "product_offer_updated",
        "product_additional_categories_updated",
        "product_bulk_import",
        "product_image_staged",
        "product_images_staged",
        "product_images_released",
        "product_image_enhancement_approved",
        "product_image_enhancement_rejected",
        "media_assets_uploaded",
        "media_asset_updated",
        "media_asset_deleted",
        "media_asset_enhanced",
        "admin_business_content_changed",
        "admin_promo_broadcast_requested",
        "catalog_staff_updated",
        "catalog_staff_lifecycle_changed",
        "user_access_replaced",
        "access_role_created",
        "access_role_updated",
        "access_role_archived",
    }
)
USER_SECURITY_EVENTS = frozenset(
    {
        "user_access_replaced",
        "catalog_staff_lifecycle_changed",
        "catalog_staff_updated",
        "super_admin_user_status_changed",
        "super_admin_bulk_status_changed",
        "super_admin_role_changed",
    }
)
AUTH_SECURITY_EVENTS = frozenset(
    {
        "session_command",
        "sessions_revoked",
        "catalog_staff_created",
        "catalog_staff_invitation_rotated",
        "catalog_staff_password_completed",
        "password_changed",
        "password_reset",
        "mfa_reset",
        "emergency_password_reset",
    }
)
SAFE_BRIDGE_ERRORS = {
    "SESSION_REVOKED",
    "INSUFFICIENT_PERMISSION",
    "DELEGATION_NOT_ALLOWED",
    "ADMIN_MFA_REQUIRED",
    "ADMIN_STEP_UP_REQUIRED",
    "SUPER_ADMIN_STEP_UP_REQUIRED",
    "SUPER_ADMIN_ELEVATION_REQUIRED",
    "CONFIRMATION_MISMATCH",
    "SESSION_OPERATION_CONFLICT",
    "INVALID_SESSION_COMMAND",
    "INVALID_SECURITY_REASON",
    "STAFF_NOT_FOUND",
    "AUTH_IDENTITY_REQUIRED",
    "SECURITY_PRECONDITION_REQUIRED",
    "INVALID_SECURITY_COMMAND",
    "SUPER_ADMIN_SELF_ACTION_FORBIDDEN",
    "RECOVERY_UNAVAILABLE",
    "EMAIL_ALREADY_EXISTS",
}


def auth_action_error(status_code: int, data: Any, unknown: str) -> NoReturn:
    code = data.get("error") if isinstance(data, dict) else None
    if isinstance(code, str) and code in SAFE_BRIDGE_ERRORS:
        raise HTTPException(
            status_code=status_code if status_code in {401, 403, 404, 409, 422, 428} else 503,
            detail=code,
        )
    raise HTTPException(status_code=503, detail=unknown)


def forbid_support(identity: dict) -> None:
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_SECURITY_ACTION_FORBIDDEN")


async def own_profile(db: AsyncSession, identity: dict) -> User | None:
    forbid_support(identity)
    return (
        await db.execute(select(User).where(User.auth_user_id == identity["sub"]))
    ).scalar_one_or_none()


async def authorize_target(
    db: AsyncSession,
    actor: User,
    identity: dict,
    target_id: int,
    permission: str,
    *,
    staff_only: bool,
    write: bool = False,
) -> User:
    forbid_support(identity)
    await authorize_security_actor(
        actor, identity, db, permission, recent=write, super_only=not staff_only
    )
    query = select(User).where(User.id == target_id)
    if staff_only:
        query = query.where(User.role == "catalog_staff")
    target = (await db.execute(query)).scalar_one_or_none()
    if target is None:
        raise HTTPException(
            status_code=404, detail="STAFF_NOT_FOUND" if staff_only else "USER_NOT_FOUND"
        )
    if staff_only and actor.id == target.id:
        raise HTTPException(status_code=403, detail="DELEGATION_NOT_ALLOWED")
    return target


async def session_bridge(
    db: AsyncSession,
    *,
    identity: dict,
    actor: User | AuthenticatedUser | None,
    target: User | None,
    scope: Scope,
    page: int = 1,
    limit: int = 25,
    command: RevokeSessionCommand | TargetSessionCommand | SuperSessionCommand | None = None,
    session_id: str | None = None,
    mode: str = "single",
) -> SessionListOut | SessionActionOut:
    forbid_support(identity)
    target_auth = (
        target.auth_user_id
        if target is not None
        else identity.get("sub")
        if scope == "self"
        else None
    )
    if not target_auth:
        raise HTTPException(status_code=409, detail="AUTH_IDENTITY_REQUIRED")
    payload: dict[str, Any] = {
        "actorId": actor.id if actor else None,
        "actorSessionId": identity.get("session_id"),
        "currentSessionId": identity.get("session_id"),
        "scope": scope,
    }
    if command is None:
        payload.update(page=page, limit=limit)
        action = "query"
    else:
        payload.update(mode=mode, reason=command.reason, operationId=str(command.operation_id))
        if session_id is not None:
            payload["sessionId"] = session_id
        if command.confirmation is not None:
            payload["confirmation"] = command.confirmation
        action = "revoke"
    # Only reads occurred before this bridge. Close that read transaction so
    # auth-service can lock the same sponsor/target without holding business locks.
    await db.commit()
    client = await get_http_client("auth-admin", timeout=10.0)
    headers = {
        "x-internal-auth-admin-token": settings.internal_auth_admin_token,
        **request_headers(),
    }
    try:
        response = await client.post(
            f"{settings.auth_service_url}/internal/auth/users/{target_auth}/sessions/{action}",
            headers=headers,
            json=payload,
        )
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=503,
            detail="AUTH_SESSION_UNAVAILABLE"
            if command is None
            else "AUTH_SESSION_OUTCOME_UNCONFIRMED",
        ) from exc
    if response.status_code >= 400:
        try:
            error_data = response.json()
        except ValueError:
            error_data = None
        auth_action_error(
            response.status_code,
            error_data,
            "AUTH_SESSION_UNAVAILABLE" if command is None else "AUTH_SESSION_OUTCOME_UNCONFIRMED",
        )
    try:
        data = response.json()
        return (
            SessionListOut.model_validate(data)
            if command is None
            else SessionActionOut.model_validate(data)
        )
    except (ValueError, ValidationError) as exc:
        raise HTTPException(
            status_code=503,
            detail="AUTH_SESSION_UNAVAILABLE"
            if command is None
            else "AUTH_SESSION_OUTCOME_UNCONFIRMED",
        ) from exc


async def security_summary(
    db: AsyncSession, *, identity: dict, actor: User | None, target: User | None, scope: Scope
) -> UserSecurityOut:
    forbid_support(identity)
    own = scope == "self"
    grants = (
        (await current_policy(actor, db))["result"].permissions
        if actor and actor.role == "admin"
        else frozenset()
    )
    sessions_allowed = own or scope == "super_admin" or "staff.sessions.read" in grants
    activity_allowed = own or scope == "super_admin" or "staff.audit.read" in grants
    access = await effective_access_out(db, target) if target is not None else None
    # Capture values before a bridge finishes the read transaction.
    values = {
        "id": target.id if target else None,
        "name": target.contact_name if target else None,
        "email": target.email if target else None,
        "portal_role": target.role if target else None,
        "status": target.status if target else None,
        "access": access,
        "last_active_at": target.last_active_at if target else None,
        "active_session_count": None,
        "sessions_availability": "not_authorized",
        "audited_actions_30d": None,
        "activity_availability": "not_authorized",
        "as_of": datetime.now(timezone.utc),
    }
    if activity_allowed:
        now = datetime.now(timezone.utc)
        values["audited_actions_30d"] = (
            int(
                (
                    await db.scalar(
                        select(func.count())
                        .select_from(AuditEvent)
                        .where(
                            AuditEvent.actor_id == target.id,
                            AuditEvent.event_type.in_(BUSINESS_ACTIONS),
                            AuditEvent.created_at >= now - timedelta(days=30),
                            AuditEvent.created_at <= now,
                        )
                    )
                )
                or 0
            )
            if target
            else None
        )
        values["activity_availability"] = "available" if target else "unavailable"
    if sessions_allowed:
        try:
            result = await session_bridge(
                db, identity=identity, actor=actor, target=target, scope=scope, limit=1
            )
            assert isinstance(result, SessionListOut)
            values["active_session_count"] = result.active_session_count
            values["sessions_availability"] = "available"
            values["as_of"] = result.as_of
        except HTTPException as exc:
            if exc.status_code != 503:
                raise
            values["sessions_availability"] = "unavailable"
    return UserSecurityOut.model_validate(values)


async def security_activity(
    db: AsyncSession, target: User, page: int, limit: int
) -> SecurityActivityOut:
    # Disjoint allowlists avoid counting mirrored auth receipts as business
    # activity. Public rows deliberately exclude arbitrary previous/new metadata.
    query = """
      SELECT id,event_type,'business'::text AS source,'success'::text AS outcome,created_at,actor_id,:target::bigint AS target_id,reason
      FROM audit_events WHERE target_type='portal_user' AND target_id=:target_text AND event_type=ANY(CAST(:business AS text[]))
      UNION ALL
      SELECT id,event_type,'auth'::text AS source,outcome,created_at,actor_user_id AS actor_id,:target::bigint AS target_id,NULL::text AS reason
      FROM auth_audit_logs WHERE portal_user_id=:target AND event_type=ANY(CAST(:auth AS text[]))
    """
    # CAST notation avoids SQLAlchemy interpreting a PostgreSQL shorthand cast
    # as part of a parameter name.
    query = query.replace(":target::bigint", "CAST(:target AS bigint)")
    params = {
        "target": target.id,
        "target_text": str(target.id),
        "business": sorted(USER_SECURITY_EVENTS),
        "auth": sorted(AUTH_SECURITY_EVENTS),
    }
    total = int((await db.scalar(text("SELECT count(*) FROM (" + query + ") events"), params)) or 0)
    rows = (
        (
            await db.execute(
                text(
                    "SELECT * FROM ("
                    + query
                    + ") events ORDER BY created_at DESC,source,id DESC LIMIT :limit OFFSET :offset"
                ),
                params | {"limit": limit, "offset": (page - 1) * limit},
            )
        )
        .mappings()
        .all()
    )
    return SecurityActivityOut(
        items=[
            SecurityEventOut.model_validate(
                dict(row) | {"reason": redact_text(row["reason"]) if row["reason"] else None}
            )
            for row in rows
        ],
        total=total,
        page=page,
        limit=limit,
    )


async def credential_security_bridge(
    db: AsyncSession,
    *,
    identity: dict,
    actor: User | AuthenticatedUser,
    target: User,
    scope: Scope,
    action: Literal["password-reset", "reset-mfa"],
    reason: str,
) -> dict[str, Any]:
    """Auth owns the atomic cutoff/audit; delivery is a separate truthful outcome."""
    forbid_support(identity)
    if not target.auth_user_id:
        raise HTTPException(status_code=409, detail="AUTH_IDENTITY_REQUIRED")
    await authorize_security_actor(
        actor, identity, db, "staff.manage", recent=True, super_only=scope == "super_admin"
    )
    await db.commit()  # No business mutation precedes this remote security command.
    client = await get_http_client("auth-admin", timeout=10.0)
    try:
        response = await client.post(
            f"{settings.auth_service_url}/internal/auth/users/{target.auth_user_id}/{action}",
            headers={
                "x-internal-auth-admin-token": settings.internal_auth_admin_token,
                **request_headers(),
            },
            json={
                "actorId": actor.id,
                "actorSessionId": identity.get("session_id"),
                "scope": scope,
                "reason": reason,
            },
        )
        data = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=503, detail="AUTH_SECURITY_OUTCOME_UNCONFIRMED") from exc
    if not isinstance(data, dict):
        raise HTTPException(status_code=503, detail="AUTH_SECURITY_OUTCOME_UNCONFIRMED")
    if data.get("securityCommitted") is not True:
        auth_action_error(response.status_code, data, "AUTH_SECURITY_OUTCOME_UNCONFIRMED")
    try:
        cutoff = datetime.fromisoformat(data["cutoff"].replace("Z", "+00:00"))
        count = data["revoked_count"]
        if cutoff.tzinfo is None or type(count) is not int or count < 0:
            raise ValueError("Invalid receipt")
    except (KeyError, ValueError, TypeError, AttributeError) as exc:
        raise HTTPException(status_code=503, detail="AUTH_SECURITY_OUTCOME_UNCONFIRMED") from exc
    sent = response.is_success and data.get("notificationSent") is True
    return {
        "ok": sent,
        "security_committed": True,
        "notification_sent": sent,
        "cutoff": cutoff.isoformat(),
        "revoked_count": count,
    }
