"""End-to-end proof for session-bound Facebook OAuth and approved publishing."""

import asyncio
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
import pytest
from app.platform.database.database import engine
from app.platform.settings.config import settings
from pydantic import SecretStr
from sqlalchemy import text

pytestmark = pytest.mark.integration


class FakeGraphResponse:
    def __init__(self, payload, status_code=200):
        self.payload = payload
        self.status_code = status_code

    def json(self):
        return self.payload


class AcceptedThenTimeout(httpx.ReadTimeout):
    def __init__(self, provider_post_id):
        super().__init__("synthetic transport timeout after provider acceptance")
        self.provider_post_id = provider_post_id


@pytest.fixture(autouse=True)
def synthetic_exchange(monkeypatch):
    def exchange(version, path, bearer, params):
        assert path == "oauth/access_token" and bearer is None
        if params.get("grant_type") == "fb_exchange_token":
            assert params["fb_exchange_token"] == "short-user-token"
            return 200, {"access_token": "long-user-token"}
        assert params["code"]
        return 200, {"access_token": "short-user-token"}

    monkeypatch.setattr("app.modules.administration.facebook_token_inspection._read", exchange)


class FakeGraphClient:
    def __init__(self):
        self.calls = []
        self.feed_responses = []
        self.provider_accepted_posts = []

    async def request(self, method, url, **kwargs):
        self.calls.append((method, str(url), kwargs))
        if str(url).endswith("/me/accounts"):
            assert kwargs["headers"]["Authorization"] == "Bearer long-user-token"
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
        if str(url).endswith("/123456789/feed"):
            if self.feed_responses:
                response = self.feed_responses.pop(0)
                if isinstance(response, AcceptedThenTimeout):
                    self.provider_accepted_posts.append(response.provider_post_id)
                    raise response
                if isinstance(response, Exception):
                    raise response
                return response
            return FakeGraphResponse({"id": "123456789_987654321"})
        raise AssertionError(f"Unexpected Meta request: {method} {url}")


@pytest.mark.asyncio
async def test_promotion_search_finds_eligible_products_beyond_the_initial_list(api_client):
    endpoint = "/api/v1/admin/promotions/products"
    headers = {"Authorization": "Bearer admin-token"}
    async with engine.begin() as db:
        await db.execute(
            text("""
                INSERT INTO products (
                    sku,name,category,description,pack,price,stock,reserved_stock,
                    order_increment,minimum_order,featured_rank,active,image_url
                )
                SELECT 'OTHER-' || n, 'A INT-TEA item ' || n, 'GENERAL HOUSEHOLDS',
                       '', '', 1, 0, 0, 1, 1, 100, true, 'https://cdn.example.test/other.webp'
                FROM generate_series(1, 203) AS n
            """)
        )
        await db.execute(
            text("UPDATE products SET name=:name WHERE sku='INT-TEA'"),
            {"name": "Zebra 50%_Tea"},
        )
        await db.execute(text("UPDATE products SET active=false WHERE sku='OTHER-2'"))
        await db.execute(text("UPDATE products SET image_url=NULL WHERE sku='OTHER-3'"))

    initial = await api_client.get(endpoint, headers=headers)
    assert initial.status_code == 200
    assert all(item["name"] != "Zebra 50%_Tea" for item in initial.json())

    async def search(term):
        result = await api_client.get(endpoint, headers=headers, params={"productSearch": term})
        assert result.status_code == 200, result.text
        return result.json()

    exact_sku = await search(" int-tea ")
    assert len(exact_sku) == 200
    item = exact_sku[0]
    assert item["name"] == "Zebra 50%_Tea"
    assert set(item) == {"id", "name", "assetUrl"}
    assert await search("zeBra") == [item]
    assert await search("%_") == [item]
    assert await search("missing product") == []
    assert "A INT-TEA item 2" not in {row["name"] for row in await search("item 2")}
    assert "A INT-TEA item 3" not in {row["name"] for row in await search("item 3")}
    for params in [{"productSearch": "x" * 81}, {"productSearch": "Tea", "productId": 1}]:
        response = await api_client.get(endpoint, headers=headers, params=params)
        assert response.status_code == 422
    denied = await api_client.get(
        endpoint, headers={"Authorization": "Bearer buyer-token"}, params={"productSearch": "Tea"}
    )
    assert denied.status_code == 403


