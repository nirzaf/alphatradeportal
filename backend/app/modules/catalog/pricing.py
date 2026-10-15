"""Server-authoritative, half-open scheduled offer policy shared by SQL and checkout."""

from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import and_, case, or_

OFFER_FIELDS = frozenset({"offer_price", "offer_starts_at", "offer_ends_at"})
OFFER_CONSTRAINT = (
    "(offer_price IS NULL AND offer_starts_at IS NULL AND offer_ends_at IS NULL) OR "
    "(offer_price IS NOT NULL AND offer_starts_at IS NOT NULL AND offer_ends_at IS NOT NULL "
    "AND offer_price > 0 AND offer_price < price AND offer_starts_at < offer_ends_at "
    "AND old_price IS NULL)"
)


def aware_utc(value: datetime) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("OFFER_TZ_REQUIRED")
    return value.astimezone(timezone.utc)


@dataclass(frozen=True)
class PricingSnapshot:
    regular_price: Decimal
    effective_price: Decimal
    comparison_price: Decimal | None
    is_scheduled_offer_active: bool
    next_offer_boundary_at: datetime | None


def resolve_product_price(product: Any, as_of: datetime) -> PricingSnapshot:
    as_of = aware_utc(as_of)
    start = getattr(product, "offer_starts_at", None)
    end = getattr(product, "offer_ends_at", None)
    offer = getattr(product, "offer_price", None)
    enabled = getattr(product, "active", True) is not False
    active = bool(enabled and offer is not None and start and end and start <= as_of < end)
    boundary = start if enabled and start and as_of < start else end if active else None
    return PricingSnapshot(
        product.price,
        offer if active and offer is not None else product.price,
        product.price if active else getattr(product, "old_price", None),
        active,
        boundary,
    )


def active_scheduled_offer_expression(product: Any, as_of: datetime):
    return and_(
        product.active.is_(True),
        product.offer_price.is_not(None),
        product.offer_starts_at <= aware_utc(as_of),
        product.offer_ends_at > as_of,
    )


def effective_price_expression(product: Any, as_of: datetime):
    return case(
        (active_scheduled_offer_expression(product, as_of), product.offer_price),
        else_=product.price,
    )


def legacy_or_active_offer_expression(product: Any, as_of: datetime):
    return or_(product.old_price.is_not(None), active_scheduled_offer_expression(product, as_of))


def validate_offer_projection(
    values: dict[str, Any],
    *,
    previous: Any = None,
    row: int | None = None,
    as_of: datetime | None = None,
) -> None:
    # Imported here to keep validation's use of the pricing policy acyclic.
    from app.modules.catalog.validation import field_error

    supplied = OFFER_FIELDS.intersection(values)
    if supplied and supplied != OFFER_FIELDS:
        raise field_error(
            "offer_price", "OFFER_FIELDS_INCOMPLETE", "Supply all three offer fields", row=row
        )
    offer, start, end = (
        values.get(key, getattr(previous, key, None))
        for key in ("offer_price", "offer_starts_at", "offer_ends_at")
    )
    if offer is None and start is None and end is None:
        return
    if offer is None or start is None or end is None:
        raise field_error(
            "offer_price",
            "OFFER_FIELDS_INCOMPLETE",
            "Supply a complete offer or clear all three fields",
            row=row,
        )
    price = values.get("price", getattr(previous, "price", None))
    if not offer.is_finite() or offer != offer.quantize(Decimal("0.01")) or not 0 < offer < price:
        raise field_error(
            "offer_price",
            "OFFER_INVALID_PRICE",
            "Offer price must be positive and below regular price",
            row=row,
        )
    if values.get("old_price", getattr(previous, "old_price", None)) is not None:
        raise field_error(
            "old_price",
            "OFFER_LEGACY_CONFLICT",
            "Clear previous price before scheduling an offer",
            row=row,
        )
    for key, value in (("offer_starts_at", start), ("offer_ends_at", end)):
        try:
            aware_utc(value)
        except ValueError as error:
            raise field_error(
                key, "OFFER_TZ_REQUIRED", "Offer dates must include a timezone", row=row
            ) from error
    if start >= end:
        raise field_error(
            "offer_ends_at", "OFFER_INVALID_WINDOW", "Offer end must follow start", row=row
        )
    changed = previous is None or any(
        values.get(key, getattr(previous, key, None)) != getattr(previous, key, None)
        for key in OFFER_FIELDS
    )
    if changed and end <= (as_of or datetime.now(timezone.utc)):
        raise field_error(
            "offer_ends_at", "OFFER_END_IN_PAST", "Offer end must be in the future", row=row
        )
