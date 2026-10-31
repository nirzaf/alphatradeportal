"""Notification contents follow current domain permissions, not inbox visibility."""

from sqlalchemy import (
    BigInteger,
    and_,
    case,
    cast,
    column,
    false,
    func,
    or_,
    select,
    table,
    true,
)
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from app.modules.notifications.models import Notification
from app.platform.auth.policy import current_policy

ENTITY_PERMISSIONS = {
    "order": "orders.read",
    "claim": "orders.read",
    "buyer": "buyers.read",
    "product": "catalog.read",
    "product_image": "media.read",
    "media_asset": "media.read",
    "inventory_product": "inventory.read",
}

# Keep this narrow projection here instead of importing the task service/model;
# notifications remains independent of the tasks feature in the module DAG.
_INTERNAL_TASKS = table(
    "internal_tasks",
    column("id", BigInteger),
    column("assignee_id", BigInteger),
)
_MAX_BIGINT_TEXT = "9223372036854775807"


def _task_notification_predicate(user_id: int, *, can_manage: bool):
    raw_id = Notification.entity_id
    canonical_bigint = and_(
        raw_id.op("~")(r"^[1-9][0-9]*$"),
        func.length(raw_id) <= 19,
        or_(func.length(raw_id) < 19, raw_id <= _MAX_BIGINT_TEXT),
    )
    task_id = case((canonical_bigint, cast(raw_id, BigInteger)), else_=None)
    assignee_scope = true() if can_manage else _INTERNAL_TASKS.c.assignee_id == user_id
    task_exists = (
        select(1)
        .select_from(_INTERNAL_TASKS)
        .where(_INTERNAL_TASKS.c.id == task_id, assignee_scope)
        .exists()
    )
    return and_(Notification.entity_type == "task", task_exists)


def _support_identity_present(db: AsyncSession) -> bool:
    identity = db.info.get("request_identity", {})
    return bool(identity.get("support_session_id") or db.info.get("support_identity"))


def _non_staff_notification_predicate():
    # Preserve legacy notifications with no entity type while excluding staff-
    # scoped workflow rows. ``IS NOT <value>`` is not valid PostgreSQL syntax.
    return or_(
        Notification.entity_type.is_(None),
        Notification.entity_type.not_in(("task", "inventory_product")),
    )


async def notification_predicate(db: AsyncSession, user):
    if user.role == "buyer":
        # Staff workflow rows must never expose their contents to Buyers.
        return _non_staff_notification_predicate()
    if user.role == "super_admin":
        return _non_staff_notification_predicate()
    if user.role not in {"admin", "catalog_staff"}:
        return false()
    policy = await current_policy(user, db)
    if not policy["result"].valid:
        return false()
    permissions = policy["result"].permissions
    allowed = [
        entity
        for entity, key in ENTITY_PERMISSIONS.items()
        if key in permissions
        and not (_support_identity_present(db) and entity == "inventory_product")
    ]
    predicates: list[ColumnElement[bool]] = (
        [Notification.entity_type.in_(allowed)] if allowed else [false()]
    )
    if "tasks.read" in permissions and not _support_identity_present(db):
        predicates.append(
            _task_notification_predicate(
                user.id,
                can_manage="tasks.manage" in permissions,
            )
        )
    return or_(*predicates)
