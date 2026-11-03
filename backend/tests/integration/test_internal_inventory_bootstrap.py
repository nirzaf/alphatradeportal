"""T011: exact virtual baselines, read-only planning and resumable isolated apply."""

import asyncio
import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
from app.modules.inventory.bootstrap import initialize_product_inventory, read_opening_products
from app.modules.inventory.ledger_schemas import AllocationChange, BalanceDelta, InventorySource
from app.modules.inventory.ledger_service import post_inventory_command
from app.platform.database.database import async_session, engine
from fastapi import HTTPException
from sqlalchemy import text

from .test_internal_inventory_ledger import new_product, order_line, stock_snapshot, virtual_bin

pytestmark = pytest.mark.integration


@pytest.fixture(autouse=True)
async def virtual_locations(ledger_virtual_locations):
    return ledger_virtual_locations


def script():
    path = Path(__file__).parents[3] / "scripts/initialize_inventory_ledger.py"
    spec = importlib.util.spec_from_file_location("initialize_inventory_cli", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def baseline(*, reserved=6, unknown=False):
    async with engine.begin() as db:
        product = await new_product(db, stock=20)
        await db.execute(
            text(
                "UPDATE products SET reserved_stock=:reserved,price_unit='12pc',pieces_per_unit=12 WHERE id=:id"
            ),
            {"reserved": reserved, "id": product},
        )
        orders = []
        lines = []
        for quantity in (2, 4):
            order, line = await order_line(db, product)
            await db.execute(
                text(
                    "UPDATE order_items SET quantity=:quantity,price_unit=:unit,pieces_per_unit=:pieces WHERE id=:id"
                ),
                {
                    "quantity": quantity,
                    "unit": None if unknown else "12pc",
                    "pieces": None if unknown else 12,
                    "id": line,
                },
            )
            orders.append(order)
            lines.append(line)
    async with async_session() as db:
        planned = (await read_opening_products(db, product_id=product))[0]
    return product, orders, lines, planned


async def test_bootstrap_preserves_totals_and_allocates_owned_reservations():
    product, _, lines, planned = await baseline()
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
        # An order that never owned a reservation must stay outside this baseline,
        # even if its historical selling-unit snapshot is unknown.
        await order_line(db, product, active=False)
    async with async_session() as db, db.begin():
        result = await initialize_product_inventory(db, planned)
        assert result.products[0].stock == 20 and result.products[0].reserved_stock == 6
        assert result.balances[0].on_hand == 20 and result.balances[0].reserved == 6
    async with engine.connect() as db:
        assert (
            await db.execute(
                text(
                    "SELECT stock,reserved_stock,non_sellable_stock,inventory_initialized FROM products WHERE id=:id"
                ),
                {"id": product},
            )
        ).one() == (20, 6, 0, True)
        assert (
            await db.execute(
                text(
                    "SELECT order_item_id,quantity,picked_quantity FROM reservation_allocations ORDER BY order_item_id"
                )
            )
        ).all() == [(lines[0], 2, 0), (lines[1], 4, 0)]
        assert (
            await db.execute(text("SELECT kind,source_type,reason_code FROM inventory_commands"))
        ).one() == ("opening", "opening", "legacy_unclassified")
        assert (
            await db.execute(
                text(
                    "SELECT delta_on_hand,delta_reserved,price_unit,pieces_per_unit FROM stock_movements"
                )
            )
        ).one() == (20, 6, "12pc", 12)


async def test_bootstrap_mismatch_writes_nothing():
    _, _, _, planned = await baseline(reserved=5)
    assert planned.exceptions == ("INVENTORY_BASELINE_MISMATCH",)
    before = await stock_snapshot()
    async with async_session() as db, db.begin():
        with pytest.raises(HTTPException, match="INVENTORY_BASELINE_MISMATCH"):
            await initialize_product_inventory(db, planned)
    assert await stock_snapshot() == before


async def test_bootstrap_resume_and_replay_do_not_double_open():
    _, _, _, planned = await baseline()
    async with async_session() as db, db.begin():
        original = await initialize_product_inventory(db, planned)
    before = await stock_snapshot()
    async with async_session() as db, db.begin():
        replay = await initialize_product_inventory(db, planned)
    assert replay.replayed
    assert original.model_dump(exclude={"replayed"}) == replay.model_dump(exclude={"replayed"})
    assert await stock_snapshot() == before


async def test_bootstrap_never_assigns_real_bins_or_infers_legacy_damage():
    product, _, _, planned = await baseline()
    async with async_session() as db, db.begin():
        await initialize_product_inventory(db, planned)
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM inventory_locations WHERE NOT is_system_unallocated")
            )
            == 0
        )
        assert (
            await db.execute(
                text(
                    "SELECT location_id,non_sellable,picked FROM inventory_balances WHERE product_id=:id"
                ),
                {"id": product},
            )
        ).one() == (await virtual_bin(db), 0, 0)
        assert (
            await db.scalar(text("SELECT bool_and(inventory_reservation_active) FROM orders"))
            is True
        )


