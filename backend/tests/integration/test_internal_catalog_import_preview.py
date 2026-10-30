"""Local PostgreSQL checks for non-mutating catalog preview projections."""

import pytest
from app.modules.catalog.import_models import CatalogChangePlanRow
from app.modules.catalog.import_schemas import ImportPreviewOptions
from app.modules.catalog.import_service import preview_import
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import engine
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from .test_access_control import install_real_verifier

pytestmark = pytest.mark.integration


async def test_preview_never_mutates_products_stock_or_audit():
    async with AsyncSession(engine) as db:
        identity = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        actor = AuthenticatedUser(
            id=identity,
            role="super_admin",
            status="active",
            business_name="Test",
            contact_name="Test",
        )
        before = (await db.execute(text("SELECT to_jsonb(p) FROM products p ORDER BY id"))).all()
        audit_count = await db.scalar(text("SELECT count(*) FROM audit_events"))
        options = ImportPreviewOptions.model_validate(
            {"mode": "upsert", "mapping": {"SKU": "sku", "Name": "name"}}
        )
        plan = await preview_import(
            db, actor, b"SKU,Name\nINT-TEA,Revised name\n", filename="preview.csv", options=options
        )
        rows = (
            (
                await db.execute(
                    select(CatalogChangePlanRow).where(CatalogChangePlanRow.plan_id == plan.id)
                )
            )
            .scalars()
            .all()
        )
        assert rows[0].action == "update"
        assert rows[0].diff_json["name"]["after"] == "Revised name"
        assert (
            await db.execute(text("SELECT to_jsonb(p) FROM products p ORDER BY id"))
        ).all() == before
        assert await db.scalar(text("SELECT count(*) FROM audit_events")) == audit_count
        await db.commit()


async def test_unmapped_and_keep_blank_preserve_existing_fields():
    async with AsyncSession(engine) as db:
        identity = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        actor = AuthenticatedUser(
            id=identity,
            role="super_admin",
            status="active",
            business_name="Test",
            contact_name="Test",
        )
        options = ImportPreviewOptions.model_validate(
            {"mode": "upsert", "mapping": {"SKU": "sku", "Name": "name", "Price": "price"}}
        )
        plan = await preview_import(
            db, actor, b"SKU,Name,Price\nINT-TEA,,100.00\n", filename="preview.csv", options=options
        )
        row = (
            await db.execute(
                select(CatalogChangePlanRow).where(CatalogChangePlanRow.plan_id == plan.id)
            )
        ).scalar_one()
        assert row.action == "unchanged"
        assert "name" not in row.intended_json
        assert row.diff_json == {}
        await db.commit()


async def test_clear_nonnullable_and_partial_offer_fail():
    async with AsyncSession(engine) as db:
        identity = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        actor = AuthenticatedUser(
            id=identity,
            role="super_admin",
            status="active",
            business_name="Test",
            contact_name="Test",
        )
        options = ImportPreviewOptions.model_validate(
            {
                "mode": "upsert",
                "mapping": {"SKU": "sku", "Name": "name", "Offer": "offer_price"},
                "blank_policy": {"name": "clear"},
            }
        )
        plan = await preview_import(
            db, actor, b"SKU,Name,Offer\nINT-TEA,,50.00\n", filename="preview.csv", options=options
        )
        row = (
            await db.execute(
                select(CatalogChangePlanRow).where(CatalogChangePlanRow.plan_id == plan.id)
            )
        ).scalar_one()
        assert row.action == "invalid"
        assert {error["code"] for error in row.errors_json} == {
            "FIELD_NOT_NULLABLE",
            "OFFER_FIELDS_INCOMPLETE",
        }
        await db.commit()


async def test_duplicate_sku_and_mode_mismatch_have_source_row_numbers():
    async with AsyncSession(engine) as db:
        identity = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        actor = AuthenticatedUser(
            id=identity,
            role="super_admin",
            status="active",
            business_name="Test",
            contact_name="Test",
        )
        options = ImportPreviewOptions.model_validate(
            {"mode": "create_only", "mapping": {"SKU": "sku", "Name": "name"}}
        )
        plan = await preview_import(
            db,
            actor,
            b"SKU,Name\nINT-TEA,One\nINT-TEA,Two\n",
            filename="preview.csv",
            options=options,
        )
        rows = (
            (
                await db.execute(
                    select(CatalogChangePlanRow)
                    .where(CatalogChangePlanRow.plan_id == plan.id)
                    .order_by(CatalogChangePlanRow.row_number)
                )
            )
            .scalars()
            .all()
        )
        assert [row.source_row_number for row in rows] == [2, 3]
        assert all(
            {"DUPLICATE_SKU_IN_BATCH", "IMPORT_MODE_MISMATCH"}
            <= {error["code"] for error in row.errors_json}
            for row in rows
        )
        await db.commit()


