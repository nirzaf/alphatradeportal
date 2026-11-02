"""Add finite staff access policy and a normal-session authorization cutoff.

Schema expansion is not authorization-safe rollback once restrictions are assigned.
Downgrade deliberately preserves policy and cutoff data.
"""

import sqlalchemy as sa
from alembic import op

revision = "059_staff_access_policy"
down_revision = "058_explicit_fulfillment"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "059_staff_access_policy",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}
DEFAULT_GRANTS = {
    "admin": [
        "banners.write",
        "business.settings.manage",
        "buyers.manage",
        "buyers.read",
        "catalog.prices.write",
        "catalog.read",
        "catalog.write",
        "categories.write",
        "feedback.submit",
        "inventory.adjust",
        "inventory.read",
        "media.read",
        "media.write",
        "orders.manage",
        "orders.read",
        "reports.read",
        "staff.manage",
        "staff.read",
    ],
    "catalog_staff": [
        "banners.write",
        "catalog.prices.write",
        "catalog.read",
        "catalog.write",
        "categories.write",
        "feedback.submit",
        "inventory.adjust",
        "inventory.read",
        "media.read",
        "media.write",
    ],
}


def upgrade() -> None:
    op.create_table(
        "access_roles",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("key", sa.String(80), nullable=False, unique=True),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("normalized_name", sa.String(80), nullable=False),
        sa.Column("description", sa.String(300)),
        sa.Column("base_role", sa.String(20), nullable=False),
        sa.Column("is_system", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("archived_at", sa.DateTime(timezone=True)),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("created_by", sa.BigInteger(), sa.ForeignKey("portal_users.id")),
        sa.Column("updated_by", sa.BigInteger(), sa.ForeignKey("portal_users.id")),
        sa.UniqueConstraint("base_role", "normalized_name", name="uq_access_roles_base_name"),
        sa.CheckConstraint("base_role IN ('admin','catalog_staff')", name="access_role_persona"),
        sa.CheckConstraint("version > 0", name="access_role_version"),
        sa.CheckConstraint("length(trim(name)) BETWEEN 1 AND 80", name="access_role_name"),
    )
    op.create_table(
        "access_role_permissions",
        sa.Column(
            "access_role_id", sa.BigInteger(), sa.ForeignKey("access_roles.id"), primary_key=True
        ),
        sa.Column("permission_code", sa.String(80), primary_key=True),
    )
    op.create_table(
        "user_permission_overrides",
        sa.Column("user_id", sa.BigInteger(), sa.ForeignKey("portal_users.id"), primary_key=True),
        sa.Column("permission_code", sa.String(80), primary_key=True),
        sa.Column("effect", sa.String(5), nullable=False),
        sa.Column("reason", sa.String(500), nullable=False),
        sa.Column("changed_by", sa.BigInteger(), sa.ForeignKey("portal_users.id"), nullable=False),
        sa.Column("changed_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.CheckConstraint("effect IN ('allow','deny')", name="permission_override_effect"),
        sa.CheckConstraint(
            "length(trim(reason)) BETWEEN 10 AND 500", name="permission_override_reason"
        ),
    )
    op.add_column("portal_users", sa.Column("access_role_id", sa.BigInteger(), nullable=True))
    op.add_column(
        "portal_users",
        sa.Column("access_version", sa.Integer(), nullable=False, server_default="1"),
    )
    op.add_column(
        "portal_users", sa.Column("sessions_valid_after", sa.DateTime(timezone=True), nullable=True)
    )
    op.create_foreign_key(
        "fk_portal_users_access_role_id_access_roles",
        "portal_users",
        "access_roles",
        ["access_role_id"],
        ["id"],
    )
    op.create_check_constraint("user_access_version", "portal_users", "access_version > 0")
    op.create_index("ix_portal_users_access_role_id", "portal_users", ["access_role_id"])
    op.create_index(
        "ux_auth_audit_session_operation",
        "auth_audit_logs",
        ["auth_user_id", sa.text("(metadata->>'operation_id')")],
        unique=True,
        postgresql_where=sa.text("event_type='session_command'"),
    )
    conn = op.get_bind()
    for persona, grants in DEFAULT_GRANTS.items():
        role_id = conn.execute(
            sa.text(
                "INSERT INTO access_roles (key,name,normalized_name,description,base_role,is_system) VALUES (:key,:name,:normalized,:description,:base,true) RETURNING id"
            ),
            {
                "key": "system_" + persona,
                "name": "Default " + persona.replace("_", " ").title(),
                "normalized": "default " + persona.replace("_", " "),
                "description": "Baseline-preserving immutable system role",
                "base": persona,
            },
        ).scalar_one()
        for code in grants:
            conn.execute(
                sa.text(
                    "INSERT INTO access_role_permissions (access_role_id,permission_code) VALUES (:role,:code)"
                ),
                {"role": role_id, "code": code},
            )
        conn.execute(
            sa.text("UPDATE portal_users SET access_role_id=:role WHERE role=:persona"),
            {"role": role_id, "persona": persona},
        )
    # This guard covers pre-cutover writers too. Activation still requires all
    # old instances to be drained; the trigger cannot authorize an old caller.
    op.execute(
        sa.text("""
    CREATE FUNCTION enforce_access_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.role IN ('admin','catalog_staff') THEN
        IF NEW.access_role_id IS NULL THEN
          SELECT id INTO NEW.access_role_id FROM access_roles WHERE key='system_'||NEW.role AND is_system;
        END IF;
        IF NOT EXISTS(SELECT 1 FROM access_roles WHERE id=NEW.access_role_id AND base_role=NEW.role AND archived_at IS NULL) THEN
          RAISE EXCEPTION 'ACCESS_POLICY_INVALID' USING ERRCODE='23514';
        END IF;
      ELSIF NEW.access_role_id IS NOT NULL THEN
        RAISE EXCEPTION 'ACCESS_POLICY_INVALID' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END $$;
    """)
    )
    op.execute(
        sa.text(
            "CREATE TRIGGER portal_access_assignment BEFORE INSERT OR UPDATE OF role,access_role_id ON portal_users FOR EACH ROW EXECUTE FUNCTION enforce_access_assignment()"
        )
    )
    # A small database contract lets auth provisioning re-evaluate the exact
    # policy in its own transaction without trusting a stale actor-ID assertion.
    op.execute(
        sa.text("""
    CREATE FUNCTION access_effective_permissions(p_user_id bigint) RETURNS text[] LANGUAGE plpgsql STABLE AS $$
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
    )


def downgrade() -> None:
    # Reversible only while no custom role or per-user override exists. The
    # upgrade backfilled the system roles onto existing staff, so dropping the
    # assignments returns those accounts to their unchanged base role column.
    op.execute("""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM user_permission_overrides)
               OR EXISTS (SELECT 1 FROM access_roles WHERE NOT is_system)
               OR EXISTS (
                   SELECT 1 FROM access_roles WHERE is_system AND archived_at IS NOT NULL
               ) THEN
                RAISE EXCEPTION 'ROLLBACK_WOULD_DROP_STAFF_ACCESS_POLICY'
                    USING ERRCODE = '23514';
            END IF;
        END $$
    """)
    op.execute("DROP TRIGGER IF EXISTS portal_access_assignment ON portal_users")
    op.execute("DROP FUNCTION IF EXISTS enforce_access_assignment()")
    op.execute("DROP FUNCTION IF EXISTS access_effective_permissions(bigint)")
    op.execute("DROP INDEX IF EXISTS ux_auth_audit_session_operation")
    op.drop_constraint("user_access_version", "portal_users", type_="check")
    op.drop_constraint(
        "fk_portal_users_access_role_id_access_roles", "portal_users", type_="foreignkey"
    )
    op.drop_index("ix_portal_users_access_role_id", table_name="portal_users")
    op.drop_column("portal_users", "sessions_valid_after")
    op.drop_column("portal_users", "access_version")
    op.drop_column("portal_users", "access_role_id")
    op.drop_table("user_permission_overrides")
    op.drop_table("access_role_permissions")
    op.drop_table("access_roles")
