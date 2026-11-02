"""Low-stock mail must never broaden the explicitly selected Admin audience."""

from unittest.mock import AsyncMock

import pytest
from app.modules.notifications import low_stock_email


@pytest.mark.asyncio
@pytest.mark.parametrize("identifier", [None, "", "-1", "1; DROP TABLE x", "9" * 20])
async def test_invalid_delivery_identity_never_reads_or_sends(identifier):
    db = AsyncMock()
    send = AsyncMock()
    assert not await low_stock_email.send_selected_admin_alert(
        identifier, "admin@example.test", {}, "stable-key", send, db=db
    )
    db.execute.assert_not_called()
    send.assert_not_called()


@pytest.mark.asyncio
async def test_removed_or_unverified_recipient_is_not_sent(monkeypatch):
    monkeypatch.setattr(low_stock_email, "policy_lock", AsyncMock())
    db = AsyncMock()
    db.scalar.return_value = None
    send = AsyncMock()
    assert not await low_stock_email.send_selected_admin_alert(
        "11", "admin@example.test", {}, "stable-key", send, db=db
    )
    send.assert_not_called()
    assert db.execute.await_count == 1


@pytest.mark.asyncio
async def test_current_recipient_uses_original_outbox_delivery_key(monkeypatch):
    lock = AsyncMock()
    monkeypatch.setattr(low_stock_email, "policy_lock", lock)
    db = AsyncMock()
    db.scalar.return_value = 7
    send = AsyncMock()
    data = {"productName": "Test", "available": 2, "threshold": 5, "unit": "each"}
    assert await low_stock_email.send_selected_admin_alert(
        "11", "admin@example.test", data, "email-outbox:27", send, db=db
    )
    lock.assert_awaited_once_with(db)
    send.assert_awaited_once_with("staff-low-stock", "admin@example.test", data, "email-outbox:27")
    assert db.scalar.call_args.args[1] == {"delivery_id": 11, "email": "admin@example.test"}


@pytest.mark.asyncio
async def test_failed_eligibility_read_never_sends(monkeypatch):
    monkeypatch.setattr(low_stock_email, "policy_lock", AsyncMock())
    db = AsyncMock()
    db.scalar.side_effect = RuntimeError("read unavailable")
    send = AsyncMock()
    with pytest.raises(RuntimeError, match="read unavailable"):
        await low_stock_email.send_selected_admin_alert(
            "11", "admin@example.test", {}, "stable-key", send, db=db
        )
    send.assert_not_called()


@pytest.mark.asyncio
async def test_legacy_outbox_path_also_suppresses_removed_admin(monkeypatch):
    from app.modules.notifications import outbox
    from app.modules.notifications.email_outbox import EmailOutbox

    send = AsyncMock()
    guard = AsyncMock(return_value=False)
    monkeypatch.setattr(low_stock_email, "send_selected_admin_alert", guard)
    monkeypatch.setattr(outbox, "send_business_mail", send)
    entry = EmailOutbox(
        id=11,
        template="staff-low-stock",
        recipient="admin@example.test",
        data_json={},
        entity_type="low_stock",
        entity_id="7",
        retry_count=0,
        status="pending",
    )
    assert not await outbox.try_deliver(entry)
    assert entry.status == "failed"
    assert entry.last_error == "LOW_STOCK_RECIPIENT_INELIGIBLE"
    assert entry.next_attempt_at is None
    send.assert_not_called()
    guard.assert_awaited_once()
