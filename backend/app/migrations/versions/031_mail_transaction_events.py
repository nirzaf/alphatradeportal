"""Add verified provider mail transaction events.

Revision ID: 031_mail_transaction_events
Revises: 030_business_lifecycle
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "031_mail_transaction_events"
down_revision: str | None = "030_business_lifecycle"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "mail_transaction_events",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("provider_call_id", sa.String(length=120), nullable=False),
        sa.Column("provider_email_id", sa.String(length=160), nullable=False),
        sa.Column("provider", sa.String(length=40), nullable=False),
        sa.Column("event_type", sa.String(length=40), nullable=False),
        sa.Column("status", sa.String(length=40), nullable=False),
        sa.Column("sender", sa.String(length=320), nullable=True),
        sa.Column("recipient", sa.String(length=320), nullable=True),
        sa.Column("recipient_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("subject", sa.String(length=500), nullable=True),
        sa.Column("template", sa.String(length=80), nullable=True),
        sa.Column("delivery_key", sa.String(length=180), nullable=True),
        sa.Column("details_json", sa.JSON(), nullable=True),
        sa.Column("provider_created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempt", sa.Integer(), nullable=False, server_default="1"),
        sa.Column(
            "received_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("provider_call_id"),
        sa.CheckConstraint("recipient_count >= 0", name="recipient_count_nonnegative"),
        sa.CheckConstraint("attempt >= 1", name="attempt_positive"),
    )
    op.create_index(
        "ix_mail_transaction_events_occurred_at", "mail_transaction_events", ["occurred_at"]
    )
    op.create_index(
        "ix_mail_transaction_events_event_type", "mail_transaction_events", ["event_type"]
    )
    op.create_index(
        "ix_mail_transaction_events_provider_email_id",
        "mail_transaction_events",
        ["provider_email_id"],
    )
    op.create_index(
        "ix_mail_transaction_events_event_occurred",
        "mail_transaction_events",
        ["event_type", "occurred_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_mail_transaction_events_event_occurred", table_name="mail_transaction_events")
    op.drop_index(
        "ix_mail_transaction_events_provider_email_id", table_name="mail_transaction_events"
    )
    op.drop_index("ix_mail_transaction_events_event_type", table_name="mail_transaction_events")
    op.drop_index("ix_mail_transaction_events_occurred_at", table_name="mail_transaction_events")
    op.drop_table("mail_transaction_events")
