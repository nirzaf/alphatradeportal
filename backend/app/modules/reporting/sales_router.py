"""Sales and target HTTP boundary; route inventory supplies finite permissions."""

from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.reporting.sales_export import serialize_csv
from app.modules.reporting.sales_schemas import (
    SalesFilters,
    SalesOptions,
    SalesOrderReport,
    SalesReport,
    SalesTargetList,
    SalesTargetOut,
    TargetCreate,
    TargetPatch,
)
from app.modules.reporting.sales_service import read_options, read_sales
from app.modules.reporting.target_service import (
    authorize_action,
    create_target,
    patch_target,
    read_targets,
)
from app.platform.auth.access import require_role
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.policy import require_permissions
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.observability.audit import record_event

router = APIRouter(prefix="/api/v1/admin/reporting", tags=["sales-reporting"])
DB = Annotated[AsyncSession, Depends(get_db)]
WriteDB = Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")]
Admin = Annotated[AuthenticatedUser, Depends(require_role("admin"))]


def parse_sales_filters(
    basis: Annotated[str, Query()] = "delivered_sales",
    date_from: Annotated[date | None, Query()] = None,
    date_to: Annotated[date | None, Query()] = None,
    currency: Annotated[str, Query(max_length=3)] = "LKR",
    sales_owner_id: Annotated[str | None, Query()] = None,
    unassigned_only: Annotated[Literal["true", "false"], Query()] = "false",
    segment_mode: Annotated[str, Query()] = "all",
    segment: Annotated[str | None, Query(max_length=240)] = None,
    status: Annotated[list[str] | None, Query()] = None,
    page: Annotated[str, Query()] = "1",
    limit: Annotated[str, Query()] = "25",
    sort: Annotated[str, Query()] = "staff_name",
) -> SalesFilters:
    try:
        return SalesFilters.model_validate(
            dict(
                basis=basis,
                date_from=date_from,
                date_to=date_to,
                currency=currency,
                sales_owner_id=sales_owner_id,
                unassigned_only=unassigned_only,
                segment_mode=segment_mode,
                segment=segment,
                status=status or [],
                page=page,
                limit=limit,
                sort=sort,
            )
        )
    except ValidationError as exc:
        # Do not echo arbitrary input or validator exception objects into errors.
        message = next(
            (
                code
                for code in (
                    "REPORT_PERIOD_TOO_LARGE",
                    "REPORT_PERIOD_INVALID",
                    "REPORT_FILTER_INCOMPATIBLE",
                )
                if code in str(exc)
            ),
            "REPORT_FILTER_INVALID",
        )
        raise HTTPException(422, message) from exc


Filters = Annotated[SalesFilters, Depends(parse_sales_filters)]
TargetID = Annotated[int, Path(gt=0, le=9223372036854775807)]


async def _projection(
    db: AsyncSession, actor: AuthenticatedUser, *, orders: bool, buyer: bool
) -> None:
    if buyer and not orders:
        raise HTTPException(422, "REPORT_FILTER_INCOMPATIBLE")
    permissions = ["reports.read"]
    if orders:
        permissions.append("orders.read")
    if buyer:
        permissions.append("buyers.read")
    if actor.role != "super_admin":
        await require_permissions(actor, db, *permissions)


@router.get("/sales/options", response_model=SalesOptions)
async def sales_options(
    db: DB, actor: Admin, filters: Filters, search: Annotated[str, Query(max_length=80)] = ""
) -> SalesOptions:
    await _projection(db, actor, orders=False, buyer=False)
    return await read_options(db, filters, search=search)


@router.get("/sales", response_model=SalesReport)
async def sales_report(db: DB, actor: Admin, filters: Filters) -> SalesReport:
    await _projection(db, actor, orders=False, buyer=False)
    return await read_sales(db, filters)


@router.get("/sales/orders", response_model=SalesOrderReport)
async def sales_orders(
    db: DB,
    actor: Admin,
    filters: Filters,
    include_buyer_identity: Annotated[Literal["true", "false"], Query()] = "false",
) -> SalesOrderReport:
    buyer = include_buyer_identity == "true"
    await _projection(db, actor, orders=True, buyer=buyer)
    result = await read_sales(db, filters, orders=True, include_buyer_identity=buyer)
    return SalesOrderReport.model_validate(result)


