"""T039 authenticated quote and persisted price snapshot checks."""

from decimal import Decimal

import pytest
from app.platform.database.database import engine
from sqlalchemy import text

from . import test_internal_context_catalog as catalog_fixtures

actors = catalog_fixtures.actors
context_book = catalog_fixtures.context_book
catalog_book = catalog_fixtures.catalog_book
pytestmark = pytest.mark.integration


async def test_quote_uses_aggregate_quantity_without_reserving(api_client, catalog_book):
    auth = catalog_book["auth"]["integration-buyer"]
    product = catalog_book["product"]
    async with engine.connect() as db:
        before = (
            await db.execute(
                text("SELECT stock,reserved_stock FROM products WHERE id=:id"), {"id": product}
            )
        ).one()
        orders_before = await db.scalar(text("SELECT count(*) FROM orders"))
    response = await api_client.post(
        "/api/v1/buyer/pricing/quote",
        headers=auth,
        json={
            "items": [
                {"product_id": str(product), "quantity": 4},
                {"product_id": str(product), "quantity": 6},
            ]
        },
    )
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    data = response.json()
    assert data["total"] == "800.00" and len(data["items"]) == 1
    assert data["items"][0]["quantity"] == 10 and data["items"][0]["effective_price"] == "80.00"
    assert data["items"][0]["price_source"] == "category_rule"
    async with engine.connect() as db:
        assert (
            await db.execute(
                text("SELECT stock,reserved_stock FROM products WHERE id=:id"), {"id": product}
            )
        ).one() == before
        assert await db.scalar(text("SELECT count(*) FROM orders")) == orders_before


async def test_minimum_quantity_catalog_matches_quote(api_client, catalog_book):
    auth = catalog_book["auth"]["integration-buyer"]
    product = catalog_book["product"]
    async with engine.begin() as db:
        await db.execute(text("UPDATE products SET minimum_order=10 WHERE id=:id"), {"id": product})
    card = await api_client.get("/api/v1/catalog/v2", headers=auth)
    quote = await api_client.post(
        "/api/v1/buyer/pricing/quote",
        headers=auth,
        json={"items": [{"product_id": str(product), "quantity": 10}]},
    )
    assert card.status_code == quote.status_code == 200, (card.text, quote.text)
    assert Decimal(card.json()["products"][0]["price"]) == Decimal(
        quote.json()["items"][0]["effective_price"]
    )


@pytest.mark.parametrize(
    "item",
    [
        {"product_id": "01", "quantity": 1},
        {"product_id": "1", "quantity": True},
        {"product_id": "1", "quantity": 0},
        {"product_id": "1", "quantity": 1, "buyer_id": "2"},
    ],
)
async def test_quote_rejects_invalid_input(api_client, catalog_book, item):
    response = await api_client.post(
        "/api/v1/buyer/pricing/quote",
        headers=catalog_book["auth"]["integration-buyer"],
        json={"items": [item]},
    )
    assert response.status_code == 422 and response.json()["code"] == "INPUT_INVALID"


async def test_price_rule_change_after_quote_requires_review_and_no_order(api_client, catalog_book):
    auth = catalog_book["auth"]["integration-buyer"]
    product = catalog_book["product"]
    quote = await api_client.post(
        "/api/v1/buyer/pricing/quote",
        headers=auth,
        json={"items": [{"product_id": str(product), "quantity": 1}]},
    )
    assert quote.status_code == 200, quote.text
    quoted = quote.json()["items"][0]
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
        await db.execute(
            text("UPDATE customer_price_rules SET unit_price=70,version=version+1 WHERE id=:id"),
            {"id": catalog_book["buyer_rule"]},
        )
        await db.execute(text("UPDATE pricing_revision SET version=version+1 WHERE id=1"))
    body = {
        "items": [
            {"product_id": product, "quantity": 1, "expected_unit_price": quoted["effective_price"]}
        ]
    }
    result = await api_client.post("/api/v1/orders", headers=auth, json=body)
    assert result.status_code == 409 and result.json()["code"] == "PRICE_CHANGED", result.text
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM orders")) == 0


