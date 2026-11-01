"""Bounded, opt-in task due reminders through the existing notification outbox."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import User
from app.modules.tasks.models import InternalTask, TaskReminderReceipt
from app.platform.auth.policy import policy_lock
from app.platform.database.database import async_session
from app.platform.notification_hooks import publish_notification
from app.platform.observability.observability import log_event

TASK_REMINDER_BATCH_SIZE = 50
TASK_REMINDER_INTERVAL_SECONDS = 30


async def process_due_task_reminders(db: AsyncSession | None = None) -> int:
    """Create one durable in-app reminder per current task/deadline/assignee."""
    if db is None:
        async with async_session() as session, session.begin():
            return await process_due_task_reminders(session)

    await policy_lock(db)
    now = datetime.now(timezone.utc)
    receipt_exists = (
        select(1)
        .select_from(TaskReminderReceipt)
        .where(
            TaskReminderReceipt.task_id == InternalTask.id,
            TaskReminderReceipt.assignee_id == InternalTask.assignee_id,
            TaskReminderReceipt.due_at == InternalTask.due_at,
        )
        .exists()
    )
    eligible_assignee = (
        select(User.id)
        .where(
            User.id == InternalTask.assignee_id,
            User.status == "active",
            User.role.in_(("admin", "catalog_staff")),
            User.auth_user_id.is_not(None),
            text(
                "coalesce(access_effective_permissions(portal_users.id) "
                "@> ARRAY['tasks.read']::text[], false)"
            ),
        )
        .exists()
    )
    candidates = (
        await db.execute(
            select(InternalTask.id, InternalTask.assignee_id)
            .where(
                InternalTask.reminder_enabled.is_(True),
                InternalTask.due_at.is_not(None),
                InternalTask.due_at <= now,
                InternalTask.status != "completed",
                eligible_assignee,
                ~receipt_exists,
            )
            .order_by(InternalTask.due_at, InternalTask.id)
            .limit(TASK_REMINDER_BATCH_SIZE)
        )
    ).all()

    processed = 0
    for task_id, candidate_assignee_id in candidates:
        # Match task mutation lock order: profile first, then task. A second
        # worker rechecks the receipt after waiting for the same profile lock.
        profile = await db.scalar(
            select(User)
            .where(User.id == candidate_assignee_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if (
            profile is None
            or profile.status != "active"
            or profile.role not in {"admin", "catalog_staff"}
            or not profile.auth_user_id
        ):
            continue
        has_task_access = await db.scalar(
            text(
                "SELECT coalesce(access_effective_permissions(:user_id) "
                "@> ARRAY['tasks.read']::text[], false)"
            ),
            {"user_id": profile.id},
        )
        if not has_task_access:
            continue

        task = await db.scalar(
            select(InternalTask)
            .where(InternalTask.id == task_id)
            .with_for_update(skip_locked=True)
            .execution_options(populate_existing=True)
        )
        if (
            task is None
            or task.assignee_id != profile.id
            or not task.reminder_enabled
            or task.due_at is None
            or task.due_at > now
            or task.status == "completed"
        ):
            continue
        already_sent = await db.scalar(
            select(TaskReminderReceipt.id).where(
                TaskReminderReceipt.task_id == task.id,
                TaskReminderReceipt.assignee_id == task.assignee_id,
                TaskReminderReceipt.due_at == task.due_at,
            )
        )
        if already_sent is not None:
            continue

        await publish_notification(
            db,
            user_id=task.assignee_id,
            notification_type="task_reminder",
            title="Task due",
            body=f"{task.title} is due now.",
            title_key="tasksReminderNotificationTitle",
            body_key="tasksReminderNotificationBody",
            variables={"task_title": task.title},
            entity_type="task",
            entity_id=str(task.id),
        )
        db.add(
            TaskReminderReceipt(
                task_id=task.id,
                assignee_id=task.assignee_id,
                due_at=task.due_at,
            )
        )
        processed += 1
    await db.flush()
    return processed


async def task_reminder_worker_loop() -> None:
    while True:
        try:
            await process_due_task_reminders()
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - reminders must not starve other workers
            log_event(
                action="task_reminder.worker.failed",
                status=500,
                level="ERROR",
                component="task_reminder",
                error_type=type(exc).__name__,
                message="Task reminder worker cycle failed",
            )
        await asyncio.sleep(TASK_REMINDER_INTERVAL_SECONDS)
