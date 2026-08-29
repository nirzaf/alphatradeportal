from decimal import Decimal
from types import SimpleNamespace

import pytest
from app.modules.catalog.models import Product
from app.modules.catalog.service import catalog_product_row
from app.modules.inventory.services import (
    adjust_stock_for_decision_override,
    apply_transition_stock_effects,
    lock_and_validate_products_for_order,
    reserve_stock_for_items,
)
from app.modules.orders.models import OrderItem
from app.modules.orders.state_machine import is_valid_transition
from app.platform.settings.config import settings
from fastapi import HTTPException

from .conftest import FakeResult, FakeSession


def product(*, stock=100, reserved=10):
    return Product(
        id=1,
        sku="SKU-1",
        name="Tea",
        category="Drinks",
        pack="case",
        price=Decimal("100"),
        stock=stock,
        reserved_stock=reserved,
        minimum_order=1,
        order_increment=1,
        active=True,
    )


def item(*, quantity=10, fulfilled=0):
    return OrderItem(
        id=1,
        order_id=1,
        product_id=1,
        quantity=quantity,
        fulfilled_quantity=fulfilled,
        unit_price=Decimal("100"),
    )


def test_submission_reserves_without_deducting_stock_and_flag_is_explicit():
    stocked = product(reserved=0)
    reserve_stock_for_items(
        {1: stocked}, [{"product_id": 1, "quantity": 10}], enable_inventory=True
    )
    assert (stocked.stock, stocked.reserved_stock) == (100, 10)

    disabled = product(reserved=0)
    reserve_stock_for_items(
        {1: disabled}, [{"product_id": 1, "quantity": 10}], enable_inventory=False
    )
    assert (disabled.stock, disabled.reserved_stock) == (100, 0)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("fulfilled", "expected_stock", "expected_fulfilled"),
    [(0, 90, 10), (8, 92, 8)],
)
async def test_dispatch_deducts_shipped_and_clears_full_reservation(
    fulfilled, expected_stock, expected_fulfilled
):
    stocked = product()
    order_item = item(fulfilled=fulfilled)
    await apply_transition_stock_effects(
        FakeSession([FakeResult(rows=[stocked])]),
        [order_item],
        "dispatched",
        enable_inventory=True,
    )
    assert stocked.stock == expected_stock
    assert stocked.reserved_stock == 0
    assert order_item.fulfilled_quantity == expected_fulfilled


@pytest.mark.asyncio
@pytest.mark.parametrize("terminal_status", ["cancelled", "rejected"])
async def test_predispatch_terminal_state_releases_full_quantity(terminal_status):
    stocked = product()
    order_item = item(fulfilled=8)
    await apply_transition_stock_effects(
        FakeSession([FakeResult(rows=[stocked])]),
        [order_item],
        terminal_status,
        enable_inventory=True,
    )
    assert stocked.stock == 100
    assert stocked.reserved_stock == 0
    assert order_item.fulfilled_quantity == 8


@pytest.mark.asyncio
async def test_reapproval_rereserves_full_current_quantity():
    stocked = product(reserved=0)
    await adjust_stock_for_decision_override(
        FakeSession([FakeResult(rows=[stocked])]),
        [item(fulfilled=8)],
        "rejected",
        "approved",
        enable_inventory=True,
    )
    assert stocked.stock == 100
    assert stocked.reserved_stock == 10


def test_super_admin_override_cannot_fall_through_to_normal_transitions():
    assert is_valid_transition("approved", "rejected", allow_override=True)
    assert is_valid_transition("rejected", "approved", allow_override=True)
    assert not is_valid_transition("submitted", "approved", allow_override=True)
    assert not is_valid_transition("submitted", "rejected", allow_override=True)


@pytest.mark.asyncio
@pytest.mark.parametrize("runtime_enabled", [False, True])
async def test_effective_runtime_flag_wins_over_opposite_static_value(monkeypatch, runtime_enabled):
    monkeypatch.setattr(settings, "enable_inventory", not runtime_enabled)
    runtime_values = {"enable_inventory": runtime_enabled}

    catalog_product = product(stock=10, reserved=8)
    catalog_product.show_stock_to_buyers = True
    assert catalog_product_row(catalog_product, runtime_enabled)["stock"] == (
        2 if runtime_enabled else 10
    )

    validation_product = product(stock=10, reserved=8)
    validation_session = FakeSession([FakeResult(rows=[validation_product])])
    requested_items = [SimpleNamespace(product_id=1, quantity=3, expected_unit_price=None)]
    if runtime_enabled:
        with pytest.raises(HTTPException) as error:
            await lock_and_validate_products_for_order(
                validation_session, requested_items, runtime_values
            )
        assert error.value.status_code == 409
    else:
        await lock_and_validate_products_for_order(
            validation_session, requested_items, runtime_values
        )

    reservation_product = product(reserved=0)
    reserve_stock_for_items(
        {1: reservation_product},
        [{"product_id": 1, "quantity": 4}],
        enable_inventory=runtime_enabled,
    )
    assert reservation_product.reserved_stock == (4 if runtime_enabled else 0)

    for terminal_status in ("cancelled", "rejected"):
        terminal_product = product(reserved=10)
        await apply_transition_stock_effects(
            FakeSession([FakeResult(rows=[terminal_product])]),
            [item()],
            terminal_status,
            enable_inventory=runtime_enabled,
        )
        assert terminal_product.reserved_stock == (0 if runtime_enabled else 10)
        assert terminal_product.stock == 100

    dispatch_product = product(reserved=10)
    dispatch_item = item(fulfilled=8)
    await apply_transition_stock_effects(
        FakeSession([FakeResult(rows=[dispatch_product])]),
        [dispatch_item],
        "dispatched",
        enable_inventory=runtime_enabled,
    )
    assert dispatch_product.stock == (92 if runtime_enabled else 100)
    assert dispatch_product.reserved_stock == (0 if runtime_enabled else 10)

    override_product = product(reserved=0)
    await adjust_stock_for_decision_override(
        FakeSession([FakeResult(rows=[override_product])]),
        [item()],
        "rejected",
        "approved",
        enable_inventory=runtime_enabled,
    )
    assert override_product.reserved_stock == (10 if runtime_enabled else 0)