async def test_idempotent_order_replay_retains_original_prices_after_assignment_change(
    api_client, catalog_book
):
    auth = {**catalog_book["auth"]["integration-buyer"], "Idempotency-Key": "context-replay-case"}
    product = catalog_book["product"]
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    body = {"items": [{"product_id": product, "quantity": 1, "expected_unit_price": "85.00"}]}
    first = await api_client.post("/api/v1/orders", headers=auth, json=body)
    assert first.status_code == 200, first.text
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE buyer_price_categories SET category_id=NULL,version=version+1 WHERE buyer_id=:id"
            ),
            {"id": catalog_book["buyer"]},
        )
        await db.execute(
            text("UPDATE customer_price_rules SET unit_price=70,version=version+1 WHERE id=:id"),
            {"id": catalog_book["buyer_rule"]},
        )
        await db.execute(text("UPDATE pricing_revision SET version=version+1 WHERE id=1"))
    second = await api_client.post("/api/v1/orders", headers=auth, json=body)
    assert second.status_code == 200 and second.json() == first.json(), second.text
    async with engine.connect() as db:
        item = (
            await db.execute(
                text(
                    "SELECT unit_price,price_source,price_rule_id,price_rule_version,pricing_revision FROM order_items"
                )
            )
        ).one()
        assert item == (Decimal("85.00"), "buyer_rule", catalog_book["buyer_rule"], 1, 1)
        assert await db.scalar(text("SELECT count(*) FROM orders")) == 1


async def test_rule_update_racing_submit_serializes_one_complete_price_context(
    api_client, catalog_book
):
    import asyncio

    auth = catalog_book["auth"]["integration-buyer"]
    product = catalog_book["product"]
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    async with engine.connect() as writer:
        transaction = await writer.begin()
        await writer.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        await writer.execute(
            text("UPDATE customer_price_rules SET unit_price=70,version=version+1 WHERE id=:id"),
            {"id": catalog_book["buyer_rule"]},
        )
        await writer.execute(text("UPDATE pricing_revision SET version=version+1 WHERE id=1"))
        task = asyncio.create_task(
            api_client.post(
                "/api/v1/orders",
                headers=auth,
                json={
                    "items": [
                        {"product_id": product, "quantity": 1, "expected_unit_price": "85.00"}
                    ]
                },
            )
        )
        try:
            for _ in range(100):
                async with engine.connect() as observer:
                    waiting = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%pg_advisory_xact_lock_shared%'"
                        )
                    )
                if waiting:
                    break
                await asyncio.sleep(0.02)
            assert waiting and not task.done()
            await transaction.commit()
            result = await asyncio.wait_for(task, 10)
            assert result.status_code == 409 and result.json()["code"] == "PRICE_CHANGED", (
                result.text
            )
            async with engine.connect() as db:
                assert await db.scalar(text("SELECT count(*) FROM orders")) == 0
        finally:
            if transaction.is_active:
                await transaction.rollback()
            if not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)


async def test_reorder_uses_current_price_but_preserves_original_order(api_client, catalog_book):
    auth = catalog_book["auth"]["integration-buyer"]
    product = catalog_book["product"]
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    first = await api_client.post(
        "/api/v1/orders", headers=auth, json={"items": [{"product_id": product, "quantity": 1}]}
    )
    assert first.status_code == 200, first.text
    number = first.json()["order_number"]
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE orders SET status='delivered' WHERE order_number=:number"),
            {"number": number},
        )
        await db.execute(
            text("UPDATE customer_price_rules SET unit_price=70,version=version+1 WHERE id=:id"),
            {"id": catalog_book["buyer_rule"]},
        )
        await db.execute(text("UPDATE pricing_revision SET version=version+1 WHERE id=1"))
    result = await api_client.get(f"/api/v1/orders/{number}/reorder", headers=auth)
    assert result.status_code == 200, result.text
    item = result.json()["items"][0]
    assert item["priced_for_quantity"] == 1
    assert Decimal(str(item["current_price"])) == Decimal("70.00")
    assert (
        Decimal(str(item["historical_price"])) == Decimal("85.00")
        and "PRICE_CHANGED" in item["issues"]
    )
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT unit_price FROM order_items")) == Decimal("85.00")


