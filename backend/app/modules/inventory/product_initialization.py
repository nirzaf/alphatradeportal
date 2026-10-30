"""New-product initial stock is an explicit virtual opening, never a past receipt."""

import hashlib
import json
from uuid import NAMESPACE_URL, uuid5

from app.modules.catalog.public import Product, lock_pricing_context, refresh_product_writer
from app.modules.inventory.ledger_models import InventoryBalance, ReservationAllocation
from app.modules.inventory.ledger_schemas import BalanceDelta, InventorySource
from app.modules.inventory.ledger_service import (
    _authorize,
    _lock_locations,
    inventory_error,
    lock_inventory_operation,
    post_inventory_command,
)
from app.modules.inventory.location_models import InventoryLocation
from sqlalchemy import or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession


async def _prepare_inventory_products(
    db: AsyncSession, count: int, *, actor_id: int, request_id: str | None, defer_location: bool
) -> list[int]:
    if type(count) is not int or not 1 <= count <= 5000:
        inventory_error("INPUT_INVALID", 422)
    profile = await _authorize(db, actor_id, "opening", InventorySource(type="manual"))
    transaction = db.sync_session.get_transaction()
    if db.info.get("inventory_product_opening_transaction") is not transaction:
        for key in list(db.info):
            if (
                isinstance(key, tuple)
                and key
                and key[0] in {"inventory_product_opening", "inventory_product_opening_location"}
            ):
                db.info.pop(key, None)
        db.info["inventory_product_opening_transaction"] = transaction
    identifiers = list(
        (
            await db.scalars(
                text(
                    "SELECT nextval(pg_get_serial_sequence('products','id')) FROM generate_series(1,:count)"
                ),
                {"count": count},
            )
        ).all()
    )
    if len(identifiers) != count or any(
        type(value) is not int or value <= 0 for value in identifiers
    ):
        inventory_error("INPUT_INVALID", 422)
    for product_id in identifiers:
        operation = uuid5(NAMESPACE_URL, f"alphatrade:new-product-opening:{product_id}")
        await lock_inventory_operation(db, operation)
        db.info[("inventory_product_opening", product_id)] = (
            operation,
            actor_id,
            db.sync_session.get_transaction(),
        )
    # All opening UUIDs precede pricing; its exclusive fence precedes location
    # masters/products. Both canonical and compatibility create/bulk use this path.
    await lock_pricing_context(db)
    await refresh_product_writer(db, profile)
    if not defer_location:
        await lock_inventory_opening_location(db)
    return identifiers


async def lock_inventory_opening_location(db: AsyncSession) -> None:
    where = await db.scalar(
        select(InventoryLocation.id).where(
            InventoryLocation.kind == "bin", InventoryLocation.is_system_unallocated.is_(True)
        )
    )
    if where is None:
        inventory_error("LOCATION_INVALID", 422)
    await _lock_locations(db, [where])
    db.info[("inventory_product_opening_location", db.sync_session.get_transaction())] = where


async def prepare_inventory_products(
    db: AsyncSession, count: int, *, actor_id: int, request_id: str | None
) -> list[int]:
    return await _prepare_inventory_products(
        db, count, actor_id=actor_id, request_id=request_id, defer_location=False
    )


async def prepare_reviewed_inventory_products(
    db: AsyncSession, count: int, *, actor_id: int, request_id: str | None
) -> list[int]:
    return await _prepare_inventory_products(
        db, count, actor_id=actor_id, request_id=request_id, defer_location=True
    )


async def initialize_inventory_product(
    db: AsyncSession, product_id: int, *, actor_id: int, request_id: str | None
) -> None:
    prepared = db.info.get(("inventory_product_opening", product_id))
    transaction = db.sync_session.get_transaction()
    if prepared is None or prepared[1] != actor_id or prepared[2] is not transaction:
        inventory_error("INVENTORY_PRODUCT_PREPARATION_REQUIRED")
    where = db.info.get(("inventory_product_opening_location", transaction))
    product = await db.scalar(select(Product).where(Product.id == product_id))
    if product is None:
        inventory_error("RESOURCE_NOT_FOUND", 404)
    if product.inventory_initialized:
        inventory_error("INVENTORY_ALREADY_INITIALIZED")
    if product.reserved_stock or product.non_sellable_stock or where is None:
        inventory_error("INVENTORY_BASELINE_MISMATCH")
    intent = {
        "product_id": str(product.id),
        "stock": product.stock,
        "price_unit": product.price_unit,
        "pieces_per_unit": product.pieces_per_unit,
        "custom_unit_label": product.custom_unit_label,
        "inventory_unit_version": product.inventory_unit_version,
    }
    await post_inventory_command(
        db,
        operation_id=prepared[0],
        actor_id=actor_id,
        kind="opening",
        request_hash=hashlib.sha256(
            json.dumps(intent, sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest(),
        source=InventorySource(
            type="opening", id=product.id, version=product.inventory_unit_version
        ),
        reason_code="new_product_initial_stock",
        reason="Initial stock declared at product creation; physical bin unassigned",
        deltas=[BalanceDelta(product_id=product.id, location_id=where, on_hand=product.stock)]
        if product.stock
        else [],
        allocation_changes=[],
        order_id=None,
        request_id=request_id[:64] if request_id else None,
    )


async def validate_inventory_unit_change(db: AsyncSession, product_id: int) -> None:
    """Catalog already holds the product row; no earlier location lock is taken.

    Every inventory writer must take that product row before changing balances or
    allocations, so these reads cannot race a committed physical effect.
    """
    occupied = await db.scalar(
        select(InventoryBalance.product_id)
        .where(
            InventoryBalance.product_id == product_id,
            or_(
                InventoryBalance.on_hand != 0,
                InventoryBalance.reserved != 0,
                InventoryBalance.non_sellable != 0,
                InventoryBalance.picked != 0,
            ),
        )
        .limit(1)
    )
    allocated = await db.scalar(
        select(ReservationAllocation.product_id)
        .where(ReservationAllocation.product_id == product_id)
        .limit(1)
    )
    if occupied is not None or allocated is not None:
        inventory_error("INVENTORY_UNIT_CHANGE_NOT_EMPTY")


async def inventory_unit_changes_blocked(db: AsyncSession, product_ids: list[int]) -> set[int]:
    """Report nonempty unit bases in two bounded reads; commit still rechecks under locks."""
    balances = await db.scalars(
        select(InventoryBalance.product_id)
        .where(
            InventoryBalance.product_id.in_(product_ids),
            or_(
                InventoryBalance.on_hand != 0,
                InventoryBalance.reserved != 0,
                InventoryBalance.non_sellable != 0,
                InventoryBalance.picked != 0,
            ),
        )
        .distinct()
    )
    allocations = await db.scalars(
        select(ReservationAllocation.product_id)
        .where(ReservationAllocation.product_id.in_(product_ids))
        .distinct()
    )
    return set(balances) | set(allocations)
