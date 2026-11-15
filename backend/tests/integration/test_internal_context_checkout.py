"""T039 authenticated quote and persisted price snapshot checks."""

import asyncio
import json
from decimal import Decimal
from uuid import uuid4

import pytest
from app.modules.inventory.bootstrap import initialize_product_inventory, read_opening_products
from app.platform.database.database import async_session, engine
from sqlalchemy import text

from . import test_internal_context_catalog as catalog_fixtures

actors = catalog_fixtures.actors
context_book = catalog_fixtures.context_book
catalog_book = catalog_fixtures.catalog_book
pytestmark = pytest.mark.integration


async def checkout_effects():
    async with engine.connect() as db:
        return {
            key: await db.scalar(text(sql))
            for key, sql in {
                "orders": "SELECT count(*) FROM orders",
                "lines": "SELECT count(*) FROM order_items",
                "replays": "SELECT count(*) FROM idempotency_keys",
                "reservations": "SELECT count(*) FROM inventory_commands WHERE kind='reserve'",
                "movements": "SELECT count(*) FROM stock_movements",
                "allocations": "SELECT count(*) FROM reservation_allocations",
                "balance_reserved": "SELECT COALESCE(sum(reserved),0) FROM inventory_balances",
                "stock": "SELECT stock FROM products WHERE sku='INT-TEA'",
                "reserved": "SELECT reserved_stock FROM products WHERE sku='INT-TEA'",
                "history": "SELECT count(*) FROM order_status_history",
                "notifications": "SELECT count(*) FROM notifications",
                "email": "SELECT count(*) FROM email_outbox",
                "audit": "SELECT count(*) FROM audit_events",
            }.items()
        }


async def initialize_checkout_product(product):
    async with async_session() as db, db.begin():
        opening = (await read_opening_products(db, product_id=product))[0]
        await initialize_product_inventory(db, opening)


async def support_headers(catalog_book, monkeypatch):
    from .test_access_control import install_real_verifier

    token = install_real_verifier(monkeypatch)
    grant = str(uuid4())
    async with engine.begin() as db:
        operator = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        await db.execute(
            text("""
                INSERT INTO auth_verifications(id,identifier,value,expires_at,created_at,updated_at)
                VALUES (:id,'support-session:' || :id,:value,NOW()+INTERVAL '15 minutes',NOW(),NOW())
            """),
            {
                "id": grant,
                "value": json.dumps(
                    {
                        "actor_session_id": "integration-super-session",
                        "target_auth_id": "integration-buyer",
                        "role": "buyer",
                    }
                ),
            },
        )
    return grant, {
        "Authorization": "Bearer "
        + token(
            "integration-buyer",
            "integration-super-session",
            role="buyer",
            support_session_id=grant,
            support_actor_id=operator,
            support_target_id=catalog_book["buyer"],
            support_role="buyer",
            super_admin_elevated=False,
        )
    }


async def wait_for_pricing_block(task):
    for _ in range(200):
        async with engine.connect() as db:
            waiting = await db.scalar(
                text("""
                    SELECT count(*) FROM pg_locks
                    WHERE locktype='advisory' AND NOT granted
                      AND classid=1 AND objid=2106075606
                """)
            )
        if waiting:
            assert not task.done()
            return
        if task.done():
            pytest.fail(f"Request did not reach pricing lock: {task.result().text}")
        await asyncio.sleep(0.02)
    pytest.fail("Request did not block on the pricing fence")


@pytest.mark.parametrize(
    "quantities,valid",
    [([100000], True), ([100001], False), ([100000, 100000], True), ([100001, 1], False)],
)
async def test_quote_matches_checkout_line_limit_and_aggregates_splits(
    api_client, catalog_book, quantities, valid
):
    product = catalog_book["product"]
    auth = catalog_book["auth"]["integration-buyer"]
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    before = await checkout_effects()
    quote = await api_client.post(
        "/api/v1/buyer/pricing/quote",
        headers=auth,
        json={"items": [{"product_id": str(product), "quantity": q} for q in quantities]},
    )
    assert quote.status_code == (200 if valid else 422), quote.text
    assert quote.headers["cache-control"] == "private, no-store"
    assert await checkout_effects() == before
    if valid:
        row = quote.json()["items"][0]
        assert row["quantity"] == sum(quantities)
        assert row["effective_price"] == "80.00"
        assert Decimal(quote.json()["total"]) == 80 * sum(quantities)
    else:
        assert quote.json()["code"] == "INPUT_INVALID"
    submit = await api_client.post(
        "/api/v1/orders",
        headers=auth,
        json={"items": [{"product_id": product, "quantity": q} for q in quantities]},
    )
    assert submit.status_code == (200 if valid else 422), submit.text
    if valid:
        assert Decimal(str(submit.json()["total"])) == 80 * sum(quantities)
    else:
        assert await checkout_effects() == before


