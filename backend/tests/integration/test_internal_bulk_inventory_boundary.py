"""Reviewed batch commits must remain within catalog and inventory ownership."""

import asyncio
from uuid import uuid4

import pytest
from app.platform.database.database import engine
from sqlalchemy import text

from . import test_internal_inventory_adjustments as adjustments
from . import test_internal_inventory_order_races as inventory_fixtures
from .test_access_control import assign_role
from .test_internal_catalog_bulk_edit import AUTH, REASON, URL, catalog_body, selection

buyer_headers = inventory_fixtures.buyer_headers
ready_checkout = inventory_fixtures.ready_checkout
staff_headers = inventory_fixtures.staff_headers
approvers = adjustments.approvers
pytestmark = pytest.mark.integration


async def reviewed_inventory(api_client, ready_checkout, staff_headers, ledger_virtual_locations):
    product, _ = ready_checkout
    location = ledger_virtual_locations
    await assign_role(["inventory.read", "catalog.read", "inventory.adjust"])
    async with engine.connect() as db:
        version = await db.scalar(
            text("SELECT version FROM inventory_balances WHERE product_id=:p AND location_id=:l"),
            {"p": product, "l": location},
        )
    response = await api_client.post(
        URL,
        headers=staff_headers["admin"],
        json={
            "mode": "inventory_proposals",
            "reason": REASON,
            "reason_code": "audit_correction",
            "lines": [
                {
                    "product_id": str(product),
                    "location_id": str(location),
                    "expected_balance_version": version,
                    "delta_on_hand": -1,
                    "delta_non_sellable": 0,
                }
            ],
        },
    )
    assert response.status_code == 200, response.text
    return response.json(), product, location


def commit_url(plan):
    return f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit"


def command(plan, operation=None):
    return {"operation_id": operation or str(uuid4()), "plan_hash": plan["plan_hash"]}


async def facts(product):
    async with engine.connect() as db:
        return (
            await db.scalar(text("SELECT stock FROM products WHERE id=:id"), {"id": product}),
            await db.scalar(text("SELECT count(*) FROM stock_adjustment_requests")),
            await db.scalar(text("SELECT count(*) FROM stock_movements")),
        )


async def test_bulk_catalog_commits_exact_sparse_diff_and_replays(api_client):
    await assign_role(["inventory.read", "catalog.read", "catalog.prices.write"])
    response = await api_client.post(
        URL, headers=AUTH, json=catalog_body(await selection(), {"price": "80.00"})
    )
    assert response.status_code == 200, response.text
    plan = response.json()
    body = command(plan)
    result = await api_client.post(commit_url(plan), headers=AUTH, json=body)
    assert result.status_code == 200, result.text
    assert result.json()["outcome"] == "catalog_applied" and result.json()["updated"] == 1
    replay = await api_client.post(commit_url(plan), headers=AUTH, json=body)
    assert replay.status_code == 200 and replay.json()["replayed"] is True
    async with engine.connect() as db:
        product = (
            await db.execute(
                text("SELECT price,category,stock,price_unit FROM products WHERE sku='INT-TEA'")
            )
        ).one()
        assert product == (80, "GENERAL HOUSEHOLDS", 10, "each")
        assert await db.scalar(text("SELECT count(*) FROM product_images")) == 2
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='catalog_reviewed_plan_applied'"
                )
            )
            == 1
        )
        assert (
            await db.scalar(
                text(
                    "SELECT new_values->>'reason' FROM audit_events WHERE event_type='catalog_reviewed_plan_applied'"
                )
            )
            == REASON
        )


