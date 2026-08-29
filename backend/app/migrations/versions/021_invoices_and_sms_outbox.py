"""Add invoice metadata to orders and create sms_outbox table."""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "021_invoices_and_sms_outbox"
down_revision: Union[str, None] = "020_media_library"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("orders", sa.Column("invoice_url", sa.Text(), nullable=True))
    op.add_column(
        "orders",
        sa.Column(
            "invoice_asset_id",
            sa.BigInteger(),
            sa.ForeignKey("media_assets.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "orders", sa.Column("invoice_generated_at", sa.DateTime(timezone=True), nullable=True)
    )

    op.create_table(
        "sms_outbox",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("recipient", sa.String(40), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("purpose", sa.String(60), nullable=False, server_default="order-approval"),
        sa.Column("status", sa.String(20), nullable=False, server_default="pending"),
        sa.Column("retry_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("entity_type", sa.String(20), nullable=True),
        sa.Column("entity_id", sa.String(40), nullable=True),
        sa.Column("correlation_id", sa.String(64), nullable=True),
        sa.Column("request_id", sa.String(64), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_sms_outbox_status", "sms_outbox", ["status"])
    op.create_index("ix_sms_outbox_next_attempt_at", "sms_outbox", ["next_attempt_at"])
    op.create_index("ix_sms_outbox_correlation_id", "sms_outbox", ["correlation_id"])


def downgrade() -> None:
    op.drop_table("sms_outbox")
    op.drop_column("orders", "invoice_generated_at")
    op.drop_column("orders", "invoice_asset_id")
    op.drop_column("orders", "invoice_url")