@pytest.mark.parametrize("surface", ["quote", "catalog", "detail", "bootstrap", "reorder"])
@pytest.mark.parametrize("change", ["session", "suspended"])
async def test_buyer_pricing_read_rechecks_authority_after_wait(
    api_client, catalog_book, surface, change
):
    product = catalog_book["product"]
    auth = catalog_book["auth"]["integration-buyer"]
    if surface == "reorder":
        async with engine.begin() as db:
            await db.execute(
                text("""
                    INSERT INTO orders(order_number,buyer_id,total_amount,item_count,status,currency)
                    VALUES ('WAIT-ORDER',:buyer,100,1,'delivered','LKR')
                """),
                {"buyer": catalog_book["buyer"]},
            )
    url = {
        "quote": "/api/v1/buyer/pricing/quote",
        "catalog": "/api/v1/catalog/v2",
        "detail": f"/api/v1/catalog/{product}",
        "bootstrap": "/api/v1/portal",
        "reorder": "/api/v1/orders/WAIT-ORDER/reorder",
    }[surface]
    async with engine.connect() as holder:
        transaction = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        task = asyncio.create_task(
            api_client.post(
                url, headers=auth, json={"items": [{"product_id": str(product), "quantity": 1}]}
            )
            if surface == "quote"
            else api_client.get(url, headers=auth)
        )
        try:
            await wait_for_pricing_block(task)
            async with engine.begin() as db:
                if change == "session":
                    await db.execute(
                        text("DELETE FROM auth_sessions WHERE id='integration-buyer-live'")
                    )
                else:
                    # A policy writer can proceed while a pricing-only reader is waiting.
                    await db.execute(text("SELECT pg_advisory_xact_lock(6401042901)"))
                    await db.execute(
                        text("UPDATE portal_users SET status='suspended' WHERE id=:id"),
                        {"id": catalog_book["buyer"]},
                    )
            await transaction.commit()
            result = await asyncio.wait_for(task, 10)
            assert result.status_code == (401 if change == "session" else 403), result.text
            assert result.headers["cache-control"] == "private, no-store"
            assert not ({"items", "products", "total", "price"} & result.json().keys())
        finally:
            if transaction.is_active:
                await transaction.rollback()
            if not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)


async def test_suspended_buyer_cannot_submit_after_pricing_wait_with_policy_order(
    api_client, catalog_book
):
    auth = catalog_book["auth"]["integration-buyer"]
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    async with engine.connect() as holder:
        transaction = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        task = asyncio.create_task(
            api_client.post(
                "/api/v1/orders",
                headers=auth,
                json={"items": [{"product_id": catalog_book["product"], "quantity": 1}]},
            )
        )
        try:
            await wait_for_pricing_block(task)
            # Deliberately bypass the policy fence: a compliant suspension writer
            # would instead wait behind checkout's already-held shared policy lock.
            async with engine.begin() as db:
                await db.execute(
                    text("UPDATE portal_users SET status='suspended' WHERE id=:id"),
                    {"id": catalog_book["buyer"]},
                )
            await transaction.commit()
            response = await asyncio.wait_for(task, 10)
            assert response.status_code == 403, response.text
            async with engine.connect() as db:
                assert await db.scalar(text("SELECT count(*) FROM orders")) == 0
        finally:
            if transaction.is_active:
                await transaction.rollback()
            if not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)


