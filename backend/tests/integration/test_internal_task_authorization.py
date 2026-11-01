"""Live PostgreSQL authorization, replay and assignment serialization for tasks."""

import asyncio
import hashlib
from types import SimpleNamespace
from uuid import uuid4

import pytest
from app.modules.notifications.access import notification_predicate
from app.modules.notifications.models import Notification
from app.modules.tasks.models import TaskReminderReceipt
from app.modules.tasks.reminders import process_due_task_reminders
from app.platform.auth.policy import policy_lock
from app.platform.database.database import async_session, engine
from sqlalchemy import func, select, text

from .test_access_control import assign_role, install_real_verifier

pytestmark = pytest.mark.integration
TASKS = "/api/v1/admin/tasks"
MANAGER = ["tasks.read", "tasks.update", "tasks.manage"]
STAFF = ["tasks.read", "tasks.update"]


@pytest.fixture
async def task_actors(monkeypatch):
    token = install_real_verifier(monkeypatch)
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) "
                "VALUES ('task-staff','Task Staff','task-staff@example.test',true)"
            )
        )
        staff = await db.scalar(
            text(
                "INSERT INTO portal_users(business_name,contact_name,auth_user_id,role,status,language_preference) "
                "VALUES ('Task Staff','Task Staff','task-staff','catalog_staff','active','en') RETURNING id"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) "
                "VALUES ('task-other-staff','Other Task Staff','task-other-staff@example.test',true)"
            )
        )
        other_staff = await db.scalar(
            text(
                "INSERT INTO portal_users(business_name,contact_name,auth_user_id,role,status,language_preference) "
                "VALUES ('Other Task Staff','Other Task Staff','task-other-staff','catalog_staff','active','en') RETURNING id"
            )
        )
        await db.execute(
            text(
                'INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at,"mfaVerifiedAt") '
                "VALUES ('task-staff-session','task-staff','synthetic-task-cookie',NOW()+INTERVAL '1 day',NOW(),NOW()), "
                "('task-other-staff-session','task-other-staff','synthetic-other-task-cookie',NOW()+INTERVAL '1 day',NOW(),NOW())"
            )
        )
        admin = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
    admin_role = await assign_role(MANAGER)
    staff_role = await assign_role(STAFF, subject="task-staff", base="catalog_staff")
    other_staff_role = await assign_role(STAFF, subject="task-other-staff", base="catalog_staff")
    return {
        "admin_id": admin,
        "staff_id": staff,
        "other_staff_id": other_staff,
        "admin_role": admin_role,
        "staff_role": staff_role,
        "other_staff_role": other_staff_role,
        "token": token,
        "admin": {
            "Authorization": "Bearer "
            + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
        },
        "staff": {
            "Authorization": "Bearer "
            + token("task-staff", "task-staff-session", role="catalog_staff", mfa=True)
        },
        "other_staff": {
            "Authorization": "Bearer "
            + token(
                "task-other-staff",
                "task-other-staff-session",
                role="catalog_staff",
                mfa=True,
            )
        },
    }


def create_body(assignee, **overrides):
    return {
        "operation_id": str(uuid4()),
        "title": "Review a delivery",
        "description": "Synthetic task details",
        "assignee_id": str(assignee),
        "priority": "normal",
        "due_at": None,
        "reason": "Assigning a test task",
        **overrides,
    }


async def wait_for_advisory_waiter(db):
    for _ in range(200):
        waiting = await db.scalar(
            text(
                "SELECT count(*) FROM pg_locks "
                "WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database()) "
                "AND pid<>pg_backend_pid() AND locktype='advisory' AND NOT granted"
            )
        )
        if waiting:
            return
        await asyncio.sleep(0.01)
    raise AssertionError("task request did not reach the advisory lock")


