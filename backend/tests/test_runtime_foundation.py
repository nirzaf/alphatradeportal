import ast
import os
import re
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import pytest
from app.modules.administration import runtime_settings
from app.modules.administration.runtime_settings import SystemSetting
from app.modules.catalog.models import Product, ProductImage, ProductImageEnhancement
from app.modules.catalog.service import (
    _build_search_condition,
    catalog_product_row,
    normalized_image_urls,
)
from app.platform.auth.access import (
    SUPER_ADMIN_ELEVATION_TTL_SECONDS,
    SUPER_ADMIN_STEP_UP_TTL_SECONDS,
    require_active_user,
    require_buyer_portal_access,
    require_recent_super_admin,
    require_role,
    require_super_admin,
)
from app.platform.settings import runtime_values as platform_runtime_values
from app.platform.settings.config import Settings, settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret
from fastapi import HTTPException
from sqlalchemy.dialects import postgresql

from .conftest import FakeResult, FakeSession, make_user

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]


def test_backend_runtime_image_packages_and_smoke_checks_inventory_operator():
    dockerfile = (REPOSITORY_ROOT / "backend" / "Dockerfile").read_text(encoding="utf-8")
    runtime = dockerfile.split(" AS runtime\n", 1)[1].split("\nFROM runtime AS test", 1)[0]
    assert (
        "COPY scripts/initialize_inventory_ledger.py ./scripts/initialize_inventory_ledger.py"
        in runtime
    )
    assert "python scripts/initialize_inventory_ledger.py --help" in runtime


def test_auth_image_installs_frozen_bun_dependencies_without_scripts():
    dockerfile = (REPOSITORY_ROOT / "auth-service" / "Dockerfile").read_text(encoding="utf-8")

    assert (
        "bun install --frozen-lockfile --ignore-scripts --filter alpha-trade-auth-service"
        in dockerfile
    )
    assert (
        "bun install --frozen-lockfile --production --ignore-scripts --filter alpha-trade-auth-service"
        in dockerfile
    )


def test_production_usesend_requires_a_dedicated_webhook_secret():
    base = {
        "environment": "production",
        "internal_mail_token": "production-mail-token",
        "auth_jwt_issuer": "https://api.example.com",
        "invoice_signing_secret": "i" * 32,
        "mail_provider": "usesend",
    }

    with pytest.raises(ValueError, match="USESEND_WEBHOOK_SECRET"):
        Settings(**base, usesend_webhook_secret="change-me")
    with pytest.raises(ValueError, match="USESEND_WEBHOOK_SECRET"):
        Settings(**base, usesend_webhook_secret="short")
    assert Settings(**base, usesend_webhook_secret="s" * 32).mail_transaction_retention_days == 180

    with pytest.raises(ValueError, match="USESEND_WEBHOOK_SECRET must be at least 32"):
        Settings(
            environment="production",
            internal_mail_token="production-mail-token",
            auth_jwt_issuer="https://api.example.com",
            invoice_signing_secret="i" * 32,
            usesend_webhook_secret="short",
        )
    assert (
        Settings(
            **base,
            usesend_webhook_secret="s" * 32,
            mail_transaction_cleanup_max_batches_per_cycle=7,
        ).mail_transaction_cleanup_max_batches_per_cycle
        == 7
    )
    with pytest.raises(ValueError):
        Settings(
            **base,
            usesend_webhook_secret="s" * 32,
            mail_transaction_cleanup_max_batches_per_cycle=0,
        )
    with pytest.raises(ValueError):
        Settings(
            **base,
            usesend_webhook_secret="s" * 32,
            mail_transaction_cleanup_max_batches_per_cycle=101,
        )


class RuntimeSession(FakeSession):
    async def execute(self, *_args, **_kwargs):
        if not self.results:
            raise AssertionError("Unexpected runtime-settings query")
        return self.results.pop(0)


class MappingResult(FakeResult):
    def mappings(self):
        return self


@pytest.mark.parametrize(
    ("key", "valid", "invalid_values"),
    [
        ("buyer_maintenance_mode", True, ["true"]),
        ("enable_inventory", False, [0]),
        (
            "order_webhook_receiver_url",
            "https://receiver.example/orders",
            [
                None,
                "http://receiver.example",
                "https://user:secret@receiver.example",
                "https://receiver.example/?token=secret",
                "https://receiver.example/#x",
                "https://receiver.example:99999",
                "https://receiver.example/\n",
                "https://receiver.example/" + "x" * 2049,
            ],
        ),
        ("outbox_flush_enabled", True, [None]),
        ("outbox_flush_interval_seconds", 30, ["30", 4, 301]),
        ("outbox_flush_batch_size", 25, ["25", 0, 101]),
        ("idempotency_ttl_hours", 24, ["24", 0, 169]),
        ("image_enhancement_enabled", True, [1]),
        ("image_enhancement_output_size", 1200, ["1200", 999]),
        ("image_enhancement_quality", 88, ["88", 59, 96]),
        ("image_enhancement_max_attempts", 3, ["3", 0, 6]),
        ("image_enhancement_worker_enabled", False, ["false"]),
        ("image_enhancement_prompt", "x" * 20, [20, "short", "x" * 4001]),
    ],
)
def test_runtime_setting_validators_cover_valid_types_and_boundaries(key, valid, invalid_values):
    validator = runtime_settings.SETTING_VALIDATORS[key]
    assert validator(valid) is True
    assert all(validator(value) is False for value in invalid_values)


def test_model_setting_validator_uses_allow_list():
    validator = runtime_settings.SETTING_VALIDATORS["image_enhancement_model"]
    assert validator(settings.gemini_allowed_model_list[0]) is True
    assert validator("mai-image-2-6-flash") is True
    assert validator("mai-image-2-7") is True
    assert validator("not-an-allowed-model") is False
    assert validator(123) is False

    values = runtime_settings.default_values()
    assert "mai-image-2-7" in values["image_enhancement_allowed_models"]


def test_mai_image_2_6_is_the_default_model_and_deployment(monkeypatch):
    for name in ("GEMINI_MODEL", "GEMINI_ALLOWED_MODELS", "AZURE_MAI_DEPLOYMENT_NAME"):
        monkeypatch.delenv(name, raising=False)

    defaults = Settings(_env_file=None)

    assert defaults.gemini_model == "mai-image-2-6-flash"
    assert "mai-image-2-6-flash" in defaults.gemini_allowed_model_list
    assert defaults.azure_mai_deployment_name == "mai-image-2-6-flash"


def test_default_runtime_values_follow_gemini_configuration(monkeypatch):
    monkeypatch.setattr(settings, "gemini_model", "gemini-3.1-flash-lite-image")
    monkeypatch.setattr(settings, "gemini_api_key", "")
    monkeypatch.setattr(settings, "gemini_worker_enabled", False)
    assert runtime_settings.default_values()["image_enhancement_enabled"] is False

    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    monkeypatch.setattr(settings, "gemini_worker_enabled", True)
    values = runtime_settings.default_values()
    assert values["image_enhancement_enabled"] is True
    assert values["image_enhancement_api_key_configured"] is True


