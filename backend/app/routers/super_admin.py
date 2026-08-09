"""Super Admin controls. All mutations require a live elevated Super Admin session."""
from datetime import datetime, timezone
from io import StringIO
from typing import Annotated, Any
import csv

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models.audit_event import AuditEvent
from app.models.auth_audit_log import AuthAuditLog
from app.models.email_outbox import EmailOutbox
from app.models.notification import Notification
from app.models.order import Order, OrderItem, OrderStatusHistory
from app.models.product import Product, ProductImageEnhancement, ProductImageJob
from app.models.system_setting import SystemSetting
from app.models.user import User
from app.schemas.super_admin import (
    AuditLogOut, BulkStatusRequest, OrderDecisionOverride, ReasonRequest, RoleRequest,
    ImageEnhancementReprocessRequest, SettingPatch, StatusRequest, SuperAdminUserList, SuperAdminUserOut,
)
from app.security.permissions import SuperAdmin
from app.services import audit_service, outbox_service
from app.services.auth_admin_service import AuthAdminServiceError, invoke as auth_invoke
from app.services.image_enhancement import enqueue_product_images
from app.services.runtime_secrets import encrypt_secret
from app.services.runtime_settings import SETTING_DEFAULTS, SETTING_VALIDATORS, get_gemini_api_key, get_values

router = APIRouter(prefix="/api/super-admin", tags=["super-admin"])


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
    user_id: int, body: StatusRequest, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: SuperAdmin,
) -> dict[str, bool]:
    target = await _get_user(db, user_id)
    if body.status in {"suspended", "disabled"}:
        await _guard_target(super_admin, target, db, "disable")
    previous = target.status
    target.status = body.status
    await _revoke_sessions(target)
    await audit_service.record_event(db, event_type="super_admin_user_status_changed", actor_id=super_admin.id, target_type="portal_user", target_id=target.id, previous={"status": previous}, new={"status": body.status}, reason=body.reason, request_id=request.headers.get("x-request-id"), ip_address=request.client.host if request.client else None)
    db.add(AuthAuditLog(auth_user_id=target.auth_user_id, portal_user_id=target.id, actor_user_id=super_admin.id, event_type="super_admin_status_changed", outcome="success", metadata_json={"previous_status": previous, "status": body.status, "reason": body.reason}))
    return {"ok": True}


@router.post("/users/{user_id}/mfa-reset")
async def reset_user_mfa(user_id: int, body: ReasonRequest, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: SuperAdmin) -> dict[str, bool]:
    target = await _get_user(db, user_id)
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
async def emergency_password_reset(user_id: int, body: ReasonRequest, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: SuperAdmin) -> dict[str, bool]:
    target = await _get_user(db, user_id)
    if not target.auth_user_id:
        raise HTTPException(status_code=409, detail="AUTH_IDENTITY_REQUIRED")
    try:
        await auth_invoke(target.auth_user_id, "password-reset")
    except AuthAdminServiceError as exc:
        raise HTTPException(status_code=502, detail="AUTH_SERVICE_ACTION_FAILED") from exc
    await audit_service.record_event(db, event_type="super_admin_password_reset", actor_id=super_admin.id, target_type="portal_user", target_id=target.id, reason=body.reason, request_id=request.headers.get("x-request-id"))
    return {"ok": True}


@router.post("/users/{user_id}/sessions/revoke")
async def revoke_user_sessions(user_id: int, body: ReasonRequest, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: SuperAdmin) -> dict[str, bool]:
    target = await _get_user(db, user_id)
    await _revoke_sessions(target)
    await audit_service.record_event(db, event_type="super_admin_sessions_revoked", actor_id=super_admin.id, target_type="portal_user", target_id=target.id, reason=body.reason, request_id=request.headers.get("x-request-id"))
    return {"ok": True}


