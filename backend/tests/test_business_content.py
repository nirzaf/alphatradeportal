import json
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.modules.administration import business_content_router
from app.modules.administration.business_content_router import PUBLIC_CONTENT_KEYS
from app.modules.administration.content_schemas import BusinessContentPatch
from app.modules.administration.runtime_settings import (
    SETTING_DEFAULTS,
    SETTING_VALIDATORS,
    SystemSetting,
)
from pydantic import ValidationError
from starlette.requests import Request

from .conftest import FakeResult, FakeSession, make_user


def test_business_content_registry_is_explicit_and_policy_focused():
    assert set(PUBLIC_CONTENT_KEYS) == {
        "localized",
        "delivery_enabled",
        "free_delivery_enabled",
        "pickup_enabled",
        "delivery_headline",
        "support_mobile_enabled",
        "support_mobile_number",
        "delivery_free_threshold",
        "delivery_coverage",
        "delivery_metro_dispatch",
        "delivery_outstation_dispatch",
        "delivery_self_pickup",
        "warehouse_quality_message",
        "supplier_assurance_description",
        "damaged_replacement_description",
        "batch_traceability_description",
        "payment_disclaimer",
        "finance_contact_message",
        "promo_banner_url",
        "promo_banner_link_url",
        "campaign_type",
        "promo_banner_active",
    }
    assert "internal_mail_token" not in PUBLIC_CONTENT_KEYS
    assert "image_enhancement_api_key" not in PUBLIC_CONTENT_KEYS
    assert "delivery_headline" in PUBLIC_CONTENT_KEYS
    assert "promo_banner_url" in PUBLIC_CONTENT_KEYS
    assert "campaign_type" in PUBLIC_CONTENT_KEYS
    assert "promo_banner_active" in PUBLIC_CONTENT_KEYS


def test_business_content_patch_requires_audited_reason():
    with pytest.raises(ValidationError):
        BusinessContentPatch(values={}, reason="too short")

    patch = BusinessContentPatch(
        values={"delivery_free_threshold": 75000},
        reason="Updated delivery policy for the new wholesale threshold",
    )
    assert patch.values["delivery_free_threshold"] == 75000


def test_business_content_threshold_validator_rejects_unsafe_values():
    validator = SETTING_VALIDATORS["delivery_free_threshold"]
    assert validator(50000) is True
    assert validator(-1) is False
    assert validator(10_000_001) is False


def test_promo_banner_url_validator_accepts_valid_paths():
    validator = SETTING_VALIDATORS["promo_banner_url"]
    assert validator("") is True
    assert validator("https://cdn.example.com/banner.jpg") is True
    assert validator("/uploads/media/banner.webp") is True
    assert validator(12345) is False


@pytest.mark.asyncio
async def test_broadcast_promo_banner_enqueues_durable_job_without_request_time_fanout(monkeypatch):
    from app.modules.administration.business_content_router import broadcast_promo_banner
    from starlette.datastructures import Headers

    admin = make_user(user_id=1, role="admin", email="admin@alphatrade.test")
    revision = SimpleNamespace(
        id="11111111-1111-4111-8111-111111111111",
        campaign_type="new_products",
        asset_url_snapshot="https://cdn.alphatrade.test/promo.jpg",
        destination_url="https://alphatradecentre.com/catalog",
        audience_criteria={},
    )

    job = SimpleNamespace(
        id="11111111-1111-4111-8111-111111111111",
        campaign_type="new_products",
        status="queued",
        processed_count=0,
        notifications_queued=0,
        sms_queued=0,
        emails_queued=0,
        last_error=None,
        created_at=datetime.now(timezone.utc),
        completed_at=None,
    )
    create_job = AsyncMock(return_value=job)
    audit = AsyncMock()
    monkeypatch.setattr(
        business_content_router, "approved_promotion_revision", AsyncMock(return_value=revision)
    )
    monkeypatch.setattr(business_content_router, "create_campaign_job", create_job)
    monkeypatch.setattr(business_content_router, "record_audit_event", audit)

    session = FakeSession([])
    req = Request({"type": "http", "headers": Headers({"x-request-id": "req-123"}).raw})

    result = await broadcast_promo_banner(
        request=req,
        db=session,
        admin=admin,
        idempotency_key="campaign-request-123",
        body=business_content_router.CampaignAudienceRequest(
            expectedAudienceCount=10, promotionRevisionId=revision.id
        ),
    )

    assert result["ok"] is True
    assert result["campaign_type"] == "new_products"
    assert result["status"] == "queued"
    assert result["sms_queued"] == 0
    assert result["emails_queued"] == 0
    assert result["notifications_created"] == 0
    create_job.assert_awaited_once()
    assert create_job.await_args.kwargs["idempotency_key"] == "campaign-request-123"
    assert create_job.await_args.kwargs["link_url"] == "https://alphatradecentre.com/catalog"
    assert create_job.await_args.kwargs["promotion_revision_id"] == revision.id
    assert session.added == []
    audit.assert_awaited_once()


