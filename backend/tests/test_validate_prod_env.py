from pathlib import Path

import pytest
from app.platform.settings.config import Settings
from pydantic import ValidationError
from scripts.validate_prod_env import is_placeholder, validate_production_env


def test_is_placeholder():
    assert is_placeholder("") is True
    assert is_placeholder("change-me-to-a-password") is True
    assert is_placeholder("example.com") is True
    assert is_placeholder("your-domain.com") is True
    assert is_placeholder("valid-secret-1234567890") is False


def test_facebook_settings_resolve_redirect_and_credentials():
    settings = Settings.model_validate({"base_domain": "alphatradecentre.com"})
    assert settings.meta_facebook_redirect_uri == (
        "https://api.alphatradecentre.com/api/v1/admin/facebook/callback"
    )
    assert settings.meta_facebook_credentials is None

    configured = Settings.model_validate(
        {
            "facebook_app_id": "app-id",
            "facebook_app_secret": "app-secret",
            "facebook_oauth_redirect_uri": (
                "https://api.example.test/api/v1/admin/facebook/callback/"
            ),
            "runtime_settings_encryption_key": "encryption-key",
        }
    )
    assert configured.meta_facebook_redirect_uri == (
        "https://api.example.test/api/v1/admin/facebook/callback"
    )
    assert configured.meta_facebook_credentials == ("app-id", "app-secret")


@pytest.mark.parametrize(
    ("values", "message"),
    [
        ({"facebook_app_id": "app-id"}, "must be configured together"),
        (
            {"facebook_app_id": "app-id", "facebook_app_secret": "app-secret"},
            "RUNTIME_SETTINGS_ENCRYPTION_KEY is required",
        ),
        ({"facebook_graph_api_version": "26.0"}, "must use the vNN.N format"),
        (
            {"facebook_oauth_redirect_uri": "http://example.test/api/v1/admin/facebook/callback"},
            "must be an HTTPS Meta callback URL",
        ),
    ],
)
def test_facebook_settings_fail_closed_on_incomplete_configuration(values, message):
    with pytest.raises(ValidationError, match=message):
        Settings.model_validate(values)


def test_validate_production_env_catches_invalid_sms(tmp_path: Path):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "ENVIRONMENT=production\n"
        "BASE_DOMAIN=alphatradecentre.com\n"
        "DB_PASSWORD=real-secure-password\n"
        "BETTER_AUTH_SECRET=real-secure-better-auth-secret-1234567890\n"
        "INTERNAL_MAIL_TOKEN=real-internal-mail-token\n"
        "INTERNAL_AUTH_ADMIN_TOKEN=real-internal-auth-admin-token\n"
        "INVOICE_SIGNING_SECRET=real-invoice-signing-secret-1234567890\n"
        "AUTH_JWT_ISSUER=https://api.alphatradecentre.com\n"
        "AUTH_TRUSTED_ORIGINS=https://alphatradecentre.com\n"
        "MAIL_PROVIDER=resend\n"
        "RESEND_API_KEY=re_123456789\n"
        "SMS_PROVIDER=textlk\n"
        "TEXTLK_API_TOKEN=6597|token\n"
        "TEXTLK_SENDER_ID=Alpha Trade\n"  # Has space!
    )
    errors = validate_production_env(env_file)
    assert any("TEXTLK_SENDER_ID" in err and "NO spaces" in err for err in errors)


def test_validate_production_env_passes_valid_config(tmp_path: Path):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "ENVIRONMENT=production\n"
        "BASE_DOMAIN=alphatradecentre.com\n"
        "DB_PASSWORD=real-secure-password\n"
        "BETTER_AUTH_SECRET=real-secure-better-auth-secret-1234567890\n"
        "INTERNAL_MAIL_TOKEN=real-internal-mail-token\n"
        "INTERNAL_AUTH_ADMIN_TOKEN=real-internal-auth-admin-token\n"
        "INVOICE_SIGNING_SECRET=real-invoice-signing-secret-1234567890\n"
        "AUTH_JWT_ISSUER=https://api.alphatradecentre.com\n"
        "AUTH_TRUSTED_ORIGINS=https://alphatradecentre.com\n"
        "MAIL_PROVIDER=resend\n"
        "RESEND_API_KEY=re_123456789\n"
        "SMS_PROVIDER=textlk\n"
        "TEXTLK_API_TOKEN=6597|token\n"
        "TEXTLK_SENDER_ID=AlphaTrade\n"
        "HEALTH_MONITOR_PUBLIC=true\n"
        "HEALTH_MONITOR_INTERVAL_SECONDS=300\n"
        "HEALTH_MONITOR_TIMEOUT_SECONDS=5\n"
        "HEALTH_MONITOR_MAX_ATTEMPTS=2\n"
        "FEEDBACK_NOTIFICATION_EMAIL=feedback@example.test\n"
        "FEEDBACK_STORAGE_BUCKET=feedback-private-prod\n"
    )
    errors = validate_production_env(env_file)
    assert errors == []