@router.get("/sales/export", response_class=Response)
async def sales_export(
    request: Request,
    db: DB,
    actor: Admin,
    filters: Filters,
    projection: Annotated[Literal["staff_summary", "orders"], Query()] = "staff_summary",
    include_buyer_identity: Annotated[Literal["true", "false"], Query()] = "false",
) -> Response:
    orders = projection == "orders"
    buyer = include_buyer_identity == "true"
    await authorize_action(db, actor, "reports.read", "reports.export")
    await _projection(db, actor, orders=orders, buyer=buyer)
    report = await read_sales(db, filters, orders=orders, include_buyer_identity=buyer, export=True)
    body = serialize_csv(report, orders=orders, include_buyer_identity=buyer)
    await record_event(
        db,
        event_type="sales_report_export_generated",
        actor_id=actor.id,
        target_type="sales_report",
        new={
            "basis": filters.basis,
            "date_from": report.period.date_from.isoformat(),
            "date_to": report.period.date_to.isoformat(),
            "currency": filters.currency,
            "projection": projection,
            "include_buyer_identity": buyer,
            "row_count": report.total_count,
            "sales_owner_id": filters.sales_owner_id,
            "unassigned_only": filters.unassigned_only,
            "segment_mode": filters.segment_mode,
            "statuses": filters.status,
            "outcome": "generated",
        },
        request_id=getattr(request.state, "request_id", None),
    )
    await db.commit()
    return Response(
        content=body,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="sales-{filters.basis}-{report.period.date_from.isoformat()}.csv"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "X-Report-As-Of-Utc": report.as_of_utc.isoformat(),
            "X-Report-Timezone": report.period.timezone,
            "X-Report-Date-From": report.period.date_from.isoformat(),
            "X-Report-Date-To": report.period.date_to.isoformat(),
            "X-Report-Currency": report.currency,
            "X-Report-Basis": report.basis,
            "X-Report-Row-Count": str(report.total_count),
        },
    )


@router.get("/sales-targets", response_model=SalesTargetList)
async def sales_targets(
    db: DB,
    actor: Admin,
    user_id: Annotated[int | None, Query(gt=0, le=9223372036854775807)] = None,
    period_kind: Annotated[Literal["weekly", "monthly"], Query()] = "monthly",
    period_start: Annotated[date | None, Query()] = None,
    target_status: Annotated[Literal["active", "cancelled"] | None, Query()] = None,
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> SalesTargetList:
    await _projection(db, actor, orders=False, buyer=False)
    return await read_targets(
        db,
        user_id=user_id,
        period_kind=period_kind,
        period_start=period_start,
        target_status=target_status,
        page=page,
        limit=limit,
    )


async def _target(db: AsyncSession, target_id: int) -> SalesTargetOut:
    rows = (await read_targets(db, target_id=target_id)).rows
    if not rows:
        raise HTTPException(404, "SALES_TARGET_NOT_FOUND")
    return rows[0]


@router.post("/sales-targets", response_model=SalesTargetOut)
async def create_sales_target(
    request: Request, db: WriteDB, actor: Admin, body: TargetCreate
) -> SalesTargetOut:
    target, replayed = await create_target(
        db, actor, body, getattr(request.state, "request_id", None)
    )
    result = await _target(db, target.id)
    result.replayed = replayed
    return result


@router.get("/sales-targets/{target_id}", response_model=SalesTargetOut)
async def get_sales_target(db: DB, actor: Admin, target_id: TargetID) -> SalesTargetOut:
    await _projection(db, actor, orders=False, buyer=False)
    result = await _target(db, target_id)
    return result


@router.patch("/sales-targets/{target_id}", response_model=SalesTargetOut)
async def update_sales_target(
    request: Request, db: WriteDB, actor: Admin, target_id: TargetID, body: TargetPatch
) -> SalesTargetOut:
    target = await patch_target(
        db, actor, target_id, body, getattr(request.state, "request_id", None)
    )
    result = await _target(db, target.id)
    return result