@pytest.mark.parametrize("change", ["grant", "parent_session", "operator", "target", "expiry"])
async def test_support_catalog_rechecks_full_grant_after_pricing_wait(
    api_client, catalog_book, monkeypatch, change
):
    grant, auth = await support_headers(catalog_book, monkeypatch)
    allowed = await api_client.get("/api/v1/catalog/v2", headers=auth)
    assert allowed.status_code == 200, allowed.text
    assert Decimal(allowed.json()["products"][0]["price"]) == Decimal("85.00")
    async with engine.connect() as holder:
        transaction = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        task = asyncio.create_task(api_client.get("/api/v1/catalog/v2", headers=auth))
        try:
            await wait_for_pricing_block(task)
            async with engine.begin() as db:
                if change == "grant":
                    await db.execute(
                        text("DELETE FROM auth_verifications WHERE id=:id"), {"id": grant}
                    )
                elif change == "parent_session":
                    await db.execute(
                        text("DELETE FROM auth_sessions WHERE id='integration-super-session'")
                    )
                elif change == "operator":
                    await db.execute(
                        text(
                            "UPDATE portal_users SET status='disabled' WHERE auth_user_id='integration-super'"
                        )
                    )
                elif change == "target":
                    await db.execute(
                        text("UPDATE portal_users SET status='suspended' WHERE id=:id"),
                        {"id": catalog_book["buyer"]},
                    )
                else:
                    await db.execute(
                        text(
                            "UPDATE auth_verifications SET expires_at=clock_timestamp()-INTERVAL '1 second' WHERE id=:id"
                        ),
                        {"id": grant},
                    )
            await transaction.commit()
            result = await asyncio.wait_for(task, 10)
            assert result.status_code == (403 if change == "target" else 401), result.text
            assert result.headers["cache-control"] == "private, no-store"
            assert "products" not in result.json()
        finally:
            if transaction.is_active:
                await transaction.rollback()
            if not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)


async def test_quote_is_buyer_owned_even_with_live_support_grant(
    api_client, catalog_book, monkeypatch
):
    _, auth = await support_headers(catalog_book, monkeypatch)
    result = await api_client.post(
        "/api/v1/buyer/pricing/quote",
        headers=auth,
        json={"items": [{"product_id": str(catalog_book["product"]), "quantity": 1}]},
    )
    assert result.status_code == 403 and result.json()["detail"] == "BUYER_ONLY", result.text
    assert result.headers["cache-control"] == "private, no-store"


async def test_support_grant_expiry_while_waiting_uses_fresh_clock(
    api_client, catalog_book, monkeypatch
):
    grant, auth = await support_headers(catalog_book, monkeypatch)
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE auth_verifications SET expires_at=clock_timestamp()+INTERVAL '2 seconds' WHERE id=:id"
            ),
            {"id": grant},
        )
    async with engine.connect() as holder:
        transaction = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        task = asyncio.create_task(api_client.get("/api/v1/catalog/v2", headers=auth))
        try:
            await wait_for_pricing_block(task)
            await asyncio.sleep(2.2)
            await transaction.commit()
            result = await asyncio.wait_for(task, 10)
            assert (
                result.status_code == 401 and result.json()["detail"] == "SUPPORT_SESSION_EXPIRED"
            ), result.text
            assert result.headers["cache-control"] == "private, no-store"
        finally:
            if transaction.is_active:
                await transaction.rollback()
            if not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)


@pytest.mark.parametrize("change", ["session", "permission"])
async def test_staff_catalog_rechecks_authority_after_pricing_wait(
    api_client, catalog_book, change
):
    auth = catalog_book["staff_auth"]["admin"]
    assert (await api_client.get("/api/v1/catalog/v2", headers=auth)).status_code == 200
    async with engine.connect() as holder:
        transaction = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        task = asyncio.create_task(api_client.get("/api/v1/catalog/v2", headers=auth))
        try:
            await wait_for_pricing_block(task)
            async with engine.begin() as db:
                if change == "session":
                    await db.execute(
                        text("DELETE FROM auth_sessions WHERE id='integration-admin-session'")
                    )
                else:
                    await db.execute(text("SELECT pg_advisory_xact_lock(6401042901)"))
                    await db.execute(
                        text("""
                        INSERT INTO user_permission_overrides(user_id,permission_code,effect,reason,changed_by)
                        SELECT id,'catalog.read','deny','Pricing read revocation test',id
                        FROM portal_users WHERE auth_user_id='integration-admin'
                    """)
                    )
            await transaction.commit()
            result = await asyncio.wait_for(task, 10)
            assert result.status_code == (401 if change == "session" else 403), result.text
            assert "products" not in result.json()
        finally:
            if transaction.is_active:
                await transaction.rollback()
            if not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)


