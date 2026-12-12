"""Encrypted, versioned WhatsApp controls. Only the deployed process can open the outer gates."""

import hashlib
import hmac
import json
import re
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from contextvars import ContextVar
from datetime import datetime
from typing import Literal

from pydantic import AwareDatetime, Field, SecretStr
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.orders.public import OrderStatusHistory
from app.platform.database.database import async_session
from app.platform.observability.redaction import channel_secrets
from app.platform.settings.config import Settings, settings
from app.platform.settings.runtime_values import get_runtime_value
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

from .models import (
    WhatsAppCheckoutIntent,
    WhatsAppInboundEvent,
    WhatsAppOrderAttribution,
    WhatsAppOutbox,
)
from .qualification import evidence_scope, refresh_evidence
from .schemas import Payload
from .templates import configured_mappings, select_template, template_inventory

KEY = "whatsapp_control_secret"
Mode = Literal["disabled", "pilot", "live"]
_version: ContextVar[int] = ContextVar("whatsapp_version", default=-1)
_context: ContextVar[Settings | None] = ContextVar("whatsapp", default=None)
PURPOSES = {
    "submitted",
    "approved",
    "rejected",
    "processing",
    "dispatched",
    "delivered",
    "cancelled",
    "pilot_test",
}
LOCALES = {"en", "ta", "si"}


class Connection(Payload):
    waba_id: str = Field(pattern=r"^[1-9][0-9]{0,31}$")
    phone_number_id: str = Field(pattern=r"^[1-9][0-9]{0,31}$")
    public_number: str = Field(pattern=r"^\+[1-9][0-9]{1,14}$")
    access_token: SecretStr = Field(min_length=16, max_length=4096)
    app_secret: SecretStr = Field(min_length=16, max_length=512)
    verify_token: SecretStr = Field(min_length=16, max_length=512)
    recipients: SecretStr = Field(max_length=1600)
    mappings: str = Field(max_length=16384, repr=False)


class Control(Payload):
    purpose: Literal["wa-control-v1"] = "wa-control-v1"
    version: int = Field(ge=1)
    connection: Connection
    mode: Mode
    changed_at: AwareDatetime
    pilot_since: AwareDatetime | None = None
    release: str
    approved_scope: str = ""
    expires: int = 0


def seal(control: Control) -> str:
    connection = control.connection
    data = control.model_dump(mode="json")
    for key in ("access_token", "app_secret", "verify_token", "recipients"):
        data["connection"][key] = getattr(connection, key).get_secret_value()
    if not settings.runtime_settings_encryption_key.strip():
        raise ValueError("WA_CONTROL_UNREADABLE")
    return encrypt_secret("wa-control-v1:" + json.dumps(data))


async def load_control(db: AsyncSession) -> Control | None:
    raw = await get_runtime_value(db, KEY)
    if raw is None:
        return None
    clear = decrypt_secret(raw) if isinstance(raw, str) else None
    if (
        not clear
        or not clear.startswith("wa-control-v1:")
        or not settings.runtime_settings_encryption_key.strip()
    ):
        raise ValueError("WA_CONTROL_UNREADABLE")
    try:
        return Control.model_validate_json(clear.removeprefix("wa-control-v1:"))
    except ValueError:
        raise ValueError("WA_CONTROL_UNREADABLE") from None


async def store_control(db: AsyncSession, control: Control, actor: int) -> None:
    # The fixed Super Admin route serializes changes through the exclusive policy lock.
    await db.execute(
        text("""
        INSERT INTO system_settings (key,value,updated_by,updated_at)
        VALUES (:key,CAST(:sealed AS json),:actor,clock_timestamp())
        ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by,
          updated_at=EXCLUDED.updated_at
        """),
        {"key": KEY, "sealed": json.dumps(seal(control)), "actor": actor},
    )


def pilot_config(connection: Connection) -> Settings:
    return settings.model_copy(
        update={
            "whatsapp_enabled": True,
            "whatsapp_live_enabled": False,
            "whatsapp_marketing_enabled": False,
            "whatsapp_waba_id": connection.waba_id,
            "whatsapp_phone_number_id": connection.phone_number_id,
            "whatsapp_public_business_number": connection.public_number,
            "whatsapp_access_token": connection.access_token,
            "whatsapp_app_secret": connection.app_secret,
            "whatsapp_webhook_verify_token": connection.verify_token,
            "whatsapp_pilot_recipients": connection.recipients,
            "whatsapp_template_mappings": SecretStr(connection.mappings),
        }
    )


