"""One-statement reduced sales facts, shared by reports, targets and export.

All joins occur after one-to-many relations have been reduced. No current buyer
or product value is used for historical monetary, segment or composition facts.
"""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.public import LEGACY_PIECES_PER_UNIT
from app.modules.reporting.sales_periods import COLOMBO, month_end, utc_boundary
from app.modules.reporting.sales_schemas import (
    SalesCoverage,
    SalesFilters,
    SalesMetrics,
    SalesOptions,
    SalesOrderReport,
    SalesOrderRow,
    SalesPeriod,
    SalesReport,
    SalesStaffRow,
)

COMMERCIAL = "'submitted','approved','processing','dispatched','delivered'"
# Only verified immutable fixed units are fallback values. Custom pack labels
# and current product configuration are intentionally absent.
_FIXED_CASE = (
    "CASE i.price_unit WHEN 'each' THEN 1 "
    + " ".join(f"WHEN '{unit}' THEN {pieces}" for unit, pieces in LEGACY_PIECES_PER_UNIT.items())
    + " END"
)

FACT_CTES = """
WITH scoped_orders AS MATERIALIZED (
 SELECT o.*, u.contact_name AS staff_name, u.status AS account_status
 FROM orders o LEFT JOIN portal_users u ON u.id=o.sales_owner_id
 WHERE o.currency=:currency AND o.created_at < :as_of
 AND (CAST(:owner AS bigint) IS NULL OR o.sales_owner_id=CAST(:owner AS bigint))
 AND (NOT :unassigned OR o.sales_owner_id IS NULL)
 AND (:segment_mode='all' OR (:segment_mode='unclassified' AND o.business_type_key IS NULL)
      OR (:segment_mode='value' AND o.business_type_key=:segment))
 AND (NOT :has_status OR o.status=ANY(CAST(:statuses AS text[])))
 AND (:basis='order_activity' OR o.status='delivered')
), delivery AS (
 SELECT h.order_id, MIN(h.created_at) AS delivered_at, COUNT(*) FILTER (WHERE h.created_at < :as_of) AS delivery_count
 FROM order_status_history h JOIN scoped_orders o ON o.id=h.order_id
 WHERE h.to_status='delivered' GROUP BY h.order_id
), adjustments AS (
 SELECT a.order_item_id, SUM(a.selling_units_reduction) AS units_reduction,
 SUM(a.value_reduction) AS value_reduction
 FROM sales_performance_adjustments a JOIN scoped_orders o ON o.id=a.order_id
 WHERE a.created_at < :as_of GROUP BY a.order_item_id
), line_facts AS (
 SELECT i.order_id, i.quantity, i.unit_price,
 CASE WHEN i.pieces_per_unit > 0 THEN i.pieces_per_unit ELSE __FIXED_CASE__ END AS pieces,
 (i.fulfilled_quantity_explicit OR i.fulfilled_quantity > 0) AS fulfillment_known,
 i.fulfilled_quantity,
 COALESCE(a.units_reduction,0) AS units_reduction,
 COALESCE(a.value_reduction,0) AS value_reduction
 FROM order_items i JOIN scoped_orders o ON o.id=i.order_id
 LEFT JOIN adjustments a ON a.order_item_id=i.id
), lines AS (
 SELECT order_id,
 SUM(quantity)::numeric AS ordered_units,
 SUM(quantity::numeric * pieces) AS ordered_pieces,
 SUM(CASE WHEN fulfillment_known THEN fulfilled_quantity::numeric*unit_price ELSE 0 END) AS delivered_value,
 SUM(value_reduction) AS reductions,
 SUM(CASE WHEN fulfillment_known THEN fulfilled_quantity::numeric*unit_price-value_reduction ELSE 0 END) AS net_value,
 SUM(CASE WHEN fulfillment_known AND pieces IS NOT NULL THEN (fulfilled_quantity::numeric-units_reduction)*pieces ELSE 0 END) AS net_pieces,
 COUNT(*) FILTER (WHERE NOT fulfillment_known) AS unknown_fulfillment,
 COUNT(*) FILTER (WHERE pieces IS NULL) AS unknown_composition
 FROM line_facts GROUP BY order_id
), facts AS (
 SELECT o.id AS order_id, o.order_number, o.status, o.sales_owner_id,
 COALESCE(o.staff_name,'Unassigned') AS staff_name,
 COALESCE(o.account_status,'unassigned') AS account_status,
 o.sales_attribution_source, o.business_type_key AS segment_key,
 o.business_type_snapshot AS segment_label, o.buyer_id, o.business_name,
 CASE WHEN :basis='order_activity' THEN o.created_at ELSE d.delivered_at END AS event_at,
 CASE WHEN :basis='order_activity' THEN o.total_amount ELSE COALESCE(l.net_value,0) END AS net_value,
 CASE WHEN :basis='order_activity' THEN COALESCE(l.ordered_pieces,0) ELSE COALESCE(l.net_pieces,0) END AS net_pieces,
 o.total_amount AS ordered_value,
 CASE WHEN o.status IN (__COMMERCIAL__) THEN o.total_amount ELSE 0 END AS commercial_value,
 COALESCE(l.ordered_units,0) AS ordered_units,
 COALESCE(l.delivered_value,0) AS delivered_value, COALESCE(l.reductions,0) AS reductions,
 CASE WHEN :basis='order_activity' THEN 0 ELSE COALESCE(l.unknown_fulfillment,0) END AS unknown_fulfillment,
 COALESCE(l.unknown_composition,0) AS unknown_composition,
 CASE WHEN :basis='delivered_sales' AND d.delivered_at IS NULL THEN 1 ELSE 0 END AS undated,
 CASE WHEN d.delivery_count>1 THEN 1 ELSE 0 END AS duplicate_delivery,
 CASE WHEN o.sales_owner_id IS NULL AND o.sales_attribution_source='legacy_unknown' THEN 1 ELSE 0 END AS historical_unassigned
 FROM scoped_orders o LEFT JOIN lines l ON l.order_id=o.id LEFT JOIN delivery d ON d.order_id=o.id
), selected AS MATERIALIZED (
 SELECT * FROM facts WHERE
 (event_at >= :start AND event_at < LEAST(:end,:as_of)) OR undated=1
)
""".replace("__FIXED_CASE__", _FIXED_CASE).replace("__COMMERCIAL__", COMMERCIAL)

