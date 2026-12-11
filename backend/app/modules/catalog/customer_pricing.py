"""Commercial fences and request-scoped deterministic context-price resolution."""

import asyncio
import hashlib
import weakref
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import (
    BigInteger,
    Boolean,
    Integer,
    Numeric,
    String,
    and_,
    case,
    cast,
    exists,
    false,
    func,
    null,
    or_,
    select,
    text,
    update,
)
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import aliased
from sqlalchemy.orm.attributes import InstrumentedAttribute
from sqlalchemy.pool import NullPool
from sqlalchemy.sql.elements import ColumnElement

from app.modules.catalog.customer_pricing_models import (
    BuyerPriceCategory,
    CustomerCategory,
    CustomerPriceRule,
    PricingOperation,
    PricingRevision,
)
from app.modules.catalog.pricing import (
    active_scheduled_offer_expression,
    aware_utc,
    effective_price_expression,
    resolve_product_price,
)
from app.platform.auth.access import (
    _require_live_staff_session,
    _require_live_super_admin_session,
    _require_valid_super_admin_elevation,
    require_active_user,
)
from app.platform.auth.buyer_commerce_authority import BuyerCommerceAuthority
from app.platform.auth.normal_session import validate_normal_session
from app.platform.auth.policy import current_policy
from app.platform.auth.support import validate_support_grant
from app.platform.settings.config import settings

# Adjacent but distinct from policy.POLICY_LOCK=6401042901. Policy is always
# acquired first; shared reads/checkout and exclusive commercial writers use
# this one transaction fence before product/rule row locks. No session locks.
PRICING_CONTEXT_LOCK = 6401042902

# A request holds its ordinary connection and pricing fence while checking fresh
# authority. A bounded, separate unpooled connection budget avoids pool starvation
# when many requests simultaneously wait for post-fence checks. This adds at
# most five short-lived database connections per application process.
_authority_engine = create_async_engine(
    settings.database_url,
    poolclass=NullPool,
    connect_args={
        "timeout": settings.database_connect_timeout_seconds,
        "command_timeout": settings.database_command_timeout_seconds,
        "server_settings": {"application_name": settings.database_application_name},
    },
)
_authority_session = async_sessionmaker(_authority_engine, expire_on_commit=False)
_authority_slots: weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore] = (
    weakref.WeakKeyDictionary()
)


def _authority_limiter() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    if loop not in _authority_slots:
        _authority_slots[loop] = asyncio.Semaphore(5)
    return _authority_slots[loop]


async def lock_pricing_operation(db: AsyncSession, operation: UUID) -> None:
    key = int.from_bytes(
        hashlib.sha256(f"customer-pricing:{operation}".encode()).digest()[:8], "big", signed=True
    )
    await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})


async def assert_pricing_operation_unused(db: AsyncSession, operation: UUID) -> None:
    if (
        await db.scalar(
            select(CustomerCategory.id).where(CustomerCategory.creation_operation_id == operation)
        )
        is not None
        or await db.scalar(
            select(PricingOperation.operation_id).where(PricingOperation.operation_id == operation)
        )
        is not None
        or await db.scalar(
            select(CustomerPriceRule.id).where(CustomerPriceRule.creation_operation_id == operation)
        )
        is not None
    ):
        raise HTTPException(409, detail={"code": "OPERATION_CONFLICT"})


async def lock_pricing_context(db: AsyncSession, *, shared=False) -> None:
    statement = (
        "SELECT pg_advisory_xact_lock_shared(:key)"
        if shared
        else "SELECT pg_advisory_xact_lock(:key)"
    )
    await db.execute(text(statement), {"key": PRICING_CONTEXT_LOCK})


async def bump_pricing_revision(db: AsyncSession) -> int:
    """Caller already owns the exclusive pricing fence; one effective command bump."""
    value = await db.scalar(
        update(PricingRevision)
        .where(PricingRevision.id == 1, PricingRevision.version < 9223372036854775807)
        .values(version=PricingRevision.version + 1)
        .returning(PricingRevision.version)
    )
    if value is None:
        raise HTTPException(409, detail={"code": "VERSION_CONFLICT"})
    return value


def validate_price_bands(bands: list[tuple[int, Decimal]]) -> None:
    """Full active band set: greater eligible quantity never increases its price."""
    previous = None
    for _, price in sorted(bands, key=lambda band: band[0]):
        if previous is not None and price > previous:
            raise HTTPException(422, detail={"code": "PRICE_BAND_NON_MONOTONIC"})
        previous = price


