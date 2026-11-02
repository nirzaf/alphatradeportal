"""T009/T010: migrated constraints and atomic, authorized ledger posting."""

import asyncio
from uuid import uuid4

import asyncpg
import pytest
from app.modules.inventory import ledger_service
from app.modules.inventory.ledger_schemas import AllocationChange, BalanceDelta, InventorySource
from app.modules.notifications.realtime import (
    STOCK_CHANGE_CHANNEL,
    STOCK_CHANGE_PAYLOAD,
    _asyncpg_dsn,
)
from app.platform.database.database import async_session, engine
from app.platform.settings.config import settings
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from .test_access_control import assign_role
from .test_internal_locations import chain, location, migration, rejects, upgrade

pytestmark = pytest.mark.integration


@pytest.fixture(autouse=True)
async def seed_virtual_locations(reset_database):
    async with engine.begin() as db:
        await db.run_sync(upgrade)


async def product_id(db):
    return await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))


async def virtual_bin(db):
    return await db.scalar(
        text("SELECT id FROM inventory_locations WHERE kind='bin' AND is_system_unallocated")
    )


async def new_product(db, sku="LEDGER-OTHER", stock=0):
    return await db.scalar(
        text("""
      INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active)
      VALUES (:sku,'Synthetic product','GENERAL HOUSEHOLDS','Synthetic test product','case',100,:stock,0,1,1,1,true) RETURNING id
    """),
        {"sku": sku, "stock": stock},
    )


async def order_line(db, product, active=True):
    order = await db.scalar(
        text("""
      INSERT INTO orders(order_number,buyer_id,total_amount,item_count,status,currency,inventory_reservation_active)
      SELECT 'LD-'||gen_random_uuid(),id,100,1,'approved','LKR',:active FROM portal_users
      WHERE auth_user_id='integration-buyer' RETURNING id
    """),
        {"active": active},
    )
    line = await db.scalar(
        text("""
      INSERT INTO order_items(order_id,product_id,quantity,unit_price,fulfilled_quantity)
      VALUES (:order,:product,3,100,0) RETURNING id
    """),
        {"order": order, "product": product},
    )
    return order, line


async def balance(db, product, where, hand=20, reserved=0, non_sellable=0, picked=0):
    await db.execute(
        text("""
      INSERT INTO inventory_balances(product_id,location_id,on_hand,reserved,non_sellable,picked)
      VALUES (:product,:where,:hand,:reserved,:non_sellable,:picked)
    """),
        {
            "product": product,
            "where": where,
            "hand": hand,
            "reserved": reserved,
            "non_sellable": non_sellable,
            "picked": picked,
        },
    )


async def allocation(db, line, product, where, quantity=3, picked=0):
    await db.execute(
        text("""
      INSERT INTO reservation_allocations(order_item_id,product_id,location_id,quantity,picked_quantity,inventory_unit_version)
      VALUES (:line,:product,:where,:quantity,:picked,1)
    """),
        {"line": line, "product": product, "where": where, "quantity": quantity, "picked": picked},
    )


async def command(
    db,
    *,
    completed=False,
    kind="receipt",
    source="manual",
    source_id=None,
    source_version=None,
    result=None,
):
    import json

    return await db.scalar(
        text("""
      INSERT INTO inventory_commands(operation_id,request_hash,kind,source_type,source_id,source_version,completed,result_json)
      VALUES(gen_random_uuid(),repeat('a',64),:kind,:source,:source_id,:source_version,:completed,CAST(:result AS jsonb)) RETURNING id
    """),
        {
            "kind": kind,
            "source": source,
            "source_id": source_id,
            "source_version": source_version,
            "completed": completed,
            "result": json.dumps(result) if result is not None else None,
        },
    )


async def movement(db, cmd, product, where, entry=1):
    return await db.scalar(
        text("""
      INSERT INTO stock_movements(command_id,entry_no,product_id,location_id,delta_on_hand,
        after_on_hand,after_reserved,after_non_sellable,after_picked,price_unit,pieces_per_unit,inventory_unit_version)
      VALUES (:cmd,:entry,:product,:where,1,20,0,0,0,'12pc',12,1) RETURNING id
    """),
        {"cmd": cmd, "entry": entry, "product": product, "where": where},
    )


async def complete(db, cmd):
    await db.execute(
        text(
            "UPDATE inventory_commands SET completed=true,result_json=CAST(:result AS jsonb) WHERE id=:cmd"
        ),
        {"cmd": cmd, "result": '{"status":"recorded"}'},
    )


@pytest.mark.parametrize(
    "hand,reserved,non_sellable,picked",
    [(5, 4, 2, 0), (5, 4, 0, 5), (-1, 0, 0, 0), (5, -1, 0, 0), (5, 0, -1, 0), (5, 0, 0, -1)],
)
async def test_inventory_balance_constraints(hand, reserved, non_sellable, picked):
    async with engine.begin() as db:
        product = await product_id(db)
        where = await virtual_bin(db)
        with pytest.raises(IntegrityError):
            async with db.begin_nested():
                await balance(db, product, where, hand, reserved, non_sellable, picked)
        assert await db.scalar(text("SELECT count(*) FROM inventory_balances")) == 0


async def test_balance_requires_active_bin_and_immutable_identity():
    async with engine.begin() as db:
        product = await product_id(db)
        warehouse, zone, floor, bin_id = await chain(db)
        for parent in (warehouse, zone, floor):
            with pytest.raises(IntegrityError, match="LOCATION_INVALID"):
                async with db.begin_nested():
                    await balance(db, product, parent)
        await balance(db, product, bin_id)
        await rejects(
            db,
            "UPDATE inventory_balances SET location_id=:other WHERE location_id=:id",
            {"other": await virtual_bin(db), "id": bin_id},
            "INVENTORY_BALANCE_IDENTITY_IMMUTABLE",
        )
        empty = await location(db, "bin", floor, "EMPTY")
        await db.execute(
            text("UPDATE inventory_locations SET active=false,version=2 WHERE id=:id"),
            {"id": empty},
        )
        with pytest.raises(IntegrityError, match="LOCATION_INVALID"):
            async with db.begin_nested():
                await balance(db, product, empty)


async def test_ledger_is_append_only():
    async with engine.begin() as db:
        product = await product_id(db)
        where = await virtual_bin(db)
        cmd = await command(db)
        entry = await movement(db, cmd, product, where)
        await complete(db, cmd)
        await rejects(
            db,
            "UPDATE stock_movements SET delta_on_hand=2 WHERE id=:id",
            {"id": entry},
            "STOCK_MOVEMENT_APPEND_ONLY",
        )
        await rejects(
            db,
            "DELETE FROM stock_movements WHERE id=:id",
            {"id": entry},
            "STOCK_MOVEMENT_APPEND_ONLY",
        )
        await rejects(
            db,
            "UPDATE inventory_commands SET result_json='{}' WHERE id=:id",
            {"id": cmd},
            "INVENTORY_COMMAND_IMMUTABLE",
        )
        await rejects(
            db,
            "DELETE FROM inventory_commands WHERE id=:id",
            {"id": cmd},
            "INVENTORY_COMMAND_IMMUTABLE",
        )
        with pytest.raises(IntegrityError, match="INVENTORY_COMMAND_CLOSED"):
            async with db.begin_nested():
                await movement(db, cmd, product, where, 2)
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM stock_movements")) == 1


async def test_allocation_cannot_point_to_another_product_balance():
    async with engine.begin() as db:
        product = await product_id(db)
        other = await new_product(db)
        where = await virtual_bin(db)
        _, line = await order_line(db, product)
        await balance(db, other, where)
        # The line matches product A, but this location has only product B's balance.
        with pytest.raises(IntegrityError, match="fk_reservation_inventory_balance"):
            async with db.begin_nested():
                await allocation(db, line, product, where)
        # A different allocation product cannot pass by finding its own balance.
        with pytest.raises(IntegrityError, match="INVENTORY_ALLOCATION_PRODUCT_MISMATCH"):
            async with db.begin_nested():
                await allocation(db, line, other, where)
        await balance(db, product, where, 20, 3)
        await allocation(db, line, product, where)
        await rejects(
            db,
            "UPDATE order_items SET product_id=:other WHERE id=:line",
            {"other": other, "line": line},
            "INVENTORY_ALLOCATION_PRODUCT_MISMATCH",
        )


