"""Normalize portal identity fields and enforce nullable uniqueness."""

from typing import Sequence, Union

from alembic import op

revision: str = "019_identity_normalization"
down_revision: Union[str, None] = "018_outbox_retry_schedule"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Preserve the earliest bound profile for a case-insensitive duplicate and
    # clear the loser before the new unique index is created. This keeps the
    # migration safe even when legacy admin data contains Foo@example.com and
    # foo@example.com as separate portal rows.
    op.execute(
        """
        WITH ranked AS (
            SELECT id, row_number() OVER (
                PARTITION BY lower(btrim(email))
                ORDER BY (auth_user_id IS NOT NULL) DESC, id
            ) AS duplicate_rank
            FROM portal_users
            WHERE email IS NOT NULL
        )
        UPDATE portal_users AS users
        SET email = NULL
        FROM ranked
        WHERE users.id = ranked.id AND ranked.duplicate_rank > 1
        """
    )
    op.execute("UPDATE portal_users SET email = lower(btrim(email)) WHERE email IS NOT NULL")
    op.execute(
        """
        WITH ranked AS (
            SELECT id, row_number() OVER (
                PARTITION BY phone
                ORDER BY (auth_user_id IS NOT NULL) DESC, id
            ) AS duplicate_rank
            FROM portal_users
            WHERE phone IS NOT NULL
        )
        UPDATE portal_users AS users
        SET phone = NULL
        FROM ranked
        WHERE users.id = ranked.id AND ranked.duplicate_rank > 1
        """
    )
    op.execute("ALTER TABLE portal_users DROP CONSTRAINT IF EXISTS users_email_key")
    op.execute("ALTER TABLE portal_users DROP CONSTRAINT IF EXISTS portal_users_email_key")
    op.execute("ALTER TABLE portal_users DROP CONSTRAINT IF EXISTS uq_users_email")
    op.execute("ALTER TABLE portal_users DROP CONSTRAINT IF EXISTS uq_portal_users_email")
    op.execute("DROP INDEX IF EXISTS ix_users_email")
    op.execute("DROP INDEX IF EXISTS ix_portal_users_email")
    op.execute(
        "CREATE UNIQUE INDEX ix_portal_users_email_lower "
        "ON portal_users (lower(email)) WHERE email IS NOT NULL"
    )
    op.execute(
        "CREATE UNIQUE INDEX ix_portal_users_phone ON portal_users (phone) WHERE phone IS NOT NULL"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_portal_users_phone")
    op.execute("DROP INDEX IF EXISTS ix_portal_users_email_lower")
    op.execute(
        "CREATE UNIQUE INDEX ix_portal_users_email ON portal_users (email) WHERE email IS NOT NULL"
    )
