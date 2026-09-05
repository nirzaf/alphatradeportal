"""Buyer search and spending contracts exercised against PostgreSQL."""

from datetime import datetime, timezone
from decimal import Decimal

import pytest
from app.modules.orders.models import Order
from app.modules.reporting import buyer_spending
from app.platform.database.database import async_session

pytestmark = pytest.mark.integration

BUYER_HEADERS = {"Authorization": "Bearer buyer-token"}


@pytest.fixture(autouse=True)
def freeze_spending_clock(monkeypatch):
    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            # January in Sri Lanka, still December in UTC; also crosses a year.
            return datetime(2026, 12, 31, 19, tzinfo=timezone.utc).astimezone(tz)

    monkeypatch.setattr(buyer_spending, "datetime", FrozenDateTime)


def order(number, *, buyer_id=1, amount="1.25", status="approved", created_at=None):
    return Order(
        order_number=number,
        buyer_id=buyer_id,
        total_amount=Decimal(amount),
        status=status,
        item_count=1,
        created_at=created_at or datetime(2026, 12, 15, tzinfo=timezone.utc),
    )


async def seed_orders(*orders):
    async with async_session.begin() as db:
        db.add_all(orders)


async def test_spending_includes_orders_beyond_dashboard_limit_and_old_orders_are_searchable(
    api_client,
):
    await seed_orders(
        order("AT-Old-Needle", created_at=datetime(2026, 8, 2, tzinfo=timezone.utc)),
        *(order(f"AT-Recent-{index:03d}") for index in range(125)),
        order("AT-Other-Needle", buyer_id=3, amount="9999.00"),
    )
    response = await api_client.get("/api/v1/buyer/dashboard", headers=BUYER_HEADERS)
    assert response.status_code == 200, response.text
    payload = response.json()
    assert len(payload["orders"]) == 100
    assert "AT-Old-Needle" not in {row["id"] for row in payload["orders"]}
    summary = payload["spendingSummary"]
    assert summary["periodStart"] == "2026-08-01"
    assert summary["periodEnd"] == "2027-02-01"
    assert [row["month"] for row in summary["months"]] == [
        "2026-08-01",
        "2026-09-01",
        "2026-10-01",
        "2026-11-01",
        "2026-12-01",
        "2027-01-01",
    ]
    assert [Decimal(row["total"]) for row in summary["months"]] == [
        Decimal("1.25"),
        0,
        0,
        0,
        Decimal("156.25"),
        0,
    ]
    assert Decimal(summary["total"]) == Decimal("157.50")
    response = await api_client.get(
        "/api/v1/orders", params={"search": "  oLd-nEeDlE  "}, headers=BUYER_HEADERS
    )
    assert response.status_code == 200, response.text
    assert response.json()["totalCount"] == 1
    assert [row["id"] for row in response.json()["orders"]] == ["AT-Old-Needle"]
    assert response.json()["nextPage"] is None


@pytest.mark.parametrize("search", [None, "   ", "  mAtCh  "])
async def test_search_count_pagination_and_tied_timestamps_are_buyer_scoped(api_client, search):
    orders = [order(f"AT-Match-{index:03d}") for index in range(23)]
    await seed_orders(*orders, order("AT-Match-Other", buyer_id=3))
    expected = [row.order_number for row in sorted(orders, key=lambda row: row.id, reverse=True)]
    seen = []
    for page in range(1, 4):
        params = {"page": page}
        if search is not None:
            params["search"] = search
        response = await api_client.get("/api/v1/orders", params=params, headers=BUYER_HEADERS)
        assert response.status_code == 200, response.text
        payload = response.json()
        assert payload["totalCount"] == 23
        assert payload["nextPage"] == (page + 1 if page < 3 else None)
        seen.extend(row["id"] for row in payload["orders"])
    assert seen == expected
    response = await api_client.get(
        "/api/v1/orders", params={"page": 4, "search": search or ""}, headers=BUYER_HEADERS
    )
    assert response.json()["orders"] == []
    assert response.json()["totalCount"] == 23
    assert response.json()["nextPage"] is None


