"""Permissioned read-only diagnostics for the configured WhatsApp account."""

import asyncio
import hashlib
import re
import time
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import Field, StringConstraints
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.orders.public import Order
from app.platform.auth.access import Admin, require_role
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.auth.normal_session import recheck_normal_session
from app.platform.auth.policy import current_policy, policy_lock, require_permissions
from app.platform.database.database import async_session, get_commit_before_response_db, get_db
from app.platform.observability.audit import record_event
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

from .authority import linked_buyer_authority
from .models import (
    WhatsAppAction,
    WhatsAppBuyerLink,
    WhatsAppConversation,
    WhatsAppMessage,
    WhatsAppOrderAttribution,
    WhatsAppOutbox,
)
from .provider import WhatsAppProviderClient
from .schemas import Payload, TextMessage

router = APIRouter(prefix="/api/v1/admin/whatsapp", tags=["admin"])
ReadDb = Annotated[AsyncSession, Depends(get_db)]
WriteDb = Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")]
Status = Literal[
    "disabled",
    "not_configured",
    "not_verified",
    "ready",
    "reauthorization_required",
    "permission_missing",
    "provider_unavailable",
]


class ConnectionStatus(Payload):
    status: Status
    pilot: bool
    phone_belongs_to_account: bool | None = None
    checked_at: datetime | None = None


class TemplateMetadata(Payload):
    name: str
    language: str
    category: Literal["UTILITY", "MARKETING", "AUTHENTICATION"]
    status: Literal["APPROVED"] = "APPROVED"


class TemplateInventory(Payload):
    status: Status
    items: list[TemplateMetadata]
    checked_at: datetime | None = None


class ChannelOrderAggregate(Payload):
    status: str
    orders: int
    order_value: Decimal


class ChannelAnalytics(Payload):
    since: datetime
    until: datetime
    buyers: int
    order_statuses: list[ChannelOrderAggregate]


class InboxConversation(Payload):
    id: UUID
    sender: str | None
    locale: str
    last_activity_at: datetime
    human_mode: bool
    assignee_id: int | None
    version: int


class InboxMessage(Payload):
    id: UUID
    direction: str
    message_type: str
    status: str
    created_at: datetime
    content: str | None


class ModeChange(Payload):
    human_mode: bool
    expected_version: Annotated[int, Field(ge=1)]


class StaffReply(Payload):
    operation_id: UUID
    expected_version: Annotated[int, Field(ge=1)]
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class StaffReplyReceipt(Payload):
    reference: UUID
    status: str


def _conversation_summary(row: WhatsAppConversation) -> InboxConversation:
    sender = decrypt_secret(row.sender_ciphertext)
    return InboxConversation(
        id=row.id,
        sender="••••" + sender[-4:] if sender else None,
        locale=row.locale,
        last_activity_at=row.last_activity_at,
        human_mode=row.human_mode,
        assignee_id=row.assignee_id,
        version=row.version,
    )


_cache: dict[str, tuple[float, ConnectionStatus | TemplateInventory]] = {}
_checks = {"phone_numbers": asyncio.Lock(), "message_templates": asyncio.Lock()}


async def _authorize(
    admin: Admin, identity: CurrentIdentity, db: AsyncSession, *extra: str
) -> None:
    if identity.get("support_session_id"):
        raise HTTPException(403, detail="INSUFFICIENT_PERMISSION")
    await policy_lock(db)
    await recheck_normal_session(identity, db)
    policy = await current_policy(admin, db, refresh=True)
    if policy["user"] is None or policy["user"].status != "active":
        raise HTTPException(403, detail="ACCESS_POLICY_INVALID")
    await require_role("admin")(policy["user"], identity, db)
    await require_permissions(admin, db, "business.settings.manage", *extra)


def _configuration_status() -> Status:
    if not settings.whatsapp_enabled:
        return "disabled"
    return "not_configured" if settings.whatsapp_configuration_issue else "not_verified"


