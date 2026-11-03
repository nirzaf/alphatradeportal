"""Bounded catalog and inventory-proposal previews against isolated PostgreSQL."""

import json
from uuid import uuid4

import pytest
from app.platform.database.database import engine
from sqlalchemy import text

from . import test_internal_inventory_order_races as inventory_fixtures
from .test_access_control import assign_role, install_real_verifier

buyer_headers = inventory_fixtures.buyer_headers
ready_checkout = inventory_fixtures.ready_checkout
staff_headers = inventory_fixtures.staff_headers
pytestmark = pytest.mark.integration
URL = "/api/v1/admin/catalog-bulk-edits/preview"
AUTH = {"Authorization": "Bearer admin-token"}
REASON = "Synthetic reviewed bulk change"


async def selection():
    async with engine.connect() as db:
        row = (
            await db.execute(text("SELECT id, updated_at FROM products WHERE sku='INT-TEA'"))
        ).one()
    return {"product_id": str(row.id), "expected_updated_at": row.updated_at.isoformat()}


def catalog_body(selected, changes):
    return {"mode": "catalog", "reason": REASON, "products": [selected], "changes": changes}


async def product_facts():
    async with engine.connect() as db:
        return (
            await db.execute(
                text(
                    "SELECT to_jsonb(p), (SELECT count(*) FROM audit_events) "
                    "FROM products p WHERE sku='INT-TEA'"
                )
            )
        ).one()


async def test_sparse_bulk_price_edit_preserves_category_stock_media_and_units(api_client):
    await assign_role(["inventory.read", "catalog.read", "catalog.prices.write"])
    selected = await selection()
    before = await product_facts()
    result = await api_client.post(
        URL, headers=AUTH, json=catalog_body(selected, {"price": "80.00"})
    )
    assert result.status_code == 200, result.text
    data = result.json()
    assert data["kind"] == "bulk_edit" and data["action_counts"]["update"] == 1
    assert data["rows"][0]["diff_json"] == {"price": {"before": "100.00", "after": "80.00"}}
    assert data["rows"][0]["intended_json"] == {"price": "80.00"}
    assert await product_facts() == before
    retained = await api_client.get(
        f"/api/v1/admin/catalog-change-plans/{data['id']}", headers=AUTH
    )
    assert retained.status_code == 200 and retained.json()["plan_hash"] == data["plan_hash"]


async def test_unbounded_filter_selection_rejected(api_client):
    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    response = await api_client.post(
        URL,
        headers=AUTH,
        json={"mode": "catalog", "reason": REASON, "filter": {}, "changes": {"name": "Changed"}},
    )
    assert response.status_code == 422


@pytest.mark.parametrize("field,value", [("stock", 0), ("price_unit", "each"), ("image_url", "x")])
async def test_bulk_catalog_cannot_smuggle_stock_unit_or_media(api_client, field, value):
    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    response = await api_client.post(
        URL, headers=AUTH, json=catalog_body(await selection(), {field: value})
    )
    assert response.status_code == 422


async def test_same_field_values_are_not_fabricated_mutations(api_client):
    await assign_role(["inventory.read", "catalog.read", "catalog.prices.write"])
    response = await api_client.post(
        URL, headers=AUTH, json=catalog_body(await selection(), {"price": "100.00"})
    )
    assert response.status_code == 422 and response.json()["code"] == "EMPTY_BULK_EDIT"


async def test_mixed_changed_and_unchanged_rows_have_only_real_diffs(api_client):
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
    rows = response.json()["rows"]
    assert [row["action"] for row in rows] == ["update", "unchanged"]
    assert rows[1]["diff_json"] == {} and rows[1]["intended_json"] == {}


async def test_duplicate_or_unbounded_selection_is_rejected(api_client):
    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    selected = await selection()
    body = catalog_body(selected, {"name": "Changed"})
    body["products"] = [selected, selected]
    assert (await api_client.post(URL, headers=AUTH, json=body)).status_code == 422
    body["products"] = [
        {"product_id": str(i), "expected_updated_at": selected["expected_updated_at"]}
        for i in range(1, 502)
    ]
    assert (await api_client.post(URL, headers=AUTH, json=body)).status_code == 422


