"""Real PostgreSQL checks for retained and actor-owned catalog previews."""

import importlib.util
import uuid
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.modules.catalog.import_plan_store import (
    canonical_plan_hash,
    read_actor_plan,
    store_change_plan,
)
from app.platform.database.database import engine
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

pytestmark = pytest.mark.integration


async def actor(db, subject="integration-admin"):
    return await db.scalar(
        text("SELECT id FROM portal_users WHERE auth_user_id=:subject"), {"subject": subject}
    )


def rows():
    return [
        {
            "row_number": 2,
            "action": "create",
            "resolved_sku": "QA-SKU",
            "intended_json": {"name": "Example"},
            "diff_json": {},
            "errors_json": [],
        }
    ]


async def create(db, owner, *, data=None):
    return await store_change_plan(
        db,
        actor_id=owner,
        kind="import",
        source_hash="a" * 64,
        options={"mode": "create_only"},
        rows=data or rows(),
    )


async def test_plan_rows_are_immutable_after_creation():
    async with AsyncSession(engine) as db:
        owner = await actor(db)
        plan = await create(db, owner)
        identity = plan.id
        await db.commit()
    for sql in (
        "UPDATE catalog_change_plan_rows SET intended_json='{}' WHERE plan_id=:id",
        "DELETE FROM catalog_change_plan_rows WHERE plan_id=:id",
        "UPDATE catalog_change_plans SET plan_hash=repeat('b',64) WHERE id=:id",
    ):
        async with engine.connect() as db:
            transaction = await db.begin()
            with pytest.raises(DBAPIError, match="IMMUTABLE"):
                await db.execute(text(sql), {"id": identity})
            await transaction.rollback()


async def test_plan_actor_isolation():
    async with AsyncSession(engine) as db:
        owner, other = await actor(db), await actor(db, "integration-super")
        plan = await create(db, owner)
        assert await read_actor_plan(db, actor_id=owner, plan_id=plan.id)
        assert await read_actor_plan(db, actor_id=other, plan_id=plan.id) is None
        await db.commit()


async def test_plan_expiry_does_not_delete_committed_history():
    async with AsyncSession(engine) as db:
        owner = await actor(db)
        plan = await create(db, owner)
        identity = plan.id
        await db.execute(
            text(
                "UPDATE catalog_change_plans SET status='committed',commit_operation_id=:op,commit_request_hash=repeat('c',64),committed_at=now(),result_json='{}' WHERE id=:id"
            ),
            {"id": identity, "op": uuid.uuid4()},
        )
        await db.commit()
    async with engine.connect() as db:
        transaction = await db.begin()
        with pytest.raises(DBAPIError, match="IMMUTABLE"):
            await db.execute(
                text("DELETE FROM catalog_change_plans WHERE id=:id"), {"id": identity}
            )
        await transaction.rollback()


async def test_plan_count_and_payload_caps():
    async with AsyncSession(engine) as db:
        owner = await actor(db)
        for _ in range(10):
            await create(db, owner)
        await db.commit()
        with pytest.raises(HTTPException) as exc:
            await create(db, owner)
        assert exc.value.status_code == 409
        oversized = rows()
        oversized[0]["intended_json"] = {"name": "x" * (16 * 1024 * 1024)}
        with pytest.raises(HTTPException) as exc:
            await create(db, owner, data=oversized)
        assert exc.value.status_code == 413
        private = rows()
        private[0]["intended_json"] = {"email": "example@example.test"}
        with pytest.raises(HTTPException) as exc:
            await create(db, owner, data=private)
        assert exc.value.status_code == 422


async def test_067_migration_preserves_catalog():
    path = (
        Path(__file__).resolve().parents[2] / "app/migrations/versions/067_catalog_change_plans.py"
    )
    spec = importlib.util.spec_from_file_location("frozen_067", path)
    assert spec and spec.loader
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    async with AsyncSession(engine) as db:
        owner = await actor(db)
        plan = await create(db, owner)
        identity = plan.id
        before = (await db.execute(text("SELECT to_jsonb(p) FROM products p ORDER BY id"))).all()
        await db.commit()
        async with engine.begin() as connection:

            def rehearse(sync_connection):
                with Operations.context(MigrationContext.configure(sync_connection)):
                    migration.downgrade()
                    migration.upgrade()

            await connection.run_sync(rehearse)
            after = (
                await connection.execute(text("SELECT to_jsonb(p) FROM products p ORDER BY id"))
            ).all()
            assert after == before
            assert (
                await connection.scalar(
                    text("SELECT count(*) FROM catalog_change_plan_rows WHERE plan_id=:id"),
                    {"id": identity},
                )
                == 1
            )


