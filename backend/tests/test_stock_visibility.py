"""Buyer-safe stock visibility (P0) tests.

Exact on-hand / available quantities must never reach buyer-facing payloads
unless the product explicitly opts in via ``show_stock_to_buyers``.  The
behaviours below apply identically to the legacy catalog listing, the detail
endpoint, and the buyer portal payload.
"""

from decimal import Decimal

import pytest
from app.modules.catalog.models import Product
from app.modules.catalog.products_router import _product_out, _product_row
from app.modules.catalog.service import catalog_product_row
from app.platform.settings.config import settings

from .conftest import FakeResult, FakeSession, make_user


@pytest.fixture
def buyer_identity(monkeypatch):
    async def fake_verify(_token):
        return {"sub": "auth-1", "email": "buyer@example.com", "mfa": False}

    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", fake_verify)


@pytest.fixture(autouse=True)
def isolated_catalog_read_policy(catalog_read_pricing_boundary):
    return catalog_read_pricing_boundary


def make_product(product_id=1, stock=10, reserved=2, show_stock=False):
    product = Product(
        id=product_id,
        sku=f"SKU-{product_id}",
        name="Ceylon Tea",
        category="Beverages",
        pack="12 boxes",
        price=Decimal("100.00"),
        old_price=None,
        stock=stock,
        reserved_stock=reserved,
        minimum_order=1,
        order_increment=1,
        active=True,
        show_stock_to_buyers=show_stock,
    )
    product.images = []
    product.image_url = "https://cdn.test/tea.jpg"
    return product


@pytest.mark.parametrize("builder", [catalog_product_row, _product_row])
def test_visibility_off_never_discloses_exact_quantity(builder, monkeypatch):
    """Behaviour 1: visibility off -> no exact quantity in any buyer row."""
    product = make_product(show_stock=False)
    monkeypatch.setattr(settings, "enable_inventory", False)
    row = builder(product, False) if builder is catalog_product_row else builder(product)
    assert row["stock"] is None
    assert "reserved" not in {k.lower() for k in row}
    monkeypatch.setattr(settings, "enable_inventory", True)
    row = (
        builder(product, True)
        if builder is catalog_product_row
        else builder(product, enable_inventory=True)
    )
    assert row["stock"] is None


@pytest.mark.parametrize("builder", [catalog_product_row, _product_row])
def test_visibility_on_discloses_available_not_reserved(builder, monkeypatch):
    """Behaviours 2 + 4: exact quantity is available stock; reserved never leaks."""
    product = make_product(stock=10, reserved=2, show_stock=True)
    monkeypatch.setattr(settings, "enable_inventory", True)
    row = (
        builder(product, True)
        if builder is catalog_product_row
        else builder(product, enable_inventory=True)
    )
    assert row["stock"] == 8  # 10 - 2 reserved
    assert row["inStock"] is True
    assert "reserved_stock" not in row
    assert "reserved" not in {k.lower() for k in row}


def test_visibility_on_without_inventory_discloses_on_hand_only(monkeypatch):
    """Behaviour 2 (no inventory module): on-hand stock when opted in."""
    product = make_product(stock=7, reserved=2, show_stock=True)
    monkeypatch.setattr(settings, "enable_inventory", False)
    assert catalog_product_row(product, False)["stock"] == 7
    assert _product_row(product)["stock"] == 7


def test_inventory_disabled_never_exposes_raw_stock(monkeypatch):
    """Behaviour 5: inventory off -> buyer rows carry no raw stock unless opted in."""
    monkeypatch.setattr(settings, "enable_inventory", False)
    for show_stock in (False, True):
        product = make_product(show_stock=show_stock)
        row = catalog_product_row(product, False)
        assert row["stock"] == (product.stock if show_stock else None)


def test_out_of_stock_reported_without_quantity(monkeypatch):
    """Behaviour 7: out-of-stock state is communicated without disclosing quantity."""
    product = make_product(stock=0, reserved=0, show_stock=False)
    monkeypatch.setattr(settings, "enable_inventory", True)
    row = catalog_product_row(product, True)
    assert row["inStock"] is False
    assert row["availability"] == "out_of_stock"
    assert row["stock"] is None


