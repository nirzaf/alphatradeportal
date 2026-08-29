"""Add the expired feedback artifact state.

Revision ID: 037_feedback_artifact_retention
Revises: 036_feedback_artifacts
"""

from collections.abc import Sequence

from alembic import op

revision: str = "037_feedback_artifact_retention"
down_revision: str | None = "036_feedback_artifacts"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_constraint("valid_feedback_artifact_status", "feedback_entries", type_="check")
    op.create_check_constraint(
        "valid_feedback_artifact_status",
        "feedback_entries",
        "artifact_status IN ('complete','diagnostics_only','legacy_missing','expired')",
    )


def downgrade() -> None:
    op.execute(
        "UPDATE feedback_entries SET artifact_status='legacy_missing' WHERE artifact_status='expired'"
    )
    op.drop_constraint("valid_feedback_artifact_status", "feedback_entries", type_="check")
    op.create_check_constraint(
        "valid_feedback_artifact_status",
        "feedback_entries",
        "artifact_status IN ('complete','diagnostics_only','legacy_missing')",
    )
