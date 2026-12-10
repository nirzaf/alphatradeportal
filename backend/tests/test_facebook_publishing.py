"""Focused validation for Facebook publishing boundaries and provider responses."""

import importlib
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import UUID

import httpx
import pytest
from app.modules.administration import facebook_publishing_router as publishing
from app.modules.administration.facebook_publishing_router import ConnectPageIn, PublishIn
from app.platform.auth.route_policy import ROUTE_INVENTORY
from fastapi import HTTPException
from pydantic import SecretStr, ValidationError


def test_facebook_request_models_reject_noncanonical_identifiers():
    with pytest.raises(ValidationError):
        ConnectPageIn(handoffCode="handoff", pageId="12x")
    with pytest.raises(ValidationError):
        PublishIn(
            operationId="123E4567-E89B-12D3-A456-426614174000",
            pageId="123",
            revisionId="123e4567-e89b-12d3-a456-426614174000",
            language="en",
        )
    with pytest.raises(ValidationError):
        PublishIn(
            operationId="123e4567-e89b-12d3-a456-426614174000",
            pageId="12x",
            revisionId="123e4567-e89b-12d3-a456-426614174000",
            language="en",
        )
    with pytest.raises(ValidationError):
        PublishIn(
            operationId="123e4567-e89b-12d3-a456-426614174000",
            pageId="123",
            revisionId="123E4567-E89B-12D3-A456-426614174000",
            language="en",
        )


def test_facebook_credentials_redirect_and_publication_projection(monkeypatch):
    monkeypatch.setattr(publishing.settings, "facebook_app_id", "")
    monkeypatch.setattr(publishing.settings, "facebook_app_secret", SecretStr(""))
    with pytest.raises(HTTPException, match="FACEBOOK_NOT_CONFIGURED"):
        publishing._credentials()

    monkeypatch.setattr(publishing.settings, "facebook_app_id", "app-id")
    monkeypatch.setattr(publishing.settings, "facebook_app_secret", SecretStr("app-secret"))
    assert publishing._credentials() == ("app-id", "app-secret")
    assert publishing._hash("state") == publishing._hash("state")
    assert publishing._state_identity(
        SimpleNamespace(auth_user_id="auth-user", auth_session_id="session", jwt_expires_at=1)
    ) == {"sub": "auth-user", "session_id": "session", "exp": 1}

    error_redirect = publishing._admin_redirect(error="not_configured")
    handoff_redirect = publishing._admin_redirect(handoff="single-use-code", error="ignored")
    assert error_redirect.status_code == handoff_redirect.status_code == 303
    assert error_redirect.headers["cache-control"] == "no-store"
    assert "#facebook_error=not_configured" in error_redirect.headers["location"]
    assert "#facebook_handoff=single-use-code" in handoff_redirect.headers["location"]
    assert "facebook_error" not in handoff_redirect.headers["location"]

    assert publishing._publication_out(None) is None
    projected = publishing._publication_out(
        SimpleNamespace(
            operation_id="123e4567-e89b-12d3-a456-426614174000",
            page_id="123",
            revision_id="123e4567-e89b-12d3-a456-426614174001",
            status="published",
            provider_post_id="123/a",
            error_code=None,
            created_at=None,
        )
    )
    assert projected is not None
    assert projected.post_url == "https://www.facebook.com/123%2Fa"
    assert projected.retryable is False


def test_facebook_history_route_uses_marketing_access_policy():
    route = ROUTE_INVENTORY["GET /api/v1/admin/facebook/publications"]

    assert route["kind"] == "business_content"
    assert route["permissions"] == ["business.settings.manage"]
    assert route["support_forbidden"] is True


def test_facebook_health_route_uses_marketing_policy_and_never_infers_readiness():
    route = ROUTE_INVENTORY["POST /api/v1/admin/facebook/pages/{page_id}/check"]
    assert route["kind"] == "business_content"
    assert route["permissions"] == ["business.settings.manage"]
    assert route["support_forbidden"] is True
    now = datetime.now(timezone.utc)
    health = publishing.local_connection_health(
        page_id="123",
        connection_updated_at=now,
        checked_at=now,
        configuration_present=True,
        stored_authorization=True,
    )
    assert health.status == "unverified"
    assert {item.key: item.state for item in health.checks} == {
        "configuration": "passed",
        "stored_authorization": "passed",
        "app_identity": "unknown",
        "page_identity": "unknown",
        "token_validity": "unknown",
        "publish_permission": "unknown",
        "expiry": "unknown",
    }
    serialized = health.model_dump_json(by_alias=True)
    assert "access_token" not in serialized
    assert "app_secret" not in serialized