@pytest.mark.asyncio
async def test_facebook_page_health_check_rejects_support_sessions_before_page_lookup(
    api_client, monkeypatch
):
    from app.platform.auth import jwt_verifier

    async def verify_support_token(token):
        assert token == "facebook-support-admin-token"
        return {
            "sub": "integration-admin",
            "email": "integration-admin@example.test",
            "mfa": True,
            "session_id": "integration-admin-session",
            "support_session_id": str(uuid4()),
            "support_actor_id": 5,
            "support_target_id": 2,
            "support_role": "admin",
            "super_admin_elevated": False,
            "exp": int(time.time()) + 3600,
        }

    monkeypatch.setattr(jwt_verifier, "verify_access_token", verify_support_token)
    response = await api_client.post(
        "/api/v1/admin/facebook/pages/123456789/check",
        headers={"Authorization": "Bearer facebook-support-admin-token"},
    )

    assert response.status_code == 403
    # The closed route inventory rejects support access before the handler runs.
    assert response.json()["detail"] == "SUPPORT_REPORTING_ACTION_FORBIDDEN"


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

    pages = await api_client.get("/api/v1/admin/facebook/pages", headers=admin_headers)
    assert pages.status_code == 200, pages.text
    page_projection = pages.json()["pages"][0]
    assert page_projection["pageId"] == "123456789"
    assert page_projection["connectionUpdatedAt"]
    assert page_projection["hasStoredAuthorization"] is True
    graph_calls_before_health = len(graph.calls)
    from app.modules.administration import facebook_token_inspection as inspection

    reads = []

    def fake_read(version, path, bearer, params):
        reads.append(path)
        if path == "debug_token":
            return 200, {
                "data": {
                    "app_id": "test-app-id",
                    "type": "PAGE",
                    "is_valid": True,
                    "scopes": ["pages_manage_posts"],
                }
            }
        return 200, {"id": "123456789"}

    monkeypatch.setattr(inspection, "_read", fake_read)
    health = await api_client.post(
        "/api/v1/admin/facebook/pages/123456789/check", headers=admin_headers
    )
    assert health.status_code == 200, health.text
    assert health.headers["cache-control"] == "no-store"
    health_data = health.json()
    assert health_data["status"] == "ready"
    assert reads == ["debug_token", "me"]
    denied = await api_client.get("/api/v1/super-admin/facebook/pages", headers=admin_headers)
    assert denied.status_code == 403
    assert health_data["pageId"] == "123456789"
    assert health_data["connectionUpdatedAt"] == page_projection["connectionUpdatedAt"]
    assert health_data["expiresAt"] is None
    assert health_data["dataAccessExpiresAt"] is None
    assert len(graph.calls) == graph_calls_before_health
    safe_payload = health.text
    assert "page-token-secret" not in safe_payload
    assert "test-app-secret" not in safe_payload

    unknown_page = await api_client.post(
        "/api/v1/admin/facebook/pages/999999/check", headers=admin_headers
    )
    assert unknown_page.status_code == 404
    malformed_page = await api_client.post(
        "/api/v1/admin/facebook/pages/not-a-page/check", headers=admin_headers
    )
    assert malformed_page.status_code == 422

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
    assert not any(url.endswith("/123456789/feed") for _, url, _ in graph.calls)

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
    assert published.json()["postUrl"] == "https://www.facebook.com/123456789/posts/987654321"
    replay = await api_client.post(
        "/api/v1/admin/facebook/publish",
        headers=admin_headers,
        json=publish_body | {"operationId": str(uuid4())},
    )
    assert replay.status_code == 200, replay.text
    assert replay.json()["operationId"] == published.json()["operationId"]
    assert sum(url.endswith("/123456789/feed") for _, url, _ in graph.calls) == 1

    disconnected = await api_client.delete(
        "/api/v1/admin/facebook/pages/123456789", headers=admin_headers
    )
    assert disconnected.status_code == 204
    pages = await api_client.get("/api/v1/admin/facebook/pages", headers=admin_headers)
    assert pages.status_code == 200
    assert pages.json()["pages"] == []
    health_after_disconnect = await api_client.post(
        "/api/v1/admin/facebook/pages/123456789/check", headers=admin_headers
    )
    assert health_after_disconnect.status_code == 404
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
async def test_admin_draft_preview_binds_confirmed_payload_without_approving(
    api_client, monkeypatch
):
    from app.platform.auth import jwt_verifier
    from app.platform.settings.secrets import encrypt_secret

    original_verifier = jwt_verifier.verify_access_token

    async def verify_access_token(token):
        if token in {"other-admin", "catalog-staff"}:
            return {
                "sub": token,
                "mfa": True,
                "session_id": f"{token}-session",
                "exp": int(time.time()) + 3600,
            }
        return (await original_verifier(token)) | {"exp": int(time.time()) + 3600}

    monkeypatch.setattr(jwt_verifier, "verify_access_token", verify_access_token)
    monkeypatch.setattr(settings, "runtime_settings_encryption_key", "test-encryption-key")
    graph = FakeGraphClient()

    async def get_graph_client(*args, **kwargs):
        return graph

    monkeypatch.setattr(
        "app.modules.administration.facebook_publishing_router.get_http_client", get_graph_client
    )
    async with engine.begin() as db:
        admin_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        for subject, role in (("other-admin", "admin"), ("catalog-staff", "catalog_staff")):
            account = {"sub": subject, "email": f"{subject}@example.test", "role": role}
            await db.execute(
                text(
                    "INSERT INTO auth_users(id,name,email,email_verified) VALUES (:sub,:sub,:email,true)"
                ),
                account,
            )
            await db.execute(
                text("""
                    INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status)
                    VALUES (:sub,:sub,:email,:sub,:role,'active')
                    """),
                account,
            )
            await db.execute(
                text("""
                    INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at,"mfaVerifiedAt")
                    VALUES (:sub || '-session',:sub,:sub,NOW()+INTERVAL '1 day',NOW(),NOW())
                    """),
                account,
            )
        await db.execute(
            text("""
                INSERT INTO meta_facebook_page_connections(page_id,page_name,access_token_ciphertext,connected_by)
                VALUES ('123456789','AlphaTrade Page',:cipher,:admin),
                       ('123456780','Another Page',:cipher,:admin)
                """),
            {"cipher": encrypt_secret("page-token-secret"), "admin": admin_id},
        )

    promotions = "/api/v1/admin/promotions"
    publish = "/api/v1/admin/facebook/publish"
    admin = {"Authorization": "Bearer admin-token"}
    staff = {"Authorization": "Bearer catalog-staff"}
    other_admin = {"Authorization": "Bearer other-admin"}
    products = await api_client.get(f"{promotions}/products", headers=admin)
    revision_body = {
        "operationId": str(uuid4()),
        "productId": products.json()[0]["id"],
        "captionEn": "Fresh tea",
        "captionTa": "புதிய தேநீர்",
        "captionSi": "නැවුම් තේ",
        "campaignType": "promotional_offers",
        "audience": {},
        "reason": "Prepare a Facebook Page post",
    }
    created = await api_client.post(promotions, headers=admin, json=revision_body)
    assert created.status_code == 200, created.text
    revision = created.json()
    target = {
        "operationId": str(uuid4()),
        "pageId": "123456789",
        "revisionId": revision["revisionId"],
        "language": "ta",
    }

    async def preview(target):
        response = await api_client.post(f"{publish}/preview", headers=admin, json=target)
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "no-store"
        return response.json()

    old_preview = await preview(target)
    edited = await api_client.put(
        f"{promotions}/{revision['draftId']}",
        headers=admin,
        json=revision_body | {"operationId": str(uuid4()), "expectedVersion": 1},
    )
    assert edited.status_code == 200, edited.text
    stale = await api_client.post(
        publish, headers=admin, json=target | {"previewToken": old_preview["previewToken"]}
    )
    assert stale.status_code == 409 and stale.json()["detail"] == "FACEBOOK_PREVIEW_STALE"

    revision = edited.json()
    target |= {"operationId": str(uuid4()), "revisionId": revision["revisionId"]}
    details = await preview(target)
    confirmation = target | {"previewToken": details["previewToken"]}
    assert details == {
        "pageId": target["pageId"],
        "pageName": "AlphaTrade Page",
        "imageUrl": revision["assetUrl"],
        "caption": revision["captionTa"],
        "link": f"{settings.buyer_portal_url.rstrip('/')}/p/{target['revisionId']}?product={revision_body['productId']}&source=facebook",
        "language": "ta",
        "previewToken": details["previewToken"],
    }
    for headers, expected in ((staff, 403), (other_admin, 404)):
        assert (
            await api_client.post(f"{publish}/preview", headers=headers, json=target)
        ).status_code == expected
        assert (
            await api_client.post(publish, headers=headers, json=confirmation)
        ).status_code == expected

    wrong_page = await api_client.post(
        publish, headers=admin, json=confirmation | {"pageId": "123456780"}
    )
    assert wrong_page.status_code == 409 and wrong_page.json()["detail"] == "FACEBOOK_PREVIEW_STALE"
    with monkeypatch.context() as other_installation:
        other_installation.setattr(settings, "admin_base_url", "https://other-admin.example.test")
        wrong_installation = await api_client.post(publish, headers=admin, json=confirmation)
        assert wrong_installation.status_code == 409
        assert wrong_installation.json()["detail"] == "FACEBOOK_PREVIEW_STALE"

    async with engine.begin() as db:
        await db.execute(
            text("""
                INSERT INTO user_permission_overrides(user_id,permission_code,effect,reason,changed_by)
                VALUES (:id,'business.settings.manage','deny','Revoked test grant',:id)
                """),
            {"id": admin_id},
        )
    revoked = await api_client.post(publish, headers=admin, json=confirmation)
    assert revoked.status_code == 403, revoked.text
    assert graph.calls == []
    async with engine.begin() as db:
        await db.execute(
            text("DELETE FROM user_permission_overrides WHERE user_id=:id"), {"id": admin_id}
        )

    card = f"/api/v1/business-content/facebook/{target['revisionId']}?product={revision_body['productId']}"
    preview_path = f"/api/v1/business-content/product-preview/{revision_body['productId']}"
    assert (await api_client.get(card)).status_code == 404
    assert (await api_client.get(preview_path)).status_code == 401
    assert (await api_client.get(preview_path, headers=admin)).status_code == 403
    receipts = await asyncio.gather(
        api_client.post(publish, headers=admin, json=confirmation),
        api_client.post(publish, headers=admin, json=confirmation),
    )
    assert all(receipt.status_code in {200, 409} for receipt in receipts)
    published = next(receipt for receipt in receipts if receipt.status_code == 200)
    assert published.json()["postUrl"] == "https://www.facebook.com/123456789/posts/987654321"
    replay = await api_client.post(publish, headers=admin, json=confirmation)
    assert replay.json() == published.json()
    # One Page feed post, including on concurrent confirmation and replay. A
    # /photos upload would create a different Facebook object.
    assert [(method, url) for method, url, _ in graph.calls] == [
        ("POST", f"https://graph.facebook.com/{settings.facebook_graph_api_version}/123456789/feed")
    ]
    share = await api_client.get(card)
    assert share.status_code == 200 and details["imageUrl"] in share.text
    buyer_headers = {"Authorization": "Bearer buyer-token"}
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE portal_users SET status='pending_approval' WHERE auth_user_id='integration-buyer'"
            )
        )
    limited = await api_client.get(preview_path, headers=buyer_headers)
    assert limited.status_code == 200, limited.text
    assert set(limited.json()) == {"name", "image_url"}
    assert limited.headers["cache-control"] == "private, no-store"
    assert (
        await api_client.get(preview_path, headers={"Authorization": "Bearer suspended-token"})
    ).status_code == 403
    assert (
        await api_client.get(preview_path, headers={"Authorization": "Bearer disabled-token"})
    ).status_code == 403
    assert (
        await api_client.get(
            "/api/v1/business-content/product-preview/2147483647", headers=buyer_headers
        )
    ).status_code == 404
    assert details["caption"] not in share.text and "page-token-secret" not in share.text
    assert (await api_client.get(card + "&product=1")).status_code == 404
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE products SET active=false WHERE id=:id"),
            {"id": revision_body["productId"]},
        )
    archived = await api_client.get(card)
    assert archived.status_code == 200 and 'id="product"' in archived.text
    assert "og:image" not in archived.text and details["imageUrl"] not in archived.text
    assert (await api_client.get(preview_path, headers=buyer_headers)).status_code == 404
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE products SET active=true WHERE id=:id"), {"id": revision_body["productId"]}
        )
    assert graph.calls[0][2]["data"] == {
        "message": details["caption"],
        "link": details["link"],
        "published": "true",
    }

    async with engine.begin() as db:
        assert await db.scalar(text("SELECT count(*) FROM promotion_decisions")) == 0
        audit = (
            await db.execute(
                text("""
                    SELECT actor_id, created_at, new_values FROM audit_events
                    WHERE event_type='meta_facebook_publication' ORDER BY id
                    """)
            )
        ).all()
    assert [row.new_values["outcome"] for row in audit] == ["publishing", "published"]
    assert audit[-1].actor_id == admin_id and audit[-1].created_at is not None
    assert audit[-1].new_values == {
        "page_id": target["pageId"],
        "revision_id": target["revisionId"],
        "language": "ta",
        "mode": "direct",
        "outcome": "published",
        "meta_post_id": "123456789_987654321",
        "error_code": None,
        "attempt_number": 1,
        "retry_of_operation_id": None,
        "correlation_id": published.json()["correlationId"],
    }

    history = await api_client.get("/api/v1/admin/facebook/publications?limit=50", headers=admin)
    assert history.status_code == 200, history.text
    first_history_item = next(
        item
        for item in history.json()["items"]
        if item["operationId"] == published.json()["operationId"]
    )
    assert first_history_item["status"] == "published"
    assert first_history_item["productName"] == revision["productName"]
    assert first_history_item["revisionVersion"] == revision["version"]
    assert first_history_item["pageName"] == "AlphaTrade Page"
    assert first_history_item["language"] == "ta"
    assert first_history_item["submittedBy"] == "Admin"
    assert first_history_item["postUrl"] == "https://www.facebook.com/123456789/posts/987654321"
    assert first_history_item["retryAvailability"] == "published"
    assert first_history_item["retryAvailableAt"] is None
    assert first_history_item["productId"] == revision["productId"]
    assert history.json()["statusCounts"]["published"] >= 1
    filtered_history = await api_client.get(
        "/api/v1/admin/facebook/publications",
        params={
            "pageId": target["pageId"],
            "productId": revision["productId"],
            "revisionId": revision["revisionId"],
            "status": "published",
            "language": "ta",
            "productSearch": revision["productName"],
        },
        headers=admin,
    )
    assert filtered_history.status_code == 200, filtered_history.text
    assert filtered_history.json()["total"] == 1
    assert [item["operationId"] for item in filtered_history.json()["items"]] == [
        published.json()["operationId"]
    ]
    assert filtered_history.json()["statusCounts"]["published"] == 1
    malformed_filter = await api_client.get(
        "/api/v1/admin/facebook/publications?createdFrom=2026-01-01T00:00:00",
        headers=admin,
    )
    assert malformed_filter.status_code == 422
    assert (
        await api_client.get("/api/v1/admin/facebook/publications", headers=staff)
    ).status_code == 403

    retry_revision_response = await api_client.put(
        f"{promotions}/{revision['draftId']}",
        headers=admin,
        json=revision_body
        | {
            "operationId": str(uuid4()),
            "expectedVersion": revision["version"],
            "captionEn": "Fresh tea for safe retry",
        },
    )
    assert retry_revision_response.status_code == 200, retry_revision_response.text
    retry_revision = retry_revision_response.json()
    retry_input = {
        "operationId": str(uuid4()),
        "pageId": "123456789",
        "revisionId": retry_revision["revisionId"],
        "language": "en",
    }
    retry_preview = await api_client.post(f"{publish}/preview", headers=admin, json=retry_input)
    assert retry_preview.status_code == 200, retry_preview.text
    assert retry_preview.json()["caption"] == "Fresh tea for safe retry"
    graph.feed_responses.append(
        FakeGraphResponse(
            {"error": {"code": 613, "message": "provider secret must not escape"}}, 400
        )
    )
    rejected = await api_client.post(
        publish,
        headers=admin,
        json=retry_input | {"previewToken": retry_preview.json()["previewToken"]},
    )
    assert rejected.status_code == 200, rejected.text
    assert rejected.json()["status"] == "failed"
    assert rejected.json()["errorCode"] == "rate_limited"
    assert rejected.json()["retryable"] is True
    assert "provider secret" not in rejected.text
    rejected_operation = rejected.json()["operationId"]
    limited_history = await api_client.get(
        "/api/v1/admin/facebook/publications?limit=50", headers=admin
    )
    limited_item = next(
        item
        for item in limited_history.json()["items"]
        if item["operationId"] == rejected_operation
    )
    assert limited_item["retryAvailability"] == "wait"
    assert limited_item["retryable"] is False
    assert datetime.fromisoformat(limited_item["retryAvailableAt"]).tzinfo is not None
    too_soon_input = {
        **retry_input,
        "operationId": str(uuid4()),
        "retryOfOperationId": rejected_operation,
    }
    too_soon = await api_client.post(f"{publish}/preview", headers=admin, json=too_soon_input)
    assert too_soon.status_code == 409
    assert too_soon.json()["detail"] == "FACEBOOK_RETRY_WAIT"
    async with engine.begin() as db:
        await db.execute(
            text("""
                UPDATE meta_facebook_publication_attempts
                SET updated_at=NOW()-INTERVAL '2 minutes'
                WHERE operation_id=:operation_id
                """),
            {"operation_id": rejected_operation},
        )
        await db.execute(
            text("""
                UPDATE meta_facebook_publications
                SET updated_at=NOW()-INTERVAL '2 minutes'
                WHERE page_id='123456789' AND revision_id=:revision_id
                """),
            {"revision_id": retry_revision["revisionId"]},
        )
    retry_preview = await api_client.post(f"{publish}/preview", headers=admin, json=too_soon_input)
    assert retry_preview.status_code == 200, retry_preview.text
    graph.feed_responses.append(FakeGraphResponse({"id": "123456789_987654322"}))
    retried = await api_client.post(
        publish,
        headers=admin,
        json=too_soon_input | {"previewToken": retry_preview.json()["previewToken"]},
    )
    assert retried.status_code == 200, retried.text
    assert retried.json()["status"] == "published"
    assert retried.json()["attemptNumber"] == 2
    assert retried.json()["retryOfOperationId"] == rejected_operation
    assert retried.json()["postUrl"] == "https://www.facebook.com/123456789/posts/987654322"
    retry_history = await api_client.get(
        "/api/v1/admin/facebook/publications?limit=50", headers=admin
    )
    retry_items = [
        item
        for item in retry_history.json()["items"]
        if item["revisionId"] == retry_revision["revisionId"]
    ]
    assert {item["status"] for item in retry_items} == {"failed", "published"}
    assert sum(url.endswith("/123456789/feed") for _, url, _ in graph.calls) == 3

    unknown_revision_response = await api_client.put(
        f"{promotions}/{retry_revision['draftId']}",
        headers=admin,
        json=revision_body
        | {
            "operationId": str(uuid4()),
            "expectedVersion": retry_revision["version"],
            "captionEn": "Publication with a lost response",
        },
    )
    assert unknown_revision_response.status_code == 200, unknown_revision_response.text
    unknown_revision = unknown_revision_response.json()
    unknown_input = {
        "operationId": str(uuid4()),
        "pageId": "123456789",
        "revisionId": unknown_revision["revisionId"],
        "language": "en",
    }
    unknown_preview = await api_client.post(f"{publish}/preview", headers=admin, json=unknown_input)
    assert unknown_preview.status_code == 200, unknown_preview.text
    graph.feed_responses.append(AcceptedThenTimeout("123456789_987654323"))
    unknown = await api_client.post(
        publish,
        headers=admin,
        json=unknown_input | {"previewToken": unknown_preview.json()["previewToken"]},
    )
    assert unknown.status_code == 200, unknown.text
    assert unknown.json()["status"] == "unknown"
    assert unknown.json()["retryable"] is False
    assert "synthetic transport timeout" not in unknown.text
    assert graph.provider_accepted_posts == ["123456789_987654323"]
    calls_after_unknown = sum(url.endswith("/123456789/feed") for _, url, _ in graph.calls)
    exact_replay = await api_client.post(
        publish,
        headers=admin,
        json=unknown_input | {"previewToken": unknown_preview.json()["previewToken"]},
    )
    assert exact_replay.json() == unknown.json()
    assert sum(url.endswith("/123456789/feed") for _, url, _ in graph.calls) == calls_after_unknown
    unknown_history = await api_client.get(
        "/api/v1/admin/facebook/publications?limit=50", headers=admin
    )
    unknown_item = next(
        item
        for item in unknown_history.json()["items"]
        if item["operationId"] == unknown.json()["operationId"]
    )
    assert unknown_item["retryAvailability"] == "unknown_outcome"
    assert unknown_item["retryable"] is False

    async with engine.begin() as db:
        await db.execute(
            text("""
                UPDATE meta_facebook_publication_attempts
                SET status='publishing', error_code=NULL, updated_at=NOW()-INTERVAL '5 minutes'
                WHERE operation_id=:operation_id
                """),
            {"operation_id": unknown.json()["operationId"]},
        )
        await db.execute(
            text("""
                UPDATE meta_facebook_publications
                SET status='publishing', error_code=NULL, updated_at=NOW()-INTERVAL '5 minutes'
                WHERE page_id='123456789' AND revision_id=:revision_id
                """),
            {"revision_id": unknown_revision["revisionId"]},
        )
    recovered_history = await api_client.get(
        "/api/v1/admin/facebook/publications?limit=50", headers=admin
    )
    recovered_attempt = next(
        item
        for item in recovered_history.json()["items"]
        if item["operationId"] == unknown.json()["operationId"]
    )
    assert recovered_attempt["status"] == "unknown"
    assert recovered_attempt["errorCode"] == "publication_unconfirmed"
    assert recovered_attempt["retryable"] is False
    after_recovery_replay = await api_client.post(
        publish,
        headers=admin,
        json=unknown_input | {"previewToken": unknown_preview.json()["previewToken"]},
    )
    assert after_recovery_replay.json()["status"] == "unknown"
    assert sum(url.endswith("/123456789/feed") for _, url, _ in graph.calls) == calls_after_unknown

    start = datetime.now(timezone.utc) + timedelta(minutes=10)
    schedule = await api_client.post(
        f"{promotions}/schedules",
        headers=admin,
        json={
            "operationId": str(uuid4()),
            "revisionId": target["revisionId"],
            "expectedVersion": 0,
            "startsAt": start.isoformat(),
            "endsAt": (start + timedelta(hours=1)).isoformat(),
            "reason": "Banner still needs independent approval",
        },
    )
    assert (
        schedule.status_code == 409 and schedule.json()["detail"] == "PROMOTION_APPROVAL_REQUIRED"
    )
    for suffix in ("/preview", ""):
        broadcast = await api_client.post(
            f"/api/v1/admin/business-content/broadcast{suffix}",
            headers=admin,
            json={"promotionRevisionId": target["revisionId"], "expectedAudienceCount": 1},
        )
        assert broadcast.status_code == 409
        assert broadcast.json()["detail"] == "PROMOTION_APPROVAL_REQUIRED"


