from __future__ import annotations

import asyncio
import json
import re
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from typing import Any

import httpx
from sqlalchemy import DateTime, Integer, String, case, column, func, or_, select, table, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import User
from app.modules.catalog.public import (
    Product,
    ProductImageEnhancement,
    ProductImageJob,
    StagedProductUpload,
)
from app.modules.notifications.public import CommunicationDeliveryEvent, EmailOutbox, SmsOutbox
from app.modules.orders.public import Order
from app.platform.observability.audit import AuditEvent
from app.platform.observability.worker_heartbeat import WorkerHeartbeat
from app.platform.settings.config import settings
from app.platform.settings.runtime_values import get_runtime_values
from app.platform.storage.models import DerivedAssetCleanupJob

COMMERCIAL_STATUSES = ("submitted", "approved", "processing", "dispatched", "delivered")
ACTIONABLE_ORDER_STATUSES = ("submitted",)
ORDER_STATUSES = (
    "submitted",
    "approved",
    "rejected",
    "processing",
    "dispatched",
    "delivered",
    "cancelled",
)
QUEUE_CLAIM_STALE_SECONDS = 300
QUEUE_PENDING_WARNING_SECONDS = 900
QUEUE_PENDING_CRITICAL_SECONDS = 3600
WORKER_HEARTBEAT_WARNING_SECONDS = 120
WORKER_HEARTBEAT_CRITICAL_SECONDS = 600
ROUTINE_SUPER_ADMIN_READ_EVENTS = (
    "super_admin_cockpit_viewed",
    "super_admin_database_entities_viewed",
    "super_admin_database_records_viewed",
    "super_admin_log_sources_viewed",
    "super_admin_logs_query",
    "super_admin_log_trace_query",
)

