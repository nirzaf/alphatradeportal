"""Transient notification wake-ups for the FastAPI process.

PostgreSQL remains the durable source of truth.  This module only carries a
small user-scoped wake-up from a transactional ``pg_notify`` to in-process SSE
subscribers; notification contents never cross this boundary.
"""

from __future__ import annotations

import asyncio
import contextlib
import math
import time
from collections.abc import Awaitable, Callable
from typing import Any

import asyncpg
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.observability.observability import log_event
from app.platform.settings.config import settings

NOTIFICATION_CHANNEL = "alphatrade_notification_changed"
NOTIFICATION_EVENT = "notification.changed"
STOCK_CHANGE_CHANNEL = "alphatrade_stock_changed"
STOCK_CHANGE_EVENT = "stock.changed"
STOCK_CHANGE_PAYLOAD = "changed"
APP_UPDATE_EVENT = "app.update.requested"
NOTIFICATION_STREAM_HEARTBEAT_SECONDS = 25.0
NOTIFICATION_STREAM_MAX_LIFETIME_SECONDS = 8 * 60
NOTIFICATION_STREAM_CLOCK_SKEW_SECONDS = 30
NOTIFICATION_LISTENER_INITIAL_BACKOFF_SECONDS = 1.0
NOTIFICATION_LISTENER_MAX_BACKOFF_SECONDS = 30.0
NOTIFICATION_LISTENER_POLL_SECONDS = 1.0
NOTIFICATION_LISTENER_SHUTDOWN_TIMEOUT_SECONDS = 2.0


class NotificationBroker:
    """Maintain bounded, coalescing queues for connected user streams."""

    def __init__(self, *, queue_size: int = 1) -> None:
        if queue_size < 1:
            raise ValueError("queue_size must be positive")
        self._queue_size = queue_size
        self._subscribers: dict[int, set[asyncio.Queue[None]]] = {}
        self._pending_events: dict[asyncio.Queue[None], set[str]] = {}

    def subscribe(self, user_id: int) -> asyncio.Queue[None]:
        queue: asyncio.Queue[None] = asyncio.Queue(maxsize=self._queue_size)
        self._subscribers.setdefault(user_id, set()).add(queue)
        self._pending_events[queue] = set()
        return queue

    def unsubscribe(self, user_id: int, queue: asyncio.Queue[None]) -> None:
        subscribers = self._subscribers.get(user_id)
        if subscribers is None:
            return
        subscribers.discard(queue)
        self._pending_events.pop(queue, None)
        if not subscribers:
            self._subscribers.pop(user_id, None)

    def publish(self, user_id: int) -> int:
        """Wake every stream for ``user_id`` once, coalescing pending wakes."""
        subscribers = tuple(self._subscribers.get(user_id, ()))
        return self._publish(subscribers, NOTIFICATION_EVENT)

    def publish_stock_changed(self) -> int:
        """Wake all active streams with a non-sensitive stock invalidation."""
        subscribers = tuple(
            queue for user_queues in self._subscribers.values() for queue in user_queues
        )
        return self._publish(subscribers, STOCK_CHANGE_EVENT)

    def publish_app_update_requested(self, user_id: int) -> int:
        """Wake the subject's connected sessions without carrying release or account data."""
        return self._publish(tuple(self._subscribers.get(user_id, ())), APP_UPDATE_EVENT)

    def _publish(self, queues: tuple[asyncio.Queue[None], ...], event: str) -> int:
        delivered = 0
        for queue in queues:
            pending = self._pending_events.get(queue)
            if pending is None:
                continue
            was_empty = not pending
            pending.add(event)
            if not was_empty:
                continue
            try:
                queue.put_nowait(None)
                delivered += 1
            except asyncio.QueueFull:
                # Retain event types in the bounded pending set. A later
                # consumer drain delivers every distinct reason once.
                continue
        return delivered

    def take_pending_events(self, queue: asyncio.Queue[None]) -> tuple[str, ...]:
        events = self._pending_events.get(queue)
        if not events:
            return ()
        pending = tuple(
            event
            for event in (NOTIFICATION_EVENT, STOCK_CHANGE_EVENT, APP_UPDATE_EVENT)
            if event in events
        )
        events.clear()
        return pending

    @property
    def subscriber_count(self) -> int:
        return sum(len(subscribers) for subscribers in self._subscribers.values())

    def subscriber_count_for(self, user_id: int) -> int:
        return len(self._subscribers.get(user_id, ()))


