"""T017: bounded real inventory reads, policy redaction and joined query cost."""

from datetime import date, timedelta

import pytest
from app.modules.inventory.bootstrap import initialize_product_inventory, read_opening_products
from app.platform.database.database import async_session, engine
from sqlalchemy import event, text

from . import test_internal_inventory_order_races as order_fixtures
from .test_access_control import assign_role
from .test_internal_inventory_movements import post_ok, receipt, state, transfer
from .test_internal_locations import chain

buyer_headers = order_fixtures.buyer_headers
ready_checkout = order_fixtures.ready_checkout
staff_headers = order_fixtures.staff_headers
pytestmark = pytest.mark.integration
ROOT = "/api/v1/admin/inventory"


async def get_ok(client, endpoint, headers, **params):
    response = await client.get(ROOT + endpoint, headers=headers, params=params)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    return response.json()


async def test_inventory_reader_cannot_leak_order_reference_without_orders_read(
    api_client, ready_checkout, staff_headers
):
    order, number, lines = await order_fixtures.submitted_order(
        api_client, ready_checkout, quantity=2
    )
    await assign_role(["inventory.read"])
    headers = staff_headers["admin"]
    before = await state()
    result = await get_ok(api_client, "/movements", headers, kind="reserve")
    assert result["order_references_visible"] is False
    row = result["rows"][0]
    for field in (
        "order_id",
        "order_number",
        "order_item_id_snapshot",
        "source_id",
        "source_version",
        "reference",
        "reason",
    ):
        assert row[field] is None
    assert row["delta_reserved"] == 2 and row["after_reserved"] == 2
    assert row["pieces_per_unit"] == 1 and row["inventory_unit_version"] == 1
    assert "email" not in str(row) and "token" not in str(row)
    for identity in (order, 9223372036854775807):
        assert (
            await api_client.get(
                ROOT + "/movements", headers=headers, params={"order_id": identity}
            )
        ).status_code == 403
    await assign_role(["inventory.read", "orders.read"])
    result = await get_ok(api_client, "/movements", headers, order_id=order)
    assert result["order_references_visible"] is True
    row = result["rows"][0]
    assert row["order_id"] == str(order) and row["order_number"] == number
    assert row["order_item_id_snapshot"] == str(lines[0]) and row["source_id"] == str(order)
    assert await state() == before


async def test_location_descendant_filter_excludes_other_warehouse(
    api_client, ready_checkout, staff_headers
):
    product, _ = ready_checkout
    headers = staff_headers["admin"]
    await assign_role(["inventory.read", "inventory.adjust"])
    async with engine.begin() as db:
        first = await chain(db, "A")
        other = await chain(db, "B")
    for bin_id, quantity in ((first[-1], 4), (other[-1], 7)):
        await post_ok(
            api_client, ROOT + "/receipts", headers, receipt(product, bin_id, quantity=quantity)
        )
    before = await state()
    for ancestor in first:
        result = await get_ok(
            api_client, "/balances", headers, location_id=ancestor, include_descendants="true"
        )
        assert result["total_count"] == 1
        row = result["rows"][0]
        assert row["location_path_ids"] == [str(value) for value in first]
        assert row["on_hand"] == row["available"] == 4
        assert row["balance_version"] == 1 and row["provenance"] == "location_balance"
    assert (await get_ok(api_client, "/balances", headers, location_id=first[0]))["rows"] == []
    assert (await get_ok(api_client, "/movements", headers, location_id=first[-1]))[
        "total_count"
    ] == 1
    for endpoint in ("/balances", "/movements"):
        for key in ("product_id", "location_id"):
            missing = await get_ok(api_client, endpoint, headers, **{key: "9223372036854775807"})
            assert missing["rows"] == [] and missing["total_count"] == 0
    assert await state() == before


