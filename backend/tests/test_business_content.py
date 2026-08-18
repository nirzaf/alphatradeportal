import pytest
from pydantic import ValidationError

from app.modules.administration.business_content_router import PUBLIC_CONTENT_KEYS
from app.modules.administration.content_schemas import BusinessContentPatch
from app.modules.administration.runtime_settings import SETTING_VALIDATORS


def test_business_content_registry_is_explicit_and_policy_focused():
    assert set(PUBLIC_CONTENT_KEYS) == {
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
