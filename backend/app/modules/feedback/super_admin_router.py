from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.feedback.models import FeedbackEntry
from app.modules.feedback.schemas import (
    FeedbackCategory,
    FeedbackDetail,
    FeedbackListItem,
    FeedbackListOut,
    FeedbackSource,
    FeedbackStatus,
    FeedbackUpdateIn,
)
from app.platform.auth.access import RecentSuperAdmin, SuperAdmin
from app.platform.database.database import get_db
from app.platform.observability import audit as audit_service

router = APIRouter(prefix="/api/v1/super-admin/feedback", tags=["super-admin-feedback"])


def _list_item(entry: FeedbackEntry) -> FeedbackListItem:
    return FeedbackListItem(
        id=entry.id,
        sourcePortal=entry.source_portal,
        category=entry.category,
        subject=entry.subject,
        status=entry.status,
        submitterName=entry.submitter_name_snapshot,
        submitterEmail=entry.submitter_email_snapshot,
        submitterBusinessName=entry.submitter_business_name_snapshot,
        createdAt=entry.created_at,
        updatedAt=entry.updated_at,
    )


def _detail(entry: FeedbackEntry) -> FeedbackDetail:
    item = _list_item(entry)
    return FeedbackDetail(
        **item.model_dump(),
        message=entry.message,
        pagePath=entry.page_path,
        submitterUserId=entry.submitter_user_id,
        submitterAuthUserId=entry.submitter_auth_user_id_snapshot,
        submitterRole=entry.submitter_role_snapshot,
        internalNotes=entry.internal_notes,
        resolvedAt=entry.resolved_at,
        resolvedByUserId=entry.resolved_by_user_id,
    )


@router.get("", response_model=FeedbackListOut)
async def list_feedback(
    db: Annotated[AsyncSession, Depends(get_db)],
    _: SuperAdmin,
    page: int = Query(1, ge=1),
    limit: int = Query(25, ge=1, le=100),
    status_filter: FeedbackStatus | None = Query(default=None, alias="status"),
    source_portal: FeedbackSource | None = None,
    category: FeedbackCategory | None = None,
    search: str | None = Query(default=None, max_length=190),
    date_from: datetime | None = None,
    date_to: datetime | None = None,
) -> FeedbackListOut:
    filters = []
    if status_filter:
        filters.append(FeedbackEntry.status == status_filter)
    if source_portal:
        filters.append(FeedbackEntry.source_portal == source_portal)
    if category:
        filters.append(FeedbackEntry.category == category)
    if search and search.strip():
        term = f"%{search.strip()}%"
        filters.append(or_(
            FeedbackEntry.subject.ilike(term),
            FeedbackEntry.message.ilike(term),
            FeedbackEntry.submitter_name_snapshot.ilike(term),
            FeedbackEntry.submitter_email_snapshot.ilike(term),
            FeedbackEntry.submitter_business_name_snapshot.ilike(term),
        ))
    if date_from:
        filters.append(FeedbackEntry.created_at >= date_from)
    if date_to:
        filters.append(FeedbackEntry.created_at <= date_to)
    where = tuple(filters)
    total = int((await db.execute(select(func.count()).select_from(FeedbackEntry).where(*where))).scalar_one())
    rows = (await db.execute(
        select(FeedbackEntry)
        .where(*where)
        .order_by(FeedbackEntry.created_at.desc(), FeedbackEntry.id.desc())
        .offset((page - 1) * limit)
        .limit(limit)
    )).scalars().all()
    return FeedbackListOut(
        items=[_list_item(row) for row in rows],
        page=page,
        limit=limit,
        totalCount=total,
        nextPage=page + 1 if page * limit < total else None,
    )


@router.get("/{feedback_id}", response_model=FeedbackDetail)
async def get_feedback(
    feedback_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    _: SuperAdmin,
) -> FeedbackDetail:
    entry = await db.get(FeedbackEntry, feedback_id)
    if not entry:
        raise HTTPException(status_code=404, detail="FEEDBACK_NOT_FOUND")
    return _detail(entry)


@router.patch("/{feedback_id}", response_model=FeedbackDetail)
async def update_feedback(
    feedback_id: int,
    body: FeedbackUpdateIn,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    super_admin: RecentSuperAdmin,
) -> FeedbackDetail:
    entry = (await db.execute(
        select(FeedbackEntry).where(FeedbackEntry.id == feedback_id).with_for_update()
    )).scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="FEEDBACK_NOT_FOUND")
    previous_status = entry.status
    previous_notes_present = bool(entry.internal_notes)
    if "status" in body.model_fields_set:
        entry.status = body.status or "new"
        if entry.status == "resolved":
            entry.resolved_at = datetime.now(timezone.utc)
            entry.resolved_by_user_id = super_admin.id
        else:
            entry.resolved_at = None
            entry.resolved_by_user_id = None
    if "internal_notes" in body.model_fields_set:
        entry.internal_notes = body.internal_notes
    entry.updated_at = datetime.now(timezone.utc)
    await audit_service.record_event(
        db,
        event_type="super_admin_feedback_updated",
        actor_id=super_admin.id,
        target_type="feedback",
        target_id=str(entry.id),
        previous={"status": previous_status, "internal_notes": "present" if previous_notes_present else "absent"},
        new={"status": entry.status, "internal_notes": "present" if entry.internal_notes else "absent"},
        reason="Super Admin updated feedback",
        request_id=request.headers.get("x-correlation-id") or request.headers.get("x-request-id"),
        ip_address=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
    )
    return _detail(entry)
