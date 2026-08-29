"""Add transactional portal feedback entries."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "035_portal_feedback"
down_revision: str | None = "034_catalog_analytics"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "feedback_entries",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("source_portal", sa.String(length=16), nullable=False),
        sa.Column("category", sa.String(length=32), nullable=False),
        sa.Column("subject", sa.String(length=160), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("page_path", sa.String(length=1024), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="new"),
        sa.Column(
            "submitter_user_id",
            sa.BigInteger(),
            sa.ForeignKey("portal_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("submitter_auth_user_id_snapshot", sa.String(length=64), nullable=True),
        sa.Column("submitter_name_snapshot", sa.String(length=120), nullable=True),
        sa.Column("submitter_email_snapshot", sa.String(length=190), nullable=True),
        sa.Column("submitter_role_snapshot", sa.String(length=20), nullable=True),
        sa.Column("submitter_business_name_snapshot", sa.String(length=160), nullable=True),
        sa.Column("internal_notes", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "resolved_by_user_id",
            sa.BigInteger(),
            sa.ForeignKey("portal_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.CheckConstraint(
            "source_portal IN ('buyer','admin')", name="valid_feedback_source_portal"
        ),
        sa.CheckConstraint(
            "category IN ('general','bug','feature_request','support','other')",
            name="valid_feedback_category",
        ),
        sa.CheckConstraint(
            "status IN ('new','in_review','resolved','dismissed')", name="valid_feedback_status"
        ),
    )
    op.create_index(
        "ix_feedback_entries_status_created_at", "feedback_entries", ["status", "created_at"]
    )
    op.create_index(
        "ix_feedback_entries_source_created_at", "feedback_entries", ["source_portal", "created_at"]
    )
    op.create_index(
        "ix_feedback_entries_submitter_user_id", "feedback_entries", ["submitter_user_id"]
    )
    op.create_index("ix_feedback_entries_created_at", "feedback_entries", ["created_at"])


def downgrade() -> None:
    for index in (
        "ix_feedback_entries_created_at",
        "ix_feedback_entries_submitter_user_id",
        "ix_feedback_entries_source_created_at",
        "ix_feedback_entries_status_created_at",
    ):
        op.drop_index(index, table_name="feedback_entries")
    op.drop_table("feedback_entries")
