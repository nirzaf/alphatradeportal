"""Permissioned read-only diagnostics for the configured WhatsApp account."""

import hashlib
import hmac
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import Field, StringConstraints
from sqlalchemy import and_, func, select, tuple_, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import User
from app.platform.auth.access import Admin, require_role
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.auth.normal_session import recheck_normal_session
from app.platform.auth.policy import current_policy, policy_lock, require_permissions
from app.platform.database.database import async_session, get_commit_before_response_db, get_db
from app.platform.http.action_reason import OptionalActionReason
from app.platform.observability.audit import AuditEvent, record_event
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

from .analytics import ChannelAnalytics, channel_analytics
from .authority import linked_buyer_authority
from .control import bind_channel, still_current
from .control import current as current_config
from .inbox_cursor import inbox_scope, page_token, read_anchor
from .models import (
    WhatsAppAction,
    WhatsAppBuyerLink,
    WhatsAppConversation,
    WhatsAppMessage,
    WhatsAppOutbox,
)
from .persistence import payload_digest
from .pilot import PilotOption, PilotReceipt, PilotRequest, enqueue_pilot, pilot_options
from .provider import WhatsAppProviderClient as WhatsAppProviderClient
from .qualification import current_evidence, evidence_scope, refresh_evidence
from .receipts import finish_outbox
from .schemas import Payload, TextMessage
from .staff_dispatch import seal_staff_reply
from .templates import MappingCheck, current_inventory, mapping_checks, template_inventory

router = APIRouter(
    dependencies=[Depends(bind_channel)], prefix="/api/v1/admin/whatsapp", tags=["admin"]
)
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


class ConnectionCheck(Payload):
    name: str
    status: Literal["passed", "failed", "unknown", "not_applicable"]
    checked_at: datetime | None
    next_action: str


class ConnectionStatus(Payload):
    status: Status
    pilot: bool
    checks: list[ConnectionCheck] = Field(default_factory=list)
    pilot_options: list[PilotOption] = Field(default_factory=list)
    last_test: PilotReceipt | None = None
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
    mappings: list[MappingCheck] | None = None
    checked_at: datetime | None = None


class InboxConversation(Payload):
    id: UUID
    sender: str | None
    locale: str
    last_activity_at: datetime
    human_mode: bool
    assignee_id: int | None
    version: int
    service_window_expires_at: datetime | None = None
    linked_buyer: str | None = None


class InboxMessage(Payload):
    id: UUID
    direction: str
    message_type: str
    status: str
    created_at: datetime
    content: str | None
    reference: UUID | None = None
    error_code: str | None = None


class ConversationPage(Payload):
    items: list[InboxConversation]
    next_cursor: str | None


class MessagePage(Payload):
    items: list[InboxMessage]
    next_cursor: str | None


class ModeChange(Payload):
    human_mode: bool
    expected_version: Annotated[int, Field(ge=1)]


class StaffAssignment(Payload):
    operation_id: UUID
    expected_version: Annotated[int, Field(ge=1)]
    staff_id: Annotated[int, Field(gt=0)]
    reason: OptionalActionReason = Field(default_factory=str)


class StaffReply(Payload):
    operation_id: UUID
    expected_version: Annotated[int, Field(ge=1)]
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class StaffReplyReceipt(Payload):
    reference: UUID
    status: str


def _conversation_summary(
    row: WhatsAppConversation, linked_buyer: str | None = None
) -> InboxConversation:
    sender = decrypt_secret(row.sender_ciphertext)
    return InboxConversation(
        id=row.id,
        sender="••••" + sender[-4:] if sender else None,
        locale=row.locale,
        last_activity_at=row.last_activity_at,
        human_mode=row.human_mode,
        assignee_id=row.assignee_id,
        version=row.version,
        linked_buyer=linked_buyer,
        service_window_expires_at=row.last_inbound_at + timedelta(hours=24)
        if row.last_inbound_at
        else None,
    )


