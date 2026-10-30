"""Atomic reviewed-plan commit and replay against isolated PostgreSQL."""

import json
from uuid import uuid4

import pytest
from app.platform.database.database import engine
from sqlalchemy import text

from .test_access_control import assign_role, install_real_verifier

pytestmark = pytest.mark.integration
AUTH = {"Authorization": "Bearer admin-token"}
GRANTS = [
    "inventory.read",
    "catalog.read",
    "catalog.write",
    "catalog.prices.write",
    "inventory.adjust",
]


async def preview(api_client, data, mapping):
    response = await api_client.post(
        "/api/v1/admin/catalog-imports/preview",
        headers=AUTH,
        files={"file": ("preview.csv", data, "text/csv")},
        data={"options": json.dumps({"mode": "upsert", "mapping": mapping})},
    )
    assert response.status_code == 200, response.text
    return response.json()


def command(plan):
    return {"operation_id": str(uuid4()), "plan_hash": plan["plan_hash"]}


async def test_commit_replay_returns_identical_product_ids_and_no_duplicate_audit(api_client):
    await assign_role(GRANTS)
    plan = await preview(api_client, b"SKU,Name\nINT-TEA,Changed\n", {"SKU": "sku", "Name": "name"})
    body = command(plan)
    url = f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit"
    first = await api_client.post(url, headers=AUTH, json=body)
    assert first.status_code == 200, first.text
    assert first.json()["updated"] == 1 and first.json()["items"][0]["sku"] == "INT-TEA"
    again = await api_client.post(url, headers=AUTH, json=body)
    assert again.status_code == 200, again.text
    assert {**first.json(), "replayed": True} == again.json()
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='catalog_reviewed_plan_applied'"
                )
            )
            == 1
        )
        assert await db.scalar(text("SELECT name FROM products WHERE sku='INT-TEA'")) == "Changed"


async def test_one_stale_row_rolls_back_entire_batch(api_client):
    await assign_role(GRANTS)
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active) VALUES('SECOND','Second','GENERAL HOUSEHOLDS','','',100,0,0,1,1,100,true)"
            )
        )
    plan = await preview(
        api_client,
        b"SKU,Name\nINT-TEA,First revised\nSECOND,Second revised\n",
        {"SKU": "sku", "Name": "name"},
    )
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE products SET name='Concurrent change',updated_at=clock_timestamp() WHERE sku='SECOND'"
            )
        )
    response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit", headers=AUTH, json=command(plan)
    )
    assert response.status_code == 409 and response.json()["code"] == "PLAN_STALE"
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT name FROM products WHERE sku='INT-TEA'"))
            == "Integration Tea"
        )
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='catalog_reviewed_plan_applied'"
                )
            )
            == 0
        )


async def test_permission_revoked_after_preview_denies_without_bytes_or_writes(api_client):
    await assign_role(GRANTS)
    plan = await preview(
        api_client, b"SKU,Price\nINT-TEA,80.00\n", {"SKU": "sku", "Price": "price"}
    )
    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit", headers=AUTH, json=command(plan)
    )
    assert response.status_code == 403
    assert "80.00" not in response.text
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT price FROM products WHERE sku='INT-TEA'")) == 100
        assert (
            await db.scalar(
                text("SELECT status FROM catalog_change_plans WHERE id=:id"),
                {"id": int(plan["id"])},
            )
            == "previewed"
        )


async def test_audit_failure_rolls_back_products_and_opening_balances(api_client, monkeypatch):
    from app.platform.observability import audit

    await assign_role(GRANTS)
    plan = await preview(api_client, b"SKU,Name\nINT-TEA,Changed\n", {"SKU": "sku", "Name": "name"})

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic audit outage")

    monkeypatch.setattr(audit, "record_event", fail)
    response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit", headers=AUTH, json=command(plan)
    )
    assert response.status_code == 500
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT name FROM products WHERE sku='INT-TEA'"))
            == "Integration Tea"
        )
        assert (
            await db.scalar(
                text("SELECT status FROM catalog_change_plans WHERE id=:id"),
                {"id": int(plan["id"])},
            )
            == "previewed"
        )


