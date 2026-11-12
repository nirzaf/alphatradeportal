"""Immutable proposals and independently approved, atomic stock corrections."""

import hashlib
import json
from typing import Any, NoReturn, cast
from uuid import uuid4

from app.modules.catalog.public import Product
from app.modules.inventory.adjustment_schemas import (
    AdjustmentCancel,
    AdjustmentCreate,
    AdjustmentDecision,
    AdjustmentLineOut,
    AdjustmentOut,
    AdjustmentPage,
    AdjustmentReason,
    AdjustmentSummary,
)
from app.modules.inventory.ledger_models import InventoryBalance
from app.modules.inventory.ledger_schemas import BalanceDelta, InventorySource
from app.modules.inventory.ledger_service import (
    MAX_QUANTITY,
    _authorize,
    _lock_locations,
    assert_inventory_operation_unused,
    assert_inventory_totals,
    lock_inventory_operation,
    post_inventory_command,
)
from app.modules.inventory.location_service import authorize_locations
from app.modules.inventory.models import StockAdjustment
from app.modules.inventory.workflow_models import (
    StockAdjustmentRequest,
    StockAdjustmentRequestLine,
)
from app.platform.auth.identity import AuthenticatedUser
from app.platform.inventory_hooks import (
    ReviewedAdjustment,
    ReviewedAdjustmentReceipt,
)
from app.platform.observability.audit import record_event
from app.platform.settings.runtime_values import get_runtime_values
from fastapi import HTTPException
from sqlalchemy import func, or_, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession


def adjustment_error(code: str, status: int = 409, *, row: int | None = None) -> NoReturn:
    detail: dict[str, str | int] = {"code": code}
    if row is not None:
        detail["row"] = row
    raise HTTPException(status, detail=detail)


def _validate_adjustment_lines(body: AdjustmentCreate) -> None:
    keys: set[tuple[int, int]] = set()
    for index, line in enumerate(body.lines, 1):
        key = (int(line.product_id), int(line.location_id))
        if key in keys:
            adjustment_error("DUPLICATE_LINE", 422, row=index)
        keys.add(key)
    for index, line in enumerate(body.lines, 1):
        if line.delta_on_hand == line.delta_non_sellable == 0:
            adjustment_error("INPUT_INVALID", 422, row=index)
    for index, line in enumerate(body.lines, 1):
        if (
            body.reason_code == "restock"
            and (line.delta_on_hand != 0 or line.delta_non_sellable >= 0)
        ) or (
            body.reason_code == "write_off"
            and (line.delta_on_hand >= 0 or line.delta_on_hand != line.delta_non_sellable)
        ):
            adjustment_error("INPUT_INVALID", 422, row=index)


def _review_adjustment_lines(body: AdjustmentCreate, products: dict, balances: dict) -> list[dict]:
    projected = {
        product.id: [product.stock, product.non_sellable_stock] for product in products.values()
    }
    snapshots = []
    for index, line in sorted(
        enumerate(body.lines, 1),
        key=lambda item: (int(item[1].product_id), int(item[1].location_id)),
    ):
        product_id, location_id = int(line.product_id), int(line.location_id)
        product = products[product_id]
        balance = balances.get((product_id, location_id))
        if line.expected_balance_version != (balance.version if balance else 0):
            adjustment_error("VERSION_CONFLICT", row=index)
        hand, reserved, non_sellable, picked = (
            getattr(balance, field) if balance else 0
            for field in ("on_hand", "reserved", "non_sellable", "picked")
        )
        after_hand = hand + line.delta_on_hand
        after_non_sellable = non_sellable + line.delta_non_sellable
        if (
            not 0 <= after_hand <= MAX_QUANTITY
            or not 0 <= after_non_sellable <= MAX_QUANTITY
            or after_hand < reserved + after_non_sellable
        ):
            adjustment_error("INVENTORY_CONSERVATION_VIOLATION", row=index)
        projected[product_id][0] += line.delta_on_hand
        projected[product_id][1] += line.delta_non_sellable
        snapshots.append(
            {
                "product_id": product_id,
                "location_id": location_id,
                "delta_on_hand": line.delta_on_hand,
                "delta_non_sellable": line.delta_non_sellable,
                "expected_balance_version": line.expected_balance_version,
                "expected_unit_version": product.inventory_unit_version,
                "baseline_on_hand": hand,
                "baseline_reserved": reserved,
                "baseline_non_sellable": non_sellable,
                "baseline_picked": picked,
                "price_unit": product.price_unit,
                "pieces_per_unit": product.pieces_per_unit,
                "custom_unit_label": product.custom_unit_label,
            }
        )
    if any(
        not 0 <= hand <= MAX_QUANTITY
        or not 0 <= non_sellable <= MAX_QUANTITY
        or hand < products[identity].reserved_stock + non_sellable
        for identity, (hand, non_sellable) in projected.items()
    ):
        adjustment_error("INVENTORY_TOTAL_RANGE")
    return snapshots


