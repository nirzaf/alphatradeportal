"""Persist the next due time for retryable outbox deliveries.

Revision ID: 018_outbox_retry_schedule
Revises: 017_add_outbox_processing_state
"""

import sqlalchemy as sa
from alembic import op

revision = "018_outbox_retry_schedule"
down_revision = "017_add_outbox_processing_state"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "email_outbox", sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.create_index("ix_email_outbox_next_attempt_at", "email_outbox", ["next_attempt_at"])


def downgrade() -> None:
    op.drop_index("ix_email_outbox_next_attempt_at", table_name="email_outbox")
    op.drop_column("email_outbox", "next_attempt_at")