async def test_unknown_active_line_units_are_reported_without_repair():
    _, _, _, planned = await baseline(unknown=True)
    assert planned.exceptions == ("INVENTORY_UNIT_BASIS_UNKNOWN",)
    before = await stock_snapshot()
    async with async_session() as db, db.begin():
        with pytest.raises(HTTPException, match="INVENTORY_BASELINE_MISMATCH"):
            await initialize_product_inventory(db, planned)
    assert await stock_snapshot() == before
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT count(*) FROM order_items WHERE price_unit IS NULL")) == 2
        )


@pytest.mark.parametrize("drift", ["counter", "unit", "line", "owner"])
async def test_apply_rechecks_counter_unit_and_owner_line_drift(drift):
    product, orders, lines, planned = await baseline()
    async with engine.begin() as db:
        if drift == "counter":
            await db.execute(text("UPDATE products SET stock=21 WHERE id=:id"), {"id": product})
        elif drift == "unit":
            await db.execute(
                text(
                    "UPDATE products SET price_unit='24pc',pieces_per_unit=24,inventory_unit_version=2 WHERE id=:id"
                ),
                {"id": product},
            )
        elif drift == "owner":
            await db.execute(
                text("UPDATE orders SET inventory_reservation_active=false WHERE id=:id"),
                {"id": orders[0]},
            )
        else:
            # Same total, different per-line ownership must not be substituted.
            await db.execute(
                text("UPDATE order_items SET quantity=3 WHERE id IN (:first,:second)"),
                {"first": lines[0], "second": lines[1]},
            )
    before = await stock_snapshot()
    async with async_session() as db, db.begin():
        with pytest.raises(HTTPException, match="INVENTORY_BASELINE_MISMATCH"):
            await initialize_product_inventory(db, planned)
    assert await stock_snapshot() == before
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT inventory_initialized FROM products WHERE id=:id"), {"id": product}
            )
            is False
        )


async def test_cli_plan_is_read_only_and_apply_requires_reviewed_hash_and_drain():
    _, _, _, _ = await baseline()
    cli = script()
    before = await stock_snapshot()
    document = await cli.plan()
    assert document["mode"] == "read_only"
    assert document["summary"]["product_count"] == 2
    assert document["summary"]["reserved_stock"] == 6
    assert document["summary"]["active_order_reservation_sum"] == 6
    assert await stock_snapshot() == before
    with pytest.raises(ValueError, match="WRITER_DRAIN_REQUIRED"):
        await cli.apply(document, expected_plan_hash=document["plan_hash"], writer_drained=False)
    with pytest.raises(ValueError, match="PLAN_HASH_MISMATCH"):
        await cli.apply(document, expected_plan_hash="a" * 64, writer_drained=True)
    assert await stock_snapshot() == before
    result = await cli.apply(
        document, expected_plan_hash=document["plan_hash"], writer_drained=True
    )
    assert result["recorded"] == 2 and result["activation"] == "not_performed"
    replay = await cli.apply(
        document, expected_plan_hash=document["plan_hash"], writer_drained=True
    )
    assert replay["recorded"] == 0 and replay["replayed"] == 2


