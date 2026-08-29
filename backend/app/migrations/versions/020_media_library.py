"""Create media_assets table for admin media library and camera uploads."""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "020_media_library"
down_revision: Union[str, None] = "019_identity_normalization"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "media_assets",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "actor_user_id",
            sa.BigInteger(),
            sa.ForeignKey("portal_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("filename", sa.String(255), nullable=False),
        sa.Column("object_key", sa.String(255), nullable=False, unique=True),
        sa.Column("public_url", sa.Text(), nullable=False),
        sa.Column("mime_type", sa.String(80), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=True),
        sa.Column("height", sa.Integer(), nullable=True),
        sa.Column("title", sa.String(255), nullable=True),
        sa.Column("alt_text", sa.String(255), nullable=True),
        sa.Column("status", sa.String(30), nullable=False, server_default="active"),
        sa.Column("enhanced_url", sa.Text(), nullable=True),
        sa.Column(
            "enhancement_status", sa.String(30), nullable=False, server_default="not_started"
        ),
        sa.Column("enhancement_error", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            onupdate=sa.func.now(),
            nullable=False,
        ),
    )
    op.execute("CREATE INDEX ix_media_assets_created_at ON media_assets (created_at DESC)")
    op.create_index("ix_media_assets_status", "media_assets", ["status"])
    op.create_index("ix_media_assets_actor_user_id", "media_assets", ["actor_user_id"])
    op.create_table(
        "media_asset_jobs",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "media_asset_id",
            sa.BigInteger(),
            sa.ForeignKey("media_assets.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("status", sa.String(20), nullable=False, server_default="queued"),
        sa.Column(
            "available_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("media_asset_id", name="uq_media_asset_jobs_asset"),
    )
    op.create_index("ix_media_asset_jobs_media_asset_id", "media_asset_jobs", ["media_asset_id"])
    op.create_index("ix_media_asset_jobs_status", "media_asset_jobs", ["status"])
    op.create_index("ix_media_asset_jobs_available_at", "media_asset_jobs", ["available_at"])


def downgrade() -> None:
    op.drop_index("ix_media_asset_jobs_available_at", table_name="media_asset_jobs")
    op.drop_index("ix_media_asset_jobs_status", table_name="media_asset_jobs")
    op.drop_index("ix_media_asset_jobs_media_asset_id", table_name="media_asset_jobs")
    op.drop_table("media_asset_jobs")
    op.drop_index("ix_media_assets_actor_user_id", table_name="media_assets")
    op.drop_index("ix_media_assets_status", table_name="media_assets")
    op.execute("DROP INDEX IF EXISTS ix_media_assets_created_at")
    op.drop_table("media_assets")
