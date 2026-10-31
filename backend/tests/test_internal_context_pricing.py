"""T037 deterministic exact money/quantity policy, independent of databases and HTTP."""

from dataclasses import replace
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest
from app.modules.catalog.customer_pricing import (
    PricingContext,
    RuleSnapshot,
    aggregate_pricing_quantities,
    resolve_context_price,
)

NOW = datetime(2026, 10, 30, 12, tzinfo=timezone.utc)
CONTEXT = PricingContext(
    principal_id=7, buyer_id=7, category_id=3, assignment_version=2, pricing_revision=9
)


def product(**changes):
    return SimpleNamespace(
        **{
            "id": 101,
            "price": Decimal("100.00"),
            "old_price": None,
            "active": True,
            "offer_price": Decimal("90.00"),
            "offer_starts_at": NOW - timedelta(hours=1),
            "offer_ends_at": NOW + timedelta(hours=1),
            "price_unit": "each",
            "pieces_per_unit": 1,
            "custom_unit_label": None,
            "inventory_unit_version": 1,
            **changes,
        }
    )


def band(target="buyer", **changes):
    return RuleSnapshot(
        **{
            "id": 11 if target == "buyer" else 12,
            "version": 2,
            "product_id": 101,
            "buyer_id": 7 if target == "buyer" else None,
            "customer_category_id": 3 if target == "category" else None,
            "min_quantity": 1 if target == "buyer" else 10,
            "unit_price": Decimal("85.00") if target == "buyer" else Decimal("80.00"),
            "currency": "LKR",
            "price_unit": "each",
            "pieces_per_unit": 1,
            "custom_unit_label": None,
            "inventory_unit_version": 1,
            "active": True,
            **changes,
        }
    )


def price(quantity=1, **changes):
    return resolve_context_price(
        changes.pop("product", product()),
        context=changes.pop("context", CONTEXT),
        as_of=changes.pop("as_of", NOW),
        quantity=quantity,
        buyer_band=changes.pop("buyer_band", band()),
        category_band=changes.pop("category_band", band("category")),
        **changes,
    )


@pytest.mark.parametrize(
    "quantity,expected,source",
    [
        (1, "85.00", "buyer_rule"),
        (9, "85.00", "buyer_rule"),
        (10, "80.00", "category_rule"),
        (11, "80.00", "category_rule"),
    ],
)
def test_context_price_exact_fixture(quantity, expected, source):
    result = price(quantity)
    assert result.effective_price == Decimal(expected) and result.price_source == source
    assert result.pricing_revision == 9 and result.priced_for_quantity == quantity
    assert result.price_rule_id == (11 if source == "buyer_rule" else 12)
    assert (
        result.price_rule_version == 2
        and result.price_unit == "each"
        and result.pieces_per_unit == 1
    )
    assert result.regular_price == Decimal("100.00") and result.is_scheduled_offer_active
    # Only the winning rule identity is projected, never other target candidates.
    assert not hasattr(result, "buyer_id") and not hasattr(result, "category_band")


def test_equal_price_tie_precedence_is_stable():
    buyer = band(unit_price=Decimal("90.00"))
    category = band("category", unit_price=Decimal("90.00"), min_quantity=1)
    assert price(buyer_band=buyer, category_band=category).price_source == "buyer_rule"
    assert price(buyer_band=None, category_band=category).price_source == "category_rule"
    assert price(buyer_band=None, category_band=None).price_source == "offer"
    assert (
        price(buyer_band=None, category_band=None, as_of=NOW + timedelta(hours=1)).price_source
        == "base"
    )
    assert (
        price(
            buyer_band=band(unit_price=Decimal("100.00")),
            category_band=None,
            as_of=NOW + timedelta(hours=1),
        ).price_source
        == "buyer_rule"
    )


def test_duplicate_lines_choose_aggregate_band():
    quantities = aggregate_pricing_quantities([(101, 4), (101, 6), (102, 1)])
    assert quantities == {101: 10, 102: 1}
    assert price(quantities[101]).effective_price == Decimal("80.00")
    assert price(4).effective_price == price(6).effective_price == Decimal("85.00")


@pytest.mark.parametrize("invalid", [0, -1, True, 1.5, "1", 2147483648, None])
def test_quantity_is_strict_bounded_integer(invalid):
    with pytest.raises(ValueError, match="INPUT_INVALID"):
        price(invalid)
    with pytest.raises(ValueError, match="INPUT_INVALID"):
        aggregate_pricing_quantities([(101, invalid)])


