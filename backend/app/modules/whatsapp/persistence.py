"""Retained identity for a validated outbound payload, independent of ciphertext."""

import hmac
import json

from app.platform.settings.config import Settings

from .schemas import OutboundMessage


def payload_digest(message: OutboundMessage, *, config: Settings) -> str:
    """Hash canonical typed content, not randomized encryption or personal plaintext alone."""
    key = config.runtime_settings_encryption_key
    if not key.strip():
        raise ValueError("WhatsApp payload identity requires a stable encryption key")
    canonical = json.dumps(
        message.model_dump(mode="json"), sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode("utf-8")
    return hmac.digest(
        key.encode("utf-8"), b"whatsapp-outbox-payload/v1\0" + canonical, "sha256"
    ).hex()
