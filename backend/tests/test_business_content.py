import pytest
from pydantic import ValidationError

from app.modules.administration.business_content_router import PUBLIC_CONTENT_KEYS
from app.modules.administration.content_schemas import BusinessContentPatch
from app.modules.administration.runtime_settings import SETTING_VALIDATORS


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
async def test_broadcast_promo_banner_executes_cleanly_with_active_buyers(monkeypatch):
    from starlette.requests import Request
    from starlette.datastructures import Headers
    from app.modules.buyers.models import User
    from app.modules.administration.business_content_router import broadcast_promo_banner
    from app.modules.notifications.models import Notification
    from .conftest import FakeResult, FakeSession, make_user

    admin = make_user(user_id=1, role="admin", email="admin@alphatrade.test")
    buyer1 = make_user(user_id=10, role="buyer", email="buyer1@example.com")
    buyer1.phone = "+94771234567"
    buyer1.business_name = "SuperMart"
    buyer1.contact_name = "Kamal"
    buyer1.status = "active"

    buyer2 = make_user(user_id=11, role="buyer", email="buyer2@example.com")
    buyer2.phone = "+94777654321"
    buyer2.business_name = "City Foods"
    buyer2.contact_name = "Nimal"
    buyer2.status = "active"

    mock_values = {
        "promo_banner_active": True,
        "promo_banner_url": "https://cdn.alphatrade.test/promo.jpg",
        "promo_banner_link_url": "https://alphatradecentre.com/catalog",
        "campaign_type": "new_products",
    }

    async def mock_get_values(db):
        return mock_values

    monkeypatch.setattr("app.modules.administration.business_content_router.get_values", mock_get_values)

    session = FakeSession([FakeResult(rows=[buyer1, buyer2])])
    req = Request({"type": "http", "headers": Headers({"x-request-id": "req-123"}).raw})

    result = await broadcast_promo_banner(
        request=req,
        db=session,
        admin=admin,
    )

    assert result["ok"] is True
    assert result["campaign_type"] == "new_products"
    assert result["sms_queued"] == 2
    assert result["emails_queued"] == 2
    assert result["notifications_created"] == 2
    notifications = [item for item in session.added if isinstance(item, Notification)]
    assert [item.user_id for item in notifications] == [10, 11]
    assert all(item.type == "campaign" for item in notifications)
    assert all(item.entity_type == "campaign" for item in notifications)
    assert all(item.entity_id == "new_products" for item in notifications)
    assert all(item.read_at is None for item in notifications)
