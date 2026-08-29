"""Add durable product image enhancement state and queue.

Revision ID: 006_image_enhancement
Revises: 005_catalog_media
"""

import sqlalchemy as sa
from alembic import op

revision = "006_image_enhancement"
down_revision = "005_catalog_media"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "product_image_enhancements",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "product_image_id",
            sa.BigInteger(),
            sa.ForeignKey("product_images.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("source_sha256", sa.String(length=64), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="queued"),
        sa.Column("optimized_url", sa.Text(), nullable=True),
        sa.Column("model", sa.String(length=120), nullable=False),
        sa.Column("prompt_version", sa.String(length=80), nullable=False),
        sa.Column("width", sa.Integer(), nullable=True),
        sa.Column("height", sa.Integer(), nullable=True),
        sa.Column("mime_type", sa.String(length=80), nullable=True),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("leased_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("processed_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("product_image_id", name="uq_product_image_enhancements_image"),
    )
    op.create_index(
        "ix_product_image_enhancements_status", "product_image_enhancements", ["status"]
    )
    op.create_index(
        "ix_product_image_enhancements_next_attempt_at",
        "product_image_enhancements",
        ["next_attempt_at"],
    )
    op.create_table(
        "product_image_jobs",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "enhancement_id",
            sa.BigInteger(),
            sa.ForeignKey("product_image_enhancements.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("idempotency_key", sa.String(length=180), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="queued"),
        sa.Column(
            "available_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.UniqueConstraint("idempotency_key", name="uq_product_image_jobs_idempotency"),
    )
    op.create_index(
        "ix_product_image_jobs_enhancement_id", "product_image_jobs", ["enhancement_id"]
    )
    op.create_index("ix_product_image_jobs_status", "product_image_jobs", ["status"])
    op.create_index("ix_product_image_jobs_available_at", "product_image_jobs", ["available_at"])


def downgrade() -> None:
    op.drop_index("ix_product_image_jobs_available_at", table_name="product_image_jobs")
    op.drop_index("ix_product_image_jobs_status", table_name="product_image_jobs")
    op.drop_index("ix_product_image_jobs_enhancement_id", table_name="product_image_jobs")
    op.drop_table("product_image_jobs")
    op.drop_index(
        "ix_product_image_enhancements_next_attempt_at", table_name="product_image_enhancements"
    )
    op.drop_index("ix_product_image_enhancements_status", table_name="product_image_enhancements")
    op.drop_table("product_image_enhancements")
