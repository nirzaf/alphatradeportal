"""Add responsive product image metadata and durable derived-object cleanup.

Revision ID: 041_responsive_image_derivatives
Revises: 040_campaign_fanout_jobs
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "041_responsive_image_derivatives"
down_revision: str | None = "040_campaign_fanout_jobs"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "product_images", sa.Column("responsive_sources", postgresql.JSONB(), nullable=True)
    )
    op.add_column("product_images", sa.Column("responsive_source_url", sa.Text(), nullable=True))
    op.add_column(
        "product_images", sa.Column("responsive_source_sha256", sa.String(length=64), nullable=True)
    )
    op.add_column(
        "product_images", sa.Column("responsive_last_error", sa.String(length=200), nullable=True)
    )
    op.add_column(
        "product_images",
        sa.Column("responsive_attempts", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "product_images",
        sa.Column(
            "responsive_next_attempt_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.add_column(
        "product_images",
        sa.Column("responsive_updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        "ix_product_images_responsive_pending",
        "product_images",
        ["responsive_next_attempt_at", "id"],
        postgresql_where=sa.text("responsive_sources IS NULL"),
    )
    op.create_table(
        "derived_asset_cleanup_jobs",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("object_key", sa.String(length=255), nullable=False, unique=True),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="pending"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "available_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.String(length=500), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint("status IN ('pending','processing')", name="ck_derived_cleanup_status"),
    )
    op.create_index(
        "ix_derived_asset_cleanup_claimable",
        "derived_asset_cleanup_jobs",
        ["status", "available_at", "id"],
    )
    op.execute(
        """
        CREATE FUNCTION enqueue_product_image_variant_cleanup() RETURNS trigger AS $$
        BEGIN
          INSERT INTO derived_asset_cleanup_jobs (object_key)
          SELECT source->>'objectKey'
          FROM jsonb_array_elements(COALESCE(OLD.responsive_sources, '[]'::jsonb)) AS source
          WHERE COALESCE(source->>'objectKey', '') <> ''
          ON CONFLICT (object_key) DO NOTHING;
          RETURN OLD;
        END;
        $$ LANGUAGE plpgsql
        """
    )
    op.execute(
        """
        CREATE TRIGGER trg_product_image_variant_cleanup
        BEFORE DELETE ON product_images
        FOR EACH ROW EXECUTE FUNCTION enqueue_product_image_variant_cleanup()
        """
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_product_image_variant_cleanup ON product_images")
    op.execute("DROP FUNCTION IF EXISTS enqueue_product_image_variant_cleanup()")
    op.drop_index("ix_derived_asset_cleanup_claimable", table_name="derived_asset_cleanup_jobs")
    op.drop_table("derived_asset_cleanup_jobs")
    op.drop_index("ix_product_images_responsive_pending", table_name="product_images")
    op.drop_column("product_images", "responsive_updated_at")
    op.drop_column("product_images", "responsive_next_attempt_at")
    op.drop_column("product_images", "responsive_attempts")
    op.drop_column("product_images", "responsive_last_error")
    op.drop_column("product_images", "responsive_source_sha256")
    op.drop_column("product_images", "responsive_source_url")
    op.drop_column("product_images", "responsive_sources")