async def test_preview_stock_correction_is_not_applied():
    async with AsyncSession(engine) as db:
        identity = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        actor = AuthenticatedUser(
            id=identity,
            role="super_admin",
            status="active",
            business_name="Test",
            contact_name="Test",
        )
        options = ImportPreviewOptions.model_validate(
            {"mode": "upsert", "mapping": {"SKU": "sku", "Stock": "stock"}}
        )
        plan = await preview_import(
            db, actor, b"SKU,Stock\nINT-TEA,4\n", filename="preview.csv", options=options
        )
        row = (
            await db.execute(
                select(CatalogChangePlanRow).where(CatalogChangePlanRow.plan_id == plan.id)
            )
        ).scalar_one()
        assert row.action == "invalid"
        assert "USE_INVENTORY_ADJUSTMENT" in {error["code"] for error in row.errors_json}
        assert await db.scalar(text("SELECT stock FROM products WHERE sku='INT-TEA'")) == 10
        await db.commit()


async def test_preview_cannot_disclose_unauthorized_price_diffs(api_client):
    import json

    from .test_access_control import assign_role

    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    response = await api_client.post(
        "/api/v1/admin/catalog-imports/preview",
        headers={"Authorization": "Bearer admin-token"},
        files={"file": ("preview.csv", b"SKU,Price\nINT-TEA,80.00\n", "text/csv")},
        data={
            "options": json.dumps({"mode": "upsert", "mapping": {"SKU": "sku", "Price": "price"}})
        },
    )
    assert response.status_code == 403
    assert "100.00" not in response.text and "80.00" not in response.text
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM catalog_change_plans")) == 0


async def test_authorized_preview_is_private_and_actor_owned(api_client):
    import json

    from .test_access_control import assign_role

    await assign_role(["inventory.read", "catalog.read", "catalog.write", "catalog.prices.write"])
    response = await api_client.post(
        "/api/v1/admin/catalog-imports/preview",
        headers={"Authorization": "Bearer admin-token"},
        files={"file": ("preview.csv", b"SKU,Price\nINT-TEA,80.00\n", "text/csv")},
        data={
            "options": json.dumps({"mode": "upsert", "mapping": {"SKU": "sku", "Price": "price"}})
        },
    )
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    plan = response.json()
    assert plan["action_counts"] == {
        "create": 0,
        "update": 1,
        "unchanged": 0,
        "invalid": 0,
        "inventory_proposal": 0,
    }
    assert plan["rows"][0]["diff_json"]["price"]["after"] == "80.00"
    assert plan["rows"][0]["expected_inventory_unit_version"] == 1
    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    denied = await api_client.get(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}",
        headers={"Authorization": "Bearer admin-token"},
    )
    assert denied.status_code == 403
    assert "80.00" not in denied.text
    other = await api_client.get(
        f"/api/v1/admin/catalog-change-plans/{plan['id']}",
        headers={"Authorization": "Bearer super-token"},
    )
    assert other.status_code == 404


async def test_multiline_csv_keeps_physical_source_line_past_5000(api_client):
    import json

    from .test_access_control import assign_role

    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    data = ('SKU,Name\nINT-TEA,"' + ("\n" * 5000) + '"\nINT-TEA,Changed\n').encode()
    response = await api_client.post(
        "/api/v1/admin/catalog-imports/preview",
        headers={"Authorization": "Bearer admin-token"},
        files={"file": ("preview.csv", data, "text/csv")},
        data={"options": json.dumps({"mode": "upsert", "mapping": {"SKU": "sku", "Name": "name"}})},
    )
    assert response.status_code == 200, response.text
    assert [row["row_number"] for row in response.json()["rows"]] == [2, 5003]


