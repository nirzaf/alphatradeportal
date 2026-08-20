"""Add structured notification localization payloads.

Revision ID: 027_localized_notifications
Revises: 026_localized_catalog_content
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "027_localized_notifications"
down_revision: Union[str, None] = "026_localized_catalog_content"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("notifications", sa.Column("title_key", sa.String(length=100), nullable=True))
    op.add_column("notifications", sa.Column("body_key", sa.String(length=100), nullable=True))
    op.add_column("notifications", sa.Column("variables_json", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("notifications", "variables_json")
    op.drop_column("notifications", "body_key")
    op.drop_column("notifications", "title_key")
