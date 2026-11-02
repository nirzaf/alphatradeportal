"""Add opt-in staff low-stock alerts and the frozen capability evaluator."""

from alembic import op

revision = "069_staff_low_stock_alerts"
down_revision = "068_internal_tasks"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "069_staff_low_stock_alerts",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    op.execute(r"""
CREATE OR REPLACE FUNCTION access_effective_permissions(p_user_id bigint)
RETURNS text[] LANGUAGE plpgsql STABLE AS $fn$
DECLARE
  registry constant jsonb := '{"banners.write":{"personas":["admin","catalog_staff"],"requires":[]},"business.settings.manage":{"personas":["admin"],"requires":[]},"buyers.manage":{"personas":["admin"],"requires":["buyers.read"]},"buyers.read":{"personas":["admin"],"requires":[]},"catalog.prices.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"catalog.read":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"catalog.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"categories.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"customer.categories.manage":{"personas":["admin"],"requires":["buyers.read"]},"feedback.submit":{"personas":["admin","catalog_staff"],"requires":[]},"inventory.adjust":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"inventory.alerts.manage":{"personas":["admin"],"requires":["catalog.read"]},"inventory.approve":{"personas":["admin"],"requires":["inventory.read"]},"inventory.count":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"inventory.locations.manage":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"inventory.read":{"personas":["admin","catalog_staff"],"requires":[]},"media.read":{"personas":["admin","catalog_staff"],"requires":[]},"media.write":{"personas":["admin","catalog_staff"],"requires":["media.read"]},"orders.manage":{"personas":["admin"],"requires":["orders.read"]},"orders.read":{"personas":["admin"],"requires":[]},"pricing.rules.manage":{"personas":["admin"],"requires":["catalog.prices.write","buyers.read"]},"reports.export":{"personas":["admin"],"requires":["reports.read"]},"reports.read":{"personas":["admin"],"requires":[]},"sales.adjustments.manage":{"personas":["admin"],"requires":["reports.read","orders.read"]},"sales.attribution.manage":{"personas":["admin"],"requires":["reports.read","orders.read","buyers.read"]},"sales.targets.manage":{"personas":["admin"],"requires":["reports.read"]},"staff.audit.read":{"personas":["admin"],"requires":["staff.read"]},"staff.manage":{"personas":["admin"],"requires":["staff.read"]},"staff.read":{"personas":["admin"],"requires":[]},"staff.sessions.read":{"personas":["admin"],"requires":["staff.read"]},"staff.sessions.revoke":{"personas":["admin"],"requires":["staff.sessions.read"]},"tasks.manage":{"personas":["admin"],"requires":["tasks.read","tasks.update"]},"tasks.read":{"personas":["admin","catalog_staff"],"requires":[]},"tasks.update":{"personas":["admin","catalog_staff"],"requires":["tasks.read"]}}'::jsonb;
  persona text;
  assigned bigint;
  role_persona text;
  archived timestamptz;
  grants text[];
  allows text[];
  denies text[];
  effective text[];
  permission text;
  prerequisite text;
BEGIN
  SELECT role, access_role_id INTO persona, assigned
  FROM portal_users WHERE id = p_user_id;
  IF persona NOT IN ('admin','catalog_staff') OR assigned IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT base_role, archived_at INTO role_persona, archived
  FROM access_roles WHERE id = assigned;
  IF role_persona IS DISTINCT FROM persona OR archived IS NOT NULL THEN
    RETURN NULL;
  END IF;
  SELECT coalesce(array_agg(permission_code), ARRAY[]::text[])
  INTO grants FROM access_role_permissions WHERE access_role_id = assigned;
  SELECT
    coalesce(array_agg(permission_code) FILTER (WHERE effect = 'allow'), ARRAY[]::text[]),
    coalesce(array_agg(permission_code) FILTER (WHERE effect = 'deny'), ARRAY[]::text[])
  INTO allows, denies FROM user_permission_overrides WHERE user_id = p_user_id;
  FOREACH permission IN ARRAY (grants || allows || denies) LOOP
    IF NOT registry ? permission
       OR NOT (registry -> permission -> 'personas') ? persona THEN
      RETURN NULL;
    END IF;
  END LOOP;
  FOREACH permission IN ARRAY grants LOOP
    FOR prerequisite IN
      SELECT jsonb_array_elements_text(registry -> permission -> 'requires')
    LOOP
      IF NOT prerequisite = ANY(grants) THEN
        RETURN NULL;
      END IF;
    END LOOP;
  END LOOP;
  SELECT coalesce(array_agg(DISTINCT p ORDER BY p), ARRAY[]::text[])
  INTO effective
  FROM unnest(grants || allows) p
  WHERE NOT p = ANY(denies);
  FOREACH permission IN ARRAY effective LOOP
    FOR prerequisite IN
      SELECT jsonb_array_elements_text(registry -> permission -> 'requires')
    LOOP
      IF NOT prerequisite = ANY(effective) THEN
        RETURN NULL;
      END IF;
    END LOOP;
  END LOOP;
  RETURN effective;
END
$fn$;
""")
    op.execute("""
CREATE TABLE staff_low_stock_alert_config (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by BIGINT REFERENCES portal_users(id) ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
""")
    op.execute("INSERT INTO staff_low_stock_alert_config(id, version) VALUES (1, 1);")
    op.execute("""
CREATE TABLE staff_low_stock_alert_recipients (
  config_id SMALLINT NOT NULL DEFAULT 1
    REFERENCES staff_low_stock_alert_config(id) ON DELETE RESTRICT,
  recipient_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  added_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (config_id, recipient_id),
  CHECK (config_id = 1)
);
""")
    op.execute("""
CREATE INDEX ix_staff_low_stock_recipient_user
  ON staff_low_stock_alert_recipients(recipient_id);
""")
    op.execute("""
CREATE TABLE low_stock_episodes (
  id BIGSERIAL PRIMARY KEY,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  inventory_command_id BIGINT NOT NULL REFERENCES inventory_commands(id) ON DELETE RESTRICT,
  threshold INTEGER NOT NULL CHECK (threshold >= 0),
  available_before INTEGER NOT NULL,
  available_after INTEGER NOT NULL,
  inventory_unit_version INTEGER NOT NULL CHECK (inventory_unit_version > 0),
  product_name_snapshot VARCHAR(180) NOT NULL,
  unit_label_snapshot VARCHAR(80) NOT NULL,
  crossed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_low_stock_episode_crossing
    CHECK (available_before > threshold AND available_after <= threshold),
  CONSTRAINT uq_low_stock_episode_command UNIQUE(product_id, inventory_command_id)
);
""")
    op.execute("""
CREATE INDEX ix_low_stock_episode_product_time
  ON low_stock_episodes(product_id, crossed_at, id);
""")
    op.execute("""
CREATE TABLE low_stock_alert_deliveries (
  id BIGSERIAL PRIMARY KEY,
  episode_id BIGINT NOT NULL REFERENCES low_stock_episodes(id) ON DELETE RESTRICT,
  recipient_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  status VARCHAR(12) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','delivered','suppressed')),
  suppression_code VARCHAR(32)
    CHECK (suppression_code IS NULL OR suppression_code IN ('recipient_removed','recipient_ineligible')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ,
  CONSTRAINT ck_low_stock_delivery_state CHECK (
    (status = 'pending' AND processed_at IS NULL AND suppression_code IS NULL) OR
    (status = 'delivered' AND processed_at IS NOT NULL AND suppression_code IS NULL) OR
    (status = 'suppressed' AND processed_at IS NOT NULL AND suppression_code IS NOT NULL)
  ),
  CONSTRAINT uq_low_stock_delivery_recipient UNIQUE(episode_id, recipient_id)
);
""")
    op.execute("""
CREATE INDEX ix_low_stock_delivery_claimable
  ON low_stock_alert_deliveries(status, id);
""")
    op.execute("""
CREATE OR REPLACE FUNCTION low_stock_evidence_guard()
RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  RAISE EXCEPTION 'LOW_STOCK_EVIDENCE_IMMUTABLE' USING ERRCODE = '23514';
END
$fn$;
""")
    op.execute("""
CREATE TRIGGER low_stock_episode_immutable
  BEFORE UPDATE OR DELETE ON low_stock_episodes
  FOR EACH ROW EXECUTE FUNCTION low_stock_evidence_guard();
""")
    op.execute("""
CREATE OR REPLACE FUNCTION low_stock_config_guard()
RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.id <> OLD.id OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'LOW_STOCK_CONFIG_VERSION' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$fn$;
""")
    op.execute("""
CREATE TRIGGER low_stock_config_versioned
  BEFORE UPDATE OR DELETE ON staff_low_stock_alert_config
  FOR EACH ROW EXECUTE FUNCTION low_stock_config_guard();
""")
    op.execute("""
CREATE OR REPLACE FUNCTION low_stock_delivery_guard()
RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'pending'
     OR NEW.status NOT IN ('delivered','suppressed')
     OR (to_jsonb(NEW) - ARRAY['status','processed_at','suppression_code'])
        IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['status','processed_at','suppression_code']) THEN
    RAISE EXCEPTION 'LOW_STOCK_DELIVERY_STATE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$fn$;
""")
    op.execute("""
CREATE TRIGGER low_stock_delivery_terminal
  BEFORE UPDATE OR DELETE ON low_stock_alert_deliveries
  FOR EACH ROW EXECUTE FUNCTION low_stock_delivery_guard();
""")


