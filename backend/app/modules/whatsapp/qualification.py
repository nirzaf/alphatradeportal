"""Short-lived scoped evidence, not a global launch flag. No I/O in accessors."""

import asyncio
import hmac
import json
import re
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime

from cryptography.hazmat.primitives import serialization

from app.platform.settings.config import Settings

from .flow_crypto import FlowKeyUnavailable, _load_key
from .provider import MetadataStatus, WhatsAppProviderClient


def evidence_scope(config: Settings) -> bytes:
    values = (
        config.environment,
        config.base_domain,
        config.release_sha,
        config.whatsapp_webhook_verify_token.get_secret_value(),
        config.whatsapp_phone_number_id,
        config.whatsapp_public_business_number,
        config.whatsapp_live_enabled,
        config.whatsapp_waba_id,
        config.whatsapp_graph_api_version,
        config.whatsapp_access_token.get_secret_value(),
        config.whatsapp_app_secret.get_secret_value(),
        config.whatsapp_flows_enabled,
        config.whatsapp_flow_private_key_file,
        config.whatsapp_flow_id,
        config.whatsapp_pilot_recipients.get_secret_value(),
        config.whatsapp_template_mappings.get_secret_value(),
    )
    return hmac.digest(
        config.runtime_settings_encryption_key.encode(),
        b"wa-qualification/v1\0" + json.dumps(values).encode(),
        "sha256",
    )


@dataclass(frozen=True)
class Evidence:
    scope: bytes = field(repr=False)
    expires_at: float
    checked_at: datetime
    status: MetadataStatus
    member: bool | None
    flow: bool | None
    public_number: str | None = None


_last: Evidence | None = None
_lock = asyncio.Lock()


def current_evidence(config: Settings) -> Evidence | None:
    if (
        config.whatsapp_configuration_issue is None
        and _last
        and _last.scope == evidence_scope(config)
        and _last.expires_at > time.monotonic()
    ):
        return _last
    return None


def public_contact_number(config: Settings) -> str | None:
    if not config.whatsapp_live_enabled:
        return None
    evidence = current_evidence(config)
    if evidence is None or not evidence.member:
        return None
    return evidence.public_number


def flow_checkout_available(config: Settings) -> bool:
    evidence = current_evidence(config)
    return bool(
        config.whatsapp_flow_configuration_valid and evidence and evidence.member and evidence.flow
    )


def _matches_flow(config, flow, registration):
    if not flow or not registration:
        return None
    owner = flow.get("whatsapp_business_account")
    health = flow.get("health_status")
    pem = registration.get("business_public_key")
    if not (
        isinstance(owner, dict)
        and owner.get("id") == config.whatsapp_waba_id
        and isinstance(health, dict)
        and health.get("can_send_message") == "AVAILABLE"
        and flow.get("id") == config.whatsapp_flow_id
        and flow.get("status") == "PUBLISHED"
        and flow.get("validation_errors") == []
        and flow.get("json_version") == "7.3"
        and flow.get("data_api_version") == "4.0"
        and flow.get("endpoint_uri")
        == f"https://api.{config.base_domain}/api/v1/webhooks/whatsapp/flows"
        and registration.get("business_public_key_signature_status") == "VALID"
        and isinstance(pem, str)
    ):
        return False
    try:
        key = _load_key(config.whatsapp_flow_private_key_file).public_key()
        provider_key = serialization.load_pem_public_key(pem.encode())
        encoding, fmt = serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo
        return hmac.compare_digest(
            key.public_bytes(encoding, fmt), provider_key.public_bytes(encoding, fmt)
        )
    except (ValueError, TypeError, FlowKeyUnavailable):
        return False


async def refresh_evidence(config: Settings, *, test_provider=None, fresh=False) -> Evidence | None:
    global _last
    if config.whatsapp_configuration_issue is not None:
        return None
    if test_provider is not None and (
        config.environment.lower() != "test" or test_provider.settings is not config
    ):
        raise ValueError("Invalid test evidence scope")
    async with _lock:
        current = current_evidence(config)
        if current and not fresh:
            return current
        scope, started = evidence_scope(config), time.monotonic()
        provider = test_provider or WhatsAppProviderClient(config)
        status, rows = await provider.account_metadata("phone_numbers")
        member = (
            None
            if status != "not_verified"
            else sum(
                isinstance(row, dict) and row.get("id") == config.whatsapp_phone_number_id
                for row in rows
            )
            == 1
        )
        flow = None
        if member and config.whatsapp_flows_enabled:
            document, key = await provider.flow_evidence()
            flow = await asyncio.to_thread(_matches_flow, config, document, key)
        public_number = None
        configured_number = config.whatsapp_public_business_number
        if member and configured_number:
            row = next(
                row
                for row in rows
                if isinstance(row, dict) and row.get("id") == config.whatsapp_phone_number_id
            )
            display_number = row.get("display_phone_number")
            if (
                isinstance(display_number, str)
                and re.sub(r"[ ()-]", "", display_number) == configured_number
            ):
                public_number = configured_number
        _last = Evidence(
            scope, started + 60, datetime.now(UTC), status, member, flow, public_number
        )
        return current_evidence(config)
