"""Age-protected, bounded reconciliation of private claim evidence."""

import asyncio
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.modules.orders.models import OrderClaimAttachment
from app.platform.database.database import async_session
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.storage.object_storage import delete_storage_object, list_storage_objects_page


async def reconcile_claim_artifacts(continuation_token: str | None = None) -> str | None:
    bucket = settings.claim_storage_bucket
    page = await list_storage_objects_page(
        "claims/",
        bucket=bucket,
        continuation_token=continuation_token,
        page_size=settings.feedback_artifact_cleanup_batch_size,
    )
    cutoff = datetime.now(timezone.utc) - timedelta(
        hours=settings.feedback_artifact_orphan_age_hours
    )
    deleted = 0
    for item in page.items:
        key, modified = item.get("Key"), item.get("LastModified")
        if not isinstance(key, str) or not key.startswith("claims/"):
            continue
        if not isinstance(modified, datetime) or modified.tzinfo is None or modified >= cutoff:
            continue
        async with async_session() as db:
            referenced = (
                await db.execute(
                    select(OrderClaimAttachment.id).where(
                        OrderClaimAttachment.bucket_name == bucket,
                        OrderClaimAttachment.object_key == key,
                    )
                )
            ).scalar_one_or_none()
            if referenced is None and await delete_storage_object(key, bucket=bucket):
                deleted += 1
    log_event(
        action="claims.artifact_reconciliation",
        status=200,
        component="claims_worker",
        objects_scanned=len(page.items),
        deleted=deleted,
    )
    if (
        page.next_continuation_token is not None
        and page.next_continuation_token == continuation_token
    ):
        raise RuntimeError("STORAGE_PAGINATION_ERROR")
    return page.next_continuation_token


async def claim_artifact_cleanup_loop() -> None:
    continuation_token = None
    while True:
        try:
            continuation_token = await reconcile_claim_artifacts(continuation_token)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log_event(
                action="claims.artifact_reconciliation_failed",
                status=503,
                component="claims_worker",
                error_type=type(exc).__name__,
            )
        await asyncio.sleep(settings.feedback_artifact_cleanup_interval_seconds)
