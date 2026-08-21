from app.modules.notifications.email_outbox import EmailOutbox

from .conftest import FakeResult, FakeSession, make_user


AUTH = {"Authorization": "Bearer valid-token"}


async def _admin_identity(_token):
    return {"sub": "auth-9", "email": "admin@example.com", "mfa": True}


def test_buyer_status_email_includes_decision_reason(client, monkeypatch):
    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", _admin_identity)
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    buyer = make_user(user_id=1)
    buyer.status = "pending_approval"
    session = FakeSession([FakeResult(admin), FakeResult(buyer)])
    client.sessions.append(session)

    response = client.patch(
        "/api/admin/buyers/1/status",
        headers=AUTH,
        json={"id": 1, "status": "rejected", "reason": "Registration documents need review."},
    )

    assert response.status_code == 200
    deliveries = [entry for entry in session.added if isinstance(entry, EmailOutbox)]
    assert len(deliveries) == 1
    assert deliveries[0].template == "application-rejected"
    assert deliveries[0].recipient == "buyer@example.com"
    assert deliveries[0].data_json == {
            "name": "Test Buyer",
            "businessName": "Test Business",
            "reason": "Registration documents need review.",
            "language": "en",
        }


def test_previously_suspended_buyer_receives_reactivation_email(client, monkeypatch):
    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", _admin_identity)
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    buyer = make_user(user_id=1)
    buyer.status = "suspended"
    session = FakeSession([FakeResult(admin), FakeResult(buyer)])
    client.sessions.append(session)

    response = client.patch(
        "/api/admin/buyers/1/status",
        headers=AUTH,
        json={"id": 1, "status": "active", "reason": "Review completed."},
    )

    assert response.status_code == 200
    deliveries = [entry for entry in session.added if isinstance(entry, EmailOutbox)]
    assert deliveries[0].template == "account-reactivated"


def test_initial_buyer_approval_does_not_mark_auth_email_verified(client, monkeypatch):
    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", _admin_identity)
    auth_actions = []

    async def capture_auth_action(auth_user_id, action):
        auth_actions.append((auth_user_id, action))

    monkeypatch.setattr("app.modules.buyers.lifecycle.auth_invoke", capture_auth_action)
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    buyer = make_user(user_id=1)
    buyer.status = "pending_approval"
    session = FakeSession([FakeResult(admin), FakeResult(buyer)])
    client.sessions.append(session)

    response = client.patch(
        "/api/admin/buyers/1/status",
        headers=AUTH,
        json={"id": 1, "status": "active"},
    )

    assert response.status_code == 200
    assert buyer.status == "active"
    assert auth_actions == []
    assert any(
        isinstance(entry, EmailOutbox) and entry.template == "application-approved"
        for entry in session.added
    )