@pytest.mark.asyncio
async def test_broadcast_uses_approved_revision_destination(monkeypatch):
    from app.modules.administration.business_content_router import broadcast_promo_banner
    from starlette.datastructures import Headers

    revision = SimpleNamespace(
        id="22222222-2222-4222-8222-222222222222",
        campaign_type="new_products",
        asset_url_snapshot="https://cdn.alphatrade.test/promo.jpg",
        destination_url="https://staging.example.test/?product=8",
        audience_criteria={},
    )

    job = SimpleNamespace(
        id="11111111-1111-4111-8111-111111111111",
        campaign_type="new_products",
        status="queued",
        processed_count=0,
        notifications_queued=0,
        sms_queued=0,
        emails_queued=0,
        last_error=None,
        created_at=datetime.now(timezone.utc),
        completed_at=None,
    )
    create_job = AsyncMock(return_value=job)
    monkeypatch.setattr(
        business_content_router, "approved_promotion_revision", AsyncMock(return_value=revision)
    )
    monkeypatch.setattr(business_content_router, "create_campaign_job", create_job)
    monkeypatch.setattr(business_content_router, "record_audit_event", AsyncMock())
    request = Request({"type": "http", "headers": Headers({"x-request-id": "req-456"}).raw})

    await broadcast_promo_banner(
        request=request,
        db=FakeSession([]),
        admin=make_user(user_id=1, role="admin", email="admin@alphatrade.test"),
        idempotency_key="campaign-request-456",
        body=business_content_router.CampaignAudienceRequest(
            expectedAudienceCount=10, promotionRevisionId=revision.id
        ),
    )

    assert create_job.await_args.kwargs["link_url"] == revision.destination_url


@pytest.mark.asyncio
async def test_promotion_product_search_preserves_authority_and_safe_projection(monkeypatch):
    from app.modules.administration import promotion_service
    from sqlalchemy.dialects import postgresql

    actor = make_user(user_id=7, role="admin", email="admin@alphatrade.test")
    db = FakeSession(
        [
            FakeResult(
                rows=[
                    (481, "Sale 50%_A", "https://cdn.test/item.webp"),
                    (482, "Sale 50%_A", "javascript:private"),
                ]
            )
        ]
    )
    authorize = AsyncMock()
    monkeypatch.setattr(promotion_service, "_authorize", authorize)
    products = await business_content_router.get_admin_promotion_products(
        db, actor, product_search=" 50%_A "
    )

    authorize.assert_awaited_once_with(db, actor)
    assert [item.model_dump(by_alias=True) for item in products] == [
        {"id": 481, "name": "Sale 50%_A", "assetUrl": "https://cdn.test/item.webp"}
    ]
    query = db.statements[-1].compile(dialect=postgresql.dialect())
    assert list(query.params.values()).count(r"%50\%\_A%") == 2


@pytest.mark.asyncio
@pytest.mark.parametrize("product_id,term", [(None, "   "), (None, "\x00"), (23, "item")])
async def test_promotion_product_search_rejects_invalid_or_conflicting_terms(product_id, term):
    from fastapi import HTTPException

    actor = make_user(user_id=7, role="admin", email="admin@alphatrade.test")
    db = FakeSession([])
    with pytest.raises(HTTPException) as error:
        await business_content_router.get_admin_promotion_products(
            db, actor, product_id=product_id, product_search=term
        )
    assert error.value.status_code == 422
    assert db.statements == []


@pytest.mark.asyncio
async def test_exact_promotion_product_lookup_reuses_active_safe_snapshot(monkeypatch):
    from app.modules.administration import promotion_service

    actor = make_user(user_id=7, role="admin", email="admin@alphatrade.test")
    db = FakeSession([])
    product_snapshot = AsyncMock(return_value=("Selected product", "https://cdn.test/item.webp"))
    authorize = AsyncMock()
    monkeypatch.setattr(promotion_service, "policy_lock", AsyncMock())
    monkeypatch.setattr(promotion_service, "_authorize", authorize)
    monkeypatch.setattr(promotion_service, "_product_snapshot", product_snapshot)

    products = await promotion_service.list_promotion_products(db, actor, product_id=481)

    assert [item.model_dump(by_alias=True) for item in products] == [
        {"id": 481, "name": "Selected product", "assetUrl": "https://cdn.test/item.webp"}
    ]
    authorize.assert_awaited_once_with(db, actor)
    product_snapshot.assert_awaited_once_with(db, 481)


