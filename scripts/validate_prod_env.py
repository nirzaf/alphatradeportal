#!/usr/bin/env python3
"""
Production Environment Pre-Flight Validator for AlphaTrade.

Validates /opt/ckc/.env (or specified .env path) against required production
settings, security invariants, provider configurations, and format requirements
before deployment steps run.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path


def parse_env_file(path: Path) -> dict[str, str]:
    if not path.is_file():
        raise FileNotFoundError(f"Environment file not found: {path}")

    env_vars: dict[str, str] = {}
    with open(path, "r", encoding="utf-8", errors="replace") as f:
        for line in f:
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            if "=" in stripped:
                key, val = stripped.split("=", 1)
                key = key.strip()
                val = val.strip()
                if (val.startswith('"') and val.endswith('"')) or (
                    val.startswith("'") and val.endswith("'")
                ):
                    val = val[1:-1]
                env_vars[key] = val
    return env_vars


def is_placeholder(val: str) -> bool:
    v = val.strip().lower()
    return not v or v.startswith("change-me") or v in ("example.com", "your-domain.com")


def validate_production_env(env_path: Path) -> list[str]:
    errors: list[str] = []

    # 1. Check for editor swap files (.env.swp, .env.swo, ..env.swp)
    parent_dir = env_path.parent
    swap_files = [f for f in parent_dir.glob("*.sw*") if ".env" in f.name] + [
        f for f in parent_dir.glob(".*.sw*") if ".env" in f.name
    ]
    if swap_files:
        errors.append(
            f"Active editor swap file(s) detected: {[s.name for s in swap_files]}. "
            f"Close any active editors on the VPS and remove stale swap files before deploying."
        )

    try:
        env = parse_env_file(env_path)
    except Exception as e:
        return [f"Failed to parse environment file {env_path}: {e}"]

    environment = env.get("ENVIRONMENT", "development").lower().strip()
    is_production = environment in ("production", "prod")

    if not is_production:
        print(
            f"[WARN] ENVIRONMENT is set to '{environment}', not 'production'. Skipping strict production checks."
        )
        return errors

    # 2. Required Core Secrets & Non-Placeholder Values
    required_variables = [
        "DB_PASSWORD",
        "BETTER_AUTH_SECRET",
        "INTERNAL_MAIL_TOKEN",
        "INTERNAL_AUTH_ADMIN_TOKEN",
        "INVOICE_SIGNING_SECRET",
        "BASE_DOMAIN",
        "AUTH_JWT_ISSUER",
        "AUTH_TRUSTED_ORIGINS",
        "FEEDBACK_NOTIFICATION_EMAIL",
    ]

    for key in required_variables:
        val = env.get(key, "").strip()
        if is_placeholder(val):
            errors.append(
                f"Required variable '{key}' is missing or contains an unconfigured placeholder: '{val}'"
            )

    feedback_recipient = env.get("FEEDBACK_NOTIFICATION_EMAIL", "").strip()
    if feedback_recipient and not re.match(
        r"^[^@\s]+@[^@\s]+\.[^@\s]+$", feedback_recipient
    ):
        errors.append("FEEDBACK_NOTIFICATION_EMAIL must be a valid email address.")
    feedback_bucket = env.get("FEEDBACK_STORAGE_BUCKET", "feedback-private").strip()
    claim_bucket = env.get("CLAIM_STORAGE_BUCKET", "claims-private").strip()
    rustfs_bucket = env.get("RUSTFS_BUCKET", "products").strip()
    if feedback_bucket and (
        not re.fullmatch(r"[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]", feedback_bucket)
        or feedback_bucket == rustfs_bucket
    ):
        errors.append(
            "FEEDBACK_STORAGE_BUCKET must be a valid bucket distinct from RUSTFS_BUCKET."
        )
    if claim_bucket and (
        not re.fullmatch(r"[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]", claim_bucket)
        or claim_bucket in {rustfs_bucket, feedback_bucket}
    ):
        errors.append(
            "CLAIM_STORAGE_BUCKET must be a valid bucket distinct from other buckets."
        )
    for key, minimum, maximum in (
        ("FEEDBACK_SCREENSHOT_UPLOAD_MAX_BYTES", 1, 8 * 1024 * 1024),
        ("FEEDBACK_SCREENSHOT_STORED_MAX_BYTES", 1, 4 * 1024 * 1024),
        ("FEEDBACK_DIAGNOSTICS_MAX_BYTES", 1024, 1024 * 1024),
        ("FEEDBACK_ARTIFACT_RETENTION_DAYS", 1, 14),
    ):
        if key in env:
            try:
                value = int(env[key].strip())
            except ValueError:
                errors.append(
                    f"{key} must be an integer between {minimum} and {maximum}."
                )
            else:
                if not minimum <= value <= maximum:
                    errors.append(
                        f"{key} must be an integer between {minimum} and {maximum}."
                    )

    invoice_signing_secret = env.get("INVOICE_SIGNING_SECRET", "").strip()
    if invoice_signing_secret and len(invoice_signing_secret) < 32:
        errors.append(
            "INVOICE_SIGNING_SECRET must be at least 32 characters and dedicated to invoice signing."
        )

    if env.get("BETTER_AUTH_SECRET", "").strip() == "local-only-change-me":
        errors.append(
            "BETTER_AUTH_SECRET must be a unique production secret, not 'local-only-change-me'."
        )

    if env.get("INTERNAL_MAIL_TOKEN", "").strip() == "local-mail-token":
        errors.append(
            "INTERNAL_MAIL_TOKEN must be a unique production secret, not 'local-mail-token'."
        )

    if env.get("INTERNAL_AUTH_ADMIN_TOKEN", "").strip() == "local-auth-admin-token":
        errors.append(
            "INTERNAL_AUTH_ADMIN_TOKEN must be a unique production secret, not 'local-auth-admin-token'."
        )

    # 3. Base Domain & Security Invariants
    base_domain = env.get("BASE_DOMAIN", "").strip()
    if base_domain and not re.match(r"^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$", base_domain):
        errors.append(
            f"BASE_DOMAIN '{base_domain}' does not appear to be a valid domain name."
        )

    if env.get("OTP_TRACE_ENABLED", "").lower() in ("true", "1", "yes"):
        errors.append("OTP_TRACE_ENABLED is forbidden in production environments.")

    # The portal Content-Security-Policy admits product images only from the
    # Nginx CDN host, so stored image URLs must be minted for that origin.
    rustfs_public_url = env.get("RUSTFS_PUBLIC_URL", "").strip().rstrip("/")
    if (
        base_domain
        and rustfs_public_url
        and rustfs_public_url != f"https://cdn.{base_domain}"
    ):
        errors.append(
            f"RUSTFS_PUBLIC_URL must be https://cdn.{base_domain}, the only image origin "
            "the portal Content-Security-Policy allows."
        )

    # An override replaces the repository's digest-pinned Nginx base, so it
    # must be just as immutable or the build could pull a different image.
    nginx_base_image = env.get("NGINX_BASE_IMAGE", "").strip()
    if nginx_base_image and not re.fullmatch(
        r"[a-z0-9][a-z0-9._/:-]*@sha256:[0-9a-f]{64}", nginx_base_image
    ):
        errors.append(
            "NGINX_BASE_IMAGE must be pinned as image@sha256:<digest>; remove it to use "
            "the repository's pinned Nginx base."
        )

    # 4. Local monitoring plus optional off-host CloudWatch validation.
    health_monitor_public = env.get("HEALTH_MONITOR_PUBLIC", "false").lower().strip()
    if health_monitor_public not in {
        "true",
        "false",
        "1",
        "0",
        "yes",
        "no",
        "on",
        "off",
    }:
        errors.append("HEALTH_MONITOR_PUBLIC must be a boolean value.")

    for key, minimum, maximum in (
        ("HEALTH_MONITOR_INTERVAL_SECONDS", 30, 86400),
        ("HEALTH_MONITOR_TIMEOUT_SECONDS", 1, 30),
        ("HEALTH_MONITOR_MAX_ATTEMPTS", 1, 5),
    ):
        raw_value = env.get(key, "")
        if not raw_value:
            continue
        try:
            numeric_value = (
                float(raw_value)
                if key != "HEALTH_MONITOR_MAX_ATTEMPTS"
                else int(raw_value)
            )
        except ValueError:
            errors.append(f"{key} must be numeric.")
            continue
        if numeric_value < minimum or numeric_value > maximum:
            errors.append(f"{key} must be between {minimum} and {maximum}.")

    aws_cloudwatch_enabled = env.get("AWS_CLOUDWATCH_ENABLED", "false").lower().strip()
    valid_boolean_values = {"true", "false", "1", "0", "yes", "no", "on", "off"}
    if aws_cloudwatch_enabled not in valid_boolean_values:
        errors.append("AWS_CLOUDWATCH_ENABLED must be a boolean value.")
    elif aws_cloudwatch_enabled in {"true", "1", "yes", "on"}:
        aws_region = env.get("AWS_DEFAULT_REGION", "").strip()
        if not re.match(r"^[a-z]{2}-[a-z]+-[0-9]+$", aws_region):
            errors.append(
                "AWS_DEFAULT_REGION must be a valid AWS region when CloudWatch forwarding is enabled."
            )
        log_group = env.get("AWS_CLOUDWATCH_LOG_GROUP", "").strip()
        if not log_group.startswith("/"):
            errors.append(
                "AWS_CLOUDWATCH_LOG_GROUP must be an absolute CloudWatch log-group name."
            )
        for key in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"):
            if is_placeholder(env.get(key, "")):
                errors.append(f"{key} is required when AWS_CLOUDWATCH_ENABLED=true.")

    # 5. SMS Provider Validation
    sms_provider = env.get("SMS_PROVIDER", "disabled").lower().strip()
    if sms_provider == "console":
        errors.append("SMS_PROVIDER=console is strictly forbidden in production.")
    elif sms_provider == "textlk":
        textlk_token = env.get("TEXTLK_API_TOKEN", "").strip()
        if is_placeholder(textlk_token):
            errors.append(
                "TEXTLK_API_TOKEN is required and must not be a placeholder when SMS_PROVIDER=textlk."
            )

        textlk_sender_id = env.get("TEXTLK_SENDER_ID", "").strip()
        if is_placeholder(textlk_sender_id) or textlk_sender_id == "YourSender":
            errors.append("TEXTLK_SENDER_ID is required when SMS_PROVIDER=textlk.")
        elif not re.match(r"^[A-Za-z0-9_-]{3,11}$", textlk_sender_id):
            errors.append(
                f"TEXTLK_SENDER_ID '{textlk_sender_id}' is invalid. "
                f"Must be 3 to 11 characters (letters, numbers, hyphens, underscores) with NO spaces."
            )

        textlk_base_url = env.get("TEXTLK_API_BASE_URL", "").strip()
        if textlk_base_url and not textlk_base_url.startswith("https://"):
            errors.append(
                f"TEXTLK_API_BASE_URL '{textlk_base_url}' must use HTTPS in production."
            )
    elif sms_provider == "disabled":
        print(
            "[WARN] SMS_PROVIDER is set to 'disabled'. Buyer mobile OTP verification will be inactive."
        )
    else:
        errors.append(
            f"Unsupported SMS_PROVIDER '{sms_provider}'. Must be 'textlk' or 'disabled' in production."
        )

    # 6. Mail Provider Validation
    mail_provider = env.get("MAIL_PROVIDER", "smtp").lower().strip()
    if mail_provider == "resend":
        resend_key = env.get("RESEND_API_KEY", "").strip()
        if is_placeholder(resend_key):
            errors.append("RESEND_API_KEY is required when MAIL_PROVIDER=resend.")
    elif mail_provider == "usesend":
        usesend_key = env.get("USESEND_API_KEY", "").strip()
        if is_placeholder(usesend_key):
            errors.append("USESEND_API_KEY is required when MAIL_PROVIDER=usesend.")
        usesend_base_url = env.get("USESEND_API_BASE_URL", "").strip()
        if not usesend_base_url or is_placeholder(usesend_base_url):
            errors.append(
                "USESEND_API_BASE_URL is required when MAIL_PROVIDER=usesend."
            )
        elif not usesend_base_url.startswith("https://"):
            errors.append(
                "USESEND_API_BASE_URL must use HTTPS when MAIL_PROVIDER=usesend."
            )
        usesend_from = env.get("USESEND_FROM", "mail@alphatradecentre.com").strip()
        if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", usesend_from):
            errors.append(
                "USESEND_FROM must be a valid mailbox or alias when MAIL_PROVIDER=usesend."
            )
        usesend_webhook_secret = env.get("USESEND_WEBHOOK_SECRET", "").strip()
        if len(usesend_webhook_secret) < 32 or is_placeholder(usesend_webhook_secret):
            errors.append(
                "USESEND_WEBHOOK_SECRET must be a dedicated secret of at least 32 characters when MAIL_PROVIDER=usesend."
            )
    elif mail_provider == "smtp":
        smtp_password = env.get("SMTP_PASSWORD", "").strip()
        if is_placeholder(smtp_password):
            errors.append("SMTP_PASSWORD is required when MAIL_PROVIDER=smtp.")
    else:
        errors.append(
            f"Unsupported MAIL_PROVIDER '{mail_provider}'. Must be 'usesend', 'resend', or 'smtp' in production."
        )

    fallback_provider = env.get("MAIL_FALLBACK_PROVIDER", "smtp").lower().strip()
    if fallback_provider not in ("disabled", "smtp", "resend"):
        errors.append(
            "MAIL_FALLBACK_PROVIDER must be 'disabled', 'smtp', or 'resend' in production."
        )
    elif fallback_provider == "resend" and is_placeholder(
        env.get("RESEND_API_KEY", "").strip()
    ):
        errors.append("RESEND_API_KEY is required when MAIL_FALLBACK_PROVIDER=resend.")

    return errors


def main() -> None:
    target_path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("/opt/ckc/.env")
    if not target_path.is_file():
        target_path = Path(".env")
        if not target_path.is_file():
            print(
                f"Error: Target environment file '{target_path}' does not exist.",
                file=sys.stderr,
            )
            sys.exit(1)

    print(f"Running production environment pre-flight validation on: {target_path}")
    errors = validate_production_env(target_path)

    if errors:
        print("\n" + "=" * 70, file=sys.stderr)
        print(" PRODUCTION ENVIRONMENT VALIDATION FAILED", file=sys.stderr)
        print("=" * 70, file=sys.stderr)
        for i, err in enumerate(errors, 1):
            print(f"[{i}] {err}", file=sys.stderr)
        print("=" * 70, file=sys.stderr)
        print(
            "Please correct the above issues in .env before proceeding with deployment.\n",
            file=sys.stderr,
        )
        sys.exit(1)

    print("Production environment validation PASSED.")
    sys.exit(0)


if __name__ == "__main__":
    main()
