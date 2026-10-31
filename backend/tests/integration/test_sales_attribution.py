"""PostgreSQL boundaries, submission snapshots, and attribution serialization."""

import asyncio
from datetime import datetime
from types import SimpleNamespace

import pytest
from app.modules.buyers.sales_assignment import SalesOwnerUpdate, change_buyer_sales_owner
from app.modules.orders.lifecycle import transition_order_lifecycle
from app.modules.orders.sales_attribution import change_order_sales_attribution
from app.modules.orders.sales_schemas import SalesAttributionUpdate
from app.platform.database.database import async_session, engine
from fastapi import HTTPException
from sqlalchemy import text

pytestmark = pytest.mark.integration
ADMIN = {"Authorization": "Bearer admin-token"}
BUYER = {"Authorization": "Bearer buyer-token"}


async def setup_sales():
    async with engine.begin() as db:
        ids = dict(
            (
                await db.execute(
                    text(
                        "SELECT role,id FROM portal_users WHERE auth_user_id IN ('integration-buyer','integration-admin')"
                    )
                )
            ).all()
        )
        for permission in ("sales.attribution.manage", "sales.adjustments.manage"):
            await db.execute(
                text(
                    "INSERT INTO user_permission_overrides(user_id,permission_code,effect,reason,changed_by) VALUES (:id,:p,'allow','Explicit test assignment',:id)"
                ),
                {"id": ids["admin"], "p": permission},
            )
        await db.execute(
            text(
                "UPDATE portal_users SET sales_owner_id=:owner,business_type='  Retail  ' WHERE id=:buyer"
            ),
            {"owner": ids["admin"], "buyer": ids["buyer"]},
        )
        return ids


def identity(db):
    db.info["request_identity"] = {"mfa": True, "session_id": "integration-admin-session"}


async def test_order_end_date_includes_full_utc_day_excludes_next_midnight(api_client):
    ids = await setup_sales()
    async with engine.begin() as db:
        for index, instant in enumerate(
            [
                "2026-10-29T00:00:00Z",
                "2026-10-29T12:30:00Z",
                "2026-10-29T23:59:59.999999Z",
                "2026-10-30T00:00:00Z",
            ]
        ):
            await db.execute(
                text(
                    "INSERT INTO orders(order_number,buyer_id,total_amount,status,item_count,created_at) VALUES (:n,:buyer,10,'submitted',0,:at)"
                ),
                {
                    "n": f"AT-DATE-{index}",
                    "buyer": ids["buyer"],
                    "at": datetime.fromisoformat(instant),
                },
            )
    response = await api_client.get(
        "/api/v1/admin/orders?date_from=2026-10-29&date_to=2026-10-29", headers=ADMIN
    )
    assert response.status_code == 200, response.text
    assert {row["order_number"] for row in response.json()["orders"]} == {
        "AT-DATE-0",
        "AT-DATE-1",
        "AT-DATE-2",
    }
    invalid = await api_client.get(
        "/api/v1/admin/orders?date_from=2026-10-30&date_to=2026-10-29", headers=ADMIN
    )
    assert invalid.status_code == 422


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_submission_replay_retains_owner_segment_without_buyer_leak(api_client):
    ids = await setup_sales()
    async with engine.connect() as db:
        product_id = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
    payload = {"items": [{"product_id": product_id, "quantity": 1}]}
    headers = {**BUYER, "Idempotency-Key": "sales-replay"}
    first = await api_client.post("/api/v1/orders", json=payload, headers=headers)
    assert first.status_code == 200, first.text
    assert "sales_owner" not in first.text
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE portal_users SET sales_owner_id=NULL,business_type='Wholesale' WHERE id=:id"
            ),
            {"id": ids["buyer"]},
        )
    replay = await api_client.post("/api/v1/orders", json=payload, headers=headers)
    assert replay.json() == first.json()
    async with engine.connect() as db:
        row = (
            await db.execute(
                text(
                    "SELECT sales_owner_id,sales_attribution_source,business_type_snapshot,business_type_key FROM orders"
                )
            )
        ).one()
        assert tuple(row) == (ids["admin"], "buyer_default", "Retail", "retail")
        assert await db.scalar(text("SELECT count(*) FROM orders")) == 1


async def test_assignment_race_has_one_version_winner_and_atomic_audit():
    ids = await setup_sales()

    async def assign():
        async with async_session() as db:
            identity(db)
            try:
                await change_buyer_sales_owner(
                    db,
                    ids["buyer"],
                    SalesOwnerUpdate(
                        sales_owner_id=None,
                        expected_version=1,
                        reason="Clear default owner for new orders",
                    ),
                    SimpleNamespace(id=ids["admin"]),
                )
                await db.commit()
                return 200
            except HTTPException as exc:
                await db.rollback()
                return exc.status_code

    assert sorted(await asyncio.gather(assign(), assign())) == [200, 409]
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='buyer_sales_owner_changed'"
                )
            )
            == 1
        )
        assert (
            await db.scalar(
                text("SELECT sales_assignment_version FROM portal_users WHERE id=:id"),
                {"id": ids["buyer"]},
            )
            == 2
        )


