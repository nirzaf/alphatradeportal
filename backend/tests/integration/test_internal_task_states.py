"""Versioned, actor-scoped task transitions with real PostgreSQL locks."""

import asyncio
from uuid import uuid4

import pytest
from app.platform.database.database import engine
from sqlalchemy import text

from . import test_internal_task_authorization as task_fixtures

pytestmark = pytest.mark.integration
task_actors = task_fixtures.task_actors
TASKS = task_fixtures.TASKS
create_body = task_fixtures.create_body


def transition(target, version=1, **changes):
    return {
        "operation_id": str(uuid4()),
        "expected_version": version,
        "to_status": target,
        **changes,
    }


async def create_assigned(api_client, actor):
    response = await api_client.post(
        TASKS, headers=actor["admin"], json=create_body(actor["staff_id"])
    )
    assert response.status_code == 200
    return response.json()["id"]


async def test_completed_reopen_requires_manager_and_reason(api_client, task_actors):
    actor = task_actors
    task = await create_assigned(api_client, actor)
    done = await api_client.post(
        f"{TASKS}/{task}/transitions", headers=actor["staff"], json=transition("completed")
    )
    assert done.status_code == 200 and done.json()["version"] == 2
    forbidden = await api_client.post(
        f"{TASKS}/{task}/transitions",
        headers=actor["staff"],
        json=transition("pending", 2, reason="Reopen this task"),
    )
    assert forbidden.status_code == 403
    no_reason = await api_client.post(
        f"{TASKS}/{task}/transitions", headers=actor["admin"], json=transition("pending", 2)
    )
    assert no_reason.status_code == 422 and no_reason.json()["code"] == "INPUT_INVALID"
    reopen = await api_client.post(
        f"{TASKS}/{task}/transitions",
        headers=actor["admin"],
        json=transition("pending", 2, reason="Reopen for another review"),
    )
    assert reopen.status_code == 200 and reopen.json()["version"] == 3
    async with engine.connect() as db:
        row = (
            await db.execute(
                text("SELECT status,completed_at,completed_by FROM internal_tasks WHERE id=:id"),
                {"id": int(task)},
            )
        ).one()
        assert tuple(row) == ("pending", None, None)
        history = (
            await db.execute(
                text(
                    "SELECT previous_json,new_json FROM task_history WHERE task_id=:id AND action='transitioned' ORDER BY id"
                ),
                {"id": int(task)},
            )
        ).all()
        assert len(history) == 2
        assert history[0].new_json["status"] == "completed"
        assert history[1].previous_json["completed_by"] == str(actor["staff_id"])
        assert history[1].previous_json["completed_at"] is not None
        assert history[1].new_json["completed_at"] is None


async def test_state_noop_has_no_extra_audit_and_stale_noop_conflicts(api_client, task_actors):
    actor = task_actors
    task = await create_assigned(api_client, actor)
    body = transition("pending")
    first = await api_client.post(f"{TASKS}/{task}/transitions", headers=actor["staff"], json=body)
    replay = await api_client.post(f"{TASKS}/{task}/transitions", headers=actor["staff"], json=body)
    assert first.status_code == replay.status_code == 200
    assert first.json()["outcome"] == "noop" and replay.json()["replayed"] is True
    stale = await api_client.post(
        f"{TASKS}/{task}/transitions", headers=actor["staff"], json=transition("pending", 2)
    )
    assert stale.status_code == 409 and stale.json()["code"] == "VERSION_CONFLICT"
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM task_history WHERE task_id=:id"), {"id": int(task)}
            )
            == 1
        )
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='internal_task_transitioned'"
                )
            )
            == 0
        )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM task_operations WHERE task_id=:id"), {"id": int(task)}
            )
            == 2
        )