async def test_preview_accepts_five_thousand_bounded_rows():
    async with AsyncSession(engine) as db:
        identity = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        actor = AuthenticatedUser(
            id=identity,
            role="super_admin",
            status="active",
            business_name="Test",
            contact_name="Test",
        )
        options = ImportPreviewOptions.model_validate(
            {"mode": "upsert", "mapping": {"SKU": "sku", "Name": "name"}}
        )
        data = b"SKU,Name\n" + b"INT-TEA,Example\n" * 5000
        plan = await preview_import(db, actor, data, filename="preview.csv", options=options)
        assert plan.row_count == 5000
        await db.commit()


async def test_signed_staff_session_rechecks_price_permission_on_read(api_client, monkeypatch):
    import json

    from .test_access_control import assign_role

    token = install_real_verifier(monkeypatch)
    await assign_role(["inventory.read", "catalog.read", "catalog.write", "catalog.prices.write"])
    auth = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
    }
    response = await api_client.post(
        "/api/v1/admin/catalog-imports/preview",
        headers=auth,
        files={"file": ("preview.csv", b"SKU,Price\nINT-TEA,80.00\n", "text/csv")},
        data={
            "options": json.dumps({"mode": "upsert", "mapping": {"SKU": "sku", "Price": "price"}})
        },
    )
    assert response.status_code == 200, response.text
    identity = response.json()["id"]
    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    denied = await api_client.get(f"/api/v1/admin/catalog-change-plans/{identity}", headers=auth)
    assert denied.status_code == 403
    assert "80.00" not in denied.text


async def test_create_requires_current_selling_unit_count_and_fixes_generated_sku():
    async with AsyncSession(engine) as db:
        identity = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        actor = AuthenticatedUser(
            id=identity,
            role="super_admin",
            status="active",
            business_name="Test",
            contact_name="Test",
        )
        options = ImportPreviewOptions.model_validate(
            {
                "mode": "create_only",
                "mapping": {
                    "Name": "name",
                    "Category": "category",
                    "Price": "price",
                    "Unit": "price_unit",
                    "Pieces": "pieces_per_unit",
                },
            }
        )
        plan = await preview_import(
            db,
            actor,
            b"Name,Category,Price,Unit,Pieces\nExample,GENERAL HOUSEHOLDS,10.00,case,\nExample2,GENERAL HOUSEHOLDS,10.00,case,12\n",
            filename="preview.csv",
            options=options,
        )
        rows = (
            (
                await db.execute(
                    select(CatalogChangePlanRow)
                    .where(CatalogChangePlanRow.plan_id == plan.id)
                    .order_by(CatalogChangePlanRow.row_number)
                )
            )
            .scalars()
            .all()
        )
        assert rows[0].action == "invalid"
        assert "SELLING_UNIT_COUNT_REQUIRED" in {error["code"] for error in rows[0].errors_json}
        assert rows[1].action == "create" and rows[1].resolved_sku
        assert rows[1].intended_json["pieces_per_unit"] == 12
        assert (
            await db.scalar(
                text("SELECT count(*) FROM products WHERE sku=:sku"), {"sku": rows[1].resolved_sku}
            )
            == 0
        )
        await db.commit()