def test_aggregate_overflow_rejects_instead_of_wrapping_or_pricing_each_line():
    with pytest.raises(ValueError, match="INPUT_INVALID"):
        aggregate_pricing_quantities([(101, 2147483647), (101, 1)])
    for identity in (0, True, "101", 9223372036854775808):
        with pytest.raises(ValueError, match="INPUT_INVALID"):
            aggregate_pricing_quantities([(identity, 1)])


@pytest.mark.parametrize(
    "candidate",
    [
        band(buyer_id=8),
        band(product_id=102),
        band(customer_category_id=3),
        band("category", customer_category_id=4),
    ],
)
def test_other_buyer_rule_never_enters_candidates(candidate):
    with pytest.raises(ValueError, match="PRICE_RULE_SCOPE_MISMATCH"):
        price(
            buyer_band=candidate if candidate.buyer_id else None,
            category_band=candidate
            if candidate.customer_category_id and not candidate.buyer_id
            else None,
        )


@pytest.mark.parametrize(
    "value",
    [
        Decimal("100.005"),
        Decimal("NaN"),
        Decimal("Infinity"),
        Decimal("-1"),
        Decimal("1000000000000.00"),
        100.01,
    ],
)
def test_money_rounding_and_invalid_unit_rejection(value):
    with pytest.raises(ValueError, match="PRICE_INVALID"):
        price(product=product(price=value))
    with pytest.raises(ValueError, match="PRICE_INVALID"):
        price(buyer_band=band(unit_price=value), category_band=None)


@pytest.mark.parametrize(
    "changes",
    [
        {"price_unit": "unknown"},
        {"pieces_per_unit": True},
        {"pieces_per_unit": 0},
        {"pieces_per_unit": 2},
        {"inventory_unit_version": 0},
        {"custom_unit_label": "unexpected"},
    ],
)
def test_product_unit_never_defaults_or_converts(changes):
    with pytest.raises(ValueError, match="PRICE_UNIT_MISMATCH"):
        price(product=product(**changes))


def test_rule_basis_mismatch_rejects_even_when_rule_is_not_cheapest():
    with pytest.raises(ValueError, match="PRICE_UNIT_MISMATCH"):
        price(buyer_band=band(unit_price=Decimal("120.00"), inventory_unit_version=2))
    with pytest.raises(ValueError, match="PRICE_UNIT_MISMATCH"):
        price(buyer_band=band(currency="USD"))
    assert (
        price(
            buyer_band=band(active=False, inventory_unit_version=2), category_band=None
        ).price_source
        == "offer"
    )


def test_context_requires_real_revision_and_exact_effective_principal():
    for changes in [
        {"pricing_revision": 0},
        {"pricing_revision": True},
        {"buyer_id": 8},
        {"buyer_id": None},
        {"category_id": True},
        {"assignment_version": -1},
        {"assignment_version": 0},
    ]:
        with pytest.raises(ValueError):
            replace(CONTEXT, **changes)
    staff = PricingContext(8, None, None, 0, 9)
    assert price(context=staff, buyer_band=None, category_band=None).price_source == "offer"
    with pytest.raises(ValueError, match="PRICE_RULE_SCOPE_MISMATCH"):
        price(context=staff)
    unassigned = replace(CONTEXT, category_id=None, assignment_version=0)
    assert price(context=unassigned, category_band=None).price_source == "buyer_rule"


@pytest.mark.parametrize("offset", [-1, 0, 1, 3599, 3600])
def test_offer_boundaries_and_timezone_use_the_existing_half_open_policy(offset):
    item = product(offer_starts_at=NOW, offer_ends_at=NOW + timedelta(hours=1))
    instant = NOW + timedelta(seconds=offset)
    result = price(product=item, as_of=instant, buyer_band=None, category_band=None)
    assert result.price_source == ("offer" if 0 <= offset < 3600 else "base")
    assert (
        price(
            product=item,
            as_of=instant.astimezone(timezone(timedelta(hours=3))),
            buyer_band=None,
            category_band=None,
        )
        == result
    )
    with pytest.raises(ValueError, match="OFFER_TZ_REQUIRED"):
        price(as_of=NOW.replace(tzinfo=None))


def test_private_discount_is_not_a_public_scheduled_offer_or_stack():
    item = product(offer_price=None, offer_starts_at=None, offer_ends_at=None)
    result = price(10, product=item)
    assert result.effective_price == Decimal("80.00") and result.price_source == "category_rule"
    assert not result.is_scheduled_offer_active and result.next_offer_boundary_at is None
    assert result.comparison_price is None
    assert (
        str(
            price(
                product=product(price=Decimal("100.000")),
                buyer_band=None,
                category_band=None,
                as_of=NOW + timedelta(hours=1),
            ).effective_price
        )
        == "100.00"
    )
