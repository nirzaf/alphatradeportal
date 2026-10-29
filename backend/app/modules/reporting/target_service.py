"""Target commands and batched progress using the same reduced sales facts."""

import hashlib
import json
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal, localcontext
from typing import Any, Literal

from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import User
from app.modules.reporting.sales_models import SalesTarget
from app.modules.reporting.sales_periods import (
    COLOMBO,
    SALES_TIMEZONE,
    canonical_target_period,
    utc_boundary,
    validate_target_window,
)
from app.modules.reporting.sales_schemas import (
    SalesFilters,
    SalesTargetList,
    SalesTargetOut,
    TargetAmendment,
    TargetCreate,
    TargetMetricProgress,
    TargetPatch,
)
from app.modules.reporting.sales_service import (
    AGGREGATES,
    FACT_CTES,
    fact_parameters,
    project_metrics,
)
from app.platform.auth.access import require_role
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.policy import current_policy, policy_lock, require_permissions
from app.platform.observability.audit import record_event


async def authorize_action(db: AsyncSession, actor: AuthenticatedUser, *permissions: str) -> None:
    if db.info.get("request_identity", {}).get("support_session_id") or db.info.get(
        "support_identity"
    ):
        raise HTTPException(403, "SUPPORT_REPORTING_ACTION_FORBIDDEN")
    await policy_lock(db)
    policy = await current_policy(actor, db, refresh=True)
    profile = policy.get("user")
    if profile is None or profile.status != "active" or profile.role != actor.role:
        raise HTTPException(403, "ACCESS_POLICY_INVALID")
    if profile.password_change_required:
        raise HTTPException(403, "PASSWORD_CHANGE_REQUIRED")
    await require_role("admin")(profile, db.info.get("request_identity", {}), db)
    # Recheck sessions/elevation after the policy lock, including authorized replay.
    if actor.role != "super_admin":
        await require_permissions(actor, db, *permissions)


def target_values(target: SalesTarget) -> dict[str, Any]:
    return {
        "value_target": format(target.value_target, ".2f")
        if target.value_target is not None
        else None,
        "quantity_target_pieces": str(target.quantity_target_pieces)
        if target.quantity_target_pieces is not None
        else None,
        "target_status": target.status,
        "version": target.version,
    }


async def create_target(
    db: AsyncSession,
    actor: AuthenticatedUser,
    body: TargetCreate,
    request_id: str | None = None,
    *,
    now: datetime | None = None,
) -> tuple[SalesTarget, bool]:
    await authorize_action(db, actor, "reports.read", "sales.targets.manage")
    request_hash = hashlib.sha256(
        json.dumps(body.model_dump(mode="json"), sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
    operation = str(body.operation_id)
    # Serialize same-operation retries; period uniqueness still protects distinct
    # operation IDs, including simultaneous create attempts.
    await db.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:operation, 20602))"),
        {"operation": operation},
    )
    prior = await db.scalar(
        select(SalesTarget).where(SalesTarget.creation_operation_id == operation)
    )
    if prior is not None:
        if prior.created_by != actor.id or prior.creation_request_hash != request_hash:
            raise HTTPException(409, "SALES_OPERATION_CONFLICT")
        return prior, True
    now = now or datetime.now(timezone.utc)
    if body.period_start > now.astimezone(COLOMBO).date() + timedelta(days=366):
        raise HTTPException(422, "REPORT_PERIOD_TOO_LARGE")
    end = canonical_target_period(body.period_kind, body.period_start)
    validate_target_window(body.period_start, end, now)
    recipient = await db.get(User, body.user_id)
    if (
        recipient is None
        or recipient.role not in {"admin", "catalog_staff"}
        or recipient.status != "active"
        or not recipient.auth_user_id
    ):
        raise HTTPException(422, "SALES_RECIPIENT_INELIGIBLE")
    target = SalesTarget(
        user_id=body.user_id,
        period_kind=body.period_kind,
        period_start=body.period_start,
        period_end_exclusive=end,
        timezone=SALES_TIMEZONE,
        start_utc=utc_boundary(body.period_start),
        end_exclusive_utc=utc_boundary(end),
        currency="LKR",
        value_target=Decimal(body.value_target) if body.value_target is not None else None,
        quantity_target_pieces=body.quantity_target_pieces,
        status="active",
        version=1,
        created_by=actor.id,
        updated_by=actor.id,
        creation_operation_id=operation,
        creation_request_hash=request_hash,
    )
    try:
        async with db.begin_nested():
            db.add(target)
            await db.flush()
            await record_event(
                db,
                event_type="sales_target_created",
                actor_id=actor.id,
                target_type="sales_target",
                target_id=target.id,
                new={
                    **target_values(target),
                    "user_id": target.user_id,
                    "period_start": target.period_start.isoformat(),
                },
                reason=body.reason,
                request_id=request_id,
            )
            await db.flush()
    except IntegrityError as exc:
        raise HTTPException(409, "SALES_TARGET_EXISTS") from exc
    return target, False


