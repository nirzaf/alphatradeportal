"""Separate portal identities from authentication ownership."""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "002"
down_revision: Union[str, None] = "001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.rename_table("users", "portal_users")
    op.drop_column("portal_users", "password_hash")
    op.add_column("portal_users", sa.Column("auth_user_id", sa.String(64), nullable=True))
    op.create_index("ix_portal_users_auth_user_id", "portal_users", ["auth_user_id"], unique=True)

    op.create_table(
        "auth_audit_logs",
        sa.Column("id", sa.BigInteger, primary_key=True, autoincrement=True),
        sa.Column("auth_user_id", sa.String(64), nullable=True),
        sa.Column("portal_user_id", sa.BigInteger, nullable=True),
        sa.Column("actor_user_id", sa.BigInteger, nullable=True),
        sa.Column("event_type", sa.String(80), nullable=False),
        sa.Column("outcome", sa.String(20), nullable=False),
        sa.Column("ip_address", sa.String(64), nullable=True),
        sa.Column("user_agent", sa.String(512), nullable=True),
        sa.Column("metadata", sa.JSON, nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_auth_audit_logs_auth_user_id", "auth_audit_logs", ["auth_user_id"])
    op.create_index("ix_auth_audit_logs_portal_user_id", "auth_audit_logs", ["portal_user_id"])


def downgrade() -> None:
    op.drop_table("auth_audit_logs")
    op.drop_index("ix_portal_users_auth_user_id", table_name="portal_users")
    op.add_column(
        "portal_users",
        sa.Column("password_hash", sa.String(255), nullable=False, server_default=""),
    )
    op.drop_column("portal_users", "auth_user_id")
    op.rename_table("portal_users", "users")
