"""Authorize the effective product projection, including PUT/bulk defaults."""

from collections.abc import Mapping
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.policy import require_permissions

PRICE_FIELDS = frozenset(
    {
        "price",
        "old_price",
        "offer_price",
        "offer_starts_at",
        "offer_ends_at",
        "price_unit",
        "pieces_per_unit",
        "custom_unit_label",
    }
)
STOCK_FIELDS = frozenset({"stock", "show_stock_to_buyers"})
LOW_STOCK_ALERT_FIELDS = frozenset({"low_stock_threshold"})
MEDIA_FIELDS = frozenset({"image_url", "image_urls", "staged_upload_ids"})
CONTROL_FIELDS = frozenset({"expected_updated_at"})


def product_change_permissions(values: Mapping[str, Any], previous: Any | None) -> frozenset[str]:
    required = set()
    for field, value in values.items():
        if field in CONTROL_FIELDS:
            continue
        if field == "staged_upload_ids" or previous is None and field in MEDIA_FIELDS:
            changed = bool(value)
        elif field == "additional_category_ids" and previous is not None:
            changed = set(value or []) != {
                link.category_id for link in previous.additional_category_links
            }
        elif field == "image_urls" and previous is not None:
            changed = list(value or []) != list(previous.image_urls)
        else:
            changed = previous is None or value != getattr(previous, field, None)
        if not changed:
            continue
        required.add(
            "catalog.prices.write"
            if field in PRICE_FIELDS
            else "inventory.adjust"
            if field in STOCK_FIELDS
            else "inventory.alerts.manage"
            if field in LOW_STOCK_ALERT_FIELDS
            else "media.write"
            if field in MEDIA_FIELDS
            else "catalog.write"
        )
    if previous is None:
        # Creation supplies an initial commercial basis and stock even when zero.
        required.update({"catalog.write", "catalog.prices.write", "inventory.adjust"})
    return frozenset(required)


async def authorize_product_changes(
    db: AsyncSession, actor: Any, values: Mapping[str, Any], previous: Any | None
) -> None:
    if actor.role == "super_admin":
        return  # The request retains its independent elevated/live-session gate.
    required = product_change_permissions(values, previous)
    await require_permissions(actor, db, *sorted(required))


async def refresh_product_writer(db: AsyncSession, actor: Any) -> None:
    """Fresh authority after pricing waits, without re-taking the earlier policy lock."""
    from fastapi import HTTPException

    from app.platform.auth.access import require_catalog_manager
    from app.platform.auth.policy import current_policy

    profile = (await current_policy(actor, db, refresh=True))["user"]
    identity = db.info.get("request_identity", {})
    if (
        profile is None
        or profile.status != "active"
        or profile.role != identity.get("role", actor.role)
        or profile.auth_user_id != identity.get("sub")
    ):
        raise HTTPException(403, detail="INSUFFICIENT_PERMISSION")
    if profile.password_change_required:
        raise HTTPException(403, detail="PASSWORD_CHANGE_REQUIRED")
    await require_catalog_manager(profile, identity, db)
    if profile.role != "super_admin":
        await require_permissions(profile, db)
