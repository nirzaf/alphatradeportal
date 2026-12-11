"""One transactional inventory posting path; caller owns commit and domain policy."""

import hashlib
import json
import re
from collections import defaultdict
from typing import NoReturn
from uuid import UUID

from app.modules.catalog.public import Product
from app.modules.inventory.ledger_models import (
    COMMAND_KINDS,
    InventoryBalance,
    InventoryCommand,
    ReservationAllocation,
    StockMovement,
)
from app.modules.inventory.ledger_schemas import (
    AllocationChange,
    BalanceDelta,
    InventoryBalanceResult,
    InventoryCommandKind,
    InventoryProductResult,
    InventoryResult,
    InventorySource,
)
from app.modules.inventory.location_models import InventoryLocation
from app.modules.inventory.location_service import location_query
from app.modules.inventory.low_stock_service import record_low_stock_crossings
from app.modules.inventory.workflow_models import InventoryCount, StockAdjustmentRequest
from app.platform.auth.access import require_buyer_owner, require_catalog_manager
from app.platform.auth.buyer_commerce_authority import BuyerCommerceAuthority
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.normal_session import validate_normal_session
from app.platform.auth.policy import current_policy, policy_lock, require_permissions
from app.platform.observability.audit import record_event
from app.platform.settings.runtime_values import get_runtime_values
from app.platform.stock_invalidation_hooks import publish_stock_invalidation
from fastapi import HTTPException
from sqlalchemy import (
    BigInteger,
    Boolean,
    Integer,
    String,
    case,
    column,
    func,
    or_,
    select,
    table,
    text,
    tuple_,
)
from sqlalchemy.ext.asyncio import AsyncSession

# Only relational ownership/locking projections. Orders keeps lifecycle decisions;
# importing its service/public facade here would create a reverse dependency cycle.
_orders = table(
    "orders",
    column("id", BigInteger),
    column("buyer_id", BigInteger),
    column("status", String),
    column("inventory_reservation_active", Boolean),
    column("inventory_effect_version", Integer),
)
_lines = table(
    "order_items",
    column("id", BigInteger),
    column("order_id", BigInteger),
    column("product_id", BigInteger),
    column("quantity", Integer),
    column("price_unit", String),
    column("pieces_per_unit", Integer),
    column("custom_unit_label", String),
)
FIELDS = ("on_hand", "reserved", "non_sellable", "picked")
MAX_QUANTITY = 2147483647


def inventory_error(code: str, status: int = 409, field: str | None = None) -> NoReturn:
    raise HTTPException(status, detail={"code": code, **({"field": field} if field else {})})


def _identifier(value, *, optional=False):
    if optional and value is None:
        return None
    if type(value) is not int or not 0 < value <= 9223372036854775807:
        inventory_error("INPUT_INVALID", 422)
    return value


def _text(value: str | None, maximum: int, minimum: int = 1) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        inventory_error("INPUT_INVALID", 422)
    value = value.strip()
    if "\0" in value or not minimum <= len(value) <= maximum:
        inventory_error("INPUT_INVALID", 422)
    return value


async def lock_inventory_operation(
    db: AsyncSession, operation_id: UUID, *, wait: bool = True
) -> bool:
    """Owners may pre-acquire this fence before order/approval header locks."""
    if not isinstance(operation_id, UUID):
        inventory_error("INPUT_INVALID", 422, "operation_id")
    key = int.from_bytes(
        hashlib.sha256(f"inventory:{operation_id}".encode()).digest()[:8], "big", signed=True
    )
    if not wait:
        return bool(await db.scalar(text("SELECT pg_try_advisory_xact_lock(:key)"), {"key": key}))
    await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})
    return True