PRODUCT_PRICING_FIELDS = (
    "price",
    "old_price",
    "offer_price",
    "offer_starts_at",
    "offer_ends_at",
    "active",
    "price_unit",
    "pieces_per_unit",
    "custom_unit_label",
    "inventory_unit_version",
    "minimum_order",
    "order_increment",
    "max_quantity",
)


def product_pricing_state(product: object) -> tuple:
    return tuple(getattr(product, field, None) for field in PRODUCT_PRICING_FIELDS)


@dataclass(frozen=True)
class PricingContext:
    """Request-owned authenticated scope; never accept this object from browser selectors."""

    principal_id: int
    buyer_id: int | None
    category_id: int | None
    assignment_version: int
    pricing_revision: int

    def __post_init__(self):
        _positive_integer(self.principal_id, 9223372036854775807)
        _positive_integer(self.pricing_revision, 9223372036854775807)
        if (
            type(self.assignment_version) is not int
            or not 0 <= self.assignment_version <= 2147483647
        ):
            raise ValueError("INPUT_INVALID")
        if self.buyer_id is None:
            if self.category_id is not None or self.assignment_version != 0:
                raise ValueError("INPUT_INVALID")
        elif self.buyer_id != self.principal_id or type(self.buyer_id) is not int:
            raise ValueError("INPUT_INVALID")
        if self.category_id is not None:
            _positive_integer(self.category_id, 9223372036854775807)
            if self.assignment_version == 0:
                raise ValueError("INPUT_INVALID")


@dataclass(frozen=True)
class RuleSnapshot:
    id: int
    version: int
    product_id: int
    buyer_id: int | None
    customer_category_id: int | None
    min_quantity: int
    unit_price: Decimal
    currency: str
    price_unit: str
    pieces_per_unit: int
    custom_unit_label: str | None
    inventory_unit_version: int
    active: bool = True


@dataclass(frozen=True)
class ContextPriceSnapshot:
    regular_price: Decimal
    effective_price: Decimal
    comparison_price: Decimal | None
    is_scheduled_offer_active: bool
    next_offer_boundary_at: datetime | None
    price_source: str
    price_rule_id: int | None
    price_rule_version: int | None
    pricing_revision: int
    priced_for_quantity: int
    price_unit: str
    pieces_per_unit: int
    custom_unit_label: str | None
    inventory_unit_version: int


@dataclass(frozen=True)
class ContextBands:
    buyer: RuleSnapshot | None
    category: RuleSnapshot | None
    quantity_pricing_available: bool


def _positive_integer(value: object, maximum: int = 2147483647) -> int:
    if type(value) is not int or not 1 <= value <= maximum:
        raise ValueError("INPUT_INVALID")
    return value


def aggregate_pricing_quantities(lines: Iterable[tuple[int, int]]) -> dict[int, int]:
    quantities: dict[int, int] = {}
    for product_id, quantity in lines:
        _positive_integer(product_id, 9223372036854775807)
        _positive_integer(quantity)
        quantities[product_id] = _positive_integer(quantities.get(product_id, 0) + quantity)
    return dict(sorted(quantities.items()))


def _exact_price(value: object, *, positive=False) -> Decimal:
    if (
        not isinstance(value, Decimal)
        or not value.is_finite()
        or value < 0
        or (positive and value == 0)
    ):
        raise ValueError("PRICE_INVALID")
    if value > Decimal("999999999999.99") or value != value.quantize(Decimal("0.01")):
        raise ValueError("PRICE_INVALID")
    return value.quantize(Decimal("0.01"))


def _unit_basis(value: Any) -> tuple[str, int, str | None, int]:
    from app.modules.catalog.validation import validate_selling_unit_values

    unit = getattr(value, "price_unit", None)
    pieces = getattr(value, "pieces_per_unit", None)
    label = getattr(value, "custom_unit_label", None)
    version = getattr(value, "inventory_unit_version", None)
    if (
        not isinstance(unit, str)
        or type(pieces) is not int
        or type(version) is not int
        or (label is not None and not isinstance(label, str))
    ):
        raise ValueError("PRICE_UNIT_MISMATCH")
    try:
        validate_selling_unit_values(unit, pieces, label)
        _positive_integer(version)
    except (HTTPException, ValueError) as error:
        raise ValueError("PRICE_UNIT_MISMATCH") from error
    return unit, pieces, label, version


