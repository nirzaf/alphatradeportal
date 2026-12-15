import asyncio
import json
import logging
from datetime import datetime, timedelta, timezone

import pytest
from app.modules.catalog.models import Product, ProductImage
from app.platform.http import health

from .conftest import FakeResult, FakeRow, FakeSession, make_user, queue_session


@pytest.fixture(autouse=True)
def isolated_portal_read_policy(catalog_read_pricing_boundary):
    return catalog_read_pricing_boundary


@pytest.fixture(autouse=True)
def fresh_readiness_cache():
    health.readiness_cache.clear()
    yield
    health.readiness_cache.clear()


@pytest.fixture
def valid_identity(monkeypatch):
    async def fake_verify(_token):
        return {
            "sub": "auth-1",
            "email": "buyer@example.com",
            "contact_email": "buyer@example.com",
            "phone_number": "+94771234567",
            "phone_number_verified": True,
            "email_verified": True,
            "mfa": True,
        }

    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", fake_verify)


@pytest.mark.parametrize("email", [None, "", "  ", "phone-local@phone.invalid"])
def test_users_me_phone_only_identity_is_never_a_contact_email(client, valid_identity, email):
    user = make_user()
    user.email = email
    queue_session(client, FakeResult(user))
    response = client.get("/api/users/me", headers={"Authorization": "Bearer valid-token"})
    assert response.status_code == 200
    assert response.json()["email"] is None
    assert response.json()["email_verified"] is False
    assert response.json()["phone_verified"] is True


def test_users_me_returns_linked_portal_user(client, valid_identity):
    user = make_user()
    user.status = "suspended"
    user.status_reason = "Security review required."
    user.status_changed_at = datetime(2026, 8, 20, 10, 0, tzinfo=timezone.utc)
    queue_session(client, FakeResult(user))

    response = client.get("/api/users/me", headers={"Authorization": "Bearer valid-token"})

    assert response.status_code == 200
    assert response.json()["email"] == user.email
    assert response.json()["business_name"] == user.business_name
    assert response.json()["contact_name"] == user.contact_name
    assert response.json()["phone"] == user.phone
    assert response.json()["district"] == user.district
    assert response.json()["business_type"] == user.business_type
    assert response.json()["language_preference"] == "en"
    assert response.json()["status_reason"] == user.status_reason
    assert datetime.fromisoformat(response.json()["status_changed_at"].replace("Z", "+00:00")) == (
        user.status_changed_at
    )


@pytest.mark.parametrize("support", [False, True])
def test_users_me_heartbeat_uses_separate_transaction_and_skips_support_targets(
    client, valid_identity, monkeypatch, support
):
    from app.platform.auth import dependencies
    from fastapi import BackgroundTasks

    old_activity = datetime.now(timezone.utc) - timedelta(minutes=10)
    user = make_user()
    user.last_active_at = old_activity
    queue_session(client, FakeResult(user))
    events = []
    schedule = BackgroundTasks.add_task

    def record_schedule(tasks, func, *args, **kwargs):
        assert events == []
        events.append("scheduled")
        schedule(tasks, func, *args, **kwargs)

    monkeypatch.setattr(BackgroundTasks, "add_task", record_schedule)
    if support:

        async def support_identity(_token):
            return {
                "sub": user.auth_user_id,
                "support_session_id": "00000000-0000-0000-0000-000000000001",
                "support_actor_id": 9,
                "support_target_id": user.id,
                "support_role": "buyer",
            }

        monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", support_identity)

    class HeartbeatSession(FakeSession):
        async def execute(self, statement, params=None):
            assert str(statement).startswith("UPDATE portal_users SET last_active_at=NOW()")
            assert params == {"id": user.id}
            assert "INTERVAL '60 seconds'" in str(statement)
            events.append("update")
            return FakeResult()

        async def commit(self):
            events.append("commit")

    class HeartbeatContext:
        async def __aenter__(self):
            events.append("open")
            return HeartbeatSession([])

        async def __aexit__(self, *_args):
            events.append("close")

    monkeypatch.setattr(dependencies, "async_session", HeartbeatContext)

    response = client.get("/api/users/me", headers={"Authorization": "Bearer valid-token"})

    assert response.status_code == 200
    assert events == ([] if support else ["scheduled", "open", "update", "commit", "close"])
    assert user.last_active_at == old_activity