async def patch_target(
    db: AsyncSession,
    actor: AuthenticatedUser,
    target_id: int,
    body: TargetPatch,
    request_id: str | None = None,
    *,
    now: datetime | None = None,
) -> SalesTarget:
    await authorize_action(db, actor, "reports.read", "sales.targets.manage")
    target = await db.scalar(
        select(SalesTarget).where(SalesTarget.id == target_id).with_for_update()
    )
    if target is None:
        raise HTTPException(404, "SALES_TARGET_NOT_FOUND")
    now = now or datetime.now(timezone.utc)
    if target.version != body.expected_version:
        raise HTTPException(409, "SALES_TARGET_VERSION_CONFLICT")
    if target.end_exclusive_utc <= now:
        raise HTTPException(409, "SALES_TARGET_PERIOD_CLOSED")
    before = target_values(target)
    value = (
        (Decimal(body.value_target) if body.value_target is not None else None)
        if "value_target" in body.model_fields_set
        else target.value_target
    )
    quantity = (
        body.quantity_target_pieces
        if "quantity_target_pieces" in body.model_fields_set
        else target.quantity_target_pieces
    )
    status = body.target_status if "target_status" in body.model_fields_set else target.status
    if status is None:
        raise HTTPException(422, "SALES_TARGET_STATUS_INVALID")
    if value is None and quantity is None:
        raise HTTPException(422, "SALES_TARGET_GOAL_REQUIRED")
    if (value, quantity, status) == (
        target.value_target,
        target.quantity_target_pieces,
        target.status,
    ):
        return target
    event = (
        "sales_target_cancelled"
        if status == "cancelled" and target.status != "cancelled"
        else "sales_target_reactivated"
        if status == "active" and target.status == "cancelled"
        else "sales_target_updated"
    )
    target.value_target, target.quantity_target_pieces, target.status = value, quantity, status
    target.version += 1
    target.updated_by = actor.id
    target.updated_at = now
    await record_event(
        db,
        event_type=event,
        actor_id=actor.id,
        target_type="sales_target",
        target_id=target.id,
        previous=before,
        new=target_values(target),
        reason=body.reason,
        request_id=request_id,
    )
    await db.flush()
    return target


def metric_progress(
    goal: Decimal | int | None, achieved: str, complete: bool, *, pieces: bool = False
) -> TargetMetricProgress | None:
    if goal is None:
        return None
    with localcontext() as context:
        context.prec = 60
        target, actual = Decimal(goal), Decimal(achieved)
        encode = (lambda x: str(int(x))) if pieces else (lambda x: format(x, ".2f"))
        percent = (100 * actual / target).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)
        return TargetMetricProgress(
            unit="base_pieces" if pieces else "LKR",
            target=encode(target),
            achieved=encode(actual) if complete else None,
            known_achieved=encode(actual),
            remaining=encode(max(target - actual, Decimal(0))) if complete else None,
            exceeded=encode(max(actual - target, Decimal(0))) if complete else None,
            percent=format(percent, ".2f") if complete else None,
            visual_percent=format(min(max(percent, Decimal(0)), Decimal(100)), ".2f")
            if complete
            else None,
            complete=complete,
        )


def progress_status(
    status: str,
    start: datetime,
    end: datetime,
    now: datetime,
    value: TargetMetricProgress | None,
    quantity: TargetMetricProgress | None,
) -> Literal[
    "upcoming", "in_progress", "achieved", "ended_below_target", "incomplete_data", "cancelled"
]:
    metrics = [metric for metric in (value, quantity) if metric is not None]
    if status == "cancelled":
        return "cancelled"
    if any(not metric.complete for metric in metrics):
        return "incomplete_data"
    if now < start:
        return "upcoming"
    if all(Decimal(metric.achieved or "0") >= Decimal(metric.target) for metric in metrics):
        return "achieved"
    return "in_progress" if now < end else "ended_below_target"