def resolve_context_price(
    product: Any,
    *,
    context: PricingContext,
    as_of: datetime,
    quantity: int,
    buyer_band: RuleSnapshot | None,
    category_band: RuleSnapshot | None,
) -> ContextPriceSnapshot:
    """One price, no stacked discounts. Context explicitly supplies revision/ownership.

    Each supplied band must already be its target's greatest eligible threshold.
    Batch loading and SQL use exactly that order, never all-target minimum price.
    """
    _positive_integer(quantity)
    product_id = _positive_integer(product.id, 9223372036854775807)
    unit = _unit_basis(product)
    base = resolve_product_price(product, aware_utc(as_of))
    regular = _exact_price(base.regular_price)
    public_price = _exact_price(base.effective_price)
    # Base/offer selection retains the existing half-open public-offer semantics.
    candidates: list[tuple[Decimal, int, str, RuleSnapshot | None]] = [(regular, 3, "base", None)]
    if base.is_scheduled_offer_active:
        candidates.append((public_price, 2, "offer", None))
    for rule, target, precedence, source in (
        (buyer_band, context.buyer_id, 0, "buyer_rule"),
        (category_band, context.category_id, 1, "category_rule"),
    ):
        if rule is None:
            continue
        actual_target = rule.buyer_id if source == "buyer_rule" else rule.customer_category_id
        wrong_other_target = (
            rule.customer_category_id is not None
            if source == "buyer_rule"
            else rule.buyer_id is not None
        )
        if (
            target is None
            or actual_target != target
            or wrong_other_target
            or rule.product_id != product_id
        ):
            raise ValueError("PRICE_RULE_SCOPE_MISMATCH")
        _positive_integer(rule.id, 9223372036854775807)
        _positive_integer(rule.version)
        _positive_integer(rule.min_quantity)
        if type(rule.active) is not bool:
            raise ValueError("INPUT_INVALID")
        if (
            not rule.active
            or rule.min_quantity > quantity
            or getattr(product, "active", True) is False
        ):
            continue
        if rule.currency != "LKR" or _unit_basis(rule) != unit:
            raise ValueError("PRICE_UNIT_MISMATCH")
        candidates.append((_exact_price(rule.unit_price, positive=True), precedence, source, rule))
    price, _, source, winning = min(candidates, key=lambda row: (row[0], row[1]))
    return ContextPriceSnapshot(
        regular_price=regular,
        effective_price=price,
        comparison_price=base.comparison_price,
        is_scheduled_offer_active=base.is_scheduled_offer_active,
        next_offer_boundary_at=base.next_offer_boundary_at,
        price_source=source,
        price_rule_id=winning.id if winning else None,
        price_rule_version=winning.version if winning else None,
        pricing_revision=context.pricing_revision,
        priced_for_quantity=quantity,
        price_unit=unit[0],
        pieces_per_unit=unit[1],
        custom_unit_label=unit[2],
        inventory_unit_version=unit[3],
    )


