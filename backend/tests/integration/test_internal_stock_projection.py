"""T016: sellable availability agrees across real catalog/draft/report/alert reads."""

import pytest
from app.modules.notifications.stock_alerts_router import process_stock_alert_batch
from app.modules.reporting.cockpit_service import _catalog
from app.platform.database.database import async_session, engine
from sqlalchemy import text

from . import test_internal_inventory_order_races as order_fixtures
from .test_internal_inventory_movements import bins, post_ok, receipt

buyer_headers = order_fixtures.buyer_headers
ready_checkout = order_fixtures.ready_checkout
staff_headers = order_fixtures.staff_headers
pytestmark = pytest.mark.integration


@pytest.fixture
async def unavailable_product(api_client, ready_checkout, staff_headers):
    product, headers = ready_checkout
    order, _, _ = await order_fixtures.submitted_order(api_client, ready_checkout, quantity=6)
    where, _, _ = await bins()
    await post_ok(
        api_client,
        "/api/v1/admin/inventory/receipts",
        staff_headers["admin"],
        receipt(product, where, quantity=14, non_sellable=True),
    )
    return product, headers, where, order


async def get_ok(api_client, path, headers):
    response = await api_client.get(path, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize("ready_checkout", [6], indirect=True)
async def test_all_availability_consumers_agree(api_client, unavailable_product, staff_headers):
    product, headers, _, _ = unavailable_product
    v2 = await get_ok(api_client, "/api/catalog/v2", headers)
    assert v2["products"][0]["inStock"] is False and v2["facets"]["inStockCount"] == 0
    assert (await get_ok(api_client, "/api/catalog/v2?in_stock=true", headers))["products"] == []
    assert (await get_ok(api_client, "/api/catalog?in_stock=true", headers))["items"] == []
    assert (
        await get_ok(api_client, "/api/v1/admin/products?in_stock=true", staff_headers["admin"])
    )["items"] == []
    detail = await get_ok(api_client, f"/api/v1/admin/products/{product}", staff_headers["admin"])
    assert [
        detail[key]
        for key in (
            "onHandStock",
            "reservedStock",
            "nonSellableStock",
            "availableStock",
            "inventoryInitialized",
        )
    ] == [20, 6, 14, 0, True]
    portal = await get_ok(api_client, "/api/v1/portal", staff_headers["admin"])
    assert portal["stats"]["inStockProducts"] == 0 and portal["stats"]["inventoryEnabled"] is True
    async with async_session() as db:
        catalog = await _catalog(db, {"enable_inventory": True})
    assert (catalog["inStock"], catalog["outOfStock"], catalog["lowStock"]) == (0, 1, 0)
    draft_version = (await get_ok(api_client, "/api/v1/buyer/draft-cart", headers))["version"]
    draft = await api_client.put(
        "/api/v1/buyer/draft-cart",
        headers=headers,
        json={"expectedVersion": draft_version, "items": [{"productId": product, "quantity": 1}]},
    )
    assert draft.status_code == 200 and draft.json()["items"] == [], draft.text
    checkout = await order_fixtures.submit(
        api_client, headers, product, quantity=1, key="no-quarantine"
    )
    assert checkout.status_code == 409, checkout.text
    subscribed = await api_client.post(
        "/api/v1/notifications/stock-alerts", headers=headers, json={"productId": product}
    )
    assert subscribed.status_code == 201, subscribed.text
    assert await process_stock_alert_batch() == 0
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT count(*) FROM notifications WHERE type='stock_alert'"))
            == 0
        )