def test_default_runtime_values_include_openai_models_when_key_is_configured(monkeypatch):
    monkeypatch.setattr(settings, "openai_api_key", "configured-openai-key")

    values = runtime_settings.default_values()
    providers = {provider["id"]: provider for provider in values["image_enhancement_providers"]}

    assert providers["openai"]["configured"] is True
    assert {model["id"] for model in providers["openai"]["models"]} == {
        "gpt-image-2.6-sunburst",
        "gpt-image-2.6-flare",
    }
    assert "gpt-image-2.6-sunburst" in values["image_enhancement_allowed_models"]
    assert platform_runtime_values.image_provider_configured("gpt-image-2.6-sunburst") is True
    assert (
        platform_runtime_values.image_provider_auth_configured(
            "gpt-image-2.6-sunburst", "configured-openai-key"
        )
        is True
    )


def test_mai_entra_authentication_does_not_require_an_api_key(monkeypatch):
    monkeypatch.setattr(settings, "azure_mai_use_entra_id", True)
    assert platform_runtime_values.image_provider_auth_configured("mai-image-2-5-flash", "") is True

    monkeypatch.setattr(settings, "azure_mai_use_entra_id", False)
    assert (
        platform_runtime_values.image_provider_auth_configured("mai-image-2-5-flash", "") is False
    )


