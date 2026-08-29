"""Add durable Gemini Batch API state and cost-optimized defaults.

Revision ID: 042_gemini_batch_cost_controls
Revises: 041_responsive_image_derivatives
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "042_gemini_batch_cost_controls"
down_revision: str | None = "041_responsive_image_derivatives"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    for table_name in ("product_image_jobs", "media_asset_jobs"):
        op.add_column(
            table_name, sa.Column("provider_batch_name", sa.String(length=255), nullable=True)
        )
        op.add_column(
            table_name,
            sa.Column("provider_batch_submitted_at", sa.DateTime(timezone=True), nullable=True),
        )
        op.create_index(
            f"ix_{table_name}_provider_pending",
            table_name,
            ["available_at", "id"],
            postgresql_where=sa.text("status = 'provider_pending'"),
        )

    op.execute(
        """
        UPDATE system_settings
        SET value = '"gemini-3.1-flash-lite-image"'::json
        WHERE key = 'image_enhancement_model'
          AND value::jsonb = '"gemini-3.1-flash-image"'::jsonb
        """
    )
    op.execute(
        """
        UPDATE system_settings
        SET value = '1024'::json
        WHERE key = 'image_enhancement_output_size'
          AND value::jsonb = '1200'::jsonb
        """
    )


def downgrade() -> None:
    op.execute(
        """
        UPDATE system_settings
        SET value = '"gemini-3.1-flash-image"'::json
        WHERE key = 'image_enhancement_model'
          AND value::jsonb = '"gemini-3.1-flash-lite-image"'::jsonb
        """
    )
    op.execute(
        """
        UPDATE system_settings
        SET value = '1200'::json
        WHERE key = 'image_enhancement_output_size'
          AND value::jsonb = '1024'::jsonb
        """
    )
    for table_name in ("media_asset_jobs", "product_image_jobs"):
        op.drop_index(f"ix_{table_name}_provider_pending", table_name=table_name)
        op.drop_column(table_name, "provider_batch_submitted_at")
        op.drop_column(table_name, "provider_batch_name")
