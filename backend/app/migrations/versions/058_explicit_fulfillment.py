"""Distinguish an untouched shipment quantity from an explicitly entered zero."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "058_explicit_fulfillment"
down_revision: str | None = "057_index_hygiene"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

migration_safety = {
    "revision": "058_explicit_fulfillment",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    columns = {column["name"] for column in sa.inspect(op.get_bind()).get_columns("order_items")}
    if "fulfilled_quantity_explicit" not in columns:
        op.add_column(
            "order_items",
            sa.Column(
                "fulfilled_quantity_explicit",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            ),
        )
    # Existing positive quantities are already meaningful partial/full values.
    # Existing zeroes were the old implicit-full default and remain unconfigured.
    op.execute(
        sa.text(
            "UPDATE order_items SET fulfilled_quantity_explicit = TRUE WHERE fulfilled_quantity > 0"
        )
    )


def downgrade() -> None:
    # Retain the explicitness marker so an application rollback does not erase
    # whether zero was deliberately entered. Older application versions ignore it.
    op.execute(sa.text("SELECT 1 FROM order_items LIMIT 1"))
