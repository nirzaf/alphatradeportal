"""Versioned, policy-scoped location master commands. Stock remains inactive."""

import hashlib
import json
from typing import NoReturn

from app.modules.inventory.ledger_models import InventoryBalance, ReservationAllocation
from app.modules.inventory.location_models import InventoryLocation
from app.modules.inventory.location_schemas import (
    LocationCreate,
    LocationCreated,
    LocationOut,
    LocationPage,
    LocationPatch,
    LocationUpdated,
)
from app.modules.inventory.workflow_models import InventoryCount
from app.platform.auth.access import require_catalog_manager
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.policy import current_policy, policy_lock, require_permissions
from app.platform.database.search import LIKE_ESCAPE, contains_pattern
from app.platform.observability.audit import record_event
from fastapi import HTTPException
from sqlalchemy import func, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased


def location_error(code: str, status: int = 409) -> NoReturn:
    raise HTTPException(status, detail={"code": code})


async def authorize_locations(db: AsyncSession, actor: AuthenticatedUser, *, write=False) -> None:
    identity = db.info.get("request_identity", {})
    if write:
        if identity.get("support_session_id") or db.info.get("support_identity"):
            location_error("SUPPORT_REPORTING_ACTION_FORBIDDEN", 403)
        await policy_lock(db)
    policy = await current_policy(actor, db, refresh=True)
    profile = policy["user"]
    if profile is None or profile.role != actor.role or profile.status != "active":
        location_error("INSUFFICIENT_PERMISSION", 403)
    # Explicit existing staff gate permits deliberately granted Catalog Staff,
    # while preserving live OTP/session and Super Admin elevation checks.
    await require_catalog_manager(profile, identity, db)
    if profile.role != "super_admin":
        await require_permissions(
            profile, db, "inventory.locations.manage" if write else "inventory.read"
        )


def location_query():
    parent = aliased(InventoryLocation)
    grandparent = aliased(InventoryLocation)
    warehouse = aliased(InventoryLocation)
    return (
        select(
            InventoryLocation,
            parent.id.label("parent_id"),
            parent.name.label("parent_name"),
            grandparent.id.label("grandparent_id"),
            grandparent.name.label("grandparent_name"),
            warehouse.id.label("warehouse_id"),
            warehouse.name.label("warehouse_name"),
        )
        .outerjoin(parent, parent.id == InventoryLocation.parent_id)
        .outerjoin(grandparent, grandparent.id == parent.parent_id)
        .outerjoin(warehouse, warehouse.id == grandparent.parent_id)
    )


def location_out(row) -> LocationOut:
    node = row[0]
    return LocationOut(
        id=str(node.id),
        parent_id=str(node.parent_id) if node.parent_id else None,
        kind=node.kind,
        code=node.code,
        name=node.name,
        localized=node.localized,
        active=node.active,
        version=node.version,
        is_system_unallocated=node.is_system_unallocated,
        path=[
            name
            for name in (row.warehouse_name, row.grandparent_name, row.parent_name, node.name)
            if name is not None
        ],
        path_ids=[
            str(identity)
            for identity in (row.warehouse_id, row.grandparent_id, row.parent_id, node.id)
            if identity is not None
        ],
        created_at=node.created_at,
        updated_at=node.updated_at,
    )


