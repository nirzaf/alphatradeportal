"""Private contextual rule orchestration. Catalog owns facts, bands and pricing fences."""

import hashlib
import json
from datetime import datetime, timezone
from typing import NoReturn

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import User
from app.modules.catalog.public import (
    CustomerCategory,
    CustomerPriceRule,
    PriceRuleCreate,
    PriceRuleCreated,
    PriceRuleOut,
    PriceRulePage,
    PriceRulePatch,
    PriceRuleUpdated,
    Product,
    assert_pricing_operation_unused,
    bump_pricing_revision,
    lock_pricing_context,
    lock_pricing_operation,
    validate_price_bands,
)
from app.platform.auth.access import require_catalog_manager
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.policy import current_policy, policy_lock, require_permissions
from app.platform.observability.audit import record_event


def price_error(code: str, status=409) -> NoReturn:
    raise HTTPException(status, detail={"code": code})


async def check_price_actor(db: AsyncSession, actor: AuthenticatedUser, *, write=False) -> None:
    if write and (
        db.info.get("request_identity", {}).get("support_session_id")
        or db.info.get("support_identity")
    ):
        price_error("SUPPORT_REPORTING_ACTION_FORBIDDEN", 403)
    profile = (await current_policy(actor, db, refresh=True))["user"]
    if (
        profile is None
        or profile.status != "active"
        or profile.role != actor.role
        or profile.role not in {"admin", "super_admin"}
    ):
        price_error("INSUFFICIENT_PERMISSION", 403)
    if profile.password_change_required:
        price_error("PASSWORD_CHANGE_REQUIRED", 403)
    await require_catalog_manager(profile, db.info.get("request_identity", {}), db)
    if profile.role != "super_admin":
        await require_permissions(
            profile, db, "pricing.rules.manage", "catalog.prices.write", "buyers.read"
        )