async def _authorize(
    db: AsyncSession,
    actor_id: int | None,
    kind: str,
    source: InventorySource,
    *,
    authority: BuyerCommerceAuthority | None = None,
):
    identity = db.info.get("request_identity", {})
    if identity.get("support_session_id") or db.info.get("support_identity"):
        inventory_error("SUPPORT_REPORTING_ACTION_FORBIDDEN", 403)
    await policy_lock(db)
    if authority is not None:
        if kind != "reserve" or source.type != "order_effect":
            inventory_error("INSUFFICIENT_PERMISSION", 403)
        buyer = await authority.require_current(db)
        if buyer.id != actor_id or buyer.role != "buyer":
            inventory_error("INSUFFICIENT_PERMISSION", 403)
        return buyer
    if actor_id is None:
        if identity or not (
            (source.type == "opening" and kind == "opening")
            or (source.type == "order_effect" and kind == "release")
        ):
            inventory_error("INSUFFICIENT_PERMISSION", 403)
        return None  # Explicit internal bootstrap/expiry, never an HTTP actor switch.
    actor = AuthenticatedUser(id=actor_id, business_name="", contact_name="")
    policy = await current_policy(actor, db, refresh=True)
    profile = policy["user"]
    if profile is None or profile.status != "active":
        inventory_error("INSUFFICIENT_PERMISSION", 403)
    if profile.password_change_required:
        inventory_error("PASSWORD_CHANGE_REQUIRED", 403)
    if not profile.auth_user_id or identity.get("sub") != profile.auth_user_id:
        inventory_error("INSUFFICIENT_PERMISSION", 403)
    await validate_normal_session(identity, db)
    if profile.role == "buyer":
        if source.type != "order_effect" or kind not in {"reserve", "release"}:
            inventory_error("INSUFFICIENT_PERMISSION", 403)
        await require_buyer_owner(profile, identity)
        return profile
    await require_catalog_manager(profile, identity, db)
    if profile.role != "super_admin":
        permissions = (
            ("orders.manage", "inventory.adjust")
            if kind in {"pick", "unpick", "relocate", "return_receive"}
            else ("orders.manage", "inventory.approve")
            if kind in {"return_restock", "return_write_off"}
            else ("orders.manage",)
            if kind in {"reserve", "release", "dispatch"}
            else ("inventory.approve",)
            if kind
            in {
                "adjustment",
                "count_reconcile",
                "return_restock",
                "return_write_off",
                "adjustment_decision",
                "count_decision",
            }
            else ("inventory.count",)
            if kind in {"count_create", "count_record", "count_submit", "count_cancel"}
            else ("inventory.adjust",)
        )
        await require_permissions(profile, db, *permissions)
    return profile


def _combine(deltas: list[BalanceDelta], changes: list[AllocationChange]):
    balances = {}
    for delta in deltas:
        if not isinstance(delta, BalanceDelta):
            inventory_error("INPUT_INVALID", 422)
        key = (delta.product_id, delta.location_id)
        if key not in balances:
            balances[key] = {**dict.fromkeys(FIELDS, 0), "expected_version": delta.expected_version}
        elif balances[key]["expected_version"] != delta.expected_version:
            inventory_error("INPUT_INVALID", 422, "expected_version")
        for name in FIELDS:
            balances[key][name] += getattr(delta, name)
    allocations = {}
    for change in changes:
        if not isinstance(change, AllocationChange):
            inventory_error("INPUT_INVALID", 422)
        key = (change.order_item_id, change.location_id)
        if key not in allocations:
            allocations[key] = {
                "product_id": change.product_id,
                "inventory_unit_version": change.inventory_unit_version,
                "quantity_delta": 0,
                "picked_delta": 0,
            }
        elif (allocations[key]["product_id"], allocations[key]["inventory_unit_version"]) != (
            change.product_id,
            change.inventory_unit_version,
        ):
            inventory_error("INPUT_INVALID", 422)
        if change.on_hand_delta is not None:
            allocations[key]["on_hand_delta"] = (
                allocations[key].get("on_hand_delta", 0) + change.on_hand_delta
            )
        allocations[key]["quantity_delta"] += change.quantity_delta
        allocations[key]["picked_delta"] += change.picked_delta
    allocated = defaultdict(lambda: [0, 0])
    for (_, where), change in allocations.items():
        allocated[(change["product_id"], where)][0] += change["quantity_delta"]
        allocated[(change["product_id"], where)][1] += change["picked_delta"]
    for key in balances.keys() | allocated.keys():
        expected = balances.get(key, {})
        if [expected.get("reserved", 0), expected.get("picked", 0)] != allocated[key]:
            inventory_error("INVENTORY_ALLOCATION_MISMATCH")
    attributed = [change for change in allocations.values() if "on_hand_delta" in change]
    if attributed:
        if len(attributed) != len(allocations):
            inventory_error("INVENTORY_ALLOCATION_MISMATCH")
        hand = defaultdict(int)
        for (_, where), change in allocations.items():
            hand[(change["product_id"], where)] += change["on_hand_delta"]
        if any(
            hand[key] != balances.get(key, {}).get("on_hand", 0)
            for key in balances.keys() | hand.keys()
        ):
            inventory_error("INVENTORY_ALLOCATION_MISMATCH")
    return dict(sorted(balances.items())), dict(sorted(allocations.items()))


