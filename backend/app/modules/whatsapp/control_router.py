"""Fixed Super Admin control plane. No customer messages or Graph writes."""

from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import User
from app.platform.auth.access import (
    RecentSuperAdmin,
    SuperAdmin,
    require_recent_super_admin,
    require_super_admin,
)
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.auth.normal_session import lock_normal_session, recheck_normal_session
from app.platform.auth.policy import policy_lock
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.observability.audit import record_event
from app.platform.settings.config import settings

from . import control as controls
from .schemas import Payload
from .templates import configured_mappings

router = APIRouter(prefix="/api/v1/super-admin/whatsapp", tags=["super-admin"])
ReadDb = Annotated[AsyncSession, Depends(get_db)]
WriteDb = Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")]


class WhatsAppSettingsChange(Payload):
    action: Literal["save", "pilot", "disable", "live"]
    expected_version: int = Field(ge=0, strict=True)
    confirmation: str = Field(max_length=24)
    connection: controls.Connection | None = None


class WhatsAppSettingsStatus(Payload):
    mode: controls.Mode
    version: int
    encryption_ready: bool
    deployment_enabled: bool
    release_matches: bool
    phone_suffix: str | None
    pilot_size: int
    signed_message_at: datetime | None
    pilot_delivered: bool
    order_confirmed: bool
    notification_delivered: bool
    review_id: str | None
    owner_approved_until: datetime | None
    checked_at: datetime | None = None
    number_verified: bool | None = None
    templates_verified: bool | None = None
    provider_status: str | None = None
    approved_utilities: list[str] = Field(default_factory=list)
    flow_verified: bool | None = None
    mappings: str


async def _read(db):
    try:
        return await controls.load_control(db)
    except ValueError:
        raise HTTPException(503, detail="WHATSAPP_SETTINGS_UNREADABLE") from None


async def _status(db, control, result=None):
    config = controls.pilot_config(control.connection) if control else None
    inbound, delivered, order, notification = (
        await controls.receipts(db, control) if control else (None, False, False, False)
    )
    expiry = controls.approval_expiry(control) if control else 0
    evidence, inventory, valid = result or (None, None, None)
    return WhatsAppSettingsStatus(
        mode=control.mode if control else "disabled",
        version=control.version if control else 0,
        encryption_ready=bool(settings.runtime_settings_encryption_key.strip()),
        deployment_enabled=settings.whatsapp_enabled,
        release_matches=bool(control and control.release == settings.release_sha),
        phone_suffix=control.connection.public_number[-4:] if control else None,
        pilot_size=len(
            set(
                x.strip()
                for x in control.connection.recipients.get_secret_value().split(",")
                if x.strip()
            )
        )
        if control
        else 0,
        signed_message_at=inbound,
        pilot_delivered=delivered,
        order_confirmed=order,
        notification_delivered=notification,
        review_id=controls.review_id(control) if control and control.pilot_since else None,
        owner_approved_until=datetime.fromtimestamp(expiry, UTC) if expiry else None,
        mappings=control.connection.mappings if control else "",
        checked_at=evidence.checked_at if evidence else None,
        number_verified=_member(config, evidence) if result else None,
        flow_verified=evidence.flow if evidence else None,
        provider_status=evidence.status if evidence else None,
        templates_verified=valid,
        approved_utilities=[
            f"{row.name} ({row.language})" for row in inventory.items if row.category == "UTILITY"
        ]
        if inventory
        else [],
    )


def _private(identity, response):
    response.headers["Cache-Control"] = "no-store"
    if identity.get("support_session_id"):
        raise HTTPException(403, detail="INSUFFICIENT_PERMISSION")


@router.get("")
async def whatsapp_settings(
    admin: SuperAdmin, identity: CurrentIdentity, db: ReadDb, response: Response
) -> WhatsAppSettingsStatus:
    _private(identity, response)
    await recheck_normal_session(identity, db)
    return await _status(db, await _read(db))


def _member(config, evidence):
    return bool(
        evidence
        and evidence.member
        and evidence.public_number == config.whatsapp_public_business_number
    )


