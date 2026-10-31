"""T031: isolated commercial persistence, no automatic enrollment or price change."""

import asyncio
import importlib.util
import json
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.modules.catalog.pricing import resolve_product_price
from app.platform.database.database import engine
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError

from .test_access_control import assign_role, install_real_verifier

pytestmark = pytest.mark.integration
CATEGORY_URL = "/api/v1/admin/customer-categories"
ADMIN_AUTH = {"Authorization": "Bearer admin-token"}
MANAGE = ["buyers.read", "customer.categories.manage"]
TABLES = (
    "customer_price_rules",
    "pricing_operations",
    "buyer_price_categories",
    "customer_categories",
    "pricing_revision",
)


@pytest.fixture
async def actors():
    async with engine.connect() as db:
        rows = (
            await db.execute(
                text(
                    "SELECT auth_user_id,id FROM portal_users WHERE auth_user_id IN ('integration-buyer','integration-admin')"
                )
            )
        ).all()
        return {key: identity for key, identity in rows}


async def category(db, actor, **changes):
    values = {
        "code": "TRADE_QA",
        "name": "Synthetic commercial category",
        "localized": "{}",
        "actor": actor,
        "operation": uuid4(),
        **changes,
    }
    return await db.scalar(
        text(
            "INSERT INTO customer_categories(code,name,localized,created_by,creation_operation_id,creation_request_hash) VALUES(:code,:name,CAST(:localized AS jsonb),:actor,:operation,repeat('a',64)) RETURNING id"
        ),
        values,
    )


async def commercial_facts(db, *, include_activity=True):
    facts = {
        table: [
            tuple(row)
            for row in (await db.execute(text(f"SELECT * FROM {table} ORDER BY id"))).all()
        ]
        for table in (
            "portal_users",
            "orders",
            "order_items",
            "sales_performance_adjustments",
            "products",
        )
    }
    if not include_activity:
        # The existing auth background heartbeat legitimately changes only this
        # operational timestamp. Preserve every other business/security field.
        facts["portal_users"] = [
            tuple(row)
            for row in (
                await db.execute(
                    text("SELECT to_jsonb(u)-'last_active_at' FROM portal_users u ORDER BY id")
                )
            ).all()
        ]
    return facts


def migration():
    file = Path(__file__).resolve().parents[2] / "app/migrations/versions/066_customer_pricing.py"
    spec = importlib.util.spec_from_file_location("frozen_066_category_migration", file)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def test_066_preserves_business_type_and_order_reporting_snapshot(actors):
    async with engine.connect() as db:
        tx = await db.begin()
        try:
            # Real pre-066 rehearsal in a rolled-back disposable database only.
            for table in TABLES:
                assert await db.scalar(text(f"SELECT count(*) FROM {table}")) == (
                    1 if table == "pricing_revision" else 0
                )
                await db.execute(text(f"DROP TABLE {table} CASCADE"))
            await db.execute(
                text(
                    "INSERT INTO orders(order_number,buyer_id,total_amount,item_count,status,currency,business_type_snapshot) VALUES('CATEGORY-SNAPSHOT',:buyer,1234,0,'delivered','LKR','Retail')"
                ),
                {"buyer": actors["integration-buyer"]},
            )
            before = await commercial_facts(db)

            def upgrade(connection):
                with Operations.context(MigrationContext.configure(connection)):
                    migration().upgrade()

            await db.run_sync(upgrade)
            assert await commercial_facts(db) == before
            assert await db.scalar(text("SELECT count(*) FROM customer_categories")) == 0
            assert await db.scalar(text("SELECT count(*) FROM buyer_price_categories")) == 0
            assert await db.scalar(text("SELECT version FROM pricing_revision WHERE id=1")) == 1
        finally:
            await tx.rollback()


async def test_unassigned_legacy_buyer_remains_base_priced(actors):
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM buyer_price_categories WHERE buyer_id=:buyer"),
                {"buyer": actors["integration-buyer"]},
            )
            == 0
        )
        row = (
            await db.execute(
                text(
                    "SELECT price,old_price,offer_price,offer_starts_at,offer_ends_at,active FROM products WHERE sku='INT-TEA'"
                )
            )
        ).one()
        product = SimpleNamespace(**row._mapping)
        snapshot = resolve_product_price(product, datetime.now(timezone.utc))
        assert snapshot.effective_price == product.price
        assert snapshot.is_scheduled_offer_active is False
        assert await db.scalar(text("SELECT count(*) FROM customer_categories")) == 0


async def test_category_code_unique_and_assignment_fk(actors):
    async with engine.begin() as db:
        cat = await category(db, actors["integration-admin"])
        await db.execute(
            text(
                "INSERT INTO buyer_price_categories(buyer_id,category_id,changed_by) VALUES(:buyer,:cat,:actor)"
            ),
            {
                "buyer": actors["integration-buyer"],
                "cat": cat,
                "actor": actors["integration-admin"],
            },
        )
        for statement, params in [
            (
                "INSERT INTO customer_categories(code,name,created_by,creation_operation_id,creation_request_hash) VALUES('TRADE_QA','Duplicate',:actor,:operation,repeat('b',64))",
                {"actor": actors["integration-admin"], "operation": uuid4()},
            ),
            (
                "UPDATE buyer_price_categories SET category_id=9223372036854775807,version=version+1 WHERE buyer_id=:buyer",
                {"buyer": actors["integration-buyer"]},
            ),
            (
                "INSERT INTO buyer_price_categories(buyer_id,category_id,changed_by) VALUES(9223372036854775807,:cat,:actor)",
                {"cat": cat, "actor": actors["integration-admin"]},
            ),
        ]:
            with pytest.raises(IntegrityError):
                async with db.begin_nested():
                    await db.execute(text(statement), params)
        # Explicit clearing retains a versioned row, rather than a delete.
        await db.execute(
            text(
                "UPDATE buyer_price_categories SET category_id=NULL,version=version+1 WHERE buyer_id=:buyer"
            ),
            {"buyer": actors["integration-buyer"]},
        )
        row = (
            await db.execute(
                text(
                    "SELECT category_id,version FROM buyer_price_categories WHERE buyer_id=:buyer"
                ),
                {"buyer": actors["integration-buyer"]},
            )
        ).one()
        assert tuple(row) == (None, 2)


