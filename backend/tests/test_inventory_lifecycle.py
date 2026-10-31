from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.modules.catalog.models import Product
from app.modules.catalog.service import catalog_product_row
from app.modules.inventory.services import (
    adjust_stock_for_decision_override,
    apply_transition_stock_effects,
    get_current_reorder_items,
    lock_and_validate_products_for_order,
    reserve_stock_for_items,
)
from app.modules.orders.models import OrderItem
from app.modules.orders.state_machine import is_valid_transition
from app.platform.settings.config import settings
from fastapi import HTTPException

from .conftest import FakeResult, FakeSession


@pytest.fixture(autouse=True)
def lifecycle_adapters(monkeypatch):
    for name in (
        "release_order_inventory",
        "dispatch_order_inventory",
        "resize_order_inventory",
        "reserve_order_inventory",
        "prepare_order_reservation",
    ):
        monkeypatch.setattr("app.modules.inventory.services." + name, AsyncMock())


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
        inventory_initialized=True,
        price_unit="each",
        pieces_per_unit=1,
        inventory_unit_version=1,
        minimum_order=1,
        order_increment=1,
        active=True,
    )


def item(*, quantity=10, fulfilled=0, fulfilled_explicit=False):
    return OrderItem(
        id=1,
        order_id=1,
        product_id=1,
        quantity=quantity,
        fulfilled_quantity=fulfilled,
        fulfilled_quantity_explicit=fulfilled_explicit,
        unit_price=Decimal("100"),
        price_unit="each",
        pieces_per_unit=1,
    )


@pytest.mark.asyncio
async def test_submission_reservation_delegates_only_when_tracking_enabled(monkeypatch):
    from app.modules.inventory.reservations import ReservationDemand

    post = AsyncMock()
    monkeypatch.setattr("app.modules.inventory.services.reserve_order_inventory", post)
    demand = ReservationDemand(
        order_item_id=1,
        product_id=1,
        quantity=10,
        price_unit="each",
        pieces_per_unit=1,
        custom_unit_label=None,
        inventory_unit_version=1,
    )
    db = FakeSession([])
    for enabled in (False, True):
        await reserve_stock_for_items(
            db, order_id=9, items=[demand], actor_id=4, request_id="qa", enable_inventory=enabled
        )
        assert post.await_count == int(enabled)
    assert post.await_args.kwargs["items"] == [demand]
    assert post.await_args.kwargs["order_id"] == 9


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("fulfilled", "fulfilled_explicit"),
    [(0, False), (0, True), (8, True)],
)
async def test_dispatch_delegates_without_reinterpreting_fulfilment(fulfilled, fulfilled_explicit):
    stocked = product()
    order_item = item(fulfilled=fulfilled, fulfilled_explicit=fulfilled_explicit)
    await apply_transition_stock_effects(
        FakeSession([FakeResult(rows=[stocked])]),
        [order_item],
        "dispatched",
        order_id=1,
        actor_id=2,
        enable_inventory=True,
    )
    from app.modules.inventory import services as inventory

    assert stocked.stock == 100 and stocked.reserved_stock == 10
    assert order_item.fulfilled_quantity == fulfilled
    assert order_item.fulfilled_quantity_explicit == fulfilled_explicit
    assert inventory.dispatch_order_inventory.await_args.kwargs["order_id"] == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("terminal_status", ["cancelled", "rejected"])
async def test_predispatch_terminal_state_delegates_the_owning_order(terminal_status):
    stocked = product()
    order_item = item(fulfilled=8)
    await apply_transition_stock_effects(
        FakeSession([FakeResult(rows=[stocked])]),
        [order_item],
        terminal_status,
        order_id=1,
        actor_id=2,
        enable_inventory=True,
    )
    assert stocked.stock == 100
    assert stocked.reserved_stock == 10
    assert order_item.fulfilled_quantity == 8


