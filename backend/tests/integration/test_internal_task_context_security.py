"""Context links never convey owning-domain authority."""

import asyncio
from uuid import uuid4

import pytest
from app.platform.auth.policy import policy_lock
from app.platform.database.database import engine
from sqlalchemy import text

from .test_internal_task_authorization import TASKS, create_body, wait_for_advisory_waiter
from .test_internal_task_authorization import task_actors as task_actors
from .test_internal_task_context_schema import task_and_targets

pytestmark = pytest.mark.integration


@pytest.fixture
def context_actors(request):
    return request.getfixturevalue("task_actors")


async def grant(role, *permissions):
    if "catalog.read" in permissions:
        permissions = (*permissions, "inventory.read")
    async with engine.begin() as db:
        for permission in permissions:
            await db.execute(
                text(
                    "INSERT INTO access_role_permissions(access_role_id,permission_code) VALUES (:role,:permission) ON CONFLICT DO NOTHING"
                ),
                {"role": role, "permission": permission},
            )


def context_body(**values):
    return {
        "operation_id": str(uuid4()),
        "expected_version": 1,
        "reason": "Link a relevant record",
        **values,
    }


async def create(api, actors, assignee):
    response = await api.post(TASKS, headers=actors["admin"], json=create_body(assignee))
    assert response.status_code == 200, response.text
    return response.json()["id"]


async def test_catalog_staff_task_cannot_leak_order_identity(api_client, context_actors):
    actors = context_actors
    await grant(actors["admin_role"], "orders.read")
    async with engine.begin() as db:
        ids = await task_and_targets(db)
    task = await create(api_client, actors, actors["staff_id"])
    response = await api_client.put(
        f"{TASKS}/{task}/context",
        headers=actors["admin"],
        json=context_body(order_id=str(ids["order"])),
    )
    assert response.status_code == 403
    assert response.json()["code"] == "TASK_CONTEXT_FORBIDDEN"
    assert "TASK-CONTEXT" not in response.text
    assert (await api_client.get(f"{TASKS}/{task}", headers=actors["staff"])).json()["context"][
        "order"
    ] is None


async def test_context_read_redacted_after_owning_permission_revoked(api_client, context_actors):
    actors = context_actors
    await grant(actors["admin_role"], "catalog.read")
    await grant(actors["staff_role"], "catalog.read")
    async with engine.begin() as db:
        ids = await task_and_targets(db)
    task = await create(api_client, actors, actors["staff_id"])
    body = context_body(product_id=str(ids["product"]))
    response = await api_client.put(f"{TASKS}/{task}/context", headers=actors["admin"], json=body)
    assert response.status_code == 200, response.text
    assert (
        await api_client.put(f"{TASKS}/{task}/context", headers=actors["admin"], json=body)
    ).json()["replayed"] is True
    visible = await api_client.get(f"{TASKS}/{task}", headers=actors["staff"])
    assert visible.json()["context"]["product"] == {
        "restricted": False,
        "id": str(ids["product"]),
        "name": "Context product",
    }
    async with engine.begin() as db:
        await db.execute(
            text(
                "DELETE FROM access_role_permissions WHERE access_role_id=:role AND permission_code='catalog.read'"
            ),
            {"role": actors["staff_role"]},
        )
    hidden = await api_client.get(f"{TASKS}/{task}", headers=actors["staff"])
    assert hidden.status_code == 200
    assert hidden.json()["context"]["product"] == {"restricted": True}
    assert "Context product" not in hidden.text
    listing = await api_client.get(TASKS, headers=actors["staff"])
    assert listing.json()["rows"][0]["context"]["product"] == {"restricted": True}


async def test_reassignment_to_context_ineligible_staff_fails_atomically(
    api_client, context_actors
):
    actors = context_actors
    await grant(actors["admin_role"], "orders.read")
    async with engine.begin() as db:
        ids = await task_and_targets(db)
    task = await create(api_client, actors, actors["admin_id"])
    linked = await api_client.put(
        f"{TASKS}/{task}/context",
        headers=actors["admin"],
        json=context_body(order_id=str(ids["order"])),
    )
    assert linked.status_code == 200, linked.text
    result = await api_client.patch(
        f"{TASKS}/{task}",
        headers=actors["admin"],
        json={
            "expected_version": 2,
            "assignee_id": str(actors["staff_id"]),
            "reason": "Reassign this task",
        },
    )
    assert (
        result.status_code == 409 and result.json()["code"] == "TASK_CONTEXT_REASSIGNMENT_BLOCKED"
    )
    async with engine.connect() as db:
        row = (
            await db.execute(
                text("SELECT assignee_id,order_id,version FROM internal_tasks WHERE id=:id"),
                {"id": int(task)},
            )
        ).one()
        assert tuple(row) == (actors["admin_id"], ids["order"], 2)


async def test_product_not_in_linked_order_rejected(api_client, context_actors):
    actors = context_actors
    await grant(actors["admin_role"], "orders.read", "catalog.read")
    async with engine.begin() as db:
        ids = await task_and_targets(db)
    task = await create(api_client, actors, actors["admin_id"])
    result = await api_client.put(
        f"{TASKS}/{task}/context",
        headers=actors["admin"],
        json=context_body(order_id=str(ids["order"]), product_id=str(ids["product"])),
    )
    assert result.status_code == 422 and result.json()["code"] == "TASK_CONTEXT_MISMATCH"
    async with engine.connect() as db:
        row = (
            await db.execute(
                text("SELECT order_id,product_id,version FROM internal_tasks WHERE id=:id"),
                {"id": int(task)},
            )
        ).one()
        assert tuple(row) == (None, None, 1)


