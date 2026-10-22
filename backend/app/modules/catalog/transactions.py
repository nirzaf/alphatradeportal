"""Commit catalog writes before a response can advertise a successful outcome."""

from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.database.database import get_db, mark_commit_before_response
from app.platform.observability.observability import log_event


async def get_catalog_db(
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AsyncIterator[AsyncSession]:
    mark_commit_before_response(db)
    try:
        yield db
        await db.commit()
        if db.info.pop("catalog_invalidate_caches", False):
            from app.modules.catalog.service import invalidate_catalog_caches

            invalidate_catalog_caches()
        for event in db.info.pop("catalog_completion_events", []):
            log_event(**event, status=200, level="INFO", outcome="success", component="products")
    except Exception:
        await db.rollback()
        raise


def record_catalog_completion(
    db: AsyncSession, action: str, request_id: str | None, **identifiers
) -> None:
    db.info.setdefault("catalog_completion_events", []).append(
        {"action": action, "request_id": request_id, **identifiers}
    )
