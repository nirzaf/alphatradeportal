"""Platform settings and secret-management infrastructure."""

from .config import Settings, settings

from .secrets import decrypt_secret, encrypt_secret

__all__ = ["Settings", "settings", "decrypt_secret", "encrypt_secret"]
