"""Tests for background worker execution and TaskGroup supervision."""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock

import pytest
from app import worker as root_worker
from app.modules.notifications import outbox as outbox_service
from app.modules.notifications import worker as notifications_worker


class SessionContext:
    def __init__(self, session):
        self.session = session

    async def __aenter__(self):
        return self.session

    async def __aexit__(self, *_args):
        return False


@pytest.mark.parametrize(
    ("group", "expected"),
    [
        ("notification", {"outbox", "campaign_fanout", "stock_alert", "task_reminder", "whatsapp"}),
        ("media", {"product_image", "image_variants", "media", "invoice_cleanup"}),
        (
            "maintenance",
            {
                "facebook_health",
                "product_upload",
                "reservation_expiry",
                "mail_transaction_cleanup",
                "catalog_analytics_cleanup",
                "feedback_artifact_cleanup",
                "claim_artifact_cleanup",
                "idempotency_key_cleanup",
            },
        ),
    ],
)
def test_worker_role_selects_only_its_owned_loops(monkeypatch, group, expected):
    monkeypatch.setattr(root_worker.settings, "worker_group", group)
    assert {name for name, _factory in root_worker._worker_loops()} == expected


def test_core_worker_role_remains_a_compatibility_alias(monkeypatch):
    monkeypatch.setattr(root_worker.settings, "worker_group", "core")
    names = {name for name, _factory in root_worker._worker_loops()}
    assert names == {
        "outbox",
        "campaign_fanout",
        "facebook_health",
        "product_upload",
        "reservation_expiry",
        "mail_transaction_cleanup",
        "catalog_analytics_cleanup",
        "feedback_artifact_cleanup",
        "claim_artifact_cleanup",
        "idempotency_key_cleanup",
        "stock_alert",
        "task_reminder",
        "whatsapp",
    }


