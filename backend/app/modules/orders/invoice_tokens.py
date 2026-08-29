"""Signed token generation and verification for 7-day secure invoice downloads."""

from datetime import datetime, timedelta, timezone
from typing import Any

import jwt

from app.platform.settings.config import settings

INVOICE_TOKEN_ALGORITHM = "HS256"


def _get_signing_key() -> str:
    """Resolves the invoice signing key, failing closed when no real secret exists.

    A predictable fallback key would let anyone forge invoice download links,
    so there is intentionally no fallback: development/test environments must
    explicitly configure INVOICE_SIGNING_SECRET (backend/tests/conftest.py does).
    """
    key = settings.invoice_signing_secret.strip()
    if not key:
        raise RuntimeError(
            "INVOICE_SIGNING_SECRET must be configured; refusing to sign invoices with a fallback key"
        )
    return key


def generate_invoice_token(
    order_number: str,
    order_id: int,
    invoice_version: int,
    expires_in_days: int = 7,
) -> str:
    """Generate a signed, time-limited token for downloading an invoice without portal login."""
    now = datetime.now(timezone.utc)
    exp = now + timedelta(days=expires_in_days)
    payload = {
        "sub": f"invoice:{order_number}",
        "order_id": order_id,
        "order_number": order_number,
        "invoice_version": invoice_version,
        "type": "invoice_download",
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    return jwt.encode(payload, _get_signing_key(), algorithm=INVOICE_TOKEN_ALGORITHM)


def verify_invoice_token(
    token: str,
    expected_order_number: str | None = None,
    expected_invoice_version: int | None = None,
) -> dict[str, Any]:
    """Verify an invoice download token and validate expiration and matching order number."""
    try:
        payload = jwt.decode(
            token,
            _get_signing_key(),
            algorithms=[INVOICE_TOKEN_ALGORITHM],
            options={"require": ["exp", "order_number", "invoice_version", "type"]},
        )
    except jwt.ExpiredSignatureError as e:
        raise ValueError("Invoice download link has expired (valid for 7 days)") from e
    except jwt.InvalidTokenError as e:
        raise ValueError("Invalid invoice download link") from e

    if payload.get("type") != "invoice_download":
        raise ValueError("Invalid token type for invoice download")

    if expected_order_number and payload.get("order_number") != expected_order_number:
        raise ValueError("Token order number does not match requested order")

    token_version = payload.get("invoice_version")
    if not isinstance(token_version, int):
        raise ValueError("Invalid invoice version")
    if expected_invoice_version is not None and token_version != expected_invoice_version:
        raise ValueError("Invoice download link is no longer valid")

    return payload
