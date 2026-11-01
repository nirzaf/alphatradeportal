import asyncio
from types import SimpleNamespace

import pytest
from app.modules.notifications.access import notification_predicate
from app.modules.notifications.models import Notification
from app.modules.notifications.realtime import (
    NOTIFICATION_CHANNEL,
    NOTIFICATION_EVENT,
    STOCK_CHANGE_CHANNEL,
    STOCK_CHANGE_EVENT,
    STOCK_CHANGE_PAYLOAD,
    NotificationBroker,
    PostgresNotificationListener,
    publish_stock_changed,
    stream_lifetime_seconds,
)
from app.modules.notifications.router import (
    _is_canonical_task_id,
    _notification_stream,
    _notification_target,
)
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
async def test_stock_invalidation_is_transactional_and_contains_no_stock_facts():
    session = PostgresSession()

    await publish_stock_changed(session)

    assert len(session.statements) == 1
    assert "pg_notify" in str(session.statements[0])
    assert session.parameters == [
        {"channel": STOCK_CHANGE_CHANNEL, "payload": STOCK_CHANGE_PAYLOAD}
    ]
    assert "product" not in str(session.parameters[0]).lower()
    assert "quantity" not in str(session.parameters[0]).lower()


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


def test_broker_coalesces_distinct_notification_and_stock_reasons():
    broker = NotificationBroker()
    first = broker.subscribe(1)
    second = broker.subscribe(2)

    assert broker.publish(1) == 1
    assert broker.publish_stock_changed() == 1
    assert first.get_nowait() is None
    assert broker.take_pending_events(first) == (NOTIFICATION_EVENT, STOCK_CHANGE_EVENT)
    assert second.get_nowait() is None
    assert broker.take_pending_events(second) == (STOCK_CHANGE_EVENT,)
    assert first.empty() and second.empty()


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
async def test_stream_emits_both_coalesced_event_types_without_payload(monkeypatch):
    import app.modules.notifications.router as notification_router

    broker = NotificationBroker()
    monkeypatch.setattr(notification_router, "notification_broker", broker)
    stream = _notification_stream(StreamRequest(), user_id=7, max_lifetime_seconds=30)
    assert await anext(stream) == ": connected\n\n"

    broker.publish(7)
    broker.publish_stock_changed()
    assert await anext(stream) == f"event: {NOTIFICATION_EVENT}\ndata: {{}}\n\n"
    assert await anext(stream) == f"event: {STOCK_CHANGE_EVENT}\ndata: {{}}\n\n"
    await stream.aclose()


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


@pytest.mark.parametrize(
    ("entity_id", "expected"),
    [
        ("1", {"version": 1, "kind": "task", "id": "1"}),
        ("9223372036854775807", {"version": 1, "kind": "task", "id": "9223372036854775807"}),
        ("0", None),
        ("01", None),
        ("9223372036854775808", None),
        ("1e2", None),
    ],
)
def test_task_notification_target_preserves_bigint_and_rejects_invalid_id(entity_id, expected):
    item = SimpleNamespace(entity_type="task", entity_id=entity_id)
    assert _notification_target(item) == expected
    assert _is_canonical_task_id(entity_id) is (expected is not None)


@pytest.mark.parametrize(
    "entity_id,expected",
    [
        ("123", {"version": 1, "kind": "inventoryProduct", "productId": "123"}),
        (
            "9223372036854775807",
            {"version": 1, "kind": "inventoryProduct", "productId": "9223372036854775807"},
        ),
        ("0", None),
        ("01", None),
        ("9223372036854775808", None),
    ],
)
def test_inventory_notification_target_preserves_bigint_and_rejects_invalid_id(entity_id, expected):
    item = SimpleNamespace(entity_type="inventory_product", entity_id=entity_id)
    assert _notification_target(item) == expected