async def _probe(db, admin, identity, control):
    if not control:
        raise HTTPException(409, detail="WHATSAPP_CONFIGURATION_REQUIRED")
    config = controls.pilot_config(control.connection)
    if control.mode == "live":
        config = await controls.resolve_control(control, check_live=False)
    if config.whatsapp_configuration_issue:
        raise HTTPException(409, detail="WHATSAPP_CONFIGURATION_INVALID")
    # Release the fixed-plane lock before network I/O. The actor may be expired
    # by rollback, so keep only the immutable identity for the second check.
    actor_id = admin.id
    await db.rollback()
    result = await controls.check_provider(config, fresh=True)
    await policy_lock(db, exclusive=True)
    await lock_normal_session(identity, db)
    actor = await db.get(User, actor_id, populate_existing=True, with_for_update={"read": True})
    if (
        not actor
        or actor.auth_user_id != identity.get("sub")
        or actor.status != "active"
        or actor.password_change_required
    ):
        raise HTTPException(403, detail="INSUFFICIENT_PERMISSION")
    await require_super_admin(actor, identity, db)
    await require_recent_super_admin(actor, identity)
    current = await _read(db)
    if current != control:
        raise HTTPException(409, detail="WHATSAPP_CONFIGURATION_CHANGED")
    await recheck_normal_session(identity, db)
    return result


@router.post("/check")
async def check_whatsapp_settings(
    admin: RecentSuperAdmin, identity: CurrentIdentity, db: ReadDb, response: Response
) -> WhatsAppSettingsStatus:
    _private(identity, response)
    control = await _read(db)
    return await _status(db, control, await _probe(db, admin, identity, control))


def _validate(connection):
    if not connection:
        raise HTTPException(422, detail="INPUT_INVALID")
    config = controls.pilot_config(connection)
    secrets = controls.secrets_for(config)
    if (
        config.whatsapp_configuration_issue
        or len(set(secrets)) != 3
        or any(
            not x.isascii() or any(c.isspace() or not c.isprintable() for c in x) for x in secrets
        )
    ):
        raise HTTPException(422, detail="WHATSAPP_CONFIGURATION_INVALID")
    if connection.mappings:
        try:
            mappings = configured_mappings(config)
            if not set(mappings.purposes) <= controls.PURPOSES:
                raise ValueError
        except ValueError:
            raise HTTPException(422, detail="WHATSAPP_TEMPLATES_INVALID") from None
    return connection


@router.patch("")
async def change_whatsapp_settings(
    body: WhatsAppSettingsChange,
    admin: RecentSuperAdmin,
    identity: CurrentIdentity,
    db: WriteDb,
    response: Response,
) -> WhatsAppSettingsStatus:
    _private(identity, response)
    actor_id = admin.id
    await lock_normal_session(identity, db)
    previous = await _read(db)
    version = previous.version if previous else 0
    if version != body.expected_version:
        raise HTTPException(409, detail="WHATSAPP_CONFIGURATION_CHANGED")
    action = body.action
    if body.confirmation != action.upper() or (action != "save" and body.connection):
        raise HTTPException(422, detail="INPUT_INVALID")
    if action == "save":
        if previous and previous.mode != "disabled":
            raise HTTPException(409, detail="WHATSAPP_DISABLE_FIRST")
        connection = _validate(body.connection)
    elif previous:
        connection = previous.connection
    else:
        raise HTTPException(409, detail="WHATSAPP_CONFIGURATION_REQUIRED")
    result = None
    expiry = 0
    if action in ("pilot", "live"):
        if (
            not previous
            or previous.mode != ("disabled" if action == "pilot" else "pilot")
            or not settings.whatsapp_enabled
            or not connection.recipients.get_secret_value().strip()
        ):
            raise HTTPException(409, detail="WHATSAPP_PILOT_REQUIRED")
        result = await _probe(db, admin, identity, previous)
        config = controls.pilot_config(connection)
        evidence, _, valid = result
        if not _member(config, evidence):
            raise HTTPException(409, detail="WHATSAPP_NUMBER_UNVERIFIED")
        if action == "live":
            expiry = controls.approval_expiry(previous)
            if (
                not expiry
                or not controls.verified(config, evidence, valid)
                or not all(await controls.receipts(db, previous))
            ):
                raise HTTPException(409, detail="WHATSAPP_EVIDENCE_REQUIRED")
    now = datetime.now(UTC)
    control = controls.Control(
        version=version + 1,
        connection=connection,
        mode=action if action in ("pilot", "live") else "disabled",
        changed_at=now,
        pilot_since=now
        if action == "pilot"
        else previous.pilot_since
        if previous and expiry
        else None,
        release=settings.release_sha,
        expires=expiry,
        approved_scope=controls.review_id(previous) if previous and expiry else "",
    )
    await recheck_normal_session(identity, db)
    await controls.store_control(db, control, actor_id)
    await record_event(
        db,
        event_type="whatsapp_settings_changed",
        actor_id=actor_id,
        target_type="system_settings",
        target_id=controls.KEY,
        previous={"version": version},
        new={"mode": control.mode, "version": control.version, "action": action},
    )
    return await _status(db, control, result)