async def test_066_retains_price_provenance_and_legacy_unknown_on_reupgrade(
    api_client, catalog_book
):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from sqlalchemy.exc import IntegrityError

    from .test_internal_customer_categories import migration

    auth = catalog_book["auth"]["integration-buyer"]
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    result = await api_client.post(
        "/api/v1/orders",
        headers=auth,
        json={"items": [{"product_id": catalog_book["product"], "quantity": 1}]},
    )
    assert result.status_code == 200, result.text
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO order_items(order_id,product_id,quantity,unit_price,fulfilled_quantity) SELECT order_id,product_id,1,100,0 FROM order_items LIMIT 1"
            )
        )
        before = (
            await db.execute(
                text(
                    "SELECT id,unit_price,price_source,price_rule_id,price_rule_version,pricing_revision FROM order_items ORDER BY id"
                )
            )
        ).all()
        assert before[0].price_source == "buyer_rule" and before[1].price_source is None

        def cycle(connection):
            with Operations.context(MigrationContext.configure(connection)):
                module = migration()
                module.downgrade()
                module.upgrade()
                module.upgrade()

        await db.run_sync(cycle)
        assert (
            await db.execute(
                text(
                    "SELECT id,unit_price,price_source,price_rule_id,price_rule_version,pricing_revision FROM order_items ORDER BY id"
                )
            )
        ).all() == before
        with pytest.raises(IntegrityError):
            async with db.begin_nested():
                await db.execute(
                    text("UPDATE order_items SET unit_price=1 WHERE id=:id"), {"id": before[0].id}
                )
        with pytest.raises(IntegrityError):
            async with db.begin_nested():
                await db.execute(
                    text(
                        "UPDATE order_items SET price_source='base',pricing_revision=1 WHERE id=:id"
                    ),
                    {"id": before[1].id},
                )


async def test_submit_duplicate_product_lines_uses_one_aggregate_band(api_client, catalog_book):
    product = catalog_book["product"]
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    result = await api_client.post(
        "/api/v1/orders",
        headers=catalog_book["auth"]["integration-buyer"],
        json={
            "items": [
                {"product_id": product, "quantity": 4, "expected_unit_price": "80.00"},
                {"product_id": product, "quantity": 6, "expected_unit_price": "80.00"},
            ]
        },
    )
    assert result.status_code == 200, result.text
    assert Decimal(str(result.json()["total"])) == Decimal("800.00")
    async with engine.connect() as db:
        rows = (
            await db.execute(
                text(
                    "SELECT quantity,unit_price,price_source,price_rule_id FROM order_items ORDER BY quantity"
                )
            )
        ).all()
        assert rows == [
            (4, Decimal("80.00"), "category_rule", catalog_book["category_rule"]),
            (6, Decimal("80.00"), "category_rule", catalog_book["category_rule"]),
        ]


async def test_quote_is_bound_to_buyer_and_rejects_identity_selectors_and_staff(
    api_client, catalog_book
):
    product = str(catalog_book["product"])
    body = {"items": [{"product_id": product, "quantity": 1}]}
    first = await api_client.post(
        "/api/v1/buyer/pricing/quote", headers=catalog_book["auth"]["integration-buyer"], json=body
    )
    second = await api_client.post(
        "/api/v1/buyer/pricing/quote",
        headers=catalog_book["auth"]["context-other-buyer"],
        json=body,
    )
    assert first.status_code == second.status_code == 200
    assert (
        first.json()["items"][0]["effective_price"] == "85.00"
        and second.json()["items"][0]["effective_price"] == "1.00"
    )
    invalid = await api_client.post(
        "/api/v1/buyer/pricing/quote",
        headers=catalog_book["auth"]["integration-buyer"],
        json={**body, "buyer_id": str(catalog_book["other"])},
    )
    assert invalid.status_code == 422 and invalid.json()["code"] == "INPUT_INVALID"
    for role in ("admin", "super_admin"):
        denied = await api_client.post(
            "/api/v1/buyer/pricing/quote", headers=catalog_book["staff_auth"][role], json=body
        )
        assert denied.status_code == 403, denied.text


