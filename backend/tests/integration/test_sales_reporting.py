"""Isolated PostgreSQL verification of reduced facts and real HTTP policy gates."""

from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from app.modules.reporting.sales_schemas import SalesFilters
from app.modules.reporting.sales_service import read_sales
from app.platform.database.database import async_session, engine
from sqlalchemy import text

pytestmark = pytest.mark.integration
NOW = datetime(2026, 10, 29, 12, tzinfo=timezone.utc)
ADMIN = {"Authorization": "Bearer admin-token"}


@pytest.fixture(autouse=True)
def sales_clock(monkeypatch):
    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return NOW.astimezone(tz) if tz else NOW.replace(tzinfo=None)

    monkeypatch.setattr("app.modules.reporting.sales_service.datetime", FrozenDateTime)
    monkeypatch.setattr("app.modules.reporting.target_service.datetime", FrozenDateTime)


async def sales_fixture(*, unknown=False):
    async with engine.begin() as db:
        owner = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        buyer = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
        product = await db.scalar(text("SELECT id FROM products LIMIT 1"))
        orders = []
        for number, price, pieces, quantity, fulfilled in [
            ("A1", "100", 12, 3, 2),
            ("A2", "50", 1, 2, 2),
            ("U1", "30", 1, 1, 1),
        ]:
            order = await db.scalar(
                text("""INSERT INTO orders(order_number,buyer_id,total_amount,status,item_count,currency,
                sales_owner_id,sales_attribution_source,business_type_snapshot,business_type_key,created_at)
                VALUES (:number,:buyer,:total,'delivered',1,'LKR',:owner,:source,'Retail','retail','2026-10-01T00:00:00Z') RETURNING id"""),
                {
                    "number": number,
                    "buyer": buyer,
                    "total": Decimal(price) * quantity,
                    "owner": None if number == "U1" else owner,
                    "source": "legacy_unknown" if number == "U1" else "manual",
                },
            )
            line = await db.scalar(
                text("""INSERT INTO order_items(order_id,product_id,quantity,unit_price,price_unit,pieces_per_unit,fulfilled_quantity,fulfilled_quantity_explicit)
                VALUES (:order,:product,:quantity,:price,:unit,:pieces,:fulfilled,:explicit) RETURNING id"""),
                {
                    "order": order,
                    "product": product,
                    "quantity": quantity,
                    "price": Decimal(price),
                    "unit": "12pc" if pieces == 12 else "each",
                    "pieces": pieces,
                    "fulfilled": 0 if unknown and number == "A2" else fulfilled,
                    "explicit": not (unknown and number == "A2"),
                },
            )
            await db.execute(
                text(
                    "INSERT INTO order_status_history(order_id,to_status,created_at) VALUES (:id,'delivered','2026-10-10T00:00:00Z'),(:id,'delivered','2026-10-11T00:00:00Z')"
                ),
                {"id": order},
            )
            orders.append((order, line))
        await db.execute(
            text("""INSERT INTO sales_performance_adjustments(order_id,order_item_id,kind,selling_units_reduction,value_reduction,currency,reason_code,reason,operation_id,request_hash,actor_id,created_at)
            VALUES (:order,:line,'return',1,100,'LKR','return_confirmed','A confirmed return for reporting only.',:operation,:hash,:owner,'2026-10-20T00:00:00Z')"""),
            {
                "order": orders[0][0],
                "line": orders[0][1],
                "operation": str(uuid4()),
                "hash": "a" * 64,
                "owner": owner,
            },
        )
    return owner, orders