async def test_unchanged_price_needs_only_read_permission(api_client):
    import json

    from .test_access_control import assign_role

    await assign_role(["inventory.read", "catalog.read"])
    response = await api_client.post(
        "/api/v1/admin/catalog-imports/preview",
        headers={"Authorization": "Bearer admin-token"},
        files={"file": ("preview.csv", b"SKU,Price\nINT-TEA,100.00\n", "text/csv")},
        data={
            "options": json.dumps({"mode": "upsert", "mapping": {"SKU": "sku", "Price": "price"}})
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["rows"][0]["action"] == "unchanged"


async def test_plan_ids_are_canonical_decimal_strings(api_client):
    from .test_access_control import assign_role

    await assign_role(["inventory.read", "catalog.read"])
    for identity in ("01", "0", "9223372036854775808"):
        response = await api_client.get(
            f"/api/v1/admin/catalog-change-plans/{identity}",
            headers={"Authorization": "Bearer admin-token"},
        )
        assert response.status_code == 422


async def test_support_session_cannot_create_import_plan(api_client, monkeypatch):
    import json
    from uuid import uuid4

    from .test_access_control import assign_role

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
    response = await api_client.post(
        "/api/v1/admin/catalog-imports/preview",
        headers=auth,
        files={"file": ("preview.csv", b"SKU,Name\nINT-TEA,Changed\n", "text/csv")},
        data={"options": json.dumps({"mode": "upsert", "mapping": {"SKU": "sku", "Name": "name"}})},
    )
    assert response.status_code == 403
    assert response.json()["code"] == "SUPPORT_REPORTING_ACTION_FORBIDDEN"
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM catalog_change_plans")) == 0


async def test_preview_rejects_unit_change_with_existing_stock():
    async with AsyncSession(engine) as db:
        identity = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        actor = AuthenticatedUser(
            id=identity,
            role="super_admin",
            status="active",
            business_name="Test",
            contact_name="Test",
        )
        options = ImportPreviewOptions.model_validate(
            {
                "mode": "upsert",
                "mapping": {"SKU": "sku", "Price": "price", "Stock": "stock", "Unit": "price_unit"},
            }
        )
        plan = await preview_import(
            db,
            actor,
            b"SKU,Price,Stock,Unit\nINT-TEA,100.00,10,12pc\n",
            filename="preview.csv",
            options=options,
        )
        row = (
            await db.execute(
                select(CatalogChangePlanRow).where(CatalogChangePlanRow.plan_id == plan.id)
            )
        ).scalar_one()
        assert row.action == "invalid"
        assert "INVENTORY_UNIT_CHANGE_NOT_EMPTY" in {error["code"] for error in row.errors_json}
        await db.commit()


async def test_batch_unit_check_reports_occupied_ledger(initialized_inventory_ledger):
    from app.platform.inventory_hooks import inventory_unit_changes_blocked

    async with AsyncSession(engine) as db:
        identity = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
        assert identity in await inventory_unit_changes_blocked(db, [identity])


async def test_restore_preview_rejects_inactive_category():
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE products SET active=false,updated_at=clock_timestamp() WHERE sku='INT-TEA'"
            )
        )
        await db.execute(
            text("UPDATE product_categories SET active=false WHERE name='GENERAL HOUSEHOLDS'")
        )
    async with AsyncSession(engine) as db:
        identity = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        actor = AuthenticatedUser(
            id=identity,
            role="super_admin",
            status="active",
            business_name="Test",
            contact_name="Test",
        )
        options = ImportPreviewOptions.model_validate(
            {"mode": "upsert", "mapping": {"SKU": "sku", "Active": "active"}}
        )
        plan = await preview_import(
            db, actor, b"SKU,Active\nINT-TEA,true\n", filename="preview.csv", options=options
        )
        row = (
            await db.execute(
                select(CatalogChangePlanRow).where(CatalogChangePlanRow.plan_id == plan.id)
            )
        ).scalar_one()
        assert row.action == "invalid"
        assert "CATEGORY_INACTIVE" in {error["code"] for error in row.errors_json}
        await db.commit()


async def test_preview_rejects_unit_change_with_active_private_price_rule():
    from uuid import uuid4

    async with engine.begin() as db:
        admin = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        buyer = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
        product = await db.scalar(
            text(
                "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active) VALUES('NO-STOCK','No stock','GENERAL HOUSEHOLDS','','',10,0,0,1,1,100,true) RETURNING id"
            )
        )
        await db.execute(
            text(
                "INSERT INTO customer_price_rules(product_id,buyer_id,min_quantity,unit_price,currency,price_unit,pieces_per_unit,inventory_unit_version,created_by,updated_by,creation_operation_id,creation_request_hash) VALUES(:product,:buyer,1,9,'LKR','each',1,1,:admin,:admin,:operation,repeat('a',64))"
            ),
            {"product": product, "buyer": buyer, "admin": admin, "operation": uuid4()},
        )
    async with AsyncSession(engine) as db:
        identity = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        actor = AuthenticatedUser(
            id=identity,
            role="super_admin",
            status="active",
            business_name="Test",
            contact_name="Test",
        )
        options = ImportPreviewOptions.model_validate(
            {
                "mode": "upsert",
                "mapping": {"SKU": "sku", "Price": "price", "Stock": "stock", "Unit": "price_unit"},
            }
        )
        plan = await preview_import(
            db,
            actor,
            b"SKU,Price,Stock,Unit\nNO-STOCK,10.00,0,12pc\n",
            filename="preview.csv",
            options=options,
        )
        row = (
            await db.execute(
                select(CatalogChangePlanRow).where(CatalogChangePlanRow.plan_id == plan.id)
            )
        ).scalar_one()
        assert row.action == "invalid"
        assert "INVENTORY_UNIT_ACTIVE_PRICE_RULE" in {error["code"] for error in row.errors_json}
        await db.commit()