# Each aggregate uses the same selected relation, including unscheduled quality
# warnings. Undated orders never contribute to dated values/counts.
AGGREGATES = """
 COUNT(*) FILTER (WHERE undated=0) AS order_count,
 COUNT(*) FILTER (WHERE undated=0 AND status='delivered') AS delivered_order_count,
 COALESCE(SUM(ordered_value) FILTER (WHERE undated=0),0)::text AS ordered_value,
 COALESCE(SUM(commercial_value) FILTER (WHERE undated=0),0)::text AS commercial_order_value,
 COALESCE(SUM(ordered_units) FILTER (WHERE undated=0),0)::text AS ordered_selling_units,
 COALESCE(SUM(delivered_value) FILTER (WHERE undated=0),0)::text AS delivered_value,
 COALESCE(SUM(reductions) FILTER (WHERE undated=0),0)::text AS value_reductions,
 COALESCE(SUM(net_value) FILTER (WHERE undated=0),0)::text AS known_net_sales_value,
 COALESCE(SUM(net_pieces) FILTER (WHERE undated=0),0)::text AS known_net_base_pieces,
 COALESCE(SUM(unknown_fulfillment),0) AS unknown_fulfillment_line_count,
 COALESCE(SUM(unknown_composition),0) AS unknown_piece_composition_line_count,
 COALESCE(SUM(undated),0) AS undated_delivered_order_count,
 COALESCE(SUM(duplicate_delivery),0) AS duplicate_delivery_history_order_count,
 COALESCE(SUM(historical_unassigned),0) AS historical_unassigned_order_count
"""
SORTS = {
    "staff_name": 'staff_name COLLATE "C"',
    "net_sales_value": "known_net_sales_value::numeric",
    "order_count": "order_count",
}


