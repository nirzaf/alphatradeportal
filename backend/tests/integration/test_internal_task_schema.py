"""PostgreSQL constraints and immutable evidence for assigned tasks."""

import importlib.util
import uuid
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.platform.database.database import engine
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

pytestmark = pytest.mark.integration


async def create_task(db):
    actor = await db.scalar(
        text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
    )
    task = await db.scalar(
        text(
            "INSERT INTO internal_tasks(title,assignee_id,created_by) "
            "VALUES ('Review stock',:actor,:actor) RETURNING id"
        ),
        {"actor": actor},
    )
    return task, actor


async def test_task_schema_rejects_unknown_status_and_priority():
    async with engine.begin() as db:
        task, _ = await create_task(db)
        for statement in (
            "UPDATE internal_tasks SET status='unknown' WHERE id=:id",
            "UPDATE internal_tasks SET priority='urgent' WHERE id=:id",
            "UPDATE internal_tasks SET status='completed' WHERE id=:id",
            "UPDATE internal_tasks SET title=E' \\t\\n' WHERE id=:id",
        ):
            with pytest.raises(DBAPIError):
                async with db.begin_nested():
                    await db.execute(text(statement), {"id": task})
        row = (
            await db.execute(
                text("SELECT status,priority,version FROM internal_tasks WHERE id=:id"),
                {"id": task},
            )
        ).one()
        assert tuple(row) == ("pending", "normal", 1)


async def test_task_version_positive_and_assignee_fk():
    async with engine.begin() as db:
        task, _ = await create_task(db)
        for statement in (
            "UPDATE internal_tasks SET version=0 WHERE id=:id",
            "UPDATE internal_tasks SET assignee_id=9223372036854775807 WHERE id=:id",
        ):
            with pytest.raises(DBAPIError):
                async with db.begin_nested():
                    await db.execute(text(statement), {"id": task})


async def test_task_history_and_operation_records_are_append_only():
    async with engine.begin() as db:
        task, actor = await create_task(db)
        await db.execute(
            text(
                "INSERT INTO task_history(task_id,action,actor_id,actor_name_snapshot,new_json) "
                "VALUES (:task,'created',:actor,'Test operator','{}')"
            ),
            {"task": task, "actor": actor},
        )
        operation = uuid.uuid4()
        await db.execute(
            text(
                "INSERT INTO task_operations(operation_id,actor_id,task_id,action,request_hash,result_json) "
                "VALUES (:op,:actor,:task,'create',repeat('a',64),'{}')"
            ),
            {"op": operation, "actor": actor, "task": task},
        )
        for statement in (
            "UPDATE task_history SET action='edited' WHERE task_id=:id",
            "DELETE FROM task_history WHERE task_id=:id",
            "UPDATE task_operations SET request_hash=repeat('b',64) WHERE task_id=:id",
            "DELETE FROM task_operations WHERE task_id=:id",
        ):
            with pytest.raises(DBAPIError, match="TASK_EVIDENCE_IMMUTABLE"):
                async with db.begin_nested():
                    await db.execute(text(statement), {"id": task})
        assert (
            await db.scalar(
                text("SELECT count(*) FROM task_history WHERE task_id=:id"), {"id": task}
            )
            == 1
        )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM task_operations WHERE task_id=:id"), {"id": task}
            )
            == 1
        )


async def test_migration_keeps_evidence_and_does_not_grant_access():
    path = Path(__file__).resolve().parents[2] / "app/migrations/versions/068_internal_tasks.py"
    spec = importlib.util.spec_from_file_location("frozen_068", path)
    assert spec and spec.loader
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    async with engine.begin() as db:
        task, actor = await create_task(db)
        await db.execute(
            text(
                "INSERT INTO task_history(task_id,action,actor_id,actor_name_snapshot,new_json) "
                "VALUES (:task,'created',:actor,'Test operator','{}')"
            ),
            {"task": task, "actor": actor},
        )
        before = (
            await db.execute(
                text(
                    "SELECT access_role_id,permission_code FROM access_role_permissions ORDER BY 1,2"
                )
            )
        ).all()

        def rehearse(connection):
            with Operations.context(MigrationContext.configure(connection)):
                migration.downgrade()
                migration.upgrade()

        await db.run_sync(rehearse)
        after = (
            await db.execute(
                text(
                    "SELECT access_role_id,permission_code FROM access_role_permissions ORDER BY 1,2"
                )
            )
        ).all()
        assert after == before
        assert (
            await db.scalar(
                text("SELECT count(*) FROM task_history WHERE task_id=:id"), {"id": task}
            )
            == 1
        )
