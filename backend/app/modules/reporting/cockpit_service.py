from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from typing import Any
import re

import httpx
from sqlalchemy import func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import User
from app.modules.catalog.public import Product, ProductImageEnhancement, ProductImageJob, StagedProductUpload
from app.modules.notifications.public import CommunicationDeliveryEvent, EmailOutbox, SmsOutbox
from app.modules.orders.public import Order
from app.platform.observability.audit import AuditEvent
from app.platform.settings.config import settings
from app.platform.settings.runtime_values import get_runtime_values

COMMERCIAL_STATUSES = ("submitted", "approved", "processing", "dispatched", "delivered")
ACTIONABLE_ORDER_STATUSES = ("submitted",)
ORDER_STATUSES = ("submitted", "approved", "rejected", "processing", "dispatched", "delivered", "cancelled")


@dataclass(frozen=True)
class ResolvedPeriod:
    start: datetime
    end: datetime
    date_from: date
    date_to: date
    mode: str


def resolve_period(
    date_from: date | None,
    date_to: date | None,
    month: str | None,
    *,
    now: datetime | None = None,
) -> ResolvedPeriod:
    current = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    if month and (date_from or date_to):
        raise ValueError("PERIOD_FILTERS_CONFLICT")
    if bool(date_from) != bool(date_to):
        raise ValueError("PERIOD_DATE_RANGE_REQUIRED")

    mode = "custom"
    if month:
        if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
            raise ValueError("PERIOD_MONTH_INVALID")
        try:
            year, month_number = (int(value) for value in month.split("-"))
            start_day = date(year, month_number, 1)
        except (TypeError, ValueError):
            raise ValueError("PERIOD_MONTH_INVALID") from None
        end_day = date(year + (month_number == 12), 1 if month_number == 12 else month_number + 1, 1) - timedelta(days=1)
        end_day = min(end_day, current.date())
        if end_day < start_day:
            raise ValueError("PERIOD_MONTH_IN_FUTURE")
        mode = "month"
    elif date_from and date_to:
        start_day, end_day = date_from, date_to
        if end_day < start_day:
            raise ValueError("PERIOD_DATE_RANGE_INVALID")
    else:
        start_day = current.date().replace(day=1)
        end_day = current.date()
        mode = "current_month"

    if (end_day - start_day).days + 1 > 366:
        raise ValueError("PERIOD_RANGE_TOO_LARGE")
    start = datetime.combine(start_day, time.min, tzinfo=timezone.utc)
    end = datetime.combine(end_day + timedelta(days=1), time.min, tzinfo=timezone.utc)
    return ResolvedPeriod(start, end, start_day, end_day, mode)


async def _count(db: AsyncSession, statement) -> int:
    return int((await db.execute(statement)).scalar_one() or 0)


async def _scalar(db: AsyncSession, statement, default: Any = 0) -> Any:
    value = (await db.execute(statement)).scalar_one_or_none()
    return default if value is None else value


async def _queue_summary(
    db: AsyncSession,
    model: type,
    *,
    statuses: tuple[str, ...] = ("pending", "processing", "failed"),
    pending_statuses: tuple[str, ...] = ("pending",),
    processing_statuses: tuple[str, ...] = ("processing",),
) -> dict[str, Any]:
    counts = await db.execute(
        select(model.status, func.count()).where(model.status.in_(statuses)).group_by(model.status)
    )
    values = {str(row[0]): int(row[1]) for row in counts.all()}
    oldest = await _scalar(
        db,
        select(func.min(model.created_at)).where(model.status.in_(pending_statuses)),
        None,
    )
    return {
        "pending": sum(values.get(status, 0) for status in pending_statuses),
        "processing": sum(values.get(status, 0) for status in processing_statuses),
        "failed": values.get("failed", 0),
        "oldestPendingAt": oldest,
    }