def test_validate_production_env_rejects_unbounded_feedback_artifact_limits(tmp_path: Path):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "ENVIRONMENT=production\n"
        "BASE_DOMAIN=alphatradecentre.com\n"
        "DB_PASSWORD=real-secure-password\n"
        "BETTER_AUTH_SECRET=real-secure-better-auth-secret-1234567890\n"
        "INTERNAL_MAIL_TOKEN=real-internal-mail-token\n"
        "INTERNAL_AUTH_ADMIN_TOKEN=real-internal-auth-admin-token\n"
        "INVOICE_SIGNING_SECRET=real-invoice-signing-secret-1234567890\n"
        "AUTH_JWT_ISSUER=https://api.alphatradecentre.com\n"
        "AUTH_TRUSTED_ORIGINS=https://alphatradecentre.com\n"
        "FEEDBACK_NOTIFICATION_EMAIL=feedback@example.test\n"
        "FEEDBACK_STORAGE_BUCKET=feedback-private-prod\n"
        "FEEDBACK_DIAGNOSTICS_MAX_BYTES=999999999\n"
    )
    errors = validate_production_env(env_file)
    assert any("FEEDBACK_DIAGNOSTICS_MAX_BYTES" in error for error in errors)


def test_validate_production_env_rejects_invalid_health_monitor_settings(tmp_path: Path):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "ENVIRONMENT=production\n"
        "BASE_DOMAIN=alphatradecentre.com\n"
        "DB_PASSWORD=real-secure-password\n"
        "BETTER_AUTH_SECRET=real-secure-better-auth-secret-1234567890\n"
        "INTERNAL_MAIL_TOKEN=real-internal-mail-token\n"
        "INTERNAL_AUTH_ADMIN_TOKEN=real-internal-auth-admin-token\n"
        "INVOICE_SIGNING_SECRET=real-invoice-signing-secret-1234567890\n"
        "AUTH_JWT_ISSUER=https://api.alphatradecentre.com\n"
        "AUTH_TRUSTED_ORIGINS=https://alphatradecentre.com\n"
        "MAIL_PROVIDER=resend\n"
        "RESEND_API_KEY=re_123456789\n"
        "HEALTH_MONITOR_PUBLIC=maybe\n"
        "HEALTH_MONITOR_TIMEOUT_SECONDS=60\n"
    )
    errors = validate_production_env(env_file)
    assert any("HEALTH_MONITOR_PUBLIC" in error for error in errors)
    assert any("HEALTH_MONITOR_TIMEOUT_SECONDS" in error for error in errors)


def test_validate_production_env_requires_cloudwatch_credentials_when_enabled(tmp_path: Path):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "ENVIRONMENT=production\n"
        "BASE_DOMAIN=alphatradecentre.com\n"
        "DB_PASSWORD=real-secure-password\n"
        "BETTER_AUTH_SECRET=real-secure-better-auth-secret-1234567890\n"
        "INTERNAL_MAIL_TOKEN=real-internal-mail-token\n"
        "INTERNAL_AUTH_ADMIN_TOKEN=real-internal-auth-admin-token\n"
        "INVOICE_SIGNING_SECRET=real-invoice-signing-secret-1234567890\n"
        "AUTH_JWT_ISSUER=https://api.alphatradecentre.com\n"
        "AUTH_TRUSTED_ORIGINS=https://alphatradecentre.com\n"
        "MAIL_PROVIDER=resend\n"
        "RESEND_API_KEY=re_123456789\n"
        "AWS_CLOUDWATCH_ENABLED=true\n"
        "AWS_DEFAULT_REGION=us-east-1\n"
        "AWS_CLOUDWATCH_LOG_GROUP=/alphatrade/production\n"
    )
    errors = validate_production_env(env_file)
    assert any("AWS_ACCESS_KEY_ID" in error for error in errors)
    assert any("AWS_SECRET_ACCESS_KEY" in error for error in errors)


