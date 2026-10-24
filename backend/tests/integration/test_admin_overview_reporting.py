from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest
from app.modules.reporting import portal_router
from app.platform.database.database import engine
from sqlalchemy import text

ADMIN_HEADERS = {"Authorization": "Bearer admin-token"}


@pytest.mark.integration
@pytest.mark.asyncio
async def test_admin_portal_stats_use_global_commercial_and_inventory_semantics(api_client):
    async with engine.begin() as connection:
        buyer_id = (
            await connection.execute(
                text("SELECT id FROM portal_users WHERE auth_user_id = 'integration-buyer'")
            )
        ).scalar_one()
        statuses = [
            ("submitted", Decimal("10.00")),
            ("approved", Decimal("20.00")),
            ("processing", Decimal("30.00")),
            ("dispatched", Decimal("40.00")),
            ("delivered", Decimal("50.00")),
            ("rejected", Decimal("60.00")),
            ("cancelled", Decimal("70.00")),
        ]
        await connection.execute(
            text(
                "INSERT INTO orders (order_number,buyer_id,total_amount,status,item_count) "
                "VALUES (:order_number,:buyer_id,:total_amount,:status,0)"
            ),
            [
                {
                    "order_number": f"AT-OVERVIEW-{index}",
                    "buyer_id": buyer_id,
                    "total_amount": amount,
                    "status": status,
                }
                for index, (status, amount) in enumerate(statuses)
            ],
        )
        await connection.execute(text("UPDATE products SET reserved_stock = stock"))

    enabled = await api_client.get("/api/v1/portal", headers=ADMIN_HEADERS)
    assert enabled.status_code == 200
    enabled_stats = enabled.json()["stats"]
    assert enabled_stats["totalOrders"] == 7
    assert enabled_stats["submittedOrders"] == 1
    assert Decimal(enabled_stats["grossOrderValue"]) == Decimal("150.00")
    assert enabled_stats["inventoryEnabled"] is True
    assert enabled_stats["inStockProducts"] == 0

    async with engine.begin() as connection:
        await connection.execute(
            text("UPDATE system_settings SET value = 'false'::jsonb WHERE key = 'enable_inventory'")
        )

    disabled = await api_client.get("/api/v1/portal", headers=ADMIN_HEADERS)
    assert disabled.status_code == 200
    disabled_stats = disabled.json()["stats"]
    assert disabled_stats["inventoryEnabled"] is False
    # The compatibility count remains in the response; the Admin UI must not
    # present it as enforced buyer availability when inventory is disabled.
    assert disabled_stats["inStockProducts"] == 1