async def test_pricing_read_authority_does_not_starve_a_full_request_pool(
    api_client, catalog_book, monkeypatch
):
    from app.modules.catalog import customer_pricing

    # All ordinary connections are occupied by request transactions. The fresh
    # checks must not wait for a connection held by another waiting request.
    request_pool = engine.pool.size() + engine.pool._max_overflow
    monkeypatch.setattr(engine.pool, "_max_overflow", 0)
    async with engine.connect() as holder:
        transaction = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        tasks = [
            asyncio.create_task(
                api_client.get(
                    "/api/v1/catalog/v2", headers=catalog_book["auth"]["integration-buyer"]
                )
            )
            for _ in range(engine.pool.size() - 1)
        ]
        try:
            for _ in range(300):
                async with customer_pricing._authority_session() as observer:
                    waiting = await observer.scalar(
                        text("""
                        SELECT count(*) FROM pg_locks WHERE locktype='advisory'
                        AND NOT granted AND classid=1 AND objid=2106075606
                    """)
                    )
                if waiting == len(tasks):
                    break
                await asyncio.sleep(0.02)
            assert waiting == len(tasks), (waiting, len(tasks), request_pool)
            await transaction.commit()
            results = await asyncio.wait_for(asyncio.gather(*tasks), 20)
            assert all(response.status_code == 200 for response in results), [
                response.text for response in results if response.status_code != 200
            ]
        finally:
            if transaction.is_active:
                await transaction.rollback()
            for task in tasks:
                if not task.done():
                    task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)


async def test_duplicate_lines_quote_and_submit_per_line_rules_and_replay(
    api_client, catalog_book, ledger_virtual_locations
):
    product = catalog_book["product"]
    auth = {
        **catalog_book["auth"]["integration-buyer"],
        "Idempotency-Key": "duplicate-quote-replay",
    }
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE products SET minimum_order=5,order_increment=3 WHERE id=:id"),
            {"id": product},
        )
    await initialize_checkout_product(product)
    before = await checkout_effects()
    quantities = [5, 5]  # Each is valid; their sum is not a valid individual line.
    quote = await api_client.post(
        "/api/v1/buyer/pricing/quote",
        headers=auth,
        json={"items": [{"product_id": str(product), "quantity": q} for q in quantities]},
    )
    assert quote.status_code == 200, quote.text
    assert await checkout_effects() == before
    data = quote.json()
    line = data["items"][0]
    assert len(data["items"]) == 1
    assert (line["quantity"], line["effective_price"], data["total"]) == (10, "80.00", "800.00")
    assert line["price_source"] == "category_rule"
    body = {
        "items": [
            {
                "product_id": product,
                "quantity": q,
                "expected_unit_price": line["effective_price"],
                "expected_price_source": line["price_source"],
                "expected_price_rule_id": line["price_rule_id"],
                "expected_price_rule_version": line["price_rule_version"],
                "expected_pricing_revision": data["pricing_revision"],
                "expected_inventory_unit_version": line["inventory_unit_version"],
                "expected_price_unit": line["price_unit"],
                "expected_pieces_per_unit": line["pieces_per_unit"],
            }
            for q in quantities
        ]
    }
    first = await api_client.post("/api/v1/orders", headers=auth, json=body)
    assert first.status_code == 200, first.text
    assert Decimal(str(first.json()["total"])) == Decimal(data["total"])
    effects = await checkout_effects()
    assert (effects["orders"], effects["lines"], effects["replays"]) == (1, 2, 1)
    assert (effects["reservations"], effects["allocations"], effects["reserved"]) == (1, 2, 10)
    assert effects["stock"] == effects["balance_reserved"] == 10
    async with engine.begin() as db:
        rows = (
            await db.execute(
                text(
                    "SELECT quantity,unit_price,price_source,price_rule_id FROM order_items ORDER BY id"
                )
            )
        ).all()
        assert rows == [(5, Decimal("80.00"), "category_rule", catalog_book["category_rule"])] * 2
        allocations = (
            (
                await db.execute(
                    text("SELECT quantity FROM reservation_allocations ORDER BY order_item_id")
                )
            )
            .scalars()
            .all()
        )
        assert allocations == quantities
        await db.execute(text("UPDATE products SET minimum_order=11 WHERE id=:id"), {"id": product})
        await db.execute(
            text("UPDATE customer_price_rules SET unit_price=70,version=version+1 WHERE id=:id"),
            {"id": catalog_book["category_rule"]},
        )
        await db.execute(text("UPDATE pricing_revision SET version=version+1 WHERE id=1"))
    replay = await api_client.post("/api/v1/orders", headers=auth, json=body)
    assert replay.status_code == 200 and replay.json() == first.json(), replay.text
    assert await checkout_effects() == effects
    conflict_body = {"items": [body["items"][0], {**body["items"][1], "quantity": 6}]}
    conflict = await api_client.post("/api/v1/orders", headers=auth, json=conflict_body)
    assert conflict.status_code == 409 and conflict.json()["detail"] == "IDEMPOTENCY_KEY_CONFLICT"
    assert await checkout_effects() == effects
    async with engine.connect() as db:
        assert (
            await db.execute(
                text(
                    "SELECT quantity,unit_price,price_source,price_rule_id FROM order_items ORDER BY id"
                )
            )
        ).all() == rows