async def test_bulk_offer_commit_preserves_unchanged_window_members(api_client):
    await assign_role(["inventory.read", "catalog.read", "catalog.prices.write"])
    async with engine.begin() as db:
        start, end = (
            await db.execute(
                text(
                    "UPDATE products SET offer_price=70,offer_starts_at=NOW()+INTERVAL '1 day', "
                    "offer_ends_at=NOW()+INTERVAL '2 days',updated_at=clock_timestamp() "
                    "WHERE sku='INT-TEA' RETURNING offer_starts_at,offer_ends_at"
                )
            )
        ).one()
    response = await api_client.post(
        URL,
        headers=AUTH,
        json=catalog_body(
            await selection(),
            {
                "offer_price": "60.00",
                "offer_starts_at": start.isoformat(),
                "offer_ends_at": end.isoformat(),
            },
        ),
    )
    assert response.status_code == 200, response.text
    plan = response.json()
    assert list(plan["rows"][0]["diff_json"]) == ["offer_price"]
    result = await api_client.post(commit_url(plan), headers=AUTH, json=command(plan))
    assert result.status_code == 200, result.text
    async with engine.connect() as db:
        offer = (
            await db.execute(
                text(
                    "SELECT offer_price,offer_starts_at,offer_ends_at FROM products WHERE sku='INT-TEA'"
                )
            )
        ).one()
    assert offer == (60, start, end)


async def test_bulk_catalog_category_references_use_canonical_string_ids(api_client):
    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    async with engine.begin() as db:
        category_id = await db.scalar(
            text(
                "INSERT INTO product_categories(name,sort_order,active) VALUES('BULK EXTRA',8,true) RETURNING id"
            )
        )
    response = await api_client.post(
        URL,
        headers=AUTH,
        json=catalog_body(await selection(), {"additional_category_ids": [str(category_id)]}),
    )
    assert response.status_code == 200, response.text
    plan = response.json()
    assert plan["rows"][0]["diff_json"]["additional_category_ids"]["after"] == [str(category_id)]
    result = await api_client.post(commit_url(plan), headers=AUTH, json=command(plan))
    assert result.status_code == 200, result.text
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT category_id FROM product_additional_categories WHERE product_id=:id"),
                {"id": int(plan["rows"][0]["product_id"])},
            )
            == category_id
        )


async def test_bulk_catalog_stale_unchanged_row_rolls_back_all(api_client):
    await assign_role(["inventory.read", "catalog.read", "catalog.prices.write"])
    first = await selection()
    async with engine.begin() as db:
        second = (
            await db.execute(
                text(
                    "INSERT INTO products(sku,name,category,description,pack,price,stock,"
                    "reserved_stock,order_increment,minimum_order,featured_rank,active) "
                    "VALUES('BULK-UNCHANGED','Unchanged','GENERAL HOUSEHOLDS','','',80,0,0,1,1,1,true) "
                    "RETURNING id, updated_at"
                )
            )
        ).one()
    body = catalog_body(first, {"price": "80.00"})
    body["products"].append(
        {"product_id": str(second.id), "expected_updated_at": second.updated_at.isoformat()}
    )
    response = await api_client.post(URL, headers=AUTH, json=body)
    assert response.status_code == 200, response.text
    plan = response.json()
    assert [row["action"] for row in plan["rows"]] == ["update", "unchanged"]
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE products SET name='Concurrent',updated_at=clock_timestamp() WHERE id=:id"),
            {"id": second.id},
        )
    result = await api_client.post(commit_url(plan), headers=AUTH, json=command(plan))
    assert result.status_code == 409 and result.json()["code"] == "PLAN_STALE", result.text
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT price FROM products WHERE sku='INT-TEA'")) == 100