def rule_out(row: CustomerPriceRule) -> PriceRuleOut:
    return PriceRuleOut(
        id=str(row.id),
        product_id=str(row.product_id),
        buyer_id=str(row.buyer_id) if row.buyer_id is not None else None,
        customer_category_id=str(row.customer_category_id)
        if row.customer_category_id is not None
        else None,
        min_quantity=row.min_quantity,
        unit_price=row.unit_price,
        currency="LKR",
        price_unit=row.price_unit,
        pieces_per_unit=row.pieces_per_unit,
        custom_unit_label=row.custom_unit_label,
        inventory_unit_version=row.inventory_unit_version,
        active=row.active,
        version=row.version,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


async def list_price_rules(
    db: AsyncSession,
    actor: AuthenticatedUser,
    *,
    product_id=None,
    buyer_id=None,
    category_id=None,
    active=None,
    page=1,
    limit=25,
) -> PriceRulePage:
    await check_price_actor(db, actor)
    if buyer_id is not None and category_id is not None:
        price_error("INPUT_INVALID", 422)
    if not 1 <= page <= 2147483647 or not 1 <= limit <= 100:
        price_error("INPUT_INVALID", 422)
    await lock_pricing_context(db, shared=True)
    await check_price_actor(db, actor)
    filters = []
    for column, value in [
        (CustomerPriceRule.product_id, product_id),
        (CustomerPriceRule.buyer_id, buyer_id),
        (CustomerPriceRule.customer_category_id, category_id),
        (CustomerPriceRule.active, active),
    ]:
        if value is not None:
            filters.append(column == value)
    total = await db.scalar(select(func.count()).select_from(CustomerPriceRule).where(*filters))
    rows = (
        await db.scalars(
            select(CustomerPriceRule)
            .where(*filters)
            .order_by(CustomerPriceRule.product_id, CustomerPriceRule.id)
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    return PriceRulePage(
        rows=[rule_out(row) for row in rows], total_count=total or 0, page=page, limit=limit
    )


async def lock_rule_scope(
    db: AsyncSession, *, product_id: int, buyer_id: int | None, category_id: int | None
):
    # Caller holds exclusive pricing fence. Buyer/category precede product/rules.
    if buyer_id is not None:
        target = await db.scalar(
            select(User)
            .where(User.id == buyer_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if target is None or target.role != "buyer" or target.status != "active":
            price_error("PRICE_RULE_TARGET_INVALID", 422)
    else:
        target = await db.scalar(
            select(CustomerCategory)
            .where(CustomerCategory.id == category_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if target is None or not target.active:
            price_error("PRICE_RULE_TARGET_INVALID", 422)
    product = await db.scalar(
        select(Product)
        .where(Product.id == product_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if product is None or not product.active:
        price_error("PRICE_RULE_TARGET_INVALID", 422)
    filters = (
        [CustomerPriceRule.product_id == product_id, CustomerPriceRule.buyer_id == buyer_id]
        if buyer_id is not None
        else [
            CustomerPriceRule.product_id == product_id,
            CustomerPriceRule.customer_category_id == category_id,
        ]
    )
    rules = (
        await db.scalars(
            select(CustomerPriceRule)
            .where(*filters)
            .order_by(CustomerPriceRule.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).all()
    if any(row.active and basis(row) != basis(product) for row in rules):
        price_error("PRICE_UNIT_MISMATCH", 422)
    return product, rules


def basis(product: object):
    return {
        key: getattr(product, key)
        for key in ("price_unit", "pieces_per_unit", "custom_unit_label", "inventory_unit_version")
    }


async def create_price_rule(
    db: AsyncSession, actor: AuthenticatedUser, body: PriceRuleCreate, *, request_id=None
) -> PriceRuleCreated:
    await policy_lock(db)
    await check_price_actor(db, actor, write=True)
    await lock_pricing_operation(db, body.operation_id)
    await check_price_actor(db, actor, write=True)
    digest = hashlib.sha256(
        json.dumps(
            {
                "action": "create_price_rule",
                **body.model_dump(mode="json", exclude={"operation_id"}),
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    previous = await db.scalar(
        select(CustomerPriceRule).where(
            CustomerPriceRule.creation_operation_id == body.operation_id
        )
    )
    if previous is not None:
        if previous.created_by != actor.id or previous.creation_request_hash != digest:
            price_error("OPERATION_CONFLICT")
        return PriceRuleCreated(id=str(previous.id), operation_id=body.operation_id, replayed=True)
    await assert_pricing_operation_unused(db, body.operation_id)
    await lock_pricing_context(db)
    await check_price_actor(db, actor, write=True)
    product, rules = await lock_rule_scope(
        db,
        product_id=int(body.product_id),
        buyer_id=int(body.buyer_id) if body.buyer_id else None,
        category_id=int(body.customer_category_id) if body.customer_category_id else None,
    )
    if any(row.min_quantity == body.min_quantity for row in rules):
        price_error("PRICE_RULE_BAND_EXISTS")
    validate_price_bands(
        [(row.min_quantity, row.unit_price) for row in rules if row.active]
        + [(body.min_quantity, body.unit_price)]
    )
    row = CustomerPriceRule(
        product_id=product.id,
        buyer_id=int(body.buyer_id) if body.buyer_id else None,
        customer_category_id=int(body.customer_category_id) if body.customer_category_id else None,
        min_quantity=body.min_quantity,
        unit_price=body.unit_price,
        currency=body.currency,
        **basis(product),
        created_by=actor.id,
        updated_by=actor.id,
        creation_operation_id=body.operation_id,
        creation_request_hash=digest,
    )
    db.add(row)
    try:
        await db.flush()
    except IntegrityError as error:
        if getattr(error.orig, "sqlstate", None) == "23505":
            price_error("PRICE_RULE_BAND_EXISTS")
        raise
    revision = await bump_pricing_revision(db)
    await record_event(
        db,
        event_type="customer_price_rule_created",
        actor_id=actor.id,
        target_type="customer_price_rule",
        target_id=row.id,
        new={
            "product_id": str(row.product_id),
            "buyer_id": body.buyer_id,
            "customer_category_id": body.customer_category_id,
            "min_quantity": row.min_quantity,
            "unit_price": f"{row.unit_price:.2f}",
            "version": 1,
            "pricing_revision": revision,
        },
        reason=body.reason,
        request_id=request_id,
    )
    await db.flush()
    return PriceRuleCreated(id=str(row.id), operation_id=body.operation_id)


async def patch_price_rule(
    db: AsyncSession,
    identity: int,
    actor: AuthenticatedUser,
    body: PriceRulePatch,
    *,
    request_id=None,
) -> PriceRuleUpdated:
    await policy_lock(db)
    await check_price_actor(db, actor, write=True)
    await lock_pricing_context(db)
    await check_price_actor(db, actor, write=True)
    # Immutable selector read is deliberately non-locking: target/product locks
    # precede rule rows. No mutable version/price is trusted from this projection.
    scope = (
        await db.execute(
            select(
                CustomerPriceRule.product_id,
                CustomerPriceRule.buyer_id,
                CustomerPriceRule.customer_category_id,
            ).where(CustomerPriceRule.id == identity)
        )
    ).one_or_none()
    if scope is None:
        price_error("RESOURCE_NOT_FOUND", 404)
    product, rules = await lock_rule_scope(
        db,
        product_id=scope.product_id,
        buyer_id=scope.buyer_id,
        category_id=scope.customer_category_id,
    )
    row = next(item for item in rules if item.id == identity)
    if row.version != body.expected_version:
        price_error("VERSION_CONFLICT")
    if basis(row) != basis(product):
        price_error("PRICE_UNIT_MISMATCH", 422)
    values = {
        key: getattr(body, key) for key in body.model_fields_set - {"expected_version", "reason"}
    }
    changed = {key: value for key, value in values.items() if getattr(row, key) != value}
    if not changed:
        return PriceRuleUpdated(id=str(row.id), version=row.version, status="noop")
    if row.version >= 2147483647:
        price_error("VERSION_CONFLICT")
    bands = []
    for item in rules:
        active = changed.get("active", item.active) if item.id == row.id else item.active
        price = changed.get("unit_price", item.unit_price) if item.id == row.id else item.unit_price
        if active:
            bands.append((item.min_quantity, price))
    validate_price_bands(bands)
    before = {"unit_price": f"{row.unit_price:.2f}", "active": row.active, "version": row.version}
    for key, value in changed.items():
        setattr(row, key, value)
    row.version += 1
    row.updated_by = actor.id
    row.updated_at = datetime.now(timezone.utc)
    revision = await bump_pricing_revision(db)
    await record_event(
        db,
        event_type="customer_price_rule_updated",
        actor_id=actor.id,
        target_type="customer_price_rule",
        target_id=row.id,
        previous=before,
        new={
            "unit_price": f"{row.unit_price:.2f}",
            "active": row.active,
            "version": row.version,
            "pricing_revision": revision,
        },
        reason=body.reason,
        request_id=request_id,
    )
    await db.flush()
    return PriceRuleUpdated(id=str(row.id), version=row.version, status="updated")