def test_facebook_retry_projection_is_authoritative_and_never_retries_unknown_outcomes():
    operation_id = UUID("123e4567-e89b-12d3-a456-426614174000")
    later_operation = UUID("123e4567-e89b-12d3-a456-426614174001")
    now = datetime(2026, 12, 10, 10, 0, tzinfo=timezone.utc)
    base = SimpleNamespace(
        status="failed",
        operation_id=operation_id,
        mode="direct",
        retryable=True,
        error_code="provider_rejected",
        updated_at=now - publishing._RATE_LIMIT_RETRY_DELAY * 2,
    )
    context = {
        "revision_owner_id": 7,
        "current_operation_id": operation_id,
        "actor_id": 7,
        "page_connected": True,
        "has_page_token": True,
        "page_updated_at": now,
        "now": now,
    }

    assert publishing._retry_projection(base, **context) == ("eligible", None)
    assert publishing._retry_projection(
        SimpleNamespace(**{**vars(base), "status": "unknown"}), **context
    ) == ("unknown_outcome", None)
    assert publishing._retry_projection(
        SimpleNamespace(**{**vars(base), "operation_id": later_operation}), **context
    ) == ("not_current", None)
    assert publishing._retry_projection(base, **{**context, "revision_owner_id": 8}) == (
        "not_authorized",
        None,
    )
    assert publishing._retry_projection(base, **{**context, "page_connected": False}) == (
        "reconnect_required",
        None,
    )

    limited = SimpleNamespace(**{**vars(base), "error_code": "rate_limited", "updated_at": now})
    assert publishing._retry_projection(limited, **context) == (
        "wait",
        now + publishing._RATE_LIMIT_RETRY_DELAY,
    )
    assert publishing._retry_projection(
        limited,
        **{**context, "now": now + publishing._RATE_LIMIT_RETRY_DELAY},
    ) == ("eligible", None)

    expired = SimpleNamespace(**{**vars(base), "error_code": "session_expired"})
    assert publishing._retry_projection(
        expired, **{**context, "page_updated_at": expired.updated_at}
    ) == ("reconnect_required", None)
    assert publishing._retry_projection(
        expired,
        **{**context, "page_updated_at": expired.updated_at + publishing.timedelta(seconds=1)},
    ) == ("eligible", None)


@pytest.mark.parametrize(
    ("configuration_present", "stored_authorization", "expected_status", "provider_state"),
    [
        (False, True, "not_configured", "unknown"),
        (True, False, "reconnect_required", "not_applicable"),
        (False, False, "not_configured", "not_applicable"),
    ],
)
def test_facebook_health_reports_only_verified_local_prerequisites(
    configuration_present, stored_authorization, expected_status, provider_state
):
    now = datetime.now(timezone.utc)
    health = publishing.local_connection_health(
        page_id="123",
        connection_updated_at=now,
        checked_at=now,
        configuration_present=configuration_present,
        stored_authorization=stored_authorization,
    )

    assert health.status == expected_status
    assert health.checks[0].state == ("passed" if configuration_present else "failed")
    assert health.checks[1].state == ("passed" if stored_authorization else "failed")
    assert {item.key: item.state for item in health.checks[2:]} == {
        key: provider_state
        for key in (
            "app_identity",
            "page_identity",
            "token_validity",
            "publish_permission",
            "expiry",
        )
    }


def test_facebook_publication_history_migration_backfills_and_preserves_audit_records(
    monkeypatch,
):
    migration = importlib.import_module("app.migrations.versions.077_facebook_publication_history")
    statements = []
    monkeypatch.setattr(migration.op, "execute", statements.append)

    migration.upgrade()
    migration.downgrade()

    assert len(statements) == 6
    assert "CREATE TABLE IF NOT EXISTS meta_facebook_publication_attempts" in statements[0]
    assert "INSERT INTO meta_facebook_publication_attempts" in statements[1]
    assert "FROM meta_facebook_publications" in statements[1]
    assert "ix_meta_facebook_attempt_history" in statements[2]
    assert "ix_meta_facebook_attempt_intent" in statements[3]
    assert "attempt.operation_id IS NULL" in statements[4]
    assert statements[5] == "SELECT 1"
    assert migration.migration_safety["requires_recovery_point"] is True
    assert migration.migration_safety["recovery_strategy"] == "recovery_controlled_release"