async def load_pricing_context(
    db: AsyncSession,
    actor: Any,
    *,
    fence_held=False,
    authority: BuyerCommerceAuthority | None = None,
) -> PricingContext:
    """Revalidate request authority after the pricing wait, then derive its snapshot.

    The independent transaction gives session/grant expiry a fresh PostgreSQL clock
    and cannot acquire the earlier policy fence after the pricing fence. Callers
    holding that fence already must have acquired it before domain row locks.
    """
    _positive_integer(actor.id, 9223372036854775807)
    if (
        actor.role not in {"buyer", "admin", "catalog_staff", "super_admin"}
        or actor.status != "active"
    ):
        raise HTTPException(403, detail={"code": "INSUFFICIENT_PERMISSION"})
    if not fence_held:
        await lock_pricing_context(db, shared=True)
    if authority is not None:
        if actor.role != "buyer" or authority.buyer.id != actor.id:
            raise HTTPException(403, detail="INSUFFICIENT_PERMISSION")
        try:
            async with _authority_limiter(), _authority_session() as auth_db:
                await authority.require_current(auth_db)
        except SQLAlchemyError as error:
            raise HTTPException(503, detail="AUTH_SESSION_UNAVAILABLE") from error
        return await _load_pricing_context_snapshot(db, actor.id, "buyer")
    identity = db.info.get("request_identity")
    if not isinstance(identity, dict):
        raise HTTPException(401, detail="SESSION_REQUIRED")
    actor_id, actor_role = actor.id, actor.role
    try:
        async with _authority_limiter(), _authority_session() as auth_db:
            policy = await current_policy(actor, auth_db, refresh=True)
            profile = policy["user"]
            if (
                profile is None
                or profile.id != actor_id
                or profile.role != actor_role
                or profile.auth_user_id != identity.get("sub")
            ):
                raise HTTPException(403, detail="INSUFFICIENT_PERMISSION")
            await require_active_user(profile)
            if identity.get("support_session_id"):
                await validate_support_grant(identity, auth_db)
                if (
                    identity.get("support_target_id") != actor_id
                    or identity.get("support_role") != actor_role
                ):
                    raise HTTPException(401, detail="SUPPORT_TARGET_CHANGED")
            else:
                await validate_normal_session(identity, auth_db)
            if actor_role == "super_admin":
                _require_valid_super_admin_elevation(identity)
                await _require_live_super_admin_session(profile, identity, auth_db)
            elif actor_role in {"admin", "catalog_staff"}:
                if profile.password_change_required:
                    raise HTTPException(403, detail="PASSWORD_CHANGE_REQUIRED")
                if identity.get("mfa") is not True:
                    raise HTTPException(403, detail="ADMIN_MFA_REQUIRED")
                await _require_live_staff_session(profile, identity, auth_db)
                if not policy["result"].valid or "catalog.read" not in policy["result"].permissions:
                    raise HTTPException(403, detail="INSUFFICIENT_PERMISSION")
    except SQLAlchemyError as error:
        raise HTTPException(503, detail="AUTH_SESSION_UNAVAILABLE") from error
    return await _load_pricing_context_snapshot(db, actor_id, actor_role)


async def _load_pricing_context_snapshot(
    db: AsyncSession, actor_id: int, actor_role: str
) -> PricingContext:
    """Read a previously authorized actor's context under the caller's fence."""
    buyer = actor_id if actor_role == "buyer" else None
    row = (
        await db.execute(
            select(
                PricingRevision.version,
                BuyerPriceCategory.category_id,
                BuyerPriceCategory.version.label("assignment_version"),
                CustomerCategory.active,
            )
            .select_from(PricingRevision)
            .outerjoin(
                BuyerPriceCategory,
                BuyerPriceCategory.buyer_id == buyer if buyer is not None else false(),
            )
            .outerjoin(CustomerCategory, CustomerCategory.id == BuyerPriceCategory.category_id)
            .where(PricingRevision.id == 1)
        )
    ).one_or_none()
    if row is None:
        raise HTTPException(503, detail={"code": "PRICING_CONTEXT_UNAVAILABLE"})
    if row.category_id is not None and row.active is not True:
        raise HTTPException(409, detail={"code": "CATALOG_PRICE_CONTEXT_CHANGED"})
    return PricingContext(
        principal_id=actor_id,
        buyer_id=buyer,
        category_id=row.category_id,
        assignment_version=row.assignment_version or 0,
        pricing_revision=row.version,
    )


def _valid_sql_unit(value: Any):
    from app.modules.catalog.validation import LEGACY_PIECES_PER_UNIT, PRICE_UNITS

    legacy = or_(
        *(
            and_(value.price_unit == key, value.pieces_per_unit == size)
            for key, size in LEGACY_PIECES_PER_UNIT.items()
        )
    )
    return and_(
        value.price_unit.in_(PRICE_UNITS),
        value.pieces_per_unit > 0,
        value.inventory_unit_version > 0,
        or_(
            and_(
                value.price_unit == "each",
                value.pieces_per_unit == 1,
                value.custom_unit_label.is_(None),
            ),
            and_(legacy, value.custom_unit_label.is_(None)),
            and_(
                value.price_unit.in_(
                    [
                        unit
                        for unit in PRICE_UNITS
                        if unit not in {"each", "custom", *LEGACY_PIECES_PER_UNIT}
                    ]
                ),
                value.custom_unit_label.is_(None),
            ),
            and_(
                value.price_unit == "custom",
                value.custom_unit_label.is_not(None),
                value.custom_unit_label == func.btrim(value.custom_unit_label),
                func.length(value.custom_unit_label).between(1, 40),
                ~value.custom_unit_label.bool_op("~")("[[:cntrl:]]"),
            ),
        ),
    )