@pytest.mark.parametrize("completed,result", [(False, None), (True, None), (False, {}), (True, [])])
async def test_incomplete_inventory_command_cannot_commit(completed, result):
    with pytest.raises(IntegrityError, match="INVENTORY_COMMAND_INCOMPLETE"):
        async with engine.begin() as db:
            await command(db, completed=completed, result=result)
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM inventory_commands")) == 0


async def test_state_only_inventory_command_can_commit_without_movement():
    async with engine.begin() as db:
        cmd = await command(db, kind="adjustment_decision")
        await complete(db, cmd)
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT completed FROM inventory_commands WHERE id=:id"), {"id": cmd}
            )
            is True
        )
        assert await db.scalar(text("SELECT count(*) FROM stock_movements")) == 0


async def test_order_effect_source_and_command_identity_are_unique_and_bounded():
    async with engine.begin() as db:
        cmd = await command(
            db, kind="reserve", source="order_effect", source_id=123, source_version=1
        )
        await rejects(
            db,
            "UPDATE inventory_commands SET request_hash=repeat('b',64) WHERE id=:id",
            {"id": cmd},
            "INVENTORY_COMMAND_IMMUTABLE",
        )
        await complete(db, cmd)
        with pytest.raises(IntegrityError):
            async with db.begin_nested():
                await command(
                    db, kind="reserve", source="order_effect", source_id=123, source_version=1
                )
        for changes in (
            {"kind": "invented"},
            {"source": "order_effect"},
            {"source": "order_effect", "source_id": 1, "source_version": 0},
        ):
            with pytest.raises(IntegrityError):
                async with db.begin_nested():
                    await command(db, **changes)


async def initialized_inventory():
    async with engine.begin() as db:
        product = await product_id(db)
        where = await virtual_bin(db)
        order, line = await order_line(db, product)
        await balance(db, product, where, 20, 3, 2, 1)
        await allocation(db, line, product, where, 3, 1)
        await db.execute(
            text(
                "UPDATE products SET stock=20,reserved_stock=3,non_sellable_stock=2,inventory_initialized=true WHERE id=:id"
            ),
            {"id": product},
        )
    return product, where, order, line


async def test_conservation_is_deferred_until_final_transaction_state():
    product, where, _, line = await initialized_inventory()
    async with engine.begin() as db:
        # Each intermediate state disagrees; only the final atomic state is checked.
        await db.execute(
            text(
                "UPDATE inventory_balances SET reserved=0,picked=0 WHERE product_id=:product AND location_id=:where"
            ),
            {"product": product, "where": where},
        )
        await db.execute(
            text("DELETE FROM reservation_allocations WHERE order_item_id=:line"), {"line": line}
        )
        await db.execute(text("UPDATE products SET reserved_stock=0 WHERE id=:id"), {"id": product})
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT reserved_stock FROM products WHERE id=:id"), {"id": product}
            )
            == 0
        )


@pytest.mark.parametrize(
    "change",
    [
        "UPDATE products SET stock=21 WHERE id=:product",
        "UPDATE inventory_balances SET on_hand=21 WHERE product_id=:product",
        "DELETE FROM reservation_allocations WHERE order_item_id=:line",
        "UPDATE reservation_allocations SET picked_quantity=2 WHERE order_item_id=:line",
    ],
)
async def test_conservation_rejects_counter_balance_and_allocation_drift(change):
    product, where, _, line = await initialized_inventory()
    with pytest.raises(IntegrityError, match="INVENTORY_CONSERVATION_FAILED"):
        async with engine.begin() as db:
            await db.execute(text(change), {"product": product, "line": line})
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT stock FROM products WHERE id=:id"), {"id": product}) == 20
        )
        assert (
            await db.scalar(
                text(
                    "SELECT on_hand FROM inventory_balances WHERE product_id=:product AND location_id=:where"
                ),
                {"product": product, "where": where},
            )
            == 20
        )
        assert await db.scalar(text("SELECT count(*) FROM reservation_allocations")) == 1


async def test_initialized_product_cannot_silently_return_to_counter_only_mode():
    product, *_ = await initialized_inventory()
    async with engine.begin() as db:
        await rejects(
            db,
            "UPDATE products SET inventory_initialized=false WHERE id=:id",
            {"id": product},
            "INVENTORY_ALREADY_INITIALIZED",
        )


async def test_conservation_checks_each_location_not_only_global_reservations():
    product, where, _, line = await initialized_inventory()
    async with engine.begin() as db:
        _, _, floor, other_bin = await chain(db)
        # The second bin is initially empty; transfer final totals will stay 20/3/2.
        await balance(db, product, other_bin, 0)
    with pytest.raises(IntegrityError, match="INVENTORY_ALLOCATION_MISMATCH"):
        async with engine.begin() as db:
            await db.execute(
                text(
                    "UPDATE inventory_balances SET on_hand=17,reserved=0,picked=0 WHERE location_id=:id AND product_id=:product"
                ),
                {"id": where, "product": product},
            )
            await db.execute(
                text(
                    "UPDATE inventory_balances SET on_hand=3,reserved=3,picked=1 WHERE location_id=:id AND product_id=:product"
                ),
                {"id": other_bin, "product": product},
            )


async def test_product_total_range_uses_bigint_aggregation():
    async with engine.begin() as db:
        product = await product_id(db)
        where = await virtual_bin(db)
        _, _, _, other = await chain(db)
        await balance(db, product, where, 2147483647)
        await balance(db, product, other, 1)
    with pytest.raises(IntegrityError, match="INVENTORY_TOTAL_RANGE"):
        async with engine.begin() as db:
            await db.execute(
                text(
                    "UPDATE products SET stock=2147483647,inventory_initialized=true WHERE id=:product"
                ),
                {"product": product},
            )


async def test_location_archive_cannot_hide_nonzero_balances_or_allocations(api_client):
    from .test_access_control import assign_role

    await assign_role(["inventory.read", "inventory.locations.manage"])
    async with engine.begin() as db:
        product = await product_id(db)
        _, _, _, where = await chain(db)
        await balance(db, product, where, 1)
    response = await api_client.patch(
        f"/api/v1/admin/inventory/locations/{where}",
        headers={"Authorization": "Bearer admin-token"},
        json={"expected_version": 1, "active": False},
    )
    assert response.status_code == 409 and response.json()["code"] == "LOCATION_IN_USE", (
        response.text
    )
    async with engine.begin() as db:
        await rejects(
            db,
            "UPDATE inventory_locations SET active=false,version=2 WHERE id=:id",
            {"id": where},
            "LOCATION_IN_USE",
        )
        await db.execute(
            text("UPDATE inventory_balances SET on_hand=0 WHERE location_id=:id"), {"id": where}
        )
    response = await api_client.patch(
        f"/api/v1/admin/inventory/locations/{where}",
        headers={"Authorization": "Bearer admin-token"},
        json={"expected_version": 1, "active": False},
    )
    assert response.status_code == 200, response.text


