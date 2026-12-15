"""Permission-scoped delegation with retained operation and assignment evidence."""

import hashlib
import json
from datetime import datetime, timezone
from typing import NoReturn, cast
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import User
from app.modules.catalog.public import Product
from app.modules.inventory.public import InventoryLocation
from app.modules.orders.public import Order, OrderItem
from app.modules.tasks.models import InternalTask, TaskComment, TaskHistory, TaskOperation
from app.modules.tasks.schemas import (
    RestrictedTaskContext,
    TaskAssigneePage,
    TaskCommentCreate,
    TaskCommentOut,
    TaskCommentPage,
    TaskContextOut,
    TaskContextPut,
    TaskContextUpdated,
    TaskCreate,
    TaskCreated,
    TaskHistoryItem,
    TaskHistoryPage,
    TaskOut,
    TaskPage,
    TaskPatch,
    TaskPerson,
    TaskPriority,
    TaskStatus,
    TaskTransition,
    TaskTransitioned,
    TaskUpdated,
    VisibleTaskContext,
)
from app.modules.tasks.state_machine import TASK_TRANSITIONS, validate_task_transition
from app.platform.auth.access import require_catalog_manager
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.policy import current_policy, policy_lock
from app.platform.observability.audit import record_event


def task_error(code: str, status: int = 409) -> NoReturn:
    raise HTTPException(status, detail={"code": code})


async def _authorize(
    db: AsyncSession, actor: AuthenticatedUser, *, permission: str, write: bool = False
) -> bool:
    identity = db.info.get("request_identity", {})
    if write and (identity.get("support_session_id") or db.info.get("support_identity")):
        task_error("SUPPORT_REPORTING_ACTION_FORBIDDEN", 403)
    policy = await current_policy(actor, db, refresh=True)
    profile = policy["user"]
    if profile is None or profile.status != "active" or profile.role != actor.role:
        task_error("INSUFFICIENT_PERMISSION", 403)
    if profile.password_change_required:
        task_error("PASSWORD_CHANGE_REQUIRED", 403)
    await require_catalog_manager(profile, identity, db)
    if profile.role == "super_admin":
        return True
    result = policy["result"]
    if not result.valid or permission not in result.permissions:
        task_error("INSUFFICIENT_PERMISSION", 403)
    return "tasks.manage" in result.permissions


async def _lock_operation(db: AsyncSession, operation_id: UUID) -> None:
    key = int.from_bytes(
        hashlib.sha256(f"internal-task:{operation_id}".encode()).digest()[:8],
        "big",
        signed=True,
    )
    await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})