async def test_simultaneous_reassign_and_staff_complete_rechecks_owner(api_client, task_actors):
    actor = task_actors
    task = await create_assigned(api_client, actor)
    reassignment = {
        "expected_version": 1,
        "assignee_id": str(actor["admin_id"]),
        "reason": "Reassigning the task",
    }
    changed, completed = await asyncio.gather(
        api_client.patch(f"{TASKS}/{task}", headers=actor["admin"], json=reassignment),
        api_client.post(
            f"{TASKS}/{task}/transitions", headers=actor["staff"], json=transition("completed")
        ),
    )
    assert sorted([changed.status_code, completed.status_code])[0] == 200
    assert sum(response.status_code == 200 for response in (changed, completed)) == 1
    assert changed.status_code in {200, 409} and completed.status_code in {200, 404, 409}
    async with engine.connect() as db:
        row = (
            await db.execute(
                text(
                    "SELECT assignee_id,status,completed_by,version FROM internal_tasks WHERE id=:id"
                ),
                {"id": int(task)},
            )
        ).one()
        assert row.version == 2
        if row.status == "completed":
            assert row.assignee_id == actor["staff_id"] and row.completed_by == actor["staff_id"]
        else:
            assert row.assignee_id == actor["admin_id"] and row.completed_by is None


async def test_replay_after_reassignment_cannot_reveal_old_receipt(api_client, task_actors):
    actor = task_actors
    task = await create_assigned(api_client, actor)
    body = transition("in_progress")
    assert (
        await api_client.post(f"{TASKS}/{task}/transitions", headers=actor["staff"], json=body)
    ).status_code == 200
    update = {
        "expected_version": 2,
        "assignee_id": str(actor["admin_id"]),
        "reason": "Reassigning the task",
    }
    assert (
        await api_client.patch(f"{TASKS}/{task}", headers=actor["admin"], json=update)
    ).status_code == 200
    response = await api_client.post(
        f"{TASKS}/{task}/transitions", headers=actor["staff"], json=body
    )
    assert response.status_code == 404


async def test_transition_replay_returns_original_receipt_after_later_change(
    api_client, task_actors
):
    actor = task_actors
    task = await create_assigned(api_client, actor)
    first_body = transition("in_progress")
    first = await api_client.post(
        f"{TASKS}/{task}/transitions", headers=actor["staff"], json=first_body
    )
    assert first.status_code == 200
    later = await api_client.post(
        f"{TASKS}/{task}/transitions",
        headers=actor["staff"],
        json=transition("blocked", 2, reason="Waiting for information"),
    )
    assert later.status_code == 200 and later.json()["version"] == 3
    replay = await api_client.post(
        f"{TASKS}/{task}/transitions", headers=actor["staff"], json=first_body
    )
    assert replay.status_code == 200
    assert replay.json() == first.json() | {"replayed": True}
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM task_history WHERE task_id=:id"), {"id": int(task)}
            )
            == 3
        )


async def test_revoked_update_permission_denies_transition_replay(api_client, task_actors):
    actor = task_actors
    task = await create_assigned(api_client, actor)
    body = transition("in_progress")
    assert (
        await api_client.post(f"{TASKS}/{task}/transitions", headers=actor["staff"], json=body)
    ).status_code == 200
    async with engine.begin() as db:
        await db.execute(
            text(
                "DELETE FROM access_role_permissions WHERE access_role_id=:role AND permission_code='tasks.update'"
            ),
            {"role": actor["staff_role"]},
        )
    response = await api_client.post(
        f"{TASKS}/{task}/transitions", headers=actor["staff"], json=body
    )
    assert response.status_code == 403


async def test_transition_audit_failure_rolls_back_everything(api_client, task_actors, monkeypatch):
    actor = task_actors
    task = await create_assigned(api_client, actor)

    async def fail_audit(*_args, **_kwargs):
        raise RuntimeError("synthetic audit failure")

    monkeypatch.setattr("app.modules.tasks.service.record_event", fail_audit)
    response = await api_client.post(
        f"{TASKS}/{task}/transitions", headers=actor["staff"], json=transition("completed")
    )
    assert response.status_code == 500
    async with engine.connect() as db:
        row = (
            await db.execute(
                text(
                    "SELECT status,version,completed_at,completed_by FROM internal_tasks WHERE id=:id"
                ),
                {"id": int(task)},
            )
        ).one()
        assert tuple(row) == ("pending", 1, None, None)
        assert (
            await db.scalar(
                text("SELECT count(*) FROM task_history WHERE task_id=:id"), {"id": int(task)}
            )
            == 1
        )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM task_operations WHERE task_id=:id"), {"id": int(task)}
            )
            == 1
        )


