"""Allow the Super Admin role in order status history.

Revision ID: 010_super_admin_history_role
Revises: 009_image_enhancement_approval
"""
from alembic import op
import sqlalchemy as sa


revision = "010_super_admin_history_role"
down_revision = "009_image_enhancement_approval"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column(
        "order_status_history",
        "actor_role",
        existing_type=sa.String(length=10),
        type_=sa.String(length=20),
        existing_nullable=True,
    )


def downgrade() -> None:
    op.alter_column(
        "order_status_history",
        "actor_role",
        existing_type=sa.String(length=20),
        type_=sa.String(length=10),
        existing_nullable=True,
    )
