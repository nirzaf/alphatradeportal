"""Promotion migration snapshots and fences existing unreviewed campaign data."""

import importlib
import uuid

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.platform.database.database import engine
from sqlalchemy import text

pytestmark = pytest.mark.integration


async def _run_migration(connection, step) -> None:
    def run(sync_connection):
        context = MigrationContext.configure(sync_connection)
        with Operations.context(context), context.begin_transaction():
            step()

    await connection.run_sync(run)


async def test_promotion_migration_preserves_legacy_values_and_stops_unreviewed_jobs():
    migration = importlib.import_module("app.migrations.versions.072_promotion_approvals")
    schema = f"promotion_migration_{uuid.uuid4().hex}"

    async with engine.connect() as connection:
        transaction = await connection.begin()
        try:
            await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            await connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
            await connection.execute(text("CREATE TABLE portal_users (id BIGINT PRIMARY KEY)"))
            await connection.execute(
                text("CREATE TABLE products (id BIGINT PRIMARY KEY, active BOOLEAN NOT NULL)")
            )
            await connection.execute(
                text(
                    "CREATE TABLE system_settings (key VARCHAR(80) PRIMARY KEY, value JSON NOT NULL)"
                )
            )
            await connection.execute(
                text(
                    "CREATE TABLE campaign_jobs ("
                    "id VARCHAR(36) PRIMARY KEY, status VARCHAR(20) NOT NULL, "
                    "completed_at TIMESTAMPTZ, locked_until TIMESTAMPTZ, lock_token VARCHAR(36), "
                    "last_error TEXT, banner_url TEXT NOT NULL, link_url TEXT NOT NULL, "
                    "campaign_type VARCHAR(40) NOT NULL)"
                )
            )
            await connection.execute(
                text(
                    "INSERT INTO system_settings(key, value) VALUES "
                    "('promo_banner_url', to_json('https://cdn.example/banner.webp'::text)), "
                    "('promo_banner_link_url', to_json('https://shop.example'::text)), "
                    "('promo_banner_active', 'true'::json), "
                    "('campaign_type', to_json('new_products'::text))"
                )
            )
            await connection.execute(
                text(
                    "INSERT INTO campaign_jobs "
                    "(id,status,locked_until,lock_token,banner_url,link_url,campaign_type) VALUES "
                    "('queued','queued',now(),'queued-lock','https://cdn.example/a','https://shop.example','new_products'), "
                    "('processing','processing',now(),'processing-lock','https://cdn.example/b','https://shop.example','new_products'), "
                    "('completed','completed',NULL,NULL,'https://cdn.example/c','https://shop.example','new_products')"
                )
            )

            original_jobs = dict(
                (
                    await connection.execute(
                        text("SELECT id, to_jsonb(job) FROM campaign_jobs AS job ORDER BY id")
                    )
                ).all()
            )

            await _run_migration(connection, migration.upgrade)

            snapshot = (
                await connection.execute(
                    text("SELECT settings_json FROM promotion_legacy_banner_snapshot WHERE id = 1")
                )
            ).scalar_one()
            assert snapshot == {
                "promo_banner_url": "https://cdn.example/banner.webp",
                "promo_banner_link_url": "https://shop.example",
                "promo_banner_active": True,
                "campaign_type": "new_products",
            }
            assert (
                await connection.execute(
                    text("SELECT value FROM system_settings WHERE key='promo_banner_active'")
                )
            ).scalar_one() is False
            jobs = (
                (
                    await connection.execute(
                        text(
                            "SELECT id,status,completed_at,locked_until,lock_token,last_error "
                            "FROM campaign_jobs ORDER BY id"
                        )
                    )
                )
                .mappings()
                .all()
            )
            assert [row["status"] for row in jobs] == ["completed", "failed", "failed"]
            assert jobs[0]["completed_at"] is None
            assert jobs[1]["completed_at"] is not None
            assert jobs[2]["completed_at"] is not None
            assert all(row["locked_until"] is None and row["lock_token"] is None for row in jobs)
            assert all(row["last_error"] == "LEGACY_PROMOTION_REQUIRES_REVIEW" for row in jobs[1:])
            snapshots = dict(
                (
                    await connection.execute(
                        text(
                            "SELECT campaign_job_id, campaign_json "
                            "FROM promotion_legacy_campaign_snapshot"
                        )
                    )
                ).all()
            )
            assert snapshots == {key: original_jobs[key] for key in ("queued", "processing")}
            migrated_jobs = dict(
                (
                    await connection.execute(
                        text("SELECT id, to_jsonb(job) FROM campaign_jobs AS job ORDER BY id")
                    )
                ).all()
            )
            # The new nullable column is the only permitted change to a completed job.
            assert migrated_jobs["completed"] == {
                **original_jobs["completed"],
                "promotion_revision_id": None,
            }
            changed_fields = {
                "status",
                "completed_at",
                "locked_until",
                "lock_token",
                "last_error",
                "promotion_revision_id",
            }
            for job_id in ("queued", "processing"):
                assert {
                    key: value
                    for key, value in migrated_jobs[job_id].items()
                    if key not in changed_fields
                } == {
                    key: value
                    for key, value in original_jobs[job_id].items()
                    if key not in changed_fields
                }
            assert (
                await connection.execute(
                    text("SELECT enforced FROM promotion_workflow_state WHERE id = 1")
                )
            ).scalar_one() is True
        finally:
            await transaction.rollback()
