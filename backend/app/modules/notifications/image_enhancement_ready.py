"""Completion fan-out for administrator-requested image enhancements."""

from __future__ import annotations

from urllib.parse import urlencode

from sqlalchemy import BigInteger, String, column, select, table
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.outbox import queue_email
from app.modules.notifications.service import create_notification
from app.platform.settings.config import settings

_portal_users = table(
    "portal_users",
    column("id", BigInteger),
    column("email", String),
    column("contact_name", String),
    column("business_name", String),
    column("language_preference", String),
)


async def notify_image_enhancement_ready(
    db: AsyncSession,
    *,
    requested_by: int | None,
    entity_type: str,
    entity_id: int,
    original_url: str,
    enhanced_url: str,
    label: str,
    product_id: int | None = None,
    image_id: int | None = None,
) -> None:
    if requested_by is None:
        return
    requester = (
        (await db.execute(select(_portal_users).where(_portal_users.c.id == requested_by)))
        .mappings()
        .one_or_none()
    )
    if requester is None:
        return

    if entity_type == "product_image" and product_id is not None:
        query = urlencode(
            {"section": "catalog", "productId": product_id, "reviewImageId": image_id or entity_id}
        )
    else:
        query = urlencode({"section": "media", "mediaAssetId": entity_id})
    review_url = f"{settings.admin_portal_url}/?{query}"

    await create_notification(
        db,
        user_id=int(requester["id"]),
        notification_type="image_enhancement_ready",
        title="Enhanced image ready for review",
        body=f"{label} is ready. Review the original and enhanced image before approving or rejecting it.",
        title_key="notificationImageEnhancementReadyTitle",
        body_key="notificationImageEnhancementReadyBody",
        variables={"label": label, **({"imageId": image_id} if image_id is not None else {})},
        entity_type=entity_type,
        entity_id=str(product_id if product_id is not None else entity_id),
    )
    await queue_email(
        db,
        "image-enhancement-ready",
        requester["email"],
        {
            "name": requester["contact_name"],
            "businessName": requester["business_name"],
            "label": label,
            "originalImageUrl": original_url,
            "enhancedImageUrl": enhanced_url,
            "approveUrl": f"{review_url}&reviewIntent=approve",
            "rejectUrl": f"{review_url}&reviewIntent=reject",
            "url": review_url,
        },
        language=str(requester["language_preference"] or "en"),
        entity_type=entity_type,
        entity_id=entity_id,
        job_type="image_enhancement_ready",
    )