async def test_063_upgrade_preserves_legacy_stock_and_order_flags():
    async with engine.begin() as db:
        product = await product_id(db)
        await db.execute(
            text("UPDATE products SET stock=15,reserved_stock=3 WHERE id=:id"), {"id": product}
        )
        await order_line(db, product, active=True)
        _, populated_line = await order_line(db, product, active=False)
        await db.execute(
            text(
                "UPDATE order_items SET sku='LEGACY-SKU',product_name='Historical product',pack='Historical carton',original_price=95,line_total=300,fulfilled_quantity=1,fulfilled_quantity_explicit=true,price_unit='custom',pieces_per_unit=7,custom_unit_label='Historical unit' WHERE id=:id"
            ),
            {"id": populated_line},
        )
    async with engine.connect() as db:
        transaction = await db.begin()
        try:
            before_products = (
                await db.execute(
                    text(
                        "SELECT id,stock,reserved_stock,price_unit,pieces_per_unit,custom_unit_label FROM products ORDER BY id"
                    )
                )
            ).all()
            before_orders = (
                await db.execute(
                    text("SELECT id,inventory_reservation_active,status FROM orders ORDER BY id")
                )
            ).all()
            before_lines = (
                await db.execute(
                    text(
                        "SELECT id,product_id,sku,product_name,pack,original_price,line_total,quantity,unit_price,fulfilled_quantity,fulfilled_quantity_explicit,price_unit,pieces_per_unit,custom_unit_label FROM order_items ORDER BY id"
                    )
                )
            ).all()
            assert any(row.inventory_reservation_active for row in before_orders)
            assert any(
                row.price_unit is None and row.pieces_per_unit is None for row in before_lines
            )
            assert any(
                row.sku == "LEGACY-SKU" and row.custom_unit_label == "Historical unit"
                for row in before_lines
            )
            # Reconstruct the immediately preceding source schema only within
            # this disposable, rolled-back migration rehearsal. No live resources.
            # Remove only known later 064/065 dependencies before rehearsing 063.
            # Savepoint rollback restores the complete current schema afterward.
            assert await db.scalar(text("SELECT count(*) FROM stock_adjustment_requests")) == 0
            for table in (
                "return_operations",
                "return_dispositions",
                "return_receipt_lines",
                "return_receipts",
                "physical_return_lines",
                "physical_returns",
            ):
                assert await db.scalar(text(f"SELECT count(*) FROM {table}")) == 0
                await db.execute(text(f"DROP TABLE {table}"))
            # Migration 069 adds an empty episode FK to inventory_commands.
            # Remove its dependents inside this rollback-only schema rehearsal.
            for table in (
                "low_stock_alert_deliveries",
                "low_stock_episodes",
                "staff_low_stock_alert_recipients",
            ):
                assert await db.scalar(text(f"SELECT count(*) FROM {table}")) == 0
                await db.execute(text(f"DROP TABLE {table}"))
            # The singleton config row is intentionally seeded by migration 069.
            await db.execute(text("DROP TABLE staff_low_stock_alert_config"))
            await db.execute(text("DROP TABLE inventory_count_lines"))
            await db.execute(text("DROP TABLE inventory_counts"))
            await db.execute(text("DROP TABLE stock_adjustment_request_lines"))
            await db.execute(text("DROP TABLE stock_adjustment_requests"))
            await db.execute(
                text(
                    "ALTER TABLE stock_adjustments DROP COLUMN location_id, DROP COLUMN command_id, DROP COLUMN delta_non_sellable"
                )
            )
            # Revision 068 adds an empty task-to-location FK after this rehearsal's
            # 063 boundary. Remove only that later dependency in the rolled-back transaction.
            assert await db.scalar(text("SELECT count(*) FROM internal_tasks")) == 0
            await db.execute(
                text("ALTER TABLE internal_tasks DROP CONSTRAINT internal_tasks_location_id_fkey")
            )
            for table in (
                "reservation_allocations",
                "stock_movements",
                "inventory_commands",
                "inventory_balances",
                "inventory_locations",
            ):
                await db.execute(text(f"DROP TABLE {table}"))
            for trigger in ("inventory_product_conservation", "inventory_initialization_guard"):
                await db.execute(text(f"DROP TRIGGER {trigger} ON products"))
            await db.execute(text("DROP TRIGGER inventory_order_item_product_guard ON order_items"))
            await db.execute(
                text(
                    "ALTER TABLE products DROP COLUMN non_sellable_stock, DROP COLUMN inventory_unit_version, DROP COLUMN inventory_initialized"
                )
            )
            await db.execute(text("ALTER TABLE orders DROP COLUMN inventory_effect_version"))
            await db.run_sync(upgrade)
            assert (
                await db.execute(
                    text(
                        "SELECT id,stock,reserved_stock,price_unit,pieces_per_unit,custom_unit_label FROM products ORDER BY id"
                    )
                )
            ).all() == before_products
            assert (
                await db.execute(
                    text("SELECT id,inventory_reservation_active,status FROM orders ORDER BY id")
                )
            ).all() == before_orders
            assert (
                await db.execute(
                    text(
                        "SELECT id,product_id,sku,product_name,pack,original_price,line_total,quantity,unit_price,fulfilled_quantity,fulfilled_quantity_explicit,price_unit,pieces_per_unit,custom_unit_label FROM order_items ORDER BY id"
                    )
                )
            ).all() == before_lines
            assert (
                await db.execute(
                    text(
                        "SELECT DISTINCT non_sellable_stock,inventory_unit_version,inventory_initialized FROM products"
                    )
                )
            ).all() == [(0, 1, False)]
            assert (
                await db.execute(text("SELECT DISTINCT inventory_effect_version FROM orders"))
            ).all() == [(0,)]
            for table in (
                "inventory_balances",
                "inventory_commands",
                "stock_movements",
                "reservation_allocations",
            ):
                assert await db.scalar(text(f"SELECT count(*) FROM {table}")) == 0
            assert (
                await db.scalar(
                    text("SELECT count(*) FROM inventory_locations WHERE is_system_unallocated")
                )
                == 4
            )
            # The complete ledger cutover is explicitly incompatible with older
            # counter-only writers, even though its added columns have defaults.
            declaration = migration().migration_safety
            assert declaration["classification"] == "high_risk"
            assert declaration["previous_release_compatible"] is False
            assert declaration["requires_recovery_point"] is True
            with pytest.raises(RuntimeError, match="recovery-controlled forward-only"):
                migration().downgrade()
        finally:
            await transaction.rollback()


async def wait_for_lock(pid, task):
    import asyncio

    loop = asyncio.get_running_loop()
    deadline = loop.time() + 3
    async with engine.connect() as monitor:
        while loop.time() < deadline:
            waiting = await monitor.scalar(
                text("SELECT wait_event_type='Lock' FROM pg_stat_activity WHERE pid=:pid"),
                {"pid": pid},
            )
            if waiting:
                return
            if task.done():
                task.result()
                pytest.fail("The competing writer did not wait for the held row lock")
            await asyncio.sleep(0.01)
    pytest.fail("The competing writer never reached the expected PostgreSQL lock wait")


@pytest.mark.parametrize("allocation_first", [True, False])
async def test_allocation_product_change_race_serializes(allocation_first):
    import asyncio

    async with engine.begin() as db:
        product = await product_id(db)
        other = await new_product(db)
        where = await virtual_bin(db)
        _, line = await order_line(db, product)
        await balance(db, product, where, 20, 3)
    async with engine.connect() as first, engine.connect() as second:
        tx_first = await first.begin()
        tx_second = await second.begin()
        contender = None
        try:
            pid = await second.scalar(text("SELECT pg_backend_pid()"))
            if allocation_first:
                await allocation(first, line, product, where)
                contender = asyncio.create_task(
                    second.execute(
                        text("UPDATE order_items SET product_id=:other WHERE id=:line"),
                        {"other": other, "line": line},
                    )
                )
            else:
                await first.execute(
                    text("UPDATE order_items SET product_id=:other WHERE id=:line"),
                    {"other": other, "line": line},
                )
                contender = asyncio.create_task(allocation(second, line, product, where))
            await wait_for_lock(pid, contender)
            await tx_first.commit()
            with pytest.raises(IntegrityError, match="INVENTORY_ALLOCATION_PRODUCT_MISMATCH"):
                await contender
        finally:
            if tx_first.is_active:
                await tx_first.rollback()
            if contender is not None and not contender.done():
                contender.cancel()
                await asyncio.gather(contender, return_exceptions=True)
            if tx_second.is_active:
                await tx_second.rollback()
    async with engine.connect() as db:
        mismatched = await db.scalar(
            text(
                "SELECT count(*) FROM reservation_allocations a JOIN order_items i ON i.id=a.order_item_id WHERE a.product_id<>i.product_id"
            )
        )
        assert mismatched == 0
        assert await db.scalar(text("SELECT count(*) FROM reservation_allocations")) == (
            1 if allocation_first else 0
        )