async def test_stale_selection_is_a_noncommittable_row(api_client):
    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    selected = await selection()
    selected["expected_updated_at"] = "2020-01-01T00:00:00Z"
    response = await api_client.post(
        URL, headers=AUTH, json=catalog_body(selected, {"name": "New name"})
    )
    assert response.status_code == 200, response.text
    row = response.json()["rows"][0]
    assert row["action"] == "invalid" and row["errors_json"][0]["code"] == "VERSION_CONFLICT"
    assert row["diff_json"] == {}


async def test_price_permission_is_checked_before_review_and_on_read(api_client):
    selected = await selection()
    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    response = await api_client.post(
        URL, headers=AUTH, json=catalog_body(selected, {"price": "80.00"})
    )
    assert response.status_code == 403
    await assign_role(["inventory.read", "catalog.read", "catalog.prices.write"])
    response = await api_client.post(
        URL, headers=AUTH, json=catalog_body(selected, {"price": "80.00"})
    )
    assert response.status_code == 200, response.text
    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    denied = await api_client.get(
        f"/api/v1/admin/catalog-change-plans/{response.json()['id']}", headers=AUTH
    )
    assert denied.status_code == 403 and "80.00" not in denied.text


async def test_threshold_bulk_review_requires_live_permission_and_commits_audited_change(
    api_client,
):
    selected = await selection()
    changes = {"low_stock_threshold": 5}
    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    denied = await api_client.post(URL, headers=AUTH, json=catalog_body(selected, changes))
    assert denied.status_code == 403

    await assign_role(["inventory.read", "catalog.read", "inventory.alerts.manage"])
    before = await product_facts()
    response = await api_client.post(URL, headers=AUTH, json=catalog_body(selected, changes))
    assert response.status_code == 200, response.text
    plan = response.json()
    assert plan["rows"][0]["diff_json"] == {"low_stock_threshold": {"before": None, "after": 5}}
    assert await product_facts() == before
    commit_url = f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit"
    command = {"operation_id": str(uuid4()), "plan_hash": plan["plan_hash"]}

    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    assert (
        await api_client.get(f"/api/v1/admin/catalog-change-plans/{plan['id']}", headers=AUTH)
    ).status_code == 403
    assert (await api_client.post(commit_url, headers=AUTH, json=command)).status_code == 403
    assert await product_facts() == before

    await assign_role(["inventory.read", "catalog.read", "inventory.alerts.manage"])
    committed = await api_client.post(commit_url, headers=AUTH, json=command)
    assert committed.status_code == 200, committed.text
    replay = await api_client.post(commit_url, headers=AUTH, json=command)
    assert replay.status_code == 200 and replay.json()["replayed"] is True
    async with engine.connect() as db:
        row = (
            await db.execute(
                text(
                    "SELECT low_stock_threshold, stock, reserved_stock FROM products WHERE sku='INT-TEA'"
                )
            )
        ).one()
        assert row.low_stock_threshold == 5
        assert row.stock == before[0]["stock"] and row.reserved_stock == before[0]["reserved_stock"]
        assert await db.scalar(text("SELECT count(*) FROM low_stock_episodes")) == 0
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='catalog_reviewed_plan_applied'"
                )
            )
            == 1
        )


@pytest.mark.parametrize("value", [0, None])
async def test_threshold_bulk_preview_accepts_zero_and_clear(api_client, value):
    await assign_role(["inventory.read", "catalog.read", "inventory.alerts.manage"])
    if value is None:
        async with engine.begin() as db:
            await db.execute(text("UPDATE products SET low_stock_threshold=5 WHERE sku='INT-TEA'"))
    result = await api_client.post(
        URL, headers=AUTH, json=catalog_body(await selection(), {"low_stock_threshold": value})
    )
    assert result.status_code == 200, result.text
    plan = result.json()
    assert plan["rows"][0]["diff_json"]["low_stock_threshold"]["after"] == value
    committed = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit",
        headers=AUTH,
        json={"operation_id": str(uuid4()), "plan_hash": plan["plan_hash"]},
    )
    assert committed.status_code == 200, committed.text
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT low_stock_threshold FROM products WHERE sku='INT-TEA'"))
        ) == value