class _GraphResponse:
    def __init__(self, status_code, payload=None, error=None):
        self.status_code = status_code
        self.payload = payload
        self.error = error

    def json(self):
        if self.error:
            raise self.error
        return self.payload


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("response", "request_error", "expected"),
    [
        (_GraphResponse(200, {"id": "ok"}), None, None),
        (None, httpx.HTTPError("offline"), "FACEBOOK_PROVIDER_UNAVAILABLE"),
        (
            _GraphResponse(200, error=ValueError("invalid json")),
            None,
            "FACEBOOK_PROVIDER_RESPONSE_INVALID",
        ),
        (_GraphResponse(200, []), None, "FACEBOOK_PROVIDER_RESPONSE_INVALID"),
        (
            _GraphResponse(400, {"error": {"message": "private provider detail"}}),
            None,
            "FACEBOOK_PROVIDER_REJECTED",
        ),
        (_GraphResponse(429, {"error": {"code": 613}}), None, "FACEBOOK_PROVIDER_REJECTED"),
        (_GraphResponse(408, {"error": {"code": 613}}), None, "FACEBOOK_PROVIDER_UNAVAILABLE"),
    ],
)
async def test_graph_json_normalizes_provider_responses(
    monkeypatch, response, request_error, expected
):
    class Client:
        async def request(self, *_args, **_kwargs):
            if request_error:
                raise request_error
            return response

    async def get_client(*_args, **_kwargs):
        return Client()

    monkeypatch.setattr(publishing, "get_http_client", get_client)
    if expected is None:
        assert await publishing._graph_json("GET", "https://graph.example/ok") == {"id": "ok"}
    else:
        with pytest.raises(RuntimeError, match=expected):
            await publishing._graph_json(
                "GET",
                "https://graph.example/failed",
            )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status_code", "error_code", "path", "expected_code", "confirmed", "retryable"),
    [
        (429, None, "/photos", "rate_limited", True, True),
        (400, 613, "/photos", "rate_limited", True, True),
        (408, 613, "/photos", "provider_unavailable", False, False),
        (401, 190, "/photos", "session_expired", True, True),
        (400, 102, "/photos", "session_expired", True, True),
        (400, 10, "/photos", "permission_missing", True, True),
        (403, 200, "/photos", "permission_missing", True, True),
        (400, 100, "/photos", "media_rejected", True, False),
        (500, None, "/photos", "provider_unavailable", False, False),
    ],
)
async def test_graph_json_classifies_only_confirmed_retryable_rejections(
    monkeypatch, status_code, error_code, path, expected_code, confirmed, retryable
):
    payload = {"error": {"code": error_code}} if error_code is not None else {"id": "ok"}

    class Client:
        async def request(self, *_args, **_kwargs):
            return _GraphResponse(status_code, payload)

    async def get_client(*_args, **_kwargs):
        return Client()

    monkeypatch.setattr(publishing, "get_http_client", get_client)
    with pytest.raises(publishing.FacebookProviderFailure) as caught:
        await publishing._graph_json("POST", path)
    assert caught.value.code == expected_code
    assert caught.value.confirmed_rejection is confirmed
    assert caught.value.retryable is retryable
    assert "private provider" not in str(caught.value)


@pytest.mark.asyncio
async def test_oauth_discovery_uses_same_origin_cursor_and_deduplicates(monkeypatch):
    calls = []
    eligible = {
        "id": "123",
        "name": "Fixture Page",
        "access_token": "synthetic",
        "tasks": ["CREATE_CONTENT"],
    }

    async def graph(method, url, **kwargs):
        calls.append((method, url, kwargs["params"]))
        if len(calls) == 1:
            return {
                "data": [eligible],
                "paging": {
                    "next": "https://untrusted.example/ignored",
                    "cursors": {"after": "valid-cursor"},
                },
            }
        return {"data": [eligible, {**eligible, "id": "456", "tasks": []}]}

    monkeypatch.setattr(publishing, "_graph_json", graph)
    pages, partial = await publishing._discover_oauth_pages("v26.0", "synthetic")
    assert [page["pageId"] for page in pages] == ["123"]
    assert not partial
    assert len(calls) == 2
    assert all(
        method == "GET" and url == "https://graph.facebook.com/v26.0/me/accounts"
        for method, url, _ in calls
    )
    assert calls[1][2]["after"] == "valid-cursor"


@pytest.mark.asyncio
async def test_oauth_discovery_caps_requests_and_reports_partial_result(monkeypatch):
    calls = 0

    async def graph(*args, **kwargs):
        nonlocal calls
        calls += 1
        return {"data": [], "paging": {"next": True, "cursors": {"after": f"cursor-{calls}"}}}

    monkeypatch.setattr(publishing, "_graph_json", graph)
    assert await publishing._discover_oauth_pages("v26.0", "synthetic") == ([], True)
    assert calls == 5