@router.patch("/users/{user_id}/role")
async def update_user_role(user_id: int, body: RoleRequest, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: SuperAdmin) -> dict[str, bool]:
    target = await _get_user(db, user_id)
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
async def bulk_update_status(body: BulkStatusRequest, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: SuperAdmin) -> dict[str, int]:
    unique_ids = sorted(set(body.user_ids))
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
    for target in targets:
        if restrictive_change:
            await _guard_target(super_admin, target, db, "disable")
        target.status = body.status
        await _revoke_sessions(target)
        await audit_service.record_event(db, event_type="super_admin_bulk_status_changed", actor_id=super_admin.id, target_type="portal_user", target_id=target.id, new={"status": body.status}, reason=body.reason, request_id=request.headers.get("x-request-id"))
    return {"updated": len(targets)}


@router.post("/orders/{order_id}/override-decision")
async def override_order_decision(order_id: int, body: OrderDecisionOverride, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: SuperAdmin) -> dict[str, Any]:
    order = (await db.execute(select(Order).where(Order.id == order_id).with_for_update())).scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status not in {"approved", "rejected"} or order.status == body.decision:
        raise HTTPException(status_code=409, detail="ORDER_DECISION_NOT_OVERRIDEABLE")
    previous = order.status
    runtime_values = await get_values(db)
    if runtime_values["enable_inventory"] and previous == "rejected" and body.decision == "approved":
        items = (await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))).scalars().all()
        products = {product.id: product for product in (await db.execute(select(Product).where(Product.id.in_([item.product_id for item in items])).with_for_update())).scalars().all()}
        for item in items:
            product = products.get(item.product_id)
            if product is None or item.quantity - item.fulfilled_quantity > product.available_stock:
                raise HTTPException(status_code=409, detail="INSUFFICIENT_STOCK_FOR_OVERRIDE")
        for item in items:
            products[item.product_id].reserved_stock += item.quantity - item.fulfilled_quantity
    if runtime_values["enable_inventory"] and previous == "approved" and body.decision == "rejected":
        items = (await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))).scalars().all()
        products = {product.id: product for product in (await db.execute(select(Product).where(Product.id.in_([item.product_id for item in items])).with_for_update())).scalars().all()}
        for item in items:
            if item.product_id in products:
                products[item.product_id].reserved_stock = max(0, products[item.product_id].reserved_stock - (item.quantity - item.fulfilled_quantity))
    order.status = body.decision
    order.rejection_reason = body.reason if body.decision == "rejected" else None
    db.add(OrderStatusHistory(order_id=order.id, from_status=previous, to_status=body.decision, actor_id=super_admin.id, actor_role="super_admin", reason=body.reason, request_id=request.headers.get("x-request-id")))
    db.add(Notification(user_id=order.buyer_id, type="order_status", title=f"Order {order.order_number} decision was updated", body=body.reason, entity_type="order", entity_id=order.order_number))
    await audit_service.record_event(db, event_type="super_admin_order_decision_overridden", actor_id=super_admin.id, target_type="order", target_id=order.order_number, previous={"status": previous}, new={"status": body.decision}, reason=body.reason, request_id=request.headers.get("x-request-id"))
    return {"ok": True, "status": body.decision}


@router.get("/settings")
async def get_settings(db: Annotated[AsyncSession, Depends(get_db)], _super_admin: SuperAdmin) -> dict[str, Any]:
    return {"values": await get_values(db), "defaults": SETTING_DEFAULTS}


@router.patch("/settings")
async def patch_settings(body: SettingPatch, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: SuperAdmin) -> dict[str, Any]:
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