async def test_delivery_lock_freezes_competing_attribution_correction():
    ids = await setup_sales()
    async with engine.begin() as db:
        order_id = await db.scalar(
            text(
                "INSERT INTO orders(order_number,buyer_id,total_amount,status,item_count,sales_owner_id,sales_attribution_source) VALUES ('AT-RACE',:buyer,0,'dispatched',0,:owner,'buyer_default') RETURNING id"
            ),
            {"buyer": ids["buyer"], "owner": ids["admin"]},
        )
    async with async_session() as delivery:
        await transition_order_lifecycle(
            delivery,
            order_id=order_id,
            to_status="delivered",
            actor_id=ids["admin"],
            actor_role="admin",
        )

        async def correct():
            async with async_session() as db:
                identity(db)
                try:
                    await change_order_sales_attribution(
                        db,
                        order_id,
                        SalesAttributionUpdate(
                            sales_owner_id=None,
                            expected_version=1,
                            reason="Clear mistaken attribution before delivery",
                        ),
                        SimpleNamespace(id=ids["admin"]),
                    )
                    await db.commit()
                    return "unexpected success"
                except HTTPException as exc:
                    await db.rollback()
                    return exc.detail

        task = asyncio.create_task(correct())
        with pytest.raises(TimeoutError):
            await asyncio.wait_for(asyncio.shield(task), 0.1)
        await delivery.commit()
        assert await asyncio.wait_for(task, 5) == "SALES_ATTRIBUTION_LOCKED"
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT sales_owner_id FROM orders WHERE id=:id"), {"id": order_id}
            )
            == ids["admin"]
        )


async def test_http_attribution_assignment_and_terminal_freeze(api_client):
    ids = await setup_sales()
    path = f"/api/v1/admin/buyers/{ids['buyer']}/sales-owner"
    read = await api_client.get(path, headers=ADMIN)
    assert read.status_code == 200, read.text
    assert read.json() == {"sales_owner_id": ids["admin"], "sales_assignment_version": 1}
    changed = await api_client.put(
        path,
        headers=ADMIN,
        json={
            "sales_owner_id": None,
            "expected_version": 1,
            "reason": "Clear ownership for future orders",
        },
    )
    assert changed.status_code == 200, changed.text
    stale = await api_client.put(
        path,
        headers=ADMIN,
        json={
            "sales_owner_id": None,
            "expected_version": 1,
            "reason": "Clear ownership for future orders",
        },
    )
    assert stale.status_code == 409
    assert stale.json()["detail"] == "SALES_ATTRIBUTION_VERSION_CONFLICT"
    invalid_recipient = await api_client.put(
        path,
        headers=ADMIN,
        json={
            "sales_owner_id": ids["buyer"],
            "expected_version": 2,
            "reason": "Assign buyer as an invalid owner",
        },
    )
    assert invalid_recipient.status_code == 422
    assert invalid_recipient.json()["detail"] == "SALES_RECIPIENT_INELIGIBLE"
    async with engine.begin() as db:
        order_id = await db.scalar(
            text(
                "INSERT INTO orders(order_number,buyer_id,total_amount,status,item_count) VALUES ('AT-HTTP',:buyer,0,'submitted',0) RETURNING id"
            ),
            {"buyer": ids["buyer"]},
        )
    path = f"/api/v1/admin/orders/{order_id}/sales-attribution"
    response = await api_client.put(
        path,
        headers=ADMIN,
        json={
            "sales_owner_id": ids["admin"],
            "expected_version": 1,
            "reason": "Assign order to the correct owner",
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["sales_attribution_source"] == "manual"
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE orders SET status='delivered' WHERE id=:id"), {"id": order_id}
        )
    frozen = await api_client.put(
        path,
        headers=ADMIN,
        json={
            "sales_owner_id": None,
            "expected_version": 2,
            "reason": "Clear after delivery should fail",
        },
    )
    assert frozen.status_code == 409
    assert frozen.json()["detail"] == "SALES_ATTRIBUTION_LOCKED"


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_assignment_commits_one_coherent_snapshot_before_waiting_checkout(api_client):
    ids = await setup_sales()
    async with async_session() as assignment:
        identity(assignment)
        await change_buyer_sales_owner(
            assignment,
            ids["buyer"],
            SalesOwnerUpdate(
                sales_owner_id=None,
                expected_version=1,
                reason="Change future default before checkout",
            ),
            SimpleNamespace(id=ids["admin"]),
        )
        await assignment.execute(
            text("UPDATE portal_users SET business_type='Wholesale' WHERE id=:id"),
            {"id": ids["buyer"]},
        )
        product_id = await assignment.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
        task = asyncio.create_task(
            api_client.post(
                "/api/v1/orders",
                headers=BUYER,
                json={"items": [{"product_id": product_id, "quantity": 1}]},
            )
        )
        with pytest.raises(TimeoutError):
            await asyncio.wait_for(asyncio.shield(task), 0.1)
        await assignment.commit()
        response = await asyncio.wait_for(task, 5)
        assert response.status_code == 200, response.text
    async with engine.connect() as db:
        row = (
            await db.execute(
                text("SELECT sales_owner_id,business_type_snapshot,business_type_key FROM orders")
            )
        ).one()
        assert tuple(row) == (None, "Wholesale", "wholesale")