@pytest.mark.parametrize(
    "change",
    [
        "lower",
        "space",
        "empty_name",
        "long_name",
        "locale_key",
        "locale_empty",
        "locale_number",
        "hash",
    ],
)
async def test_category_invalid_native_storage_has_no_row(actors, change):
    changes = {
        "lower": {"code": "trade"},
        "space": {"code": "TRADE X"},
        "empty_name": {"name": "   "},
        "long_name": {"name": "X" * 81},
        "locale_key": {"localized": json.dumps({"en": "Not accepted"})},
        "locale_empty": {"localized": json.dumps({"ta": " "})},
        "locale_number": {"localized": json.dumps({"si": 1})},
    }
    async with engine.begin() as db:
        with pytest.raises(DBAPIError) as error:
            async with db.begin_nested():
                if change == "hash":
                    await db.execute(
                        text(
                            "INSERT INTO customer_categories(code,name,created_by,creation_operation_id,creation_request_hash) VALUES('BAD_HASH','Synthetic',:actor,:operation,'not-a-hash')"
                        ),
                        {"actor": actors["integration-admin"], "operation": uuid4()},
                    )
                else:
                    await category(db, actors["integration-admin"], **changes[change])
        assert error.value.orig.sqlstate == ("22001" if change == "long_name" else "23514")
        assert await db.scalar(text("SELECT count(*) FROM customer_categories")) == 0


async def test_category_identity_inactive_retention_and_assignment_versions(actors):
    async with engine.begin() as db:
        cat = await category(
            db, actors["integration-admin"], localized=json.dumps({"ta": "சோதனை", "si": "පරීක්ෂණ"})
        )
        await db.execute(
            text("UPDATE customer_categories SET active=false,version=version+1 WHERE id=:id"),
            {"id": cat},
        )
        for sql in [
            "DELETE FROM customer_categories WHERE id=:id",
            "UPDATE customer_categories SET code='RENAMED',version=version+1 WHERE id=:id",
            "UPDATE customer_categories SET name='Changed without version' WHERE id=:id",
        ]:
            with pytest.raises(IntegrityError):
                async with db.begin_nested():
                    await db.execute(text(sql), {"id": cat})
        with pytest.raises(IntegrityError):
            async with db.begin_nested():
                await category(db, actors["integration-admin"])
        await db.execute(
            text(
                "INSERT INTO buyer_price_categories(buyer_id,category_id,changed_by) VALUES(:buyer,NULL,:actor)"
            ),
            {"buyer": actors["integration-buyer"], "actor": actors["integration-admin"]},
        )
        for sql in [
            "DELETE FROM buyer_price_categories WHERE buyer_id=:buyer",
            "UPDATE buyer_price_categories SET changed_at=NOW() WHERE buyer_id=:buyer",
            "UPDATE buyer_price_categories SET buyer_id=:actor,version=version+1 WHERE buyer_id=:buyer",
        ]:
            with pytest.raises(IntegrityError):
                async with db.begin_nested():
                    await db.execute(
                        text(sql),
                        {
                            "buyer": actors["integration-buyer"],
                            "actor": actors["integration-admin"],
                        },
                    )


async def test_pricing_revision_is_singleton_monotone_and_operations_append_only(actors):
    async with engine.begin() as db:
        await db.execute(text("UPDATE pricing_revision SET version=version+1 WHERE id=1"))
        for sql in [
            "DELETE FROM pricing_revision",
            "UPDATE pricing_revision SET version=1 WHERE id=1",
            "INSERT INTO pricing_revision(id,version) VALUES(2,1)",
        ]:
            with pytest.raises(IntegrityError):
                async with db.begin_nested():
                    await db.execute(text(sql))
        operation = uuid4()
        params = {
            "operation": operation,
            "actor": actors["integration-admin"],
            "buyer": actors["integration-buyer"],
        }
        await db.execute(
            text(
                "INSERT INTO pricing_operations(operation_id,actor_id,buyer_id,request_hash,result_json) VALUES(:operation,:actor,:buyer,repeat('c',64),'{}'::jsonb)"
            ),
            params,
        )
        for sql in [
            "DELETE FROM pricing_operations WHERE operation_id=:operation",
            "UPDATE pricing_operations SET result_json=jsonb_build_object('changed',true) WHERE operation_id=:operation",
        ]:
            with pytest.raises(IntegrityError):
                async with db.begin_nested():
                    await db.execute(text(sql), params)


async def test_066_application_rollback_preserves_commercial_facts_and_reupgrade(actors):
    async with engine.begin() as db:
        cat = await category(db, actors["integration-admin"])
        await db.execute(
            text(
                "INSERT INTO buyer_price_categories(buyer_id,category_id,changed_by) VALUES(:buyer,:cat,:actor)"
            ),
            {
                "buyer": actors["integration-buyer"],
                "cat": cat,
                "actor": actors["integration-admin"],
            },
        )
        await db.execute(text("UPDATE pricing_revision SET version=version+1 WHERE id=1"))
        before = {
            table: [
                tuple(row)
                for row in (await db.execute(text(f"SELECT * FROM {table} ORDER BY 1"))).all()
            ]
            for table in TABLES
        }

        def cycle(connection):
            with Operations.context(MigrationContext.configure(connection)):
                module = migration()
                module.downgrade()
                module.upgrade()
                module.upgrade()

        await db.run_sync(cycle)
        after = {
            table: [
                tuple(row)
                for row in (await db.execute(text(f"SELECT * FROM {table} ORDER BY 1"))).all()
            ]
            for table in TABLES
        }
        assert after == before


def category_body(**changes):
    return {
        "operation_id": str(uuid4()),
        "code": "TRADE_QA",
        "name": "Synthetic commercial segment",
        "localized": {"ta": "சோதனை", "si": "පරීක්ෂණ"},
        **changes,
    }


async def create_http(client, **changes):
    response = await client.post(CATEGORY_URL, headers=ADMIN_AUTH, json=category_body(**changes))
    assert (
        response.status_code == 200 and response.headers["cache-control"] == "private, no-store"
    ), response.text
    return response.json()


async def category_facts():
    async with engine.connect() as db:
        return {
            table: [
                tuple(row)
                for row in (await db.execute(text(f"SELECT * FROM {table} ORDER BY 1"))).all()
            ]
            for table in (*TABLES, "audit_events")
        }


