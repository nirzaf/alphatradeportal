import asyncio

import asyncpg
import pytest
from app.modules.notifications.realtime import NOTIFICATION_CHANNEL, _asyncpg_dsn
from app.modules.notifications.service import create_notification
from app.platform.database.database import async_session
from app.platform.settings.config import settings

pytestmark = pytest.mark.integration


async def test_notification_wakeup_is_delivered_only_after_commit():
    listener = await asyncpg.connect(_asyncpg_dsn(settings.database_url))
    delivered = asyncio.Event()
    payloads: list[str] = []

    def on_notification(_connection, _pid, _channel, payload):
        payloads.append(payload)
        delivered.set()

    await listener.add_listener(NOTIFICATION_CHANNEL, on_notification)
    try:
        async with async_session() as session:
            await create_notification(
                session,
                user_id=1,
                notification_type="integration_rollback",
                title="Rolled back notification",
                body="This row must not notify",
            )
            await session.rollback()

        await asyncio.sleep(0.05)
        assert payloads == []

        async with async_session() as session:
            await create_notification(
                session,
                user_id=1,
                notification_type="integration_commit",
                title="Committed notification",
                body="This row must notify",
            )
            await session.commit()

        await asyncio.wait_for(delivered.wait(), timeout=2)
        assert payloads == ["1"]
    finally:
        await listener.remove_listener(NOTIFICATION_CHANNEL, on_notification)
        await listener.close()