@pytest.mark.parametrize("ready_checkout", [6], indirect=True)
async def test_hidden_stock_does_not_leak_new_quantities(api_client, unavailable_product):
    product, headers, _, _ = unavailable_product
    rows = [
        (await get_ok(api_client, "/api/v1/portal", headers))["products"][0],
        (await get_ok(api_client, "/api/catalog/v2", headers))["products"][0],
        (await get_ok(api_client, "/api/catalog", headers))["items"][0],
        await get_ok(api_client, f"/api/catalog/{product}", headers),
    ]
    for row in rows:
        assert row["stock"] is None and row["inStock"] is False
        assert not set(row) & {
            "nonSellableStock",
            "non_sellable_stock",
            "onHandStock",
            "availableStock",
            "reservedStock",
            "inventoryInitialized",
            "location_id",
            "locationId",
            "balances",
        }


@pytest.mark.parametrize("ready_checkout", [6], indirect=True)
async def test_inventory_disabled_semantics_unchanged(
    api_client, unavailable_product, staff_headers
):
    product, headers, _, _ = unavailable_product
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    for path, key in [
        ("/api/catalog/v2?in_stock=true", "products"),
        ("/api/catalog?in_stock=true", "items"),
    ]:
        row = (await get_ok(api_client, path, headers))[key][0]
        assert row["inStock"] is True and row["inventoryEnabled"] is False and row["stock"] is None
    draft_version = (await get_ok(api_client, "/api/v1/buyer/draft-cart", headers))["version"]
    draft = await api_client.put(
        "/api/v1/buyer/draft-cart",
        headers=headers,
        json={"expectedVersion": draft_version, "items": [{"productId": product, "quantity": 1}]},
    )
    assert draft.status_code == 200 and draft.json()["items"] == [
        {"productId": product, "quantity": 1}
    ], draft.text
    checkout = await order_fixtures.submit(
        api_client, headers, product, quantity=1, key="disabled-quarantine"
    )
    assert checkout.status_code == 200, checkout.text
    portal = await get_ok(api_client, "/api/v1/portal", staff_headers["admin"])
    assert portal["stats"]["inventoryEnabled"] is False
    async with async_session() as db:
        assert (await _catalog(db, {"enable_inventory": False}))["inventoryEnabled"] is False
    rejected = await api_client.post(
        "/api/v1/notifications/stock-alerts", headers=headers, json={"productId": product}
    )
    assert rejected.status_code == 409 and rejected.json()["code"] == "INVENTORY_DISABLED"
    assert await process_stock_alert_batch() == 0


@pytest.mark.parametrize("ready_checkout", [6], indirect=True)
async def test_restock_quarantine_to_sellable_reuses_existing_subscription_cycle(
    api_client, unavailable_product
):
    from uuid import uuid4

    from app.modules.inventory.ledger_schemas import BalanceDelta, InventorySource
    from app.modules.inventory.ledger_service import post_inventory_command

    from .test_access_control import assign_role
    from .test_internal_inventory_ledger import posting_identity

    product, headers, where, _ = unavailable_product
    subscription = await api_client.post(
        "/api/v1/notifications/stock-alerts", headers=headers, json={"productId": product}
    )
    assert subscription.status_code == 201, subscription.text
    assert await process_stock_alert_batch() == 0
    await assign_role(["inventory.read", "inventory.adjust", "inventory.approve"])

    async def classify(delta):
        # Internal posting fixture, not a claim/return or approval API acceptance.
        async with async_session() as db, db.begin():
            posting_identity(db)
            actor = await db.scalar(
                text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
            )
            version = await db.scalar(
                text(
                    "SELECT version FROM inventory_balances WHERE product_id=:p AND location_id=:l"
                ),
                {"p": product, "l": where},
            )
            await post_inventory_command(
                db,
                operation_id=uuid4(),
                actor_id=actor,
                kind="adjustment",
                request_hash="a" * 64,
                source=InventorySource(type="adjustment", id=1, version=1),
                reason_code="restock" if delta < 0 else "damage",
                reason="Synthetic posted quarantine classification for read-model acceptance",
                deltas=[
                    BalanceDelta(
                        product_id=product,
                        location_id=where,
                        non_sellable=delta,
                        expected_version=version,
                    )
                ],
                allocation_changes=[],
                order_id=None,
                request_id=None,
            )

    await classify(-1)
    assert await process_stock_alert_batch() == 1
    assert await process_stock_alert_batch() == 0
    listed = await get_ok(api_client, "/api/catalog/v2?in_stock=true", headers)
    assert len(listed["products"]) == listed["facets"]["inStockCount"] == 1
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT count(*) FROM notifications WHERE type='stock_alert'"))
            == 1
        )
        assert (
            await db.execute(
                text("SELECT availability_cycle,notified_cycle,active FROM stock_alerts")
            )
        ).one() == (1, 1, False)
    await classify(1)
    rearmed = await api_client.post(
        "/api/v1/notifications/stock-alerts", headers=headers, json={"productId": product}
    )
    assert rearmed.status_code == 201 and rearmed.json()["id"] == subscription.json()["id"], (
        rearmed.text
    )
    assert await process_stock_alert_batch() == 0
    await classify(-1)
    assert await process_stock_alert_batch() == 1
    assert await process_stock_alert_batch() == 0
    async with engine.connect() as db:
        assert (
            await db.execute(
                text("SELECT availability_cycle,notified_cycle,active FROM stock_alerts")
            )
        ).one() == (2, 2, False)
        assert (
            await db.scalar(text("SELECT count(*) FROM notifications WHERE type='stock_alert'"))
            == 2
        )