async def _creation_receipt(
    db: AsyncSession, request: StockAdjustmentRequest, *, replayed: bool
) -> AdjustmentOut:
    lines = (
        await db.scalars(
            select(StockAdjustmentRequestLine)
            .where(StockAdjustmentRequestLine.request_id == request.id)
            .order_by(StockAdjustmentRequestLine.product_id, StockAdjustmentRequestLine.location_id)
        )
    ).all()
    # Only immutable creation facts: later decisions must not rewrite the original
    # successful proposal response, nor substitute current names or unit metadata.
    return AdjustmentOut(
        id=str(request.id),
        status="submitted",
        version=1,
        reason_code=cast(AdjustmentReason, request.reason_code),
        reason=request.reason,
        created_by=str(request.created_by),
        created_at=request.created_at,
        operation_id=request.creation_operation_id,
        replayed=replayed,
        lines=[
            AdjustmentLineOut(
                product_id=str(line.product_id),
                location_id=str(line.location_id),
                delta_on_hand=line.delta_on_hand,
                delta_non_sellable=line.delta_non_sellable,
                expected_balance_version=line.expected_balance_version,
                expected_unit_version=line.expected_unit_version,
                baseline_on_hand=line.baseline_on_hand,
                baseline_reserved=line.baseline_reserved,
                baseline_non_sellable=line.baseline_non_sellable,
                baseline_picked=line.baseline_picked,
                preview_on_hand=line.baseline_on_hand + line.delta_on_hand,
                preview_non_sellable=line.baseline_non_sellable + line.delta_non_sellable,
                preview_available=line.baseline_on_hand
                + line.delta_on_hand
                - line.baseline_reserved
                - line.baseline_non_sellable
                - line.delta_non_sellable,
                price_unit=line.price_unit,
                pieces_per_unit=line.pieces_per_unit,
                custom_unit_label=line.custom_unit_label,
            )
            for line in lines
        ],
    )


