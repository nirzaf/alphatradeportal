import asyncio
from types import SimpleNamespace

import pytest
from app.modules.notifications.models import Notification
from app.modules.notifications.realtime import (
    NOTIFICATION_CHANNEL,
    NOTIFICATION_EVENT,
    NotificationBroker,
    PostgresNotificationListener,
    stream_lifetime_seconds,
)
from app.modules.notifications.router import _notification_stream
from app.modules.notifications.service import create_notification
from app.platform.auth import dependencies as auth_dependencies


class PostgresSession:
    def __init__(self):
        self.added = []
        self.statements = []
        self.parameters = []

    def get_bind(self):
        return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

    def add(self, value):
        self.added.append(value)

    async def execute(self, statement, params=None):
        self.statements.append(statement)
        self.parameters.append(params)


@pytest.mark.asyncio
async def test_notification_creation_stages_row_and_transactional_wakeup():
    session = PostgresSession()

    await create_notification(
        session,
        user_id=42,
        notification_type="order_status",
        title="Private title",
        body="Private body",
        variables={"orderNumber": "AT-1"},
    )

    assert isinstance(session.added[0], Notification)
    assert len(session.statements) == 1
    assert "pg_notify" in str(session.statements[0])
    assert session.parameters[0] == {"channel": NOTIFICATION_CHANNEL, "payload": "42"}
    assert "Private title" not in str(session.parameters[0])
    assert "Private body" not in str(session.parameters[0])


@pytest.mark.asyncio
async def test_mark_read_wakes_only_an_unread_to_read_transition(monkeypatch):
    import app.modules.notifications.realtime as realtime
    import app.modules.notifications.router as notification_router

    notification = SimpleNamespace(read_at=None)
    published_user_ids = []

    async def publish(_db, user_id):
        published_user_ids.append(user_id)

    class Result:
        def scalar_one_or_none(self):
            return notification

    class Session:
        async def execute(self, *_args, **_kwargs):
            return Result()

    monkeypatch.setattr(realtime, "publish_notification_changed", publish)
    user = SimpleNamespace(id=42, role="buyer")

    assert await notification_router.mark_read(7, Session(), user) == {"ok": True}
    assert notification.read_at is not None
    assert published_user_ids == [42]

    assert await notification_router.mark_read(7, Session(), user) == {"ok": True}
    assert published_user_ids == [42]


def test_broker_isolates_users_and_coalesces_wakes():
    broker = NotificationBroker()
    user_a = broker.subscribe(1)
    second_tab_a = broker.subscribe(1)
    user_b = broker.subscribe(2)

    assert broker.publish(1) == 2
    assert broker.publish(1) == 0
    assert user_a.empty() is False
    assert second_tab_a.empty() is False
    assert user_b.empty() is True

    broker.unsubscribe(1, user_a)
    broker.unsubscribe(1, second_tab_a)
    broker.unsubscribe(2, user_b)
    assert broker.subscriber_count == 0


class StreamRequest:
    async def is_disconnected(self):
        return False


@pytest.mark.asyncio
async def test_stream_emits_minimal_event_and_cleans_up(monkeypatch):
    import app.modules.notifications.router as notification_router

    broker = NotificationBroker()
    monkeypatch.setattr(notification_router, "notification_broker", broker)
    stream = _notification_stream(StreamRequest(), user_id=7, max_lifetime_seconds=30)

    assert await anext(stream) == ": connected\n\n"
    assert broker.subscriber_count_for(7) == 1
    broker.publish(7)
    event = await anext(stream)
    assert event == f"event: {NOTIFICATION_EVENT}\ndata: {{}}\n\n"
    assert "7" not in event
    await stream.aclose()
    assert broker.subscriber_count == 0


