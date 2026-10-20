"""Retain bounded structured diagnostics on image enhancement jobs."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "056_image_attempt_diagnostics"
down_revision: str | None = "055_configurable_selling_units"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

migration_safety = {
    "revision": "056_image_attempt_diagnostics",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    for table_name in ("product_image_jobs", "media_asset_jobs"):
        columns = {column["name"] for column in inspector.get_columns(table_name)}
        if "diagnostics" not in columns:
            op.add_column(table_name, sa.Column("diagnostics", sa.JSON(), nullable=True))


def downgrade() -> None:
    # Preserve operational evidence across application rollback and re-upgrade.
    op.execute(sa.text("SELECT 1 FROM product_image_jobs LIMIT 1"))
    op.execute(sa.text("SELECT 1 FROM media_asset_jobs LIMIT 1"))
