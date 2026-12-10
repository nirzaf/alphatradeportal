#!/usr/bin/env python3
"""Measure migration 077 preservation in a disposable PostgreSQL database.

The probe uses only synthetic Facebook publication rows, emits hashes/counts,
and never reports row contents or provider credentials. It does not authorize a
production migration or recovery action.
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import importlib
import json
import os
from collections.abc import Sequence
from typing import Any
from uuid import uuid4

from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine


def _canonical_hash(value: Any) -> str:
    raw = json.dumps(value, sort_keys=True, separators=(",", ":"), default=str).encode()
    return hashlib.sha256(raw).hexdigest()


def _rows_hash(rows: Sequence[Any]) -> str:
    return _canonical_hash([dict(row) for row in rows])


async def run_probe(engine: AsyncEngine) -> dict[str, Any]:
    """Run the real 077 Alembic operations in a uniquely named test schema."""
    migration = importlib.import_module(
        "app.migrations.versions.077_facebook_publication_history"
    )
    schema = "recovery_077_" + uuid4().hex
    operation_ids = [uuid4() for _ in range(3)]
    revision_ids = [str(uuid4()) for _ in range(3)]
    report: dict[str, Any]

    async with engine.begin() as db:
        await db.exec_driver_sql(f'CREATE SCHEMA "{schema}"')
        await db.exec_driver_sql(f'SET LOCAL search_path TO "{schema}"')
        await db.exec_driver_sql("CREATE TABLE portal_users (id BIGINT PRIMARY KEY)")
        await db.exec_driver_sql(
            "CREATE TABLE promotion_revisions (id VARCHAR(36) PRIMARY KEY)"
        )
        await db.exec_driver_sql(
            "CREATE TABLE meta_facebook_page_connections (page_id VARCHAR(64) PRIMARY KEY)"
        )
        await db.exec_driver_sql(
            """
            CREATE TABLE meta_facebook_publications (
                operation_id UUID PRIMARY KEY,
                page_id VARCHAR(64) NOT NULL REFERENCES meta_facebook_page_connections(page_id),
                revision_id VARCHAR(36) NOT NULL REFERENCES promotion_revisions(id),
                request_hash CHAR(64) NOT NULL,
                language VARCHAR(2) NOT NULL,
                status VARCHAR(16) NOT NULL,
                provider_post_id VARCHAR(128),
                error_code VARCHAR(32),
                actor_id BIGINT NOT NULL REFERENCES portal_users(id),
                created_at TIMESTAMPTZ NOT NULL,
                updated_at TIMESTAMPTZ NOT NULL,
                UNIQUE (page_id, revision_id),
                CHECK ((status = 'published') = (provider_post_id IS NOT NULL)),
                CHECK ((status IN ('failed','unknown')) = (error_code IS NOT NULL))
            )
            """
        )
        await db.execute(text("INSERT INTO portal_users(id) VALUES (42)"))
        await db.execute(
            text("INSERT INTO promotion_revisions(id) VALUES (:id)"),
            [{"id": revision_id} for revision_id in revision_ids],
        )
        await db.execute(
            text(
                "INSERT INTO meta_facebook_page_connections(page_id) VALUES ('123456789')"
            )
        )
        now = await db.scalar(text("SELECT clock_timestamp()"))
        await db.execute(
            text(
                """
                INSERT INTO meta_facebook_publications (
                    operation_id, page_id, revision_id, request_hash, language, status,
                    provider_post_id, error_code, actor_id, created_at, updated_at
                ) VALUES
                    (:published_id, '123456789', :published_revision, :request_hash, 'en',
                     'published', '123456789_111', NULL, 42, :created_at, :updated_at),
                    (:failed_id, '123456789', :failed_revision, :request_hash, 'ta',
                     'failed', NULL, 'provider_rejected', 42, :created_at, :updated_at),
                    (:unknown_id, '123456789', :unknown_revision, :request_hash, 'si',
                     'unknown', NULL, 'provider_unavailable', 42, :created_at, :updated_at)
                """
            ),
            {
                "published_id": operation_ids[0],
                "published_revision": revision_ids[0],
                "failed_id": operation_ids[1],
                "failed_revision": revision_ids[1],
                "unknown_id": operation_ids[2],
                "unknown_revision": revision_ids[2],
                "request_hash": "a" * 64,
                "created_at": now,
                "updated_at": now,
            },
        )
        legacy_before = (
            (
                await db.execute(
                    text(
                        "SELECT * FROM meta_facebook_publications ORDER BY operation_id"
                    )
                )
            )
            .mappings()
            .all()
        )

        def migrate(sync_connection, action):
            operations = Operations(MigrationContext.configure(sync_connection))
            setattr(migration, "op", operations)
            getattr(migration, action)()

        await db.run_sync(migrate, "upgrade")
        initial_attempts = (
            (
                await db.execute(
                    text(
                        "SELECT * FROM meta_facebook_publication_attempts "
                        "ORDER BY operation_id"
                    )
                )
            )
            .mappings()
            .all()
        )
        legacy_ids = sorted(str(row["operation_id"]) for row in legacy_before)
        migrated_ids = sorted(str(row["operation_id"]) for row in initial_attempts)
        source_by_id = {row["operation_id"]: row for row in legacy_before}
        mapped_fields = (
            "operation_id",
            "page_id",
            "revision_id",
            "request_hash",
            "language",
            "status",
            "provider_post_id",
            "error_code",
            "actor_id",
            "created_at",
            "updated_at",
        )
        initial_backfill_exact = all(
            all(
                attempt[field] == source_by_id[attempt["operation_id"]][field]
                for field in mapped_fields
            )
            and attempt["retryable"] is False
            and attempt["retry_of_operation_id"] is None
            and attempt["attempt_number"] == 1
            and attempt["mode"] == "reviewed"
            for attempt in initial_attempts
        ) and len(initial_attempts) == len(legacy_before)

        await db.execute(
            text(
                """
                UPDATE meta_facebook_publication_attempts
                SET status = 'unknown', error_code = 'publication_unconfirmed',
                    provider_post_id = NULL, updated_at = clock_timestamp()
                WHERE operation_id = :operation_id
                """
            ),
            {"operation_id": operation_ids[0]},
        )
        retry_id = uuid4()
        await db.execute(
            text(
                """
                INSERT INTO meta_facebook_publication_attempts (
                    operation_id, page_id, revision_id, request_hash, language, status,
                    retry_of_operation_id, attempt_number, mode, actor_id
                ) VALUES (
                    :operation_id, '123456789', :revision_id, :request_hash, 'en',
                    'publishing', :retry_of_operation_id, 2, 'direct', 42
                )
                """
            ),
            {
                "operation_id": retry_id,
                "revision_id": revision_ids[0],
                "request_hash": "b" * 64,
                "retry_of_operation_id": operation_ids[0],
            },
        )
        attempts_before_downgrade = (
            (
                await db.execute(
                    text(
                        "SELECT * FROM meta_facebook_publication_attempts "
                        "ORDER BY operation_id"
                    )
                )
            )
            .mappings()
            .all()
        )
        attempt_hash_before_downgrade = _rows_hash(attempts_before_downgrade)

        await db.run_sync(migrate, "downgrade")
        attempts_after_downgrade = (
            (
                await db.execute(
                    text(
                        "SELECT * FROM meta_facebook_publication_attempts "
                        "ORDER BY operation_id"
                    )
                )
            )
            .mappings()
            .all()
        )
        attempt_hash_after_downgrade = _rows_hash(attempts_after_downgrade)
        await db.run_sync(migrate, "upgrade")
        attempts_after_reupgrade = (
            (
                await db.execute(
                    text(
                        "SELECT * FROM meta_facebook_publication_attempts "
                        "ORDER BY operation_id"
                    )
                )
            )
            .mappings()
            .all()
        )
        attempt_hash_after_reupgrade = _rows_hash(attempts_after_reupgrade)
        legacy_after = (
            (
                await db.execute(
                    text(
                        "SELECT * FROM meta_facebook_publications ORDER BY operation_id"
                    )
                )
            )
            .mappings()
            .all()
        )
        indexes = set(
            (
                await db.execute(
                    text(
                        "SELECT indexname FROM pg_indexes "
                        "WHERE schemaname = :schema AND tablename = "
                        "'meta_facebook_publication_attempts'"
                    ),
                    {"schema": schema},
                )
            )
            .scalars()
            .all()
        )
        constraints = set(
            (
                await db.execute(
                    text(
                        "SELECT conname FROM pg_constraint "
                        "WHERE connamespace = CAST(:schema AS regnamespace)"
                    ),
                    {"schema": schema},
                )
            )
            .scalars()
            .all()
        )
        foreign_key_count = await db.scalar(
            text(
                "SELECT count(*) FROM pg_constraint "
                "WHERE conrelid = 'meta_facebook_publication_attempts'::regclass "
                "AND contype = 'f'"
            )
        )
        invalid_language_rejected = False
        try:
            async with db.begin_nested():
                await db.execute(
                    text(
                        """
                        INSERT INTO meta_facebook_publication_attempts (
                            operation_id, page_id, revision_id, request_hash,
                            language, actor_id
                        ) VALUES (:id, '123456789', :revision, :hash, 'xx', 42)
                        """
                    ),
                    {
                        "id": uuid4(),
                        "revision": revision_ids[1],
                        "hash": "c" * 64,
                    },
                )
        except IntegrityError:
            invalid_language_rejected = True

        report = {
            "legacy_publication_count": len(legacy_before),
            "initial_attempt_count": len(initial_attempts),
            "initial_backfill_exact": initial_backfill_exact,
            "attempt_count_after_reupgrade": len(attempts_after_reupgrade),
            "retry_attempt_count_after_reupgrade": sum(
                row["operation_id"] == retry_id for row in attempts_after_reupgrade
            ),
            "legacy_ids_sha256": _canonical_hash(legacy_ids),
            "migrated_legacy_ids_sha256": _canonical_hash(migrated_ids),
            "legacy_rows_before_sha256": _rows_hash(legacy_before),
            "legacy_rows_after_sha256": _rows_hash(legacy_after),
            "attempts_after_upgrade_sha256": attempt_hash_before_downgrade,
            "attempts_after_downgrade_sha256": attempt_hash_after_downgrade,
            "attempts_after_reupgrade_sha256": attempt_hash_after_reupgrade,
            "source_rows_preserved": _rows_hash(legacy_before)
            == _rows_hash(legacy_after),
            "retry_attempt_preserved": any(
                row["operation_id"] == retry_id
                and row["retry_of_operation_id"] == operation_ids[0]
                and row["attempt_number"] == 2
                for row in attempts_after_reupgrade
            ),
            "foreign_keys_valid": foreign_key_count == 4,
            "constraints_valid": {
                "meta_facebook_attempt_post_id",
                "meta_facebook_attempt_error_required",
                "meta_facebook_attempt_retryable",
            }
            <= constraints
            and invalid_language_rejected,
            "indexes_valid": {
                "ix_meta_facebook_attempt_history",
                "ix_meta_facebook_attempt_intent",
            }
            <= indexes,
            "reupgrade_idempotent": (
                attempt_hash_before_downgrade
                == attempt_hash_after_downgrade
                == attempt_hash_after_reupgrade
            ),
        }
        await db.exec_driver_sql(f'DROP SCHEMA "{schema}" CASCADE')
    return report


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database-url", default=os.environ.get("DATABASE_URL"))
    args = parser.parse_args()
    if not args.database_url:
        parser.error("DATABASE_URL or --database-url is required")
    engine = create_async_engine(args.database_url, pool_pre_ping=True)
    try:
        print("REHEARSAL_077=" + json.dumps(await run_probe(engine), sort_keys=True))
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
