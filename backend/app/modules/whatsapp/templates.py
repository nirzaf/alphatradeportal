"""Resolve a channel purpose against reviewed mappings and complete Meta metadata.

Only positional, body-only templates are supported. Never infer an approved
translation, follow Meta's next URL, retain example values, or cache rendered text.
"""

import asyncio
import hashlib
import hmac
import json
import re
import time
from dataclasses import dataclass, field
from typing import Annotated, Literal

from pydantic import Field, StringConstraints, ValidationError

from app.platform.settings.config import Settings

from .provider import MetadataStatus, WhatsAppProviderClient
from .schemas import Payload, TemplateMessage

Locale = Literal["en", "ta", "si"]
Purpose = Literal[
    "submitted",
    "approved",
    "rejected",
    "processing",
    "dispatched",
    "delivered",
    "cancelled",
    "marketing_promotion",
    "pilot_test",
]
Name = Annotated[str, StringConstraints(pattern=r"^[a-z0-9_]{1,128}$")]
Language = Annotated[str, StringConstraints(pattern=r"^[a-z]{2,3}(?:_[A-Z]{2})?$")]
Variable = Literal[
    "order_reference", "order_status", "portal_link", "promotion_caption", "promotion_link"
]
_UNAVAILABLE = "WA_TEMPLATE_UNAVAILABLE"


class TemplateMapping(Payload):
    name: Name
    language: Language
    category: Literal["UTILITY", "MARKETING"]
    variables: Annotated[tuple[Variable, ...], Field(max_length=3)]


class TemplateMappings(Payload):
    version: Annotated[int, Field(strict=True, ge=1, le=2147483647)]
    purposes: dict[Purpose, dict[Locale, TemplateMapping]]


