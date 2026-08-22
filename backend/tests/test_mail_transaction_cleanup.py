from datetime import datetime, timezone

import pytest

from app.modules.notifications.mail_transaction_cleanup import cleanup_mail_transaction_events

from .conftest import FakeResult, FakeSession


@pytest.mark.asyncio
async def test_mail_transaction_cleanup_deletes_in_bounded_batches():
    first_ids = FakeResult(rows=[1, 2])
    delete_result = FakeResult()
    delete_result.rowcount = 2
    session = FakeSession([first_ids, delete_result])

    deleted = await cleanup_mail_transaction_events(
        session,
        retention_days=180,
        batch_size=2,
        now=datetime(2026, 8, 22, tzinfo=timezone.utc),
    )

    assert deleted == 2
    assert len(session.results) == 0


@pytest.mark.asyncio
async def test_mail_transaction_cleanup_stops_when_a_delete_affects_no_rows():
    session = FakeSession([FakeResult(rows=[1])])
    delete_result = FakeResult()
    delete_result.rowcount = 0
    session.results.append(delete_result)

    deleted = await cleanup_mail_transaction_events(
        session,
        retention_days=180,
        batch_size=2,
        now=datetime(2026, 8, 22, tzinfo=timezone.utc),
    )

    assert deleted == 0
    assert len(session.results) == 0


@pytest.mark.asyncio
async def test_mail_transaction_cleanup_returns_zero_when_no_expired_rows():
    session = FakeSession([FakeResult(rows=[])])

    deleted = await cleanup_mail_transaction_events(
        session,
        retention_days=180,
        batch_size=2,
        now=datetime(2026, 8, 22, tzinfo=timezone.utc),
    )

    assert deleted == 0