async def test_reconciliation_requires_complete_original_openings_and_is_read_only(tmp_path):
    await baseline()
    cli = script()
    document = await cli.plan()
    before = await stock_snapshot()
    with pytest.raises(ValueError, match="INVENTORY_RECONCILIATION_MISMATCH"):
        await cli.reconcile(document, expected_plan_hash=document["plan_hash"])
    assert await stock_snapshot() == before

    await cli.apply(document, expected_plan_hash=document["plan_hash"], writer_drained=True)
    opened = await stock_snapshot()
    result = await cli.reconcile(document, expected_plan_hash=document["plan_hash"])
    assert result == {
        "status": "reconciled",
        "plan_hash": document["plan_hash"],
        "products": 2,
        "writer_fence": "not_checked",
    }
    assert await stock_snapshot() == opened
    plan_path = tmp_path / "reviewed-plan.json"
    plan_path.write_text(json.dumps(document))
    process = await asyncio.to_thread(
        subprocess.run,
        [
            sys.executable,
            str(Path(cli.__file__)),
            "--reconcile",
            "--plan-file",
            str(plan_path),
            "--expected-plan-hash",
            document["plan_hash"],
        ],
        cwd=Path(cli.__file__).parent.parent,
        env=os.environ.copy(),
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert process.returncode == 0
    assert json.loads(process.stdout) == result
    assert await stock_snapshot() == opened

    changed = dict(document)
    changed["products"] = [dict(row) for row in document["products"]]
    changed["products"][0]["stock"] += 1
    rebound = cli.OpeningPlan.model_validate(
        {
            key: value
            for key, value in changed.items()
            if key not in {"plan_hash", "summary", "generated_at", "mode"}
        }
    )
    changed["plan_hash"] = rebound.plan_hash
    with pytest.raises(ValueError, match="INVENTORY_RECONCILIATION_MISMATCH"):
        await cli.reconcile(changed, expected_plan_hash=changed["plan_hash"])
    assert await stock_snapshot() == opened


async def test_reconciliation_rejects_partial_opening_then_accepts_resume():
    await baseline()
    cli = script()
    document = await cli.plan()
    expected = cli.OpeningProduct.model_validate(document["products"][0])
    async with async_session() as db, db.begin():
        await initialize_product_inventory(db, expected)
    partial = await stock_snapshot()
    with pytest.raises(ValueError, match="INVENTORY_RECONCILIATION_MISMATCH"):
        await cli.reconcile(document, expected_plan_hash=document["plan_hash"])
    assert await stock_snapshot() == partial
    result = await cli.apply(
        document, expected_plan_hash=document["plan_hash"], writer_drained=True
    )
    assert result["recorded"] == 1
    assert result["replayed"] == 1
    assert (await cli.reconcile(document, expected_plan_hash=document["plan_hash"]))[
        "status"
    ] == "reconciled"


async def test_resume_rejects_conflicting_completed_product_before_opening_earlier_products():
    await baseline()
    cli = script()
    original = await cli.plan()
    later = cli.OpeningProduct.model_validate(original["products"][1])
    async with async_session() as db, db.begin():
        await initialize_product_inventory(db, later)
    before = await stock_snapshot()
    conflicting = dict(original)
    conflicting["products"] = [dict(row) for row in original["products"]]
    conflicting["products"][1]["stock"] += 1
    rebound = cli.OpeningPlan.model_validate(
        {
            key: value
            for key, value in conflicting.items()
            if key not in {"plan_hash", "summary", "generated_at", "mode"}
        }
    )
    conflicting["plan_hash"] = rebound.plan_hash
    with pytest.raises(ValueError, match="INVENTORY_BASELINE_MISMATCH"):
        await cli.apply(
            conflicting, expected_plan_hash=conflicting["plan_hash"], writer_drained=True
        )
    assert await stock_snapshot() == before
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT inventory_initialized FROM products WHERE id=:id"),
                {"id": original["products"][0]["product_id"]},
            )
            is False
        )


async def test_cli_preflight_mismatch_does_not_partially_initialize_an_earlier_product():
    product, _, _, _ = await baseline()
    cli = script()
    document = await cli.plan()
    async with engine.begin() as db:
        await db.execute(text("UPDATE products SET stock=21 WHERE id=:id"), {"id": product})
    before = await stock_snapshot()
    with pytest.raises(ValueError, match="INVENTORY_BASELINE_MISMATCH"):
        await cli.apply(document, expected_plan_hash=document["plan_hash"], writer_drained=True)
    assert await stock_snapshot() == before


async def test_opening_replay_survives_later_legitimate_order_line_removal():
    from uuid import uuid4

    product, orders, lines, planned = await baseline()
    async with async_session() as db, db.begin():
        original = await initialize_product_inventory(db, planned)
    async with async_session() as db, db.begin():
        await db.execute(
            text("UPDATE orders SET inventory_effect_version=1 WHERE id=:id"), {"id": orders[0]}
        )
        where = await virtual_bin(db)
        await post_inventory_command(
            db,
            operation_id=uuid4(),
            actor_id=None,
            kind="release",
            request_hash="a" * 64,
            source=InventorySource(type="order_effect", id=orders[0], version=1),
            reason_code=None,
            reason=None,
            deltas=[BalanceDelta(product_id=product, location_id=where, reserved=-2)],
            allocation_changes=[
                AllocationChange(
                    order_item_id=lines[0],
                    product_id=product,
                    location_id=where,
                    quantity_delta=-2,
                    inventory_unit_version=1,
                )
            ],
            order_id=orders[0],
            request_id=None,
        )
        await db.execute(text("DELETE FROM order_items WHERE id=:id"), {"id": lines[0]})
    before = await stock_snapshot()
    async with async_session() as db, db.begin():
        replay = await initialize_product_inventory(db, planned)
    assert replay.replayed and replay.id == original.id and replay.products[0].reserved_stock == 6
    assert await stock_snapshot() == before