def _unique_pairs(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError(_UNAVAILABLE)
    return result


def configured_mappings(config: Settings) -> TemplateMappings:
    raw = config.whatsapp_template_mappings.get_secret_value()
    try:
        if not raw or len(raw.encode()) > 16384:
            raise ValueError
        mappings = TemplateMappings.model_validate(json.loads(raw, object_pairs_hook=_unique_pairs))
        seen: set[tuple[str, str]] = set()
        for purpose, locales in mappings.purposes.items():
            marketing = purpose == "marketing_promotion"
            allowed = (
                {"promotion_caption", "promotion_link"}
                if marketing
                else {"order_reference", "order_status", "portal_link"}
            )
            if purpose == "pilot_test":
                allowed = set()
            for locale, mapping in locales.items():
                key = (mapping.name, mapping.language)
                if (
                    key in seen
                    or mapping.language.split("_")[0] != locale
                    or mapping.category != ("MARKETING" if marketing else "UTILITY")
                    or not set(mapping.variables) <= allowed
                    or len(set(mapping.variables)) != len(mapping.variables)
                ):
                    raise ValueError
                seen.add(key)
        if not seen:
            raise ValueError
        return mappings
    except (ValueError, RecursionError):
        raise ValueError(_UNAVAILABLE) from None


class TemplateSelection(TemplateMapping):
    mapping_version: int
    body_digest: str

    def render(self, canonical_values: dict[str, str]) -> TemplateMessage:
        try:
            return TemplateMessage(
                name=self.name,
                language=self.language,
                body_parameters=tuple(canonical_values[key] for key in self.variables),
            )
        except (KeyError, ValidationError):
            raise ValueError(_UNAVAILABLE) from None


@dataclass(frozen=True, slots=True)
class ApprovedBody:
    name: str
    language: str
    category: str
    parameter_count: int
    body_digest: str
    # Only static, approved pilot text may be displayed for explicit review.
    static_text: str | None = field(default=None, repr=False)


def _approved_body(record: dict) -> ApprovedBody | None:
    components = record.get("components")
    if (
        record.get("status") != "APPROVED"
        or record.get("category") not in ("UTILITY", "MARKETING")
        or record.get("parameter_format") != "POSITIONAL"
        or not isinstance(components, list)
        or len(components) != 1
        or not isinstance(components[0], dict)
        or components[0].get("type") != "BODY"
    ):
        return None
    body = components[0].get("text")
    if not isinstance(body, str) or not 1 <= len(body) <= 1024:
        return None
    param = r"\{\{([1-9])\}\}"
    slots = re.findall(param, body)
    if slots != [str(i) for i in range(1, len(slots) + 1)] or re.search(
        r"[{}]", re.sub(param, "", body)
    ):
        return None
    return ApprovedBody(
        record["name"],
        record["language"],
        record["category"],
        len(slots),
        hashlib.sha256(body.encode()).hexdigest(),
        body if not slots else None,
    )


@dataclass(frozen=True, slots=True)
class TemplateInventorySnapshot:
    status: MetadataStatus
    items: tuple[ApprovedBody, ...]
    scope: bytes
    expires_at: float


def _scope(config: Settings) -> bytes:
    # Rotating the credential or changing mappings cannot reuse earlier evidence.
    values = (
        config.whatsapp_waba_id,
        config.whatsapp_phone_number_id,
        config.whatsapp_graph_api_version,
        config.whatsapp_access_token.get_secret_value(),
        config.whatsapp_template_mappings.get_secret_value(),
    )
    return hmac.digest(
        config.runtime_settings_encryption_key.encode(),
        b"wa-template-inventory\0" + json.dumps(values, separators=(",", ":")).encode(),
        "sha256",
    )


_cached: TemplateInventorySnapshot | None = None
_lock = asyncio.Lock()


def current_inventory(config: Settings) -> TemplateInventorySnapshot | None:
    if (
        _cached
        and _cached.scope == _scope(config)
        and _cached.expires_at > time.monotonic()
        and config.whatsapp_configuration_issue is None
    ):
        return _cached
    return None


async def template_inventory(
    config: Settings, *, test_provider: WhatsAppProviderClient | None = None, fresh: bool = False
) -> TemplateInventorySnapshot:
    global _cached
    scope = _scope(config)
    if config.whatsapp_configuration_issue is not None:
        return TemplateInventorySnapshot("not_configured", (), scope, 0)
    if test_provider is not None and (
        config.environment.lower() != "test" or test_provider.settings is not config
    ):
        raise ValueError(_UNAVAILABLE)
    async with _lock:
        if (
            test_provider is None
            and not fresh
            and _cached
            and _cached.scope == scope
            and _cached.expires_at > time.monotonic()
        ):
            return _cached
        provider = test_provider or WhatsAppProviderClient(config)
        status, records = await provider.account_metadata("message_templates")
        items = {}
        for record in records:
            if (
                not isinstance(record, dict)
                or not isinstance(record.get("name"), str)
                or not isinstance(record.get("language"), str)
            ):
                continue
            if not re.fullmatch(r"[a-z0-9_]{1,128}", record["name"]) or not re.fullmatch(
                r"[a-z]{2,3}(?:_[A-Z]{2})?", record["language"]
            ):
                continue
            key = (record["name"], record["language"])
            items[key] = None if key in items else _approved_body(record)
        snapshot = TemplateInventorySnapshot(
            status, tuple(v for v in items.values() if v is not None), scope, time.monotonic() + 60
        )
        if test_provider is None:
            _cached = snapshot
        return snapshot


class MappingCheck(Payload):
    name: Name
    language: Language
    purpose: Purpose
    status: Literal["matched", "unavailable", "mismatch"]


def mapping_checks(
    config: Settings, inventory: TemplateInventorySnapshot
) -> list[MappingCheck] | None:
    """Report only validated public identifiers, never provider bodies or examples."""
    if (
        config.whatsapp_configuration_issue
        or inventory.status != "not_verified"
        or inventory.scope != _scope(config)
        or inventory.expires_at <= time.monotonic()
    ):
        return None
    try:
        mappings = configured_mappings(config)
    except ValueError:
        return []
    approved = {(item.name, item.language): item for item in inventory.items}
    checks = []
    for purpose, locales in mappings.purposes.items():
        for mapping in locales.values():
            item = approved.get((mapping.name, mapping.language))
            diagnostic = MappingCheck(
                name=mapping.name,
                language=mapping.language,
                purpose=purpose,
                status="unavailable"
                if item is None
                else "matched"
                if _matches(mapping, item)
                else "mismatch",
            )
            checks.append(diagnostic)
    return checks


def _matches(mapping: TemplateMapping, item: ApprovedBody) -> bool:
    return (item.name, item.language, item.category, item.parameter_count) == (
        mapping.name,
        mapping.language,
        mapping.category,
        len(mapping.variables),
    )


def select_template(
    config: Settings, inventory: TemplateInventorySnapshot, *, purpose: str, locale: str
) -> TemplateSelection:
    if (
        config.whatsapp_configuration_issue is not None
        or inventory.status != "not_verified"
        or inventory.scope != _scope(config)
        or inventory.expires_at <= time.monotonic()
    ):
        raise ValueError(_UNAVAILABLE)
    mappings = configured_mappings(config)
    for configured_purpose, locales in mappings.purposes.items():
        if configured_purpose != purpose:
            continue
        for language, mapping in locales.items():
            if language != locale:
                continue
            for item in inventory.items:
                if _matches(mapping, item):
                    return TemplateSelection(
                        **mapping.model_dump(),
                        mapping_version=mappings.version,
                        body_digest=item.body_digest,
                    )
    raise ValueError(_UNAVAILABLE)