async def test_category_create_and_original_replay_do_not_change_profiles_or_prices(api_client):
    await assign_role(MANAGE)
    async with engine.connect() as db:
        before = await commercial_facts(db, include_activity=False)
    body = category_body(code=" trade_qa ", name=" Synthetic commercial segment ")
    first = await api_client.post(CATEGORY_URL, headers=ADMIN_AUTH, json=body)
    assert first.status_code == 200, first.text
    result = first.json()
    assert result["version"] == 1 and result["replayed"] is False
    changed = await api_client.patch(
        f"{CATEGORY_URL}/{result['id']}",
        headers=ADMIN_AUTH,
        json={"expected_version": 1, "name": "Renamed commercial segment"},
    )
    assert changed.status_code == 200 and changed.json()["version"] == 2, changed.text
    snapshot = await category_facts()
    replay = await api_client.post(
        CATEGORY_URL,
        headers=ADMIN_AUTH,
        json={**body, "code": "TRADE_QA", "name": "Synthetic commercial segment"},
    )
    assert replay.status_code == 200 and replay.json() == {**result, "replayed": True}, replay.text
    assert await category_facts() == snapshot
    async with engine.connect() as db:
        assert await commercial_facts(db, include_activity=False) == before
        assert await db.scalar(text("SELECT count(*) FROM buyer_price_categories")) == 0
        assert await db.scalar(text("SELECT version FROM pricing_revision WHERE id=1")) == 3


async def test_category_same_value_patch_is_noop(api_client):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    before = await category_facts()
    response = await api_client.patch(
        f"{CATEGORY_URL}/{created['id']}",
        headers=ADMIN_AUTH,
        json={
            "expected_version": 1,
            "name": " Synthetic commercial segment ",
            "active": True,
            "localized": {"ta": "சோதனை", "si": "පරීක්ෂණ"},
        },
    )
    assert response.status_code == 200 and response.json() == {
        "id": created["id"],
        "version": 1,
        "status": "noop",
    }, response.text
    assert await category_facts() == before


async def test_category_stale_patch_no_effect(api_client):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    good = await api_client.patch(
        f"{CATEGORY_URL}/{created['id']}",
        headers=ADMIN_AUTH,
        json={"expected_version": 1, "active": False},
    )
    assert good.status_code == 200, good.text
    before = await category_facts()
    stale = await api_client.patch(
        f"{CATEGORY_URL}/{created['id']}",
        headers=ADMIN_AUTH,
        json={"expected_version": 1, "active": True},
    )
    assert stale.status_code == 409 and stale.json()["code"] == "VERSION_CONFLICT", stale.text
    assert await category_facts() == before
    visible = await api_client.get(CATEGORY_URL, headers=ADMIN_AUTH)
    all_rows = await api_client.get(
        CATEGORY_URL, headers=ADMIN_AUTH, params={"include_inactive": "true"}
    )
    assert visible.json()["rows"] == [] and all_rows.json()["rows"][0]["active"] is False


async def test_category_archive_requires_assignments_and_rules_cleared(api_client, actors):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    params = {
        "buyer": actors["integration-buyer"],
        "cat": int(created["id"]),
        "actor": actors["integration-admin"],
    }
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO buyer_price_categories(buyer_id,category_id,changed_by) VALUES(:buyer,:cat,:actor)"
            ),
            params,
        )
    body = {"expected_version": 1, "active": False}
    before = await category_facts()
    denied = await api_client.patch(
        f"{CATEGORY_URL}/{created['id']}", headers=ADMIN_AUTH, json=body
    )
    assert denied.status_code == 409 and denied.json()["code"] == "CATEGORY_IN_USE", denied.text
    assert await category_facts() == before
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE buyer_price_categories SET category_id=NULL,version=version+1 WHERE buyer_id=:buyer"
            ),
            params,
        )
        from .test_internal_context_pricing import rule

        await rule(db, actors["integration-admin"], category_id=int(created["id"]))

    before = await category_facts()
    denied = await api_client.patch(
        f"{CATEGORY_URL}/{created['id']}", headers=ADMIN_AUTH, json=body
    )
    assert denied.status_code == 409 and denied.json()["code"] == "CATEGORY_IN_USE", denied.text
    assert await category_facts() == before
    async with engine.begin() as db:
        await db.execute(text("UPDATE customer_price_rules SET active=false,version=version+1"))
    response = await api_client.patch(
        f"{CATEGORY_URL}/{created['id']}", headers=ADMIN_AUTH, json=body
    )
    assert response.status_code == 200 and response.json()["version"] == 2, response.text


async def test_catalog_staff_cannot_manage_customer_categories(api_client, monkeypatch):
    token = install_real_verifier(monkeypatch)
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE portal_users SET role='catalog_staff',access_role_id=(SELECT id FROM access_roles WHERE key='system_catalog_staff') WHERE auth_user_id='integration-admin'"
            )
        )
    headers = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="catalog_staff", mfa=True)
    }
    before = await category_facts()
    response = await api_client.post(CATEGORY_URL, headers=headers, json=category_body())
    assert response.status_code == 403, response.text
    assert await category_facts() == before


@pytest.mark.parametrize("failure", ["audit", "commit"])
@pytest.mark.parametrize("action", ["create", "patch"])
async def test_category_audit_commit_failure_rolls_back_definition_and_revision(
    api_client, monkeypatch, failure, action
):
    from app.modules.administration import customer_category_service
    from sqlalchemy.ext.asyncio import AsyncSession

    await assign_role(MANAGE)
    identity = None
    if action == "patch":
        identity = (await create_http(api_client))["id"]
    before = await category_facts()

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic category finalization failure")

    monkeypatch.setattr(
        customer_category_service if failure == "audit" else AsyncSession,
        "record_event" if failure == "audit" else "commit",
        fail,
    )
    if action == "create":
        response = await api_client.post(CATEGORY_URL, headers=ADMIN_AUTH, json=category_body())
    else:
        response = await api_client.patch(
            f"{CATEGORY_URL}/{identity}",
            headers=ADMIN_AUTH,
            json={"expected_version": 1, "name": "A changed category label"},
        )
    assert response.status_code == 500, response.text
    assert "Synthetic category finalization failure" not in response.text
    assert await category_facts() == before


async def test_two_category_creators_same_code_commit_one_revision_bump(api_client):
    await assign_role(MANAGE)
    responses = await asyncio.gather(
        *[api_client.post(CATEGORY_URL, headers=ADMIN_AUTH, json=category_body()) for _ in range(2)]
    )
    assert sorted(r.status_code for r in responses) == [200, 409], [
        (r.status_code, r.text) for r in responses
    ]
    assert (
        next(r for r in responses if r.status_code == 409).json()["code"] == "CATEGORY_CODE_EXISTS"
    )
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM customer_categories")) == 1
        assert await db.scalar(text("SELECT version FROM pricing_revision WHERE id=1")) == 2
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='customer_category_created'"
                )
            )
            == 1
        )


