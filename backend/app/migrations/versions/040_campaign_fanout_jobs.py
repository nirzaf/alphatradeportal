"""Add resumable promotional campaign fan-out jobs.

Revision ID: 040_campaign_fanout_jobs
Revises: 039_outbox_claim_ownership
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "040_campaign_fanout_jobs"
down_revision: str | None = "039_outbox_claim_ownership"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "campaign_jobs",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("idempotency_key", sa.String(length=80), nullable=False, unique=True),
        sa.Column("campaign_type", sa.String(length=40), nullable=False),
        sa.Column("banner_url", sa.Text(), nullable=False),
        sa.Column("link_url", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="queued"),
        sa.Column("last_buyer_id", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("processed_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("notifications_queued", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("sms_queued", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("emails_queued", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "next_attempt_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lock_token", sa.String(length=36), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column(
            "created_by",
            sa.BigInteger(),
            sa.ForeignKey("portal_users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "status IN ('queued','processing','completed','failed')",
            name="ck_campaign_jobs_valid_status",
        ),
        sa.CheckConstraint("processed_count >= 0", name="ck_campaign_jobs_processed_nonnegative"),
    )
    op.create_index(
        "ix_campaign_jobs_claimable",
        "campaign_jobs",
        ["status", "next_attempt_at", "locked_until", "created_at"],
    )
    op.create_table(
        "campaign_recipients",
        sa.Column(
            "campaign_job_id",
            sa.String(length=36),
            sa.ForeignKey("campaign_jobs.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "buyer_id",
            sa.BigInteger(),
            sa.ForeignKey("portal_users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )


def downgrade() -> None:
    op.drop_table("campaign_recipients")
    op.drop_index("ix_campaign_jobs_claimable", table_name="campaign_jobs")
    op.drop_table("campaign_jobs")
