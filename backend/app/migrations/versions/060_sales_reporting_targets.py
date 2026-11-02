"""Add explicit sales attribution, report-only reductions and staff goals.

New capabilities remain ungranted. Historical orders keep unknown attribution.
The SQL registry and policy-aware writers require a coordinated activation;
downgrade preserves facts and permissions rather than widening old authority.
"""

import sqlalchemy as sa
from alembic import op

revision = "060_sales_reporting_targets"
down_revision = "059_staff_access_policy"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "060_sales_reporting_targets",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}

# Frozen SQL; independent of future application ORM/registry changes.


def upgrade() -> None:
    op.execute(
        sa.text(
            "ALTER TABLE portal_users ADD COLUMN sales_owner_id BIGINT REFERENCES portal_users(id) ON DELETE RESTRICT, ADD COLUMN sales_assignment_version INTEGER NOT NULL DEFAULT 1, ADD CONSTRAINT buyer_sales_assignment_version CHECK (sales_assignment_version > 0)"
        )
    )
    op.execute(
        sa.text(
            "ALTER TABLE orders ADD COLUMN sales_owner_id BIGINT REFERENCES portal_users(id) ON DELETE RESTRICT, ADD COLUMN sales_attribution_version INTEGER NOT NULL DEFAULT 1, ADD COLUMN sales_attribution_source VARCHAR(20) NOT NULL DEFAULT 'legacy_unknown', ADD COLUMN business_type_snapshot VARCHAR(80), ADD COLUMN business_type_key VARCHAR(240), ADD CONSTRAINT order_sales_attribution_version CHECK (sales_attribution_version > 0), ADD CONSTRAINT order_sales_attribution_coherent CHECK ((sales_attribution_source IN ('buyer_default','manual') AND sales_owner_id IS NOT NULL) OR (sales_attribution_source IN ('legacy_unknown','unassigned') AND sales_owner_id IS NULL))"
        )
    )
    op.execute(
        sa.text(
            "CREATE TABLE sales_targets (\n\tid BIGSERIAL NOT NULL, \n\tuser_id BIGINT NOT NULL, \n\tperiod_kind VARCHAR(8) NOT NULL, \n\tperiod_start DATE NOT NULL, \n\tperiod_end_exclusive DATE NOT NULL, \n\ttimezone VARCHAR(40) NOT NULL, \n\tstart_utc TIMESTAMP WITH TIME ZONE NOT NULL, \n\tend_exclusive_utc TIMESTAMP WITH TIME ZONE NOT NULL, \n\tcurrency VARCHAR(3) NOT NULL, \n\tvalue_target NUMERIC(14, 2), \n\tquantity_target_pieces BIGINT, \n\tstatus VARCHAR(12) DEFAULT 'active' NOT NULL, \n\tversion INTEGER DEFAULT '1' NOT NULL, \n\tcreated_by BIGINT NOT NULL, \n\tupdated_by BIGINT NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tupdated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tcreation_operation_id VARCHAR(36) NOT NULL, \n\tcreation_request_hash VARCHAR(64) NOT NULL, \n\tCONSTRAINT pk_sales_targets PRIMARY KEY (id), \n\tCONSTRAINT uq_sales_target_period UNIQUE (user_id, period_kind, period_start, currency), \n\tCONSTRAINT uq_sales_target_creation_operation UNIQUE (creation_operation_id), \n\tCONSTRAINT ck_sales_targets_sales_target_period_kind CHECK (period_kind IN ('weekly','monthly')), \n\tCONSTRAINT ck_sales_targets_sales_target_status CHECK (status IN ('active','cancelled')), \n\tCONSTRAINT ck_sales_targets_sales_target_currency CHECK (currency = 'LKR'), \n\tCONSTRAINT ck_sales_targets_sales_target_timezone CHECK (timezone = 'Asia/Colombo'), \n\tCONSTRAINT ck_sales_targets_sales_target_version_positive CHECK (version > 0), \n\tCONSTRAINT ck_sales_targets_sales_target_calendar CHECK ((period_kind = 'weekly' AND EXTRACT(ISODOW FROM period_start) = 1 AND period_end_exclusive = period_start + 7) OR (period_kind = 'monthly' AND EXTRACT(DAY FROM period_start) = 1 AND period_end_exclusive = (period_start + INTERVAL '1 month')::date)), \n\tCONSTRAINT ck_sales_targets_sales_target_utc_bounds CHECK (start_utc = (period_start::timestamp AT TIME ZONE 'Asia/Colombo') AND end_exclusive_utc = (period_end_exclusive::timestamp AT TIME ZONE 'Asia/Colombo')), \n\tCONSTRAINT ck_sales_targets_sales_target_operation_uuid CHECK (creation_operation_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'), \n\tCONSTRAINT ck_sales_targets_sales_target_period_order CHECK (period_end_exclusive > period_start AND end_exclusive_utc > start_utc), \n\tCONSTRAINT ck_sales_targets_sales_target_goal_required CHECK (value_target IS NOT NULL OR quantity_target_pieces IS NOT NULL), \n\tCONSTRAINT ck_sales_targets_sales_target_value_finite CHECK (value_target IS NULL OR (value_target > 0 AND value_target <= 999999999999.99 AND value_target::text NOT IN ('NaN','Infinity','-Infinity'))), \n\tCONSTRAINT ck_sales_targets_sales_target_quantity_positive CHECK (quantity_target_pieces IS NULL OR (quantity_target_pieces > 0 AND quantity_target_pieces <= 2147483647)), \n\tCONSTRAINT fk_sales_targets_user_id_portal_users FOREIGN KEY(user_id) REFERENCES portal_users (id) ON DELETE RESTRICT, \n\tCONSTRAINT fk_sales_targets_created_by_portal_users FOREIGN KEY(created_by) REFERENCES portal_users (id) ON DELETE RESTRICT, \n\tCONSTRAINT fk_sales_targets_updated_by_portal_users FOREIGN KEY(updated_by) REFERENCES portal_users (id) ON DELETE RESTRICT\n)"
        )
    )
    op.execute(
        sa.text(
            "CREATE TABLE sales_performance_adjustments (\n\tid BIGSERIAL NOT NULL, \n\torder_id BIGINT NOT NULL, \n\torder_item_id BIGINT NOT NULL, \n\tkind VARCHAR(20) NOT NULL, \n\tselling_units_reduction INTEGER NOT NULL, \n\tvalue_reduction NUMERIC(14, 2) NOT NULL, \n\tcurrency VARCHAR(3) NOT NULL, \n\tclaim_id BIGINT, \n\treverses_adjustment_id BIGINT, \n\treason_code VARCHAR(40) NOT NULL, \n\treason VARCHAR(500) NOT NULL, \n\texternal_reference VARCHAR(120), \n\toperation_id VARCHAR(36) NOT NULL, \n\trequest_hash VARCHAR(64) NOT NULL, \n\tactor_id BIGINT NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\trequest_id VARCHAR(64), \n\tCONSTRAINT pk_sales_performance_adjustments PRIMARY KEY (id), \n\tCONSTRAINT ck_sales_performance_adjustments_sales_adjustment_kind_values CHECK ((kind = 'return' AND selling_units_reduction > 0 AND value_reduction >= 0 AND reverses_adjustment_id IS NULL) OR (kind = 'value_credit' AND selling_units_reduction = 0 AND value_reduction > 0 AND reverses_adjustment_id IS NULL) OR (kind = 'reversal' AND selling_units_reduction <= 0 AND value_reduction <= 0 AND (selling_units_reduction < 0 OR value_reduction < 0) AND reverses_adjustment_id IS NOT NULL)), \n\tCONSTRAINT ck_sales_performance_adjustments_sales_adjustment_finite CHECK (value_reduction::text NOT IN ('NaN','Infinity','-Infinity')), \n\tCONSTRAINT ck_sales_performance_adjustments_sales_adjustment_reason CHECK (char_length(trim(reason)) BETWEEN 10 AND 500), \n\tCONSTRAINT ck_sales_performance_adjustments_sales_adjustment_reason_code CHECK (reason_code IN ('return_confirmed','pricing_correction','goodwill','other')), \n\tCONSTRAINT fk_sales_performance_adjustments_order_id_orders FOREIGN KEY(order_id) REFERENCES orders (id) ON DELETE RESTRICT, \n\tCONSTRAINT fk_sales_performance_adjustments_order_item_id_order_items FOREIGN KEY(order_item_id) REFERENCES order_items (id) ON DELETE RESTRICT, \n\tCONSTRAINT fk_sales_performance_adjustments_claim_id_order_claims FOREIGN KEY(claim_id) REFERENCES order_claims (id) ON DELETE RESTRICT, \n\tCONSTRAINT uq_sales_performance_adjustments_reverses_adjustment_id UNIQUE (reverses_adjustment_id), \n\tCONSTRAINT fk_sales_performance_adjustments_reverses_adjustment_id_46c8 FOREIGN KEY(reverses_adjustment_id) REFERENCES sales_performance_adjustments (id) ON DELETE RESTRICT, \n\tCONSTRAINT uq_sales_performance_adjustments_operation_id UNIQUE (operation_id), \n\tCONSTRAINT fk_sales_performance_adjustments_actor_id_portal_users FOREIGN KEY(actor_id) REFERENCES portal_users (id) ON DELETE RESTRICT\n)"
        )
    )
    op.execute(
        sa.text(
            "CREATE INDEX ix_sales_adjustments_order_line ON sales_performance_adjustments (order_id, order_item_id, id)"
        )
    )
    op.execute(
        sa.text(
            'CREATE OR REPLACE FUNCTION access_effective_permissions(p_user_id bigint) RETURNS text[] LANGUAGE plpgsql STABLE AS $$\n    DECLARE\n      registry constant jsonb := \'{"inventory.read":{"personas":["admin","catalog_staff"],"requires":[]},"catalog.read":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"catalog.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"catalog.prices.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"inventory.adjust":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"categories.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"media.read":{"personas":["admin","catalog_staff"],"requires":[]},"media.write":{"personas":["admin","catalog_staff"],"requires":["media.read"]},"banners.write":{"personas":["admin","catalog_staff"],"requires":[]},"buyers.read":{"personas":["admin"],"requires":[]},"buyers.manage":{"personas":["admin"],"requires":["buyers.read"]},"orders.read":{"personas":["admin"],"requires":[]},"orders.manage":{"personas":["admin"],"requires":["orders.read"]},"reports.read":{"personas":["admin"],"requires":[]},"reports.export":{"personas":["admin"],"requires":["reports.read"]},"sales.targets.manage":{"personas":["admin"],"requires":["reports.read"]},"sales.attribution.manage":{"personas":["admin"],"requires":["reports.read","orders.read","buyers.read"]},"sales.adjustments.manage":{"personas":["admin"],"requires":["reports.read","orders.read"]},"business.settings.manage":{"personas":["admin"],"requires":[]},"staff.read":{"personas":["admin"],"requires":[]},"staff.manage":{"personas":["admin"],"requires":["staff.read"]},"staff.sessions.read":{"personas":["admin"],"requires":["staff.read"]},"staff.sessions.revoke":{"personas":["admin"],"requires":["staff.sessions.read"]},"staff.audit.read":{"personas":["admin"],"requires":["staff.read"]},"feedback.submit":{"personas":["admin","catalog_staff"],"requires":[]}}\'::jsonb;\n      persona text; assigned bigint; role_persona text; archived timestamptz;\n      grants text[]; allows text[]; denies text[]; effective text[]; permission text; prerequisite text;\n    BEGIN\n      SELECT role,access_role_id INTO persona,assigned FROM portal_users WHERE id=p_user_id;\n      IF persona NOT IN (\'admin\',\'catalog_staff\') OR assigned IS NULL THEN RETURN NULL; END IF;\n      SELECT base_role,archived_at INTO role_persona,archived FROM access_roles WHERE id=assigned;\n      IF role_persona IS DISTINCT FROM persona OR archived IS NOT NULL THEN RETURN NULL; END IF;\n      SELECT coalesce(array_agg(permission_code),ARRAY[]::text[]) INTO grants FROM access_role_permissions WHERE access_role_id=assigned;\n      SELECT coalesce(array_agg(permission_code) FILTER(WHERE effect=\'allow\'),ARRAY[]::text[]),coalesce(array_agg(permission_code) FILTER(WHERE effect=\'deny\'),ARRAY[]::text[]) INTO allows,denies FROM user_permission_overrides WHERE user_id=p_user_id;\n      FOREACH permission IN ARRAY (grants||allows||denies) LOOP\n        IF NOT registry ? permission OR NOT (registry->permission->\'personas\') ? persona THEN RETURN NULL; END IF;\n      END LOOP;\n      FOREACH permission IN ARRAY grants LOOP\n        FOR prerequisite IN SELECT jsonb_array_elements_text(registry->permission->\'requires\') LOOP\n          IF NOT prerequisite=ANY(grants) THEN RETURN NULL; END IF;\n        END LOOP;\n      END LOOP;\n      SELECT coalesce(array_agg(DISTINCT p ORDER BY p),ARRAY[]::text[]) INTO effective FROM unnest(grants||allows) p WHERE NOT p=ANY(denies);\n      FOREACH permission IN ARRAY effective LOOP\n        FOR prerequisite IN SELECT jsonb_array_elements_text(registry->permission->\'requires\') LOOP\n          IF NOT prerequisite=ANY(effective) THEN RETURN NULL; END IF;\n        END LOOP;\n      END LOOP;\n      RETURN effective;\n    END $$;'
        )
    )


