from __future__ import annotations

import asyncio

from app.modules.analytics.retention import cleanup_catalog_analytics_batch
from app.platform.database.database import async_session
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings


async def catalog_analytics_cleanup_loop() -> None:
    while True:
        try:
            deleted = 0
            async with async_session() as session:
                while True:
                    batch = await cleanup_catalog_analytics_batch(
                        session,
                        retention_days=settings.analytics_retention_days,
                        batch_size=settings.analytics_cleanup_batch_size,
                    )
                    await session.commit()
                    deleted += batch
                    if batch < settings.analytics_cleanup_batch_size:
                        break
            if deleted:
                log_event(
                    action="catalog.analytics.retention_completed",
                    status=200,
                    component="analytics",
                    deleted=deleted,
                    message="Catalog analytics retention cleanup completed",
                )
        except asyncio.CancelledError:
            raise
        except Exception as error:  # noqa: BLE001 - next daily cycle retries
            log_event(
                action="catalog.analytics.retention_failed",
                status=500,
                level="ERROR",
                component="analytics",
                error_type=type(error).__name__,
                message="Catalog analytics retention cleanup failed",
            )
        await asyncio.sleep(settings.analytics_cleanup_interval_seconds)
