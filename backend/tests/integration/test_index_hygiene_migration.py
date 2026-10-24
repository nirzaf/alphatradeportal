"""Migration 057 drops only provably redundant indexes and is reversible."""

import importlib

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.platform.database.database import engine
from sqlalchemy import text

pytestmark = pytest.mark.integration

migration = importlib.import_module("app.migrations.versions.057_index_hygiene")
NAMES = (*migration.REDUNDANT_INDEXES, *migration.AUDIT_SORT_INDEXES)


async def run_migration(connection, step) -> None:
    def run(sync_connection):
        context = MigrationContext.configure(sync_connection)
        with Operations.context(context), context.begin_transaction():
            step()

    await connection.run_sync(run)


async def index_definitions(connection) -> dict[str, str]:
    rows = await connection.execute(
        text(
            "SELECT indexname, indexdef FROM pg_indexes "
            "WHERE schemaname = 'public' AND indexname = ANY(:names)"
        ),
        {"names": list(NAMES)},
    )
    definitions = {name: definition for name, definition in rows}
    await connection.commit()
    return definitions


async def test_index_hygiene_migration_round_trips_and_refuses_unsafe_drops():
    async with engine.connect() as connection:
        try:
            assert set(await index_definitions(connection)) == set(migration.AUDIT_SORT_INDEXES)

            await run_migration(connection, migration.downgrade)
            assert set(await index_definitions(connection)) == set(migration.REDUNDANT_INDEXES)

            # A unique index under a redundant name enforces something: keep it.
            await connection.execute(text("DROP INDEX ix_products_sku"))
            await connection.execute(text("CREATE UNIQUE INDEX ix_products_sku ON products (sku)"))
            await connection.commit()
            with pytest.raises(RuntimeError, match=r"\['ix_products_sku'\]"):
                await run_migration(connection, migration.upgrade)
            assert set(await index_definitions(connection)) == set(migration.REDUNDANT_INDEXES)

            await connection.execute(text("DROP INDEX ix_products_sku"))
            await connection.execute(text("CREATE INDEX ix_products_sku ON products (sku)"))
            await connection.commit()
            await run_migration(connection, migration.upgrade)
            definitions = await index_definitions(connection)
            assert set(definitions) == set(migration.AUDIT_SORT_INDEXES)
            assert definitions["ix_audit_events_created_id"].endswith(
                "ON public.audit_events USING btree (created_at DESC, id DESC)"
            )
        finally:
            await connection.rollback()
            await connection.execute(text("DROP INDEX IF EXISTS ix_products_sku"))
            await connection.commit()
            await run_migration(connection, migration.upgrade)
