"""T015: catalog cannot act as an alternate stock writer (isolated PostgreSQL)."""

import pytest

from . import test_internal_inventory_order_races as order_fixtures
from .test_internal_inventory_movements import state

buyer_headers = order_fixtures.buyer_headers
ready_checkout = order_fixtures.ready_checkout
staff_headers = order_fixtures.staff_headers
pytestmark = pytest.mark.integration
BASE = "/api/v1/admin/products"


async def existing(api_client, product, headers):
    response = await api_client.get(f"{BASE}/{product}", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def payload(*, stock=None, expected=None, sku="INT-TEA"):
    result = {
        "sku": sku,
        "name": "Synthetic catalog update",
        "category": "GENERAL HOUSEHOLDS",
        "price": "100.00",
    }
    if stock is not None:
        result["stock"] = stock
    if expected is not None:
        result["expected_updated_at"] = expected
    return result


async def write(api_client, path, headers, product, body):
    if path == "patch":
        return await api_client.patch(f"{BASE}/{product}", headers=headers, json=body)
    if path == "put":
        return await api_client.put(f"{BASE}/{product}", headers=headers, json=body)
    if path == "bulk":
        return await api_client.post(
            f"{BASE}/bulk-upsert", headers=headers, json={"products": [body]}
        )
    if path == "legacy_bulk":
        return await api_client.put(
            "/api/v1/admin/catalog", headers=headers, json={"products": [body]}
        )
    return await api_client.post("/api/v1/admin/catalog", headers=headers, json=body)


@pytest.mark.parametrize("path", ["patch", "put", "bulk", "legacy_bulk", "legacy_create"])
@pytest.mark.parametrize("stock_input", ["changed", "unchanged", "omitted"])
async def test_all_five_catalog_stock_entry_points_are_fenced(
    api_client, ready_checkout, staff_headers, path, stock_input
):
    product, _ = ready_checkout
    headers = staff_headers["admin"]
    row = await existing(api_client, product, headers)
    body = payload(
        stock=11 if stock_input == "changed" else 10 if stock_input == "unchanged" else None,
        expected=row["updatedAt"] if path in {"patch", "put"} else None,
    )
    before = await state()
    response = await write(api_client, path, headers, product, body)
    if path == "legacy_create":
        # This existing endpoint is create-only, despite its historical name.
        assert response.status_code == 409 and response.json()["code"] == "SKU_ALREADY_EXISTS", (
            response.text
        )
        assert await state() == before
    elif stock_input == "changed":
        assert (
            response.status_code == 409 and response.json()["code"] == "USE_INVENTORY_ADJUSTMENT"
        ), response.text
        assert await state() == before
    else:
        assert response.status_code == 200, response.text
        after = await state()
        for key in ("products", "balances", "allocations", "commands", "movements"):
            assert after[key] == before[key]


@pytest.mark.parametrize("path", ["bulk", "legacy_bulk"])
async def test_invalid_later_stock_row_rolls_back_the_entire_import(
    api_client, ready_checkout, staff_headers, path
):
    before = await state()
    body = {"products": [payload(stock=5, sku="SHOULD-NOT-EXIST"), payload(stock=11)]}
    if path == "bulk":
        response = await api_client.post(
            f"{BASE}/bulk-upsert", headers=staff_headers["admin"], json=body
        )
    else:
        response = await api_client.put(
            "/api/v1/admin/catalog", headers=staff_headers["admin"], json=body
        )
    assert response.status_code == 409 and response.json()["code"] == "USE_INVENTORY_ADJUSTMENT", (
        response.text
    )
    assert await state() == before


async def create(api_client, path, headers, body):
    if path == "canonical":
        return await api_client.post(BASE, headers=headers, json=body)
    if path == "legacy":
        return await api_client.post("/api/v1/admin/catalog", headers=headers, json=body)
    if path == "bulk":
        return await api_client.post(
            f"{BASE}/bulk-upsert", headers=headers, json={"products": [body]}
        )
    return await api_client.put("/api/v1/admin/catalog", headers=headers, json={"products": [body]})


@pytest.mark.parametrize("path", ["canonical", "legacy", "bulk", "legacy_bulk"])
@pytest.mark.parametrize("stock", [0, 7])
async def test_product_create_initial_stock_has_matching_opening_ledger(
    api_client, ready_checkout, staff_headers, path, stock
):
    from app.platform.database.database import engine
    from sqlalchemy import text

    body = {**payload(stock=stock, sku="NEW-OPENING"), "price_unit": "12pc", "pieces_per_unit": 12}
    response = await create(api_client, path, staff_headers["admin"], body)
    assert response.status_code in {200, 201}, response.text
    async with engine.connect() as db:
        product = (
            await db.execute(
                text(
                    "SELECT id,stock,reserved_stock,non_sellable_stock,inventory_initialized FROM products WHERE sku='NEW-OPENING'"
                )
            )
        ).one()
        assert tuple(product[1:]) == (stock, 0, 0, True)
        assert (
            await db.scalar(
                text(
                    "SELECT COALESCE(sum(on_hand),0) FROM inventory_balances WHERE product_id=:id"
                ),
                {"id": product.id},
            )
            == stock
        )
        command = (
            await db.execute(
                text(
                    "SELECT id,kind,reason_code,completed FROM inventory_commands WHERE source_type='opening' AND source_id=:id"
                ),
                {"id": product.id},
            )
        ).one()
        assert tuple(command[1:]) == ("opening", "new_product_initial_stock", True)
        movements = (
            await db.execute(
                text(
                    "SELECT delta_on_hand,price_unit,pieces_per_unit FROM stock_movements WHERE command_id=:id"
                ),
                {"id": command.id},
            )
        ).all()
        assert [tuple(row) for row in movements] == ([(stock, "12pc", 12)] if stock else [])
        assert not await db.scalar(
            text(
                "SELECT EXISTS(SELECT 1 FROM inventory_balances b JOIN inventory_locations l ON l.id=b.location_id WHERE b.product_id=:id AND NOT l.is_system_unallocated)"
            ),
            {"id": product.id},
        )


@pytest.mark.parametrize("path", ["canonical", "legacy", "bulk", "legacy_bulk"])
@pytest.mark.parametrize(
    "failure", ["missing", "initializer_after_post", "inventory_audit", "catalog_audit"]
)
async def test_initializer_or_audit_failure_rolls_back_product_creation(
    api_client, ready_checkout, staff_headers, monkeypatch, path, failure
):
    from app.modules.catalog import products_router, router
    from app.modules.inventory import ledger_service
    from app.platform import inventory_hooks

    before = await state()

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic initial-stock boundary failure")

    if failure == "missing":
        monkeypatch.setattr(inventory_hooks, "_initializer", None)
    elif failure == "initializer_after_post":
        original = inventory_hooks._initializer

        async def post_then_fail(*args, **kwargs):
            await original(*args, **kwargs)
            raise RuntimeError("Synthetic failure after initial-stock posting")

        monkeypatch.setattr(inventory_hooks, "_initializer", post_then_fail)
    elif failure == "inventory_audit":
        monkeypatch.setattr(ledger_service, "record_event", fail)
    else:
        monkeypatch.setattr(products_router, "record_audit_event", fail)
        monkeypatch.setattr(router, "record_audit_event", fail)
    response = await create(
        api_client, path, staff_headers["admin"], payload(stock=5, sku="NEVER-COMMITTED")
    )
    assert response.status_code == (503 if failure == "missing" else 500), response.text
    if failure == "missing":
        assert response.json()["code"] == "INVENTORY_WRITER_UNAVAILABLE"
    assert await state() == before


async def test_mixed_import_prepares_opening_before_existing_product_locks(
    api_client, ready_checkout, staff_headers, monkeypatch
):
    import asyncio

    from app.modules.catalog import products_router
    from app.platform.database.database import async_session, engine
    from sqlalchemy import text

    from .test_internal_inventory_ledger import post_receipt, posting_identity

    product, _ = ready_checkout
    async with engine.connect() as db:
        virtual = await db.scalar(
            text("SELECT id FROM inventory_locations WHERE kind='bin' AND is_system_unallocated")
        )
        actor = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
    prepared = asyncio.Event()
    observed = False
    original = products_router.lock_product_categories

    async def categories_after_preparation(db, *args, **kwargs):
        nonlocal observed
        result = await original(db, *args, **kwargs)
        prepared.set()
        for _ in range(150):
            async with engine.connect() as probe:
                observed = bool(
                    await probe.scalar(
                        text(
                            "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND application_name='t015-opening-contender' AND wait_event_type='Lock')"
                        )
                    )
                )
            if observed:
                break
            await asyncio.sleep(0.02)
        assert observed
        return result

    monkeypatch.setattr(products_router, "lock_product_categories", categories_after_preparation)

    async def receive():
        await prepared.wait()
        async with async_session() as db, db.begin():
            await db.execute(
                text("SELECT set_config('application_name','t015-opening-contender',true)")
            )
            posting_identity(db)
            return await post_receipt(db, actor, product, virtual, amount=1, version=1)

    imported, received = await asyncio.wait_for(
        asyncio.gather(
            api_client.post(
                f"{BASE}/bulk-upsert",
                headers=staff_headers["admin"],
                json={"products": [payload(stock=10), payload(stock=5, sku="MIXED-NEW-PRODUCT")]},
            ),
            receive(),
        ),
        timeout=12,
    )
    assert imported.status_code == 200 and observed, imported.text
    assert received.products[0].stock == 11
    async with engine.connect() as db:
        assert (
            await db.execute(
                text(
                    "SELECT stock,inventory_initialized FROM products WHERE sku='MIXED-NEW-PRODUCT'"
                )
            )
        ).one() == (5, True)


async def test_new_product_opening_is_recorded_with_tracking_disabled(
    api_client, ready_checkout, staff_headers
):
    from app.platform.database.database import engine
    from sqlalchemy import text

    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    response = await create(
        api_client, "canonical", staff_headers["admin"], payload(stock=3, sku="DISABLED-INITIAL")
    )
    assert response.status_code == 201, response.text
    async with engine.connect() as db:
        assert (
            await db.execute(
                text(
                    "SELECT stock,reserved_stock,inventory_initialized FROM products WHERE sku='DISABLED-INITIAL'"
                )
            )
        ).one() == (3, 0, True)


@pytest.mark.parametrize("path", ["patch", "put", "bulk", "legacy_bulk"])
async def test_unit_change_with_stock_is_denied(api_client, ready_checkout, staff_headers, path):
    product, _ = ready_checkout
    headers = staff_headers["admin"]
    current = await existing(api_client, product, headers)
    body = {
        **payload(stock=10, expected=current["updatedAt"]),
        "price_unit": "12pc",
        "pieces_per_unit": 12,
    }
    before = await state()
    response = await write(api_client, path, headers, product, body)
    assert (
        response.status_code == 409 and response.json()["code"] == "INVENTORY_UNIT_CHANGE_NOT_EMPTY"
    ), response.text
    assert await state() == before


@pytest.mark.parametrize("path", ["patch", "put", "bulk", "legacy_bulk"])
async def test_empty_unit_change_records_new_version_without_quantity_conversion(
    api_client, ready_checkout, staff_headers, path
):
    from app.platform.database.database import engine
    from sqlalchemy import text

    response = await create(
        api_client, "canonical", staff_headers["admin"], payload(stock=0, sku="EMPTY-UNIT")
    )
    assert response.status_code == 201, response.text
    product = response.json()["product"]["id"]
    current = await existing(api_client, product, staff_headers["admin"])
    body = {
        **payload(stock=0, expected=current["updatedAt"], sku="EMPTY-UNIT"),
        "price_unit": "12pc",
        "pieces_per_unit": 12,
    }
    updated = await write(api_client, path, staff_headers["admin"], product, body)
    assert updated.status_code == 200, updated.text
    async with engine.connect() as db:
        assert (
            await db.execute(
                text(
                    "SELECT stock,reserved_stock,non_sellable_stock,price_unit,pieces_per_unit,inventory_unit_version FROM products WHERE id=:id"
                ),
                {"id": product},
            )
        ).one() == (0, 0, 0, "12pc", 12, 2)
        assert (
            await db.scalar(
                text("SELECT count(*) FROM stock_movements WHERE product_id=:id"), {"id": product}
            )
            == 0
        )
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM inventory_commands WHERE source_type='opening' AND source_id=:id"
                ),
                {"id": product},
            )
            == 1
        )


