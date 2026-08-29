"""Harden image enhancement queue ownership and Media Gallery review state.

Revision ID: 045_image_queue_hardening
Revises: 044_image_model_provenance

The migration is additive except for the old Media Gallery one-job-per-asset
constraint. Completed and failed attempts must remain queryable, so active-job
uniqueness is represented by a partial unique index instead.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "045_image_queue_hardening"
down_revision: str | None = "044_image_model_provenance"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


QUEUE_COLUMNS = (
    sa.Column("claim_token", sa.String(length=64), nullable=True),
    sa.Column("claimed_by", sa.String(length=120), nullable=True),
    sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
    sa.Column("heartbeat_at", sa.DateTime(timezone=True), nullable=True),
    sa.Column("generation", sa.Integer(), nullable=False, server_default="1"),
    sa.Column("execution_spec", sa.JSON(), nullable=True),
    sa.Column("execution_spec_hash", sa.String(length=64), nullable=True),
    sa.Column(
        "dispatch_status", sa.String(length=30), nullable=False, server_default="not_dispatched"
    ),
    sa.Column("replay_of_job_id", sa.BigInteger(), nullable=True),
    sa.Column("provider_started_at", sa.DateTime(timezone=True), nullable=True),
    sa.Column("provider_completed_at", sa.DateTime(timezone=True), nullable=True),
    sa.Column("first_failed_at", sa.DateTime(timezone=True), nullable=True),
    sa.Column("last_failed_at", sa.DateTime(timezone=True), nullable=True),
    sa.Column("terminal_at", sa.DateTime(timezone=True), nullable=True),
    sa.Column("dead_lettered_at", sa.DateTime(timezone=True), nullable=True),
)


def _add_queue_columns(table_name: str) -> None:
    for column in QUEUE_COLUMNS:
        # Alembic mutates Column objects while attaching them to a table. Use
        # a fresh definition for every operation so offline and SQLite runs
        # do not share state between the two queue tables.
        op.add_column(
            table_name,
            sa.Column(
                column.name,
                column.type,
                nullable=column.nullable,
                server_default=column.server_default,
            ),
        )


def upgrade() -> None:
    op.create_table(
        "worker_heartbeats",
        sa.Column("worker_name", sa.String(length=80), primary_key=True),
        sa.Column("worker_group", sa.String(length=40), nullable=False),
        sa.Column("heartbeat_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_worker_heartbeats_worker_group", "worker_heartbeats", ["worker_group"])
    op.create_index("ix_worker_heartbeats_heartbeat_at", "worker_heartbeats", ["heartbeat_at"])
    # Media Gallery previously used enhanced_url for both a candidate and an
    # approved derivative. Preserve it while making the two states explicit.
    op.add_column(
        "product_images", sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column("media_assets", sa.Column("candidate_url", sa.Text(), nullable=True))
    op.add_column("media_assets", sa.Column("approved_url", sa.Text(), nullable=True))
    op.add_column(
        "media_assets", sa.Column("generation", sa.Integer(), nullable=False, server_default="1")
    )
    op.add_column("media_assets", sa.Column("source_sha256", sa.String(length=64), nullable=True))
    op.add_column(
        "product_image_enhancements",
        sa.Column("generation", sa.Integer(), nullable=False, server_default="1"),
    )
    bind = op.get_bind()
    # The legacy schema required a value before the worker had fetched the
    # source, which led enqueue code to put a URL hash in `source_sha256`.
    # From this revision onward that column has one meaning only: the SHA-256
    # of source bytes fetched by a worker. Existing rows without a completed
    # processing timestamp are ambiguous and are intentionally cleared.
    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("product_image_enhancements", recreate="always") as batch_op:
            batch_op.alter_column("source_sha256", nullable=True)
    else:
        op.alter_column("product_image_enhancements", "source_sha256", nullable=True)
    op.execute(
        """
        UPDATE product_image_enhancements
        SET source_sha256 = NULL
        WHERE processed_at IS NULL
        """
    )
    op.execute(
        """
        UPDATE media_assets
        SET candidate_url = enhanced_url
        WHERE candidate_url IS NULL
          AND enhanced_url IS NOT NULL
          AND enhancement_status = 'ready'
        """
    )
    op.execute(
        """
        UPDATE media_assets
        SET approved_url = enhanced_url
        WHERE approved_url IS NULL
          AND enhanced_url IS NOT NULL
          AND enhancement_status = 'approved'
        """
    )

    for table_name in ("product_image_jobs", "media_asset_jobs"):
        if table_name == "media_asset_jobs":
            op.add_column(
                table_name, sa.Column("idempotency_key", sa.String(length=64), nullable=True)
            )
        _add_queue_columns(table_name)
        op.execute(
            f"""
            UPDATE {table_name}
            SET first_failed_at = COALESCE(updated_at, created_at),
                last_failed_at = COALESCE(updated_at, created_at),
                terminal_at = COALESCE(updated_at, created_at),
                dead_lettered_at = COALESCE(updated_at, created_at)
            WHERE status = 'failed'
            """
        )
        op.execute(
            f"""
            UPDATE {table_name}
            SET terminal_at = COALESCE(updated_at, created_at)
            WHERE status IN ('completed', 'superseded')
              AND terminal_at IS NULL
            """
        )

    for column in (
        sa.Column("object_kind", sa.String(length=20), nullable=False, server_default="derived"),
        sa.Column("claim_token", sa.String(length=64), nullable=True),
        sa.Column("claimed_by", sa.String(length=120), nullable=True),
        sa.Column("heartbeat_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("max_attempts", sa.Integer(), nullable=False, server_default="8"),
    ):
        op.add_column("derived_asset_cleanup_jobs", column)

    if bind.dialect.name == "postgresql":
        # Existing deployments may contain multiple active rows created by
        # concurrent requests before the partial unique index existed. Keep
        # every attempt for auditability and make only the newest generation
        # active before creating the index.
        op.execute(
            """
            WITH ranked AS (
                SELECT id,
                       row_number() OVER (
                           PARTITION BY enhancement_id
                           ORDER BY generation DESC, id DESC
                       ) AS rank
                FROM product_image_jobs
                WHERE status IN ('queued', 'processing', 'provider_pending')
            )
            UPDATE product_image_jobs AS jobs
            SET status = 'superseded',
                claim_token = NULL,
                claimed_by = NULL,
                claimed_at = NULL,
                heartbeat_at = NULL,
                locked_until = NULL
            FROM ranked
            WHERE jobs.id = ranked.id AND ranked.rank > 1
            """
        )
        op.execute(
            """
            WITH ranked AS (
                SELECT id,
                       row_number() OVER (
                           PARTITION BY media_asset_id
                           ORDER BY generation DESC, id DESC
                       ) AS rank
                FROM media_asset_jobs
                WHERE status IN ('queued', 'processing', 'provider_pending')
            )
            UPDATE media_asset_jobs AS jobs
            SET status = 'superseded',
                claim_token = NULL,
                claimed_by = NULL,
                claimed_at = NULL,
                heartbeat_at = NULL,
                locked_until = NULL
            FROM ranked
            WHERE jobs.id = ranked.id AND ranked.rank > 1
            """
        )
        # This is the only non-additive schema operation: it releases media
        # attempts from the old one-row history constraint.
        op.execute(
            "ALTER TABLE media_asset_jobs DROP CONSTRAINT IF EXISTS uq_media_asset_jobs_asset"
        )
        # 041 created its checks through SQLAlchemy's naming convention. The
        # physical names therefore include the table and constraint name
        # (for example, ``ck_derived_asset_cleanup_jobs_ck_derived_cleanup_status``),
        # while older hand-written databases may contain the short names.
        # Drop both forms before adding the widened lifecycle checks; otherwise
        # reserved upload reservations fail at runtime even though this
        # migration reports success.
        for constraint_name in (
            "cleanup_status",
            "ck_derived_cleanup_status",
            "ck_derived_asset_cleanup_jobs_ck_derived_cleanup_status",
            "cleanup_object_kind",
            "ck_derived_cleanup_object_kind",
            "ck_derived_asset_cleanup_jobs_cleanup_object_kind",
            "ck_derived_cleanup_object_kind_hardened",
            "ck_derived_asset_cleanup_jobs_ck_derived_cleanup_object_kind_hardened",
            "ck_derived_asset_cleanup_jobs_ck_derived_cleanup_status_hardened",
        ):
            op.execute(
                f"ALTER TABLE derived_asset_cleanup_jobs "
                f"DROP CONSTRAINT IF EXISTS {constraint_name}"
            )
        op.execute(
            """
            ALTER TABLE derived_asset_cleanup_jobs
            ADD CONSTRAINT ck_derived_cleanup_status_hardened
            CHECK (status IN ('reserved', 'pending', 'processing', 'deleting', 'attached', 'deleted', 'failed'))
            """
        )
        op.execute(
            """
            ALTER TABLE derived_asset_cleanup_jobs
            ADD CONSTRAINT ck_derived_cleanup_object_kind_hardened
            CHECK (object_kind IN ('derived', 'original'))
            """
        )
        op.execute(
            """
            ALTER TABLE product_image_jobs
            ADD CONSTRAINT fk_product_image_jobs_replay_of
            FOREIGN KEY (replay_of_job_id) REFERENCES product_image_jobs(id) ON DELETE SET NULL
            """
        )
        op.execute(
            """
            ALTER TABLE media_asset_jobs
            ADD CONSTRAINT fk_media_asset_jobs_replay_of
            FOREIGN KEY (replay_of_job_id) REFERENCES media_asset_jobs(id) ON DELETE SET NULL
            """
        )
        with op.get_context().autocommit_block():
            op.execute(
                """
                CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS
                ux_product_image_jobs_active_enhancement
                ON product_image_jobs (enhancement_id)
                WHERE status IN ('queued', 'processing', 'provider_pending')
                """
            )
            op.execute(
                """
                CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS
                ux_media_asset_jobs_active_asset
                ON media_asset_jobs (media_asset_id)
                WHERE status IN ('queued', 'processing', 'provider_pending')
                """
            )
            op.execute(
                """
                CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS
                ux_media_asset_jobs_idempotency
                ON media_asset_jobs (idempotency_key)
                WHERE idempotency_key IS NOT NULL
                """
            )
            op.execute(
                """
                CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_product_image_jobs_claimable
                ON product_image_jobs (available_at, id)
                WHERE status IN ('queued', 'processing', 'provider_pending')
                """
            )
            op.execute(
                """
                CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_media_asset_jobs_claimable
                ON media_asset_jobs (available_at, id)
                WHERE status IN ('queued', 'processing', 'provider_pending')
                """
            )
            op.execute(
                """
                CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_media_assets_approved_url
                ON media_assets (approved_url)
                WHERE approved_url IS NOT NULL
                """
            )
            op.execute(
                """
                CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_product_images_deleted_at
                ON product_images (deleted_at)
                """
            )
            op.execute(
                """
                CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_product_images_url
                ON product_images (url)
                """
            )
            op.execute(
                """
                CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_media_assets_public_url
                ON media_assets (public_url)
                """
            )
            op.execute(
                """
                CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_derived_cleanup_claimable
                ON derived_asset_cleanup_jobs (available_at, id)
                WHERE status IN ('pending', 'processing')
                """
            )
        return

    # SQLite does not support DROP CONSTRAINT. Recreate the table without the
    # old one-job-per-asset constraint before adding the active-job index.
    with op.batch_alter_table("media_asset_jobs", recreate="always") as batch_op:
        batch_op.drop_constraint("uq_media_asset_jobs_asset", type_="unique")

    # Replace the original cleanup check so successful attachment and
    # terminal cleanup failure are durable states on SQLite too.
    existing_checks = {
        item.get("name")
        for item in sa.inspect(bind).get_check_constraints("derived_asset_cleanup_jobs")
    }
    with op.batch_alter_table("derived_asset_cleanup_jobs", recreate="always") as batch_op:
        for constraint_name in (
            "cleanup_status",
            "ck_derived_cleanup_status",
            "ck_derived_asset_cleanup_jobs_ck_derived_cleanup_status",
            "cleanup_object_kind",
            "ck_derived_cleanup_object_kind",
            "ck_derived_asset_cleanup_jobs_cleanup_object_kind",
            "ck_derived_cleanup_object_kind_hardened",
            "ck_derived_asset_cleanup_jobs_ck_derived_cleanup_object_kind_hardened",
            "ck_derived_asset_cleanup_jobs_ck_derived_cleanup_status_hardened",
        ):
            if constraint_name in existing_checks:
                batch_op.drop_constraint(constraint_name, type_="check")
        batch_op.create_check_constraint(
            "ck_derived_cleanup_status_hardened",
            "status IN ('reserved', 'pending', 'processing', 'deleting', 'attached', 'deleted', 'failed')",
        )
        batch_op.create_check_constraint(
            "ck_derived_cleanup_object_kind_hardened",
            "object_kind IN ('derived', 'original')",
        )

    # SQLite is used by lightweight metadata tests; the partial indexes below
    # enforce the same active-job invariant as PostgreSQL.
    op.create_index(
        "ux_product_image_jobs_active_enhancement",
        "product_image_jobs",
        ["enhancement_id"],
        unique=True,
        sqlite_where=sa.text("status IN ('queued', 'processing', 'provider_pending')"),
    )
    op.create_index(
        "ux_media_asset_jobs_active_asset",
        "media_asset_jobs",
        ["media_asset_id"],
        unique=True,
        sqlite_where=sa.text("status IN ('queued', 'processing', 'provider_pending')"),
    )
    op.create_index(
        "ux_media_asset_jobs_idempotency",
        "media_asset_jobs",
        ["idempotency_key"],
        unique=True,
        sqlite_where=sa.text("idempotency_key IS NOT NULL"),
    )
    op.create_index("ix_product_image_jobs_claimable", "product_image_jobs", ["available_at", "id"])
    op.create_index("ix_media_asset_jobs_claimable", "media_asset_jobs", ["available_at", "id"])
    op.create_index("ix_media_assets_approved_url", "media_assets", ["approved_url"])
    op.create_index("ix_product_images_deleted_at", "product_images", ["deleted_at"])
    op.create_index("ix_product_images_url", "product_images", ["url"])
    op.create_index("ix_media_assets_public_url", "media_assets", ["public_url"])
    op.create_index(
        "ix_derived_cleanup_claimable", "derived_asset_cleanup_jobs", ["available_at", "id"]
    )


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        with op.get_context().autocommit_block():
            for name in (
                "ix_derived_cleanup_claimable",
                "ix_media_assets_public_url",
                "ix_media_assets_approved_url",
                "ix_product_images_url",
                "ix_product_images_deleted_at",
                "ix_media_asset_jobs_claimable",
                "ix_product_image_jobs_claimable",
                "ux_media_asset_jobs_active_asset",
                "ux_media_asset_jobs_idempotency",
                "ux_product_image_jobs_active_enhancement",
            ):
                op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")
        op.execute(
            "ALTER TABLE media_asset_jobs DROP CONSTRAINT IF EXISTS fk_media_asset_jobs_replay_of"
        )
        op.execute(
            "ALTER TABLE product_image_jobs DROP CONSTRAINT IF EXISTS fk_product_image_jobs_replay_of"
        )
        op.execute(
            "ALTER TABLE derived_asset_cleanup_jobs DROP CONSTRAINT IF EXISTS ck_derived_cleanup_status_hardened"
        )
        op.execute(
            "ALTER TABLE derived_asset_cleanup_jobs DROP CONSTRAINT IF EXISTS ck_derived_cleanup_object_kind_hardened"
        )
        op.execute(
            """
            ALTER TABLE derived_asset_cleanup_jobs
            ADD CONSTRAINT ck_derived_cleanup_status
            CHECK (status IN ('pending', 'processing', 'attached', 'failed'))
            """
        )
        op.execute(
            "ALTER TABLE media_asset_jobs ADD CONSTRAINT uq_media_asset_jobs_asset UNIQUE (media_asset_id)"
        )
    else:
        # The upgrade removed the legacy one-job-per-asset constraint while
        # recreating this SQLite table. Recreate it on downgrade so the
        # previous schema is restored exactly.
        for name in (
            "ix_derived_cleanup_claimable",
            "ix_media_assets_public_url",
            "ix_media_assets_approved_url",
            "ix_product_images_url",
            "ix_product_images_deleted_at",
            "ix_media_asset_jobs_claimable",
            "ix_product_image_jobs_claimable",
            "ux_media_asset_jobs_active_asset",
            "ux_media_asset_jobs_idempotency",
            "ux_product_image_jobs_active_enhancement",
        ):
            op.drop_index(name)
        with op.batch_alter_table("media_asset_jobs", recreate="always") as batch_op:
            batch_op.create_unique_constraint("uq_media_asset_jobs_asset", ["media_asset_id"])
        existing_checks = {
            item.get("name")
            for item in sa.inspect(bind).get_check_constraints("derived_asset_cleanup_jobs")
        }
        with op.batch_alter_table("derived_asset_cleanup_jobs", recreate="always") as batch_op:
            for constraint_name in (
                "ck_derived_cleanup_status_hardened",
                "cleanup_status",
                "ck_derived_cleanup_object_kind_hardened",
                "cleanup_object_kind",
                "ck_derived_asset_cleanup_jobs_ck_derived_cleanup_status",
                "ck_derived_asset_cleanup_jobs_cleanup_object_kind",
                "ck_derived_asset_cleanup_jobs_ck_derived_cleanup_status_hardened",
                "ck_derived_asset_cleanup_jobs_ck_derived_cleanup_object_kind_hardened",
            ):
                if constraint_name in existing_checks:
                    batch_op.drop_constraint(constraint_name, type_="check")
            batch_op.create_check_constraint(
                "ck_derived_cleanup_status",
                "status IN ('pending', 'processing', 'attached', 'failed')",
            )

    for column_name in ("max_attempts", "heartbeat_at", "claimed_by", "claim_token", "object_kind"):
        op.drop_column("derived_asset_cleanup_jobs", column_name)
    for table_name in ("media_asset_jobs", "product_image_jobs"):
        for column_name in reversed([column.name for column in QUEUE_COLUMNS]):
            op.drop_column(table_name, column_name)
        if table_name == "media_asset_jobs":
            op.drop_column(table_name, "idempotency_key")
    for column_name in ("source_sha256", "generation", "approved_url", "candidate_url"):
        op.drop_column("media_assets", column_name)
    op.drop_column("product_images", "deleted_at")
    op.drop_column("product_image_enhancements", "generation")
    op.drop_index("ix_worker_heartbeats_heartbeat_at", table_name="worker_heartbeats")
    op.drop_index("ix_worker_heartbeats_worker_group", table_name="worker_heartbeats")
    op.drop_table("worker_heartbeats")