async def test_bulk_inventory_commit_leaves_balances_unchanged_until_second_approver(
    api_client, ready_checkout, staff_headers, ledger_virtual_locations, approvers
):
    plan, product, _ = await reviewed_inventory(
        api_client, ready_checkout, staff_headers, ledger_virtual_locations
    )
    before = await facts(product)
    result = await api_client.post(
        commit_url(plan), headers=staff_headers["admin"], json=command(plan)
    )
    assert result.status_code == 200, result.text
    data = result.json()
    assert data["outcome"] == "pending_approval" and data["proposal_id"]
    assert data["items"][0]["action"] == "inventory_proposal"
    assert await facts(product) == (before[0], before[1] + 1, before[2])
    async with engine.connect() as db:
        assert await db.scalar(
            text("SELECT source_plan_id FROM stock_adjustment_requests WHERE id=:id"),
            {"id": int(data["proposal_id"])},
        ) == int(plan["id"])
    decision = await api_client.post(
        f"/api/v1/admin/inventory/adjustments/{data['proposal_id']}/decision",
        headers=approvers[0][1],
        json=adjustments.decision(),
    )
    assert decision.status_code == 200, decision.text
    assert decision.json()["status"] == "applied"
    assert (await facts(product))[0] == before[0] - 1


async def test_bulk_proposal_replay_does_not_duplicate_proposal(
    api_client, ready_checkout, staff_headers, ledger_virtual_locations
):
    plan, product, _ = await reviewed_inventory(
        api_client, ready_checkout, staff_headers, ledger_virtual_locations
    )
    body = command(plan)
    first, second = await asyncio.gather(
        api_client.post(commit_url(plan), headers=staff_headers["admin"], json=body),
        api_client.post(commit_url(plan), headers=staff_headers["admin"], json=body),
    )
    assert first.status_code == second.status_code == 200, (first.text, second.text)
    assert first.json()["proposal_id"] == second.json()["proposal_id"]
    assert {first.json()["replayed"], second.json()["replayed"]} == {False, True}
    assert (await facts(product))[1] == 1


async def test_two_operations_for_one_plan_create_only_one_proposal(
    api_client, ready_checkout, staff_headers, ledger_virtual_locations
):
    plan, product, _ = await reviewed_inventory(
        api_client, ready_checkout, staff_headers, ledger_virtual_locations
    )
    responses = await asyncio.gather(
        api_client.post(commit_url(plan), headers=staff_headers["admin"], json=command(plan)),
        api_client.post(commit_url(plan), headers=staff_headers["admin"], json=command(plan)),
    )
    assert sorted(result.status_code for result in responses) == [200, 409]
    assert (await facts(product))[1] == 1


async def test_bulk_catalog_mode_cannot_smuggle_stock(api_client):
    await assign_role(["inventory.read", "catalog.read", "catalog.write", "inventory.adjust"])
    response = await api_client.post(
        URL, headers=AUTH, json=catalog_body(await selection(), {"name": "Changed", "stock": 2})
    )
    assert response.status_code == 422
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM catalog_change_plans")) == 0


async def test_missing_inventory_callback_fails_closed(
    api_client, ready_checkout, staff_headers, ledger_virtual_locations, monkeypatch
):
    from app.platform import inventory_hooks

    plan, product, _ = await reviewed_inventory(
        api_client, ready_checkout, staff_headers, ledger_virtual_locations
    )
    before = await facts(product)
    monkeypatch.setattr(inventory_hooks, "_adjustment_submit", None)
    response = await api_client.post(
        commit_url(plan), headers=staff_headers["admin"], json=command(plan)
    )
    assert response.status_code == 503 and response.json()["code"] == "INVENTORY_WRITER_UNAVAILABLE"
    assert await facts(product) == before
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT status FROM catalog_change_plans WHERE id=:id"),
                {"id": int(plan["id"])},
            )
            == "previewed"
        )


async def test_stale_unit_version_rolls_back_plan_and_proposal(
    api_client, ready_checkout, staff_headers, ledger_virtual_locations
):
    plan, product, _ = await reviewed_inventory(
        api_client, ready_checkout, staff_headers, ledger_virtual_locations
    )
    before = await facts(product)
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE products SET inventory_unit_version=inventory_unit_version+1 WHERE id=:id"
            ),
            {"id": product},
        )
    response = await api_client.post(
        commit_url(plan), headers=staff_headers["admin"], json=command(plan)
    )
    assert response.status_code == 409 and response.json()["code"] == "VERSION_CONFLICT", (
        response.text
    )
    assert await facts(product) == before


