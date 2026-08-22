"""Add correlation metadata and mail transaction search indexes.

Revision ID: 032_mail_transaction_correlation
Revises: 031_mail_transaction_events
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = "032_mail_transaction_correlation"
down_revision: str | None = "031_mail_transaction_events"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "mail_transaction_events",
        sa.Column("correlation_id", sa.String(length=64), nullable=True),
    )
    op.create_index(
        "ix_mail_transaction_events_delivery_key",
        "mail_transaction_events",
        ["delivery_key"],
    )
    op.create_index(
        "ix_mail_transaction_events_correlation_id",
        "mail_transaction_events",
        ["correlation_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_mail_transaction_events_correlation_id", table_name="mail_transaction_events")
    op.drop_index("ix_mail_transaction_events_delivery_key", table_name="mail_transaction_events")
    op.drop_column("mail_transaction_events", "correlation_id")
