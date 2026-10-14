"""Add normalized optional product category assignments."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "051_product_extra_categories"
down_revision: str | None = "050_category_hierarchy"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None
migration_safety = {
    "revision": "051_product_extra_categories",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    # Downgrade intentionally retains this data table so an application rollback
    # cannot destroy user-created assignments. Re-upgrade therefore accepts the
    # retained table and leaves its data intact.
    if not sa.inspect(op.get_bind()).has_table("product_additional_categories"):
        op.create_table(
            "product_additional_categories",
            sa.Column("product_id", sa.BigInteger(), nullable=False),
            sa.Column("category_id", sa.BigInteger(), nullable=False),
            sa.ForeignKeyConstraint(
                ["product_id"],
                ["products.id"],
                name="fk_product_additional_categories_product",
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["category_id"],
                ["product_categories.id"],
                name="fk_product_additional_categories_category",
                ondelete="RESTRICT",
            ),
            sa.PrimaryKeyConstraint(
                "product_id", "category_id", name="pk_product_additional_categories"
            ),
        )
        op.create_index(
            "ix_product_additional_categories_category_id",
            "product_additional_categories",
            ["category_id"],
        )


def downgrade() -> None:
    # Keep the additive assignment table and its rows while reverting the app.
    # The old release ignores it; a later upgrade recognizes and reuses it.
    op.execute(sa.text("SELECT 1 FROM product_additional_categories LIMIT 1"))
