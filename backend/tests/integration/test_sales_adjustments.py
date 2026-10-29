"""Real PostgreSQL cap, idempotency, reversal and policy serialization regressions."""

import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest
from app.modules.orders.sales_adjustments import post_sales_adjustment, reverse_adjustment
from app.modules.orders.sales_schemas import SalesAdjustmentCreate, SalesAdjustmentReversal
from app.platform.auth.policy import policy_lock
from app.platform.database.database import async_session, engine
from fastapi import HTTPException
from sqlalchemy import text

from .test_sales_attribution import identity, setup_sales

pytestmark = pytest.mark.integration


async def fixture_order():
    ids = await setup_sales()
    async with engine.begin() as db:
        order_id = await db.scalar(
            text(
                "INSERT INTO orders(order_number,buyer_id,total_amount,status,item_count) VALUES ('AT-ADJUST',:buyer,100,'delivered',1) RETURNING id"
            ),
            {"buyer": ids["buyer"]},
        )
        item_id = await db.scalar(
            text(
                "INSERT INTO order_items(order_id,product_id,quantity,unit_price,fulfilled_quantity,fulfilled_quantity_explicit,price_unit,pieces_per_unit) SELECT :order_id,id,1,100,1,true,'each',1 FROM products WHERE sku='INT-TEA' RETURNING id"
            ),
            {"order_id": order_id},
        )
    return ids, order_id, item_id


def command(item_id, **values):
    return SalesAdjustmentCreate.model_validate(
        {
            "operation_id": str(uuid4()),
            "order_item_id": item_id,
            "kind": "return",
            "selling_units_reduction": 1,
            "value_reduction": "100.00",
            "currency": "LKR",
            "reason_code": "return_confirmed",
            "reason": "Returned unit confirmed by manager",
            **values,
        }
    )


async def post(ids, order_id, body):
    async with async_session() as db:
        identity(db)
        try:
            row = await post_sales_adjustment(db, order_id, body, SimpleNamespace(id=ids["admin"]))
            await db.commit()
            return row.id
        except HTTPException as exc:
            await db.rollback()
            return exc.detail


async def test_simultaneous_last_cap_has_one_winner_and_one_atomic_audit():
    ids, order_id, item_id = await fixture_order()
    results = await asyncio.gather(
        post(ids, order_id, command(item_id)), post(ids, order_id, command(item_id))
    )
    assert sum(isinstance(result, int) for result in results) == 1
    assert "SALES_ADJUSTMENT_LIMIT_EXCEEDED" in results
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM sales_performance_adjustments")) == 1
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='sales_adjustment_created'"
                )
            )
            == 1
        )
        assert (
            await db.scalar(text("SELECT total_amount FROM orders WHERE id=:id"), {"id": order_id})
            == 100
        )
        assert (
            await db.scalar(
                text("SELECT fulfilled_quantity FROM order_items WHERE id=:id"), {"id": item_id}
            )
            == 1
        )


async def test_same_operation_race_posts_once_and_double_reversal_race_is_exact():
    ids, order_id, item_id = await fixture_order()
    body = command(item_id)
    results = await asyncio.gather(post(ids, order_id, body), post(ids, order_id, body))
    assert isinstance(results[0], int) and results[0] == results[1]

    async def reverse():
        async with async_session() as db:
            identity(db)
            try:
                row = await reverse_adjustment(
                    db,
                    order_id,
                    results[0],
                    SalesAdjustmentReversal(
                        operation_id=str(uuid4()), reason="Undo incorrectly confirmed return"
                    ),
                    SimpleNamespace(id=ids["admin"]),
                )
                await db.commit()
                return row.id
            except HTTPException as exc:
                await db.rollback()
                return exc.detail

    reversals = await asyncio.gather(reverse(), reverse())
    assert sum(isinstance(result, int) for result in reversals) == 1
    assert "SALES_ADJUSTMENT_ALREADY_REVERSED" in reversals
    async with engine.connect() as db:
        totals = (
            await db.execute(
                text(
                    "SELECT sum(selling_units_reduction),sum(value_reduction),count(*) FROM sales_performance_adjustments"
                )
            )
        ).one()
        assert tuple(totals) == (0, 0, 2)
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type IN ('sales_adjustment_created','sales_adjustment_reversed')"
                )
            )
            == 2
        )


