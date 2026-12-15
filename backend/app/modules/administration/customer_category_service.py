"""Capability-scoped commercial definitions; buyer eligibility stays explicit."""

import hashlib
import json
from datetime import datetime, timezone
from typing import NoReturn

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.customer_category_schemas import (
    BuyerCategoryOut,
    BuyerCategoryPut,
    BuyerCategoryResult,
    CustomerCategoryCreate,
    CustomerCategoryCreated,
    CustomerCategoryOut,
    CustomerCategoryPage,
    CustomerCategoryPatch,
    CustomerCategoryUpdated,
    PricingBuyerOption,
    PricingBuyerPage,
)
from app.modules.buyers.public import User
from app.modules.catalog.public import (
    BuyerPriceCategory,
    CustomerCategory,
    CustomerPriceRule,
    PricingOperation,
    PricingRevision,
    assert_pricing_operation_unused,
    bump_pricing_revision,
    lock_pricing_context,
    lock_pricing_operation,
)
from app.platform.auth.access import require_catalog_manager
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.policy import current_policy, policy_lock, require_permissions
from app.platform.database.search import LIKE_ESCAPE, contains_pattern
from app.platform.observability.audit import record_event


def category_error(code: str, status=409) -> NoReturn:
    raise HTTPException(status, detail={"code": code})


async def authorize_categories(db: AsyncSession, actor: AuthenticatedUser, *, write=False) -> None:
    identity = db.info.get("request_identity", {})
    if write:
        if identity.get("support_session_id") or db.info.get("support_identity"):
            category_error("SUPPORT_REPORTING_ACTION_FORBIDDEN", 403)
        await policy_lock(db)
    await _check_category_actor(db, actor, write=write)


async def _check_category_actor(db: AsyncSession, actor: AuthenticatedUser, *, write=False) -> None:
    # Reusable fresh check after an already-held domain fence, without reacquiring
    # the earlier policy lock. Shared policy ownership is retained by the caller.
    identity = db.info.get("request_identity", {})
    policy = await current_policy(actor, db, refresh=True)
    profile = policy["user"]
    if profile is None or profile.status != "active" or profile.role != actor.role:
        category_error("INSUFFICIENT_PERMISSION", 403)
    if profile.password_change_required:
        category_error("PASSWORD_CHANGE_REQUIRED", 403)
    await require_catalog_manager(profile, identity, db)
    if write and profile.role not in {"admin", "super_admin"}:
        category_error("INSUFFICIENT_PERMISSION", 403)
    if profile.role != "super_admin":
        await require_permissions(
            profile, db, "customer.categories.manage" if write else "buyers.read"
        )


