"""Store configurable selling-unit composition and immutable order snapshots.

Existing prices, stock, offers, order quantities and totals are preserved. Only
the newly added product piece count is backfilled from the stored legacy token.
"""

import re

import sqlalchemy as sa
from alembic import op

revision = "055_configurable_selling_units"
down_revision = "054_expand_price_units"
branch_labels = None
depends_on = None

migration_safety = {
    "revision": "055_configurable_selling_units",
    "classification": "high_risk",
    "previous_release_compatible": False,
    "destructive_operations": [
        "drop_constraint",
        "configurable_selling_unit_data_incompatible_with_previous_release",
    ],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": True,
    "recovery_strategy": "recovery_controlled_release",
}

OLD_UNITS = ("each", "10pc", "12pc", "24pc", "40pc", "60pc")
NEW_UNITS = ("pcs", "card", "case", "box", "bottle", "pack", "bundle", "custom")
ALL_UNITS = OLD_UNITS + NEW_UNITS
PRODUCT_UNIT_CHECK = "price_unit IN (" + ", ".join(f"'{unit}'" for unit in ALL_UNITS) + ")"
ORDER_UNIT_CHECK = "price_unit IS NULL OR (" + PRODUCT_UNIT_CHECK + ")"
PRODUCT_COHERENCE_CHECK = (
    "pieces_per_unit > 0 AND ((price_unit = 'each' AND pieces_per_unit = 1 "
    "AND custom_unit_label IS NULL) OR "
    "(price_unit IN ('10pc', '12pc', '24pc', '40pc', '60pc') AND "
    "pieces_per_unit = substring(price_unit from '^[0-9]+')::integer "
    "AND custom_unit_label IS NULL) OR "
    "(price_unit = 'custom' AND custom_unit_label IS NOT NULL "
    "AND custom_unit_label = btrim(custom_unit_label) "
    "AND char_length(custom_unit_label) BETWEEN 1 AND 40 "
    "AND custom_unit_label !~ '[[:cntrl:]]') OR "
    "(price_unit IN ('pcs', 'card', 'case', 'box', 'bottle', 'pack', 'bundle') "
    "AND custom_unit_label IS NULL))"
)
ORDER_COHERENCE_CHECK = (
    "(pieces_per_unit IS NULL AND custom_unit_label IS NULL) OR (" + PRODUCT_COHERENCE_CHECK + ")"
)


def _check_constraints(table_name: str) -> dict[str, str]:
    inspector = sa.inspect(op.get_bind())
    constraints: dict[str, str] = {}
    for check in inspector.get_check_constraints(table_name):
        name = check.get("name")
        expression = check.get("sqltext")
        if isinstance(name, str) and name and isinstance(expression, str):
            constraints[name] = expression
    return constraints


def _find_price_unit_check(table_name: str, *, nullable: bool, expected: tuple[str, ...]) -> str:
    checks = _check_constraints(table_name)
    base_name = (
        "product_price_unit_allowed"
        if table_name == "products"
        else "order_item_price_unit_allowed"
    )
    candidates = (base_name, f"ck_{table_name}_{base_name}")
    found = [name for name in candidates if name in checks]
    if len(found) != 1:
        raise RuntimeError(f"Expected exactly one price-unit constraint on {table_name}")
    name = found[0]
    expression = checks[name]
    tokens = re.findall(r"'((?:[^']|'')*)'", expression)
    operators = re.findall(r"\b(AND|OR|NOT)\b", expression.upper())
    if (
        set(tokens) != set(expected)
        or len(tokens) != len(expected)
        or "PRICE_UNIT" not in expression.upper()
        or ("IS NULL" in expression.upper()) != nullable
        or operators != (["OR"] if nullable else [])
    ):
        raise RuntimeError(f"Unexpected price-unit constraint on {table_name}")
    return name


