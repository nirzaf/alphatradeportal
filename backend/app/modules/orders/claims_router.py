from __future__ import annotations

import hashlib
import json
import uuid
from collections import defaultdict
from collections.abc import Sequence
from datetime import datetime, timezone
from typing import Annotated, cast

from fastapi import APIRouter, Depends, File, Header, HTTPException, Query, Response, UploadFile
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import User
from app.modules.notifications.public import create_notification, queue_email
from app.modules.orders.models import (
    Order,
    OrderClaim,
    OrderClaimAttachment,
    OrderClaimItem,
    OrderItem,
)
from app.modules.orders.schemas import (
    ClaimAttachmentOut,
    ClaimCreate,
    ClaimItemOut,
    ClaimOut,
    ClaimReason,
    ClaimStatus,
    ClaimStatusUpdate,
)
from app.platform.auth.access import require_buyer_owner, require_role
from app.platform.auth.identity import AuthenticatedUser
from app.platform.concurrency import run_cpu_bound
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.settings.config import settings
from app.platform.storage.image_artifacts import canonicalize_image
from app.platform.storage.object_storage import (
    delete_storage_object,
    put_storage_object,
    read_storage_object,
)

router = APIRouter(prefix="/api/v1", tags=["order-claims"])

ACTIVE_CLAIM_STATUSES = ("submitted", "under_review", "approved")
CLAIM_TRANSITIONS = {
    "submitted": {"under_review", "cancelled"},
    "under_review": {"approved", "rejected", "cancelled"},
    "approved": set(),
    "rejected": set(),
    "cancelled": set(),
}


def _iso(value: datetime | None) -> str:
    return value.isoformat() if value else ""


def _claim_to_out(
    claim: OrderClaim,
    order: Order | None,
    items: Sequence[OrderClaimItem],
    attachments: Sequence[OrderClaimAttachment],
) -> ClaimOut:
    return ClaimOut(
        id=claim.id,
        order_number=order.order_number if order else "",
        status=cast(ClaimStatus, claim.status),
        reason=cast(ClaimReason, claim.reason),
        notes=claim.notes,
        created_at=_iso(claim.created_at),
        updated_at=_iso(claim.updated_at),
        items=[
            ClaimItemOut(
                order_item_id=item.order_item_id, quantity=item.quantity, product_id=item.product_id
            )
            for item in items
        ],
        attachments=[
            ClaimAttachmentOut(
                id=attachment.id,
                filename=attachment.filename,
                mime_type=attachment.mime_type,
                size_bytes=attachment.size_bytes,
                created_at=_iso(attachment.created_at),
            )
            for attachment in attachments
        ],
    )


async def _claims_out(db: AsyncSession, claims: Sequence[OrderClaim]) -> list[ClaimOut]:
    """Hydrate a claim page with bounded queries instead of per-claim lookups."""
    if not claims:
        return []

    claim_ids = [claim.id for claim in claims]
    order_ids = {claim.order_id for claim in claims}
    orders = (await db.execute(select(Order).where(Order.id.in_(order_ids)))).scalars().all()
    items = (
        (
            await db.execute(
                select(OrderClaimItem)
                .where(OrderClaimItem.claim_id.in_(claim_ids))
                .order_by(OrderClaimItem.claim_id, OrderClaimItem.id)
            )
        )
        .scalars()
        .all()
    )
    attachments = (
        (
            await db.execute(
                select(OrderClaimAttachment)
                .where(OrderClaimAttachment.claim_id.in_(claim_ids))
                .order_by(OrderClaimAttachment.claim_id, OrderClaimAttachment.id)
            )
        )
        .scalars()
        .all()
    )
    orders_by_id = {order.id: order for order in orders}
    items_by_claim: defaultdict[int, list[OrderClaimItem]] = defaultdict(list)
    attachments_by_claim: defaultdict[int, list[OrderClaimAttachment]] = defaultdict(list)
    for item in items:
        items_by_claim[item.claim_id].append(item)
    for attachment in attachments:
        attachments_by_claim[attachment.claim_id].append(attachment)
    return [
        _claim_to_out(
            claim,
            orders_by_id.get(claim.order_id),
            items_by_claim[claim.id],
            attachments_by_claim[claim.id],
        )
        for claim in claims
    ]


