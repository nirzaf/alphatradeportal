"""Versioned counts and independently approved, atomic variance reconciliation."""

import hashlib
import json
from typing import NoReturn, cast

from app.modules.catalog.public import Product
from app.modules.inventory.count_schemas import (
    CountCancel,
    CountCreate,
    CountDecision,
    CountHeaderOut,
    CountLineOut,
    CountOut,
    CountPage,
    CountRecord,
    CountStatus,
    CountSubmit,
    CountSummary,
)
from app.modules.inventory.ledger_models import InventoryBalance, InventoryCommand
from app.modules.inventory.ledger_schemas import BalanceDelta, InventorySource
from app.modules.inventory.ledger_service import (
    MAX_QUANTITY,
    _authorize,
    _lock_locations,
    _reject_workflow_operation_reuse,
    assert_inventory_operation_unused,
    assert_inventory_totals,
    lock_inventory_operation,
    post_inventory_command,
)
from app.modules.inventory.location_models import InventoryLocation
from app.modules.inventory.location_service import authorize_locations
from app.modules.inventory.models import StockAdjustment
from app.modules.inventory.workflow_models import (
    InventoryCount,
    InventoryCountLine,
)
from app.platform.auth.identity import AuthenticatedUser
from app.platform.observability.audit import record_event
from app.platform.settings.runtime_values import get_runtime_values
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession


def count_error(code: str, status: int = 409, *, row: int | None = None) -> NoReturn:
    raise HTTPException(status, detail={"code": code, **({"row": row} if row is not None else {})})


def _header(header: InventoryCount, *, original=False, replayed=False) -> CountHeaderOut:
    return CountHeaderOut(
        id=str(header.id),
        location_id=str(header.location_id),
        status=cast(CountStatus, header.status) if not original else "open",
        version=1 if original else header.version,
        created_by=str(header.created_by),
        counted_by=str(header.counted_by)
        if not original and header.counted_by is not None
        else None,
        approved_by=str(header.approved_by)
        if not original and header.approved_by is not None
        else None,
        reason=header.reason,
        decision_reason=header.decision_reason if not original else None,
        command_id=str(header.command_id)
        if not original and header.command_id is not None
        else None,
        operation_id=header.creation_operation_id,
        created_at=header.created_at,
        submitted_at=header.submitted_at if not original else None,
        applied_at=header.applied_at if not original else None,
        replayed=replayed,
    )


def _response(
    header: InventoryCount,
    lines: list[InventoryCountLine],
    *,
    original=False,
    replayed=False,
    labels: dict[int, tuple[str, str]] | None = None,
) -> CountOut:
    result = []
    for line in lines:
        sellable = None if original else line.counted_sellable
        non_sellable = None if original else line.counted_non_sellable
        hand = (
            sellable + non_sellable if sellable is not None and non_sellable is not None else None
        )
        result.append(
            CountLineOut(
                sku=labels[line.product_id][0] if labels and line.product_id in labels else None,
                product_name=labels[line.product_id][1]
                if labels and line.product_id in labels
                else None,
                product_id=str(line.product_id),
                baseline_on_hand=line.baseline_on_hand,
                baseline_reserved=line.baseline_reserved,
                baseline_non_sellable=line.baseline_non_sellable,
                baseline_picked=line.baseline_picked,
                baseline_version=line.baseline_version,
                inventory_unit_version=line.inventory_unit_version,
                price_unit=line.price_unit,
                pieces_per_unit=line.pieces_per_unit,
                custom_unit_label=line.custom_unit_label,
                counted_sellable=sellable,
                counted_non_sellable=non_sellable,
                counted_on_hand=hand,
                delta_on_hand=hand - line.baseline_on_hand if hand is not None else None,
                delta_non_sellable=non_sellable - line.baseline_non_sellable
                if non_sellable is not None
                else None,
            )
        )
    return CountOut(
        **_header(header, original=original, replayed=replayed).model_dump(), lines=result
    )


async def _lines(db: AsyncSession, identity: int) -> list[InventoryCountLine]:
    return list(
        (
            await db.scalars(
                select(InventoryCountLine)
                .where(InventoryCountLine.count_id == identity)
                .order_by(InventoryCountLine.product_id)
                .execution_options(populate_existing=True)
            )
        ).all()
    )


async def _enabled(db: AsyncSession) -> None:
    if not (await get_runtime_values(db)).get("enable_inventory", False):
        count_error("INVENTORY_DISABLED")


