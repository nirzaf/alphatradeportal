"""Super Admin communication usage and provider transaction reads."""

import re
from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.audit_log_access import audit_log_access
from app.modules.administration.schemas import (
    CommunicationUsageOut,
    MailTransactionEventOut,
    MailTransactionListOut,
)
from app.modules.notifications.public import (
    USESEND_EVENT_TYPES,
    CommunicationDeliveryEvent,
    MailTransactionEvent,
)
from app.platform.auth.access import SuperAdmin
from app.platform.auth.admin_client import AuthAuditLog
from app.platform.database.database import get_db
from app.platform.database.search import LIKE_ESCAPE, escape_like

router = APIRouter(prefix="/api/v1/super-admin", tags=["super-admin"])


@router.get("/communications/usage", response_model=CommunicationUsageOut)
async def communication_usage(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    _super_admin: SuperAdmin,
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    month: str | None = Query(default=None),
) -> dict[str, Any]:
    if month is not None:
        if date_from is not None or date_to is not None:
            raise HTTPException(status_code=422, detail="INVALID_COMMUNICATION_DATE_RANGE")
        match = re.match(r"^(\d{4})-(0[1-9]|1[0-2])$", month)
        if not match:
            raise HTTPException(status_code=422, detail="INVALID_COMMUNICATION_DATE_RANGE")
        year, month_num = int(match.group(1)), int(match.group(2))
        start_date = date(year, month_num, 1)
        next_year = year + 1 if month_num == 12 else year
        next_month_num = 1 if month_num == 12 else month_num + 1
        end_date_exclusive = date(next_year, next_month_num, 1)
        end_date = end_date_exclusive - timedelta(days=1)
        start_dt = datetime.combine(start_date, datetime.min.time(), tzinfo=timezone.utc)
        end_dt = datetime.combine(end_date_exclusive, datetime.min.time(), tzinfo=timezone.utc)
        filter_type = "month"
    elif date_from is not None or date_to is not None:
        if date_from is None or date_to is None:
            raise HTTPException(status_code=422, detail="INVALID_COMMUNICATION_DATE_RANGE")
        if date_to < date_from:
            raise HTTPException(status_code=422, detail="INVALID_COMMUNICATION_DATE_RANGE")
        start_date = date_from
        end_date = date_to
        start_dt = datetime.combine(start_date, datetime.min.time(), tzinfo=timezone.utc)
        end_dt = datetime.combine(
            end_date + timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc
        )
        filter_type = "date_range"
    else:
        today = datetime.now(timezone.utc).date()
        start_date = today.replace(day=1)
        end_date = today
        start_dt = datetime.combine(start_date, datetime.min.time(), tzinfo=timezone.utc)
        end_dt = datetime.combine(
            end_date + timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc
        )
        filter_type = "month"

    ledger_result = await db.execute(
        select(CommunicationDeliveryEvent.channel, func.count().label("count"))
        .where(
            CommunicationDeliveryEvent.accepted_at >= start_dt,
            CommunicationDeliveryEvent.accepted_at < end_dt,
        )
        .group_by(CommunicationDeliveryEvent.channel)
    )
    ledger_counts = {str(row[0]): int(row[1]) for row in ledger_result}
    # Keep the old endpoint useful during migration: rows written by older
    # auth-service versions are historical compatibility data, not the new
    # provider-accepted source of truth.
    if not ledger_counts:
        legacy_result = await db.execute(
            select(AuthAuditLog.event_type, func.count().label("count"))
            .where(
                AuthAuditLog.event_type.in_(["communication_email_sent", "communication_sms_sent"]),
                AuthAuditLog.outcome == "success",
                AuthAuditLog.created_at >= start_dt,
                AuthAuditLog.created_at < end_dt,
            )
            .group_by(AuthAuditLog.event_type)
        )
        legacy_counts = {str(row[0]): int(row[1]) for row in legacy_result}
        email_sent = legacy_counts.get("communication_email_sent", 0)
        sms_sent = legacy_counts.get("communication_sms_sent", 0)
    else:
        email_sent = ledger_counts.get("email", 0)
        sms_sent = ledger_counts.get("sms", 0)
    total_sent = email_sent + sms_sent

    audit_metadata: dict[str, Any] = {
        "date_from": start_date.isoformat(),
        "date_to": end_date.isoformat(),
        "filter": filter_type,
    }
    if month is not None:
        audit_metadata["month"] = month

    audit_log_access(
        db,
        actor_id=_super_admin.id,
        event="super_admin_communication_usage_viewed",
        outcome="success",
        request=request,
        metadata=audit_metadata,
    )

    return {
        "dateFrom": start_date.isoformat(),
        "dateTo": end_date.isoformat(),
        "emailSent": email_sent,
        "smsSent": sms_sent,
        "totalSent": total_sent,
    }


