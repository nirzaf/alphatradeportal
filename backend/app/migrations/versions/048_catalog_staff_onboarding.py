"""Require newly invited Catalog Staff to replace their temporary password."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "048_catalog_staff_onboarding"
down_revision: str | None = "047_stock_reserved_invariant"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None
migration_safety = {
    "revision": "048_catalog_staff_onboarding",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    op.add_column(
        "portal_users",
        sa.Column(
            "password_change_required", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
    )


def downgrade() -> None:
    op.drop_column("portal_users", "password_change_required")
