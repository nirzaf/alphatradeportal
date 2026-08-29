"""Add correlation/request identifiers to email outbox rows.

Revision ID: 015_add_outbox_ctx
Revises: 014_product_optimistic_lock
"""

from alembic import op

revision = "015_add_outbox_ctx"
down_revision = "014_product_optimistic_lock"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1
                FROM information_schema.columns
                WHERE table_schema = current_schema()
                  AND table_name = 'email_outbox'
                  AND column_name = 'correlation_id'
            ) THEN
                ALTER TABLE email_outbox ADD COLUMN correlation_id VARCHAR(64);
            END IF;

            IF NOT EXISTS (
                SELECT 1
                FROM information_schema.columns
                WHERE table_schema = current_schema()
                  AND table_name = 'email_outbox'
                  AND column_name = 'request_id'
            ) THEN
                ALTER TABLE email_outbox ADD COLUMN request_id VARCHAR(64);
            END IF;

            IF NOT EXISTS (
                SELECT 1
                FROM pg_indexes
                WHERE schemaname = current_schema()
                  AND tablename = 'email_outbox'
                  AND indexname = 'ix_email_outbox_correlation_id'
            ) THEN
                CREATE INDEX ix_email_outbox_correlation_id ON email_outbox (correlation_id);
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_email_outbox_correlation_id")
    op.execute("ALTER TABLE email_outbox DROP COLUMN IF EXISTS request_id")
    op.execute("ALTER TABLE email_outbox DROP COLUMN IF EXISTS correlation_id")