async def test_archive_blocks_allocation_even_before_opening_projection(api_client):
    from .test_access_control import assign_role

    await assign_role(["inventory.read", "inventory.locations.manage"])
    async with engine.begin() as db:
        product = await product_id(db)
        _, _, _, where = await chain(db)
        _, line = await order_line(db, product)
        # Deliberately uninitialized legacy state: the allocation guard must not
        # rely on a nonzero projection to detect a still-referenced location.
        await balance(db, product, where, 0)
        await allocation(db, line, product, where)
    response = await api_client.patch(
        f"/api/v1/admin/inventory/locations/{where}",
        headers={"Authorization": "Bearer admin-token"},
        json={"expected_version": 1, "active": False},
    )
    assert response.status_code == 409 and response.json()["code"] == "LOCATION_IN_USE", (
        response.text
    )
    async with engine.begin() as db:
        await rejects(
            db,
            "UPDATE inventory_locations SET active=false,version=2 WHERE id=:id",
            {"id": where},
            "LOCATION_IN_USE",
        )


# T010 posts directly into disposable migrated PostgreSQL only. Existing order
# lifecycle writers are deliberately not switched by this stage.


async def posting_fixture(*, reserved=0):
    await assign_role(
        ["inventory.read", "inventory.adjust", "orders.read", "orders.manage", "inventory.approve"]
    )
    async with engine.begin() as db:
        product = await new_product(db, stock=20)
        _, _, floor, first = await chain(db)
        second = await location(db, "bin", floor, "BIN-B")
        await balance(db, product, first, reserved=reserved)
        await db.execute(
            text(
                "UPDATE products SET reserved_stock=:reserved,price_unit='12pc',pieces_per_unit=12,inventory_initialized=true WHERE id=:id"
            ),
            {"id": product, "reserved": reserved},
        )
        actor = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        order, line = await order_line(db, product)
        if reserved:
            await allocation(db, line, product, first, quantity=reserved)
        await db.execute(
            text("UPDATE orders SET inventory_effect_version=1 WHERE id=:id"), {"id": order}
        )
        return actor, product, first, second, order, line


def posting_identity(db, subject="integration-admin", role="admin"):
    db.info["request_identity"] = {
        "sub": subject,
        "role": role,
        "mfa": True,
        "session_id": subject + "-session",
    }


async def post_receipt(db, actor, product, where, *, amount=2, version=1, operation=None, **kwargs):
    return await ledger_service.post_inventory_command(
        db,
        operation_id=operation or uuid4(),
        actor_id=actor,
        kind="receipt",
        request_hash="a" * 64,
        source=InventorySource(type="manual"),
        reason_code="received",
        reason="Documented synthetic receipt",
        reference="QA-receipt",
        deltas=[
            BalanceDelta(
                product_id=product, location_id=where, on_hand=amount, expected_version=version
            )
        ],
        allocation_changes=[],
        order_id=None,
        request_id="qa-request",
        **kwargs,
    )


async def stock_snapshot():
    async with engine.connect() as db:
        return {
            name: (await db.execute(text(sql))).all()
            for name, sql in {
                "products": "SELECT id,stock,reserved_stock,non_sellable_stock,inventory_initialized FROM products ORDER BY id",
                "balances": "SELECT * FROM inventory_balances ORDER BY product_id,location_id",
                "allocations": "SELECT * FROM reservation_allocations ORDER BY order_item_id,location_id",
                "movements": "SELECT * FROM stock_movements ORDER BY id",
                "commands": "SELECT * FROM inventory_commands ORDER BY id",
                "audits": "SELECT * FROM audit_events ORDER BY id",
            }.items()
        }


async def test_transfer_conserves_all_product_totals():
    actor, product, first, second, _, _ = await posting_fixture()
    async with async_session() as db, db.begin():
        posting_identity(db)
        receipt = await ledger_service.post_inventory_command(
            db,
            operation_id=uuid4(),
            actor_id=actor,
            kind="transfer",
            request_hash="b" * 64,
            source=InventorySource(type="manual"),
            reason_code="relocate",
            reason="Move seven cases",
            deltas=[
                BalanceDelta(product_id=product, location_id=first, on_hand=-7, expected_version=1),
                BalanceDelta(product_id=product, location_id=second, on_hand=7, expected_version=0),
            ],
            allocation_changes=[],
            order_id=None,
            request_id=None,
        )
        assert receipt.products[0].stock == 20
        assert [(row.on_hand, row.version) for row in receipt.balances] == [(13, 2), (7, 1)]
    async with engine.connect() as db:
        rows = (
            await db.execute(
                text(
                    "SELECT delta_on_hand,after_on_hand,price_unit,pieces_per_unit FROM stock_movements ORDER BY entry_no"
                )
            )
        ).all()
        assert rows == [(-7, 13, "12pc", 12), (7, 7, "12pc", 12)]
        assert (
            await db.scalar(
                text("SELECT sum(on_hand) FROM inventory_balances WHERE product_id=:id"),
                {"id": product},
            )
            == 20
        )


async def test_posting_audit_failure_rolls_back_all_rows(monkeypatch):
    actor, product, first, _, order, line = await posting_fixture()
    before = await stock_snapshot()

    async def failed_audit(*args, **kwargs):
        raise RuntimeError("Synthetic audit failure")

    monkeypatch.setattr(ledger_service, "record_event", failed_audit)
    with pytest.raises(RuntimeError, match="Synthetic audit failure"):
        async with async_session() as db, db.begin():
            posting_identity(db)
            await ledger_service.post_inventory_command(
                db,
                operation_id=uuid4(),
                actor_id=actor,
                kind="reserve",
                request_hash="b" * 64,
                source=InventorySource(type="order_effect", id=order, version=1),
                reason_code=None,
                reason=None,
                deltas=[BalanceDelta(product_id=product, location_id=first, reserved=3)],
                allocation_changes=[
                    AllocationChange(
                        order_item_id=line,
                        product_id=product,
                        location_id=first,
                        quantity_delta=3,
                        inventory_unit_version=1,
                    )
                ],
                order_id=order,
                request_id=None,
            )
    assert await stock_snapshot() == before


async def test_swallowed_audit_failure_cannot_commit_incomplete_command(monkeypatch):
    actor, product, first, _, _, _ = await posting_fixture()
    before = await stock_snapshot()

    async def failed_audit(*args, **kwargs):
        raise RuntimeError("Synthetic audit failure")

    monkeypatch.setattr(ledger_service, "record_event", failed_audit)
    with pytest.raises(IntegrityError, match="INVENTORY_COMMAND_INCOMPLETE"):
        async with async_session() as db, db.begin():
            posting_identity(db)
            try:
                await post_receipt(db, actor, product, first)
            except RuntimeError:
                pass
    assert await stock_snapshot() == before


async def test_same_operation_parallel_replay_posts_once():
    import asyncio

    actor, product, first, _, _, _ = await posting_fixture()
    operation = uuid4()

    async def run():
        async with async_session() as db, db.begin():
            posting_identity(db)
            return await post_receipt(db, actor, product, first, operation=operation)

    first_result, second_result = await asyncio.wait_for(asyncio.gather(run(), run()), timeout=8)
    assert first_result.id == second_result.id
    assert sorted([first_result.replayed, second_result.replayed]) == [False, True]
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM stock_movements")) == 1
        assert await db.scalar(text("SELECT count(*) FROM inventory_commands")) == 1
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='inventory_command_posted'"
                )
            )
            == 1
        )
        assert (
            await db.scalar(text("SELECT stock FROM products WHERE id=:id"), {"id": product}) == 22
        )


@pytest.mark.parametrize("bad_delta", [-21, 2147483647])
async def test_over_reserved_or_negative_command_is_all_or_nothing(bad_delta):
    actor, product, first, second, _, _ = await posting_fixture()
    before = await stock_snapshot()
    # A caller may handle a typed rejection and commit unrelated work. Final
    # validation must not have staged any inventory mutation before this error.
    async with async_session() as db, db.begin():
        posting_identity(db)
        with pytest.raises(HTTPException):
            await ledger_service.post_inventory_command(
                db,
                operation_id=uuid4(),
                actor_id=actor,
                kind="adjustment",
                request_hash="c" * 64,
                source=InventorySource(type="adjustment", id=111, version=1),
                reason_code="reviewed",
                reason="Synthetic count correction",
                deltas=[
                    BalanceDelta(
                        product_id=product, location_id=second, on_hand=1, expected_version=0
                    ),
                    BalanceDelta(
                        product_id=product, location_id=first, on_hand=bad_delta, expected_version=1
                    ),
                ],
                allocation_changes=[],
                order_id=None,
                request_id=None,
            )
    assert await stock_snapshot() == before