async def test_opt_in_disposable_ledger_fixture(initialized_inventory_ledger):
    assert len(initialized_inventory_ledger) == 1
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT bool_and(inventory_initialized) FROM products")) is True


async def test_bootstrap_parallel_apply_has_one_opening_fact_set():
    _, _, _, planned = await baseline()

    async def open_one():
        async with async_session() as db, db.begin():
            return await initialize_product_inventory(db, planned)

    results = await asyncio.wait_for(asyncio.gather(open_one(), open_one()), timeout=8)
    assert results[0].id == results[1].id
    assert sorted(result.replayed for result in results) == [False, True]
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM stock_movements")) == 1
        assert await db.scalar(text("SELECT count(*) FROM reservation_allocations")) == 2


async def test_terminal_order_cannot_keep_a_valid_opening_reservation():
    _, orders, _, _ = await baseline()
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE orders SET status='delivered' WHERE id=:id"), {"id": orders[0]}
        )
    document = await script().plan()
    assert document["summary"]["exceptions"][0]["codes"] == ["INVENTORY_BASELINE_MISMATCH"]
    before = await stock_snapshot()
    with pytest.raises(ValueError, match="INVENTORY_BASELINE_MISMATCH"):
        await script().apply(
            document, expected_plan_hash=document["plan_hash"], writer_drained=True
        )
    assert await stock_snapshot() == before


async def test_cli_default_process_is_read_only():
    await baseline()
    before = await stock_snapshot()
    path = Path(__file__).parents[3] / "scripts/initialize_inventory_ledger.py"
    result = await asyncio.to_thread(
        subprocess.run,
        [sys.executable, str(path)],
        cwd=path.parent.parent,
        env=os.environ.copy(),
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert result.returncode == 0
    document = json.loads(result.stdout)
    assert document["mode"] == "read_only" and document["summary"]["reserved_stock"] == 6
    assert "password" not in document and "connection_string" not in document
    assert await stock_snapshot() == before


async def test_plan_keyset_covers_more_than_one_hundred_products_without_writes():
    async with engine.begin() as db:
        await db.execute(
            text("""INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active)
            SELECT 'BATCH-'||n,'Synthetic','GENERAL HOUSEHOLDS','Test','each',1,0,0,1,1,1,true FROM generate_series(1,101) n""")
        )
    before = await stock_snapshot()
    document = await script().plan()
    assert document["summary"]["product_count"] == 102
    assert len({row["product_id"] for row in document["products"]}) == 102
    assert await stock_snapshot() == before


async def test_same_name_revision_and_rows_on_another_cluster_cannot_apply_reviewed_plan(
    monkeypatch,
):
    await baseline()
    cli = script()
    reviewed = await cli.plan()
    assert reviewed["format_version"] == 2 and reviewed["system_identifier"].isdigit()
    original = cli._identity

    async def another_cluster(db):
        identity = await original(db)
        # Every database/schema/product/line fact remains unchanged; only the
        # read-only server identity represents the other target cluster.
        return {**identity, "system_identifier": str(int(identity["system_identifier"]) + 1)}

    monkeypatch.setattr(cli, "_identity", another_cluster)
    before = await stock_snapshot()
    with pytest.raises(ValueError, match="PLAN_DATABASE_MISMATCH"):
        await cli.apply(reviewed, expected_plan_hash=reviewed["plan_hash"], writer_drained=True)
    assert await stock_snapshot() == before


async def test_unavailable_cluster_identity_fails_closed_without_credentials_in_error():
    from sqlalchemy.exc import ProgrammingError

    cli = script()

    class Denied:
        async def scalar(self, statement):
            assert "pg_catalog.pg_control_system" in str(statement)
            raise ProgrammingError("identity read", {}, Exception("synthetic permission denied"))

    with pytest.raises(ValueError, match="OPENING_TARGET_IDENTITY_UNAVAILABLE"):
        await cli._identity(Denied())