async def test_same_category_uuid_concurrent_replay_is_original_receipt(api_client):
    await assign_role(MANAGE)
    body = category_body()
    responses = await asyncio.gather(
        *[api_client.post(CATEGORY_URL, headers=ADMIN_AUTH, json=body) for _ in range(2)]
    )
    assert [r.status_code for r in responses] == [200, 200], [r.text for r in responses]
    assert sorted(r.json()["replayed"] for r in responses) == [False, True]
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM customer_categories")) == 1
        assert await db.scalar(text("SELECT version FROM pricing_revision WHERE id=1")) == 2


@pytest.mark.parametrize("boundary", ["permission", "session", "body", "actor"])
async def test_category_replay_requires_current_authority_and_original_actor_body(
    api_client, monkeypatch, boundary
):
    await assign_role(MANAGE)
    body = category_body()
    original = await api_client.post(CATEGORY_URL, headers=ADMIN_AUTH, json=body)
    assert original.status_code == 200, original.text
    headers = ADMIN_AUTH
    if boundary == "permission":
        await assign_role(["buyers.read"])
    elif boundary == "session":
        async with engine.begin() as db:
            await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    elif boundary == "body":
        body = {**body, "name": "Different semantic category label"}
    else:
        import time

        token = install_real_verifier(monkeypatch)
        now = int(time.time())
        headers = {
            "Authorization": "Bearer "
            + token(
                "integration-super",
                "integration-super-session",
                role="super_admin",
                mfa=True,
                super_admin_elevated=True,
                super_admin_elevated_at=now,
                super_admin_elevated_until=now + 3600,
            )
        }
    before = await category_facts()
    response = await api_client.post(CATEGORY_URL, headers=headers, json=body)
    if boundary in {"permission", "session"}:
        assert response.status_code in {401, 403}, response.text
    else:
        assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT", (
            response.text
        )
    assert await category_facts() == before


async def test_category_reader_has_bounded_literal_search_without_write_authority(api_client):
    await assign_role(MANAGE)
    for code, name in [
        ("ONE", "Literal % match"),
        ("TWO", "Literal _ match"),
        ("THREE", "Other segment"),
    ]:
        await create_http(api_client, code=code, name=name)
    await assign_role(["buyers.read"])
    before = await category_facts()
    response = await api_client.get(
        CATEGORY_URL, headers=ADMIN_AUTH, params={"search": "%", "limit": 1}
    )
    assert (
        response.status_code == 200 and response.headers["cache-control"] == "private, no-store"
    ), response.text
    assert response.json()["total_count"] == 1 and response.json()["rows"][0]["code"] == "ONE"
    response = await api_client.get(
        CATEGORY_URL, headers=ADMIN_AUTH, params={"search": "_", "limit": 1}
    )
    assert response.json()["total_count"] == 1 and response.json()["rows"][0]["code"] == "TWO"
    denied = await api_client.post(
        CATEGORY_URL, headers=ADMIN_AUTH, json=category_body(code="READER")
    )
    assert denied.status_code == 403, denied.text
    assert await category_facts() == before


@pytest.mark.parametrize(
    "invalid",
    ["id", "patch_null", "empty_patch", "immutable_code", "bad_uuid", "private_text", "filter"],
)
async def test_category_private_input_is_strict_and_never_echoed(api_client, invalid):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    before = await category_facts()
    if invalid == "filter":
        response = await api_client.get(CATEGORY_URL, headers=ADMIN_AUTH, params={"limit": 101})
    elif invalid == "bad_uuid":
        response = await api_client.post(
            CATEGORY_URL,
            headers=ADMIN_AUTH,
            json=category_body(operation_id="11111111-1111-4111-8111-11111111111A"),
        )
    elif invalid == "private_text":
        response = await api_client.post(
            CATEGORY_URL,
            headers=ADMIN_AUTH,
            json=category_body(name="PRIVATE-VALIDATION-" + "x" * 90),
        )
    else:
        body = {"expected_version": 1, "name": "Changed label"}
        if invalid == "patch_null":
            body["localized"] = None
        if invalid == "empty_patch":
            body = {"expected_version": 1}
        if invalid == "immutable_code":
            body["code"] = "RENAMED"
        response = await api_client.patch(
            f"{CATEGORY_URL}/{'01' if invalid == 'id' else created['id']}",
            headers=ADMIN_AUTH,
            json=body,
        )
    assert response.status_code == 422 and response.json()["code"] == "INPUT_INVALID", response.text
    assert "PRIVATE-VALIDATION" not in response.text
    assert await category_facts() == before


async def test_category_writes_wait_on_pricing_fence_before_category_row_lock(api_client):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    async with engine.connect() as holder:
        tx = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        tasks = [
            asyncio.create_task(
                api_client.patch(
                    f"{CATEGORY_URL}/{created['id']}",
                    headers=ADMIN_AUTH,
                    json={"expected_version": 1, "name": name},
                )
            )
            for name in ["Concurrent first category name", "Concurrent second category name"]
        ]
        try:
            for _ in range(100):
                async with engine.connect() as observer:
                    waits = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%pg_advisory_xact_lock%'"
                        )
                    )
                if waits >= 2:
                    break
                await asyncio.sleep(0.01)
            assert waits >= 2, "both category writers must wait on the shared pricing boundary"
            async with engine.begin() as probe:
                assert await probe.scalar(
                    text("SELECT id FROM customer_categories WHERE id=:id FOR UPDATE NOWAIT"),
                    {"id": int(created["id"])},
                ) == int(created["id"])
            await tx.commit()
            results = await asyncio.gather(*tasks)
        finally:
            if tx.is_active:
                await tx.rollback()
            await asyncio.gather(*tasks, return_exceptions=True)
    assert sorted(r.status_code for r in results) == [200, 409], [
        (r.status_code, r.text) for r in results
    ]
    assert next(r for r in results if r.status_code == 409).json()["code"] == "VERSION_CONFLICT"
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT version FROM pricing_revision WHERE id=1")) == 3


