"""Add immutable promotion review and scheduled banner enforcement."""

from alembic import op

revision = "072_promotion_approvals"
down_revision = "071_order_update_prefs"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "072_promotion_approvals",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    op.execute(
        r"""
CREATE TABLE promotion_legacy_banner_snapshot (
 id SMALLINT PRIMARY KEY CHECK (id = 1),
 settings_json JSONB NOT NULL,
 captured_at TIMESTAMPTZ NOT NULL DEFAULT now()
)"""
    )
    op.execute(
        r"""
INSERT INTO promotion_legacy_banner_snapshot(id, settings_json)
SELECT 1, COALESCE(jsonb_object_agg(key, value), '{}'::jsonb)
FROM system_settings
WHERE key IN ('promo_banner_url','promo_banner_link_url','promo_banner_active','campaign_type')
ON CONFLICT (id) DO NOTHING"""
    )
    op.execute(
        "UPDATE system_settings SET value = 'false'::json "
        "WHERE key = 'promo_banner_active' "
        "AND value::jsonb IS DISTINCT FROM 'false'::jsonb"
    )
    op.execute(
        r"""
CREATE TABLE promotion_workflow_state (
 id INTEGER PRIMARY KEY CHECK (id = 1),
 enforced BOOLEAN NOT NULL DEFAULT true,
 schedule_version INTEGER NOT NULL DEFAULT 0 CHECK (schedule_version >= 0),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)
"""
    )
    op.execute(
        r"""
CREATE TABLE promotion_legacy_campaign_snapshot (
 campaign_job_id VARCHAR(36) PRIMARY KEY,
 campaign_json JSONB NOT NULL,
 captured_at TIMESTAMPTZ NOT NULL DEFAULT now()
)"""
    )
    op.execute(
        r"""
INSERT INTO promotion_legacy_campaign_snapshot(campaign_job_id, campaign_json)
SELECT id, to_jsonb(job) FROM campaign_jobs AS job
WHERE status IN ('queued','processing')
ON CONFLICT (campaign_job_id) DO NOTHING"""
    )
    op.execute(
        "UPDATE campaign_jobs SET status='failed', completed_at=now(), "
        "locked_until=NULL, lock_token=NULL, last_error='LEGACY_PROMOTION_REQUIRES_REVIEW' "
        "WHERE status IN ('queued','processing')"
    )
    op.execute(
        "INSERT INTO promotion_workflow_state(id, enforced, schedule_version) VALUES (1, true, 0)"
    )
    op.execute(
        r"""
CREATE TABLE promotion_drafts (
 id VARCHAR(36) PRIMARY KEY,
 created_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
 current_version INTEGER NOT NULL DEFAULT 1 CHECK (current_version > 0),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)"""
    )
    op.execute(
        r"""
CREATE TABLE promotion_revisions (
 id VARCHAR(36) PRIMARY KEY,
 draft_id VARCHAR(36) NOT NULL REFERENCES promotion_drafts(id) ON DELETE RESTRICT,
 version INTEGER NOT NULL CHECK (version > 0),
 operation_id UUID NOT NULL UNIQUE,
 request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
 created_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
 product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
 product_name_snapshot VARCHAR(180) NOT NULL,
 asset_url_snapshot TEXT NOT NULL,
 destination_url TEXT NOT NULL,
 captions_json JSONB NOT NULL CHECK (jsonb_typeof(captions_json) = 'object'),
 campaign_type VARCHAR(40) NOT NULL CHECK (campaign_type IN ('new_products','promotional_offers')),
 audience_criteria JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(audience_criteria) = 'object'),
 content_hash CHAR(64) NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CONSTRAINT uq_promotion_revision_version UNIQUE(draft_id, version)
)"""
    )
    op.execute(
        "CREATE INDEX ix_promotion_revisions_draft_time "
        "ON promotion_revisions(draft_id, version DESC, created_at DESC)"
    )
    op.execute(
        r"""
CREATE TABLE promotion_decisions (
 id BIGSERIAL PRIMARY KEY,
 operation_id UUID NOT NULL UNIQUE,
 request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
 draft_id VARCHAR(36) NOT NULL REFERENCES promotion_drafts(id) ON DELETE RESTRICT,
 revision_id VARCHAR(36) NOT NULL REFERENCES promotion_revisions(id) ON DELETE RESTRICT,
 actor_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
 action VARCHAR(16) NOT NULL CHECK (action IN ('submitted','approved','rejected','revoked')),
 reason VARCHAR(500) NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)"""
    )
    op.execute(
        "CREATE INDEX ix_promotion_decisions_revision_time "
        "ON promotion_decisions(revision_id, created_at DESC, id DESC)"
    )
    op.execute(
        r"""
CREATE TABLE promotion_banner_schedules (
 id BIGSERIAL PRIMARY KEY,
 revision_id VARCHAR(36) NOT NULL REFERENCES promotion_revisions(id) ON DELETE RESTRICT,
 operation_id UUID NOT NULL UNIQUE,
 request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
 version INTEGER NOT NULL CHECK (version > 0),
 starts_at TIMESTAMPTZ NOT NULL,
 ends_at TIMESTAMPTZ NOT NULL,
 active BOOLEAN NOT NULL DEFAULT true,
 created_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CONSTRAINT promotion_schedule_window CHECK (starts_at < ends_at)
)"""
    )
    op.execute(
        "CREATE INDEX ix_promotion_schedule_active_window "
        "ON promotion_banner_schedules(starts_at, ends_at, id) WHERE active"
    )
    op.execute(
        r"""
CREATE TABLE promotion_schedule_events (
 id BIGSERIAL PRIMARY KEY,
 operation_id UUID NOT NULL UNIQUE,
 request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
 schedule_id BIGINT NOT NULL REFERENCES promotion_banner_schedules(id) ON DELETE RESTRICT,
 actor_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
 action VARCHAR(16) NOT NULL CHECK (action IN ('scheduled','cancelled')),
 reason VARCHAR(500) NOT NULL,
 snapshot_json JSONB NOT NULL CHECK (jsonb_typeof(snapshot_json) = 'object'),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)"""
    )
    op.execute("""
CREATE OR REPLACE FUNCTION reject_promotion_evidence_change() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN
 RAISE EXCEPTION 'PROMOTION_EVIDENCE_IMMUTABLE' USING ERRCODE='23514';
END $$""")
    op.execute("""
CREATE OR REPLACE TRIGGER promotion_revisions_immutable BEFORE UPDATE OR DELETE
ON promotion_revisions FOR EACH ROW EXECUTE FUNCTION reject_promotion_evidence_change()""")
    op.execute("""
CREATE OR REPLACE TRIGGER promotion_decisions_immutable BEFORE UPDATE OR DELETE
ON promotion_decisions FOR EACH ROW EXECUTE FUNCTION reject_promotion_evidence_change()""")
    op.execute("""
CREATE OR REPLACE TRIGGER promotion_schedule_events_immutable BEFORE UPDATE OR DELETE
ON promotion_schedule_events FOR EACH ROW EXECUTE FUNCTION reject_promotion_evidence_change()""")
    op.execute(
        r"""
CREATE OR REPLACE FUNCTION require_promotion_workflow_for_legacy_content() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.key IN ('promo_banner_url','promo_banner_link_url','promo_banner_active','campaign_type')
    AND EXISTS (SELECT 1 FROM promotion_workflow_state WHERE id = 1 AND enforced) THEN
   RAISE EXCEPTION 'PROMOTION_WORKFLOW_REQUIRED' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$"""
    )
    op.execute("""
CREATE OR REPLACE TRIGGER require_promotion_workflow_for_content
BEFORE INSERT OR UPDATE ON system_settings FOR EACH ROW
EXECUTE FUNCTION require_promotion_workflow_for_legacy_content()""")
    op.execute(
        "ALTER TABLE campaign_jobs ADD COLUMN IF NOT EXISTS promotion_revision_id VARCHAR(36) "
        "REFERENCES promotion_revisions(id) ON DELETE RESTRICT"
    )
    op.execute("""
CREATE OR REPLACE FUNCTION require_approved_revision_for_campaign_job() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN
 IF EXISTS (SELECT 1 FROM promotion_workflow_state WHERE id = 1 AND enforced)
    AND NOT EXISTS (
      SELECT 1
      FROM promotion_revisions revision
      JOIN products product ON product.id = revision.product_id AND product.active
      WHERE revision.id = NEW.promotion_revision_id
        AND revision.asset_url_snapshot = NEW.banner_url
        AND revision.destination_url = NEW.link_url
        AND revision.campaign_type = NEW.campaign_type
        AND (SELECT decision.action FROM promotion_decisions decision
             WHERE decision.revision_id = revision.id
             ORDER BY decision.id DESC LIMIT 1) = 'approved'
    ) THEN
   RAISE EXCEPTION 'APPROVED_PROMOTION_REQUIRED' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$""")
    op.execute("""
CREATE OR REPLACE TRIGGER require_approved_revision_for_campaign_job_insert
BEFORE INSERT OR UPDATE OF promotion_revision_id, banner_url, link_url, campaign_type
ON campaign_jobs FOR EACH ROW
EXECUTE FUNCTION require_approved_revision_for_campaign_job()""")


