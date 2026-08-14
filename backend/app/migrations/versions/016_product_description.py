"""Add editable product descriptions.

Revision ID: 016_product_description
Revises: 015_add_outbox_ctx
"""

from alembic import op
import sqlalchemy as sa


revision = "016_product_description"
down_revision = "015_add_outbox_ctx"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "products",
        sa.Column("description", sa.Text(), nullable=False, server_default=sa.text("''")),
    )
    op.alter_column("products", "description", server_default=None)


def downgrade() -> None:
    op.drop_column("products", "description")
