"""Inventory business operations (spec §7.2, §9).

Owns availability checking, reservation, release, physical deduction,
and reservation expiry sweep for products.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

from app.modules.catalog.public import (
    LEGACY_PIECES_PER_UNIT,
    PricingContext,
    Product,
    aggregate_pricing_quantities,
    load_quantity_prices,
    normalize_quantity,
    resolve_product_price,
)
from app.modules.inventory.reservations import (
    ReservationDemand,
    dispatch_order_inventory,
    prepare_order_reservation,
    release_order_inventory,
    reserve_order_inventory,
    resize_order_inventory,
)
from app.platform.auth.buyer_commerce_authority import BuyerCommerceAuthority
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


@dataclass
class InventoryError(RuntimeError):
    code: str


async def get_current_reorder_items(
    db: AsyncSession,
    order_items: list[Any],
    runtime_values: dict[str, Any],
    *,
    pricing_context: PricingContext | None = None,
) -> list[dict[str, Any]]:
    """Project delivered order lines against current product rules and stock."""
    product_ids = sorted({item.product_id for item in order_items})
    products = {
        product.id: product
        for product in (
            await db.execute(
                select(Product).where(Product.id.in_(product_ids)).order_by(Product.id)
            )
        )
        .scalars()
        .all()
    }
    as_of = datetime.now(timezone.utc)
    enabled = bool(runtime_values.get("enable_inventory", False))
    prices = {}
    if pricing_context is not None:
        requested = aggregate_pricing_quantities(
            (item.product_id, item.quantity) for item in order_items
        )
        quantities = {}
        for product in products.values():
            limits = [
                v
                for v in (product.max_quantity, product.available_stock if enabled else None)
                if v is not None
            ]
            quantities[product.id] = (
                normalize_quantity(
                    requested[product.id],
                    product.minimum_order,
                    product.order_increment,
                    min(limits) if limits else None,
                )
                or product.minimum_order
            )
        prices = await load_quantity_prices(
            db, pricing_context, products.values(), quantities, as_of=as_of
        )
    result: list[dict[str, Any]] = []
    for item in order_items:
        product = products.get(item.product_id)
        issues: list[str] = []
        if product is None:
            result.append(
                {
                    "order_item_id": item.id,
                    "product_id": item.product_id,
                    "requested_quantity": item.quantity,
                    "state": "unavailable",
                    "issues": ["PRODUCT_NOT_FOUND"],
                }
            )
            continue
        pricing = (
            prices[product.id][0]
            if pricing_context is not None
            else resolve_product_price(product, as_of)
        )
        requested = int(item.quantity)
        minimum = max(int(product.minimum_order or 1), 1)
        increment = max(int(product.order_increment or 1), 1)
        available = product.available_stock if enabled else None
        historical_price = getattr(item, "unit_price", None)
        if historical_price is not None and historical_price != pricing.effective_price:
            issues.append("PRICE_CHANGED")
        historical_price_unit = getattr(item, "price_unit", None)
        current_price_unit = getattr(product, "price_unit", None) or "each"
        stored_historical_pieces = getattr(item, "pieces_per_unit", None)
        historical_pieces = (
            stored_historical_pieces
            if stored_historical_pieces is not None
            else 1
            if historical_price_unit == "each"
            else LEGACY_PIECES_PER_UNIT.get(historical_price_unit)
            if isinstance(historical_price_unit, str)
            else None
        )
        current_pieces = getattr(product, "pieces_per_unit", 1) or 1
        historical_custom_label = getattr(item, "custom_unit_label", None)
        current_custom_label = getattr(product, "custom_unit_label", None)
        historical_unit_metadata_incomplete = (
            historical_price_unit not in (None, "each", *LEGACY_PIECES_PER_UNIT)
            and historical_pieces is None
        ) or (historical_price_unit == "custom" and historical_custom_label is None)
        if historical_price_unit is not None and (
            historical_price_unit != current_price_unit
            or historical_pieces is not None
            and historical_pieces != current_pieces
            or historical_price_unit == "custom"
            and historical_custom_label != current_custom_label
            or historical_unit_metadata_incomplete
        ):
            issues.append("PRICE_UNIT_CHANGED")
        limits = [value for value in (product.max_quantity, available) if value is not None]
        suggested = normalize_quantity(
            requested, minimum, increment, min(limits) if limits else None
        )
        if product.max_quantity is not None and requested > product.max_quantity:
            issues.append("MAX_QUANTITY_CHANGED")
        if suggested != requested:
            issues.append("ORDER_RULE_CHANGED")
        if not product.active:
            state = "unavailable"
            suggested = None
            issues.append("PRODUCT_INACTIVE")
        elif enabled and (available or 0) <= 0:
            state = "unavailable"
            suggested = None
            issues.append("OUT_OF_STOCK")
        elif suggested is None:
            state = "unavailable"
            issues.append("NO_VALID_QUANTITY")
        elif enabled and requested > (available or 0):
            state = "adjusted"
            issues.append("INSUFFICIENT_STOCK")
        else:
            state = "available" if not issues else "adjusted"
        result.append(
            {
                "order_item_id": item.id,
                "product_id": product.id,
                "name": product.name,
                "sku": product.sku,
                "pack": product.pack,
                "requested_quantity": requested,
                "suggested_quantity": suggested,
                "current_price": pricing.effective_price,
                "priced_for_quantity": prices[product.id][0].priced_for_quantity
                if pricing_context is not None
                else None,
                "historical_price": historical_price,
                "current_price_unit": current_price_unit,
                "historical_price_unit": historical_price_unit,
                "current_pieces_per_unit": current_pieces,
                "historical_pieces_per_unit": historical_pieces,
                "current_custom_unit_label": current_custom_label,
                "historical_custom_unit_label": historical_custom_label,
                "available_stock": available
                if getattr(product, "show_stock_to_buyers", False)
                else None,
                "state": state,
                "issues": issues,
            }
        )
    return result


async def lock_and_validate_products_for_order(
    db: AsyncSession,
    items: list[Any],
    runtime_values: dict[str, Any],
    *,
    pricing_context: PricingContext | None = None,
) -> tuple[dict[int, Product], Decimal, int, list[dict[str, Any]], list[dict[str, Any]]]:
    """Lock products in ascending ID order, validate constraints, calculate totals, and return order items data."""
    product_ids = sorted({item.product_id for item in items})
    result = await db.execute(
        select(Product).where(Product.id.in_(product_ids)).order_by(Product.id).with_for_update()
    )
    products = {product.id: product for product in result.scalars().all()}

    as_of = datetime.now(timezone.utc)
    prices = {}
    if pricing_context is not None:
        try:
            quantities = aggregate_pricing_quantities(
                (item.product_id, item.quantity) for item in items
            )
        except ValueError as error:
            raise HTTPException(422, detail={"code": "INPUT_INVALID"}) from error
        prices = await load_quantity_prices(
            db,
            pricing_context,
            products.values(),
            {identity: quantities[identity] for identity in products},
            as_of=as_of,
        )
    requested_quantities: dict[int, int] = defaultdict(int)
    total = Decimal("0")
    total_items = 0
    price_warnings: list[dict[str, Any]] = []
    order_items_data: list[dict[str, Any]] = []

    for item in items:
        product = products.get(item.product_id)
        if product is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={
                    "code": "PRODUCT_NOT_FOUND",
                    "detail": "PRODUCT_NOT_FOUND",
                    "message": f"Product {item.product_id} was not found",
                    "product_id": item.product_id,
                },
            )
        if not product.active:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail={
                    "code": "PRODUCT_NOT_ACTIVE",
                    "detail": "PRODUCT_NOT_ACTIVE",
                    "message": f"Product '{product.name}' is no longer active",
                    "product_id": product.id,
                },
            )
        if item.quantity < product.minimum_order:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Minimum order for {product.name} is {product.minimum_order}",
            )
        if (item.quantity - product.minimum_order) % product.order_increment != 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Quantity for {product.name} must be in multiples of {product.order_increment} (minimum {product.minimum_order})",
            )
        requested_quantities[product.id] += item.quantity
        if (
            product.max_quantity is not None
            and requested_quantities[product.id] > product.max_quantity
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Maximum quantity for {product.name} is {product.max_quantity}",
            )

        if bool(runtime_values.get("enable_inventory", False)):
            if not product.inventory_initialized:
                raise HTTPException(status_code=409, detail={"code": "INVENTORY_NOT_INITIALIZED"})
            available = product.available_stock
            if requested_quantities[product.id] > available:
                stock_visible = bool(product.show_stock_to_buyers)
                message = (
                    f"Only {available} units available for {product.name}"
                    if stock_visible
                    else f"Not enough stock is available for {product.name}"
                )
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail={
                        "code": "INSUFFICIENT_STOCK",
                        "detail": "INSUFFICIENT_STOCK",
                        "message": message,
                        "product_id": product.id,
                        "available_stock": available if stock_visible else None,
                        "requested_quantity": requested_quantities[product.id],
                    },
                )

        pricing = (
            prices[product.id][0]
            if pricing_context is not None
            else resolve_product_price(product, as_of)
        )
        expected_price = getattr(item, "expected_unit_price", None)
        expected_price_unit = getattr(item, "expected_price_unit", None)
        current_price_unit = getattr(product, "price_unit", None) or "each"
        current_pieces = getattr(product, "pieces_per_unit", 1) or 1
        current_custom_label = getattr(product, "custom_unit_label", None)
        expected_pieces = getattr(item, "expected_pieces_per_unit", None)
        expected_custom_label = getattr(item, "expected_custom_unit_label", None)
        if expected_price_unit is None:
            if current_price_unit not in ("each", *LEGACY_PIECES_PER_UNIT):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail={
                        "code": "SELLING_UNIT_CONFIRMATION_REQUIRED",
                        "message": "Refresh the product and confirm its selling unit before ordering",
                        "product_id": product.id,
                        "current_price_unit": current_price_unit,
                        "current_pieces_per_unit": current_pieces,
                        "current_custom_unit_label": current_custom_label,
                        "current_price": str(pricing.effective_price),
                    },
                )
            expected_price_unit = current_price_unit
        if expected_pieces is None:
            if expected_price_unit == "each":
                expected_pieces = 1
            else:
                expected_pieces = LEGACY_PIECES_PER_UNIT.get(expected_price_unit)
        if expected_price_unit not in ("each", *LEGACY_PIECES_PER_UNIT) and expected_pieces is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "SELLING_UNIT_CONFIRMATION_REQUIRED",
                    "message": "Refresh the product and confirm its piece count before ordering",
                    "product_id": product.id,
                    "current_price_unit": current_price_unit,
                    "current_pieces_per_unit": current_pieces,
                    "current_custom_unit_label": current_custom_label,
                    "current_price": str(pricing.effective_price),
                },
            )
        if expected_price_unit == "custom" and expected_custom_label is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "SELLING_UNIT_CONFIRMATION_REQUIRED",
                    "message": "Refresh the product and confirm its custom selling-unit name before ordering",
                    "product_id": product.id,
                    "current_price_unit": current_price_unit,
                    "current_pieces_per_unit": current_pieces,
                    "current_custom_unit_label": current_custom_label,
                    "current_price": str(pricing.effective_price),
                },
            )
        price_changed = (
            expected_price is not None and Decimal(str(expected_price)) != pricing.effective_price
        )
        price_unit_changed = expected_price_unit != current_price_unit
        pieces_changed = expected_pieces is not None and expected_pieces != current_pieces
        custom_label_changed = (
            expected_price_unit == "custom" and expected_custom_label != current_custom_label
        )
        context_changed = pricing_context is not None and any(
            expected is not None and expected != actual
            for expected, actual in (
                (getattr(item, "expected_price_source", None), prices[product.id][0].price_source),
                (
                    getattr(item, "expected_price_rule_id", None),
                    str(prices[product.id][0].price_rule_id)
                    if prices[product.id][0].price_rule_id is not None
                    else None,
                ),
                (
                    getattr(item, "expected_price_rule_version", None),
                    prices[product.id][0].price_rule_version,
                ),
                (
                    getattr(item, "expected_pricing_revision", None),
                    pricing_context.pricing_revision,
                ),
                (
                    getattr(item, "expected_inventory_unit_version", None),
                    product.inventory_unit_version,
                ),
            )
        )
        if (
            price_changed
            or price_unit_changed
            or pieces_changed
            or custom_label_changed
            or context_changed
        ):
            price_warnings.append(
                {
                    "product_id": product.id,
                    "name": product.name,
                    "expected": str(
                        expected_price if expected_price is not None else pricing.effective_price
                    ),
                    "current": str(pricing.effective_price),
                    "expected_price_unit": expected_price_unit,
                    "current_price_unit": current_price_unit,
                    "expected_pieces_per_unit": expected_pieces,
                    "current_pieces_per_unit": current_pieces,
                    "expected_custom_unit_label": expected_custom_label,
                    "current_custom_unit_label": current_custom_label,
                }
            )

        line_total = (pricing.effective_price * item.quantity).quantize(Decimal("0.01"))
        total += line_total
        if total > Decimal("999999999999.99"):
            raise HTTPException(422, detail={"code": "PRICE_TOTAL_OVERFLOW"})
        total_items += item.quantity
        order_items_data.append(
            {
                "product_id": product.id,
                "sku": product.sku,
                "product_name": product.name,
                "pack": product.pack,
                "price_unit": getattr(product, "price_unit", None) or "each",
                "pieces_per_unit": current_pieces,
                "custom_unit_label": current_custom_label,
                "quantity": item.quantity,
                "unit_price": pricing.effective_price,
                "original_price": pricing.comparison_price,
                "line_total": line_total,
                "fulfilled_quantity": 0,
                **(
                    {
                        "price_source": prices[product.id][0].price_source,
                        "price_rule_id": prices[product.id][0].price_rule_id,
                        "price_rule_version": prices[product.id][0].price_rule_version,
                        "pricing_revision": pricing_context.pricing_revision,
                    }
                    if pricing_context is not None
                    else {}
                ),
            }
        )

    return products, total, total_items, order_items_data, price_warnings


async def reserve_stock_for_items(
    db: AsyncSession,
    *,
    order_id: int,
    items: list[ReservationDemand],
    actor_id: int,
    request_id: str | None,
    enable_inventory: bool,
    authority: BuyerCommerceAuthority | None = None,
) -> None:
    """Persisted order/line reservation only; no counter-only submission writer."""
    if enable_inventory:
        await reserve_order_inventory(
            db,
            order_id=order_id,
            items=items,
            actor_id=actor_id,
            request_id=request_id,
            authority=authority,
        )


async def apply_transition_stock_effects(
    db: AsyncSession,
    items: list[Any],
    to_status: str,
    *,
    order_id: int,
    actor_id: int | None,
    request_id: str | None = None,
    enable_inventory: bool,
) -> None:
    """Delegate the owning order's exact effect; never mutate counters directly."""
    if not enable_inventory:
        return
    if to_status in {"rejected", "cancelled"}:
        await release_order_inventory(
            db, order_id=order_id, actor_id=actor_id, request_id=request_id
        )
    elif to_status == "dispatched":
        if actor_id is None:
            raise InventoryError("INSUFFICIENT_PERMISSION")
        await dispatch_order_inventory(
            db, order_id=order_id, actor_id=actor_id, request_id=request_id
        )