def downgrade() -> None:
    # Reversible only while no reviewed promotion exists. The upgrade captured
    # the pre-change banner settings and campaign rows, so the legacy state is
    # restored before the enforcement objects are removed.
    op.execute("""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM promotion_drafts)
               OR EXISTS (SELECT 1 FROM promotion_revisions)
               OR EXISTS (SELECT 1 FROM promotion_decisions)
               OR EXISTS (SELECT 1 FROM promotion_banner_schedules)
               OR EXISTS (SELECT 1 FROM promotion_schedule_events) THEN
                RAISE EXCEPTION 'ROLLBACK_WOULD_DROP_REVIEWED_PROMOTIONS'
                    USING ERRCODE = '23514';
            END IF;
        END $$
    """)
    op.execute(
        "DROP TRIGGER IF EXISTS require_approved_revision_for_campaign_job_insert ON campaign_jobs"
    )
    op.execute("DROP FUNCTION IF EXISTS require_approved_revision_for_campaign_job()")
    op.execute("ALTER TABLE campaign_jobs DROP COLUMN IF EXISTS promotion_revision_id")
    op.execute("DROP TRIGGER IF EXISTS require_promotion_workflow_for_content ON system_settings")
    op.execute("DROP FUNCTION IF EXISTS require_promotion_workflow_for_legacy_content()")
    op.execute("""
        UPDATE system_settings AS settings
        SET value = (snapshot.settings_json -> settings.key)::json
        FROM promotion_legacy_banner_snapshot AS snapshot
        WHERE snapshot.id = 1
          AND settings.key IN (
              'promo_banner_url','promo_banner_link_url','promo_banner_active','campaign_type'
          )
          AND snapshot.settings_json ? settings.key
    """)
    op.execute("""
        UPDATE campaign_jobs AS job
        SET status = snapshot.campaign_json ->> 'status',
            completed_at = (snapshot.campaign_json ->> 'completed_at')::timestamptz,
            locked_until = (snapshot.campaign_json ->> 'locked_until')::timestamptz,
            lock_token = snapshot.campaign_json ->> 'lock_token',
            last_error = snapshot.campaign_json ->> 'last_error'
        FROM promotion_legacy_campaign_snapshot AS snapshot
        WHERE job.id = snapshot.campaign_job_id
    """)
    op.execute("DROP TRIGGER IF EXISTS promotion_revisions_immutable ON promotion_revisions")
    op.execute("DROP TRIGGER IF EXISTS promotion_decisions_immutable ON promotion_decisions")
    op.execute(
        "DROP TRIGGER IF EXISTS promotion_schedule_events_immutable ON promotion_schedule_events"
    )
    op.execute("DROP FUNCTION IF EXISTS reject_promotion_evidence_change()")
    op.execute("DROP TABLE IF EXISTS promotion_schedule_events")
    op.execute("DROP TABLE IF EXISTS promotion_banner_schedules")
    op.execute("DROP TABLE IF EXISTS promotion_decisions")
    op.execute("DROP TABLE IF EXISTS promotion_revisions")
    op.execute("DROP TABLE IF EXISTS promotion_drafts")
    op.execute("DROP TABLE IF EXISTS promotion_legacy_campaign_snapshot")
    op.execute("DROP TABLE IF EXISTS promotion_workflow_state")
    op.execute("DROP TABLE IF EXISTS promotion_legacy_banner_snapshot")