def resolve_period(filters: SalesFilters, now: datetime) -> SalesPeriod:
    today = now.astimezone(COLOMBO).date()
    start = filters.date_from or today.replace(day=1)
    end = filters.date_to or month_end(start) - timedelta(days=1)
    try:
        end_exclusive = end + timedelta(days=1)
    except (ValueError, OverflowError) as exc:
        raise HTTPException(422, "REPORT_PERIOD_INVALID") from exc
    return SalesPeriod(
        date_from=start,
        date_to=end,
        start_utc=utc_boundary(start),
        end_exclusive_utc=utc_boundary(end_exclusive),
    )


def fact_parameters(filters: SalesFilters, now: datetime) -> dict[str, Any]:
    period = resolve_period(filters, now)
    return {
        "currency": filters.currency,
        "as_of": now,
        "owner": filters.sales_owner_id,
        "unassigned": filters.unassigned_only,
        "segment_mode": filters.segment_mode,
        "segment": filters.segment,
        "statuses": filters.status,
        "has_status": bool(filters.status),
        "basis": filters.basis,
        "start": period.start_utc,
        "end": period.end_exclusive_utc,
    }


def project_metrics(row: dict, basis: str) -> tuple[SalesMetrics, SalesCoverage]:
    coverage = SalesCoverage(
        **{
            key: row.get(key, 0)
            for key in SalesCoverage.model_fields
            if key not in {"value_complete", "quantity_complete"}
        }
    )
    coverage.value_complete = not (
        coverage.unknown_fulfillment_line_count or coverage.undated_delivered_order_count
    )
    coverage.quantity_complete = (
        coverage.value_complete and not coverage.unknown_piece_composition_line_count
    )
    value = format(Decimal(row.get("known_net_sales_value", "0")), ".2f")
    pieces = str(int(Decimal(row.get("known_net_base_pieces", "0"))))

    def money(name: str) -> str:
        return format(Decimal(row.get(name, "0")), ".2f")

    metrics = SalesMetrics(
        order_count=row.get("order_count", 0),
        delivered_order_count=row.get("delivered_order_count", 0),
        ordered_value=money("ordered_value") if basis == "order_activity" else None,
        commercial_order_value=money("commercial_order_value")
        if basis == "order_activity"
        else None,
        ordered_selling_units=str(int(Decimal(row.get("ordered_selling_units", "0"))))
        if basis == "order_activity"
        else None,
        delivered_value=money("delivered_value") if basis == "delivered_sales" else None,
        value_reductions=money("value_reductions") if basis == "delivered_sales" else None,
        known_net_sales_value=value if basis == "delivered_sales" else None,
        net_sales_value=value if coverage.value_complete and basis == "delivered_sales" else None,
        known_net_base_pieces=pieces if basis == "delivered_sales" else None,
        net_base_pieces=pieces
        if coverage.quantity_complete and basis == "delivered_sales"
        else None,
        ordered_base_pieces=pieces
        if coverage.quantity_complete and basis == "order_activity"
        else None,
        known_ordered_base_pieces=pieces if basis == "order_activity" else None,
    )
    return metrics, coverage