async def test_staff_reads_only_assigned_tasks_and_cannot_reassign(api_client, task_actors):
    actor = task_actors
    own = await api_client.post(TASKS, headers=actor["admin"], json=create_body(actor["staff_id"]))
    other = await api_client.post(
        TASKS, headers=actor["admin"], json=create_body(actor["admin_id"])
    )
    assert own.status_code == other.status_code == 200
    own_id, other_id = own.json()["id"], other.json()["id"]
    response = await api_client.get(TASKS, headers=actor["staff"])
    assert response.status_code == 200
    assert [row["id"] for row in response.json()["rows"]] == [own_id]
    assert response.headers["cache-control"] == "private, no-store"
    assert (await api_client.get(f"{TASKS}/{own_id}", headers=actor["staff"])).status_code == 200
    assert (await api_client.get(f"{TASKS}/{other_id}", headers=actor["staff"])).status_code == 404
    assert (await api_client.get(f"{TASKS}/assignees", headers=actor["staff"])).status_code == 403
    assert (
        await api_client.patch(
            f"{TASKS}/{own_id}",
            headers=actor["staff"],
            json={
                "expected_version": 1,
                "assignee_id": str(actor["admin_id"]),
                "reason": "Attempt reassignment",
            },
        )
    ).status_code == 403
    assert (
        await api_client.post(TASKS, headers=actor["staff"], json=create_body(actor["staff_id"]))
    ).status_code == 403
    assert (await api_client.get(TASKS, headers=actor["admin"])).json()["total_count"] == 2
    assert (
        await api_client.get(f"{TASKS}?assignee_id={actor['staff_id']}", headers=actor["admin"])
    ).json()["total_count"] == 1
    assert (
        await api_client.get(f"{TASKS}?assignee_id={actor['staff_id']}", headers=actor["staff"])
    ).status_code == 403


async def test_overdue_filter_is_bounded_to_visible_incomplete_tasks(api_client, task_actors):
    actor = task_actors
    overdue = await api_client.post(
        TASKS,
        headers=actor["admin"],
        json=create_body(actor["staff_id"], due_at="2000-01-01T00:00:00Z"),
    )
    future = await api_client.post(
        TASKS,
        headers=actor["admin"],
        json=create_body(actor["staff_id"], due_at="2999-01-01T00:00:00Z"),
    )
    undated = await api_client.post(
        TASKS, headers=actor["admin"], json=create_body(actor["admin_id"])
    )
    assert overdue.status_code == future.status_code == undated.status_code == 200

    manager_rows = await api_client.get(f"{TASKS}?overdue=true", headers=actor["admin"])
    staff_rows = await api_client.get(f"{TASKS}?overdue=true", headers=actor["staff"])
    assert manager_rows.status_code == staff_rows.status_code == 200
    assert [row["id"] for row in manager_rows.json()["rows"]] == [overdue.json()["id"]]
    assert [row["id"] for row in staff_rows.json()["rows"]] == [overdue.json()["id"]]