async def test_reviewed_generated_sku_collision_returns_plan_stale(
    api_client, initialized_inventory_ledger
):
    await assign_role(GRANTS)
    plan = await preview(
        api_client,
        b"Name,Category,Price\nNew product,GENERAL HOUSEHOLDS,10.00\n",
        {"Name": "name", "Category": "category", "Price": "price"},
    )
    sku = plan["rows"][0]["resolved_sku"]
    assert sku and plan["rows"][0]["action"] == "create"
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active) VALUES(:sku,'Concurrent product','GENERAL HOUSEHOLDS','','',10,0,0,1,1,100,true)"
            ),
            {"sku": sku},
        )
    response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit", headers=AUTH, json=command(plan)
    )
    assert response.status_code == 409 and response.json()["code"] == "PLAN_STALE", response.text
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT name FROM products WHERE sku=:sku"), {"sku": sku})
            == "Concurrent product"
        )
        assert (
            await db.scalar(
                text("SELECT status FROM catalog_change_plans WHERE id=:id"),
                {"id": int(plan["id"])},
            )
            == "previewed"
        )


async def test_create_commit_preserves_reviewed_sku_and_initializes_inventory(
    api_client, initialized_inventory_ledger
):
    await assign_role(GRANTS)
    plan = await preview(
        api_client,
        b"Name,Category,Price,Stock\nNew product,GENERAL HOUSEHOLDS,10.00,3\n",
        {"Name": "name", "Category": "category", "Price": "price", "Stock": "stock"},
    )
    sku = plan["rows"][0]["resolved_sku"]
    response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit", headers=AUTH, json=command(plan)
    )
    assert response.status_code == 200, response.text
    assert response.json()["items"][0]["sku"] == sku
    async with engine.connect() as db:
        product = (
            await db.execute(
                text("SELECT id,stock,inventory_initialized FROM products WHERE sku=:sku"),
                {"sku": sku},
            )
        ).one()
        assert product.stock == 3 and product.inventory_initialized
        assert (
            await db.scalar(
                text("SELECT sum(on_hand) FROM inventory_balances WHERE product_id=:id"),
                {"id": product.id},
            )
            == 3
        )


async def test_concurrent_same_operation_returns_one_receipt(api_client):
    import asyncio

    await assign_role(GRANTS)
    plan = await preview(api_client, b"SKU,Name\nINT-TEA,Changed\n", {"SKU": "sku", "Name": "name"})
    body = command(plan)
    url = f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit"
    one, two = await asyncio.gather(
        api_client.post(url, headers=AUTH, json=body), api_client.post(url, headers=AUTH, json=body)
    )
    assert one.status_code == two.status_code == 200, (one.text, two.text)
    assert sorted([one.json()["replayed"], two.json()["replayed"]]) == [False, True]
    assert one.json()["items"] == two.json()["items"]
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='catalog_reviewed_plan_applied'"
                )
            )
            == 1
        )


async def test_audit_failure_rolls_back_new_product_and_opening_ledger(
    api_client, monkeypatch, initialized_inventory_ledger
):
    from app.platform.observability import audit

    await assign_role(GRANTS)
    plan = await preview(
        api_client,
        b"Name,Category,Price,Stock\nNew product,GENERAL HOUSEHOLDS,10.00,3\n",
        {"Name": "name", "Category": "category", "Price": "price", "Stock": "stock"},
    )
    sku = plan["rows"][0]["resolved_sku"]
    async with engine.connect() as db:
        before = await db.scalar(text("SELECT count(*) FROM inventory_commands"))

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic audit outage")

    monkeypatch.setattr(audit, "record_event", fail)
    response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit", headers=AUTH, json=command(plan)
    )
    assert response.status_code == 500
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT count(*) FROM products WHERE sku=:sku"), {"sku": sku}) == 0
        )
        assert await db.scalar(text("SELECT count(*) FROM inventory_commands")) == before
        assert (
            await db.scalar(
                text("SELECT status FROM catalog_change_plans WHERE id=:id"),
                {"id": int(plan["id"])},
            )
            == "previewed"
        )


async def test_changed_operation_id_on_committed_plan_is_not_replayed(api_client):
    await assign_role(GRANTS)
    plan = await preview(api_client, b"SKU,Name\nINT-TEA,Changed\n", {"SKU": "sku", "Name": "name"})
    url = f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit"
    first = await api_client.post(url, headers=AUTH, json=command(plan))
    assert first.status_code == 200, first.text
    second = await api_client.post(url, headers=AUTH, json=command(plan))
    assert second.status_code == 409 and second.json()["code"] == "PLAN_ALREADY_COMMITTED"