@router.get("/communications/transactions", response_model=MailTransactionListOut)
async def mail_transactions(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    _super_admin: SuperAdmin,
    page: Annotated[int, Query(ge=1)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    event_type: Annotated[str | None, Query(max_length=40)] = None,
    search: Annotated[str | None, Query(max_length=200)] = None,
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
) -> MailTransactionListOut:
    today = datetime.now(timezone.utc).date()
    if date_from is None:
        date_from = (
            date_to - timedelta(days=30) if date_to is not None else today - timedelta(days=30)
        )
    if date_to is None:
        date_to = today
    if date_from is not None and date_to is not None and date_to < date_from:
        raise HTTPException(status_code=422, detail="INVALID_COMMUNICATION_DATE_RANGE")

    base_conditions = []
    conditions = []
    if event_type:
        if event_type not in USESEND_EVENT_TYPES:
            raise HTTPException(status_code=422, detail="INVALID_MAIL_EVENT_TYPE")
        conditions.append(MailTransactionEvent.event_type == event_type)
    if date_from is not None:
        base_conditions.append(
            MailTransactionEvent.occurred_at
            >= datetime.combine(date_from, datetime.min.time(), tzinfo=timezone.utc)
        )
    if date_to is not None:
        base_conditions.append(
            MailTransactionEvent.occurred_at
            < datetime.combine(
                date_to + timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc
            )
        )
    normalized_search = search.strip() if search else ""
    if normalized_search:
        pattern = f"{escape_like(normalized_search)}%"
        base_conditions.append(
            or_(
                MailTransactionEvent.recipient.ilike(pattern, escape=LIKE_ESCAPE),
                MailTransactionEvent.sender.ilike(pattern, escape=LIKE_ESCAPE),
                MailTransactionEvent.subject.ilike(pattern, escape=LIKE_ESCAPE),
                MailTransactionEvent.provider_email_id == normalized_search,
                MailTransactionEvent.provider_call_id == normalized_search,
                MailTransactionEvent.delivery_key == normalized_search,
                MailTransactionEvent.correlation_id == normalized_search,
                MailTransactionEvent.template.ilike(pattern, escape=LIKE_ESCAPE),
            )
        )

    conditions.extend(base_conditions)
    filtered = select(MailTransactionEvent)
    if conditions:
        filtered = filtered.where(*conditions)
    total_count = int(
        (await db.execute(select(func.count()).select_from(filtered.subquery()))).scalar_one()
    )
    rows = (
        (
            await db.execute(
                filtered.order_by(
                    MailTransactionEvent.occurred_at.desc(), MailTransactionEvent.id.desc()
                )
                .offset((page - 1) * limit)
                .limit(limit)
            )
        )
        .scalars()
        .all()
    )

    count_query = select(MailTransactionEvent.event_type, func.count()).group_by(
        MailTransactionEvent.event_type
    )
    if base_conditions:
        count_query = count_query.where(*base_conditions)
    event_counts = {row[0]: int(row[1]) for row in (await db.execute(count_query)).all()}

    audit_log_access(
        db,
        actor_id=_super_admin.id,
        event="super_admin_mail_transactions_viewed",
        outcome="success",
        request=request,
        metadata={
            "page": page,
            "event_type": event_type,
            "search_used": bool(normalized_search),
            "date_from": date_from.isoformat(),
            "date_to": date_to.isoformat(),
        },
    )
    return MailTransactionListOut(
        items=[
            MailTransactionEventOut(
                id=row.id,
                providerEmailId=row.provider_email_id,
                eventType=row.event_type,
                status=row.status,
                sender=row.sender,
                recipient=row.recipient,
                recipientCount=row.recipient_count,
                subject=row.subject,
                template=row.template,
                deliveryKey=row.delivery_key,
                correlationId=row.correlation_id,
                details=row.details_json,
                occurredAt=row.occurred_at,
                attempt=row.attempt,
            )
            for row in rows
        ],
        page=page,
        limit=limit,
        totalCount=total_count,
        nextPage=page + 1 if page * limit < total_count else None,
        eventCounts=event_counts,
    )
