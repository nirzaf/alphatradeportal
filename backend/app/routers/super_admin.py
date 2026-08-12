"""Super Admin controls. All mutations require a live elevated Super Admin session."""
from datetime import datetime, timezone
from io import StringIO
from typing import Annotated, Any, AsyncIterator, Literal
import csv

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import String, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models.audit_event import AuditEvent
from app.models.auth_audit_log import AuthAuditLog
from app.models.email_outbox import EmailOutbox
from app.models.order import Order
from app.models.product import Product, ProductImageEnhancement, ProductImageJob
from app.models.system_setting import SystemSetting
from app.models.user import User
from app.schemas.super_admin import (
    AuditLogOut, BulkStatusRequest, OrderDecisionOverride, ReasonRequest, RoleRequest,
    ImageEnhancementReprocessRequest, SettingPatch, StatusRequest, SuperAdminUserList, SuperAdminUserOut,
)
from app.security.permissions import RecentSuperAdmin, SuperAdmin
from app.services import audit_service, outbox_service
from app.services.auth_admin_service import (
    AuthAdminServiceError,
    invoke as auth_invoke,
    revoke_sessions_batch,
)
from app.services.image_enhancement import enqueue_product_images
from app.services.order_override import OrderOverrideError, override_decision
from app.services.runtime_secrets import encrypt_secret
from app.services.runtime_settings import SETTING_DEFAULTS, SETTING_VALIDATORS, get_gemini_api_key, get_values

router = APIRouter(prefix="/api/super-admin", tags=["super-admin"])
SUPER_ADMIN_LOCK_ID = 821_034_117


def _require_confirmation(actual: str, *expected: str) -> None:
    normalized = actual.strip().casefold()
    if normalized not in {value.strip().casefold() for value in expected}:
        raise HTTPException(status_code=422, detail="CONFIRMATION_MISMATCH")


async def _lock_super_admin_changes(db: AsyncSession) -> None:
    await db.execute(text("SELECT pg_advisory_xact_lock(:lock_id)"), {"lock_id": SUPER_ADMIN_LOCK_ID})


async def _get_user(db: AsyncSession, user_id: int) -> User:
    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    return user


async def _active_super_admin_count(db: AsyncSession) -> int:
    return (await db.execute(select(func.count()).select_from(User).where(User.role == "super_admin", User.status == "active"))).scalar_one()


async def _guard_target(actor: User, target: User, db: AsyncSession, action: str) -> None:
    if actor.id == target.id and action in {"disable", "demote", "mfa_reset"}:
        raise HTTPException(status_code=409, detail="SUPER_ADMIN_SELF_ACTION_FORBIDDEN")
    if target.role == "super_admin" and target.status == "active" and action in {"disable", "demote"} and await _active_super_admin_count(db) <= 1:
        raise HTTPException(status_code=409, detail="LAST_SUPER_ADMIN_PROTECTED")


async def _require_user_confirmation(db: AsyncSession, target: User, actual: str) -> None:
    values = [f"USER {target.id}"]
    if target.email:
        values.append(target.email)
    normalized = actual.strip().casefold()
    if normalized in {value.casefold() for value in values}:
        return
    if target.auth_user_id:
        auth_email = await db.scalar(
            text("SELECT email FROM auth_users WHERE id=:auth_user_id"),
            {"auth_user_id": target.auth_user_id},
        )
        if auth_email:
            values.append(str(auth_email))
    _require_confirmation(actual, *values)


async def _revoke_sessions(target: User) -> None:
    if not target.auth_user_id:
        return
    try:
        await auth_invoke(target.auth_user_id, "revoke-sessions")
    except AuthAdminServiceError as exc:
        raise HTTPException(status_code=502, detail="AUTH_SERVICE_ACTION_FAILED") from exc