@pytest.mark.parametrize("literal", ["%", "_", "/", "\\", "%_/"])
async def test_search_treats_wildcards_and_escape_characters_literally(api_client, literal):
    await seed_orders(
        order(f"AT-{literal}-Target"),
        order("AT-Ordinary-Target"),
        order(f"OTHER-{literal}-Target", buyer_id=3),
    )
    response = await api_client.get(
        "/api/v1/orders", params={"search": f"  {literal}  "}, headers=BUYER_HEADERS
    )
    assert response.status_code == 200, response.text
    assert response.json()["totalCount"] == 1
    assert [row["id"] for row in response.json()["orders"]] == [f"AT-{literal}-Target"]
    response = await api_client.get(
        "/api/v1/orders", params={"search": "missing"}, headers=BUYER_HEADERS
    )
    assert response.json()["totalCount"] == 0
    assert response.json()["orders"] == []
    assert response.json()["nextPage"] is None


async def test_spending_uses_local_month_boundaries_and_only_qualifying_statuses(api_client):
    await seed_orders(
        order(
            "BEFORE-START",
            amount="999",
            created_at=datetime(2026, 7, 31, 18, 29, 59, tzinfo=timezone.utc),
        ),
        order(
            "AT-START", amount="1.01", created_at=datetime(2026, 7, 31, 18, 30, tzinfo=timezone.utc)
        ),
        order(
            "BEFORE-JAN",
            amount="2.02",
            status="processing",
            created_at=datetime(2026, 12, 31, 18, 29, 59, tzinfo=timezone.utc),
        ),
        order(
            "AT-JAN",
            amount="3.03",
            status="dispatched",
            created_at=datetime(2026, 12, 31, 18, 30, tzinfo=timezone.utc),
        ),
        order(
            "BEFORE-END",
            amount="4.04",
            status="delivered",
            created_at=datetime(2027, 1, 31, 18, 29, 59, tzinfo=timezone.utc),
        ),
        order(
            "AT-END", amount="999", created_at=datetime(2027, 1, 31, 18, 30, tzinfo=timezone.utc)
        ),
        *(
            order(f"EXCLUDED-{status}", amount="999", status=status)
            for status in ("submitted", "rejected", "cancelled")
        ),
        order("OTHER-BUYER", buyer_id=3, amount="999"),
    )
    response = await api_client.get("/api/v1/buyer/dashboard", headers=BUYER_HEADERS)
    assert response.status_code == 200, response.text
    summary = response.json()["spendingSummary"]
    assert [Decimal(row["total"]) for row in summary["months"]] == [
        Decimal("1.01"),
        0,
        0,
        0,
        Decimal("2.02"),
        Decimal("7.07"),
    ]
    assert Decimal(summary["total"]) == Decimal("10.10")


async def test_empty_dashboard_and_elevated_support_do_not_leak_buyer_spending(api_client):
    await seed_orders(order("OTHER-BUYER", buyer_id=3, amount="999"))
    for token in ("buyer-token", "super-token"):
        response = await api_client.get(
            "/api/v1/buyer/dashboard", headers={"Authorization": f"Bearer {token}"}
        )
        assert response.status_code == 200, response.text
        payload = response.json()
        assert payload["orders"] == []
        assert payload["stats"] is None
        summary = payload["spendingSummary"]
        assert len(summary["months"]) == 6
        assert all(Decimal(row["total"]) == 0 for row in summary["months"])
        assert Decimal(summary["total"]) == 0
    response = await api_client.get(
        "/api/v1/orders", headers={"Authorization": "Bearer super-token"}
    )
    assert response.status_code == 403


@pytest.mark.parametrize("token", ["admin-token", "suspended-token", "disabled-token"])
async def test_dashboard_and_order_search_preserve_access_restrictions(api_client, token):
    for path in ("/api/v1/buyer/dashboard", "/api/v1/orders?search=AT"):
        response = await api_client.get(path, headers={"Authorization": f"Bearer {token}"})
        assert response.status_code == 403