async def test_unit_change_with_active_rules_is_denied(api_client, ready_checkout, staff_headers):
    from app.platform.database.database import engine
    from sqlalchemy import text

    response = await create(
        api_client, "canonical", staff_headers["admin"], payload(stock=0, sku="RULE-UNIT")
    )
    assert response.status_code == 201, response.text
    product = response.json()["product"]["id"]
    from .test_internal_context_pricing import rule

    async with engine.begin() as db:
        actor = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        buyer = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
        await rule(db, actor, buyer_id=buyer, product_id=product)

    current = await existing(api_client, product, staff_headers["admin"])
    body = {
        **payload(stock=0, expected=current["updatedAt"], sku="RULE-UNIT"),
        "price_unit": "12pc",
        "pieces_per_unit": 12,
    }
    before = await state()
    response = await write(api_client, "patch", staff_headers["admin"], product, body)
    assert (
        response.status_code == 409
        and response.json()["code"] == "INVENTORY_UNIT_ACTIVE_PRICE_RULE"
    ), response.text
    assert await state() == before
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE customer_price_rules SET active=false,version=version+1 WHERE product_id=:id"
            ),
            {"id": product},
        )
    archived = await write(api_client, "patch", staff_headers["admin"], product, body)
    assert archived.status_code == 200, archived.text