async def _read_metadata(collection: Literal["phone_numbers", "message_templates"]):
    async with _checks[collection]:
        cached = _cache.get(collection)
        if cached and cached[0] > time.monotonic():
            return cached[1]
        status, records = await WhatsAppProviderClient(settings).account_metadata(collection)
        now = datetime.now(UTC)
        if collection == "phone_numbers":
            belongs = any(
                isinstance(record, dict) and record.get("id") == settings.whatsapp_phone_number_id
                for record in records
            )
            result = ConnectionStatus(
                status=status,
                pilot=not settings.whatsapp_live_enabled,
                phone_belongs_to_account=True if belongs else None,
                checked_at=now,
            )
        else:
            items = []
            for record in records:
                if not isinstance(record, dict) or record.get("status") != "APPROVED":
                    continue
                name, language, category = (
                    record.get("name"),
                    record.get("language"),
                    record.get("category"),
                )
                if (
                    isinstance(name, str)
                    and re.fullmatch(r"[a-z0-9_]{1,128}", name)
                    and isinstance(language, str)
                    and re.fullmatch(r"[a-z]{2,3}(?:_[A-Z]{2})?", language)
                    and category in ("UTILITY", "MARKETING", "AUTHENTICATION")
                ):
                    items.append(TemplateMetadata(name=name, language=language, category=category))
            result = TemplateInventory(status=status, items=items, checked_at=now)
        _cache[collection] = (time.monotonic() + 60, result)
        return result


@router.get("/connection", response_model=ConnectionStatus)
async def read_connection(admin: Admin, identity: CurrentIdentity, db: ReadDb, response: Response):
    await _authorize(admin, identity, db)
    response.headers["Cache-Control"] = "no-store"
    status = _configuration_status()
    cached = _cache.get("phone_numbers")
    if status == "not_verified" and cached and cached[0] > time.monotonic():
        return cached[1]
    return ConnectionStatus(status=status, pilot=not settings.whatsapp_live_enabled)


@router.post("/connection/check", response_model=ConnectionStatus)
async def check_connection(admin: Admin, identity: CurrentIdentity, db: ReadDb, response: Response):
    await _authorize(admin, identity, db)
    response.headers["Cache-Control"] = "no-store"
    status = _configuration_status()
    if status != "not_verified":
        return ConnectionStatus(status=status, pilot=not settings.whatsapp_live_enabled)
    await db.rollback()
    result = await _read_metadata("phone_numbers")
    async with async_session() as fresh:
        await _authorize(admin, identity, fresh)
    return result


@router.get("/templates", response_model=TemplateInventory)
async def read_templates(admin: Admin, identity: CurrentIdentity, db: ReadDb, response: Response):
    await _authorize(admin, identity, db)
    response.headers["Cache-Control"] = "no-store"
    status = _configuration_status()
    if status != "not_verified":
        return TemplateInventory(status=status, items=[])
    await db.rollback()
    result = await _read_metadata("message_templates")
    async with async_session() as fresh:
        await _authorize(admin, identity, fresh)
    return result


@router.get("/analytics", response_model=ChannelAnalytics)
async def read_analytics(
    admin: Admin,
    identity: CurrentIdentity,
    db: ReadDb,
    response: Response,
    days: Annotated[int, Query(ge=1, le=90)] = 30,
) -> ChannelAnalytics:
    await _authorize(admin, identity, db, "reports.read", "orders.read", "buyers.read")
    response.headers["Cache-Control"] = "no-store"
    until = datetime.now(UTC)
    since = until - timedelta(days=days)
    source = (
        select(Order.id, Order.status, Order.total_amount, Order.buyer_id)
        .join(WhatsAppOrderAttribution, WhatsAppOrderAttribution.order_id == Order.id)
        .where(Order.created_at >= since, Order.created_at < until)
        .subquery()
    )
    result = await db.execute(
        select(source.c.status, func.count(source.c.id), func.sum(source.c.total_amount))
        .group_by(source.c.status)
        .order_by(source.c.status)
    )
    buyers = await db.scalar(select(func.count(func.distinct(source.c.buyer_id))))
    return ChannelAnalytics(
        since=since,
        until=until,
        buyers=buyers or 0,
        order_statuses=[
            ChannelOrderAggregate(status=status, orders=count, order_value=value)
            for status, count, value in result
        ],
    )