async def test_task_comments_are_idempotent_paginated_and_follow_current_owner(
    api_client, task_actors
):
    actor = task_actors
    created = await api_client.post(
        TASKS, headers=actor["admin"], json=create_body(actor["staff_id"])
    )
    assert created.status_code == 200
    task_id = created.json()["id"]
    operation_id = str(uuid4())
    body = {"operation_id": operation_id, "body": "<script>plain text only</script>"}
    first = await api_client.post(f"{TASKS}/{task_id}/comments", headers=actor["staff"], json=body)
    replay = await api_client.post(f"{TASKS}/{task_id}/comments", headers=actor["staff"], json=body)
    conflict = await api_client.post(
        f"{TASKS}/{task_id}/comments",
        headers=actor["staff"],
        json=body | {"body": "Changed comment body"},
    )
    assert first.status_code == replay.status_code == 200
    assert first.json()["id"] == replay.json()["id"]
    assert replay.json()["replayed"] is True
    assert first.json()["body"] == body["body"]
    assert conflict.status_code == 409
    assert (
        await api_client.post(
            f"{TASKS}/{task_id}/comments",
            headers=actor["staff"],
            json={"operation_id": str(uuid4()), "body": " "},
        )
    ).status_code == 422

    second = await api_client.post(
        f"{TASKS}/{task_id}/comments",
        headers=actor["admin"],
        json={"operation_id": str(uuid4()), "body": "Manager follow-up"},
    )
    assert second.status_code == 200
    page_one = await api_client.get(
        f"{TASKS}/{task_id}/comments?page=1&limit=1", headers=actor["staff"]
    )
    page_two = await api_client.get(
        f"{TASKS}/{task_id}/comments?page=2&limit=1", headers=actor["staff"]
    )
    assert page_one.json()["total_count"] == 2
    assert page_one.json()["rows"][0]["id"] != page_two.json()["rows"][0]["id"]

    reassigned = await api_client.patch(
        f"{TASKS}/{task_id}",
        headers=actor["admin"],
        json={
            "expected_version": 1,
            "assignee_id": str(actor["other_staff_id"]),
            "reason": "Reassigning this task",
        },
    )
    assert reassigned.status_code == 200
    assert (
        await api_client.get(f"{TASKS}/{task_id}/comments", headers=actor["staff"])
    ).status_code == 404
    new_owner_comments = await api_client.get(
        f"{TASKS}/{task_id}/comments", headers=actor["other_staff"]
    )
    assert new_owner_comments.status_code == 200
    assert new_owner_comments.json()["total_count"] == 2
    assert (
        await api_client.post(
            f"{TASKS}/{task_id}/comments",
            headers=actor["staff"],
            json={"operation_id": str(uuid4()), "body": "No longer assigned"},
        )
    ).status_code == 404


async def test_due_task_reminder_worker_is_concurrent_and_exactly_once(api_client, task_actors):
    actor = task_actors
    created = await api_client.post(
        TASKS,
        headers=actor["admin"],
        json=create_body(actor["staff_id"], due_at="2000-01-01T00:00:00Z", reminder_enabled=True),
    )
    assert created.status_code == 200

    async def run_worker():
        async with async_session() as session, session.begin():
            return await process_due_task_reminders(session)

    results = await asyncio.gather(run_worker(), run_worker())
    assert sum(results) == 1
    async with async_session() as session:
        task_id = int(created.json()["id"])
        rows = (
            await session.scalars(
                select(Notification).where(
                    Notification.user_id == actor["staff_id"],
                    Notification.entity_type == "task",
                    Notification.entity_id == str(task_id),
                    Notification.type == "task_reminder",
                )
            )
        ).all()
        receipt_count = await session.scalar(
            select(func.count())
            .select_from(TaskReminderReceipt)
            .where(TaskReminderReceipt.task_id == task_id)
        )
        assert len(rows) == receipt_count == 1
        assert rows[0].body_key == "tasksReminderNotificationBody"
        assert rows[0].variables_json == {"task_title": "Review a delivery"}


