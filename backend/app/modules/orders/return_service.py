"""Physical-return evidence and quarantine lifecycle, independent of commercial facts."""

import hashlib
import json
from datetime import datetime, timezone
from typing import Literal, NoReturn, cast

from fastapi import HTTPException
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.public import Product
from app.modules.inventory.public import (
    InventorySource,
    ReturnReceiptStockLine,
    assert_inventory_operation_unused,
    begin_inventory_operator_command,
    inventory_request_hash,
    lock_inventory_operation,
    operator_inventory_hash,
    post_return_disposition,
    post_return_receipt,
)
from app.modules.orders.models import Order, OrderClaim, OrderClaimItem, OrderItem
from app.modules.orders.return_models import (
    PhysicalReturn,
    PhysicalReturnLine,
    ReturnDisposition,
    ReturnOperation,
    ReturnReceipt,
    ReturnReceiptLine,
)
from app.modules.orders.return_schemas import (
    PhysicalReturnHeaderOut,
    PhysicalReturnLineOut,
    PhysicalReturnOut,
    PhysicalReturnPage,
    PhysicalReturnSummary,
    ReturnAuthorizationOption,
    ReturnAuthorizationPage,
    ReturnAuthorize,
    ReturnCancel,
    ReturnClose,
    ReturnInspect,
    ReturnInspectionOut,
    ReturnReceiptLineOut,
    ReturnReceiptOut,
    ReturnReceive,
    ReturnReceivedLineOut,
    ReturnReceivedPage,
    ReturnStatus,
    ReturnTerminalOut,
)
from app.platform.auth.access import require_catalog_manager
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.policy import current_policy, policy_lock, require_permissions
from app.platform.observability.audit import record_event


def return_error(code: str, status: int = 409) -> NoReturn:
    raise HTTPException(status, detail={"code": code})


async def authorize_return_actor(
    db: AsyncSession,
    actor: AuthenticatedUser,
    *,
    action: Literal["read", "receive", "inspect", "manage"] = "read",
) -> None:
    identity = db.info.get("request_identity", {})
    if action != "read":
        if identity.get("support_session_id") or db.info.get("support_identity"):
            return_error("SUPPORT_REPORTING_ACTION_FORBIDDEN", 403)
        await policy_lock(db)
    policy = await current_policy(actor, db, refresh=True)
    profile = policy["user"]
    if profile is None or profile.status != "active" or profile.role != actor.role:
        return_error("INSUFFICIENT_PERMISSION", 403)
    await require_catalog_manager(profile, identity, db)
    if profile.role != "super_admin":
        permissions = {
            "read": ("orders.read",),
            "receive": ("orders.manage", "inventory.adjust"),
            "inspect": ("orders.manage", "inventory.approve"),
            "manage": ("orders.manage",),
        }
        await require_permissions(profile, db, *permissions[action])


def _header(header: PhysicalReturn, *, original=False, replayed=False) -> PhysicalReturnHeaderOut:
    return PhysicalReturnHeaderOut(
        id=str(header.id),
        order_id=str(header.order_id),
        claim_id=str(header.claim_id),
        status="authorized" if original else cast(ReturnStatus, header.status),
        version=1 if original else header.version,
        created_by=str(header.created_by),
        reason=header.reason,
        operation_id=header.creation_operation_id,
        created_at=header.created_at,
        closed_at=None if original else header.closed_at,
        replayed=replayed,
    )


def _response(
    header: PhysicalReturn, lines: list[PhysicalReturnLine], *, original=False, replayed=False
) -> PhysicalReturnOut:
    return PhysicalReturnOut(
        **_header(header, original=original, replayed=replayed).model_dump(),
        lines=[
            PhysicalReturnLineOut(
                id=str(line.id),
                claim_item_id=str(line.claim_item_id),
                order_item_id=str(line.order_item_id),
                product_id=str(line.product_id),
                authorized_quantity=line.authorized_quantity,
                received_quantity=0 if original else line.received_quantity,
                disposed_quantity=0 if original else line.disposed_quantity,
                price_unit=line.price_unit,
                pieces_per_unit=line.pieces_per_unit,
                custom_unit_label=line.custom_unit_label,
                inventory_unit_version=line.inventory_unit_version,
            )
            for line in lines
        ],
    )


