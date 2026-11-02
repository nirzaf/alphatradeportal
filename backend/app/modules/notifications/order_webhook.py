"""Test-only order event preparation; no production activation or delivery sender."""

import asyncio
import hashlib
import hmac
import json
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Protocol
from uuid import UUID, uuid4

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.database.database import async_session
from app.platform.settings.config import settings

MAX_ATTEMPTS = 5
CLAIM_SECONDS = 60
DELIVERY_TIMEOUT_SECONDS = 10
RETRY_BASE_SECONDS = 15
TERMINAL_RETENTION_DAYS = 30
MAINTENANCE_BATCH_SIZE = 100


@dataclass(frozen=True, slots=True)
class OrderWebhookEvent:
    event_id: UUID
    order_reference: str
    status: str
    occurred_at: datetime


@dataclass(frozen=True, slots=True)
class OrderWebhookClaim:
    event: OrderWebhookEvent
    receiver_id: str
    token: UUID
    attempt_count: int


class OrderTransitionHistory(Protocol):
    @property
    def id(self) -> object: ...

    @property
    def from_status(self) -> object: ...

    @property
    def to_status(self) -> object: ...

    @property
    def created_at(self) -> object: ...


class OrderWebhookTransport(Protocol):
    async def deliver(
        self, *, receiver_id: str, event_id: UUID, body: bytes, signature: str
    ) -> None: ...


def event_body(event: OrderWebhookEvent) -> bytes:
    """Serialize only the approved fields, consistently across attempts."""
    if event.occurred_at.tzinfo is None or event.occurred_at.utcoffset() is None:
        raise ValueError("Order event timestamp must include a timezone")
    timestamp = event.occurred_at.astimezone(timezone.utc).isoformat(timespec="microseconds")
    payload = {
        "event_id": str(event.event_id),
        "order_reference": event.order_reference,
        "status": event.status,
        "occurred_at": timestamp.replace("+00:00", "Z"),
    }
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode()


def sign_event_body(body: bytes, secret: bytes) -> str:
    """Provisional local HMAC; an external wire protocol still needs agreement."""
    if len(secret) < 32:
        raise ValueError("Order event signing secret must be at least 32 bytes")
    return hmac.new(secret, body, hashlib.sha256).hexdigest()


def _event(row: Any) -> OrderWebhookEvent:
    return OrderWebhookEvent(
        event_id=row.event_id,
        order_reference=row.order_reference,
        status=row.event_status,
        occurred_at=row.occurred_at,
    )


async def queue_order_status_event(
    db: AsyncSession, *, history: OrderTransitionHistory, order_reference: str
) -> OrderWebhookEvent | None:
    """Enqueue in the caller's transition transaction; never perform delivery."""
    credentials = settings.order_webhook_credentials()
    if credentials is None:
        return None
    receiver_id, _secret = credentials
    previous_status, to_status = history.from_status, history.to_status
    if not isinstance(previous_status, str) or not isinstance(to_status, str):
        raise ValueError("Order event requires a real status transition")
    if previous_status == to_status:
        raise ValueError("Order event requires a real status transition")

    history_is_new = history in db.new
    await db.flush()
    history_id, occurred_at = history.id, history.created_at
    if not isinstance(history_id, int) or not isinstance(occurred_at, datetime):
        raise ValueError("Order event requires persisted transition identity and time")
    query = text(
        "SELECT event_id,receiver_id,order_reference,event_status,occurred_at "
        "FROM order_webhook_outbox WHERE history_id=:history_id"
    )
    existing = (await db.execute(query, {"history_id": history_id})).one_or_none()
    if existing is None:
        if not history_is_new:
            raise ValueError("Cannot create an event for previously persisted history")
        existing = (
            await db.execute(
                text(
                    "INSERT INTO order_webhook_outbox "
                    "(event_id,history_id,receiver_id,order_reference,event_status,occurred_at,"
                    "next_attempt_at) "
                    "VALUES (:event_id,:history_id,:receiver_id,:order_reference,:event_status,"
                    ":occurred_at,clock_timestamp()) ON CONFLICT (history_id) DO NOTHING "
                    "RETURNING event_id,receiver_id,order_reference,event_status,occurred_at"
                ),
                {
                    "event_id": uuid4(),
                    "history_id": history_id,
                    "receiver_id": receiver_id,
                    "order_reference": order_reference,
                    "event_status": to_status,
                    "occurred_at": occurred_at,
                },
            )
        ).one_or_none()
        if existing is None:
            existing = (await db.execute(query, {"history_id": history_id})).one()

    event = _event(existing)
    if (
        existing.receiver_id != receiver_id
        or event.order_reference != order_reference
        or event.status != to_status
    ):
        raise ValueError("Order event does not match its transition and receiver")
    return event


async def order_webhook_status_counts(db: AsyncSession) -> dict[str, int]:
    """Expose queue and terminal counts without receiver, payload, or error details."""
    rows = (
        await db.execute(
            text(
                "SELECT delivery_status,count(*) FROM order_webhook_outbox GROUP BY delivery_status"
            )
        )
    ).all()
    counts: dict[str, int] = dict.fromkeys(("pending", "processing", "sent", "failed"), 0)
    counts.update({status: int(count) for status, count in rows})
    return counts


async def _database_now(db: AsyncSession) -> datetime:
    value = await db.scalar(text("SELECT clock_timestamp()"))
    if not isinstance(value, datetime) or value.utcoffset() is None:
        raise ValueError("Database clock must be timezone aware")
    return value


