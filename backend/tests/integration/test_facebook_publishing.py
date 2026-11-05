"""End-to-end proof for session-bound Facebook OAuth and approved publishing."""

import time
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import pytest
from app.platform.database.database import engine
from app.platform.settings.config import settings
from pydantic import SecretStr
from sqlalchemy import text

pytestmark = pytest.mark.integration


class FakeGraphResponse:
    status_code = 200

    def __init__(self, payload):
        self.payload = payload

    def json(self):
        return self.payload


class FakeGraphClient:
    def __init__(self):
        self.calls = []

    async def request(self, method, url, **kwargs):
        self.calls.append((method, str(url), kwargs))
        if str(url).endswith("/oauth/access_token"):
            if kwargs.get("params", {}).get("grant_type") == "fb_exchange_token":
                return FakeGraphResponse({"access_token": "long-user-token"})
            return FakeGraphResponse({"access_token": "short-user-token"})
        if str(url).endswith("/me/accounts"):
            return FakeGraphResponse(
                {
                    "data": [
                        {
                            "id": "123456789",
                            "name": "AlphaTrade Page",
                            "access_token": "page-token-secret",
                            "tasks": ["CREATE_CONTENT"],
                        }
                    ]
                }
            )
        if str(url).endswith("/123456789/photos"):
            return FakeGraphResponse({"post_id": "123456789_987654321"})
        raise AssertionError(f"Unexpected Meta request: {method} {url}")


