"""Add empty internal task records with immutable history and receipts."""

from alembic import op

revision = "068_internal_tasks"
down_revision = "067_catalog_change_plans"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "068_internal_tasks",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    op.execute(r"""
CREATE TABLE IF NOT EXISTS internal_tasks (
 id BIGSERIAL PRIMARY KEY,
 title VARCHAR(160) NOT NULL CHECK (char_length(btrim(title, E' \t\n\r')) > 0),
 description VARCHAR(2000) NOT NULL DEFAULT '',
 assignee_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
 created_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
 priority VARCHAR(8) NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
 due_at TIMESTAMPTZ,
 status VARCHAR(16) NOT NULL DEFAULT 'pending'
   CHECK (status IN ('pending','in_progress','blocked','completed')),
 version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 completed_at TIMESTAMPTZ,
 completed_by BIGINT REFERENCES portal_users(id) ON DELETE RESTRICT,
 order_id BIGINT REFERENCES orders(id) ON DELETE RESTRICT,
 product_id BIGINT REFERENCES products(id) ON DELETE RESTRICT,
 location_id BIGINT REFERENCES inventory_locations(id) ON DELETE RESTRICT,
 CHECK ((status='completed' AND completed_at IS NOT NULL AND completed_by IS NOT NULL)
     OR (status<>'completed' AND completed_at IS NULL AND completed_by IS NULL))
)""")
    op.execute("""CREATE INDEX IF NOT EXISTS ix_internal_task_assignee_status_time
 ON internal_tasks(assignee_id,status,created_at,id)""")
    op.execute("""CREATE INDEX IF NOT EXISTS ix_internal_task_manager_status_time
 ON internal_tasks(status,created_at,id)""")
    op.execute("""
CREATE TABLE IF NOT EXISTS task_history (
 id BIGSERIAL PRIMARY KEY,
 task_id BIGINT NOT NULL REFERENCES internal_tasks(id) ON DELETE RESTRICT,
 action VARCHAR(16) NOT NULL CHECK (action IN ('created','edited','assigned','transitioned','context_changed')),
 actor_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
 actor_name_snapshot VARCHAR(120) NOT NULL,
 previous_json JSONB CHECK (previous_json IS NULL OR jsonb_typeof(previous_json)='object'),
 new_json JSONB NOT NULL CHECK (jsonb_typeof(new_json)='object'),
 reason VARCHAR(500),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)""")
    op.execute("""CREATE INDEX IF NOT EXISTS ix_task_history_task_time
 ON task_history(task_id,created_at,id)""")
    op.execute(r"""
CREATE TABLE IF NOT EXISTS task_operations (
 operation_id UUID PRIMARY KEY,
 actor_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
 task_id BIGINT NOT NULL REFERENCES internal_tasks(id) ON DELETE RESTRICT,
 action VARCHAR(16) NOT NULL CHECK (action IN ('create','transition','context')),
 request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
 result_json JSONB NOT NULL CHECK (jsonb_typeof(result_json)='object'),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)""")
    op.execute("""CREATE OR REPLACE FUNCTION reject_task_evidence_change() RETURNS trigger
 LANGUAGE plpgsql AS $$ BEGIN
 RAISE EXCEPTION 'TASK_EVIDENCE_IMMUTABLE' USING ERRCODE='23514';
 END $$""")
    op.execute("""CREATE OR REPLACE TRIGGER task_history_immutable
 BEFORE UPDATE OR DELETE ON task_history FOR EACH ROW
 EXECUTE FUNCTION reject_task_evidence_change()""")
    op.execute("""CREATE OR REPLACE TRIGGER task_operations_immutable
 BEFORE UPDATE OR DELETE ON task_operations FOR EACH ROW
 EXECUTE FUNCTION reject_task_evidence_change()""")


def downgrade() -> None:
    # Preserve any operational evidence; the additive schema remains safe for old code.
    op.execute("SELECT 1")
