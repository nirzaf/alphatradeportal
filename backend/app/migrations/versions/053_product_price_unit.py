"""Add controlled product price units and nullable order-line snapshots.

Existing products receive ``each`` through PostgreSQL's constant server default.
Historical order lines remain NULL because their original pricing basis is
unverified. Downgrade intentionally retains both columns, their constraints,
and any values written after rollout so application rollback cannot erase data.
"""

import sqlalchemy as sa
from alembic import op

revision = "053_product_price_unit"
down_revision = "052_product_scheduled_offers"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "053_product_price_unit",
    "classification": "high_risk",
    "previous_release_compatible": False,
    "destructive_operations": ["non_each_price_unit_semantics_incompatible_with_previous_release"],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": True,
    "recovery_strategy": "recovery_controlled_release",
}

PRODUCT_PRICE_UNIT_CHECK = "price_unit IN ('each', '10pc', '12pc', '24pc')"
ORDER_ITEM_PRICE_UNIT_CHECK = "price_unit IS NULL OR (" + PRODUCT_PRICE_UNIT_CHECK + ")"


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    product_columns = {column["name"] for column in inspector.get_columns("products")}
    if "price_unit" not in product_columns:
        op.add_column(
            "products",
            sa.Column(
                "price_unit",
                sa.String(length=8),
                nullable=False,
                server_default=sa.text("'each'"),
            ),
        )
    product_checks = {
        constraint["name"]
        for constraint in sa.inspect(op.get_bind()).get_check_constraints("products")
    }
    if "product_price_unit_allowed" not in product_checks:
        op.create_check_constraint(
            "product_price_unit_allowed", "products", PRODUCT_PRICE_UNIT_CHECK
        )

    order_columns = {
        column["name"] for column in sa.inspect(op.get_bind()).get_columns("order_items")
    }
    if "price_unit" not in order_columns:
        op.add_column(
            "order_items",
            sa.Column("price_unit", sa.String(length=8), nullable=True),
        )
    order_checks = {
        constraint["name"]
        for constraint in sa.inspect(op.get_bind()).get_check_constraints("order_items")
    }
    if "order_item_price_unit_allowed" not in order_checks:
        op.create_check_constraint(
            "order_item_price_unit_allowed", "order_items", ORDER_ITEM_PRICE_UNIT_CHECK
        )


def downgrade() -> None:
    # Keep the defaults, columns, constraints, historical NULLs, and future
    # product/order snapshots across an application rollback and re-upgrade.
    op.execute(sa.text("SELECT 1 FROM products LIMIT 1"))
    op.execute(sa.text("SELECT 1 FROM order_items LIMIT 1"))
