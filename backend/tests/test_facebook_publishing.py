"""Focused validation for Facebook publishing boundaries and provider responses."""

import importlib
from types import SimpleNamespace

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