def test_zero_stock_remains_orderable_when_inventory_is_disabled(monkeypatch):
    product = make_product(stock=0, reserved=0, show_stock=False)
    monkeypatch.setattr(settings, "enable_inventory", False)
    row = catalog_product_row(product, False)
    assert row["inventoryEnabled"] is False
    assert row["inStock"] is True
    assert row["availability"] == "in_stock"


def test_admin_serialization_always_returns_exact_stock(monkeypatch):
    """Behaviour 3: the admin product payload keeps exact stock + reservations."""
    product = make_product(stock=10, reserved=2, show_stock=False)
    out = _product_out(product)
    assert out["stock"] == 10
    assert out["reservedStock"] == 2
    assert out["showStockToBuyers"] is False


def test_catalog_listing_obeys_visibility(client, buyer_identity, monkeypatch):
    """Behaviour 1/2 at the route level: GET /api/v1/catalog."""
    monkeypatch.setattr(settings, "enable_inventory", True)
    buyer = make_user()
    hidden = make_product(product_id=1, stock=10, reserved=2, show_stock=False)
    visible = make_product(product_id=2, stock=10, reserved=2, show_stock=True)
    merged = FakeSession(
        [
            FakeResult(buyer),
            FakeResult(value=2),
            FakeResult(rows=[hidden, visible]),
            FakeResult(rows=[]),  # active category localization
            FakeResult(rows=[]),  # best-seller merchandising query
        ]
    )
    client.sessions.append(merged)

    response = client.get(
        "/api/v1/catalog?page=1&limit=10", headers={"Authorization": "Bearer valid-token"}
    )

    assert response.status_code == 200
    items = {item["id"]: item for item in response.json()["items"]}
    assert items[1]["stock"] is None
    assert items[1]["inStock"] is True
    assert items[2]["stock"] == 8
    assert items[2]["inStock"] is True


def test_catalog_detail_obeys_visibility(client, buyer_identity, monkeypatch):
    """Behaviour 1/2 at the route level: GET /api/v1/catalog/{id}."""
    monkeypatch.setattr(settings, "enable_inventory", True)
    buyer = make_user()
    product = make_product(product_id=1, stock=10, reserved=2, show_stock=False)
    client.sessions.append(
        FakeSession(
            [
                FakeResult(buyer),
                FakeResult(product),
                FakeResult(rows=[]),  # active category localization
                FakeResult(rows=[]),  # best-seller merchandising query
            ]
        )
    )

    response = client.get("/api/v1/catalog/1", headers={"Authorization": "Bearer valid-token"})

    assert response.status_code == 200
    assert response.json()["stock"] is None
    assert response.json()["inStock"] is True
    assert response.json()["showStockToBuyers"] is False


def test_portal_payload_matches_catalog_visibility_rules(client, buyer_identity, monkeypatch):
    """Behaviour 6: the buyer portal payload applies the same visibility rules."""
    monkeypatch.setattr(settings, "enable_inventory", True)
    buyer = make_user()
    hidden = make_product(product_id=1, stock=10, reserved=2, show_stock=False)
    visible = make_product(product_id=2, stock=10, reserved=2, show_stock=True)
    client.sessions.append(
        FakeSession(
            [
                FakeResult(buyer),  # user lookup
                FakeResult(rows=[hidden, visible]),  # products
                FakeResult(rows=["Beverages"]),  # categories
                FakeResult(value=0),  # unread notifications
                FakeResult(rows=[]),  # order history
            ]
        )
    )

    response = client.get("/api/v1/portal", headers={"Authorization": "Bearer valid-token"})

    assert response.status_code == 200
    products_by_id = {p["id"]: p for p in response.json()["products"]}
    assert products_by_id[1]["stock"] is None
    assert products_by_id[1]["inStock"] is True
    assert products_by_id[2]["stock"] == 8
    assert products_by_id[2]["inStock"] is True