def _asyncpg_dsn(database_url: str) -> str:
    """Convert SQLAlchemy's asyncpg URL into an asyncpg connection URL."""
    url = make_url(database_url)
    if url.drivername.startswith("postgresql+"):
        url = url.set(drivername="postgresql")
    return url.render_as_string(hide_password=False)


async def publish_notification_changed(db: AsyncSession, user_id: int) -> None:
    """Publish a transactional wake-up after a notification row is staged.

    ``pg_notify`` is transactional: PostgreSQL delivers it only if the
    request's surrounding transaction commits.  The small binding check keeps
    lightweight unit-test sessions from needing to emulate PostgreSQL while
    real SQLAlchemy sessions always execute the statement on their configured
    PostgreSQL engine.
    """
    if user_id <= 0:
        return

    get_bind = getattr(db, "get_bind", None)
    if not callable(get_bind):
        return
    bind = get_bind()
    dialect_name = getattr(getattr(bind, "dialect", None), "name", None)
    if dialect_name and dialect_name != "postgresql":
        return

    await db.execute(
        text("SELECT pg_notify(:channel, :payload)"),
        {"channel": NOTIFICATION_CHANNEL, "payload": str(user_id)},
    )


async def publish_stock_changed(db: AsyncSession) -> None:
    """Schedule one payload-free invalidation for delivery after commit."""
    get_bind = getattr(db, "get_bind", None)
    if not callable(get_bind):
        return
    bind = get_bind()
    dialect_name = getattr(getattr(bind, "dialect", None), "name", None)
    if dialect_name and dialect_name != "postgresql":
        return
    await db.execute(
        text("SELECT pg_notify(:channel, :payload)"),
        {"channel": STOCK_CHANGE_CHANNEL, "payload": STOCK_CHANGE_PAYLOAD},
    )


async def publish_app_update_requested(db: AsyncSession, user_id: int) -> None:
    """Schedule a payload-free self-session wake-up after its intent commits."""
    if user_id <= 0:
        return
    get_bind = getattr(db, "get_bind", None)
    if not callable(get_bind):
        return
    bind = get_bind()
    dialect_name = getattr(getattr(bind, "dialect", None), "name", None)
    if dialect_name and dialect_name != "postgresql":
        return
    await db.execute(
        text("SELECT pg_notify(:channel, :payload)"),
        {
            "channel": NOTIFICATION_CHANNEL,
            "payload": f"{user_id}:{APP_UPDATE_EVENT}",
        },
    )


def stream_lifetime_seconds(identity: dict[str, Any], *, now: float | None = None) -> int:
    """Keep an SSE connection below the verified access-token expiry."""
    current_time = time.time() if now is None else now
    expiry = identity.get("exp")
    if isinstance(expiry, bool) or not isinstance(expiry, (int, float)):
        return NOTIFICATION_STREAM_MAX_LIFETIME_SECONDS
    remaining = float(expiry) - current_time - NOTIFICATION_STREAM_CLOCK_SKEW_SECONDS
    if not math.isfinite(remaining):
        return NOTIFICATION_STREAM_MAX_LIFETIME_SECONDS
    return max(1, min(NOTIFICATION_STREAM_MAX_LIFETIME_SECONDS, int(remaining)))


ConnectionFactory = Callable[..., Awaitable[asyncpg.Connection]]


