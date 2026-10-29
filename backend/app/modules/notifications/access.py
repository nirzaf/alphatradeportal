"""Notification contents follow current domain permissions, not inbox visibility."""

from sqlalchemy import false, true
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.models import Notification
from app.platform.auth.policy import current_policy

ENTITY_PERMISSIONS = {
    "order": "orders.read",
    "claim": "orders.read",
    "buyer": "buyers.read",
    "product": "catalog.read",
    "product_image": "media.read",
    "media_asset": "media.read",
}


async def notification_predicate(db: AsyncSession, user):
    if user.role in {"buyer", "super_admin"}:
        return true()
    if user.role not in {"admin", "catalog_staff"}:
        return false()
    policy = await current_policy(user, db)
    if not policy["result"].valid:
        return false()
    allowed = [
        entity for entity, key in ENTITY_PERMISSIONS.items() if key in policy["result"].permissions
    ]
    return Notification.entity_type.in_(allowed) if allowed else false()