def _validate_kind(kind, source, deltas, allocations, order_id):
    derived = {"reserve", "release", "dispatch", "pick", "unpick", "relocate"}
    if any("on_hand_delta" in change for change in allocations.values()) and kind not in {
        "release",
        "dispatch",
    }:
        inventory_error("INPUT_INVALID", 422)
    for change in allocations.values():
        if "on_hand_delta" in change and (
            change["quantity_delta"] > change["on_hand_delta"]
            or change["on_hand_delta"] > 0
            or change["picked_delta"] > 0
        ):
            inventory_error("INVENTORY_ALLOCATION_MISMATCH")
    if kind in derived and (source.type != "order_effect" or order_id != source.id):
        inventory_error("INPUT_INVALID", 422, "source")
    if kind == "opening" and source.type != "opening":
        inventory_error("INPUT_INVALID", 422, "source")
    if kind in {"adjustment", "adjustment_decision"} and source.type != "adjustment":
        inventory_error("INPUT_INVALID", 422, "source")
    if kind in {"count_reconcile", "count_decision"} and source.type != "count":
        inventory_error("INPUT_INVALID", 422, "source")
    if kind.startswith("return_") and (source.type != "return" or order_id is None):
        inventory_error("INPUT_INVALID", 422, "source")
    if kind in {"receipt", "transfer"} and source.type != "manual":
        inventory_error("INPUT_INVALID", 422, "source")
    if kind not in derived | {"opening"} and allocations:
        inventory_error("INVENTORY_ALLOCATION_MISMATCH")
    totals = defaultdict(lambda: dict.fromkeys(FIELDS, 0))
    for (product, _), delta in deltas.items():
        for name in FIELDS:
            totals[product][name] += delta[name]
        hand, reserved, non_sellable, picked = (delta[name] for name in FIELDS)
        valid = True
        if kind == "receipt":
            valid = hand >= 0 and non_sellable in {0, hand} and reserved == picked == 0
        elif kind == "transfer":
            valid = reserved == picked == 0 and non_sellable in {0, hand}
        elif kind == "reserve":
            valid = hand == non_sellable == picked == 0 and reserved >= 0
        elif kind == "release":
            valid = hand == non_sellable == 0 and reserved <= 0 and picked <= 0
        elif kind == "dispatch":
            valid = reserved <= hand <= 0 and picked <= 0 and non_sellable == 0
        elif kind in {"pick", "unpick", "relocate"}:
            valid = non_sellable == 0
        elif kind in {"adjustment", "count_reconcile"}:
            valid = reserved == picked == 0
        elif kind == "return_receive":
            valid = hand >= 0 and non_sellable == hand and reserved == picked == 0
        elif kind == "return_restock":
            valid = hand == reserved == picked == 0 and non_sellable <= 0
        elif kind == "return_write_off":
            # A mixed inspection releases restocked quarantine and writes off
            # the damaged remainder in one atomic command.
            valid = non_sellable <= hand < 0 and reserved == picked == 0
        elif kind in {"adjustment_decision", "count_decision"}:
            valid = all(delta[name] == 0 for name in FIELDS)
        if not valid:
            inventory_error("INVALID_TRANSITION")
    for values in totals.values():
        if kind in {"transfer", "pick", "unpick", "relocate"}:
            if any(values[name] != 0 for name in ("on_hand", "reserved", "non_sellable")):
                inventory_error("INVALID_TRANSITION")
            if kind in {"transfer", "relocate"} and values["picked"] != 0:
                inventory_error("INVALID_TRANSITION")
            if kind == "pick" and values["picked"] < 0:
                inventory_error("INVALID_TRANSITION")
            if kind == "unpick" and values["picked"] > 0:
                inventory_error("INVALID_TRANSITION")


