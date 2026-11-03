from datetime import datetime
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import JSON, BigInteger, DateTime, String, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.cache import AsyncTTLCache
from app.platform.database.database import Base
from app.platform.settings.config import settings
from app.platform.settings.runtime_values import image_provider_configured
from app.platform.settings.secrets import decrypt_secret
from app.platform.storage.image_provider_registry import (
    image_provider_catalog,
    image_provider_for_model,
)

_settings_cache = AsyncTTLCache[int, dict[str, Any]](ttl_seconds=10.0, max_entries=8)

# These values change write behaviour, queue processing, authentication-adjacent
# retention, or external provider execution. They must never inherit the short
# presentation cache: operators and lifecycle code need the persisted value on
# the very next transaction.
LIVE_RUNTIME_KEYS = frozenset(
    {
        "buyer_maintenance_mode",
        "enable_inventory",
        "outbox_flush_enabled",
        "outbox_flush_interval_seconds",
        "outbox_flush_batch_size",
        "idempotency_ttl_hours",
        "image_enhancement_enabled",
        "image_enhancement_model",
        "image_enhancement_output_size",
        "image_enhancement_quality",
        "image_enhancement_max_attempts",
        "image_enhancement_worker_enabled",
        "image_enhancement_prompt",
    }
)


def _cache_scope(db: AsyncSession) -> int | None:
    try:
        return id(db.get_bind())
    except (AttributeError, RuntimeError):
        return None


def invalidate_settings_cache() -> None:
    _settings_cache.clear()


class SystemSetting(Base):
    __tablename__ = "system_settings"

    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    value_json: Mapped[object] = mapped_column("value", JSON, nullable=False)
    updated_by: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


DEFAULT_ENHANCEMENT_PROMPT = """Edit the supplied product photograph for an ecommerce catalog.

Preserve the exact product and its original aspects: geometry, proportions,
packaging, labels, logos, printed text, colors, quantity, and brand identity.
Remove only the existing background. Place the unchanged product centered on a
pure white background with balanced whitespace. Produce a clean square 1:1
catalog image with no props, added text, decorative elements, reflections, or
dramatic shadows. If any requested change would alter the product, preserve the
product and leave that detail unchanged."""

LOCALIZED_CONTENT_KEYS = (
    "delivery_headline",
    "delivery_coverage",
    "delivery_metro_dispatch",
    "delivery_outstation_dispatch",
    "delivery_self_pickup",
    "warehouse_quality_message",
    "supplier_assurance_description",
    "damaged_replacement_description",
    "batch_traceability_description",
    "payment_disclaimer",
    "finance_contact_message",
)