@pytest.mark.parametrize("method", ["create", "patch"])
async def test_category_support_session_cannot_write_with_target_permission(
    api_client, actors, monkeypatch, method
):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    token = install_real_verifier(monkeypatch)
    async with engine.connect() as db:
        operator = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
    grant = str(uuid4())
    async with engine.begin() as db:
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
    headers = {
        "Authorization": "Bearer "
        + token(
            "integration-admin",
            "integration-super-session",
            role="admin",
            mfa=True,
            support_session_id=grant,
            support_actor_id=operator,
            support_target_id=actors["integration-admin"],
            support_role="admin",
            super_admin_elevated=False,
        )
    }
    before = await category_facts()
    if method == "create":
        response = await api_client.post(
            CATEGORY_URL, headers=headers, json=category_body(code="SUPPORT")
        )
    else:
        response = await api_client.patch(
            f"{CATEGORY_URL}/{created['id']}",
            headers=headers,
            json={"expected_version": 1, "name": "Support changed label"},
        )
    assert (
        response.status_code == 403
        and response.json()["code"] == "SUPPORT_REPORTING_ACTION_FORBIDDEN"
    ), response.text
    assert await category_facts() == before


async def test_category_create_cannot_reuse_an_assignment_operation_uuid(api_client, actors):
    await assign_role(MANAGE)
    operation = uuid4()
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO pricing_operations(operation_id,actor_id,buyer_id,request_hash,result_json) VALUES(:operation,:actor,:buyer,repeat('d',64),'{}'::jsonb)"
            ),
            {
                "operation": operation,
                "actor": actors["integration-admin"],
                "buyer": actors["integration-buyer"],
            },
        )
    before = await category_facts()
    response = await api_client.post(
        CATEGORY_URL, headers=ADMIN_AUTH, json=category_body(operation_id=str(operation))
    )
    assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT", (
        response.text
    )
    assert await category_facts() == before


def assignment_body(category_id, version=0, **changes):
    return {
        "operation_id": str(uuid4()),
        "category_id": category_id,
        "expected_version": version,
        "reason": "Explicit synthetic commercial assignment",
        **changes,
    }


def assignment_url(buyer):
    return f"/api/v1/admin/buyers/{buyer}/price-category"


async def assign_http(client, buyer, body):
    response = await client.put(assignment_url(buyer), headers=ADMIN_AUTH, json=body)
    assert (
        response.status_code == 200 and response.headers["cache-control"] == "private, no-store"
    ), response.text
    return response.json()


async def test_absent_assignment_get_is_version_zero_and_never_creates_a_mapping(
    api_client, actors
):
    await assign_role(MANAGE)
    before = await category_facts()
    response = await api_client.get(assignment_url(actors["integration-buyer"]), headers=ADMIN_AUTH)
    assert (
        response.status_code == 200 and response.headers["cache-control"] == "private, no-store"
    ), response.text
    result = response.json()
    assert (
        result["version"] == 0
        and result["category_id"] is None
        and result["category"] is None
        and result["changed_at"] is None
        and result["changed_by"] is None
        and result["eligible"] is True
    )
    assert await category_facts() == before
    created = await create_http(api_client)
    before = await category_facts()
    rejected = await api_client.put(
        assignment_url(actors["integration-buyer"]),
        headers=ADMIN_AUTH,
        json=assignment_body(created["id"], 1),
    )
    assert rejected.status_code == 409 and rejected.json()["code"] == "VERSION_CONFLICT", (
        rejected.text
    )
    assert await category_facts() == before


async def test_category_assignment_does_not_change_existing_order_prices(api_client, actors):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    async with engine.begin() as db:
        order = await db.scalar(
            text(
                "INSERT INTO orders(order_number,buyer_id,total_amount,item_count,status,currency,business_type_snapshot) VALUES('ASSIGN-SNAPSHOT',:buyer,500,1,'delivered','LKR','Historical reporting segment') RETURNING id"
            ),
            {"buyer": actors["integration-buyer"]},
        )
        await db.execute(
            text(
                "INSERT INTO order_items(order_id,product_id,quantity,unit_price,price_unit,pieces_per_unit,fulfilled_quantity,fulfilled_quantity_explicit) SELECT :order,id,5,100,'each',1,5,true FROM products WHERE sku='INT-TEA'"
            ),
            {"order": order},
        )
        before = await commercial_facts(db, include_activity=False)
    result = await assign_http(
        api_client, actors["integration-buyer"], assignment_body(created["id"])
    )
    assert (
        result["status"] == "assigned"
        and result["version"] == 1
        and result["pricing_revision"] == 3
    )
    async with engine.connect() as db:
        assert await commercial_facts(db, include_activity=False) == before
    current = (
        await api_client.get(assignment_url(actors["integration-buyer"]), headers=ADMIN_AUTH)
    ).json()
    assert (
        current["category_id"] == created["id"]
        and current["category"]["code"] == "TRADE_QA"
        and current["version"] == 1
    )
    assert not any(
        field in current
        for field in ["email", "phone", "auth_user_id", "business_type", "sales_owner_id"]
    )


async def test_assignment_clear_and_exact_replay(api_client, actors):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    body = assignment_body(created["id"])
    original = await assign_http(api_client, actors["integration-buyer"], body)
    clear = assignment_body(None, 1)
    cleared = await assign_http(api_client, actors["integration-buyer"], clear)
    assert (
        cleared["category_id"] is None
        and cleared["status"] == "cleared"
        and cleared["version"] == 2
        and cleared["pricing_revision"] == 4
    )
    before = await category_facts()
    assert await assign_http(api_client, actors["integration-buyer"], body) == {
        **original,
        "replayed": True,
    }
    assert await assign_http(api_client, actors["integration-buyer"], clear) == {
        **cleared,
        "replayed": True,
    }
    assert await category_facts() == before
    current = (
        await api_client.get(assignment_url(actors["integration-buyer"]), headers=ADMIN_AUTH)
    ).json()
    assert current["category_id"] is None and current["version"] == 2


async def test_assignment_noop_preserves_rows_and_revision_but_seals_original_receipt(
    api_client, actors
):
    await assign_role(MANAGE)
    body = assignment_body(None)
    original = await assign_http(api_client, actors["integration-buyer"], body)
    assert (
        original["status"] == "noop"
        and original["version"] == 0
        and original["pricing_revision"] == 1
        and original["changed_by"] is None
    )
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM buyer_price_categories")) == 0
        assert await db.scalar(text("SELECT count(*) FROM pricing_operations")) == 1
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='buyer_price_category_changed'"
                )
            )
            == 0
        )
    created = await create_http(api_client)
    first = await assign_http(
        api_client, actors["integration-buyer"], assignment_body(created["id"])
    )
    assert first["version"] == 1
    before = await category_facts()
    assert await assign_http(api_client, actors["integration-buyer"], body) == {
        **original,
        "replayed": True,
    }
    assert await category_facts() == before
    same = await assign_http(
        api_client, actors["integration-buyer"], assignment_body(created["id"], 1)
    )
    assert same["status"] == "noop" and same["version"] == 1 and same["pricing_revision"] == 3