async def test_unit_change_checks_nonzero_uninitialized_balance(
    api_client, buyer_headers, staff_headers
):
    from app.platform.database.database import engine
    from sqlalchemy import text

    async with engine.begin() as db:
        product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
        await db.execute(text("UPDATE products SET stock=0 WHERE id=:id"), {"id": product})
        where = await db.scalar(
            text("SELECT id FROM inventory_locations WHERE kind='bin' AND is_system_unallocated")
        )
        await db.execute(
            text("INSERT INTO inventory_balances(product_id,location_id,on_hand) VALUES (:p,:l,1)"),
            {"p": product, "l": where},
        )
    current = await existing(api_client, product, staff_headers["admin"])
    body = {
        **payload(stock=0, expected=current["updatedAt"]),
        "price_unit": "12pc",
        "pieces_per_unit": 12,
    }
    before = await state()
    response = await write(api_client, "patch", staff_headers["admin"], product, body)
    assert (
        response.status_code == 409 and response.json()["code"] == "INVENTORY_UNIT_CHANGE_NOT_EMPTY"
    ), response.text
    assert await state() == before


async def test_unit_change_retains_historical_movement_and_order_unit_basis(
    api_client, ready_checkout, staff_headers
):
    from app.platform.database.database import engine
    from sqlalchemy import text

    response = await create(
        api_client, "canonical", staff_headers["admin"], payload(stock=7, sku="UNIT-HISTORY")
    )
    assert response.status_code == 201, response.text
    product = response.json()["product"]["id"]
    submitted = await order_fixtures.submit(
        api_client, ready_checkout[1], product, quantity=7, key="unit-history"
    )
    assert submitted.status_code == 200, submitted.text
    async with engine.connect() as db:
        order = await db.scalar(
            text("SELECT id FROM orders WHERE order_number=:number"),
            {"number": submitted.json()["order_number"]},
        )
    await order_fixtures.approve_processing(api_client, order, staff_headers["admin"])
    dispatched = await api_client.patch(
        f"/api/v1/admin/orders/{order}/status",
        headers=staff_headers["admin"],
        json={"status": "dispatched"},
    )
    assert dispatched.status_code == 200, dispatched.text
    async with engine.connect() as db:
        before = (
            await db.execute(
                text(
                    "SELECT id,price_unit,pieces_per_unit,inventory_unit_version,delta_on_hand,delta_reserved FROM stock_movements WHERE product_id=:id ORDER BY id"
                ),
                {"id": product},
            )
        ).all()
    assert len(before) == 3
    current = await existing(api_client, product, staff_headers["admin"])
    body = {
        **payload(stock=0, expected=current["updatedAt"], sku="UNIT-HISTORY"),
        "price_unit": "12pc",
        "pieces_per_unit": 12,
    }
    changed = await write(api_client, "patch", staff_headers["admin"], product, body)
    assert changed.status_code == 200, changed.text
    async with engine.connect() as db:
        assert (
            await db.execute(
                text(
                    "SELECT id,price_unit,pieces_per_unit,inventory_unit_version,delta_on_hand,delta_reserved FROM stock_movements WHERE product_id=:id ORDER BY id"
                ),
                {"id": product},
            )
        ).all() == before
        assert (
            await db.execute(
                text(
                    "SELECT price_unit,pieces_per_unit,fulfilled_quantity FROM order_items WHERE order_id=:id"
                ),
                {"id": order},
            )
        ).one() == ("each", 1, 7)
        assert (
            await db.scalar(
                text("SELECT inventory_unit_version FROM products WHERE id=:id"), {"id": product}
            )
            == 2
        )


