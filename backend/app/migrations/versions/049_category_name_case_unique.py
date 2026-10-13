"""Make category uniqueness match the case-insensitive category lookup."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import context, op

revision: str = "049_category_name_case_unique"
down_revision: str | None = "048_catalog_staff_onboarding"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None
migration_safety = {
    "revision": "049_category_name_case_unique",
    "classification": "high_risk",
    "previous_release_compatible": False,
    "destructive_operations": ["constraint_addition_requires_clean_data"],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": True,
    "recovery_strategy": "recovery_controlled_release",
}


def upgrade() -> None:
    if context.is_offline_mode():
        raise RuntimeError("Cannot verify category uniqueness in offline migration mode")
    duplicate = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT 1 FROM product_categories GROUP BY lower(name) HAVING count(*) > 1 LIMIT 1"
            )
        )
        .first()
    )
    if duplicate is not None:
        raise RuntimeError("Resolve case-insensitive duplicate category names before migrating")
    invalid = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT 1 FROM product_categories WHERE name <> btrim(name) OR name = '' LIMIT 1"
            )
        )
        .first()
    )
    orphan = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT 1 FROM products p LEFT JOIN product_categories c ON c.name = p.category WHERE c.id IS NULL OR (p.active AND NOT c.active) LIMIT 1"
            )
        )
        .first()
    )
    if invalid is not None or orphan is not None:
        raise RuntimeError(
            "Resolve ambiguous category names/references before migrating; no data was changed"
        )
    op.create_index(
        "uq_product_categories_name_lower",
        "product_categories",
        [sa.text("lower(name)")],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("uq_product_categories_name_lower", table_name="product_categories")