@pytest.mark.parametrize(
    "minimum,increment,maximum,quantities",
    [
        (5, 1, None, [4, 6]),  # Valid sum, but one line is below MOQ.
        (3, 2, None, [3, 4]),  # Valid sum, but the second line has a bad increment.
        (5, 1, 9, [5, 5]),  # Valid individual lines, but above the aggregate maximum.
    ],
)
async def test_duplicate_lines_invalid_rules_reject_quote_and_submit_without_effects(
    api_client, catalog_book, ledger_virtual_locations, minimum, increment, maximum, quantities
):
    product = catalog_book["product"]
    auth = {**catalog_book["auth"]["integration-buyer"], "Idempotency-Key": "invalid-duplicate"}
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE products SET minimum_order=:minimum,order_increment=:increment,max_quantity=:maximum WHERE id=:id"
            ),
            {"minimum": minimum, "increment": increment, "maximum": maximum, "id": product},
        )
    await initialize_checkout_product(product)
    before = await checkout_effects()
    quote = await api_client.post(
        "/api/v1/buyer/pricing/quote",
        headers=auth,
        json={"items": [{"product_id": str(product), "quantity": q} for q in quantities]},
    )
    assert quote.status_code == 422 and quote.json()["code"] == "QUANTITY_INVALID", quote.text
    submit = await api_client.post(
        "/api/v1/orders",
        headers=auth,
        json={"items": [{"product_id": product, "quantity": q} for q in quantities]},
    )
    assert submit.status_code == 400, submit.text
    assert await checkout_effects() == before


@pytest.mark.parametrize("failure", ["stock", "second_line_price"])
async def test_duplicate_lines_quote_does_not_override_stock_or_line_expectations(
    api_client, catalog_book, ledger_virtual_locations, failure
):
    product = catalog_book["product"]
    auth = {**catalog_book["auth"]["integration-buyer"], "Idempotency-Key": "duplicate-failure"}
    await initialize_checkout_product(product)
    quantities = [6, 6] if failure == "stock" else [5, 5]
    before = await checkout_effects()
    quote = await api_client.post(
        "/api/v1/buyer/pricing/quote",
        headers=auth,
        json={"items": [{"product_id": str(product), "quantity": q} for q in quantities]},
    )
    assert quote.status_code == 200, quote.text
    price = quote.json()["items"][0]["effective_price"]
    body = {
        "items": [
            {"product_id": product, "quantity": quantities[0], "expected_unit_price": price},
            {
                "product_id": product,
                "quantity": quantities[1],
                "expected_unit_price": "1.00" if failure == "second_line_price" else price,
            },
        ]
    }
    submit = await api_client.post("/api/v1/orders", headers=auth, json=body)
    assert submit.status_code == 409, submit.text
    assert submit.json()["code"] == (
        "INSUFFICIENT_STOCK" if failure == "stock" else "PRICE_CHANGED"
    )
    assert await checkout_effects() == before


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
    assert response.status_code == 422
    assert response.json() == {"detail": "INPUT_INVALID", "code": "INPUT_INVALID"}
    assert "buyer_id" not in response.text
    assert '"2"' not in response.text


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