async def _buyers(db: AsyncSession, period: ResolvedPeriod) -> dict[str, Any]:
    buyer_filter = User.role == "buyer"
    total = await _count(db, select(func.count()).select_from(User).where(buyer_filter))
    active = await _count(db, select(func.count()).select_from(User).where(buyer_filter, User.status == "active"))
    pending = await _count(
        db,
        select(func.count()).select_from(User).where(buyer_filter, User.status.in_(("pending", "pending_approval", "email_unverified"))),
    )
    suspended = await _count(db, select(func.count()).select_from(User).where(buyer_filter, User.status == "suspended"))
    disabled = await _count(db, select(func.count()).select_from(User).where(buyer_filter, User.status == "disabled"))
    new_during_period = await _count(db, select(func.count()).select_from(User).where(buyer_filter, User.created_at >= period.start, User.created_at < period.end))
    with_orders = await _count(
        db,
        select(func.count(func.distinct(User.id)))
        .select_from(User)
        .join(Order, Order.buyer_id == User.id)
        .where(buyer_filter, Order.created_at >= period.start, Order.created_at < period.end),
    )
    recent_rows = (
        await db.execute(
            select(User.business_name, User.status, User.created_at)
            .where(buyer_filter)
            .order_by(User.created_at.desc())
            .limit(5)
        )
    ).all()
    return {
        "total": total,
        "active": active,
        "pending": pending,
        "suspended": suspended,
        "disabled": disabled,
        "newDuringPeriod": new_during_period,
        "withOrdersDuringPeriod": with_orders,
        "withoutRecentOrder": max(active - with_orders, 0),
        "recent": [
            {"business": row[0], "status": row[1], "createdAt": row[2]}
            for row in recent_rows
        ],
    }


async def _orders(db: AsyncSession, period: ResolvedPeriod) -> dict[str, Any]:
    status_rows = await db.execute(select(Order.status, func.count()).group_by(Order.status))
    status_breakdown = {status: 0 for status in ORDER_STATUSES}
    status_breakdown.update({str(row[0]): int(row[1]) for row in status_rows.all()})
    total = sum(status_breakdown.values())
    requiring_action = sum(status_breakdown.get(status, 0) for status in ACTIONABLE_ORDER_STATUSES)
    gross = await _scalar(
        db,
        select(func.sum(Order.total_amount)).where(Order.status.in_(COMMERCIAL_STATUSES)),
        0,
    )
    period_gross = await _scalar(
        db,
        select(func.sum(Order.total_amount)).where(
            Order.status.in_(COMMERCIAL_STATUSES), Order.created_at >= period.start, Order.created_at < period.end
        ),
        0,
    )
    period_count = await _count(db, select(func.count()).select_from(Order).where(Order.created_at >= period.start, Order.created_at < period.end))
    period_average = await _scalar(
        db,
        select(func.avg(Order.total_amount)).where(
            Order.status.in_(COMMERCIAL_STATUSES),
            Order.created_at >= period.start,
            Order.created_at < period.end,
        ),
        0,
    )
    today = datetime.now(timezone.utc).date()
    today_start = datetime.combine(today, time.min, tzinfo=timezone.utc)
    today_end = today_start + timedelta(days=1)
    created_today = await _count(
        db,
        select(func.count()).select_from(Order).where(Order.created_at >= today_start, Order.created_at < today_end),
    )
    recent_rows = (
        await db.execute(
            select(Order.order_number, Order.business_name, Order.status, Order.total_amount, Order.created_at)
            .order_by(Order.created_at.desc())
            .limit(10)
        )
    ).all()
    return {
        "total": total,
        "duringPeriod": period_count,
        "createdToday": created_today,
        "requiringAction": requiring_action,
        "grossOrderValue": gross,
        "periodGrossOrderValue": period_gross,
        "averageOrderValue": period_average,
        "statusBreakdown": status_breakdown,
        "recent": [
            {
                "orderNumber": row[0],
                "business": row[1],
                "status": row[2],
                "total": row[3],
                "createdAt": row[4],
            }
            for row in recent_rows
        ],
    }


