"""Domain-agnostic dynamic runtime settings provider hook for platform infrastructure."""

import json
from typing import Any, Awaitable, Callable

from sqlalchemy import String, column, select, table
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret
from app.platform.storage.image_provider_registry import image_provider_for_model

_system_settings_table = table(
    "system_settings",
    column("key", String),
    column("value", String),
)

SettingsProvider = Callable[[AsyncSession], Awaitable[dict[str, Any]]]
_settings_provider: SettingsProvider | None = None


def register_settings_provider(provider: SettingsProvider | None) -> None:
    """Register the domain-owned settings provider (e.g. from administration module)."""
    global _settings_provider
    _settings_provider = provider


async def get_runtime_values(db: AsyncSession) -> dict[str, Any]:
    """Retrieve runtime settings using the registered provider or direct DB query."""
    if _settings_provider is not None:
        return await _settings_provider(db)

    stmt = select(_system_settings_table).where(
        _system_settings_table.c.key != "whatsapp_control_secret"
    )
    result = await db.execute(stmt)
    rows = result.mappings().all()
    values: dict[str, Any] = {
        "enable_inventory": settings.enable_inventory,
        "idempotency_ttl_hours": settings.idempotency_ttl_hours,
        "buyer_maintenance_mode": False,
        "image_enhancement_enabled": image_provider_configured(settings.gemini_model)
        and settings.gemini_worker_enabled,
        "image_enhancement_model": settings.gemini_model,
        "image_enhancement_batch_enabled": settings.gemini_batch_enabled,
        "image_enhancement_batch_poll_interval_seconds": settings.gemini_batch_poll_interval_seconds,
        "image_enhancement_batch_max_age_hours": settings.gemini_batch_max_age_hours,
        "image_enhancement_input_max_dimension": settings.gemini_input_max_dimension,
        "image_enhancement_output_size": settings.gemini_output_size,
        "image_enhancement_quality": settings.gemini_output_quality,
        "image_enhancement_max_attempts": settings.gemini_max_attempts,
        "image_enhancement_api_key_configured": image_provider_configured(settings.gemini_model),
    }
    for row in rows:
        key = row["key"]
        val = row["value"]
        if isinstance(val, str) and (
            val.startswith("{")
            or val.startswith("[")
            or val.startswith('"')
            or val in ("true", "false", "null")
            or val.isdigit()
        ):
            try:
                val = json.loads(val)
            except Exception:
                pass
        values[key] = val

    secret_val = values.get("image_enhancement_api_key")
    decrypted_secret = decrypt_secret(str(secret_val)) if secret_val else None
    selected_model = str(values.get("image_enhancement_model", settings.gemini_model))
    provider = image_provider_for_model(selected_model)
    values["image_enhancement_api_key_configured"] = image_provider_configured(selected_model) or (
        provider.id != "openai" and bool(decrypted_secret)
    )
    return values


async def get_gemini_api_key(db: AsyncSession) -> str:
    """Resolve active Gemini API key from database override or environment configuration."""
    stored_secret = await _get_stored_image_enhancement_secret(db)
    return stored_secret or settings.gemini_api_key


async def _get_stored_image_enhancement_secret(db: AsyncSession) -> str | None:
    """Read the encrypted active image-provider credential without exposing it."""
    stmt = select(_system_settings_table.c.value).where(
        _system_settings_table.c.key == "image_enhancement_api_key"
    )
    result = await db.execute(stmt)
    secret = result.scalar_one_or_none()
    if secret:
        decrypted = decrypt_secret(str(secret))
        if decrypted:
            return decrypted
    return None


def image_provider_configured(model: str) -> bool:
    provider = image_provider_for_model(model)
    if provider.id == "azure-mai":
        return bool(settings.azure_mai_api_key or settings.azure_mai_use_entra_id)
    if provider.id == "openai":
        return bool(settings.openai_api_key)
    return bool(settings.gemini_api_key)


def image_provider_auth_configured(model: str, api_key: str | None) -> bool:
    """Return whether the selected provider can authenticate an enhancement request.

    Microsoft MAI can authenticate through Microsoft Entra ID at request time, so
    an empty API-key value is valid when that mode is enabled. API-key providers
    still require a resolved credential.
    """
    if api_key:
        return True
    provider = image_provider_for_model(model)
    return provider.id == "azure-mai" and settings.azure_mai_use_entra_id


async def get_image_provider_api_key(db: AsyncSession, model: str) -> str:
    """Resolve only the credential for the selected allowlisted image provider."""
    provider = image_provider_for_model(model)
    if provider.id == "openai":
        # This legacy database override is not tagged with a provider. Never
        # send a Gemini or MAI credential to OpenAI; OpenAI credentials are
        # configured only through OPENAI_API_KEY until provider-bound storage
        # is introduced.
        return settings.openai_api_key
    stored_secret = await _get_stored_image_enhancement_secret(db)
    if provider.id == "azure-mai":
        # The database value is the encrypted active-provider override managed
        # by Super Admin. The deployment environment remains the safe fallback
        # for hosts that do not use the runtime settings panel.
        return stored_secret or settings.azure_mai_api_key
    return stored_secret or settings.gemini_api_key


async def get_runtime_value(db: AsyncSession, key: str, default: Any = None) -> Any:
    """Read one operational setting directly, bypassing presentation caches."""
    result = await db.execute(
        select(_system_settings_table.c.value).where(_system_settings_table.c.key == key)
    )
    value = result.scalar_one_or_none()
    if value is None:
        return default
    if isinstance(value, str):
        try:
            return json.loads(value)
        except (TypeError, json.JSONDecodeError):
            return value
    return value


async def buyer_writes_blocked(db: AsyncSession) -> bool:
    """Check if buyer write operations are currently restricted by maintenance mode."""
    result = await db.execute(
        select(_system_settings_table.c.value).where(
            _system_settings_table.c.key == "buyer_maintenance_mode"
        )
    )
    value = result.scalar_one_or_none()
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except Exception:
            pass
    return bool(value) if value is not None else False


__all__ = [
    "SettingsProvider",
    "buyer_writes_blocked",
    "get_gemini_api_key",
    "get_image_provider_api_key",
    "image_provider_auth_configured",
    "image_provider_configured",
    "get_runtime_value",
    "get_runtime_values",
    "register_settings_provider",
]
