"""Add administrator-owned staged product uploads.

Revision ID: 013_staged_product_uploads
Revises: 012_pg18_performance
"""

import sqlalchemy as sa
from alembic import op

revision = "013_staged_product_uploads"
down_revision = "012_pg18_performance"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "staged_product_uploads",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column(
            "actor_user_id",
            sa.BigInteger(),
            sa.ForeignKey("portal_users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "product_id",
            sa.BigInteger(),
            sa.ForeignKey("products.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("object_key", sa.String(length=255), nullable=False, unique=True),
        sa.Column("public_url", sa.Text(), nullable=False),
        sa.Column("mime_type", sa.String(length=80), nullable=False),
        sa.Column("detected_format", sa.String(length=20), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="pending"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        "ix_staged_product_uploads_actor_user_id", "staged_product_uploads", ["actor_user_id"]
    )
    op.create_index(
        "ix_staged_product_uploads_product_id", "staged_product_uploads", ["product_id"]
    )
    op.create_index("ix_staged_product_uploads_status", "staged_product_uploads", ["status"])
    op.create_index(
        "ix_staged_product_uploads_expires_at", "staged_product_uploads", ["expires_at"]
    )


def downgrade() -> None:
    op.drop_index("ix_staged_product_uploads_expires_at", table_name="staged_product_uploads")
    op.drop_index("ix_staged_product_uploads_status", table_name="staged_product_uploads")
    op.drop_index("ix_staged_product_uploads_product_id", table_name="staged_product_uploads")
    op.drop_index("ix_staged_product_uploads_actor_user_id", table_name="staged_product_uploads")
    op.drop_table("staged_product_uploads")