async def _catalog(db: AsyncSession, runtime: dict[str, Any]) -> dict[str, Any]:
    inventory_enabled = bool(runtime["enable_inventory"])
    active = await _count(db, select(func.count()).select_from(Product).where(Product.active.is_(True)))
    inactive = await _count(db, select(func.count()).select_from(Product).where(Product.active.is_(False)))
    if not inventory_enabled:
        return {
            "activeProducts": active,
            "inactiveProducts": inactive,
            "inStock": 0,
            "outOfStock": 0,
            "lowStock": 0,
            "inventoryEnabled": False,
        }
    available = Product.stock - Product.reserved_stock
    in_stock = await _count(db, select(func.count()).select_from(Product).where(Product.active.is_(True), available > 0))
    out_of_stock = await _count(db, select(func.count()).select_from(Product).where(Product.active.is_(True), available <= 0))
    low_stock = await _count(
        db,
        select(func.count()).select_from(Product).where(
            Product.active.is_(True), available > 0, Product.low_stock_threshold.is_not(None), available <= Product.low_stock_threshold
        ),
    )
    return {
        "activeProducts": active,
        "inactiveProducts": inactive,
        "inStock": in_stock,
        "outOfStock": out_of_stock,
        "lowStock": low_stock,
        "inventoryEnabled": True,
    }


async def _communications(db: AsyncSession, period: ResolvedPeriod) -> tuple[dict[str, Any], dict[str, Any]]:
    sent_rows = await db.execute(
        select(CommunicationDeliveryEvent.channel, func.count())
        .where(CommunicationDeliveryEvent.accepted_at >= period.start, CommunicationDeliveryEvent.accepted_at < period.end)
        .group_by(CommunicationDeliveryEvent.channel)
    )
    sent = {str(row[0]): int(row[1]) for row in sent_rows.all()}
    oldest = await _scalar(db, select(func.min(CommunicationDeliveryEvent.accepted_at)), None)
    email = await _queue_summary(db, EmailOutbox)
    sms = await _queue_summary(db, SmsOutbox)
    summary = {
        "emailSent": sent.get("email", 0),
        "smsSent": sent.get("sms", 0),
        "totalSent": sent.get("email", 0) + sent.get("sms", 0),
        "email": email,
        "sms": sms,
        "dataAvailableFrom": oldest.date().isoformat() if oldest else None,
    }
    return summary, {"email": email, "sms": sms}


async def _images(db: AsyncSession, period: ResolvedPeriod) -> tuple[dict[str, Any], dict[str, Any]]:
    image_queue = await _queue_summary(
        db,
        ProductImageJob,
        statuses=("queued", "processing", "provider_pending", "failed"),
        pending_statuses=("queued",),
        processing_statuses=("processing", "provider_pending"),
    )
    completed = await _count(
        db,
        select(func.count()).select_from(ProductImageEnhancement).where(
            ProductImageEnhancement.status == "completed", ProductImageEnhancement.processed_at >= period.start, ProductImageEnhancement.processed_at < period.end
        ),
    )
    media_queue = {"pending": 0, "processing": 0, "failed": 0, "completed": 0, "oldestPendingAt": None}
    try:
        async with db.begin_nested():
            rows = (await db.execute(text("SELECT status, count(*) FROM media_asset_jobs WHERE status IN ('queued','pending','processing','provider_pending','failed') GROUP BY status"))).all()
            media_counts = {str(row[0]): int(row[1]) for row in rows}
            oldest_media = (await db.execute(text("SELECT min(created_at) FROM media_asset_jobs WHERE status IN ('queued','pending')"))).scalar_one_or_none()
            completed_media = await _count(db, text("SELECT count(*) FROM media_asset_jobs WHERE status = 'completed' AND updated_at >= :start AND updated_at < :end").bindparams(start=period.start, end=period.end))
            media_queue = {"pending": media_counts.get("queued", 0) + media_counts.get("pending", 0), "processing": media_counts.get("processing", 0) + media_counts.get("provider_pending", 0), "failed": media_counts.get("failed", 0), "completed": completed_media, "oldestPendingAt": oldest_media}
    except Exception:
        # Media is optional in some development databases; report it as an
        # empty/degraded queue without preventing the rest of the cockpit.
        media_queue = {"pending": 0, "processing": 0, "failed": 0, "completed": 0, "oldestPendingAt": None}
    return {"queued": image_queue["pending"], "processing": image_queue["processing"], "failed": image_queue["failed"], "completed": completed, "oldestPendingAt": image_queue["oldestPendingAt"]}, media_queue


