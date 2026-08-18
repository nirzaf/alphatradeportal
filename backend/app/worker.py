"""Background worker entrypoint for outbox/enhancement/cleanup tasks."""
import asyncio
import logging
import time

from app.platform.database.database import async_session, engine
from app.platform.observability.observability import (
    context as observability_context,
    get_context,
    log_event,
    new_correlation_id,
)
from app.modules.notifications import outbox as outbox_service
from app.modules.media.image_enhancement import worker_loop as image_enhancement_worker_loop
from app.modules.media.media_enhancement import worker_loop as media_enhancement_worker_loop
from app.modules.catalog.uploads import worker_loop as product_upload_worker_loop
from app.modules.orders.reservation_expiry import worker_loop as reservation_expiry_worker_loop
from app.modules.administration.runtime_settings import get_values

logger = logging.getLogger("alphatrade.worker")


async def _outbox_flush_loop() -> None:
    """Background loop: deliver pending transactional emails."""
    from app.platform.settings.config import settings

    interval_seconds = settings.outbox_flush_interval_seconds
    attempt = 0
    while True:
        attempt += 1
        job_id = new_correlation_id()
        started = time.perf_counter()
        try:
            async with async_session() as session:
                values = await get_values(session)
                with observability_context(correlation_id=job_id):
                    processed = 0
                    if values["outbox_flush_enabled"]:
                        processed = await outbox_service.flush_pending(session, max_items=values["outbox_flush_batch_size"])
                    await outbox_service.backlog_snapshot(session)
                interval_seconds = values["outbox_flush_interval_seconds"]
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


async def main() -> None:
    tasks: list[asyncio.Task[None]] = [
        asyncio.create_task(_outbox_flush_loop()),
        asyncio.create_task(image_enhancement_worker_loop()),
        asyncio.create_task(media_enhancement_worker_loop()),
        asyncio.create_task(product_upload_worker_loop()),
        asyncio.create_task(reservation_expiry_worker_loop()),
    ]

    try:
        await asyncio.gather(*tasks)
    except asyncio.CancelledError:
        logger.info("Worker shutdown requested; stopping background tasks")
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