@pytest.mark.asyncio
async def test_elevated_super_admin_can_connect_page_and_publish_own_draft(api_client, monkeypatch):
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
    monitor = await api_client.get("/api/v1/super-admin/facebook/pages", headers=super_headers)
    assert monitor.status_code == 200
    assert monitor.json()[0]["health"] is None
    assert monitor.headers["cache-control"] == "no-store"
    assert "page-token-secret" not in monitor.text

    created = await api_client.post(
        "/api/v1/admin/promotions",
        headers=super_headers,
        json={
            "operationId": str(uuid4()),
            "productId": products.json()[0]["id"],
            "captionEn": "Fresh tea",
            "captionTa": "புதிய தேநீர்",
            "captionSi": "නැවුම් තේ",
            "campaignType": "promotional_offers",
            "audience": {},
            "reason": "Prepare a Super Admin Facebook test draft",
        },
    )
    assert created.status_code == 200, created.text
    publish = "/api/v1/admin/facebook/publish"
    target = {
        "operationId": str(uuid4()),
        "pageId": "123456789",
        "revisionId": created.json()["revisionId"],
        "language": "en",
    }
    graph.calls.clear()

    preview = await api_client.post(f"{publish}/preview", headers=super_headers, json=target)
    assert preview.status_code == 200, preview.text
    assert preview.headers["cache-control"] == "no-store"
    assert not graph.calls

    confirmation = target | {"previewToken": preview.json()["previewToken"]}
    expired = {"Authorization": "Bearer expired-super-token"}
    for path, body in ((f"{publish}/preview", target), (publish, confirmation)):
        blocked = await api_client.post(path, headers=expired, json=body)
        assert blocked.status_code == 403
        assert blocked.json()["detail"] == "SUPER_ADMIN_ELEVATION_EXPIRED"
    assert not graph.calls

    published = await api_client.post(publish, headers=super_headers, json=confirmation)
    assert published.status_code == 200, published.text
    assert published.json()["postUrl"] == "https://www.facebook.com/123456789/posts/987654321"
    assert len(graph.calls) == 1
    async with engine.begin() as db:
        assert await db.scalar(text("SELECT count(*) FROM promotion_decisions")) == 0