async def test_unchanged_row_is_rechecked_under_product_lock(api_client, monkeypatch):
    import asyncio

    from app.modules.catalog import products_router

    await assign_role(GRANTS)
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active) VALUES('SECOND','Second','GENERAL HOUSEHOLDS','','',100,0,0,1,1,100,true)"
            )
        )
    plan = await preview(
        api_client, b"SKU,Name\nINT-TEA,Changed\nSECOND,Second\n", {"SKU": "sku", "Name": "name"}
    )
    assert [row["action"] for row in plan["rows"]] == ["update", "unchanged"]
    entered, resume = asyncio.Event(), asyncio.Event()
    original = products_router.lock_product_categories

    async def paused(*args, **kwargs):
        result = await original(*args, **kwargs)
        entered.set()
        await asyncio.wait_for(resume.wait(), timeout=10)
        return result

    monkeypatch.setattr(products_router, "lock_product_categories", paused)
    task = asyncio.create_task(
        api_client.post(
            f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit",
            headers=AUTH,
            json=command(plan),
        )
    )
    await asyncio.wait_for(entered.wait(), timeout=10)
    try:
        async with engine.begin() as db:
            await db.execute(
                text(
                    "UPDATE products SET name='Concurrent change',updated_at=clock_timestamp() WHERE sku='SECOND'"
                )
            )
    finally:
        resume.set()
    response = await asyncio.wait_for(task, timeout=10)
    assert response.status_code == 409 and response.json()["code"] == "PLAN_STALE"
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT name FROM products WHERE sku='INT-TEA'"))
            == "Integration Tea"
        )


async def test_commit_result_is_paginated_and_unchanged_rows_remain_untouched(api_client):
    await assign_role(["inventory.read", "catalog.read"])
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active) SELECT 'PAGE-' || n, 'Same', 'GENERAL HOUSEHOLDS','','',10,0,0,1,1,100,true FROM generate_series(1,26) AS n"
            )
        )
    data = ("SKU,Name\n" + "".join(f"PAGE-{n},Same\n" for n in range(1, 27))).encode()
    plan = await preview(api_client, data, {"SKU": "sku", "Name": "name"})
    before_hash = plan["plan_hash"]
    response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit", headers=AUTH, json=command(plan)
    )
    assert response.status_code == 200, response.text
    receipt = response.json()
    assert receipt["unchanged"] == 26 and receipt["total"] == 26 and len(receipt["items"]) == 25
    detail = await api_client.get(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}?page=2&limit=25", headers=AUTH
    )
    assert detail.status_code == 200, detail.text
    assert detail.json()["plan_hash"] == before_hash
    assert len(detail.json()["commit_result"]["items"]) == 1
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='catalog_reviewed_plan_applied'"
                )
            )
            == 0
        )


async def test_reviewed_unit_change_clears_previous_custom_label(
    api_client, initialized_inventory_ledger
):
    await assign_role(GRANTS)
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO products(sku,name,category,description,pack,price,price_unit,pieces_per_unit,custom_unit_label,stock,reserved_stock,order_increment,minimum_order,featured_rank,active) VALUES('CUSTOM','Custom','GENERAL HOUSEHOLDS','','',10,'custom',4,'tray',0,0,1,1,100,true)"
            )
        )
    plan = await preview(
        api_client,
        b"SKU,Price,Stock,Unit\nCUSTOM,10.00,0,each\n",
        {"SKU": "sku", "Price": "price", "Stock": "stock", "Unit": "price_unit"},
    )
    assert plan["error_count"] == 0, plan
    response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit", headers=AUTH, json=command(plan)
    )
    assert response.status_code == 200, response.text
    async with engine.connect() as db:
        row = (
            await db.execute(
                text(
                    "SELECT price_unit,pieces_per_unit,custom_unit_label,inventory_unit_version FROM products WHERE sku='CUSTOM'"
                )
            )
        ).one()
        assert tuple(row) == ("each", 1, None, 2)


