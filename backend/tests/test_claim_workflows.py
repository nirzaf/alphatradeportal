from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from app.modules.orders import claims_router as claims
from app.modules.orders.models import OrderClaim
from app.modules.orders.schemas import ClaimCreate, ClaimStatusUpdate
from fastapi import HTTPException

from .conftest import FakeResult


def claim_record():
    now = datetime.now(timezone.utc)
    return OrderClaim(
        id=7,
        order_id=1,
        buyer_id=1,
        status="submitted",
        reason="damaged",
        notes="proof",
        idempotency_key="claim-key",
        request_hash="hash",
        created_at=now,
        updated_at=now,
    )


def database(results):
    db = MagicMock()
    db.execute = AsyncMock(side_effect=results)
    db.get = AsyncMock(return_value=SimpleNamespace(order_number="AT-1"))
    db.flush = AsyncMock()
    return db


@pytest.mark.asyncio
async def test_claim_create_enforces_quantity_and_replays_after_order_lock(monkeypatch):
    order = SimpleNamespace(id=1, order_number="AT-1", status="delivered", business_name="Buyer")
    item = SimpleNamespace(id=2, product_id=3, fulfilled_quantity=4)
    admin = SimpleNamespace(
        id=4,
        email="admin@example.com",
        contact_name="Admin",
        business_name="ATC",
        language_preference="en",
    )
    body = ClaimCreate(
        reason="damaged", notes=" proof ", items=[{"order_item_id": 2, "quantity": 2}]
    )
    row = SimpleNamespace(order_item_id=2, product_id=3, quantity=2)
    db = database(
        [
            FakeResult(),
            FakeResult(),
            FakeResult(order),
            FakeResult(),
            FakeResult(rows=[item]),
            FakeResult(rows=[(2, 1)]),
            FakeResult(rows=[admin]),
            FakeResult(rows=[row]),
            FakeResult(rows=[]),
        ]
    )

    async def assign_id():
        for args in db.add.call_args_list:
            if isinstance(args.args[0], OrderClaim):
                args.args[0].id = 7

    db.flush.side_effect = assign_id
    for name in ["create_notification", "queue_email", "record_audit_event"]:
        monkeypatch.setattr(claims, name, AsyncMock())
    output = await claims.create_claim("AT-1", body, db, SimpleNamespace(id=1), "claim-key")
    assert output.id == 7 and output.notes == "proof" and output.items[0].quantity == 2
    claims.create_notification.assert_awaited_once()
    claims.queue_email.assert_awaited_once()
    assert claims.create_notification.await_args.kwargs["user_id"] == admin.id
    assert claims.queue_email.await_args.args[1:3] == ("claim-notification", admin.email)
    recipient_query = next(
        call.args[0]
        for call in db.execute.await_args_list
        if "FROM portal_users" in str(call.args[0])
    )
    assert "role = :role_1" in str(recipient_query)
    assert recipient_query.compile().params == {"role_1": "admin", "status_1": "active"}
    created = next(
        args.args[0] for args in db.add.call_args_list if isinstance(args.args[0], OrderClaim)
    )
    for before_lock in [True, False]:
        results = (
            [FakeResult(created), FakeResult(created)]
            if before_lock
            else [FakeResult(), FakeResult(), FakeResult(order), FakeResult(created)]
        )
        replay_db = database([*results, FakeResult(rows=[row]), FakeResult(rows=[])])
        replay = await claims.create_claim(
            "AT-1", body, replay_db, SimpleNamespace(id=1), "claim-key"
        )
        assert replay.id == output.id
        replay_db.add.assert_not_called()
    claims.create_notification.assert_awaited_once()
    claims.queue_email.assert_awaited_once()
    created.request_hash = "changed"
    with pytest.raises(HTTPException) as conflict:
        await claims.create_claim(
            "AT-1",
            body,
            database([FakeResult(created), FakeResult(created)]),
            SimpleNamespace(id=1),
            "claim-key",
        )
    assert conflict.value.status_code == 409