@router.get("/conversations", response_model=list[InboxConversation])
async def read_conversations(
    admin: Admin,
    identity: CurrentIdentity,
    db: ReadDb,
    response: Response,
    human_mode: bool | None = None,
) -> list[InboxConversation]:
    await _authorize(admin, identity, db, "buyers.read")
    response.headers["Cache-Control"] = "no-store"
    statement = select(WhatsAppConversation).where(
        WhatsAppConversation.phone_number_id == settings.whatsapp_phone_number_id
    )
    if human_mode is not None:
        statement = statement.where(WhatsAppConversation.human_mode == human_mode)
    rows = await db.scalars(
        statement.order_by(
            WhatsAppConversation.last_activity_at.desc(), WhatsAppConversation.id.desc()
        ).limit(25)
    )
    return [_conversation_summary(row) for row in rows]


@router.get("/conversations/{conversation_id}/messages", response_model=list[InboxMessage])
async def read_messages(
    conversation_id: UUID,
    admin: Admin,
    identity: CurrentIdentity,
    db: ReadDb,
    response: Response,
) -> list[InboxMessage]:
    await _authorize(admin, identity, db, "buyers.read")
    response.headers["Cache-Control"] = "no-store"
    conversation = await db.get(WhatsAppConversation, conversation_id)
    if conversation is None or conversation.phone_number_id != settings.whatsapp_phone_number_id:
        raise HTTPException(404, detail="WHATSAPP_CONVERSATION_UNAVAILABLE")
    rows = await db.scalars(
        select(WhatsAppMessage)
        .where(WhatsAppMessage.conversation_id == conversation_id)
        .order_by(WhatsAppMessage.created_at.desc(), WhatsAppMessage.id.desc())
        .limit(50)
    )
    return [
        InboxMessage(
            id=row.id,
            direction=row.direction,
            message_type=row.message_type,
            status=row.status,
            created_at=row.created_at,
            content=decrypt_secret(row.content_ciphertext) if row.message_type == "text" else None,
        )
        for row in rows
    ]


@router.post("/conversations/{conversation_id}/mode", response_model=InboxConversation)
async def change_mode(
    conversation_id: UUID,
    body: ModeChange,
    admin: Admin,
    identity: CurrentIdentity,
    db: WriteDb,
    response: Response,
) -> InboxConversation:
    await _authorize(admin, identity, db, "buyers.read", "orders.manage")
    response.headers["Cache-Control"] = "no-store"
    row = await db.get(WhatsAppConversation, conversation_id, with_for_update=True)
    if row is None or row.phone_number_id != settings.whatsapp_phone_number_id:
        raise HTTPException(404, detail="WHATSAPP_CONVERSATION_UNAVAILABLE")
    await _authorize(admin, identity, db, "buyers.read", "orders.manage")
    if row.version != body.expected_version:
        raise HTTPException(409, detail="WA_INBOX_VERSION_CONFLICT")
    if row.assignee_id is not None and row.assignee_id != admin.id:
        raise HTTPException(409, detail="WHATSAPP_CONVERSATION_ASSIGNED")
    if row.human_mode == body.human_mode:
        return _conversation_summary(row)
    previous = row.human_mode
    row.human_mode = body.human_mode
    row.assignee_id = admin.id if body.human_mode else None
    row.state = "human" if body.human_mode else "menu"
    row.version += 1
    await db.execute(
        update(WhatsAppAction)
        .where(
            WhatsAppAction.conversation_id == row.id,
            WhatsAppAction.consumed_at.is_(None),
        )
        .values(consumed_at=datetime.now(UTC))
    )
    await db.execute(
        update(WhatsAppOutbox)
        .where(
            WhatsAppOutbox.conversation_id == row.id,
            WhatsAppOutbox.purpose.in_(("service", "staff")),
            WhatsAppOutbox.status.in_(("queued", "claimed")),
        )
        .values(status="cancelled", payload_ciphertext=None)
    )
    await record_event(
        db,
        event_type="whatsapp_conversation_mode_changed",
        actor_id=admin.id,
        target_type="whatsapp_conversation",
        target_id=str(row.id),
        previous={"human_mode": previous},
        new={"human_mode": row.human_mode},
    )
    return _conversation_summary(row)