def review_id(control: Control) -> str:
    # A review ID is public to the elevated owner. It is not a bearer credential.
    return hashlib.sha256(
        evidence_scope(pilot_config(control.connection))
        + f":{control.release}:{control.pilot_since}".encode()
    ).hexdigest()


def approval_expiry(control: Control) -> int:
    # The host owner sets this only after checking the business, app, billing,
    # consent, three-language pilot, inventory, tracking and recovery evidence.
    value = settings.whatsapp_owner_approval.get_secret_value()
    match = re.fullmatch(r"([a-f0-9]{64}):([0-9]{10})", value)
    if (
        not settings.whatsapp_live_enabled
        or not settings.whatsapp_enabled
        or not match
        or not control.pilot_since
        or control.release != settings.release_sha
        or not re.fullmatch(r"[0-9a-f]{40}", control.release)
        or not hmac.compare_digest(match[1], review_id(control))
    ):
        return 0
    expires = int(match[2])
    return expires if time.time() < expires <= control.pilot_since.timestamp() + 7 * 86400 else 0


async def receipts(db: AsyncSession, control: Control) -> tuple[datetime | None, bool, bool, bool]:
    if not control.pilot_since or control.release != settings.release_sha:
        return None, False, False, False
    config = pilot_config(control.connection)
    number = config.whatsapp_phone_number_id
    since = control.pilot_since
    messages = select(func.max(WhatsAppInboundEvent.received_at)).where(
        WhatsAppInboundEvent.phone_number_id == number,
        WhatsAppInboundEvent.received_at >= since,
        WhatsAppInboundEvent.provider_at >= since,
        WhatsAppInboundEvent.outcome == "recorded",
        WhatsAppInboundEvent.event_type == "message",
    )
    delivered = select(WhatsAppOutbox).where(
        WhatsAppOutbox.phone_number_id == number,
        WhatsAppOutbox.due_at >= since,
        WhatsAppOutbox.provider_message_id.is_not(None),
        WhatsAppOutbox.status.in_(("delivered", "read")),
    )
    pilot = await db.scalar(
        delivered.where(
            WhatsAppOutbox.purpose == "pilot_test",
            WhatsAppOutbox.payload_digest.startswith(evidence_scope(config).hex()[:24]),
        )
        .order_by(WhatsAppOutbox.due_at.desc())
        .limit(1)
    )
    if not pilot or not pilot.link_id:
        return await db.scalar(messages), False, False, False
    inbound = await db.scalar(
        messages.where(WhatsAppInboundEvent.conversation_id == pilot.conversation_id)
    )
    orders = (
        select(WhatsAppOrderAttribution.order_id)
        .join(
            WhatsAppCheckoutIntent,
            WhatsAppCheckoutIntent.id == WhatsAppOrderAttribution.checkout_intent_id,
        )
        .where(
            WhatsAppCheckoutIntent.link_id == pilot.link_id,
            WhatsAppCheckoutIntent.conversation_id == pilot.conversation_id,
            WhatsAppOrderAttribution.created_at >= since,
            WhatsAppCheckoutIntent.order_id == WhatsAppOrderAttribution.order_id,
        )
    )
    # The provider receipt must be for a transition of the same attributed order.
    # Use the same bounded delivery identity as the order writer, even after
    # transport ciphertext has been erased on delivery.
    histories = await db.scalars(
        select(OrderStatusHistory.id)
        .where(OrderStatusHistory.order_id.in_(orders), OrderStatusHistory.created_at >= since)
        .order_by(OrderStatusHistory.id.desc())
        .limit(100)
    )
    keys = [order_delivery_key(history, pilot.link_id) for history in histories]
    notified = await db.scalar(
        delivered.where(
            WhatsAppOutbox.link_id == pilot.link_id,
            WhatsAppOutbox.purpose == "order_updates",
            WhatsAppOutbox.delivery_key.in_(keys),
        ).limit(1)
    )
    return inbound, True, bool(keys), bool(notified)


def order_delivery_key(history_id, link_id):
    return hashlib.sha256(f"order-update:{history_id}:{link_id}".encode()).hexdigest()


