from app.services.auth_service import create_access_token

from .conftest import FakeResult, FakeRow, make_user, queue_session


def test_login_returns_jwt_and_user(client):
    user = make_user()
    queue_session(client, FakeResult(user))

    response = client.post("/api/auth/login", json={"email": user.email, "password": "correct-password"})

    assert response.status_code == 200
    body = response.json()
    assert body["token_type"] == "bearer"
    assert body["user"]["email"] == user.email
    assert body["access_token"]


def test_login_rejects_invalid_password(client):
    queue_session(client, FakeResult(make_user()))

    response = client.post("/api/auth/login", json={"email": "buyer@example.com", "password": "wrong-password"})

    assert response.status_code == 401


def test_me_rejects_invalid_token(client):
    queue_session(client)
    response = client.get("/api/auth/me", headers={"Authorization": "Bearer invalid-token"})

    assert response.status_code == 401


def test_buyer_cannot_access_admin_buyers(client):
    buyer = make_user()
    queue_session(client, FakeResult(buyer))
    token = create_access_token(buyer.id, buyer.role)

    response = client.get("/api/admin/buyers", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 403


def test_buyer_portal_contains_only_buyer_orders(client):
    buyer = make_user()
    queue_session(
        client,
        FakeResult(buyer),
        FakeResult(rows=[FakeRow(id=10, name="Tea", category="Beverages", pack="12 boxes", price=100, oldPrice=None, stock=5, image=None, badge=None, min=1)]),
        FakeResult(rows=[FakeRow(id="AT-1", date="03 Aug 2026", amount=100, status="processing", items=1, buyer="Test Buyer")]),
    )
    token = create_access_token(buyer.id, buyer.role)

    response = client.get("/api/portal", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 200
    body = response.json()
    assert body["products"][0]["name"] == "Tea"
    assert body["orders"][0]["id"] == "AT-1"
    assert body["userRetention"] == []
    assert body["stats"] is None


def test_checkout_rejects_non_positive_quantity_before_database(client):
    buyer = make_user()
    queue_session(client, FakeResult(buyer))
    token = create_access_token(buyer.id, buyer.role)

    response = client.post(
        "/api/orders",
        headers={"Authorization": f"Bearer {token}"},
        json={"items": [{"product_id": 10, "quantity": 0}]},
    )

    assert response.status_code == 422
