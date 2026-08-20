"""Align catalog search indexes with localized product content.

Revision ID: 029_localized_search_indexes
Revises: 028_localized_sms_outbox
"""
from collections.abc import Sequence

from alembic import op


revision = "029_localized_search_indexes"
down_revision = "028_localized_sms_outbox"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_products_catalog_search_fts")
    op.execute("DROP INDEX IF EXISTS ix_products_trgm_search")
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
                coalesce(badge, '') || ' ' ||
                coalesce(localized::text, '')
            )
        )
        """
    )
    op.execute(
        """
        CREATE INDEX ix_products_trgm_search
        ON products
        USING GIN (
            (
                coalesce(name, '') || ' ' ||
                coalesce(sku, '') || ' ' ||
                coalesce(category, '') || ' ' ||
                coalesce(badge, '') || ' ' ||
                coalesce(pack, '') || ' ' ||
                coalesce(localized::text, '')
            ) gin_trgm_ops
        )
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_products_catalog_search_fts")
    op.execute("DROP INDEX IF EXISTS ix_products_trgm_search")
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
    op.execute(
        """
        CREATE INDEX ix_products_trgm_search
        ON products
        USING GIN (
            (
                coalesce(name, '') || ' ' ||
                coalesce(sku, '') || ' ' ||
                coalesce(category, '') || ' ' ||
                coalesce(badge, '') || ' ' ||
                coalesce(pack, '')
            ) gin_trgm_ops
        )
        """
    )
