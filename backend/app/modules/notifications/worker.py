"""Background worker entrypoints for notifications outbox delivery."""
from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
import time
from typing import Any

from app.platform.database.database import async_session
from app.platform.observability.observability import (
    context as observability_context,
    get_context,
    log_event,
    new_correlation_id,
)
from app.platform.settings.config import settings
from app.modules.notifications import outbox as outbox_service
from app.modules.notifications.mail_transaction_cleanup import cleanup_mail_transaction_events

SettingsProvider = Callable[[Any], Awaitable[dict[str, Any]]]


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
        try:
            async with async_session() as session:
                values = await settings_fn(session)
                with observability_context(correlation_id=job_id):
                    processed = 0
                    if values.get("outbox_flush_enabled", settings.outbox_flush_enabled):
                        batch_size = values.get("outbox_flush_batch_size", settings.outbox_flush_batch_size)
                        processed = await outbox_service.flush_pending(session, max_items=batch_size)
                    await outbox_service.backlog_snapshot(session)
                interval_seconds = values.get("outbox_flush_interval_seconds", settings.outbox_flush_interval_seconds)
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
        await asyncio.sleep(interval_seconds)


async def mail_transaction_cleanup_loop() -> None:
    """Daily bounded cleanup for the Super Admin mail transaction view."""
    attempt = 0
    while True:
        attempt += 1
        job_id = new_correlation_id()
        started = time.perf_counter()
        try:
            async with async_session() as session:
                with observability_context(correlation_id=job_id):
                    deleted = await cleanup_mail_transaction_events(
                        session,
                        retention_days=settings.mail_transaction_retention_days,
                        batch_size=settings.mail_transaction_cleanup_batch_size,
                    )
                await session.commit()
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
                retention_days=settings.mail_transaction_retention_days,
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
