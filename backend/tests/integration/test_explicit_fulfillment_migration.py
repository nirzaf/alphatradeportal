"""Migration 058 preserves legacy fulfillment values and marks their intent."""

import importlib
import uuid

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.platform.database.database import engine
from sqlalchemy import text

pytestmark = pytest.mark.integration


async def test_explicit_fulfillment_migration_distinguishes_legacy_zeroes():
    migration = importlib.import_module("app.migrations.versions.058_explicit_fulfillment")
    schema = f"explicit_fulfillment_{uuid.uuid4().hex}"

    async with engine.connect() as connection:
        transaction = await connection.begin()
        try:
            await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            await connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
            await connection.execute(
                text(
                    "CREATE TABLE order_items ("
                    "id integer PRIMARY KEY, fulfilled_quantity integer NOT NULL)"
                )
            )
            await connection.execute(
                text("INSERT INTO order_items (id, fulfilled_quantity) VALUES (1, 0), (2, 4)")
            )

            def run_upgrade(sync_connection):
                with Operations.context(MigrationContext.configure(sync_connection)):
                    migration.upgrade()

            await connection.run_sync(run_upgrade)

            rows = (
                await connection.execute(
                    text(
                        "SELECT id, fulfilled_quantity, fulfilled_quantity_explicit "
                        "FROM order_items ORDER BY id"
                    )
                )
            ).all()
            assert [tuple(row) for row in rows] == [(1, 0, False), (2, 4, True)]

            await connection.execute(
                text("INSERT INTO order_items (id, fulfilled_quantity) VALUES (3, 0)")
            )
            assert (
                await connection.execute(
                    text("SELECT fulfilled_quantity_explicit FROM order_items WHERE id = 3")
                )
            ).scalar_one() is False
        finally:
            await transaction.rollback()