async def test_movement_dates_and_equal_timestamp_pagination(
    api_client, ready_checkout, staff_headers
):
    product, _ = ready_checkout
    headers = staff_headers["admin"]
    await assign_role(["inventory.read", "inventory.adjust"])
    async with engine.begin() as db:
        first = await chain(db, "A")
        second = await chain(db, "B")
    await post_ok(api_client, ROOT + "/receipts", headers, receipt(product, first[-1], quantity=4))
    await post_ok(
        api_client,
        ROOT + "/transfers",
        headers,
        transfer(product, first[-1], second[-1], quantity=2),
    )
    all_rows = (await get_ok(api_client, "/movements", headers, kind="transfer"))["rows"]
    assert len(all_rows) == 2 and all_rows[0]["created_at"] == all_rows[1]["created_at"]
    assert int(all_rows[0]["id"]) > int(all_rows[1]["id"])
    pages = [
        (await get_ok(api_client, "/movements", headers, kind="transfer", page=page, limit=1))[
            "rows"
        ][0]
        for page in (1, 2)
    ]
    assert [row["id"] for row in pages] == [row["id"] for row in all_rows]
    assert sorted(row["delta_on_hand"] for row in pages) == [-2, 2]
    day = date.fromisoformat(all_rows[0]["created_at"][:10])
    assert (
        await get_ok(
            api_client,
            "/movements",
            headers,
            kind="transfer",
            date_from=day.isoformat(),
            date_to=day.isoformat(),
        )
    )["total_count"] == 2
    assert (
        await get_ok(
            api_client,
            "/movements",
            headers,
            date_from=(day + timedelta(days=1)).isoformat(),
            date_to=(day + timedelta(days=2)).isoformat(),
        )
    )["rows"] == []
    assert (
        await get_ok(
            api_client,
            "/movements",
            headers,
            date_from=(day - timedelta(days=365)).isoformat(),
            date_to=day.isoformat(),
        )
    )["total_count"] >= 2
    for params in (
        {"date_from": day.isoformat()},
        {"date_to": day.isoformat()},
        {"date_from": day.isoformat(), "date_to": (day - timedelta(days=1)).isoformat()},
        {"date_from": (day - timedelta(days=366)).isoformat(), "date_to": day.isoformat()},
        {"date_from": "invalid", "date_to": "2026-10-30"},
        {"date_from": "9999-12-31", "date_to": "9999-12-31"},
    ):
        assert (
            await api_client.get(ROOT + "/movements", headers=headers, params=params)
        ).status_code == 422


async def test_100_balance_rows_do_not_issue_100_product_or_actor_queries(
    api_client, ready_checkout, staff_headers
):
    headers = staff_headers["admin"]
    await assign_role(["inventory.read", "inventory.adjust"])
    async with engine.begin() as db:
        _, _, _, where = await chain(db)
        for i in range(100):
            await db.scalar(
                text("""INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active)
                VALUES (:sku,'Synthetic reader product','Tea','','',1,0,0,1,1,0,true) RETURNING id"""),
                {"sku": f"READ-{i}"},
            )
        products = (
            (await db.execute(text("SELECT id FROM products WHERE sku LIKE 'READ-%' ORDER BY id")))
            .scalars()
            .all()
        )
    async with async_session() as db, db.begin():
        for product in products:
            expected = (await read_opening_products(db, product_id=product))[0]
            await initialize_product_inventory(db, expected)
    for product in products:
        await post_ok(api_client, ROOT + "/receipts", headers, receipt(product, where, quantity=1))
    counts = []
    for endpoint in ("/balances", "/movements"):
        pair = []
        for limit in (1, 100):
            selects = []

            def capture(conn, cursor, statement, parameters, context, executemany):
                if statement.lstrip().upper().startswith("SELECT"):
                    selects.append(statement)

            event.listen(engine.sync_engine, "before_cursor_execute", capture)
            try:
                result = await get_ok(api_client, endpoint, headers, location_id=where, limit=limit)
                assert len(result["rows"]) == limit
            finally:
                event.remove(engine.sync_engine, "before_cursor_execute", capture)
            pair.append(len(selects))
        assert pair[1] <= pair[0] + 2
        counts.append(pair)
    assert all(first > 0 for first, _ in counts)


async def test_readiness_filters_preserve_legacy_and_real_zero(
    api_client, ready_checkout, staff_headers
):
    product, _ = ready_checkout
    await assign_role(["inventory.read"])
    headers = staff_headers["admin"]
    async with engine.begin() as db:
        legacy = await db.scalar(
            text("""INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active)
            VALUES ('LEGACY-READ','Legacy reader','Tea','','',1,5,0,1,1,0,true) RETURNING id""")
        )
    result = await get_ok(api_client, "/balances", headers, initialized="false")
    assert result["total_count"] == 1
    row = result["rows"][0]
    assert row["product_id"] == str(legacy) and row["provenance"] == "legacy_counters"
    assert (
        row["on_hand"] == 5
        and row["picked"] is None
        and row["balance_version"] is None
        and row["location_id"] is None
    )
    initialized = await get_ok(
        api_client, "/balances", headers, initialized="true", product_id=product
    )
    assert initialized["rows"][0]["inventory_initialized"] is True


