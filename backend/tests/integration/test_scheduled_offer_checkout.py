"""Real PostgreSQL offer writes, catalog aggregates and locked checkout regression."""

import importlib.util
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.modules.catalog import products_router, service
from app.modules.inventory import services
from app.platform.database.database import engine
from sqlalchemy.exc import IntegrityError

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("ledger_virtual_locations")]
ADMIN = {"Authorization": "Bearer admin-token"}
BUYER = {"Authorization": "Bearer buyer-token"}
BASE = "/api/v1/admin/products"


def freeze(monkeypatch, at):
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return at

    for module in (products_router, service, services):
        monkeypatch.setattr(module, "datetime", Clock)


async def detail(client):
    response = await client.get(f"{BASE}/1", headers=ADMIN)
    assert response.status_code == 200, response.text
    return response.json()


async def schedule(client, start, end):
    current = await detail(client)
    response = await client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={
            "expected_updated_at": current["updatedAt"],
            "offer_price": "75.00",
            "offer_starts_at": start.isoformat(),
            "offer_ends_at": end.isoformat(),
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["product"]


@pytest.mark.asyncio
@pytest.mark.usefixtures("ledger_buyer_session")
async def test_offer_reads_sort_facets_cursor_checkout_and_history(api_client, monkeypatch):
    start = datetime.now(timezone.utc) + timedelta(minutes=5)
    end = start + timedelta(hours=1)
    await schedule(api_client, start, end)
    for at, price, count in [
        (start - timedelta(microseconds=1), 100, 0),
        (start, 75, 1),
        (end, 100, 0),
    ]:
        freeze(monkeypatch, at)
        response = await api_client.get(
            "/api/v1/catalog/v2?on_offer=true&sort=price", headers=BUYER
        )
        assert response.status_code == 200, response.text
        data = response.json()
        assert data["totalCount"] == count and data["facets"]["offerCount"] == count
        assert (
            data["nextOfferBoundaryAt"] is not None
            if at < end
            else data["nextOfferBoundaryAt"] is None
        )
        for url in ("/api/v1/catalog", "/api/v1/catalog/v2"):
            listing = (await api_client.get(url, headers=BUYER)).json()
            assert Decimal(str(listing["items"][0]["price"])) == price
        public = (await api_client.get("/api/v1/catalog/1", headers=BUYER)).json()
        assert Decimal(str(public["price"])) == price
        assert "offerPrice" not in public
    freeze(monkeypatch, start)
    payload = {"items": [{"product_id": 1, "quantity": 2, "expected_unit_price": "75.00"}]}
    headers = {**BUYER, "Idempotency-Key": "scheduled-offer-order"}
    response = await api_client.post("/api/v1/orders", headers=headers, json=payload)
    assert response.status_code in (200, 201), response.text
    accepted = response.json()
    freeze(monkeypatch, end)
    replay = await api_client.post("/api/v1/orders", headers=headers, json=payload)
    assert replay.status_code in (200, 201), replay.text
    assert replay.json()["order_number"] == accepted["order_number"]
    rejected = await api_client.post("/api/v1/orders", headers=BUYER, json=payload)
    assert rejected.status_code == 409 and "PRICE_CHANGED" in rejected.text
    async with engine.connect() as connection:
        row = (
            await connection.execute(
                sa.text("SELECT unit_price, original_price, line_total FROM order_items")
            )
        ).one()
        assert tuple(row) == (Decimal("75"), Decimal("100"), Decimal("150"))
        assert (
            await connection.execute(sa.text("SELECT price FROM products WHERE id=1"))
        ).scalar_one() == 100


@pytest.mark.asyncio
async def test_offer_omission_cancellation_and_atomic_bulk(api_client):
    start = datetime.now(timezone.utc) + timedelta(minutes=5)
    end = start + timedelta(hours=1)
    current = await schedule(api_client, start, end)
    # Legacy feed updates base and stock without clearing schedule.
    response = await api_client.put(
        "/api/v1/admin/catalog",
        headers=ADMIN,
        json={
            "products": [
                {
                    "sku": "INT-TEA",
                    "name": "Integration Tea",
                    "category": "GENERAL HOUSEHOLDS",
                    "price": "110",
                    "stock": 10,
                }
            ]
        },
    )
    assert response.status_code == 200, response.text
    current = await detail(api_client)
    assert current["offerPrice"] == 75 and current["price"] == 110
    # Entire batch fails, including an otherwise valid new SKU and audit writes.
    response = await api_client.post(
        f"{BASE}/bulk-upsert",
        headers=ADMIN,
        json={
            "products": [
                {
                    "sku": "NEW-OFFER",
                    "name": "New",
                    "category": "GENERAL HOUSEHOLDS",
                    "price": "50",
                    "stock": 2,
                },
                {
                    "sku": "INT-TEA",
                    "name": "Invalid",
                    "category": "GENERAL HOUSEHOLDS",
                    "price": "70",
                    "stock": 10,
                },
            ]
        },
    )
    assert response.status_code == 422, response.text
    assert response.json()["data"]["errors"][0]["row"] == 1
    async with engine.connect() as connection:
        assert (
            await connection.execute(sa.text("SELECT count(*) FROM products WHERE sku='NEW-OFFER'"))
        ).scalar_one() == 0
    clear = await api_client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={
            "expected_updated_at": current["updatedAt"],
            "offer_price": None,
            "offer_starts_at": None,
            "offer_ends_at": None,
        },
    )
    assert clear.status_code == 200, clear.text
    assert clear.json()["product"]["offerPrice"] is None
    assert clear.json()["product"]["price"] == 110
    stale = await api_client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={"expected_updated_at": current["updatedAt"], "name": "stale"},
    )
    assert stale.status_code == 409