async def test_delivered_facts_no_fanout_reconcile_and_export_projection():
    owner, orders = await sales_fixture()
    async with async_session() as db:
        report = await read_sales(db, SalesFilters(), now=NOW)
        assert report.summary.delivered_order_count == 3
        assert report.summary.delivered_value == "330.00"
        assert report.summary.net_sales_value == "230.00"
        assert report.summary.net_base_pieces == "15"
        assert report.coverage.duplicate_delivery_history_order_count == 3
        assert sum(Decimal(row.net_sales_value) for row in report.rows) == Decimal("230")
        attributed = await read_sales(db, SalesFilters(sales_owner_id=owner), now=NOW)
        assert attributed.summary.net_sales_value == "200.00"
        assert attributed.summary.net_base_pieces == "14"
        paged = await read_sales(db, SalesFilters(limit=1), now=NOW)
        assert len(paged.rows) == 1 and paged.total_count == 2
        assert paged.summary == report.summary
        details = await read_sales(db, SalesFilters(), orders=True, now=NOW)
        assert len(details.rows) == 3
        assert all(row.buyer_id is None and row.business_name is None for row in details.rows)
        activity = await read_sales(db, SalesFilters(basis="order_activity"), now=NOW)
        assert activity.summary.ordered_value == "430.00"
        assert activity.summary.commercial_order_value == "430.00"
        assert activity.summary.net_sales_value is None


async def test_unknown_fulfillment_and_undated_are_not_zero_sales():
    owner, orders = await sales_fixture(unknown=True)
    async with engine.begin() as db:
        await db.execute(
            text("DELETE FROM order_status_history WHERE order_id=:id"), {"id": orders[2][0]}
        )
    async with async_session() as db:
        report = await read_sales(db, SalesFilters(), now=NOW)
        assert report.summary.delivered_order_count == 2
        assert report.summary.net_sales_value is None
        assert report.summary.known_net_sales_value == "100.00"
        assert report.coverage.unknown_fulfillment_line_count == 1
        assert report.coverage.undated_delivered_order_count == 1
        assert not report.coverage.quantity_complete


async def test_report_http_real_policy_and_projection_denials(api_client):
    await sales_fixture()
    async with engine.begin() as db:
        role = await db.scalar(
            text(
                "INSERT INTO access_roles(key,name,normalized_name,base_role,is_system) VALUES ('reports_only','Reports only','reports only','admin',false) RETURNING id"
            )
        )
        await db.execute(
            text(
                "INSERT INTO access_role_permissions(access_role_id,permission_code) VALUES (:id,'reports.read')"
            ),
            {"id": role},
        )
        await db.execute(
            text(
                "UPDATE portal_users SET access_role_id=:id WHERE auth_user_id='integration-admin'"
            ),
            {"id": role},
        )
    summary = await api_client.get("/api/v1/admin/reporting/sales", headers=ADMIN)
    assert summary.status_code == 200, summary.text
    assert summary.json()["summary"]["net_sales_value"] == "230.00"
    details = await api_client.get("/api/v1/admin/reporting/sales/orders", headers=ADMIN)
    assert details.status_code == 403
    export = await api_client.get("/api/v1/admin/reporting/sales/export", headers=ADMIN)
    assert export.status_code == 403
    options = await api_client.get(
        "/api/v1/admin/reporting/sales/options?search=Admin", headers=ADMIN
    )
    assert options.status_code == 200, options.text
    assert set(options.json()["staff"][0]) == {"id", "display_name", "account_status", "assignable"}
    denied = await api_client.get(
        "/api/v1/admin/reporting/sales", headers={"Authorization": "Bearer buyer-token"}
    )
    assert denied.status_code == 403
    for query in [
        "unassigned_only=1",
        "sales_owner_id=true",
        "date_from=2026-10-01",
        "status=cancelled",
    ]:
        response = await api_client.get("/api/v1/admin/reporting/sales?" + query, headers=ADMIN)
        assert response.status_code == 422, response.text


async def test_unknown_detail_preserves_null_metrics_without_buyer_projection(api_client):
    await sales_fixture(unknown=True)
    response = await api_client.get("/api/v1/admin/reporting/sales/orders", headers=ADMIN)
    assert response.status_code == 200, response.text
    unknown = next(row for row in response.json()["rows"] if row["order_number"] == "A2")
    assert "net_sales_value" in unknown and unknown["net_sales_value"] is None
    assert "net_base_pieces" in unknown and unknown["net_base_pieces"] is None
    assert unknown["known_net_sales_value"] == "0.00"
    assert "buyer_id" not in unknown and "business_name" not in unknown
