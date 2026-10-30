import pytest

from .test_postgres_flows import ADMIN_HEADERS, BUYER_HEADERS

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("ledger_virtual_locations")]


async def create(api_client, name, parent=None):
    response = await api_client.post(
        "/api/v1/admin/categories", headers=ADMIN_HEADERS, json={"name": name, "parentId": parent}
    )
    assert response.status_code == 201, response.text
    return response.json()["category"]


async def test_admin_can_delete_only_empty_leaf_subcategories(api_client):
    root = await create(api_client, "Delete guard root")
    child = await create(api_client, "Delete guard child", root["id"])
    empty_leaf = await create(api_client, "Delete guard empty leaf", child["id"])
    primary_leaf = await create(api_client, "Delete guard primary leaf", child["id"])
    additional_leaf = await create(api_client, "Delete guard additional leaf", child["id"])

    root_delete = await api_client.delete(
        f"/api/v1/admin/categories/{root['id']}", headers=ADMIN_HEADERS
    )
    assert root_delete.status_code == 409 and "CATEGORY_NOT_SUBCATEGORY" in root_delete.text

    parent_delete = await api_client.delete(
        f"/api/v1/admin/categories/{child['id']}", headers=ADMIN_HEADERS
    )
    assert parent_delete.status_code == 409 and "CATEGORY_HAS_CHILDREN" in parent_delete.text

    empty_delete = await api_client.delete(
        f"/api/v1/admin/categories/{empty_leaf['id']}", headers=ADMIN_HEADERS
    )
    assert empty_delete.status_code == 200 and empty_delete.json() == {"ok": True}

    primary_product = await api_client.post(
        "/api/v1/admin/products",
        headers=ADMIN_HEADERS,
        json={
            "name": "Archived product keeps its category",
            "category": primary_leaf["name"],
            "price": "10.00",
        },
    )
    assert primary_product.status_code == 201, primary_product.text
    product = primary_product.json()["product"]
    archived = await api_client.patch(
        f"/api/v1/admin/products/{product['id']}/status",
        headers=ADMIN_HEADERS,
        json={
            "active": False,
            "reason": "Category deletion guard",
            "expected_updated_at": product["updatedAt"],
        },
    )
    assert archived.status_code == 200, archived.text
    primary_delete = await api_client.delete(
        f"/api/v1/admin/categories/{primary_leaf['id']}", headers=ADMIN_HEADERS
    )
    assert primary_delete.status_code == 409 and "CATEGORY_HAS_PRODUCTS" in primary_delete.text

    additional_product = await api_client.post(
        "/api/v1/admin/products",
        headers=ADMIN_HEADERS,
        json={
            "name": "Optional category assignment blocks deletion",
            "category": root["name"],
            "additional_category_ids": [additional_leaf["id"]],
            "price": "10.00",
        },
    )
    assert additional_product.status_code == 201, additional_product.text
    additional_delete = await api_client.delete(
        f"/api/v1/admin/categories/{additional_leaf['id']}", headers=ADMIN_HEADERS
    )
    assert additional_delete.status_code == 409
    assert "CATEGORY_HAS_PRODUCTS" in additional_delete.text


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_hierarchy_crud_filter_counts_and_effective_activity(api_client):
    root = await create(api_client, "Electronics")
    child = await create(api_client, "Phones", root["id"])
    leaf = await create(api_client, "Smartphones", child["id"])
    assert leaf["depth"] == 3 and leaf["path"] == ["Electronics", "Phones", "Smartphones"]
    invalid = await api_client.post(
        "/api/v1/admin/categories",
        headers=ADMIN_HEADERS,
        json={"name": "Level Four", "parentId": leaf["id"]},
    )
    assert invalid.status_code == 422
    for node in [root, child, leaf]:
        response = await api_client.post(
            "/api/v1/admin/products",
            headers=ADMIN_HEADERS,
            json={"name": node["name"] + " product", "category": node["name"], "price": "10.00"},
        )
        assert response.status_code == 201, response.text
    response = await api_client.get(
        "/api/v1/catalog/v2", headers=BUYER_HEADERS, params={"category": "Electronics", "limit": 2}
    )
    assert response.status_code == 200, response.text
    first = response.json()
    assert first["totalCount"] == 3
    assert first["facets"]["categoryCounts"]["Electronics"] == 3
    assert first["facets"]["categoryCounts"]["Phones"] == 2
    second = (
        await api_client.get(
            "/api/v1/catalog/v2",
            headers=BUYER_HEADERS,
            params={"category": "Electronics", "limit": 2, "cursor": first["nextCursor"]},
        )
    ).json()
    assert len({item["id"] for item in first["products"] + second["products"]}) == 3
    blocked = await api_client.patch(
        "/api/v1/admin/categories/" + str(root["id"]), headers=ADMIN_HEADERS, json={"active": False}
    )
    assert blocked.status_code == 409 and "CATEGORY_HAS_ACTIVE_PRODUCTS" in blocked.text
    cycle = await api_client.patch(
        "/api/v1/admin/categories/" + str(root["id"]),
        headers=ADMIN_HEADERS,
        json={"parentId": leaf["id"]},
    )
    assert cycle.status_code == 422
    renamed = await api_client.patch(
        "/api/v1/admin/categories/" + str(child["id"]),
        headers=ADMIN_HEADERS,
        json={"name": "Mobile phones"},
    )
    assert renamed.status_code == 200
    rows = (await api_client.get("/api/v1/admin/categories", headers=ADMIN_HEADERS)).json()
    assert next(row for row in rows if row["id"] == leaf["id"])["path"] == [
        "Electronics",
        "Mobile phones",
        "Smartphones",
    ]
    assert (
        await api_client.get(
            "/api/v1/catalog/v2", headers=BUYER_HEADERS, params={"category": "Electronics"}
        )
    ).json()["totalCount"] == 3


