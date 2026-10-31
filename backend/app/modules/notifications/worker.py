"""Background worker entrypoints for notifications outbox delivery."""

from __future__ import annotations

import asyncio
import random
import time
from collections.abc import Awaitable, Callable
from typing import Any

from app.modules.notifications import outbox as outbox_service
from app.modules.notifications.mail_transaction_cleanup import delete_expired_mail_transaction_batch
from app.platform.database.database import async_session
from app.platform.observability.observability import (
    context as observability_context,
)
from app.platform.observability.observability import (
    get_context,
    log_event,
    new_correlation_id,
)
from app.platform.settings.config import settings

SettingsProvider = Callable[[Any], Awaitable[dict[str, Any]]]


async def stock_alert_worker_loop() -> None:
    """Notify Buyers of restocks and configured staff of low-stock crossings."""
    from app.modules.notifications.low_stock_alerts import process_low_stock_alert_batch
    from app.modules.notifications.stock_alerts_router import process_stock_alert_batch

    while True:
        for action, component, processor in (
            ("stock_alert.worker.failed", "stock_alert", process_stock_alert_batch),
            (
                "low_stock_alert.worker.failed",
                "low_stock_alert",
                process_low_stock_alert_batch,
            ),
        ):
            try:
                await processor()
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 - one queue must not starve the other
                log_event(
                    action=action,
                    status=500,
                    level="ERROR",
                    component=component,
                    error_type=type(exc).__name__,
                    message="Stock alert worker cycle failed",
                )
        await asyncio.sleep(settings.stock_alert_worker_interval_seconds)


async def _default_runtime_settings(_session: Any) -> dict[str, Any]:
    return {
        "outbox_flush_enabled": settings.outbox_flush_enabled,
        "outbox_flush_batch_size": settings.outbox_flush_batch_size,
        "outbox_flush_interval_seconds": settings.outbox_flush_interval_seconds,
    }


async def outbox_flush_loop(
    runtime_settings_provider: SettingsProvider | None = None,
) -> None:
    """Background loop: deliver pending transactional emails."""
    settings_fn = runtime_settings_provider or _default_runtime_settings
    interval_seconds = settings.outbox_flush_interval_seconds
    attempt = 0
    while True:
        attempt += 1
        job_id = new_correlation_id()
        started = time.perf_counter()
        processed = 0
        try:
            async with async_session() as session:
                values = await settings_fn(session)
            with observability_context(correlation_id=job_id):
                if values.get("outbox_flush_enabled", settings.outbox_flush_enabled):
                    batch_size = values.get(
                        "outbox_flush_batch_size", settings.outbox_flush_batch_size
                    )
                    processed = await outbox_service.flush_pending(max_items=batch_size)
                async with async_session() as snapshot_session:
                    await outbox_service.backlog_snapshot(snapshot_session)
                interval_seconds = values.get(
                    "outbox_flush_interval_seconds", settings.outbox_flush_interval_seconds
                )
                log_event(
                    action="background.outbox.flush_completed",
                    status=200,
                    level="INFO" if processed == 0 else "DEBUG",
                    status_code=200,
                    message="Outbox flush cycle completed",
                    attempt=attempt,
                    job_type="outbox_flush",
                    job_id=job_id,
                    component="outbox",
                    processed=processed,
                    cycle_ms=round((time.perf_counter() - started) * 1000, 2),
                    context_request_id=get_context().request_id,
                )
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log_event(
                action="background.outbox.flush_failed",
                status=500,
                level="ERROR",
                status_code=500,
                message="Outbox flush loop failed",
                attempt=attempt,
                job_type="outbox_flush",
                job_id=job_id,
                component="outbox",
                component_id="background",
                error=exc,
            )
        if processed:
            await asyncio.sleep(0.1)
        else:
            jitter = random.uniform(0, min(1.0, max(0.0, interval_seconds * 0.1)))
            await asyncio.sleep(interval_seconds + jitter)


async def run_mail_transaction_cleanup_cycle(
    *,
    retention_days: int,
    batch_size: int,
    max_batches: int,
    job_id: str,
) -> tuple[int, int]:
    """Run a bounded retention cycle with one transaction per batch."""
    deleted_total = 0
    batches_committed = 0
    for _batch_number in range(max(1, max_batches)):
        async with async_session() as session:
            with observability_context(correlation_id=job_id):
                deleted = await delete_expired_mail_transaction_batch(
                    session,
                    retention_days=retention_days,
                    batch_size=batch_size,
                )
            await session.commit()
        deleted_total += deleted
        batches_committed += 1
        if deleted < batch_size:
            break
    return deleted_total, batches_committed


async def mail_transaction_cleanup_loop() -> None:
    """Daily bounded cleanup for the Super Admin mail transaction view."""
    attempt = 0
    while True:
        attempt += 1
        job_id = new_correlation_id()
        started = time.perf_counter()
        try:
            deleted, batches_committed = await run_mail_transaction_cleanup_cycle(
                retention_days=settings.mail_transaction_retention_days,
                batch_size=settings.mail_transaction_cleanup_batch_size,
                max_batches=settings.mail_transaction_cleanup_max_batches_per_cycle,
                job_id=job_id,
            )
            log_event(
                action="background.mail_transaction.cleanup_completed",
                status=200,
                level="INFO" if deleted else "DEBUG",
                status_code=200,
                message="Mail transaction retention cleanup completed",
                attempt=attempt,
                job_type="mail_transaction_cleanup",
                job_id=job_id,
                component="notifications",
                deleted=deleted,
                batches_committed=batches_committed,
                retention_days=settings.mail_transaction_retention_days,
                max_batches_per_cycle=settings.mail_transaction_cleanup_max_batches_per_cycle,
                cycle_ms=round((time.perf_counter() - started) * 1000, 2),
                context_request_id=get_context().request_id,
            )
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log_event(
                action="background.mail_transaction.cleanup_failed",
                status=500,
                level="ERROR",
                status_code=500,
                message="Mail transaction retention cleanup failed",
                attempt=attempt,
                job_type="mail_transaction_cleanup",
                job_id=job_id,
                component="notifications",
                error=exc,
            )
        await asyncio.sleep(settings.mail_transaction_cleanup_interval_seconds)
