"""Joined, read-only inventory projections with bounded ancestry and policy scope."""

from datetime import date, datetime, time, timedelta, timezone
from typing import TypedDict

from app.modules.catalog.public import Product
from app.modules.inventory.ledger_models import (
    COMMAND_KINDS,
    InventoryBalance,
    InventoryCommand,
    StockMovement,
)
from app.modules.inventory.location_models import InventoryLocation
from app.modules.inventory.location_service import authorize_locations, location_error
from app.modules.inventory.read_schemas import (
    InventoryBalancePage,
    InventoryBalanceRow,
    MovementPage,
    MovementPerson,
    MovementRow,
)
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.policy import current_policy
from sqlalchemy import BigInteger, String, column, func, literal, or_, select, table
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, load_only

# Minimal relational identity projection, not a reverse dependency on Buyers or
# Orders. Names are current-profile provenance, never invented historic snapshots.
_orders = table("orders", column("id", BigInteger), column("order_number", String))
_people = table("portal_users", column("id", BigInteger), column("contact_name", String))


def _validate_page(page: int, limit: int, *ids: int | None) -> None:
    if not 1 <= page <= 2147483647 or not 1 <= limit <= 100:
        location_error("INPUT_INVALID", 422)
    if any(identity is not None and not 0 < identity <= 9223372036854775807 for identity in ids):
        location_error("INPUT_INVALID", 422)


def _locations(statement, location_column):
    parent = aliased(InventoryLocation)
    grandparent = aliased(InventoryLocation)
    warehouse = aliased(InventoryLocation)
    nodes = (warehouse, grandparent, parent, InventoryLocation)
    statement = statement.outerjoin(InventoryLocation, InventoryLocation.id == location_column)
    statement = statement.outerjoin(parent, parent.id == InventoryLocation.parent_id)
    statement = statement.outerjoin(grandparent, grandparent.id == parent.parent_id)
    statement = statement.outerjoin(warehouse, warehouse.id == grandparent.parent_id)
    return statement, nodes


def _path_columns(nodes):
    return [
        column
        for index, node in enumerate(nodes)
        for column in (node.id.label(f"path_id_{index}"), node.name.label(f"path_name_{index}"))
    ]


class LocationPath(TypedDict):
    location_is_system_unallocated: bool
    location_path: list[str]
    location_path_ids: list[str]


def _path(row) -> LocationPath:
    return LocationPath(
        location_is_system_unallocated=bool(row._mapping["location_is_system_unallocated"]),
        location_path=[
            row._mapping[f"path_name_{i}"]
            for i in range(4)
            if row._mapping[f"path_id_{i}"] is not None
        ],
        location_path_ids=[
            str(row._mapping[f"path_id_{i}"])
            for i in range(4)
            if row._mapping[f"path_id_{i}"] is not None
        ],
    )