async def test_inactive_subtree_and_role_enforcement(api_client):
    root = await create(api_client, "Inactive root")
    child = await create(api_client, "Child", root["id"])
    assert (
        await api_client.patch(
            "/api/v1/admin/categories/" + str(root["id"]),
            headers=ADMIN_HEADERS,
            json={"active": False},
        )
    ).status_code == 200
    blocked = await api_client.post(
        "/api/v1/admin/products",
        headers=ADMIN_HEADERS,
        json={"name": "Blocked", "category": "Child", "price": "10.00"},
    )
    assert blocked.status_code == 422
    renamed = await api_client.patch(
        "/api/v1/admin/categories/" + str(child["id"]),
        headers=ADMIN_HEADERS,
        json={"name": "Renamed inactive child", "parentId": root["id"]},
    )
    assert renamed.status_code == 200, renamed.text
    categories = (await api_client.get("/api/v1/catalog/categories", headers=BUYER_HEADERS)).json()
    assert not any(row["id"] in [root["id"], child["id"]] for row in categories)
    assert (
        await api_client.post(
            "/api/v1/admin/categories", headers=BUYER_HEADERS, json={"name": "Forbidden"}
        )
    ).status_code == 403
    assert (
        await api_client.patch(
            "/api/v1/admin/categories/" + str(root["id"]),
            headers=ADMIN_HEADERS,
            json={"active": True},
        )
    ).status_code == 200
    categories = (await api_client.get("/api/v1/catalog/categories", headers=BUYER_HEADERS)).json()
    assert any(row["id"] == child["id"] for row in categories)


