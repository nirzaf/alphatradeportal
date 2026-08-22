"""Replace the initial catalog categories with the approved household categories.

Revision ID: 033_catalog_category_refresh
Revises: 032_mail_transaction_correlation

Existing products are retained and moved to GENERAL HOUSEHOLDS because the
approved category list does not provide a product-specific mapping for the
legacy food and household fixtures.
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "033_catalog_category_refresh"
down_revision: str | None = "032_mail_transaction_correlation"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


CATEGORY_NAMES = (
    "GLASSWARES",
    "MELAMINEWARES",
    "PLASTICWARES",
    "TOYS",
    "KITCHEN UTENSILS",
    "CLEANING ITEMS",
    "GENERAL HOUSEHOLDS",
)


def upgrade() -> None:
    category_values = ", ".join(
        f"('{name}', {sort_order})"
        for sort_order, name in enumerate(CATEGORY_NAMES, start=1)
    )
    quoted_names = ", ".join(f"'{name}'" for name in CATEGORY_NAMES)

    op.execute(
        sa.text(
            f"""
            INSERT INTO product_categories (name, active, sort_order, created_at)
            SELECT desired.name, TRUE, desired.sort_order, NOW()
            FROM (VALUES {category_values}) AS desired(name, sort_order)
            ON CONFLICT (name) DO UPDATE
            SET active = TRUE, sort_order = EXCLUDED.sort_order
            """
        )
    )
    op.execute(
        sa.text(
            f"""
            UPDATE products
            SET category = CASE
                WHEN UPPER(BTRIM(category)) IN ({quoted_names})
                    THEN UPPER(BTRIM(category))
                ELSE 'GENERAL HOUSEHOLDS'
            END,
            updated_at = NOW()
            """
        )
    )
    op.execute(
        sa.text(
            f"""
            DELETE FROM product_categories
            WHERE UPPER(BTRIM(name)) NOT IN ({quoted_names})
            """
        )
    )


def downgrade() -> None:
    raise RuntimeError(
        "033_catalog_category_refresh is a data migration and cannot restore the previous product-category assignments"
    )
