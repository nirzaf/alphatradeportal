"""Allow mobile-primary buyers without a contact email.

Revision ID: 008_mobile_buyer_auth
Revises: 007_user_language_preference
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "008_mobile_buyer_auth"
down_revision: Union[str, None] = "007_user_language_preference"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.alter_column(
        "portal_users",
        "email",
        existing_type=sa.String(length=190),
        nullable=True,
    )


def downgrade() -> None:
    connection = op.get_bind()
    missing_email_count = connection.execute(
        sa.text("SELECT COUNT(*) FROM portal_users WHERE email IS NULL")
    ).scalar_one()
    if missing_email_count:
        raise RuntimeError("Cannot make portal_users.email required while mobile-only buyers exist")
    op.alter_column(
        "portal_users",
        "email",
        existing_type=sa.String(length=190),
        nullable=False,
    )