async def read_balances(
    db: AsyncSession,
    actor: AuthenticatedUser,
    *,
    product_id: int | None = None,
    location_id: int | None = None,
    include_descendants: bool = False,
    initialized: bool | None = None,
    page: int = 1,
    limit: int = 100,
) -> InventoryBalancePage:
    await authorize_locations(db, actor)
    _validate_page(page, limit, product_id, location_id)
    statement = (
        select(Product, InventoryBalance)
        .select_from(Product)
        .outerjoin(InventoryBalance, InventoryBalance.product_id == Product.id)
        .options(
            load_only(
                Product.id,
                Product.sku,
                Product.name,
                Product.active,
                Product.stock,
                Product.reserved_stock,
                Product.non_sellable_stock,
                Product.inventory_initialized,
                Product.price_unit,
                Product.pieces_per_unit,
                Product.custom_unit_label,
                Product.inventory_unit_version,
            )
        )
    )
    statement, nodes = _locations(statement, InventoryBalance.location_id)
    statement = statement.add_columns(
        *_path_columns(nodes),
        InventoryLocation.is_system_unallocated.label("location_is_system_unallocated"),
    )
    if product_id is not None:
        statement = statement.where(Product.id == product_id)
    if initialized is not None:
        statement = statement.where(Product.inventory_initialized == initialized)
    if location_id is not None:
        statement = statement.where(
            or_(*(node.id == location_id for node in nodes))
            if include_descendants
            else InventoryBalance.location_id == location_id
        )
    total = await db.scalar(select(func.count()).select_from(statement.subquery()))
    rows = (
        await db.execute(
            statement.order_by(Product.id, InventoryBalance.location_id)
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    result = []
    for row in rows:
        product, balance = row[:2]
        on_hand = balance.on_hand if balance else product.stock
        reserved = balance.reserved if balance else product.reserved_stock
        non_sellable = balance.non_sellable if balance else product.non_sellable_stock
        result.append(
            InventoryBalanceRow(
                product_id=str(product.id),
                sku=product.sku,
                product_name=product.name,
                active=product.active,
                location_id=str(balance.location_id) if balance else None,
                **_path(row),
                inventory_initialized=product.inventory_initialized,
                provenance="location_balance"
                if balance
                else "initialized_empty"
                if product.inventory_initialized
                else "legacy_counters",
                on_hand=on_hand,
                reserved=reserved,
                non_sellable=non_sellable,
                picked=balance.picked if balance else 0 if product.inventory_initialized else None,
                available=on_hand - reserved - non_sellable,
                balance_version=balance.version if balance else None,
                price_unit=product.price_unit,
                pieces_per_unit=product.pieces_per_unit,
                custom_unit_label=product.custom_unit_label,
                inventory_unit_version=product.inventory_unit_version,
            )
        )
    return InventoryBalancePage(rows=result, total_count=total or 0, page=page, limit=limit)


def _date_interval(date_from: date | None, date_to: date | None):
    if (date_from is None) != (date_to is None):
        location_error("INPUT_INVALID", 422)
    if date_from is None or date_to is None:
        return None
    if date_to < date_from or (date_to - date_from).days >= 366 or date_to == date.max:
        location_error("INPUT_INVALID", 422)
    return datetime.combine(date_from, time.min, timezone.utc), datetime.combine(
        date_to + timedelta(days=1), time.min, timezone.utc
    )


async def read_movements(
    db: AsyncSession,
    actor: AuthenticatedUser,
    *,
    product_id: int | None = None,
    location_id: int | None = None,
    order_id: int | None = None,
    command_id: int | None = None,
    kind: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    page: int = 1,
    limit: int = 100,
) -> MovementPage:
    await authorize_locations(db, actor)
    policy = await current_policy(actor, db)
    show_orders = actor.role == "super_admin" or "orders.read" in policy["result"].permissions
    if order_id is not None and not show_orders:
        location_error("INSUFFICIENT_PERMISSION", 403)
    _validate_page(page, limit, product_id, location_id, order_id, command_id)
    if kind is not None and kind not in COMMAND_KINDS:
        location_error("INPUT_INVALID", 422)
    interval = _date_interval(date_from, date_to)
    actor_person = _people.alias("movement_actor")
    operator_person = _people.alias("movement_operator")
    statement = (
        select(
            StockMovement,
            InventoryCommand,
            Product.sku,
            Product.name,
            actor_person.c.contact_name.label("actor_name"),
            operator_person.c.contact_name.label("operator_name"),
        )
        .select_from(StockMovement)
        .join(InventoryCommand, InventoryCommand.id == StockMovement.command_id)
        .join(Product, Product.id == StockMovement.product_id)
    )
    statement = statement.outerjoin(
        actor_person, actor_person.c.id == InventoryCommand.actor_id
    ).outerjoin(operator_person, operator_person.c.id == InventoryCommand.operator_id)
    statement, nodes = _locations(statement, StockMovement.location_id)
    statement = statement.add_columns(
        *_path_columns(nodes),
        InventoryLocation.is_system_unallocated.label("location_is_system_unallocated"),
    ).where(InventoryCommand.completed.is_(True))
    if show_orders:
        statement = statement.outerjoin(
            _orders, _orders.c.id == StockMovement.order_id
        ).add_columns(_orders.c.order_number.label("order_number"))
    else:
        statement = statement.add_columns(literal(None).label("order_number"))
    for field, value in (
        (StockMovement.product_id, product_id),
        (StockMovement.location_id, location_id),
        (StockMovement.order_id, order_id),
        (StockMovement.command_id, command_id),
        (InventoryCommand.kind, kind),
    ):
        if value is not None:
            statement = statement.where(field == value)
    if interval:
        statement = statement.where(
            StockMovement.created_at >= interval[0], StockMovement.created_at < interval[1]
        )
    total = await db.scalar(select(func.count()).select_from(statement.subquery()))
    rows = (
        await db.execute(
            statement.order_by(StockMovement.created_at.desc(), StockMovement.id.desc())
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    result = []
    for row in rows:
        movement, command = row[:2]
        redact = not show_orders and (
            movement.order_id is not None or command.source_type == "order_effect"
        )
        result.append(
            MovementRow(
                id=str(movement.id),
                product_id=str(movement.product_id),
                sku=row.sku,
                product_name=row.name,
                location_id=str(movement.location_id),
                **_path(row),
                command_id=str(command.id),
                kind=command.kind,
                source_type=command.source_type,
                source_id=str(command.source_id)
                if command.source_id is not None and not redact
                else None,
                source_version=command.source_version if not redact else None,
                reason_code=command.reason_code,
                reason=command.reason if not redact else None,
                reference=command.reference if not redact else None,
                actor=MovementPerson(id=str(command.actor_id), name=row.actor_name)
                if command.actor_id is not None
                else None,
                operator=MovementPerson(id=str(command.operator_id), name=row.operator_name)
                if command.operator_id is not None
                else None,
                order_id=str(movement.order_id)
                if movement.order_id is not None and show_orders
                else None,
                order_number=row.order_number,
                order_item_id_snapshot=str(movement.order_item_id_snapshot)
                if movement.order_item_id_snapshot is not None and show_orders
                else None,
                **{
                    key: getattr(movement, key)
                    for key in (
                        "delta_on_hand",
                        "delta_reserved",
                        "delta_non_sellable",
                        "delta_picked",
                        "after_on_hand",
                        "after_reserved",
                        "after_non_sellable",
                        "after_picked",
                        "price_unit",
                        "pieces_per_unit",
                        "custom_unit_label",
                        "inventory_unit_version",
                        "created_at",
                    )
                },
            )
        )
    return MovementPage(
        rows=result,
        total_count=total or 0,
        page=page,
        limit=limit,
        order_references_visible=show_orders,
    )