async def create_count(
    db: AsyncSession, actor: AuthenticatedUser, body: CountCreate, *, request_id: str | None = None
) -> CountOut:
    await _authorize(db, actor.id, "count_create", InventorySource(type="manual"))
    await lock_inventory_operation(db, body.operation_id)
    product_ids = sorted(int(value) for value in body.product_ids)
    request_hash = hashlib.sha256(
        json.dumps(
            {
                "action": "create_count",
                "location_id": body.location_id,
                "product_ids": [str(value) for value in product_ids],
                "reason": body.reason,
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    previous = await db.scalar(
        select(InventoryCount)
        .where(InventoryCount.creation_operation_id == body.operation_id)
        .with_for_update()
    )
    if previous is not None:
        if previous.created_by != actor.id or previous.creation_request_hash != request_hash:
            count_error("OPERATION_CONFLICT")
        return _response(previous, await _lines(db, previous.id), original=True, replayed=True)
    await assert_inventory_operation_unused(db, body.operation_id)
    if len(set(product_ids)) != len(product_ids):
        count_error("DUPLICATE_LINE", 422)
    await _enabled(db)
    # Resolve/lock the exact active physical scope before snapshotting any product.
    location = int(body.location_id)
    await _lock_locations(db, [location])
    # _lock_locations also supports internal UNALLOCATED work. Counts do not.
    node = await db.get(InventoryLocation, location)
    if node is None or node.is_system_unallocated or node.kind != "bin":
        count_error("COUNT_BIN_REQUIRED", 422)
    header = InventoryCount(
        location_id=location,
        created_by=actor.id,
        reason=body.reason,
        creation_operation_id=body.operation_id,
        creation_request_hash=request_hash,
    )
    db.add(header)
    await db.flush()
    products = list(
        (
            await db.scalars(
                select(Product)
                .where(Product.id.in_(product_ids))
                .order_by(Product.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
    )
    if len(products) != len(product_ids) or any(not product.active for product in products):
        count_error("RESOURCE_NOT_FOUND", 404)
    if any(not product.inventory_initialized for product in products):
        count_error("INVENTORY_NOT_INITIALIZED")
    await assert_inventory_totals(db, product_ids)
    balances = {
        balance.product_id: balance
        for balance in (
            await db.scalars(
                select(InventoryBalance)
                .where(
                    InventoryBalance.product_id.in_(product_ids),
                    InventoryBalance.location_id == location,
                )
                .order_by(InventoryBalance.product_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
    }
    lines = []
    for product in products:
        balance = balances.get(product.id)
        line = InventoryCountLine(
            count_id=header.id,
            product_id=product.id,
            baseline_on_hand=balance.on_hand if balance else 0,
            baseline_reserved=balance.reserved if balance else 0,
            baseline_non_sellable=balance.non_sellable if balance else 0,
            baseline_picked=balance.picked if balance else 0,
            baseline_version=balance.version if balance else 0,
            inventory_unit_version=product.inventory_unit_version,
            price_unit=product.price_unit,
            pieces_per_unit=product.pieces_per_unit,
            custom_unit_label=product.custom_unit_label,
        )
        db.add(line)
        lines.append(line)
    await db.flush()
    await record_event(
        db,
        event_type="inventory_count_created",
        actor_id=actor.id,
        target_type="inventory_count",
        target_id=header.id,
        new={"location_id": str(location), "line_count": len(lines)},
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return _response(header, lines, original=True)


async def read_count(db: AsyncSession, actor: AuthenticatedUser, identity: int) -> CountOut:
    await authorize_locations(db, actor)
    # One statement gives a coherent header/observation snapshot during recording.
    rows = (
        await db.execute(
            select(InventoryCount, InventoryCountLine, Product.sku, Product.name)
            .join(InventoryCountLine, InventoryCountLine.count_id == InventoryCount.id)
            .join(Product, Product.id == InventoryCountLine.product_id)
            .where(InventoryCount.id == identity)
            .order_by(InventoryCountLine.product_id)
        )
    ).all()
    if not rows:
        count_error("RESOURCE_NOT_FOUND", 404)
    return _response(
        rows[0][0],
        [row[1] for row in rows],
        labels={row[1].product_id: (row[2], row[3]) for row in rows},
    )


async def read_counts(
    db: AsyncSession,
    actor: AuthenticatedUser,
    *,
    status="open",
    location_id: int | None = None,
    page=1,
    limit=25,
) -> CountPage:
    await authorize_locations(db, actor)
    if (
        status not in {"all", "open", "submitted", "applied", "cancelled"}
        or not 1 <= page <= 2147483647
        or not 1 <= limit <= 100
    ):
        count_error("INPUT_INVALID", 422)
    query = select(InventoryCount)
    if status != "all":
        query = query.where(InventoryCount.status == status)
    if location_id is not None:
        query = query.where(InventoryCount.location_id == location_id)
    total = await db.scalar(select(func.count()).select_from(query.subquery()))
    headers = list(
        (
            await db.scalars(
                query.order_by(InventoryCount.created_at.desc(), InventoryCount.id.desc())
                .offset((page - 1) * limit)
                .limit(limit)
            )
        ).all()
    )
    counts = (
        {
            int(row[0]): int(row[1])
            for row in (
                await db.execute(
                    select(InventoryCountLine.count_id, func.count())
                    .where(InventoryCountLine.count_id.in_([header.id for header in headers]))
                    .group_by(InventoryCountLine.count_id)
                )
            ).all()
        }
        if headers
        else {}
    )
    return CountPage(
        rows=[
            CountSummary(**_header(header).model_dump(), line_count=counts.get(header.id, 0))
            for header in headers
        ],
        total_count=total or 0,
        page=page,
        limit=limit,
    )


async def _editable(
    db: AsyncSession, actor: AuthenticatedUser, identity: int, expected: int, action: str
) -> InventoryCount:
    await _authorize(
        db, actor.id, action, InventorySource(type="count", id=identity, version=expected)
    )
    header = await db.scalar(
        select(InventoryCount)
        .where(InventoryCount.id == identity)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if header is None:
        count_error("RESOURCE_NOT_FOUND", 404)
    if header.created_by != actor.id:
        count_error("INSUFFICIENT_PERMISSION", 403)
    if header.status != "open":
        count_error("COUNT_TERMINAL")
    if header.version != expected:
        count_error("VERSION_CONFLICT")
    await _enabled(db)
    return header


async def record_count(
    db: AsyncSession,
    actor: AuthenticatedUser,
    identity: int,
    body: CountRecord,
    *,
    request_id: str | None = None,
) -> CountOut:
    header = await _editable(db, actor, identity, body.expected_version, "count_record")
    lines = await _lines(db, identity)
    by_product = {line.product_id: line for line in lines}
    ids = [int(line.product_id) for line in body.lines]
    if len(set(ids)) != len(ids):
        count_error("DUPLICATE_LINE", 422)
    for index, item in enumerate(body.lines, 1):
        line = by_product.get(int(item.product_id))
        if line is None:
            count_error("INPUT_INVALID", 422, row=index)
        if item.counted_sellable < line.baseline_reserved:
            count_error("COUNT_BELOW_RESERVED", 422, row=index)
        if item.counted_sellable + item.counted_non_sellable > MAX_QUANTITY:
            count_error("INPUT_INVALID", 422, row=index)
    transaction = await db.scalar(select(func.txid_current()))
    header.version += 1
    header.counted_by = actor.id
    header.recording_transaction_id = transaction
    await db.flush()
    for item in body.lines:
        line = by_product[int(item.product_id)]
        line.counted_sellable = item.counted_sellable
        line.counted_non_sellable = item.counted_non_sellable
        line.recorded_version = header.version
    await db.flush()
    await record_event(
        db,
        event_type="inventory_count_recorded",
        actor_id=actor.id,
        target_type="inventory_count",
        target_id=identity,
        new={"version": header.version, "recorded_products": [str(value) for value in sorted(ids)]},
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return _response(header, lines)


async def _lock_count_baseline(
    db: AsyncSession, header: InventoryCount, lines: list[InventoryCountLine]
) -> None:
    try:
        await _lock_locations(db, [header.location_id])
    except HTTPException as error:
        raise HTTPException(409, detail={"code": "COUNT_BASELINE_CHANGED"}) from error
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
    balances = {
        balance.product_id: balance
        for balance in (
            await db.scalars(
                select(InventoryBalance)
                .where(
                    InventoryBalance.product_id.in_([line.product_id for line in lines]),
                    InventoryBalance.location_id == header.location_id,
                )
                .order_by(InventoryBalance.product_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
    }
    for line in lines:
        product = products.get(line.product_id)
        balance = balances.get(line.product_id)
        if (
            product is None
            or not product.active
            or not product.inventory_initialized
            or product.inventory_unit_version != line.inventory_unit_version
            or (product.price_unit, product.pieces_per_unit, product.custom_unit_label)
            != (line.price_unit, line.pieces_per_unit, line.custom_unit_label)
            or (balance.version if balance else 0) != line.baseline_version
            or tuple(
                getattr(balance, key) if balance else 0
                for key in ("on_hand", "reserved", "non_sellable", "picked")
            )
            != (
                line.baseline_on_hand,
                line.baseline_reserved,
                line.baseline_non_sellable,
                line.baseline_picked,
            )
        ):
            count_error("COUNT_BASELINE_CHANGED")
        if line.counted_sellable is not None and line.counted_sellable < (
            balance.reserved if balance else 0
        ):
            count_error("COUNT_BELOW_RESERVED", 422)
        if (
            line.counted_sellable is not None
            and line.counted_non_sellable is not None
            and not 0
            <= product.stock
            + line.counted_sellable
            + line.counted_non_sellable
            - line.baseline_on_hand
            <= MAX_QUANTITY
        ):
            count_error("INVENTORY_CONSERVATION_VIOLATION")
    await assert_inventory_totals(db, sorted(products))


async def submit_count(
    db: AsyncSession,
    actor: AuthenticatedUser,
    identity: int,
    body: CountSubmit,
    *,
    request_id: str | None = None,
) -> CountOut:
    header = await _editable(db, actor, identity, body.expected_version, "count_submit")
    lines = await _lines(db, identity)
    if any(line.counted_sellable is None or line.counted_non_sellable is None for line in lines):
        count_error("COUNT_INCOMPLETE", 422)
    await _lock_count_baseline(db, header, lines)
    submitted_at = await db.scalar(select(func.clock_timestamp()))
    header.status = "submitted"
    header.version += 1
    header.submitted_at = submitted_at
    await db.flush()
    result = _response(header, lines)
    await record_event(
        db,
        event_type="inventory_count_submitted",
        actor_id=actor.id,
        target_type="inventory_count",
        target_id=identity,
        new={
            "version": header.version,
            "reason": body.reason,
            "variances": [
                {
                    "product_id": line.product_id,
                    "delta_on_hand": line.delta_on_hand,
                    "delta_non_sellable": line.delta_non_sellable,
                }
                for line in result.lines
            ],
        },
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return result


def _count_deltas(header: InventoryCount, lines: list[InventoryCountLine]) -> list[BalanceDelta]:
    deltas = []
    for line in lines:
        if line.counted_sellable is None or line.counted_non_sellable is None:
            count_error("COUNT_INCOMPLETE", 422)
        hand = line.counted_sellable + line.counted_non_sellable - line.baseline_on_hand
        non_sellable = line.counted_non_sellable - line.baseline_non_sellable
        if hand or non_sellable:
            deltas.append(
                BalanceDelta(
                    product_id=line.product_id,
                    location_id=header.location_id,
                    on_hand=hand,
                    non_sellable=non_sellable,
                    expected_version=line.baseline_version,
                )
            )
    return deltas


async def apply_count(
    db: AsyncSession,
    actor: AuthenticatedUser,
    identity: int,
    body: CountDecision,
    *,
    request_id: str | None = None,
) -> CountOut:
    """Apply the frozen variance or retain a reasoned, non-stock rejection command."""
    source = InventorySource(type="count", id=identity, version=body.expected_version)
    kind = "count_reconcile" if body.decision == "apply" else "count_decision"
    reason_code = "count_apply" if body.decision == "apply" else "count_reject"
    request_hash = hashlib.sha256(
        json.dumps(
            {
                "action": body.decision,
                "id": str(identity),
                **body.model_dump(mode="json", exclude={"operation_id"}),
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    await _authorize(db, actor.id, kind, source)
    await lock_inventory_operation(db, body.operation_id)
    previous = await db.scalar(
        select(InventoryCommand)
        .where(InventoryCommand.operation_id == body.operation_id)
        .with_for_update()
    )
    if previous is not None:
        # All normalized wire fields are retained as immutable command facts.
        # Today's balances are never substituted for its immutable reviewed intent.
        if (
            previous.actor_id != actor.id
            or previous.kind != kind
            or previous.source_type != "count"
            or previous.source_id != identity
            or previous.source_version != body.expected_version
            or previous.reason != body.reason
            or previous.reason_code != reason_code
        ):
            count_error("OPERATION_CONFLICT")
        if not previous.completed or previous.result_json is None:
            count_error("OPERATION_INCOMPLETE")
        header = await db.scalar(
            select(InventoryCount)
            .where(InventoryCount.id == identity)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        expected_state = "applied" if body.decision == "apply" else "cancelled"
        if (
            header is None
            or header.status != expected_state
            or header.approved_by != actor.id
            or header.version != body.expected_version + 1
        ):
            count_error("OPERATION_INCOMPLETE")
        if actor.id in {header.created_by, header.counted_by}:
            count_error("SELF_APPROVAL_FORBIDDEN")
        lines = await _lines(db, identity)
        # Reconstruct only frozen count intent, never today's stock. The shared
        # posting owner checks its canonical hash before returning its cached result.
        repeated = await post_inventory_command(
            db,
            operation_id=body.operation_id,
            actor_id=actor.id,
            kind=kind,
            request_hash=request_hash,
            source=source,
            reason_code=reason_code,
            reason=body.reason,
            deltas=_count_deltas(header, lines) if body.decision == "apply" else [],
            allocation_changes=[],
            order_id=None,
            request_id=request_id[:64] if request_id else None,
        )
        return _response(header, lines, replayed=repeated.replayed)
    await _reject_workflow_operation_reuse(db, body.operation_id)
    header = await db.scalar(
        select(InventoryCount)
        .where(InventoryCount.id == identity)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if header is None:
        count_error("RESOURCE_NOT_FOUND", 404)
    if header.status in {"applied", "cancelled"}:
        count_error("COUNT_TERMINAL")
    if header.status != "submitted":
        count_error("INVALID_TRANSITION")
    if header.version != body.expected_version or header.version >= MAX_QUANTITY:
        count_error("VERSION_CONFLICT")
    if actor.id in {header.created_by, header.counted_by}:
        count_error("SELF_APPROVAL_FORBIDDEN")
    lines = await _lines(db, identity)
    deltas = []
    if body.decision == "apply":
        await _enabled(db)
        if any(
            line.counted_sellable is None or line.counted_non_sellable is None for line in lines
        ):
            count_error("COUNT_INCOMPLETE", 422)
        await _lock_count_baseline(db, header, lines)
        deltas = _count_deltas(header, lines)
    applied_at = (
        await db.scalar(select(func.clock_timestamp())) if body.decision == "apply" else None
    )
    result = await post_inventory_command(
        db,
        operation_id=body.operation_id,
        actor_id=actor.id,
        kind=kind,
        request_hash=request_hash,
        source=source,
        reason_code=reason_code,
        reason=body.reason,
        deltas=deltas,
        allocation_changes=[],
        order_id=None,
        request_id=request_id[:64] if request_id else None,
    )
    if body.decision == "apply":
        db.add_all(
            [
                StockAdjustment(
                    product_id=delta.product_id,
                    location_id=delta.location_id,
                    command_id=int(result.id),
                    delta=delta.on_hand,
                    delta_non_sellable=delta.non_sellable,
                    reason_code="count_reconcile",
                    actor_id=actor.id,
                    notes=header.reason,
                )
                for delta in deltas
            ]
        )
        header.command_id = int(result.id)
    header.status = "applied" if body.decision == "apply" else "cancelled"
    header.version += 1
    header.approved_by = actor.id
    header.decision_reason = body.reason
    header.applied_at = applied_at
    await db.flush()
    await record_event(
        db,
        event_type="inventory_count_" + header.status,
        actor_id=actor.id,
        target_type="inventory_count",
        target_id=identity,
        new={
            "version": header.version,
            "command_id": header.command_id,
            "decision_command_id": int(result.id),
        },
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return _response(header, lines)


async def cancel_count(
    db: AsyncSession,
    actor: AuthenticatedUser,
    identity: int,
    body: CountCancel,
    *,
    request_id: str | None = None,
) -> CountOut:
    await _authorize(
        db,
        actor.id,
        "count_cancel",
        InventorySource(type="count", id=identity, version=body.expected_version),
    )
    header = await db.scalar(
        select(InventoryCount)
        .where(InventoryCount.id == identity)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if header is None:
        count_error("RESOURCE_NOT_FOUND", 404)
    if header.created_by != actor.id:
        count_error("INSUFFICIENT_PERMISSION", 403)
    if header.status not in {"open", "submitted"}:
        count_error("COUNT_TERMINAL")
    if header.version != body.expected_version or header.version >= MAX_QUANTITY:
        count_error("VERSION_CONFLICT")
    header.status = "cancelled"
    header.version += 1
    header.approved_by = actor.id
    header.decision_reason = body.reason
    await db.flush()
    await record_event(
        db,
        event_type="inventory_count_cancelled",
        actor_id=actor.id,
        target_type="inventory_count",
        target_id=identity,
        new={"version": header.version, "reason": body.reason},
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return _response(header, await _lines(db, identity))
