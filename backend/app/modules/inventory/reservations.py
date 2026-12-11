"""Order-owned reservation adapters; quantities stay in the selling-unit basis."""

import hashlib
import json
from dataclasses import dataclass
from typing import Literal
from uuid import NAMESPACE_URL, UUID, uuid5

from app.modules.catalog.public import Product
from app.modules.inventory.ledger_models import InventoryBalance, ReservationAllocation
from app.modules.inventory.ledger_schemas import (
    AllocationChange,
    BalanceDelta,
    Identifier,
    InventorySource,
    Version,
)
from app.modules.inventory.ledger_service import (
    MAX_QUANTITY,
    _authorize,
    _lock_locations,
    _orders,
    inventory_error,
    lock_inventory_operation,
    post_inventory_command,
)
from app.modules.inventory.location_models import InventoryLocation
from app.platform.auth.buyer_commerce_authority import BuyerCommerceAuthority
from app.platform.auth.policy import policy_lock
from pydantic import BaseModel, ConfigDict
from sqlalchemy import BigInteger, Boolean, Integer, String, column, select, table, text, update
from sqlalchemy.ext.asyncio import AsyncSession

_reservation_lines = table(
    "order_items",
    column("id", BigInteger),
    column("order_id", BigInteger),
    column("product_id", BigInteger),
    column("quantity", Integer),
    column("price_unit", String),
    column("pieces_per_unit", Integer),
    column("custom_unit_label", String),
    column("fulfilled_quantity", Integer),
    column("fulfilled_quantity_explicit", Boolean),
)


def _inventory_transaction(db: AsyncSession) -> None:
    """Fences/resource markers describe this transaction, never a reused session."""
    transaction = db.sync_session.get_transaction()
    if db.info.get("inventory_transaction") is transaction:
        return
    prefixes = {
        "prepared_inventory_reservation",
        "inventory_order_scope",
        "inventory_order_effect",
        "inventory_order_resources",
    }
    for key in list(db.info):
        if isinstance(key, tuple) and key and key[0] in prefixes:
            db.info.pop(key, None)
    db.info.pop("inventory_resources_locked", None)
    db.info["inventory_transaction"] = transaction