async def read_sales(
    db: AsyncSession,
    filters: SalesFilters,
    *,
    orders: bool = False,
    include_buyer_identity: bool = False,
    export: bool = False,
    now: datetime | None = None,
) -> SalesReport | SalesOrderReport:
    now = now or datetime.now(timezone.utc)
    params = fact_parameters(filters, now)
    params.update(
        offset=0 if export else (filters.page - 1) * filters.limit,
        limit=10001 if export else filters.limit,
    )
    if orders:
        grouping = "order_id, order_number, status, event_at, sales_owner_id, staff_name, account_status, sales_attribution_source, segment_key, segment_label"
        if include_buyer_identity:
            grouping += ", buyer_id, business_name"
        order = "event_at DESC NULLS LAST, order_id DESC"
    else:
        grouping = "sales_owner_id, staff_name, account_status"
        descending = filters.sort.startswith("-")
        order = (
            SORTS[filters.sort.lstrip("-")]
            + (" DESC" if descending else " ASC")
            + ", sales_owner_id ASC NULLS LAST"
        )
    statement = (
        FACT_CTES
        + f""", grouped AS (
 SELECT {grouping}, {AGGREGATES} FROM selected GROUP BY {grouping}
 ), totals AS (SELECT {AGGREGATES} FROM selected), page_rows AS (
 SELECT * FROM grouped ORDER BY {order} OFFSET :offset LIMIT :limit
 ) SELECT (SELECT row_to_json(t) FROM totals t) AS summary,
 (SELECT COUNT(*) FROM grouped) AS total_count,
 COALESCE((SELECT json_agg(p) FROM page_rows p),'[]'::json) AS rows
 """
    )
    result = (await db.execute(text(statement), params)).mappings().one()
    summary, coverage = project_metrics(dict(result["summary"]), filters.basis)
    rows = []
    for raw in result["rows"]:
        metrics, quality = project_metrics(raw, filters.basis)
        identity = {
            key: raw[key]
            for key in (SalesStaffRow.model_fields if not orders else SalesOrderRow.model_fields)
            if key in raw and key not in SalesMetrics.model_fields and key != "coverage"
        }
        rows.append({**metrics.model_dump(), **identity, "coverage": quality})
    cls = SalesOrderReport if orders else SalesReport
    return cls(
        basis=filters.basis,
        as_of_utc=now,
        currency=filters.currency,
        period=resolve_period(filters, now),
        summary=summary,
        coverage=coverage,
        rows=rows,
        page=1 if export else filters.page,
        limit=10000 if export else filters.limit,
        total_count=result["total_count"],
    )


async def read_options(
    db: AsyncSession, filters: SalesFilters, *, search: str = ""
) -> SalesOptions:
    now = datetime.now(timezone.utc)
    params = fact_parameters(filters, now)
    params.update(
        search=search.strip()[:80], offset=(filters.page - 1) * filters.limit, limit=filters.limit
    )
    result = (
        (
            await db.execute(
                text(
                    FACT_CTES
                    + """, staff_options AS (
      SELECT u.id,u.contact_name AS display_name,u.status AS account_status,
      (u.status='active' AND u.role IN ('admin','catalog_staff') AND u.auth_user_id IS NOT NULL) AS assignable
      FROM portal_users u WHERE
      (u.role IN ('admin','catalog_staff') OR EXISTS (SELECT 1 FROM orders o WHERE o.sales_owner_id=u.id)
       OR EXISTS (SELECT 1 FROM sales_targets t WHERE t.user_id=u.id))
      AND (:search='' OR strpos(lower(u.contact_name),lower(:search))>0)
    ), segments AS (
      SELECT segment_key AS key,MIN(segment_label) AS label FROM selected
      WHERE segment_key IS NOT NULL AND (:search='' OR strpos(lower(segment_label),lower(:search))>0)
      GROUP BY segment_key
    ) SELECT (SELECT count(*) FROM staff_options) AS staff_count,
    (SELECT count(*) FROM segments) AS segment_count,
    COALESCE((SELECT json_agg(s) FROM (SELECT * FROM staff_options ORDER BY display_name,id OFFSET :offset LIMIT :limit) s),'[]'::json) AS staff,
    COALESCE((SELECT json_agg(s) FROM (SELECT * FROM segments ORDER BY key OFFSET :offset LIMIT :limit) s),'[]'::json) AS segments
    """
                ),
                params,
            )
        )
        .mappings()
        .one()
    )
    return SalesOptions(
        staff=result["staff"],
        segments=result["segments"],
        page=filters.page,
        limit=filters.limit,
        staff_total_count=result["staff_count"],
        segment_total_count=result["segment_count"],
    )