def downgrade() -> None:
    # Reversible only while no goal or performance adjustment exists. The
    # predecessor's frozen registry is restored so the previous binaries decide
    # authorization from the permission codes they understand.
    op.execute("""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM sales_targets)
               OR EXISTS (SELECT 1 FROM sales_performance_adjustments) THEN
                RAISE EXCEPTION 'ROLLBACK_WOULD_DROP_SALES_TARGET_OR_ADJUSTMENT_RECORDS'
                    USING ERRCODE = '23514';
            END IF;
        END $$
    """)
    op.execute("DROP INDEX IF EXISTS ix_sales_adjustments_order_line")
    op.execute("DROP TABLE IF EXISTS sales_performance_adjustments")
    op.execute("DROP TABLE IF EXISTS sales_targets")
    op.execute("ALTER TABLE orders DROP COLUMN IF EXISTS business_type_key")
    op.execute("ALTER TABLE orders DROP COLUMN IF EXISTS business_type_snapshot")
    op.execute("ALTER TABLE orders DROP COLUMN IF EXISTS sales_attribution_source")
    op.execute("ALTER TABLE orders DROP COLUMN IF EXISTS sales_attribution_version")
    op.execute("ALTER TABLE orders DROP COLUMN IF EXISTS sales_owner_id")
    op.execute("ALTER TABLE portal_users DROP COLUMN IF EXISTS sales_assignment_version")
    op.execute("ALTER TABLE portal_users DROP COLUMN IF EXISTS sales_owner_id")
    op.execute(r"""

    CREATE OR REPLACE FUNCTION access_effective_permissions(p_user_id bigint) RETURNS text[] LANGUAGE plpgsql STABLE AS $$
    DECLARE
      registry constant jsonb := '{"inventory.read":{"personas":["admin","catalog_staff"],"requires":[]},"catalog.read":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"catalog.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"catalog.prices.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"inventory.adjust":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"categories.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"media.read":{"personas":["admin","catalog_staff"],"requires":[]},"media.write":{"personas":["admin","catalog_staff"],"requires":["media.read"]},"banners.write":{"personas":["admin","catalog_staff"],"requires":[]},"buyers.read":{"personas":["admin"],"requires":[]},"buyers.manage":{"personas":["admin"],"requires":["buyers.read"]},"orders.read":{"personas":["admin"],"requires":[]},"orders.manage":{"personas":["admin"],"requires":["orders.read"]},"reports.read":{"personas":["admin"],"requires":[]},"business.settings.manage":{"personas":["admin"],"requires":[]},"staff.read":{"personas":["admin"],"requires":[]},"staff.manage":{"personas":["admin"],"requires":["staff.read"]},"staff.sessions.read":{"personas":["admin"],"requires":["staff.read"]},"staff.sessions.revoke":{"personas":["admin"],"requires":["staff.sessions.read"]},"staff.audit.read":{"personas":["admin"],"requires":["staff.read"]},"feedback.submit":{"personas":["admin","catalog_staff"],"requires":[]}}'::jsonb;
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
