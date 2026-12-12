"""Background worker composition root for outbox/enhancement/cleanup tasks."""

import asyncio
import signal

from app.modules.administration.public import get_values
from app.modules.administration.worker import (
    approved_promotion_revision,
    campaign_fanout_worker_loop,
    facebook_health_loop,
)
from app.modules.analytics.worker import catalog_analytics_cleanup_loop
from app.modules.catalog.worker import (
    image_enhancement_worker_loop,
    image_variant_worker_loop,
    product_upload_worker_loop,
)
from app.modules.feedback.worker import feedback_artifact_cleanup_loop
from app.modules.media.worker import media_enhancement_worker_loop
from app.modules.notifications.public import (
    create_notification,
    notify_image_enhancement_ready,
    publish_stock_changed,
)
from app.modules.notifications.worker import (
    mail_transaction_cleanup_loop,
    outbox_flush_loop,
    stock_alert_worker_loop,
)
from app.modules.orders.worker import (
    claim_artifact_cleanup_loop,
    idempotency_key_cleanup_loop,
    invoice_cleanup_worker_loop,
    reservation_expiry_worker_loop,
)
from app.modules.tasks.worker import task_reminder_worker_loop
from app.modules.whatsapp.public import enqueue_order_update
from app.modules.whatsapp.worker import register_campaign_promotion_reader, whatsapp_worker_loop
from app.platform.concurrency import close_cpu_executor
from app.platform.database.database import engine
from app.platform.http.client import close_http_clients
from app.platform.notification_hooks import (
    register_image_enhancement_notifier,
    register_notification_writer,
    register_order_update_notifier,
)
from app.platform.observability.observability import log_event
from app.platform.observability.worker_heartbeat import touch_worker_heartbeat
from app.platform.settings.config import settings
from app.platform.settings.runtime_values import register_settings_provider
from app.platform.stock_invalidation_hooks import register_stock_invalidation_publisher


def _worker_loops():
    """Resolve loop factories at startup so supervision remains testable."""
    loops = (
        ("outbox", lambda: outbox_flush_loop(runtime_settings_provider=get_values)),
        ("campaign_fanout", campaign_fanout_worker_loop),
        ("stock_alert", stock_alert_worker_loop),
        ("task_reminder", task_reminder_worker_loop),
        ("whatsapp", whatsapp_worker_loop),
        ("product_image", image_enhancement_worker_loop),
        ("image_variants", image_variant_worker_loop),
        ("media", media_enhancement_worker_loop),
        ("facebook_health", facebook_health_loop),
        ("product_upload", product_upload_worker_loop),
        ("reservation_expiry", reservation_expiry_worker_loop),
        ("invoice_cleanup", invoice_cleanup_worker_loop),
        ("mail_transaction_cleanup", mail_transaction_cleanup_loop),
        ("catalog_analytics_cleanup", catalog_analytics_cleanup_loop),
        ("feedback_artifact_cleanup", feedback_artifact_cleanup_loop),
        ("claim_artifact_cleanup", claim_artifact_cleanup_loop),
        ("idempotency_key_cleanup", idempotency_key_cleanup_loop),
    )
    if settings.worker_group == "all":
        return loops
    groups = {
        "notification": {"outbox", "campaign_fanout", "stock_alert", "task_reminder", "whatsapp"},
        "media": {"product_image", "image_variants", "media", "invoice_cleanup"},
        "maintenance": {
            "facebook_health",
            "product_upload",
            "reservation_expiry",
            "mail_transaction_cleanup",
            "catalog_analytics_cleanup",
            "feedback_artifact_cleanup",
            "claim_artifact_cleanup",
            "idempotency_key_cleanup",
        },
    }
    # `core` remains a one-release compatibility role for local operators. It
    # combines notification and maintenance loops; production runs them in
    # separate services so a cleanup failure cannot stop provider delivery.
    groups["core"] = groups["notification"] | groups["maintenance"]
    selected_names = groups[settings.worker_group]
    return tuple((name, factory) for name, factory in loops if name in selected_names)


async def worker_heartbeat_loop() -> None:
    """Keep a durable service-group liveness record independent of queue work."""
    while True:
        try:
            await touch_worker_heartbeat(settings.worker_group)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - liveness must not stop work
            log_event(
                action="worker.heartbeat.failed",
                status=503,
                level="WARN",
                component="worker",
                worker_group=settings.worker_group,
                error_type=type(exc).__name__,
                message="Worker heartbeat update failed",
            )
        await asyncio.sleep(30)


async def main() -> None:
    """Run all background worker loops supervised under an asyncio.TaskGroup."""
    register_settings_provider(get_values)
    register_notification_writer(create_notification)
    register_order_update_notifier(enqueue_order_update)
    register_campaign_promotion_reader(approved_promotion_revision)
    # Enhancement jobs complete inside the dedicated media worker rather than
    # the FastAPI process. Register the same application-owned notifier here so
    # successful product and Media Gallery jobs create the promised in-app
    # review notification and email before their transaction commits.
    register_image_enhancement_notifier(notify_image_enhancement_ready)
    register_stock_invalidation_publisher(publish_stock_changed)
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
        worker_group=settings.worker_group,
        release=settings.release_sha,
        version=settings.app_version,
        message="Background worker supervision started",
    )
    try:
        async with asyncio.TaskGroup() as tg:
            tasks = [
                tg.create_task(worker_heartbeat_loop(), name="worker_heartbeat"),
                *(tg.create_task(factory(), name=name) for name, factory in _worker_loops()),
            ]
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
        await close_http_clients()
        await close_cpu_executor()
        await engine.dispose()
        log_event(
            action="worker.shutdown_completed",
            status=200,
            component="worker",
            message="Background worker shutdown completed",
        )


if __name__ == "__main__":
    asyncio.run(main())