@pytest.mark.integration
@pytest.mark.asyncio
async def test_admin_buyer_activity_uses_utc_windows_distinct_buyers_and_actual_last_active(
    api_client, monkeypatch
):
    as_of = datetime(2026, 10, 20, 12, 0, tzinfo=timezone.utc)

    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return as_of.astimezone(tz) if tz else as_of.replace(tzinfo=None)

    monkeypatch.setattr(portal_router, "datetime", FrozenDateTime)

    async with engine.begin() as connection:
        buyer_ids = (
            await connection.execute(
                text(
                    "SELECT auth_user_id, id FROM portal_users "
                    "WHERE auth_user_id IN ('integration-buyer', 'integration-suspended', 'integration-admin')"
                )
            )
        ).all()
        ids = {row.auth_user_id: row.id for row in buyer_ids}
        first_buyer_id = ids["integration-buyer"]
        second_buyer_id = ids["integration-suspended"]
        admin_id = ids["integration-admin"]
        baseline_order_count = (
            await connection.execute(
                text(
                    "SELECT COUNT(*) FROM orders WHERE buyer_id = :buyer_id AND created_at < :as_of"
                ),
                {"buyer_id": first_buyer_id, "as_of": as_of},
            )
        ).scalar_one()
        await connection.execute(
            text("UPDATE portal_users SET last_active_at = :last_active WHERE id = :buyer_id"),
            {"last_active": as_of - timedelta(hours=2), "buyer_id": second_buyer_id},
        )

        orders = [
            ("buyer-seven-day-boundary", first_buyer_id, "cancelled", as_of - timedelta(days=7)),
            ("buyer-thirty-day-boundary", first_buyer_id, "rejected", as_of - timedelta(days=30)),
            ("buyer-ninety-day-boundary", first_buyer_id, "delivered", as_of - timedelta(days=90)),
            ("buyer-at-as-of", first_buyer_id, "submitted", as_of),
            ("buyer-after-as-of", first_buyer_id, "submitted", as_of + timedelta(seconds=1)),
            (
                "buyer-before-ninety-day-window",
                first_buyer_id,
                "approved",
                as_of - timedelta(days=90, seconds=1),
            ),
            ("suspended-buyer-eight-days", second_buyer_id, "cancelled", as_of - timedelta(days=8)),
            ("admin-is-not-a-buyer", admin_id, "submitted", as_of - timedelta(days=1)),
        ]
        await connection.execute(
            text(
                "INSERT INTO orders (order_number,buyer_id,total_amount,status,item_count,created_at) "
                "VALUES (:order_number,:buyer_id,100,:status,0,:created_at)"
            ),
            [
                {
                    "order_number": f"AT-ACTIVITY-{index}",
                    "buyer_id": buyer_id,
                    "status": status,
                    "created_at": created_at,
                }
                for index, (_, buyer_id, status, created_at) in enumerate(orders)
            ],
        )

    response = await api_client.get(
        "/api/v1/admin/reporting/retention?limit=100", headers=ADMIN_HEADERS
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["retention"] == []
    assert payload["activitySummary"] == {
        "asOfUtc": as_of.isoformat().replace("+00:00", "Z"),
        "buyersOrdered7": 1,
        "buyersOrdered30": 2,
        "buyersOrdered90": 2,
    }

    first_buyer = next(row for row in payload["users"] if row["id"] == first_buyer_id)
    assert first_buyer["orders"] == baseline_order_count + 4
    assert first_buyer["orders7"] == 1
    assert first_buyer["orders30"] == 2
    assert first_buyer["orders90"] == 3
    assert first_buyer["lastOrderAt"] == (as_of - timedelta(days=7)).isoformat().replace(
        "+00:00", "Z"
    )
    assert first_buyer["lastActive"] is None
    assert first_buyer["lastActiveAt"] is None

    second_buyer = next(row for row in payload["users"] if row["id"] == second_buyer_id)
    assert second_buyer["lastActiveAt"] == (as_of - timedelta(hours=2)).isoformat().replace(
        "+00:00", "Z"
    )


@pytest.mark.integration
@pytest.mark.asyncio
async def test_admin_token_stops_working_once_its_session_is_revoked(api_client):
    path = "/api/v1/admin/reporting/retention?limit=100"
    assert (await api_client.get(path, headers=ADMIN_HEADERS)).status_code == 200

    # Sign-out and Admin session revocation delete the row; the JWT itself stays
    # signed and unexpired for up to ten minutes.
    async with engine.begin() as connection:
        await connection.execute(
            text("DELETE FROM auth_sessions WHERE id = 'integration-admin-session'")
        )

    revoked = await api_client.get(path, headers=ADMIN_HEADERS)
    assert revoked.status_code == 401
    assert revoked.json()["detail"] == "STAFF_SESSION_REVOKED"


@pytest.mark.integration
@pytest.mark.asyncio
async def test_super_admin_token_stops_working_once_its_session_is_signed_out(api_client):
    path = "/api/v1/super-admin/users?page=1&limit=10"
    headers = {"Authorization": "Bearer super-token"}
    assert (await api_client.get(path, headers=headers)).status_code == 200

    # Sign-out deletes the elevated session; the JWT stays signed and unexpired.
    async with engine.begin() as connection:
        await connection.execute(
            text("DELETE FROM auth_sessions WHERE id = 'integration-super-session'")
        )

    revoked = await api_client.get(path, headers=headers)
    assert revoked.status_code == 401
    assert revoked.json()["detail"] == "STAFF_SESSION_REVOKED"
