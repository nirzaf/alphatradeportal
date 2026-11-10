"""Safety checks for correcting a product's mislabeled selling-unit basis."""

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.customer_pricing_models import CustomerPriceRule
from app.modules.catalog.import_models import CatalogChangePlan, CatalogChangePlanRow
from app.modules.catalog.models import Product
from app.modules.inventory.ledger_models import InventoryBalance, ReservationAllocation
from app.modules.inventory.ledger_service import assert_inventory_totals
from app.modules.inventory.workflow_models import (
    InventoryCount,
    InventoryCountLine,
    StockAdjustmentRequest,
    StockAdjustmentRequestLine,
)
from app.modules.orders.models import Order, OrderClaim, OrderClaimItem, OrderItem
from app.modules.orders.return_models import PhysicalReturn, PhysicalReturnLine


def _blocked(code: str) -> HTTPException:
    return HTTPException(status_code=409, detail={"code": code})


async def assert_selling_unit_correction_safe(db: AsyncSession, product: Product) -> None:
    """Permit only reconciled, free stock with no current obligations."""
    if product.inventory_initialized is not True:
        raise _blocked("SELLING_UNIT_CORRECTION_NOT_INITIALIZED")
    try:
        await assert_inventory_totals(db, [product.id])
    except HTTPException as error:
        if (
            isinstance(error.detail, dict)
            and error.detail.get("code") == "INVENTORY_CONSERVATION_FAILED"
        ):
            raise _blocked("SELLING_UNIT_CORRECTION_LEDGER_UNVERIFIED") from error
        raise
    if product.reserved_stock or product.non_sellable_stock:
        raise _blocked("SELLING_UNIT_CORRECTION_STOCK_NOT_FREE")

    pending_checks = (
        select(ReservationAllocation.order_item_id).where(
            ReservationAllocation.product_id == product.id
        ),
        select(InventoryBalance.product_id).where(
            InventoryBalance.product_id == product.id,
            InventoryBalance.picked > 0,
        ),
        select(OrderItem.id)
        .join(Order, Order.id == OrderItem.order_id)
        .where(
            OrderItem.product_id == product.id,
            Order.status.in_(("submitted", "approved", "processing", "dispatched")),
        ),
        select(OrderClaimItem.id)
        .join(OrderClaim, OrderClaim.id == OrderClaimItem.claim_id)
        .where(
            OrderClaimItem.product_id == product.id,
            OrderClaim.status.in_(("submitted", "under_review", "approved")),
        ),
        select(PhysicalReturnLine.id)
        .join(PhysicalReturn, PhysicalReturn.id == PhysicalReturnLine.return_id)
        .where(
            PhysicalReturnLine.product_id == product.id,
            PhysicalReturn.status.notin_(("closed", "cancelled")),
        ),
        select(StockAdjustmentRequestLine.request_id)
        .join(
            StockAdjustmentRequest,
            StockAdjustmentRequest.id == StockAdjustmentRequestLine.request_id,
        )
        .where(
            StockAdjustmentRequestLine.product_id == product.id,
            StockAdjustmentRequest.status == "submitted",
        ),
        select(InventoryCountLine.count_id)
        .join(InventoryCount, InventoryCount.id == InventoryCountLine.count_id)
        .where(
            InventoryCountLine.product_id == product.id,
            InventoryCount.status.in_(("open", "submitted")),
        ),
        select(CatalogChangePlanRow.plan_id)
        .join(CatalogChangePlan, CatalogChangePlan.id == CatalogChangePlanRow.plan_id)
        .where(
            CatalogChangePlanRow.product_id == product.id,
            CatalogChangePlan.status == "previewed",
            CatalogChangePlan.expires_at > func.now(),
        ),
    )
    for query in pending_checks:
        if await db.scalar(query.limit(1)) is not None:
            raise _blocked("SELLING_UNIT_CORRECTION_IN_FLIGHT")

    if (
        await db.scalar(
            select(CustomerPriceRule.id)
            .where(
                CustomerPriceRule.product_id == product.id,
                CustomerPriceRule.active.is_(True),
            )
            .limit(1)
        )
        is not None
    ):
        raise _blocked("INVENTORY_UNIT_ACTIVE_PRICE_RULE")