async def test_combined_keys_noop_and_exact_replay_preserve_original_result():
    actor, product, first, second, _, _ = await posting_fixture()
    operation = uuid4()
    async with async_session() as db, db.begin():
        posting_identity(db)
        original = await post_receipt(db, actor, product, first, operation=operation)
    async with async_session() as db, db.begin():
        posting_identity(db)
        await post_receipt(db, actor, product, first, amount=1, version=2)
    async with async_session() as db, db.begin():
        posting_identity(db)
        replay = await post_receipt(db, actor, product, first, operation=operation)
        assert replay.model_dump(exclude={"replayed"}) == original.model_dump(exclude={"replayed"})
        noop = await ledger_service.post_inventory_command(
            db,
            operation_id=uuid4(),
            actor_id=actor,
            kind="receipt",
            request_hash="d" * 64,
            source=InventorySource(type="manual"),
            reason_code=None,
            reason=None,
            deltas=[
                BalanceDelta(product_id=product, location_id=second, on_hand=1, expected_version=0),
                BalanceDelta(
                    product_id=product, location_id=second, on_hand=-1, expected_version=0
                ),
            ],
            allocation_changes=[],
            order_id=None,
            request_id=None,
        )
        assert noop.status == "noop" and noop.balances == []
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM inventory_balances WHERE location_id=:id"),
                {"id": second},
            )
            == 0
        )
        assert await db.scalar(text("SELECT count(*) FROM stock_movements")) == 2
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='inventory_command_posted'"
                )
            )
            == 2
        )


async def test_committed_effective_ledger_change_emits_only_transactional_stock_wake():
    actor, product, first, second, _, _ = await posting_fixture()
    operation = uuid4()
    connection = await asyncpg.connect(_asyncpg_dsn(settings.database_url))
    delivered = asyncio.Event()
    payloads = []

    def on_stock_change(_connection, _pid, channel, payload):
        if channel == STOCK_CHANGE_CHANNEL:
            payloads.append(payload)
            delivered.set()

    await connection.add_listener(STOCK_CHANGE_CHANNEL, on_stock_change)
    try:
        async with async_session() as db:
            transaction = await db.begin()
            posting_identity(db)
            await post_receipt(db, actor, product, first, operation=operation)
            await transaction.rollback()
        await asyncio.sleep(0.05)
        assert payloads == []

        async with async_session() as db, db.begin():
            posting_identity(db)
            receipt = await post_receipt(db, actor, product, first, operation=operation)
            assert receipt.status == "recorded"
        await asyncio.wait_for(delivered.wait(), timeout=2)
        assert payloads == [STOCK_CHANGE_PAYLOAD]

        delivered.clear()
        async with async_session() as db, db.begin():
            posting_identity(db)
            replay = await post_receipt(db, actor, product, first, operation=operation)
            assert replay.replayed is True
            noop = await ledger_service.post_inventory_command(
                db,
                operation_id=uuid4(),
                actor_id=actor,
                kind="receipt",
                request_hash="e" * 64,
                source=InventorySource(type="manual"),
                reason_code=None,
                reason=None,
                deltas=[
                    BalanceDelta(
                        product_id=product, location_id=second, on_hand=1, expected_version=0
                    ),
                    BalanceDelta(
                        product_id=product, location_id=second, on_hand=-1, expected_version=0
                    ),
                ],
                allocation_changes=[],
                order_id=None,
                request_id=None,
            )
            assert noop.status == "noop"
        await asyncio.sleep(0.05)
        assert payloads == [STOCK_CHANGE_PAYLOAD]
    finally:
        await connection.remove_listener(STOCK_CHANGE_CHANNEL, on_stock_change)
        await connection.close()


@pytest.mark.parametrize("changed", ["intent", "actor", "permission", "session", "support"])
async def test_posting_replay_rechecks_intent_and_live_authority(changed):
    actor, product, first, _, _, _ = await posting_fixture()
    operation = uuid4()
    async with async_session() as db, db.begin():
        posting_identity(db)
        await post_receipt(db, actor, product, first, operation=operation)
    if changed == "permission":
        await assign_role(["inventory.read"])
    if changed == "session":
        async with engine.begin() as db:
            await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    before = await stock_snapshot()
    with pytest.raises(HTTPException) as error:
        async with async_session() as db, db.begin():
            posting_identity(db)
            if changed == "support":
                db.info["support_identity"] = {"actor_id": actor, "target_id": actor}
            if changed == "actor":
                actor = await db.scalar(
                    text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
                )
            await post_receipt(
                db,
                actor,
                product,
                first,
                operation=operation,
                amount=3 if changed == "intent" else 2,
            )
    assert error.value.status_code == (
        409 if changed == "intent" else 401 if changed == "session" else 403
    )
    assert await stock_snapshot() == before


@pytest.mark.parametrize("version", [None, 0, 2])
async def test_operator_version_is_required_and_checked(version):
    actor, product, first, _, _, _ = await posting_fixture()
    before = await stock_snapshot()
    with pytest.raises(HTTPException) as error:
        async with async_session() as db, db.begin():
            posting_identity(db)
            await post_receipt(db, actor, product, first, version=version)
    assert error.value.status_code == (422 if version is None else 409)
    assert await stock_snapshot() == before


@pytest.mark.parametrize("replay", [False, True])
async def test_buyer_cannot_post_or_replay_another_buyers_order(replay):
    actor, product, first, _, order, line = await posting_fixture()
    async with engine.begin() as db:
        buyer = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES ('integration-buyer','Buyer','buyer@example.com',true)"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES ('integration-buyer-session','integration-buyer','synthetic-buyer-session',NOW()+INTERVAL '1 day',NOW())"
            )
        )
        other_buyer = await db.scalar(
            text(
                "INSERT INTO portal_users(business_name,contact_name,auth_user_id,role,status) VALUES ('Other Buyer','Other Buyer','other-buyer','buyer','active') RETURNING id"
            )
        )
        await db.execute(
            text("UPDATE orders SET buyer_id=:actor WHERE id=:id"),
            {"actor": other_buyer, "id": order},
        )
    operation = uuid4()
    if replay:
        async with async_session() as db, db.begin():
            posting_identity(db)
            await ledger_service.post_inventory_command(
                db,
                operation_id=operation,
                actor_id=actor,
                kind="reserve",
                request_hash="a" * 64,
                source=InventorySource(type="order_effect", id=order, version=1),
                reason_code=None,
                reason=None,
                deltas=[BalanceDelta(product_id=product, location_id=first, reserved=3)],
                allocation_changes=[
                    AllocationChange(
                        order_item_id=line,
                        product_id=product,
                        location_id=first,
                        quantity_delta=3,
                        inventory_unit_version=1,
                    )
                ],
                order_id=order,
                request_id=None,
            )
    before = await stock_snapshot()
    with pytest.raises(HTTPException) as error:
        async with async_session() as db, db.begin():
            posting_identity(db, "integration-buyer", "buyer")
            await ledger_service.post_inventory_command(
                db,
                operation_id=operation,
                actor_id=buyer,
                kind="reserve",
                request_hash="a" * 64,
                source=InventorySource(type="order_effect", id=order, version=1),
                reason_code=None,
                reason=None,
                deltas=[BalanceDelta(product_id=product, location_id=first, reserved=3)],
                allocation_changes=[
                    AllocationChange(
                        order_item_id=line,
                        product_id=product,
                        location_id=first,
                        quantity_delta=3,
                        inventory_unit_version=1,
                    )
                ],
                order_id=order,
                request_id=None,
            )
    assert error.value.status_code == 403
    assert await stock_snapshot() == before