@pytest.mark.asyncio
@pytest.mark.parametrize("admin", [False, True])
async def test_claim_cursor_filters_and_evidence_are_preserved(admin):
    claim = claim_record()
    order = SimpleNamespace(id=claim.order_id, order_number="AT-1")
    attachment = SimpleNamespace(
        id=3,
        claim_id=claim.id,
        filename="proof.webp",
        mime_type="image/webp",
        size_bytes=12,
        created_at=claim.created_at,
    )
    db = database(
        [
            FakeResult(rows=[claim]),
            FakeResult(rows=[order]),
            FakeResult(rows=[]),
            FakeResult(rows=[attachment]),
        ]
    )
    listing = claims.list_admin_claims if admin else claims.list_claims
    output = await listing(
        db,
        SimpleNamespace(id=1),
        before_id=10,
        limit=1,
        claim_status="submitted",
        order_number="AT-1",
    )
    assert output[0].attachments[0].filename == "proof.webp"
    sql = str(db.execute.call_args_list[0].args[0])
    assert "ORDER BY order_claims.id DESC" in sql and "LIMIT" in sql
    assert "order_claims.id <" in sql and "order_claims.status =" in sql
    assert ("order_claims.buyer_id =" in sql) is not admin


@pytest.mark.asyncio
async def test_claim_listing_hydrates_page_with_bounded_queries():
    first = claim_record()
    second = claim_record()
    second.id = 8
    second.order_id = 2
    db = database(
        [
            FakeResult(rows=[first, second]),
            FakeResult(
                rows=[
                    SimpleNamespace(id=1, order_number="AT-1"),
                    SimpleNamespace(id=2, order_number="AT-2"),
                ]
            ),
            FakeResult(
                rows=[
                    SimpleNamespace(
                        claim_id=first.id,
                        order_item_id=10,
                        product_id=20,
                        quantity=1,
                    )
                ]
            ),
            FakeResult(
                rows=[
                    SimpleNamespace(
                        claim_id=second.id,
                        id=11,
                        filename="second.webp",
                        mime_type="image/webp",
                        size_bytes=12,
                        created_at=second.created_at,
                    )
                ]
            ),
        ]
    )
    output = await claims.list_claims(db, SimpleNamespace(id=1), limit=20)
    assert [item.order_number for item in output] == ["AT-1", "AT-2"]
    assert output[0].items[0].order_item_id == 10
    assert output[1].attachments[0].filename == "second.webp"
    assert db.execute.await_count == 4


@pytest.mark.asyncio
async def test_private_claim_download_and_admin_lifecycle(monkeypatch):
    claim = claim_record()
    claim.status = "under_review"
    attachment = SimpleNamespace(
        object_key="claims/7/private.webp", bucket_name="private", mime_type="image/webp"
    )
    monkeypatch.setattr(
        claims, "read_storage_object", AsyncMock(return_value=(b"image", "image/webp"))
    )
    response = await claims.download_claim_attachment(
        7, 3, database([FakeResult(claim), FakeResult(attachment)]), SimpleNamespace(id=1)
    )
    assert response.body == b"image" and response.media_type == "image/webp"
    monkeypatch.setattr(claims, "record_audit_event", AsyncMock())
    monkeypatch.setattr(claims, "create_notification", AsyncMock())
    monkeypatch.setattr(claims, "queue_email", AsyncMock())
    db = database([FakeResult(claim), FakeResult(rows=[]), FakeResult(rows=[])])
    db.get.return_value = SimpleNamespace(
        order_number="AT-1",
        email="buyer@example.com",
        contact_name="Buyer",
        business_name="Buyer",
        language_preference="en",
    )
    output = await claims.update_admin_claim(
        7, ClaimStatusUpdate(status="approved", reason="Verified"), db, SimpleNamespace(id=4)
    )
    assert output.status == "approved" and claim.resolved_by == 4
    with pytest.raises(HTTPException) as invalid:
        await claims.update_admin_claim(
            7,
            ClaimStatusUpdate(status="under_review"),
            database([FakeResult(claim)]),
            SimpleNamespace(id=4),
        )
    assert invalid.value.status_code == 409
