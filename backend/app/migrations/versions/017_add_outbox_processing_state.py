"""Track claimed outbox work for worker safety.

Revision ID: 017_add_outbox_processing_state
Revises: 016_product_description
"""
from alembic import op
import sqlalchemy as sa


revision = "017_add_outbox_processing_state"
down_revision = "016_product_description"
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
                  AND column_name = 'claimed_at'
            ) THEN
                ALTER TABLE email_outbox ADD COLUMN claimed_at TIMESTAMPTZ;
            END IF;

            IF NOT EXISTS (
                SELECT 1
                FROM pg_indexes
                WHERE schemaname = current_schema()
                  AND tablename = 'email_outbox'
                  AND indexname = 'ix_email_outbox_status_claimed_at'
            ) THEN
                CREATE INDEX ix_email_outbox_status_claimed_at ON email_outbox (status, claimed_at);
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_email_outbox_status_claimed_at")
    op.execute("ALTER TABLE email_outbox DROP COLUMN IF EXISTS claimed_at")
