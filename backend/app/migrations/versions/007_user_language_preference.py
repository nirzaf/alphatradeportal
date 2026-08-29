"""Persist the user's portal language preference.

Revision ID: 007_user_language_preference
Revises: 006_image_enhancement
"""

import sqlalchemy as sa
from alembic import op

revision = "007_user_language_preference"
down_revision = "006_image_enhancement"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "portal_users",
        sa.Column(
            "language_preference",
            sa.String(length=2),
            nullable=False,
            server_default="en",
        ),
    )


def downgrade() -> None:
    op.drop_column("portal_users", "language_preference")
