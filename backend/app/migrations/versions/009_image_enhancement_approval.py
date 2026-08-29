"""Require admin approval before enhanced images become catalog images.

Revision ID: 009_image_enhancement_approval
Revises: 008_mobile_buyer_auth
"""

import sqlalchemy as sa
from alembic import op

revision = "009_image_enhancement_approval"
down_revision = "008_mobile_buyer_auth"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "product_image_enhancements", sa.Column("candidate_url", sa.Text(), nullable=True)
    )
    op.add_column(
        "product_image_enhancements",
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "product_image_enhancements", sa.Column("reviewed_by", sa.BigInteger(), nullable=True)
    )
    op.create_foreign_key(
        "fk_product_image_enhancements_reviewed_by",
        "product_image_enhancements",
        "portal_users",
        ["reviewed_by"],
        ["id"],
        ondelete="SET NULL",
    )
    op.execute("""
        UPDATE product_image_enhancements
        SET status = 'approved',
            reviewed_at = COALESCE(processed_at, updated_at)
        WHERE status = 'ready' AND optimized_url IS NOT NULL
    """)


def downgrade() -> None:
    op.execute(
        "UPDATE product_image_enhancements SET status = 'ready' WHERE status = 'approved' AND optimized_url IS NOT NULL"
    )
    op.drop_constraint(
        "fk_product_image_enhancements_reviewed_by",
        "product_image_enhancements",
        type_="foreignkey",
    )
    op.drop_column("product_image_enhancements", "reviewed_by")
    op.drop_column("product_image_enhancements", "reviewed_at")
    op.drop_column("product_image_enhancements", "candidate_url")