async def test_pre_066_order_line_remains_unknown_after_upgrade(catalog_book):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    from .test_internal_customer_categories import migration

    async with engine.connect() as db:
        transaction = await db.begin()
        try:
            await db.execute(text("DROP TRIGGER order_item_price_provenance ON order_items"))
            await db.execute(
                text(
                    "ALTER TABLE order_items DROP COLUMN price_source, DROP COLUMN price_rule_id, DROP COLUMN price_rule_version, DROP COLUMN pricing_revision"
                )
            )
            order_id = await db.scalar(
                text(
                    "INSERT INTO orders(order_number,buyer_id,total_amount,item_count,status,currency) VALUES('LEGACY-CONTEXT-TEST',:buyer,100,1,'delivered','LKR') RETURNING id"
                ),
                {"buyer": catalog_book["buyer"]},
            )
            line_id = await db.scalar(
                text(
                    "INSERT INTO order_items(order_id,product_id,quantity,unit_price,fulfilled_quantity) VALUES(:order_id,:product,1,100,1) RETURNING id"
                ),
                {"order_id": order_id, "product": catalog_book["product"]},
            )

            def upgrade(connection):
                with Operations.context(MigrationContext.configure(connection)):
                    migration().upgrade()

            await db.run_sync(upgrade)
            row = (
                await db.execute(
                    text(
                        "SELECT unit_price,price_source,price_rule_id,price_rule_version,pricing_revision FROM order_items WHERE id=:id"
                    ),
                    {"id": line_id},
                )
            ).one()
            assert tuple(row) == (Decimal("100.00"), None, None, None, None)
        finally:
            await transaction.rollback()


async def test_stale_revision_requires_review_even_when_price_is_unchanged(
    api_client, catalog_book
):
    auth = catalog_book["auth"]["integration-buyer"]
    product = catalog_book["product"]
    quote = await api_client.post(
        "/api/v1/buyer/pricing/quote",
        headers=auth,
        json={"items": [{"product_id": str(product), "quantity": 1}]},
    )
    assert quote.status_code == 200, quote.text
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
        await db.execute(text("UPDATE pricing_revision SET version=version+1 WHERE id=1"))
    body = {
        "items": [
            {
                "product_id": product,
                "quantity": 1,
                "expected_unit_price": "85.00",
                "expected_pricing_revision": quote.json()["pricing_revision"],
            }
        ]
    }
    result = await api_client.post("/api/v1/orders", headers=auth, json=body)
    assert result.status_code == 409 and result.json()["code"] == "PRICE_CHANGED", result.text
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM orders")) == 0


async def test_revoked_buyer_cannot_replay_after_waiting_for_policy_fence(api_client, catalog_book):
    import asyncio

    auth = {**catalog_book["auth"]["integration-buyer"], "Idempotency-Key": "policy-replay-case"}
    body = {"items": [{"product_id": catalog_book["product"], "quantity": 1}]}
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    first = await api_client.post("/api/v1/orders", headers=auth, json=body)
    assert first.status_code == 200, first.text
    async with engine.connect() as holder:
        transaction = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042901)"))
        task = asyncio.create_task(api_client.post("/api/v1/orders", headers=auth, json=body))
        try:
            for _ in range(100):
                async with engine.connect() as observer:
                    waiting = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%pg_advisory_xact_lock_shared%'"
                        )
                    )
                if waiting:
                    break
                await asyncio.sleep(0.02)
            assert waiting and not task.done()
            async with engine.begin() as db:
                await db.execute(
                    text("DELETE FROM auth_sessions WHERE id='integration-buyer-live'")
                )
            await transaction.commit()
            result = await asyncio.wait_for(task, 10)
            assert result.status_code == 401 and "order_number" not in result.json(), result.text
            async with engine.connect() as db:
                assert await db.scalar(text("SELECT count(*) FROM orders")) == 1
        finally:
            if transaction.is_active:
                await transaction.rollback()
            if not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)


async def test_quote_and_submit_reject_total_overflow_without_order(api_client, catalog_book):
    product = catalog_book["product"]
    auth = catalog_book["auth"]["integration-buyer"]
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
        await db.execute(
            text(
                "UPDATE customer_price_rules SET active=false,version=version+1 WHERE product_id=:id"
            ),
            {"id": product},
        )
        await db.execute(
            text(
                "UPDATE products SET price=999999999999.99,offer_price=NULL,offer_starts_at=NULL,offer_ends_at=NULL WHERE id=:id"
            ),
            {"id": product},
        )
    quote = await api_client.post(
        "/api/v1/buyer/pricing/quote",
        headers=auth,
        json={"items": [{"product_id": str(product), "quantity": 2}]},
    )
    assert quote.status_code == 422 and quote.json()["code"] == "PRICE_TOTAL_OVERFLOW", quote.text
    order = await api_client.post(
        "/api/v1/orders", headers=auth, json={"items": [{"product_id": product, "quantity": 2}]}
    )
    assert order.status_code == 422 and order.json()["code"] == "PRICE_TOTAL_OVERFLOW", order.text
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM orders")) == 0
