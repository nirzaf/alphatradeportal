"""Add catalog performance indexes for large-scale filtering and faceted search.

Revision ID: 011_catalog_performance_indexes
Revises: 010_super_admin_history_role
"""

from alembic import op

revision = "011_catalog_performance_indexes"
down_revision = "010_super_admin_history_role"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index(
        "ix_products_active_featured_rank_id",
        "products",
        ["active", "featured_rank", "id"],
    )
    op.create_index(
        "ix_products_active_price_id",
        "products",
        ["active", "price", "id"],
    )
    op.create_index(
        "ix_products_active_name_id",
        "products",
        ["active", "name", "id"],
    )
    op.create_index(
        "ix_products_active_created_at_id",
        "products",
        ["active", "created_at", "id"],
    )
    op.create_index(
        "ix_products_active_category",
        "products",
        ["active", "category"],
    )
    op.create_index(
        "ix_products_active_stock_reserved",
        "products",
        ["active", "stock", "reserved_stock"],
    )
    op.execute(
        """
        CREATE INDEX ix_products_catalog_search_fts
        ON products
        USING GIN (
            to_tsvector(
                'simple',
                coalesce(name, '') || ' ' ||
                coalesce(sku, '') || ' ' ||
                coalesce(category, '') || ' ' ||
                coalesce(badge, '')
            )
        )
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_products_catalog_search_fts")
    op.drop_index("ix_products_active_stock_reserved", table_name="products")
    op.drop_index("ix_products_active_category", table_name="products")
    op.drop_index("ix_products_active_created_at_id", table_name="products")
    op.drop_index("ix_products_active_name_id", table_name="products")
    op.drop_index("ix_products_active_price_id", table_name="products")
    op.drop_index("ix_products_active_featured_rank_id", table_name="products")