@pytest.mark.parametrize("path", ["canonical", "legacy"])
async def test_existing_sku_conflict_precedes_missing_initializer(
    api_client, ready_checkout, staff_headers, monkeypatch, path
):
    from app.platform import inventory_hooks

    monkeypatch.setattr(inventory_hooks, "_initializer", None)
    before = await state()
    response = await create(api_client, path, staff_headers["admin"], payload(stock=10))
    assert response.status_code == 409 and response.json()["code"] == "SKU_ALREADY_EXISTS", (
        response.text
    )
    assert await state() == before


async def test_missing_unit_validator_has_no_effect(
    api_client, ready_checkout, staff_headers, monkeypatch
):
    from app.platform import inventory_hooks

    response = await create(
        api_client, "canonical", staff_headers["admin"], payload(stock=0, sku="UNIT-HOOK")
    )
    assert response.status_code == 201, response.text
    product = response.json()["product"]["id"]
    current = await existing(api_client, product, staff_headers["admin"])
    body = {
        **payload(stock=0, expected=current["updatedAt"], sku="UNIT-HOOK"),
        "price_unit": "12pc",
        "pieces_per_unit": 12,
    }
    monkeypatch.setattr(inventory_hooks, "_unit_validator", None)
    before = await state()
    response = await write(api_client, "patch", staff_headers["admin"], product, body)
    assert (
        response.status_code == 503 and response.json()["code"] == "INVENTORY_WRITER_UNAVAILABLE"
    ), response.text
    assert await state() == before