@pytest.mark.asyncio
async def test_oauth_connects_encrypted_page_and_publishes_only_approved_revision(
    api_client, monkeypatch
):
    from app.platform.auth import jwt_verifier

    claims = {
        "facebook-admin-token": {
            "sub": "integration-admin",
            "email": "admin@example.com",
            "mfa": True,
            "session_id": "integration-admin-session",
            "exp": int(time.time()) + 3600,
        },
        "facebook-reviewer-token": {
            "sub": "facebook-reviewer",
            "email": "facebook-reviewer@example.test",
            "mfa": True,
            "session_id": "facebook-reviewer-session",
            "exp": int(time.time()) + 3600,
        },
    }
    original_verifier = jwt_verifier.verify_access_token

    async def verify_access_token(token):
        if token in claims:
            return claims[token]
        return await original_verifier(token)

    monkeypatch.setattr(jwt_verifier, "verify_access_token", verify_access_token)
    monkeypatch.setattr(settings, "facebook_app_id", "test-app-id")
    monkeypatch.setattr(settings, "facebook_app_secret", SecretStr("test-app-secret"))
    monkeypatch.setattr(settings, "runtime_settings_encryption_key", "test-encryption-key")

    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) "
                "VALUES ('facebook-reviewer','Reviewer','facebook-reviewer@example.test',true)"
            )
        )
        await db.execute(
            text(
                "INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status,language_preference) "
                "VALUES ('Facebook Reviewer','Reviewer','facebook-reviewer@example.test',"
                "'facebook-reviewer','admin','active','en')"
            )
        )
        await db.execute(
            text(
                'INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at,"mfaVerifiedAt") '
                "VALUES ('facebook-reviewer-session','facebook-reviewer','synthetic-reviewer',"
                "NOW()+INTERVAL '1 day',NOW(),NOW())"
            )
        )

    graph = FakeGraphClient()

    async def get_graph_client(*args, **kwargs):
        return graph

    monkeypatch.setattr(
        "app.modules.administration.facebook_publishing_router.get_http_client",
        get_graph_client,
    )
    admin_headers = {"Authorization": "Bearer facebook-admin-token"}
    reviewer_headers = {"Authorization": "Bearer facebook-reviewer-token"}

    started = await api_client.post("/api/v1/admin/facebook/oauth/start", headers=admin_headers)
    assert started.status_code == 200, started.text
    authorize = urlsplit(started.json()["authorizeUrl"])
    authorize_params = parse_qs(authorize.query)
    assert authorize.hostname == "www.facebook.com"
    assert "pages_manage_posts" in authorize_params["scope"][0]
    state = authorize_params["state"][0]

    callback = await api_client.get(
        "/api/v1/admin/facebook/callback",
        params={"state": state, "code": "synthetic-oauth-code"},
    )
    assert callback.status_code == 303
    handoff = parse_qs(urlsplit(callback.headers["location"]).fragment)["facebook_handoff"][0]
    candidates = await api_client.post(
        "/api/v1/admin/facebook/oauth/candidates",
        headers=admin_headers,
        json={"handoffCode": handoff},
    )
    assert candidates.status_code == 200, candidates.text
    assert candidates.json()["pages"] == [{"pageId": "123456789", "pageName": "AlphaTrade Page"}]
    connected = await api_client.post(
        "/api/v1/admin/facebook/oauth/complete",
        headers=admin_headers,
        json={"handoffCode": handoff, "pageId": "123456789"},
    )
    assert connected.status_code == 200, connected.text

    async with engine.begin() as db:
        encrypted_token = await db.scalar(
            text(
                "SELECT access_token_ciphertext FROM meta_facebook_page_connections "
                "WHERE page_id='123456789'"
            )
        )
    assert encrypted_token and "page-token-secret" not in encrypted_token

    promotion_products = await api_client.get(
        "/api/v1/admin/promotions/products", headers=admin_headers
    )
    assert promotion_products.status_code == 200, promotion_products.text
    revision_body = {
        "operationId": str(uuid4()),
        "productId": promotion_products.json()[0]["id"],
        "captionEn": "Fresh tea",
        "captionTa": "புதிய தேநீர்",
        "captionSi": "නැවුම් තේ",
        "campaignType": "promotional_offers",
        "audience": {},
        "reason": "Create a Facebook publishing test revision",
    }
    created = await api_client.post(
        "/api/v1/admin/promotions", headers=admin_headers, json=revision_body
    )
    assert created.status_code == 200, created.text
    revision_id = created.json()["revisionId"]
    publish_body = {
        "operationId": str(uuid4()),
        "pageId": "123456789",
        "revisionId": revision_id,
        "language": "en",
    }
    unapproved = await api_client.post(
        "/api/v1/admin/facebook/publish", headers=admin_headers, json=publish_body
    )
    assert unapproved.status_code == 409
    assert unapproved.json()["detail"] == "PROMOTION_APPROVAL_REQUIRED"
    assert not any(url.endswith("/123456789/photos") for _, url, _ in graph.calls)

    submitted = await api_client.post(
        "/api/v1/admin/promotions/revisions/submit",
        headers=admin_headers,
        json={
            "operationId": str(uuid4()),
            "revisionId": revision_id,
            "reason": "Submit the revision for independent review",
        },
    )
    assert submitted.status_code == 200, submitted.text
    approved = await api_client.post(
        "/api/v1/admin/promotions/revisions/review",
        headers=reviewer_headers,
        json={
            "operationId": str(uuid4()),
            "revisionId": revision_id,
            "action": "approve",
            "reason": "Approve the test revision independently",
        },
    )
    assert approved.status_code == 200, approved.text

    published = await api_client.post(
        "/api/v1/admin/facebook/publish", headers=admin_headers, json=publish_body
    )
    assert published.status_code == 200, published.text
    assert published.json()["status"] == "published"
    assert published.json()["postUrl"] == "https://www.facebook.com/123456789_987654321"
    replay = await api_client.post(
        "/api/v1/admin/facebook/publish",
        headers=admin_headers,
        json=publish_body | {"operationId": str(uuid4())},
    )
    assert replay.status_code == 200, replay.text
    assert replay.json()["operationId"] == published.json()["operationId"]
    assert sum(url.endswith("/123456789/photos") for _, url, _ in graph.calls) == 1

    disconnected = await api_client.delete(
        "/api/v1/admin/facebook/pages/123456789", headers=admin_headers
    )
    assert disconnected.status_code == 204
    pages = await api_client.get("/api/v1/admin/facebook/pages", headers=admin_headers)
    assert pages.status_code == 200
    assert pages.json()["pages"] == []
    async with engine.begin() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT access_token_ciphertext FROM meta_facebook_page_connections "
                    "WHERE page_id='123456789'"
                )
            )
            is None
        )