@pytest.mark.asyncio
async def test_postgresql_constraint_and_data_preserving_migration(api_client):
    start = datetime.now(timezone.utc) + timedelta(minutes=5)
    end = start + timedelta(hours=1)
    await schedule(api_client, start, end)
    with pytest.raises(IntegrityError):
        async with engine.begin() as connection:
            await connection.execute(sa.text("UPDATE products SET offer_price=price WHERE id=1"))
    with pytest.raises(IntegrityError):
        async with engine.begin() as connection:
            await connection.execute(sa.text("UPDATE products SET offer_ends_at=NULL WHERE id=1"))
    path = (
        Path(products_router.__file__).parents[2]
        / "migrations/versions/052_product_scheduled_offers.py"
    )
    spec = importlib.util.spec_from_file_location("offer_migration", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    async with engine.begin() as connection:

        def roundtrip(sync):
            with Operations.context(MigrationContext.configure(sync)):
                module.downgrade()
                module.upgrade()

        await connection.run_sync(roundtrip)
        result = (
            await connection.execute(
                sa.text(
                    "SELECT price,offer_price,offer_starts_at,offer_ends_at FROM products WHERE id=1"
                )
            )
        ).one()
        assert tuple(result) == (Decimal("100"), Decimal("75"), start, end)


@pytest.mark.asyncio
async def test_put_and_bulk_require_explicit_legacy_comparison_clear(api_client):
    current = await detail(api_client)
    response = await api_client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={
            "expected_updated_at": current["updatedAt"],
            "old_price": "120",
        },
    )
    assert response.status_code == 200, response.text
    current = response.json()["product"]
    start = datetime.now(timezone.utc) + timedelta(minutes=5)
    values = {
        "sku": "INT-TEA",
        "name": "Tea",
        "category": "GENERAL HOUSEHOLDS",
        "price": "100",
        "stock": 10,
        "offer_price": "75",
        "offer_starts_at": start.isoformat(),
        "offer_ends_at": (start + timedelta(hours=1)).isoformat(),
    }
    response = await api_client.put(
        f"{BASE}/1", headers=ADMIN, json={**values, "expected_updated_at": current["updatedAt"]}
    )
    assert response.status_code == 422 and response.json()["code"] == "OFFER_LEGACY_CONFLICT", (
        response.text
    )
    response = await api_client.post(
        f"{BASE}/bulk-upsert", headers=ADMIN, json={"products": [values]}
    )
    assert response.status_code == 422 and response.json()["code"] == "OFFER_LEGACY_CONFLICT", (
        response.text
    )
    assert (await detail(api_client))["oldPrice"] == 120
    response = await api_client.put(
        f"{BASE}/1",
        headers=ADMIN,
        json={**values, "old_price": None, "expected_updated_at": current["updatedAt"]},
    )
    assert response.status_code == 200 and response.json()["product"]["offerPrice"] == 75, (
        response.text
    )


@pytest.mark.asyncio
@pytest.mark.usefixtures("legacy_buyer_session")
async def test_effective_sql_sort_buckets_and_global_cursor_boundary(api_client, monkeypatch):
    start = datetime.now(timezone.utc) + timedelta(minutes=5)
    end = start + timedelta(hours=1)
    for sku, price, offer in [("SCHEDULED-SORT", "6000", "3500"), ("REGULAR-SORT", "4000", None)]:
        values = {
            "sku": sku,
            "name": sku,
            "category": "GENERAL HOUSEHOLDS",
            "price": price,
            "stock": 10,
        }
        if offer:
            values.update(
                offer_price=offer, offer_starts_at=start.isoformat(), offer_ends_at=end.isoformat()
            )
        response = await api_client.post(BASE, headers=ADMIN, json=values)
        assert response.status_code == 201, response.text
    freeze(monkeypatch, start - timedelta(seconds=1))
    future = (await api_client.get("/api/v1/catalog/v2?on_offer=true", headers=BUYER)).json()
    assert future["items"] == [] and future["nextOfferBoundaryAt"] is not None
    first = (await api_client.get("/api/v1/catalog/v2?sort=price&limit=1", headers=BUYER)).json()
    assert first["items"][0]["sku"] == "INT-TEA"
    assert first["facets"]["priceBuckets"][1]["count"] == 1
    cursor = first["nextCursor"]
    freeze(monkeypatch, start)
    expired = await api_client.get(
        "/api/v1/catalog/v2", headers=BUYER, params={"sort": "price", "cursor": cursor}
    )
    assert expired.status_code == 409 and expired.json()["code"] == "CATALOG_CURSOR_EXPIRED"
    active = (await api_client.get("/api/v1/catalog/v2?sort=price", headers=BUYER)).json()
    assert [row["sku"] for row in active["items"]] == ["INT-TEA", "SCHEDULED-SORT", "REGULAR-SORT"]
    assert (
        len(active["facets"]["priceBuckets"]) == 1
        and active["facets"]["priceBuckets"][0]["count"] == 3
    )
    descending = (await api_client.get("/api/v1/catalog/v2?sort=-price", headers=BUYER)).json()
    assert [row["sku"] for row in descending["items"]] == [
        "REGULAR-SORT",
        "SCHEDULED-SORT",
        "INT-TEA",
    ]
    freeze(monkeypatch, end)
    expired = (await api_client.get("/api/v1/catalog/v2?sort=price", headers=BUYER)).json()
    assert [row["sku"] for row in expired["items"]] == ["INT-TEA", "REGULAR-SORT", "SCHEDULED-SORT"]
    assert expired["facets"]["offerCount"] == 0
