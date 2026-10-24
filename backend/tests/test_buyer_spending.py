import time
from datetime import datetime, timezone
from decimal import Decimal

import pytest
from app.modules.reporting.buyer_spending import get_buyer_spending_summary

from .conftest import FakeResult, FakeRow, FakeSession, make_user


@pytest.mark.parametrize(
    ("now", "period_start", "period_end"),
    [
        (datetime(2026, 12, 31, 18, 29, tzinfo=timezone.utc), "2026-07-01", "2027-01-01"),
        (datetime(2026, 12, 31, 18, 30, tzinfo=timezone.utc), "2026-08-01", "2027-02-01"),
        (datetime(2024, 2, 29, 18, 30, tzinfo=timezone.utc), "2023-10-01", "2024-04-01"),
    ],
)
async def test_spending_period_uses_sri_lankan_calendar(now, period_start, period_end):
    db = FakeSession([FakeResult(rows=[])])
    summary = await get_buyer_spending_summary(db, 42, now=now)
    assert summary.periodStart == period_start
    assert summary.periodEnd == period_end
    assert len(summary.months) == 6
    assert summary.months[0].month == period_start
    assert all(month.total == Decimal("0") for month in summary.months)
    assert summary.total == Decimal("0")


@pytest.mark.parametrize("role", ["buyer", "super_admin"])
def test_dashboard_response_includes_aggregate_after_recent_orders(client, monkeypatch, role):
    async def verify(_token):
        now = int(time.time())
        return {
            "sub": "auth-1",
            "session_id": "super-admin-session",
            "super_admin_elevated": role == "super_admin",
            "super_admin_elevated_at": now,
            "super_admin_elevated_until": now + 3600,
        }

    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", verify)
    client.sessions.append(
        FakeSession(
            [
                FakeResult(value=make_user(role=role)),
                *([FakeResult("super-admin-session")] if role == "super_admin" else []),
                FakeResult(rows=[]),  # categories
                FakeResult(value=0),  # unread notifications
                FakeResult(rows=[]),  # recent orders
                FakeResult(rows=[]),  # separate spending aggregate
            ]
        )
    )
    response = client.get("/api/v1/buyer/dashboard", headers={"Authorization": "Bearer test-token"})
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["orders"] == []
    assert payload["stats"] is None
    summary = payload["spendingSummary"]
    assert set(summary) == {"periodStart", "periodEnd", "months", "total"}
    assert len(summary["months"]) == 6
    assert Decimal(summary["total"]) == 0


async def test_spending_preserves_decimal_totals_and_fills_empty_months():
    db = FakeSession(
        [
            FakeResult(
                rows=[
                    FakeRow(month=datetime(2026, 8, 1), total=Decimal("0.10")),
                    FakeRow(month=datetime(2026, 12, 1), total=Decimal("0.20")),
                ]
            )
        ]
    )
    summary = await get_buyer_spending_summary(db, 1, now=datetime(2027, 1, 1, tzinfo=timezone.utc))
    assert summary.total == Decimal("0.30")
    assert [month.total for month in summary.months] == [
        Decimal("0.10"),
        0,
        0,
        0,
        Decimal("0.20"),
        0,
    ]
