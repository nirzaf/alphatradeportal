"""Background worker composition root for outbox/enhancement/cleanup tasks."""
import asyncio
import logging

from app.platform.database.database import engine
from app.platform.settings.runtime_settings import get_values
from app.modules.catalog.worker import image_enhancement_worker_loop, product_upload_worker_loop
from app.modules.media.worker import media_enhancement_worker_loop
from app.modules.notifications.worker import outbox_flush_loop
from app.modules.orders.worker import reservation_expiry_worker_loop

logger = logging.getLogger("alphatrade.worker")


async def main() -> None:
    """Run all background worker loops supervised under an asyncio.TaskGroup."""
    logger.info("Starting background worker supervision")
    try:
        async with asyncio.TaskGroup() as tg:
            tg.create_task(outbox_flush_loop(runtime_settings_provider=get_values))
            tg.create_task(image_enhancement_worker_loop())
            tg.create_task(media_enhancement_worker_loop())
            tg.create_task(product_upload_worker_loop())
            tg.create_task(reservation_expiry_worker_loop())
    except* asyncio.CancelledError:
        logger.info("Worker shutdown requested; background tasks cancelled")
        raise
    except* Exception as eg:
        logger.error("Background worker task failed with unhandled exception: %s", eg)
        raise
    finally:
        logger.info("Disposing database engine on worker shutdown")
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