def category_out(row: CustomerCategory) -> CustomerCategoryOut:
    return CustomerCategoryOut(
        id=str(row.id),
        code=row.code,
        name=row.name,
        localized=row.localized,
        active=row.active,
        version=row.version,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


async def list_customer_categories(
    db: AsyncSession,
    actor: AuthenticatedUser,
    *,
    search="",
    include_inactive=False,
    page=1,
    limit=25,
) -> CustomerCategoryPage:
    await authorize_categories(db, actor)
    if len(search) > 120 or "\0" in search or not 1 <= page <= 2147483647 or not 1 <= limit <= 100:
        category_error("INPUT_INVALID", 422)
    predicates = []
    if not include_inactive:
        predicates.append(CustomerCategory.active.is_(True))
    if search.strip():
        pattern = contains_pattern(search.strip())
        predicates.append(
            or_(
                CustomerCategory.code.ilike(pattern, escape=LIKE_ESCAPE),
                CustomerCategory.name.ilike(pattern, escape=LIKE_ESCAPE),
            )
        )
    total = await db.scalar(select(func.count()).select_from(CustomerCategory).where(*predicates))
    rows = (
        await db.scalars(
            select(CustomerCategory)
            .where(*predicates)
            .order_by(CustomerCategory.code, CustomerCategory.id)
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    return CustomerCategoryPage(
        rows=[category_out(row) for row in rows], total_count=total or 0, page=page, limit=limit
    )


async def create_customer_category(
    db: AsyncSession,
    actor: AuthenticatedUser,
    body: CustomerCategoryCreate,
    *,
    request_id: str | None = None,
) -> CustomerCategoryCreated:
    await authorize_categories(db, actor, write=True)
    await lock_pricing_operation(db, body.operation_id)
    digest = hashlib.sha256(
        json.dumps(
            {
                "action": "create_customer_category",
                **body.model_dump(mode="json", exclude={"operation_id"}, exclude_none=True),
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    previous = await db.scalar(
        select(CustomerCategory).where(CustomerCategory.creation_operation_id == body.operation_id)
    )
    if previous is not None:
        if previous.created_by != actor.id or previous.creation_request_hash != digest:
            category_error("OPERATION_CONFLICT")
        return CustomerCategoryCreated(
            id=str(previous.id), operation_id=body.operation_id, replayed=True
        )
    await assert_pricing_operation_unused(db, body.operation_id)
    await lock_pricing_context(db)
    row = CustomerCategory(
        code=body.code,
        name=body.name,
        localized=body.localized.model_dump(exclude_none=True),
        created_by=actor.id,
        creation_operation_id=body.operation_id,
        creation_request_hash=digest,
    )
    db.add(row)
    try:
        await db.flush()
    except IntegrityError as error:
        if getattr(error.orig, "sqlstate", None) == "23505":
            category_error("CATEGORY_CODE_EXISTS")
        raise
    revision = await bump_pricing_revision(db)
    await record_event(
        db,
        event_type="customer_category_created",
        actor_id=actor.id,
        target_type="customer_category",
        target_id=str(row.id),
        new={
            "code": row.code,
            "name": row.name,
            "localized": row.localized,
            "active": True,
            "version": 1,
            "pricing_revision": revision,
        },
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return CustomerCategoryCreated(id=str(row.id), operation_id=body.operation_id)


async def patch_customer_category(
    db: AsyncSession,
    identity: int,
    actor: AuthenticatedUser,
    body: CustomerCategoryPatch,
    *,
    request_id: str | None = None,
) -> CustomerCategoryUpdated:
    await authorize_categories(db, actor, write=True)
    await lock_pricing_context(db)
    row = await db.scalar(
        select(CustomerCategory)
        .where(CustomerCategory.id == identity)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None:
        category_error("RESOURCE_NOT_FOUND", 404)
    if row.version != body.expected_version:
        category_error("VERSION_CONFLICT")
    values = body.model_dump(exclude_unset=True, exclude={"expected_version"}, exclude_none=True)
    changed = {key: value for key, value in values.items() if getattr(row, key) != value}
    if not changed:
        return CustomerCategoryUpdated(id=str(identity), version=row.version, status="noop")
    if row.version >= 2147483647:
        category_error("VERSION_CONFLICT")
    if changed.get("active") is False:
        if (
            await db.scalar(
                select(BuyerPriceCategory.buyer_id)
                .where(BuyerPriceCategory.category_id == identity)
                .limit(1)
            )
            is not None
        ):
            category_error("CATEGORY_IN_USE")
        if (
            await db.scalar(
                select(CustomerPriceRule.id)
                .where(
                    CustomerPriceRule.customer_category_id == identity,
                    CustomerPriceRule.active.is_(True),
                )
                .limit(1)
            )
            is not None
        ):
            category_error("CATEGORY_IN_USE")
    before = {key: getattr(row, key) for key in changed} | {"version": row.version}
    for key, value in changed.items():
        setattr(row, key, value)
    row.version += 1
    row.updated_at = datetime.now(timezone.utc)
    revision = await bump_pricing_revision(db)
    await db.flush()
    await record_event(
        db,
        event_type="customer_category_updated",
        actor_id=actor.id,
        target_type="customer_category",
        target_id=str(identity),
        previous=before,
        new={**changed, "version": row.version, "pricing_revision": revision},
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return CustomerCategoryUpdated(id=str(identity), version=row.version, status="updated")


async def _pricing_version(db: AsyncSession) -> int:
    value = await db.scalar(select(PricingRevision.version).where(PricingRevision.id == 1))
    if value is None:
        category_error("PRICING_CONTEXT_UNAVAILABLE", 503)
    return value


async def get_buyer_price_category(
    db: AsyncSession, identity: int, actor: AuthenticatedUser
) -> BuyerCategoryOut:
    await authorize_categories(db, actor)
    await lock_pricing_context(db, shared=True)
    await _check_category_actor(db, actor)
    row = (
        await db.execute(
            select(User.id, User.status, BuyerPriceCategory, CustomerCategory)
            .outerjoin(BuyerPriceCategory, BuyerPriceCategory.buyer_id == User.id)
            .outerjoin(CustomerCategory, CustomerCategory.id == BuyerPriceCategory.category_id)
            .where(User.id == identity, User.role == "buyer")
        )
    ).one_or_none()
    if row is None:
        category_error("RESOURCE_NOT_FOUND", 404)
    _, status, assignment, category = row
    return BuyerCategoryOut(
        buyer_id=str(identity),
        buyer_status=status,
        eligible=status == "active",
        category_id=str(assignment.category_id)
        if assignment and assignment.category_id is not None
        else None,
        category=category_out(category) if category else None,
        version=assignment.version if assignment else 0,
        changed_by=str(assignment.changed_by) if assignment else None,
        changed_at=assignment.changed_at if assignment else None,
        pricing_revision=await _pricing_version(db),
    )


async def put_buyer_price_category(
    db: AsyncSession,
    identity: int,
    actor: AuthenticatedUser,
    body: BuyerCategoryPut,
    *,
    request_id: str | None = None,
) -> BuyerCategoryResult:
    await authorize_categories(db, actor, write=True)
    await lock_pricing_operation(db, body.operation_id)
    # Recheck session/elevation/capabilities after any UUID wait, retaining the
    # earlier shared policy lock rather than acquiring an earlier lock here.
    await _check_category_actor(db, actor, write=True)
    digest = hashlib.sha256(
        json.dumps(
            {
                "action": "put_buyer_price_category",
                "buyer_id": str(identity),
                **body.model_dump(mode="json", exclude={"operation_id"}),
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    prior = await db.scalar(
        select(PricingOperation).where(PricingOperation.operation_id == body.operation_id)
    )
    if prior is not None:
        if prior.actor_id != actor.id or prior.buyer_id != identity or prior.request_hash != digest:
            category_error("OPERATION_CONFLICT")
        return BuyerCategoryResult.model_validate(prior.result_json).model_copy(
            update={"replayed": True}
        )
    await assert_pricing_operation_unused(db, body.operation_id)
    await lock_pricing_context(db)
    # Authentication may expire or externally authoritative state may change while
    # waiting. A fresh read here does not release/reacquire the policy fence.
    await _check_category_actor(db, actor, write=True)
    buyer = await db.scalar(
        select(User)
        .where(User.id == identity)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if buyer is None:
        category_error("RESOURCE_NOT_FOUND", 404)
    if buyer.role != "buyer" or buyer.status != "active":
        category_error("CATEGORY_BUYER_INELIGIBLE", 422)
    # The buyer + pricing fences serialize this scope. Read intent without an
    # early assignment write lock; category masters precede late mapping updates.
    assignment = await db.scalar(
        select(BuyerPriceCategory)
        .where(BuyerPriceCategory.buyer_id == identity)
        .execution_options(populate_existing=True)
    )
    current_version = assignment.version if assignment else 0
    if current_version != body.expected_version:
        category_error("VERSION_CONFLICT")
    target = int(body.category_id) if body.category_id is not None else None
    if target is not None:
        category = await db.scalar(
            select(CustomerCategory)
            .where(CustomerCategory.id == target)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if category is None or not category.active:
            category_error("CATEGORY_TARGET_INVALID", 422)
    previous = assignment.category_id if assignment else None
    changed = previous != target
    revision = await _pricing_version(db)
    if changed:
        if current_version >= 2147483647:
            category_error("VERSION_CONFLICT")
        now = datetime.now(timezone.utc)
        if assignment is None:
            assignment = BuyerPriceCategory(
                buyer_id=identity,
                category_id=target,
                version=1,
                changed_by=actor.id,
                changed_at=now,
            )
            db.add(assignment)
        else:
            assignment.category_id = target
            assignment.version += 1
            assignment.changed_by = actor.id
            assignment.changed_at = now
        revision = await bump_pricing_revision(db)
        await db.flush()
        await record_event(
            db,
            event_type="buyer_price_category_changed",
            actor_id=actor.id,
            target_type="buyer",
            target_id=str(identity),
            previous={
                "category_id": str(previous) if previous is not None else None,
                "version": current_version,
            },
            new={
                "category_id": body.category_id,
                "version": assignment.version,
                "pricing_revision": revision,
            },
            reason=body.reason,
            request_id=request_id[:64] if request_id else None,
        )
    result = BuyerCategoryResult(
        buyer_id=str(identity),
        category_id=body.category_id,
        version=assignment.version if assignment else 0,
        status="assigned" if changed and target is not None else "cleared" if changed else "noop",
        operation_id=body.operation_id,
        pricing_revision=revision,
        changed_by=str(assignment.changed_by) if assignment else None,
        changed_at=assignment.changed_at if assignment else None,
    )
    db.add(
        PricingOperation(
            operation_id=body.operation_id,
            actor_id=actor.id,
            buyer_id=identity,
            request_hash=digest,
            result_json=result.model_dump(mode="json"),
        )
    )
    await db.flush()
    return result


async def list_pricing_buyers(
    db: AsyncSession, actor: AuthenticatedUser, *, search="", page=1, limit=25
) -> PricingBuyerPage:
    """Explicit minimal projection, never the auth directory or buyer contact DTO."""
    await authorize_categories(db, actor)
    if len(search) > 120 or "\0" in search or not 1 <= page <= 2147483647 or not 1 <= limit <= 100:
        category_error("INPUT_INVALID", 422)
    predicates = [User.role == "buyer"]
    term = search.strip()
    if term:
        name_matches = User.business_name.ilike(contains_pattern(term), escape=LIKE_ESCAPE)
        if term.isascii() and term.isdecimal() and 0 < int(term) <= 9223372036854775807:
            predicates.append(or_(User.id == int(term), name_matches))
        else:
            predicates.append(name_matches)
    total = await db.scalar(select(func.count()).select_from(User).where(*predicates))
    rows = (
        await db.execute(
            select(User.id, User.business_name)
            .where(*predicates)
            .order_by(User.business_name, User.id)
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    return PricingBuyerPage(
        rows=[
            PricingBuyerOption(id=str(identity), business_name=name or f"#{identity}")
            for identity, name in rows
        ],
        total_count=total or 0,
        page=page,
        limit=limit,
    )


async def get_customer_category(
    db: AsyncSession, actor: AuthenticatedUser, category_id: int
) -> CustomerCategoryOut:
    await authorize_categories(db, actor)
    row = await db.get(CustomerCategory, category_id, populate_existing=True)
    if row is None:
        category_error("CATEGORY_NOT_FOUND", 404)
    return category_out(row)