def test_health_returns_correlation_id_headers(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    correlation_id = response.headers.get("x-correlation-id")
    assert correlation_id
    assert response.headers.get("x-request-id") == correlation_id
    assert response.json()["service"] == "backend"
    assert response.json()["release"]


def test_health_preserves_safe_business_correlation_id(client):
    business_correlation_id = "business-correlation-42"
    response = client.get("/api/health", headers={"X-Correlation-ID": business_correlation_id})

    assert response.status_code == 200
    assert response.headers["x-correlation-id"] == business_correlation_id
    assert response.headers["x-request-id"] == business_correlation_id


def test_liveness_reports_release_identity(client):
    response = client.get("/api/health/live")

    assert response.status_code == 200
    assert response.json()["status"] == "live"
    assert response.json()["service"] == "backend"


def test_readiness_reports_both_healthy_dependencies(client, monkeypatch):
    requested_urls = []

    class HealthyAuthResponse:
        status_code = 200

    class HealthyAuthClient:
        def __init__(self, **_kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, url, **_kwargs):
            requested_urls.append(url)
            return HealthyAuthResponse()

    monkeypatch.setattr("app.platform.http.health.httpx.AsyncClient", HealthyAuthClient)
    queue_session(client, FakeResult(value=1))

    response = client.get("/api/health/ready")

    assert response.status_code == 200
    assert response.json()["checks"] == {"database": "ok", "auth_service": "ok"}
    assert requested_urls == ["http://auth-service:3000/health/ready"]


def test_readiness_reuses_one_dependency_probe_within_the_cache_window(client, monkeypatch):
    requested_urls = []

    class HealthyAuthResponse:
        status_code = 200

    class HealthyAuthClient:
        def __init__(self, **_kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, url, **_kwargs):
            requested_urls.append(url)
            return HealthyAuthResponse()

    monkeypatch.setattr("app.platform.http.health.httpx.AsyncClient", HealthyAuthClient)
    probed_session = FakeSession([FakeResult(value=1)])
    client.sessions.extend([probed_session, FakeSession([]), FakeSession([])])

    responses = [client.get("/api/health/ready") for _ in range(3)]

    assert [response.status_code for response in responses] == [200, 200, 200]
    assert all(
        response.json()["release"] == responses[0].json()["release"] for response in responses
    )
    # Only the first request reached PostgreSQL and the auth service.
    assert len(probed_session.statements) == 1
    assert requested_urls == ["http://auth-service:3000/health/ready"]

    health.readiness_cache.clear()
    client.sessions.append(FakeSession([FakeResult(value=1)]))
    assert client.get("/api/health/ready").status_code == 200
    assert len(requested_urls) == 2


def test_failed_response_log_reuses_response_correlation_id(client, caplog):
    caplog.set_level(logging.INFO, logger="alphatrade")

    response = client.get("/api/users/me")

    request_records = [
        record
        for record in reversed(caplog.records)
        if record.name == "alphatrade"
        and record.message.startswith("{")
        and (
            (parsed := json.loads(record.message)).get("action")
            in {"api.request.client_error", "api.request.completed"}
            and parsed.get("request_id") == response.headers["x-request-id"]
        )
    ]
    if not request_records:
        raise AssertionError("No request-scoped API log entry found for unauthenticated request")

    # Prefer the completed/validation event and confirm it preserved request identity.
    request_record = request_records[0]
    entry = json.loads(request_record.message)
    assert response.status_code == 401
    assert entry["outcome"] == "failure"
    assert entry["status"] == 401
    assert entry["request_id"] == response.headers["x-request-id"]
    assert entry["correlation_id"] == response.headers["x-correlation-id"]
    payload = response.json()
    assert payload["detail"] == "Authentication required"
    assert payload["message"] == "Authentication Required"
    assert payload["request_id"] == response.headers["x-request-id"]


def test_readiness_returns_503_when_database_is_unavailable(client, monkeypatch):
    class HealthyAuthResponse:
        status_code = 200

    class HealthyAuthClient:
        def __init__(self, **_kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, _url, **_kwargs):
            return HealthyAuthResponse()

    monkeypatch.setattr("app.platform.http.health.httpx.AsyncClient", HealthyAuthClient)
    client.sessions.append(FakeSession([]))

    response = client.get("/api/health/ready")

    assert response.status_code == 503
    assert response.json()["detail"]["checks"] == {
        "database": "unavailable",
        "auth_service": "ok",
    }
    assert response.json()["detail"]["service"] == "backend"


def test_readiness_returns_503_when_auth_service_is_unavailable(client, monkeypatch):
    class UnavailableAuthResponse:
        status_code = 503

    class UnavailableAuthClient:
        def __init__(self, **_kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, _url, **_kwargs):
            return UnavailableAuthResponse()

    monkeypatch.setattr("app.platform.http.health.httpx.AsyncClient", UnavailableAuthClient)
    queue_session(client, FakeResult(value=1))

    response = client.get("/api/health/ready")

    assert response.status_code == 503
    assert response.json()["detail"]["checks"] == {
        "database": "ok",
        "auth_service": "unavailable",
    }
    assert response.json()["detail"]["service"] == "backend"


def test_readiness_bounds_a_hanging_database_check(client, monkeypatch):
    class HealthyAuthResponse:
        status_code = 200

    class HealthyAuthClient:
        def __init__(self, **_kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, _url, **_kwargs):
            return HealthyAuthResponse()

    class HangingSession(FakeSession):
        async def execute(self, *_args, **_kwargs):
            await asyncio.sleep(1)
            return FakeResult(value=1)

    monkeypatch.setattr("app.platform.http.health.httpx.AsyncClient", HealthyAuthClient)
    monkeypatch.setattr("app.platform.http.health.settings.health_database_timeout_seconds", 0.01)
    client.sessions.append(HangingSession([]))

    response = client.get("/api/health/ready")

    assert response.status_code == 503
    assert response.json()["detail"]["checks"] == {
        "database": "unavailable",
        "auth_service": "ok",
    }


def test_users_me_returns_saved_language_preference(client, valid_identity):
    user = make_user()
    user.language_preference = "ta"
    queue_session(client, FakeResult(user))

    response = client.get("/api/users/me", headers={"Authorization": "Bearer valid-token"})

    assert response.status_code == 200
    assert response.json()["language_preference"] == "ta"


def test_profile_update_persists_language_preference(client, valid_identity):
    user = make_user()
    queue_session(client, FakeResult(user), FakeResult(user))

    response = client.patch(
        "/api/users/me/profile",
        headers={"Authorization": "Bearer valid-token"},
        json={"language_preference": "si"},
    )

    assert response.status_code == 200
    assert user.language_preference == "si"
    assert response.json()["language_preference"] == "si"


def test_profile_update_rejects_unsupported_language(client, valid_identity):
    user = make_user()
    queue_session(client, FakeResult(user))

    response = client.patch(
        "/api/users/me/profile",
        headers={"Authorization": "Bearer valid-token"},
        json={"language_preference": "fr"},
    )

    assert response.status_code == 422


def test_onboarding_profile_defaults_language_to_english(client, valid_identity):
    session = FakeSession([FakeResult(None), FakeResult(None)])
    client.sessions.append(session)

    response = client.post(
        "/api/onboarding/profile",
        headers={"Authorization": "Bearer valid-token"},
        json={
            "business_name": "New Business",
            "contact_name": "New Buyer",
            "province": "Western",
            "district": "Colombo",
            "city": "Pettah",
            "street_address": "No. 10 Galle Road",
            "business_type": "Retailer",
        },
    )

    assert response.status_code == 201
    user = session.added[0]
    assert user.language_preference == "en"
    assert user.phone == "+94771234567"
    assert user.province == "Western"
    assert user.district == "Colombo"
    assert user.city == "Pettah"
    assert user.street_address == "No. 10 Galle Road"
    assert user.business_type == "Retailer"


def test_onboarding_links_existing_profile_with_mixed_case_email(client, valid_identity):
    existing_user = make_user(email="Buyer@Example.COM")
    existing_user.auth_user_id = None
    session = FakeSession([FakeResult(None), FakeResult(existing_user)])
    client.sessions.append(session)

    response = client.post(
        "/api/onboarding/profile",
        headers={"Authorization": "Bearer valid-token"},
        json={
            "business_name": "Existing Business",
            "contact_name": "Existing Buyer",
            "district": "Colombo",
            "city": "Pettah",
        },
    )

    assert response.status_code == 201
    assert response.json()["profile_required"] is False
    assert existing_user.auth_user_id == "auth-1"


def test_onboarding_does_not_link_existing_profile_using_unverified_email(
    client, valid_identity, monkeypatch
):
    existing_user = make_user(email="Buyer@Example.COM")
    existing_user.auth_user_id = None
    session = FakeSession([FakeResult(None), FakeResult(existing_user)])
    client.sessions.append(session)

    async def unverified_email_identity(_token):
        return {
            "sub": "unverified-auth-1",
            "contact_email": "buyer@example.com",
            "phone_number": "+94771234567",
            "phone_number_verified": True,
            "email_verified": False,
        }

    monkeypatch.setattr(
        "app.platform.auth.jwt_verifier.verify_access_token", unverified_email_identity
    )
    response = client.post(
        "/api/onboarding/profile",
        headers={"Authorization": "Bearer valid-token"},
        json={
            "business_name": "Other Business",
            "contact_name": "Other Buyer",
            "district": "Colombo",
            "city": "Pettah",
        },
    )

    assert response.status_code == 409
    assert response.json()["detail"] == "PROFILE_IDENTITY_CONFLICT"
    assert existing_user.auth_user_id is None


def test_onboarding_profile_concurrent_integrity_error_is_idempotent(client, valid_identity):
    from sqlalchemy.exc import IntegrityError

    existing_user = make_user(user_id=1)
    existing_user.status = "pending_approval"
    existing_user.auth_user_id = "auth-1"

    class FailingSession(FakeSession):
        async def flush(self):
            raise IntegrityError(
                "duplicate key value violates unique constraint", {}, Exception("uq_user")
            )

    session = FailingSession(
        [
            FakeResult(None),
            FakeResult(None),
            FakeResult(existing_user),
        ]
    )
    client.sessions.append(session)

    response = client.post(
        "/api/onboarding/profile",
        headers={"Authorization": "Bearer valid-token"},
        json={
            "business_name": "New Business",
            "contact_name": "New Buyer",
            "district": "Colombo",
            "city": "Pettah",
        },
    )

    assert response.status_code == 201
    assert response.json()["status"] == "pending_approval"
    assert response.json()["profile_required"] is False


def test_onboarding_requires_verified_phone(client, monkeypatch):
    async def fake_verify(_token):
        return {
            "sub": "auth-new",
            "contact_email": None,
            "phone_number": "+94771234567",
            "phone_number_verified": False,
        }

    monkeypatch.setattr("app.platform.auth.jwt_verifier.verify_access_token", fake_verify)
    client.sessions.append(FakeSession([]))
    response = client.post(
        "/api/onboarding/profile",
        headers={"Authorization": "Bearer valid-token"},
        json={
            "business_name": "New Business",
            "contact_name": "New Buyer",
            "district": "Colombo",
            "city": "Pettah",
        },
    )

    assert response.status_code == 403
    assert response.json()["detail"] == "PHONE_VERIFICATION_REQUIRED"


def test_profile_update_rejects_phone_field(client, valid_identity):
    user = make_user()
    queue_session(client, FakeResult(user))

    response = client.patch(
        "/api/users/me/profile",
        headers={"Authorization": "Bearer valid-token"},
        json={"phone": "+94770000000"},
    )

    assert response.status_code == 422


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
        FakeResult(
            rows=[
                FakeRow(
                    id="AT-1",
                    date="03 Aug 2026",
                    amount=100,
                    status="processing",
                    items=1,
                    buyer="Test Buyer",
                )
            ]
        ),
    )

    response = client.get("/api/portal", headers={"Authorization": "Bearer valid-token"})

    assert response.status_code == 200
    body = response.json()
    assert body["products"][0]["name"] == "Tea"
    assert body["products"][0]["images"] == [
        "https://cdn.example/tea-front.webp",
        "https://cdn.example/tea-back.webp",
    ]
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