@pytest.mark.parametrize(
    "target",
    [
        "pending",
        "suspended",
        "disabled",
        "admin",
        "catalog_staff",
        "super_admin",
        "inactive_category",
        "missing_category",
    ],
)
async def test_inactive_or_nonbuyer_assignment_denied(api_client, actors, target):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    if target == "inactive_category":
        archived = await api_client.patch(
            f"{CATEGORY_URL}/{created['id']}",
            headers=ADMIN_AUTH,
            json={"expected_version": 1, "active": False},
        )
        assert archived.status_code == 200, archived.text
    elif target == "missing_category":
        created = {**created, "id": "9223372036854775807"}
    else:
        role = target if target in {"admin", "catalog_staff", "super_admin"} else "buyer"
        status = target if role == "buyer" else "active"
        async with engine.begin() as db:
            await db.execute(
                text(
                    "UPDATE portal_users SET role=:role,status=:status,access_role_id=(SELECT id FROM access_roles WHERE key=:role_key) WHERE id=:buyer"
                ),
                {
                    "role": role,
                    "role_key": "system_" + role,
                    "status": status,
                    "buyer": actors["integration-buyer"],
                },
            )
    before = await category_facts()
    response = await api_client.put(
        assignment_url(actors["integration-buyer"]),
        headers=ADMIN_AUTH,
        json=assignment_body(created["id"]),
    )
    code = "CATEGORY_TARGET_INVALID" if target.endswith("category") else "CATEGORY_BUYER_INELIGIBLE"
    assert response.status_code == 422 and response.json()["code"] == code, response.text
    assert await category_facts() == before


async def test_disabled_buyer_retains_category_read_history_but_new_assignment_is_denied(
    api_client, actors
):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    body = assignment_body(created["id"])
    original = await assign_http(api_client, actors["integration-buyer"], body)
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE portal_users SET status='disabled' WHERE id=:buyer"),
            {"buyer": actors["integration-buyer"]},
        )
    read = (
        await api_client.get(assignment_url(actors["integration-buyer"]), headers=ADMIN_AUTH)
    ).json()
    assert (
        read["category_id"] == created["id"]
        and read["version"] == 1
        and read["eligible"] is False
        and read["buyer_status"] == "disabled"
    )
    before = await category_facts()
    assert await assign_http(api_client, actors["integration-buyer"], body) == {
        **original,
        "replayed": True,
    }
    denied = await api_client.put(
        assignment_url(actors["integration-buyer"]),
        headers=ADMIN_AUTH,
        json=assignment_body(None, 1),
    )
    assert denied.status_code == 422 and denied.json()["code"] == "CATEGORY_BUYER_INELIGIBLE", (
        denied.text
    )
    assert await category_facts() == before


async def test_assignment_race_has_one_version_winner(api_client, actors):
    await assign_role(MANAGE)
    first = await create_http(api_client)
    second = await create_http(api_client, code="SECOND")
    async with engine.connect() as holder:
        tx = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        tasks = [
            asyncio.create_task(
                api_client.put(
                    assignment_url(actors["integration-buyer"]),
                    headers=ADMIN_AUTH,
                    json=assignment_body(category),
                )
            )
            for category in [first["id"], second["id"]]
        ]
        try:
            for _ in range(100):
                async with engine.connect() as observer:
                    waits = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%pg_advisory_xact_lock%'"
                        )
                    )
                if waits >= 2:
                    break
                await asyncio.sleep(0.01)
            assert waits >= 2
            # No buyer/assignment row lock before the held pricing fence.
            async with engine.begin() as probe:
                assert (
                    await probe.scalar(
                        text("SELECT id FROM portal_users WHERE id=:buyer FOR UPDATE NOWAIT"),
                        {"buyer": actors["integration-buyer"]},
                    )
                    == actors["integration-buyer"]
                )
            await tx.commit()
            responses = await asyncio.gather(*tasks)
        finally:
            if tx.is_active:
                await tx.rollback()
            await asyncio.gather(*tasks, return_exceptions=True)
    assert sorted(r.status_code for r in responses) == [200, 409], [
        (r.status_code, r.text) for r in responses
    ]
    assert next(r for r in responses if r.status_code == 409).json()["code"] == "VERSION_CONFLICT"
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM buyer_price_categories")) == 1
        assert await db.scalar(text("SELECT count(*) FROM pricing_operations")) == 1
        assert await db.scalar(text("SELECT version FROM pricing_revision WHERE id=1")) == 4


@pytest.mark.parametrize("boundary", ["permission", "password", "session"])
async def test_revoke_permission_while_waiting_on_fence_prevents_assignment(
    api_client, actors, boundary
):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    async with engine.connect() as holder:
        tx = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        task = asyncio.create_task(
            api_client.put(
                assignment_url(actors["integration-buyer"]),
                headers=ADMIN_AUTH,
                json=assignment_body(created["id"]),
            )
        )
        try:
            for _ in range(100):
                async with engine.connect() as observer:
                    waits = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%pg_advisory_xact_lock%'"
                        )
                    )
                if waits:
                    break
                await asyncio.sleep(0.01)
            assert waits
            # A canonical exclusive-policy revocation serializes behind the held
            # shared policy lock. Simulate externally committed authoritative
            # change directly here to prove post-wait revalidation too.
            if boundary == "permission":
                await assign_role(["buyers.read"])
            else:
                async with engine.begin() as db:
                    if boundary == "password":
                        await db.execute(
                            text(
                                "UPDATE portal_users SET password_change_required=true WHERE auth_user_id='integration-admin'"
                            )
                        )
                    else:
                        await db.execute(
                            text("DELETE FROM auth_sessions WHERE id='integration-admin-session'")
                        )
            before = await category_facts()
        finally:
            await tx.rollback()
            response = await task
    assert response.status_code in {401, 403}, response.text
    assert await category_facts() == before


@pytest.mark.parametrize("failure", ["audit", "commit"])
async def test_assignment_finalization_failure_rolls_back_mapping_revision_and_receipt(
    api_client, actors, monkeypatch, failure
):
    from app.modules.administration import customer_category_service
    from sqlalchemy.ext.asyncio import AsyncSession

    await assign_role(MANAGE)
    created = await create_http(api_client)
    before = await category_facts()

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic assignment finalization failure")

    monkeypatch.setattr(
        customer_category_service if failure == "audit" else AsyncSession,
        "record_event" if failure == "audit" else "commit",
        fail,
    )
    response = await api_client.put(
        assignment_url(actors["integration-buyer"]),
        headers=ADMIN_AUTH,
        json=assignment_body(created["id"]),
    )
    assert response.status_code == 500, response.text
    assert "Synthetic assignment finalization failure" not in response.text
    assert await category_facts() == before


