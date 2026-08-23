"""Bounded reconciliation for private feedback objects."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.platform.database.database import async_session
from app.modules.feedback.models import FeedbackAttachment
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.storage.object_storage import delete_storage_object, list_storage_objects


def _orphan_candidates(objects: list[dict], referenced: set[str], cutoff: datetime, batch_size: int) -> list[str]:
    return [
        item["Key"]
        for item in objects
        if item.get("Key") and item["Key"] not in referenced and item.get("LastModified") and item["LastModified"] < cutoff
    ][:batch_size]


async def reconcile_feedback_artifacts() -> None:
    objects = await list_storage_objects("feedback/", bucket=settings.feedback_storage_bucket, max_items=settings.feedback_artifact_cleanup_batch_size)
    cutoff = datetime.now(timezone.utc) - timedelta(hours=settings.feedback_artifact_orphan_age_hours)
    async with async_session() as db:
        rows = (await db.execute(select(FeedbackAttachment.object_key))).scalars().all()
    referenced = set(rows)
    candidates = _orphan_candidates(objects, referenced, cutoff, settings.feedback_artifact_cleanup_batch_size)
    deleted = 0
    for key in candidates:
        if await delete_storage_object(key, settings.feedback_storage_bucket):
            deleted += 1
    log_event(action="feedback.artifact_reconciliation", status=200, component="feedback_worker", bucket=settings.feedback_storage_bucket, scanned=len(objects), candidates=len(candidates), deleted=deleted, message="Feedback artifact reconciliation completed")


async def feedback_artifact_cleanup_loop() -> None:
    while True:
        try:
            await reconcile_feedback_artifacts()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log_event(action="feedback.artifact_reconciliation_failed", status=503, level="WARN", component="feedback_worker", bucket=settings.feedback_storage_bucket, error_type=type(exc).__name__, message="Feedback artifact reconciliation failed")
        await asyncio.sleep(settings.feedback_artifact_cleanup_interval_seconds)


__all__ = ["feedback_artifact_cleanup_loop", "reconcile_feedback_artifacts", "_orphan_candidates"]
