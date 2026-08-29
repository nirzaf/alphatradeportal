"""Add durable outbox claim ownership tokens.

Revision ID: 039_outbox_claim_ownership
Revises: 038_performance_hot_path_indexes
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "039_outbox_claim_ownership"
down_revision: str | None = "038_performance_hot_path_indexes"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("email_outbox", sa.Column("claim_token", sa.String(length=36), nullable=True))
    op.add_column("sms_outbox", sa.Column("claim_token", sa.String(length=36), nullable=True))
    op.execute(
        "UPDATE email_outbox SET next_attempt_at = COALESCE(next_attempt_at, created_at) "
        "WHERE status = 'pending'"
    )
    op.execute(
        "UPDATE sms_outbox SET next_attempt_at = COALESCE(next_attempt_at, created_at) "
        "WHERE status = 'pending'"
    )

    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        with op.get_context().autocommit_block():
            op.execute("DROP INDEX CONCURRENTLY IF EXISTS ix_email_outbox_due")
            op.execute("DROP INDEX CONCURRENTLY IF EXISTS ix_sms_outbox_due")
            op.execute(
                "CREATE INDEX CONCURRENTLY ix_email_outbox_due "
                "ON email_outbox (next_attempt_at, created_at, id) "
                "WHERE status = 'pending' AND retry_count < 5"
            )
            op.execute(
                "CREATE INDEX CONCURRENTLY ix_sms_outbox_due "
                "ON sms_outbox (next_attempt_at, created_at, id) "
                "WHERE status = 'pending' AND retry_count < 5"
            )


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        with op.get_context().autocommit_block():
            op.execute("DROP INDEX CONCURRENTLY IF EXISTS ix_email_outbox_due")
            op.execute("DROP INDEX CONCURRENTLY IF EXISTS ix_sms_outbox_due")
            op.execute(
                "CREATE INDEX CONCURRENTLY ix_email_outbox_due "
                "ON email_outbox (COALESCE(next_attempt_at, created_at), created_at, id) "
                "WHERE status = 'pending' AND retry_count < 5"
            )
            op.execute(
                "CREATE INDEX CONCURRENTLY ix_sms_outbox_due "
                "ON sms_outbox (COALESCE(next_attempt_at, created_at), created_at, id) "
                "WHERE status = 'pending' AND retry_count < 5"
            )
    op.drop_column("sms_outbox", "claim_token")
    op.drop_column("email_outbox", "claim_token")