@pytest.mark.asyncio
async def test_runtime_settings_merge_known_rows_and_decrypt_secret(monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", "")
    secret = encrypt_secret("stored-gemini-key")
    rows = [
        SystemSetting(key="enable_inventory", value_json=True),
        SystemSetting(key="image_enhancement_api_key", value_json=secret),
        SystemSetting(key="unknown_setting", value_json="ignored"),
    ]
    session = RuntimeSession(
        [
            FakeResult(rows=rows),
            FakeResult(rows=[rows[0]]),
            FakeResult(rows=[rows[1]]),
        ]
    )

    values = await runtime_settings.get_values(session)
    key = await runtime_settings.get_gemini_api_key(session)

    assert values["enable_inventory"] is True
    assert values["image_enhancement_api_key_configured"] is True
    assert "unknown_setting" not in values
    assert key == "stored-gemini-key"


@pytest.mark.asyncio
async def test_runtime_settings_fall_back_to_environment_and_expose_maintenance(monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", "environment-key")
    session = RuntimeSession([FakeResult(rows=[]), FakeResult(value=True)])

    assert await runtime_settings.get_gemini_api_key(session) == "environment-key"
    assert await runtime_settings.buyer_writes_blocked(session) is True


@pytest.mark.asyncio
async def test_active_mai_provider_uses_encrypted_runtime_secret_before_environment(monkeypatch):
    monkeypatch.setattr(settings, "azure_mai_api_key", "environment-mai-key")
    session = RuntimeSession([FakeResult(value=encrypt_secret("stored-mai-key"))])

    assert (
        await platform_runtime_values.get_image_provider_api_key(
            session,
            "mai-image-2-5-flash",
        )
        == "stored-mai-key"
    )


@pytest.mark.asyncio
async def test_active_mai_provider_falls_back_to_environment_secret(monkeypatch):
    monkeypatch.setattr(settings, "azure_mai_api_key", "environment-mai-key")
    session = RuntimeSession([FakeResult(value=None)])

    assert (
        await platform_runtime_values.get_image_provider_api_key(
            session,
            "mai-image-2-5-flash",
        )
        == "environment-mai-key"
    )


@pytest.mark.asyncio
async def test_active_openai_provider_ignores_untyped_runtime_secret(monkeypatch):
    monkeypatch.setattr(settings, "openai_api_key", "environment-openai-key")
    session = RuntimeSession([FakeResult(value=encrypt_secret("stored-openai-key"))])

    assert (
        await platform_runtime_values.get_image_provider_api_key(
            session,
            "gpt-image-2.6-sunburst",
        )
        == "environment-openai-key"
    )


@pytest.mark.asyncio
async def test_active_openai_provider_falls_back_to_environment_secret(monkeypatch):
    monkeypatch.setattr(settings, "openai_api_key", "environment-openai-key")
    session = RuntimeSession([FakeResult(value=None)])

    assert (
        await platform_runtime_values.get_image_provider_api_key(
            session,
            "gpt-image-2.6-flare",
        )
        == "environment-openai-key"
    )


@pytest.mark.asyncio
async def test_platform_runtime_values_report_encrypted_mai_secret_as_configured(monkeypatch):
    monkeypatch.setattr(settings, "azure_mai_api_key", "")
    monkeypatch.setattr(settings, "azure_mai_use_entra_id", False)
    monkeypatch.setattr(platform_runtime_values, "_settings_provider", None)
    session = RuntimeSession(
        [
            MappingResult(
                rows=[
                    {"key": "image_enhancement_model", "value": "mai-image-2-5-flash"},
                    {"key": "image_enhancement_api_key", "value": encrypt_secret("stored-mai-key")},
                ]
            )
        ]
    )

    values = await platform_runtime_values.get_runtime_values(session)

    assert values["image_enhancement_api_key_configured"] is True


@pytest.mark.asyncio
async def test_platform_runtime_values_report_encrypted_gemini_secret_as_configured(monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", "")
    monkeypatch.setattr(platform_runtime_values, "_settings_provider", None)
    session = RuntimeSession(
        [
            MappingResult(
                rows=[
                    {
                        "key": "image_enhancement_api_key",
                        "value": encrypt_secret("stored-gemini-key"),
                    },
                ]
            )
        ]
    )

    values = await platform_runtime_values.get_runtime_values(session)

    assert values["image_enhancement_api_key_configured"] is True


@pytest.mark.asyncio
async def test_platform_runtime_values_do_not_treat_untyped_secret_as_openai_configured(
    monkeypatch,
):
    monkeypatch.setattr(settings, "openai_api_key", "")
    monkeypatch.setattr(platform_runtime_values, "_settings_provider", None)
    session = RuntimeSession(
        [
            MappingResult(
                rows=[
                    {"key": "image_enhancement_model", "value": "gpt-image-2.6-sunburst"},
                    {
                        "key": "image_enhancement_api_key",
                        "value": encrypt_secret("stored-openai-key"),
                    },
                ]
            )
        ]
    )

    values = await platform_runtime_values.get_runtime_values(session)

    assert values["image_enhancement_api_key_configured"] is False


@pytest.mark.asyncio
async def test_active_gemini_provider_uses_the_shared_runtime_secret(monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", "environment-gemini-key")
    session = RuntimeSession([FakeResult(value=None)])

    assert (
        await platform_runtime_values.get_image_provider_api_key(
            session,
            settings.gemini_allowed_model_list[0],
        )
        == "environment-gemini-key"
    )


@pytest.mark.asyncio
async def test_runtime_status_marks_mai_configured_when_active_secret_is_stored(monkeypatch):
    monkeypatch.setattr(settings, "azure_mai_api_key", "")
    monkeypatch.setattr(settings, "azure_mai_use_entra_id", False)
    model = SystemSetting(key="image_enhancement_model", value_json="mai-image-2-5-flash")
    secret = SystemSetting(
        key="image_enhancement_api_key",
        value_json=encrypt_secret("stored-mai-key"),
    )
    session = RuntimeSession(
        [
            FakeResult(rows=[model, secret]),
            FakeResult(rows=[model]),
        ]
    )

    values = await runtime_settings.get_values(session)

    assert values["image_enhancement_model"] == "mai-image-2-5-flash"
    assert values["image_enhancement_api_key_configured"] is True


@pytest.mark.asyncio
async def test_administration_runtime_status_ignores_untyped_secret_for_openai(monkeypatch):
    monkeypatch.setattr(settings, "openai_api_key", "")
    model = SystemSetting(key="image_enhancement_model", value_json="gpt-image-2.6-sunburst")
    secret = SystemSetting(
        key="image_enhancement_api_key",
        value_json=encrypt_secret("stored-gemini-key"),
    )
    session = RuntimeSession(
        [
            FakeResult(rows=[model, secret]),
            FakeResult(rows=[]),
        ]
    )

    values = await runtime_settings.get_values(session)

    assert values["image_enhancement_api_key_configured"] is False


def test_runtime_secret_round_trip_and_safe_rejection():
    encrypted = encrypt_secret("sensitive-value")
    assert encrypted.startswith("v1:")
    assert decrypt_secret(encrypted) == "sensitive-value"
    assert decrypt_secret(None) is None
    assert decrypt_secret("plain-text") is None
    assert decrypt_secret("v1:not-valid-base64") is None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("account_status", "detail"),
    [
        ("pending", "ACCOUNT_PENDING_APPROVAL"),
        ("pending_approval", "ACCOUNT_PENDING_APPROVAL"),
        ("email_unverified", "ACCOUNT_PENDING_APPROVAL"),
        ("rejected", "ACCOUNT_REJECTED"),
        ("suspended", "ACCOUNT_SUSPENDED"),
        ("disabled", "ACCOUNT_DISABLED"),
        ("unexpected", "ACCOUNT_NOT_ACTIVE"),
    ],
)
async def test_active_user_gate_reports_stable_status_codes(account_status, detail):
    user = make_user()
    user.status = account_status
    with pytest.raises(HTTPException) as error:
        await require_active_user(user)
    assert error.value.detail == detail


@pytest.mark.asyncio
async def test_active_user_and_role_gates_cover_admin_and_super_admin_paths():
    buyer = make_user(role="buyer")
    admin = make_user(role="admin")
    super_admin = make_user(role="super_admin")
    assert await require_active_user(buyer) is buyer

    with pytest.raises(HTTPException, match="INSUFFICIENT_PERMISSION"):
        await require_role("admin")(buyer, {"mfa": True}, FakeSession([]))
    with pytest.raises(HTTPException, match="ADMIN_MFA_REQUIRED"):
        await require_role("admin")(admin, {"mfa": False}, FakeSession([]))
    admin_identity = {"mfa": True, "session_id": "admin-session"}
    live_session = FakeSession([FakeResult("admin-session")])
    assert await require_role("admin")(admin, admin_identity, live_session) is admin
    session_lookup = live_session.statements[0].compile().params
    assert "admin-session" in session_lookup.values()
    assert admin.auth_user_id in session_lookup.values()
    # Signing out or revoking the session ends API access before the JWT expires.
    with pytest.raises(HTTPException, match="STAFF_SESSION_REVOKED"):
        await require_role("admin")(admin, admin_identity, FakeSession([FakeResult(None)]))
    with pytest.raises(HTTPException, match="STAFF_SESSION_REQUIRED"):
        await require_role("admin")(admin, {"mfa": True}, FakeSession([]))
    now = int(datetime.now(timezone.utc).timestamp())
    assert (
        await require_role("admin")(
            super_admin,
            {
                "mfa": False,
                "session_id": "super-session",
                "super_admin_elevated": True,
                "super_admin_elevated_at": now,
                "super_admin_elevated_until": now + SUPER_ADMIN_ELEVATION_TTL_SECONDS,
            },
            FakeSession([FakeResult("super-session")]),
        )
        is super_admin
    )
    assert await require_role("buyer")(buyer, {}, FakeSession([])) is buyer


@pytest.mark.asyncio
async def test_buyer_portal_access_allows_only_buyers_and_elevated_super_admins():
    buyer = make_user(role="buyer")
    admin = make_user(role="admin")
    super_admin = make_user(role="super_admin")
    now = int(datetime.now(timezone.utc).timestamp())
    elevated = {
        "session_id": "super-session",
        "super_admin_elevated": True,
        "super_admin_elevated_at": now,
        "super_admin_elevated_until": now + SUPER_ADMIN_ELEVATION_TTL_SECONDS,
    }

    assert await require_buyer_portal_access(buyer, {}, FakeSession([])) is buyer
    live_session = FakeSession([FakeResult("super-session")])
    assert await require_buyer_portal_access(super_admin, elevated, live_session) is super_admin
    with pytest.raises(HTTPException, match="INSUFFICIENT_PERMISSION"):
        await require_buyer_portal_access(admin, {"mfa": True}, FakeSession([]))
    with pytest.raises(HTTPException, match="SUPER_ADMIN_ELEVATION_REQUIRED"):
        await require_buyer_portal_access(super_admin, {}, FakeSession([]))
    with pytest.raises(HTTPException, match="STAFF_SESSION_REVOKED"):
        await require_buyer_portal_access(super_admin, elevated, FakeSession([FakeResult(None)]))


@pytest.mark.asyncio
async def test_super_admin_gate_requires_role_flag_integer_expiry_and_freshness(monkeypatch):
    buyer = make_user(role="buyer")
    super_admin = make_user(role="super_admin")
    future = int(datetime.now(timezone.utc).timestamp()) + 300

    with pytest.raises(HTTPException, match="INSUFFICIENT_PERMISSION"):
        await require_super_admin(buyer, {}, FakeSession([]))
    for identity in ({}, {"super_admin_elevated": True, "super_admin_elevated_until": "later"}):
        with pytest.raises(HTTPException, match="SUPER_ADMIN_ELEVATION_REQUIRED"):
            await require_super_admin(super_admin, identity, FakeSession([]))
    with pytest.raises(HTTPException, match="SUPER_ADMIN_ELEVATION_EXPIRED"):
        await require_super_admin(
            super_admin,
            {
                "super_admin_elevated": True,
                "super_admin_elevated_at": future - 300,
                "super_admin_elevated_until": 1,
            },
            FakeSession([]),
        )
    valid = {
        "session_id": "super-session",
        "super_admin_elevated": True,
        "super_admin_elevated_at": future,
        "super_admin_elevated_until": future + SUPER_ADMIN_ELEVATION_TTL_SECONDS,
    }
    with pytest.raises(HTTPException, match="SUPER_ADMIN_ELEVATION_INVALID"):
        await require_super_admin(super_admin, valid, FakeSession([]))
    valid["super_admin_elevated_at"] = future - 300
    valid["super_admin_elevated_until"] = future - 300 + SUPER_ADMIN_ELEVATION_TTL_SECONDS
    live_session = FakeSession([FakeResult("super-session")])
    assert await require_super_admin(super_admin, valid, live_session) is super_admin
    session_lookup = live_session.statements[0].compile().params
    assert "super-session" in session_lookup.values()
    assert super_admin.auth_user_id in session_lookup.values()
    # Signing out deletes the session, so the still-unexpired JWT stops working.
    with pytest.raises(HTTPException, match="STAFF_SESSION_REVOKED"):
        await require_super_admin(super_admin, valid, FakeSession([FakeResult(None)]))
    with pytest.raises(HTTPException, match="STAFF_SESSION_REQUIRED"):
        await require_super_admin(
            super_admin,
            {key: value for key, value in valid.items() if key != "session_id"},
            FakeSession([]),
        )
    with pytest.raises(HTTPException, match="SUPER_ADMIN_ELEVATION_INVALID"):
        await require_super_admin(
            super_admin,
            {
                **valid,
                "super_admin_elevated_until": valid["super_admin_elevated_at"]
                + SUPER_ADMIN_ELEVATION_TTL_SECONDS
                + 31,
            },
            FakeSession([]),
        )


@pytest.mark.asyncio
async def test_super_admin_mutation_gate_requires_fresh_step_up_inside_seven_day_session():
    super_admin = make_user(role="super_admin")
    now = int(datetime.now(timezone.utc).timestamp())
    valid_identity = {
        "super_admin_elevated": True,
        "super_admin_elevated_at": now,
        "super_admin_elevated_until": now + SUPER_ADMIN_ELEVATION_TTL_SECONDS,
    }
    with pytest.raises(HTTPException, match="SUPER_ADMIN_STEP_UP_REQUIRED"):
        await require_recent_super_admin(
            super_admin,
            {
                **valid_identity,
                "super_admin_elevated_at": now - SUPER_ADMIN_STEP_UP_TTL_SECONDS - 1,
            },
        )
    assert (
        await require_recent_super_admin(
            super_admin,
            {
                **valid_identity,
                "super_admin_elevated_at": now - SUPER_ADMIN_STEP_UP_TTL_SECONDS + 1,
            },
        )
        is super_admin
    )
    with pytest.raises(HTTPException, match="SUPER_ADMIN_STEP_UP_REQUIRED"):
        await require_recent_super_admin(
            super_admin, {**valid_identity, "super_admin_elevated_at": "not-a-timestamp"}
        )
    with pytest.raises(HTTPException, match="SUPER_ADMIN_STEP_UP_REQUIRED"):
        await require_recent_super_admin(
            super_admin, {**valid_identity, "super_admin_elevated_at": now + 31}
        )


def test_product_image_properties_cover_legacy_original_and_approved_urls():
    product = Product(
        id=1, sku="SKU", name="Tea", category="Drinks", pack="", price=1, stock=7, reserved_stock=2
    )
    original = ProductImage(id=1, product_id=1, url="https://cdn.test/original.jpg", position=0)
    approved = ProductImage(id=2, product_id=1, url="https://cdn.test/second.jpg", position=1)
    approved.enhancement = ProductImageEnhancement(
        product_image_id=2,
        source_sha256="a" * 64,
        status="approved",
        optimized_url="https://cdn.test/approved.webp",
        model="test",
        prompt_version="test",
    )
    product.images = [original, approved]
    product.image_url = "https://cdn.test/legacy.jpg"

    assert product.available_stock == 5
    assert product.image_urls == [product.image_url, original.url, approved.url]
    assert product.preferred_image_urls == [original.url, approved.enhancement.optimized_url]

    product.images = []
    assert product.preferred_image_urls == [product.image_url]

    product.images = [original]
    product.image_url = original.url
    assert product.image_urls == [original.url]

    product.image_url = None
    assert product.image_urls == [original.url]


def test_catalog_v2_row_includes_sku_and_all_preferred_images():
    product = Product(
        id=1,
        sku="SKU-1",
        name="Tea",
        category="Drinks",
        pack="case",
        price=1,
        stock=7,
        reserved_stock=2,
    )
    original = ProductImage(id=1, product_id=1, url="https://cdn.test/original.jpg", position=0)
    enhanced = ProductImage(id=2, product_id=1, url="https://cdn.test/second.jpg", position=1)
    enhanced.enhancement = ProductImageEnhancement(
        product_image_id=2,
        source_sha256="a" * 64,
        status="approved",
        optimized_url="https://cdn.test/approved.webp",
        model="test",
        prompt_version="test",
    )
    product.images = [original, enhanced]

    row = catalog_product_row(product, include_inventory=True)

    assert row["sku"] == "SKU-1"
    assert row["image"] == original.url
    assert row["images"] == [original.url, enhanced.enhancement.optimized_url]

    product.images = []
    product.image_url = "https://cdn.test/legacy.jpg"
    legacy_row = catalog_product_row(product, include_inventory=False)
    assert legacy_row["image"] == product.image_url
    assert legacy_row["images"] == [product.image_url]


def test_catalog_search_expression_matches_the_gin_index_definition():
    condition = _build_search_condition("tea")
    sql = str(
        condition.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True})
    )

    # Raw SQL must match the GIN index expression exactly (migration 011)
    assert "to_tsvector('simple'" in sql
    assert "coalesce(name, '')" in sql
    assert "coalesce(sku, '')" in sql
    assert "coalesce(category, '')" in sql
    assert "coalesce(badge, '')" in sql
    assert "@@ plainto_tsquery('simple'" in sql


def test_operational_probes_use_readiness_and_observability_is_loopback_only():
    compose = (REPOSITORY_ROOT / "docker-compose.yml").read_text(encoding="utf-8")
    production = (REPOSITORY_ROOT / "docker-compose.prod.yml").read_text(encoding="utf-8")
    nginx_api = (REPOSITORY_ROOT / "nginx/snippets/api.conf").read_text(encoding="utf-8")
    package = (REPOSITORY_ROOT / "package.json").read_text(encoding="utf-8")
    vector = (REPOSITORY_ROOT / "observability/vector/vector.toml").read_text(encoding="utf-8")
    loki = (REPOSITORY_ROOT / "observability/loki/loki-config.yaml").read_text(encoding="utf-8")
    dashboard = (
        REPOSITORY_ROOT / "observability/grafana/dashboards/system-overview.json"
    ).read_text(encoding="utf-8")
    postgres_datasource = (
        REPOSITORY_ROOT / "observability/grafana/provisioning/datasources/postgres.yml"
    ).read_text(encoding="utf-8")

    assert "http://localhost:8000/api/v1/health/ready" in compose
    assert '"127.0.0.1:3100:3100"' in compose
    assert '"127.0.0.1:3001:3000"' in compose
    assert "health-monitor:" in compose
    assert re.search(r"image: python:3\.15\.2-alpine@sha256:[0-9a-f]{64}", compose)
    assert "GRAFANA_ADMIN_PASSWORD:?GRAFANA_ADMIN_PASSWORD is required" in production
    assert "--profile observability up -d" in package
    assert '"alphatrade-db"' in vector
    assert '"ckc-worker-1"' in vector
    assert '"alphatrade-health-monitor"' in vector
    assert 'level = "{{ level }}"' in vector
    assert '"alphatrade-loki", "alphatrade-vector"' in vector
    assert "retention_period: ${LOKI_RETENTION_PERIOD}" in loki
    for panel_title in (
        "Order Submission Rate",
        "Authentication Failures",
        "Loki and Vector Ingestion Errors",
        "PostgreSQL Top Queries",
        "Worker Supervision Failures",
        "Health Monitor Failures",
    ):
        assert panel_title in dashboard
    assert "pg_stat_statements" in dashboard
    assert "$__env{GF_DATASOURCE_POSTGRES_PASSWORD}" in postgres_datasource
    for memory_limit in ("memory: 512M", "memory: 256M"):
        assert memory_limit in production
    assert "proxy_pass http://fastapi/api/health/ready;" in nginx_api


def test_auth_readiness_is_bootstrapped_and_used_by_compose_and_backend():
    compose = (REPOSITORY_ROOT / "docker-compose.yml").read_text(encoding="utf-8")
    test_compose = (REPOSITORY_ROOT / "docker-compose.test.yml").read_text(encoding="utf-8")
    auth_migration = (
        REPOSITORY_ROOT / "auth-service" / "src" / "migrate-super-admin.ts"
    ).read_text(encoding="utf-8")
    auth_app = (REPOSITORY_ROOT / "auth-service" / "src" / "app.ts").read_text(encoding="utf-8")
    backend_health = (
        REPOSITORY_ROOT / "backend" / "app" / "platform" / "http" / "health.py"
    ).read_text(encoding="utf-8")

    assert "http://localhost:3000/health/ready" in compose
    assert "http://localhost:3000/health/ready" in test_compose
    assert "assertAuthJwtCapability(auth)" in auth_migration
    assert 'app.get("/health/live"' in auth_app
    assert 'app.get("/health/ready"' in auth_app
    assert "FROM auth_sessions AS s JOIN auth_users AS u" in auth_app
    assert "FROM auth_jwks" in auth_app
    assert 'f"{settings.auth_service_url}/health/ready"' in backend_health


def test_isolated_e2e_stack_uses_disposable_providers_and_no_production_secrets():
    test_compose = (REPOSITORY_ROOT / "docker-compose.test.yml").read_text(encoding="utf-8")
    e2e_script = (REPOSITORY_ROOT / "scripts" / "run-e2e-tests.sh").read_text(encoding="utf-8")

    assert "name: alphatrade-test" in test_compose
    assert "test-db:" in test_compose
    assert "test-mailpit:" in test_compose
    assert "test-rustfs:" in test_compose
    assert "test-resend-failure:" in test_compose
    assert "tmpfs:" in test_compose
    assert "local-test-rustfs-secret" in test_compose
    assert "RESEND_API_BASE_URL: http://test-resend-failure:8080" in test_compose
    assert "RUSTFS_PUBLIC_URL:" in test_compose
    assert "TEST_RUSTFS_PUBLIC_URL" in test_compose
    assert "${RESEND_API_KEY}" not in test_compose
    assert "${RUSTFS_SECRET_KEY}" not in test_compose
    assert "test-rustfs-init" in e2e_script
    assert "down --volumes --remove-orphans" in e2e_script


def _nginx_blocks(source: str, opener: str) -> list[str]:
    """Return each brace-balanced block whose header line starts with opener."""
    blocks = []
    for match in re.finditer(rf"^[ \t]*{opener}\b[^{{;]*\{{", source, re.MULTILINE):
        depth, index = 1, match.end()
        while depth:
            depth += {"{": 1, "}": -1}.get(source[index], 0)
            index += 1
        blocks.append(source[match.start() : index])
    return blocks


def _nginx_map(source: str, variable: str) -> dict[str, str]:
    body = re.search(rf"map \$host \${variable} \{{([^}}]*)\}}", source)
    assert body, f"missing per-host map for ${variable}"
    return dict(re.findall(r'^\s*(\S+)\s+"([^"]*)";', body.group(1), re.MULTILINE))


def test_nginx_sends_security_headers_on_every_response_and_locks_down_the_cdn():
    nginx_directory = REPOSITORY_ROOT / "nginx"
    nginx = (nginx_directory / "nginx.conf").read_text(encoding="utf-8")
    snippets = {
        path.name: path.read_text(encoding="utf-8")
        for path in sorted((nginx_directory / "snippets").glob("*.conf"))
    }
    include = "include /etc/nginx/snippets/security-headers.conf;"

    # Nginx drops server-level add_header in any location that sets its own,
    # which used to strip every security header from each SPA index.html.
    for source in (nginx, *snippets.values()):
        for location in _nginx_blocks(source, "location"):
            if "add_header" in location:
                assert include in location, location.splitlines()[0]

    headers = snippets["security-headers.conf"]
    assert "add_header Content-Security-Policy $content_security_policy always;" in headers
    assert "add_header Permissions-Policy $permissions_policy always;" in headers
    assert 'add_header Strict-Transport-Security "max-age=31536000" always;' in headers
    assert "includeSubDomains" not in headers and "preload" not in headers

    policies = _nginx_map(nginx, "content_security_policy")
    portal = dict(directive.strip().split(" ", 1) for directive in policies["default"].split(";"))
    assert portal["script-src"] == "'self'"
    assert "'unsafe-eval'" not in policies["default"]
    assert portal["base-uri"] == "'self'"
    assert portal["frame-ancestors"] == "'self'"
    assert portal["form-action"] == "'self'"
    assert "object-src" in portal
    assert "https://cdn.__BASE_DOMAIN__" in portal["img-src"]
    assert policies["api.__BASE_DOMAIN__"].startswith("default-src 'none';")
    assert "sandbox" in policies["cdn.__BASE_DOMAIN__"]
    assert "script" not in policies["cdn.__BASE_DOMAIN__"]

    permissions = _nginx_map(nginx, "permissions_policy")
    assert "camera=(self)" in permissions["admin.__BASE_DOMAIN__"]
    assert "camera=()" in permissions["default"]

    cdn_servers = [
        server
        for server in _nginx_blocks(nginx, "server")
        if "server_name cdn.__BASE_DOMAIN__;" in server
    ]
    assert len(cdn_servers) == 2
    for server in cdn_servers:
        locations = _nginx_blocks(server, "location")
        bucket_root = [
            location for location in locations if location.startswith("    location = / ")
        ]
        assert len(bucket_root) == 1 and "return 404;" in bucket_root[0]
        for location in locations:
            if "proxy_pass http://rustfs;" in location:
                assert "limit_except GET {" in location
                assert "rewrite ^ /products$uri? break;" in location
    assert "/products$uri break" not in nginx


def test_nginx_applies_separate_auth_order_and_privileged_mutation_limits():
    nginx = (REPOSITORY_ROOT / "nginx" / "nginx.conf").read_text(encoding="utf-8")
    development_nginx = (REPOSITORY_ROOT / "nginx" / "nginx.dev.conf").read_text(encoding="utf-8")
    api_locations = (REPOSITORY_ROOT / "nginx" / "snippets" / "api.conf").read_text(
        encoding="utf-8"
    )

    for configuration in (nginx, development_nginx):
        assert "zone=auth_limit" in configuration
        assert "zone=order_submit" in configuration
        assert "zone=super_admin_mutation" in configuration
        assert "$mutation_limit_key" in configuration
        mutation_map = re.search(
            r"map \$request_method \$mutation_limit_key \{([\s\S]*?)\}", configuration
        )
        assert mutation_map
        assert 'default "";' in mutation_map.group(1)
        for method in ("POST", "PUT", "PATCH", "DELETE"):
            assert f"{method} $binary_remote_addr;" in mutation_map.group(1)
    assert "limit_req zone=auth_limit" in api_locations
    assert "limit_req zone=order_submit" in api_locations
    assert "limit_req zone=super_admin_mutation" in api_locations
    assert "location ^~ /api/auth/" in api_locations
    assert "location = /api/v1/webhooks/usesend" in api_locations
    assert "location = /api/webhooks/usesend" in api_locations
    assert api_locations.count("proxy_request_buffering off;") >= 2
    assert api_locations.count("client_max_body_size 300k;") >= 2

    route_rules = (
        (
            r"^/api/(?:v1/)?orders$",
            ("/api/orders", "/api/v1/orders"),
            ("/api/v1/orders/AT-123/invoice", "/api/v1/orders-extra"),
            "order_submit",
            "burst=10 nodelay",
        ),
        (
            r"^/api/(?:v1/)?super-admin/",
            ("/api/super-admin/settings", "/api/v1/super-admin/settings"),
            ("/api/v1/super-administer/settings",),
            "super_admin_mutation",
            "burst=20 nodelay",
        ),
        (
            r"^/api/(?:v1/)?admin/upload/",
            ("/api/admin/upload/products", "/api/v1/admin/upload/products"),
            ("/api/v1/admin/uploads/products",),
            "admin_upload",
            "burst=20 nodelay",
        ),
    )

    for configuration, expected_upstream in (
        (api_locations, "http://fastapi"),
        (development_nginx, "http://fastapi_dev"),
    ):
        for selector, matched_paths, unmatched_paths, zone, burst in route_rules:
            location = re.search(
                rf"location ~ {re.escape(selector)}\s*\{{([\s\S]*?)\n\s*\}}",
                configuration,
            )
            assert location, selector
            block = location.group(1)
            assert "limit_req zone=api_limit burst=50 nodelay;" in block
            assert f"limit_req zone={zone} {burst};" in block
            assert f"proxy_pass {expected_upstream};" in block
            for path in matched_paths:
                assert re.match(selector, path), (selector, path)
            for path in unmatched_paths:
                assert not re.match(selector, path), (selector, path)

    for configuration in (api_locations, development_nginx):
        canonical = re.search(
            r"location = /api/v1/webhooks/usesend \{([\s\S]*?)\n\s*\}",
            configuration,
        )
        compatibility = re.search(
            r"location = /api/webhooks/usesend \{([\s\S]*?)\n\s*\}",
            configuration,
        )
        assert canonical and compatibility
        assert canonical.group(1).strip() == compatibility.group(1).strip()


def test_production_rate_limits_and_audit_ips_use_the_cloudflare_visitor_address():
    nginx = (REPOSITORY_ROOT / "nginx" / "nginx.conf").read_text(encoding="utf-8")
    production = (REPOSITORY_ROOT / "docker-compose.prod.yml").read_text(encoding="utf-8")
    api = (REPOSITORY_ROOT / "nginx" / "snippets" / "api.conf").read_text(encoding="utf-8")
    ingress = (REPOSITORY_ROOT / "nginx" / "19-trusted-ingress.sh").read_text(encoding="utf-8")
    assert "include /etc/nginx/trusted-ingress.conf;" in nginx
    assert "real_ip_header CF-Connecting-IP;" in nginx
    assert '"proxy_addr":"$realip_remote_addr",' in nginx
    assert "ip -4 route show default" in ingress
    assert "set_real_ip_from %s;" in ingress
    assert "FORWARDED_ALLOW_IPS: 172.31.254.2" in production
    assert "AUTH_TRUSTED_PROXIES: 172.31.254.2/32" in production
    assert "$proxy_add_x_forwarded_for" not in api
    assert "proxy_set_header X-Forwarded-For $remote_addr;" in api
    assert "server app-ingress:8000;" in nginx
    assert "server auth-ingress:3000;" in nginx


def test_signed_invoice_tokens_are_redacted_before_logs_leave_the_host():
    nginx = (REPOSITORY_ROOT / "nginx" / "nginx.conf").read_text(encoding="utf-8")
    vector = (REPOSITORY_ROOT / "observability/vector/vector.toml").read_text(encoding="utf-8")
    log_format = nginx[nginx.index("log_format api_json") : nginx.index("}';")]

    # The access log records the route and referrer without the bearer token.
    assert '"path":"$log_path",' in log_format
    assert '"referer":"$log_referer",' in log_format
    assert "$uri" not in log_format
    assert "$http_referer" not in log_format
    assert "map $uri $log_path {" in nginx
    assert "map $log_referer_without_path_token $log_referer {" in nginx

    # Nginx error-log request lines cannot be reformatted, so Vector redacts
    # every container line before decoding it.
    decode = vector[vector.index("[transforms.decode_json]") : vector.index("[transforms.enrich]")]
    redaction = decode.index('"/invoices/[redacted]"')
    assert redaction < decode.index("parse_json(raw_message)")
    assert '"?token=[redacted]"' in decode
    assert '"&token=[redacted]"' in decode


def test_subscription_proof_is_excluded_from_proxy_referrers_and_shipped_error_lines():
    nginx = (REPOSITORY_ROOT / "nginx" / "nginx.conf").read_text(encoding="utf-8")
    vector = (REPOSITORY_ROOT / "observability" / "vector" / "vector.toml").read_text(
        encoding="utf-8"
    )
    assert r'"~*[?&]hub\.(verify_token|challenge)=" "[redacted]";' in nginx
    before_decode = vector.partition("parse_json(raw_message)")[0]
    assert '"hub.verify_token=[redacted]"' in before_decode
    assert '"hub.challenge=[redacted]"' in before_decode


def test_production_postgres_18_profile_enables_safe_vps_optimizations():
    production = (REPOSITORY_ROOT / "docker-compose.prod.yml").read_text(encoding="utf-8")

    for setting in (
        "shared_buffers=512MB",
        "effective_cache_size=1536MB",
        "io_method=worker",
        "io_workers=4",
        "wal_compression=on",
        "random_page_cost=1.1",
        "track_io_timing=on",
        "track_wal_io_timing=on",
        "shared_preload_libraries=pg_stat_statements",
    ):
        assert setting in production
    assert "memory: 2G" in production
    assert "shm_size: 256m" in production
    assert "DATABASE_POOL_SIZE: 5" in production
    assert "DATABASE_MAX_OVERFLOW: 3" in production
    assert "WORKER_GROUP: notification" in production
    assert "DATABASE_APPLICATION_NAME: alphatrade-api" in production
    assert "DATABASE_APPLICATION_NAME: alphatrade-worker-notification" in production
    assert "worker-media:" in production
    assert "worker-maintenance:" in production
    assert "DATABASE_APPLICATION_NAME: alphatrade-worker-media" in production
    assert "DATABASE_APPLICATION_NAME: alphatrade-worker-maintenance" in production
    assert "DATABASE_POOL_SIZE: 2" in production
    assert "DATABASE_MAX_OVERFLOW: 1" in production


def test_production_release_is_staged_health_gated_and_rollback_capable():
    deployment = (REPOSITORY_ROOT / "infra" / "github-runners" / "deploy-commit").read_text(
        encoding="utf-8"
    )
    production = (REPOSITORY_ROOT / "docker-compose.prod.yml").read_text(encoding="utf-8")
    app_service = re.search(r"(?ms)^  app:\n(.*?)(?=^  [a-zA-Z0-9_-]+:\n|\Z)", production)

    assert app_service
    assert "DEPLOYMENT_GENERATION: ${DEPLOYMENT_GENERATION:-unknown}" in app_service.group(1)
    staging_position = deployment.index("stage_dir=")
    build_position = deployment.index(
        "# Build the exact release before mutating the live source tree."
    )
    activation_position = deployment.rindex("rsync -a --delete")
    assert staging_position < build_position < activation_position
    assert "restore_previous_release" in deployment
    assert "trap finish EXIT" in deployment
    assert "AUTOMATIC ROLLBACK FAILED" in deployment
    assert "wait_for_release_health" in deployment
    assert "service_is_stable worker" in deployment
    assert "service_is_stable worker-media" in deployment
    assert "service_is_stable worker-maintenance" in deployment
    assert "RestartCount" in deployment
    assert "worker_heartbeats" in deployment
    assert "heartbeat_at >= to_timestamp" in deployment
    assert deployment.count("wait_for_release_health") >= 3
    assert '"$stage_dir/.release.env"' in deployment
    assert '"$app_dir/.release.env"' in deployment
    assert ".env" in deployment
    assert "backups/" in deployment
    assert "nginx/letsencrypt/" in deployment
    assert "l4l" not in deployment
    assert production.count("stop_grace_period: 30s") >= 4


def test_release_runs_scoped_storage_cleanup_only_after_health_gates():
    deployment = (REPOSITORY_ROOT / "infra" / "github-runners" / "deploy-commit").read_text(
        encoding="utf-8"
    )
    cleanup = (REPOSITORY_ROOT / "scripts" / "cleanup-post-deploy-storage.sh").read_text(
        encoding="utf-8"
    )

    health_gate = deployment.rindex('wait_for_release_health "$release_sha"')
    rollback_disabled = deployment.index("deployment_mutated=false", health_gate)
    cleanup_call = deployment.index("cleanup-post-deploy-storage.sh", rollback_disabled)
    assert health_gate < rollback_disabled < cleanup_call
    assert "the healthy release remains active" in deployment
    assert 'app_dir" != "/opt/ckc"' in cleanup
    assert 'compose_project" != "ckc"' in cleanup
    assert "DEPLOY_BACKUP_RETAIN_COUNT=1 CI_STORAGE_PRUNE_ALL=false" in cleanup
    assert "migrate|auth-migrate|rustfs-init|seed|seed-auth|loki-init" in cleanup
    assert "label=com.docker.compose.project=$compose_project" in cleanup
    assert "docker system prune" not in cleanup
    assert "l4l" not in cleanup


def test_ci_cleanup_preserves_reusable_cache_and_scopes_maintenance():
    per_job = (REPOSITORY_ROOT / "scripts" / "cleanup-ci-run.sh").read_text(encoding="utf-8")
    scheduled = (REPOSITORY_ROOT / "scripts" / "cleanup-ci-storage.sh").read_text(encoding="utf-8")
    backup_pruner = (REPOSITORY_ROOT / "scripts" / "prune-deploy-backups.sh").read_text(
        encoding="utf-8"
    )

    assert 'elif [[ -n "$active_ids" ]]' in per_job
    assert 'skip_reason="active CI workload; scheduled cleanup deferred"' in per_job
    assert 'cache_cleanup="deferred"' in per_job
    assert "docker image prune" not in per_job
    assert "docker builder prune" not in per_job
    assert "CI_STORAGE_PRUNE_ALL" in scheduled
    assert 'retain_count="${DEPLOY_BACKUP_RETAIN_COUNT:-1}"' in scheduled
    assert 'retain_count="${2:-1}"' in backup_pruner
    assert 'if [[ "$non_lock" == true || "$fresh_lock" == true ]]' in scheduled
    assert "docker system prune" not in per_job
    assert "docker system prune" not in scheduled


def test_deploy_backup_pruner_defaults_to_one_source_rollback_snapshot():
    script = REPOSITORY_ROOT / "scripts" / "prune-deploy-backups.sh"
    with tempfile.TemporaryDirectory(
        dir="/tmp", prefix="alphatrade-deploy-backups-test-"
    ) as backup_dir:
        older = Path(backup_dir) / f"pre-{'a' * 40}.tar.gz"
        newest = Path(backup_dir) / f"pre-{'b' * 40}.tar.gz"
        unrelated = Path(backup_dir) / "operator-note.txt"
        older.write_bytes(b"older source snapshot")
        newest.write_bytes(b"newest source snapshot")
        unrelated.write_text("keep", encoding="utf-8")
        os.utime(older, (1_700_000_000, 1_700_000_000))
        os.utime(newest, (1_700_000_100, 1_700_000_100))

        result = subprocess.run(
            ["bash", str(script), backup_dir],
            check=True,
            capture_output=True,
            text=True,
            timeout=5,
        )

        assert result.stdout.strip() == '{"status":"success","preserved":1,"removed":1}'
        assert newest.exists()
        assert not older.exists()
        assert unrelated.read_text(encoding="utf-8") == "keep"


def test_release_workflows_keep_all_blocking_gates_and_quarantine_separate():
    fast_ci = (REPOSITORY_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    release_gate = (REPOSITORY_ROOT / ".github" / "workflows" / "release-gate.yml").read_text(
        encoding="utf-8"
    )
    quarantine = (REPOSITORY_ROOT / ".github" / "workflows" / "quarantine.yml").read_text(
        encoding="utf-8"
    )

    assert "pull_request_target:" in fast_ci
    assert "pull_request:" not in fast_ci
    assert "  push:" not in fast_ci.split("jobs:", 1)[0]
    assert "pull_request:" not in release_gate
    for job in ("quality:", "coverage:", "blocking-e2e:", "blocking-e2e-responsive:"):
        assert job in release_gate
    assert "\n  integration:\n" not in release_gate
    assert release_gate.count("continue-on-error: true") == 4
    for test_command in (
        "bun run test:coverage",
        "bun run test:e2e:blocking",
    ):
        command_start = release_gate.index(f"run: {test_command}")
        next_step = release_gate.find("\n      - name:", command_start)
        step_block = release_gate[command_start:]
        if next_step >= 0:
            step_block = release_gate[command_start:next_step]
        assert "continue-on-error" not in step_block
    assert release_gate.count("COMPOSE_PROJECT_NAME: alphatrade-ci-") == 3
    assert 'TEST_INTEGRATION_COVERAGE: "true"' in release_gate
    assert release_gate.count("    runs-on: ubuntu-24.04") == 4
    responsive_job = release_gate.split("  blocking-e2e-responsive:\n", 1)[1]
    assert 'E2E_RESPONSIVE_ONLY: "true"' in responsive_job
    assert 'E2E_MOBILE: "true"' in responsive_job
    assert 'E2E_RUN_PWA: "false"' in responsive_job
    assert "Run blocking responsive browser gate" in responsive_job
    assert "--label com.alphatrade.ci.lock=true" not in release_gate
    assert 'scripts/cleanup-ci-run.sh "$COMPOSE_PROJECT_NAME"' in release_gate
    assert "Remove coverage database" in release_gate
    coverage_runner = (
        REPOSITORY_ROOT / "scripts" / "run-backend-integration-coverage.sh"
    ).read_text(encoding="utf-8")
    assert "test-db" in coverage_runner and "test-migrate" in coverage_runner
    assert "test-auth-migrate" in coverage_runner and "test-integration" in coverage_runner
    assert 'docker cp "$container_name:/tmp/backend-integration-coverage.xml"' in coverage_runner
    assert 'docker cp "$container_name:/tmp/backend-integration-junit.xml"' in coverage_runner
    assert "run: bun run test:coverage" in release_gate
    coverage_job = release_gate.split("  coverage:\n", 1)[1].split("\n  blocking-e2e:", 1)[0]
    assert (
        coverage_job.index("bun run test:coverage")
        < coverage_job.index("scripts/verify-integration-evidence.py")
        < coverage_job.index("actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f")
    )
    assert "actions/download-artifact" not in release_gate
    assert (
        "release-integration-evidence-${{ github.run_id }}-${{ github.run_attempt }}-${{ github.sha }}"
        in release_gate
    )
    assert "run: bun run test:integration" not in release_gate
    assert "run: bun run test:e2e:blocking" in release_gate
    assert "workflow_dispatch:" in quarantine
    assert "schedule:" in quarantine
    assert "continue-on-error: true" in quarantine


def test_every_workflow_job_using_bun_sets_up_the_repository_runtime_first():
    runtime_action = "uses: ./.github/actions/setup-repository-runtime"
    for workflow_path in sorted((REPOSITORY_ROOT / ".github" / "workflows").glob("*.yml")):
        workflow = workflow_path.read_text(encoding="utf-8")
        job_starts = list(re.finditer(r"(?m)^  [a-zA-Z0-9_-]+:\n", workflow))
        for index, job_start in enumerate(job_starts):
            job_end = (
                job_starts[index + 1].start() if index + 1 < len(job_starts) else len(workflow)
            )
            job = workflow[job_start.start() : job_end]
            bun = re.search(r"\bbun\b", job)
            if bun:
                assert runtime_action in job[: bun.start()], workflow_path

    action = (
        REPOSITORY_ROOT / ".github" / "actions" / "setup-repository-runtime" / "action.yml"
    ).read_text(encoding="utf-8")
    assert "node-version-file: .nvmrc" in action
    assert 'require("./package.json").packageManager' in action
    assert "bun@*)" in action
    assert 'test "$actual_bun" = "$expected_bun"' in action
    assert "1.4.5" not in action


def test_container_runtimes_pin_the_repository_bun_toolchain():
    e2e_image = (REPOSITORY_ROOT / "e2e" / "Dockerfile").read_text(encoding="utf-8")
    runner_image = (REPOSITORY_ROOT / "infra" / "github-runners" / "Dockerfile.runner").read_text(
        encoding="utf-8"
    )

    assert "corepack install --global" not in e2e_image
    assert "FROM oven/bun:1.4.5-slim@sha256:" in e2e_image
    assert "RUN bun install --frozen-lockfile --ignore-scripts" in e2e_image
    assert 'CMD ["bunx", "playwright", "test"]' in e2e_image
    assert e2e_image.index("COPY package.json") < e2e_image.index("RUN bun install")
    assert "PNPM_VERSION" not in runner_image
    assert "corepack install --global" not in runner_image
    assert "ARG BUN_VERSION=1.4.5" in runner_image

    test_compose = (REPOSITORY_ROOT / "docker-compose.test.yml").read_text(encoding="utf-8")
    e2e_service = test_compose.split("  test-e2e:", 1)[1]
    assert e2e_service.count("bunx playwright test") == 2


def test_ci_runner_persists_only_dedicated_dependency_download_caches():
    runner_compose = (
        REPOSITORY_ROOT / "infra" / "github-runners" / "docker-compose.runners.yml"
    ).read_text(encoding="utf-8")
    fast_ci = (REPOSITORY_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    release_gate = (REPOSITORY_ROOT / ".github" / "workflows" / "release-gate.yml").read_text(
        encoding="utf-8"
    )

    assert "ci-runner-bun-cache:/home/runner/.bun/install/cache" in runner_compose
    assert "ci-runner-pip-cache:/home/runner/.cache/pip" in runner_compose
    assert "ci-runner-work" not in runner_compose
    assert "node_modules" not in runner_compose
    assert "ci-runner-bun-cache:" in runner_compose
    assert "ci-runner-pip-cache:" in runner_compose
    install_command = (
        "bun install --frozen-lockfile --prefer-offline --cache-dir /home/runner/.bun/install/cache"
    )
    assert install_command in fast_ci
    assert release_gate.count(install_command) == 2
    assert "PIP_CACHE_DIR: /home/runner/.cache/pip" in fast_ci
    assert "PIP_CACHE_DIR: /home/runner/.cache/pip" in release_gate


def test_ci_cleanup_parallel_projects_cannot_remove_each_others_images(tmp_path):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    fake_docker = fake_bin / "docker"
    fake_docker.write_text(
        """#!/usr/bin/env python3
import os
import sys

log_path = os.environ[\"FAKE_DOCKER_LOG\"]
args = sys.argv[1:]
with open(log_path, \"a\", encoding=\"utf-8\") as log:
    log.write(\" \".join(args) + \"\\n\")

if args[:3] == [\"image\", \"ls\", \"--filter\"] and \"--quiet\" in args:
    project = next(value.rsplit(\"=\", 1)[1] for value in args if value.startswith(\"label=com.docker.compose.project=\"))
    print(project + \"-image\")
elif args[:3] == [\"image\", \"ls\", \"--format\"]:
    print(\"alphatrade-ci-a-test alphatrade-ci-a-image\")
    print(\"alphatrade-ci-b-test alphatrade-ci-b-image\")
elif args[:2] == [\"ps\", \"--quiet\"]:
    print(\"active-container\")
""",
        encoding="utf-8",
    )
    fake_docker.chmod(0o755)
    cleanup = REPOSITORY_ROOT / "scripts" / "cleanup-ci-run.sh"
    log_path = tmp_path / "docker.log"
    environment = {
        **os.environ,
        "PATH": f"{fake_bin}:{os.environ['PATH']}",
        "FAKE_DOCKER_LOG": str(log_path),
    }

    def run_cleanup(project: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [str(cleanup), project],
            cwd=tmp_path,
            env=environment,
            capture_output=True,
            text=True,
            check=False,
        )

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(run_cleanup, ("alphatrade-ci-a", "alphatrade-ci-b")))

    assert all(result.returncode == 0 for result in results), [result.stderr for result in results]
    log = log_path.read_text(encoding="utf-8")
    removals = [line for line in log.splitlines() if line.startswith("image rm --force")]
    assert removals.count("image rm --force alphatrade-ci-a-image") == 2
    assert removals.count("image rm --force alphatrade-ci-b-image") == 2
    assert len(removals) == 4


def test_auth_database_pool_and_queries_have_explicit_bounds():
    source = (REPOSITORY_ROOT / "auth-service" / "src" / "auth.ts").read_text(encoding="utf-8")
    for option in (
        "databasePoolMax",
        "connectionTimeoutMillis",
        "idleTimeoutMillis",
        "query_timeout",
        "statement_timeout",
    ):
        assert option in source


def test_alembic_revision_ids_fit_the_version_table():
    migration_directory = REPOSITORY_ROOT / "backend" / "app" / "migrations" / "versions"

    for migration_path in migration_directory.glob("*.py"):
        module = ast.parse(migration_path.read_text(encoding="utf-8"))
        revision_values: list[str] = []
        for node in module.body:
            is_revision_assignment = isinstance(node, ast.Assign) and any(
                isinstance(target, ast.Name) and target.id == "revision" for target in node.targets
            )
            is_annotated_revision = (
                isinstance(node, ast.AnnAssign)
                and isinstance(node.target, ast.Name)
                and node.target.id == "revision"
            )
            if (
                (is_revision_assignment or is_annotated_revision)
                and isinstance(node.value, ast.Constant)
                and isinstance(node.value.value, str)
            ):
                revision_values.append(node.value.value)
        assert revision_values, f"Missing revision ID in {migration_path.name}"
        assert len(revision_values[0]) <= 32, (
            f"Alembic revision ID exceeds VARCHAR(32) in {migration_path.name}"
        )


def test_image_url_normalization_deduplicates_and_rejects_oversized_gallery():
    from fastapi import HTTPException

    assert normalized_image_urls(["", " first ", "first", "second"], " legacy ") == [
        "legacy",
        "first",
        "second",
    ]
    with pytest.raises(HTTPException, match="TOO_MANY_PRODUCT_IMAGES"):
        normalized_image_urls([f"image-{index}" for index in range(13)])