async def _authorize(
    admin: Admin | User, identity: CurrentIdentity, db: AsyncSession, *extra: str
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
    if current_config(settings).whatsapp_enabled and not await still_current(db):
        raise HTTPException(409, detail="WHATSAPP_CONFIGURATION_CHANGED")


async def _reauthorize_operator(
    db: AsyncSession, operator_id: int, identity: CurrentIdentity
) -> User:
    # rollback expires the request-bound ORM profile. Never dereference it
    # after provider I/O or use a cached permission as fresh authorization.
    await policy_lock(db)
    operator = await db.get(User, operator_id)
    if operator is None or operator.auth_user_id != identity.get("sub"):
        raise HTTPException(403, detail="ACCESS_POLICY_INVALID")
    await _authorize(operator, identity, db)
    return operator


def _configuration_status() -> Status:
    config = current_config(settings)
    if not config.whatsapp_enabled:
        return "disabled"
    return "not_configured" if config.whatsapp_configuration_issue else "not_verified"


async def _connection(db, admin, identity, inventory=None):
    config = current_config(settings)
    status = _configuration_status()
    evidence = current_evidence(config)
    member = evidence.member if evidence else None
    checked = evidence.checked_at if evidence else None
    inventory = inventory or current_inventory(config)
    checks = []

    def check(name, value, next_action):
        checks.append(
            ConnectionCheck(name=name, status=value, next_action=next_action, checked_at=checked)
        )

    def verdict(value):
        return "unknown" if value is None else "passed" if value else "failed"

    check("configuration", verdict(status == "not_verified"), "review_configuration")
    check("number_membership", verdict(member), "check_account_membership")
    check("account_ownership", "unknown", "verify_owner_business")
    check("registration", "unknown", "verify_number_registration")
    check(
        "management_read",
        "passed"
        if member
        else "failed"
        if evidence and evidence.status == "permission_missing"
        else "unknown",
        "verify_management_access",
    )
    check("signed_subscription", "unknown", "verify_app_subscription")
    coverage = mapping_checks(config, inventory) if inventory else None
    mappings_ok = (
        None
        if coverage is None
        else bool(coverage) and all(check.status == "matched" for check in coverage)
    )
    check("template_mappings", verdict(mappings_ok), "review_approved_templates")
    check(
        "flow",
        verdict(evidence.flow if evidence else None)
        if config.whatsapp_flows_enabled
        else "not_applicable",
        "verify_published_flow_and_key",
    )
    row = None
    if status == "not_verified":
        row = await db.scalar(
            select(WhatsAppOutbox)
            .where(
                WhatsAppOutbox.phone_number_id == config.whatsapp_phone_number_id,
                WhatsAppOutbox.purpose == "pilot_test",
                WhatsAppOutbox.payload_digest.startswith(evidence_scope(config).hex()[:24]),
            )
            .order_by(WhatsAppOutbox.due_at.desc(), WhatsAppOutbox.id.desc())
            .limit(1)
        )
    accepted = bool(
        row and row.provider_message_id and row.status in ("accepted", "delivered", "read")
    )
    delivered = bool(row and accepted and row.status in ("delivered", "read"))
    check("messaging_access", "passed" if accepted else "unknown", "review_test_receipt")
    check("test_accepted", "passed" if accepted else "unknown", "review_test_receipt")
    check("test_delivered", "passed" if delivered else "unknown", "review_delivery_receipt")
    check("app_review", "unknown", "verify_owner_app_review")
    check("app_mode", "unknown", "verify_owner_app_mode")
    check("business_verification", "unknown", "verify_owner_business")
    check(
        "live_authorization",
        "passed"
        if config.whatsapp_live_enabled and config.whatsapp_configuration_issue is None
        else "unknown",
        "obtain_separate_release_approval",
    )
    return ConnectionStatus(
        status=evidence.status if evidence else status,
        pilot=not config.whatsapp_live_enabled,
        checked_at=checked,
        phone_belongs_to_account=member,
        checks=checks,
        last_test=PilotReceipt(reference=row.id, status=row.status) if row else None,
        pilot_options=await pilot_options(db, admin, identity, inventory) if member else [],
    )


@router.get("/connection", response_model=ConnectionStatus)
async def read_connection(admin: Admin, identity: CurrentIdentity, db: ReadDb, response: Response):
    await _authorize(admin, identity, db)
    response.headers["Cache-Control"] = "no-store"
    return await _connection(db, admin, identity)


@router.post("/connection/check", response_model=ConnectionStatus)
async def check_connection(admin: Admin, identity: CurrentIdentity, db: ReadDb, response: Response):
    config = current_config(settings)
    await _authorize(admin, identity, db)
    response.headers["Cache-Control"] = "no-store"
    if _configuration_status() != "not_verified":
        return await _connection(db, admin, identity)
    operator_id = admin.id
    await db.rollback()
    await refresh_evidence(config)
    inventory = await template_inventory(config)
    async with async_session() as fresh:
        operator = await _reauthorize_operator(fresh, operator_id, identity)
        return await _connection(fresh, operator, identity, inventory)


@router.get("/templates", response_model=TemplateInventory)
async def read_templates(admin: Admin, identity: CurrentIdentity, db: ReadDb, response: Response):
    config = current_config(settings)
    await _authorize(admin, identity, db)
    response.headers["Cache-Control"] = "no-store"
    status = _configuration_status()
    if status != "not_verified":
        return TemplateInventory(status=status, items=[])
    operator_id = admin.id
    await db.rollback()
    snapshot = await template_inventory(config)
    async with async_session() as fresh:
        await _reauthorize_operator(fresh, operator_id, identity)
        return TemplateInventory(
            status=snapshot.status,
            mappings=mapping_checks(config, snapshot),
            items=[
                TemplateMetadata.model_validate(
                    {"name": i.name, "language": i.language, "category": i.category}
                )
                for i in snapshot.items
            ],
            checked_at=datetime.now(UTC),
        )


@router.post("/test-message", response_model=PilotReceipt)
async def queue_pilot_message(
    body: PilotRequest, admin: Admin, identity: CurrentIdentity, db: WriteDb, response: Response
):
    config = current_config(settings)
    await _authorize(admin, identity, db)
    response.headers["Cache-Control"] = "no-store"
    # Enqueue uses only the recent review/metadata snapshot. No provider requests.
    return await enqueue_pilot(db, admin, identity, body, current_inventory(config))


@router.get("/analytics", response_model=ChannelAnalytics)
async def read_analytics(
    admin: Admin,
    identity: CurrentIdentity,
    db: ReadDb,
    response: Response,
    days: Annotated[int, Query(ge=1, le=90)] = 30,
) -> ChannelAnalytics:
    config = current_config(settings)
    await _authorize(admin, identity, db, "reports.read", "orders.read", "buyers.read")
    response.headers["Cache-Control"] = "no-store"
    until = datetime.now(UTC)
    since = until - timedelta(days=days)
    return await channel_analytics(
        db, number=config.whatsapp_phone_number_id, since=since, until=until
    )


@router.get("/conversations", response_model=list[InboxConversation] | ConversationPage)
async def read_conversations(
    admin: Admin,
    identity: CurrentIdentity,
    db: ReadDb,
    response: Response,
    human_mode: bool | None = None,
    paged: bool = False,
    limit: Annotated[int, Query(ge=1, le=25)] = 25,
    cursor: Annotated[str | None, Query(min_length=1, max_length=1024)] = None,
    assignment: Literal["mine", "unassigned"] | None = None,
) -> list[InboxConversation] | ConversationPage:
    config = current_config(settings)
    await _authorize(admin, identity, db, "buyers.read")
    response.headers["Cache-Control"] = "no-store"
    statement = (
        select(WhatsAppConversation, User.business_name)
        .outerjoin(
            WhatsAppBuyerLink,
            and_(
                WhatsAppBuyerLink.conversation_id == WhatsAppConversation.id,
                WhatsAppBuyerLink.sender_digest == WhatsAppConversation.sender_digest,
                WhatsAppBuyerLink.revoked_at.is_(None),
                WhatsAppBuyerLink.expires_at > func.clock_timestamp(),
            ),
        )
        .outerjoin(
            User,
            and_(
                User.id == WhatsAppBuyerLink.buyer_id,
                User.auth_user_id == WhatsAppBuyerLink.auth_subject,
                User.role == "buyer",
                User.status == "active",
            ),
        )
        .where(WhatsAppConversation.phone_number_id == config.whatsapp_phone_number_id)
    )
    if human_mode is not None:
        statement = statement.where(WhatsAppConversation.human_mode == human_mode)
    if assignment == "mine":
        statement = statement.where(WhatsAppConversation.assignee_id == admin.id)
    elif assignment == "unassigned":
        statement = statement.where(WhatsAppConversation.assignee_id.is_(None))
    scope = inbox_scope(
        config, admin.id, identity.get("session_id", ""), "inbox", human_mode, assignment, limit
    )
    if cursor:
        if not paged:
            raise HTTPException(422, detail="WA_INBOX_CURSOR_INVALID")
        statement = statement.where(
            tuple_(WhatsAppConversation.last_activity_at, WhatsAppConversation.id)
            < read_anchor(cursor, scope)
        )
    rows = (
        await db.execute(
            statement.order_by(
                WhatsAppConversation.last_activity_at.desc(), WhatsAppConversation.id.desc()
            ).limit(limit + int(paged))
        )
    ).all()
    items = [_conversation_summary(row, label) for row, label in rows[:limit]]
    if not paged:
        return items
    return ConversationPage(
        items=items,
        next_cursor=page_token(scope, items[-1].last_activity_at, items[-1].id)
        if len(rows) > limit
        else None,
    )


@router.get(
    "/conversations/{conversation_id}/messages", response_model=list[InboxMessage] | MessagePage
)
async def read_messages(
    conversation_id: UUID,
    admin: Admin,
    identity: CurrentIdentity,
    db: ReadDb,
    response: Response,
    paged: bool = False,
    limit: Annotated[int, Query(ge=1, le=50)] = 50,
    cursor: Annotated[str | None, Query(min_length=1, max_length=1024)] = None,
) -> list[InboxMessage] | MessagePage:
    config = current_config(settings)
    await _authorize(admin, identity, db, "buyers.read")
    response.headers["Cache-Control"] = "no-store"
    conversation = await db.get(WhatsAppConversation, conversation_id)
    if conversation is None or conversation.phone_number_id != config.whatsapp_phone_number_id:
        raise HTTPException(404, detail="WHATSAPP_CONVERSATION_UNAVAILABLE")
    statement = select(WhatsAppMessage).where(WhatsAppMessage.conversation_id == conversation_id)
    scope = inbox_scope(
        config, admin.id, identity.get("session_id", ""), "messages", str(conversation_id), limit
    )
    if cursor:
        if not paged:
            raise HTTPException(422, detail="WA_INBOX_CURSOR_INVALID")
        statement = statement.where(
            tuple_(WhatsAppMessage.created_at, WhatsAppMessage.id) < read_anchor(cursor, scope)
        )
    rows = (
        await db.scalars(
            statement.order_by(WhatsAppMessage.created_at.desc(), WhatsAppMessage.id.desc()).limit(
                limit + int(paged)
            )
        )
    ).all()
    items = [
        InboxMessage(
            id=row.id,
            direction=row.direction,
            message_type=row.message_type,
            status=row.status,
            created_at=row.created_at,
            content=decrypt_secret(row.content_ciphertext) if row.message_type == "text" else None,
            reference=row.outbox_id,
            error_code=row.error_code,
        )
        for row in rows[:limit]
    ]
    if not paged:
        return items
    return MessagePage(
        items=items,
        next_cursor=page_token(scope, items[-1].created_at, items[-1].id)
        if len(rows) > limit
        else None,
    )


@router.post("/conversations/{conversation_id}/mode", response_model=InboxConversation)
async def change_mode(
    conversation_id: UUID,
    body: ModeChange,
    admin: Admin,
    identity: CurrentIdentity,
    db: WriteDb,
    response: Response,
) -> InboxConversation:
    config = current_config(settings)
    await _authorize(admin, identity, db, "buyers.read", "orders.manage")
    response.headers["Cache-Control"] = "no-store"
    row = await db.get(WhatsAppConversation, conversation_id, with_for_update=True)
    if row is None or row.phone_number_id != config.whatsapp_phone_number_id:
        raise HTTPException(404, detail="WHATSAPP_CONVERSATION_UNAVAILABLE")
    await _authorize(admin, identity, db, "buyers.read", "orders.manage")
    if row.version != body.expected_version:
        raise HTTPException(409, detail="WA_INBOX_VERSION_CONFLICT")
    if row.assignee_id is not None and row.assignee_id != admin.id:
        raise HTTPException(409, detail="WHATSAPP_CONVERSATION_ASSIGNED")
    if row.human_mode == body.human_mode and (not body.human_mode or row.assignee_id == admin.id):
        return _conversation_summary(row)
    if not body.human_mode and row.assignee_id != admin.id:
        raise HTTPException(409, detail="WHATSAPP_CONVERSATION_ASSIGNED")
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
    unsent = await db.scalars(
        select(WhatsAppOutbox)
        .where(
            WhatsAppOutbox.conversation_id == row.id,
            WhatsAppOutbox.purpose.in_(("service", "staff")),
            WhatsAppOutbox.status.in_(("queued", "claimed")),
            WhatsAppOutbox.send_attempt_id.is_(None),
        )
        .with_for_update()
    )
    for job in unsent:
        await finish_outbox(db, job, "cancelled", "conversation_mode_changed")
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


async def _eligible_assignee(db: AsyncSession, staff_id: int) -> bool:
    staff = await db.get(User, staff_id)
    if staff is None or staff.role not in {"admin", "super_admin"}:
        return False
    policy = await current_policy(staff, db, refresh=True)
    profile = policy["user"]
    access = policy["result"]
    return bool(
        profile
        and profile.status == "active"
        and access.valid
        and {"business.settings.manage", "buyers.read", "orders.manage"} <= access.permissions
    )


@router.post("/conversations/{conversation_id}/assign", response_model=InboxConversation)
async def assign_conversation(
    conversation_id: UUID,
    body: StaffAssignment,
    admin: Admin,
    identity: CurrentIdentity,
    db: WriteDb,
    response: Response,
) -> InboxConversation:
    config = current_config(settings)
    await _authorize(admin, identity, db, "buyers.read", "orders.manage")
    response.headers["Cache-Control"] = "no-store"
    await db.execute(
        select(func.pg_advisory_xact_lock(18720, func.hashtext(str(body.operation_id))))
    )
    row = await db.get(WhatsAppConversation, conversation_id, with_for_update=True)
    if row is None or row.phone_number_id != config.whatsapp_phone_number_id:
        raise HTTPException(404, detail="WHATSAPP_CONVERSATION_UNAVAILABLE")
    await _authorize(admin, identity, db, "buyers.read", "orders.manage")

    fingerprint = hmac.digest(
        config.runtime_settings_encryption_key.encode(),
        b"whatsapp-assignment/v1\0"
        + str(conversation_id).encode()
        + body.model_dump_json().encode(),
        "sha256",
    ).hex()
    receipt = await db.scalar(
        select(AuditEvent).where(
            AuditEvent.event_type == "whatsapp_conversation_assigned",
            AuditEvent.new_values["operation_id"].as_string() == str(body.operation_id),
        )
    )
    if receipt is not None:
        if (
            receipt.actor_id != admin.id
            or receipt.target_id != str(row.id)
            or not hmac.compare_digest(
                (receipt.new_values or {}).get("command_digest", ""), fingerprint
            )
        ):
            raise HTTPException(409, detail="IDEMPOTENCY_KEY_CONFLICT")
        return _conversation_summary(row)
    if not row.human_mode or row.version != body.expected_version:
        raise HTTPException(409, detail="WA_INBOX_VERSION_CONFLICT")

    previous = row.assignee_id
    if previous is None:
        if body.staff_id != admin.id:
            raise HTTPException(409, detail="WHATSAPP_CONVERSATION_ASSIGNED")
    elif previous != admin.id:
        await require_permissions(admin, db, "staff.manage")
        if await _eligible_assignee(db, previous):
            raise HTTPException(409, detail="WHATSAPP_CONVERSATION_ASSIGNED")
    if previous == body.staff_id or not await _eligible_assignee(db, body.staff_id):
        raise HTTPException(409, detail="WA_ASSIGNEE_UNAVAILABLE")
    await _authorize(admin, identity, db, "buyers.read", "orders.manage")
    row.assignee_id = body.staff_id
    row.version += 1
    jobs = await db.scalars(
        select(WhatsAppOutbox)
        .where(
            WhatsAppOutbox.conversation_id == row.id,
            WhatsAppOutbox.purpose == "staff",
            WhatsAppOutbox.status.in_(("queued", "claimed")),
            WhatsAppOutbox.send_attempt_id.is_(None),
        )
        .with_for_update()
    )
    for job in jobs:
        await finish_outbox(db, job, "cancelled", "conversation_assignment_changed")
    await record_event(
        db,
        event_type="whatsapp_conversation_assigned",
        actor_id=admin.id,
        target_type="whatsapp_conversation",
        target_id=str(row.id),
        previous={"assignee_id": previous},
        new={
            "assignee_id": row.assignee_id,
            "operation_id": str(body.operation_id),
            "command_digest": fingerprint,
        },
        reason=body.reason,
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
    config = current_config(settings)
    await _authorize(admin, identity, db, "buyers.read", "orders.manage")
    response.headers["Cache-Control"] = "no-store"
    row = await db.get(WhatsAppConversation, conversation_id, with_for_update=True)
    if row is None or row.phone_number_id != config.whatsapp_phone_number_id:
        raise HTTPException(404, detail="WHATSAPP_CONVERSATION_UNAVAILABLE")
    await _authorize(admin, identity, db, "buyers.read", "orders.manage")
    if not row.human_mode or row.assignee_id != admin.id:
        raise HTTPException(403, detail="WHATSAPP_CONVERSATION_ASSIGNED")
    key = hashlib.sha256(f"staff:{row.id}:{admin.id}:{body.operation_id}".encode()).hexdigest()
    existing = await db.scalar(select(WhatsAppOutbox).where(WhatsAppOutbox.delivery_key == key))
    message = TextMessage(body=body.text)
    if existing is not None:
        if existing.payload_digest is not None:
            matches = bool(config.runtime_settings_encryption_key.strip()) and hmac.compare_digest(
                existing.payload_digest, payload_digest(message, config=config)
            )
        else:
            prior = await db.scalar(
                select(WhatsAppMessage.content_ciphertext).where(
                    WhatsAppMessage.outbox_id == existing.id
                )
            )
            matches = prior is not None and decrypt_secret(prior) == body.text
        if not matches:
            raise HTTPException(409, detail="IDEMPOTENCY_KEY_CONFLICT")
        return StaffReplyReceipt(reference=existing.id, status=existing.status)
    if row.version != body.expected_version:
        raise HTTPException(409, detail="WA_INBOX_VERSION_CONFLICT")
    if "\x00" in body.text:
        raise HTTPException(422, detail="INPUT_INVALID")
    now = datetime.now(UTC)
    expires = row.last_inbound_at + timedelta(hours=24) if row.last_inbound_at else now
    recipient = decrypt_secret(row.sender_ciphertext)
    if expires <= now or not config.whatsapp_recipient_allowed(recipient or ""):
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
    outbox = WhatsAppOutbox(
        id=uuid4(),
        delivery_key=key,
        phone_number_id=row.phone_number_id,
        conversation_id=row.id,
        link_id=active_link.id if active_link is not None else None,
        purpose="staff",
        payload_digest=payload_digest(message, config=config),
        payload_kind="text",
        payload_ciphertext=seal_staff_reply(row, admin, identity, message),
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