async def adjust_stock_for_decision_override(
    db: AsyncSession,
    items: list[Any],
    previous: str,
    decision: str,
    *,
    order_id: int,
    actor_id: int,
    request_id: str | None = None,
    enable_inventory: bool,
) -> None:
    """Reapproval reserves exact persisted lines through a new order effect."""
    if not enable_inventory or (previous, decision) != ("rejected", "approved"):
        return
    await prepare_order_reservation(
        db, order_id=order_id, product_ids=[item.product_id for item in items], actor_id=actor_id
    )
    ids = sorted({item.product_id for item in items})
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
    demands = []
    for item in items:
        product = products.get(item.product_id)
        if product is None:
            raise InventoryError("ORDER_PRODUCT_NOT_FOUND")
        if item.price_unit is None or item.pieces_per_unit is None:
            raise InventoryError("INVENTORY_ALLOCATION_MISMATCH")
        demands.append(
            ReservationDemand(
                order_item_id=item.id,
                product_id=item.product_id,
                quantity=item.quantity,
                price_unit=item.price_unit,
                pieces_per_unit=item.pieces_per_unit,
                custom_unit_label=item.custom_unit_label,
                inventory_unit_version=product.inventory_unit_version,
            )
        )
    await reserve_order_inventory(
        db, order_id=order_id, items=demands, actor_id=actor_id, request_id=request_id
    )


async def release_reservations_for_items(
    db: AsyncSession,
    items: list[Any],
    *,
    order_id: int,
    actor_id: int,
    request_id: str | None = None,
    enable_inventory: bool,
) -> None:
    """Reduction-only resize retains exact line IDs before their deletion."""
    if enable_inventory:
        await resize_order_inventory(
            db,
            order_id=order_id,
            quantities={item["order_item_id"]: item["final_quantity"] for item in items},
            actor_id=actor_id,
            request_id=request_id,
        )
