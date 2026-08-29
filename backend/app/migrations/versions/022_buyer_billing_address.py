"""Add province, city, and street_address columns to portal_users."""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "022_buyer_billing_address"
down_revision: Union[str, None] = "021_invoices_and_sms_outbox"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("portal_users", sa.Column("province", sa.String(80), nullable=True))
    op.add_column("portal_users", sa.Column("city", sa.String(120), nullable=True))
    op.add_column("portal_users", sa.Column("street_address", sa.String(255), nullable=True))


def downgrade() -> None:
    op.drop_column("portal_users", "street_address")
    op.drop_column("portal_users", "city")
    op.drop_column("portal_users", "province")