@pytest.mark.asyncio
async def test_outbox_flush_loop_runs_flush_and_snapshot_when_enabled(monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr(notifications_worker.settings, "outbox_flush_interval_seconds", 0.01)

    async def fake_get_values(_session):
        return {
            "outbox_flush_enabled": True,
            "outbox_flush_batch_size": 42,
            "outbox_flush_interval_seconds": 0.01,
        }

    async def fake_flush(max_items):
        calls.append(f"flush:{max_items}")
        return 1

    async def fake_snapshot(_session):
        calls.append("snapshot")
        return {}

    monkeypatch.setattr(outbox_service, "flush_pending", fake_flush)
    monkeypatch.setattr(outbox_service, "backlog_snapshot", fake_snapshot)

    task = asyncio.create_task(
        notifications_worker.outbox_flush_loop(runtime_settings_provider=fake_get_values)
    )
    # Allow at least one iteration to execute
    await asyncio.sleep(0.05)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task

    assert "flush:42" in calls
    assert "snapshot" in calls


@pytest.mark.asyncio
async def test_outbox_flush_loop_skips_flush_when_disabled(monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr(notifications_worker.settings, "outbox_flush_interval_seconds", 0.01)

    async def fake_get_values(_session):
        return {
            "outbox_flush_enabled": False,
            "outbox_flush_batch_size": 50,
            "outbox_flush_interval_seconds": 0.01,
        }

    async def fake_flush(max_items):
        calls.append(f"flush:{max_items}")
        return 0

    async def fake_snapshot(_session):
        calls.append("snapshot")
        return {}

    monkeypatch.setattr(outbox_service, "flush_pending", fake_flush)
    monkeypatch.setattr(outbox_service, "backlog_snapshot", fake_snapshot)

    task = asyncio.create_task(
        notifications_worker.outbox_flush_loop(runtime_settings_provider=fake_get_values)
    )
    await asyncio.sleep(0.05)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task

    assert not any(c.startswith("flush:") for c in calls)
    assert "snapshot" in calls


@pytest.mark.asyncio
async def test_outbox_flush_loop_survives_transient_exception(monkeypatch):
    attempts = 0
    monkeypatch.setattr(notifications_worker.settings, "outbox_flush_interval_seconds", 0.01)

    async def fake_get_values(_session):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise RuntimeError("Database connection dropped")
        return {
            "outbox_flush_enabled": True,
            "outbox_flush_batch_size": 10,
            "outbox_flush_interval_seconds": 0.01,
        }

    async def fake_flush(max_items):
        return 0

    async def fake_snapshot(_session):
        return {}

    monkeypatch.setattr(outbox_service, "flush_pending", fake_flush)
    monkeypatch.setattr(outbox_service, "backlog_snapshot", fake_snapshot)

    task = asyncio.create_task(
        notifications_worker.outbox_flush_loop(runtime_settings_provider=fake_get_values)
    )
    # Wait across multiple intervals to ensure it survived the first error
    await asyncio.sleep(0.06)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task

    assert attempts >= 2


@pytest.mark.asyncio
async def test_worker_heartbeat_loop_propagates_cancellation(monkeypatch):
    async def cancelled(_group):
        raise asyncio.CancelledError

    monkeypatch.setattr(root_worker, "touch_worker_heartbeat", cancelled)

    with pytest.raises(asyncio.CancelledError):
        await root_worker.worker_heartbeat_loop()


@pytest.mark.asyncio
async def test_worker_supervision_cancels_siblings_on_failure(monkeypatch):
    sibling_cancelled = False
    dispose_called = False
    registered_provider = None
    registered_enhancement_notifier = None

    async def failing_worker(*_args, **_kwargs):
        await asyncio.sleep(0.01)
        raise ValueError("Fatal worker error")

    async def sibling_worker():
        nonlocal sibling_cancelled
        try:
            while True:
                await asyncio.sleep(0.01)
        except asyncio.CancelledError:
            sibling_cancelled = True
            raise

    class MockEngine:
        async def dispose(self):
            nonlocal dispose_called
            dispose_called = True

    def fake_register_settings_provider(provider):
        nonlocal registered_provider
        registered_provider = provider

    def fake_register_image_enhancement_notifier(notifier):
        nonlocal registered_enhancement_notifier
        registered_enhancement_notifier = notifier

    monkeypatch.setattr(root_worker, "outbox_flush_loop", failing_worker)
    monkeypatch.setattr(root_worker, "campaign_fanout_worker_loop", sibling_worker)
    monkeypatch.setattr(root_worker, "image_enhancement_worker_loop", sibling_worker)
    monkeypatch.setattr(root_worker, "image_variant_worker_loop", sibling_worker)
    monkeypatch.setattr(root_worker, "media_enhancement_worker_loop", sibling_worker)
    monkeypatch.setattr(root_worker, "product_upload_worker_loop", sibling_worker)
    monkeypatch.setattr(root_worker, "reservation_expiry_worker_loop", sibling_worker)
    monkeypatch.setattr(root_worker, "invoice_cleanup_worker_loop", sibling_worker)
    monkeypatch.setattr(root_worker, "mail_transaction_cleanup_loop", sibling_worker)
    monkeypatch.setattr(root_worker, "catalog_analytics_cleanup_loop", sibling_worker)
    monkeypatch.setattr(root_worker, "feedback_artifact_cleanup_loop", sibling_worker)
    monkeypatch.setattr(root_worker, "claim_artifact_cleanup_loop", sibling_worker)
    monkeypatch.setattr(root_worker, "register_settings_provider", fake_register_settings_provider)
    monkeypatch.setattr(
        root_worker,
        "register_image_enhancement_notifier",
        fake_register_image_enhancement_notifier,
    )
    monkeypatch.setattr(root_worker, "engine", MockEngine())

    with pytest.raises(ExceptionGroup) as exc_info:
        await root_worker.main()

    assert sibling_cancelled is True
    assert dispose_called is True
    assert registered_provider is root_worker.get_values
    assert registered_enhancement_notifier is root_worker.notify_image_enhancement_ready
    assert any(
        isinstance(e, ValueError) and "Fatal worker error" in str(e)
        for e in exc_info.value.exceptions
    )


@pytest.mark.asyncio
async def test_mail_transaction_cleanup_loop_commits_and_logs(monkeypatch):
    monkeypatch.setattr(
        notifications_worker, "run_mail_transaction_cleanup_cycle", AsyncMock(return_value=(3, 1))
    )
    monkeypatch.setattr(
        notifications_worker.settings, "mail_transaction_cleanup_interval_seconds", 0.01
    )

    async def stop_after_cycle(_seconds):
        raise asyncio.CancelledError

    monkeypatch.setattr(notifications_worker.asyncio, "sleep", stop_after_cycle)

    with pytest.raises(asyncio.CancelledError):
        await notifications_worker.mail_transaction_cleanup_loop()

    notifications_worker.run_mail_transaction_cleanup_cycle.assert_awaited_once()


@pytest.mark.asyncio
async def test_mail_transaction_cleanup_loop_recovers_from_failure(monkeypatch):
    monkeypatch.setattr(
        notifications_worker,
        "run_mail_transaction_cleanup_cycle",
        AsyncMock(side_effect=RuntimeError("database unavailable")),
    )
    monkeypatch.setattr(
        notifications_worker.settings, "mail_transaction_cleanup_interval_seconds", 0.01
    )

    async def stop_after_cycle(_seconds):
        raise asyncio.CancelledError

    monkeypatch.setattr(notifications_worker.asyncio, "sleep", stop_after_cycle)

    with pytest.raises(asyncio.CancelledError):
        await notifications_worker.mail_transaction_cleanup_loop()

    notifications_worker.run_mail_transaction_cleanup_cycle.assert_awaited_once()


@pytest.mark.asyncio
async def test_mail_transaction_cleanup_commits_each_batch_and_honors_cycle_limit(monkeypatch):
    sessions = [AsyncMock(), AsyncMock(), AsyncMock()]
    contexts = [SessionContext(session) for session in sessions]
    monkeypatch.setattr(notifications_worker, "async_session", lambda: contexts.pop(0))
    cleanup = AsyncMock(side_effect=[2, 2, 2])
    monkeypatch.setattr(notifications_worker, "delete_expired_mail_transaction_batch", cleanup)

    deleted, batches = await notifications_worker.run_mail_transaction_cleanup_cycle(
        retention_days=30,
        batch_size=2,
        max_batches=2,
        job_id="cleanup-cycle-123",
    )

    assert (deleted, batches) == (4, 2)
    assert cleanup.await_count == 2
    for session in sessions[:2]:
        session.commit.assert_awaited_once()


@pytest.mark.asyncio
async def test_mail_transaction_cleanup_failure_after_commit_keeps_first_commit(monkeypatch):
    first, second = AsyncMock(), AsyncMock()
    contexts = [SessionContext(first), SessionContext(second)]
    monkeypatch.setattr(notifications_worker, "async_session", lambda: contexts.pop(0))
    cleanup = AsyncMock(side_effect=[2, RuntimeError("second batch failed")])
    monkeypatch.setattr(notifications_worker, "delete_expired_mail_transaction_batch", cleanup)

    with pytest.raises(RuntimeError, match="second batch failed"):
        await notifications_worker.run_mail_transaction_cleanup_cycle(
            retention_days=30,
            batch_size=2,
            max_batches=3,
            job_id="cleanup-cycle-456",
        )

    first.commit.assert_awaited_once()
    second.commit.assert_not_awaited()
