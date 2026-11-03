#!/usr/bin/env python3
"""Read-only opening plan; explicit reviewed apply under verified writer drain."""

import argparse
import asyncio
import hashlib
import importlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError

from app.modules.inventory.bootstrap import (
    BATCH_SIZE,
    OpeningProduct,
    initialize_product_inventory,
    read_opening_products,
)
from app.modules.inventory.ledger_models import (
    InventoryBalance,
    InventoryCommand,
    ReservationAllocation,
)
from app.modules.inventory.ledger_schemas import (
    AllocationChange,
    BalanceDelta,
    InventorySource,
)
from app.modules.inventory.ledger_service import _combine, _intent_hash
from app.modules.inventory.location_models import InventoryLocation
from app.platform.database.database import async_session, engine


class OpeningPlan(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    format_version: int = 2
    database: str
    schema_revision: str
    system_identifier: str = Field(pattern=r"^[1-9][0-9]{0,19}$")
    products: tuple[OpeningProduct, ...]

    @property
    def plan_hash(self) -> str:
        return hashlib.sha256(
            json.dumps(
                self.model_dump(), sort_keys=True, separators=(",", ":")
            ).encode()
        ).hexdigest()


async def _identity(db):
    try:
        cluster = await db.scalar(
            text("SELECT system_identifier::text FROM pg_catalog.pg_control_system()")
        )
    except SQLAlchemyError as exc:
        raise ValueError("OPENING_TARGET_IDENTITY_UNAVAILABLE") from exc
    if (
        not isinstance(cluster, str)
        or not cluster.isascii()
        or not cluster.isdigit()
        or int(cluster) <= 0
    ):
        raise ValueError("OPENING_TARGET_IDENTITY_UNAVAILABLE")
    return {
        "system_identifier": cluster,
        "database": await db.scalar(text("SELECT current_database()")),
        "schema_revision": await db.scalar(
            text("SELECT version_num FROM alembic_version")
        ),
    }


async def plan() -> dict:
    # The database enforces read-only, consistent snapshot behavior across batches.
    async with async_session() as db, db.begin():
        await db.execute(
            text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        )
        identity = await _identity(db)
        products = []
        after_id = 0
        while rows := await read_opening_products(db, after_id=after_id):
            products.extend(rows)
            after_id = rows[-1].product_id
        result = OpeningPlan(**identity, products=tuple(products))
        return {
            **result.model_dump(mode="json"),
            "plan_hash": result.plan_hash,
            "summary": {
                "product_count": len(products),
                "stock": sum(row.stock for row in products),
                "reserved_stock": sum(row.reserved_stock for row in products),
                "active_order_reservation_sum": sum(
                    line.quantity for row in products for line in row.lines
                ),
                "initialized_count": sum(row.initialized for row in products),
                "exceptions": [
                    {"product_id": str(row.product_id), "codes": list(row.exceptions)}
                    for row in products
                    if row.exceptions
                ],
            },
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "mode": "read_only",
        }


def validate_approved_plan(document: dict, *, expected_plan_hash: str) -> OpeningPlan:
    """Validate the immutable reviewed plan before any operational phase."""
    approved = OpeningPlan.model_validate(
        {
            key: value
            for key, value in document.items()
            if key not in {"plan_hash", "summary", "generated_at", "mode"}
        }
    )
    if (
        approved.format_version != 2
        or approved.plan_hash != expected_plan_hash
        or document.get("plan_hash") != expected_plan_hash
    ):
        raise ValueError("PLAN_HASH_MISMATCH")
    if any(row.exceptions for row in approved.products):
        raise ValueError("INVENTORY_BASELINE_MISMATCH")
    ids = [row.product_id for row in approved.products]
    if ids != sorted(set(ids)):
        raise ValueError("INPUT_INVALID")
    return approved


async def reconcile(
    document: dict, *, expected_plan_hash: str, allow_partial: bool = False
) -> dict:
    """Read-only comparison with the original plan; this does not prove a fence."""
    approved = validate_approved_plan(document, expected_plan_hash=expected_plan_hash)
    async with async_session() as db, db.begin():
        await db.execute(
            text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        )
        if await _identity(db) != {
            "database": approved.database,
            "schema_revision": approved.schema_revision,
            "system_identifier": approved.system_identifier,
        }:
            raise ValueError("PLAN_DATABASE_MISMATCH")
        virtual = await db.scalar(
            select(InventoryLocation.id).where(
                InventoryLocation.kind == "bin",
                InventoryLocation.is_system_unallocated.is_(True),
            )
        )
        if virtual is None:
            raise ValueError("INVENTORY_RECONCILIATION_MISMATCH")
        actual = []
        after_id = 0
        while rows := await read_opening_products(db, after_id=after_id):
            actual.extend(rows)
            after_id = rows[-1].product_id
        if len(actual) != len(approved.products):
            raise ValueError("INVENTORY_RECONCILIATION_MISMATCH")
        pending = 0
        for expected, observed in zip(approved.products, actual):
            if not observed.initialized:
                if not allow_partial or expected.initialized or observed != expected:
                    raise ValueError("INVENTORY_RECONCILIATION_MISMATCH")
                pending += 1
                continue
            if observed != expected.model_copy(update={"initialized": True}):
                raise ValueError("INVENTORY_RECONCILIATION_MISMATCH")
            balances = list(
                (
                    await db.scalars(
                        select(InventoryBalance).where(
                            InventoryBalance.product_id == expected.product_id
                        )
                    )
                ).all()
            )
            allocations = list(
                (
                    await db.scalars(
                        select(ReservationAllocation).where(
                            ReservationAllocation.product_id == expected.product_id
                        )
                    )
                ).all()
            )
            if (
                sum(row.on_hand for row in balances) != expected.stock
                or sum(row.reserved for row in balances) != expected.reserved_stock
                or sum(row.non_sellable for row in balances)
                != expected.non_sellable_stock
                or sum(row.quantity for row in allocations) != expected.reserved_stock
                or sum(row.picked for row in balances)
                != sum(row.picked_quantity for row in allocations)
            ):
                raise ValueError("INVENTORY_RECONCILIATION_MISMATCH")
            expected_lines = {line.id: line.quantity for line in expected.lines}
            observed_lines: dict[int, int] = {}
            for allocation in allocations:
                if allocation.inventory_unit_version != expected.inventory_unit_version:
                    raise ValueError("INVENTORY_RECONCILIATION_MISMATCH")
                observed_lines[allocation.order_item_id] = (
                    observed_lines.get(allocation.order_item_id, 0)
                    + allocation.quantity
                )
            if observed_lines != expected_lines:
                raise ValueError("INVENTORY_RECONCILIATION_MISMATCH")
            for balance in balances:
                scoped = [
                    row for row in allocations if row.location_id == balance.location_id
                ]
                if balance.reserved != sum(
                    row.quantity for row in scoped
                ) or balance.picked != sum(row.picked_quantity for row in scoped):
                    raise ValueError("INVENTORY_RECONCILIATION_MISMATCH")
            if expected.initialized:
                continue
            if any(row.location_id != virtual or row.picked for row in balances) or any(
                row.location_id != virtual or row.picked_quantity for row in allocations
            ):
                raise ValueError("INVENTORY_RECONCILIATION_MISMATCH")
            source = InventorySource(
                type="opening",
                id=expected.product_id,
                version=expected.inventory_unit_version,
            )
            deltas = (
                [
                    BalanceDelta(
                        product_id=expected.product_id,
                        location_id=virtual,
                        on_hand=expected.stock,
                        reserved=expected.reserved_stock,
                    )
                ]
                if expected.stock or expected.reserved_stock
                else []
            )
            changes = [
                AllocationChange(
                    order_item_id=line.id,
                    product_id=expected.product_id,
                    location_id=virtual,
                    quantity_delta=line.quantity,
                    inventory_unit_version=expected.inventory_unit_version,
                )
                for line in expected.lines
            ]
            combined, changed = _combine(deltas, changes)
            intent = _intent_hash(
                expected.request_hash,
                "opening",
                source,
                "legacy_unclassified",
                None,
                None,
                combined,
                changed,
                None,
            )
            command = await db.scalar(
                select(InventoryCommand).where(
                    InventoryCommand.operation_id == expected.operation_id
                )
            )
            if (
                command is None
                or command.kind != "opening"
                or command.actor_id is not None
                or not command.completed
                or command.result_json is None
                or command.request_hash != intent
                or command.source_type != "opening"
                or command.source_id != expected.product_id
                or command.source_version != expected.inventory_unit_version
            ):
                raise ValueError("INVENTORY_RECONCILIATION_MISMATCH")
    report = {
        "status": "partial" if pending else "reconciled",
        "plan_hash": approved.plan_hash,
        "products": len(approved.products),
        "writer_fence": "not_checked",
    }
    if pending:
        report["pending"] = pending
    return report


async def apply(
    document: dict, *, expected_plan_hash: str, writer_drained: bool
) -> dict:
    if not writer_drained:
        raise ValueError("WRITER_DRAIN_REQUIRED")
    approved = validate_approved_plan(document, expected_plan_hash=expected_plan_hash)
    # Check both unopened products and previously committed receipts before the
    # first new write. This detects a conflicting partial attempt without first
    # committing an earlier, otherwise valid product.
    try:
        await reconcile(
            document, expected_plan_hash=expected_plan_hash, allow_partial=True
        )
    except ValueError as exc:
        if str(exc) == "INVENTORY_RECONCILIATION_MISMATCH":
            raise ValueError("INVENTORY_BASELINE_MISMATCH") from exc
        raise
    recorded = replayed = skipped = 0
    for offset in range(0, len(approved.products), BATCH_SIZE):
        for expected in approved.products[offset : offset + BATCH_SIZE]:
            if expected.initialized:
                skipped += 1
                continue
            # Do not retain a product lock while taking another product's earlier
            # order lock. Each durable product is independently resumable.
            async with async_session() as db, db.begin():
                result = await initialize_product_inventory(db, expected)
                replayed += int(result.replayed)
                recorded += int(not result.replayed)
    return {
        "status": "success",
        "mode": "applied",
        "recorded": recorded,
        "replayed": replayed,
        "already_initialized": skipped,
        "plan_hash": approved.plan_hash,
        "activation": "not_performed",
    }


async def run(args) -> dict:
    importlib.import_module("app.model_registry")  # CLI model-discovery composition.
    try:
        if args.reconcile:
            if not args.plan_file or not args.expected_plan_hash:
                raise ValueError("REVIEWED_PLAN_REQUIRED")
            document = json.loads(args.plan_file.read_text(encoding="utf-8"))
            return await reconcile(document, expected_plan_hash=args.expected_plan_hash)
        if not args.apply:
            return await plan()
        if (
            not args.plan_file
            or not args.expected_plan_hash
            or not args.writer_drain_confirmed
        ):
            raise ValueError("REVIEWED_PLAN_AND_WRITER_DRAIN_REQUIRED")
        document = json.loads(args.plan_file.read_text(encoding="utf-8"))
        return await apply(
            document, expected_plan_hash=args.expected_plan_hash, writer_drained=True
        )
    finally:
        await engine.dispose()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument(
        "--apply",
        action="store_true",
        help="Explicitly apply a reviewed plan; never enables inventory writers",
    )
    actions.add_argument(
        "--reconcile",
        action="store_true",
        help="Read-only reconciliation against the original plan; does not establish a fence",
    )
    parser.add_argument("--plan-file", type=Path)
    parser.add_argument("--expected-plan-hash")
    parser.add_argument(
        "--writer-drain-confirmed",
        action="store_true",
        help="Operator assertion after external writer fencing; not proof of recovery/release readiness",
    )
    args = parser.parse_args()
    try:
        report = asyncio.run(run(args))
    except Exception as exc:
        # Never stringify a database exception/connection or print a traceback.
        code = (
            exc.detail.get("code", "OPENING_FAILED")
            if isinstance(exc, HTTPException) and isinstance(exc.detail, dict)
            else str(exc)
            if type(exc) is ValueError
            and str(exc)
            in {
                "WRITER_DRAIN_REQUIRED",
                "PLAN_HASH_MISMATCH",
                "INVENTORY_BASELINE_MISMATCH",
                "PLAN_DATABASE_MISMATCH",
                "INPUT_INVALID",
                "OPENING_TARGET_IDENTITY_UNAVAILABLE",
                "REVIEWED_PLAN_AND_WRITER_DRAIN_REQUIRED",
                "REVIEWED_PLAN_REQUIRED",
                "INVENTORY_RECONCILIATION_MISMATCH",
            }
            else "OPENING_FAILED"
        )
        print(json.dumps({"status": "failed", "code": code}))
        return 1
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