def _rule_candidate(product: Any, context: PricingContext, quantity: Any, target: str, field: str):
    identity = context.buyer_id if target == "buyer" else context.category_id
    if identity is None:
        # A bind parameter used only in IS NULL has no PostgreSQL type context.
        # Typed SQL NULL also keeps staff/unassigned projections type-stable.
        missing_type = {
            "unit_price": Numeric(14, 2),
            "id": BigInteger(),
            "version": Integer(),
            "basis_valid": Boolean(),
        }[field]
        return cast(null(), missing_type)
    rule = aliased(CustomerPriceRule)
    target_column = rule.buyer_id if target == "buyer" else rule.customer_category_id
    column = (
        getattr(rule, field)
        if field != "basis_valid"
        else and_(
            _valid_sql_unit(rule),
            rule.price_unit == product.price_unit,
            rule.pieces_per_unit == product.pieces_per_unit,
            rule.custom_unit_label.is_not_distinct_from(product.custom_unit_label),
            rule.inventory_unit_version == product.inventory_unit_version,
            rule.currency == "LKR",
            rule.unit_price > 0,
            cast(rule.unit_price, String).not_in(["NaN", "Infinity", "-Infinity"]),
            rule.version > 0,
        )
    )
    return (
        select(column)
        .where(
            rule.product_id == product.id,
            rule.active.is_(True),
            product.active.is_(True),
            target_column == identity,
            rule.min_quantity <= quantity,
        )
        .order_by(rule.min_quantity.desc(), rule.id)
        .limit(1)
        .correlate(product)
        .scalar_subquery()
    )


@dataclass(frozen=True)
class _ContextPriceSql:
    price: Any
    source: Any
    rule_id: Any
    rule_version: Any
    quantity_pricing_available: Any


def _context_price_sql(product: Any, *, context: PricingContext, as_of: datetime, quantity: Any):
    if not isinstance(quantity, (ColumnElement, InstrumentedAttribute)):
        _positive_integer(quantity)
    instant = aware_utc(as_of)
    buyer_price, category_price = (
        _rule_candidate(product, context, quantity, target, "unit_price")
        for target in ("buyer", "category")
    )
    buyer_id, category_id = (
        _rule_candidate(product, context, quantity, target, "id")
        for target in ("buyer", "category")
    )
    buyer_version, category_version = (
        _rule_candidate(product, context, quantity, target, "version")
        for target in ("buyer", "category")
    )
    buyer_valid, category_valid = (
        _rule_candidate(product, context, quantity, target, "basis_valid")
        for target in ("buyer", "category")
    )
    public = effective_price_expression(product, instant)
    price = func.least(
        product.price,
        public,
        func.coalesce(buyer_price, product.price),
        func.coalesce(category_price, product.price),
    )
    valid = and_(
        _valid_sql_unit(product),
        quantity > 0,
        quantity <= 2147483647,
        public >= 0,
        cast(public, String).not_in(["NaN", "Infinity", "-Infinity"]),
        product.price >= 0,
        cast(product.price, String).not_in(["NaN", "Infinity", "-Infinity"]),
        or_(buyer_id.is_(None), buyer_valid.is_(True)),
        or_(category_id.is_(None), category_valid.is_(True)),
    )
    source = case(
        (buyer_price == price, "buyer_rule"),
        (category_price == price, "category_rule"),
        (
            and_(active_scheduled_offer_expression(product, instant), product.offer_price == price),
            "offer",
        ),
        else_="base",
    )
    rule_id = case(
        (source == "buyer_rule", buyer_id), (source == "category_rule", category_id), else_=None
    )
    rule_version = case(
        (source == "buyer_rule", buyer_version),
        (source == "category_rule", category_version),
        else_=None,
    )
    target_scope = []
    if context.buyer_id is not None:
        target_scope.append(CustomerPriceRule.buyer_id == context.buyer_id)
    if context.category_id is not None:
        target_scope.append(CustomerPriceRule.customer_category_id == context.category_id)
    available = (
        exists(
            select(CustomerPriceRule.id).where(
                CustomerPriceRule.product_id == product.id,
                CustomerPriceRule.active.is_(True),
                product.active.is_(True),
                or_(*target_scope),
                _valid_sql_unit(CustomerPriceRule),
                CustomerPriceRule.price_unit == product.price_unit,
                CustomerPriceRule.pieces_per_unit == product.pieces_per_unit,
                CustomerPriceRule.inventory_unit_version == product.inventory_unit_version,
                CustomerPriceRule.custom_unit_label.is_not_distinct_from(product.custom_unit_label),
            )
        ).correlate(product)
        if target_scope
        else false()
    )
    return _ContextPriceSql(
        case((valid, price), else_=None),
        case((valid, source), else_=None),
        case((valid, rule_id), else_=None),
        case((valid, rule_version), else_=None),
        available,
    )