async def _product_uploads(db: AsyncSession) -> dict[str, Any]:
    return await _queue_summary(
        db,
        StagedProductUpload,
        statuses=("pending", "processing", "failed"),
        pending_statuses=("pending",),
    )


async def _security(db: AsyncSession, period: ResolvedPeriod) -> dict[str, Any]:
    failed_logins = await _scalar(db, text("SELECT count(*) FROM auth_audit_logs WHERE outcome = 'failure' AND event_type ILIKE '%login%' AND created_at >= :start AND created_at < :end").bindparams(start=period.start, end=period.end), 0)
    otp_failures = await _scalar(db, text("SELECT count(*) FROM auth_audit_logs WHERE outcome = 'failure' AND event_type ILIKE '%otp%' AND created_at >= :start AND created_at < :end").bindparams(start=period.start, end=period.end), 0)
    password_reset = await _scalar(db, text("SELECT count(*) FROM auth_audit_logs WHERE event_type ILIKE '%password%reset%' AND created_at >= :start AND created_at < :end").bindparams(start=period.start, end=period.end), 0)
    active_sessions = await _scalar(db, text("SELECT count(*) FROM auth_sessions WHERE expires_at > NOW()"), 0)
    suspended_disabled = await _count(db, select(func.count()).select_from(User).where(User.status.in_(("suspended", "disabled"))))
    privileged = await _count(db, select(func.count()).select_from(AuditEvent).where(AuditEvent.event_type.like("super_admin_%"), AuditEvent.created_at >= period.start, AuditEvent.created_at < period.end))
    return {
        "failedLogins": int(failed_logins or 0),
        "otpFailures": int(otp_failures or 0),
        "passwordResetActivity": int(password_reset or 0),
        "suspendedDisabledAccounts": suspended_disabled,
        "activeSessions": int(active_sessions or 0),
        "privilegedActions": privileged,
    }


async def _health(db: AsyncSession, runtime: dict[str, Any]) -> dict[str, Any]:
    checks: dict[str, str] = {"database": "ok"}
    try:
        await db.execute(text("SELECT 1"))
    except Exception:
        checks["database"] = "unavailable"

    async def check(client: httpx.AsyncClient, key: str, url: str) -> tuple[str, str]:
        try:
            response = await client.get(url)
            return key, "ok" if response.is_success else f"http_{response.status_code}"
        except httpx.TimeoutException:
            return key, "timeout"
        except httpx.HTTPError:
            return key, "unavailable"

    async with httpx.AsyncClient(timeout=1.5) as client:
        results = await asyncio.gather(
            check(client, "auth_service", f"{settings.auth_service_url}/health"),
            check(client, "object_storage", f"{settings.rustfs_endpoint}/minio/health/live"),
            check(client, "logs", f"{settings.loki_url.rstrip('/')}/ready"),
        )
    checks.update(dict(results))
    checks["email_provider"] = "configured" if settings.internal_mail_token != "local-mail-token" else "development"
    checks["sms_provider"] = "delegated"
    image_enabled = bool(runtime.get("image_enhancement_enabled", False))
    checks["gemini"] = "configured" if image_enabled and runtime.get("image_enhancement_api_key_configured") else ("disabled" if not image_enabled else "not_configured")
    return {"status": "healthy", "checks": checks}