@pytest.mark.asyncio
async def test_low_stock_notification_visibility_requires_current_inventory_read_and_no_support(
    monkeypatch,
):
    import app.modules.notifications.access as access

    async def current_policy(_user, _db):
        return {"result": SimpleNamespace(valid=True, permissions={"inventory.read"})}

    monkeypatch.setattr(access, "current_policy", current_policy)
    user = SimpleNamespace(id=7, role="catalog_staff")
    ordinary_db = SimpleNamespace(info={})
    visible = await notification_predicate(ordinary_db, user)
    assert "inventory_product" in str(visible.compile(compile_kwargs={"literal_binds": True}))

    support_db = SimpleNamespace(info={"request_identity": {"support_session_id": "support"}})
    hidden = await notification_predicate(support_db, user)
    assert "inventory_product" not in str(hidden.compile(compile_kwargs={"literal_binds": True}))

    async def no_inventory_read(_user, _db):
        return {"result": SimpleNamespace(valid=True, permissions={"catalog.read"})}

    monkeypatch.setattr(access, "current_policy", no_inventory_read)
    hidden = await notification_predicate(ordinary_db, user)
    assert "inventory_product" not in str(hidden.compile(compile_kwargs={"literal_binds": True}))


@pytest.mark.parametrize("role", ["buyer", "super_admin"])
@pytest.mark.asyncio
async def test_non_staff_notification_filter_keeps_null_history_with_valid_postgres_sql(role):
    from sqlalchemy import select
    from sqlalchemy.dialects import postgresql

    predicate = await notification_predicate(SimpleNamespace(info={}), SimpleNamespace(role=role))
    sql = str(select(Notification.id).where(predicate).compile(dialect=postgresql.dialect()))

    assert "IS NULL" in sql
    assert "NOT IN" in sql
    assert "IS NOT %(entity_type" not in sql


class FakeConnection:
    def __init__(self):
        self.callback = None
        self.callbacks = {}
        self.closed = False

    def is_closed(self):
        return self.closed

    async def add_listener(self, channel, callback):
        self.callback = callback
        self.callbacks[channel] = callback

    async def remove_listener(self, channel, callback):
        if self.callbacks.get(channel) is callback:
            self.callbacks.pop(channel, None)
        self.callback = next(iter(self.callbacks.values()), None)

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
        if connection.callbacks.get(NOTIFICATION_CHANNEL) is not None:
            break
        await asyncio.sleep(0.002)

    assert attempts >= 2
    assert connection.callback is not None
    connection.callback(connection, 1, NOTIFICATION_CHANNEL, "9")
    assert await asyncio.wait_for(queue.get(), timeout=0.1) is None
    await listener.stop()
    assert connection.closed is True


@pytest.mark.asyncio
async def test_listener_broadcasts_only_fixed_stock_invalidation_payload(monkeypatch):
    import app.modules.notifications.realtime as realtime

    monkeypatch.setattr(realtime, "NOTIFICATION_LISTENER_INITIAL_BACKOFF_SECONDS", 0.001)
    monkeypatch.setattr(realtime, "NOTIFICATION_LISTENER_MAX_BACKOFF_SECONDS", 0.002)
    monkeypatch.setattr(realtime, "NOTIFICATION_LISTENER_POLL_SECONDS", 0.001)
    broker = NotificationBroker()
    queue = broker.subscribe(9)
    connection = FakeConnection()

    async def connect(_dsn, *, timeout):
        assert timeout == 1
        return connection

    listener = PostgresNotificationListener(
        broker,
        database_url="postgresql+asyncpg://user:password@db:5432/app",
        connection_factory=connect,
        connect_timeout_seconds=1,
    )
    await listener.start()
    for _ in range(20):
        if connection.callbacks.get(STOCK_CHANGE_CHANNEL) is not None:
            break
        await asyncio.sleep(0.002)

    callback = connection.callbacks[STOCK_CHANGE_CHANNEL]
    callback(connection, 1, STOCK_CHANGE_CHANNEL, "product=123")
    assert queue.empty()
    callback(connection, 1, STOCK_CHANGE_CHANNEL, STOCK_CHANGE_PAYLOAD)
    assert await asyncio.wait_for(queue.get(), timeout=0.1) is None
    assert broker.take_pending_events(queue) == (STOCK_CHANGE_EVENT,)
    await listener.stop()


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