def test_validate_production_env_requires_invoice_signing_secret(tmp_path: Path):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "ENVIRONMENT=production\n"
        "BASE_DOMAIN=alphatradecentre.com\n"
        "DB_PASSWORD=real-secure-password\n"
        "BETTER_AUTH_SECRET=real-secure-better-auth-secret-1234567890\n"
        "INTERNAL_MAIL_TOKEN=real-internal-mail-token\n"
        "INTERNAL_AUTH_ADMIN_TOKEN=real-internal-auth-admin-token\n"
        "AUTH_JWT_ISSUER=https://api.alphatradecentre.com\n"
        "AUTH_TRUSTED_ORIGINS=https://alphatradecentre.com\n"
        "MAIL_PROVIDER=resend\n"
        "RESEND_API_KEY=re_123456789\n"
    )
    errors = validate_production_env(env_file)
    assert any("INVOICE_SIGNING_SECRET" in err for err in errors)


def test_validate_production_env_rejects_weak_invoice_signing_secret(tmp_path: Path):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "ENVIRONMENT=production\n"
        "BASE_DOMAIN=alphatradecentre.com\n"
        "DB_PASSWORD=real-secure-password\n"
        "BETTER_AUTH_SECRET=real-secure-better-auth-secret-1234567890\n"
        "INTERNAL_MAIL_TOKEN=real-internal-mail-token\n"
        "INTERNAL_AUTH_ADMIN_TOKEN=real-internal-auth-admin-token\n"
        "INVOICE_SIGNING_SECRET=short-secret\n"
        "AUTH_JWT_ISSUER=https://api.alphatradecentre.com\n"
        "AUTH_TRUSTED_ORIGINS=https://alphatradecentre.com\n"
        "MAIL_PROVIDER=resend\n"
        "RESEND_API_KEY=re_123456789\n"
    )
    errors = validate_production_env(env_file)
    assert any("at least 32 characters" in err for err in errors)


def test_validate_production_env_detects_swap_files(tmp_path: Path):
    env_file = tmp_path / ".env"
    env_file.write_text("ENVIRONMENT=production\n")
    swap_file = tmp_path / ".env.swp"
    swap_file.write_text("b0VIM...")
    errors = validate_production_env(env_file)
    assert any("Active editor swap file" in err for err in errors)


VALID_PRODUCTION_ENV = (
    "ENVIRONMENT=production\n"
    "BASE_DOMAIN=alphatradecentre.com\n"
    "DB_PASSWORD=real-secure-password\n"
    "BETTER_AUTH_SECRET=real-secure-better-auth-secret-1234567890\n"
    "INTERNAL_MAIL_TOKEN=real-internal-mail-token\n"
    "INTERNAL_AUTH_ADMIN_TOKEN=real-internal-auth-admin-token\n"
    "INVOICE_SIGNING_SECRET=real-invoice-signing-secret-1234567890\n"
    "AUTH_JWT_ISSUER=https://api.alphatradecentre.com\n"
    "AUTH_TRUSTED_ORIGINS=https://alphatradecentre.com\n"
    "MAIL_PROVIDER=resend\n"
    "RESEND_API_KEY=re_123456789\n"
    "SMS_PROVIDER=textlk\n"
    "TEXTLK_API_TOKEN=6597|token\n"
    "TEXTLK_SENDER_ID=AlphaTrade\n"
    "FEEDBACK_NOTIFICATION_EMAIL=feedback@example.test\n"
    "FEEDBACK_STORAGE_BUCKET=feedback-private-prod\n"
)


@pytest.mark.parametrize(
    ("nginx_base_image", "accepted"),
    [
        ("nginx:1.27.4-alpine", False),
        ("registry.example/nginx-brotli:1.27", False),
        ("nginx:1.27.4-alpine@sha256:" + "0" * 64, True),
        ("registry.example/nginx-brotli@sha256:" + "a" * 64, True),
    ],
)
def test_validate_production_env_requires_a_digest_pinned_nginx_override(
    tmp_path: Path, nginx_base_image: str, accepted: bool
):
    env_file = tmp_path / ".env"
    env_file.write_text(VALID_PRODUCTION_ENV + f"NGINX_BASE_IMAGE={nginx_base_image}\n")

    errors = validate_production_env(env_file)

    assert (not any("NGINX_BASE_IMAGE" in error for error in errors)) is accepted


@pytest.mark.parametrize(
    ("public_url", "accepted"),
    [
        ("https://cdn.alphatradecentre.com", True),
        ("https://cdn.alphatradecentre.com/", True),
        ("http://cdn.alphatradecentre.com", False),
        ("https://images.example.net", False),
        ("http://localhost:9000", False),
    ],
)
def test_validate_production_env_keeps_image_urls_on_the_csp_image_origin(
    tmp_path: Path, public_url: str, accepted: bool
):
    env_file = tmp_path / ".env"
    env_file.write_text(VALID_PRODUCTION_ENV + f"RUSTFS_PUBLIC_URL={public_url}\n")

    errors = validate_production_env(env_file)

    assert (not any("RUSTFS_PUBLIC_URL" in error for error in errors)) is accepted
