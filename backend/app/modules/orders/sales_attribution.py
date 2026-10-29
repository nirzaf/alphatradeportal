"""Pre-delivery attribution correction, serialized with canonical delivery."""

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import authorize_sales_write, require_sales_owner
from app.modules.orders.models import Order
from app.modules.orders.sales_schemas import SalesAttributionOut, SalesAttributionUpdate
from app.platform.observability.audit import record_event

EDITABLE_STATUSES = frozenset({"submitted", "approved", "processing", "dispatched"})


async def get_sales_order(db: AsyncSession, order_id: int, *, lock=False) -> Order:
    query = select(Order).where(Order.id == order_id).execution_options(populate_existing=True)
    if lock:
        query = query.with_for_update()
    order = (await db.execute(query)).scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=404, detail="ORDER_NOT_FOUND")
    return order


def attribution_projection(order: Order) -> SalesAttributionOut:
    return SalesAttributionOut(
        sales_owner_id=order.sales_owner_id,
        sales_attribution_version=order.sales_attribution_version,
        sales_attribution_source=order.sales_attribution_source,
        business_type_snapshot=order.business_type_snapshot,
        business_type_key=order.business_type_key,
        editable=order.status in EDITABLE_STATUSES,
        attribution_quality="legacy_unknown"
        if order.sales_attribution_source == "legacy_unknown"
        else "unassigned"
        if order.sales_owner_id is None
        else "assigned",
    )


async def change_order_sales_attribution(
    db: AsyncSession, order_id: int, body: SalesAttributionUpdate, actor, *, request_id=None
) -> Order:
    await authorize_sales_write(db, actor, "sales.attribution.manage")
    order = await get_sales_order(db, order_id, lock=True)
    if order.status not in EDITABLE_STATUSES:
        raise HTTPException(status_code=409, detail="SALES_ATTRIBUTION_LOCKED")
    if order.sales_attribution_version != body.expected_version:
        raise HTTPException(status_code=409, detail="SALES_ATTRIBUTION_VERSION_CONFLICT")
    await require_sales_owner(db, body.sales_owner_id)
    if order.sales_owner_id == body.sales_owner_id:
        return order
    previous = {
        "sales_owner_id": order.sales_owner_id,
        "source": order.sales_attribution_source,
        "version": order.sales_attribution_version,
    }
    order.sales_owner_id = body.sales_owner_id
    order.sales_attribution_source = "manual" if body.sales_owner_id else "unassigned"
    order.sales_attribution_version += 1
    await record_event(
        db,
        event_type="order_sales_attribution_changed",
        actor_id=actor.id,
        target_type="order",
        target_id=order.id,
        previous=previous,
        new={
            "sales_owner_id": order.sales_owner_id,
            "source": order.sales_attribution_source,
            "version": order.sales_attribution_version,
        },
        reason=body.reason,
        request_id=request_id,
    )
    return order