async def test_posting_allocation_demand_and_projection_cannot_disagree():
    actor, product, first, _, order, line = await posting_fixture()
    for reserved, allocated, unit in [(3, 2, 1), (4, 4, 1), (3, 3, 2)]:
        before = await stock_snapshot()
        with pytest.raises(HTTPException, match="INVENTORY_ALLOCATION_MISMATCH"):
            async with async_session() as db, db.begin():
                posting_identity(db)
                await ledger_service.post_inventory_command(
                    db,
                    operation_id=uuid4(),
                    actor_id=actor,
                    kind="reserve",
                    request_hash="a" * 64,
                    source=InventorySource(type="order_effect", id=order, version=1),
                    reason_code=None,
                    reason=None,
                    deltas=[BalanceDelta(product_id=product, location_id=first, reserved=reserved)],
                    allocation_changes=[
                        AllocationChange(
                            order_item_id=line,
                            product_id=product,
                            location_id=first,
                            quantity_delta=allocated,
                            inventory_unit_version=unit,
                        )
                    ],
                    order_id=order,
                    request_id=None,
                )
        assert await stock_snapshot() == before


async def test_first_balance_create_race_one_version_zero_intent_wins():
    import asyncio

    actor, product, _, second, _, _ = await posting_fixture()

    async def run():
        try:
            async with async_session() as db, db.begin():
                posting_identity(db)
                return await post_receipt(db, actor, product, second, version=0)
        except HTTPException as exc:
            return exc

    results = await asyncio.wait_for(asyncio.gather(run(), run()), timeout=8)
    errors = [result for result in results if isinstance(result, HTTPException)]
    assert len(errors) == 1 and errors[0].detail["code"] == "VERSION_CONFLICT"
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM inventory_commands")) == 1
        assert (
            await db.scalar(
                text("SELECT count(*) FROM inventory_balances WHERE location_id=:id"),
                {"id": second},
            )
            == 1
        )
        assert (
            await db.scalar(text("SELECT stock FROM products WHERE id=:id"), {"id": product}) == 22
        )


async def test_different_authorized_actor_cannot_reuse_operation_uuid():
    actor, product, first, _, _, _ = await posting_fixture()
    operation = uuid4()
    async with async_session() as db, db.begin():
        posting_identity(db)
        await post_receipt(db, actor, product, first, operation=operation)
    async with engine.begin() as db:
        other = await db.scalar(
            text(
                "INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status) VALUES ('Other','Other','other@example.test','integration-other','admin','active') RETURNING id"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES ('integration-other','Other','other@example.test',true)"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at,\"mfaVerifiedAt\") VALUES ('integration-other-session','integration-other','synthetic-other-token',NOW()+INTERVAL '1 day',NOW(),NOW())"
            )
        )
    await assign_role(["inventory.read", "inventory.adjust"], subject="integration-other")
    before = await stock_snapshot()
    with pytest.raises(HTTPException, match="OPERATION_CONFLICT"):
        async with async_session() as db, db.begin():
            posting_identity(db, "integration-other")
            await post_receipt(db, other, product, first, operation=operation)
    assert await stock_snapshot() == before


async def test_owned_release_remains_possible_when_tracking_disabled(monkeypatch):
    actor, product, first, _, order, line = await posting_fixture(reserved=3)
    # Use the actual persisted runtime setting without another provider's cache;
    # get_runtime_values itself remains the existing repository implementation.
    from app.platform.settings import runtime_values

    monkeypatch.setattr(runtime_values, "_settings_provider", None)
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    async with async_session() as db, db.begin():
        posting_identity(db)
        with pytest.raises(HTTPException, match="INVENTORY_DISABLED"):
            await post_receipt(db, actor, product, first)
        result = await ledger_service.post_inventory_command(
            db,
            operation_id=uuid4(),
            actor_id=actor,
            kind="release",
            request_hash="a" * 64,
            source=InventorySource(type="order_effect", id=order, version=1),
            reason_code=None,
            reason=None,
            deltas=[BalanceDelta(product_id=product, location_id=first, reserved=-3)],
            allocation_changes=[
                AllocationChange(
                    order_item_id=line,
                    product_id=product,
                    location_id=first,
                    quantity_delta=-3,
                    inventory_unit_version=1,
                )
            ],
            order_id=order,
            request_id=None,
        )
        assert result.products[0].stock == 20 and result.products[0].reserved_stock == 0
        # The order owner can now remove its line; immutable movement provenance
        # survives because it is a snapshot, not a mutable-line foreign key.
        await db.execute(text("DELETE FROM order_items WHERE id=:id"), {"id": line})
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT order_item_id_snapshot FROM stock_movements")) == line
        assert await db.scalar(text("SELECT count(*) FROM reservation_allocations")) == 0
        assert await db.scalar(text("SELECT count(*) FROM inventory_commands")) == 1


async def test_core_opening_zero_baseline_does_not_invent_movement(monkeypatch):
    from app.platform.settings import runtime_values

    monkeypatch.setattr(runtime_values, "_settings_provider", None)
    async with engine.begin() as db:
        product = await new_product(db, stock=0)
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    operation = uuid4()
    async with async_session() as db, db.begin():
        result = await ledger_service.post_inventory_command(
            db,
            operation_id=operation,
            actor_id=None,
            kind="opening",
            request_hash="a" * 64,
            source=InventorySource(type="opening", id=product, version=1),
            reason_code="legacy_unclassified",
            reason=None,
            deltas=[],
            allocation_changes=[],
            order_id=None,
            request_id=None,
        )
        assert result.status == "recorded" and result.products[0].inventory_initialized
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM stock_movements")) == 0
        assert await db.scalar(text("SELECT count(*) FROM inventory_balances")) == 0
        assert (
            await db.scalar(text("SELECT stock FROM products WHERE id=:id"), {"id": product}) == 0
        )


async def test_order_effect_source_deduplicates_across_uuids_and_rejects_stale_version():
    actor, product, first, _, order, line = await posting_fixture()

    async def reserve(db, *, version=1):
        return await ledger_service.post_inventory_command(
            db,
            operation_id=uuid4(),
            actor_id=actor,
            kind="reserve",
            request_hash="a" * 64,
            source=InventorySource(type="order_effect", id=order, version=version),
            reason_code=None,
            reason=None,
            deltas=[BalanceDelta(product_id=product, location_id=first, reserved=3)],
            allocation_changes=[
                AllocationChange(
                    order_item_id=line,
                    product_id=product,
                    location_id=first,
                    quantity_delta=3,
                    inventory_unit_version=1,
                )
            ],
            order_id=order,
            request_id=None,
        )

    async with async_session() as db, db.begin():
        posting_identity(db)
        await reserve(db)
    before = await stock_snapshot()
    for version, code in [(1, "OPERATION_CONFLICT"), (2, "VERSION_CONFLICT")]:
        with pytest.raises(HTTPException, match=code):
            async with async_session() as db, db.begin():
                posting_identity(db)
                await reserve(db, version=version)
        assert await stock_snapshot() == before


async def test_uninitialized_product_cannot_receive_operational_stock():
    actor, _, _, _, _, _ = await posting_fixture()
    async with engine.begin() as db:
        product = await product_id(db)
        where = await virtual_bin(db)
    before = await stock_snapshot()
    with pytest.raises(HTTPException, match="INVENTORY_NOT_INITIALIZED"):
        async with async_session() as db, db.begin():
            posting_identity(db)
            await post_receipt(db, actor, product, where, version=0)
    assert await stock_snapshot() == before


