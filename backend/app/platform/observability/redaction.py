"""Central sensitive-value redaction for logs, audit data, and diagnostics."""

import re
from contextvars import ContextVar
from typing import Any

SENSITIVE_KEY_FRAGMENTS = (
    "password",
    "passwd",
    "token",
    "otp",
    "secret",
    "authorization",
    "cookie",
    "api_key",
    "apikey",
    "smtp",
    "credential",
    "mfa",
    "hub.challenge",
    "x-hub-signature",
)

_INLINE_SECRET = re.compile(
    r"(?i)(password|passwd|token|otp|secret|authorization|cookie|api[_-]?key|smtp[_-]?password)"
    r"([\"']?\s*[:=]\s*[\"']?|%3[dD])([^\s,;&}\]\"']+)",
)
_OAUTH_QUERY_SECRET = re.compile(
    r"(?i)([?&](?:code|state|hub\.(?:verify_token|challenge))=)[^&#\s]+"
)
_HUB_SIGNATURE = re.compile(r"(?i)(x-hub-signature(?:-256)?[\"']?\s*[:=]\s*[\"']?)[^\s,;&}\]\"']+")
_BEARER = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]+")
_URL_CREDENTIAL = re.compile(
    r"(?P<scheme>[a-z][a-z0-9+.-]*://)(?P<user>[^\s:/?#]+):(?P<password>[^\s@/?#]+)@",
    re.IGNORECASE,
)
# Signed invoice links put a seven-day bearer token in the path itself.
_INVOICE_PATH_TOKEN = re.compile(r"(/invoices/)[^/\s?#\"']+")
_EMAIL = re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.IGNORECASE)
_PHONE = re.compile(r"(?<!\d)(?:\+?94|0)7\d{8}(?!\d)")


channel_secrets: ContextVar[tuple[str, ...]] = ContextVar("channel_secrets", default=())


def _configured_secrets() -> tuple[str, ...]:
    from app.platform.settings.config import settings

    values = (
        settings.internal_mail_token,
        settings.internal_auth_admin_token,
        settings.rustfs_access_key,
        settings.rustfs_secret_key,
        settings.gemini_api_key,
        settings.azure_mai_api_key,
        settings.runtime_settings_encryption_key,
        settings.invoice_signing_secret,
        settings.facebook_app_secret.get_secret_value(),
        settings.whatsapp_owner_approval.get_secret_value(),
        *channel_secrets.get(),
        settings.whatsapp_access_token.get_secret_value(),
        settings.whatsapp_app_secret.get_secret_value(),
        settings.whatsapp_webhook_verify_token.get_secret_value(),
    )
    return tuple(value for value in values if value and len(value) >= 4)


def redact_text(value: str) -> str:
    cleaned = _BEARER.sub("Bearer [redacted]", value)
    cleaned = _URL_CREDENTIAL.sub(
        lambda match: f"{match.group('scheme')}{match.group('user')}:[redacted]@",
        cleaned,
    )
    cleaned = _INLINE_SECRET.sub(
        lambda match: f"{match.group(1)}{match.group(2)}[redacted]", cleaned
    )
    cleaned = _OAUTH_QUERY_SECRET.sub(r"\1[redacted]", cleaned)
    cleaned = _HUB_SIGNATURE.sub(r"\1[redacted]", cleaned)
    cleaned = _INVOICE_PATH_TOKEN.sub(r"\1[redacted]", cleaned)
    cleaned = _EMAIL.sub("[redacted-email]", cleaned)
    cleaned = _PHONE.sub("[redacted-phone]", cleaned)
    for secret in _configured_secrets():
        cleaned = cleaned.replace(secret, "[redacted]")
    return cleaned


def redact_sensitive(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            str(key): "[redacted]"
            if any(fragment in str(key).casefold() for fragment in SENSITIVE_KEY_FRAGMENTS)
            else redact_sensitive(item)
            for key, item in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [redact_sensitive(item) for item in value]
    if isinstance(value, str):
        return redact_text(value)
    return value
