"""Add show_stock_to_buyers, order_item_adjustments, and pg_trgm substring index.

Revision ID: 023_feature_improvements
Revises: 022_buyer_billing_address
Create Date: 2026-08-19
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "023_feature_improvements"
down_revision: Union[str, None] = "022_buyer_billing_address"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 1. Product stock visibility flag for buyers
    op.add_column(
        "products",
        sa.Column(
            "show_stock_to_buyers", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
    )

    # 2. Append-only PO line item adjustments audit table
    op.create_table(
        "order_item_adjustments",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("order_id", sa.BigInteger(), nullable=False),
        sa.Column("order_item_id", sa.BigInteger(), nullable=True),
        sa.Column("product_id", sa.BigInteger(), nullable=False),
        sa.Column("sku", sa.String(60), nullable=True),
        sa.Column("product_name", sa.String(180), nullable=True),
        sa.Column("original_quantity", sa.Integer(), nullable=False),
        sa.Column("final_quantity", sa.Integer(), nullable=False),
        sa.Column("adjustment_type", sa.String(20), nullable=False),
        sa.Column("reason_code", sa.String(60), nullable=False),
        sa.Column("custom_reason", sa.Text(), nullable=True),
        sa.Column("actor_id", sa.BigInteger(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(["actor_id"], ["portal_users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["order_id"], ["orders.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_order_item_adjustments_order_id", "order_item_adjustments", ["order_id"])
    op.create_index(
        "ix_order_item_adjustments_order_item_id", "order_item_adjustments", ["order_item_id"]
    )
    op.create_index(
        "ix_order_item_adjustments_product_id", "order_item_adjustments", ["product_id"]
    )

    # 3. PostgreSQL pg_trgm substring search index
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm;")
        op.execute("""
            CREATE INDEX IF NOT EXISTS ix_products_trgm_search ON products USING gin (
                (
                    coalesce(name, '') || ' ' ||
                    coalesce(sku, '') || ' ' ||
                    coalesce(category, '') || ' ' ||
                    coalesce(badge, '') || ' ' ||
                    coalesce(pack, '')
                ) gin_trgm_ops
            );
        """)


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("DROP INDEX IF EXISTS ix_products_trgm_search;")

    op.drop_index("ix_order_item_adjustments_product_id", table_name="order_item_adjustments")
    op.drop_index("ix_order_item_adjustments_order_item_id", table_name="order_item_adjustments")
    op.drop_index("ix_order_item_adjustments_order_id", table_name="order_item_adjustments")
    op.drop_table("order_item_adjustments")

    op.drop_column("products", "show_stock_to_buyers")
