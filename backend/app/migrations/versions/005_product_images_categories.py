"""Add ordered product images and configurable categories.

Revision ID: 005_catalog_media
Revises: 004_super_admin
"""

import sqlalchemy as sa
from alembic import op

revision = "005_catalog_media"
down_revision = "004_super_admin"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "product_categories",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("name", sa.String(length=100), nullable=False, unique=True),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="100"),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )
    op.create_table(
        "product_images",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "product_id",
            sa.BigInteger(),
            sa.ForeignKey("products.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("url", sa.Text(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.UniqueConstraint("product_id", "url", name="uq_product_images_product_url"),
    )
    op.create_index(
        "ix_product_images_product_position", "product_images", ["product_id", "position"]
    )
    op.execute("""
        INSERT INTO product_categories (name, sort_order)
        SELECT category, ROW_NUMBER() OVER (ORDER BY category) * 10
        FROM (SELECT DISTINCT category FROM products WHERE category IS NOT NULL AND BTRIM(category) <> '') categories
        ON CONFLICT (name) DO NOTHING
    """)
    op.execute("""
        INSERT INTO product_images (product_id, url, position)
        SELECT id, image_url, 0 FROM products WHERE image_url IS NOT NULL AND BTRIM(image_url) <> ''
        ON CONFLICT (product_id, url) DO NOTHING
    """)


def downgrade() -> None:
    op.drop_index("ix_product_images_product_position", table_name="product_images")
    op.drop_table("product_images")
    op.drop_table("product_categories")
