"""Real foreign-key and archival behavior of task context slots."""

import pytest
from app.platform.database.database import engine
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

pytestmark = pytest.mark.integration


async def task_and_targets(db):
    actor = await db.scalar(
        text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
    )
    buyer = await db.scalar(
        text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
    )
    task = await db.scalar(
        text(
            "INSERT INTO internal_tasks(title,assignee_id,created_by) VALUES ('Review',:actor,:actor) RETURNING id"
        ),
        {"actor": actor},
    )
    order = await db.scalar(
        text(
            "INSERT INTO orders(order_number,buyer_id,total_amount,item_count,status,currency) VALUES ('TASK-CONTEXT',:buyer,0,0,'submitted','LKR') RETURNING id"
        ),
        {"buyer": buyer},
    )
    product = await db.scalar(
        text(
            "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,active) VALUES ('TASK-CONTEXT','Context product','GENERAL HOUSEHOLDS','','case',1,0,0,1,1,true) RETURNING id"
        )
    )
    location = await db.scalar(
        text(
            "INSERT INTO inventory_locations(kind,code,name) VALUES ('warehouse','TASKCONTEXT','Context location') RETURNING id"
        )
    )
    return {"task": task, "order": order, "product": product, "location": location}


async def test_task_context_uses_real_fk_and_rejects_invalid_ids():
    async with engine.begin() as db:
        ids = await task_and_targets(db)
        for column in ("order_id", "product_id", "location_id"):
            with pytest.raises(DBAPIError):
                async with db.begin_nested():
                    await db.execute(
                        text(
                            f"UPDATE internal_tasks SET {column}=9223372036854775807 WHERE id=:task"
                        ),
                        ids,
                    )
        await db.execute(
            text(
                "UPDATE internal_tasks SET order_id=:order,product_id=:product,location_id=:location WHERE id=:task"
            ),
            ids,
        )
        for table, key in (
            ("orders", "order"),
            ("products", "product"),
            ("inventory_locations", "location"),
        ):
            with pytest.raises(DBAPIError, match="internal_tasks"):
                async with db.begin_nested():
                    await db.execute(text(f"DELETE FROM {table} WHERE id=:{key}"), ids)


async def test_archive_preserves_historical_context():
    async with engine.begin() as db:
        ids = await task_and_targets(db)
        await db.execute(
            text(
                "UPDATE internal_tasks SET product_id=:product,location_id=:location WHERE id=:task"
            ),
            ids,
        )
        await db.execute(text("UPDATE products SET active=false WHERE id=:product"), ids)
        await db.execute(
            text(
                "UPDATE inventory_locations SET active=false,version=version+1 WHERE id=:location"
            ),
            ids,
        )
        row = (
            await db.execute(
                text("SELECT product_id,location_id FROM internal_tasks WHERE id=:task"), ids
            )
        ).one()
        assert tuple(row) == (ids["product"], ids["location"])


async def test_duplicate_context_slot_cannot_exist():
    async with engine.connect() as db:
        rows = (
            (
                await db.execute(
                    text(
                        "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='internal_tasks' AND column_name IN ('order_id','product_id','location_id')"
                    )
                )
            )
            .scalars()
            .all()
        )
        assert sorted(rows) == ["location_id", "order_id", "product_id"]


async def test_empty_context_is_valid():
    async with engine.begin() as db:
        ids = await task_and_targets(db)
        row = (
            await db.execute(
                text("SELECT order_id,product_id,location_id FROM internal_tasks WHERE id=:task"),
                ids,
            )
        ).one()
        assert tuple(row) == (None, None, None)
