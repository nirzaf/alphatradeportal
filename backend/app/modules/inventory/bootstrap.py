"""Exact, resumable legacy observations; no physical placement or history repair."""

import hashlib
import json
from uuid import NAMESPACE_URL, UUID, uuid5

from app.modules.catalog.public import Product
from app.modules.inventory.ledger_models import InventoryBalance, InventoryCommand
from app.modules.inventory.ledger_schemas import (
    AllocationChange,
    BalanceDelta,
    InventoryResult,
    InventorySource,
)
from app.modules.inventory.ledger_service import (
    _lock_locations,
    _orders,
    inventory_error,
    lock_inventory_operation,
    post_inventory_command,
)
from app.modules.inventory.location_models import InventoryLocation
from app.platform.auth.policy import policy_lock
from pydantic import BaseModel, ConfigDict
from sqlalchemy import BigInteger, Integer, String, column, select, table
from sqlalchemy.ext.asyncio import AsyncSession

_opening_lines = table(
    "order_items",
    column("id", BigInteger),
    column("order_id", BigInteger),
    column("product_id", BigInteger),
    column("quantity", Integer),
    column("price_unit", String),
    column("pieces_per_unit", Integer),
    column("custom_unit_label", String),
)
OPEN_STATES = {"submitted", "approved", "processing"}
BATCH_SIZE = 100


