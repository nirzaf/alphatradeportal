"""Allow 40-piece and 60-piece sellable product units.

This migration widens the product and order-line token checks only. It does not
rewrite product or order data, and historical unknown order units remain NULL.
"""

import re

import sqlalchemy as sa
from alembic import op

revision = "054_expand_price_units"
down_revision = "053_product_price_unit"
branch_labels = None
depends_on = None

migration_safety = {
    "revision": "054_expand_price_units",
    "classification": "high_risk",
    "previous_release_compatible": False,
    "destructive_operations": [
        "drop_constraint",
        "40pc_and_60pc_price_units_incompatible_with_previous_release",
    ],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": True,
    "recovery_strategy": "recovery_controlled_release",
}

PRODUCT_PRICE_UNIT_CHECK = "price_unit IN ('each', '10pc', '12pc', '24pc', '40pc', '60pc')"
ORDER_ITEM_PRICE_UNIT_CHECK = "price_unit IS NULL OR (" + PRODUCT_PRICE_UNIT_CHECK + ")"


def _require_price_unit_contract(expected_tokens: tuple[str, ...]) -> dict[str, str]:
    inspector = sa.inspect(op.get_bind())
    product_columns = {column["name"]: column for column in inspector.get_columns("products")}
    order_item_columns = {column["name"]: column for column in inspector.get_columns("order_items")}
    product_unit = product_columns.get("price_unit")
    order_item_unit = order_item_columns.get("price_unit")
    if (
        product_unit is None
        or product_unit["nullable"]
        or "'each'" not in str(product_unit.get("default", "")).lower()
        or order_item_unit is None
        or not order_item_unit["nullable"]
    ):
        raise RuntimeError("Unexpected product or order-item price_unit column contract")

    expected_token_set = set(expected_tokens)
    expected_nullable_checks = (
        ("products", "product_price_unit_allowed", False),
        ("order_items", "order_item_price_unit_allowed", True),
    )
    constraint_names: dict[str, str] = {}
    for table_name, base_constraint_name, nullable_allowed in expected_nullable_checks:
        constraints = {
            constraint["name"]: constraint["sqltext"]
            for constraint in inspector.get_check_constraints(table_name)
        }
        # Alembic applies the shared metadata naming convention in the real
        # migration environment, while isolated migration tests may use the
        # explicit base name. Accept either established name and preserve it.
        accepted_names = (
            base_constraint_name,
            f"ck_{table_name}_{base_constraint_name}",
        )
        matching_names = [name for name in accepted_names if name in constraints]
        if len(matching_names) != 1:
            raise RuntimeError(
                f"Expected exactly one price-unit check for {table_name}"
            )
        constraint_name = matching_names[0]
        definition = constraints[constraint_name]
        if not isinstance(definition, str):
            raise RuntimeError(f"Unexpected definition for check constraint {constraint_name}")

        actual_tokens = re.findall(r"'((?:[^']|'')*)'", definition)
        logical_operators = re.findall(r"\b(AND|OR|NOT)\b", definition.upper())
        expected_operators = ["OR"] if nullable_allowed else []
        if (
            set(actual_tokens) != expected_token_set
            or len(actual_tokens) != len(expected_tokens)
            or "PRICE_UNIT" not in definition.upper()
            or ("IS NULL" in definition.upper()) != nullable_allowed
            or logical_operators != expected_operators
        ):
            raise RuntimeError(
                f"Unexpected definition for check constraint {constraint_name} on {table_name}"
            )
        constraint_names[table_name] = constraint_name

    return constraint_names


def upgrade() -> None:
    constraint_names = _require_price_unit_contract(("each", "10pc", "12pc", "24pc"))
    product_constraint = op.f(constraint_names["products"])
    order_item_constraint = op.f(constraint_names["order_items"])
    op.drop_constraint(product_constraint, "products", type_="check")
    op.create_check_constraint(product_constraint, "products", PRODUCT_PRICE_UNIT_CHECK)
    op.drop_constraint(order_item_constraint, "order_items", type_="check")
    op.create_check_constraint(
        order_item_constraint, "order_items", ORDER_ITEM_PRICE_UNIT_CHECK
    )


def downgrade() -> None:
    constraint_names = _require_price_unit_contract(
        ("each", "10pc", "12pc", "24pc", "40pc", "60pc")
    )
    has_extended_products = (
        op.get_bind()
        .execute(
            sa.text("SELECT EXISTS (SELECT 1 FROM products WHERE price_unit IN ('40pc', '60pc'))")
        )
        .scalar_one()
    )
    has_extended_order_items = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT EXISTS (SELECT 1 FROM order_items WHERE price_unit IN ('40pc', '60pc'))"
            )
        )
        .scalar_one()
    )
    if has_extended_products or has_extended_order_items:
        raise RuntimeError(
            "Cannot downgrade 054_expand_price_units while products or order items use 40pc or 60pc"
        )

    product_constraint = op.f(constraint_names["products"])
    order_item_constraint = op.f(constraint_names["order_items"])
    op.drop_constraint(product_constraint, "products", type_="check")
    op.create_check_constraint(
        product_constraint,
        "products",
        "price_unit IN ('each', '10pc', '12pc', '24pc')",
    )
    op.drop_constraint(order_item_constraint, "order_items", type_="check")
    op.create_check_constraint(
        order_item_constraint,
        "order_items",
        "price_unit IS NULL OR price_unit IN ('each', '10pc', '12pc', '24pc')",
    )