class ReservationDemand(BaseModel):
    """Internal persisted line identity and exact unit snapshot; never HTTP input."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    order_item_id: Identifier
    product_id: Identifier
    quantity: Version
    price_unit: str
    pieces_per_unit: Version
    custom_unit_label: str | None
    inventory_unit_version: Version


@dataclass(frozen=True)
class PreparedReservation:
    actor_id: int
    order_id: int
    previous_version: int
    product_ids: tuple[int, ...]
    location_ids: frozenset[int]

    @property
    def version(self) -> int:
        return self.previous_version + 1

    @property
    def operation_id(self) -> UUID:
        return order_inventory_operation_id(self.order_id, self.version, "reserve")


def order_inventory_operation_id(order_id: int, version: int, action: str) -> UUID:
    return uuid5(NAMESPACE_URL, f"alphatrade:order-inventory:{order_id}:{version}:{action}")


async def new_order_inventory_id(
    db: AsyncSession, *, actor_id: int, authority: BuyerCommerceAuthority | None = None
) -> int:
    """Reserve a sequence identity and its private effect fence before buyer locks.

    A failed checkout may leave a normal sequence gap; no order row is created here.
    This is needed because a generated row ID learned after locking products would
    acquire the operation fence too late in the canonical lock order.
    """
    order_id = await db.scalar(text("SELECT nextval(pg_get_serial_sequence('orders','id'))"))
    if type(order_id) is not int or order_id <= 0:
        inventory_error("INPUT_INVALID", 422)
    await _authorize(
        db,
        actor_id,
        "reserve",
        InventorySource(type="order_effect", id=order_id, version=1),
        authority=authority,
    )
    _inventory_transaction(db)
    await lock_inventory_operation(db, order_inventory_scope_id(order_id))
    db.info[("inventory_order_scope", order_id)] = True
    await lock_inventory_operation(db, order_inventory_operation_id(order_id, 1, "reserve"))
    return order_id


async def prepare_order_reservation(
    db: AsyncSession,
    *,
    order_id: int,
    product_ids: list[int],
    actor_id: int,
    authority: BuyerCommerceAuthority | None = None,
) -> None:
    """Call before product validation/locks; the new-order fence is already held."""
    await fence_order_inventory_effects(
        db, [order_id], actor_id=actor_id, action="reserve", authority=authority
    )
    initial = (
        (await db.execute(select(_orders).where(_orders.c.id == order_id))).mappings().one_or_none()
    )
    if initial is None:
        inventory_error("RESOURCE_NOT_FOUND", 404)
    version = initial["inventory_effect_version"]
    if not 0 <= version < MAX_QUANTITY:
        inventory_error("VERSION_CONFLICT")
    source = InventorySource(type="order_effect", id=order_id, version=version + 1)
    profile = await _authorize(db, actor_id, "reserve", source, authority=authority)
    await lock_inventory_operation(
        db, order_inventory_operation_id(order_id, version + 1, "reserve")
    )
    current = (
        (await db.execute(select(_orders).where(_orders.c.id == order_id).with_for_update()))
        .mappings()
        .one()
    )
    if profile is not None and profile.role == "buyer" and current["buyer_id"] != profile.id:
        inventory_error("INSUFFICIENT_PERMISSION", 403)
    if not current["inventory_reservation_active"]:
        inventory_error("INVENTORY_RESERVATION_NOT_OWNED")
    if current["inventory_effect_version"] != version:
        inventory_error("VERSION_CONFLICT")
    if current["status"] not in {"submitted", "approved", "processing"}:
        inventory_error("INVALID_TRANSITION")
    if not product_ids or any(type(value) is not int or value <= 0 for value in product_ids):
        inventory_error("INPUT_INVALID", 422)
    ids = tuple(sorted(set(product_ids)))
    locations = set(
        (
            await db.scalars(
                select(InventoryBalance.location_id)
                .where(
                    InventoryBalance.product_id.in_(ids),
                    InventoryBalance.on_hand
                    > InventoryBalance.reserved + InventoryBalance.non_sellable,
                )
                .distinct()
            )
        ).all()
    )
    await _lock_locations(db, sorted(locations))
    db.info[("prepared_inventory_reservation", order_id, actor_id)] = PreparedReservation(
        actor_id, order_id, version, ids, frozenset(locations)
    )


async def reserve_order_inventory(
    db: AsyncSession,
    *,
    order_id: int,
    items: list[ReservationDemand],
    actor_id: int,
    request_id: str | None,
    authority: BuyerCommerceAuthority | None = None,
) -> None:
    _inventory_transaction(db)
    if not items or any(not isinstance(item, ReservationDemand) for item in items):
        inventory_error("INPUT_INVALID", 422)
    if len({item.order_item_id for item in items}) != len(items):
        inventory_error("INVENTORY_ALLOCATION_MISMATCH")
    ids = tuple(sorted({item.product_id for item in items}))
    key = ("prepared_inventory_reservation", order_id, actor_id)
    prepared = db.info.get(key)
    if prepared is None:
        # Direct lifecycle callers must call this adapter before any product locks;
        # submission prepares explicitly before its pricing/quantity validation.
        await prepare_order_reservation(
            db, order_id=order_id, product_ids=list(ids), actor_id=actor_id, authority=authority
        )
        prepared = db.info[key]
    if not isinstance(prepared, PreparedReservation) or prepared.product_ids != ids:
        inventory_error("INVENTORY_ALLOCATION_MISMATCH")
    current = (
        (await db.execute(select(_orders).where(_orders.c.id == order_id).with_for_update()))
        .mappings()
        .one()
    )
    if not current["inventory_reservation_active"]:
        inventory_error("INVENTORY_RESERVATION_NOT_OWNED")
    if current["inventory_effect_version"] != prepared.previous_version:
        inventory_error("VERSION_CONFLICT")
    db.info["inventory_resources_locked"] = True
    products = {
        row.id: row
        for row in (
            await db.scalars(
                select(Product)
                .where(Product.id.in_(ids))
                .order_by(Product.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
    }
    if len(products) != len(ids):
        inventory_error("PRODUCT_NOT_FOUND", 404)
    for product in products.values():
        if not product.inventory_initialized:
            inventory_error("INVENTORY_NOT_INITIALIZED")
    balances = list(
        (
            await db.scalars(
                select(InventoryBalance)
                .where(InventoryBalance.product_id.in_(ids))
                .order_by(InventoryBalance.product_id, InventoryBalance.location_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
    )
    # A receipt in a newly observed bin may have won the product lock. Never take
    # that earlier location lock now or silently ignore the stock; reject safely.
    if any(
        row.on_hand - row.reserved - row.non_sellable > 0
        and row.location_id not in prepared.location_ids
        for row in balances
    ):
        inventory_error("VERSION_CONFLICT")
    virtual = set(
        (
            await db.scalars(
                select(InventoryLocation.id).where(
                    InventoryLocation.is_system_unallocated.is_(True)
                )
            )
        ).all()
    )
    lines = {
        row["id"]: row
        for row in (
            await db.execute(
                select(_reservation_lines)
                .where(_reservation_lines.c.order_id == order_id)
                .order_by(_reservation_lines.c.id)
                .with_for_update()
            )
        ).mappings()
    }
    if set(lines) != {item.order_item_id for item in items}:
        inventory_error("INVENTORY_ALLOCATION_MISMATCH")
    if (
        await db.scalar(
            select(ReservationAllocation.order_item_id)
            .where(ReservationAllocation.order_item_id.in_(lines))
            .limit(1)
        )
        is not None
    ):
        inventory_error("INVENTORY_ALREADY_RESERVED")
    free = {
        (row.product_id, row.location_id): row.on_hand - row.reserved - row.non_sellable
        for row in balances
    }
    deltas = []
    allocations = []
    for item in sorted(items, key=lambda value: value.order_item_id):
        line = lines[item.order_item_id]
        product = products[item.product_id]
        if (
            line["product_id"],
            line["quantity"],
            line["price_unit"],
            line["pieces_per_unit"],
            line["custom_unit_label"],
        ) != (
            item.product_id,
            item.quantity,
            item.price_unit,
            item.pieces_per_unit,
            item.custom_unit_label,
        ) or (
            product.price_unit,
            product.pieces_per_unit,
            product.custom_unit_label,
            product.inventory_unit_version,
        ) != (
            item.price_unit,
            item.pieces_per_unit,
            item.custom_unit_label,
            item.inventory_unit_version,
        ):
            inventory_error("INVENTORY_ALLOCATION_MISMATCH")
        remaining = item.quantity
        keys = sorted(
            (key for key in free if key[0] == item.product_id),
            key=lambda key: (key[1] in virtual, key[1]),
        )
        for key in keys:
            quantity = min(remaining, free[key])
            if quantity <= 0:
                continue
            deltas.append(BalanceDelta(product_id=key[0], location_id=key[1], reserved=quantity))
            allocations.append(
                AllocationChange(
                    order_item_id=item.order_item_id,
                    product_id=key[0],
                    location_id=key[1],
                    quantity_delta=quantity,
                    inventory_unit_version=item.inventory_unit_version,
                )
            )
            free[key] -= quantity
            remaining -= quantity
            if not remaining:
                break
        if remaining:
            inventory_error("INSUFFICIENT_STOCK")
    request_hash = hashlib.sha256(
        json.dumps(
            [item.model_dump() for item in sorted(items, key=lambda value: value.order_item_id)],
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    await db.execute(
        update(_orders)
        .where(_orders.c.id == order_id)
        .values(inventory_effect_version=prepared.version)
    )
    await post_inventory_command(
        db,
        operation_id=prepared.operation_id,
        actor_id=actor_id,
        kind="reserve",
        request_hash=request_hash,
        source=InventorySource(type="order_effect", id=order_id, version=prepared.version),
        reason_code="order_reservation",
        reason=None,
        deltas=deltas,
        allocation_changes=allocations,
        order_id=order_id,
        request_id=request_id,
        authority=authority,
    )


@dataclass(frozen=True)
class FencedOrderEffect:
    order_id: int
    previous_version: int
    action: str

    @property
    def version(self) -> int:
        return self.previous_version + 1

    @property
    def operation_id(self) -> UUID:
        return order_inventory_operation_id(self.order_id, self.version, self.action)


def order_inventory_scope_id(order_id: int) -> UUID:
    return uuid5(NAMESPACE_URL, f"alphatrade:order-inventory-scope:{order_id}")


async def fence_order_inventory_effects(
    db: AsyncSession,
    order_ids: list[int],
    *,
    actor_id: int | None,
    action: str | None,
    skip_locked: bool = False,
    authority: BuyerCommerceAuthority | None = None,
) -> list[int]:
    """Policy -> sorted per-order scopes -> effect UUIDs, all before row locks.

    The stable scope closes the read-version/lock-order race between different
    lifecycle actions; actual immutable command IDs still contain action/version.
    None means an order-only edit with no planned stock command. Batch expiry may
    skip a busy scope, then locks/rechecks eligible rows using SKIP LOCKED.
    """
    if action not in {None, "reserve", "release", "dispatch", "resize"} or any(
        type(value) is not int or value <= 0 for value in order_ids
    ):
        inventory_error("INPUT_INVALID", 422)
    if actor_id is None and action not in {None, "release"}:
        inventory_error("INSUFFICIENT_PERMISSION", 403)
    await policy_lock(db)
    _inventory_transaction(db)
    claimed = []
    for order_id in sorted(set(order_ids)):
        if db.info.get(("inventory_order_scope", order_id)):
            claimed.append(order_id)
        elif db.info.get("inventory_resources_locked"):
            inventory_error("ORDER_INVENTORY_FENCE_REQUIRED")
        elif await lock_inventory_operation(
            db, order_inventory_scope_id(order_id), wait=not skip_locked
        ):
            claimed.append(order_id)
            db.info[("inventory_order_scope", order_id)] = True
    if action is None or not claimed:
        return claimed
    rows = (
        (await db.execute(select(_orders).where(_orders.c.id.in_(claimed)).order_by(_orders.c.id)))
        .mappings()
        .all()
    )
    effects = [row for row in rows if action == "reserve" or row["inventory_reservation_active"]]
    # A stable scope is only an ordering lock. Authorize before any real command
    # fence or mutation; unowned orders preserve their non-inventory lifecycle.
    profile = (
        await _authorize(
            db,
            actor_id,
            "release" if action == "resize" else action,
            InventorySource(type="order_effect", id=effects[0]["id"], version=1),
            authority=authority,
        )
        if effects
        else None
    )
    for row in rows:
        if profile is not None and profile.role == "buyer" and row["buyer_id"] != profile.id:
            inventory_error("INSUFFICIENT_PERMISSION", 403)
        # Unowned orders have no release/dispatch command. Reapproval may acquire
        # a reserve fence before the owner sets its new reservation marker.
        if action != "reserve" and not row["inventory_reservation_active"]:
            continue
        version = row["inventory_effect_version"]
        if not 0 <= version < MAX_QUANTITY:
            inventory_error("VERSION_CONFLICT")
        effect = FencedOrderEffect(row["id"], version, action)
        key = ("inventory_order_effect", row["id"], action)
        previous = db.info.get(key)
        # A repeated preparation after later resource locks must not silently
        # acquire another earlier UUID. The owning action must consume its fence.
        if (previous is not None and previous != effect) or (
            previous is None and db.info.get("inventory_resources_locked")
        ):
            inventory_error("ORDER_INVENTORY_FENCE_REQUIRED")
        await lock_inventory_operation(db, effect.operation_id)
        db.info[key] = effect
    return claimed


async def prepare_order_inventory_batch(db: AsyncSession, order_ids: list[int]) -> None:
    """After all order locks, prelock the entire expiry batch's later resources."""
    if any(not db.info.get(("inventory_order_scope", order_id)) for order_id in order_ids):
        inventory_error("ORDER_INVENTORY_FENCE_REQUIRED")
    lines = (
        (
            await db.execute(
                select(_reservation_lines)
                .where(_reservation_lines.c.order_id.in_(order_ids))
                .order_by(_reservation_lines.c.id)
            )
        )
        .mappings()
        .all()
    )
    line_ids = [line["id"] for line in lines]
    product_ids = sorted({line["product_id"] for line in lines})
    allocation_rows = (
        (
            await db.scalars(
                select(ReservationAllocation).where(
                    ReservationAllocation.order_item_id.in_(line_ids)
                )
            )
        ).all()
        if line_ids
        else []
    )
    locations = sorted({row.location_id for row in allocation_rows})
    await _lock_locations(db, locations)
    if product_ids:
        db.info["inventory_resources_locked"] = True
        await db.scalars(
            select(Product)
            .where(Product.id.in_(product_ids))
            .order_by(Product.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        await db.scalars(
            select(InventoryBalance)
            .where(InventoryBalance.product_id.in_(product_ids))
            .order_by(InventoryBalance.product_id, InventoryBalance.location_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    if line_ids:
        await db.execute(
            select(_reservation_lines)
            .where(_reservation_lines.c.id.in_(line_ids))
            .order_by(_reservation_lines.c.id)
            .with_for_update()
        )
        await db.scalars(
            select(ReservationAllocation)
            .where(ReservationAllocation.order_item_id.in_(line_ids))
            .order_by(ReservationAllocation.order_item_id, ReservationAllocation.location_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    for order_id in order_ids:
        db.info[("inventory_order_resources", order_id)] = True


async def _remove_order_allocations(
    db: AsyncSession,
    *,
    order_id: int,
    actor_id: int | None,
    request_id: str | None,
    kind: Literal["release", "dispatch"],
    quantities: dict[int, int] | None = None,
) -> None:
    action = "resize" if quantities is not None else kind
    effect = db.info.get(("inventory_order_effect", order_id, action))
    if not isinstance(effect, FencedOrderEffect):
        inventory_error("ORDER_INVENTORY_FENCE_REQUIRED")
    current = (
        (await db.execute(select(_orders).where(_orders.c.id == order_id).with_for_update()))
        .mappings()
        .one()
    )
    if not current["inventory_reservation_active"]:
        inventory_error("INVENTORY_RESERVATION_NOT_OWNED")
    if current["inventory_effect_version"] != effect.previous_version:
        inventory_error("VERSION_CONFLICT")
    if not db.info.get(("inventory_order_resources", order_id)):
        await prepare_order_inventory_batch(db, [order_id])
    lines = {
        row["id"]: row
        for row in (
            await db.execute(
                select(_reservation_lines)
                .where(_reservation_lines.c.order_id == order_id)
                .order_by(_reservation_lines.c.id)
            )
        ).mappings()
    }
    allocations = (
        list(
            (
                await db.scalars(
                    select(ReservationAllocation)
                    .where(ReservationAllocation.order_item_id.in_(lines))
                    .order_by(
                        ReservationAllocation.order_item_id, ReservationAllocation.location_id
                    )
                    .execution_options(populate_existing=True)
                )
            ).all()
        )
        if lines
        else []
    )
    products = {
        row.id: row
        for row in (
            await db.scalars(
                select(Product).where(
                    Product.id.in_({line["product_id"] for line in lines.values()})
                )
            )
        ).all()
    }
    if any(not product.inventory_initialized for product in products.values()):
        inventory_error("INVENTORY_NOT_INITIALIZED")
    by_line = {line_id: [] for line_id in lines}
    for allocation in allocations:
        line = lines[allocation.order_item_id]
        product = products[allocation.product_id]
        if (
            allocation.product_id != line["product_id"]
            or allocation.inventory_unit_version != product.inventory_unit_version
            or (line["price_unit"], line["pieces_per_unit"], line["custom_unit_label"])
            != (product.price_unit, product.pieces_per_unit, product.custom_unit_label)
        ):
            inventory_error("INVENTORY_ALLOCATION_MISMATCH")
        by_line[allocation.order_item_id].append(allocation)
    if any(
        sum(row.quantity for row in by_line[line_id]) != line["quantity"]
        for line_id, line in lines.items()
    ):
        inventory_error("INVENTORY_RESERVATION_INCONSISTENT")
    if quantities is not None and (
        not quantities
        or any(
            line not in lines
            or type(quantity) is not int
            or not 0 <= quantity <= lines[line]["quantity"]
            for line, quantity in quantities.items()
        )
    ):
        inventory_error("INPUT_INVALID", 422)
    # Shipment quantities come from the owning lifecycle's explicit/implicit
    # fulfilment decision. Resize quantities are final quantities, never increases.
    shipped = {}
    if kind == "dispatch":
        for row in lines.values():
            if row["fulfilled_quantity_explicit"] is not True:
                inventory_error("FULFILLMENT_UNKNOWN")
            quantity = row["fulfilled_quantity"]
            if type(quantity) is not int or not 0 <= quantity <= lines[row["id"]]["quantity"]:
                inventory_error("INVENTORY_ALLOCATION_MISMATCH")
            shipped[row["id"]] = quantity
    deltas = []
    changes = []
    for line_id, line in lines.items():
        rows = by_line[line_id]
        if quantities is not None:
            if line_id not in quantities:
                continue
            removal = line["quantity"] - quantities[line_id]
        else:
            removal = line["quantity"]
        if not removal:
            continue
        on_hand_by_location = {row.location_id: 0 for row in rows}
        if kind == "dispatch":
            remaining = shipped[line_id]
            for picked_phase in (True, False):
                for row in rows:
                    capacity = (
                        row.picked_quantity if picked_phase else row.quantity - row.picked_quantity
                    )
                    consumed = min(remaining, capacity)
                    on_hand_by_location[row.location_id] += consumed
                    remaining -= consumed
            if remaining:
                inventory_error("INVENTORY_ALLOCATION_MISMATCH")
        # Resize releases unpicked portions first, then picked stock only if the
        # reduction exceeds free reservation; terminal release clears both.
        release_by_location = {row.location_id: 0 for row in rows}
        picked_by_location = {row.location_id: 0 for row in rows}
        left = removal
        for picked_phase in (False, True):
            for row in rows:
                capacity = (
                    row.picked_quantity if picked_phase else row.quantity - row.picked_quantity
                )
                released = min(left, capacity)
                release_by_location[row.location_id] += released
                if picked_phase:
                    picked_by_location[row.location_id] += released
                left -= released
        if left:
            inventory_error("INVENTORY_ALLOCATION_MISMATCH")
        for row in rows:
            released = release_by_location[row.location_id]
            if not released:
                continue
            picked = picked_by_location[row.location_id]
            hand = on_hand_by_location[row.location_id]
            deltas.append(
                BalanceDelta(
                    product_id=row.product_id,
                    location_id=row.location_id,
                    on_hand=-hand,
                    reserved=-released,
                    picked=-picked,
                )
            )
            changes.append(
                AllocationChange(
                    order_item_id=line_id,
                    product_id=row.product_id,
                    location_id=row.location_id,
                    quantity_delta=-released,
                    picked_delta=-picked,
                    inventory_unit_version=row.inventory_unit_version,
                    on_hand_delta=-hand,
                )
            )
    if not changes:
        return
    payload = {
        "kind": kind,
        "quantities": quantities,
        "shipped": shipped,
        "lines": [
            (row.order_item_id, row.location_id, row.quantity, row.picked_quantity)
            for row in allocations
        ],
    }
    request_hash = hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
    await db.execute(
        update(_orders)
        .where(_orders.c.id == order_id)
        .values(inventory_effect_version=effect.version)
    )
    await post_inventory_command(
        db,
        operation_id=effect.operation_id,
        actor_id=actor_id,
        kind=kind,
        request_hash=request_hash,
        source=InventorySource(type="order_effect", id=order_id, version=effect.version),
        reason_code="order_resize" if quantities is not None else "order_" + kind,
        reason=None,
        deltas=deltas,
        allocation_changes=changes,
        order_id=order_id,
        request_id=request_id,
    )


async def release_order_inventory(
    db: AsyncSession, *, order_id: int, actor_id: int | None, request_id: str | None
) -> None:
    await _remove_order_allocations(
        db, order_id=order_id, actor_id=actor_id, request_id=request_id, kind="release"
    )


async def dispatch_order_inventory(
    db: AsyncSession, *, order_id: int, actor_id: int, request_id: str | None
) -> None:
    await _remove_order_allocations(
        db, order_id=order_id, actor_id=actor_id, request_id=request_id, kind="dispatch"
    )


async def resize_order_inventory(
    db: AsyncSession,
    *,
    order_id: int,
    quantities: dict[int, int],
    actor_id: int,
    request_id: str | None,
) -> None:
    await _remove_order_allocations(
        db,
        order_id=order_id,
        actor_id=actor_id,
        request_id=request_id,
        kind="release",
        quantities=quantities,
    )