def _intent_hash(
    request_hash, kind, source, reason_code, reason, reference, balances, allocations, order_id
):
    intent = {
        "request_hash": request_hash,
        "kind": kind,
        "source": source.model_dump(),
        "reason_code": reason_code,
        "reason": reason,
        "reference": reference,
        "order_id": order_id,
        "deltas": [(list(key), value) for key, value in balances.items()],
        "allocations": [(list(key), value) for key, value in allocations.items()],
    }
    return hashlib.sha256(
        json.dumps(intent, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


async def _lock_order_scope(db, allocations, order_id):
    line_ids = sorted({key[0] for key in allocations})
    lines = (
        (await db.execute(select(_lines).where(_lines.c.id.in_(line_ids)))).mappings().all()
        if line_ids
        else []
    )
    if len(lines) != len(line_ids):
        inventory_error("RESOURCE_NOT_FOUND", 404)
    order_ids = sorted(
        {line["order_id"] for line in lines} | ({order_id} if order_id is not None else set())
    )
    rows = (
        (
            await db.execute(
                select(_orders)
                .where(_orders.c.id.in_(order_ids))
                .order_by(_orders.c.id)
                .with_for_update()
            )
        )
        .mappings()
        .all()
        if order_ids
        else []
    )
    if len(rows) != len(order_ids):
        inventory_error("RESOURCE_NOT_FOUND", 404)
    return {row["id"]: row for row in rows}, line_ids


async def _lock_locations(db, location_ids):
    if not location_ids:
        return {}
    rows = (await db.execute(location_query().where(InventoryLocation.id.in_(location_ids)))).all()
    if len(rows) != len(location_ids):
        inventory_error("LOCATION_INVALID", 422)
    identifiers = {
        identity
        for row in rows
        for identity in (row.warehouse_id, row.grandparent_id, row.parent_id, row[0].id)
        if identity is not None
    }
    # All warehouses first, then depth and ID: opposite cross-warehouse transfers
    # cannot take a second warehouse after a first warehouse's child row.
    depth = case({"warehouse": 0, "zone": 1, "floor": 2, "bin": 3}, value=InventoryLocation.kind)
    nodes = list(
        (
            await db.scalars(
                select(InventoryLocation)
                .where(InventoryLocation.id.in_(identifiers))
                .order_by(depth, InventoryLocation.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
    )
    if len(nodes) != len(identifiers) or any(not node.active for node in nodes):
        inventory_error("LOCATION_INVALID", 422)
    selected = {node.id: node for node in nodes if node.id in location_ids}
    if any(node.kind != "bin" for node in selected.values()):
        inventory_error("LOCATION_INVALID", 422)
    return selected


async def assert_inventory_totals(db: AsyncSession, product_ids: list[int]) -> None:
    """One grouped query verifies all touched initialized products and per-bin ownership."""
    if not product_ids:
        return
    balances = (
        select(
            InventoryBalance.product_id,
            *[func.sum(getattr(InventoryBalance, name)).label(name) for name in FIELDS],
        )
        .where(InventoryBalance.product_id.in_(product_ids))
        .group_by(InventoryBalance.product_id)
    ).subquery()
    allocations = (
        select(
            ReservationAllocation.product_id,
            func.sum(ReservationAllocation.quantity).label("quantity"),
            func.sum(ReservationAllocation.picked_quantity).label("picked"),
        )
        .where(ReservationAllocation.product_id.in_(product_ids))
        .group_by(ReservationAllocation.product_id)
    ).subquery()
    per_bin = (
        select(
            ReservationAllocation.product_id,
            ReservationAllocation.location_id,
            func.sum(ReservationAllocation.quantity).label("quantity"),
            func.sum(ReservationAllocation.picked_quantity).label("picked"),
        )
        .where(ReservationAllocation.product_id.in_(product_ids))
        .group_by(ReservationAllocation.product_id, ReservationAllocation.location_id)
    ).subquery()
    invalid = (
        select(InventoryBalance.product_id)
        .outerjoin(
            per_bin,
            (per_bin.c.product_id == InventoryBalance.product_id)
            & (per_bin.c.location_id == InventoryBalance.location_id),
        )
        .where(
            InventoryBalance.product_id.in_(product_ids),
            or_(
                InventoryBalance.reserved != func.coalesce(per_bin.c.quantity, 0),
                InventoryBalance.picked != func.coalesce(per_bin.c.picked, 0),
            ),
        )
        .distinct()
    ).subquery()
    rows = (
        (
            await db.execute(
                select(
                    Product.id,
                    Product.stock,
                    Product.reserved_stock,
                    Product.non_sellable_stock,
                    Product.inventory_initialized,
                    *[func.coalesce(balances.c[name], 0).label(name) for name in FIELDS],
                    func.coalesce(allocations.c.quantity, 0).label("allocated"),
                    func.coalesce(allocations.c.picked, 0).label("allocated_picked"),
                    invalid.c.product_id.label("bad_bin"),
                )
                .outerjoin(balances, balances.c.product_id == Product.id)
                .outerjoin(allocations, allocations.c.product_id == Product.id)
                .outerjoin(invalid, invalid.c.product_id == Product.id)
                .where(Product.id.in_(product_ids))
            )
        )
        .mappings()
        .all()
    )
    if len(rows) != len(set(product_ids)):
        inventory_error("RESOURCE_NOT_FOUND", 404)
    for row in rows:
        if not row["inventory_initialized"]:
            inventory_error("INVENTORY_NOT_INITIALIZED")
        if any(row[name] > MAX_QUANTITY for name in FIELDS):
            inventory_error("INVENTORY_TOTAL_RANGE")
        if (
            row["stock"],
            row["reserved_stock"],
            row["non_sellable_stock"],
            row["reserved"],
            row["picked"],
        ) != (
            row["on_hand"],
            row["reserved"],
            row["non_sellable"],
            row["allocated"],
            row["allocated_picked"],
        ) or row["bad_bin"] is not None:
            inventory_error("INVENTORY_CONSERVATION_FAILED")


def operator_inventory_hash(
    request_hash: str, kind: str, source: InventorySource, order_id: int | None
) -> str:
    """Bind a validated operator body, including versions, independently of later state.

    Derived allocation deltas cannot be reconstructed after dispatch or deletion.
    Existing internal/lifecycle intent hashes deliberately retain their old format.
    """
    if kind not in {
        "receipt",
        "transfer",
        "pick",
        "unpick",
        "relocate",
        "return_receive",
        "return_restock",
        "return_write_off",
    }:
        inventory_error("INPUT_INVALID", 422)
    if not re.fullmatch(r"[0-9a-f]{64}", request_hash):
        inventory_error("INPUT_INVALID", 422)
    return hashlib.sha256(
        json.dumps(
            {
                "format": "operator-v1",
                "request_hash": request_hash,
                "kind": kind,
                "source": source.model_dump(),
                "order_id": order_id,
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()


async def _reject_workflow_operation_reuse(db: AsyncSession, operation_id: UUID) -> None:
    # Return authorization/terminal receipts own the same physical-operation
    # namespace. Read their fixed cross-module contract without importing order
    # models (inventory remains dependency-inward). Stock receipts/inspections
    # already own an inventory_commands row and are covered there.
    if await db.scalar(text("SELECT to_regclass('public.physical_returns') IS NOT NULL")):
        if await db.scalar(
            text(
                "SELECT EXISTS(SELECT 1 FROM physical_returns WHERE creation_operation_id=:operation UNION ALL SELECT 1 FROM return_operations WHERE operation_id=:operation)"
            ),
            {"operation": operation_id},
        ):
            inventory_error("OPERATION_CONFLICT")
    # A proposal/terminal decision already binds this UUID to its own intent.
    # Posting replays are handled first; never reinterpret a workflow key as a
    # fresh physical command when no original posting exists.
    existing = await db.scalar(
        select(StockAdjustmentRequest.id)
        .where(
            or_(
                StockAdjustmentRequest.creation_operation_id == operation_id,
                StockAdjustmentRequest.decision_operation_id == operation_id,
            )
        )
        .limit(1)
    )
    if (
        existing is not None
        or await db.scalar(
            select(InventoryCount.id)
            .where(InventoryCount.creation_operation_id == operation_id)
            .limit(1)
        )
        is not None
    ):
        inventory_error("OPERATION_CONFLICT")


async def assert_inventory_operation_unused(db: AsyncSession, operation_id: UUID) -> None:
    """After authority and UUID locking, refuse another physical workflow's key."""
    if (
        await db.scalar(
            select(InventoryCommand.id).where(InventoryCommand.operation_id == operation_id)
        )
        is not None
    ):
        inventory_error("OPERATION_CONFLICT")
    await _reject_workflow_operation_reuse(db, operation_id)


async def begin_inventory_operator_command(
    db: AsyncSession,
    *,
    operation_id: UUID,
    actor_id: int,
    kind: InventoryCommandKind,
    request_hash: str,
    source: InventorySource,
    order_id: int | None = None,
) -> InventoryResult | None:
    """Fresh authority -> UUID -> exact body replay, before mutable resources."""
    await _authorize(db, actor_id, kind, source)
    await lock_inventory_operation(db, operation_id)
    intent_hash = operator_inventory_hash(request_hash, kind, source, order_id)
    previous = await db.scalar(
        select(InventoryCommand).where(InventoryCommand.operation_id == operation_id)
    )
    if previous is None:
        await _reject_workflow_operation_reuse(db, operation_id)
        return None
    if previous.actor_id != actor_id or previous.request_hash != intent_hash:
        inventory_error("OPERATION_CONFLICT")
    if not previous.completed or previous.result_json is None:
        inventory_error("OPERATION_INCOMPLETE")
    return InventoryResult.model_validate(previous.result_json).model_copy(
        update={"replayed": True}
    )


async def post_inventory_command(
    db: AsyncSession,
    *,
    operation_id: UUID,
    actor_id: int | None,
    kind: InventoryCommandKind,
    request_hash: str,
    source: InventorySource,
    reason_code: str | None,
    reason: str | None,
    deltas: list[BalanceDelta],
    allocation_changes: list[AllocationChange],
    order_id: int | None,
    request_id: str | None,
    reference: str | None = None,
    canonical_operator_request: bool = False,
    authority: BuyerCommerceAuthority | None = None,
) -> InventoryResult:
    """Post once inside the caller's transaction; never commit or deliver remotely.

    Owners that already need order/header locks must first take policy then the
    operation fence. T012 submission prepares those fences before validation.
    Reference is optional internal receipt provenance, not an extra public API.
    """
    if kind not in COMMAND_KINDS or not isinstance(source, InventorySource):
        inventory_error("INPUT_INVALID", 422)
    if not isinstance(request_hash, str) or not re.fullmatch(r"[0-9a-f]{64}", request_hash):
        inventory_error("INPUT_INVALID", 422, "request_hash")
    _identifier(actor_id, optional=True)
    _identifier(order_id, optional=True)
    reason_code = _text(reason_code, 40)
    reason = _text(reason, 500, 10)
    reference = _text(reference, 120)
    request_id = _text(request_id, 64)
    if not isinstance(deltas, list) or not isinstance(allocation_changes, list):
        inventory_error("INPUT_INVALID", 422)
    combined, changed_allocations = _combine(deltas, allocation_changes)
    _validate_kind(kind, source, combined, changed_allocations, order_id)
    profile = await _authorize(db, actor_id, kind, source, authority=authority)
    await lock_inventory_operation(db, operation_id)
    orders, line_ids = {}, []
    buyer_scope = profile is not None and profile.role == "buyer"
    if profile is not None and buyer_scope:
        orders, line_ids = await _lock_order_scope(db, changed_allocations, order_id)
        # A Buyer role gate alone is not an ownership check. Check before replay.
        if not orders or any(order["buyer_id"] != profile.id for order in orders.values()):
            inventory_error("INSUFFICIENT_PERMISSION", 403)
    intent_hash = (
        operator_inventory_hash(request_hash, kind, source, order_id)
        if canonical_operator_request
        else _intent_hash(
            request_hash,
            kind,
            source,
            reason_code,
            reason,
            reference,
            combined,
            changed_allocations,
            order_id,
        )
    )
    previous = await db.scalar(
        select(InventoryCommand).where(InventoryCommand.operation_id == operation_id)
    )
    if previous is not None:
        if previous.actor_id != actor_id or previous.request_hash != intent_hash:
            inventory_error("OPERATION_CONFLICT")
        if not previous.completed or previous.result_json is None:
            inventory_error("OPERATION_INCOMPLETE")
        return InventoryResult.model_validate(previous.result_json).model_copy(
            update={"replayed": True}
        )
    await _reject_workflow_operation_reuse(db, operation_id)
    # Staff/system replay remains readable after an owning order line is removed.
    # New work must still resolve and lock every live ownership row before writes.
    if not buyer_scope:
        orders, line_ids = await _lock_order_scope(db, changed_allocations, order_id)
    if kind != "opening" and any(identity != order_id for identity in orders):
        inventory_error("INVENTORY_ALLOCATION_MISMATCH")
    if source.type == "order_effect":
        if kind == "reserve" and not orders[order_id]["inventory_reservation_active"]:
            inventory_error("INVENTORY_RESERVATION_NOT_OWNED")
        if orders[order_id]["inventory_effect_version"] != source.version:
            inventory_error("VERSION_CONFLICT")
        if (
            await db.scalar(
                select(InventoryCommand.id).where(
                    InventoryCommand.source_type == "order_effect",
                    InventoryCommand.source_id == source.id,
                    InventoryCommand.source_version == source.version,
                )
            )
            is not None
        ):
            inventory_error("OPERATION_CONFLICT")
    tracking = (await get_runtime_values(db)).get("enable_inventory") is True
    owned_completion = (
        kind in {"release", "dispatch"}
        and bool(orders)
        and all(order["inventory_reservation_active"] for order in orders.values())
    )
    # Opening observes a constrained legacy baseline before activation; it is
    # not a receipt or permission to enable operational stock writers.
    if not tracking and not owned_completion and kind != "opening":
        inventory_error("INVENTORY_DISABLED")
    keys = sorted(
        set(combined)
        | {(value["product_id"], key[1]) for key, value in changed_allocations.items()}
    )
    if kind == "opening" and source.id is None:
        inventory_error("INPUT_INVALID", 422, "source")
    opening_ids: set[int] = {source.id} if kind == "opening" and source.id is not None else set()
    product_ids = sorted({key[0] for key in keys} | opening_ids)
    locations = await _lock_locations(db, sorted({key[1] for key in keys}))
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
    for product in products.values():
        if kind != "opening" and not product.inventory_initialized:
            inventory_error("INVENTORY_NOT_INITIALIZED")
    available_before = {product.id: product.available_stock for product in products.values()}
    current = (
        {
            (row.product_id, row.location_id): row
            for row in (
                await db.scalars(
                    select(InventoryBalance)
                    .where(
                        tuple_(InventoryBalance.product_id, InventoryBalance.location_id).in_(keys)
                    )
                    .order_by(InventoryBalance.product_id, InventoryBalance.location_id)
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            ).all()
        }
        if keys
        else {}
    )
    lines = (
        {
            row["id"]: row
            for row in (
                await db.execute(
                    select(_lines)
                    .where(_lines.c.id.in_(line_ids))
                    .order_by(_lines.c.id)
                    .with_for_update()
                )
            ).mappings()
        }
        if line_ids
        else {}
    )
    if len(lines) != len(line_ids) or any(row["order_id"] not in orders for row in lines.values()):
        inventory_error("INVENTORY_ALLOCATION_MISMATCH")
    # All allocations of incoming lines are read under their owning order lock;
    # check the total line demand, including allocations at untouched bins.
    allocations = (
        {
            (row.order_item_id, row.location_id): row
            for row in (
                await db.scalars(
                    select(ReservationAllocation)
                    .where(ReservationAllocation.order_item_id.in_(line_ids))
                    .order_by(
                        ReservationAllocation.order_item_id, ReservationAllocation.location_id
                    )
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            ).all()
        }
        if line_ids
        else {}
    )
    if kind == "opening":
        if product_ids != [source.id] or any(
            not node.is_system_unallocated for node in locations.values()
        ):
            inventory_error("INVENTORY_BASELINE_MISMATCH")
        assert source.id is not None
        product = products[source.id]
        existing = await db.scalar(
            select(InventoryBalance.product_id)
            .where(InventoryBalance.product_id == product.id)
            .limit(1)
        )
        if product.inventory_initialized or existing is not None or allocations:
            inventory_error("INVENTORY_BASELINE_MISMATCH")
        totals = [sum(delta[name] for delta in combined.values()) for name in FIELDS]
        if (
            source.version != product.inventory_unit_version
            or totals[:3] != [product.stock, product.reserved_stock, product.non_sellable_stock]
            or any(not order["inventory_reservation_active"] for order in orders.values())
        ):
            inventory_error("INVENTORY_BASELINE_MISMATCH")
    final_balances = {}
    product_deltas = defaultdict(lambda: dict.fromkeys(FIELDS, 0))
    for key in keys:
        delta = combined.get(key, dict.fromkeys(FIELDS, 0))
        row = current.get(key)
        expected_version = delta.get("expected_version")
        if source.type not in {"opening", "order_effect"} and expected_version is None:
            inventory_error("INPUT_INVALID", 422, "expected_version")
        if expected_version is not None and expected_version != (row.version if row else 0):
            inventory_error("VERSION_CONFLICT")
        final = {name: (getattr(row, name) if row else 0) + delta[name] for name in FIELDS}
        _validate_balance(final)
        if any(delta[name] for name in FIELDS) and row is not None and row.version == MAX_QUANTITY:
            inventory_error("INVENTORY_TOTAL_RANGE")
        final_balances[key] = final
        for name in FIELDS:
            product_deltas[key[0]][name] += delta[name]
    final_allocations = {}
    line_quantities = defaultdict(int)
    for (line, _), row in allocations.items():
        line_quantities[line] += row.quantity
    for key, change in changed_allocations.items():
        line = lines[key[0]]
        product = products[change["product_id"]]
        row = allocations.get(key)
        if (
            line["product_id"] != product.id
            or change["inventory_unit_version"] != product.inventory_unit_version
            or (
                row is not None
                and (
                    row.product_id != product.id
                    or row.inventory_unit_version != product.inventory_unit_version
                )
            )
        ):
            inventory_error("INVENTORY_ALLOCATION_MISMATCH")
        if kind in {"pick", "unpick", "relocate"} and (
            line["price_unit"],
            line["pieces_per_unit"],
            line["custom_unit_label"],
        ) != (product.price_unit, product.pieces_per_unit, product.custom_unit_label):
            inventory_error("INVENTORY_ALLOCATION_MISMATCH")
        quantity = (row.quantity if row else 0) + change["quantity_delta"]
        picked = (row.picked_quantity if row else 0) + change["picked_delta"]
        if not 0 <= picked <= quantity <= MAX_QUANTITY:
            inventory_error("INVENTORY_ALLOCATION_MISMATCH")
        final_allocations[key] = (quantity, picked)
        line_quantities[key[0]] += change["quantity_delta"]
    if any(quantity > lines[line]["quantity"] for line, quantity in line_quantities.items()):
        inventory_error("INVENTORY_ALLOCATION_MISMATCH")
    for product_id, product in products.items():
        change = product_deltas[product_id]
        if kind != "opening":
            _validate_balance(
                {
                    "on_hand": product.stock + change["on_hand"],
                    "reserved": product.reserved_stock + change["reserved"],
                    "non_sellable": product.non_sellable_stock + change["non_sellable"],
                    "picked": 0,
                }
            )
    before_balances = {
        key: {name: getattr(current[key], name) if key in current else 0 for name in FIELDS}
        for key in keys
    }
    effective = {
        key: delta for key, delta in combined.items() if any(delta[name] for name in FIELDS)
    }
    effective_allocations = {
        key: change
        for key, change in changed_allocations.items()
        if change["quantity_delta"] or change["picked_delta"]
    }
    changed = bool(effective or effective_allocations or kind == "opening")
    command = InventoryCommand(
        operation_id=operation_id,
        request_hash=intent_hash,
        kind=kind,
        actor_id=actor_id,
        operator_id=None,
        source_type=source.type,
        source_id=source.id,
        source_version=source.version,
        reason_code=reason_code,
        reason=reason,
        reference=reference,
        request_id=request_id,
        completed=False,
    )
    db.add(command)
    # Persist an incomplete command before business writes. Even if a caller
    # wrongly swallows a later audit exception, deferred completion rejects commit.
    await db.flush()
    for key, delta in effective.items():
        row = current.get(key)
        if row is None:
            row = InventoryBalance(
                product_id=key[0], location_id=key[1], version=1, **final_balances[key]
            )
            db.add(row)
            current[key] = row
        else:
            for name, value in final_balances[key].items():
                setattr(row, name, value)
            row.version += 1
    for product_id, product in products.items():
        if kind == "opening":
            product.inventory_initialized = True
        else:
            product.stock += product_deltas[product_id]["on_hand"]
            product.reserved_stock += product_deltas[product_id]["reserved"]
            product.non_sellable_stock += product_deltas[product_id]["non_sellable"]
    # The composite allocation FK requires balances to exist before insertion.
    await db.flush()
    if changed:
        await record_low_stock_crossings(
            db,
            command_id=command.id,
            products=products,
            available_before=available_before,
            tracking_enabled=tracking,
            command_kind=kind,
        )
    for key, change in effective_allocations.items():
        row = allocations.get(key)
        quantity, picked = final_allocations[key]
        if quantity == 0:
            if row is not None:
                await db.delete(row)
        elif row is None:
            db.add(
                ReservationAllocation(
                    order_item_id=key[0],
                    location_id=key[1],
                    product_id=change["product_id"],
                    quantity=quantity,
                    picked_quantity=picked,
                    inventory_unit_version=change["inventory_unit_version"],
                )
            )
        else:
            row.quantity = quantity
            row.picked_quantity = picked
    await db.flush()
    attributed = bool(changed_allocations) and all(
        "on_hand_delta" in change for change in changed_allocations.values()
    )
    movement_rows = []
    if attributed:
        running = {key: dict(value) for key, value in before_balances.items()}
        for (line, where), change in effective_allocations.items():
            key = (change["product_id"], where)
            delta = {
                "on_hand": change["on_hand_delta"],
                "reserved": change["quantity_delta"],
                "non_sellable": 0,
                "picked": change["picked_delta"],
            }
            for name in FIELDS:
                running[key][name] += delta[name]
            _validate_balance(running[key])
            movement_rows.append((key, delta, dict(running[key]), line))
    else:
        for key, delta in effective.items():
            involved = [
                line
                for (line, where), change in effective_allocations.items()
                if where == key[1] and change["product_id"] == key[0]
            ]
            movement_rows.append(
                (key, delta, final_balances[key], involved[0] if len(involved) == 1 else None)
            )
    for entry, (key, delta, after, line) in enumerate(movement_rows, start=1):
        product = products[key[0]]
        db.add(
            StockMovement(
                command_id=command.id,
                entry_no=entry,
                product_id=key[0],
                location_id=key[1],
                order_id=order_id,
                order_item_id_snapshot=line,
                **{f"delta_{name}": delta[name] for name in FIELDS},
                **{f"after_{name}": after[name] for name in FIELDS},
                price_unit=product.price_unit,
                pieces_per_unit=product.pieces_per_unit,
                custom_unit_label=product.custom_unit_label,
                inventory_unit_version=product.inventory_unit_version,
            )
        )
    await db.flush()
    await assert_inventory_totals(db, product_ids)
    if changed:
        await record_event(
            db,
            event_type="inventory_command_posted",
            actor_id=actor_id,
            target_type="inventory_command",
            target_id=command.id,
            request_id=request_id,
            new={"kind": kind, "product_ids": product_ids, "movement_count": len(movement_rows)},
            reason=reason,
        )
        await db.flush()
    result = InventoryResult(
        id=str(command.id),
        operation_id=operation_id,
        kind=kind,
        status="recorded" if changed else "noop",
        replayed=False,
        version=source.version if source.type == "order_effect" else None,
        created_at=command.created_at,
        balances=[
            InventoryBalanceResult(
                product_id=str(key[0]),
                location_id=str(key[1]),
                **{name: getattr(row, name) for name in FIELDS},
                available=row.on_hand - row.reserved - row.non_sellable,
                version=row.version,
                price_unit=products[key[0]].price_unit,
                pieces_per_unit=products[key[0]].pieces_per_unit,
                custom_unit_label=products[key[0]].custom_unit_label,
                inventory_unit_version=products[key[0]].inventory_unit_version,
            )
            for key, row in sorted(current.items())
        ],
        products=[
            InventoryProductResult(
                product_id=str(product.id),
                stock=product.stock,
                reserved_stock=product.reserved_stock,
                non_sellable_stock=product.non_sellable_stock,
                available_stock=product.available_stock,
                inventory_initialized=product.inventory_initialized,
                inventory_unit_version=product.inventory_unit_version,
            )
            for product in products.values()
        ],
    )
    command.result_json = result.model_dump(mode="json")
    command.completed = True
    await db.flush()
    if changed:
        # Transactional and deliberately payload-free: consumers refetch only
        # their authorized stock views after the caller commits.
        await publish_stock_invalidation(db)
    return result


def _validate_balance(values) -> None:
    if any(not 0 <= values[name] <= MAX_QUANTITY for name in FIELDS):
        inventory_error("INVENTORY_TOTAL_RANGE")
    if values["on_hand"] < values["reserved"] + values["non_sellable"]:
        inventory_error("INSUFFICIENT_FREE_STOCK")
    if values["picked"] > values["reserved"]:
        inventory_error("PICK_EXCEEDS_ALLOCATION")
