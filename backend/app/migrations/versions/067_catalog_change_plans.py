"""Add retained catalog preview plans without modifying catalog data."""

from alembic import op

revision = "067_catalog_change_plans"
down_revision = "066_customer_pricing"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "067_catalog_change_plans",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    op.execute(r"""
CREATE TABLE IF NOT EXISTS catalog_change_plans (
 id BIGSERIAL PRIMARY KEY,
 actor_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
 kind VARCHAR(24) NOT NULL CHECK (kind IN ('import','bulk_edit','inventory_proposals')),
 schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version=1),
 source_hash CHAR(64) NOT NULL CHECK (source_hash ~ '^[0-9a-f]{64}$'),
 plan_hash CHAR(64) NOT NULL CHECK (plan_hash ~ '^[0-9a-f]{64}$'),
 options_json JSONB NOT NULL CHECK (jsonb_typeof(options_json)='object'),
 row_count INTEGER NOT NULL CHECK (row_count BETWEEN 1 AND 5000),
 error_count INTEGER NOT NULL CHECK (error_count BETWEEN 0 AND row_count),
 status VARCHAR(12) NOT NULL DEFAULT 'previewed' CHECK (status IN ('previewed','committed')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 expires_at TIMESTAMPTZ NOT NULL,
 commit_operation_id UUID UNIQUE,
 commit_request_hash CHAR(64), committed_at TIMESTAMPTZ, result_json JSONB,
 CHECK (expires_at = created_at + interval '24 hours'),
 CHECK ((status='previewed' AND commit_operation_id IS NULL AND commit_request_hash IS NULL AND committed_at IS NULL AND result_json IS NULL)
     OR (status='committed' AND commit_operation_id IS NOT NULL AND commit_request_hash IS NOT NULL AND committed_at IS NOT NULL AND result_json IS NOT NULL))
)""")
    op.execute(r"""CREATE TABLE IF NOT EXISTS catalog_change_plan_rows (
 plan_id BIGINT NOT NULL REFERENCES catalog_change_plans(id) ON DELETE CASCADE,
 row_number INTEGER NOT NULL CHECK (row_number BETWEEN 1 AND 5000),
 source_row_number INTEGER NOT NULL DEFAULT 1 CHECK (source_row_number BETWEEN 1 AND 8388609),
 action VARCHAR(24) NOT NULL CHECK (action IN ('create','update','unchanged','inventory_proposal','invalid')),
 product_id BIGINT REFERENCES products(id) ON DELETE RESTRICT,
 resolved_sku VARCHAR(60), expected_updated_at TIMESTAMPTZ,
 expected_inventory_unit_version INTEGER CHECK (expected_inventory_unit_version > 0),
 intended_json JSONB NOT NULL CHECK (jsonb_typeof(intended_json)='object'),
 diff_json JSONB NOT NULL CHECK (jsonb_typeof(diff_json)='object'),
 errors_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(errors_json)='array'),
 PRIMARY KEY(plan_id,row_number)
)""")
    op.execute(
        r"""CREATE INDEX IF NOT EXISTS ix_catalog_plan_actor_expiry ON catalog_change_plans(actor_id,status,expires_at,id)"""
    )
    op.execute(r"""DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fk_adjustment_source_plan' AND conrelid='stock_adjustment_requests'::regclass) THEN
  ALTER TABLE stock_adjustment_requests ADD CONSTRAINT fk_adjustment_source_plan FOREIGN KEY(source_plan_id) REFERENCES catalog_change_plans(id) ON DELETE RESTRICT;
 END IF;
END $$""")
    op.execute(r"""CREATE OR REPLACE FUNCTION catalog_plan_header_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.status <> 'previewed' OR OLD.expires_at > now() THEN
   RAISE EXCEPTION 'CATALOG_PLAN_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='INSERT' THEN
  PERFORM pg_advisory_xact_lock(16701043, hashint8(NEW.actor_id));
  IF NEW.status <> 'previewed' OR (SELECT count(*) FROM catalog_change_plans WHERE actor_id=NEW.actor_id AND status='previewed' AND expires_at>now()) >= 10 THEN
   RAISE EXCEPTION 'IMPORT_PLAN_LIMIT' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF OLD.status <> 'previewed' OR NEW.status <> 'committed' OR
   (to_jsonb(NEW)-ARRAY['status','commit_operation_id','commit_request_hash','committed_at','result_json']) IS DISTINCT FROM
   (to_jsonb(OLD)-ARRAY['status','commit_operation_id','commit_request_hash','committed_at','result_json']) THEN
  RAISE EXCEPTION 'CATALOG_PLAN_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$""")
    op.execute(
        r"""CREATE OR REPLACE TRIGGER catalog_plan_header_guard BEFORE INSERT OR UPDATE OR DELETE ON catalog_change_plans FOR EACH ROW EXECUTE FUNCTION catalog_plan_header_guard()"""
    )
    op.execute(r"""CREATE OR REPLACE FUNCTION catalog_plan_row_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent catalog_change_plans%ROWTYPE;
BEGIN
 IF TG_OP='DELETE' THEN
  IF EXISTS (SELECT 1 FROM catalog_change_plans WHERE id=OLD.plan_id) THEN
   RAISE EXCEPTION 'CATALOG_PLAN_ROW_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'CATALOG_PLAN_ROW_IMMUTABLE' USING ERRCODE='23514'; END IF;
 SELECT * INTO parent FROM catalog_change_plans WHERE id=NEW.plan_id FOR UPDATE;
 IF NOT FOUND OR parent.status <> 'previewed' OR
    (SELECT count(*) FROM catalog_change_plan_rows WHERE plan_id=NEW.plan_id) >= parent.row_count THEN
  RAISE EXCEPTION 'CATALOG_PLAN_ROW_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$""")
    op.execute(
        r"""CREATE OR REPLACE TRIGGER catalog_plan_row_guard BEFORE INSERT OR UPDATE OR DELETE ON catalog_change_plan_rows FOR EACH ROW EXECUTE FUNCTION catalog_plan_row_guard()"""
    )
    op.execute(r"""CREATE OR REPLACE FUNCTION catalog_plan_complete_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actual_count bigint; payload_size bigint;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM catalog_change_plans WHERE id=NEW.id) THEN RETURN NULL; END IF;
 SELECT count(*), coalesce(sum(octet_length(intended_json::text)+octet_length(diff_json::text)+octet_length(errors_json::text)),0)
 INTO actual_count,payload_size FROM catalog_change_plan_rows WHERE plan_id=NEW.id;
 IF actual_count <> NEW.row_count THEN RAISE EXCEPTION 'CATALOG_PLAN_INCOMPLETE' USING ERRCODE='23514'; END IF;
 IF payload_size + octet_length(NEW.options_json::text) > 16777216 THEN
  RAISE EXCEPTION 'IMPORT_LIMIT_EXCEEDED' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$""")
    op.execute(r"""DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='catalog_plan_complete' AND tgrelid='catalog_change_plans'::regclass) THEN
  CREATE CONSTRAINT TRIGGER catalog_plan_complete AFTER INSERT ON catalog_change_plans
   DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION catalog_plan_complete_guard();
 END IF;
END $$;""")


def downgrade() -> None:
    # Preserve committed evidence on rollback; the additive schema is idempotent.
    op.execute("SELECT 1")