async def _audit_rows(db: AsyncSession, limit: int, event_type: str | None = None) -> list[AuditLogOut]:
    business_query = select(AuditEvent).order_by(AuditEvent.created_at.desc()).limit(limit)
    auth_query = select(AuthAuditLog).order_by(AuthAuditLog.created_at.desc()).limit(limit)
    if event_type:
        business_query = business_query.where(AuditEvent.event_type == event_type)
        auth_query = auth_query.where(AuthAuditLog.event_type == event_type)
    business = (await db.execute(business_query)).scalars().all()
    auth = (await db.execute(auth_query)).scalars().all()
    rows = [AuditLogOut(source="business", event_type=row.event_type, actor_id=row.actor_id, target_id=row.target_id, reason=row.reason, created_at=row.created_at, metadata={"previous": row.previous_values, "new": row.new_values}) for row in business]
    rows += [AuditLogOut(source="auth", event_type=row.event_type, outcome=row.outcome, actor_id=row.actor_user_id, target_id=str(row.portal_user_id) if row.portal_user_id else row.auth_user_id, created_at=row.created_at, metadata=row.metadata_json) for row in auth]
    return sorted(rows, key=lambda row: row.created_at or datetime.min.replace(tzinfo=timezone.utc), reverse=True)[:limit]


@router.get("/audit-logs")
async def audit_logs(db: Annotated[AsyncSession, Depends(get_db)], _super_admin: SuperAdmin, page: Annotated[int, Query(ge=1)] = 1, limit: Annotated[int, Query(ge=1, le=10)] = 10, event_type: str | None = None) -> dict[str, Any]:
    rows = await _audit_rows(db, page * limit, event_type)
    total_business = await db.scalar(select(func.count()).select_from(AuditEvent).where(AuditEvent.event_type == event_type)) if event_type else await db.scalar(select(func.count()).select_from(AuditEvent))
    total_auth = await db.scalar(select(func.count()).select_from(AuthAuditLog).where(AuthAuditLog.event_type == event_type)) if event_type else await db.scalar(select(func.count()).select_from(AuthAuditLog))
    total = int(total_business or 0) + int(total_auth or 0)
    start = (page - 1) * limit
    return {"items": rows[start:start + limit], "page": page, "limit": limit, "totalCount": total, "nextPage": page + 1 if page * limit < total else None}


@router.get("/audit-logs/export")
async def export_audit_logs(db: Annotated[AsyncSession, Depends(get_db)], _super_admin: SuperAdmin) -> StreamingResponse:
    rows = await _audit_rows(db, 200)
    output = StringIO()
    writer = csv.writer(output)
    writer.writerow(["time", "source", "event", "outcome", "actor", "target", "reason"])
    for row in rows:
        writer.writerow([row.created_at.isoformat() if row.created_at else "", row.source, row.event_type, row.outcome or "", row.actor_id or "", row.target_id or "", row.reason or ""])
    return StreamingResponse(iter([output.getvalue()]), media_type="text/csv", headers={"Content-Disposition": "attachment; filename=super-admin-audit.csv"})


@router.get("/system/health")
async def system_health(db: Annotated[AsyncSession, Depends(get_db)], _super_admin: SuperAdmin) -> dict[str, Any]:
    checks: dict[str, str] = {"database": "ok"}
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            checks["auth_service"] = "ok" if (await client.get(f"{settings.auth_service_url}/health")).is_success else "unavailable"
            checks["object_storage"] = "ok" if (await client.get(f"{settings.rustfs_endpoint}/minio/health/live")).is_success else "unavailable"
    except Exception:
        checks["auth_service"] = checks.get("auth_service", "unavailable")
        checks["object_storage"] = checks.get("object_storage", "unavailable")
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
    super_admin: SuperAdmin,
) -> dict[str, Any]:
    requested_ids = sorted(set(body.product_ids))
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
async def retry_outbox(body: ReasonRequest, request: Request, db: Annotated[AsyncSession, Depends(get_db)], super_admin: SuperAdmin) -> dict[str, int]:
    failed = (await db.execute(select(EmailOutbox).where(EmailOutbox.status == "failed").limit(100))).scalars().all()
    for entry in failed:
        entry.status = "pending"
        entry.retry_count = 0
        entry.last_error = None
    delivered = await outbox_service.flush_pending(db, max_items=100)
    await audit_service.record_event(db, event_type="super_admin_outbox_retry", actor_id=super_admin.id, target_type="email_outbox", new={"retried": len(failed), "delivered": delivered}, reason=body.reason, request_id=request.headers.get("x-request-id"))
    return {"retried": len(failed), "delivered": delivered}
