"""Persist the recipient locale for transactional SMS jobs.

Revision ID: 028_localized_sms_outbox
Revises: 027_localized_notifications
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision = "028_localized_sms_outbox"
down_revision = "027_localized_notifications"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("sms_outbox", sa.Column("language", sa.String(length=2), nullable=True))


def downgrade() -> None:
    op.drop_column("sms_outbox", "language")