def downgrade() -> None:
    # Reversible only while no recipient, crossing or delivery record exists.
    # The previous release regains its exact schema-059 permission registry.
    op.execute("""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM staff_low_stock_alert_recipients)
               OR EXISTS (SELECT 1 FROM low_stock_episodes)
               OR EXISTS (SELECT 1 FROM low_stock_alert_deliveries) THEN
                RAISE EXCEPTION 'ROLLBACK_WOULD_DROP_LOW_STOCK_ALERT_EVIDENCE'
                    USING ERRCODE = '23514';
            END IF;
        END $$
    """)
    op.execute(
        "DROP TRIGGER IF EXISTS low_stock_delivery_terminal ON low_stock_alert_deliveries"
    )
    op.execute(
        "DROP TRIGGER IF EXISTS low_stock_config_versioned ON staff_low_stock_alert_config"
    )
    op.execute("DROP TRIGGER IF EXISTS low_stock_episode_immutable ON low_stock_episodes")
    op.execute("DROP FUNCTION IF EXISTS low_stock_delivery_guard()")
    op.execute("DROP FUNCTION IF EXISTS low_stock_config_guard()")
    op.execute("DROP FUNCTION IF EXISTS low_stock_evidence_guard()")
    op.execute("DROP TABLE IF EXISTS low_stock_alert_deliveries")
    op.execute("DROP TABLE IF EXISTS low_stock_episodes")
    op.execute("DROP TABLE IF EXISTS staff_low_stock_alert_recipients")
    op.execute("DROP TABLE IF EXISTS staff_low_stock_alert_config")
    op.execute(r"""
CREATE OR REPLACE FUNCTION access_effective_permissions(p_user_id bigint) RETURNS text[] LANGUAGE plpgsql STABLE AS $$
    DECLARE
      registry constant jsonb := '{"inventory.read":{"personas":["admin","catalog_staff"],"requires":[]},"catalog.read":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"catalog.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"catalog.prices.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"inventory.adjust":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"categories.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"media.read":{"personas":["admin","catalog_staff"],"requires":[]},"media.write":{"personas":["admin","catalog_staff"],"requires":["media.read"]},"banners.write":{"personas":["admin","catalog_staff"],"requires":[]},"buyers.read":{"personas":["admin"],"requires":[]},"buyers.manage":{"personas":["admin"],"requires":["buyers.read"]},"orders.read":{"personas":["admin"],"requires":[]},"orders.manage":{"personas":["admin"],"requires":["orders.read"]},"reports.read":{"personas":["admin"],"requires":[]},"reports.export":{"personas":["admin"],"requires":["reports.read"]},"sales.targets.manage":{"personas":["admin"],"requires":["reports.read"]},"sales.attribution.manage":{"personas":["admin"],"requires":["reports.read","orders.read","buyers.read"]},"sales.adjustments.manage":{"personas":["admin"],"requires":["reports.read","orders.read"]},"business.settings.manage":{"personas":["admin"],"requires":[]},"staff.read":{"personas":["admin"],"requires":[]},"staff.manage":{"personas":["admin"],"requires":["staff.read"]},"staff.sessions.read":{"personas":["admin"],"requires":["staff.read"]},"staff.sessions.revoke":{"personas":["admin"],"requires":["staff.sessions.read"]},"staff.audit.read":{"personas":["admin"],"requires":["staff.read"]},"feedback.submit":{"personas":["admin","catalog_staff"],"requires":[]},"inventory.locations.manage":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"inventory.count":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"inventory.approve":{"personas":["admin"],"requires":["inventory.read"]},"customer.categories.manage":{"personas":["admin"],"requires":["buyers.read"]},"pricing.rules.manage":{"personas":["admin"],"requires":["catalog.prices.write","buyers.read"]},"tasks.read":{"personas":["admin","catalog_staff"],"requires":[]},"tasks.update":{"personas":["admin","catalog_staff"],"requires":["tasks.read"]},"tasks.manage":{"personas":["admin"],"requires":["tasks.read","tasks.update"]}}'::jsonb;
      persona text; assigned bigint; role_persona text; archived timestamptz;
      grants text[]; allows text[]; denies text[]; effective text[]; permission text; prerequisite text;
    BEGIN
      SELECT role,access_role_id INTO persona,assigned FROM portal_users WHERE id=p_user_id;
      IF persona NOT IN ('admin','catalog_staff') OR assigned IS NULL THEN RETURN NULL; END IF;
      SELECT base_role,archived_at INTO role_persona,archived FROM access_roles WHERE id=assigned;
      IF role_persona IS DISTINCT FROM persona OR archived IS NOT NULL THEN RETURN NULL; END IF;
      SELECT coalesce(array_agg(permission_code),ARRAY[]::text[]) INTO grants FROM access_role_permissions WHERE access_role_id=assigned;
      SELECT coalesce(array_agg(permission_code) FILTER(WHERE effect='allow'),ARRAY[]::text[]),coalesce(array_agg(permission_code) FILTER(WHERE effect='deny'),ARRAY[]::text[]) INTO allows,denies FROM user_permission_overrides WHERE user_id=p_user_id;
      FOREACH permission IN ARRAY (grants||allows||denies) LOOP
        IF NOT registry ? permission OR NOT (registry->permission->'personas') ? persona THEN RETURN NULL; END IF;
      END LOOP;
      FOREACH permission IN ARRAY grants LOOP
        FOR prerequisite IN SELECT jsonb_array_elements_text(registry->permission->'requires') LOOP
          IF NOT prerequisite=ANY(grants) THEN RETURN NULL; END IF;
        END LOOP;
      END LOOP;
      SELECT coalesce(array_agg(DISTINCT p ORDER BY p),ARRAY[]::text[]) INTO effective FROM unnest(grants||allows) p WHERE NOT p=ANY(denies);
      FOREACH permission IN ARRAY effective LOOP
        FOR prerequisite IN SELECT jsonb_array_elements_text(registry->permission->'requires') LOOP
          IF NOT prerequisite=ANY(effective) THEN RETURN NULL; END IF;
        END LOOP;
      END LOOP;
      RETURN effective;
    END $$;
""")