async def _observability() -> dict[str, Any]:
    """Read a bounded Loki window without claiming a complete error total."""
    end = datetime.now(timezone.utc)
    start = end - timedelta(hours=24)
    params = {
        "query": '{service=~".+"}',
        "start": int(start.timestamp() * 1_000_000_000),
        "end": int(end.timestamp() * 1_000_000_000),
        "limit": 100,
        "direction": "BACKWARD",
    }
    headers = {"Accept": "application/json"}
    if settings.loki_basic_auth:
        headers["Authorization"] = f"Basic {settings.loki_basic_auth}"
    try:
        async with httpx.AsyncClient(timeout=settings.loki_request_timeout_seconds) as client:
            response = await client.get(f"{settings.loki_url.rstrip('/')}/loki/api/v1/query_range", params=params, headers=headers)
            response.raise_for_status()
            payload = response.json()
    except httpx.TimeoutException:
        return {"status": "timeout", "recentErrors": 0, "recentWarnings": 0, "latestCriticalAt": None}
    except (httpx.HTTPError, ValueError):
        return {"status": "unavailable", "recentErrors": 0, "recentWarnings": 0, "latestCriticalAt": None}

    errors = warnings = 0
    latest_critical: datetime | None = None
    for stream_result in payload.get("data", {}).get("result", []) if isinstance(payload, dict) else []:
        stream = stream_result.get("stream", {})
        stream_level = str(stream.get("level", "")).lower()
        for raw_timestamp, raw_message in stream_result.get("values", []):
            level = stream_level
            if not level and isinstance(raw_message, str):
                try:
                    parsed = json.loads(raw_message)
                    level = str(parsed.get("level", "")).lower() if isinstance(parsed, dict) else ""
                except ValueError:
                    level = ""
            if level in {"error", "critical", "fatal"}:
                errors += 1
                if level in {"critical", "fatal"}:
                    try:
                        latest_critical = max(latest_critical, datetime.fromtimestamp(int(raw_timestamp) / 1_000_000_000, tz=timezone.utc)) if latest_critical else datetime.fromtimestamp(int(raw_timestamp) / 1_000_000_000, tz=timezone.utc)
                    except (TypeError, ValueError, OSError):
                        pass
            elif level in {"warn", "warning"}:
                warnings += 1
    return {"status": "ok", "recentErrors": errors, "recentWarnings": warnings, "latestCriticalAt": latest_critical}


def _activity_section(event_type: str) -> str:
    if "order" in event_type:
        return "orders"
    if "user" in event_type or "buyer" in event_type:
        return "users"
    if "image" in event_type or "media" in event_type:
        return "enhancement"
    return "audit"