async def test_block_reason_required_and_task_completion_does_not_mutate_order_or_stock(
    api_client, task_actors
):
    actor = task_actors
    task = await create_assigned(api_client, actor)
    async with engine.connect() as db:
        products_before = (
            await db.execute(
                text("SELECT id,stock,reserved_stock,non_sellable_stock FROM products ORDER BY id")
            )
        ).all()
        orders_before = (await db.execute(text("SELECT id,status FROM orders ORDER BY id"))).all()
        balances_before = (
            await db.execute(
                text(
                    "SELECT product_id,location_id,on_hand,reserved,non_sellable,picked FROM inventory_balances ORDER BY product_id,location_id"
                )
            )
        ).all()
    invalid = await api_client.post(
        f"{TASKS}/{task}/transitions", headers=actor["staff"], json=transition("blocked")
    )
    assert invalid.status_code == 422 and invalid.json()["code"] == "INPUT_INVALID"
    result = await api_client.post(
        f"{TASKS}/{task}/transitions", headers=actor["staff"], json=transition("completed")
    )
    assert result.status_code == 200
    async with engine.connect() as db:
        assert (
            await db.execute(
                text("SELECT id,stock,reserved_stock,non_sellable_stock FROM products ORDER BY id")
            )
        ).all() == products_before
        assert (
            await db.execute(text("SELECT id,status FROM orders ORDER BY id"))
        ).all() == orders_before
        assert (
            await db.execute(
                text(
                    "SELECT product_id,location_id,on_hand,reserved,non_sellable,picked FROM inventory_balances ORDER BY product_id,location_id"
                )
            )
        ).all() == balances_before


async def test_history_and_allowed_actions_follow_current_ownership_and_permissions(
    api_client, task_actors
):
    actor = task_actors
    task = await create_assigned(api_client, actor)
    own = await api_client.get(f"{TASKS}/{task}", headers=actor["staff"])
    assert own.status_code == 200
    assert set(own.json()["allowed_transitions"]) == {"in_progress", "blocked", "completed"}
    done = await api_client.post(
        f"{TASKS}/{task}/transitions", headers=actor["staff"], json=transition("completed")
    )
    assert done.status_code == 200
    staff_view = await api_client.get(f"{TASKS}/{task}", headers=actor["staff"])
    manager_view = await api_client.get(f"{TASKS}/{task}", headers=actor["admin"])
    assert staff_view.json()["allowed_transitions"] == []
    assert manager_view.json()["allowed_transitions"] == ["pending"]
    history = await api_client.get(f"{TASKS}/{task}/history", headers=actor["staff"])
    assert history.status_code == 200 and history.headers["cache-control"] == "private, no-store"
    rows = history.json()["rows"]
    assert len(rows) == 2 and rows[0]["status"] == "completed"
    assert set(rows[0]) == {
        "id",
        "action",
        "actor_name",
        "previous_status",
        "status",
        "reason",
        "created_at",
    }
    assert "Synthetic task details" not in history.text and "assignee_id" not in history.text
    other = await api_client.post(
        TASKS, headers=actor["admin"], json=create_body(actor["admin_id"])
    )
    assert (
        await api_client.get(f"{TASKS}/{other.json()['id']}/history", headers=actor["staff"])
    ).status_code == 404
    async with engine.begin() as db:
        await db.execute(
            text(
                "DELETE FROM access_role_permissions WHERE access_role_id=:role AND permission_code='tasks.update'"
            ),
            {"role": actor["staff_role"]},
        )
    assert (await api_client.get(f"{TASKS}/{task}", headers=actor["staff"])).json()[
        "allowed_transitions"
    ] == []
