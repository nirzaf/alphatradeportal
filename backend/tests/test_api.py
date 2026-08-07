import pytest

from .conftest import FakeResult, FakeRow, make_user, queue_session
from app.models.product import Product, ProductImage


@pytest.fixture
def valid_identity(monkeypatch):
    async def fake_verify(_token):
        return {"sub": "auth-1", "email": "buyer@example.com", "mfa": True}

    monkeypatch.setattr("app.security.jwt_verifier.verify_access_token", fake_verify)


def test_users_me_returns_linked_portal_user(client, valid_identity):
    user = make_user()
    queue_session(client, FakeResult(user))

    response = client.get("/api/users/me", headers={"Authorization": "Bearer valid-token"})

    assert response.status_code == 200
    assert response.json()["email"] == user.email


def test_missing_token_is_rejected(client):
    response = client.get("/api/users/me")
    assert response.status_code == 401


def test_buyer_cannot_access_admin_buyers(client, valid_identity):
    buyer = make_user()
    queue_session(client, FakeResult(buyer))

    response = client.get("/api/admin/buyers", headers={"Authorization": "Bearer valid-token"})

    assert response.status_code == 403


def test_portal_contains_only_buyer_orders(client, valid_identity):
    buyer = make_user()
    product = Product(
        id=10,
        sku="TEA-10",
        name="Tea",
        category="Beverages",
        pack="12 boxes",
        price=100,
        stock=5,
    )
    product.images = [
        ProductImage(product_id=10, url="https://cdn.example/tea-front.webp", position=0),
        ProductImage(product_id=10, url="https://cdn.example/tea-back.webp", position=1),
    ]
    queue_session(
        client,
        FakeResult(buyer),
        FakeResult(rows=[product]),
        FakeResult(rows=["Beverages"]),
        FakeResult(value=0),
        FakeResult(rows=[FakeRow(id="AT-1", date="03 Aug 2026", amount=100, status="processing", items=1, buyer="Test Buyer")]),
    )

    response = client.get("/api/portal", headers={"Authorization": "Bearer valid-token"})

    assert response.status_code == 200
    body = response.json()
    assert body["products"][0]["name"] == "Tea"
    assert body["products"][0]["images"] == ["https://cdn.example/tea-front.webp", "https://cdn.example/tea-back.webp"]
    assert body["categories"] == ["Beverages"]
    assert body["orders"][0]["id"] == "AT-1"
    assert body["userRetention"] == []
    assert body["stats"] is None


def test_pending_buyer_cannot_access_portal(client, valid_identity):
    buyer = make_user()
    buyer.status = "pending_approval"
    queue_session(client, FakeResult(buyer))

    response = client.get("/api/portal", headers={"Authorization": "Bearer valid-token"})

    assert response.status_code == 403
    assert response.json()["detail"] == "ACCOUNT_PENDING_APPROVAL"


def test_checkout_rejects_non_positive_quantity_before_database(client, valid_identity):
    buyer = make_user()
    queue_session(client, FakeResult(buyer))

    response = client.post(
        "/api/orders",
        headers={"Authorization": "Bearer valid-token"},
        json={"items": [{"product_id": 10, "quantity": 0}]},
    )

    assert response.status_code == 422