async def test_reusing_operation_for_another_plan_is_a_conflict(api_client):
    await assign_role(GRANTS)
    first = await preview(api_client, b"SKU,Name\nINT-TEA,First\n", {"SKU": "sku", "Name": "name"})
    second = await preview(
        api_client, b"SKU,Name\nINT-TEA,Second\n", {"SKU": "sku", "Name": "name"}
    )
    body = command(first)
    first_response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{first['id']}/commit", headers=AUTH, json=body
    )
    assert first_response.status_code == 200, first_response.text
    second_response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{second['id']}/commit",
        headers=AUTH,
        json={**body, "plan_hash": second["plan_hash"]},
    )
    assert (
        second_response.status_code == 409
        and second_response.json()["code"] == "OPERATION_CONFLICT"
    )
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT name FROM products WHERE sku='INT-TEA'")) == "First"


async def test_mismatched_plan_hash_is_stale_without_writes(api_client):
    await assign_role(GRANTS)
    plan = await preview(api_client, b"SKU,Name\nINT-TEA,Changed\n", {"SKU": "sku", "Name": "name"})
    response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit",
        headers=AUTH,
        json={**command(plan), "plan_hash": "a" * 64},
    )
    assert response.status_code == 409 and response.json()["code"] == "PLAN_STALE"
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT name FROM products WHERE sku='INT-TEA'"))
            == "Integration Tea"
        )


async def test_expired_plan_cannot_commit(api_client):
    from app.modules.catalog.import_plan_store import canonical_plan_hash

    await assign_role(GRANTS)
    async with engine.begin() as db:
        actor = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        product = (
            await db.execute(
                text(
                    "SELECT id,updated_at,inventory_unit_version FROM products WHERE sku='INT-TEA'"
                )
            )
        ).one()
        row = {
            "row_number": 1,
            "source_row_number": 2,
            "action": "unchanged",
            "product_id": product.id,
            "resolved_sku": "INT-TEA",
            "expected_updated_at": product.updated_at,
            "expected_inventory_unit_version": product.inventory_unit_version,
            "intended_json": {},
            "diff_json": {},
            "errors_json": [],
        }
        digest = canonical_plan_hash(actor, "import", {}, [row])
        identity = await db.scalar(
            text(
                "INSERT INTO catalog_change_plans(actor_id,kind,source_hash,plan_hash,options_json,row_count,error_count,created_at,expires_at) VALUES(:actor,'import',repeat('a',64),:digest,'{}',1,0,now()-interval '2 days',now()-interval '1 day') RETURNING id"
            ),
            {"actor": actor, "digest": digest},
        )
        await db.execute(
            text(
                "INSERT INTO catalog_change_plan_rows(plan_id,row_number,source_row_number,action,product_id,resolved_sku,expected_updated_at,expected_inventory_unit_version,intended_json,diff_json) VALUES(:plan,1,2,'unchanged',:product,'INT-TEA',:updated,:unit,'{}','{}')"
            ),
            {
                "plan": identity,
                "product": product.id,
                "updated": product.updated_at,
                "unit": product.inventory_unit_version,
            },
        )
    response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{identity}/commit",
        headers=AUTH,
        json={"operation_id": str(uuid4()), "plan_hash": digest},
    )
    assert response.status_code == 410 and response.json()["code"] == "PLAN_EXPIRED"
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT status FROM catalog_change_plans WHERE id=:id"), {"id": identity}
            )
            == "previewed"
        )


async def test_competing_operation_ids_apply_one_batch(api_client):
    import asyncio

    await assign_role(GRANTS)
    plan = await preview(api_client, b"SKU,Name\nINT-TEA,Changed\n", {"SKU": "sku", "Name": "name"})
    url = f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit"
    first, second = await asyncio.gather(
        api_client.post(url, headers=AUTH, json=command(plan)),
        api_client.post(url, headers=AUTH, json=command(plan)),
    )
    assert sorted([first.status_code, second.status_code]) == [200, 409]
    rejected = first if first.status_code == 409 else second
    assert rejected.json()["code"] == "PLAN_ALREADY_COMMITTED"
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='catalog_reviewed_plan_applied'"
                )
            )
            == 1
        )