async def test_archived_descendant_restore_bulk_and_deactivation_race(api_client):
    import asyncio

    root = await create(api_client, "Race root")
    child = await create(api_client, "Race child", root["id"])
    creating, deactivating = await asyncio.gather(
        api_client.post(
            "/api/v1/admin/products",
            headers=ADMIN_HEADERS,
            json={
                "sku": "TREE-RACE",
                "name": "Race product",
                "category": child["name"],
                "price": "10.00",
            },
        ),
        api_client.patch(
            "/api/v1/admin/categories/" + str(root["id"]),
            headers=ADMIN_HEADERS,
            json={"active": False},
        ),
    )
    assert (creating.status_code, deactivating.status_code) in [(201, 409), (422, 200)]
    if creating.status_code == 422:
        await api_client.patch(
            "/api/v1/admin/categories/" + str(root["id"]),
            headers=ADMIN_HEADERS,
            json={"active": True},
        )
        creating = await api_client.post(
            "/api/v1/admin/products",
            headers=ADMIN_HEADERS,
            json={
                "sku": "TREE-RACE",
                "name": "Race product",
                "category": child["name"],
                "price": "10.00",
            },
        )
    product = creating.json()["product"]
    archived = await api_client.patch(
        "/api/v1/admin/products/" + str(product["id"]) + "/status",
        headers=ADMIN_HEADERS,
        json={
            "active": False,
            "reason": "Hierarchy compatibility test",
            "expected_updated_at": product["updatedAt"],
        },
    )
    assert archived.status_code == 200, archived.text
    assert (
        await api_client.patch(
            "/api/v1/admin/categories/" + str(root["id"]),
            headers=ADMIN_HEADERS,
            json={"active": False},
        )
    ).status_code == 200
    restored = await api_client.patch(
        "/api/v1/admin/products/" + str(product["id"]) + "/status",
        headers=ADMIN_HEADERS,
        json={"active": True, "expected_updated_at": archived.json()["product"]["updatedAt"]},
    )
    assert restored.status_code == 422, restored.text
    bulk = await api_client.post(
        "/api/v1/admin/products/bulk-upsert",
        headers=ADMIN_HEADERS,
        json={
            "products": [
                {"sku": "TREE-BULK", "name": "Bulk", "category": child["name"], "price": "10.00"}
            ]
        },
    )
    assert bulk.status_code == 422, bulk.text
    moved = await api_client.patch(
        "/api/v1/admin/categories/" + str(child["id"]),
        headers=ADMIN_HEADERS,
        json={"parentId": None},
    )
    assert moved.status_code == 200
    restored = await api_client.patch(
        "/api/v1/admin/products/" + str(product["id"]) + "/status",
        headers=ADMIN_HEADERS,
        json={"active": True, "expected_updated_at": archived.json()["product"]["updatedAt"]},
    )
    assert restored.status_code == 200, restored.text


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_multi_category_products_preserve_identity_and_filter_once(api_client):
    import uuid

    suffix = uuid.uuid4().hex[:10].upper()
    electronics = await create(api_client, f"Electronics {suffix}")
    phones = await create(api_client, f"Phones {suffix}", electronics["id"])
    smartphones = await create(api_client, f"Smartphones {suffix}", phones["id"])
    offers = await create(api_client, f"Offers {suffix}")
    featured = await create(api_client, f"Featured {suffix}", offers["id"])
    brands = await create(api_client, f"Brands {suffix}")
    samsung = await create(api_client, f"Samsung {suffix}", brands["id"])
    inactive_root = await create(api_client, f"Inactive {suffix}")
    deactivated = await api_client.patch(
        f"/api/v1/admin/categories/{inactive_root['id']}",
        headers=ADMIN_HEADERS,
        json={"active": False},
    )
    assert deactivated.status_code == 200, deactivated.text
    sku = f"MULTI-{suffix}"

    created = await api_client.post(
        "/api/v1/admin/products",
        headers=ADMIN_HEADERS,
        json={
            "sku": sku,
            "name": "Galaxy phone",
            "category": smartphones["name"],
            "price": "10.00",
            "additional_category_ids": [offers["id"], featured["id"], samsung["id"]],
        },
    )
    assert created.status_code == 201, created.text
    product = created.json()["product"]
    product_id = product["id"]
    expected_categories = [offers["id"], featured["id"], samsung["id"]]
    assert product["additionalCategoryIds"] == sorted(expected_categories)

    invalid_duplicate = await api_client.post(
        "/api/v1/admin/products",
        headers=ADMIN_HEADERS,
        json={
            "sku": f"DUP-{suffix}",
            "name": "Duplicate assignment",
            "category": smartphones["name"],
            "price": "10.00",
            "additional_category_ids": [offers["id"], offers["id"]],
        },
    )
    assert invalid_duplicate.status_code == 422
    assert "DUPLICATE_ADDITIONAL_CATEGORY" in invalid_duplicate.text
    invalid_primary = await api_client.post(
        "/api/v1/admin/products",
        headers=ADMIN_HEADERS,
        json={
            "sku": f"PRIMARY-{suffix}",
            "name": "Duplicate primary",
            "category": smartphones["name"],
            "price": "10.00",
            "additional_category_ids": [smartphones["id"]],
        },
    )
    assert invalid_primary.status_code == 422
    assert "PRIMARY_CATEGORY_DUPLICATED" in invalid_primary.text
    invalid_missing = await api_client.post(
        "/api/v1/admin/products",
        headers=ADMIN_HEADERS,
        json={
            "sku": f"MISSING-{suffix}",
            "name": "Missing category",
            "category": smartphones["name"],
            "price": "10.00",
            "additional_category_ids": [999_999_999],
        },
    )
    assert invalid_missing.status_code == 422
    assert "CATEGORY_NOT_FOUND" in invalid_missing.text
    invalid_inactive = await api_client.post(
        "/api/v1/admin/products",
        headers=ADMIN_HEADERS,
        json={
            "sku": f"INACTIVE-{suffix}",
            "name": "Inactive additional category",
            "category": smartphones["name"],
            "price": "10.00",
            "additional_category_ids": [inactive_root["id"]],
        },
    )
    assert invalid_inactive.status_code == 422
    assert "CATEGORY_INACTIVE" in invalid_inactive.text

    for selected_category in [electronics, phones, smartphones, offers, featured, brands, samsung]:
        response = await api_client.get(
            "/api/v1/catalog/v2",
            headers=BUYER_HEADERS,
            params={"search": sku, "category": selected_category["name"]},
        )
        assert response.status_code == 200, response.text
        assert response.json()["totalCount"] == 1
        assert [row["id"] for row in response.json()["products"]] == [product_id]

    all_products = await api_client.get(
        "/api/v1/catalog/v2", headers=BUYER_HEADERS, params={"search": sku}
    )
    assert [row["id"] for row in all_products.json()["products"]] == [product_id]
    assert all_products.json()["facets"]["categoryCounts"][offers["name"]] == 1
    assert all_products.json()["facets"]["categoryCounts"][featured["name"]] == 1
    category_search = await api_client.get(
        "/api/v1/catalog/v2", headers=BUYER_HEADERS, params={"search": offers["name"]}
    )
    assert [row["id"] for row in category_search.json()["products"]] == [product_id]
    offset_result = await api_client.get(
        "/api/v1/catalog",
        headers=BUYER_HEADERS,
        params={"search": sku, "category": offers["name"]},
    )
    assert [row["id"] for row in offset_result.json()["products"]] == [product_id]
    admin_filtered = await api_client.get(
        "/api/v1/admin/products",
        headers=ADMIN_HEADERS,
        params={"search": sku, "category": offers["name"]},
    )
    assert admin_filtered.status_code == 200, admin_filtered.text
    assert admin_filtered.json()["totalCount"] == 1
    assert [row["id"] for row in admin_filtered.json()["items"]] == [product_id]

    cleared_initially = await api_client.patch(
        f"/api/v1/admin/products/{product_id}",
        headers=ADMIN_HEADERS,
        json={
            "additional_category_ids": [],
            "expected_updated_at": product["updatedAt"],
        },
    )
    assert cleared_initially.status_code == 200, cleared_initially.text
    assert cleared_initially.json()["product"]["additionalCategoryIds"] == []
    assert (
        await api_client.get(
            "/api/v1/catalog/v2",
            headers=BUYER_HEADERS,
            params={"search": sku, "category": offers["name"]},
        )
    ).json()["totalCount"] == 0
    assert (
        await api_client.get(
            "/api/v1/catalog/v2",
            headers=BUYER_HEADERS,
            params={"search": sku, "category": electronics["name"]},
        )
    ).json()["totalCount"] == 1

    readded = await api_client.patch(
        f"/api/v1/admin/products/{product_id}",
        headers=ADMIN_HEADERS,
        json={
            "additional_category_ids": expected_categories,
            "expected_updated_at": cleared_initially.json()["product"]["updatedAt"],
        },
    )
    assert readded.status_code == 200, readded.text
    changed_primary = await api_client.patch(
        f"/api/v1/admin/products/{product_id}",
        headers=ADMIN_HEADERS,
        json={
            "category": offers["name"],
            "expected_updated_at": readded.json()["product"]["updatedAt"],
        },
    )
    assert changed_primary.status_code == 200, changed_primary.text
    assert changed_primary.json()["product"]["additionalCategoryIds"] == sorted(
        [featured["id"], samsung["id"]]
    )
    restored_primary = await api_client.patch(
        f"/api/v1/admin/products/{product_id}",
        headers=ADMIN_HEADERS,
        json={
            "category": smartphones["name"],
            "additional_category_ids": expected_categories,
            "expected_updated_at": changed_primary.json()["product"]["updatedAt"],
        },
    )
    assert restored_primary.status_code == 200, restored_primary.text
    product = restored_primary.json()["product"]

    blocked_deactivation = await api_client.patch(
        f"/api/v1/admin/categories/{offers['id']}",
        headers=ADMIN_HEADERS,
        json={"active": False},
    )
    assert blocked_deactivation.status_code == 409
    assert "CATEGORY_HAS_ACTIVE_PRODUCTS" in blocked_deactivation.text

    # Legacy full-replace and bulk-update callers that omit the additive field
    # must preserve it; PATCH omission has the same non-destructive meaning.
    patched = await api_client.patch(
        f"/api/v1/admin/products/{product_id}",
        headers=ADMIN_HEADERS,
        json={"name": "Galaxy phone revised", "expected_updated_at": product["updatedAt"]},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["product"]["additionalCategoryIds"] == sorted(expected_categories)
    product = patched.json()["product"]

    replaced = await api_client.put(
        f"/api/v1/admin/products/{product_id}",
        headers=ADMIN_HEADERS,
        json={
            "sku": sku,
            "name": "Galaxy phone replaced",
            "category": smartphones["name"],
            "price": "10.00",
            "expected_updated_at": product["updatedAt"],
        },
    )
    assert replaced.status_code == 200, replaced.text
    assert replaced.json()["product"]["additionalCategoryIds"] == sorted(expected_categories)
    product = replaced.json()["product"]

    bulk = await api_client.put(
        "/api/v1/admin/catalog",
        headers=ADMIN_HEADERS,
        json={
            "products": [
                {
                    "sku": sku,
                    "name": "Galaxy phone imported",
                    "category": smartphones["name"],
                    "price": "10.00",
                }
            ]
        },
    )
    assert bulk.status_code == 200, bulk.text
    detail = await api_client.get(f"/api/v1/admin/products/{product_id}", headers=ADMIN_HEADERS)
    assert detail.json()["additionalCategoryIds"] == sorted(expected_categories)

    current = detail.json()
    first_update = await api_client.patch(
        f"/api/v1/admin/products/{product_id}",
        headers=ADMIN_HEADERS,
        json={"name": "Galaxy phone concurrent edit", "expected_updated_at": current["updatedAt"]},
    )
    assert first_update.status_code == 200, first_update.text
    stale = await api_client.patch(
        f"/api/v1/admin/products/{product_id}",
        headers=ADMIN_HEADERS,
        json={"name": "stale name", "expected_updated_at": current["updatedAt"]},
    )
    assert stale.status_code == 409
    assert "PRODUCT_EDIT_CONFLICT" in stale.text

    archived = await api_client.patch(
        f"/api/v1/admin/products/{product_id}/status",
        headers=ADMIN_HEADERS,
        json={"active": False, "reason": "Optional category restore test"},
    )
    assert archived.status_code == 200, archived.text
    deactivated = await api_client.patch(
        f"/api/v1/admin/categories/{offers['id']}",
        headers=ADMIN_HEADERS,
        json={"active": False},
    )
    assert deactivated.status_code == 200, deactivated.text
    blocked_restore = await api_client.patch(
        f"/api/v1/admin/products/{product_id}/status",
        headers=ADMIN_HEADERS,
        json={"active": True, "expected_updated_at": archived.json()["product"]["updatedAt"]},
    )
    assert blocked_restore.status_code == 422
    assert "CATEGORY_INACTIVE" in blocked_restore.text

    cleared = await api_client.patch(
        f"/api/v1/admin/products/{product_id}",
        headers=ADMIN_HEADERS,
        json={
            "additional_category_ids": [],
            "expected_updated_at": archived.json()["product"]["updatedAt"],
        },
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["product"]["additionalCategoryIds"] == []
    restored = await api_client.patch(
        f"/api/v1/admin/products/{product_id}/status",
        headers=ADMIN_HEADERS,
        json={"active": True, "expected_updated_at": cleared.json()["product"]["updatedAt"]},
    )
    assert restored.status_code == 200, restored.text
    assert restored.json()["product"]["category"] == smartphones["name"]


async def test_migration_preserves_existing_rows_and_reverses_without_reassignment():
    import importlib.util
    import uuid
    from pathlib import Path

    import app
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from app.platform.database.database import engine
    from sqlalchemy import text

    schema = "category_migration_" + uuid.uuid4().hex
    path = Path(app.__file__).parent / "migrations/versions/050_category_hierarchy.py"
    spec = importlib.util.spec_from_file_location("category_migration_test", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)

    def exercise(connection):
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        connection.execute(
            text(
                "CREATE TABLE product_categories (id bigint PRIMARY KEY, name text UNIQUE, localized jsonb, active boolean, sort_order integer)"
            )
        )
        connection.execute(text("CREATE TABLE products (id bigint PRIMARY KEY, category text)"))
        connection.execute(
            text("INSERT INTO product_categories VALUES (7,'Existing','{\"ta\":\"வகை\"}',false,3)")
        )
        connection.execute(text("INSERT INTO products VALUES (11,'Existing')"))
        original = connection.execute(
            text("SELECT id,name,localized::text,active,sort_order FROM product_categories")
        ).all()
        migration.op = Operations(MigrationContext.configure(connection))
        migration.upgrade()
        assert (
            connection.execute(text("SELECT parent_id FROM product_categories")).scalar_one()
            is None
        )
        assert (
            connection.execute(
                text("SELECT id,name,localized::text,active,sort_order FROM product_categories")
            ).all()
            == original
        )
        assert (
            connection.execute(text("SELECT category FROM products WHERE id=11")).scalar_one()
            == "Existing"
        )
        migration.downgrade()
        assert (
            connection.execute(
                text("SELECT id,name,localized::text,active,sort_order FROM product_categories")
            ).all()
            == original
        )
        assert (
            connection.execute(text("SELECT category FROM products WHERE id=11")).scalar_one()
            == "Existing"
        )

    async with engine.connect() as connection:
        transaction = await connection.begin()
        try:
            await connection.run_sync(exercise)
        finally:
            await transaction.rollback()


async def test_additional_category_migration_is_additive_and_retains_links_on_downgrade():
    import importlib.util
    import uuid
    from pathlib import Path

    import app
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from app.platform.database.database import engine
    from sqlalchemy import inspect, text
    from sqlalchemy.exc import IntegrityError

    schema = "additional_category_migration_" + uuid.uuid4().hex
    path = Path(app.__file__).parent / "migrations/versions/051_product_extra_categories.py"
    spec = importlib.util.spec_from_file_location("additional_category_migration_test", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    assert migration.migration_safety["classification"] == "expand"
    assert migration.migration_safety["previous_release_compatible"] is True
    assert migration.migration_safety["destructive_operations"] == []

    def exercise(connection):
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        connection.execute(text("CREATE TABLE product_categories (id bigint PRIMARY KEY)"))
        connection.execute(text("CREATE TABLE products (id bigint PRIMARY KEY)"))
        connection.execute(text("INSERT INTO product_categories VALUES (7)"))
        connection.execute(text("INSERT INTO products VALUES (11)"))
        migration.op = Operations(MigrationContext.configure(connection))
        migration.upgrade()
        inspector = inspect(connection)
        assert inspector.get_pk_constraint("product_additional_categories")[
            "constrained_columns"
        ] == ["product_id", "category_id"]
        assert {
            index["name"] for index in inspector.get_indexes("product_additional_categories")
        } >= {"ix_product_additional_categories_category_id"}
        foreign_keys = inspector.get_foreign_keys("product_additional_categories")
        assert {foreign_key["referred_table"] for foreign_key in foreign_keys} == {
            "products",
            "product_categories",
        }
        delete_actions = {
            foreign_key["referred_table"]: foreign_key["options"].get("ondelete")
            for foreign_key in foreign_keys
        }
        assert delete_actions == {"products": "CASCADE", "product_categories": "RESTRICT"}
        assert (
            connection.execute(
                text("SELECT count(*) FROM product_additional_categories")
            ).scalar_one()
            == 0
        )
        assert connection.execute(text("SELECT id FROM products")).scalar_one() == 11
        connection.execute(text("INSERT INTO product_additional_categories VALUES (11, 7)"))
        migration.downgrade()
        assert connection.execute(
            text("SELECT product_id, category_id FROM product_additional_categories")
        ).one() == (11, 7)
        migration.upgrade()
        assert connection.execute(
            text("SELECT product_id, category_id FROM product_additional_categories")
        ).one() == (11, 7)
        with pytest.raises(IntegrityError):
            with connection.begin_nested():
                connection.execute(text("INSERT INTO product_additional_categories VALUES (11, 7)"))
        with pytest.raises(IntegrityError):
            with connection.begin_nested():
                connection.execute(text("INSERT INTO product_additional_categories VALUES (12, 7)"))

    async with engine.connect() as connection:
        transaction = await connection.begin()
        try:
            await connection.run_sync(exercise)
        finally:
            await transaction.rollback()