# Reporting uses a fixed, read-only table projection for the optional Media
# Gallery queue. Keeping it here avoids coupling the reporting feature to the
# Media Gallery ORM module and preserves the feature dependency DAG.
MEDIA_ASSET_JOBS = table(
    "media_asset_jobs",
    column("id", Integer),
    column("status", String(30)),
    column("created_at", DateTime(timezone=True)),
    column("updated_at", DateTime(timezone=True)),
    column("attempts", Integer),
    column("locked_until", DateTime(timezone=True)),
    column("claimed_at", DateTime(timezone=True)),
    column("heartbeat_at", DateTime(timezone=True)),
    column("last_error", String(500)),
    column("provider_started_at", DateTime(timezone=True)),
    column("provider_completed_at", DateTime(timezone=True)),
)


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
        end_day = date(
            year + (month_number == 12), 1 if month_number == 12 else month_number + 1, 1
        ) - timedelta(days=1)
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
    model: Any,
    *,
    statuses: tuple[str, ...] = ("pending", "processing", "failed"),
    pending_statuses: tuple[str, ...] = ("pending",),
    processing_statuses: tuple[str, ...] = ("processing",),
    provider_pending_statuses: tuple[str, ...] = ("provider_pending",),
    completed_statuses: tuple[str, ...] = ("completed", "sent"),
    worker_heartbeat_at: datetime | None = None,
    pending_warning_seconds: int = QUEUE_PENDING_WARNING_SECONDS,
    pending_critical_seconds: int = QUEUE_PENDING_CRITICAL_SECONDS,
) -> dict[str, Any]:
    """Return bounded queue telemetry from aggregate queries only.

    Queue health intentionally reports ``unknown`` when the optional worker
    heartbeat table is unavailable. A zero row count must not be presented as
    proof that a stopped worker is healthy.
    """
    counts = await db.execute(
        select(model.status, func.count(model.id))
        .where(model.status.in_(statuses))
        .group_by(model.status)
    )
    values = {str(row[0]): int(row[1]) for row in counts.all()}

    def count_for(status_values: tuple[str, ...]):
        return func.coalesce(func.sum(case((model.status.in_(status_values), 1), else_=0)), 0)

    def min_for(status_values: tuple[str, ...]):
        return func.min(case((model.status.in_(status_values), model.created_at), else_=None))

    def max_for(status_values: tuple[str, ...], column):
        return func.max(case((model.status.in_(status_values), column), else_=None))

    retry_column = getattr(model, "retry_count", None)
    if retry_column is None:
        retry_column = getattr(model, "attempts", None)
    retrying = count_for(())
    if retry_column is not None:
        retrying = func.coalesce(
            func.sum(case((model.status.in_(pending_statuses) & (retry_column > 0), 1), else_=0)),
            0,
        )

    stale_before = datetime.now(timezone.utc) - timedelta(seconds=QUEUE_CLAIM_STALE_SECONDS)
    expired_terms = []
    locked_until = getattr(model, "locked_until", None)
    claimed_at = getattr(model, "claimed_at", None)
    heartbeat_at = getattr(model, "heartbeat_at", None)
    if locked_until is not None:
        expired_terms.append(
            locked_until.is_not(None) & (locked_until < datetime.now(timezone.utc))
        )
    if claimed_at is not None:
        expired_terms.append(claimed_at.is_not(None) & (claimed_at < stale_before))
    if heartbeat_at is not None:
        expired_terms.append(heartbeat_at.is_not(None) & (heartbeat_at < stale_before))
    expired_claims = count_for(())
    if expired_terms:
        expired_claims = func.coalesce(
            func.sum(
                case((model.status.in_(processing_statuses) & or_(*expired_terms), 1), else_=0)
            ),
            0,
        )

    last_error = getattr(model, "last_error", None)
    claim_lost = count_for(())
    if last_error is not None:
        claim_lost = func.coalesce(
            func.sum(case((last_error.ilike("%CLAIM_LOST%"), 1), else_=0)),
            0,
        )

    completed_at = getattr(model, "sent_at", None)
    if completed_at is None:
        completed_at = getattr(model, "processed_at", None)
    if completed_at is None:
        completed_at = getattr(model, "updated_at", None)
    provider_started_at = getattr(model, "provider_started_at", None)
    provider_completed_at = getattr(model, "provider_completed_at", None)
    provider_latency_expression = None
    dialect = None
    try:
        dialect = db.get_bind().dialect.name
    except Exception:
        pass
    if provider_started_at is not None and provider_completed_at is not None:
        if dialect == "postgresql":
            provider_latency_expression = func.avg(
                func.extract("epoch", provider_completed_at - provider_started_at) * 1000
            ).filter(
                model.status.in_(completed_statuses),
                provider_started_at.is_not(None),
                provider_completed_at.is_not(None),
                provider_completed_at >= provider_started_at,
            )
        elif dialect == "sqlite":
            provider_latency_expression = func.avg(
                (func.julianday(provider_completed_at) - func.julianday(provider_started_at))
                * 86400000
            ).filter(
                model.status.in_(completed_statuses),
                provider_started_at.is_not(None),
                provider_completed_at.is_not(None),
                provider_completed_at >= provider_started_at,
            )
    aggregate_columns = [
        count_for(pending_statuses).label("pending"),
        count_for(processing_statuses).label("processing"),
        count_for(("failed",)).label("failed"),
        count_for(completed_statuses).label("completed"),
        count_for(provider_pending_statuses).label("provider_pending"),
        min_for(pending_statuses).label("oldest_pending_at"),
        min_for(provider_pending_statuses).label("oldest_provider_pending_at"),
        retrying.label("retrying"),
        expired_claims.label("expired_claims"),
        claim_lost.label("claim_lost"),
    ]
    if completed_at is not None:
        aggregate_columns.append(
            max_for(completed_statuses, completed_at).label("last_completed_at")
        )
    if provider_latency_expression is not None:
        aggregate_columns.append(provider_latency_expression.label("provider_latency_ms"))
    aggregate = (await db.execute(select(*aggregate_columns))).one()._mapping

    pending = int(aggregate["pending"] or 0)
    processing = int(aggregate["processing"] or 0)
    failed = int(aggregate["failed"] or 0)
    completed = int(aggregate["completed"] or 0)
    provider_pending = int(aggregate["provider_pending"] or 0)
    oldest_pending = aggregate["oldest_pending_at"]
    oldest_provider_pending = aggregate["oldest_provider_pending_at"]
    retrying_count = int(aggregate["retrying"] or 0)
    expired_count = int(aggregate["expired_claims"] or 0)
    claim_lost_count = int(aggregate["claim_lost"] or 0)
    provider_latency_ms = aggregate.get("provider_latency_ms")

    def age_seconds(value: datetime | None) -> float | None:
        if value is None:
            return None
        normalized = value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value
        return max(0.0, (datetime.now(timezone.utc) - normalized).total_seconds())

    pending_age = age_seconds(oldest_pending)
    provider_pending_age = age_seconds(oldest_provider_pending)
    heartbeat_age = age_seconds(worker_heartbeat_at)
    backlog_age = max(
        (age for age in (pending_age, provider_pending_age) if age is not None), default=None
    )
    critical = bool(failed or expired_count or claim_lost_count)
    if backlog_age is not None and backlog_age >= pending_critical_seconds:
        critical = True
    if heartbeat_age is not None and heartbeat_age >= WORKER_HEARTBEAT_CRITICAL_SECONDS:
        critical = True
    degraded = bool(
        retrying_count or (backlog_age is not None and backlog_age >= pending_warning_seconds)
    )
    if heartbeat_age is not None and heartbeat_age >= WORKER_HEARTBEAT_WARNING_SECONDS:
        degraded = True
    if critical:
        status = "critical"
    elif degraded:
        status = "degraded"
    elif worker_heartbeat_at is None:
        status = "unknown"
    else:
        status = "healthy"

    completion_latency_ms = None
    if completed_at is not None:
        # Use the database's native timestamp arithmetic only where it is
        # portable enough to report a useful value.
        try:
            if dialect == "postgresql":
                completion_latency_ms = await _scalar(
                    db,
                    select(
                        func.avg(func.extract("epoch", completed_at - model.created_at) * 1000)
                    ).where(model.status.in_(completed_statuses), completed_at.is_not(None)),
                    None,
                )
            elif dialect == "sqlite":
                completion_latency_ms = await _scalar(
                    db,
                    select(
                        func.avg(
                            (func.julianday(completed_at) - func.julianday(model.created_at))
                            * 86400000
                        )
                    ).where(model.status.in_(completed_statuses), completed_at.is_not(None)),
                    None,
                )
        except Exception:
            completion_latency_ms = None

    return {
        "pending": pending,
        "processing": processing,
        "failed": failed,
        "completed": completed,
        "oldestPendingAt": oldest_pending,
        "status": status,
        "statusCounts": values,
        "providerPending": provider_pending,
        "oldestProviderPendingAt": oldest_provider_pending,
        "retrying": retrying_count,
        "terminalFailed": failed,
        "expiredClaims": expired_count,
        "claimLost": claim_lost_count,
        "completionLatencyMs": round(float(completion_latency_ms), 2)
        if completion_latency_ms is not None
        else None,
        "providerLatencyMs": round(float(provider_latency_ms), 2)
        if provider_latency_ms is not None
        else None,
        "oldestPendingAgeSeconds": round(pending_age, 2) if pending_age is not None else None,
        "oldestProviderPendingAgeSeconds": (
            round(provider_pending_age, 2) if provider_pending_age is not None else None
        ),
        "cleanupBacklog": 0,
        "oldestCleanupAt": None,
        "oldestCleanupAgeSeconds": None,
        "workerHeartbeatAt": worker_heartbeat_at,
        "workerHeartbeatAgeSeconds": round(heartbeat_age, 2) if heartbeat_age is not None else None,
    }