async def check_provider(config: Settings, *, fresh: bool):
    sensitive = channel_secrets.set(secrets_for(config))
    try:
        evidence = await refresh_evidence(config, fresh=fresh)
        inventory = await template_inventory(config, fresh=fresh)
    finally:
        channel_secrets.reset(sensitive)
    valid = False
    try:
        mappings = configured_mappings(config)
        for purpose, locales in mappings.purposes.items():
            for locale in locales:
                select_template(config, inventory, purpose=purpose, locale=locale)
        valid = set(mappings.purposes) == PURPOSES and all(
            set(v) == LOCALES for v in mappings.purposes.values()
        )
    except ValueError:
        pass
    return evidence, inventory, valid


def verified(config: Settings, evidence, templates_ok: bool) -> bool:
    return bool(
        evidence
        and evidence.member
        and evidence.public_number == config.whatsapp_public_business_number
        and evidence.expires_at > time.monotonic()
        and templates_ok
        and (not config.whatsapp_flows_enabled or evidence.flow)
    )


def current(fallback: Settings) -> Settings:
    return _context.get() or fallback


def disabled() -> Settings:
    return settings.model_copy(
        update={
            "whatsapp_enabled": False,
            "whatsapp_live_enabled": False,
            "whatsapp_marketing_enabled": False,
        }
    )


async def resolve_control(control: Control | None, *, check_live: bool = True) -> Settings:
    if control is None:
        return settings
    if (
        not settings.whatsapp_enabled
        or control.mode == "disabled"
        or control.release != settings.release_sha
        or not control.pilot_since
    ):
        return disabled()
    config = pilot_config(control.connection)
    if control.mode == "pilot":
        return config
    expires = approval_expiry(control)
    if not expires or expires != control.expires or control.approved_scope != review_id(control):
        return disabled()
    # Local receipt capture and transaction-owned order events do not call Meta.
    # The worker always verifies provider evidence before processing or sending.
    live = config.model_copy(update={"whatsapp_live_enabled": True})
    live._whatsapp_authorized_until = expires
    if check_live:
        evidence, inventory, valid = await check_provider(live, fresh=False)
        if evidence is None or not verified(live, evidence, valid):
            return disabled()
        live._whatsapp_authorized_until = min(
            expires, time.time() + min(inventory.expires_at, evidence.expires_at) - time.monotonic()
        )
    return live


async def read_control() -> Control | None:
    async with async_session() as db:
        return await load_control(db)


async def order_config(db: AsyncSession, fallback: Settings) -> Settings:
    if _context.get() is not None or not fallback.whatsapp_enabled:
        return current(fallback)
    try:
        saved = await load_control(db)
        return await resolve_control(saved, check_live=False) if saved else fallback
    except ValueError:
        return disabled()


def secrets_for(config: Settings) -> tuple[str, ...]:
    return tuple(
        x.get_secret_value()
        for x in (
            config.whatsapp_access_token,
            config.whatsapp_app_secret,
            config.whatsapp_webhook_verify_token,
        )
    )


@asynccontextmanager
async def channel_context(*, check_live: bool = True) -> AsyncIterator[None]:
    if not settings.whatsapp_enabled:
        yield
        return
    version = -1
    try:
        control = await read_control()
        config = await resolve_control(control, check_live=check_live)
        version = control.version if control else 0
    except ValueError:
        config = disabled()
    token = _context.set(config)
    stamp = _version.set(version)
    sensitive = channel_secrets.set(secrets_for(config))
    try:
        yield
    finally:
        channel_secrets.reset(sensitive)
        _version.reset(stamp)
        _context.reset(token)


async def bind_channel() -> AsyncIterator[None]:
    async with channel_context(check_live=False):
        yield


async def still_current(db: AsyncSession) -> bool:
    config = _context.get()
    if config is None:
        return True
    try:
        control = await load_control(db)
    except ValueError:
        return False
    if not control:
        return _version.get() == 0
    return bool(
        control.version == _version.get()
        and control.mode != "disabled"
        and control.release == settings.release_sha
        and config.whatsapp_configuration_issue is None
        and (control.mode == "live") == config.whatsapp_live_enabled
        and (control.mode != "live" or approval_expiry(control) == control.expires > 0)
    )


async def dispatch_current() -> bool:
    if _context.get() is None:
        return True
    async with async_session() as db:
        return await still_current(db)