@pytest.mark.asyncio
async def test_elevated_super_admin_can_open_marketing_hub_and_connect_page(
    api_client, monkeypatch
):
    from app.platform.auth import jwt_verifier

    monkeypatch.setattr(settings, "facebook_app_id", "test-app-id")
    monkeypatch.setattr(settings, "facebook_app_secret", SecretStr("test-app-secret"))
    monkeypatch.setattr(settings, "runtime_settings_encryption_key", "test-encryption-key")
    original_verifier = jwt_verifier.verify_access_token

    async def verify_access_token(token):
        if token == "expired-super-token":
            expired_at = int(time.time()) - 8 * 24 * 60 * 60
            return {
                "sub": "integration-super",
                "email": "integration-super@example.test",
                "session_id": "integration-super-session",
                "super_admin_elevated": True,
                "super_admin_elevated_at": expired_at,
                "super_admin_elevated_until": expired_at + 7 * 24 * 60 * 60,
            }
        claims = await original_verifier(token)
        return claims | {"exp": int(time.time()) + 3600} if token == "super-token" else claims

    monkeypatch.setattr(jwt_verifier, "verify_access_token", verify_access_token)
    async with engine.begin() as db:
        await db.execute(
            text(
                'UPDATE auth_sessions SET "superAdminVerifiedAt"=NOW() '
                "WHERE id='integration-super-session'"
            )
        )

    super_headers = {"Authorization": "Bearer super-token"}
    pages = await api_client.get("/api/v1/admin/facebook/pages", headers=super_headers)
    assert pages.status_code == 200, pages.text
    assert pages.json() == {"canConnect": True, "pages": []}

    promotions = await api_client.get("/api/v1/admin/promotions", headers=super_headers)
    assert promotions.status_code == 200, promotions.text
    products = await api_client.get("/api/v1/admin/promotions/products", headers=super_headers)
    assert products.status_code == 200, products.text
    assert products.json()

    stale_pages = await api_client.get(
        "/api/v1/admin/facebook/pages",
        headers={"Authorization": "Bearer expired-super-token"},
    )
    assert stale_pages.status_code == 403

    graph = FakeGraphClient()

    async def get_graph_client(*args, **kwargs):
        return graph

    monkeypatch.setattr(
        "app.modules.administration.facebook_publishing_router.get_http_client",
        get_graph_client,
    )
    started = await api_client.post("/api/v1/admin/facebook/oauth/start", headers=super_headers)
    assert started.status_code == 200, started.text
    authorize = urlsplit(started.json()["authorizeUrl"])
    state = parse_qs(authorize.query)["state"][0]
    callback = await api_client.get(
        "/api/v1/admin/facebook/callback",
        params={"state": state, "code": "synthetic-oauth-code"},
    )
    assert callback.status_code == 303
    handoff = parse_qs(urlsplit(callback.headers["location"]).fragment)["facebook_handoff"][0]
    candidates = await api_client.post(
        "/api/v1/admin/facebook/oauth/candidates",
        headers=super_headers,
        json={"handoffCode": handoff},
    )
    assert candidates.status_code == 200, candidates.text
    connected = await api_client.post(
        "/api/v1/admin/facebook/oauth/complete",
        headers=super_headers,
        json={"handoffCode": handoff, "pageId": "123456789"},
    )
    assert connected.status_code == 200, connected.text
    assert connected.json()["pageId"] == "123456789"
