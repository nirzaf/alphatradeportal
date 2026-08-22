from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.modules.analytics.retention import cleanup_catalog_analytics_batch
from app.modules.analytics.schemas import CatalogAnalyticsBatch
from app.modules.catalog.service import best_seller_ids, discount_percent, is_new_product

from .conftest import FakeResult, FakeSession, FakeRow


def event_payload(**overrides):
    payload = {
        "eventId": str(uuid4()),
        "sessionId": str(uuid4()),
        "eventType": "catalog_view",
        "deviceClass": "desktop",
        "metadata": {"activeFilterCount": 1},
    }
    payload.update(overrides)
    return payload


def test_analytics_schema_is_bounded_and_rejects_private_metadata():
    batch = CatalogAnalyticsBatch(events=[event_payload(category="  Snacks  ")])
    assert batch.events[0].category == "Snacks"
    assert batch.events[0].model_dump()["event_type"] == "catalog_view"

    with pytest.raises(ValidationError):
        CatalogAnalyticsBatch(events=[event_payload(metadata={"email": "buyer@example.com"})])

    with pytest.raises(ValidationError):
        CatalogAnalyticsBatch(events=[event_payload(eventType="not_allowlisted")])

    with pytest.raises(ValidationError):
        CatalogAnalyticsBatch(events=[event_payload() for _ in range(26)])


def test_merchandising_rules_are_deterministic_and_discount_safe():
    assert discount_percent(Decimal("100"), Decimal("75")) == 25
    assert discount_percent(Decimal("75"), Decimal("100")) is None
    now = datetime(2026, 8, 22, tzinfo=timezone.utc)
    assert is_new_product(now - timedelta(days=30), now=now)
    assert not is_new_product(now - timedelta(days=31), now=now)


@pytest.mark.asyncio
async def test_best_sellers_are_selected_from_one_bounded_aggregate_query():
    session = FakeSession([FakeResult(rows=[FakeRow(product_id=7), FakeRow(product_id=3)])])
    assert await best_seller_ids(session, now=datetime(2026, 8, 22, tzinfo=timezone.utc)) == {3, 7}
    assert len(session.statements) == 1


@pytest.mark.asyncio
async def test_analytics_retention_deletes_only_selected_bounded_ids():
    session = FakeSession([FakeResult(rows=[10, 11]), FakeResult()])
    deleted = await cleanup_catalog_analytics_batch(
        session,
        retention_days=400,
        batch_size=2,
        now=datetime(2026, 8, 22, tzinfo=timezone.utc),
    )
    assert deleted == 1
    assert len(session.statements) == 2