@pytest.mark.asyncio
async def test_daily_page_health_survives_restart_rotation_and_revocation(monkeypatch, api_client):
    from app.modules.administration import facebook_monitor as monitor
    from app.modules.administration import facebook_token_inspection as inspection
    from app.modules.administration.facebook_publishing_models import FacebookPageConnection
    from app.modules.administration.runtime_settings import SystemSetting
    from app.platform.database.database import async_session
    from app.platform.settings.secrets import encrypt_secret

    monkeypatch.setattr(settings, "facebook_app_id", "test-app-id")
    monkeypatch.setattr(settings, "facebook_app_secret", SecretStr("test-app-secret"))
    monkeypatch.setattr(settings, "runtime_settings_encryption_key", "test-encryption-key")
    now = datetime.now(timezone.utc)

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return now

    monkeypatch.setattr(monitor, "datetime", Clock)
    state = {
        "is_valid": True,
        "type": "PAGE",
        "app_id": "test-app-id",
        "scopes": ["pages_manage_posts"],
        "expires_at": 0,
    }
    calls = []

    def read(version, path, bearer, params):
        if path == "debug_token":
            calls.append(params["input_token"])
            return 200, {"data": dict(state)}
        return 200, {"id": "123456789"}

    monkeypatch.setattr(inspection, "_read", read)
    async with engine.begin() as conn:
        await conn.execute(
            text("""INSERT INTO meta_facebook_page_connections
        (page_id,page_name,access_token_ciphertext,connected_by) SELECT '123456789','Synthetic',:cipher,id FROM portal_users WHERE auth_user_id='integration-super'"""),
            {"cipher": encrypt_secret("first-secret")},
        )
    await monitor.check_due_pages()
    await monitor.check_due_pages()
    assert calls == ["first-secret"]
    for days in (300, 60):
        now += timedelta(days=days)
        await monitor.check_due_pages()
        async with async_session() as db:
            record = await db.get(SystemSetting, "fb_health:123456789")
            assert record.value_json["health"]["status"] == "ready"
            assert "first-secret" not in str(record.value_json)
            assert record.value_json["verified_at"] == now.isoformat().replace("+00:00", "Z")
    assert calls == ["first-secret"] * 3
    async with async_session() as db:
        page = await db.get(FacebookPageConnection, "123456789")
        page.access_token_ciphertext = encrypt_secret("second-secret")
        await db.commit()
    state["data_access_expires_at"] = int((now + timedelta(days=30)).timestamp())
    for advance in (0, 16, 7, 6):
        now += timedelta(days=advance)
        await monitor.check_due_pages()
        await monitor.check_due_pages()
    assert calls[3:] == ["second-secret"] * 4
    async with engine.connect() as conn:
        assert (
            await conn.scalar(
                text(
                    "SELECT count(*) FROM notifications WHERE type='facebook_page_access' AND user_id=(SELECT id FROM portal_users WHERE auth_user_id='integration-super')"
                )
            )
            == 4
        )
    now += timedelta(days=1)
    state["is_valid"] = False
    await monitor.check_due_pages()
    async with async_session() as db:
        record = await db.get(SystemSetting, "fb_health:123456789")
        assert record.value_json["health"]["status"] == "reconnect_required"
        assert record.value_json["verified_at"] != record.value_json["health"]["checked_at"]
        page = await db.get(FacebookPageConnection, "123456789")
        assert page.connected
        now += timedelta(days=1)

        async def rotate():
            async with async_session() as other:
                target = await other.get(FacebookPageConnection, "123456789")
                target.access_token_ciphertext = encrypt_secret("third-secret")
                await other.commit()

        assert await monitor.verify_page(db, page, reauthorize=rotate) is None