def _normalized_check_expression(expression: str) -> str:
    normalized = expression.lower()
    normalized = re.sub(r"::(?:text\[\]|character varying|text|integer)", "", normalized)
    normalized = normalized.replace('"substring"', "substring")
    normalized = re.sub(
        r"price_unit\s+in\s*\(([^()]*)\)",
        lambda match: f"price_unit = any (array[{match.group(1)}])",
        normalized,
    )
    normalized = re.sub(
        r"char_length\s*\(\s*custom_unit_label\s*\)\s+between\s+1\s+and\s+40",
        "char_length(custom_unit_label) >= 1 and char_length(custom_unit_label) <= 40",
        normalized,
    )
    normalized = normalized.replace(
        "substring(price_unit from '^[0-9]+')",
        "substring(price_unit, '^[0-9]+')",
    )
    normalized = re.sub(r"[\s()\"]+", "", normalized)
    return normalized


def _require_coherence_check(table_name: str, base_name: str, expected: str) -> str:
    checks = _check_constraints(table_name)
    candidates = (base_name, f"ck_{table_name}_{base_name}")
    found = [name for name in candidates if name in checks]
    if len(found) != 1:
        raise RuntimeError(
            f"Expected exactly one selling-unit coherence constraint on {table_name}"
        )
    name = found[0]
    if _normalized_check_expression(checks[name]) != _normalized_check_expression(expected):
        raise RuntimeError(
            f"Unexpected selling-unit coherence constraint definition on {table_name}: "
            f"actual={_normalized_check_expression(checks[name])}; "
            f"expected={_normalized_check_expression(expected)}"
        )
    return name


def _require_previous_contract() -> tuple[str, str]:
    inspector = sa.inspect(op.get_bind())
    product_columns = {column["name"]: column for column in inspector.get_columns("products")}
    item_columns = {column["name"]: column for column in inspector.get_columns("order_items")}
    product_unit = product_columns.get("price_unit")
    item_unit = item_columns.get("price_unit")
    if (
        product_unit is None
        or product_unit["nullable"]
        or "'each'" not in str(product_unit.get("default", "")).lower()
        or item_unit is None
        or not item_unit["nullable"]
    ):
        raise RuntimeError("Unexpected product or order-item price_unit column contract")
    product_count = "pieces_per_unit" in product_columns
    item_count = "pieces_per_unit" in item_columns
    product_label = "custom_unit_label" in product_columns
    item_label = "custom_unit_label" in item_columns
    if len({product_count, product_label}) != 1 or len({item_count, item_label}) != 1:
        raise RuntimeError("Unexpected partial selling-unit metadata schema")
    product_check = _find_price_unit_check("products", nullable=False, expected=OLD_UNITS)
    item_check = _find_price_unit_check("order_items", nullable=True, expected=OLD_UNITS)
    product_metadata_check = _metadata_checks_exist("products", "product_selling_unit_coherent")
    item_metadata_check = _metadata_checks_exist("order_items", "order_item_selling_unit_coherent")
    if product_count:
        _require_coherence_check(
            "products", "product_selling_unit_coherent", PRODUCT_COHERENCE_CHECK
        )
    if item_count:
        _require_coherence_check(
            "order_items", "order_item_selling_unit_coherent", ORDER_COHERENCE_CHECK
        )
    if product_metadata_check != product_count or item_metadata_check != item_count:
        raise RuntimeError("Unexpected partial selling-unit coherence constraints")
    return product_check, item_check


def _metadata_checks_exist(table_name: str, base_name: str) -> bool:
    checks = _check_constraints(table_name)
    return base_name in checks or f"ck_{table_name}_{base_name}" in checks


def _require_055_contract() -> tuple[str, str]:
    product_check = _find_price_unit_check("products", nullable=False, expected=ALL_UNITS)
    item_check = _find_price_unit_check("order_items", nullable=True, expected=ALL_UNITS)
    inspector = sa.inspect(op.get_bind())
    product_columns = {column["name"] for column in inspector.get_columns("products")}
    item_columns = {column["name"] for column in inspector.get_columns("order_items")}
    if (
        not {"pieces_per_unit", "custom_unit_label"} <= product_columns
        or not {
            "pieces_per_unit",
            "custom_unit_label",
        }
        <= item_columns
    ):
        raise RuntimeError("Selling-unit metadata columns are missing")
    _require_coherence_check("products", "product_selling_unit_coherent", PRODUCT_COHERENCE_CHECK)
    _require_coherence_check(
        "order_items", "order_item_selling_unit_coherent", ORDER_COHERENCE_CHECK
    )
    return product_check, item_check