async def test_primary_category_change_reviews_implicit_additional_removal(api_client):
    await assign_role(GRANTS)
    async with engine.begin() as db:
        category = await db.scalar(
            text(
                "INSERT INTO product_categories(name,sort_order,active) VALUES('SECOND CATEGORY',8,true) RETURNING id"
            )
        )
        product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
        await db.execute(
            text(
                "INSERT INTO product_additional_categories(product_id,category_id) VALUES(:product,:category)"
            ),
            {"product": product, "category": category},
        )
    plan = await preview(
        api_client,
        b"SKU,Category\nINT-TEA,SECOND CATEGORY\n",
        {"SKU": "sku", "Category": "category"},
    )
    row = plan["rows"][0]
    assert row["diff_json"]["additional_category_ids"] == {"before": [category], "after": []}
    response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit", headers=AUTH, json=command(plan)
    )
    assert response.status_code == 200, response.text
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT category FROM products WHERE id=:id"), {"id": product})
            == "SECOND CATEGORY"
        )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM product_additional_categories WHERE product_id=:id"),
                {"id": product},
            )
            == 0
        )


async def test_revoked_signed_session_cannot_replay_commit(api_client, monkeypatch):
    token = install_real_verifier(monkeypatch)
    await assign_role(GRANTS)
    auth = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
    }
    response = await api_client.post(
        "/api/v1/admin/catalog-imports/preview",
        headers=auth,
        files={"file": ("preview.csv", b"SKU,Name\nINT-TEA,Changed\n", "text/csv")},
        data={"options": json.dumps({"mode": "upsert", "mapping": {"SKU": "sku", "Name": "name"}})},
    )
    assert response.status_code == 200, response.text
    plan = response.json()
    body = command(plan)
    url = f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit"
    assert (await api_client.post(url, headers=auth, json=body)).status_code == 200
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    denied = await api_client.post(url, headers=auth, json=body)
    assert denied.status_code in {401, 403}
    assert "Changed" not in denied.text


async def test_support_session_cannot_commit_or_replay(api_client, monkeypatch):
    await assign_role(GRANTS)
    plan = await preview(api_client, b"SKU,Name\nINT-TEA,Changed\n", {"SKU": "sku", "Name": "name"})
    token = install_real_verifier(monkeypatch)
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
                "INSERT INTO auth_verifications(id,identifier,value,expires_at,created_at,updated_at) VALUES(:id,:identifier,:value,NOW()+INTERVAL '10 minutes',NOW(),NOW())"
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
    body = command(plan)
    url = f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit"
    response = await api_client.post(url, headers=auth, json=body)
    assert (
        response.status_code == 403
        and response.json()["code"] == "SUPPORT_REPORTING_ACTION_FORBIDDEN"
    )
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT name FROM products WHERE sku='INT-TEA'"))
            == "Integration Tea"
        )
        assert (
            await db.scalar(
                text("SELECT status FROM catalog_change_plans WHERE id=:id"),
                {"id": int(plan["id"])},
            )
            == "previewed"
        )

    normal_auth = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
    }
    committed = await api_client.post(url, headers=normal_auth, json=body)
    assert committed.status_code == 200, committed.text
    denied_replay = await api_client.post(url, headers=auth, json=body)
    assert (
        denied_replay.status_code == 403
        and denied_replay.json()["code"] == "SUPPORT_REPORTING_ACTION_FORBIDDEN"
    )


async def test_restore_rechecks_category_and_records_existing_status_audit(api_client):
    await assign_role(GRANTS)
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE products SET active=false,updated_at=clock_timestamp() WHERE sku='INT-TEA'"
            )
        )
    plan = await preview(
        api_client, b"SKU,Active\nINT-TEA,true\n", {"SKU": "sku", "Active": "active"}
    )
    assert plan["error_count"] == 0
    response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit", headers=AUTH, json=command(plan)
    )
    assert response.status_code == 200, response.text
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT active FROM products WHERE sku='INT-TEA'")) is True
        assert (
            await db.scalar(
                text("SELECT count(*) FROM audit_events WHERE event_type='product_restored'")
            )
            == 1
        )