async def test_incomplete_plan_cannot_commit():
    async with engine.connect() as db:
        transaction = await db.begin()
        owner = await actor(db)
        await db.execute(
            text(
                "INSERT INTO catalog_change_plans(actor_id,kind,source_hash,plan_hash,options_json,row_count,error_count,expires_at) VALUES(:owner,'import',repeat('a',64),repeat('b',64),'{}',1,0,now()+interval '24 hours')"
            ),
            {"owner": owner},
        )
        with pytest.raises(DBAPIError, match="CATALOG_PLAN_INCOMPLETE"):
            await transaction.commit()


async def test_expired_preview_can_be_purged_with_rows():
    async with engine.begin() as db:
        owner = await actor(db)
        identity = await db.scalar(
            text(
                "INSERT INTO catalog_change_plans(actor_id,kind,source_hash,plan_hash,options_json,row_count,error_count,created_at,expires_at) VALUES(:owner,'import',repeat('a',64),repeat('b',64),'{}',1,0,now()-interval '2 days',now()-interval '1 day') RETURNING id"
            ),
            {"owner": owner},
        )
        await db.execute(
            text(
                "INSERT INTO catalog_change_plan_rows(plan_id,row_number,action,intended_json,diff_json) VALUES(:id,1,'invalid','{}','{}')"
            ),
            {"id": identity},
        )
        await db.execute(
            text("DELETE FROM catalog_change_plans WHERE id=:id AND actor_id=:owner"),
            {"id": identity, "owner": owner},
        )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM catalog_change_plan_rows WHERE plan_id=:id"),
                {"id": identity},
            )
            == 0
        )


async def test_pre_067_upgrade_preserves_existing_catalog():
    path = (
        Path(__file__).resolve().parents[2] / "app/migrations/versions/067_catalog_change_plans.py"
    )
    spec = importlib.util.spec_from_file_location("frozen_067_pre_upgrade", path)
    assert spec and spec.loader
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    async with engine.connect() as db:
        transaction = await db.begin()
        try:
            await db.execute(
                text(
                    "ALTER TABLE stock_adjustment_requests DROP CONSTRAINT fk_adjustment_source_plan"
                )
            )
            await db.execute(text("DROP TABLE catalog_change_plan_rows"))
            await db.execute(text("DROP TABLE catalog_change_plans"))
            before = (
                await db.execute(text("SELECT to_jsonb(p) FROM products p ORDER BY id"))
            ).all()

            def upgrade(connection):
                with Operations.context(MigrationContext.configure(connection)):
                    migration.upgrade()

            await db.run_sync(upgrade)
            assert (
                await db.execute(text("SELECT to_jsonb(p) FROM products p ORDER BY id"))
            ).all() == before
            assert await db.scalar(text("SELECT count(*) FROM catalog_change_plans")) == 0
        finally:
            await transaction.rollback()


async def test_plan_hash_reconstructs_from_stored_rows():
    async with AsyncSession(engine) as db:
        owner = await actor(db)
        input_rows = rows() + [
            {"row_number": 1, "action": "unchanged", "intended_json": {}, "diff_json": {}}
        ]
        plan = await create(db, owner, data=input_rows)
        records = (
            (
                await db.execute(
                    text(
                        "SELECT row_number,source_row_number,action,product_id,resolved_sku,expected_updated_at,expected_inventory_unit_version,intended_json,diff_json,errors_json FROM catalog_change_plan_rows WHERE plan_id=:id ORDER BY row_number"
                    ),
                    {"id": plan.id},
                )
            )
            .mappings()
            .all()
        )
        assert (
            canonical_plan_hash(owner, plan.kind, plan.options_json, [dict(row) for row in records])
            == plan.plan_hash
        )
        await db.commit()


async def test_plan_limit_is_serialized_between_concurrent_transactions():
    import asyncio

    async with AsyncSession(engine) as db:
        owner = await actor(db)
        for _ in range(9):
            await create(db, owner)
        await db.commit()

    async def attempt():
        async with AsyncSession(engine) as db:
            try:
                await create(db, owner)
                await db.commit()
                return 201
            except HTTPException as exc:
                await db.rollback()
                return exc.status_code

    assert sorted(await asyncio.gather(attempt(), attempt())) == [201, 409]
