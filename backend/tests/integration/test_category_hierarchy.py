import pytest

from .test_postgres_flows import ADMIN_HEADERS, BUYER_HEADERS

pytestmark = pytest.mark.integration


async def create(api_client, name, parent=None):
    response = await api_client.post(
        "/api/v1/admin/categories", headers=ADMIN_HEADERS, json={"name": name, "parentId": parent}
    )
    assert response.status_code == 201, response.text
    return response.json()["category"]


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
