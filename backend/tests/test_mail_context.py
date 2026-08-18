from .conftest import FakeResult, make_user, queue_session


AUTH = {"Authorization": "Bearer valid-token"}


async def _admin_identity(_token):
    return {"sub": "auth-9", "email": "admin@example.com", "mfa": True}


def test_buyer_status_email_includes_decision_reason(client, monkeypatch):
    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", _admin_identity)
    deliveries = []

    async def capture_mail(template, recipient, data):
        deliveries.append((template, recipient, data))

    monkeypatch.setattr("app.modules.buyers.admin_router.send_business_mail", capture_mail)
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    buyer = make_user(user_id=1)
    buyer.status = "pending_approval"
    queue_session(client, FakeResult(admin), FakeResult(buyer))

    response = client.patch(
        "/api/admin/buyers/1/status",
        headers=AUTH,
        json={"id": 1, "status": "rejected", "reason": "Registration documents need review."},
    )

    assert response.status_code == 200
    assert deliveries == [(
        "application-rejected",
        "buyer@example.com",
        {
            "name": "Test Buyer",
            "businessName": "Test Business",
            "reason": "Registration documents need review.",
        },
    )]


def test_previously_suspended_buyer_receives_reactivation_email(client, monkeypatch):
    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", _admin_identity)
    deliveries = []

    async def capture_mail(template, recipient, data):
        deliveries.append((template, recipient, data))

    monkeypatch.setattr("app.modules.buyers.admin_router.send_business_mail", capture_mail)
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    buyer = make_user(user_id=1)
    buyer.status = "suspended"
    queue_session(client, FakeResult(admin), FakeResult(buyer))

    response = client.patch(
        "/api/admin/buyers/1/status",
        headers=AUTH,
        json={"id": 1, "status": "active", "reason": "Review completed."},
    )

    assert response.status_code == 200
    assert deliveries[0][0] == "account-reactivated"


def test_initial_buyer_approval_marks_auth_email_verified(client, monkeypatch):
    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", _admin_identity)
    auth_actions = []

    async def capture_auth_action(auth_user_id, action):
        auth_actions.append((auth_user_id, action))

    async def ignore_mail(*_args):
        return None

    monkeypatch.setattr("app.modules.buyers.admin_router.auth_admin_service.invoke", capture_auth_action)
    monkeypatch.setattr("app.modules.buyers.admin_router.send_business_mail", ignore_mail)
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    buyer = make_user(user_id=1)
    buyer.status = "pending_approval"
    queue_session(client, FakeResult(admin), FakeResult(buyer))

    response = client.patch(
        "/api/admin/buyers/1/status",
        headers=AUTH,
        json={"id": 1, "status": "active"},
    )

    assert response.status_code == 200
    assert buyer.status == "active"
    assert auth_actions == [("auth-1", "verify-email")]