async def test_task_notifications_follow_current_assignment_and_live_permission(
    api_client, task_actors
):
    actor = task_actors
    created = await api_client.post(
        TASKS, headers=actor["admin"], json=create_body(actor["staff_id"])
    )
    assert created.status_code == 200
    task_id = created.json()["id"]
    async with async_session.begin() as db:
        staff_notification = Notification(
            user_id=actor["staff_id"],
            type="task_assigned",
            title="Assigned task",
            body="Private task detail",
            entity_type="task",
            entity_id=task_id,
        )
        manager_notification = Notification(
            user_id=actor["admin_id"],
            type="task_assigned",
            title="Managed task",
            body="Manager task detail",
            entity_type="task",
            entity_id=task_id,
        )
        db.add_all([staff_notification, manager_notification])
        await db.flush()
        staff_notification_id = staff_notification.id

    staff_inbox = await api_client.get("/api/v1/notifications", headers=actor["staff"])
    assert staff_inbox.status_code == 200
    staff_row = next(
        row for row in staff_inbox.json()["notifications"] if row["id"] == staff_notification_id
    )
    assert staff_row["body"] == "Private task detail"
    assert staff_row["target"] == {"version": 1, "kind": "task", "id": task_id}

    manager_inbox = await api_client.get("/api/v1/notifications", headers=actor["admin"])
    assert manager_inbox.status_code == 200
    assert any(
        row["body"] == "Manager task detail" for row in manager_inbox.json()["notifications"]
    )

    reassigned = await api_client.patch(
        f"{TASKS}/{task_id}",
        headers=actor["admin"],
        json={
            "expected_version": 1,
            "assignee_id": str(actor["other_staff_id"]),
            "reason": "Reassign to another staff member",
        },
    )
    assert reassigned.status_code == 200, reassigned.text
    former_assignee_inbox = await api_client.get("/api/v1/notifications", headers=actor["staff"])
    assert former_assignee_inbox.status_code == 200
    assert former_assignee_inbox.json()["notifications"] == []
    assert former_assignee_inbox.json()["unreadCount"] == 0
    assert former_assignee_inbox.json()["totalCount"] == 0
    assert (
        await api_client.patch(
            f"/api/v1/notifications/{staff_notification_id}/read", headers=actor["staff"]
        )
    ).status_code == 404
    assert (await api_client.get(f"{TASKS}/{task_id}", headers=actor["staff"])).status_code == 404

    returned = await api_client.patch(
        f"{TASKS}/{task_id}",
        headers=actor["admin"],
        json={
            "expected_version": 2,
            "assignee_id": str(actor["staff_id"]),
            "reason": "Reassign back",
        },
    )
    assert returned.status_code == 200
    async with engine.begin() as db:
        await db.execute(
            text(
                "DELETE FROM access_role_permissions "
                "WHERE access_role_id=:role AND permission_code IN ('tasks.read','tasks.update')"
            ),
            {"role": actor["staff_role"]},
        )
    revoked_inbox = await api_client.get("/api/v1/notifications", headers=actor["staff"])
    assert revoked_inbox.status_code == 200
    assert revoked_inbox.json()["notifications"] == []
    assert revoked_inbox.json()["unreadCount"] == 0
    assert (await api_client.get(f"{TASKS}/{task_id}", headers=actor["staff"])).status_code == 403

    # Support and Buyer contexts cannot obtain task notification content even
    # if a malformed/misrouted task row exists for the recipient.
    async with engine.connect() as db:
        buyer_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
    async with async_session.begin() as db:
        db.add(
            Notification(
                user_id=buyer_id,
                type="task_assigned",
                title="Must remain hidden",
                body="Must remain hidden",
                entity_type="task",
                entity_id=task_id,
            )
        )
    async with async_session() as db:
        buyer_predicate = await notification_predicate(
            db, SimpleNamespace(id=buyer_id, role="buyer")
        )
        buyer_rows = await db.scalars(
            select(Notification).where(Notification.user_id == buyer_id, buyer_predicate)
        )
        assert buyer_rows.all() == []

        db.info["support_identity"] = {
            "actor_id": actor["admin_id"],
            "target_id": actor["staff_id"],
        }
        db.info[("access_policy", actor["staff_id"])] = {
            "result": SimpleNamespace(valid=True, permissions={"tasks.read", "tasks.update"})
        }
        support_predicate = await notification_predicate(
            db, SimpleNamespace(id=actor["staff_id"], role="catalog_staff")
        )
        support_rows = await db.scalars(
            select(Notification).where(Notification.user_id == actor["staff_id"], support_predicate)
        )
        assert support_rows.all() == []


