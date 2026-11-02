"""Extend the finite internal registry without granting any new capability.

Frozen evaluator snapshot; never import the mutable application permission registry.
Older binaries cannot interpret the new grants. Activation requires recovery controls.
"""

import sqlalchemy as sa
from alembic import op

revision = "061_internal_capabilities"
down_revision = "060_sales_reporting_targets"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "061_internal_capabilities",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}

# Complete frozen registry/evaluator. No role/default/override rows are changed.


def upgrade() -> None:
    op.execute(
        sa.text(
            'CREATE OR REPLACE FUNCTION access_effective_permissions(p_user_id bigint) RETURNS text[] LANGUAGE plpgsql STABLE AS $$\n    DECLARE\n      registry constant jsonb := \'{"inventory.read":{"personas":["admin","catalog_staff"],"requires":[]},"catalog.read":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"catalog.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"catalog.prices.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"inventory.adjust":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"categories.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"media.read":{"personas":["admin","catalog_staff"],"requires":[]},"media.write":{"personas":["admin","catalog_staff"],"requires":["media.read"]},"banners.write":{"personas":["admin","catalog_staff"],"requires":[]},"buyers.read":{"personas":["admin"],"requires":[]},"buyers.manage":{"personas":["admin"],"requires":["buyers.read"]},"orders.read":{"personas":["admin"],"requires":[]},"orders.manage":{"personas":["admin"],"requires":["orders.read"]},"reports.read":{"personas":["admin"],"requires":[]},"reports.export":{"personas":["admin"],"requires":["reports.read"]},"sales.targets.manage":{"personas":["admin"],"requires":["reports.read"]},"sales.attribution.manage":{"personas":["admin"],"requires":["reports.read","orders.read","buyers.read"]},"sales.adjustments.manage":{"personas":["admin"],"requires":["reports.read","orders.read"]},"business.settings.manage":{"personas":["admin"],"requires":[]},"staff.read":{"personas":["admin"],"requires":[]},"staff.manage":{"personas":["admin"],"requires":["staff.read"]},"staff.sessions.read":{"personas":["admin"],"requires":["staff.read"]},"staff.sessions.revoke":{"personas":["admin"],"requires":["staff.sessions.read"]},"staff.audit.read":{"personas":["admin"],"requires":["staff.read"]},"feedback.submit":{"personas":["admin","catalog_staff"],"requires":[]},"inventory.locations.manage":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"inventory.count":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"inventory.approve":{"personas":["admin"],"requires":["inventory.read"]},"customer.categories.manage":{"personas":["admin"],"requires":["buyers.read"]},"pricing.rules.manage":{"personas":["admin"],"requires":["catalog.prices.write","buyers.read"]},"tasks.read":{"personas":["admin","catalog_staff"],"requires":[]},"tasks.update":{"personas":["admin","catalog_staff"],"requires":["tasks.read"]},"tasks.manage":{"personas":["admin"],"requires":["tasks.read","tasks.update"]}}\'::jsonb;\n      persona text; assigned bigint; role_persona text; archived timestamptz;\n      grants text[]; allows text[]; denies text[]; effective text[]; permission text; prerequisite text;\n    BEGIN\n      SELECT role,access_role_id INTO persona,assigned FROM portal_users WHERE id=p_user_id;\n      IF persona NOT IN (\'admin\',\'catalog_staff\') OR assigned IS NULL THEN RETURN NULL; END IF;\n      SELECT base_role,archived_at INTO role_persona,archived FROM access_roles WHERE id=assigned;\n      IF role_persona IS DISTINCT FROM persona OR archived IS NOT NULL THEN RETURN NULL; END IF;\n      SELECT coalesce(array_agg(permission_code),ARRAY[]::text[]) INTO grants FROM access_role_permissions WHERE access_role_id=assigned;\n      SELECT coalesce(array_agg(permission_code) FILTER(WHERE effect=\'allow\'),ARRAY[]::text[]),coalesce(array_agg(permission_code) FILTER(WHERE effect=\'deny\'),ARRAY[]::text[]) INTO allows,denies FROM user_permission_overrides WHERE user_id=p_user_id;\n      FOREACH permission IN ARRAY (grants||allows||denies) LOOP\n        IF NOT registry ? permission OR NOT (registry->permission->\'personas\') ? persona THEN RETURN NULL; END IF;\n      END LOOP;\n      FOREACH permission IN ARRAY grants LOOP\n        FOR prerequisite IN SELECT jsonb_array_elements_text(registry->permission->\'requires\') LOOP\n          IF NOT prerequisite=ANY(grants) THEN RETURN NULL; END IF;\n        END LOOP;\n      END LOOP;\n      SELECT coalesce(array_agg(DISTINCT p ORDER BY p),ARRAY[]::text[]) INTO effective FROM unnest(grants||allows) p WHERE NOT p=ANY(denies);\n      FOREACH permission IN ARRAY effective LOOP\n        FOR prerequisite IN SELECT jsonb_array_elements_text(registry->permission->\'requires\') LOOP\n          IF NOT prerequisite=ANY(effective) THEN RETURN NULL; END IF;\n        END LOOP;\n      END LOOP;\n      RETURN effective;\n    END $$;'
        )
    )


def downgrade() -> None:
    # The registry body is the only object this revision changes. Restoring the
    # predecessor registry leaves granted capability rows untouched and makes
    # any code the older release cannot interpret fail closed.
    op.execute(r"""
CREATE OR REPLACE FUNCTION access_effective_permissions(p_user_id bigint) RETURNS text[] LANGUAGE plpgsql STABLE AS $$
    DECLARE
      registry constant jsonb := '{"inventory.read":{"personas":["admin","catalog_staff"],"requires":[]},"catalog.read":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"catalog.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"catalog.prices.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"inventory.adjust":{"personas":["admin","catalog_staff"],"requires":["inventory.read"]},"categories.write":{"personas":["admin","catalog_staff"],"requires":["catalog.read"]},"media.read":{"personas":["admin","catalog_staff"],"requires":[]},"media.write":{"personas":["admin","catalog_staff"],"requires":["media.read"]},"banners.write":{"personas":["admin","catalog_staff"],"requires":[]},"buyers.read":{"personas":["admin"],"requires":[]},"buyers.manage":{"personas":["admin"],"requires":["buyers.read"]},"orders.read":{"personas":["admin"],"requires":[]},"orders.manage":{"personas":["admin"],"requires":["orders.read"]},"reports.read":{"personas":["admin"],"requires":[]},"reports.export":{"personas":["admin"],"requires":["reports.read"]},"sales.targets.manage":{"personas":["admin"],"requires":["reports.read"]},"sales.attribution.manage":{"personas":["admin"],"requires":["reports.read","orders.read","buyers.read"]},"sales.adjustments.manage":{"personas":["admin"],"requires":["reports.read","orders.read"]},"business.settings.manage":{"personas":["admin"],"requires":[]},"staff.read":{"personas":["admin"],"requires":[]},"staff.manage":{"personas":["admin"],"requires":["staff.read"]},"staff.sessions.read":{"personas":["admin"],"requires":["staff.read"]},"staff.sessions.revoke":{"personas":["admin"],"requires":["staff.sessions.read"]},"staff.audit.read":{"personas":["admin"],"requires":["staff.read"]},"feedback.submit":{"personas":["admin","catalog_staff"],"requires":[]}}'::jsonb;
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