async def test_restore_rejects_category_deactivated_after_preview(api_client):
    await assign_role(GRANTS)
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE products SET active=false,updated_at=clock_timestamp() WHERE sku='INT-TEA'"
            )
        )
    plan = await preview(
        api_client, b"SKU,Active\nINT-TEA,true\n", {"SKU": "sku", "Active": "active"}
    )
    assert plan["error_count"] == 0
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE product_categories SET active=false WHERE name='GENERAL HOUSEHOLDS'")
        )
    response = await api_client.post(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit", headers=AUTH, json=command(plan)
    )
    assert response.status_code == 409 and response.json()["code"] == "PLAN_STALE", response.text
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT active FROM products WHERE sku='INT-TEA'")) is False


async def test_session_revoked_while_waiting_operation_lock_denies_commit(api_client, monkeypatch):
    import asyncio
    import hashlib

    token = install_real_verifier(monkeypatch)
    await assign_role(GRANTS)
    auth = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
    }
    response = await api_client.post(
        "/api/v1/admin/catalog-imports/preview",
        headers=auth,
        files={"file": ("preview.csv", b"SKU,Name\nINT-TEA,Changed\n", "text/csv")},
        data={"options": json.dumps({"mode": "upsert", "mapping": {"SKU": "sku", "Name": "name"}})},
    )
    assert response.status_code == 200, response.text
    plan = response.json()
    body = command(plan)
    key = int.from_bytes(
        hashlib.sha256(f"catalog-plan:{body['operation_id']}".encode()).digest()[:8],
        "big",
        signed=True,
    )
    async with engine.connect() as holder:
        transaction = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})
        task = asyncio.create_task(
            api_client.post(
                f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit", headers=auth, json=body
            )
        )
        try:
            async with engine.connect() as observer:
                for _ in range(100):
                    await observer.execute(text("SELECT pg_stat_clear_snapshot()"))
                    blocked = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%pg_advisory_xact_lock%'"
                        )
                    )
                    if blocked:
                        break
                    await asyncio.sleep(0.02)
                else:
                    pytest.fail("Commit did not reach its operation lock")
            async with engine.begin() as db:
                await db.execute(
                    text("DELETE FROM auth_sessions WHERE id='integration-admin-session'")
                )
        finally:
            await transaction.rollback()
        denied = await asyncio.wait_for(task, timeout=10)
    assert denied.status_code in {401, 403}
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT name FROM products WHERE sku='INT-TEA'"))
            == "Integration Tea"
        )
        assert (
            await db.scalar(
                text("SELECT status FROM catalog_change_plans WHERE id=:id"),
                {"id": int(plan["id"])},
            )
            == "previewed"
        )


async def test_session_revoked_while_waiting_product_lock_denies_commit(api_client, monkeypatch):
    import asyncio

    token = install_real_verifier(monkeypatch)
    await assign_role(GRANTS)
    auth = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
    }
    response = await api_client.post(
        "/api/v1/admin/catalog-imports/preview",
        headers=auth,
        files={"file": ("preview.csv", b"SKU,Name\nINT-TEA,Changed\n", "text/csv")},
        data={"options": json.dumps({"mode": "upsert", "mapping": {"SKU": "sku", "Name": "name"}})},
    )
    assert response.status_code == 200, response.text
    plan = response.json()
    async with engine.connect() as holder:
        transaction = await holder.begin()
        await holder.execute(text("SELECT id FROM products WHERE sku='INT-TEA' FOR UPDATE"))
        task = asyncio.create_task(
            api_client.post(
                f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit",
                headers=auth,
                json=command(plan),
            )
        )
        try:
            async with engine.connect() as observer:
                for _ in range(150):
                    await observer.execute(text("SELECT pg_stat_clear_snapshot()"))
                    blocked = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%FOR UPDATE%'"
                        )
                    )
                    if blocked:
                        break
                    await asyncio.sleep(0.02)
                else:
                    pytest.fail("Commit did not reach the product lock")
            async with engine.begin() as db:
                await db.execute(
                    text("DELETE FROM auth_sessions WHERE id='integration-admin-session'")
                )
        finally:
            await transaction.rollback()
        denied = await asyncio.wait_for(task, timeout=10)
    assert denied.status_code in {401, 403}, denied.text
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT name FROM products WHERE sku='INT-TEA'"))
            == "Integration Tea"
        )
        assert (
            await db.scalar(
                text("SELECT status FROM catalog_change_plans WHERE id=:id"),
                {"id": int(plan["id"])},
            )
            == "previewed"
        )
