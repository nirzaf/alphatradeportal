from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.analytics.models import CatalogAnalyticsEvent
from app.modules.analytics.schemas import CatalogAnalyticsAccepted, CatalogAnalyticsBatch
from app.modules.catalog.public import Product
from app.platform.auth.access import require_role
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_commit_before_response_db
from app.platform.observability.observability import log_event

router = APIRouter(prefix="/api/v1/analytics", tags=["analytics"])


@router.post(
    "/events", response_model=CatalogAnalyticsAccepted, status_code=status.HTTP_202_ACCEPTED
)
async def ingest_catalog_events(
    body: CatalogAnalyticsBatch,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    buyer: Annotated[AuthenticatedUser, Depends(require_role("buyer"))],
) -> CatalogAnalyticsAccepted:
    event_ids = [event.event_id for event in body.events]
    if len(set(event_ids)) != len(event_ids):
        raise HTTPException(status_code=422, detail="Duplicate event IDs in batch")

    product_ids = {event.product_id for event in body.events if event.product_id is not None}
    if product_ids:
        known_ids = set(
            (await db.execute(select(Product.id).where(Product.id.in_(product_ids))))
            .scalars()
            .all()
        )
        missing_ids = product_ids - known_ids
        if missing_ids:
            raise HTTPException(status_code=422, detail="Unknown product ID")

    existing_ids = set(
        (
            await db.execute(
                select(CatalogAnalyticsEvent.event_id).where(
                    CatalogAnalyticsEvent.event_id.in_(event_ids)
                )
            )
        )
        .scalars()
        .all()
    )
    rows = [
        {
            "event_id": event.event_id,
            "buyer_id": buyer.id,
            "session_id": event.session_id,
            "event_type": event.event_type,
            "product_id": event.product_id,
            "category": event.category,
            "quantity": event.quantity,
            "search_term": event.search_term,
            "result_count": event.result_count,
            "device_class": event.device_class,
            "metadata_json": event.metadata,
        }
        for event in body.events
        if event.event_id not in existing_ids
    ]
    if rows:
        await db.execute(
            insert(CatalogAnalyticsEvent)
            .values(rows)
            .on_conflict_do_nothing(index_elements=["event_id"])
        )
    log_event(
        action="catalog.analytics.events_accepted",
        status=202,
        component="analytics",
        event_count=len(rows),
        duplicate_count=len(body.events) - len(rows),
        request_id=request.headers.get("x-request-id"),
        message="Buyer catalog analytics batch accepted",
    )
    return CatalogAnalyticsAccepted(accepted=len(rows), duplicates=len(body.events) - len(rows))