@pytest.mark.parametrize("change", ["body", "buyer", "category_uuid", "permission", "session"])
async def test_assignment_operation_scope_and_current_replay_authority(api_client, actors, change):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    buyer = actors["integration-buyer"]
    body = assignment_body(created["id"])
    await assign_http(api_client, buyer, body)
    if change == "body":
        body = {**body, "reason": "A different assignment reason"}
    elif change == "buyer":
        buyer = actors["integration-admin"]
    elif change == "category_uuid":
        body = assignment_body(None, 1, operation_id=created["operation_id"])
    elif change == "permission":
        await assign_role(["buyers.read"])
    else:
        async with engine.begin() as db:
            await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    before = await category_facts()
    response = await api_client.put(assignment_url(buyer), headers=ADMIN_AUTH, json=body)
    if change in {"permission", "session"}:
        assert response.status_code in {401, 403}, response.text
    else:
        assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT", (
            response.text
        )
    assert await category_facts() == before


@pytest.mark.parametrize(
    "invalid",
    [
        "omitted",
        "number",
        "boolean",
        "leading_zero",
        "too_large",
        "version_bool",
        "reason",
        "extra",
        "path",
    ],
)
async def test_assignment_private_inputs_are_strict_and_sanitized(api_client, actors, invalid):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    body = assignment_body(created["id"])
    if invalid == "omitted":
        body.pop("category_id")
    elif invalid == "number":
        body["category_id"] = 1
    elif invalid == "boolean":
        body["category_id"] = True
    elif invalid == "leading_zero":
        body["category_id"] = "01"
    elif invalid == "too_large":
        body["category_id"] = "9223372036854775808"
    elif invalid == "version_bool":
        body["expected_version"] = False
    elif invalid == "reason":
        body["reason"] = "PRIVATE-REASON-" + "x" * 501
    elif invalid == "extra":
        body["business_type"] = "PRIVATE-EXTRA"
    before = await category_facts()
    response = await api_client.put(
        assignment_url("01" if invalid == "path" else actors["integration-buyer"]),
        headers=ADMIN_AUTH,
        json=body,
    )
    assert response.status_code == 422 and response.json()["code"] == "INPUT_INVALID", response.text
    assert "PRIVATE-" not in response.text
    assert await category_facts() == before


async def test_assignment_reader_pins_mapping_and_revision_under_shared_pricing_fence(
    api_client, actors, monkeypatch
):
    from app.modules.administration import customer_category_service

    await assign_role(MANAGE)
    first = await create_http(api_client)
    second = await create_http(api_client, code="SECOND")
    original = await assign_http(
        api_client, actors["integration-buyer"], assignment_body(first["id"])
    )
    assert original["pricing_revision"] == 4
    scope_read = asyncio.Event()
    finish_read = asyncio.Event()
    native = customer_category_service._pricing_version

    async def pause(db):
        if not scope_read.is_set():
            scope_read.set()
            await finish_read.wait()
        return await native(db)

    monkeypatch.setattr(customer_category_service, "_pricing_version", pause)
    reader = asyncio.create_task(
        api_client.get(assignment_url(actors["integration-buyer"]), headers=ADMIN_AUTH)
    )
    writer = None
    try:
        await asyncio.wait_for(scope_read.wait(), 3)
        writer = asyncio.create_task(
            api_client.put(
                assignment_url(actors["integration-buyer"]),
                headers=ADMIN_AUTH,
                json=assignment_body(second["id"], 1),
            )
        )
        for _ in range(100):
            async with engine.connect() as observer:
                waits = await observer.scalar(
                    text(
                        "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%pg_advisory_xact_lock(%'"
                    )
                )
            if waits:
                break
            await asyncio.sleep(0.01)
        assert waits, "a category writer must not change context halfway through this read"
    finally:
        finish_read.set()
        result = await reader
        if writer is not None:
            written = await writer
    assert (
        result.status_code == 200
        and result.json()["category_id"] == first["id"]
        and result.json()["version"] == 1
        and result.json()["pricing_revision"] == 4
    ), result.text
    assert (
        written.status_code == 200
        and written.json()["category_id"] == second["id"]
        and written.json()["version"] == 2
        and written.json()["pricing_revision"] == 5
    ), written.text


async def test_assignment_same_uuid_concurrent_requests_commit_once(api_client, actors):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    body = assignment_body(created["id"])
    responses = await asyncio.gather(
        *[
            api_client.put(
                assignment_url(actors["integration-buyer"]), headers=ADMIN_AUTH, json=body
            )
            for _ in range(2)
        ]
    )
    assert [r.status_code for r in responses] == [200, 200], [r.text for r in responses]
    assert sorted(r.json()["replayed"] for r in responses) == [False, True]
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM buyer_price_categories")) == 1
        assert await db.scalar(text("SELECT count(*) FROM pricing_operations")) == 1
        assert await db.scalar(text("SELECT version FROM pricing_revision WHERE id=1")) == 3
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='buyer_price_category_changed'"
                )
            )
            == 1
        )


async def test_assignment_replay_does_not_disclose_another_actors_receipt(
    api_client, actors, monkeypatch
):
    import time

    await assign_role(MANAGE)
    created = await create_http(api_client)
    body = assignment_body(created["id"])
    await assign_http(api_client, actors["integration-buyer"], body)
    token = install_real_verifier(monkeypatch)
    now = int(time.time())
    headers = {
        "Authorization": "Bearer "
        + token(
            "integration-super",
            "integration-super-session",
            role="super_admin",
            mfa=True,
            super_admin_elevated=True,
            super_admin_elevated_at=now,
            super_admin_elevated_until=now + 3600,
        )
    }
    before = await category_facts()
    response = await api_client.put(
        assignment_url(actors["integration-buyer"]), headers=headers, json=body
    )
    assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT", (
        response.text
    )
    assert "changed_by" not in response.json()
    assert await category_facts() == before