async def cleanup_order_webhook_terminal(db: AsyncSession, *, now: datetime | None = None) -> int:
    """Delete at most one batch terminal for 30 days; caller owns the transaction."""
    current = now if now is not None else await _database_now(db)
    result = await db.execute(
        text(
            "WITH expired AS (SELECT event_id FROM order_webhook_outbox "
            "WHERE delivery_status IN ('sent','failed') AND terminal_at<=:cutoff "
            "ORDER BY terminal_at,event_id LIMIT :limit FOR UPDATE SKIP LOCKED) "
            "DELETE FROM order_webhook_outbox e USING expired "
            "WHERE e.event_id=expired.event_id RETURNING e.event_id"
        ),
        {
            "cutoff": current - timedelta(days=TERMINAL_RETENTION_DAYS),
            "limit": MAINTENANCE_BATCH_SIZE,
        },
    )
    return len(result.all())


async def _claim_order_webhook(receiver_id: str) -> OrderWebhookClaim | None:
    async with async_session() as db, db.begin():
        now = await _database_now(db)
        await cleanup_order_webhook_terminal(db, now=now)
        await db.execute(
            text(
                "WITH stale AS (SELECT event_id FROM order_webhook_outbox "
                "WHERE receiver_id=:receiver_id AND delivery_status='processing' "
                "AND claim_until<=:now AND attempt_count=:max_attempts "
                "ORDER BY claim_until,event_id LIMIT :limit FOR UPDATE SKIP LOCKED) "
                "UPDATE order_webhook_outbox e SET delivery_status='failed',claim_token=NULL,"
                "claim_until=NULL,terminal_at=:now,last_error_code='claim_expired' "
                "FROM stale WHERE e.event_id=stale.event_id"
            ),
            {
                "receiver_id": receiver_id,
                "now": now,
                "max_attempts": MAX_ATTEMPTS,
                "limit": MAINTENANCE_BATCH_SIZE,
            },
        )
        row = (
            await db.execute(
                text(
                    "SELECT event_id,receiver_id,order_reference,event_status,occurred_at "
                    "FROM order_webhook_outbox WHERE receiver_id=:receiver_id AND "
                    "((delivery_status='pending' AND next_attempt_at<=:now) OR "
                    "(delivery_status='processing' AND claim_until<=:now "
                    "AND attempt_count<:max_attempts)) "
                    "ORDER BY COALESCE(next_attempt_at,claim_until),event_id "
                    "LIMIT 1 FOR UPDATE SKIP LOCKED"
                ),
                {"receiver_id": receiver_id, "now": now, "max_attempts": MAX_ATTEMPTS},
            )
        ).one_or_none()
        if row is None:
            return None
        token = uuid4()
        attempt_count = await db.scalar(
            text(
                "UPDATE order_webhook_outbox SET delivery_status='processing',"
                "attempt_count=attempt_count+1,next_attempt_at=NULL,claim_token=:token,"
                "claim_until=:claim_until WHERE event_id=:event_id RETURNING attempt_count"
            ),
            {
                "event_id": row.event_id,
                "token": token,
                "claim_until": now + timedelta(seconds=CLAIM_SECONDS),
            },
        )
        return OrderWebhookClaim(_event(row), row.receiver_id, token, int(attempt_count))


async def _finish_order_webhook(claim: OrderWebhookClaim, *, success: bool) -> bool:
    async with async_session() as db, db.begin():
        now = await _database_now(db)
        terminal = success or claim.attempt_count >= MAX_ATTEMPTS
        state = "sent" if success else "failed" if terminal else "pending"
        delay = RETRY_BASE_SECONDS * 2 ** (claim.attempt_count - 1)
        result = await db.scalar(
            text(
                "UPDATE order_webhook_outbox SET delivery_status=:state,claim_token=NULL,"
                "claim_until=NULL,next_attempt_at=:next_attempt_at,terminal_at=:terminal_at,"
                "last_error_code=:error WHERE event_id=:event_id AND delivery_status='processing' "
                "AND claim_token=:token AND claim_until>:now RETURNING event_id"
            ),
            {
                "state": state,
                "next_attempt_at": None if terminal else now + timedelta(seconds=delay),
                "terminal_at": now if terminal else None,
                "error": None if success else "delivery_failed",
                "event_id": claim.event.event_id,
                "token": claim.token,
                "now": now,
            },
        )
        return result is not None


async def process_order_webhook_once(transport: OrderWebhookTransport | None) -> bool | None:
    """Attempt one event after a committed claim, using an explicitly injected transport.

    This preparation is restricted to ENVIRONMENT=test. No production transport
    or scheduled worker is registered. Terminal retention runs only when this
    function or the explicit cleanup function is called.
    """
    credentials = settings.order_webhook_credentials()
    if credentials is None:
        return None
    if transport is None:
        raise ValueError("Order webhook transport must be explicitly provided")
    receiver_id, secret = credentials
    claim = await _claim_order_webhook(receiver_id)
    if claim is None:
        return None
    body = event_body(claim.event)
    try:
        await asyncio.wait_for(
            transport.deliver(
                receiver_id=claim.receiver_id,
                event_id=claim.event.event_id,
                body=body,
                signature=sign_event_body(body, secret),
            ),
            timeout=DELIVERY_TIMEOUT_SECONDS,
        )
    except asyncio.CancelledError:
        raise  # The lease resolves an uncertain attempt without immediate replay.
    except Exception:  # noqa: BLE001 - persist only a fixed code, never transport details
        await _finish_order_webhook(claim, success=False)
        return False
    return await _finish_order_webhook(claim, success=True)
