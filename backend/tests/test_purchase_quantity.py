from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from app.modules.buyers.features_router import router
from app.modules.catalog.quantity import normalize_quantity
from app.modules.inventory.services import get_current_reorder_items
from starlette.routing import Match


@pytest.mark.parametrize(
    "requested,minimum,increment,maximum,expected",
    [
        (22, 10, 6, 13, 10),
        (11, 10, 6, None, 16),
        (20, 10, 6, 9, None),
        (16, 10, 6, 16, 16),
        (1, 10, 6, 50, 10),
        (100, 10, 6, 27, 22),
    ],
)
def test_normalization(requested, minimum, increment, maximum, expected):
    assert normalize_quantity(requested, minimum, increment, maximum) == expected


def test_import_route_is_not_shadowed():
    scope = {
        "type": "http",
        "path": "/api/v1/buyer/saved-products/import",
        "method": "POST",
        "root_path": "",
    }
    match = next(route for route in router.routes if route.matches(scope)[0] == Match.FULL)
    assert match.endpoint.__name__ == "import_legacy_favorites"


@pytest.mark.asyncio
@pytest.mark.parametrize("show_stock", [False, True])
async def test_reorder_hides_stock_and_returns_valid_quantity(show_stock):
    product = SimpleNamespace(
        id=1,
        minimum_order=10,
        order_increment=6,
        max_quantity=13,
        available_stock=50,
        active=True,
        name="Product",
        sku="SKU",
        pack="box",
        price=10,
        show_stock_to_buyers=show_stock,
    )
    result = MagicMock()
    result.scalars.return_value.all.return_value = [product]
    db = SimpleNamespace(execute=AsyncMock(return_value=result))
    rows = await get_current_reorder_items(
        db,
        [SimpleNamespace(id=2, product_id=1, quantity=22)],
        {"enable_inventory": True, "show_stock_to_buyers": False},
    )
    assert rows[0]["available_stock"] == (50 if show_stock else None)
    assert rows[0]["suggested_quantity"] == 10