async def lock_location_chain(db: AsyncSession, node_id: int) -> InventoryLocation:
    # Immutable ancestry can be discovered before locking; every writer then takes
    # warehouse -> parent -> target in fixed order, never product/balance first.
    row = (await db.execute(location_query().where(InventoryLocation.id == node_id))).one_or_none()
    if row is None:
        location_error("RESOURCE_NOT_FOUND", 404)
    ids = [
        value
        for value in (row.warehouse_id, row.grandparent_id, row.parent_id, row[0].id)
        if value is not None
    ]
    # Locking intermediate ancestors too is bounded to four and prevents an
    # archive/reactivation race at any level; there is no arbitrary recursive tree.
    nodes = []
    for identity in ids:
        node = await db.scalar(
            select(InventoryLocation)
            .where(InventoryLocation.id == identity)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if node is None:
            location_error("RESOURCE_NOT_FOUND", 404)
        nodes.append(node)
    if any(not node.active for node in nodes[:-1]):
        location_error("LOCATION_PARENT_INACTIVE")
    return nodes[-1]


async def list_locations(
    db: AsyncSession,
    actor: AuthenticatedUser,
    *,
    parent_id: int | None = None,
    search: str = "",
    include_inactive: bool = False,
    page: int = 1,
    limit: int = 100,
) -> LocationPage:
    await authorize_locations(db, actor)
    if (
        page < 1
        or page > 2147483647
        or not 1 <= limit <= 100
        or len(search) > 120
        or "\x00" in search
    ):
        location_error("INPUT_INVALID", 422)
    if parent_id is not None and not 0 < parent_id <= 9223372036854775807:
        location_error("INPUT_INVALID", 422)
    search = search.strip()
    parent = None
    if parent_id is not None:
        selected = (
            await db.execute(location_query().where(InventoryLocation.id == parent_id))
        ).one_or_none()
        if selected is None:
            location_error("RESOURCE_NOT_FOUND", 404)
        parent = location_out(selected)
    # No parent selects roots; a selected parent selects its immediate children.
    filters = [InventoryLocation.parent_id == parent_id]
    if not include_inactive:
        filters.append(InventoryLocation.active.is_(True))
    if search:
        pattern = contains_pattern(search)
        filters.append(
            or_(
                InventoryLocation.code.ilike(pattern, escape=LIKE_ESCAPE),
                InventoryLocation.name.ilike(pattern, escape=LIKE_ESCAPE),
            )
        )
    total = await db.scalar(select(func.count()).select_from(InventoryLocation).where(*filters))
    rows = (
        await db.execute(
            location_query()
            .where(*filters)
            .order_by(func.lower(InventoryLocation.code), InventoryLocation.id)
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    return LocationPage(
        rows=[location_out(row) for row in rows],
        parent=parent,
        total_count=total or 0,
        page=page,
        limit=limit,
    )


async def create_location(
    db: AsyncSession,
    actor: AuthenticatedUser,
    body: LocationCreate,
    *,
    request_id: str | None = None,
) -> LocationCreated:
    await authorize_locations(db, actor, write=True)
    key = int.from_bytes(
        hashlib.sha256(f"inventory-location:{body.operation_id}".encode()).digest()[:8],
        "big",
        signed=True,
    )
    await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})
    request_hash = hashlib.sha256(
        json.dumps(
            {
                "action": "create_location",
                **body.model_dump(mode="json", exclude={"operation_id"}, exclude_none=True),
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    prior = await db.scalar(
        select(InventoryLocation).where(
            InventoryLocation.creation_operation_id == body.operation_id
        )
    )
    if prior is not None:
        if prior.created_by != actor.id or prior.creation_request_hash != request_hash:
            location_error("OPERATION_CONFLICT")
        # Immutable command receipt, not a mutable current-profile response.
        return LocationCreated(id=str(prior.id), operation_id=body.operation_id, replayed=True)
    parent = None
    if body.parent_id is not None:
        try:
            parent = await lock_location_chain(db, int(body.parent_id))
        except HTTPException as exc:
            if exc.status_code == 404:
                location_error("LOCATION_PARENT_INVALID")
            raise
        required_parent = {"zone": "warehouse", "floor": "zone", "bin": "floor"}.get(body.kind)
        if parent.kind != required_parent:
            location_error("LOCATION_PARENT_INVALID")
        if parent.is_system_unallocated:
            location_error("LOCATION_SYSTEM_PROTECTED")
        if not parent.active:
            location_error("LOCATION_PARENT_INACTIVE")
    node = InventoryLocation(
        kind=body.kind,
        parent_id=parent.id if parent else None,
        code=body.code,
        name=body.name,
        localized=body.localized.model_dump(exclude_none=True),
        created_by=actor.id,
        creation_operation_id=body.operation_id,
        creation_request_hash=request_hash,
    )
    db.add(node)
    try:
        await db.flush()
    except IntegrityError as exc:
        if getattr(exc.orig, "sqlstate", None) == "23505":
            location_error("LOCATION_CODE_EXISTS")
        raise
    await record_event(
        db,
        event_type="inventory_location_created",
        actor_id=actor.id,
        target_type="inventory_location",
        target_id=node.id,
        new={
            "id": str(node.id),
            "kind": node.kind,
            "parent_id": body.parent_id,
            "code": node.code,
            "version": 1,
        },
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return LocationCreated(id=str(node.id), operation_id=body.operation_id, replayed=False)


async def patch_location(
    db: AsyncSession,
    actor: AuthenticatedUser,
    location_id: int,
    body: LocationPatch,
    *,
    request_id: str | None = None,
) -> LocationUpdated:
    await authorize_locations(db, actor, write=True)
    node = await lock_location_chain(db, location_id)
    if node.is_system_unallocated:
        location_error("LOCATION_SYSTEM_PROTECTED")
    if node.version != body.expected_version or node.version >= 2147483647:
        location_error("VERSION_CONFLICT")
    values = body.model_dump(exclude_unset=True, exclude={"expected_version"}, exclude_none=True)
    if values.get("active") is False:
        if (
            await db.scalar(
                select(InventoryLocation.id).where(InventoryLocation.parent_id == node.id).limit(1)
            )
            is not None
        ):
            location_error("LOCATION_IN_USE")
        balance = InventoryBalance
        if (
            await db.scalar(
                select(balance.product_id)
                .where(
                    balance.location_id == node.id,
                    or_(
                        balance.on_hand != 0,
                        balance.reserved != 0,
                        balance.non_sellable != 0,
                        balance.picked != 0,
                    ),
                )
                .limit(1)
            )
            is not None
            or await db.scalar(
                select(ReservationAllocation.order_item_id)
                .where(
                    ReservationAllocation.location_id == node.id,
                )
                .limit(1)
            )
            is not None
            or await db.scalar(
                select(InventoryCount.id)
                .where(
                    InventoryCount.location_id == node.id,
                    InventoryCount.status.in_(["open", "submitted"]),
                )
                .limit(1)
            )
            is not None
        ):
            location_error("LOCATION_IN_USE")
        # Fixed cross-module read contract: inventory must not import order
        # models. Do not lock return headers here: receipt/inspection locks the
        # order/header before this location chain. The location lock serializes
        # new receipts; a concurrent close may cause a harmless retryable refusal.
        if await db.scalar(text("SELECT to_regclass('public.return_receipt_lines') IS NOT NULL")):
            if await db.scalar(
                text(
                    "SELECT EXISTS(SELECT 1 FROM return_receipt_lines rl "
                    "JOIN return_receipts rr ON rr.id=rl.receipt_id "
                    "JOIN physical_returns r ON r.id=rr.return_id "
                    "WHERE rl.location_id=:location AND r.status NOT IN ('closed','cancelled'))"
                ),
                {"location": node.id},
            ):
                location_error("LOCATION_IN_USE")
    previous = {key: getattr(node, key) for key in values} | {"version": node.version}
    for key, value in values.items():
        setattr(node, key, value)
    node.version += 1
    await db.flush()
    await record_event(
        db,
        event_type="inventory_location_updated",
        actor_id=actor.id,
        target_type="inventory_location",
        target_id=node.id,
        previous=previous,
        new={**values, "version": node.version},
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return LocationUpdated(id=str(node.id), version=node.version)