async def test_manager_create_replay_and_assignment_race(api_client, task_actors):
    actor = task_actors
    body = create_body(actor["staff_id"])
    first, second = await asyncio.gather(
        api_client.post(TASKS, headers=actor["admin"], json=body),
        api_client.post(TASKS, headers=actor["admin"], json=body),
    )
    assert first.status_code == second.status_code == 200
    assert first.json()["id"] == second.json()["id"]
    assert sorted([first.json()["replayed"], second.json()["replayed"]]) == [False, True]
    conflict = await api_client.post(
        TASKS, headers=actor["admin"], json=body | {"title": "Another task"}
    )
    assert conflict.status_code == 409 and conflict.json()["code"] == "OPERATION_CONFLICT"
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM internal_tasks")) == 1
        assert await db.scalar(text("SELECT count(*) FROM task_operations")) == 1
        assert await db.scalar(text("SELECT count(*) FROM task_history")) == 1
        assert (
            await db.scalar(
                text("SELECT count(*) FROM audit_events WHERE event_type='internal_task_created'")
            )
            == 1
        )

    async with engine.connect() as db:
        transaction = await db.begin()
        await policy_lock(db, exclusive=True)
        pending = asyncio.create_task(
            api_client.post(TASKS, headers=actor["admin"], json=create_body(actor["staff_id"]))
        )
        await wait_for_advisory_waiter(db)
        await db.execute(
            text(
                "DELETE FROM access_role_permissions WHERE access_role_id=:role AND permission_code='tasks.update'"
            ),
            {"role": actor["staff_role"]},
        )
        await transaction.commit()
    response = await asyncio.wait_for(pending, timeout=10)
    assert response.status_code == 422 and response.json()["code"] == "TASK_ASSIGNEE_INELIGIBLE"
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM internal_tasks")) == 1


async def test_inactive_or_unlinked_or_ungranted_assignee_rejected(api_client, task_actors):
    actor = task_actors
    states = (
        "UPDATE portal_users SET status='disabled' WHERE id=:id",
        "UPDATE portal_users SET status='active',auth_user_id=NULL WHERE id=:id",
        "UPDATE portal_users SET auth_user_id='missing-auth-profile' WHERE id=:id",
        "UPDATE portal_users SET auth_user_id='task-staff',access_role_id=NULL WHERE id=:id",
    )
    for statement in states:
        async with engine.begin() as db:
            await db.execute(text(statement), {"id": actor["staff_id"]})
        response = await api_client.post(
            TASKS, headers=actor["admin"], json=create_body(actor["staff_id"])
        )
        assert response.status_code == 422 and response.json()["code"] == "TASK_ASSIGNEE_INELIGIBLE"
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM internal_tasks")) == 0


async def test_revoked_manager_cannot_replay_create(api_client, task_actors):
    actor = task_actors
    body = create_body(actor["staff_id"])
    assert (await api_client.post(TASKS, headers=actor["admin"], json=body)).status_code == 200
    async with engine.begin() as db:
        await db.execute(
            text(
                "DELETE FROM access_role_permissions WHERE access_role_id=:role AND permission_code='tasks.manage'"
            ),
            {"role": actor["admin_role"]},
        )
    assert (await api_client.post(TASKS, headers=actor["admin"], json=body)).status_code == 403
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM task_operations")) == 1


async def test_other_manager_cannot_reuse_or_read_an_operation_receipt(api_client, task_actors):
    actor = task_actors
    body = create_body(actor["staff_id"])
    created = await api_client.post(TASKS, headers=actor["admin"], json=body)
    assert created.status_code == 200
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES ('task-manager-two','Manager Two','manager-two@example.test',true)"
            )
        )
        await db.execute(
            text(
                "INSERT INTO portal_users(business_name,contact_name,auth_user_id,role,status,language_preference) VALUES ('Manager Two','Manager Two','task-manager-two','admin','active','en')"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at,\"mfaVerifiedAt\") VALUES ('task-manager-two-session','task-manager-two','synthetic-manager-two',NOW()+INTERVAL '1 day',NOW(),NOW())"
            )
        )
    await assign_role(MANAGER, subject="task-manager-two")
    auth = {
        "Authorization": "Bearer "
        + actor["token"]("task-manager-two", "task-manager-two-session", role="admin", mfa=True)
    }
    denied = await api_client.post(TASKS, headers=auth, json=body)
    assert denied.status_code == 409 and denied.json()["code"] == "OPERATION_CONFLICT"
    assert "id" not in denied.json() and "operation_id" not in denied.json()


