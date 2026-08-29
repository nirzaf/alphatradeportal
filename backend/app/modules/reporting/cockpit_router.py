from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.reporting.cockpit_schemas import CockpitSummary
from app.modules.reporting.cockpit_service import build_cockpit_summary, resolve_period
from app.platform.auth.access import SuperAdmin
from app.platform.database.database import get_db
from app.platform.observability.audit import record_event

router = APIRouter(prefix="/api/v1/super-admin/cockpit", tags=["super-admin-cockpit"])


@router.get("/summary", response_model=CockpitSummary)
async def cockpit_summary(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    _super_admin: SuperAdmin,
    date_from: Annotated[date | None, Query(description="Inclusive UTC start date")] = None,
    date_to: Annotated[date | None, Query(description="Inclusive UTC end date")] = None,
    month: Annotated[str | None, Query(description="UTC month in YYYY-MM format")] = None,
) -> CockpitSummary:
    try:
        period = resolve_period(date_from, date_to, month)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    await record_event(
        db,
        event_type="super_admin_cockpit_viewed",
        actor_id=_super_admin.id,
        target_type="super_admin_cockpit",
        request_id=request.headers.get("x-request-id"),
        ip_address=request.client.host if request.client else None,
    )
    return CockpitSummary.model_validate(await build_cockpit_summary(db, period))
