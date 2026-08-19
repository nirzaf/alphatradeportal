from datetime import datetime
from typing import Any

from sqlalchemy import BigInteger, DateTime, JSON, String, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret


class SystemSetting(Base):
    __tablename__ = "system_settings"

    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    value_json: Mapped[object] = mapped_column("value", JSON, nullable=False)
    updated_by: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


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
        "delivery_enabled": True,
        "free_delivery_enabled": True,
        "pickup_enabled": True,
        "delivery_headline": "Islandwide wholesale logistics",
        "delivery_free_threshold": 50000,
        "delivery_coverage": "We deliver to all 25 districts in Sri Lanka with reliable wholesale logistics.",
        "delivery_metro_dispatch": "Metro dispatch: 24 to 48 hours for Western & Central provinces.",
        "delivery_outstation_dispatch": "Outstation dispatch: 48 to 72 hours for Northern, Eastern & Southern provinces.",
        "delivery_self_pickup": "Self-pickup: Central Warehouse pickup available on weekdays.",
        "warehouse_quality_message": "Every batch undergoes a shelf-life check before dispatch.",
        "supplier_assurance_description": "We source from verified suppliers and prepare every wholesale order for dependable business purchasing.",
        "damaged_replacement_description": "Report damaged goods promptly so our operations team can review a replacement request.",
        "batch_traceability_description": "Batch details are retained to support consistent quality follow-up after delivery.",
        "payment_disclaimer": "Payment will be arranged separately after order submission.",
        "finance_contact_message": "Contact finance for payment terms",
        "support_mobile_enabled": True,
        "support_mobile_number": "+94 77 123 4567",
        "promo_banner_url": "",
        "promo_banner_link_url": "",
        "campaign_type": "promotional_offers",
        "promo_banner_active": False,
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
    "delivery_enabled": lambda value: isinstance(value, bool),
    "free_delivery_enabled": lambda value: isinstance(value, bool),
    "pickup_enabled": lambda value: isinstance(value, bool),
    "delivery_headline": lambda value: isinstance(value, str) and 5 <= len(value) <= 160,
    "delivery_free_threshold": lambda value: isinstance(value, int) and 0 <= value <= 10_000_000,
    "delivery_coverage": lambda value: isinstance(value, str) and 10 <= len(value) <= 500,
    "delivery_metro_dispatch": lambda value: isinstance(value, str) and 5 <= len(value) <= 300,
    "delivery_outstation_dispatch": lambda value: isinstance(value, str) and 5 <= len(value) <= 300,
    "delivery_self_pickup": lambda value: isinstance(value, str) and 5 <= len(value) <= 300,
    "warehouse_quality_message": lambda value: isinstance(value, str) and 5 <= len(value) <= 500,
    "supplier_assurance_description": lambda value: isinstance(value, str) and 10 <= len(value) <= 500,
    "damaged_replacement_description": lambda value: isinstance(value, str) and 10 <= len(value) <= 500,
    "batch_traceability_description": lambda value: isinstance(value, str) and 10 <= len(value) <= 500,
    "payment_disclaimer": lambda value: isinstance(value, str) and 5 <= len(value) <= 500,
    "finance_contact_message": lambda value: isinstance(value, str) and 5 <= len(value) <= 300,
    "support_mobile_enabled": lambda value: isinstance(value, bool),
    "support_mobile_number": lambda value: isinstance(value, str) and 7 <= len(value) <= 32 and all(character.isdigit() or character in "+ -()" for character in value),
    "promo_banner_url": lambda value: isinstance(value, str) and (value == "" or value.startswith("http://") or value.startswith("https://") or value.startswith("/")),
    "promo_banner_link_url": lambda value: isinstance(value, str) and (value == "" or value.startswith("http://") or value.startswith("https://") or value.startswith("/")),
    "campaign_type": lambda value: isinstance(value, str) and value in {"new_products", "promotional_offers"},
    "promo_banner_active": lambda value: isinstance(value, bool),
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


__all__ = [
    "DEFAULT_ENHANCEMENT_PROMPT",
    "SETTING_DEFAULTS",
    "SETTING_VALIDATORS",
    "SystemSetting",
    "buyer_writes_blocked",
    "default_values",
    "get_gemini_api_key",
    "get_values",
]