async def _lock_profiles(db: AsyncSession, *ids: int) -> dict[int, User]:
    users = (
        await db.scalars(
            select(User)
            .where(User.id.in_(sorted(set(ids))))
            .order_by(User.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).all()
    return {user.id: user for user in users}


async def _require_eligible(db: AsyncSession, profile: User | None) -> None:
    if (
        profile is None
        or profile.status != "active"
        or profile.role not in {"admin", "catalog_staff"}
        or not profile.auth_user_id
    ):
        task_error("TASK_ASSIGNEE_INELIGIBLE", 422)
    eligible = await db.scalar(
        text(
            "SELECT EXISTS (SELECT 1 FROM auth_users WHERE id=:subject) "
            "AND coalesce(access_effective_permissions(:user_id) "
            "@> ARRAY['tasks.read','tasks.update']::text[],false)"
        ),
        {"subject": profile.auth_user_id, "user_id": profile.id},
    )
    if not eligible:
        task_error("TASK_ASSIGNEE_INELIGIBLE", 422)


def _context_permissions(values: dict[str, int | None]) -> set[str]:
    return {
        permission
        for field, permission in (
            ("order_id", "orders.read"),
            ("product_id", "catalog.read"),
            ("location_id", "inventory.read"),
        )
        if values[field] is not None
    }


async def _profile_has_permissions(db: AsyncSession, profile: User, permissions: set[str]) -> bool:
    if not permissions:
        return True
    if profile.status != "active":
        return False
    if profile.role == "super_admin":
        return True
    return bool(
        await db.scalar(
            text(
                "SELECT coalesce(access_effective_permissions(:user_id) @> CAST(:required AS text[]),false)"
            ),
            {"user_id": profile.id, "required": sorted(permissions)},
        )
    )


async def _can_transition(db: AsyncSession, actor: AuthenticatedUser, manager: bool) -> bool:
    identity = db.info.get("request_identity", {})
    if identity.get("support_session_id") or db.info.get("support_identity"):
        return False
    if manager:
        return True
    policy = await current_policy(actor, db)
    return policy["result"].valid and "tasks.update" in policy["result"].permissions


def _task_out(
    row: InternalTask,
    assignee_name: str,
    assignee_status: str,
    *,
    actor_id: int,
    manager: bool,
    can_transition: bool,
    context: TaskContextOut,
) -> TaskOut:
    allowed = TASK_TRANSITIONS.get(row.status, frozenset())
    if not can_transition or (not manager and row.assignee_id != actor_id):
        allowed = frozenset()
    elif row.status == "completed" and not manager:
        allowed = frozenset()
    ordered_statuses: tuple[TaskStatus, ...] = ("pending", "in_progress", "blocked", "completed")
    return TaskOut(
        id=str(row.id),
        title=row.title,
        description=row.description,
        assignee_id=str(row.assignee_id),
        assignee_name=assignee_name,
        assignee_status=assignee_status,
        created_by=str(row.created_by),
        priority=cast(TaskPriority, row.priority),
        due_at=row.due_at,
        reminder_enabled=row.reminder_enabled,
        status=cast(TaskStatus, row.status),
        version=row.version,
        created_at=row.created_at,
        updated_at=row.updated_at,
        completed_at=row.completed_at,
        completed_by=str(row.completed_by) if row.completed_by is not None else None,
        allowed_transitions=[status for status in ordered_statuses if status in allowed],
        context=context,
    )


async def project_task_contexts(
    db: AsyncSession, actor: AuthenticatedUser, rows: list[InternalTask]
) -> dict[int, TaskContextOut]:
    """Project only currently authorized fields with at most one query per domain."""
    policy = await current_policy(actor, db)
    granted = policy["result"].permissions if policy["result"].valid else set()
    result = {row.id: TaskContextOut() for row in rows}
    for slot, field, permission, model, name in (
        ("order", "order_id", "orders.read", Order, Order.order_number),
        ("product", "product_id", "catalog.read", Product, Product.name),
        ("location", "location_id", "inventory.read", InventoryLocation, InventoryLocation.name),
    ):
        ids = {getattr(row, field) for row in rows if getattr(row, field) is not None}
        if not ids:
            continue
        authorized = actor.role == "super_admin" or permission in granted
        names = (
            {
                int(row[0]): str(row[1])
                for row in (await db.execute(select(model.id, name).where(model.id.in_(ids)))).all()
            }
            if authorized
            else {}
        )
        for row in rows:
            reference = getattr(row, field)
            if reference is not None:
                projection = (
                    VisibleTaskContext(id=str(reference), name=names[reference])
                    if reference in names
                    else RestrictedTaskContext()
                )
                setattr(result[row.id], slot, projection)
    return result


def _snapshot(row: InternalTask) -> dict:
    return {
        "title": row.title,
        "description": row.description,
        "assignee_id": str(row.assignee_id),
        "priority": row.priority,
        "due_at": row.due_at.isoformat() if row.due_at else None,
        "reminder_enabled": row.reminder_enabled,
        "status": row.status,
        "version": row.version,
        "completed_at": row.completed_at.isoformat() if row.completed_at else None,
        "completed_by": str(row.completed_by) if row.completed_by is not None else None,
    }


def _actor_name(actor: AuthenticatedUser) -> str:
    return (actor.contact_name or actor.business_name or "Unknown")[:120]


async def create_task(
    db: AsyncSession, actor: AuthenticatedUser, body: TaskCreate, *, request_id: str | None = None
) -> TaskCreated:
    await policy_lock(db)
    await _authorize(db, actor, permission="tasks.manage", write=True)
    await _lock_operation(db, body.operation_id)
    await _authorize(db, actor, permission="tasks.manage", write=True)
    digest = hashlib.sha256(
        json.dumps(
            {"action": "create", **body.model_dump(mode="json", exclude={"operation_id"})},
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    prior = await db.get(TaskOperation, body.operation_id)
    if prior is not None:
        if prior.actor_id != actor.id or prior.action != "create" or prior.request_hash != digest:
            task_error("OPERATION_CONFLICT")
        return TaskCreated.model_validate(prior.result_json | {"replayed": True})

    profiles = await _lock_profiles(db, actor.id, int(body.assignee_id))
    await _authorize(db, actor, permission="tasks.manage", write=True)
    await _require_eligible(db, profiles.get(int(body.assignee_id)))
    row = InternalTask(
        title=body.title,
        description=body.description,
        assignee_id=int(body.assignee_id),
        created_by=actor.id,
        priority=body.priority,
        due_at=body.due_at,
        reminder_enabled=body.reminder_enabled,
    )
    db.add(row)
    await db.flush()
    snapshot = _snapshot(row)
    result = TaskCreated(
        id=str(row.id),
        operation_id=body.operation_id,
        version=row.version,
        status=cast(TaskStatus, row.status),
    )
    db.add(
        TaskHistory(
            task_id=row.id,
            action="created",
            actor_id=actor.id,
            actor_name_snapshot=_actor_name(actor),
            new_json=snapshot,
            reason=body.reason,
        )
    )
    db.add(
        TaskOperation(
            operation_id=body.operation_id,
            actor_id=actor.id,
            task_id=row.id,
            action="create",
            request_hash=digest,
            result_json=result.model_dump(mode="json"),
        )
    )
    await record_event(
        db,
        event_type="internal_task_created",
        actor_id=actor.id,
        target_type="internal_task",
        target_id=row.id,
        new={"assignee_id": str(row.assignee_id), "version": row.version},
        reason=body.reason,
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return result


async def patch_task(
    db: AsyncSession,
    actor: AuthenticatedUser,
    task_id: int,
    body: TaskPatch,
    *,
    request_id: str | None = None,
) -> TaskUpdated:
    await policy_lock(db)
    await _authorize(db, actor, permission="tasks.manage", write=True)
    old_assignee = await db.scalar(
        select(InternalTask.assignee_id).where(InternalTask.id == task_id)
    )
    if old_assignee is None:
        task_error("RESOURCE_NOT_FOUND", 404)
    new_assignee = int(body.assignee_id) if body.assignee_id is not None else old_assignee
    profiles = await _lock_profiles(db, actor.id, old_assignee, new_assignee)
    row = await db.scalar(
        select(InternalTask)
        .where(InternalTask.id == task_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    await _authorize(db, actor, permission="tasks.manage", write=True)
    if row is None:
        task_error("RESOURCE_NOT_FOUND", 404)
    if row.version != body.expected_version or row.assignee_id != old_assignee:
        task_error("VERSION_CONFLICT")
    if row.status == "completed":
        task_error("TASK_COMPLETED")
    if "assignee_id" in body.model_fields_set:
        await _require_eligible(db, profiles.get(new_assignee))
        target = profiles[new_assignee]
        required = _context_permissions(
            {"order_id": row.order_id, "product_id": row.product_id, "location_id": row.location_id}
        )
        if not await _profile_has_permissions(db, target, required):
            task_error("TASK_CONTEXT_REASSIGNMENT_BLOCKED")
    values = body.model_dump(exclude_unset=True, exclude={"expected_version", "reason"})
    if "assignee_id" in values:
        values["assignee_id"] = new_assignee
    effective_due_at = values.get("due_at", row.due_at)
    effective_reminder = values.get("reminder_enabled", row.reminder_enabled)
    if effective_reminder and effective_due_at is None:
        task_error("INPUT_INVALID", 422)
    changed = {key: value for key, value in values.items() if getattr(row, key) != value}
    if not changed:
        return TaskUpdated(id=str(row.id), version=row.version, status="noop")
    if row.version >= 2147483647:
        task_error("VERSION_CONFLICT")
    before = _snapshot(row)
    for key, value in changed.items():
        setattr(row, key, value)
    row.version += 1
    row.updated_at = datetime.now(timezone.utc)
    after = _snapshot(row)
    db.add(
        TaskHistory(
            task_id=row.id,
            action="assigned" if "assignee_id" in changed else "edited",
            actor_id=actor.id,
            actor_name_snapshot=_actor_name(actor),
            previous_json=before,
            new_json=after,
            reason=body.reason,
        )
    )
    await record_event(
        db,
        event_type="internal_task_updated",
        actor_id=actor.id,
        target_type="internal_task",
        target_id=row.id,
        previous={"assignee_id": before["assignee_id"], "version": before["version"]},
        new={
            "assignee_id": after["assignee_id"],
            "version": row.version,
            "fields": sorted(changed),
        },
        reason=body.reason,
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return TaskUpdated(id=str(row.id), version=row.version, status="updated")


async def put_task_context(
    db: AsyncSession,
    actor: AuthenticatedUser,
    task_id: int,
    body: TaskContextPut,
    *,
    request_id: str | None = None,
) -> TaskContextUpdated:
    await policy_lock(db)
    await _authorize(db, actor, permission="tasks.manage", write=True)
    await _lock_operation(db, body.operation_id)
    await _authorize(db, actor, permission="tasks.manage", write=True)
    digest = hashlib.sha256(
        json.dumps(
            {
                "action": "context",
                "task_id": str(task_id),
                **body.model_dump(mode="json", exclude={"operation_id"}, exclude_unset=True),
            },
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    prior = await db.get(TaskOperation, body.operation_id)
    initial = (
        await db.execute(
            select(
                InternalTask.assignee_id,
                InternalTask.order_id,
                InternalTask.product_id,
                InternalTask.location_id,
            ).where(InternalTask.id == task_id)
        )
    ).one_or_none()
    if initial is None:
        task_error("RESOURCE_NOT_FOUND", 404)
    assignee_id, order_id, product_id, location_id = initial
    old = {"order_id": order_id, "product_id": product_id, "location_id": location_id}
    desired = {
        field: (int(getattr(body, field)) if getattr(body, field) is not None else None)
        if field in body.model_fields_set
        else value
        for field, value in old.items()
    }
    profiles = await _lock_profiles(db, actor.id, assignee_id)
    await _authorize(db, actor, permission="tasks.manage", write=True)
    assignee = profiles.get(assignee_id)
    if assignee is None:
        task_error("TASK_CONTEXT_FORBIDDEN", 403)
    required = _context_permissions(desired)
    if not await _profile_has_permissions(
        db, profiles[actor.id], required
    ) or not await _profile_has_permissions(db, assignee, required):
        task_error("TASK_CONTEXT_FORBIDDEN", 403)
    order_ids = {item for item in (old["order_id"], desired["order_id"]) if item is not None}
    if order_ids:
        await db.execute(
            select(Order.id).where(Order.id.in_(order_ids)).order_by(Order.id).with_for_update()
        )
    row = await db.scalar(
        select(InternalTask)
        .where(InternalTask.id == task_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    await _authorize(db, actor, permission="tasks.manage", write=True)
    if row is None:
        task_error("RESOURCE_NOT_FOUND", 404)
    if row.assignee_id != assignee_id or any(
        getattr(row, field) != value for field, value in old.items()
    ):
        task_error("VERSION_CONFLICT")
    if prior is not None:
        if (
            prior.actor_id != actor.id
            or prior.task_id != task_id
            or prior.action != "context"
            or prior.request_hash != digest
        ):
            task_error("OPERATION_CONFLICT")
        return TaskContextUpdated.model_validate(prior.result_json | {"replayed": True})
    if row.version != body.expected_version:
        task_error("VERSION_CONFLICT")
    if row.status == "completed":
        task_error("TASK_COMPLETED")
    if desired["order_id"] is not None and not await db.scalar(
        select(Order.id).where(Order.id == desired["order_id"])
    ):
        task_error("RESOURCE_NOT_FOUND", 404)
    if desired["location_id"] is not None:
        location = await db.scalar(
            select(InventoryLocation)
            .where(InventoryLocation.id == desired["location_id"])
            .with_for_update()
        )
        if location is None or (
            desired["location_id"] != old["location_id"] and not location.active
        ):
            task_error("RESOURCE_NOT_FOUND", 404)
    if desired["product_id"] is not None:
        product = await db.scalar(
            select(Product).where(Product.id == desired["product_id"]).with_for_update()
        )
        if product is None or (desired["product_id"] != old["product_id"] and not product.active):
            task_error("RESOURCE_NOT_FOUND", 404)
    if desired["order_id"] is not None and desired["product_id"] is not None:
        matches = await db.scalar(
            select(OrderItem.id)
            .where(
                OrderItem.order_id == desired["order_id"],
                OrderItem.product_id == desired["product_id"],
            )
            .limit(1)
        )
        if matches is None:
            task_error("TASK_CONTEXT_MISMATCH", 422)
    changed = desired != old
    if changed:
        if row.version >= 2147483647:
            task_error("VERSION_CONFLICT")
        for field, value in desired.items():
            setattr(row, field, value)
        row.version += 1
        row.updated_at = datetime.now(timezone.utc)
        before = {key: str(value) if value is not None else None for key, value in old.items()}
        after = {key: str(value) if value is not None else None for key, value in desired.items()}
        db.add(
            TaskHistory(
                task_id=row.id,
                action="context_changed",
                actor_id=actor.id,
                actor_name_snapshot=_actor_name(actor),
                previous_json=before,
                new_json=after,
                reason=body.reason,
            )
        )
        await record_event(
            db,
            event_type="internal_task_context_changed",
            actor_id=actor.id,
            target_type="internal_task",
            target_id=row.id,
            previous=before,
            new=after,
            reason=body.reason,
            request_id=request_id[:64] if request_id else None,
        )
    result = TaskContextUpdated(
        id=str(row.id),
        operation_id=body.operation_id,
        version=row.version,
        status="updated" if changed else "noop",
    )
    db.add(
        TaskOperation(
            operation_id=body.operation_id,
            actor_id=actor.id,
            task_id=row.id,
            action="context",
            request_hash=digest,
            result_json=result.model_dump(mode="json"),
        )
    )
    await db.flush()
    return result


async def transition_task(
    db: AsyncSession,
    actor: AuthenticatedUser,
    task_id: int,
    body: TaskTransition,
    *,
    request_id: str | None = None,
) -> TaskTransitioned:
    await policy_lock(db)
    await _authorize(db, actor, permission="tasks.update", write=True)
    await _lock_operation(db, body.operation_id)
    await _authorize(db, actor, permission="tasks.update", write=True)
    digest = hashlib.sha256(
        json.dumps(
            {
                "action": "transition",
                "task_id": str(task_id),
                **body.model_dump(mode="json", exclude={"operation_id"}),
            },
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    prior = await db.get(TaskOperation, body.operation_id)
    old_assignee = await db.scalar(
        select(InternalTask.assignee_id).where(InternalTask.id == task_id)
    )
    if old_assignee is None:
        task_error("RESOURCE_NOT_FOUND", 404)
    await _lock_profiles(db, actor.id, old_assignee)
    row = await db.scalar(
        select(InternalTask)
        .where(InternalTask.id == task_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    manager = await _authorize(db, actor, permission="tasks.update", write=True)
    if row is None or (not manager and row.assignee_id != actor.id):
        task_error("RESOURCE_NOT_FOUND", 404)
    if row.assignee_id != old_assignee:
        task_error("VERSION_CONFLICT")
    if prior is not None:
        if (
            prior.actor_id != actor.id
            or prior.task_id != row.id
            or prior.action != "transition"
            or prior.request_hash != digest
        ):
            task_error("OPERATION_CONFLICT")
        return TaskTransitioned.model_validate(prior.result_json | {"replayed": True})
    if row.version != body.expected_version:
        task_error("VERSION_CONFLICT")
    try:
        changed = validate_task_transition(row.status, body.to_status, manager=manager)
    except PermissionError as exc:
        raise HTTPException(403, detail={"code": "INSUFFICIENT_PERMISSION"}) from exc
    except ValueError as exc:
        raise HTTPException(409, detail={"code": "INVALID_TRANSITION"}) from exc
    if (
        changed
        and (body.to_status == "blocked" or row.status == "completed")
        and body.reason is None
    ):
        task_error("INPUT_INVALID", 422)
    if changed and row.version >= 2147483647:
        task_error("VERSION_CONFLICT")
    if changed:
        before = _snapshot(row)
        row.status = body.to_status
        row.version += 1
        row.updated_at = datetime.now(timezone.utc)
        if body.to_status == "completed":
            row.completed_at = row.updated_at
            row.completed_by = actor.id
        elif before["status"] == "completed":
            row.completed_at = None
            row.completed_by = None
        after = _snapshot(row)
        db.add(
            TaskHistory(
                task_id=row.id,
                action="transitioned",
                actor_id=actor.id,
                actor_name_snapshot=_actor_name(actor),
                previous_json=before,
                new_json=after,
                reason=body.reason,
            )
        )
        await record_event(
            db,
            event_type="internal_task_transitioned",
            actor_id=actor.id,
            target_type="internal_task",
            target_id=row.id,
            previous={"status": before["status"], "version": before["version"]},
            new={"status": after["status"], "version": after["version"]},
            reason=body.reason,
            request_id=request_id[:64] if request_id else None,
        )
    result = TaskTransitioned(
        id=str(row.id),
        operation_id=body.operation_id,
        version=row.version,
        status=cast(TaskStatus, row.status),
        outcome="updated" if changed else "noop",
    )
    db.add(
        TaskOperation(
            operation_id=body.operation_id,
            actor_id=actor.id,
            task_id=row.id,
            action="transition",
            request_hash=digest,
            result_json=result.model_dump(mode="json"),
        )
    )
    await db.flush()
    return result


async def read_task(db: AsyncSession, actor: AuthenticatedUser, task_id: int) -> TaskOut:
    manager = await _authorize(db, actor, permission="tasks.read")
    can_transition = await _can_transition(db, actor, manager)
    query = select(InternalTask, User.contact_name, User.status).join(
        User, User.id == InternalTask.assignee_id
    )
    query = query.where(InternalTask.id == task_id)
    if not manager:
        query = query.where(InternalTask.assignee_id == actor.id)
    result = (await db.execute(query)).one_or_none()
    if result is None:
        task_error("RESOURCE_NOT_FOUND", 404)
    contexts = await project_task_contexts(db, actor, [result[0]])
    return _task_out(
        *result,
        actor_id=actor.id,
        manager=manager,
        can_transition=can_transition,
        context=contexts[result[0].id],
    )


async def list_tasks(
    db: AsyncSession,
    actor: AuthenticatedUser,
    *,
    status: str | None = None,
    assignee_id: int | None = None,
    priority: str | None = None,
    overdue: bool = False,
    page: int = 1,
    limit: int = 25,
) -> TaskPage:
    manager = await _authorize(db, actor, permission="tasks.read")
    can_transition = await _can_transition(db, actor, manager)
    if assignee_id is not None and not manager:
        task_error("INSUFFICIENT_PERMISSION", 403)
    filters = []
    if not manager:
        filters.append(InternalTask.assignee_id == actor.id)
    elif assignee_id is not None:
        filters.append(InternalTask.assignee_id == assignee_id)
    if status is not None:
        filters.append(InternalTask.status == status)
    if priority is not None:
        filters.append(InternalTask.priority == priority)
    if overdue:
        filters.extend(
            (
                InternalTask.due_at.is_not(None),
                InternalTask.due_at <= datetime.now(timezone.utc),
                InternalTask.status != "completed",
            )
        )
    total = await db.scalar(select(func.count()).select_from(InternalTask).where(*filters))
    rows = (
        await db.execute(
            select(InternalTask, User.contact_name, User.status)
            .join(User, User.id == InternalTask.assignee_id)
            .where(*filters)
            .order_by(InternalTask.created_at.desc(), InternalTask.id.desc())
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    contexts = await project_task_contexts(db, actor, [row[0] for row in rows])
    return TaskPage(
        rows=[
            _task_out(
                *row,
                actor_id=actor.id,
                manager=manager,
                can_transition=can_transition,
                context=contexts[row[0].id],
            )
            for row in rows
        ],
        total_count=total or 0,
        page=page,
        limit=limit,
    )


async def list_task_history(
    db: AsyncSession,
    actor: AuthenticatedUser,
    task_id: int,
    *,
    page: int = 1,
    limit: int = 25,
) -> TaskHistoryPage:
    # The task predicate is evaluated before reading any retained evidence.
    await read_task(db, actor, task_id)
    total = await db.scalar(
        select(func.count()).select_from(TaskHistory).where(TaskHistory.task_id == task_id)
    )
    history = (
        await db.scalars(
            select(TaskHistory)
            .where(TaskHistory.task_id == task_id)
            .order_by(TaskHistory.created_at.desc(), TaskHistory.id.desc())
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    return TaskHistoryPage(
        rows=[
            TaskHistoryItem.model_validate(
                {
                    "id": str(row.id),
                    "action": row.action,
                    "actor_name": row.actor_name_snapshot,
                    "previous_status": (row.previous_json or {}).get("status"),
                    "status": row.new_json.get("status"),
                    "reason": row.reason,
                    "created_at": row.created_at,
                }
            )
            for row in history
        ],
        total_count=total or 0,
        page=page,
        limit=limit,
    )


def _task_comment_out(row: TaskComment, *, replayed: bool = False) -> TaskCommentOut:
    return TaskCommentOut(
        id=str(row.id),
        task_id=str(row.task_id),
        author_id=str(row.author_id),
        author_name=row.author_name_snapshot,
        body=row.body,
        operation_id=row.operation_id,
        created_at=row.created_at,
        replayed=replayed,
    )


async def list_task_comments(
    db: AsyncSession,
    actor: AuthenticatedUser,
    task_id: int,
    *,
    page: int = 1,
    limit: int = 25,
) -> TaskCommentPage:
    await read_task(db, actor, task_id)
    total = await db.scalar(
        select(func.count()).select_from(TaskComment).where(TaskComment.task_id == task_id)
    )
    rows = (
        await db.scalars(
            select(TaskComment)
            .where(TaskComment.task_id == task_id)
            .order_by(TaskComment.created_at.desc(), TaskComment.id.desc())
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    return TaskCommentPage(
        rows=[_task_comment_out(row) for row in rows],
        total_count=total or 0,
        page=page,
        limit=limit,
    )


async def create_task_comment(
    db: AsyncSession,
    actor: AuthenticatedUser,
    task_id: int,
    body: TaskCommentCreate,
    *,
    request_id: str | None = None,
) -> TaskCommentOut:
    await policy_lock(db)
    manager = await _authorize(db, actor, permission="tasks.update", write=True)
    await _lock_operation(db, body.operation_id)
    await _authorize(db, actor, permission="tasks.update", write=True)
    task = await db.scalar(
        select(InternalTask)
        .where(InternalTask.id == task_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if task is None or (not manager and task.assignee_id != actor.id):
        task_error("RESOURCE_NOT_FOUND", 404)
    await _authorize(db, actor, permission="tasks.update", write=True)
    digest = hashlib.sha256(
        json.dumps(
            {
                "action": "comment",
                "actor_id": str(actor.id),
                "task_id": str(task_id),
                "body": body.body,
            },
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    prior = await db.scalar(
        select(TaskComment).where(TaskComment.operation_id == body.operation_id)
    )
    if prior is not None:
        if prior.author_id != actor.id or prior.task_id != task_id or prior.request_hash != digest:
            task_error("OPERATION_CONFLICT")
        return _task_comment_out(prior, replayed=True)

    comment = TaskComment(
        operation_id=body.operation_id,
        request_hash=digest,
        task_id=task_id,
        author_id=actor.id,
        author_name_snapshot=_actor_name(actor),
        body=body.body,
    )
    db.add(comment)
    await db.flush()
    await record_event(
        db,
        event_type="internal_task_comment_added",
        actor_id=actor.id,
        target_type="task_comment",
        target_id=comment.id,
        new={"task_id": str(task_id), "body_length": len(body.body)},
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return _task_comment_out(comment)


async def list_eligible_assignees(
    db: AsyncSession, actor: AuthenticatedUser, *, page: int = 1, limit: int = 25
) -> TaskAssigneePage:
    await _authorize(db, actor, permission="tasks.manage")
    filters = (
        User.status == "active",
        User.role.in_(["admin", "catalog_staff"]),
        User.auth_user_id.is_not(None),
        text("EXISTS (SELECT 1 FROM auth_users a WHERE a.id=portal_users.auth_user_id)"),
        text(
            "coalesce(access_effective_permissions(portal_users.id) "
            "@> ARRAY['tasks.read','tasks.update']::text[],false)"
        ),
    )
    total = await db.scalar(select(func.count()).select_from(User).where(*filters))
    people = (
        await db.execute(
            select(User.id, User.contact_name, User.status)
            .where(*filters)
            .order_by(User.contact_name, User.id)
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    return TaskAssigneePage(
        rows=[
            TaskPerson(id=str(person_id), display_name=name or f"#{person_id}", status=status)
            for person_id, name, status in people
        ],
        total_count=total or 0,
        page=page,
        limit=limit,
    )