@pytest.mark.asyncio
async def test_exact_promotion_product_lookup_preserves_ineligible_product_error(monkeypatch):
    from app.modules.administration import promotion_service
    from fastapi import HTTPException

    actor = make_user(user_id=7, role="admin", email="admin@alphatrade.test")
    monkeypatch.setattr(promotion_service, "policy_lock", AsyncMock())
    monkeypatch.setattr(promotion_service, "_authorize", AsyncMock())
    monkeypatch.setattr(
        promotion_service,
        "_product_snapshot",
        AsyncMock(
            side_effect=HTTPException(status_code=409, detail="PROMOTION_PRODUCT_IMAGE_REQUIRED")
        ),
    )

    with pytest.raises(HTTPException) as error:
        await promotion_service.list_promotion_products(FakeSession([]), actor, product_id=481)

    assert error.value.status_code == 409
    assert error.value.detail == "PROMOTION_PRODUCT_IMAGE_REQUIRED"


@pytest.mark.asyncio
async def test_exact_promotion_revision_route_requires_canonical_id_and_passes_exact_id(
    monkeypatch,
):
    from fastapi import HTTPException

    revision_id = "6c514418-7f58-4779-9b6e-1f6c9e4eb5e5"
    actor = make_user(user_id=7, role="admin", email="admin@alphatrade.test")
    read_revision = AsyncMock(return_value={"revisionId": revision_id})
    monkeypatch.setattr(business_content_router, "get_promotion_revision", read_revision)
    db = FakeSession([])

    result = await business_content_router.get_admin_promotion_revision(
        revision_id=revision_id, db=db, admin=actor
    )

    assert result == {"revisionId": revision_id}
    read_revision.assert_awaited_once_with(db, actor, revision_id)
    with pytest.raises(HTTPException) as error:
        await business_content_router.get_admin_promotion_revision(
            revision_id=revision_id.upper(), db=db, admin=actor
        )
    assert error.value.status_code == 422
    assert read_revision.await_count == 1


@pytest.mark.asyncio
async def test_public_business_content_supports_etag_revalidation(monkeypatch):
    monkeypatch.setattr(
        business_content_router,
        "get_values",
        AsyncMock(return_value=dict(SETTING_DEFAULTS)),
    )
    monkeypatch.setattr(
        business_content_router,
        "effective_public_banner",
        AsyncMock(
            return_value=(
                {
                    "promo_banner_url": "",
                    "promo_banner_link_url": "",
                    "promo_banner_active": False,
                    "campaign_type": "promotional_offers",
                },
                None,
            )
        ),
    )
    request = Request(
        {"type": "http", "method": "GET", "path": "/api/v1/business-content", "headers": []}
    )

    response = await business_content_router.get_public_business_content(request, FakeSession([]))
    payload = json.loads(response.body)
    assert payload["content"]["delivery_enabled"] is True
    assert response.headers["cache-control"] == "public, max-age=60, must-revalidate"

    cached_request = Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/api/v1/business-content",
            "headers": [(b"if-none-match", response.headers["etag"].encode())],
        }
    )
    cached = await business_content_router.get_public_business_content(
        cached_request, FakeSession([])
    )
    assert cached.status_code == 304


@pytest.mark.asyncio
async def test_business_content_patch_fetches_existing_settings_once(monkeypatch):
    class BusinessContentSession(FakeSession):
        async def execute(self, statement, *args, **kwargs):
            if "FROM system_settings" not in str(statement):
                return await super().execute(statement, *args, **kwargs)
            self.statements.append(statement)
            if not self.results:
                raise AssertionError("Unexpected business-content query")
            return self.results.pop(0)

    admin = make_user(role="admin")
    existing = SystemSetting(key="delivery_headline", value_json="Old", updated_by=admin.id)
    session = BusinessContentSession([FakeResult(rows=[existing])], users=[admin])
    monkeypatch.setattr(business_content_router, "record_audit_event", AsyncMock())
    monkeypatch.setattr(
        business_content_router,
        "get_values",
        AsyncMock(return_value={**SETTING_DEFAULTS, "delivery_headline": "Updated"}),
    )
    request = Request(
        {"type": "http", "method": "PATCH", "path": "/api/v1/admin/business-content", "headers": []}
    )
    body = BusinessContentPatch(
        values={"delivery_headline": "Updated"},
        reason="Refreshing buyer-facing presentation settings",
    )

    result = await business_content_router.patch_admin_business_content(
        body, request, session, admin
    )

    assert existing.value_json == "Updated"
    assert sum("FROM system_settings" in str(statement) for statement in session.statements) == 1
    assert len(session.added) == 0
    assert result["values"]["delivery_headline"] == "Updated"


@pytest.mark.asyncio
async def test_legacy_banner_settings_require_review_workflow():
    from fastapi import HTTPException

    admin = make_user(role="admin")
    request = Request(
        {"type": "http", "method": "PATCH", "path": "/api/v1/admin/business-content", "headers": []}
    )
    body = BusinessContentPatch(
        values={"promo_banner_active": True},
        reason="Attempt to bypass the reviewed promotion workflow",
    )
    with pytest.raises(HTTPException) as raised:
        await business_content_router.patch_admin_business_content(
            body, request, FakeSession([]), admin
        )
    assert raised.value.status_code == 409
    assert raised.value.detail == "PROMOTION_WORKFLOW_REQUIRED"