@pytest.mark.asyncio
async def test_reapproval_delegates_full_line_demand_without_counter_mutation():
    stocked = product(reserved=0)
    await adjust_stock_for_decision_override(
        FakeSession([FakeResult(rows=[stocked])]),
        [item(fulfilled=8)],
        "rejected",
        "approved",
        order_id=1,
        actor_id=2,
        enable_inventory=True,
    )
    assert stocked.stock == 100
    assert stocked.reserved_stock == 0
    from app.modules.inventory import services as inventory

    demand = inventory.reserve_order_inventory.await_args.kwargs["items"][0]
    assert demand.order_item_id == 1 and demand.quantity == 10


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

    dispatch_product = product(reserved=10)
    dispatch_item = item(fulfilled=8, fulfilled_explicit=True)
    await apply_transition_stock_effects(
        FakeSession([FakeResult(rows=[dispatch_product])]),
        [dispatch_item],
        "dispatched",
        order_id=1,
        actor_id=2,
        enable_inventory=runtime_enabled,
    )
    from app.modules.inventory import services as inventory

    assert dispatch_product.stock == 100 and dispatch_product.reserved_stock == 10
    assert inventory.dispatch_order_inventory.await_count == int(runtime_enabled)

    override_product = product(reserved=0)
    await adjust_stock_for_decision_override(
        FakeSession([FakeResult(rows=[override_product])]),
        [item()],
        "rejected",
        "approved",
        order_id=1,
        actor_id=2,
        enable_inventory=runtime_enabled,
    )
    assert override_product.reserved_stock == 0
    assert inventory.reserve_order_inventory.await_count == int(runtime_enabled)


@pytest.mark.asyncio
async def test_duplicate_product_lines_use_aggregate_stock_and_preserve_line_snapshots():
    stocked = product(stock=12, reserved=0)
    items = [
        SimpleNamespace(product_id=1, quantity=6, expected_unit_price=None),
        SimpleNamespace(product_id=1, quantity=6, expected_unit_price=None),
    ]

    products, total, total_items, order_items_data, _ = await lock_and_validate_products_for_order(
        FakeSession([FakeResult(rows=[stocked])]), items, {"enable_inventory": True}
    )

    assert total == Decimal("1200")
    assert total_items == 12
    assert [line["quantity"] for line in order_items_data] == [6, 6]
    assert stocked.reserved_stock == 0  # validation itself is read-only


@pytest.mark.asyncio
async def test_duplicate_product_lines_reject_aggregate_stock_without_reservation():
    stocked = product(stock=10, reserved=0)
    items = [
        SimpleNamespace(product_id=1, quantity=6, expected_unit_price=None),
        SimpleNamespace(product_id=1, quantity=6, expected_unit_price=None),
    ]

    with pytest.raises(HTTPException) as error:
        await lock_and_validate_products_for_order(
            FakeSession([FakeResult(rows=[stocked])]), items, {"enable_inventory": True}
        )

    assert error.value.status_code == 409
    assert error.value.detail["requested_quantity"] == 12
    assert stocked.reserved_stock == 0


@pytest.mark.asyncio
async def test_reorder_flags_unknown_or_changed_selling_unit_snapshots():
    current = product()
    current.price_unit = "box"
    current.pieces_per_unit = 36
    historical = OrderItem(
        id=7,
        order_id=1,
        product_id=1,
        quantity=2,
        fulfilled_quantity=2,
        unit_price=Decimal("100"),
        price_unit="box",
        pieces_per_unit=None,
        custom_unit_label=None,
    )

    result = await get_current_reorder_items(
        FakeSession([FakeResult(rows=[current])]), [historical], {"enable_inventory": False}
    )

    assert result[0]["historical_pieces_per_unit"] is None
    assert result[0]["current_pieces_per_unit"] == 36
    assert "PRICE_UNIT_CHANGED" in result[0]["issues"]


@pytest.mark.asyncio
async def test_reorder_infers_only_fixed_legacy_piece_counts():
    current = product()
    current.price_unit = "24pc"
    current.pieces_per_unit = 24
    historical = OrderItem(
        id=8,
        order_id=1,
        product_id=1,
        quantity=2,
        fulfilled_quantity=2,
        unit_price=Decimal("100"),
        price_unit="24pc",
        pieces_per_unit=None,
    )

    result = await get_current_reorder_items(
        FakeSession([FakeResult(rows=[current])]), [historical], {"enable_inventory": False}
    )

    assert result[0]["historical_pieces_per_unit"] == 24
    assert "PRICE_UNIT_CHANGED" not in result[0]["issues"]


@pytest.mark.asyncio
async def test_uninitialized_tracking_fails_closed_before_quantity_validation():
    stocked = product(stock=10, reserved=0)
    stocked.inventory_initialized = False
    with pytest.raises(HTTPException, match="INVENTORY_NOT_INITIALIZED"):
        await lock_and_validate_products_for_order(
            FakeSession([FakeResult(rows=[stocked])]),
            [SimpleNamespace(product_id=1, quantity=1)],
            {"enable_inventory": True},
        )
    assert stocked.reserved_stock == 0


def test_product_availability_subtracts_non_sellable_stock_without_changing_legacy_default():
    from app.modules.catalog.models import Product

    assert Product(stock=20, reserved_stock=4, non_sellable_stock=3).available_stock == 13
    assert Product(stock=20, reserved_stock=4).available_stock == 16
