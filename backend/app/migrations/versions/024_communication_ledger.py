"""Add the provider-accepted communication delivery ledger.

Revision ID: 024_communication_ledger
Revises: 023_feature_improvements
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "024_communication_ledger"
down_revision: Union[str, None] = "023_feature_improvements"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "communication_delivery_events",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("delivery_key", sa.String(length=180), nullable=False),
        sa.Column("channel", sa.String(length=10), nullable=False),
        sa.Column("provider", sa.String(length=40), nullable=False),
        sa.Column("source", sa.String(length=20), nullable=False),
        sa.Column("purpose", sa.String(length=80), nullable=True),
        sa.Column("template", sa.String(length=80), nullable=True),
        sa.Column(
            "accepted_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("correlation_id", sa.String(length=64), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("delivery_key", name="uq_communication_delivery_events_delivery_key"),
    )
    op.create_index(
        "ix_communication_delivery_events_accepted_at",
        "communication_delivery_events",
        ["accepted_at"],
    )
    op.create_index(
        "ix_communication_delivery_events_channel",
        "communication_delivery_events",
        ["channel"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_communication_delivery_events_channel", table_name="communication_delivery_events"
    )
    op.drop_index(
        "ix_communication_delivery_events_accepted_at", table_name="communication_delivery_events"
    )
    op.drop_table("communication_delivery_events")
