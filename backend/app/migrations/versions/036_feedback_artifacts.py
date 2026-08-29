"""Add private feedback artifact metadata."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "036_feedback_artifacts"
down_revision: str | None = "035_portal_feedback"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "feedback_entries",
        sa.Column(
            "artifact_status", sa.String(length=20), nullable=False, server_default="legacy_missing"
        ),
    )
    op.add_column(
        "feedback_entries",
        sa.Column("screenshot_capture_failure_code", sa.String(length=48), nullable=True),
    )
    op.add_column(
        "feedback_entries", sa.Column("client_release_sha", sa.String(length=128), nullable=True)
    )
    op.add_column(
        "feedback_entries",
        sa.Column("diagnostic_event_count", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "feedback_entries",
        sa.Column("diagnostic_error_count", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "feedback_entries", sa.Column("diagnostics_schema_version", sa.Integer(), nullable=True)
    )
    op.create_check_constraint(
        "valid_feedback_artifact_status",
        "feedback_entries",
        "artifact_status IN ('complete','diagnostics_only','legacy_missing')",
    )
    op.create_check_constraint(
        "valid_feedback_diagnostic_event_count", "feedback_entries", "diagnostic_event_count >= 0"
    )
    op.create_check_constraint(
        "valid_feedback_diagnostic_error_count", "feedback_entries", "diagnostic_error_count >= 0"
    )
    op.create_table(
        "feedback_attachments",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "feedback_id",
            sa.BigInteger(),
            sa.ForeignKey("feedback_entries.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("bucket_name", sa.String(length=63), nullable=False),
        sa.Column("object_key", sa.String(length=512), nullable=False),
        sa.Column("filename", sa.String(length=190), nullable=False),
        sa.Column("mime_type", sa.String(length=100), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("width", sa.Integer(), nullable=True),
        sa.Column("height", sa.Integer(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint(
            "kind IN ('screenshot','diagnostics')", name="valid_feedback_attachment_kind"
        ),
        sa.CheckConstraint("size_bytes > 0", name="valid_feedback_attachment_size"),
        sa.CheckConstraint(
            "(kind = 'screenshot' AND width IS NOT NULL AND height IS NOT NULL) OR (kind = 'diagnostics' AND width IS NULL AND height IS NULL)",
            name="valid_feedback_attachment_dimensions",
        ),
        sa.UniqueConstraint("object_key", name="uq_feedback_attachments_object_key"),
        sa.UniqueConstraint("feedback_id", "kind", name="uq_feedback_attachments_feedback_kind"),
    )
    op.create_index("ix_feedback_attachments_feedback_id", "feedback_attachments", ["feedback_id"])


def downgrade() -> None:
    op.drop_index("ix_feedback_attachments_feedback_id", table_name="feedback_attachments")
    op.drop_table("feedback_attachments")
    for name in (
        "valid_feedback_diagnostic_error_count",
        "valid_feedback_diagnostic_event_count",
        "valid_feedback_artifact_status",
    ):
        op.drop_constraint(name, "feedback_entries", type_="check")
    for name in (
        "diagnostics_schema_version",
        "diagnostic_error_count",
        "diagnostic_event_count",
        "client_release_sha",
        "screenshot_capture_failure_code",
        "artifact_status",
    ):
        op.drop_column("feedback_entries", name)