class OpeningLine(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: int
    order_id: int
    quantity: int
    order_status: str
    price_unit: str | None
    pieces_per_unit: int | None
    custom_unit_label: str | None


class OpeningProduct(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    product_id: int
    stock: int
    reserved_stock: int
    non_sellable_stock: int
    inventory_unit_version: int
    price_unit: str
    pieces_per_unit: int
    custom_unit_label: str | None
    initialized: bool
    lines: tuple[OpeningLine, ...]
    exceptions: tuple[str, ...]

    @property
    def operation_id(self) -> UUID:
        return uuid5(
            NAMESPACE_URL,
            f"alphatrade:inventory-opening:{self.product_id}:{self.inventory_unit_version}",
        )

    @property
    def request_hash(self) -> str:
        return hashlib.sha256(
            json.dumps(self.model_dump(), sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest()


async def read_opening_products(
    db: AsyncSession, *, after_id: int = 0, limit: int = BATCH_SIZE, product_id: int | None = None
) -> list[OpeningProduct]:
    """Bounded keyset read. No locks, seed, repair, audit or initialized changes."""
    if type(limit) is not int or not 1 <= limit <= BATCH_SIZE:
        inventory_error("INPUT_INVALID", 422)
    query = select(Product).where(Product.id > after_id).order_by(Product.id).limit(limit)
    if product_id is not None:
        query = query.where(Product.id == product_id)
    products = list((await db.scalars(query.execution_options(populate_existing=True))).all())
    ids = [product.id for product in products]
    rows = (
        (
            await db.execute(
                select(_opening_lines, _orders.c.status.label("order_status"))
                .join(_orders, _orders.c.id == _opening_lines.c.order_id)
                .where(
                    _opening_lines.c.product_id.in_(ids),
                    _orders.c.inventory_reservation_active.is_(True),
                )
                .order_by(
                    _opening_lines.c.product_id, _opening_lines.c.order_id, _opening_lines.c.id
                )
            )
        )
        .mappings()
        .all()
    )
    existing = set(
        (
            await db.scalars(
                select(InventoryBalance.product_id)
                .where(InventoryBalance.product_id.in_(ids))
                .distinct()
            )
        ).all()
    )
    result = []
    for product in products:
        lines = tuple(
            OpeningLine(**{key: row[key] for key in OpeningLine.model_fields})
            for row in rows
            if row["product_id"] == product.id
        )
        exceptions = []
        if not product.inventory_initialized:
            if (
                product.stock < product.reserved_stock
                or product.reserved_stock != sum(line.quantity for line in lines)
                or product.non_sellable_stock != 0
                or product.id in existing
                or any(line.order_status not in OPEN_STATES or line.quantity <= 0 for line in lines)
            ):
                exceptions.append("INVENTORY_BASELINE_MISMATCH")
            unit = (product.price_unit, product.pieces_per_unit, product.custom_unit_label)
            if (
                product.pieces_per_unit <= 0
                or product.inventory_unit_version <= 0
                or any(
                    line.price_unit is None
                    or line.pieces_per_unit is None
                    or (line.price_unit, line.pieces_per_unit, line.custom_unit_label) != unit
                    for line in lines
                )
            ):
                exceptions.append("INVENTORY_UNIT_BASIS_UNKNOWN")
        result.append(
            OpeningProduct(
                product_id=product.id,
                stock=product.stock,
                reserved_stock=product.reserved_stock,
                non_sellable_stock=product.non_sellable_stock,
                inventory_unit_version=product.inventory_unit_version,
                price_unit=product.price_unit,
                pieces_per_unit=product.pieces_per_unit,
                custom_unit_label=product.custom_unit_label,
                initialized=product.inventory_initialized,
                lines=lines,
                exceptions=tuple(exceptions),
            )
        )
    return result


async def initialize_product_inventory(
    db: AsyncSession, expected: OpeningProduct
) -> InventoryResult:
    """One product, one caller transaction, under a separately verified writer drain.

    This internal system observation is not a staff HTTP stock operation. The CLI
    commits each product before taking the next product's earlier-order locks.
    """
    if not isinstance(expected, OpeningProduct) or expected.initialized or expected.exceptions:
        inventory_error("INVENTORY_BASELINE_MISMATCH")
    if db.info.get("request_identity") or db.info.get("support_identity"):
        inventory_error("INSUFFICIENT_PERMISSION", 403)
    await policy_lock(db)
    await lock_inventory_operation(db, expected.operation_id)
    where = await db.scalar(
        select(InventoryLocation.id).where(
            InventoryLocation.kind == "bin", InventoryLocation.is_system_unallocated.is_(True)
        )
    )
    if where is None:
        inventory_error("LOCATION_INVALID", 422)
    # Always reproduce the reviewed intent, including after the original lines
    # were legitimately removed. The primitive's immutable replay checks it.
    changes = [
        AllocationChange(
            order_item_id=line.id,
            product_id=expected.product_id,
            location_id=where,
            quantity_delta=line.quantity,
            inventory_unit_version=expected.inventory_unit_version,
        )
        for line in expected.lines
    ]
    deltas = (
        [
            BalanceDelta(
                product_id=expected.product_id,
                location_id=where,
                on_hand=expected.stock,
                reserved=expected.reserved_stock,
            )
        ]
        if expected.stock or expected.reserved_stock
        else []
    )
    prior = await db.scalar(
        select(InventoryCommand.id).where(InventoryCommand.operation_id == expected.operation_id)
    )
    if prior is None:
        order_ids = sorted({line.order_id for line in expected.lines})
        if order_ids:
            locked = (
                await db.scalars(
                    select(_orders.c.id)
                    .where(_orders.c.id.in_(order_ids))
                    .order_by(_orders.c.id)
                    .with_for_update()
                )
            ).all()
            if len(locked) != len(order_ids):
                inventory_error("INVENTORY_BASELINE_MISMATCH")
        await _lock_locations(db, [where])
        if (
            await db.scalar(
                select(Product.id).where(Product.id == expected.product_id).with_for_update()
            )
            is None
        ):
            inventory_error("INVENTORY_BASELINE_MISMATCH")
        actual = await read_opening_products(db, product_id=expected.product_id, limit=1)
        if not actual or actual[0] != expected:
            inventory_error("INVENTORY_BASELINE_MISMATCH")
    return await post_inventory_command(
        db,
        operation_id=expected.operation_id,
        actor_id=None,
        kind="opening",
        request_hash=expected.request_hash,
        source=InventorySource(
            type="opening", id=expected.product_id, version=expected.inventory_unit_version
        ),
        reason_code="legacy_unclassified",
        reason=None,
        deltas=deltas,
        allocation_changes=changes,
        order_id=None,
        request_id=None,
    )
