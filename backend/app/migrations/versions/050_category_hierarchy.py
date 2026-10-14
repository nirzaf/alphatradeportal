"""Add category ancestry without changing existing categories or product assignments."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "050_category_hierarchy"
down_revision: str | None = "049_category_name_case_unique"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None
migration_safety = {
    "revision": "050_category_hierarchy",
    "classification": "high_risk",
    "previous_release_compatible": False,
    "destructive_operations": ["hierarchy_semantics_incompatible_with_previous_release"],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": True,
    "recovery_strategy": "recovery_controlled_release",
}


def upgrade() -> None:
    op.add_column("product_categories", sa.Column("parent_id", sa.BigInteger(), nullable=True))
    op.create_foreign_key(
        "fk_product_categories_parent",
        "product_categories",
        "product_categories",
        ["parent_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_index("ix_product_categories_parent_id", "product_categories", ["parent_id"])


def downgrade() -> None:
    op.drop_index("ix_product_categories_parent_id", table_name="product_categories")
    op.drop_constraint("fk_product_categories_parent", "product_categories", type_="foreignkey")
    op.drop_column("product_categories", "parent_id")
