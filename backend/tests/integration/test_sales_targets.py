"""Real PostgreSQL target idempotency, concurrency, audit and progress."""

import asyncio
from datetime import datetime, timezone
from uuid import uuid4

import pytest
from app.modules.reporting.sales_schemas import SalesFilters
from app.modules.reporting.sales_service import read_sales
from app.platform.database.database import async_session, engine
from sqlalchemy import text

from .test_sales_reporting import ADMIN, sales_clock, sales_fixture  # noqa: F401

pytestmark = pytest.mark.integration
BASE = "/api/v1/admin/reporting/sales-targets"


async def grant_target_manager():
    async with engine.begin() as db:
        actor = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        await db.execute(
            text("""INSERT INTO user_permission_overrides(user_id,permission_code,effect,reason,changed_by)
            VALUES (:id,'sales.targets.manage','allow','Synthetic target manager test grant.',:id),
                   (:id,'reports.export','allow','Synthetic export test grant.',:id)"""),
            {"id": actor},
        )
    return actor


def target_body(owner, **changes):
    return (
        dict(
            user_id=owner,
            period_kind="monthly",
            period_start="2026-10-01",
            currency="LKR",
            value_target="250.00",
            quantity_target_pieces=20,
            reason="October sales target agreed with team.",
            operation_id=str(uuid4()),
        )
        | changes
    )


async def test_target_http_fixture_create_replay_patch_and_history(api_client):
    owner, _ = await sales_fixture()
    await grant_target_manager()
    body = target_body(owner)
    created = await api_client.post(BASE, headers=ADMIN, json=body)
    assert created.status_code == 200, created.text
    result = created.json()
    assert result["value"]["percent"] == "80.00"
    assert result["quantity"]["percent"] == "70.00"
    target_id = result["target_id"]
    replay = await api_client.post(BASE, headers=ADMIN, json=body)
    assert replay.status_code == 200 and replay.json()["replayed"]
    assert replay.json()["target_id"] == target_id
    conflict = await api_client.post(BASE, headers=ADMIN, json=body | {"value_target": "300.00"})
    assert conflict.status_code == 409 and "OPERATION_CONFLICT" in conflict.text
    patch = dict(
        expected_version=1,
        target_status="cancelled",
        reason="Cancel target after agreement with team.",
    )
    cancelled = await api_client.patch(f"{BASE}/{target_id}", headers=ADMIN, json=patch)
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["progress_status"] == "cancelled"
    stale = await api_client.patch(f"{BASE}/{target_id}", headers=ADMIN, json=patch)
    assert stale.status_code == 409
    detail = await api_client.get(f"{BASE}/{target_id}", headers=ADMIN)
    assert detail.status_code == 200, detail.text
    assert len(detail.json()["amendments"]) == 2
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT COUNT(*) FROM audit_events WHERE event_type='sales_target_created'")
            )
            == 1
        )
    export = await api_client.get("/api/v1/admin/reporting/sales/export?limit=1", headers=ADMIN)
    assert export.status_code == 200, export.text
    assert export.headers["cache-control"] == "private, no-store"
    assert export.headers["x-report-row-count"] == "2"
    assert "230.00" not in export.text  # organization total is not duplicated as a staff row
    assert "200.00" in export.text and "30.00" in export.text


async def test_target_concurrent_creation_and_update(api_client):
    owner = await grant_target_manager()
    bodies = [target_body(owner), target_body(owner)]
    responses = await asyncio.gather(
        *(api_client.post(BASE, headers=ADMIN, json=body) for body in bodies)
    )
    assert sorted(response.status_code for response in responses) == [200, 409], [
        r.text for r in responses
    ]
    winner = next(response.json() for response in responses if response.status_code == 200)
    path = f"{BASE}/{winner['target_id']}"
    patches = [
        dict(expected_version=1, value_target=value, reason="An agreed concurrent goal amendment.")
        for value in ["300.00", "400.00"]
    ]
    edits = await asyncio.gather(
        *(api_client.patch(path, headers=ADMIN, json=body) for body in patches)
    )
    assert sorted(response.status_code for response in edits) == [200, 409], [r.text for r in edits]
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT COUNT(*) FROM sales_targets")) == 1
        assert (
            await db.scalar(
                text("SELECT COUNT(*) FROM audit_events WHERE event_type='sales_target_updated'")
            )
            == 1
        )


async def test_target_audit_failure_rolls_back(api_client, monkeypatch):
    owner = await grant_target_manager()

    async def fail(*args, **kwargs):
        raise RuntimeError("synthetic audit failure")

    monkeypatch.setattr("app.modules.reporting.target_service.record_event", fail)
    response = await api_client.post(BASE, headers=ADMIN, json=target_body(owner))
    assert response.status_code == 500
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT COUNT(*) FROM sales_targets")) == 0


async def test_target_undated_other_staff_does_not_poison_complete_owner(api_client):
    owner, orders = await sales_fixture()
    await grant_target_manager()
    async with engine.begin() as db:
        await db.execute(
            text("DELETE FROM order_status_history WHERE order_id=:id"), {"id": orders[2][0]}
        )
    response = await api_client.post(BASE, headers=ADMIN, json=target_body(owner))
    assert response.status_code == 200, response.text
    assert response.json()["value"]["complete"] is True
    assert response.json()["value"]["achieved"] == "200.00"
    async with async_session() as db:
        report = await read_sales(
            db, SalesFilters(), now=datetime(2026, 10, 29, 12, tzinfo=timezone.utc)
        )
        assert not report.coverage.value_complete


async def test_unrepresentable_target_horizon_returns_422(api_client):
    owner = await grant_target_manager()
    response = await api_client.post(
        BASE, headers=ADMIN, json=target_body(owner, period_start="9999-12-01")
    )
    assert response.status_code == 422, response.text
    assert "REPORT_PERIOD_TOO_LARGE" in response.text
    response = await api_client.get(BASE + "?period_start=9999-12-01", headers=ADMIN)
    assert response.status_code == 422, response.text
    assert "REPORT_PERIOD_INVALID" in response.text
    response = await api_client.get(
        "/api/v1/admin/reporting/sales?date_from=9999-12-31&date_to=9999-12-31", headers=ADMIN
    )
    assert response.status_code == 422, response.text


async def test_future_target_excludes_future_dated_delivery_without_false_undated_warning(
    api_client,
):
    owner, orders = await sales_fixture()
    await grant_target_manager()
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE order_status_history SET created_at='2026-11-15T00:00:00Z' WHERE order_id IN (:first,:second)"
            ),
            {"first": orders[0][0], "second": orders[1][0]},
        )
    response = await api_client.post(
        BASE, headers=ADMIN, json=target_body(owner, period_start="2026-11-01")
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["progress_status"] == "upcoming"
    assert payload["value"]["achieved"] == "0.00"
    assert payload["quantity"]["achieved"] == "0"
    assert payload["coverage"]["undated_delivered_order_count"] == 0
