"""Signed token generation and verification for 7-day secure invoice downloads."""
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt

from app.platform.settings.config import settings

INVOICE_TOKEN_ALGORITHM = "HS256"


def _get_signing_key() -> str:
    # Use internal secret as the HMAC key
    key = settings.internal_auth_admin_token or settings.internal_mail_token or "alphatrade-secure-invoice-key"
    return key


def generate_invoice_token(
    order_number: str,
    order_id: int,
    expires_in_days: int = 7,
) -> str:
    """Generate a signed, time-limited token for downloading an invoice without portal login."""
    now = datetime.now(timezone.utc)
    exp = now + timedelta(days=expires_in_days)
    payload = {
        "sub": f"invoice:{order_number}",
        "order_id": order_id,
        "order_number": order_number,
        "type": "invoice_download",
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    return jwt.encode(payload, _get_signing_key(), algorithm=INVOICE_TOKEN_ALGORITHM)


def verify_invoice_token(
    token: str,
    expected_order_number: str | None = None,
) -> dict[str, Any]:
    """Verify an invoice download token and validate expiration and matching order number."""
    try:
        payload = jwt.decode(
            token,
            _get_signing_key(),
            algorithms=[INVOICE_TOKEN_ALGORITHM],
            options={"require": ["exp", "order_number", "type"]},
        )
    except jwt.ExpiredSignatureError as e:
        raise ValueError("Invoice download link has expired (valid for 7 days)") from e
    except jwt.InvalidTokenError as e:
        raise ValueError("Invalid invoice download link") from e

    if payload.get("type") != "invoice_download":
        raise ValueError("Invalid token type for invoice download")

    if expected_order_number and payload.get("order_number") != expected_order_number:
        raise ValueError("Token order number does not match requested order")

    return payload