async def test_unrelated_reviewed_edit_preserves_existing_threshold(api_client):
    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    async with engine.begin() as db:
        await db.execute(text("UPDATE products SET low_stock_threshold=5 WHERE sku='INT-TEA'"))
    response = await api_client.post(
        URL, headers=AUTH, json=catalog_body(await selection(), {"name": "Updated name"})
    )
    assert response.status_code == 200, response.text
    plan = response.json()
    result = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit",
        headers=AUTH,
        json={"operation_id": str(uuid4()), "plan_hash": plan["plan_hash"]},
    )
    assert result.status_code == 200, result.text
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT low_stock_threshold FROM products WHERE sku='INT-TEA'"))
            == 5
        )


async def test_support_session_cannot_create_a_bulk_plan(api_client, monkeypatch):
    token = install_real_verifier(monkeypatch)
    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    grant = str(uuid4())
    async with engine.begin() as db:
        operator = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        target = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        await db.execute(
            text(
                "INSERT INTO auth_verifications(id,identifier,value,expires_at,created_at,updated_at) "
                "VALUES(:id,:identifier,:value,NOW()+INTERVAL '10 minutes',NOW(),NOW())"
            ),
            {
                "id": grant,
                "identifier": "support-session:" + grant,
                "value": json.dumps(
                    {
                        "actor_session_id": "integration-super-session",
                        "target_auth_id": "integration-admin",
                        "role": "admin",
                    }
                ),
            },
        )
    auth = {
        "Authorization": "Bearer "
        + token(
            "integration-admin",
            "integration-super-session",
            role="admin",
            mfa=True,
            support_session_id=grant,
            support_actor_id=operator,
            support_target_id=target,
            support_role="admin",
            super_admin_elevated=False,
        )
    }
    response = await api_client.post(
        URL, headers=auth, json=catalog_body(await selection(), {"name": "Changed"})
    )
    assert (
        response.status_code == 403
        and response.json()["code"] == "SUPPORT_REPORTING_ACTION_FORBIDDEN"
    )
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM catalog_change_plans")) == 0


@pytest.mark.parametrize(
    "changes", [{"name": None}, {"price": 80.0}, {"additional_category_ids": None}]
)
async def test_only_nullable_fields_accept_null_and_money_is_decimal_text(api_client, changes):
    await assign_role(["inventory.read", "catalog.read", "catalog.write", "catalog.prices.write"])
    result = await api_client.post(URL, headers=AUTH, json=catalog_body(await selection(), changes))
    assert result.status_code == 422


async def test_bulk_stock_is_proposal_mode_only(
    api_client, ready_checkout, staff_headers, ledger_virtual_locations
):
    product, _ = ready_checkout
    location = ledger_virtual_locations
    await assign_role(["catalog.read", "inventory.read", "inventory.adjust"])
    async with engine.connect() as db:
        version = await db.scalar(
            text("SELECT version FROM inventory_balances WHERE product_id=:p AND location_id=:l"),
            {"p": product, "l": location},
        )
        before = (
            await db.execute(
                text("SELECT stock, reserved_stock, non_sellable_stock FROM products WHERE id=:id"),
                {"id": product},
            )
        ).one()
        proposals_before = await db.scalar(text("SELECT count(*) FROM stock_adjustment_requests"))
    body = {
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
    }
    response = await api_client.post(URL, headers=staff_headers["admin"], json=body)
    assert response.status_code == 200, response.text
    data = response.json()
    assert (
        data["kind"] == "inventory_proposals" and data["options"]["outcome"] == "pending_approval"
    )
    assert data["rows"][0]["action"] == "inventory_proposal"
    assert data["rows"][0]["diff_json"]["balance"]["after"]["on_hand"] == before.stock - 1
    assert data["rows"][0]["diff_json"]["balance"]["after"]["price_unit"] == "each"
    async with engine.connect() as db:
        after = (
            await db.execute(
                text("SELECT stock, reserved_stock, non_sellable_stock FROM products WHERE id=:id"),
                {"id": product},
            )
        ).one()
        assert (
            await db.scalar(text("SELECT count(*) FROM stock_adjustment_requests"))
            == proposals_before
        )
    assert before == after
    read = await api_client.get(
        f"/api/v1/admin/catalog-change-plans/{data['id']}", headers=staff_headers["admin"]
    )
    assert read.status_code == 200, read.text
    body["lines"][0]["expected_balance_version"] = version + 1
    stale = await api_client.post(URL, headers=staff_headers["admin"], json=body)
    assert stale.status_code == 409 and stale.json()["code"] == "VERSION_CONFLICT"