DEFAULT_LOCALIZED_CONTENT: dict[str, dict[str, str]] = {
    "delivery_headline": {
        "en": "Islandwide wholesale delivery",
        "si": "දිවයින පුරා තොග බෙදාහැරීම",
        "ta": "இலங்கை முழுவதும் மொத்த விநியோகம்",
    },
    "delivery_coverage": {
        "en": "We deliver to all 25 districts in Sri Lanka with reliable wholesale delivery service.",
        "si": "ශ්‍රී ලංකාවේ දිස්ත්‍රික්ක 25ටම විශ්වාසදායක තොග බෙදාහැරීමේ සේවාවක් ලබා දෙමු.",
        "ta": "இலங்கையின் 25 மாவட்டங்களுக்கும் நம்பகமான மொத்த விநியோக சேவையை வழங்குகிறோம்.",
    },
    "delivery_metro_dispatch": {
        "en": "Metro dispatch: 24 to 48 hours for Western and Central provinces.",
        "si": "ප්‍රධාන නගර වෙත බෙදාහැරීම: බස්නාහිර සහ මධ්‍යම පළාත්වලට පැය 24–48ක්.",
        "ta": "முக்கிய நகரங்களுக்கு விநியோகம்: மேல் மற்றும் மத்திய மாகாணங்களுக்கு 24–48 மணி நேரம்.",
    },
    "delivery_outstation_dispatch": {
        "en": "Outstation dispatch: 48 to 72 hours for Northern, Eastern and Southern provinces.",
        "si": "පිට පළාත් වෙත බෙදාහැරීම: උතුරු, නැගෙනහිර සහ දකුණු පළාත්වලට පැය 48–72ක්.",
        "ta": "வெளிமாவட்டங்களுக்கு விநியோகம்: வடக்கு, கிழக்கு மற்றும் தென் மாகாணங்களுக்கு 48–72 மணி நேரம்.",
    },
    "delivery_self_pickup": {
        "en": "Self-pickup: Central Warehouse pickup is available on weekdays.",
        "si": "ස්වයං ලබාගැනීම: මධ්‍යම ගබඩාවෙන් වැඩ කරන දිනවල භාණ්ඩ ලබාගත හැක.",
        "ta": "சுயமாகப் பெறுதல்: மத்திய கிடங்கிலிருந்து வேலை நாட்களில் பொருட்களைப் பெறலாம்.",
    },
    "warehouse_quality_message": {
        "en": "Every batch undergoes a shelf-life check before dispatch.",
        "si": "සෑම තොග කාණ්ඩයකම කල් ඉකුත් වීමේ දිනය බෙදාහැරීමට පෙර පරීක්ෂා කරනු ලැබේ.",
        "ta": "ஒவ்வொரு தொகுதியின் காலாவதித் தேதியும் அனுப்புவதற்கு முன் சரிபார்க்கப்படுகிறது.",
    },
    "supplier_assurance_description": {
        "en": "We source from verified suppliers and prepare every wholesale order for dependable business purchasing.",
        "si": "තහවුරු කළ සැපයුම්කරුවන්ගෙන් භාණ්ඩ ලබාගෙන, සෑම තොග ඇණවුමක්ම ව්‍යාපාරික මිලදී ගැනීම් සඳහා සූදානම් කරමු.",
        "ta": "சரிபார்க்கப்பட்ட விநியோகஸ்தர்களிடமிருந்து பொருட்களைப் பெற்று, ஒவ்வொரு மொத்த ஆர்டரையும் வணிக வாங்குதலுக்குத் தயாராக வைத்திருக்கிறோம்.",
    },
    "damaged_replacement_description": {
        "en": "Report damaged goods promptly through support. Our operations team reviews replacement requests outside the portal order lifecycle.",
        "si": "හානි වූ භාණ්ඩ ගැන වහාම සහාය අංශයට දැනුම් දෙන්න. අපගේ මෙහෙයුම් කණ්ඩායම පෝර්ටල් ඇණවුම් ක්‍රියාවලියෙන් පිටත ප්‍රතිස්ථාපන ඉල්ලීම් සමාලෝචනය කරයි.",
        "ta": "சேதமடைந்த பொருட்களை உடனடியாக ஆதரவிடம் தெரிவிக்கவும். மாற்றுக் கோரிக்கைகளை எங்கள் செயல்பாட்டுக் குழு போர்டல் ஆர்டர் செயல்முறைக்கு வெளியே பரிசீலிக்கும்.",
    },
    "batch_traceability_description": {
        "en": "Batch details are retained to support consistent quality follow-up after delivery.",
        "si": "බෙදාහැරීමෙන් පසුවත් තත්ත්වය අඛණ්ඩව පසු විපරම් කිරීමට කාණ්ඩ විස්තර සුරැකේ.",
        "ta": "விநியோகத்திற்குப் பிறகும் தரத்தைத் தொடர்ந்து கண்காணிக்க தொகுதி விவரங்கள் சேமிக்கப்படுகின்றன.",
    },
    "payment_disclaimer": {
        "en": "Payment will be arranged separately after order submission.",
        "si": "ඇණවුම ඉදිරිපත් කළ පසු ගෙවීම වෙනම සකස් කරනු ලැබේ.",
        "ta": "ஆர்டரை சமர்ப்பித்த பிறகு கட்டணம் தனியாக ஏற்பாடு செய்யப்படும்.",
    },
    "finance_contact_message": {
        "en": "Contact finance for payment terms.",
        "si": "ගෙවීම් කොන්දේසි සඳහා මූල්‍ය අංශය අමතන්න.",
        "ta": "கட்டண நிபந்தனைகளுக்காக நிதிப் பிரிவைத் தொடர்புகொள்ளவும்.",
    },
}