async def test_assignment_support_session_cannot_write_even_with_manager_target(
    api_client, actors, monkeypatch
):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    token = install_real_verifier(monkeypatch)
    grant = str(uuid4())
    async with engine.begin() as db:
        operator = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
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
    headers = {
        "Authorization": "Bearer "
        + token(
            "integration-admin",
            "integration-super-session",
            role="admin",
            mfa=True,
            support_session_id=grant,
            support_actor_id=operator,
            support_target_id=actors["integration-admin"],
            support_role="admin",
            super_admin_elevated=False,
        )
    }
    before = await category_facts()
    response = await api_client.put(
        assignment_url(actors["integration-buyer"]),
        headers=headers,
        json=assignment_body(created["id"]),
    )
    assert (
        response.status_code == 403
        and response.json()["code"] == "SUPPORT_REPORTING_ACTION_FORBIDDEN"
    ), response.text
    assert await category_facts() == before


async def test_catalog_only_staff_cannot_read_buyer_price_assignment(
    api_client, actors, monkeypatch
):
    token = install_real_verifier(monkeypatch)
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE portal_users SET role='catalog_staff',access_role_id=(SELECT id FROM access_roles WHERE key='system_catalog_staff') WHERE auth_user_id='integration-admin'"
            )
        )
    headers = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="catalog_staff", mfa=True)
    }
    before = await category_facts()
    response = await api_client.get(assignment_url(actors["integration-buyer"]), headers=headers)
    assert response.status_code == 403, response.text
    assert "category_id" not in response.json()
    assert await category_facts() == before


async def test_assignment_reader_cannot_put_or_fetch_nonbuyer_directory_data(api_client, actors):
    await assign_role(["buyers.read"])
    before = await category_facts()
    read = await api_client.get(assignment_url(actors["integration-buyer"]), headers=ADMIN_AUTH)
    assert read.status_code == 200 and read.json()["version"] == 0, read.text
    nonbuyer = await api_client.get(assignment_url(actors["integration-admin"]), headers=ADMIN_AUTH)
    assert nonbuyer.status_code == 404, nonbuyer.text
    denied = await api_client.put(
        assignment_url(actors["integration-buyer"]), headers=ADMIN_AUTH, json=assignment_body(None)
    )
    assert denied.status_code == 403, denied.text
    assert await category_facts() == before


async def test_assignment_and_category_archive_cannot_commit_an_inactive_mapping(
    api_client, actors
):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    async with engine.connect() as holder:
        tx = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        tasks = [
            asyncio.create_task(
                api_client.put(
                    assignment_url(actors["integration-buyer"]),
                    headers=ADMIN_AUTH,
                    json=assignment_body(created["id"]),
                )
            ),
            asyncio.create_task(
                api_client.patch(
                    f"{CATEGORY_URL}/{created['id']}",
                    headers=ADMIN_AUTH,
                    json={"expected_version": 1, "active": False},
                )
            ),
        ]
        try:
            for _ in range(100):
                async with engine.connect() as observer:
                    waits = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%pg_advisory_xact_lock%'"
                        )
                    )
                if waits >= 2:
                    break
                await asyncio.sleep(0.01)
            assert waits >= 2
            await tx.commit()
            responses = await asyncio.gather(*tasks)
        finally:
            if tx.is_active:
                await tx.rollback()
            await asyncio.gather(*tasks, return_exceptions=True)
    assert sorted(r.status_code for r in responses) in [[200, 409], [200, 422]], [
        (r.status_code, r.text) for r in responses
    ]
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM buyer_price_categories b JOIN customer_categories c ON c.id=b.category_id WHERE NOT c.active"
                )
            )
            == 0
        )
        assert await db.scalar(text("SELECT version FROM pricing_revision WHERE id=1")) == 3


async def test_pricing_buyer_picker_is_minimal_bounded_and_private(api_client, actors):
    await assign_role(["buyers.read"])
    response = await api_client.get(f"{CATEGORY_URL}/buyers", headers=ADMIN_AUTH)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    data = response.json()
    assert data["page"] == 1 and data["limit"] == 25
    assert all(set(row) == {"id", "business_name"} for row in data["rows"])
    assert str(actors["integration-buyer"]) in [row["id"] for row in data["rows"]]
    assert str(actors["integration-admin"]) not in [row["id"] for row in data["rows"]]
    by_id = await api_client.get(
        f"{CATEGORY_URL}/buyers",
        headers=ADMIN_AUTH,
        params={"search": str(actors["integration-buyer"]), "limit": 1},
    )
    assert by_id.status_code == 200 and by_id.json()["rows"][0]["id"] == str(
        actors["integration-buyer"]
    )
    empty = await api_client.get(f"{CATEGORY_URL}/buyers?page=2147483647", headers=ADMIN_AUTH)
    assert empty.status_code == 200 and empty.json()["rows"] == []


@pytest.mark.parametrize("search", ["%", "_", "x" * 121, "bad\0term"])
async def test_pricing_buyer_picker_search_is_literal_and_bounded(api_client, search):
    await assign_role(["buyers.read"])
    response = await api_client.get(
        f"{CATEGORY_URL}/buyers", headers=ADMIN_AUTH, params={"search": search}
    )
    if len(search) > 120 or "\0" in search:
        assert response.status_code == 422, response.text
    else:
        assert response.status_code == 200 and response.json()["rows"] == [], response.text


async def test_catalog_only_staff_cannot_load_pricing_buyer_picker(api_client):
    await assign_role(["catalog.read"])
    response = await api_client.get(f"{CATEGORY_URL}/buyers", headers=ADMIN_AUTH)
    assert response.status_code == 403 and "rows" not in response.json(), response.text


async def test_pricing_category_exact_read_remains_available_after_label_changes(api_client):
    await assign_role(MANAGE)
    created = await create_http(api_client)
    changed = await api_client.patch(
        f"{CATEGORY_URL}/{created['id']}",
        headers=ADMIN_AUTH,
        json={"expected_version": 1, "name": "Renamed after an uncertain edit"},
    )
    assert changed.status_code == 200, changed.text
    response = await api_client.get(f"{CATEGORY_URL}/{created['id']}", headers=ADMIN_AUTH)
    assert (
        response.status_code == 200 and response.json()["name"] == "Renamed after an uncertain edit"
    ), response.text
    assert response.json()["version"] == 2
    assert response.headers["cache-control"] == "private, no-store"
    missing = await api_client.get(f"{CATEGORY_URL}/9223372036854775807", headers=ADMIN_AUTH)
    assert missing.status_code == 404, missing.text
    invalid = await api_client.get(f"{CATEGORY_URL}/invalid", headers=ADMIN_AUTH)
    assert invalid.status_code == 422 and invalid.json()["code"] == "INPUT_INVALID", invalid.text
