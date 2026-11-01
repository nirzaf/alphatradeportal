"""Add append-only task comments and explicit reminder receipts."""

from alembic import op

revision = "070_task_comments_and_reminders"
down_revision = "069_staff_low_stock_alerts"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "070_task_comments_and_reminders",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    op.execute(
        "ALTER TABLE internal_tasks ADD COLUMN IF NOT EXISTS reminder_enabled BOOLEAN "
        "NOT NULL DEFAULT false"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_internal_tasks_due_reminder "
        "ON internal_tasks(due_at, id) WHERE reminder_enabled AND due_at IS NOT NULL "
        "AND status <> 'completed'"
    )
    op.execute(
        r"""
CREATE TABLE IF NOT EXISTS task_comments (
 id BIGSERIAL PRIMARY KEY,
 operation_id UUID NOT NULL,
 request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
 task_id BIGINT NOT NULL REFERENCES internal_tasks(id) ON DELETE RESTRICT,
 author_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
 author_name_snapshot VARCHAR(120) NOT NULL,
 body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CONSTRAINT uq_task_comment_operation UNIQUE(operation_id)
)"""
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_task_comments_task_time "
        "ON task_comments(task_id, created_at, id)"
    )
    op.execute(
        "CREATE OR REPLACE TRIGGER task_comments_immutable BEFORE UPDATE OR DELETE "
        "ON task_comments FOR EACH ROW EXECUTE FUNCTION reject_task_evidence_change()"
    )
    op.execute(
        r"""
CREATE TABLE IF NOT EXISTS task_reminder_receipts (
 id BIGSERIAL PRIMARY KEY,
 task_id BIGINT NOT NULL REFERENCES internal_tasks(id) ON DELETE RESTRICT,
 assignee_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
 due_at TIMESTAMPTZ NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CONSTRAINT uq_task_reminder_occurrence UNIQUE(task_id, assignee_id, due_at)
)"""
    )
    op.execute(
        "CREATE OR REPLACE TRIGGER task_reminder_receipts_immutable BEFORE UPDATE OR DELETE "
        "ON task_reminder_receipts FOR EACH ROW EXECUTE FUNCTION reject_task_evidence_change()"
    )


def downgrade() -> None:
    # Preserve comments, reminder receipts, and existing task settings.
    op.execute("SELECT 1")