async def read_targets(
    db: AsyncSession,
    *,
    user_id: int | None = None,
    period_kind: str = "monthly",
    period_start: date | None = None,
    target_status: str | None = None,
    target_id: int | None = None,
    page: int = 1,
    limit: int = 25,
    now: datetime | None = None,
) -> SalesTargetList:
    now = now or datetime.now(timezone.utc)
    today = now.astimezone(COLOMBO).date()
    start = period_start or (
        today.replace(day=1)
        if period_kind == "monthly"
        else today - timedelta(days=today.weekday())
    )
    canonical_target_period(period_kind, start)
    params = fact_parameters(SalesFilters(), now)
    params.update(
        target_id=target_id,
        target_owner=user_id,
        period_kind=period_kind,
        period_start=start,
        target_status=target_status,
        offset=(page - 1) * limit,
        limit=limit,
    )
    target_cte = """WITH target_matches AS MATERIALIZED (
      SELECT t.*,u.contact_name AS staff_name,u.status AS account_status FROM sales_targets t
      JOIN portal_users u ON u.id=t.user_id
      WHERE ((CAST(:target_id AS bigint) IS NOT NULL AND t.id=:target_id) OR (CAST(:target_id AS bigint) IS NULL
      AND t.period_kind=:period_kind AND t.period_start=:period_start
      AND (CAST(:target_owner AS bigint) IS NULL OR t.user_id=:target_owner)
      AND (CAST(:target_status AS text) IS NULL OR t.status=:target_status)))
    ), target_page AS MATERIALIZED (
      SELECT * FROM target_matches ORDER BY user_id,id OFFSET :offset LIMIT :limit
    ), """
    facts = FACT_CTES.replace(
        "WITH scoped_orders AS MATERIALIZED (", target_cte + "scoped_orders AS MATERIALIZED ("
    )
    facts = facts.replace(
        "WHERE o.currency=:currency AND o.created_at < :as_of",
        "WHERE o.currency=:currency AND o.created_at < :as_of AND o.sales_owner_id IN (SELECT user_id FROM target_page)",
    )
    facts = facts.replace(
        "(event_at >= :start AND event_at < LEAST(:end,:as_of)) OR undated=1",
        "EXISTS (SELECT 1 FROM target_page t WHERE t.user_id=facts.sales_owner_id AND ((event_at >= t.start_utc AND event_at < LEAST(t.end_exclusive_utc,:as_of)) OR undated=1))",
    )
    query = (
        facts
        + f""", achievements AS (
      SELECT t.id AS target_id,{AGGREGATES} FROM (SELECT id,user_id,start_utc,end_exclusive_utc FROM target_page) t LEFT JOIN selected s
      ON s.sales_owner_id=t.user_id AND ((s.event_at >= t.start_utc AND s.event_at < LEAST(t.end_exclusive_utc,:as_of)) OR s.undated=1)
      GROUP BY t.id
    ), result_rows AS (
      SELECT (to_jsonb(t)-'value_target') || jsonb_build_object('value_target',t.value_target::text) AS target,
      to_jsonb(a) AS achievement,
      COALESCE((SELECT jsonb_agg(history) FROM (
        SELECT event_type,actor_id,created_at,reason,previous_values AS previous,new_values AS new
        FROM audit_events WHERE target_type='sales_target' AND target_id=t.id::text
        AND CAST(:target_id AS bigint) IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 100
      ) history),'[]'::jsonb) AS amendments
      FROM target_page t JOIN achievements a ON a.target_id=t.id
      ORDER BY t.user_id,t.id
    ) SELECT (SELECT COUNT(*) FROM target_matches) AS total_count,
      COALESCE((SELECT json_agg(r) FROM result_rows r),'[]'::json) AS rows
    """
    )
    result = (await db.execute(text(query), params)).mappings().one()
    outputs = []
    for row in result["rows"]:
        target = row["target"]
        metrics, coverage = project_metrics(row["achievement"], "delivered_sales")
        value = metric_progress(
            Decimal(target["value_target"]) if target["value_target"] is not None else None,
            metrics.known_net_sales_value or "0.00",
            coverage.value_complete,
        )
        quantity = metric_progress(
            target["quantity_target_pieces"],
            metrics.known_net_base_pieces or "0",
            coverage.quantity_complete,
            pieces=True,
        )
        start_at = datetime.fromisoformat(target["start_utc"])
        end_at = datetime.fromisoformat(target["end_exclusive_utc"])
        outputs.append(
            SalesTargetOut(
                target_id=target["id"],
                user_id=target["user_id"],
                staff_name=target["staff_name"],
                account_status=target["account_status"],
                period_kind=target["period_kind"],
                period_start=target["period_start"],
                period_end_exclusive=target["period_end_exclusive"],
                timezone=target["timezone"],
                start_utc=start_at,
                end_exclusive_utc=end_at,
                currency="LKR",
                value_target=format(Decimal(target["value_target"]), ".2f")
                if target["value_target"] is not None
                else None,
                quantity_target_pieces=str(target["quantity_target_pieces"])
                if target["quantity_target_pieces"] is not None
                else None,
                version=target["version"],
                target_status=target["status"],
                progress_status=progress_status(
                    target["status"], start_at, end_at, now, value, quantity
                ),
                value=value,
                quantity=quantity,
                coverage=coverage,
                as_of_utc=now,
                amendments=[TargetAmendment.model_validate(event) for event in row["amendments"]],
            )
        )
    return SalesTargetList(
        rows=outputs, page=page, limit=limit, total_count=result["total_count"], as_of_utc=now
    )
