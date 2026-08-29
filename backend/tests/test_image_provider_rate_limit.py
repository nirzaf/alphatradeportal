from datetime import datetime, timedelta, timezone

import pytest
from app.platform.storage import image_provider_rate_limit as limiter


class _Result:
    def __init__(self, row):
        self.row = row

    def scalar_one(self):
        return self.row


class _Session:
    def __init__(self, row):
        self.row = row
        self.calls = 0

    async def execute(self, _statement):
        self.calls += 1
        return _Result(self.row)


@pytest.mark.asyncio
async def test_unthrottled_models_do_not_touch_the_global_throttle():
    session = _Session(None)
    assert await limiter.reserve_image_provider_slot(session, "gemini-3.1-flash-lite-image") is None
    assert session.calls == 0


@pytest.mark.asyncio
async def test_mai_throttle_defers_until_existing_slot():
    future = datetime.now(timezone.utc) + timedelta(seconds=30)
    assert (
        await limiter.reserve_image_provider_slot(_Session(future), "mai-image-2-5-flash") == future
    )


@pytest.mark.asyncio
async def test_mai_throttle_reserves_at_least_sixty_seconds():
    before = datetime.now(timezone.utc)
    session = _Session(before - timedelta(seconds=1))
    assert (
        await limiter.reserve_image_provider_slot(
            session, "mai-image-2-5-flash", interval_seconds=1
        )
        is None
    )
    assert session.calls == 3
