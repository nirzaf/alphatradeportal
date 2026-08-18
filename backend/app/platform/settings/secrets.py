"""Encryption for write-only secrets managed by elevated runtime settings."""

import base64
import hashlib
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.platform.settings.config import settings


def _key() -> bytes:
    material = settings.runtime_settings_encryption_key or settings.internal_auth_admin_token
    return hashlib.sha256(material.encode("utf-8")).digest()


def encrypt_secret(value: str) -> str:
    nonce = os.urandom(12)
    ciphertext = AESGCM(_key()).encrypt(nonce, value.encode("utf-8"), None)
    return "v1:" + base64.urlsafe_b64encode(nonce + ciphertext).decode("ascii")


def decrypt_secret(value: str | None) -> str | None:
    if not value or not value.startswith("v1:"):
        return None
    try:
        payload = base64.urlsafe_b64decode(value[3:].encode("ascii"))
        return AESGCM(_key()).decrypt(payload[:12], payload[12:], None).decode("utf-8")
    except Exception:
        return None