async def test_buyer_owned_reserve_is_valid_but_cannot_overreserve_a_line():
    _, product, first, _, order, line = await posting_fixture()
    async with engine.begin() as db:
        buyer = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES ('integration-buyer','Buyer','buyer@example.com',true)"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES ('integration-buyer-session','integration-buyer','synthetic-buyer-session',NOW()+INTERVAL '1 day',NOW())"
            )
        )
    async with async_session() as db, db.begin():
        posting_identity(db, "integration-buyer", "buyer")
        receipt = await ledger_service.post_inventory_command(
            db,
            operation_id=uuid4(),
            actor_id=buyer,
            kind="reserve",
            request_hash="a" * 64,
            source=InventorySource(type="order_effect", id=order, version=1),
            reason_code=None,
            reason=None,
            deltas=[BalanceDelta(product_id=product, location_id=first, reserved=3)],
            allocation_changes=[
                AllocationChange(
                    order_item_id=line,
                    product_id=product,
                    location_id=first,
                    quantity_delta=3,
                    inventory_unit_version=1,
                )
            ],
            order_id=order,
            request_id=None,
        )
        assert receipt.products[0].reserved_stock == 3
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE orders SET inventory_effect_version=2 WHERE id=:id"), {"id": order}
        )
    before = await stock_snapshot()
    with pytest.raises(HTTPException, match="INVENTORY_ALLOCATION_MISMATCH"):
        async with async_session() as db, db.begin():
            posting_identity(db, "integration-buyer", "buyer")
            await ledger_service.post_inventory_command(
                db,
                operation_id=uuid4(),
                actor_id=buyer,
                kind="reserve",
                request_hash="a" * 64,
                source=InventorySource(type="order_effect", id=order, version=2),
                reason_code=None,
                reason=None,
                deltas=[BalanceDelta(product_id=product, location_id=first, reserved=1)],
                allocation_changes=[
                    AllocationChange(
                        order_item_id=line,
                        product_id=product,
                        location_id=first,
                        quantity_delta=1,
                        inventory_unit_version=1,
                    )
                ],
                order_id=order,
                request_id=None,
            )
    assert await stock_snapshot() == before


async def test_opposite_transfers_lock_bins_in_one_order():
    import asyncio

    actor, product, first, second, _, _ = await posting_fixture()
    async with async_session() as db, db.begin():
        posting_identity(db)
        await post_receipt(db, actor, product, second, amount=10, version=0)

    async def move(start, end, start_version, end_version):
        try:
            async with async_session() as db, db.begin():
                posting_identity(db)
                return await ledger_service.post_inventory_command(
                    db,
                    operation_id=uuid4(),
                    actor_id=actor,
                    kind="transfer",
                    request_hash="a" * 64,
                    source=InventorySource(type="manual"),
                    reason_code="reorganize",
                    reason=None,
                    deltas=[
                        BalanceDelta(
                            product_id=product,
                            location_id=start,
                            on_hand=-2,
                            expected_version=start_version,
                        ),
                        BalanceDelta(
                            product_id=product,
                            location_id=end,
                            on_hand=2,
                            expected_version=end_version,
                        ),
                    ],
                    allocation_changes=[],
                    order_id=None,
                    request_id=None,
                )
        except HTTPException as exc:
            return exc

    results = await asyncio.wait_for(
        asyncio.gather(move(first, second, 1, 1), move(second, first, 1, 1)), timeout=8
    )
    assert sum(isinstance(result, HTTPException) for result in results) == 1
    error = next(result for result in results if isinstance(result, HTTPException))
    assert error.detail["code"] == "VERSION_CONFLICT"
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT stock FROM products WHERE id=:id"), {"id": product}) == 30
        )
        assert (
            await db.scalar(
                text("SELECT sum(on_hand) FROM inventory_balances WHERE product_id=:id"),
                {"id": product},
            )
            == 30
        )


