"""Prevent on-hand stock from being lowered below open reservations.

Revision ID: 047_stock_reserved_invariant
Revises: 046_buyer_portal_features

The application rejects unsafe stock edits before this constraint is installed.
The migration still checks existing rows and fails closed rather than changing
stock or reservations to make the constraint pass.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import context, op

revision: str = "047_stock_reserved_invariant"
down_revision: str | None = "046_buyer_portal_features"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

migration_safety = {
    "revision": "047_stock_reserved_invariant",
    "classification": "high_risk",
    "previous_release_compatible": False,
    "destructive_operations": ["constraint_addition_requires_clean_data"],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": True,
    "recovery_strategy": "recovery_controlled_release",
}

CONSTRAINT_NAME = "ck_products_stock_not_below_reserved"
CONDITION = "stock >= reserved_stock"


def _assert_no_existing_violations(bind) -> None:
    if context.is_offline_mode():
        raise RuntimeError("Cannot verify product stock reservations in offline migration mode")
    violation = bind.execute(
        sa.text("SELECT id FROM products WHERE stock < reserved_stock LIMIT 1")
    ).first()
    if violation is not None:
        raise RuntimeError(
            "Migration refused: products contain stock below reserved_stock; "
            "resolve the inventory discrepancy before adding the constraint"
        )


def upgrade() -> None:
    bind = op.get_bind()
    _assert_no_existing_violations(bind)
    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("products", recreate="always") as batch_op:
            batch_op.create_check_constraint(CONSTRAINT_NAME, CONDITION)
    else:
        op.create_check_constraint(CONSTRAINT_NAME, "products", CONDITION)


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("products", recreate="always") as batch_op:
            batch_op.drop_constraint(CONSTRAINT_NAME, type_="check")
    else:
        op.drop_constraint(CONSTRAINT_NAME, "products", type_="check")