def default_values() -> dict[str, Any]:
    """Return defaults from the current application configuration.

    Reading these at call time keeps the service aligned with test overrides and
    deployment configuration while database values remain the runtime override.
    """

    def provider_configured(provider_id: str) -> bool:
        if provider_id == "azure-mai":
            return bool(settings.azure_mai_api_key or settings.azure_mai_use_entra_id)
        if provider_id == "google-gemini":
            return bool(settings.gemini_api_key)
        return False

    provider_catalog = image_provider_catalog(configured=provider_configured)
    allowed_models = [
        str(model["id"])
        for provider in provider_catalog
        for model in provider["models"]  # type: ignore[index]
    ]
    return {
        "buyer_maintenance_mode": False,
        "delivery_enabled": True,
        "free_delivery_enabled": True,
        "pickup_enabled": True,
        "delivery_headline": "Islandwide wholesale delivery",
        "delivery_free_threshold": 50000,
        "delivery_coverage": "We deliver to all 25 districts in Sri Lanka with reliable wholesale logistics.",
        "delivery_metro_dispatch": "Metro dispatch: 24 to 48 hours for Western & Central provinces.",
        "delivery_outstation_dispatch": "Outstation dispatch: 48 to 72 hours for Northern, Eastern & Southern provinces.",
        "delivery_self_pickup": "Self-pickup: Central Warehouse pickup available on weekdays.",
        "warehouse_quality_message": "Every batch undergoes a shelf-life check before dispatch.",
        "supplier_assurance_description": "We source from verified suppliers and prepare every wholesale order for dependable business purchasing.",
        "damaged_replacement_description": "Report damaged goods promptly through support. Our operations team reviews replacement requests outside the portal order lifecycle.",
        "batch_traceability_description": "Batch details are retained to support consistent quality follow-up after delivery.",
        "payment_disclaimer": "Payment will be arranged separately after order submission.",
        "finance_contact_message": "Contact finance for payment terms",
        "localized": DEFAULT_LOCALIZED_CONTENT,
        "support_mobile_enabled": True,
        "support_mobile_number": "+94 77 123 4567",
        "promo_banner_url": "",
        "promo_banner_link_url": "",
        "campaign_type": "promotional_offers",
        "promo_banner_active": False,
        "enable_inventory": settings.enable_inventory,
        "order_webhook_receiver_url": "",
        "outbox_flush_enabled": settings.outbox_flush_enabled,
        "outbox_flush_interval_seconds": settings.outbox_flush_interval_seconds,
        "outbox_flush_batch_size": settings.outbox_flush_batch_size,
        "idempotency_ttl_hours": settings.idempotency_ttl_hours,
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
        "image_enhancement_worker_enabled": settings.gemini_worker_enabled,
        "image_enhancement_prompt": DEFAULT_ENHANCEMENT_PROMPT,
        "image_enhancement_api_key_configured": image_provider_configured(settings.gemini_model),
        "image_enhancement_allowed_models": allowed_models,
        "image_enhancement_providers": provider_catalog,
    }


SETTING_DEFAULTS = default_values()


def valid_order_webhook_receiver_url(value: object) -> bool:
    if not isinstance(value, str) or len(value) > 2048:
        return False
    if not value:
        return True
    if not value.isascii() or any(ord(char) <= 32 or ord(char) == 127 for char in value):
        return False
    try:
        url = urlsplit(value)
        port = url.port
    except ValueError:
        return False
    return bool(
        url.scheme == "https"
        and url.hostname
        and url.username is None
        and url.password is None
        and not url.query
        and not url.fragment
        and "\\" not in value
        and (port is None or 1 <= port <= 65535)
    )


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
    "supplier_assurance_description": lambda value: (
        isinstance(value, str) and 10 <= len(value) <= 500
    ),
    "damaged_replacement_description": lambda value: (
        isinstance(value, str) and 10 <= len(value) <= 500
    ),
    "batch_traceability_description": lambda value: (
        isinstance(value, str) and 10 <= len(value) <= 500
    ),
    "payment_disclaimer": lambda value: isinstance(value, str) and 5 <= len(value) <= 500,
    "finance_contact_message": lambda value: isinstance(value, str) and 5 <= len(value) <= 300,
    "localized": lambda value: _valid_localized_content(value),
    "support_mobile_enabled": lambda value: isinstance(value, bool),
    "support_mobile_number": lambda value: (
        isinstance(value, str)
        and 7 <= len(value) <= 32
        and all(character.isdigit() or character in "+ -()" for character in value)
    ),
    "promo_banner_url": lambda value: (
        isinstance(value, str)
        and (
            value == ""
            or value.startswith("http://")
            or value.startswith("https://")
            or value.startswith("/")
        )
    ),
    "promo_banner_link_url": lambda value: (
        isinstance(value, str)
        and (
            value == ""
            or value.startswith("http://")
            or value.startswith("https://")
            or value.startswith("/")
        )
    ),
    "campaign_type": lambda value: (
        isinstance(value, str) and value in {"new_products", "promotional_offers"}
    ),
    "promo_banner_active": lambda value: isinstance(value, bool),
    "enable_inventory": lambda value: isinstance(value, bool),
    "order_webhook_receiver_url": valid_order_webhook_receiver_url,
    "outbox_flush_enabled": lambda value: isinstance(value, bool),
    "outbox_flush_interval_seconds": lambda value: isinstance(value, int) and 5 <= value <= 300,
    "outbox_flush_batch_size": lambda value: isinstance(value, int) and 1 <= value <= 100,
    "idempotency_ttl_hours": lambda value: isinstance(value, int) and 1 <= value <= 168,
    "image_enhancement_enabled": lambda value: isinstance(value, bool),
    "image_enhancement_model": lambda value: (
        isinstance(value, str) and _registered_image_model(value)
    ),
    "image_enhancement_output_size": lambda value: (
        isinstance(value, int) and value in {1024, 1200, 2048, 4096}
    ),
    "image_enhancement_quality": lambda value: isinstance(value, int) and 60 <= value <= 95,
    "image_enhancement_max_attempts": lambda value: isinstance(value, int) and 1 <= value <= 5,
    "image_enhancement_worker_enabled": lambda value: isinstance(value, bool),
    "image_enhancement_prompt": lambda value: isinstance(value, str) and 20 <= len(value) <= 4000,
}


