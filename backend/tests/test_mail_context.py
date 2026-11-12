from unittest.mock import AsyncMock

from app.modules.notifications.email_outbox import EmailOutbox
from app.platform.email.service import send_business_mail

from .conftest import FakeResult, FakeSession, make_user

AUTH = {"Authorization": "Bearer valid-token"}


async def _admin_identity(_token):
    return {
        "sub": "auth-9",
        "email": "admin@example.com",
        "mfa": True,
        "session_id": "admin-session",
    }


def test_buyer_status_email_includes_decision_reason(client, monkeypatch):
    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", _admin_identity)
    revoke = AsyncMock(return_value=None)
    monkeypatch.setattr("app.modules.buyers.lifecycle.auth_invoke", revoke)
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    buyer = make_user(user_id=1)
    buyer.status = "pending_approval"
    session = FakeSession([FakeResult(admin), FakeResult("admin-session")], users=[admin, buyer])
    client.sessions.append(session)

    response = client.patch(
        "/api/admin/buyers/1/status",
        headers=AUTH,
        json={"id": 1, "status": "rejected", "reason": "Registration documents need review."},
    )

    assert response.status_code == 200
    assert response.json() == {"ok": True, "cleanup_status": "success", "notification_queued": True}
    revoke.assert_awaited_once_with(
        buyer.auth_user_id,
        "revoke-sessions",
        payload={"cutoff": buyer.sessions_valid_after.isoformat()},
    )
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


def test_business_mail_logs_only_safe_provider_metadata(monkeypatch):
    class Response:
        status_code = 202

        def raise_for_status(self):
            return None

    class Client:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return False

        async def post(self, *_args, **_kwargs):
            return Response()

    async def client_factory(*_args, **_kwargs):
        return Client()

    monkeypatch.setattr("app.platform.email.service.get_http_client", client_factory)
    monkeypatch.setattr("app.platform.email.service.request_headers", lambda: {})
    log = __import__("unittest.mock", fromlist=["Mock"]).Mock()
    monkeypatch.setattr("app.platform.email.service.log_event", log)

    import asyncio

    asyncio.run(
        send_business_mail(
            "feedback-notification",
            "ops@example.test",
            {"subject": "SENTINEL_SUBJECT", "message": "SENTINEL_MESSAGE"},
            delivery_key="delivery-sentinel",
        )
    )
    serialized = repr(log.call_args_list)
    assert "SENTINEL_SUBJECT" not in serialized
    assert "SENTINEL_MESSAGE" not in serialized
    assert log.call_args_list[-1].kwargs["template"] == "feedback-notification"
    assert log.call_args_list[-1].kwargs["recipient"] == "op***"


def test_business_mail_resolves_and_verifies_private_json_attachment(monkeypatch):
    import asyncio
    import hashlib
    from unittest.mock import AsyncMock

    diagnostic = b'{"events":[]}'
    captured = {}

    class Response:
        status_code = 202

        def raise_for_status(self):
            return None

    class Client:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return False

        async def post(self, *_args, **kwargs):
            captured.update(kwargs["json"])
            return Response()

    async def client_factory(*_args, **_kwargs):
        return Client()

    monkeypatch.setattr("app.platform.email.service.get_http_client", client_factory)
    monkeypatch.setattr("app.platform.email.service.request_headers", lambda: {})
    monkeypatch.setattr(
        "app.platform.email.service.read_storage_object",
        AsyncMock(return_value=(diagnostic, "application/json")),
    )

    asyncio.run(
        send_business_mail(
            "feedback-notification",
            "ops@example.test",
            {
                "subject": "Feedback",
                "_attachments": [
                    {
                        "bucket": "feedback-private",
                        "objectKey": "feedback/42/private/diagnostics.json",
                        "filename": "feedback-42-diagnostics.json",
                        "contentType": "application/json",
                        "sizeBytes": len(diagnostic),
                        "sha256": hashlib.sha256(diagnostic).hexdigest(),
                    }
                ],
            },
        )
    )

    assert "_attachments" not in captured["data"]
    assert captured["attachments"] == [
        {
            "filename": "feedback-42-diagnostics.json",
            "contentType": "application/json",
            "contentBase64": "eyJldmVudHMiOltdfQ==",
        }
    ]


def test_previously_suspended_buyer_receives_reactivation_email(client, monkeypatch):
    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", _admin_identity)
    revoke = AsyncMock(return_value=None)
    monkeypatch.setattr("app.modules.buyers.lifecycle.auth_invoke", revoke)
    admin = make_user(user_id=9, role="admin", email="admin@example.com")
    buyer = make_user(user_id=1)
    buyer.status = "suspended"
    session = FakeSession([FakeResult(admin), FakeResult("admin-session")], users=[admin, buyer])
    client.sessions.append(session)

    response = client.patch(
        "/api/admin/buyers/1/status",
        headers=AUTH,
        json={"id": 1, "status": "active", "reason": "Review completed."},
    )

    assert response.status_code == 200
    assert response.json() == {"ok": True, "cleanup_status": "success", "notification_queued": True}
    revoke.assert_awaited_once_with(
        buyer.auth_user_id,
        "revoke-sessions",
        payload={"cutoff": buyer.sessions_valid_after.isoformat()},
    )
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
    session = FakeSession([FakeResult(admin), FakeResult("admin-session")], users=[admin, buyer])
    client.sessions.append(session)

    response = client.patch(
        "/api/admin/buyers/1/status",
        headers=AUTH,
        json={"id": 1, "status": "active"},
    )

    assert response.status_code == 200
    assert response.json() == {
        "ok": True,
        "cleanup_status": "not_required",
        "notification_queued": True,
    }
    assert buyer.status == "active"
    assert auth_actions == []
    assert any(
        isinstance(entry, EmailOutbox) and entry.template == "application-approved"
        for entry in session.added
    )