async def test_task_link_does_not_grant_order_mutation(api_client, context_actors):
    actors = context_actors
    await grant(actors["admin_role"], "orders.read")
    async with engine.begin() as db:
        ids = await task_and_targets(db)
    task = await create(api_client, actors, actors["admin_id"])
    result = await api_client.put(
        f"{TASKS}/{task}/context",
        headers=actors["admin"],
        json=context_body(order_id=str(ids["order"])),
    )
    assert result.status_code == 200, result.text
    # The task grant does not authorize an owning-domain write.
    denied = await api_client.post(
        f"/api/v1/admin/orders/{ids['order']}/approve", headers=actors["admin"]
    )
    assert denied.status_code == 403
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT status FROM orders WHERE id=:id"), {"id": ids["order"]})
            == "submitted"
        )


async def test_context_changes_replay_remove_and_retain_private_audit(api_client, context_actors):
    actors = context_actors
    await grant(actors["admin_role"], "orders.read", "catalog.read")
    async with engine.begin() as db:
        ids = await task_and_targets(db)
        await db.execute(
            text(
                "INSERT INTO order_items(order_id,product_id,quantity,unit_price,fulfilled_quantity) VALUES (:order,:product,1,1,0)"
            ),
            ids,
        )
    task = await create(api_client, actors, actors["admin_id"])
    linked_body = context_body(order_id=str(ids["order"]), product_id=str(ids["product"]))
    linked = await api_client.put(
        f"{TASKS}/{task}/context", headers=actors["admin"], json=linked_body
    )
    assert linked.status_code == 200, linked.text
    assert linked.json()["version"] == 2
    changed = await api_client.put(
        f"{TASKS}/{task}/context",
        headers=actors["admin"],
        json=context_body(expected_version=2, order_id=None),
    )
    assert changed.status_code == 200 and changed.json()["version"] == 3
    restored_receipt = await api_client.put(
        f"{TASKS}/{task}/context", headers=actors["admin"], json=linked_body
    )
    assert restored_receipt.status_code == 200
    assert restored_receipt.json()["replayed"] is True and restored_receipt.json()["version"] == 2
    detail = await api_client.get(f"{TASKS}/{task}", headers=actors["admin"])
    assert detail.json()["context"]["order"] is None
    assert detail.json()["context"]["product"]["id"] == str(ids["product"])
    async with engine.connect() as db:
        history = (
            await db.execute(
                text(
                    "SELECT previous_json,new_json FROM task_history WHERE task_id=:id AND action='context_changed' ORDER BY id"
                ),
                {"id": int(task)},
            )
        ).all()
        assert len(history) == 2
        assert history[0].new_json["order_id"] == str(ids["order"])
        assert history[1].previous_json["product_id"] == str(ids["product"])
        assert history[1].new_json["order_id"] is None
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='internal_task_context_changed' AND target_id=:id"
                ),
                {"id": task},
            )
            == 2
        )


async def test_missing_or_archived_new_context_is_rejected(api_client, context_actors):
    actors = context_actors
    await grant(actors["admin_role"], "catalog.read")
    async with engine.begin() as db:
        ids = await task_and_targets(db)
        await db.execute(text("UPDATE products SET active=false WHERE id=:product"), ids)
    task = await create(api_client, actors, actors["admin_id"])
    for reference in (str(ids["product"]), "9223372036854775807"):
        result = await api_client.put(
            f"{TASKS}/{task}/context",
            headers=actors["admin"],
            json=context_body(product_id=reference),
        )
        assert result.status_code == 404 and result.json()["code"] == "RESOURCE_NOT_FOUND"


async def test_permission_revocation_while_waiting_prevents_context_write(
    api_client, context_actors
):
    actors = context_actors
    await grant(actors["admin_role"], "catalog.read")
    await grant(actors["staff_role"], "catalog.read")
    async with engine.begin() as db:
        ids = await task_and_targets(db)
    task = await create(api_client, actors, actors["staff_id"])
    async with engine.connect() as db:
        transaction = await db.begin()
        await policy_lock(db, exclusive=True)
        pending = asyncio.create_task(
            api_client.put(
                f"{TASKS}/{task}/context",
                headers=actors["admin"],
                json=context_body(product_id=str(ids["product"])),
            )
        )
        await wait_for_advisory_waiter(db)
        await db.execute(
            text(
                "DELETE FROM access_role_permissions WHERE access_role_id=:role AND permission_code='catalog.read'"
            ),
            {"role": actors["staff_role"]},
        )
        await transaction.commit()
    response = await asyncio.wait_for(pending, timeout=10)
    assert response.status_code == 403 and response.json()["code"] == "TASK_CONTEXT_FORBIDDEN"
    async with engine.connect() as db:
        row = (
            await db.execute(
                text("SELECT product_id,version FROM internal_tasks WHERE id=:id"),
                {"id": int(task)},
            )
        ).one()
        assert tuple(row) == (None, 1)