async def propose_adjustment(
    db: AsyncSession,
    actor: AuthenticatedUser,
    body: AdjustmentCreate,
    *,
    request_id: str | None = None,
    source_plan_id: int | None = None,
    expected_unit_versions: dict[int, int] | None = None,
    expected_skus: dict[int, str] | None = None,
) -> AdjustmentOut:
    # This inventory operator action has no ledger kind/effect. The existing
    # authorization owner selects inventory.adjust and validates fresh identity,
    # support prohibition, live session, OTP/elevation and prerequisites.
    await _authorize(db, actor.id, "adjustment_proposal", InventorySource(type="manual"))
    keys = [(int(line.product_id), int(line.location_id)) for line in body.lines]
    lines = sorted(body.lines, key=lambda line: (int(line.product_id), int(line.location_id)))
    if source_plan_id is not None and (type(source_plan_id) is not int or source_plan_id <= 0):
        adjustment_error("INPUT_INVALID", 422)
    if (source_plan_id is None) != (expected_unit_versions is None) or (source_plan_id is None) != (
        expected_skus is None
    ):
        adjustment_error("INPUT_INVALID", 422)
    hash_input: dict[str, Any] = {
        "action": "propose_adjustment",
        "reason_code": body.reason_code,
        "reason": body.reason,
        "lines": [line.model_dump() for line in lines],
    }
    if source_plan_id is not None:
        hash_input["source_plan_id"] = source_plan_id
        hash_input["expected_unit_versions"] = expected_unit_versions
        hash_input["expected_skus"] = expected_skus
    request_hash = hashlib.sha256(
        json.dumps(
            hash_input,
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    await lock_inventory_operation(db, body.operation_id)
    await _authorize(db, actor.id, "adjustment_proposal", InventorySource(type="manual"))
    previous = await db.scalar(
        select(StockAdjustmentRequest)
        .where(
            or_(
                StockAdjustmentRequest.creation_operation_id == body.operation_id,
                StockAdjustmentRequest.decision_operation_id == body.operation_id,
            )
        )
        .with_for_update()
    )
    if previous is not None:
        if (
            previous.creation_operation_id != body.operation_id
            or previous.created_by != actor.id
            or previous.creation_request_hash != request_hash
            or previous.source_plan_id != source_plan_id
        ):
            adjustment_error("OPERATION_CONFLICT")
        return await _creation_receipt(db, previous, replayed=True)
    await assert_inventory_operation_unused(db, body.operation_id)
    _validate_adjustment_lines(body)
    if not (await get_runtime_values(db)).get("enable_inventory", False):
        adjustment_error("INVENTORY_DISABLED")
    request = StockAdjustmentRequest(
        created_by=actor.id,
        reason_code=body.reason_code,
        reason=body.reason,
        creation_operation_id=body.operation_id,
        creation_request_hash=request_hash,
        source_plan_id=source_plan_id,
    )
    db.add(request)
    await db.flush()  # Fresh header precedes location/product locks; caller owns rollback.
    await _lock_locations(db, sorted({key[1] for key in keys}))
    product_ids = sorted({key[0] for key in keys})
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
        adjustment_error("RESOURCE_NOT_FOUND", 404)
    if any(not product.active for product in products.values()):
        adjustment_error("PRODUCT_INACTIVE")
    if any(not product.inventory_initialized for product in products.values()):
        adjustment_error("INVENTORY_NOT_INITIALIZED")
    if expected_unit_versions is not None and (
        set(expected_unit_versions) != set(product_ids)
        or any(
            products[identity].inventory_unit_version != version
            for identity, version in expected_unit_versions.items()
        )
    ):
        adjustment_error("VERSION_CONFLICT")
    if expected_skus is not None and (
        set(expected_skus) != set(product_ids)
        or any(products[identity].sku != sku for identity, sku in expected_skus.items())
    ):
        adjustment_error("VERSION_CONFLICT")
    balances = {
        (balance.product_id, balance.location_id): balance
        for balance in (
            await db.scalars(
                select(InventoryBalance)
                .where(tuple_(InventoryBalance.product_id, InventoryBalance.location_id).in_(keys))
                .order_by(InventoryBalance.product_id, InventoryBalance.location_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
    }
    await _authorize(db, actor.id, "adjustment_proposal", InventorySource(type="manual"))
    await assert_inventory_totals(db, product_ids)
    snapshots = _review_adjustment_lines(body, products, balances)
    db.add_all([StockAdjustmentRequestLine(request_id=request.id, **item) for item in snapshots])
    await db.flush()
    await record_event(
        db,
        event_type="inventory_adjustment_proposed",
        actor_id=actor.id,
        target_type="stock_adjustment_request",
        target_id=request.id,
        new={
            "reason_code": body.reason_code,
            "line_count": len(lines),
            **({"source_plan_id": str(source_plan_id)} if source_plan_id is not None else {}),
        },
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return await _creation_receipt(db, request, replayed=False)


async def submit_adjustment_plan(
    db: AsyncSession,
    actor: AuthenticatedUser,
    intent: ReviewedAdjustment,
    *,
    source_plan_id: int,
    request_id: str | None,
) -> ReviewedAdjustmentReceipt:
    units: dict[int, int] = {}
    skus: dict[int, str] = {}
    lines = []
    for line in intent.lines:
        product_id = int(line.product_id)
        if product_id in units and (
            units[product_id] != line.expected_unit_version or skus[product_id] != line.expected_sku
        ):
            adjustment_error("INPUT_INVALID", 422)
        units[product_id] = line.expected_unit_version
        skus[product_id] = line.expected_sku
        lines.append(
            {
                "product_id": line.product_id,
                "location_id": line.location_id,
                "expected_balance_version": line.expected_balance_version,
                "delta_on_hand": line.delta_on_hand,
                "delta_non_sellable": line.delta_non_sellable,
            }
        )
    body = AdjustmentCreate.model_validate(
        {
            "operation_id": str(intent.operation_id),
            "reason_code": intent.reason_code,
            "reason": intent.reason,
            "lines": lines,
        }
    )
    result = await propose_adjustment(
        db,
        actor,
        body,
        request_id=request_id,
        source_plan_id=source_plan_id,
        expected_unit_versions=units,
        expected_skus=skus,
    )
    return ReviewedAdjustmentReceipt(proposal_id=result.id, status="submitted")


async def preview_adjustment_plan(db: AsyncSession, actor_id: int, intent: dict) -> list[dict]:
    """Review the exact proposal rules without creating a proposal, audit or balance change."""
    body = AdjustmentCreate.model_validate({**intent, "operation_id": str(uuid4())})
    await _authorize(db, actor_id, "adjustment_proposal", InventorySource(type="manual"))
    _validate_adjustment_lines(body)
    if not (await get_runtime_values(db)).get("enable_inventory", False):
        adjustment_error("INVENTORY_DISABLED")
    keys = [(int(line.product_id), int(line.location_id)) for line in body.lines]
    await _lock_locations(db, sorted({location for _, location in keys}))
    product_ids = sorted({product for product, _ in keys})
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
        adjustment_error("RESOURCE_NOT_FOUND", 404)
    if any(not product.active for product in products.values()):
        adjustment_error("PRODUCT_INACTIVE")
    if any(not product.inventory_initialized for product in products.values()):
        adjustment_error("INVENTORY_NOT_INITIALIZED")
    balances = {
        (balance.product_id, balance.location_id): balance
        for balance in (
            await db.scalars(
                select(InventoryBalance)
                .where(tuple_(InventoryBalance.product_id, InventoryBalance.location_id).in_(keys))
                .order_by(InventoryBalance.product_id, InventoryBalance.location_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
    }
    await assert_inventory_totals(db, product_ids)
    snapshots = {
        (item["product_id"], item["location_id"]): item
        for item in _review_adjustment_lines(body, products, balances)
    }
    rows = []
    for index, line in enumerate(body.lines, 1):
        product = products[int(line.product_id)]
        item = snapshots[(int(line.product_id), int(line.location_id))]
        before = {
            "on_hand": item["baseline_on_hand"],
            "reserved": item["baseline_reserved"],
            "non_sellable": item["baseline_non_sellable"],
            "picked": item["baseline_picked"],
            "available": item["baseline_on_hand"]
            - item["baseline_reserved"]
            - item["baseline_non_sellable"],
            "price_unit": item["price_unit"],
            "pieces_per_unit": item["pieces_per_unit"],
            "custom_unit_label": item["custom_unit_label"],
        }
        after = {
            **before,
            "on_hand": item["baseline_on_hand"] + line.delta_on_hand,
            "non_sellable": item["baseline_non_sellable"] + line.delta_non_sellable,
            "available": item["baseline_on_hand"]
            + line.delta_on_hand
            - item["baseline_reserved"]
            - item["baseline_non_sellable"]
            - line.delta_non_sellable,
        }
        rows.append(
            {
                "row_number": index,
                "source_row_number": index,
                "action": "inventory_proposal",
                "product_id": product.id,
                "resolved_sku": product.sku,
                "expected_updated_at": product.updated_at,
                "expected_inventory_unit_version": product.inventory_unit_version,
                "intended_json": line.model_dump(),
                "diff_json": {"balance": {"before": before, "after": after}},
                "errors_json": [],
            }
        )
    return rows


def _decision_values(request: StockAdjustmentRequest, *, replayed: bool = False) -> dict:
    return {
        "status": request.status,
        "version": request.version,
        "replayed": replayed,
        "decided_by": str(request.decided_by) if request.decided_by is not None else None,
        "decision_reason": request.decision_reason,
        "decided_at": request.decided_at,
        "command_id": str(request.command_id) if request.command_id is not None else None,
        "decision_operation_id": request.decision_operation_id,
    }


async def _current_result(
    db: AsyncSession, request: StockAdjustmentRequest, *, replayed: bool = False
) -> AdjustmentOut:
    original = await _creation_receipt(db, request, replayed=replayed)
    return original.model_copy(update=_decision_values(request, replayed=replayed))


async def read_adjustment(
    db: AsyncSession, actor: AuthenticatedUser, identity: int
) -> AdjustmentOut:
    await authorize_locations(db, actor)
    request = await db.get(StockAdjustmentRequest, identity, populate_existing=True)
    if request is None:
        adjustment_error("RESOURCE_NOT_FOUND", 404)
    return await _current_result(db, request)


async def read_adjustments(
    db: AsyncSession,
    actor: AuthenticatedUser,
    *,
    status: str = "submitted",
    page: int = 1,
    limit: int = 25,
) -> AdjustmentPage:
    await authorize_locations(db, actor)
    if (
        status not in {"all", "submitted", "applied", "rejected", "cancelled"}
        or not 1 <= page <= 2147483647
        or not 1 <= limit <= 100
    ):
        adjustment_error("INPUT_INVALID", 422)
    query = select(StockAdjustmentRequest)
    if status != "all":
        query = query.where(StockAdjustmentRequest.status == status)
    total = await db.scalar(select(func.count()).select_from(query.subquery()))
    headers = (
        await db.scalars(
            query.order_by(
                StockAdjustmentRequest.created_at.desc(), StockAdjustmentRequest.id.desc()
            )
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    counts = (
        {
            int(row[0]): int(row[1])
            for row in (
                await db.execute(
                    select(StockAdjustmentRequestLine.request_id, func.count())
                    .where(
                        StockAdjustmentRequestLine.request_id.in_([header.id for header in headers])
                    )
                    .group_by(StockAdjustmentRequestLine.request_id)
                )
            ).all()
        }
        if headers
        else {}
    )
    return AdjustmentPage(
        rows=[
            AdjustmentSummary.model_validate(
                {
                    "id": str(header.id),
                    "reason_code": header.reason_code,
                    "reason": header.reason,
                    "created_by": str(header.created_by),
                    "created_at": header.created_at,
                    "operation_id": header.creation_operation_id,
                    "line_count": counts.get(header.id, 0),
                    **_decision_values(header),
                }
            )
            for header in headers
        ],
        total_count=total or 0,
        page=page,
        limit=limit,
    )


async def _finish_adjustment(
    db: AsyncSession,
    actor: AuthenticatedUser,
    identity: int,
    body: AdjustmentCancel,
    *,
    action: str,
    request_id: str | None,
) -> AdjustmentOut:
    source = InventorySource(type="adjustment", id=identity, version=body.expected_version)
    await _authorize(
        db, actor.id, "adjustment_proposal" if action == "cancel" else "adjustment", source
    )
    await lock_inventory_operation(db, body.operation_id)
    request_hash = hashlib.sha256(
        json.dumps(
            {
                "action": action,
                "id": str(identity),
                **body.model_dump(mode="json", exclude={"operation_id"}),
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    prior = await db.scalar(
        select(StockAdjustmentRequest)
        .where(
            or_(
                StockAdjustmentRequest.creation_operation_id == body.operation_id,
                StockAdjustmentRequest.decision_operation_id == body.operation_id,
            )
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if prior is not None:
        if (
            prior.decision_operation_id != body.operation_id
            or prior.id != identity
            or prior.decided_by != actor.id
            or prior.decision_request_hash != request_hash
        ):
            adjustment_error("OPERATION_CONFLICT")
        if action in {"apply", "reject"} and prior.created_by == actor.id:
            adjustment_error("SELF_APPROVAL_FORBIDDEN")
        return await _current_result(db, prior, replayed=True)
    await assert_inventory_operation_unused(db, body.operation_id)
    request = await db.scalar(
        select(StockAdjustmentRequest)
        .where(StockAdjustmentRequest.id == identity)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if request is None:
        adjustment_error("RESOURCE_NOT_FOUND", 404)
    if request.status != "submitted":
        adjustment_error("ADJUSTMENT_TERMINAL")
    if request.version != body.expected_version:
        adjustment_error("VERSION_CONFLICT")
    if action == "cancel" and request.created_by != actor.id:
        adjustment_error("INSUFFICIENT_PERMISSION", 403)
    if action in {"apply", "reject"} and request.created_by == actor.id:
        adjustment_error("SELF_APPROVAL_FORBIDDEN")
    decided_at = await db.scalar(select(func.clock_timestamp()))
    if action == "apply":
        lines = (
            await db.scalars(
                select(StockAdjustmentRequestLine)
                .where(StockAdjustmentRequestLine.request_id == identity)
                .order_by(
                    StockAdjustmentRequestLine.product_id, StockAdjustmentRequestLine.location_id
                )
            )
        ).all()
        try:
            await _lock_locations(db, sorted({line.location_id for line in lines}))
        except HTTPException as error:
            raise HTTPException(409, detail={"code": "ADJUSTMENT_BASELINE_CHANGED"}) from error
        products = {
            product.id: product
            for product in (
                await db.scalars(
                    select(Product)
                    .where(Product.id.in_([line.product_id for line in lines]))
                    .order_by(Product.id)
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            ).all()
        }
        keys = [(line.product_id, line.location_id) for line in lines]
        balances = {
            (balance.product_id, balance.location_id): balance
            for balance in (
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
        for index, line in enumerate(lines, 1):
            product = products.get(line.product_id)
            balance = balances.get((line.product_id, line.location_id))
            baseline = (
                line.baseline_on_hand,
                line.baseline_reserved,
                line.baseline_non_sellable,
                line.baseline_picked,
            )
            current = tuple(
                getattr(balance, key) if balance else 0
                for key in ("on_hand", "reserved", "non_sellable", "picked")
            )
            if (
                product is None
                or not product.active
                or not product.inventory_initialized
                or product.inventory_unit_version != line.expected_unit_version
                or (product.price_unit, product.pieces_per_unit, product.custom_unit_label)
                != (line.price_unit, line.pieces_per_unit, line.custom_unit_label)
                or (balance.version if balance else 0) != line.expected_balance_version
                or current != baseline
            ):
                adjustment_error("ADJUSTMENT_BASELINE_CHANGED", row=index)
        result = await post_inventory_command(
            db,
            operation_id=body.operation_id,
            actor_id=actor.id,
            kind="adjustment",
            request_hash=request_hash,
            source=source,
            reason_code=request.reason_code,
            reason=body.reason,
            deltas=[
                BalanceDelta(
                    product_id=line.product_id,
                    location_id=line.location_id,
                    on_hand=line.delta_on_hand,
                    non_sellable=line.delta_non_sellable,
                    expected_version=line.expected_balance_version,
                )
                for line in lines
            ],
            allocation_changes=[],
            order_id=None,
            request_id=request_id[:64] if request_id else None,
        )
        db.add_all(
            [
                StockAdjustment(
                    product_id=line.product_id,
                    location_id=line.location_id,
                    command_id=int(result.id),
                    delta=line.delta_on_hand,
                    delta_non_sellable=line.delta_non_sellable,
                    reason_code=request.reason_code,
                    actor_id=actor.id,
                    notes=request.reason,
                )
                for line in lines
            ]
        )
        request.command_id = int(result.id)
    request.status = {"apply": "applied", "reject": "rejected", "cancel": "cancelled"}[action]
    request.version += 1
    request.decided_by = actor.id
    request.decision_reason = body.reason
    request.decided_at = decided_at
    request.decision_operation_id = body.operation_id
    request.decision_request_hash = request_hash
    await db.flush()
    await record_event(
        db,
        event_type=f"inventory_adjustment_{request.status}",
        actor_id=actor.id,
        target_type="stock_adjustment_request",
        target_id=identity,
        new={"version": request.version, "command_id": request.command_id},
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return await _current_result(db, request)


async def decide_adjustment(
    db: AsyncSession,
    actor: AuthenticatedUser,
    identity: int,
    body: AdjustmentDecision,
    *,
    request_id: str | None = None,
) -> AdjustmentOut:
    return await _finish_adjustment(
        db, actor, identity, body, action=body.decision, request_id=request_id
    )


async def cancel_adjustment(
    db: AsyncSession,
    actor: AuthenticatedUser,
    identity: int,
    body: AdjustmentCancel,
    *,
    request_id: str | None = None,
) -> AdjustmentOut:
    return await _finish_adjustment(
        db, actor, identity, body, action="cancel", request_id=request_id
    )
