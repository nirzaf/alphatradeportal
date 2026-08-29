"""Add global MAI throttling and enhancement requester ownership.

Revision ID: 043_mai_queue_notifications
Revises: 042_gemini_batch_cost_controls
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "043_mai_queue_notifications"
down_revision: str | None = "042_gemini_batch_cost_controls"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    for table_name in ("product_image_jobs", "media_asset_jobs"):
        op.add_column(table_name, sa.Column("requested_by", sa.BigInteger(), nullable=True))
        op.create_foreign_key(
            f"fk_{table_name}_requested_by",
            table_name,
            "portal_users",
            ["requested_by"],
            ["id"],
            ondelete="SET NULL",
        )
        op.create_index(f"ix_{table_name}_requested_by", table_name, ["requested_by"])

    op.create_table(
        "image_provider_rate_limits",
        sa.Column("provider", sa.String(length=40), primary_key=True),
        sa.Column("next_request_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )


def downgrade() -> None:
    op.drop_table("image_provider_rate_limits")
    for table_name in ("media_asset_jobs", "product_image_jobs"):
        op.drop_index(f"ix_{table_name}_requested_by", table_name=table_name)
        op.drop_constraint(f"fk_{table_name}_requested_by", table_name, type_="foreignkey")
        op.drop_column(table_name, "requested_by")
