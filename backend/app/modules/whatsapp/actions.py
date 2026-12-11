"""Sender-bound, single-use UI actions. Resolution and effect share a transaction."""

import hashlib
import re
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.orders.public import Order
from app.platform.auth.policy import policy_lock
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

from .authority import advance_conversation as advance_conversation
from .authority import linked_buyer_authority, require_sender
from .checkout_details import CheckoutDetails
from .models import WhatsAppAction, WhatsAppBuyerLink, WhatsAppCheckoutIntent, WhatsAppConversation

# A public action never resolves a Buyer. Business handlers must independently
# acquire current private authority to access anything linked to an account.
_PUBLIC = frozenset({"menu", "link_account", "register", "support", "language", "help"})
_SHORT = frozenset({"confirm_checkout", "flow_checkout", "checkout_fields", "cancel_checkout"})
_ID = Annotated[int, Field(ge=1, le=2**63 - 1)]
_Version = Annotated[int, Field(ge=0, le=2**63 - 1)]
_Cursor = Annotated[str, StringConstraints(min_length=1, max_length=1024)]
_Search = Annotated[str, StringConstraints(min_length=1, max_length=80)]


class _Context(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    field: (
        Literal[
            "delivery_address",
            "billing_address",
            "payment_terms",
            "po_reference",
            "requested_delivery_date",
            "notes",
        ]
        | None
    ) = None
    details: CheckoutDetails | None = None
    order_number: Annotated[str, StringConstraints(pattern=r"^AT-[A-F0-9]{10}$")] | None = None
    category_id: _ID | None = None
    product_id: _ID | None = None
    cart_version: _Version | None = None
    flow_state: Annotated[str, StringConstraints(min_length=2, max_length=11500)] | None = None
    quantity: Annotated[int, Field(ge=0, le=100000)] | None = None
    review_hash: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")] | None = None
    cursor: _Cursor | None = None
    # A bounded breadcrumb trail permits previous-page navigation without accepting
    # a raw provider offset or retaining unbounded browsing history.
    previous: Annotated[list[_Cursor], Field(max_length=6)] | None = None
    page: Annotated[int, Field(ge=1, le=1000000)] | None = None
    search: _Search | None = None
    locale: Literal["en", "ta", "si"] | None = None


class _Envelope(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    schema_version: Literal[1] = 1
    state: Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{0,31}$")]
    purpose: Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{0,31}$")]
    action_hash: Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]
    context: _Context


@dataclass(frozen=True, slots=True)
class ResolvedAction:
    row: WhatsAppAction
    context: dict
    replay: bool

    @property
    def purpose(self) -> str:
        return self.row.purpose

    @property
    def target_id(self) -> str | None:
        return self.row.target_id


def _stale() -> HTTPException:
    return HTTPException(409, detail="WA_ACTION_STALE")


def _check_expiry(expiry: datetime) -> None:
    if expiry <= datetime.now(UTC):
        raise HTTPException(409, detail="WA_ACTION_EXPIRED")


async def _lock_sender(db: AsyncSession, conversation: WhatsAppConversation, sender: str) -> None:
    await policy_lock(db)
    # Flush the caller's transition before rereading the locked current version.
    await db.flush()
    await db.refresh(conversation, with_for_update=True)
    require_sender(conversation, sender)
    if conversation.human_mode:
        raise _stale()


async def _private_link(db, conversation, sender):
    grant = await linked_buyer_authority(db, conversation, sender, lock=True)
    link = await db.scalar(
        select(WhatsAppBuyerLink)
        .where(
            WhatsAppBuyerLink.conversation_id == conversation.id,
            WhatsAppBuyerLink.buyer_id == grant.buyer.id,
            WhatsAppBuyerLink.revoked_at.is_(None),
        )
        .execution_options(populate_existing=True)
    )
    if link is None:
        raise _stale()
    await grant.require_current(db)
    return link


async def issue_action(
    db: AsyncSession,
    conversation: WhatsAppConversation,
    sender: str,
    *,
    purpose: str,
    context: dict | None = None,
    target_id: str | None = None,
    expires_at: datetime | None = None,
) -> str:
    await _lock_sender(db, conversation, sender)
    if target_id is not None and not re.fullmatch(r"[A-Za-z0-9:_-]{1,64}", target_id):
        raise ValueError("Invalid WhatsApp action target")
    ttl = timedelta(minutes=5 if purpose in _SHORT else 10)
    expiry = datetime.now(UTC) + ttl
    if expires_at is not None:
        expiry = min(expiry, expires_at)
    link = None if purpose in _PUBLIC else await _private_link(db, conversation, sender)
    if link is not None:
        expiry = min(expiry, link.expires_at)
    _check_expiry(expiry)
    token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(token.encode()).hexdigest()
    envelope = _Envelope(
        state=conversation.state,
        purpose=purpose,
        action_hash=digest,
        context=_Context.model_validate(context or {}),
    )
    ciphertext = encrypt_secret(envelope.model_dump_json(exclude_none=True))
    if len(ciphertext.encode()) > 16384:
        raise HTTPException(409, detail="WA_ACTION_STALE")
    db.add(
        WhatsAppAction(
            action_hash=digest,
            purpose=purpose,
            target_id=target_id,
            conversation_id=conversation.id,
            conversation_version=conversation.version,
            link_id=link.id if link else None,
            link_version=link.version if link else None,
            expires_at=expiry,
            context_ciphertext=ciphertext,
        )
    )
    return token


async def _resolve(db, conversation, sender, row, purpose) -> ResolvedAction:
    if (
        row is None
        or row.conversation_id != conversation.id
        or (purpose is not None and row.purpose != purpose)
    ):
        raise _stale()
    link = None
    if row.purpose in _PUBLIC:
        if row.link_id is not None or row.link_version is not None:
            raise _stale()
    else:
        link = await _private_link(db, conversation, sender)
        if row.link_id != link.id or row.link_version != link.version:
            raise _stale()
    if row.consumed_at is not None:
        # No new effect: only a durable, already completed intent for this exact
        # current link and Buyer may outlive its interactive navigation state.
        if (
            row.purpose != "confirm_checkout"
            or link is None
            or row.result_id is None
            or str(row.result_id) != row.target_id
        ):
            raise _stale()
        receipt = await db.scalar(
            select(WhatsAppCheckoutIntent.order_id)
            .join(Order, Order.id == WhatsAppCheckoutIntent.order_id)
            .where(
                WhatsAppCheckoutIntent.id == row.result_id,
                WhatsAppCheckoutIntent.link_id == link.id,
                WhatsAppCheckoutIntent.buyer_id == link.buyer_id,
                WhatsAppCheckoutIntent.conversation_id == conversation.id,
                Order.buyer_id == link.buyer_id,
            )
        )
        if receipt is None:
            raise _stale()
        return ResolvedAction(row, {}, True)
    _check_expiry(row.expires_at)
    try:
        envelope = _Envelope.model_validate_json(decrypt_secret(row.context_ciphertext) or "")
    except ValidationError:
        raise _stale() from None  # Includes unqualified/retired actions, without logging personal context.
    if envelope.purpose != row.purpose or envelope.action_hash != row.action_hash:
        raise _stale()
    if row.conversation_version != conversation.version or envelope.state != conversation.state:
        raise _stale()
    return ResolvedAction(row, envelope.context.model_dump(exclude_none=True), False)


async def resolve_action(
    db: AsyncSession,
    conversation: WhatsAppConversation,
    sender: str,
    token: str,
    *,
    purpose: str | None = None,
) -> ResolvedAction:
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        raise _stale()
    await _lock_sender(db, conversation, sender)
    row = await db.get(
        WhatsAppAction,
        hashlib.sha256(token.encode()).hexdigest(),
        with_for_update=True,
        populate_existing=True,
    )
    return await _resolve(db, conversation, sender, row, purpose)


async def resolve_pending_action(
    db: AsyncSession, conversation: WhatsAppConversation, sender: str, *, purpose: str
) -> ResolvedAction:
    """For explicitly prompted text input only; never resolves confirmation or a public capability."""
    if purpose not in {"set_quantity", "search_input", "checkout_fields"}:
        raise _stale()
    await _lock_sender(db, conversation, sender)
    rows = (
        await db.scalars(
            select(WhatsAppAction)
            .where(
                WhatsAppAction.conversation_id == conversation.id,
                WhatsAppAction.conversation_version == conversation.version,
                WhatsAppAction.purpose == purpose,
                WhatsAppAction.consumed_at.is_(None),
            )
            .order_by(WhatsAppAction.action_hash)
            .limit(2)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).all()
    if len(rows) != 1:
        raise _stale()
    return await _resolve(db, conversation, sender, rows[0], purpose)


def consume_action(resolved: ResolvedAction, *, result_id: UUID | None = None) -> None:
    """Call before advancing navigation; any failing effect must roll back consumption."""
    row = resolved.row
    if resolved.replay or row.consumed_at is not None:
        raise _stale()
    if result_id is not None and (
        row.purpose != "confirm_checkout" or str(result_id) != row.target_id
    ):
        raise _stale()
    _check_expiry(row.expires_at)
    row.consumed_at = datetime.now(UTC)
    row.result_id = result_id
    row.context_ciphertext = None


def replace_flow_state(resolved: ResolvedAction, state: str) -> None:
    """Only while resolving the exact locked, unconsumed Flow action."""
    row = resolved.row
    if resolved.purpose != "flow_checkout" or resolved.replay or row.consumed_at is not None:
        raise _stale()
    _check_expiry(row.expires_at)
    envelope = _Envelope.model_validate_json(decrypt_secret(row.context_ciphertext) or "")
    context = _Context.model_validate({**resolved.context, "flow_state": state})
    ciphertext = encrypt_secret(
        envelope.model_copy(update={"context": context}).model_dump_json(exclude_none=True)
    )
    if len(ciphertext) > 16384:
        raise _stale()
    row.context_ciphertext = ciphertext
