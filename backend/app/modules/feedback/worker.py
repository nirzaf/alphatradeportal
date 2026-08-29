"""Bounded reconciliation for private feedback objects."""

from __future__ import annotations

import asyncio
import heapq
from datetime import datetime, timedelta, timezone
from time import monotonic

from sqlalchemy import delete, func, select, update

from app.modules.feedback.models import FeedbackAttachment, FeedbackEntry
from app.platform.database.database import async_session
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.storage.object_storage import delete_storage_object, list_storage_objects_page


def _valid_last_modified(value: object) -> datetime | None:
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        normalized = value.replace(tzinfo=timezone.utc)
    else:
        try:
            normalized = value.astimezone(timezone.utc)
        except (OverflowError, ValueError, OSError):
            return None
    try:
        normalized.timestamp()
    except (OverflowError, ValueError, OSError):
        return None
    return normalized


def _offer_orphan(
    heap: list[tuple[float, str, datetime]],
    *,
    key: str,
    last_modified: datetime,
    batch_size: int,
) -> None:
    if batch_size <= 0:
        return
    candidate = (-last_modified.timestamp(), key, last_modified)
    if len(heap) < batch_size:
        heapq.heappush(heap, candidate)
    elif candidate[0] > heap[0][0]:
        heapq.heapreplace(heap, candidate)


def _orphan_candidates(
    objects: list[dict], referenced: set[str], cutoff: datetime, batch_size: int
) -> list[str]:
    heap: list[tuple[float, str, datetime]] = []
    for item in objects:
        key = item.get("Key")
        last_modified = _valid_last_modified(item.get("LastModified"))
        if (
            not isinstance(key, str)
            or not key
            or key in referenced
            or last_modified is None
            or last_modified >= cutoff
        ):
            continue
        _offer_orphan(heap, key=key, last_modified=last_modified, batch_size=batch_size)
    return [
        key
        for _sort_value, key, _last_modified in sorted(heap, key=lambda entry: (entry[2], entry[1]))
    ]


async def reconcile_feedback_artifacts() -> None:
    started = monotonic()
    cutoff = datetime.now(timezone.utc) - timedelta(
        hours=settings.feedback_artifact_orphan_age_hours
    )
    async with async_session() as db:
        rows = (await db.execute(select(FeedbackAttachment.object_key))).scalars().all()
    referenced = set(rows)
    candidate_heap: list[tuple[float, str, datetime]] = []
    continuation_token: str | None = None
    seen_continuation_tokens: set[str] = set()
    pages_scanned = 0
    objects_scanned = 0
    eligible_orphans = 0
    while True:
        page = await list_storage_objects_page(
            "feedback/",
            bucket=settings.feedback_storage_bucket,
            continuation_token=continuation_token,
            page_size=1000,
        )
        pages_scanned += 1
        for item in page.items:
            objects_scanned += 1
            key = item.get("Key")
            last_modified = _valid_last_modified(item.get("LastModified"))
            if (
                not isinstance(key, str)
                or not key
                or key in referenced
                or last_modified is None
                or last_modified >= cutoff
            ):
                continue
            eligible_orphans += 1
            _offer_orphan(
                candidate_heap,
                key=key,
                last_modified=last_modified,
                batch_size=settings.feedback_artifact_cleanup_batch_size,
            )
        next_token = page.next_continuation_token
        if next_token is None:
            break
        if next_token in seen_continuation_tokens:
            raise RuntimeError("STORAGE_PAGINATION_ERROR")
        seen_continuation_tokens.add(next_token)
        continuation_token = next_token

    candidates = [
        key
        for _sort_value, key, _last_modified in sorted(
            candidate_heap, key=lambda entry: (entry[2], entry[1])
        )
    ]
    deleted = 0
    delete_attempts = 0
    for key in candidates:
        delete_attempts += 1
        try:
            deleted_successfully = await delete_storage_object(
                key, settings.feedback_storage_bucket
            )
        except Exception:
            deleted_successfully = False
        if deleted_successfully:
            deleted += 1
    log_event(
        action="feedback.artifact_reconciliation",
        status=200,
        component="feedback_worker",
        bucket=settings.feedback_storage_bucket,
        pages_scanned=pages_scanned,
        objects_scanned=objects_scanned,
        eligible_orphans=eligible_orphans,
        delete_attempts=delete_attempts,
        deleted=deleted,
        duration_ms=round((monotonic() - started) * 1000),
        message="Feedback artifact reconciliation completed",
    )


async def expire_feedback_artifacts() -> None:
    """Delete referenced feedback artifacts after the privacy retention window."""
    started = monotonic()
    cutoff = datetime.now(timezone.utc) - timedelta(days=settings.feedback_artifact_retention_days)
    deleted_count = 0
    delete_attempts = 0
    affected_feedback_ids: set[int] = set()
    async with async_session() as db:
        rows = (
            (
                await db.execute(
                    select(FeedbackAttachment)
                    .where(FeedbackAttachment.created_at <= cutoff)
                    .order_by(FeedbackAttachment.created_at, FeedbackAttachment.id)
                    .limit(settings.feedback_artifact_cleanup_batch_size)
                )
            )
            .scalars()
            .all()
        )
        for attachment in rows:
            delete_attempts += 1
            try:
                deleted_successfully = await delete_storage_object(
                    attachment.object_key, attachment.bucket_name
                )
            except Exception:
                deleted_successfully = False
            if not deleted_successfully:
                continue
            await db.execute(
                delete(FeedbackAttachment).where(FeedbackAttachment.id == attachment.id)
            )
            affected_feedback_ids.add(attachment.feedback_id)
            deleted_count += 1

        for feedback_id in affected_feedback_ids:
            remaining = int(
                (
                    await db.execute(
                        select(func.count())
                        .select_from(FeedbackAttachment)
                        .where(FeedbackAttachment.feedback_id == feedback_id)
                    )
                ).scalar_one()
            )
            if remaining == 0:
                await db.execute(
                    update(FeedbackEntry)
                    .where(FeedbackEntry.id == feedback_id)
                    .values(artifact_status="expired")
                )
        await db.commit()

    log_event(
        action="feedback.artifact_retention",
        status=200,
        component="feedback_worker",
        retention_days=settings.feedback_artifact_retention_days,
        eligible=len(rows),
        delete_attempts=delete_attempts,
        deleted=deleted_count,
        duration_ms=round((monotonic() - started) * 1000),
        message="Feedback artifact retention completed",
    )


async def feedback_artifact_cleanup_loop() -> None:
    while True:
        try:
            await expire_feedback_artifacts()
            await reconcile_feedback_artifacts()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log_event(
                action="feedback.artifact_reconciliation_failed",
                status=503,
                level="WARN",
                component="feedback_worker",
                bucket=settings.feedback_storage_bucket,
                error_type=type(exc).__name__,
                message="Feedback artifact reconciliation failed",
            )
        await asyncio.sleep(settings.feedback_artifact_cleanup_interval_seconds)


__all__ = [
    "feedback_artifact_cleanup_loop",
    "expire_feedback_artifacts",
    "reconcile_feedback_artifacts",
    "_orphan_candidates",
]