@router.post("/conversations/{conversation_id}/reply", response_model=StaffReplyReceipt)
async def send_staff_reply(
    conversation_id: UUID,
    body: StaffReply,
    admin: Admin,
    identity: CurrentIdentity,
    db: WriteDb,
    response: Response,
) -> StaffReplyReceipt:
    await _authorize(admin, identity, db, "buyers.read", "orders.manage")
    response.headers["Cache-Control"] = "no-store"
    row = await db.get(WhatsAppConversation, conversation_id, with_for_update=True)
    if row is None or row.phone_number_id != settings.whatsapp_phone_number_id:
        raise HTTPException(404, detail="WHATSAPP_CONVERSATION_UNAVAILABLE")
    await _authorize(admin, identity, db, "buyers.read", "orders.manage")
    if not row.human_mode or row.assignee_id != admin.id:
        raise HTTPException(403, detail="WHATSAPP_CONVERSATION_ASSIGNED")
    key = hashlib.sha256(f"staff:{row.id}:{admin.id}:{body.operation_id}".encode()).hexdigest()
    existing = await db.scalar(select(WhatsAppOutbox).where(WhatsAppOutbox.delivery_key == key))
    if existing is not None:
        prior = await db.scalar(
            select(WhatsAppMessage.content_ciphertext).where(
                WhatsAppMessage.outbox_id == existing.id
            )
        )
        if prior and decrypt_secret(prior) != body.text:
            raise HTTPException(409, detail="IDEMPOTENCY_KEY_CONFLICT")
        return StaffReplyReceipt(reference=existing.id, status=existing.status)
    if row.version != body.expected_version:
        raise HTTPException(409, detail="WA_INBOX_VERSION_CONFLICT")
    if "\x00" in body.text:
        raise HTTPException(422, detail="INPUT_INVALID")
    now = datetime.now(UTC)
    expires = row.last_inbound_at + timedelta(hours=24) if row.last_inbound_at else now
    recipient = decrypt_secret(row.sender_ciphertext)
    if expires <= now or not settings.whatsapp_recipient_allowed(recipient or ""):
        raise HTTPException(409, detail="WA_SERVICE_WINDOW_CLOSED")
    if recipient is None:
        raise HTTPException(409, detail="WA_SERVICE_WINDOW_CLOSED")
    active_link = await db.scalar(
        select(WhatsAppBuyerLink).where(
            WhatsAppBuyerLink.conversation_id == row.id,
            WhatsAppBuyerLink.revoked_at.is_(None),
        )
    )
    if active_link is not None:
        await linked_buyer_authority(db, row, recipient, lock=False)
    message = TextMessage(body=body.text)
    outbox = WhatsAppOutbox(
        id=uuid4(),
        delivery_key=key,
        phone_number_id=row.phone_number_id,
        conversation_id=row.id,
        link_id=active_link.id if active_link is not None else None,
        purpose="staff",
        payload_kind="text",
        payload_ciphertext=encrypt_secret(message.model_dump_json()),
        expires_at=expires,
    )
    db.add(outbox)
    await db.flush()
    db.add(
        WhatsAppMessage(
            id=uuid4(),
            conversation_id=row.id,
            phone_number_id=row.phone_number_id,
            direction="outbound",
            message_type="text",
            outbox_id=outbox.id,
            status="queued",
            content_ciphertext=encrypt_secret(body.text),
        )
    )
    await record_event(
        db,
        event_type="whatsapp_staff_reply_queued",
        actor_id=admin.id,
        target_type="whatsapp_conversation",
        target_id=str(row.id),
        request_id=str(body.operation_id),
        new={"reference": str(outbox.id)},
    )
    return StaffReplyReceipt(reference=outbox.id, status="queued")