async def _claim_out(db: AsyncSession, claim: OrderClaim) -> ClaimOut:
    order = await db.get(Order, claim.order_id)
    items = (
        (
            await db.execute(
                select(OrderClaimItem)
                .where(OrderClaimItem.claim_id == claim.id)
                .order_by(OrderClaimItem.id)
            )
        )
        .scalars()
        .all()
    )
    attachments = (
        (
            await db.execute(
                select(OrderClaimAttachment)
                .where(OrderClaimAttachment.claim_id == claim.id)
                .order_by(OrderClaimAttachment.id)
            )
        )
        .scalars()
        .all()
    )
    return _claim_to_out(claim, order, items, attachments)


async def _owned_claim(
    db: AsyncSession, buyer_id: int, claim_id: int, *, for_update: bool = False
) -> OrderClaim:
    query = select(OrderClaim).where(OrderClaim.id == claim_id, OrderClaim.buyer_id == buyer_id)
    if for_update:
        query = query.with_for_update()
    claim = (await db.execute(query)).scalar_one_or_none()
    if claim is None:
        raise HTTPException(status_code=404, detail="CLAIM_NOT_FOUND")
    return claim


@router.post("/orders/{order_number}/claims", response_model=ClaimOut, status_code=201)
async def create_claim(
    order_number: str,
    body: ClaimCreate,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key", max_length=100)] = None,
) -> ClaimOut:
    key = (idempotency_key or f"claim-{uuid.uuid4()}").strip()
    if not key:
        key = f"claim-{uuid.uuid4()}"
    request_hash = hashlib.sha256(
        json.dumps(
            {
                "order_number": order_number,
                "reason": body.reason,
                "notes": body.notes.strip() if body.notes else None,
                "items": sorted(
                    ((item.order_item_id, item.quantity) for item in body.items),
                    key=lambda item: item[0],
                ),
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    existing_key = (
        await db.execute(select(OrderClaim).where(OrderClaim.idempotency_key == key))
    ).scalar_one_or_none()
    if existing_key is not None and existing_key.buyer_id != buyer.id:
        raise HTTPException(status_code=422, detail="IDEMPOTENCY_KEY_OWNED_BY_ANOTHER_BUYER")
    existing = (
        await db.execute(
            select(OrderClaim).where(
                OrderClaim.idempotency_key == key, OrderClaim.buyer_id == buyer.id
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        if existing.request_hash != request_hash:
            raise HTTPException(status_code=409, detail="IDEMPOTENCY_KEY_REUSED")
        return await _claim_out(db, existing)

    order = (
        await db.execute(
            select(Order)
            .where(Order.order_number == order_number, Order.buyer_id == buyer.id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=404, detail="ORDER_NOT_FOUND")
    existing = (
        await db.execute(select(OrderClaim).where(OrderClaim.idempotency_key == key))
    ).scalar_one_or_none()
    if existing is not None:
        if existing.buyer_id != buyer.id:
            raise HTTPException(status_code=422, detail="IDEMPOTENCY_KEY_OWNED_BY_ANOTHER_BUYER")
        if existing.request_hash != request_hash:
            raise HTTPException(status_code=409, detail="IDEMPOTENCY_KEY_REUSED")
        return await _claim_out(db, existing)
    if order.status != "delivered":
        raise HTTPException(status_code=409, detail="CLAIMS_REQUIRE_DELIVERED_ORDER")

    item_ids = [item.order_item_id for item in body.items]
    if len(set(item_ids)) != len(item_ids):
        raise HTTPException(status_code=422, detail="CLAIM_ITEMS_MUST_BE_UNIQUE")
    order_items = (
        (
            await db.execute(
                select(OrderItem).where(OrderItem.order_id == order.id, OrderItem.id.in_(item_ids))
            )
        )
        .scalars()
        .all()
    )
    by_id = {item.id: item for item in order_items}
    if len(by_id) != len(item_ids):
        raise HTTPException(status_code=422, detail="CLAIM_ITEM_NOT_IN_ORDER")
    used_rows = (
        await db.execute(
            select(OrderClaimItem.order_item_id, func.sum(OrderClaimItem.quantity))
            .join(OrderClaim, OrderClaim.id == OrderClaimItem.claim_id)
            .where(
                OrderClaim.order_id == order.id,
                OrderClaim.status.in_(ACTIVE_CLAIM_STATUSES),
                OrderClaimItem.order_item_id.in_(item_ids),
            )
            .group_by(OrderClaimItem.order_item_id)
        )
    ).all()
    used = {int(item_id): int(quantity or 0) for item_id, quantity in used_rows}
    for requested in body.items:
        order_item = by_id[requested.order_item_id]
        maximum = order_item.fulfilled_quantity
        if requested.quantity + used.get(order_item.id, 0) > maximum:
            raise HTTPException(status_code=409, detail="CLAIM_QUANTITY_EXCEEDS_FULFILLED")

    now = datetime.now(timezone.utc)
    claim = OrderClaim(
        order_id=order.id,
        buyer_id=buyer.id,
        status="submitted",
        reason=body.reason,
        notes=body.notes.strip() if body.notes else None,
        idempotency_key=key,
        request_hash=request_hash,
        created_at=now,
        updated_at=now,
    )
    try:
        async with db.begin_nested():
            db.add(claim)
            await db.flush()
    except IntegrityError:
        existing = (
            await db.execute(select(OrderClaim).where(OrderClaim.idempotency_key == key))
        ).scalar_one_or_none()
        if existing is None:
            raise
        if existing.buyer_id != buyer.id:
            raise HTTPException(
                status_code=422, detail="IDEMPOTENCY_KEY_OWNED_BY_ANOTHER_BUYER"
            ) from None
        if existing.request_hash != request_hash:
            raise HTTPException(status_code=409, detail="IDEMPOTENCY_KEY_REUSED") from None
        return await _claim_out(db, existing)
    for requested in body.items:
        db.add(
            OrderClaimItem(
                claim_id=claim.id,
                order_item_id=requested.order_item_id,
                product_id=by_id[requested.order_item_id].product_id,
                quantity=requested.quantity,
            )
        )
    admins = (
        (
            await db.execute(
                select(User).where(User.role.in_(["admin", "super_admin"]), User.status == "active")
            )
        )
        .scalars()
        .all()
    )
    for admin in admins:
        await create_notification(
            db,
            user_id=admin.id,
            notification_type="order_claim",
            title=f"Replacement claim for #{order.order_number}",
            body=f"Buyer {order.business_name or 'Buyer'} submitted a {body.reason} claim.",
            title_key="notificationClaimTitle",
            body_key="notificationClaimBody",
            variables={"orderNumber": order.order_number, "claimId": claim.id},
            entity_type="claim",
            entity_id=str(claim.id),
        )
        if admin.email and "@" in admin.email and not admin.email.endswith("@alphatrade.invalid"):
            await queue_email(
                db,
                "claim-notification",
                admin.email,
                {
                    "name": admin.contact_name or admin.business_name or "Admin",
                    "businessName": order.business_name or "Buyer",
                    "orderNumber": order.order_number,
                    "claimId": claim.id,
                    "reason": body.reason,
                    "status": claim.status,
                    "url": f"{settings.admin_portal_url}/?section=orders",
                },
                entity_type="claim",
                entity_id=claim.id,
                language=admin.language_preference,
            )
    await record_audit_event(
        db,
        event_type="buyer_order_claim_submitted",
        actor_id=buyer.id,
        target_type="order_claim",
        target_id=str(claim.id),
        new={"order_number": order.order_number, "reason": body.reason},
        reason="Buyer submitted replacement claim",
    )
    return await _claim_out(db, claim)


@router.get("/claims", response_model=list[ClaimOut])
async def list_claims(
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
    before_id: int | None = Query(None, alias="beforeId", gt=0),
    limit: int = Query(20, ge=1, le=100),
    claim_status: ClaimStatus | None = Query(None, alias="status"),
    order_number: str | None = Query(None, alias="orderNumber", max_length=80),
) -> list[ClaimOut]:
    predicates = [OrderClaim.buyer_id == buyer.id]
    if before_id is not None:
        predicates.append(OrderClaim.id < before_id)
    if claim_status is not None:
        predicates.append(OrderClaim.status == claim_status)
    if order_number is not None:
        predicates.append(
            OrderClaim.order_id.in_(select(Order.id).where(Order.order_number == order_number))
        )
    claims = (
        (
            await db.execute(
                select(OrderClaim).where(*predicates).order_by(OrderClaim.id.desc()).limit(limit)
            )
        )
        .scalars()
        .all()
    )
    return await _claims_out(db, claims)


@router.get("/claims/{claim_id}", response_model=ClaimOut)
async def get_claim(
    claim_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> ClaimOut:
    return await _claim_out(db, await _owned_claim(db, buyer.id, claim_id))


async def _read_upload(upload: UploadFile) -> bytes:
    chunks: list[bytes] = []
    total = 0
    maximum = settings.feedback_screenshot_upload_max_bytes
    while True:
        chunk = await upload.read(min(64 * 1024, maximum + 1 - total))
        if not chunk:
            break
        chunks.append(chunk)
        total += len(chunk)
        if total > maximum:
            break
    return b"".join(chunks)


@router.post("/claims/{claim_id}/attachments", response_model=ClaimAttachmentOut, status_code=201)
async def add_claim_attachment(
    claim_id: int,
    file: Annotated[UploadFile, File(...)],
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> ClaimAttachmentOut:
    claim = await _owned_claim(db, buyer.id, claim_id, for_update=True)
    count = int(
        (
            await db.execute(
                select(func.count())
                .select_from(OrderClaimAttachment)
                .where(OrderClaimAttachment.claim_id == claim.id)
            )
        ).scalar_one()
    )
    if count >= 4:
        raise HTTPException(status_code=422, detail="CLAIM_ATTACHMENT_LIMIT")
    raw = await _read_upload(file)
    try:
        image = await run_cpu_bound(
            canonicalize_image,
            raw,
            upload_max_bytes=settings.feedback_screenshot_upload_max_bytes,
            stored_max_bytes=settings.feedback_screenshot_stored_max_bytes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    object_key = f"claims/{claim.id}/{uuid.uuid4()}.webp"
    if not await put_storage_object(
        image.content,
        object_key,
        bucket=settings.claim_storage_bucket,
        content_type=image.mime_type,
    ):
        raise HTTPException(status_code=503, detail="CLAIM_ATTACHMENT_STORAGE_UNAVAILABLE")
    attachment = OrderClaimAttachment(
        claim_id=claim.id,
        bucket_name=settings.claim_storage_bucket,
        object_key=object_key,
        filename=f"claim-{claim.id}-{uuid.uuid4().hex[:8]}.webp",
        mime_type=image.mime_type,
        size_bytes=len(image.content),
        sha256=image.sha256,
        width=image.width,
        height=image.height,
    )
    db.add(attachment)
    try:
        await db.flush()
    except Exception:
        await delete_storage_object(object_key, bucket=settings.claim_storage_bucket)
        raise
    return ClaimAttachmentOut(
        id=attachment.id,
        filename=attachment.filename,
        mime_type=attachment.mime_type,
        size_bytes=attachment.size_bytes,
        created_at=_iso(attachment.created_at),
    )


async def _claim_attachment_response(
    db: AsyncSession, claim: OrderClaim, attachment_id: int
) -> Response:
    attachment = (
        await db.execute(
            select(OrderClaimAttachment).where(
                OrderClaimAttachment.id == attachment_id,
                OrderClaimAttachment.claim_id == claim.id,
            )
        )
    ).scalar_one_or_none()
    if attachment is None:
        raise HTTPException(status_code=404, detail="CLAIM_ATTACHMENT_NOT_FOUND")
    try:
        content, _ = await read_storage_object(
            attachment.object_key,
            bucket=attachment.bucket_name,
            max_bytes=settings.feedback_screenshot_stored_max_bytes,
        )
    except Exception as exc:
        raise HTTPException(status_code=404, detail="CLAIM_ATTACHMENT_UNAVAILABLE") from exc
    return Response(
        content=content,
        media_type=attachment.mime_type,
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.get("/claims/{claim_id}/attachments/{attachment_id}")
async def download_claim_attachment(
    claim_id: int,
    attachment_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
):
    return await _claim_attachment_response(
        db, await _owned_claim(db, buyer.id, claim_id), attachment_id
    )


@router.get("/admin/claims/{claim_id}/attachments/{attachment_id}")
async def download_admin_claim_attachment(
    claim_id: int,
    attachment_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
):
    claim = (
        await db.execute(select(OrderClaim).where(OrderClaim.id == claim_id))
    ).scalar_one_or_none()
    if claim is None:
        raise HTTPException(status_code=404, detail="CLAIM_NOT_FOUND")
    return await _claim_attachment_response(db, claim, attachment_id)


@router.get("/admin/claims", response_model=list[ClaimOut])
async def list_admin_claims(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
    before_id: int | None = Query(None, alias="beforeId", gt=0),
    limit: int = Query(20, ge=1, le=100),
    claim_status: ClaimStatus | None = Query(None, alias="status"),
    order_number: str | None = Query(None, alias="orderNumber", max_length=80),
) -> list[ClaimOut]:
    predicates = []
    if before_id is not None:
        predicates.append(OrderClaim.id < before_id)
    if claim_status is not None:
        predicates.append(OrderClaim.status == claim_status)
    if order_number is not None:
        predicates.append(
            OrderClaim.order_id.in_(select(Order.id).where(Order.order_number == order_number))
        )
    claims = (
        (
            await db.execute(
                select(OrderClaim).where(*predicates).order_by(OrderClaim.id.desc()).limit(limit)
            )
        )
        .scalars()
        .all()
    )
    return await _claims_out(db, claims)


@router.get("/admin/claims/{claim_id}", response_model=ClaimOut)
async def get_admin_claim(
    claim_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
) -> ClaimOut:
    claim = (
        await db.execute(select(OrderClaim).where(OrderClaim.id == claim_id))
    ).scalar_one_or_none()
    if claim is None:
        raise HTTPException(status_code=404, detail="CLAIM_NOT_FOUND")
    return await _claim_out(db, claim)


@router.patch("/admin/claims/{claim_id}", response_model=ClaimOut)
async def update_admin_claim(
    claim_id: int,
    body: ClaimStatusUpdate,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
) -> ClaimOut:
    claim = (
        await db.execute(select(OrderClaim).where(OrderClaim.id == claim_id).with_for_update())
    ).scalar_one_or_none()
    if claim is None:
        raise HTTPException(status_code=404, detail="CLAIM_NOT_FOUND")
    if body.status not in CLAIM_TRANSITIONS.get(claim.status, set()):
        raise HTTPException(status_code=409, detail="INVALID_CLAIM_TRANSITION")
    previous = claim.status
    claim.status = body.status
    claim.updated_at = datetime.now(timezone.utc)
    if body.status in {"approved", "rejected", "cancelled"}:
        claim.resolved_at = claim.updated_at
        claim.resolved_by = admin.id
    await record_audit_event(
        db,
        event_type="admin_order_claim_status_changed",
        actor_id=admin.id,
        target_type="order_claim",
        target_id=str(claim.id),
        previous={"status": previous},
        new={"status": claim.status},
        reason=body.reason or "Admin updated order claim",
    )
    await create_notification(
        db,
        user_id=claim.buyer_id,
        notification_type="order_claim_status",
        title=f"Claim #{claim.id} updated",
        body=f"Your order claim is now {claim.status.replace('_', ' ')}.",
        title_key="notificationClaimStatusTitle",
        body_key="notificationClaimStatusBody",
        variables={"claimId": claim.id, "status": claim.status},
        entity_type="claim",
        entity_id=str(claim.id),
    )
    buyer = await db.get(User, claim.buyer_id)
    order = await db.get(Order, claim.order_id)
    if buyer is not None and order is not None:
        if buyer.email and "@" in buyer.email and not buyer.email.endswith("@alphatrade.invalid"):
            await queue_email(
                db,
                "claim-notification",
                buyer.email,
                {
                    "name": buyer.contact_name or buyer.business_name or "Buyer",
                    "businessName": buyer.business_name or "Buyer",
                    "orderNumber": order.order_number,
                    "claimId": claim.id,
                    "reason": claim.reason,
                    "status": claim.status,
                    "url": f"{settings.buyer_portal_url}/?view=buyer&buyerSection=claims",
                },
                entity_type="claim",
                entity_id=claim.id,
                language=buyer.language_preference,
            )
    return await _claim_out(db, claim)


__all__ = ["router"]