class PostgresNotificationListener:
    """One dedicated LISTEN connection per FastAPI process."""

    def __init__(
        self,
        broker: NotificationBroker,
        *,
        database_url: str,
        connection_factory: ConnectionFactory | None = None,
        connect_timeout_seconds: float | None = None,
    ) -> None:
        self._broker = broker
        self._dsn = _asyncpg_dsn(database_url)
        self._connection_factory = connection_factory or asyncpg.connect
        self._connect_timeout_seconds = (
            connect_timeout_seconds
            if connect_timeout_seconds is not None
            else settings.database_connect_timeout_seconds
        )
        self._task: asyncio.Task[None] | None = None
        self._stop_event: asyncio.Event | None = None
        self._connection: asyncpg.Connection | None = None

    async def start(self) -> None:
        if self._task is not None and not self._task.done():
            return
        self._stop_event = asyncio.Event()
        self._task = asyncio.create_task(
            self._run(self._stop_event), name="postgres-notification-listener"
        )

    async def stop(self) -> None:
        task = self._task
        stop_event = self._stop_event
        if task is None or stop_event is None:
            return
        stop_event.set()
        connection = self._connection
        if connection is not None and not connection.is_closed():
            with contextlib.suppress(Exception):
                await connection.close()
        try:
            await asyncio.wait_for(
                asyncio.shield(task), timeout=NOTIFICATION_LISTENER_SHUTDOWN_TIMEOUT_SECONDS
            )
        except asyncio.TimeoutError:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
        except asyncio.CancelledError:
            pass
        self._task = None
        self._stop_event = None
        self._connection = None

    async def _run(self, stop_event: asyncio.Event) -> None:
        backoff_seconds = NOTIFICATION_LISTENER_INITIAL_BACKOFF_SECONDS
        while not stop_event.is_set():
            connection: asyncpg.Connection | None = None
            try:
                connect_timeout = max(1, math.ceil(self._connect_timeout_seconds))
                connection = await self._connection_factory(self._dsn, timeout=connect_timeout)
                self._connection = connection
                await connection.add_listener(NOTIFICATION_CHANNEL, self._on_notification)
                await connection.add_listener(STOCK_CHANGE_CHANNEL, self._on_notification)
                log_event(
                    action="notifications.listener.connected",
                    status=200,
                    component="notifications",
                    message="PostgreSQL notification listener connected",
                )
                backoff_seconds = NOTIFICATION_LISTENER_INITIAL_BACKOFF_SECONDS

                while not stop_event.is_set():
                    if connection.is_closed():
                        raise ConnectionError("notification listener connection closed")
                    try:
                        await asyncio.wait_for(
                            stop_event.wait(), timeout=NOTIFICATION_LISTENER_POLL_SECONDS
                        )
                    except asyncio.TimeoutError:
                        continue
                return
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 - listener must keep HTTP available
                if not stop_event.is_set():
                    log_event(
                        action="notifications.listener.unavailable",
                        status=503,
                        level="WARN",
                        component="notifications",
                        error_type=type(exc).__name__,
                        message="PostgreSQL notification listener unavailable; retrying",
                        backoff_seconds=backoff_seconds,
                    )
            finally:
                if connection is not None:
                    with contextlib.suppress(Exception):
                        await connection.remove_listener(
                            NOTIFICATION_CHANNEL, self._on_notification
                        )
                    with contextlib.suppress(Exception):
                        await connection.remove_listener(
                            STOCK_CHANGE_CHANNEL, self._on_notification
                        )
                    with contextlib.suppress(Exception):
                        await connection.close()
                if self._connection is connection:
                    self._connection = None

            if stop_event.is_set():
                return
            try:
                await asyncio.wait_for(stop_event.wait(), timeout=backoff_seconds)
            except asyncio.TimeoutError:
                pass
            backoff_seconds = min(NOTIFICATION_LISTENER_MAX_BACKOFF_SECONDS, backoff_seconds * 2)

    def _on_notification(
        self,
        _connection: asyncpg.Connection,
        _pid: int,
        channel: str,
        payload: str,
    ) -> None:
        if channel == STOCK_CHANGE_CHANNEL:
            if payload == STOCK_CHANGE_PAYLOAD:
                self._broker.publish_stock_changed()
            return
        if channel != NOTIFICATION_CHANNEL:
            return
        if ":" in payload:
            user_raw, event = payload.split(":", 1)
            if event != APP_UPDATE_EVENT:
                return
            try:
                user_id = int(user_raw)
            except (TypeError, ValueError):
                return
            if user_id > 0:
                self._broker.publish_app_update_requested(user_id)
            return
        try:
            user_id = int(payload)
        except (TypeError, ValueError):
            return
        if user_id > 0:
            self._broker.publish(user_id)


notification_broker = NotificationBroker()
notification_listener = PostgresNotificationListener(
    notification_broker,
    database_url=settings.database_url,
)


__all__ = [
    "NOTIFICATION_CHANNEL",
    "NOTIFICATION_EVENT",
    "APP_UPDATE_EVENT",
    "STOCK_CHANGE_CHANNEL",
    "STOCK_CHANGE_EVENT",
    "STOCK_CHANGE_PAYLOAD",
    "NOTIFICATION_LISTENER_INITIAL_BACKOFF_SECONDS",
    "NOTIFICATION_LISTENER_MAX_BACKOFF_SECONDS",
    "NOTIFICATION_LISTENER_SHUTDOWN_TIMEOUT_SECONDS",
    "NOTIFICATION_STREAM_CLOCK_SKEW_SECONDS",
    "NOTIFICATION_STREAM_HEARTBEAT_SECONDS",
    "NOTIFICATION_STREAM_MAX_LIFETIME_SECONDS",
    "NotificationBroker",
    "PostgresNotificationListener",
    "notification_broker",
    "notification_listener",
    "publish_notification_changed",
    "publish_app_update_requested",
    "publish_stock_changed",
    "stream_lifetime_seconds",
]