async def test_stale_reviewed_sku_does_not_create_proposal(
    api_client, ready_checkout, staff_headers, ledger_virtual_locations
):
    plan, product, _ = await reviewed_inventory(
        api_client, ready_checkout, staff_headers, ledger_virtual_locations
    )
    before = await facts(product)
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE products SET sku='CHANGED-REVIEW' WHERE id=:id"), {"id": product}
        )
    result = await api_client.post(
        commit_url(plan), headers=staff_headers["admin"], json=command(plan)
    )
    assert result.status_code == 409 and result.json()["code"] == "VERSION_CONFLICT", result.text
    assert await facts(product) == before


async def test_stale_balance_version_rolls_back_plan_and_proposal(
    api_client, ready_checkout, staff_headers, ledger_virtual_locations
):
    plan, product, location = await reviewed_inventory(
        api_client, ready_checkout, staff_headers, ledger_virtual_locations
    )
    before = await facts(product)
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE inventory_balances SET version=version+1 WHERE product_id=:p AND location_id=:l"
            ),
            {"p": product, "l": location},
        )
    response = await api_client.post(
        commit_url(plan), headers=staff_headers["admin"], json=command(plan)
    )
    assert response.status_code == 409 and response.json()["code"] == "VERSION_CONFLICT", (
        response.text
    )
    assert await facts(product) == before


async def test_direct_proposal_cannot_be_adopted_as_a_plan_commit(
    api_client, ready_checkout, staff_headers, ledger_virtual_locations
):
    plan, product, location = await reviewed_inventory(
        api_client, ready_checkout, staff_headers, ledger_virtual_locations
    )
    operation = str(uuid4())
    async with engine.connect() as db:
        version = await db.scalar(
            text("SELECT version FROM inventory_balances WHERE product_id=:p AND location_id=:l"),
            {"p": product, "l": location},
        )
    direct = await api_client.post(
        "/api/v1/admin/inventory/adjustments",
        headers=staff_headers["admin"],
        json={
            "operation_id": operation,
            "reason": REASON,
            "reason_code": "audit_correction",
            "lines": [
                {
                    "product_id": str(product),
                    "location_id": str(location),
                    "expected_balance_version": version,
                    "delta_on_hand": -1,
                    "delta_non_sellable": 0,
                }
            ],
        },
    )
    assert direct.status_code == 200, direct.text
    result = await api_client.post(
        commit_url(plan), headers=staff_headers["admin"], json=command(plan, operation)
    )
    assert result.status_code == 409 and result.json()["code"] == "OPERATION_CONFLICT", result.text
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT source_plan_id FROM stock_adjustment_requests")) is None
        assert (
            await db.scalar(
                text("SELECT status FROM catalog_change_plans WHERE id=:id"),
                {"id": int(plan["id"])},
            )
            == "previewed"
        )
    assert (await facts(product))[1] == 1


async def test_proposal_audit_failure_rolls_back_plan_and_proposal(
    api_client, ready_checkout, staff_headers, ledger_virtual_locations, monkeypatch
):
    from app.modules.inventory import adjustment_service

    plan, product, _ = await reviewed_inventory(
        api_client, ready_checkout, staff_headers, ledger_virtual_locations
    )
    before = await facts(product)

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic audit failure")

    monkeypatch.setattr(adjustment_service, "record_event", fail)
    response = await api_client.post(
        commit_url(plan), headers=staff_headers["admin"], json=command(plan)
    )
    assert response.status_code == 500
    assert await facts(product) == before
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT status FROM catalog_change_plans WHERE id=:id"),
                {"id": int(plan["id"])},
            )
            == "previewed"
        )