@pytest.mark.asyncio
async def test_stream_heartbeat_does_not_emit_notification_data(monkeypatch):
    import app.modules.notifications.router as notification_router

    monkeypatch.setattr(notification_router, "NOTIFICATION_STREAM_HEARTBEAT_SECONDS", 0.001)
    broker = NotificationBroker()
    monkeypatch.setattr(notification_router, "notification_broker", broker)
    stream = _notification_stream(StreamRequest(), user_id=8, max_lifetime_seconds=30)
    await anext(stream)

    heartbeat = await asyncio.wait_for(anext(stream), timeout=0.1)
    assert heartbeat == ": keep-alive\n\n"
    await stream.aclose()
    assert broker.subscriber_count == 0


def test_stream_lifetime_respects_verified_expiry():
    assert stream_lifetime_seconds({"exp": 1_000}, now=500) == 470
    assert stream_lifetime_seconds({"exp": 100_000}, now=0) == 8 * 60
    assert stream_lifetime_seconds({}, now=0) == 8 * 60


class FakeConnection:
    def __init__(self):
        self.callback = None
        self.closed = False

    def is_closed(self):
        return self.closed

    async def add_listener(self, _channel, callback):
        self.callback = callback

    async def remove_listener(self, _channel, _callback):
        self.callback = None

    async def close(self):
        self.closed = True


@pytest.mark.asyncio
async def test_listener_reconnects_and_fans_out_without_logging_payload(monkeypatch):
    import app.modules.notifications.realtime as realtime

    monkeypatch.setattr(realtime, "NOTIFICATION_LISTENER_INITIAL_BACKOFF_SECONDS", 0.001)
    monkeypatch.setattr(realtime, "NOTIFICATION_LISTENER_MAX_BACKOFF_SECONDS", 0.002)
    monkeypatch.setattr(realtime, "NOTIFICATION_LISTENER_POLL_SECONDS", 0.001)
    broker = NotificationBroker()
    queue = broker.subscribe(9)
    attempts = 0
    connection = FakeConnection()

    async def connect(_dsn, *, timeout):
        nonlocal attempts
        assert timeout == 1
        attempts += 1
        if attempts == 1:
            raise ConnectionError("database restarting")
        return connection

    listener = PostgresNotificationListener(
        broker,
        database_url="postgresql+asyncpg://user:password@db:5432/app",
        connection_factory=connect,
        connect_timeout_seconds=1,
    )
    await listener.start()
    for _ in range(20):
        if connection.callback is not None:
            break
        await asyncio.sleep(0.002)

    assert attempts >= 2
    assert connection.callback is not None
    connection.callback(connection, 1, NOTIFICATION_CHANNEL, "9")
    assert await asyncio.wait_for(queue.get(), timeout=0.1) is None
    await listener.stop()
    assert connection.closed is True


@pytest.mark.asyncio
async def test_stream_auth_closes_lookup_session_before_return(monkeypatch):
    class Session:
        committed = False
        rolled_back = False
        info = None

        def __init__(self):
            self.info = {}

        async def flush(self):
            return None

        async def commit(self):
            self.committed = True

        async def rollback(self):
            self.rolled_back = True

    class SessionContext:
        def __init__(self):
            self.session = Session()
            self.closed = False

        async def __aenter__(self):
            return self.session

        async def __aexit__(self, *_args):
            self.closed = True

    context = SessionContext()

    class User:
        id = 12
        role = "buyer"
        status = "active"
        last_active_at = None

    async def load_user(_auth_user_id, _db):
        return User()

    monkeypatch.setattr(auth_dependencies, "async_session", lambda: context)
    monkeypatch.setattr(auth_dependencies, "_user_loader", load_user)

    from app.main import app
    from fastapi.routing import APIRoute, iter_route_contexts
    from starlette.requests import Request

    route = next(
        route
        for route in iter_route_contexts(app.routes)
        if isinstance(route.route, APIRoute) and route.path == "/api/v1/notifications/stream"
    )
    request = Request(
        {"type": "http", "method": "GET", "path": route.path, "route": route, "headers": []}
    )
    user = await auth_dependencies.get_current_stream_user({"sub": "auth-12"}, request)

    assert user.id == 12
    assert context.closed is True
    assert context.session.committed is True
    assert context.session.rolled_back is False
