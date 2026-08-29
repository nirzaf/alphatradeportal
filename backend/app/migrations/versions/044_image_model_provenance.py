"""Persist image enhancement model execution provenance.

Revision ID: 044_image_model_provenance
Revises: 043_mai_queue_notifications
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "044_image_model_provenance"
down_revision: str | None = "043_mai_queue_notifications"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    for table_name in ("product_image_jobs", "media_asset_jobs"):
        op.add_column(table_name, sa.Column("model", sa.String(length=120), nullable=True))
        op.add_column(table_name, sa.Column("provider", sa.String(length=40), nullable=True))
        op.add_column(table_name, sa.Column("executed_model", sa.String(length=120), nullable=True))
        op.add_column(table_name, sa.Column("provider_model", sa.String(length=120), nullable=True))
        op.add_column(
            table_name,
            sa.Column(
                "model_verification_status",
                sa.String(length=20),
                nullable=False,
                server_default="unverified",
            ),
        )
        op.add_column(
            table_name, sa.Column("model_verified_at", sa.DateTime(timezone=True), nullable=True)
        )
        op.create_index(
            f"ix_{table_name}_model_verification",
            table_name,
            ["model", "model_verification_status", "updated_at"],
        )

    # Product enhancements already had the selected model.  Backfill only
    # the queued model and provider identity; old completed work remains
    # explicitly unverified because no provider-boundary evidence existed.
    op.execute(
        sa.text(
            """
            UPDATE product_image_jobs AS jobs
            SET model = enhancements.model,
                provider = CASE
                    WHEN enhancements.model LIKE 'mai-%' THEN 'azure-mai'
                    WHEN enhancements.model LIKE 'gemini-%' THEN 'google-gemini'
                    ELSE NULL
                END
            FROM product_image_enhancements AS enhancements
            WHERE jobs.enhancement_id = enhancements.id
              AND jobs.model IS NULL
            """
        )
    )


def downgrade() -> None:
    for table_name in ("media_asset_jobs", "product_image_jobs"):
        op.drop_index(f"ix_{table_name}_model_verification", table_name=table_name)
        op.drop_column(table_name, "model_verified_at")
        op.drop_column(table_name, "model_verification_status")
        op.drop_column(table_name, "provider_model")
        op.drop_column(table_name, "executed_model")
        op.drop_column(table_name, "provider")
        op.drop_column(table_name, "model")