async def test_revoked_session_cannot_replay_create(api_client, task_actors):
    actor = task_actors
    body = create_body(actor["staff_id"])
    assert (await api_client.post(TASKS, headers=actor["admin"], json=body)).status_code == 200
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    assert (await api_client.post(TASKS, headers=actor["admin"], json=body)).status_code == 401
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM task_operations")) == 1


async def test_session_revoked_while_operation_waits_cannot_create(api_client, task_actors):
    actor = task_actors
    body = create_body(actor["staff_id"])
    key = int.from_bytes(
        hashlib.sha256(f"internal-task:{body['operation_id']}".encode()).digest()[:8],
        "big",
        signed=True,
    )
    async with engine.begin() as db:
        await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})
        pending = asyncio.create_task(api_client.post(TASKS, headers=actor["admin"], json=body))
        await wait_for_advisory_waiter(db)
        await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    response = await asyncio.wait_for(pending, timeout=10)
    assert response.status_code == 401
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM internal_tasks")) == 0
        assert await db.scalar(text("SELECT count(*) FROM task_operations")) == 0


async def test_no_email_or_auth_id_in_assignee_picker(api_client, task_actors):
    response = await api_client.get(f"{TASKS}/assignees", headers=task_actors["admin"])
    assert response.status_code == 200
    rows = response.json()["rows"]
    assert {row["id"] for row in rows} == {
        str(task_actors["admin_id"]),
        str(task_actors["staff_id"]),
        str(task_actors["other_staff_id"]),
    }
    assert all(set(row) == {"id", "display_name", "status"} for row in rows)
    assert "@" not in response.text and "task-staff-session" not in response.text


async def test_reassign_and_conflict_preserve_history_and_completed_task(api_client, task_actors):
    actor = task_actors
    created = await api_client.post(
        TASKS, headers=actor["admin"], json=create_body(actor["staff_id"])
    )
    task = created.json()["id"]
    body = {
        "expected_version": 1,
        "assignee_id": str(actor["admin_id"]),
        "reason": "Reassigning the task",
    }
    updated = await api_client.patch(f"{TASKS}/{task}", headers=actor["admin"], json=body)
    assert updated.status_code == 200 and updated.json()["version"] == 2
    assert (await api_client.get(f"{TASKS}/{task}", headers=actor["staff"])).status_code == 404
    stale = await api_client.patch(f"{TASKS}/{task}", headers=actor["admin"], json=body)
    assert stale.status_code == 409 and stale.json()["code"] == "VERSION_CONFLICT"
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE internal_tasks SET status='completed',completed_at=now(),completed_by=:actor WHERE id=:id"
            ),
            {"actor": actor["admin_id"], "id": int(task)},
        )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM task_history WHERE task_id=:id"), {"id": int(task)}
            )
            == 2
        )
    closed = await api_client.patch(
        f"{TASKS}/{task}", headers=actor["admin"], json=body | {"expected_version": 2}
    )
    assert closed.status_code == 409 and closed.json()["code"] == "TASK_COMPLETED"


async def test_audit_failure_rolls_back_task_and_receipt(api_client, task_actors, monkeypatch):
    async def fail_audit(*_args, **_kwargs):
        raise RuntimeError("synthetic audit failure")

    monkeypatch.setattr("app.modules.tasks.service.record_event", fail_audit)
    response = await api_client.post(
        TASKS, headers=task_actors["admin"], json=create_body(task_actors["staff_id"])
    )
    assert response.status_code == 500
    async with engine.connect() as db:
        for table in ("internal_tasks", "task_history", "task_operations"):
            assert await db.scalar(text(f"SELECT count(*) FROM {table}")) == 0
