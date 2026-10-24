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
    Product,
    normalize_quantity,
    resolve_product_price,
)
from app.platform.observability.observability import log_event
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


@dataclass
class InventoryError(RuntimeError):
    code: str


async def get_current_reorder_items(
    db: AsyncSession, order_items: list[Any], runtime_values: dict[str, Any]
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
        pricing = resolve_product_price(product, as_of)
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
) -> tuple[dict[int, Product], Decimal, int, list[dict[str, Any]], list[dict[str, Any]]]:
    """Lock products in ascending ID order, validate constraints, calculate totals, and return order items data."""
    product_ids = sorted({item.product_id for item in items})
    result = await db.execute(
        select(Product).where(Product.id.in_(product_ids)).order_by(Product.id).with_for_update()
    )
    products = {product.id: product for product in result.scalars().all()}

    as_of = datetime.now(timezone.utc)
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

        pricing = resolve_product_price(product, as_of)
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
        if price_changed or price_unit_changed or pieces_changed or custom_label_changed:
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
            }
        )

    return products, total, total_items, order_items_data, price_warnings


def reserve_stock_for_items(
    products: dict[int, Product],
    order_items_data: list[dict[str, Any]],
    *,
    enable_inventory: bool,
) -> None:
    """Reserve stock units for the created order."""
    if not enable_inventory:
        return

    requested_quantities: dict[int, int] = defaultdict(int)
    for item_data in order_items_data:
        requested_quantities[item_data["product_id"]] += item_data["quantity"]

    # Keep this guard even though the caller validates under a row lock. It
    # makes the mutation boundary all-or-nothing for duplicate product lines.
    for product_id, quantity in requested_quantities.items():
        product = products.get(product_id)
        if product is None or quantity > product.available_stock:
            raise InventoryError("INSUFFICIENT_STOCK")

    for product_id, quantity in requested_quantities.items():
        products[product_id].reserved_stock += quantity


async def apply_transition_stock_effects(
    db: AsyncSession,
    items: list[Any],
    to_status: str,
    *,
    order_id: int | str | None = None,
    request_id: str | None = None,
    enable_inventory: bool,
) -> None:
    """Adjust physical stock or reserved stock upon order state machine transitions."""
    if not enable_inventory:
        return
    releases_reservation = to_status in {"rejected", "cancelled"}
    deducts_on_hand = to_status in {"dispatched"}
    if not (releases_reservation or deducts_on_hand):
        return

    product_ids = sorted(
        {item.product_id if hasattr(item, "product_id") else item["product_id"] for item in items}
    )
    if not product_ids:
        return

    products_result = await db.execute(
        select(Product).where(Product.id.in_(product_ids)).order_by(Product.id).with_for_update()
    )
    products = {p.id: p for p in products_result.scalars().all()}

    for item in items:
        p_id = item.product_id if hasattr(item, "product_id") else item["product_id"]
        qty = item.quantity if hasattr(item, "quantity") else item["quantity"]
        raw_fulfilled = (
            item.fulfilled_quantity
            if hasattr(item, "fulfilled_quantity")
            else item.get("fulfilled_quantity")
        )
        fulfilled = raw_fulfilled if raw_fulfilled is not None else 0
        fulfillment_explicit = (
            getattr(item, "fulfilled_quantity_explicit", False)
            if hasattr(item, "fulfilled_quantity")
            else item.get("fulfilled_quantity_explicit", False)
        )
        product = products.get(p_id)
        if product is None:
            raise InventoryError("ORDER_PRODUCT_NOT_FOUND")
        if product.reserved_stock < qty:
            raise InventoryError("INVENTORY_RESERVATION_INCONSISTENT")
        if releases_reservation:
            product.reserved_stock -= qty
            log_event(
                action="inventory.stock.released",
                status=200,
                level="INFO",
                status_code=200,
                message="Order stock reservation released",
                order_id=order_id,
                product_id=product.id,
                released_quantity=qty,
                request_id=request_id,
            )
        elif deducts_on_hand:
            shipped_quantity = fulfilled if fulfillment_explicit else qty
            if product.stock < shipped_quantity:
                raise InventoryError("INSUFFICIENT_STOCK_AT_DISPATCH")
            product.stock -= shipped_quantity
            product.reserved_stock -= qty
            if hasattr(item, "fulfilled_quantity"):
                item.fulfilled_quantity = shipped_quantity
                item.fulfilled_quantity_explicit = True
            else:
                item["fulfilled_quantity"] = shipped_quantity
                item["fulfilled_quantity_explicit"] = True
            log_event(
                action="inventory.stock.deducted",
                status=200,
                level="INFO",
                status_code=200,
                message="Order stock deducted",
                order_id=order_id,
                product_id=product.id,
                deducted_quantity=shipped_quantity,
                released_quantity=qty - shipped_quantity,
                request_id=request_id,
            )


async def adjust_stock_for_decision_override(
    db: AsyncSession,
    items: list[Any],
    previous: str,
    decision: str,
    *,
    enable_inventory: bool,
) -> None:
    """Re-reserve stock for the exceptional rejected-to-approved transition.

    Approved-to-rejected uses the ordinary terminal transition release path;
    keeping release out of this helper prevents duplicate reservation effects.
    """
    if not enable_inventory or (previous, decision) != ("rejected", "approved"):
        return

    product_ids = sorted(
        {item.product_id if hasattr(item, "product_id") else item["product_id"] for item in items}
    )
    products = {
        product.id: product
        for product in (
            await db.execute(
                select(Product)
                .where(Product.id.in_(product_ids))
                .order_by(Product.id)
                .with_for_update()
            )
        )
        .scalars()
        .all()
    }
    reserved_quantities: dict[int, int] = defaultdict(int)
    for item in items:
        p_id = item.product_id if hasattr(item, "product_id") else item["product_id"]
        qty = item.quantity if hasattr(item, "quantity") else item["quantity"]
        reserved_quantities[p_id] += qty

    insufficient = any(
        products.get(product_id) is None or quantity > products[product_id].available_stock
        for product_id, quantity in reserved_quantities.items()
    )
    if insufficient:
        raise InventoryError("INSUFFICIENT_STOCK_FOR_OVERRIDE")
    for product_id, quantity in reserved_quantities.items():
        products[product_id].reserved_stock += quantity


async def release_reservations_for_items(
    db: AsyncSession,
    items: list[Any],
    *,
    enable_inventory: bool,
) -> None:
    """Release reserved stock for a batch of order items."""
    if not enable_inventory:
        return
    product_ids = sorted(
        {item.product_id if hasattr(item, "product_id") else item["product_id"] for item in items}
    )
    if not product_ids:
        return
    locked_products = (
        (
            await db.execute(
                select(Product)
                .where(Product.id.in_(product_ids))
                .order_by(Product.id)
                .with_for_update()
            )
        )
        .scalars()
        .all()
    )
    products = {product.id: product for product in locked_products}

    release_quantities: dict[int, int] = defaultdict(int)
    for item in items:
        p_id = item.product_id if hasattr(item, "product_id") else item["product_id"]
        qty = item.quantity if hasattr(item, "quantity") else item["quantity"]
        release_quantities[p_id] += qty

    for p_id, qty in release_quantities.items():
        product = products.get(p_id)
        if product is None:
            raise InventoryError("ORDER_PRODUCT_NOT_FOUND")
        if product.reserved_stock < qty:
            raise InventoryError("INVENTORY_RESERVATION_INCONSISTENT")

    for p_id, qty in release_quantities.items():
        product = products[p_id]
        product.reserved_stock -= qty
