from __future__ import annotations

import asyncio

from app.modules.analytics.retention import (
    cleanup_catalog_analytics_batch,
    cleanup_promotion_attribution_batch,
)
from app.platform.database.database import async_session
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings


async def _catalog_analytics_cleanup_loop() -> None:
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


async def promotion_attribution_cleanup_loop() -> None:
    # At most ten transactions, each deleting up to 500 rows from each table,
    # every five minutes. Backlogs continue in the next cycle; reports always
    # exclude expired rows even when the worker is delayed.
    while True:
        try:
            deleted = 0
            async with async_session() as session:
                for _ in range(10):
                    batch = await cleanup_promotion_attribution_batch(session, batch_size=500)
                    await session.commit()
                    deleted += batch
                    if batch < 500:
                        break
            if deleted:
                log_event(
                    action="promotion.attribution.retention_completed",
                    status=200,
                    component="analytics",
                    deleted=deleted,
                    message="Promotion attribution retention cleanup completed",
                )
        except asyncio.CancelledError:
            raise
        except Exception as error:  # noqa: BLE001 - the next bounded cycle retries
            log_event(
                action="promotion.attribution.retention_failed",
                status=500,
                level="ERROR",
                component="analytics",
                error_type=type(error).__name__,
                message="Promotion attribution retention cleanup failed",
            )
        await asyncio.sleep(300)


async def catalog_analytics_cleanup_loop() -> None:
    # This existing supervised maintenance factory now runs both retention jobs.
    async with asyncio.TaskGroup() as group:
        group.create_task(_catalog_analytics_cleanup_loop())
        group.create_task(promotion_attribution_cleanup_loop())