@pytest.mark.parametrize("endpoint", ["/balances", "/movements"])
async def test_inventory_reads_require_live_scoped_staff(
    api_client, ready_checkout, staff_headers, buyer_headers, endpoint
):
    path = ROOT + endpoint
    assert (await api_client.get(path)).status_code == 401
    assert (await api_client.get(path, headers=buyer_headers[0])).status_code == 403
    await assign_role([])
    assert (await api_client.get(path, headers=staff_headers["admin"])).status_code == 403
    await assign_role(["inventory.read"])
    assert (await api_client.get(path, headers=staff_headers["admin"])).status_code == 200
    assert (await api_client.get(path, headers=staff_headers["super"])).status_code == 200
    for params in (
        {"limit": 101},
        {"limit": 0},
        {"page": 0},
        {"product_id": "01"},
        {"product_id": "9223372036854775808"},
        {"location_id": "-1"},
    ):
        assert (
            await api_client.get(path, headers=staff_headers["admin"], params=params)
        ).status_code == 422
    if endpoint == "/movements":
        assert (
            await api_client.get(path, headers=staff_headers["admin"], params={"kind": "unknown"})
        ).status_code == 422
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    assert (await api_client.get(path, headers=staff_headers["admin"])).status_code in (401, 403)


async def test_history_keeps_old_basis_after_permitted_empty_unit_change(
    api_client, ready_checkout, staff_headers
):
    from .test_internal_catalog_inventory_boundary import existing, payload, write

    product, _ = ready_checkout
    headers = staff_headers["admin"]
    order, _, _ = await order_fixtures.submitted_order(api_client, ready_checkout, quantity=10)
    await order_fixtures.approve_processing(api_client, order, headers)
    dispatched = await api_client.patch(
        f"/api/v1/admin/orders/{order}/status", headers=headers, json={"status": "dispatched"}
    )
    assert dispatched.status_code == 200, dispatched.text
    history = await get_ok(api_client, "/movements", headers, product_id=product)
    current = await existing(api_client, product, headers)
    changed = await write(
        api_client,
        "patch",
        headers,
        product,
        {
            **payload(stock=0, expected=current["updatedAt"]),
            "name": current["name"],
            "price_unit": "12pc",
            "pieces_per_unit": 12,
        },
    )
    assert changed.status_code == 200, changed.text
    assert await get_ok(api_client, "/movements", headers, product_id=product) == history
    assert history["rows"] and all(
        row["price_unit"] == "each"
        and row["pieces_per_unit"] == 1
        and row["inventory_unit_version"] == 1
        for row in history["rows"]
    )
    balances = await get_ok(api_client, "/balances", headers, product_id=product)
    assert all(
        row["price_unit"] == "12pc"
        and row["pieces_per_unit"] == 12
        and row["inventory_unit_version"] == 2
        for row in balances["rows"]
    )


async def test_exact_command_filter_retains_scope_and_bounded_history(
    api_client, ready_checkout, staff_headers
):
    product, _ = ready_checkout
    headers = staff_headers["admin"]
    await assign_role(["inventory.read", "inventory.adjust"])
    async with engine.begin() as db:
        chain_ids = await chain(db)
    first = await post_ok(
        api_client, ROOT + "/receipts", headers, receipt(product, chain_ids[-1], quantity=4)
    )
    await post_ok(
        api_client,
        ROOT + "/receipts",
        headers,
        receipt(product, chain_ids[-1], quantity=2, version=1),
    )
    history = await get_ok(api_client, "/movements", headers, command_id=first["id"], limit=1)
    assert history["total_count"] == 1 and len(history["rows"]) == 1
    assert history["rows"][0]["command_id"] == first["id"]
    assert (await get_ok(api_client, "/movements", headers, command_id="9223372036854775807"))[
        "rows"
    ] == []
    assert (
        await api_client.get(ROOT + "/movements", headers=headers, params={"command_id": "01"})
    ).status_code == 422
    await assign_role([])
    assert (
        await api_client.get(
            ROOT + "/movements", headers=headers, params={"command_id": first["id"]}
        )
    ).status_code == 403


async def test_count_picker_gets_current_product_activity_in_the_bounded_reader(
    api_client, ready_checkout, staff_headers
):
    product, _ = ready_checkout
    await assign_role(["inventory.read"])
    async with engine.begin() as db:
        await db.execute(text("UPDATE products SET active=false WHERE id=:id"), {"id": product})
    result = await get_ok(api_client, "/balances", staff_headers["admin"], product_id=product)
    assert result["rows"] and all(row["active"] is False for row in result["rows"])
