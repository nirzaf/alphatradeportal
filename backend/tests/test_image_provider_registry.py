import pytest
from app.platform.storage.image_provider_registry import (
    image_provider_catalog,
    image_provider_for_model,
    requires_committed_rate_limit,
    supports_batch_image,
)


def test_registry_exposes_provider_capabilities_without_credentials():
    catalog = image_provider_catalog(configured=lambda provider_id: provider_id == "google-gemini")

    assert [provider["id"] for provider in catalog] == ["google-gemini", "azure-mai", "openai"]
    assert catalog[0]["configured"] is True
    assert catalog[1]["configured"] is False
    assert catalog[2]["configured"] is False
    assert all("apiKey" not in provider for provider in catalog)


def test_registry_routes_models_by_capability():
    assert image_provider_for_model("gemini-3.1-flash-lite-image").id == "google-gemini"
    assert supports_batch_image("gemini-3.1-flash-image") is True
    assert image_provider_for_model("mai-image-2-5-flash").id == "azure-mai"
    assert image_provider_for_model("mai-image-2-6-flash").id == "azure-mai"
    assert image_provider_for_model("gpt-image-2.6-flare").id == "openai"
    assert supports_batch_image("mai-image-2-6-flash") is False
    assert requires_committed_rate_limit("mai-image-2-5-flash") is True
    assert requires_committed_rate_limit("mai-image-2-6-flash") is True
    with pytest.raises(ValueError, match="Unsupported image enhancement model"):
        image_provider_for_model("qwen-not-yet-registered")