async def test_low_stock_crossing_and_staff_delivery_follow_ledger_transaction_and_live_access(
    api_client,
    monkeypatch,
):
    from app.modules.notifications.low_stock_alerts import process_low_stock_alert_batch

    actor, product, first, _, _, _ = await posting_fixture()
    admin_headers = {"Authorization": "Bearer admin-token"}
    settings_url = "/api/v1/admin/inventory/low-stock-alerts"

    # The feature has no implicit grant, even for an Admin who can adjust stock.
    denied = await api_client.get(settings_url, headers=admin_headers)
    assert denied.status_code == 403
    denied_update = await api_client.put(
        settings_url,
        headers=admin_headers,
        json={"expectedVersion": 1, "recipientIds": []},
    )
    assert denied_update.status_code == 403, denied_update.text
    async with engine.connect() as db:
        updated_at, original_threshold = (
            await db.execute(
                text("SELECT updated_at,low_stock_threshold FROM products WHERE id=:id"),
                {"id": product},
            )
        ).one()
    threshold_denied = await api_client.patch(
        f"/api/v1/admin/products/{product}",
        headers=admin_headers,
        json={
            "expected_updated_at": updated_at.isoformat(),
            "low_stock_threshold": 5,
        },
    )
    assert threshold_denied.status_code == 403, threshold_denied.text
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT low_stock_threshold FROM products WHERE id=:id"),
                {"id": product},
            )
        ) == original_threshold

    await assign_role(
        [
            "inventory.read",
            "catalog.read",
            "inventory.adjust",
            "inventory.approve",
            "inventory.alerts.manage",
        ]
    )
    staff_subject = "low-stock-integration-staff"
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) "
                "VALUES (:id,'Alert Staff','low-stock-staff@example.test',true)"
            ),
            {"id": staff_subject},
        )
        staff_id = await db.scalar(
            text(
                "INSERT INTO portal_users "
                "(business_name,contact_name,email,auth_user_id,role,status,language_preference) "
                "VALUES ('Alert Staff','Alert Staff','low-stock-staff@example.test',:subject,"
                "'catalog_staff','active','en') RETURNING id"
            ),
            {"subject": staff_subject},
        )
    await assign_role(["inventory.read"], subject=staff_subject, base="catalog_staff")

    initial = await api_client.get(settings_url, headers=admin_headers)
    assert initial.status_code == 200, initial.text
    assert initial.json()["version"] == 1
    assert initial.json()["selectedRecipients"] == []
    assert {row["id"] for row in initial.json()["eligibleRecipients"]} == {
        str(actor),
        str(staff_id),
    }
    async with engine.connect() as db:
        buyer_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
    ineligible = await api_client.put(
        settings_url,
        headers=admin_headers,
        json={"expectedVersion": 1, "recipientIds": [str(buyer_id)]},
    )
    assert ineligible.status_code == 422
    assert ineligible.json()["detail"] == "LOW_STOCK_RECIPIENT_INELIGIBLE"
    unchanged = await api_client.get(settings_url, headers=admin_headers)
    assert unchanged.status_code == 200
    assert unchanged.json()["version"] == 1
    assert unchanged.json()["selectedRecipients"] == []

    # A current Catalog Staff role is insufficient if inventory.read was revoked.
    await assign_role([], subject=staff_subject, base="catalog_staff")
    ineligible_staff = await api_client.put(
        settings_url,
        headers=admin_headers,
        json={"expectedVersion": 1, "recipientIds": [str(staff_id)]},
    )
    assert ineligible_staff.status_code == 422
    assert ineligible_staff.json()["detail"] == "LOW_STOCK_RECIPIENT_INELIGIBLE"
    unchanged_after_staff = await api_client.get(settings_url, headers=admin_headers)
    assert unchanged_after_staff.status_code == 200
    assert unchanged_after_staff.json()["version"] == 1
    assert unchanged_after_staff.json()["selectedRecipients"] == []
    await assign_role(["inventory.read"], subject=staff_subject, base="catalog_staff")

    configured = await api_client.put(
        settings_url,
        headers=admin_headers,
        json={"expectedVersion": 1, "recipientIds": [str(actor), str(staff_id)]},
    )
    assert configured.status_code == 200, configured.text
    assert configured.json()["version"] == 2
    assert {row["id"] for row in configured.json()["selectedRecipients"]} == {
        str(actor),
        str(staff_id),
    }

    # Selection alone is insufficient: worker delivery rechecks current grants.
    await assign_role([], subject=staff_subject, base="catalog_staff")
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE products SET low_stock_threshold=18 WHERE id=:id"),
            {"id": product},
        )

    async def adjust_stock(delta: int, *, balance_version: int, source_id: int):
        async with async_session() as db, db.begin():
            posting_identity(db)
            return await ledger_service.post_inventory_command(
                db,
                operation_id=uuid4(),
                actor_id=actor,
                kind="adjustment",
                request_hash=(str(source_id) * 64)[:64],
                source=InventorySource(type="adjustment", id=source_id, version=1),
                reason_code="reviewed",
                reason="Synthetic low-stock integration adjustment",
                deltas=[
                    BalanceDelta(
                        product_id=product,
                        location_id=first,
                        on_hand=delta,
                        expected_version=balance_version,
                    )
                ],
                allocation_changes=[],
                order_id=None,
                request_id=f"low-stock-{source_id}",
            )

    # A rolled-back stock posting must not leave an episode or pending delivery.
    async with async_session() as db:
        transaction = await db.begin()
        posting_identity(db)
        await ledger_service.post_inventory_command(
            db,
            operation_id=uuid4(),
            actor_id=actor,
            kind="adjustment",
            request_hash="f" * 64,
            source=InventorySource(type="adjustment", id=201, version=1),
            reason_code="reviewed",
            reason="Synthetic rolled-back low-stock adjustment",
            deltas=[
                BalanceDelta(
                    product_id=product,
                    location_id=first,
                    on_hand=-2,
                    expected_version=1,
                )
            ],
            allocation_changes=[],
            order_id=None,
            request_id="low-stock-rollback",
        )
        await transaction.rollback()
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT stock FROM products WHERE id=:id"), {"id": product}) == 20
        )
        assert await db.scalar(text("SELECT count(*) FROM low_stock_episodes")) == 0
        assert await db.scalar(text("SELECT count(*) FROM low_stock_alert_deliveries")) == 0

    await adjust_stock(-2, balance_version=1, source_id=202)
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM low_stock_episodes WHERE product_id=:id"),
                {"id": product},
            )
            == 1
        )
        assert await db.scalar(text("SELECT count(*) FROM low_stock_alert_deliveries")) == 2

    from app.modules.notifications import low_stock_alerts as low_stock_worker

    original_queue = low_stock_worker.queue_email

    async def unavailable_queue(*_args, **_kwargs):
        raise RuntimeError("Injected mail queue failure")

    monkeypatch.setattr(low_stock_worker, "queue_email", unavailable_queue)
    with pytest.raises(RuntimeError, match="Injected mail queue failure"):
        await process_low_stock_alert_batch()
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT count(*) FROM notifications WHERE type='low_stock'")) == 0
        )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM email_outbox WHERE template='staff-low-stock'")
            )
            == 0
        )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM low_stock_alert_deliveries WHERE status='pending'")
            )
            == 2
        )
    monkeypatch.setattr(low_stock_worker, "queue_email", original_queue)

    assert await process_low_stock_alert_batch() == 2
    assert await process_low_stock_alert_batch() == 0
    async with engine.connect() as db:
        deliveries = (
            await db.execute(
                text(
                    "SELECT recipient_id,status,suppression_code FROM low_stock_alert_deliveries "
                    "ORDER BY recipient_id"
                )
            )
        ).all()
        assert deliveries == [
            (actor, "delivered", None),
            (staff_id, "suppressed", "recipient_ineligible"),
        ]
        notice = (
            await db.execute(
                text(
                    "SELECT type,title_key,body_key,entity_type,entity_id,variables_json "
                    "FROM notifications WHERE user_id=:actor AND type='low_stock'"
                ),
                {"actor": actor},
            )
        ).one()
        assert notice.type == "low_stock"
        assert notice.title_key == "lowStockAlertNotificationTitle"
        assert notice.body_key == "lowStockAlertNotificationBody"
        assert notice.entity_type == "inventory_product"
        assert notice.entity_id == str(product)
        assert notice.variables_json["unit"] == "12pc"
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM notifications WHERE user_id=:staff AND type='low_stock'"
                ),
                {"staff": staff_id},
            )
            == 0
        )

    from unittest.mock import AsyncMock

    from app.modules.notifications.low_stock_email import send_selected_admin_alert

    async with engine.connect() as db:
        queued = (
            await db.execute(
                text(
                    "SELECT recipient,entity_type,entity_id FROM email_outbox WHERE template='staff-low-stock'"
                )
            )
        ).one()
        assert queued.recipient == "admin@example.com"
        assert queued.entity_type == "low_stock"
    sender = AsyncMock()
    assert await send_selected_admin_alert(
        queued.entity_id, queued.recipient, {}, "stable-low-stock-key", sender
    )
    sender.assert_awaited_once()
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE auth_users SET email_verified=false WHERE id='integration-admin'")
        )
    sender.reset_mock()
    assert not await send_selected_admin_alert(
        queued.entity_id, queued.recipient, {}, "stable-low-stock-key", sender
    )
    sender.assert_not_called()
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE auth_users SET email_verified=true WHERE id='integration-admin'")
        )

    # Re-arm only after stock rises above the threshold, then crosses down again.
    await adjust_stock(2, balance_version=2, source_id=203)
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM low_stock_episodes WHERE product_id=:id"),
                {"id": product},
            )
            == 1
        )
    await adjust_stock(-2, balance_version=3, source_id=204)
    assert await process_low_stock_alert_batch() == 2
    assert await process_low_stock_alert_batch() == 0
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM low_stock_episodes WHERE product_id=:id"),
                {"id": product},
            )
            == 2
        )
        assert (
            await db.scalar(text("SELECT count(*) FROM notifications WHERE type='low_stock'")) == 2
        )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM low_stock_alert_deliveries WHERE status='suppressed'")
            )
            == 2
        )

    # Revalidate all recipient boundaries immediately before provider delivery.
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE portal_users SET status='suspended' WHERE id=:id"), {"id": actor}
        )
    sender.reset_mock()
    assert not await send_selected_admin_alert(
        queued.entity_id, queued.recipient, {}, "stable-low-stock-key", sender
    )
    sender.assert_not_called()
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE portal_users SET status='active' WHERE id=:id"), {"id": actor}
        )
        await db.execute(
            text("UPDATE auth_users SET email='changed@example.test' WHERE id='integration-admin'")
        )
    assert not await send_selected_admin_alert(
        queued.entity_id, queued.recipient, {}, "stable-low-stock-key", sender
    )
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE auth_users SET email='admin@example.com' WHERE id='integration-admin'")
        )
    async with engine.begin() as db:
        original_role = await db.scalar(
            text("SELECT access_role_id FROM portal_users WHERE id=:id"), {"id": actor}
        )
        catalog_role = await db.scalar(
            text(
                "INSERT INTO access_roles(key,name,normalized_name,base_role) VALUES ('email_catalog_test','email_catalog_test','email_catalog_test','catalog_staff') RETURNING id"
            )
        )
        await db.execute(
            text(
                "INSERT INTO access_role_permissions(access_role_id,permission_code) VALUES (:id,'inventory.read')"
            ),
            {"id": catalog_role},
        )
        await db.execute(
            text("UPDATE portal_users SET role='catalog_staff',access_role_id=:role WHERE id=:id"),
            {"role": catalog_role, "id": actor},
        )
    assert not await send_selected_admin_alert(
        queued.entity_id, queued.recipient, {}, "stable-low-stock-key", sender
    )
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE portal_users SET role='admin',access_role_id=:role WHERE id=:id"),
            {"role": original_role, "id": actor},
        )
    await assign_role([], base="admin")
    assert not await send_selected_admin_alert(
        queued.entity_id, queued.recipient, {}, "stable-low-stock-key", sender
    )
    await assign_role(["inventory.read"], base="admin")
    async with engine.begin() as db:
        await db.execute(
            text("DELETE FROM staff_low_stock_alert_recipients WHERE recipient_id=:id"),
            {"id": actor},
        )
    assert not await send_selected_admin_alert(
        queued.entity_id, queued.recipient, {}, "stable-low-stock-key", sender
    )
    sender.assert_not_called()

    from app.modules.notifications import outbox

    monkeypatch.setattr(outbox, "_send_mail_with_delivery_key", sender)
    claims = await outbox._claim_pending_entries(max_items=50)
    alert = next(entry for entry in claims if entry.template == "staff-low-stock")
    assert not await outbox._deliver_claimed_row(alert)
    sender.assert_not_called()
    async with engine.connect() as db:
        row = (
            await db.execute(
                text("SELECT status,retry_count,last_error FROM email_outbox WHERE id=:id"),
                {"id": alert.id},
            )
        ).one()
        assert tuple(row) == ("failed", 0, "LOW_STOCK_RECIPIENT_INELIGIBLE")