def upgrade() -> None:
    product_check, item_check = _require_previous_contract()
    inspector = sa.inspect(op.get_bind())
    product_columns = {column["name"] for column in inspector.get_columns("products")}
    item_columns = {column["name"] for column in inspector.get_columns("order_items")}
    if "pieces_per_unit" not in product_columns:
        op.add_column(
            "products",
            sa.Column("pieces_per_unit", sa.Integer(), server_default="1", nullable=False),
        )
    if "custom_unit_label" not in product_columns:
        op.add_column("products", sa.Column("custom_unit_label", sa.String(40), nullable=True))
    if "pieces_per_unit" not in item_columns:
        op.add_column("order_items", sa.Column("pieces_per_unit", sa.Integer(), nullable=True))
    if "custom_unit_label" not in item_columns:
        op.add_column("order_items", sa.Column("custom_unit_label", sa.String(40), nullable=True))

    # This is the only data update: populate the newly added count from the
    # product's stored token, leaving every existing commercial value intact.
    op.execute(
        sa.text(
            "UPDATE products SET pieces_per_unit = CASE price_unit "
            "WHEN '10pc' THEN 10 WHEN '12pc' THEN 12 WHEN '24pc' THEN 24 "
            "WHEN '40pc' THEN 40 WHEN '60pc' THEN 60 ELSE 1 END"
        )
    )

    op.drop_constraint(op.f(product_check), "products", type_="check")
    op.create_check_constraint("product_price_unit_allowed", "products", PRODUCT_UNIT_CHECK)
    op.drop_constraint(op.f(item_check), "order_items", type_="check")
    op.create_check_constraint("order_item_price_unit_allowed", "order_items", ORDER_UNIT_CHECK)
    if not _metadata_checks_exist("products", "product_selling_unit_coherent"):
        op.create_check_constraint(
            "product_selling_unit_coherent", "products", PRODUCT_COHERENCE_CHECK
        )
    if not _metadata_checks_exist("order_items", "order_item_selling_unit_coherent"):
        op.create_check_constraint(
            "order_item_selling_unit_coherent", "order_items", ORDER_COHERENCE_CHECK
        )


def _has_incompatible_data() -> bool:
    bind = op.get_bind()
    unsupported_product = bind.execute(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM products WHERE price_unit NOT IN "
            "('each', '10pc', '12pc', '24pc', '40pc', '60pc') OR custom_unit_label IS NOT NULL "
            "OR pieces_per_unit IS DISTINCT FROM CASE price_unit "
            "WHEN '10pc' THEN 10 WHEN '12pc' THEN 12 WHEN '24pc' THEN 24 "
            "WHEN '40pc' THEN 40 WHEN '60pc' THEN 60 ELSE 1 END)"
        )
    ).scalar_one()
    unsupported_item = bind.execute(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM order_items WHERE "
            "(price_unit IS NOT NULL AND price_unit NOT IN "
            "('each', '10pc', '12pc', '24pc', '40pc', '60pc')) OR custom_unit_label IS NOT NULL "
            "OR (pieces_per_unit IS NOT NULL AND (price_unit IS NULL OR "
            "pieces_per_unit IS DISTINCT FROM CASE price_unit "
            "WHEN '10pc' THEN 10 WHEN '12pc' THEN 12 WHEN '24pc' THEN 24 "
            "WHEN '40pc' THEN 40 WHEN '60pc' THEN 60 ELSE 1 END)))"
        )
    ).scalar_one()
    return bool(unsupported_product or unsupported_item)


def downgrade() -> None:
    product_check, item_check = _require_055_contract()
    if _has_incompatible_data():
        raise RuntimeError(
            "Cannot downgrade configurable selling units while products or order items use "
            "new unit codes, custom labels, or incompatible piece counts"
        )
    op.drop_constraint(op.f(product_check), "products", type_="check")
    op.create_check_constraint(
        "product_price_unit_allowed",
        "products",
        "price_unit IN ('each', '10pc', '12pc', '24pc', '40pc', '60pc')",
    )
    op.drop_constraint(op.f(item_check), "order_items", type_="check")
    op.create_check_constraint(
        "order_item_price_unit_allowed",
        "order_items",
        "price_unit IS NULL OR price_unit IN ('each', '10pc', '12pc', '24pc', '40pc', '60pc')",
    )