async def read_return(
    db: AsyncSession, identity: int, actor: AuthenticatedUser
) -> PhysicalReturnOut:
    await authorize_return_actor(db, actor)
    rows = (
        await db.execute(
            select(PhysicalReturn, PhysicalReturnLine)
            .join(PhysicalReturnLine, PhysicalReturnLine.return_id == PhysicalReturn.id)
            .where(PhysicalReturn.id == identity)
            .order_by(PhysicalReturnLine.id)
        )
    ).all()
    if not rows:
        return_error("RESOURCE_NOT_FOUND", 404)
    return _response(rows[0][0], [row[1] for row in rows])


async def read_returns(
    db: AsyncSession, order_id: int, actor: AuthenticatedUser, *, page=1, limit=25
) -> PhysicalReturnPage:
    await authorize_return_actor(db, actor)
    if page < 1 or page > 2147483647 or not 1 <= limit <= 100:
        return_error("INPUT_INVALID", 422)
    if await db.scalar(select(Order.id).where(Order.id == order_id)) is None:
        return_error("RESOURCE_NOT_FOUND", 404)
    total = await db.scalar(
        select(func.count()).select_from(PhysicalReturn).where(PhysicalReturn.order_id == order_id)
    )
    counts = (
        select(PhysicalReturnLine.return_id, func.count().label("line_count"))
        .group_by(PhysicalReturnLine.return_id)
        .subquery()
    )
    rows = (
        await db.execute(
            select(PhysicalReturn, counts.c.line_count)
            .join(counts, counts.c.return_id == PhysicalReturn.id)
            .where(PhysicalReturn.order_id == order_id)
            .order_by(PhysicalReturn.created_at.desc(), PhysicalReturn.id.desc())
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    return PhysicalReturnPage(
        rows=[
            PhysicalReturnSummary(**_header(row[0]).model_dump(), line_count=row[1]) for row in rows
        ],
        total_count=total or 0,
        page=page,
        limit=limit,
    )


async def authorize_return(
    db: AsyncSession,
    order_id: int,
    actor: AuthenticatedUser,
    body: ReturnAuthorize,
    *,
    request_id: str | None = None,
) -> PhysicalReturnOut:
    await authorize_return_actor(db, actor, action="receive")
    await lock_inventory_operation(db, body.operation_id)
    selected = sorted(body.lines, key=lambda line: int(line.claim_item_id))
    request_hash = hashlib.sha256(
        json.dumps(
            {
                "action": "authorize_return",
                "order_id": str(order_id),
                "claim_id": body.claim_id,
                "reason": body.reason,
                "lines": [line.model_dump() for line in selected],
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    previous = await db.scalar(
        select(PhysicalReturn).where(PhysicalReturn.creation_operation_id == body.operation_id)
    )
    if previous is not None:
        if previous.created_by != actor.id or previous.creation_request_hash != request_hash:
            return_error("OPERATION_CONFLICT")
        lines = list(
            (
                await db.scalars(
                    select(PhysicalReturnLine)
                    .where(PhysicalReturnLine.return_id == previous.id)
                    .order_by(PhysicalReturnLine.id)
                )
            ).all()
        )
        return _response(previous, lines, original=True, replayed=True)
    await assert_inventory_operation_unused(db, body.operation_id)
    order = await db.scalar(
        select(Order)
        .where(Order.id == order_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if order is None:
        return_error("RESOURCE_NOT_FOUND", 404)
    if order.status != "delivered":
        return_error("RETURN_ORDER_NOT_DELIVERED")
    claim = await db.scalar(
        select(OrderClaim)
        .where(OrderClaim.id == int(body.claim_id), OrderClaim.order_id == order_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if claim is None or claim.status != "approved":
        return_error("RETURN_CLAIM_INVALID")
    if (
        await db.scalar(select(PhysicalReturn.id).where(PhysicalReturn.claim_id == claim.id))
        is not None
    ):
        return_error("RETURN_ALREADY_AUTHORIZED")
    requested = {int(line.claim_item_id): line.quantity for line in selected}
    # The order/claim locks fix scope. C03 acquires ascending product locks before
    # explicit order/claim item row locks; do not invert that order on returns.
    products = {
        product.id: product
        for product in (
            await db.scalars(
                select(Product)
                .join(OrderItem, OrderItem.product_id == Product.id)
                .join(OrderClaimItem, OrderClaimItem.order_item_id == OrderItem.id)
                .where(
                    OrderClaimItem.id.in_(requested),
                    OrderClaimItem.claim_id == claim.id,
                    OrderItem.order_id == order_id,
                )
                .order_by(Product.id, OrderItem.id)
                .with_for_update(of=Product)
                .execution_options(populate_existing=True)
            )
        ).all()
    }
    rows = (
        await db.execute(
            select(OrderClaimItem, OrderItem)
            .join(OrderItem, OrderItem.id == OrderClaimItem.order_item_id)
            .where(
                OrderClaimItem.id.in_(requested),
                OrderClaimItem.claim_id == claim.id,
                OrderItem.order_id == order_id,
            )
            .order_by(OrderItem.id)
            .with_for_update(of=(OrderClaimItem.id, OrderItem.id))
            .execution_options(populate_existing=True)
        )
    ).all()
    if len(rows) != len(requested) or any(ci.product_id != oi.product_id for ci, oi in rows):
        return_error("RETURN_CLAIM_LINE_INVALID", 422)
    if any(oi.product_id not in products for _, oi in rows):
        return_error("RESOURCE_NOT_FOUND", 404)
    consumed = {
        int(row[0]): int(row[1] or 0)
        for row in (
            await db.execute(
                select(
                    PhysicalReturnLine.order_item_id,
                    func.sum(
                        case(
                            (
                                PhysicalReturn.status.in_(["closed", "cancelled"]),
                                PhysicalReturnLine.received_quantity,
                            ),
                            else_=PhysicalReturnLine.authorized_quantity,
                        )
                    ),
                )
                .join(PhysicalReturn, PhysicalReturn.id == PhysicalReturnLine.return_id)
                .where(
                    PhysicalReturn.order_id == order_id,
                    PhysicalReturnLine.order_item_id.in_([oi.id for _, oi in rows]),
                )
                .group_by(PhysicalReturnLine.order_item_id)
            )
        ).all()
    }
    for ci, oi in rows:
        if not oi.fulfilled_quantity_explicit and oi.fulfilled_quantity <= 0:
            return_error("FULFILLMENT_UNKNOWN")
        quantity = requested[ci.id]
        if quantity > ci.quantity or quantity > oi.fulfilled_quantity - consumed.get(oi.id, 0):
            return_error("RETURN_QUANTITY_EXCEEDED")
        product = products[oi.product_id]
        historical = (oi.price_unit, oi.pieces_per_unit, oi.custom_unit_label)
        if (
            oi.price_unit is None
            or oi.pieces_per_unit is None
            or historical
            != (product.price_unit, product.pieces_per_unit, product.custom_unit_label)
        ):
            return_error("RETURN_UNIT_BASIS_MISMATCH")
    header = PhysicalReturn(
        order_id=order_id,
        claim_id=claim.id,
        created_by=actor.id,
        reason=body.reason,
        creation_operation_id=body.operation_id,
        creation_request_hash=request_hash,
    )
    db.add(header)
    await db.flush()
    lines = [
        PhysicalReturnLine(
            return_id=header.id,
            claim_item_id=ci.id,
            order_item_id=oi.id,
            product_id=oi.product_id,
            authorized_quantity=requested[ci.id],
            received_quantity=0,
            disposed_quantity=0,
            price_unit=oi.price_unit,
            pieces_per_unit=oi.pieces_per_unit,
            custom_unit_label=oi.custom_unit_label,
            inventory_unit_version=products[oi.product_id].inventory_unit_version,
        )
        for ci, oi in rows
    ]
    db.add_all(lines)
    await db.flush()
    await record_event(
        db,
        event_type="physical_return_authorized",
        actor_id=actor.id,
        target_type="physical_return",
        target_id=str(header.id),
        new={"order_id": str(order_id), "claim_id": str(claim.id), "line_count": len(lines)},
        reason=body.reason,
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return _response(header, lines, original=True)


async def _receipt_response(
    db: AsyncSession, receipt: ReturnReceipt, *, replayed=False
) -> ReturnReceiptOut:
    rows = (
        await db.execute(
            select(ReturnReceiptLine, PhysicalReturnLine)
            .join(PhysicalReturnLine, PhysicalReturnLine.id == ReturnReceiptLine.return_line_id)
            .where(ReturnReceiptLine.receipt_id == receipt.id)
            .order_by(ReturnReceiptLine.id)
        )
    ).all()
    return ReturnReceiptOut(
        id=str(receipt.id),
        return_id=str(receipt.return_id),
        received_by=str(receipt.received_by),
        reason=receipt.reason,
        reference=receipt.reference,
        operation_id=receipt.operation_id,
        command_id=str(receipt.command_id),
        created_at=receipt.created_at,
        replayed=replayed,
        lines=[
            ReturnReceiptLineOut(
                id=str(line.id),
                return_line_id=str(line.return_line_id),
                product_id=str(scope.product_id),
                location_id=str(line.location_id),
                quantity=line.quantity,
                price_unit=scope.price_unit,
                pieces_per_unit=scope.pieces_per_unit,
                custom_unit_label=scope.custom_unit_label,
                inventory_unit_version=scope.inventory_unit_version,
            )
            for line, scope in rows
        ],
    )


async def receive_return(
    db: AsyncSession,
    identity: int,
    actor: AuthenticatedUser,
    body: ReturnReceive,
    *,
    request_id: str | None = None,
) -> ReturnReceiptOut:
    await authorize_return_actor(db, actor, action="receive")
    await lock_inventory_operation(db, body.operation_id)
    if body.expected_version >= 2147483647:
        return_error("VERSION_CONFLICT")
    normalized = body.model_copy(
        update={
            "lines": sorted(
                body.lines, key=lambda line: (int(line.return_line_id), int(line.location_id))
            )
        }
    )
    previous = await db.scalar(
        select(ReturnReceipt).where(ReturnReceipt.operation_id == body.operation_id)
    )
    if previous is not None and (
        previous.return_id != identity or previous.received_by != actor.id
    ):
        return_error("OPERATION_CONFLICT")
    # Origin ownership is immutable. This is a nonlocking identity read, never an
    # early header/item lock that could invert C03's order-root boundary.
    order_id = await db.scalar(select(PhysicalReturn.order_id).where(PhysicalReturn.id == identity))
    if order_id is None:
        return_error("RESOURCE_NOT_FOUND", 404)
    source = InventorySource(type="return", id=identity, version=body.expected_version + 1)
    request_hash = inventory_request_hash(normalized, order_id=order_id)
    if previous is not None:
        replay = await begin_inventory_operator_command(
            db,
            operation_id=body.operation_id,
            actor_id=actor.id,
            kind="return_receive",
            request_hash=request_hash,
            source=source,
            order_id=order_id,
        )
        if replay is None:
            return_error("OPERATION_CONFLICT")
        return await _receipt_response(db, previous, replayed=True)
    await assert_inventory_operation_unused(db, body.operation_id)
    order = await db.scalar(
        select(Order)
        .where(Order.id == order_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if order is None:
        return_error("RESOURCE_NOT_FOUND", 404)
    if order.status != "delivered":
        return_error("RETURN_ORDER_NOT_DELIVERED")
    header = await db.scalar(
        select(PhysicalReturn)
        .where(PhysicalReturn.id == identity)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if header is None:
        return_error("RESOURCE_NOT_FOUND", 404)
    if header.status in {"closed", "cancelled"}:
        return_error("RETURN_TERMINAL")
    if header.version != body.expected_version:
        return_error("VERSION_CONFLICT")
    # The order + header locks serialize all receipt decisions for these sealed
    # lines. Derive intent now, acquire line write locks only after physical
    # location/product/balance locks through the single posting writer.
    lines = list(
        (
            await db.scalars(
                select(PhysicalReturnLine)
                .where(PhysicalReturnLine.return_id == identity)
                .order_by(PhysicalReturnLine.id)
                .execution_options(populate_existing=True)
            )
        ).all()
    )
    by_id = {line.id: line for line in lines}
    requested = {}
    by_item = {}
    stock = []
    for entry in normalized.lines:
        line = by_id.get(int(entry.return_line_id))
        if line is None:
            return_error("RETURN_LINE_INVALID", 422)
        requested[line.id] = requested.get(line.id, 0) + entry.quantity
        by_item[line.order_item_id] = by_item.get(line.order_item_id, 0) + entry.quantity
        stock.append(
            ReturnReceiptStockLine(
                product_id=line.product_id,
                location_id=int(entry.location_id),
                quantity=entry.quantity,
                expected_balance_version=entry.expected_balance_version,
                price_unit=line.price_unit,
                pieces_per_unit=line.pieces_per_unit,
                custom_unit_label=line.custom_unit_label,
                inventory_unit_version=line.inventory_unit_version,
            )
        )
    if any(
        line.received_quantity + requested.get(line.id, 0) > line.authorized_quantity
        for line in lines
    ):
        return_error("RETURN_QUANTITY_EXCEEDED")
    shipped = {
        row.id: row
        for row in (
            await db.execute(
                select(
                    OrderItem.id,
                    OrderItem.fulfilled_quantity,
                    OrderItem.fulfilled_quantity_explicit,
                ).where(OrderItem.order_id == order_id, OrderItem.id.in_(by_item))
            )
        ).all()
    }
    received = {
        int(row[0]): int(row[1] or 0)
        for row in (
            await db.execute(
                select(
                    PhysicalReturnLine.order_item_id, func.sum(PhysicalReturnLine.received_quantity)
                )
                .join(PhysicalReturn, PhysicalReturn.id == PhysicalReturnLine.return_id)
                .where(
                    PhysicalReturn.order_id == order_id,
                    PhysicalReturnLine.order_item_id.in_(by_item),
                )
                .group_by(PhysicalReturnLine.order_item_id)
            )
        ).all()
    }
    for item_id, quantity in by_item.items():
        item = shipped.get(item_id)
        if item is None:
            return_error("RETURN_LINE_INVALID", 422)
        if not item.fulfilled_quantity_explicit and item.fulfilled_quantity <= 0:
            return_error("FULFILLMENT_UNKNOWN")
        if received.get(item_id, 0) + quantity > item.fulfilled_quantity:
            return_error("RETURN_QUANTITY_EXCEEDED")
    result = await post_return_receipt(
        db,
        actor,
        operation_id=body.operation_id,
        request_hash=request_hash,
        source=source,
        order_id=order_id,
        reason=body.reason,
        reference=body.reference,
        lines=stock,
        request_id=request_id,
    )
    receipt = ReturnReceipt(
        return_id=identity,
        received_by=actor.id,
        reason=body.reason,
        reference=body.reference,
        operation_id=body.operation_id,
        request_hash=operator_inventory_hash(request_hash, "return_receive", source, order_id),
        command_id=int(result.id),
    )
    db.add(receipt)
    await db.flush()
    db.add_all(
        [
            ReturnReceiptLine(
                receipt_id=receipt.id,
                return_line_id=int(entry.return_line_id),
                location_id=int(entry.location_id),
                quantity=entry.quantity,
            )
            for entry in normalized.lines
        ]
    )
    await db.flush()
    for line in lines:
        line.received_quantity += requested.get(line.id, 0)
    header.version += 1
    header.status = (
        "received"
        if all(line.received_quantity == line.authorized_quantity for line in lines)
        else "receiving"
    )
    await db.flush()
    await record_event(
        db,
        event_type="physical_return_received",
        actor_id=actor.id,
        target_type="physical_return",
        target_id=str(identity),
        new={
            "receipt_id": str(receipt.id),
            "command_id": result.id,
            "line_count": len(normalized.lines),
            "version": header.version,
            "status": header.status,
        },
        reason=body.reason,
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return await _receipt_response(db, receipt)


def _inspection_response(
    row: ReturnDisposition, return_id: int, *, replayed=False
) -> ReturnInspectionOut:
    return ReturnInspectionOut(
        id=str(row.id),
        return_id=str(return_id),
        receipt_line_id=str(row.receipt_line_id),
        inspected_by=str(row.inspected_by),
        restock_quantity=row.restock_quantity,
        write_off_quantity=row.write_off_quantity,
        reason=row.reason,
        operation_id=row.operation_id,
        command_id=str(row.command_id),
        created_at=row.created_at,
        replayed=replayed,
    )


async def _locked_return(
    db: AsyncSession, identity: int, order_id: int, expected_version: int
) -> PhysicalReturn:
    order = await db.scalar(select(Order).where(Order.id == order_id).with_for_update())
    if order is None:
        return_error("RESOURCE_NOT_FOUND", 404)
    header = await db.scalar(
        select(PhysicalReturn)
        .where(PhysicalReturn.id == identity)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if header is None:
        return_error("RESOURCE_NOT_FOUND", 404)
    if header.status in {"closed", "cancelled"}:
        return_error("RETURN_TERMINAL")
    if header.version != expected_version or expected_version >= 2147483647:
        return_error("VERSION_CONFLICT")
    return header


async def inspect_return(
    db: AsyncSession,
    identity: int,
    actor: AuthenticatedUser,
    body: ReturnInspect,
    *,
    request_id: str | None = None,
) -> ReturnInspectionOut:
    await authorize_return_actor(db, actor, action="inspect")
    await lock_inventory_operation(db, body.operation_id)
    if body.expected_version >= 2147483647:
        return_error("VERSION_CONFLICT")
    # Immutable scope reads never acquire line locks before the physical C03 locks.
    order_id = await db.scalar(select(PhysicalReturn.order_id).where(PhysicalReturn.id == identity))
    if order_id is None:
        return_error("RESOURCE_NOT_FOUND", 404)
    previous = await db.scalar(
        select(ReturnDisposition).where(ReturnDisposition.operation_id == body.operation_id)
    )
    kind = "return_write_off" if body.write_off_quantity else "return_restock"
    source = InventorySource(type="return", id=identity, version=body.expected_version + 1)
    request_hash = inventory_request_hash(body, order_id=order_id)
    if previous is not None:
        replay = await begin_inventory_operator_command(
            db,
            operation_id=body.operation_id,
            actor_id=actor.id,
            kind=kind,
            request_hash=request_hash,
            source=source,
            order_id=order_id,
        )
        if replay is None:
            return_error("OPERATION_CONFLICT")
        return _inspection_response(previous, identity, replayed=True)
    await assert_inventory_operation_unused(db, body.operation_id)
    header = await _locked_return(db, identity, order_id, body.expected_version)
    row = (
        await db.execute(
            select(ReturnReceiptLine, ReturnReceipt, PhysicalReturnLine)
            .join(ReturnReceipt, ReturnReceipt.id == ReturnReceiptLine.receipt_id)
            .join(PhysicalReturnLine, PhysicalReturnLine.id == ReturnReceiptLine.return_line_id)
            .where(
                ReturnReceiptLine.id == int(body.receipt_line_id),
                ReturnReceipt.return_id == identity,
                PhysicalReturnLine.return_id == identity,
            )
        )
    ).one_or_none()
    if row is None:
        return_error("RETURN_LINE_INVALID", 422)
    receipt_line, receipt, line = row
    if receipt.received_by == actor.id:
        return_error("SELF_APPROVAL_FORBIDDEN")
    disposed = await db.scalar(
        select(
            func.coalesce(
                func.sum(ReturnDisposition.restock_quantity + ReturnDisposition.write_off_quantity),
                0,
            )
        ).where(ReturnDisposition.receipt_line_id == receipt_line.id)
    )
    quantity = body.restock_quantity + body.write_off_quantity
    if quantity > receipt_line.quantity - (disposed or 0):
        return_error("RETURN_DISPOSITION_EXCEEDED")
    result = await post_return_disposition(
        db,
        actor,
        operation_id=body.operation_id,
        request_hash=request_hash,
        source=source,
        order_id=order_id,
        reason=body.reason,
        line=ReturnReceiptStockLine(
            product_id=line.product_id,
            location_id=receipt_line.location_id,
            quantity=quantity,
            expected_balance_version=body.expected_balance_version,
            price_unit=line.price_unit,
            pieces_per_unit=line.pieces_per_unit,
            custom_unit_label=line.custom_unit_label,
            inventory_unit_version=line.inventory_unit_version,
        ),
        write_off_quantity=body.write_off_quantity,
        request_id=request_id,
    )
    disposition = ReturnDisposition(
        receipt_line_id=receipt_line.id,
        inspected_by=actor.id,
        restock_quantity=body.restock_quantity,
        write_off_quantity=body.write_off_quantity,
        reason=body.reason,
        operation_id=body.operation_id,
        request_hash=operator_inventory_hash(request_hash, kind, source, order_id),
        command_id=int(result.id),
    )
    db.add(disposition)
    await db.flush()
    line.disposed_quantity += quantity
    header.version += 1
    await db.flush()
    await record_event(
        db,
        event_type="physical_return_inspected",
        actor_id=actor.id,
        target_type="physical_return",
        target_id=str(identity),
        new={
            "inspection_id": str(disposition.id),
            "command_id": result.id,
            "restock_quantity": body.restock_quantity,
            "write_off_quantity": body.write_off_quantity,
            "version": header.version,
        },
        reason=body.reason,
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return _inspection_response(disposition, identity)


async def _terminal_return(
    db: AsyncSession,
    identity: int,
    actor: AuthenticatedUser,
    body: ReturnClose | ReturnCancel,
    *,
    action: Literal["close", "cancel"],
    request_id: str | None,
) -> ReturnTerminalOut:
    await authorize_return_actor(db, actor, action="manage")
    await lock_inventory_operation(db, body.operation_id)
    request_hash = hashlib.sha256(
        json.dumps(
            {
                "action": action,
                "return_id": str(identity),
                "body": body.model_dump(mode="json", exclude={"operation_id"}),
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    prior = await db.scalar(
        select(ReturnOperation).where(ReturnOperation.operation_id == body.operation_id)
    )
    if prior is not None:
        if (
            prior.actor_id != actor.id
            or prior.request_hash != request_hash
            or prior.return_id != identity
            or prior.action != action
        ):
            return_error("OPERATION_CONFLICT")
        return ReturnTerminalOut.model_validate(prior.result_json).model_copy(
            update={"replayed": True}
        )
    await assert_inventory_operation_unused(db, body.operation_id)
    order_id = await db.scalar(select(PhysicalReturn.order_id).where(PhysicalReturn.id == identity))
    if order_id is None:
        return_error("RESOURCE_NOT_FOUND", 404)
    header = await _locked_return(db, identity, order_id, body.expected_version)
    lines = list(
        (
            await db.scalars(
                select(PhysicalReturnLine).where(PhysicalReturnLine.return_id == identity)
            )
        ).all()
    )
    if action == "cancel" and any(line.received_quantity for line in lines):
        return_error("RETURN_ALREADY_RECEIVED")
    waiver = isinstance(body, ReturnClose) and body.waive_unreceived
    if action == "close":
        if any(line.disposed_quantity != line.received_quantity for line in lines):
            return_error("RETURN_NOT_INSPECTED")
        if any(line.received_quantity != line.authorized_quantity for line in lines) and not waiver:
            return_error("RETURN_WAIVER_REQUIRED")
    header.status = "closed" if action == "close" else "cancelled"
    header.version += 1
    closed_at = datetime.now(timezone.utc)
    header.closed_at = closed_at
    await db.flush()
    result = ReturnTerminalOut(
        return_id=str(identity),
        operation_id=body.operation_id,
        actor_id=str(actor.id),
        action=action,
        status="closed" if action == "close" else "cancelled",
        version=header.version,
        reason=body.reason,
        waive_unreceived=waiver,
        closed_at=closed_at,
    )
    db.add(
        ReturnOperation(
            operation_id=body.operation_id,
            actor_id=actor.id,
            return_id=identity,
            action=action,
            request_hash=request_hash,
            result_json=result.model_dump(mode="json"),
        )
    )
    await record_event(
        db,
        event_type=f"physical_return_{action}",
        actor_id=actor.id,
        target_type="physical_return",
        target_id=str(identity),
        new=result.model_dump(mode="json"),
        reason=body.reason,
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return result


async def close_return(
    db: AsyncSession,
    identity: int,
    actor: AuthenticatedUser,
    body: ReturnClose,
    *,
    request_id: str | None = None,
) -> ReturnTerminalOut:
    return await _terminal_return(db, identity, actor, body, action="close", request_id=request_id)


async def cancel_return(
    db: AsyncSession,
    identity: int,
    actor: AuthenticatedUser,
    body: ReturnCancel,
    *,
    request_id: str | None = None,
) -> ReturnTerminalOut:
    return await _terminal_return(db, identity, actor, body, action="cancel", request_id=request_id)


async def read_return_options(
    db: AsyncSession, order_id: int, actor: AuthenticatedUser, *, page=1, limit=25
) -> ReturnAuthorizationPage:
    """Bounded private claim-line choices, never a substitute for locked authorization."""
    await authorize_return_actor(db, actor)
    if page < 1 or page > 2147483647 or not 1 <= limit <= 100:
        return_error("INPUT_INVALID", 422)
    order = await db.get(Order, order_id)
    if order is None:
        return_error("RESOURCE_NOT_FOUND", 404)
    predicates = [OrderClaim.order_id == order_id, OrderClaim.status == "approved"]
    total = await db.scalar(
        select(func.count())
        .select_from(OrderClaimItem)
        .join(OrderClaim, OrderClaim.id == OrderClaimItem.claim_id)
        .join(OrderItem, OrderItem.id == OrderClaimItem.order_item_id)
        .join(Product, Product.id == OrderItem.product_id)
        .where(*predicates, OrderItem.order_id == order_id)
    )
    used = (
        select(
            PhysicalReturnLine.order_item_id,
            func.sum(
                case(
                    (
                        PhysicalReturn.status.in_(["closed", "cancelled"]),
                        PhysicalReturnLine.received_quantity,
                    ),
                    else_=PhysicalReturnLine.authorized_quantity,
                )
            ).label("quantity"),
        )
        .join(PhysicalReturn, PhysicalReturn.id == PhysicalReturnLine.return_id)
        .where(PhysicalReturn.order_id == order_id)
        .group_by(PhysicalReturnLine.order_item_id)
        .subquery()
    )
    rows = (
        await db.execute(
            select(OrderClaimItem, OrderItem, Product, used.c.quantity, PhysicalReturn.id)
            .join(OrderClaim, OrderClaim.id == OrderClaimItem.claim_id)
            .join(OrderItem, OrderItem.id == OrderClaimItem.order_item_id)
            .join(Product, Product.id == OrderItem.product_id)
            .outerjoin(used, used.c.order_item_id == OrderItem.id)
            .outerjoin(PhysicalReturn, PhysicalReturn.claim_id == OrderClaim.id)
            .where(*predicates, OrderItem.order_id == order_id)
            .order_by(OrderClaim.id.desc(), OrderClaimItem.id)
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    options = []
    for ci, item, product, consumed, authorized_id in rows:
        known = item.fulfilled_quantity_explicit or item.fulfilled_quantity > 0
        code = None
        if order.status != "delivered":
            code = "RETURN_ORDER_NOT_DELIVERED"
        elif authorized_id is not None:
            code = "RETURN_ALREADY_AUTHORIZED"
        elif not known:
            code = "FULFILLMENT_UNKNOWN"
        elif ci.product_id != item.product_id:
            code = "RETURN_CLAIM_LINE_INVALID"
        elif (
            item.price_unit is None
            or item.pieces_per_unit is None
            or (item.price_unit, item.pieces_per_unit, item.custom_unit_label)
            != (product.price_unit, product.pieces_per_unit, product.custom_unit_label)
        ):
            code = "RETURN_UNIT_BASIS_MISMATCH"
        maximum = (
            max(0, min(ci.quantity, item.fulfilled_quantity - (consumed or 0))) if known else 0
        )
        if code is None and maximum == 0:
            code = "RETURN_QUANTITY_EXCEEDED"
        options.append(
            ReturnAuthorizationOption(
                claim_id=str(ci.claim_id),
                claim_item_id=str(ci.id),
                order_item_id=str(item.id),
                product_id=str(item.product_id),
                product_name=item.product_name or product.name,
                claimed_quantity=ci.quantity,
                shipped_quantity=item.fulfilled_quantity if known else None,
                maximum_quantity=0 if code else maximum,
                blocked_code=code,
                price_unit=item.price_unit,
                pieces_per_unit=item.pieces_per_unit,
                custom_unit_label=item.custom_unit_label,
            )
        )
    return ReturnAuthorizationPage(rows=options, total_count=total or 0, page=page, limit=limit)


async def read_return_receipts(
    db: AsyncSession, identity: int, actor: AuthenticatedUser, *, page=1, limit=25
) -> ReturnReceivedPage:
    """Flat bounded receipt-line history with current disposed totals, not original replay."""
    await authorize_return_actor(db, actor)
    if page < 1 or page > 2147483647 or not 1 <= limit <= 100:
        return_error("INPUT_INVALID", 422)
    if await db.scalar(select(PhysicalReturn.id).where(PhysicalReturn.id == identity)) is None:
        return_error("RESOURCE_NOT_FOUND", 404)
    total = await db.scalar(
        select(func.count())
        .select_from(ReturnReceiptLine)
        .join(ReturnReceipt, ReturnReceipt.id == ReturnReceiptLine.receipt_id)
        .where(ReturnReceipt.return_id == identity)
    )
    disposed = (
        select(
            func.coalesce(
                func.sum(ReturnDisposition.restock_quantity + ReturnDisposition.write_off_quantity),
                0,
            )
        )
        .where(ReturnDisposition.receipt_line_id == ReturnReceiptLine.id)
        .correlate(ReturnReceiptLine)
        .scalar_subquery()
    )
    rows = (
        await db.execute(
            select(ReturnReceiptLine, ReturnReceipt, PhysicalReturnLine, disposed)
            .join(ReturnReceipt, ReturnReceipt.id == ReturnReceiptLine.receipt_id)
            .join(PhysicalReturnLine, PhysicalReturnLine.id == ReturnReceiptLine.return_line_id)
            .where(ReturnReceipt.return_id == identity)
            .order_by(
                ReturnReceipt.created_at.desc(), ReturnReceipt.id.desc(), ReturnReceiptLine.id
            )
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    return ReturnReceivedPage(
        rows=[
            ReturnReceivedLineOut(
                id=str(rl.id),
                return_line_id=str(line.id),
                product_id=str(line.product_id),
                location_id=str(rl.location_id),
                quantity=rl.quantity,
                price_unit=line.price_unit,
                pieces_per_unit=line.pieces_per_unit,
                custom_unit_label=line.custom_unit_label,
                inventory_unit_version=line.inventory_unit_version,
                receipt_id=str(receipt.id),
                received_by=str(receipt.received_by),
                received_at=receipt.created_at,
                reference=receipt.reference,
                disposed_quantity=int(count),
            )
            for rl, receipt, line, count in rows
        ],
        total_count=total or 0,
        page=page,
        limit=limit,
    )