def _registered_image_model(value: str) -> bool:
    try:
        image_provider_for_model(value)
        return True
    except ValueError:
        return False


def _valid_localized_content(value: Any) -> bool:
    if not isinstance(value, dict):
        return False
    for key in LOCALIZED_CONTENT_KEYS:
        entry = value.get(key)
        if not isinstance(entry, dict):
            return False
        for locale in ("en", "si", "ta"):
            text = entry.get(locale, "")
            if not isinstance(text, str) or len(text) > 500:
                return False
    return True


async def get_values(db: AsyncSession) -> dict[str, Any]:
    async def load_cached_presentation_values() -> dict[str, Any]:
        rows = (await db.execute(select(SystemSetting))).scalars().all()
        values = default_values()
        values.update({row.key: row.value_json for row in rows if row.key in values})
        localized_row = next((row for row in rows if row.key == "localized"), None)
        if localized_row is None and any(row.key in LOCALIZED_CONTENT_KEYS for row in rows):
            values["localized"] = {
                key: {"en": str(values[key]), "si": "", "ta": ""} for key in LOCALIZED_CONTENT_KEYS
            }
        secret_row = next((row for row in rows if row.key == "image_enhancement_api_key"), None)
        selected_model = str(values["image_enhancement_model"])
        selected_provider = image_provider_for_model(selected_model)
        decrypted_secret = decrypt_secret(str(secret_row.value_json)) if secret_row else None
        values["image_enhancement_api_key_configured"] = (
            bool(settings.azure_mai_api_key or settings.azure_mai_use_entra_id or decrypted_secret)
            if selected_provider.id == "azure-mai"
            else bool(settings.gemini_api_key or decrypted_secret)
        )
        return {key: value for key, value in values.items() if key not in LIVE_RUNTIME_KEYS}

    scope = _cache_scope(db)
    if scope is None:
        cached_values = await load_cached_presentation_values()
    else:
        cached_values = await _settings_cache.get_or_load(
            scope,
            load_cached_presentation_values,
        )

    live_rows = (
        (await db.execute(select(SystemSetting).where(SystemSetting.key.in_(LIVE_RUNTIME_KEYS))))
        .scalars()
        .all()
    )
    values = default_values()
    values.update(cached_values)
    values.update({row.key: row.value_json for row in live_rows})
    return values


async def get_gemini_api_key(db: AsyncSession) -> str:
    rows = (
        (
            await db.execute(
                select(SystemSetting).where(SystemSetting.key == "image_enhancement_api_key")
            )
        )
        .scalars()
        .all()
    )
    stored = decrypt_secret(str(rows[0].value_json)) if rows else None
    return stored or settings.gemini_api_key


async def buyer_writes_blocked(db: AsyncSession) -> bool:
    result = await db.execute(
        select(SystemSetting.value_json).where(SystemSetting.key == "buyer_maintenance_mode")
    )
    value = result.scalar_one_or_none()
    return bool(value) if value is not None else False


__all__ = [
    "DEFAULT_ENHANCEMENT_PROMPT",
    "SETTING_DEFAULTS",
    "SETTING_VALIDATORS",
    "SystemSetting",
    "buyer_writes_blocked",
    "default_values",
    "get_gemini_api_key",
    "get_values",
    "invalidate_settings_cache",
]
