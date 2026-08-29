"""Add product update timestamps for optimistic edit locking.

Revision ID: 014_product_optimistic_lock
Revises: 013_staged_product_uploads
"""

import sqlalchemy as sa
from alembic import op

revision = "014_product_optimistic_lock"
down_revision = "013_staged_product_uploads"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "products",
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )


def downgrade() -> None:
    op.drop_column("products", "updated_at")