@router.get("/users", response_model=SuperAdminUserList)
async def list_users(
    db: Annotated[AsyncSession, Depends(get_db)],
    _super_admin: SuperAdmin,
    page: Annotated[int, Query(ge=1)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    search: Annotated[str | None, Query(max_length=190)] = None,
    role: Annotated[str | None, Query()] = None,
    account_status: Annotated[str | None, Query(alias="status")] = None,
) -> SuperAdminUserList:
    conditions = []
    params: dict[str, Any] = {"limit": limit, "offset": (page - 1) * limit}
    if search:
        conditions.append("(a.email ILIKE :search OR COALESCE(a.phone_number,'') ILIKE :search OR COALESCE(p.contact_name,'') ILIKE :search OR COALESCE(p.business_name,'') ILIKE :search)")
        params["search"] = f"%{search.strip()}%"
    if role:
        conditions.append("p.role = :role")
        params["role"] = role
    if account_status:
        conditions.append("p.status = :account_status")
        params["account_status"] = account_status
    where = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    base = f"""
      FROM auth_users a
      LEFT JOIN portal_users p ON p.auth_user_id = a.id
      LEFT JOIN (SELECT user_id, COUNT(*) AS session_count FROM auth_sessions GROUP BY user_id) s ON s.user_id = a.id
      {where}
    """
    total = (await db.execute(text(f"SELECT COUNT(*) {base}"), params)).scalar_one()
    rows = (await db.execute(text(f"""
      SELECT p.id, a.id AS auth_user_id,
             CASE WHEN a.email LIKE '%@phone.invalid' THEN NULL ELSE a.email END AS email,
             COALESCE(p.contact_name, a.name) AS name,
             p.business_name, p.role, p.status, COALESCE(a.email_verified,false) AS email_verified,
             COALESCE(a."twoFactorEnabled",false) AS mfa_enabled, COALESCE(s.session_count,0) AS session_count,
             p.last_active_at
      {base}
      ORDER BY COALESCE(p.last_active_at, p.created_at, a.created_at) DESC
      LIMIT :limit OFFSET :offset
    """), params)).mappings().all()
    items = [SuperAdminUserOut(**dict(row)) for row in rows]
    return SuperAdminUserList(items=items, page=page, limit=limit, totalCount=total, nextPage=page + 1 if page * limit < total else None)


@router.patch("/users/{user_id}/status")
async def update_user_status(
    user_id: int, body: StatusRequest, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: RecentSuperAdmin,
) -> dict[str, bool]:
    await _lock_super_admin_changes(db)
    target = await _get_user(db, user_id)
    await _require_user_confirmation(db, target, body.confirmation)
    if body.status in {"suspended", "disabled"}:
        await _guard_target(super_admin, target, db, "disable")
    previous = target.status
    target.status = body.status
    await _revoke_sessions(target)
    await audit_service.record_event(db, event_type="super_admin_user_status_changed", actor_id=super_admin.id, target_type="portal_user", target_id=target.id, previous={"status": previous}, new={"status": body.status}, reason=body.reason, request_id=request.headers.get("x-request-id"), ip_address=request.client.host if request.client else None)
    db.add(AuthAuditLog(auth_user_id=target.auth_user_id, portal_user_id=target.id, actor_user_id=super_admin.id, event_type="super_admin_status_changed", outcome="success", metadata_json={"previous_status": previous, "status": body.status, "reason": body.reason}))
    return {"ok": True}


@router.post("/users/{user_id}/mfa-reset")
async def reset_user_mfa(user_id: int, body: ReasonRequest, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: RecentSuperAdmin) -> dict[str, bool]:
    target = await _get_user(db, user_id)
    await _require_user_confirmation(db, target, body.confirmation)
    await _guard_target(super_admin, target, db, "mfa_reset")
    if not target.auth_user_id:
        raise HTTPException(status_code=409, detail="AUTH_IDENTITY_REQUIRED")
    try:
        await auth_invoke(target.auth_user_id, "reset-mfa")
    except AuthAdminServiceError as exc:
        raise HTTPException(status_code=502, detail="AUTH_SERVICE_ACTION_FAILED") from exc
    await audit_service.record_event(db, event_type="super_admin_mfa_reset", actor_id=super_admin.id, target_type="portal_user", target_id=target.id, reason=body.reason, request_id=request.headers.get("x-request-id"))
    return {"ok": True}


@router.post("/users/{user_id}/password-reset")
async def emergency_password_reset(user_id: int, body: ReasonRequest, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: RecentSuperAdmin) -> dict[str, bool]:
    target = await _get_user(db, user_id)
    await _require_user_confirmation(db, target, body.confirmation)
    if not target.auth_user_id:
        raise HTTPException(status_code=409, detail="AUTH_IDENTITY_REQUIRED")
    try:
        await auth_invoke(target.auth_user_id, "password-reset")
    except AuthAdminServiceError as exc:
        raise HTTPException(status_code=502, detail="AUTH_SERVICE_ACTION_FAILED") from exc
    await audit_service.record_event(db, event_type="super_admin_password_reset", actor_id=super_admin.id, target_type="portal_user", target_id=target.id, reason=body.reason, request_id=request.headers.get("x-request-id"))
    return {"ok": True}


@router.post("/users/{user_id}/sessions/revoke")
async def revoke_user_sessions(user_id: int, body: ReasonRequest, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: RecentSuperAdmin) -> dict[str, bool]:
    target = await _get_user(db, user_id)
    await _require_user_confirmation(db, target, body.confirmation)
    await _revoke_sessions(target)
    await audit_service.record_event(db, event_type="super_admin_sessions_revoked", actor_id=super_admin.id, target_type="portal_user", target_id=target.id, reason=body.reason, request_id=request.headers.get("x-request-id"))
    return {"ok": True}


@router.patch("/users/{user_id}/role")
async def update_user_role(user_id: int, body: RoleRequest, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: RecentSuperAdmin) -> dict[str, bool]:
    await _lock_super_admin_changes(db)
    target = await _get_user(db, user_id)
    await _require_user_confirmation(db, target, body.confirmation)
    if body.role == "super_admin" and (target.role != "admin" or target.status != "active"):
        raise HTTPException(status_code=422, detail="ONLY_ACTIVE_ADMINS_CAN_BE_PROMOTED")
    if body.role == "admin":
        await _guard_target(super_admin, target, db, "demote")
    previous = target.role
    target.role = body.role
    await _revoke_sessions(target)
    await audit_service.record_event(db, event_type="super_admin_role_changed", actor_id=super_admin.id, target_type="portal_user", target_id=target.id, previous={"role": previous}, new={"role": body.role}, reason=body.reason, request_id=request.headers.get("x-request-id"))
    return {"ok": True}


@router.post("/users/bulk-status")
async def bulk_update_status(body: BulkStatusRequest, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: RecentSuperAdmin) -> dict[str, int]:
    unique_ids = sorted(set(body.user_ids))
    _require_confirmation(body.confirmation, f"UPDATE {len(unique_ids)} USERS")
    await _lock_super_admin_changes(db)
    targets = (await db.execute(select(User).where(User.id.in_(unique_ids)).with_for_update())).scalars().all()
    if len(targets) != len(unique_ids):
        raise HTTPException(status_code=404, detail="One or more users were not found")
    restrictive_change = body.status in {"suspended", "disabled"}
    affected_active_super_admins = [
        target for target in targets if target.role == "super_admin" and target.status == "active"
    ]
    if restrictive_change and affected_active_super_admins:
        if any(target.id == super_admin.id for target in affected_active_super_admins):
            raise HTTPException(status_code=409, detail="SUPER_ADMIN_SELF_ACTION_FORBIDDEN")
        if len(affected_active_super_admins) >= await _active_super_admin_count(db):
            raise HTTPException(status_code=409, detail="LAST_SUPER_ADMIN_PROTECTED")
    auth_user_ids = [target.auth_user_id for target in targets if target.auth_user_id]
    try:
        await revoke_sessions_batch(auth_user_ids)
    except AuthAdminServiceError as exc:
        raise HTTPException(status_code=502, detail="AUTH_SERVICE_ACTION_FAILED") from exc
    for target in targets:
        if restrictive_change:
            await _guard_target(super_admin, target, db, "disable")
        target.status = body.status
        await audit_service.record_event(db, event_type="super_admin_bulk_status_changed", actor_id=super_admin.id, target_type="portal_user", target_id=target.id, new={"status": body.status}, reason=body.reason, request_id=request.headers.get("x-request-id"))
    return {"updated": len(targets)}


@router.post("/orders/{order_id}/override-decision")
async def override_order_decision(order_id: int, body: OrderDecisionOverride, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: RecentSuperAdmin) -> dict[str, Any]:
    order_number = await db.scalar(select(Order.order_number).where(Order.id == order_id))
    if order_number is None:
        raise HTTPException(status_code=404, detail="ORDER_NOT_FOUND")
    _require_confirmation(body.confirmation, order_number)
    try:
        order = await override_decision(
            db,
            order_id=order_id,
            decision=body.decision,
            actor=super_admin,
            reason=body.reason,
            request_id=request.headers.get("x-request-id"),
            ip_address=request.client.host if request.client else None,
        )
    except OrderOverrideError as exc:
        raise HTTPException(status_code=404 if exc.code == "ORDER_NOT_FOUND" else 409, detail=exc.code) from exc
    return {"ok": True, "status": body.decision}


@router.get("/orders")
async def list_eligible_orders(
    db: Annotated[AsyncSession, Depends(get_db)],
    _super_admin: SuperAdmin,
    page: Annotated[int, Query(ge=1)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    decision: Annotated[Literal["approved", "rejected"] | None, Query()] = None,
    search: Annotated[str | None, Query(max_length=190)] = None,
) -> dict[str, Any]:
    conditions = [Order.status.in_([decision] if decision else ["approved", "rejected"])]
    if search:
        pattern = f"%{search.strip()}%"
        conditions.append(
            Order.order_number.ilike(pattern)
            | Order.business_name.ilike(pattern)
            | Order.contact_name.ilike(pattern)
        )
    total = int(
        await db.scalar(select(func.count()).select_from(Order).where(*conditions)) or 0
    )
    orders = (
        await db.execute(
            select(Order)
            .where(*conditions)
            .order_by(Order.created_at.desc())
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).scalars().all()
    return {
        "items": [
            {
                "id": order.id,
                "order_number": order.order_number,
                "business": order.business_name,
                "contact": order.contact_name,
                "status": order.status,
                "total": str(order.total_amount),
                "currency": order.currency,
                "item_count": order.item_count,
                "created_at": order.created_at,
                "impact": {
                    "next_status": "rejected" if order.status == "approved" else "approved",
                    "inventory": "release_reservation" if order.status == "approved" else "reserve_stock",
                    "buyer_notification": True,
                    "email_outbox": True,
                },
            }
            for order in orders
        ],
        "page": page,
        "limit": limit,
        "totalCount": total,
        "nextPage": page + 1 if page * limit < total else None,
    }


@router.get("/settings")
async def get_settings(db: Annotated[AsyncSession, Depends(get_db)], _super_admin: SuperAdmin) -> dict[str, Any]:
    return {"values": await get_values(db), "defaults": SETTING_DEFAULTS}


@router.patch("/settings")
async def patch_settings(body: SettingPatch, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: RecentSuperAdmin) -> dict[str, Any]:
    _require_confirmation(body.confirmation, "APPLY SETTINGS")
    audit_values: dict[str, Any] = {}
    for key, value in body.values.items():
        if key == "image_enhancement_api_key":
            if not isinstance(value, str) or len(value) > 500:
                raise HTTPException(status_code=422, detail="Invalid setting 'image_enhancement_api_key'")
            existing_secret = (await db.execute(select(SystemSetting).where(SystemSetting.key == key))).scalar_one_or_none()
            if value:
                encrypted_value = encrypt_secret(value)
                if existing_secret:
                    existing_secret.value_json = encrypted_value
                    existing_secret.updated_by = super_admin.id
                else:
                    db.add(SystemSetting(key=key, value_json=encrypted_value, updated_by=super_admin.id))
                audit_values[key] = "updated"
            elif existing_secret:
                await db.delete(existing_secret)
                audit_values[key] = "cleared"
            continue
        validator = SETTING_VALIDATORS.get(key)
        if validator is None or not validator(value):
            raise HTTPException(status_code=422, detail=f"Invalid setting '{key}'")
        existing = (await db.execute(select(SystemSetting).where(SystemSetting.key == key))).scalar_one_or_none()
        if existing:
            existing.value_json = value
            existing.updated_by = super_admin.id
        else:
            db.add(SystemSetting(key=key, value_json=value, updated_by=super_admin.id))
        audit_values[key] = value
    await audit_service.record_event(db, event_type="super_admin_settings_changed", actor_id=super_admin.id, target_type="system_settings", new=audit_values, reason=body.reason, request_id=request.headers.get("x-request-id"))
    return {"values": await get_values(db)}


async def _audit_rows(
    db: AsyncSession,
    limit: int,
    *,
    source: Literal["business", "auth"] | None = None,
    event_type: str | None = None,
    actor: int | None = None,
    target: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
) -> list[AuditLogOut]:
    business_query = select(AuditEvent).order_by(AuditEvent.created_at.desc()).limit(limit)
    auth_query = select(AuthAuditLog).order_by(AuthAuditLog.created_at.desc()).limit(limit)
    if event_type:
        business_query = business_query.where(AuditEvent.event_type == event_type)
        auth_query = auth_query.where(AuthAuditLog.event_type == event_type)
    if actor is not None:
        business_query = business_query.where(AuditEvent.actor_id == actor)
        auth_query = auth_query.where(AuthAuditLog.actor_user_id == actor)
    if target:
        business_query = business_query.where(AuditEvent.target_id.ilike(f"%{target}%"))
        auth_query = auth_query.where(
            func.coalesce(func.cast(AuthAuditLog.portal_user_id, String), AuthAuditLog.auth_user_id).ilike(f"%{target}%")
        )
    if date_from:
        business_query = business_query.where(AuditEvent.created_at >= date_from)
        auth_query = auth_query.where(AuthAuditLog.created_at >= date_from)
    if date_to:
        business_query = business_query.where(AuditEvent.created_at <= date_to)
        auth_query = auth_query.where(AuthAuditLog.created_at <= date_to)
    business = [] if source == "auth" else (await db.execute(business_query)).scalars().all()
    auth = [] if source == "business" else (await db.execute(auth_query)).scalars().all()
    rows = [AuditLogOut(source="business", event_type=row.event_type, actor_id=row.actor_id, target_id=row.target_id, reason=row.reason, created_at=row.created_at, metadata={"previous": row.previous_values, "new": row.new_values}) for row in business]
    rows += [AuditLogOut(source="auth", event_type=row.event_type, outcome=row.outcome, actor_id=row.actor_user_id, target_id=str(row.portal_user_id) if row.portal_user_id else row.auth_user_id, created_at=row.created_at, metadata=row.metadata_json) for row in auth]
    return sorted(rows, key=lambda row: row.created_at or datetime.min.replace(tzinfo=timezone.utc), reverse=True)[:limit]


@router.get("/audit-logs")
async def audit_logs(
    db: Annotated[AsyncSession, Depends(get_db)], _super_admin: SuperAdmin,
    page: Annotated[int, Query(ge=1)] = 1, limit: Annotated[int, Query(ge=1, le=100)] = 10,
    source: Literal["business", "auth"] | None = None, event_type: str | None = None,
    actor: int | None = None, target: str | None = None,
    date_from: datetime | None = None, date_to: datetime | None = None,
) -> dict[str, Any]:
    rows = await _audit_rows(db, 50_000, source=source, event_type=event_type, actor=actor, target=target, date_from=date_from, date_to=date_to)
    total = len(rows)
    start = (page - 1) * limit
    return {"items": rows[start:start + limit], "page": page, "limit": limit, "totalCount": total, "nextPage": page + 1 if page * limit < total else None}


@router.get("/audit-logs/export")
async def export_audit_logs(
    db: Annotated[AsyncSession, Depends(get_db)], _super_admin: SuperAdmin,
    source: Literal["business", "auth"] | None = None, event_type: str | None = None,
    actor: int | None = None, target: str | None = None,
    date_from: datetime | None = None, date_to: datetime | None = None,
) -> StreamingResponse:
    rows = await _audit_rows(db, 50_001, source=source, event_type=event_type, actor=actor, target=target, date_from=date_from, date_to=date_to)
    if len(rows) > 50_000:
        raise HTTPException(status_code=422, detail="AUDIT_EXPORT_LIMIT_EXCEEDED")

    def safe_cell(value: object) -> str:
        rendered = "" if value is None else str(value)
        return f"'{rendered}" if rendered.startswith(("=", "+", "-", "@", "\t", "\r")) else rendered

    async def stream_csv() -> AsyncIterator[str]:
        output = StringIO()
        writer = csv.writer(output)
        writer.writerow(["time", "source", "event", "outcome", "actor", "target", "reason"])
        yield output.getvalue()
        for row in rows:
            output.seek(0)
            output.truncate(0)
            writer.writerow([safe_cell(row.created_at.isoformat() if row.created_at else ""), safe_cell(row.source), safe_cell(row.event_type), safe_cell(row.outcome), safe_cell(row.actor_id), safe_cell(row.target_id), safe_cell(row.reason)])
            yield output.getvalue()

    return StreamingResponse(stream_csv(), media_type="text/csv", headers={"Content-Disposition": "attachment; filename=super-admin-audit.csv"})


@router.get("/system/health")
async def system_health(db: Annotated[AsyncSession, Depends(get_db)], _super_admin: SuperAdmin) -> dict[str, Any]:
    checks: dict[str, str] = {"database": "ok"}
    async with httpx.AsyncClient(timeout=3.0) as client:
        for name, url in (
            ("auth_service", f"{settings.auth_service_url}/health"),
            ("object_storage", f"{settings.rustfs_endpoint}/minio/health/live"),
        ):
            try:
                response = await client.get(url)
                checks[name] = "ok" if response.is_success else f"http_{response.status_code}"
            except httpx.TimeoutException:
                checks[name] = "timeout"
            except httpx.HTTPError:
                checks[name] = "unavailable"
    values = await get_values(db)
    if values["image_enhancement_enabled"] and not await get_gemini_api_key(db):
        checks["gemini"] = "not_configured"
    elif not values["image_enhancement_enabled"]:
        checks["gemini"] = "disabled"
    else:
        checks["gemini"] = "configured"
    pending = (await db.execute(select(func.count()).select_from(EmailOutbox).where(EmailOutbox.status.in_(["pending", "failed"])))).scalar_one()
    queued = (await db.execute(select(func.count()).select_from(ProductImageJob).where(ProductImageJob.status == "queued"))).scalar_one()
    processing = (await db.execute(select(func.count()).select_from(ProductImageJob).where(ProductImageJob.status == "processing"))).scalar_one()
    failed = (await db.execute(select(func.count()).select_from(ProductImageEnhancement).where(ProductImageEnhancement.status == "failed"))).scalar_one()
    failure = (await db.execute(select(ProductImageEnhancement.last_error).where(ProductImageEnhancement.status == "failed", ProductImageEnhancement.last_error.is_not(None)).order_by(ProductImageEnhancement.updated_at.desc()).limit(1))).scalar_one_or_none()
    critical_checks = {key: value for key, value in checks.items() if key != "gemini" or values["image_enhancement_enabled"]}
    return {
        "status": "ok" if all(value in {"ok", "configured", "disabled"} for value in critical_checks.values()) else "degraded",
        "checks": checks,
        "outboxPending": pending,
        "settings": values,
        "imageEnhancement": {"queued": queued, "processing": processing, "failed": failed, "lastError": failure},
    }


@router.post("/image-enhancements/reprocess")
async def reprocess_image_enhancements(
    body: ImageEnhancementReprocessRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    super_admin: RecentSuperAdmin,
) -> dict[str, Any]:
    requested_ids = sorted(set(body.product_ids))
    _require_confirmation(body.confirmation, f"REPROCESS {len(requested_ids)} PRODUCTS")
    products = (await db.execute(select(Product.id).where(Product.id.in_(requested_ids)))).scalars().all()
    if len(products) != len(requested_ids):
        raise HTTPException(status_code=404, detail="One or more products were not found")
    queued = 0
    for product_id in products:
        queued += await enqueue_product_images(db, product_id, force=body.force)
    await audit_service.record_event(
        db,
        event_type="super_admin_image_enhancement_reprocess",
        actor_id=super_admin.id,
        target_type="products",
        new={"product_ids": products, "queued": queued, "force": body.force},
        reason=body.reason,
        request_id=request.headers.get("x-request-id"),
    )
    return {"ok": True, "queued": queued, "products": len(products)}


@router.post("/maintenance/outbox/retry")
async def retry_outbox(body: ReasonRequest, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: RecentSuperAdmin) -> dict[str, int]:
    _require_confirmation(body.confirmation, "RETRY OUTBOX")
    failed = (await db.execute(select(EmailOutbox).where(EmailOutbox.status == "failed").limit(100).with_for_update(skip_locked=True))).scalars().all()
    for entry in failed:
        entry.status = "pending"
        entry.retry_count = 0
        entry.last_error = None
    delivered = await outbox_service.flush_pending(db, max_items=100)
    await audit_service.record_event(db, event_type="super_admin_outbox_retry", actor_id=super_admin.id, target_type="email_outbox", new={"retried": len(failed), "delivered": delivered}, reason=body.reason, request_id=request.headers.get("x-request-id"))
    return {"retried": len(failed), "delivered": delivered}
