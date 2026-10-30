"""Documented physical commands, using the single transaction-owned posting writer."""

import hashlib
import json
from uuid import UUID

from app.modules.catalog.public import Product
from app.modules.inventory.ledger_models import InventoryBalance, ReservationAllocation
from app.modules.inventory.ledger_schemas import (
    AllocationChange,
    BalanceDelta,
    InventoryResult,
    InventorySource,
    ReturnReceiptStockLine,
)
from app.modules.inventory.ledger_service import (
    _lines,
    _lock_locations,
    begin_inventory_operator_command,
    inventory_error,
    post_inventory_command,
)
from app.modules.inventory.movement_schemas import (
    InventoryOperation,
    PickCreate,
    ReceiptCreate,
    TransferCreate,
)
from app.platform.auth.identity import AuthenticatedUser
from app.platform.settings.runtime_values import get_runtime_values
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


def inventory_request_hash(body: InventoryOperation, *, order_id: int | None = None) -> str:
    return hashlib.sha256(
        json.dumps(
            {
                "body": body.model_dump(mode="json", exclude={"operation_id"}, exclude_none=True),
                "order_id": str(order_id) if order_id is not None else None,
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()


async def receive_stock(
    db: AsyncSession,
    actor: AuthenticatedUser,
    body: ReceiptCreate,
    *,
    request_id: str | None = None,
) -> InventoryResult:
    request_hash = inventory_request_hash(body)
    source = InventorySource(type="manual")
    replay = await begin_inventory_operator_command(
        db,
        operation_id=body.operation_id,
        actor_id=actor.id,
        kind="receipt",
        request_hash=request_hash,
        source=source,
    )
    if replay is not None:
        return replay
    if body.expected_unit_version is not None:
        # Previewed receipts fence composition after location-before-product locks.
        # Replays above retain their original result even if the unit later changes.
        await _lock_locations(db, [int(body.location_id)])
        product = await db.scalar(
            select(Product)
            .where(Product.id == int(body.product_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if product is None:
            inventory_error("RESOURCE_NOT_FOUND", 404)
        if product.inventory_unit_version != body.expected_unit_version:
            inventory_error("VERSION_CONFLICT")
    return await post_inventory_command(
        db,
        operation_id=body.operation_id,
        actor_id=actor.id,
        kind="receipt",
        request_hash=request_hash,
        source=source,
        reason_code="documented_receipt",
        reason=body.reason,
        reference=body.reference,
        deltas=[
            BalanceDelta(
                product_id=int(body.product_id),
                location_id=int(body.location_id),
                on_hand=body.quantity,
                non_sellable=body.quantity if body.non_sellable else 0,
                expected_version=body.expected_balance_version,
            )
        ],
        allocation_changes=[],
        order_id=None,
        request_id=request_id,
        canonical_operator_request=True,
    )


async def transfer_stock(
    db: AsyncSession,
    actor: AuthenticatedUser,
    body: TransferCreate,
    *,
    request_id: str | None = None,
) -> InventoryResult:
    source = InventorySource(type="manual")
    request_hash = inventory_request_hash(body)
    replay = await begin_inventory_operator_command(
        db,
        operation_id=body.operation_id,
        actor_id=actor.id,
        kind="transfer",
        request_hash=request_hash,
        source=source,
    )
    if replay is not None:
        return replay
    product_id = int(body.product_id)
    origin, destination = int(body.from_location_id), int(body.to_location_id)
    if origin == destination:
        inventory_error("LOCATION_INVALID", 422)
    await _lock_locations(db, sorted([origin, destination]))
    product = await db.scalar(
        select(Product)
        .where(Product.id == product_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if product is None:
        inventory_error("RESOURCE_NOT_FOUND", 404)
    if (
        body.expected_unit_version is not None
        and product.inventory_unit_version != body.expected_unit_version
    ):
        inventory_error("VERSION_CONFLICT")
    if not product.inventory_initialized:
        inventory_error("INVENTORY_NOT_INITIALIZED")
    balances = {
        row.location_id: row
        for row in (
            await db.scalars(
                select(InventoryBalance)
                .where(
                    InventoryBalance.product_id == product_id,
                    InventoryBalance.location_id.in_([origin, destination]),
                )
                .order_by(InventoryBalance.product_id, InventoryBalance.location_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
    }
    for where, version in (
        (origin, body.expected_from_balance_version),
        (destination, body.expected_to_balance_version),
    ):
        if version != (balances[where].version if where in balances else 0):
            inventory_error("VERSION_CONFLICT")
    row = balances.get(origin)
    free = (
        0
        if row is None
        else row.non_sellable
        if body.stock_state == "non_sellable"
        else row.on_hand - row.reserved - row.non_sellable
    )
    if free < body.quantity:
        inventory_error("INSUFFICIENT_FREE_STOCK")
    return await post_inventory_command(
        db,
        operation_id=body.operation_id,
        actor_id=actor.id,
        kind="transfer",
        request_hash=request_hash,
        source=source,
        reason_code="documented_transfer",
        reason=body.reason,
        reference=body.reference,
        deltas=[
            BalanceDelta(
                product_id=product_id,
                location_id=where,
                on_hand=sign * body.quantity,
                non_sellable=sign * body.quantity if body.stock_state == "non_sellable" else 0,
                expected_version=version,
            )
            for where, sign, version in [
                (origin, -1, body.expected_from_balance_version),
                (destination, 1, body.expected_to_balance_version),
            ]
        ],
        allocation_changes=[],
        order_id=None,
        request_id=request_id,
        canonical_operator_request=True,
    )


async def post_order_pick(
    db: AsyncSession,
    actor: AuthenticatedUser,
    order_id: int,
    body: PickCreate,
    *,
    request_id: str | None = None,
) -> InventoryResult:
    """Order owner holds its scope/header; posting locks every later resource."""
    if not db.info.get(("inventory_order_scope", order_id)):
        inventory_error("ORDER_INVENTORY_FENCE_REQUIRED")
    line = (
        (
            await db.execute(
                select(_lines).where(
                    _lines.c.id == int(body.order_item_id), _lines.c.order_id == order_id
                )
            )
        )
        .mappings()
        .one_or_none()
    )
    if line is None:
        inventory_error("RESOURCE_NOT_FOUND", 404)
    origin, destination = int(body.from_location_id), int(body.to_location_id)
    allocation = await db.scalar(
        select(ReservationAllocation).where(
            ReservationAllocation.order_item_id == int(body.order_item_id),
            ReservationAllocation.location_id == origin,
        )
    )
    if allocation is None:
        inventory_error("PICK_EXCEEDS_ALLOCATION")
    quantity = body.quantity
    if body.action == "pick":
        if quantity > allocation.quantity - allocation.picked_quantity:
            inventory_error("PICK_EXCEEDS_ALLOCATION")
        moved_picked, destination_picked = 0, quantity
    elif body.action == "unpick":
        if quantity > allocation.picked_quantity:
            inventory_error("PICK_EXCEEDS_ALLOCATION")
        moved_picked, destination_picked = quantity, 0
    else:
        if quantity > allocation.quantity:
            inventory_error("PICK_EXCEEDS_ALLOCATION")
        moved_picked = destination_picked = min(quantity, allocation.picked_quantity)
    product_id = allocation.product_id
    changes, deltas = [], []
    for where, sign, picked in ((origin, -1, -moved_picked), (destination, 1, destination_picked)):
        deltas.append(
            BalanceDelta(
                product_id=product_id,
                location_id=where,
                on_hand=sign * quantity if origin != destination else 0,
                reserved=sign * quantity if origin != destination else 0,
                picked=picked,
            )
        )
        changes.append(
            AllocationChange(
                order_item_id=int(body.order_item_id),
                product_id=product_id,
                location_id=where,
                quantity_delta=sign * quantity if origin != destination else 0,
                picked_delta=picked,
                inventory_unit_version=allocation.inventory_unit_version,
            )
        )
    return await post_inventory_command(
        db,
        operation_id=body.operation_id,
        actor_id=actor.id,
        kind=body.action,
        request_hash=inventory_request_hash(body, order_id=order_id),
        source=InventorySource(
            type="order_effect", id=order_id, version=body.expected_inventory_effect_version + 1
        ),
        reason_code="order_" + body.action,
        reason=body.reason,
        deltas=deltas,
        allocation_changes=changes,
        order_id=order_id,
        request_id=request_id,
        canonical_operator_request=True,
    )


async def post_return_receipt(
    db: AsyncSession,
    actor: AuthenticatedUser,
    *,
    operation_id: UUID,
    request_hash: str,
    source: InventorySource,
    order_id: int,
    reason: str,
    reference: str,
    lines: list[ReturnReceiptStockLine],
    request_id: str | None = None,
) -> InventoryResult:
    """Validate physical destinations/units, then use the one quarantine writer."""
    replay = await begin_inventory_operator_command(
        db,
        operation_id=operation_id,
        actor_id=actor.id,
        kind="return_receive",
        request_hash=request_hash,
        source=source,
        order_id=order_id,
    )
    if replay is not None:
        return replay
    await _lock_return_stock(db, source, lines)
    return await post_inventory_command(
        db,
        operation_id=operation_id,
        actor_id=actor.id,
        kind="return_receive",
        request_hash=request_hash,
        source=source,
        reason_code="physical_return_receipt",
        reason=reason,
        reference=reference,
        deltas=[
            BalanceDelta(
                product_id=line.product_id,
                location_id=line.location_id,
                on_hand=line.quantity,
                non_sellable=line.quantity,
                expected_version=line.expected_balance_version,
            )
            for line in lines
        ],
        allocation_changes=[],
        order_id=order_id,
        request_id=request_id,
        canonical_operator_request=True,
    )


async def _lock_return_stock(
    db: AsyncSession, source: InventorySource, lines: list[ReturnReceiptStockLine]
) -> None:
    if not lines or len(lines) > 500 or source.type != "return":
        inventory_error("INPUT_INVALID", 422)
    if not (await get_runtime_values(db)).get("enable_inventory", False):
        inventory_error("INVENTORY_DISABLED")
    try:
        locations = await _lock_locations(db, sorted({line.location_id for line in lines}))
    except HTTPException as exc:
        code = exc.detail.get("code") if isinstance(exc.detail, dict) else exc.detail
        if code == "LOCATION_INVALID":
            inventory_error("RETURN_LOCATION_INVALID", 422)
        raise
    if any(node.is_system_unallocated for node in locations.values()):
        inventory_error("RETURN_LOCATION_INVALID", 422)
    product_ids = sorted({line.product_id for line in lines})
    products = {
        product.id: product
        for product in (
            await db.scalars(
                select(Product)
                .where(Product.id.in_(product_ids))
                .order_by(Product.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
    }
    if len(products) != len(product_ids):
        inventory_error("RESOURCE_NOT_FOUND", 404)
    for line in lines:
        product = products[line.product_id]
        if not product.inventory_initialized:
            inventory_error("INVENTORY_NOT_INITIALIZED")
        if (
            line.price_unit,
            line.pieces_per_unit,
            line.custom_unit_label,
            line.inventory_unit_version,
        ) != (
            product.price_unit,
            product.pieces_per_unit,
            product.custom_unit_label,
            product.inventory_unit_version,
        ):
            inventory_error("RETURN_UNIT_BASIS_MISMATCH")


async def post_return_disposition(
    db: AsyncSession,
    actor: AuthenticatedUser,
    *,
    operation_id: UUID,
    request_hash: str,
    source: InventorySource,
    order_id: int,
    reason: str,
    line: ReturnReceiptStockLine,
    write_off_quantity: int,
    request_id: str | None = None,
) -> InventoryResult:
    """One receipt-owned inspection: release quarantine, optionally remove damage."""
    if not 0 <= write_off_quantity <= line.quantity:
        inventory_error("INPUT_INVALID", 422)
    kind = "return_write_off" if write_off_quantity else "return_restock"
    replay = await begin_inventory_operator_command(
        db,
        operation_id=operation_id,
        actor_id=actor.id,
        kind=kind,
        request_hash=request_hash,
        source=source,
        order_id=order_id,
    )
    if replay is not None:
        return replay
    await _lock_return_stock(db, source, [line])
    balance = await db.scalar(
        select(InventoryBalance)
        .where(
            InventoryBalance.product_id == line.product_id,
            InventoryBalance.location_id == line.location_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if balance is None or balance.non_sellable < line.quantity:
        inventory_error("RETURN_DISPOSITION_EXCEEDED")
    return await post_inventory_command(
        db,
        operation_id=operation_id,
        actor_id=actor.id,
        kind=kind,
        request_hash=request_hash,
        source=source,
        reason_code="physical_return_inspection",
        reason=reason,
        deltas=[
            BalanceDelta(
                product_id=line.product_id,
                location_id=line.location_id,
                on_hand=-write_off_quantity,
                non_sellable=-line.quantity,
                expected_version=line.expected_balance_version,
            )
        ],
        allocation_changes=[],
        order_id=order_id,
        request_id=request_id,
        canonical_operator_request=True,
    )