def context_price_expression(
    product: Any, *, context: PricingContext, as_of: datetime, quantity: Any
):
    """Index-correlated lower price for the exact authenticated scope/quantity.

    NULL is deliberate fail-closed evidence of invalid unit/price state, not zero.
    Consumers must surface it as unavailable rather than invent a fallback price.
    """
    return _context_price_sql(product, context=context, as_of=as_of, quantity=quantity).price


async def load_context_rules(
    db: AsyncSession, context: PricingContext, quantities: dict[int, int]
) -> dict[int, ContextBands]:
    """At most two fixed queries/two selected rules per product; no application N+1.

    The caller retains the shared pricing fence from load_pricing_context. A context
    is request-owned and must never be cached/reused across transactions/principals.
    """
    if not quantities:
        return {}
    if len(quantities) > 5000:
        raise ValueError("INPUT_INVALID")
    quantities = aggregate_pricing_quantities(quantities.items())
    from app.modules.catalog.models import Product

    quantity = case(quantities, value=Product.id)
    expressions = _context_price_sql(
        Product, context=context, as_of=datetime.now(timezone.utc), quantity=quantity
    )
    rows = (
        await db.execute(
            select(
                Product.id,
                select(PricingRevision.version)
                .where(PricingRevision.id == 1)
                .scalar_subquery()
                .label("current_revision"),
                _rule_candidate(Product, context, quantity, "buyer", "id").label("buyer_rule"),
                _rule_candidate(Product, context, quantity, "category", "id").label(
                    "category_rule"
                ),
                expressions.quantity_pricing_available.label("quantity_available"),
            )
            .where(Product.id.in_(quantities))
            .order_by(Product.id)
        )
    ).all()
    if any(row.current_revision != context.pricing_revision for row in rows):
        raise HTTPException(409, detail={"code": "CATALOG_PRICE_CONTEXT_CHANGED"})
    if len(rows) != len(quantities):
        raise HTTPException(404, detail={"code": "PRODUCT_NOT_FOUND"})
    identifiers = {
        identity
        for row in rows
        for identity in (row.buyer_rule, row.category_rule)
        if identity is not None
    }
    selected = (
        (
            await db.scalars(select(CustomerPriceRule).where(CustomerPriceRule.id.in_(identifiers)))
        ).all()
        if identifiers
        else []
    )
    snapshots = {
        row.id: RuleSnapshot(
            **{name: getattr(row, name) for name in RuleSnapshot.__dataclass_fields__}
        )
        for row in selected
    }
    return {
        row.id: ContextBands(
            snapshots.get(row.buyer_rule),
            snapshots.get(row.category_rule),
            bool(row.quantity_available),
        )
        for row in rows
    }


async def load_quantity_prices(
    db: AsyncSession,
    context: PricingContext,
    products: Iterable[Any],
    quantities: dict[int, int],
    *,
    as_of: datetime,
) -> dict[int, tuple[ContextPriceSnapshot, bool]]:
    """Resolve a bounded batch at explicit aggregate selling quantities under its fence."""
    records = list(products)
    try:
        if {item.id for item in records} != set(quantities):
            raise ValueError("INPUT_INVALID")
        bands = await load_context_rules(db, context, quantities)
        return {
            item.id: (
                resolve_context_price(
                    item,
                    context=context,
                    as_of=as_of,
                    quantity=quantities[item.id],
                    buyer_band=bands[item.id].buyer,
                    category_band=bands[item.id].category,
                ),
                bands[item.id].quantity_pricing_available,
            )
            for item in records
        }
    except ValueError as error:
        raise HTTPException(409, detail={"code": "CATALOG_PRICE_CONTEXT_CHANGED"}) from error


async def load_catalog_prices(
    db: AsyncSession, context: PricingContext, products: Iterable[Any], *, as_of: datetime
) -> dict[int, tuple[ContextPriceSnapshot, bool]]:
    """Request-owned minimum-selling-quantity cards; no per-product database loop."""
    records = list(products)
    return await load_quantity_prices(
        db, context, records, {item.id: item.minimum_order for item in records}, as_of=as_of
    )
