"""Order owns state/version; inventory owns physical posting and conservation."""

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.inventory.public import (
    InventoryResult,
    InventorySource,
    PickCreate,
    begin_inventory_operator_command,
    fence_order_inventory_effects,
    inventory_request_hash,
    post_order_pick,
)
from app.modules.orders.models import Order, OrderItem
from app.platform.auth.identity import AuthenticatedUser


async def move_order_pick(
    db: AsyncSession,
    order_id: int,
    actor: AuthenticatedUser,
    body: PickCreate,
    *,
    request_id: str | None = None,
) -> InventoryResult:
    await fence_order_inventory_effects(db, [order_id], actor_id=actor.id, action=None)
    # Supplied version belongs to canonical request identity, not the mutable row.
    if body.expected_inventory_effect_version >= 2147483647:
        raise HTTPException(409, detail={"code": "VERSION_CONFLICT"})
    source = InventorySource(
        type="order_effect", id=order_id, version=body.expected_inventory_effect_version + 1
    )
    replay = await begin_inventory_operator_command(
        db,
        operation_id=body.operation_id,
        actor_id=actor.id,
        kind=body.action,
        request_hash=inventory_request_hash(body, order_id=order_id),
        source=source,
        order_id=order_id,
    )
    if replay is not None:
        return replay
    if body.action == "relocate" and body.from_location_id == body.to_location_id:
        raise HTTPException(422, detail={"code": "LOCATION_INVALID"})
    order = await db.scalar(
        select(Order)
        .where(Order.id == order_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if order is None:
        raise HTTPException(404, detail={"code": "RESOURCE_NOT_FOUND"})
    if order.status not in {"approved", "processing"} or not order.inventory_reservation_active:
        raise HTTPException(409, detail={"code": "ORDER_PICK_STATE_INVALID"})
    if order.inventory_effect_version != body.expected_inventory_effect_version:
        raise HTTPException(409, detail={"code": "VERSION_CONFLICT"})
    line = await db.scalar(
        select(OrderItem.id).where(
            OrderItem.id == int(body.order_item_id), OrderItem.order_id == order_id
        )
    )
    if line is None:
        raise HTTPException(404, detail={"code": "RESOURCE_NOT_FOUND"})
    # Not a lifecycle transition: commercial state/history/invoices stay untouched.
    order.inventory_effect_version += 1
    return await post_order_pick(db, actor, order_id, body, request_id=request_id)