async def test_permission_revocation_before_shared_policy_lock_denies_adjustment():
    ids, order_id, item_id = await fixture_order()
    async with async_session() as security:
        await policy_lock(security, exclusive=True)
        await security.execute(
            text(
                "UPDATE user_permission_overrides SET effect='deny' WHERE user_id=:id AND permission_code='sales.adjustments.manage'"
            ),
            {"id": ids["admin"]},
        )
        task = asyncio.create_task(post(ids, order_id, command(item_id)))
        with pytest.raises(TimeoutError):
            await asyncio.wait_for(asyncio.shield(task), 0.1)
        await security.commit()
        assert await asyncio.wait_for(task, 5) == "INSUFFICIENT_PERMISSION"
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM sales_performance_adjustments")) == 0
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='sales_adjustment_created'"
                )
            )
            == 0
        )


async def test_http_adjustment_history_caps_replay_reversal_and_denials(api_client):
    ids, order_id, item_id = await fixture_order()
    path = f"/api/v1/admin/orders/{order_id}/sales-adjustments"
    body = command(item_id)
    headers = {"Authorization": "Bearer admin-token"}
    buyer = await api_client.get(path, headers={"Authorization": "Bearer buyer-token"})
    assert buyer.status_code == 403
    bad = await api_client.post(
        path, headers=headers, json={**body.model_dump(), "selling_units_reduction": True}
    )
    assert bad.status_code == 422
    first = await api_client.post(path, headers=headers, json=body.model_dump())
    assert first.status_code == 200, first.text
    assert first.json()["value_reduction"] == "100.00"
    repeated = await api_client.post(path, headers=headers, json=body.model_dump())
    assert repeated.json() == first.json()
    history = await api_client.get(path, headers=headers)
    assert history.status_code == 200, history.text
    assert history.json()["total"] == 1
    assert history.json()["lines"][0]["remaining_value"] == "0.00"
    assert history.json()["lines"][0]["remaining_selling_units"] == 0
    reversed_row = await api_client.post(
        path + f"/{first.json()['id']}/reversal",
        headers=headers,
        json={"operation_id": str(uuid4()), "reason": "Undo incorrect manager confirmation"},
    )
    assert reversed_row.status_code == 200, reversed_row.text
    assert reversed_row.json()["value_reduction"] == "-100.00"
    history = await api_client.get(path, headers=headers)
    assert history.json()["total"] == 2
    assert history.json()["lines"][0]["remaining_value"] == "100.00"
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE user_permission_overrides SET effect='deny' WHERE user_id=:id AND permission_code='sales.adjustments.manage'"
            ),
            {"id": ids["admin"]},
        )
    denied_replay = await api_client.post(path, headers=headers, json=body.model_dump())
    assert denied_replay.status_code == 403


async def test_audit_failure_rolls_back_adjustment_insert(monkeypatch):
    from app.modules.orders import sales_adjustments

    ids, order_id, item_id = await fixture_order()

    async def fail_audit(*_args, **_kwargs):
        raise RuntimeError("Injected audit persistence failure")

    monkeypatch.setattr(sales_adjustments, "record_event", fail_audit)
    async with async_session() as db:
        identity(db)
        with pytest.raises(RuntimeError, match="Injected audit"):
            await post_sales_adjustment(
                db, order_id, command(item_id), SimpleNamespace(id=ids["admin"])
            )
        await db.rollback()
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM sales_performance_adjustments")) == 0


async def test_adjustment_operation_replays_are_scoped_to_real_actor_for_post_and_reversal(
    api_client,
):
    _, order_id, item_id = await fixture_order()
    path = f"/api/v1/admin/orders/{order_id}/sales-adjustments"
    admin = {"Authorization": "Bearer admin-token"}
    other = {"Authorization": "Bearer super-token"}
    body = command(item_id).model_dump()
    original = await api_client.post(path, headers=admin, json=body)
    assert original.status_code == 200, original.text
    forbidden = await api_client.post(path, headers=other, json=body)
    assert forbidden.status_code == 409, forbidden.text
    assert forbidden.json()["detail"] == "SALES_OPERATION_CONFLICT"
    reversal = {"operation_id": str(uuid4()), "reason": "Undo previously confirmed reduction"}
    reversal_path = path + f"/{original.json()['id']}/reversal"
    original_reversal = await api_client.post(reversal_path, headers=admin, json=reversal)
    assert original_reversal.status_code == 200, original_reversal.text
    denied = await api_client.post(reversal_path, headers=other, json=reversal)
    assert denied.status_code == 409, denied.text
    assert denied.json()["detail"] == "SALES_OPERATION_CONFLICT"
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM sales_performance_adjustments")) == 2
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type IN ('sales_adjustment_created','sales_adjustment_reversed')"
                )
            )
            == 2
        )