async def build_cockpit_summary(db: AsyncSession, period: ResolvedPeriod) -> dict[str, Any]:
    runtime = await get_runtime_values(db)
    # A single AsyncSession owns one transaction/connection; aggregate in
    # sequence here to avoid concurrent use of that session. Each operation is
    # already bounded to aggregate SQL (plus the small recent lists).
    buyers = await _buyers(db, period)
    orders = await _orders(db, period)
    catalog = await _catalog(db, runtime)
    security = await _security(db, period)
    communications, queues = await _communications(db, period)
    images, media_queue = await _images(db, period)
    product_upload = await _product_uploads(db)
    health = await _health(db, runtime)
    observability = await _observability()
    health["observability"] = observability
    health_checks = health["checks"]
    failed_queues = queues["email"]["failed"] + queues["sms"]["failed"] + images["failed"] + media_queue["failed"] + product_upload["failed"]
    hard_dependency_failure = health_checks.get("database") == "unavailable"
    dependency_failure = any(
        value not in {"ok", "configured", "development", "delegated", "disabled"}
        for key, value in health_checks.items()
        if key not in {"gemini", "email_provider", "sms_provider"}
    )
    health["status"] = "critical" if hard_dependency_failure or failed_queues else ("degraded" if dependency_failure or observability["status"] != "ok" else "healthy")

    attention_items: list[dict[str, Any]] = []
    candidates = [
        ("pending_buyers", "warning", buyers["pending"], "users", "Pending buyers"),
        ("submitted_orders", "warning", orders["requiringAction"], "orders", "Orders requiring review"),
        ("failed_email", "critical", queues["email"]["failed"], "communications", "Failed email deliveries"),
        ("failed_sms", "critical", queues["sms"]["failed"], "communications", "Failed SMS deliveries"),
        ("email_backlog", "warning", queues["email"]["pending"] if queues["email"]["pending"] >= settings.outbox_pending_warning_threshold else 0, "communications", "Large email backlog"),
        ("sms_backlog", "warning", queues["sms"]["pending"] if queues["sms"]["pending"] >= settings.outbox_pending_warning_threshold else 0, "communications", "Large SMS backlog"),
        ("image_failures", "warning", images["failed"], "enhancement", "Failed image jobs"),
        ("out_of_stock", "info", catalog["outOfStock"], "catalog", "Active products out of stock"),
        ("recent_errors", "critical", observability["recentErrors"], "logs", "Recent error events"),
        ("degraded_dependency", "critical", sum(value not in {"ok", "configured", "development", "delegated", "disabled"} for key, value in health["checks"].items() if key in {"database", "auth_service", "object_storage", "logs"}), "health", "Degraded dependencies"),
    ]
    for code, severity, count, section, label in candidates:
        if count:
            attention_items.append({"code": code, "severity": severity, "count": int(count), "section": section, "label": label})
    attention = {
        "total": len(attention_items),
        "critical": sum(item["severity"] == "critical" for item in attention_items),
        "warning": sum(item["severity"] == "warning" for item in attention_items),
        "info": sum(item["severity"] == "info" for item in attention_items),
        "items": attention_items,
    }
    activity: list[dict[str, Any]] = []
    try:
        async with db.begin_nested():
            activity_rows = (await db.execute(text("""
                SELECT source, event_type, outcome, created_at, section
                FROM (
                    SELECT 'audit' AS source, event_type, NULL AS outcome, created_at,
                        CASE WHEN event_type ILIKE '%order%' THEN 'orders'
                             WHEN event_type ILIKE '%user%' OR event_type ILIKE '%buyer%' THEN 'users'
                             WHEN event_type ILIKE '%image%' OR event_type ILIKE '%media%' THEN 'enhancement'
                             ELSE 'audit' END AS section
                    FROM audit_events
                    WHERE event_type ILIKE '%buyer%'
                       OR event_type ILIKE '%user%'
                       OR event_type ILIKE '%order%'
                       OR event_type ILIKE 'super_admin_%'
                       OR event_type ILIKE '%setting%'
                       OR event_type ILIKE '%bulk%'
                       OR event_type ILIKE '%image%'
                       OR event_type ILIKE '%media%'
                       OR event_type ILIKE '%communication%'
                    UNION ALL
                    SELECT 'auth' AS source, event_type, outcome, created_at,
                        CASE WHEN event_type ILIKE '%login%' OR event_type ILIKE '%otp%' OR event_type ILIKE '%password%' THEN 'audit' ELSE 'users' END AS section
                    FROM auth_audit_logs
                    WHERE event_type ILIKE '%login%'
                       OR event_type ILIKE '%otp%'
                       OR event_type ILIKE '%password%'
                       OR event_type ILIKE '%reset%'
                ) activity
                ORDER BY created_at DESC
                LIMIT 20
            """))).all()
            activity = [{"source": row[0], "eventType": row[1], "outcome": row[2], "createdAt": row[3], "section": row[4]} for row in activity_rows]
    except Exception:
        meaningful_activity = or_(
            AuditEvent.event_type.ilike("%buyer%"),
            AuditEvent.event_type.ilike("%user%"),
            AuditEvent.event_type.ilike("%order%"),
            AuditEvent.event_type.ilike("super_admin_%"),
            AuditEvent.event_type.ilike("%setting%"),
            AuditEvent.event_type.ilike("%bulk%"),
            AuditEvent.event_type.ilike("%image%"),
            AuditEvent.event_type.ilike("%media%"),
            AuditEvent.event_type.ilike("%communication%"),
        )
        activity_rows = (await db.execute(select(AuditEvent.event_type, AuditEvent.created_at).where(meaningful_activity).order_by(AuditEvent.created_at.desc()).limit(20))).all()
        activity = [{"source": "audit", "eventType": row[0], "outcome": None, "createdAt": row[1], "section": _activity_section(row[0])} for row in activity_rows]
    operations = {
        "communications": communications,
        "imageEnhancement": {"pending": images["queued"], "processing": images["processing"], "failed": images["failed"], "completed": images["completed"], "oldestPendingAt": images.get("oldestPendingAt")},
        "mediaProcessing": media_queue,
        "productUpload": product_upload,
        "queueHealth": "configured" if settings.outbox_flush_enabled else "disabled",
    }
    return {
        "generatedAt": datetime.now(timezone.utc),
        "period": {"dateFrom": period.date_from.isoformat(), "dateTo": period.date_to.isoformat(), "mode": period.mode},
        "attention": attention,
        "buyers": buyers,
        "orders": orders,
        "catalog": catalog,
        "operations": operations,
        "health": health,
        "security": security,
        "recentActivity": activity,
    }