def _worst_queue_status(statuses: list[str]) -> str:
    # Unknown is more severe than healthy/degraded for an operational panel:
    # a missing heartbeat means the dashboard cannot prove worker liveness.
    rank = {"healthy": 1, "degraded": 2, "unknown": 3, "critical": 4}
    return max(statuses or ["unknown"], key=lambda value: rank.get(value, 0))


async def _worker_heartbeats(db: AsyncSession) -> dict[str, datetime | None]:
    try:
        async with db.begin_nested():
            rows = (
                await db.execute(
                    select(
                        WorkerHeartbeat.worker_group, func.max(WorkerHeartbeat.heartbeat_at)
                    ).group_by(WorkerHeartbeat.worker_group)
                )
            ).all()
        return {str(row[0]): row[1] for row in rows}
    except Exception:
        return {}


async def _buyers(db: AsyncSession, period: ResolvedPeriod) -> dict[str, Any]:
    buyer_filter = User.role == "buyer"
    total = await _count(db, select(func.count()).select_from(User).where(buyer_filter))
    active = await _count(
        db, select(func.count()).select_from(User).where(buyer_filter, User.status == "active")
    )
    pending = await _count(
        db,
        select(func.count())
        .select_from(User)
        .where(buyer_filter, User.status.in_(("pending", "pending_approval", "email_unverified"))),
    )
    suspended = await _count(
        db, select(func.count()).select_from(User).where(buyer_filter, User.status == "suspended")
    )
    disabled = await _count(
        db, select(func.count()).select_from(User).where(buyer_filter, User.status == "disabled")
    )
    new_during_period = await _count(
        db,
        select(func.count())
        .select_from(User)
        .where(buyer_filter, User.created_at >= period.start, User.created_at < period.end),
    )
    with_orders = await _count(
        db,
        select(func.count(func.distinct(User.id)))
        .select_from(User)
        .join(Order, Order.buyer_id == User.id)
        .where(buyer_filter, Order.created_at >= period.start, Order.created_at < period.end),
    )
    active_without_period_order = await _count(
        db,
        select(func.count())
        .select_from(User)
        .where(
            buyer_filter,
            User.status == "active",
            ~select(Order.id)
            .where(
                Order.buyer_id == User.id,
                Order.created_at >= period.start,
                Order.created_at < period.end,
            )
            .exists(),
        ),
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
        "withoutRecentOrder": active_without_period_order,
        "recent": [
            {"business": row[0], "status": row[1], "createdAt": row[2]} for row in recent_rows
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
            Order.status.in_(COMMERCIAL_STATUSES),
            Order.created_at >= period.start,
            Order.created_at < period.end,
        ),
        0,
    )
    period_count = await _count(
        db,
        select(func.count())
        .select_from(Order)
        .where(Order.created_at >= period.start, Order.created_at < period.end),
    )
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
        select(func.count())
        .select_from(Order)
        .where(Order.created_at >= today_start, Order.created_at < today_end),
    )
    recent_rows = (
        await db.execute(
            select(
                Order.order_number,
                Order.business_name,
                Order.status,
                Order.total_amount,
                Order.created_at,
            )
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
    active = await _count(
        db, select(func.count()).select_from(Product).where(Product.active.is_(True))
    )
    inactive = await _count(
        db, select(func.count()).select_from(Product).where(Product.active.is_(False))
    )
    if not inventory_enabled:
        return {
            "activeProducts": active,
            "inactiveProducts": inactive,
            "inStock": 0,
            "outOfStock": 0,
            "lowStock": 0,
            "inventoryEnabled": False,
        }
    available = Product.stock - Product.reserved_stock - Product.non_sellable_stock
    in_stock = await _count(
        db, select(func.count()).select_from(Product).where(Product.active.is_(True), available > 0)
    )
    out_of_stock = await _count(
        db,
        select(func.count()).select_from(Product).where(Product.active.is_(True), available <= 0),
    )
    low_stock = await _count(
        db,
        select(func.count())
        .select_from(Product)
        .where(
            Product.active.is_(True),
            available > 0,
            Product.low_stock_threshold.is_not(None),
            available <= Product.low_stock_threshold,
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


async def _communications(
    db: AsyncSession,
    period: ResolvedPeriod,
    *,
    worker_heartbeat_at: datetime | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    sent_rows = await db.execute(
        select(CommunicationDeliveryEvent.channel, func.count())
        .where(
            CommunicationDeliveryEvent.accepted_at >= period.start,
            CommunicationDeliveryEvent.accepted_at < period.end,
        )
        .group_by(CommunicationDeliveryEvent.channel)
    )
    sent = {str(row[0]): int(row[1]) for row in sent_rows.all()}
    oldest = await _scalar(db, select(func.min(CommunicationDeliveryEvent.accepted_at)), None)
    email = await _queue_summary(
        db,
        EmailOutbox,
        statuses=("pending", "processing", "sent", "failed"),
        completed_statuses=("sent",),
        worker_heartbeat_at=worker_heartbeat_at,
        pending_warning_seconds=300,
        pending_critical_seconds=1800,
    )
    sms = await _queue_summary(
        db,
        SmsOutbox,
        statuses=("pending", "processing", "sent", "failed"),
        completed_statuses=("sent",),
        worker_heartbeat_at=worker_heartbeat_at,
        pending_warning_seconds=300,
        pending_critical_seconds=1800,
    )
    summary = {
        "emailSent": sent.get("email", 0),
        "smsSent": sent.get("sms", 0),
        "totalSent": sent.get("email", 0) + sent.get("sms", 0),
        "email": email,
        "sms": sms,
        "dataAvailableFrom": oldest.date().isoformat() if oldest else None,
    }
    return summary, {"email": email, "sms": sms}


async def _images(
    db: AsyncSession,
    period: ResolvedPeriod,
    *,
    worker_heartbeat_at: datetime | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    image_queue = await _queue_summary(
        db,
        ProductImageJob,
        statuses=("queued", "processing", "provider_pending", "completed", "failed"),
        pending_statuses=("queued",),
        processing_statuses=("processing", "provider_pending"),
        worker_heartbeat_at=worker_heartbeat_at,
        pending_warning_seconds=900,
        pending_critical_seconds=3600,
    )
    completed = await _count(
        db,
        select(func.count())
        .select_from(ProductImageEnhancement)
        .where(
            ProductImageEnhancement.status == "completed",
            ProductImageEnhancement.processed_at >= period.start,
            ProductImageEnhancement.processed_at < period.end,
        ),
    )
    media_queue = {
        "pending": 0,
        "processing": 0,
        "failed": 0,
        "completed": 0,
        "oldestPendingAt": None,
        "oldestPendingAgeSeconds": None,
        "status": "unknown",
        "workerHeartbeatAt": worker_heartbeat_at,
        "workerHeartbeatAgeSeconds": None,
    }
    try:
        async with db.begin_nested():
            media_queue = await _queue_summary(
                db,
                MEDIA_ASSET_JOBS.c,
                statuses=(
                    "queued",
                    "pending",
                    "processing",
                    "provider_pending",
                    "completed",
                    "failed",
                ),
                pending_statuses=("queued", "pending"),
                processing_statuses=("processing", "provider_pending"),
                worker_heartbeat_at=worker_heartbeat_at,
                pending_warning_seconds=900,
                pending_critical_seconds=3600,
            )
            completed_media = await _count(
                db,
                select(func.count())
                .select_from(MEDIA_ASSET_JOBS)
                .where(
                    MEDIA_ASSET_JOBS.c.status == "completed",
                    MEDIA_ASSET_JOBS.c.updated_at >= period.start,
                    MEDIA_ASSET_JOBS.c.updated_at < period.end,
                ),
            )
            media_queue["completed"] = completed_media
    except Exception:
        # Media is optional in some development databases; report it as an
        # empty/degraded queue without preventing the rest of the cockpit.
        media_queue = {
            "pending": 0,
            "processing": 0,
            "failed": 0,
            "completed": 0,
            "oldestPendingAt": None,
            "oldestPendingAgeSeconds": None,
            "status": "unknown",
            "statusCounts": {},
            "providerPending": 0,
            "oldestProviderPendingAt": None,
            "oldestProviderPendingAgeSeconds": None,
            "retrying": 0,
            "terminalFailed": 0,
            "expiredClaims": 0,
            "claimLost": 0,
            "completionLatencyMs": None,
            "providerLatencyMs": None,
            "cleanupBacklog": 0,
            "oldestCleanupAt": None,
            "oldestCleanupAgeSeconds": None,
            "workerHeartbeatAt": worker_heartbeat_at,
            "workerHeartbeatAgeSeconds": None,
        }
    try:
        async with db.begin_nested():
            cleanup_queue = await _queue_summary(
                db,
                DerivedAssetCleanupJob,
                statuses=(
                    "reserved",
                    "pending",
                    "processing",
                    "deleting",
                    "attached",
                    "deleted",
                    "failed",
                ),
                pending_statuses=("reserved", "pending"),
                processing_statuses=("processing", "deleting"),
                completed_statuses=("attached", "deleted"),
                worker_heartbeat_at=worker_heartbeat_at,
                pending_warning_seconds=3600,
                pending_critical_seconds=86400,
            )
            media_queue["cleanupBacklog"] = cleanup_queue["pending"] + cleanup_queue["processing"]
            media_queue["oldestCleanupAt"] = cleanup_queue["oldestPendingAt"]
            media_queue["oldestCleanupAgeSeconds"] = cleanup_queue.get("oldestPendingAgeSeconds")
            media_queue["failed"] += cleanup_queue["failed"]
            media_queue["terminalFailed"] += cleanup_queue["terminalFailed"]
            media_queue["expiredClaims"] += cleanup_queue["expiredClaims"]
            media_queue["claimLost"] += cleanup_queue["claimLost"]
            media_queue["retrying"] += cleanup_queue["retrying"]
            media_queue["status"] = _worst_queue_status(
                [media_queue["status"], cleanup_queue["status"]]
            )
    except Exception:
        # Cleanup telemetry is additive; a missing legacy table must not hide
        # the primary media queue metrics.
        pass
    image_queue["completed"] = completed
    return image_queue, media_queue


async def _product_uploads(
    db: AsyncSession,
    *,
    worker_heartbeat_at: datetime | None = None,
) -> dict[str, Any]:
    return await _queue_summary(
        db,
        StagedProductUpload,
        statuses=("pending", "processing", "failed"),
        pending_statuses=("pending",),
        worker_heartbeat_at=worker_heartbeat_at,
        pending_warning_seconds=900,
        pending_critical_seconds=3600,
    )


async def _security(db: AsyncSession, period: ResolvedPeriod) -> dict[str, Any]:
    failed_logins = await _scalar(
        db,
        text(
            "SELECT count(*) FROM auth_audit_logs WHERE outcome = 'failure' AND event_type ILIKE '%login%' AND created_at >= :start AND created_at < :end"
        ).bindparams(start=period.start, end=period.end),
        0,
    )
    otp_failures = await _scalar(
        db,
        text(
            "SELECT count(*) FROM auth_audit_logs WHERE outcome = 'failure' AND event_type ILIKE '%otp%' AND created_at >= :start AND created_at < :end"
        ).bindparams(start=period.start, end=period.end),
        0,
    )
    password_reset = await _scalar(
        db,
        text(
            "SELECT count(*) FROM auth_audit_logs WHERE event_type ILIKE '%password%reset%' AND created_at >= :start AND created_at < :end"
        ).bindparams(start=period.start, end=period.end),
        0,
    )
    active_sessions = await _scalar(
        db, text("SELECT count(*) FROM auth_sessions WHERE expires_at > NOW()"), 0
    )
    suspended_disabled = await _count(
        db, select(func.count()).select_from(User).where(User.status.in_(("suspended", "disabled")))
    )
    privileged = await _count(
        db,
        select(func.count())
        .select_from(AuditEvent)
        .where(
            AuditEvent.event_type.like("super_admin_%"),
            AuditEvent.created_at >= period.start,
            AuditEvent.created_at < period.end,
        ),
    )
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
    checks["email_provider"] = (
        "configured" if settings.internal_mail_token != "local-mail-token" else "development"
    )
    checks["sms_provider"] = "delegated"
    image_enabled = bool(runtime.get("image_enhancement_enabled", False))
    checks["gemini"] = (
        "configured"
        if image_enabled and runtime.get("image_enhancement_api_key_configured")
        else ("disabled" if not image_enabled else "not_configured")
    )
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
            response = await client.get(
                f"{settings.loki_url.rstrip('/')}/loki/api/v1/query_range",
                params=params,
                headers=headers,
            )
            response.raise_for_status()
            payload = response.json()
    except httpx.TimeoutException:
        return {
            "status": "timeout",
            "recentErrors": 0,
            "recentWarnings": 0,
            "latestCriticalAt": None,
        }
    except (httpx.HTTPError, ValueError):
        return {
            "status": "unavailable",
            "recentErrors": 0,
            "recentWarnings": 0,
            "latestCriticalAt": None,
        }

    errors = warnings = 0
    latest_critical: datetime | None = None
    for stream_result in (
        payload.get("data", {}).get("result", []) if isinstance(payload, dict) else []
    ):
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
                        latest_critical = (
                            max(
                                latest_critical,
                                datetime.fromtimestamp(
                                    int(raw_timestamp) / 1_000_000_000, tz=timezone.utc
                                ),
                            )
                            if latest_critical
                            else datetime.fromtimestamp(
                                int(raw_timestamp) / 1_000_000_000, tz=timezone.utc
                            )
                        )
                    except (TypeError, ValueError, OSError):
                        pass
            elif level in {"warn", "warning"}:
                warnings += 1
    return {
        "status": "ok",
        "recentErrors": errors,
        "recentWarnings": warnings,
        "latestCriticalAt": latest_critical,
    }


def _activity_section(event_type: str) -> str:
    if "order" in event_type:
        return "orders"
    if "user" in event_type or "buyer" in event_type:
        return "users"
    if "image" in event_type or "media" in event_type:
        return "enhancement"
    return "audit"


def _fallback_activity_query():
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
    return (
        select(AuditEvent.event_type, AuditEvent.created_at)
        .where(
            meaningful_activity,
            AuditEvent.event_type.not_in(ROUTINE_SUPER_ADMIN_READ_EVENTS),
        )
        .order_by(AuditEvent.created_at.desc())
        .limit(20)
    )


def _queue_attention_candidates(
    queue_items: dict[str, dict[str, Any]], pending_threshold: int
) -> list[dict[str, Any]]:
    """Return no more than one actionable attention category per operational queue."""
    definitions = (
        ("email", "failed_email", "email_queue_health", "email_backlog", "communications", "Email"),
        ("sms", "failed_sms", "sms_queue_health", "sms_backlog", "communications", "SMS"),
        (
            "imageEnhancement",
            "image_failures",
            "image_queue_health",
            None,
            "enhancement",
            "Image enhancement",
        ),
        (
            "mediaProcessing",
            "media_failures",
            "media_queue_health",
            None,
            "communications",
            "Media processing",
        ),
        (
            "productUpload",
            "product_upload_failures",
            "product_upload_queue_health",
            None,
            "catalog",
            "Product upload",
        ),
    )
    candidates: list[dict[str, Any]] = []
    for key, failure_code, status_code, backlog_code, section, label in definitions:
        queue = queue_items[key]
        failed = int(queue.get("failed", 0))
        status = str(queue.get("status", "unknown"))
        if failed:
            if failure_code in {"failed_email", "failed_sms"}:
                severity = "critical"
            elif failure_code == "image_failures":
                severity = "warning"
            else:
                severity = "critical" if status == "critical" else "warning"
            item_label = f"{label} failed job records/attempts"
            code = failure_code
            count = failed
        elif status in {"critical", "degraded", "unknown"}:
            severity = "critical" if status == "critical" else "warning"
            item_label = f"{label} queue status: {status}"
            code = status_code
            count = 1
        elif (
            backlog_code
            and int(queue.get("pending", 0)) > 0
            and int(queue.get("pending", 0)) >= pending_threshold
        ):
            severity = "warning"
            item_label = f"Large {label.lower()} backlog"
            code = backlog_code
            count = int(queue["pending"])
        else:
            continue
        candidates.append(
            {
                "code": code,
                "severity": severity,
                "count": count,
                "section": section,
                "label": item_label,
            }
        )
    return candidates


async def build_cockpit_summary(db: AsyncSession, period: ResolvedPeriod) -> dict[str, Any]:
    runtime = await get_runtime_values(db)
    # A single AsyncSession owns one transaction/connection; aggregate in
    # sequence here to avoid concurrent use of that session. Each operation is
    # already bounded to aggregate SQL (plus the small recent lists).
    buyers = await _buyers(db, period)
    orders = await _orders(db, period)
    catalog = await _catalog(db, runtime)
    security = await _security(db, period)
    worker_heartbeats = await _worker_heartbeats(db)

    def heartbeat_for(group: str) -> datetime | None:
        return worker_heartbeats.get(group) or worker_heartbeats.get("all")

    communications, queues = await _communications(
        db,
        period,
        worker_heartbeat_at=heartbeat_for("notification"),
    )
    images, media_queue = await _images(
        db,
        period,
        worker_heartbeat_at=heartbeat_for("media"),
    )
    product_upload = await _product_uploads(
        db,
        worker_heartbeat_at=heartbeat_for("maintenance"),
    )
    health = await _health(db, runtime)
    observability = await _observability()
    health["observability"] = observability
    health_checks = health["checks"]
    queue_items = {
        "email": queues["email"],
        "sms": queues["sms"],
        "imageEnhancement": images,
        "mediaProcessing": media_queue,
        "productUpload": product_upload,
    }
    queue_health = _worst_queue_status(
        [str(item.get("status", "unknown")) for item in queue_items.values()]
    )
    failed_queues = sum(int(item.get("failed", 0)) for item in queue_items.values())
    hard_dependency_failure = health_checks.get("database") == "unavailable"
    dependency_failure = any(
        value not in {"ok", "configured", "development", "delegated", "disabled"}
        for key, value in health_checks.items()
        if key not in {"gemini", "email_provider", "sms_provider"}
    )
    health["status"] = (
        "critical"
        if hard_dependency_failure or failed_queues or queue_health == "critical"
        else (
            "degraded"
            if dependency_failure
            or observability["status"] != "ok"
            or queue_health in {"degraded", "unknown"}
            else "healthy"
        )
    )

    attention_items = _queue_attention_candidates(
        queue_items, settings.outbox_pending_warning_threshold
    )
    candidates = [
        ("pending_buyers", "warning", buyers["pending"], "users", "Pending buyers"),
        (
            "submitted_orders",
            "warning",
            orders["requiringAction"],
            "orders",
            "Orders requiring review",
        ),
        ("out_of_stock", "info", catalog["outOfStock"], "catalog", "Active products out of stock"),
        ("recent_errors", "critical", observability["recentErrors"], "logs", "Recent error events"),
        (
            "degraded_dependency",
            "critical",
            sum(
                value not in {"ok", "configured", "development", "delegated", "disabled"}
                for key, value in health["checks"].items()
                if key in {"database", "auth_service", "object_storage", "logs"}
            ),
            "health",
            "Degraded dependencies",
        ),
    ]
    for code, severity, count, section, label in candidates:
        if count:
            attention_items.append(
                {
                    "code": code,
                    "severity": severity,
                    "count": int(count),
                    "section": section,
                    "label": label,
                }
            )
    severity_order = {"critical": 0, "warning": 1, "info": 2}
    attention_items.sort(key=lambda item: severity_order.get(item["severity"], 3))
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
            activity_rows = (
                await db.execute(
                    text("""
                SELECT source, event_type, outcome, created_at, section
                FROM (
                    SELECT 'audit' AS source, event_type, NULL AS outcome, created_at,
                        CASE WHEN event_type ILIKE '%order%' THEN 'orders'
                             WHEN event_type ILIKE '%user%' OR event_type ILIKE '%buyer%' THEN 'users'
                             WHEN event_type ILIKE '%image%' OR event_type ILIKE '%media%' THEN 'enhancement'
                             ELSE 'audit' END AS section
                    FROM audit_events
                    WHERE (
                           event_type ILIKE '%buyer%'
                        OR event_type ILIKE '%user%'
                        OR event_type ILIKE '%order%'
                        OR event_type ILIKE 'super_admin_%'
                        OR event_type ILIKE '%setting%'
                        OR event_type ILIKE '%bulk%'
                        OR event_type ILIKE '%image%'
                        OR event_type ILIKE '%media%'
                        OR event_type ILIKE '%communication%'
                    )
                      AND event_type NOT IN (
                        'super_admin_cockpit_viewed',
                        'super_admin_database_entities_viewed',
                        'super_admin_database_records_viewed',
                        'super_admin_log_sources_viewed',
                        'super_admin_logs_query',
                        'super_admin_log_trace_query'
                    )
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
            """)
                )
            ).all()
            activity = [
                {
                    "source": row[0],
                    "eventType": row[1],
                    "outcome": row[2],
                    "createdAt": row[3],
                    "section": row[4],
                }
                for row in activity_rows
            ]
    except Exception:
        activity_rows = (await db.execute(_fallback_activity_query())).all()
        activity = [
            {
                "source": "audit",
                "eventType": row[0],
                "outcome": None,
                "createdAt": row[1],
                "section": _activity_section(row[0]),
            }
            for row in activity_rows
        ]
    operations = {
        "communications": communications,
        "imageEnhancement": images,
        "mediaProcessing": media_queue,
        "productUpload": product_upload,
        "queueHealth": queue_health,
        "queueHealthDetail": {
            "status": queue_health,
            "queues": {
                name: str(item.get("status", "unknown")) for name, item in queue_items.items()
            },
            "workerHeartbeatAt": max(
                (value for value in worker_heartbeats.values() if value is not None), default=None
            ),
            "workerHeartbeats": worker_heartbeats,
        },
    }
    return {
        "generatedAt": datetime.now(timezone.utc),
        "period": {
            "dateFrom": period.date_from.isoformat(),
            "dateTo": period.date_to.isoformat(),
            "mode": period.mode,
        },
        "attention": attention,
        "buyers": buyers,
        "orders": orders,
        "catalog": catalog,
        "operations": operations,
        "health": health,
        "security": security,
        "recentActivity": activity,
    }
