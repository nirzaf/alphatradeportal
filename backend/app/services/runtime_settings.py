from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.system_setting import SystemSetting
from app.services.runtime_secrets import decrypt_secret

DEFAULT_ENHANCEMENT_PROMPT = """Edit the supplied product photograph for an ecommerce catalog.

Preserve the exact product and its original aspects: geometry, proportions,
packaging, labels, logos, printed text, colors, quantity, and brand identity.
Remove only the existing background. Place the unchanged product centered on a
pure white background with balanced whitespace. Produce a clean square 1:1
catalog image with no props, added text, decorative elements, reflections, or
dramatic shadows. If any requested change would alter the product, preserve the
product and leave that detail unchanged."""

def default_values() -> dict[str, Any]:
    """Return defaults from the current application configuration.

    Reading these at call time keeps the service aligned with test overrides and
    deployment configuration while database values remain the runtime override.
    """

    return {
        "buyer_maintenance_mode": False,
        "enable_inventory": settings.enable_inventory,
        "outbox_flush_enabled": settings.outbox_flush_enabled,
        "outbox_flush_interval_seconds": settings.outbox_flush_interval_seconds,
        "outbox_flush_batch_size": settings.outbox_flush_batch_size,
        "idempotency_ttl_hours": settings.idempotency_ttl_hours,
        "image_enhancement_enabled": bool(settings.gemini_api_key) and settings.gemini_worker_enabled,
        "image_enhancement_model": settings.gemini_model,
        "image_enhancement_output_size": settings.gemini_output_size,
        "image_enhancement_quality": settings.gemini_output_quality,
        "image_enhancement_max_attempts": settings.gemini_max_attempts,
        "image_enhancement_worker_enabled": settings.gemini_worker_enabled,
        "image_enhancement_prompt": DEFAULT_ENHANCEMENT_PROMPT,
        "image_enhancement_api_key_configured": bool(settings.gemini_api_key),
        "image_enhancement_allowed_models": settings.gemini_allowed_model_list,
    }


SETTING_DEFAULTS = default_values()

SETTING_VALIDATORS = {
    "buyer_maintenance_mode": lambda value: isinstance(value, bool),
    "enable_inventory": lambda value: isinstance(value, bool),
    "outbox_flush_enabled": lambda value: isinstance(value, bool),
    "outbox_flush_interval_seconds": lambda value: isinstance(value, int) and 5 <= value <= 300,
    "outbox_flush_batch_size": lambda value: isinstance(value, int) and 1 <= value <= 100,
    "idempotency_ttl_hours": lambda value: isinstance(value, int) and 1 <= value <= 168,
    "image_enhancement_enabled": lambda value: isinstance(value, bool),
    "image_enhancement_model": lambda value: isinstance(value, str) and value in settings.gemini_allowed_model_list,
    "image_enhancement_output_size": lambda value: isinstance(value, int) and value in {1024, 1200, 2048, 4096},
    "image_enhancement_quality": lambda value: isinstance(value, int) and 60 <= value <= 95,
    "image_enhancement_max_attempts": lambda value: isinstance(value, int) and 1 <= value <= 5,
    "image_enhancement_worker_enabled": lambda value: isinstance(value, bool),
    "image_enhancement_prompt": lambda value: isinstance(value, str) and 20 <= len(value) <= 4000,
}


async def get_values(db: AsyncSession) -> dict[str, Any]:
    rows = (await db.execute(select(SystemSetting))).scalars().all()
    values = default_values()
    values.update({row.key: row.value_json for row in rows if row.key in values})
    secret_row = next((row for row in rows if row.key == "image_enhancement_api_key"), None)
    values["image_enhancement_api_key_configured"] = bool(
        settings.gemini_api_key or (secret_row and decrypt_secret(str(secret_row.value_json)))
    )
    return values


async def get_gemini_api_key(db: AsyncSession) -> str:
    rows = (await db.execute(select(SystemSetting).where(SystemSetting.key == "image_enhancement_api_key"))).scalars().all()
    stored = decrypt_secret(str(rows[0].value_json)) if rows else None
    return stored or settings.gemini_api_key


async def buyer_writes_blocked(db: AsyncSession) -> bool:
    return bool((await get_values(db))["buyer_maintenance_mode"])