@pytest.mark.parametrize("ready_checkout", [6], indirect=True)
async def test_catalog_inventory_read_prerequisite_is_enforced(
    api_client, unavailable_product, staff_headers
):
    from .test_access_control import assign_role

    product, _, _, _ = unavailable_product
    await assign_role(["catalog.read"])
    for path in (f"/api/v1/admin/products/{product}", "/api/v1/admin/products"):
        response = await api_client.get(path, headers=staff_headers["admin"])
        assert response.status_code == 403 and response.json()["code"] == "ACCESS_POLICY_INVALID", (
            response.text
        )
        assert not set(response.json()) & {
            "onHandStock",
            "reservedStock",
            "nonSellableStock",
            "availableStock",
            "inventoryInitialized",
        }


@pytest.mark.parametrize("ready_checkout", [6], indirect=True)
async def test_visible_stock_keeps_enabled_available_and_disabled_on_hand_policy(
    api_client, unavailable_product
):
    product, headers, _, _ = unavailable_product
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE products SET show_stock_to_buyers=true WHERE id=:id"), {"id": product}
        )
    for row in [
        (await get_ok(api_client, "/api/catalog/v2", headers))["products"][0],
        (await get_ok(api_client, "/api/v1/portal", headers))["products"][0],
        await get_ok(api_client, f"/api/catalog/{product}", headers),
    ]:
        assert row["stock"] == 0 and row["inStock"] is False
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    for row in [
        (await get_ok(api_client, "/api/catalog/v2", headers))["products"][0],
        (await get_ok(api_client, "/api/v1/portal", headers))["products"][0],
        await get_ok(api_client, f"/api/catalog/{product}", headers),
    ]:
        assert row["stock"] == 20 and row["inStock"] is True and row["inventoryEnabled"] is False


async def test_admin_distinguishes_uninitialized_stock_from_initialized_zero(
    api_client, buyer_headers, staff_headers
):
    legacy = await get_ok(api_client, "/api/v1/admin/products/1", staff_headers["admin"])
    assert legacy["onHandStock"] == 10 and legacy["inventoryInitialized"] is False
    response = await api_client.post(
        "/api/v1/admin/products",
        headers=staff_headers["admin"],
        json={
            "sku": "OBSERVED-ZERO",
            "name": "Synthetic zero",
            "category": "GENERAL HOUSEHOLDS",
            "price": "100.00",
            "stock": 0,
        },
    )
    assert response.status_code == 201, response.text
    row = response.json()["product"]
    assert (
        row["onHandStock"],
        row["reservedStock"],
        row["nonSellableStock"],
        row["availableStock"],
        row["inventoryInitialized"],
    ) == (0, 0, 0, 0, True)
