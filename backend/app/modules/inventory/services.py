"""Inventory business operations (spec §7.2, §9).

Owns availability checking, reservation, release, physical deduction,
and reservation expiry sweep for products.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.modules.catalog.public import Product
from app.modules.inventory.models import StockAdjustment


@dataclass
class InventoryError(RuntimeError):
    code: str


async def lock_and_validate_products_for_order(
    db: AsyncSession,
    items: list[Any],
    runtime_values: dict[str, Any],
) -> tuple[dict[int, Product], Decimal, int, list[dict[str, Any]], list[dict[str, Any]]]:
    """Lock products in ascending ID order, validate constraints, calculate totals, and return order items data."""
    product_ids = sorted({item.product_id for item in items})
    result = await db.execute(
        select(Product)
        .where(Product.id.in_(product_ids))
        .order_by(Product.id)
        .with_for_update()
    )
    products = {product.id: product for product in result.scalars().all()}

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
        if product.max_quantity is not None and item.quantity > product.max_quantity:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Maximum quantity for {product.name} is {product.max_quantity}",
            )

        if settings.enable_inventory:
            available = product.available_stock
            if item.quantity > available:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail={
                        "code": "INSUFFICIENT_STOCK",
                        "detail": "INSUFFICIENT_STOCK",
                        "message": f"Only {available} units available for {product.name}",
                        "product_id": product.id,
                        "available_stock": available,
                        "requested_quantity": item.quantity,
                    },
                )

        expected_price = getattr(item, "expected_unit_price", None)
        if expected_price is not None and Decimal(str(expected_price)) != product.price:
            price_warnings.append({
                "product_id": product.id,
                "name": product.name,
                "expected": str(expected_price),
                "current": str(product.price),
            })

        line_total = (product.price * item.quantity).quantize(Decimal("0.01"))
        total += line_total
        total_items += item.quantity
        order_items_data.append({
            "product_id": product.id,
            "sku": product.sku,
            "product_name": product.name,
            "pack": product.pack,
            "quantity": item.quantity,
            "unit_price": product.price,
            "original_price": product.old_price,
            "line_total": line_total,
            "fulfilled_quantity": 0,
        })

    return products, total, total_items, order_items_data, price_warnings


def reserve_stock_for_items(
    products: dict[int, Product],
    order_items_data: list[dict[str, Any]],
) -> None:
    """Reserve stock units for the created order."""
    if not settings.enable_inventory:
        return

    for item_data in order_items_data:
        product = products[item_data["product_id"]]
        product.reserved_stock += item_data["quantity"]


async def apply_transition_stock_effects(
    db: AsyncSession,
    items: list[Any],
    to_status: str,
    *,
    order_id: int | str | None = None,
    request_id: str | None = None,
) -> None:
    """Adjust physical stock or reserved stock upon order state machine transitions."""
    if not settings.enable_inventory:
        return
    releases_reservation = to_status in {"rejected", "cancelled"}
    deducts_on_hand = to_status in {"dispatched"}
    if not (releases_reservation or deducts_on_hand):
        return

    product_ids = sorted({item.product_id if hasattr(item, "product_id") else item["product_id"] for item in items})
    if not product_ids:
        return

    products_result = await db.execute(
        select(Product).where(Product.id.in_(product_ids)).order_by(Product.id).with_for_update()
    )
    products = {p.id: p for p in products_result.scalars().all()}

    for item in items:
        p_id = item.product_id if hasattr(item, "product_id") else item["product_id"]
        qty = item.quantity if hasattr(item, "quantity") else item["quantity"]
        raw_fulfilled = item.fulfilled_quantity if hasattr(item, "fulfilled_quantity") else item.get("fulfilled_quantity")
        fulfilled = raw_fulfilled if raw_fulfilled is not None else 0
        product = products.get(p_id)
        if product is None:
            continue
        outstanding = qty - fulfilled
        if releases_reservation and outstanding > 0:
            product.reserved_stock = max(0, product.reserved_stock - outstanding)
            log_event(
                action="inventory.stock.released",
                status=200,
                level="INFO",
                status_code=200,
                message="Order stock reservation released",
                order_id=order_id,
                product_id=product.id,
                released_quantity=outstanding,
                request_id=request_id,
            )
        elif deducts_on_hand and outstanding > 0:
            product.stock = max(0, product.stock - outstanding)
            product.reserved_stock = max(0, product.reserved_stock - outstanding)
            log_event(
                action="inventory.stock.deducted",
                status=200,
                level="INFO",
                status_code=200,
                message="Order stock deducted",
                order_id=order_id,
                product_id=product.id,
                deducted_quantity=outstanding,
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
    """Adjust reserved stock during a Super Admin order decision override."""
    if not enable_inventory:
        return

    product_ids = sorted({item.product_id if hasattr(item, "product_id") else item["product_id"] for item in items})
    products = {
        product.id: product
        for product in (
            await db.execute(
                select(Product).where(Product.id.in_(product_ids)).order_by(Product.id).with_for_update()
            )
        ).scalars().all()
    }
    outstanding: dict[int, int] = defaultdict(int)
    for item in items:
        p_id = item.product_id if hasattr(item, "product_id") else item["product_id"]
        qty = item.quantity if hasattr(item, "quantity") else item["quantity"]
        fulfilled = item.fulfilled_quantity if hasattr(item, "fulfilled_quantity") else item["fulfilled_quantity"]
        outstanding[p_id] += qty - fulfilled

    if previous == "rejected" and decision == "approved":
        insufficient = any(
            products.get(product_id) is None
            or quantity > products[product_id].available_stock
            for product_id, quantity in outstanding.items()
        )
        if insufficient:
            raise InventoryError("INSUFFICIENT_STOCK_FOR_OVERRIDE")
        for product_id, quantity in outstanding.items():
            products[product_id].reserved_stock += quantity
    elif previous == "approved" and decision == "rejected":
        inconsistent = any(
            products.get(product_id) is None
            or quantity > products[product_id].reserved_stock
            for product_id, quantity in outstanding.items()
        )
        if inconsistent:
            raise InventoryError("INVENTORY_RESERVATION_INCONSISTENT")
        for product_id, quantity in outstanding.items():
            products[product_id].reserved_stock -= quantity


async def release_reservations_for_items(
    db: AsyncSession,
    items: list[Any],
) -> None:
    """Release reserved stock for a batch of order items."""
    product_ids = sorted({item.product_id if hasattr(item, "product_id") else item["product_id"] for item in items})
    if not product_ids:
        return
    locked_products = (
        await db.execute(
            select(Product)
            .where(Product.id.in_(product_ids))
            .order_by(Product.id)
            .with_for_update()
        )
    ).scalars().all()
    products = {product.id: product for product in locked_products}

    for item in items:
        p_id = item.product_id if hasattr(item, "product_id") else item["product_id"]
        qty = item.quantity if hasattr(item, "quantity") else item["quantity"]
        fulfilled = item.fulfilled_quantity if hasattr(item, "fulfilled_quantity") else item["fulfilled_quantity"]
        outstanding = max(0, qty - fulfilled)
        product = products.get(p_id)
        if product is not None and outstanding:
            product.reserved_stock = max(0, product.reserved_stock - outstanding)


async def re_reserve_stock_on_fulfillment_reduction(
    db: AsyncSession,
    *,
    product_id: int,
    additional_reserved: int,
    order_number: str,
    previous_fulfilled: int,
    new_fulfilled: int,
    actor_id: int | None,
) -> None:
    """Re-reserve stock when admin reduces fulfillment quantity before dispatch."""
    product = (
        await db.execute(
            select(Product).where(Product.id == product_id).with_for_update()
        )
    ).scalar_one_or_none()
    if product is not None:
        product.reserved_stock += additional_reserved
        log_event(
            action="inventory.stock.adjusted",
            status=200,
            level="INFO",
            status_code=200,
            message="Inventory adjusted from fulfillment change",
            order_id=order_number,
            product_id=product_id,
            previous_fulfilled=previous_fulfilled,
            new_fulfilled=new_fulfilled,
            actor_id=actor_id,
        )
