"""Background worker composition root for outbox/enhancement/cleanup tasks."""
import asyncio
import signal

from app.platform.database.database import engine
from app.modules.administration.public import get_values
from app.modules.catalog.worker import image_enhancement_worker_loop, product_upload_worker_loop
from app.modules.media.worker import media_enhancement_worker_loop
from app.modules.notifications.worker import mail_transaction_cleanup_loop, outbox_flush_loop
from app.modules.analytics.worker import catalog_analytics_cleanup_loop
from app.modules.feedback.worker import feedback_artifact_cleanup_loop
from app.modules.orders.worker import invoice_cleanup_worker_loop, reservation_expiry_worker_loop
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.settings.runtime_values import register_settings_provider


def _worker_loops():
    """Resolve loop factories at startup so supervision remains testable."""
    return (
        ("outbox", lambda: outbox_flush_loop(runtime_settings_provider=get_values)),
        ("product_image", image_enhancement_worker_loop),
        ("media", media_enhancement_worker_loop),
        ("product_upload", product_upload_worker_loop),
        ("reservation_expiry", reservation_expiry_worker_loop),
        ("invoice_cleanup", invoice_cleanup_worker_loop),
        ("mail_transaction_cleanup", mail_transaction_cleanup_loop),
        ("catalog_analytics_cleanup", catalog_analytics_cleanup_loop),
        ("feedback_artifact_cleanup", feedback_artifact_cleanup_loop),
    )


async def main() -> None:
    """Run all background worker loops supervised under an asyncio.TaskGroup."""
    register_settings_provider(get_values)
    stop_requested = asyncio.Event()
    loop = asyncio.get_running_loop()
    for shutdown_signal in (signal.SIGTERM, signal.SIGINT):
        try:
            loop.add_signal_handler(shutdown_signal, stop_requested.set)
        except NotImplementedError:  # pragma: no cover - Unix production path supports handlers
            pass
    log_event(
        action="worker.started",
        status=200,
        component="worker",
        release=settings.release_sha,
        version=settings.app_version,
        message="Background worker supervision started",
    )
    try:
        async with asyncio.TaskGroup() as tg:
            tasks = [tg.create_task(factory(), name=name) for name, factory in _worker_loops()]
            await stop_requested.wait()
            log_event(
                action="worker.shutdown_started",
                status=200,
                component="worker",
                message="Background worker shutdown started",
            )
            for task in tasks:
                task.cancel()
    except* asyncio.CancelledError:
        log_event(
            action="worker.tasks_cancelled",
            status=200,
            component="worker",
            message="Background worker tasks cancelled",
        )
        raise
    except* Exception as eg:
        log_event(
            action="worker.supervision_failed",
            status=500,
            level="ERROR",
            component="worker",
            error=eg,
            message="Background worker supervision failed",
        )
        raise
    finally:
        await engine.dispose()
        log_event(
            action="worker.shutdown_completed",
            status=200,
            component="worker",
            message="Background worker shutdown completed",
        )


if __name__ == "__main__":
    asyncio.run(main())
