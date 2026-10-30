"""Inactive inventory ledger, conserved allocations and virtual opening provenance."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "063_inventory_ledger"
down_revision = "062_order_activity"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "063_inventory_ledger",
    "classification": "high_risk",
    "previous_release_compatible": False,
    "destructive_operations": ["inventory_ledger_cutover_incompatible_with_counter_only_writers"],
    "downgrade_strategy": "irreversible",
    "requires_recovery_point": True,
    "recovery_strategy": "recovery_controlled_release",
}


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table("inventory_locations"):
        op.create_table(
            "inventory_locations",
            sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
            sa.Column(
                "parent_id",
                sa.BigInteger(),
                sa.ForeignKey("inventory_locations.id", ondelete="RESTRICT"),
                nullable=True,
            ),
            sa.Column("kind", sa.String(12), nullable=False),
            sa.Column("code", sa.String(40), nullable=False),
            sa.Column("name", sa.String(120), nullable=False),
            sa.Column(
                "localized",
                postgresql.JSONB(),
                nullable=False,
                server_default=sa.text("'{}'::jsonb"),
            ),
            sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column(
                "is_system_unallocated",
                sa.Boolean(),
                nullable=False,
                server_default=sa.text("false"),
            ),
            sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("created_by", sa.BigInteger(), nullable=True),
            sa.Column("creation_operation_id", sa.UUID(), nullable=True, unique=True),
            sa.Column("creation_request_hash", sa.String(64), nullable=True),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.Column(
                "updated_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.CheckConstraint("kind IN ('warehouse','zone','floor','bin')", name="location_kind"),
            sa.CheckConstraint("code ~ '^[A-Z0-9_-]{1,40}$'", name="location_code"),
            sa.CheckConstraint(
                "char_length(btrim(name, E' \\t\\n\\r')) BETWEEN 1 AND 120", name="location_name"
            ),
            sa.CheckConstraint("version > 0", name="location_version"),
            sa.CheckConstraint(
                "jsonb_typeof(localized) = 'object'", name="location_localized_object"
            ),
            sa.CheckConstraint(
                "creation_request_hash IS NULL OR creation_request_hash ~ '^[0-9a-f]{64}$'",
                name="location_creation_hash",
            ),
            sa.CheckConstraint(
                "(kind='warehouse' AND parent_id IS NULL) OR (kind<>'warehouse' AND parent_id IS NOT NULL)",
                name="location_root_kind",
            ),
        )
    indexes = {
        index["name"] for index in sa.inspect(op.get_bind()).get_indexes("inventory_locations")
    }
    if "uq_inventory_root_code" not in indexes:
        op.create_index(
            "uq_inventory_root_code",
            "inventory_locations",
            [sa.text("lower(code)")],
            unique=True,
            postgresql_where=sa.text("parent_id IS NULL"),
        )
    if "uq_inventory_child_code" not in indexes:
        op.create_index(
            "uq_inventory_child_code",
            "inventory_locations",
            ["parent_id", sa.text("lower(code)")],
            unique=True,
            postgresql_where=sa.text("parent_id IS NOT NULL"),
        )
    if "uq_inventory_unallocated_kind" not in indexes:
        op.create_index(
            "uq_inventory_unallocated_kind",
            "inventory_locations",
            ["kind"],
            unique=True,
            postgresql_where=sa.text("is_system_unallocated"),
        )
    if "ix_inventory_location_parent_active" not in indexes:
        op.create_index(
            "ix_inventory_location_parent_active",
            "inventory_locations",
            ["parent_id", "active", "id"],
        )
    _upgrade_inventory_storage()
    op.execute(
        sa.text("""
        CREATE OR REPLACE FUNCTION validate_inventory_location() RETURNS trigger
        LANGUAGE plpgsql AS $$
        DECLARE
          parent inventory_locations%ROWTYPE;
          required_parent text;
        BEGIN
          IF TG_OP = 'DELETE' THEN
            IF OLD.is_system_unallocated THEN
              RAISE EXCEPTION 'LOCATION_SYSTEM_PROTECTED' USING ERRCODE='23514';
            END IF;
            RETURN OLD;
          END IF;
          IF TG_OP = 'UPDATE' THEN
            IF OLD.is_system_unallocated THEN
              RAISE EXCEPTION 'LOCATION_SYSTEM_PROTECTED' USING ERRCODE='23514';
            END IF;
            IF NEW.id IS DISTINCT FROM OLD.id OR NEW.parent_id IS DISTINCT FROM OLD.parent_id
              OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.code IS DISTINCT FROM OLD.code
              OR NEW.is_system_unallocated IS DISTINCT FROM OLD.is_system_unallocated
              OR NEW.created_by IS DISTINCT FROM OLD.created_by
              OR NEW.created_at IS DISTINCT FROM OLD.created_at
              OR NEW.creation_operation_id IS DISTINCT FROM OLD.creation_operation_id
              OR NEW.creation_request_hash IS DISTINCT FROM OLD.creation_request_hash THEN
              RAISE EXCEPTION 'LOCATION_IDENTITY_IMMUTABLE' USING ERRCODE='23514';
            END IF;
            IF NEW.version::bigint <> OLD.version::bigint + 1 THEN
              RAISE EXCEPTION 'VERSION_CONFLICT' USING ERRCODE='23514';
            END IF;
            IF OLD.active AND NOT NEW.active AND EXISTS (
              SELECT 1 FROM inventory_locations WHERE parent_id=OLD.id
            ) THEN
              RAISE EXCEPTION 'LOCATION_IN_USE' USING ERRCODE='23514';
            END IF;
            IF OLD.active AND NOT NEW.active AND (
              EXISTS (SELECT 1 FROM inventory_balances WHERE location_id=OLD.id
                AND (on_hand<>0 OR reserved<>0 OR non_sellable<>0 OR picked<>0))
              OR EXISTS (SELECT 1 FROM reservation_allocations WHERE location_id=OLD.id)
            ) THEN
              RAISE EXCEPTION 'LOCATION_IN_USE' USING ERRCODE='23514';
            END IF;
            NEW.updated_at := now();
          END IF;
          IF jsonb_typeof(NEW.localized) <> 'object' THEN
            RAISE EXCEPTION 'INPUT_INVALID' USING ERRCODE='23514';
          END IF;
          IF EXISTS (
            SELECT 1 FROM jsonb_each(NEW.localized) AS label
            WHERE label.key NOT IN ('ta','si') OR jsonb_typeof(label.value) <> 'string'
              OR char_length(label.value #>> '{}') > 120
              OR char_length(btrim(label.value #>> '{}', E' \\t\\n\\r')) = 0
          ) THEN
            RAISE EXCEPTION 'INPUT_INVALID' USING ERRCODE='23514';
          END IF;
          IF NEW.is_system_unallocated AND (NEW.code <> 'UNALLOCATED' OR NOT NEW.active) THEN
            RAISE EXCEPTION 'LOCATION_SYSTEM_PROTECTED' USING ERRCODE='23514';
          END IF;
          IF NEW.kind = 'warehouse' THEN
            IF NEW.parent_id IS NOT NULL THEN
              RAISE EXCEPTION 'LOCATION_PARENT_INVALID' USING ERRCODE='23514';
            END IF;
          ELSE
            required_parent := CASE NEW.kind WHEN 'zone' THEN 'warehouse'
              WHEN 'floor' THEN 'zone' WHEN 'bin' THEN 'floor' ELSE NULL END;
            SELECT * INTO parent FROM inventory_locations WHERE id=NEW.parent_id FOR SHARE;
            IF NOT FOUND OR required_parent IS NULL OR parent.kind <> required_parent THEN
              RAISE EXCEPTION 'LOCATION_PARENT_INVALID' USING ERRCODE='23514';
            END IF;
            IF NOT parent.active THEN
              RAISE EXCEPTION 'LOCATION_PARENT_INACTIVE' USING ERRCODE='23514';
            END IF;
            IF parent.is_system_unallocated <> NEW.is_system_unallocated THEN
              RAISE EXCEPTION 'LOCATION_SYSTEM_PROTECTED' USING ERRCODE='23514';
            END IF;
          END IF;
          RETURN NEW;
        END $$;
    """)
    )
    if not op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='inventory_locations'::regclass AND tgname='inventory_location_guard')"
        )
    ):
        op.execute(
            sa.text("""
            CREATE TRIGGER inventory_location_guard
            BEFORE INSERT OR UPDATE OR DELETE ON inventory_locations
            FOR EACH ROW EXECUTE FUNCTION validate_inventory_location();
        """)
        )
    # Virtual provenance only: never infer actual warehouses from customer addresses.
    op.execute(
        sa.text("""
        INSERT INTO inventory_locations(kind,code,name,is_system_unallocated)
        SELECT 'warehouse','UNALLOCATED','Unallocated warehouse (virtual/legacy)',true
        WHERE NOT EXISTS (SELECT 1 FROM inventory_locations WHERE kind='warehouse' AND is_system_unallocated);
    """)
    )
    op.execute(
        sa.text("""
        INSERT INTO inventory_locations(parent_id,kind,code,name,is_system_unallocated)
        SELECT id,'zone','UNALLOCATED','Unallocated zone (virtual/legacy)',true
        FROM inventory_locations WHERE kind='warehouse' AND is_system_unallocated
          AND NOT EXISTS (SELECT 1 FROM inventory_locations WHERE kind='zone' AND is_system_unallocated);
    """)
    )
    op.execute(
        sa.text("""
        INSERT INTO inventory_locations(parent_id,kind,code,name,is_system_unallocated)
        SELECT id,'floor','UNALLOCATED','Unallocated floor (virtual/legacy)',true
        FROM inventory_locations WHERE kind='zone' AND is_system_unallocated
          AND NOT EXISTS (SELECT 1 FROM inventory_locations WHERE kind='floor' AND is_system_unallocated);
    """)
    )
    op.execute(
        sa.text("""
        INSERT INTO inventory_locations(parent_id,kind,code,name,is_system_unallocated)
        SELECT id,'bin','UNALLOCATED','Unallocated bin (virtual/legacy)',true
        FROM inventory_locations WHERE kind='floor' AND is_system_unallocated
          AND NOT EXISTS (SELECT 1 FROM inventory_locations WHERE kind='bin' AND is_system_unallocated);
    """)
    )

    _upgrade_inventory_guards()


def downgrade() -> None:
    raise RuntimeError("Inventory ledger requires recovery-controlled forward-only recovery")


def _upgrade_inventory_storage() -> None:
    inspector = sa.inspect(op.get_bind())
    product_columns = {column["name"] for column in inspector.get_columns("products")}
    if "non_sellable_stock" not in product_columns:
        op.add_column(
            "products",
            sa.Column("non_sellable_stock", sa.Integer(), nullable=False, server_default="0"),
        )
    if "inventory_unit_version" not in product_columns:
        op.add_column(
            "products",
            sa.Column("inventory_unit_version", sa.Integer(), nullable=False, server_default="1"),
        )
    if "inventory_initialized" not in product_columns:
        op.add_column(
            "products",
            sa.Column(
                "inventory_initialized",
                sa.Boolean(),
                nullable=False,
                server_default=sa.text("false"),
            ),
        )
    checks = {
        check["name"]
        for check in inspector.get_check_constraints("products")
        if isinstance(check["name"], str)
    }
    if not any(name.endswith("product_non_sellable_stock_nonnegative") for name in checks):
        op.create_check_constraint(
            "product_non_sellable_stock_nonnegative", "products", "non_sellable_stock >= 0"
        )
    if not any(name.endswith("product_inventory_unit_version") for name in checks):
        op.create_check_constraint(
            "product_inventory_unit_version", "products", "inventory_unit_version > 0"
        )
    if not any(name.endswith("product_sellable_reservation_bound") for name in checks):
        op.create_check_constraint(
            "product_sellable_reservation_bound",
            "products",
            "stock::bigint >= reserved_stock::bigint + non_sellable_stock::bigint",
        )
    if "inventory_effect_version" not in {
        column["name"] for column in inspector.get_columns("orders")
    }:
        op.add_column(
            "orders",
            sa.Column("inventory_effect_version", sa.Integer(), nullable=False, server_default="0"),
        )
    if not any(
        isinstance(check["name"], str) and check["name"].endswith("order_inventory_effect_version")
        for check in inspector.get_check_constraints("orders")
    ):
        op.create_check_constraint(
            "order_inventory_effect_version", "orders", "inventory_effect_version >= 0"
        )
    if not inspector.has_table("inventory_balances"):
        op.create_table(
            "inventory_balances",
            sa.Column(
                "product_id",
                sa.BigInteger(),
                sa.ForeignKey("products.id", ondelete="RESTRICT"),
                primary_key=True,
            ),
            sa.Column(
                "location_id",
                sa.BigInteger(),
                sa.ForeignKey("inventory_locations.id", ondelete="RESTRICT"),
                primary_key=True,
            ),
            sa.Column("on_hand", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("reserved", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("non_sellable", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("picked", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
            sa.CheckConstraint(
                "on_hand>=0 AND reserved>=0 AND non_sellable>=0 AND picked>=0",
                name="inventory_balance_nonnegative",
            ),
            sa.CheckConstraint(
                "on_hand::bigint >= reserved::bigint + non_sellable::bigint",
                name="inventory_balance_sellable_bound",
            ),
            sa.CheckConstraint("picked<=reserved", name="inventory_balance_picked_bound"),
            sa.CheckConstraint("version>0", name="inventory_balance_version"),
        )
        op.create_index(
            "ix_inventory_balance_location_product",
            "inventory_balances",
            ["location_id", "product_id"],
        )
    if not inspector.has_table("inventory_commands"):
        op.create_table(
            "inventory_commands",
            sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
            sa.Column("operation_id", sa.UUID(), nullable=False, unique=True),
            sa.Column("request_hash", sa.String(64), nullable=False),
            sa.Column("kind", sa.String(40), nullable=False),
            sa.Column("actor_id", sa.BigInteger(), nullable=True),
            sa.Column("operator_id", sa.BigInteger(), nullable=True),
            sa.Column("source_type", sa.String(24), nullable=False),
            sa.Column("source_id", sa.BigInteger(), nullable=True),
            sa.Column("source_version", sa.Integer(), nullable=True),
            sa.Column("reason_code", sa.String(40), nullable=True),
            sa.Column("reason", sa.String(500), nullable=True),
            sa.Column("reference", sa.String(120), nullable=True),
            sa.Column("request_id", sa.String(64), nullable=True),
            sa.Column("result_json", postgresql.JSONB(none_as_null=True), nullable=True),
            sa.Column("completed", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.CheckConstraint(
                "request_hash ~ '^[0-9a-f]{64}$'", name="inventory_command_request_hash"
            ),
            sa.CheckConstraint(
                "kind IN ('opening','receipt','transfer','reserve','release','pick','unpick','relocate','dispatch','adjustment','count_reconcile','return_receive','return_restock','return_write_off','adjustment_decision','count_decision')",
                name="inventory_command_kind",
            ),
            sa.CheckConstraint(
                "source_type <> 'order_effect' OR (source_id IS NOT NULL AND source_id>0 AND source_version IS NOT NULL AND source_version>0)",
                name="inventory_command_order_source",
            ),
        )
        op.create_index(
            "uq_inventory_order_effect",
            "inventory_commands",
            ["source_id", "source_version"],
            unique=True,
            postgresql_where=sa.text("source_type='order_effect'"),
        )
        op.create_index(
            "ix_inventory_command_source", "inventory_commands", ["source_type", "source_id", "id"]
        )
        op.create_index("ix_inventory_command_kind", "inventory_commands", ["kind", "id"])
    if not inspector.has_table("stock_movements"):
        op.create_table(
            "stock_movements",
            sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
            sa.Column(
                "command_id",
                sa.BigInteger(),
                sa.ForeignKey("inventory_commands.id", ondelete="RESTRICT"),
                nullable=False,
            ),
            sa.Column("entry_no", sa.Integer(), nullable=False),
            sa.Column(
                "product_id",
                sa.BigInteger(),
                sa.ForeignKey("products.id", ondelete="RESTRICT"),
                nullable=False,
            ),
            sa.Column(
                "location_id",
                sa.BigInteger(),
                sa.ForeignKey("inventory_locations.id", ondelete="RESTRICT"),
                nullable=False,
            ),
            sa.Column(
                "order_id",
                sa.BigInteger(),
                sa.ForeignKey("orders.id", ondelete="RESTRICT"),
                nullable=True,
            ),
            sa.Column("order_item_id_snapshot", sa.BigInteger(), nullable=True),
            sa.Column("delta_on_hand", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("delta_reserved", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("delta_non_sellable", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("delta_picked", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("after_on_hand", sa.Integer(), nullable=False),
            sa.Column("after_reserved", sa.Integer(), nullable=False),
            sa.Column("after_non_sellable", sa.Integer(), nullable=False),
            sa.Column("after_picked", sa.Integer(), nullable=False),
            sa.Column("price_unit", sa.String(8), nullable=False),
            sa.Column("pieces_per_unit", sa.Integer(), nullable=False),
            sa.Column("custom_unit_label", sa.String(40), nullable=True),
            sa.Column("inventory_unit_version", sa.Integer(), nullable=False),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.UniqueConstraint("command_id", "entry_no", name="uq_stock_movement_command_entry"),
            sa.CheckConstraint("entry_no>0", name="stock_movement_entry"),
            sa.CheckConstraint(
                "delta_on_hand<>0 OR delta_reserved<>0 OR delta_non_sellable<>0 OR delta_picked<>0",
                name="stock_movement_effect",
            ),
            sa.CheckConstraint(
                "after_on_hand::bigint >= after_reserved::bigint + after_non_sellable::bigint",
                name="stock_movement_sellable_bound",
            ),
            sa.CheckConstraint(
                "after_reserved >= after_picked AND after_picked>=0 AND after_non_sellable>=0",
                name="stock_movement_nonnegative",
            ),
            sa.CheckConstraint(
                "pieces_per_unit>0 AND inventory_unit_version>0", name="stock_movement_unit_basis"
            ),
        )
        op.create_index("ix_stock_movement_time", "stock_movements", ["created_at", "id"])
        op.create_index(
            "ix_stock_movement_order_time", "stock_movements", ["order_id", "created_at", "id"]
        )
        op.create_index(
            "ix_stock_movement_product_time", "stock_movements", ["product_id", "created_at", "id"]
        )
        op.create_index(
            "ix_stock_movement_location_time",
            "stock_movements",
            ["location_id", "created_at", "id"],
        )
    if not inspector.has_table("reservation_allocations"):
        op.create_table(
            "reservation_allocations",
            sa.Column(
                "order_item_id",
                sa.BigInteger(),
                sa.ForeignKey("order_items.id", ondelete="RESTRICT"),
                primary_key=True,
            ),
            sa.Column(
                "product_id",
                sa.BigInteger(),
                sa.ForeignKey("products.id", ondelete="RESTRICT"),
                nullable=False,
            ),
            sa.Column(
                "location_id",
                sa.BigInteger(),
                sa.ForeignKey("inventory_locations.id", ondelete="RESTRICT"),
                primary_key=True,
            ),
            sa.Column("quantity", sa.Integer(), nullable=False),
            sa.Column("picked_quantity", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("inventory_unit_version", sa.Integer(), nullable=False),
            sa.ForeignKeyConstraint(
                ["product_id", "location_id"],
                ["inventory_balances.product_id", "inventory_balances.location_id"],
                ondelete="RESTRICT",
                name="fk_reservation_inventory_balance",
            ),
            sa.CheckConstraint(
                "quantity>0 AND picked_quantity>=0 AND picked_quantity<=quantity",
                name="inventory_allocation_quantity",
            ),
            sa.CheckConstraint(
                "inventory_unit_version>0", name="inventory_allocation_unit_version"
            ),
        )
        op.create_index(
            "ix_reservation_product_location",
            "reservation_allocations",
            ["product_id", "location_id", "order_item_id"],
        )


def _upgrade_inventory_guards() -> None:
    op.execute(
        sa.text("""
      CREATE OR REPLACE FUNCTION guard_inventory_balance_bin() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE target inventory_locations%ROWTYPE;
      BEGIN
        IF TG_OP='UPDATE' AND (NEW.product_id<>OLD.product_id OR NEW.location_id<>OLD.location_id) THEN
          RAISE EXCEPTION 'INVENTORY_BALANCE_IDENTITY_IMMUTABLE' USING ERRCODE='23514';
        END IF;
        SELECT * INTO target FROM inventory_locations WHERE id=NEW.location_id FOR SHARE;
        IF NOT FOUND OR target.kind<>'bin' OR NOT target.active THEN
          RAISE EXCEPTION 'LOCATION_INVALID' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END $$;
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE TRIGGER inventory_balance_bin_guard
      BEFORE INSERT OR UPDATE ON inventory_balances
      FOR EACH ROW EXECUTE FUNCTION guard_inventory_balance_bin();
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE FUNCTION guard_inventory_allocation_product() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE line_product bigint; target inventory_locations%ROWTYPE;
      BEGIN
        IF TG_OP='UPDATE' AND (NEW.order_item_id<>OLD.order_item_id OR NEW.product_id<>OLD.product_id
          OR NEW.location_id<>OLD.location_id OR NEW.inventory_unit_version<>OLD.inventory_unit_version) THEN
          RAISE EXCEPTION 'INVENTORY_ALLOCATION_IDENTITY_IMMUTABLE' USING ERRCODE='23514';
        END IF;
        SELECT * INTO target FROM inventory_locations WHERE id=NEW.location_id FOR SHARE;
        IF NOT FOUND OR target.kind<>'bin' OR NOT target.active THEN
          RAISE EXCEPTION 'LOCATION_INVALID' USING ERRCODE='23514';
        END IF;
        SELECT product_id INTO line_product FROM order_items WHERE id=NEW.order_item_id FOR SHARE;
        IF NOT FOUND OR line_product<>NEW.product_id THEN
          RAISE EXCEPTION 'INVENTORY_ALLOCATION_PRODUCT_MISMATCH' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END $$;
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE TRIGGER inventory_allocation_product_guard
      BEFORE INSERT OR UPDATE ON reservation_allocations
      FOR EACH ROW EXECUTE FUNCTION guard_inventory_allocation_product();
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE FUNCTION guard_inventory_order_item_product() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.product_id<>OLD.product_id AND EXISTS (
          SELECT 1 FROM reservation_allocations WHERE order_item_id=OLD.id
        ) THEN
          RAISE EXCEPTION 'INVENTORY_ALLOCATION_PRODUCT_MISMATCH' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END $$;
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE TRIGGER inventory_order_item_product_guard
      BEFORE UPDATE OF product_id ON order_items
      FOR EACH ROW EXECUTE FUNCTION guard_inventory_order_item_product();
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE FUNCTION guard_inventory_command_identity() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP='DELETE' OR OLD.completed THEN
          RAISE EXCEPTION 'INVENTORY_COMMAND_IMMUTABLE' USING ERRCODE='23514';
        END IF;
        IF (to_jsonb(NEW)-'result_json'-'completed') IS DISTINCT FROM
           (to_jsonb(OLD)-'result_json'-'completed') THEN
          RAISE EXCEPTION 'INVENTORY_COMMAND_IMMUTABLE' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END $$;
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE TRIGGER inventory_command_identity_guard
      BEFORE UPDATE OR DELETE ON inventory_commands
      FOR EACH ROW EXECUTE FUNCTION guard_inventory_command_identity();
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE FUNCTION require_completed_inventory_command() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM inventory_commands WHERE id=NEW.id AND completed
          AND result_json IS NOT NULL AND jsonb_typeof(result_json)='object') THEN
          RAISE EXCEPTION 'INVENTORY_COMMAND_INCOMPLETE' USING ERRCODE='23514';
        END IF;
        RETURN NULL;
      END $$;
    """)
    )
    op.execute(
        sa.text("""
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='inventory_commands'::regclass AND tgname='inventory_command_complete') THEN
          CREATE CONSTRAINT TRIGGER inventory_command_complete
          AFTER INSERT OR UPDATE ON inventory_commands DEFERRABLE INITIALLY DEFERRED
          FOR EACH ROW EXECUTE FUNCTION require_completed_inventory_command();
        END IF;
      END $$;
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE FUNCTION guard_stock_movement() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE command_completed boolean;
      BEGIN
        IF TG_OP<>'INSERT' THEN
          RAISE EXCEPTION 'STOCK_MOVEMENT_APPEND_ONLY' USING ERRCODE='23514';
        END IF;
        SELECT completed INTO command_completed FROM inventory_commands WHERE id=NEW.command_id FOR SHARE;
        IF NOT FOUND OR command_completed THEN
          RAISE EXCEPTION 'INVENTORY_COMMAND_CLOSED' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END $$;
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE TRIGGER stock_movement_append_only
      BEFORE INSERT OR UPDATE OR DELETE ON stock_movements
      FOR EACH ROW EXECUTE FUNCTION guard_stock_movement();
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE FUNCTION prevent_inventory_deinitialization() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD.inventory_initialized AND NOT NEW.inventory_initialized THEN
          RAISE EXCEPTION 'INVENTORY_ALREADY_INITIALIZED' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END $$;
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE TRIGGER inventory_initialization_guard
      BEFORE UPDATE OF inventory_initialized ON products
      FOR EACH ROW EXECUTE FUNCTION prevent_inventory_deinitialization();
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE FUNCTION verify_inventory_conservation() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE product_key bigint; product_row products%ROWTYPE;
        total_hand bigint; total_reserved bigint; total_non_sellable bigint; total_picked bigint;
        allocated bigint; allocated_picked bigint;
      BEGIN
        IF TG_TABLE_NAME='products' THEN
          IF TG_OP='UPDATE' AND
            ROW(OLD.stock,OLD.reserved_stock,OLD.non_sellable_stock,OLD.inventory_initialized)
              IS NOT DISTINCT FROM ROW(NEW.stock,NEW.reserved_stock,NEW.non_sellable_stock,NEW.inventory_initialized) THEN
            RETURN NULL;
          END IF;
          product_key := NEW.id;
        ELSIF TG_OP='DELETE' THEN
          product_key := OLD.product_id;
        ELSE
          product_key := NEW.product_id;
        END IF;
        SELECT * INTO product_row FROM products WHERE id=product_key FOR NO KEY UPDATE;
        IF NOT FOUND OR NOT product_row.inventory_initialized THEN RETURN NULL; END IF;
        SELECT coalesce(sum(on_hand),0),coalesce(sum(reserved),0),coalesce(sum(non_sellable),0),coalesce(sum(picked),0)
          INTO total_hand,total_reserved,total_non_sellable,total_picked
          FROM inventory_balances WHERE product_id=product_key;
        IF total_hand>2147483647 OR total_reserved>2147483647 OR total_non_sellable>2147483647 OR total_picked>2147483647 THEN
          RAISE EXCEPTION 'INVENTORY_TOTAL_RANGE' USING ERRCODE='23514';
        END IF;
        SELECT coalesce(sum(quantity),0),coalesce(sum(picked_quantity),0)
          INTO allocated,allocated_picked FROM reservation_allocations WHERE product_id=product_key;
        IF product_row.stock<>total_hand OR product_row.reserved_stock<>total_reserved
          OR product_row.non_sellable_stock<>total_non_sellable OR allocated<>total_reserved OR allocated_picked<>total_picked THEN
          RAISE EXCEPTION 'INVENTORY_CONSERVATION_FAILED' USING ERRCODE='23514';
        END IF;
        IF EXISTS (
          SELECT 1 FROM inventory_balances b LEFT JOIN (
            SELECT location_id,sum(quantity) quantity,sum(picked_quantity) picked
              FROM reservation_allocations WHERE product_id=product_key GROUP BY location_id
          ) a USING (location_id)
          WHERE b.product_id=product_key AND (b.reserved<>coalesce(a.quantity,0) OR b.picked<>coalesce(a.picked,0))
        ) THEN
          RAISE EXCEPTION 'INVENTORY_ALLOCATION_MISMATCH' USING ERRCODE='23514';
        END IF;
        RETURN NULL;
      END $$;
    """)
    )
    op.execute(
        sa.text("""
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='inventory_balances'::regclass AND tgname='inventory_balance_conservation') THEN
          CREATE CONSTRAINT TRIGGER inventory_balance_conservation
          AFTER INSERT OR UPDATE OR DELETE ON inventory_balances DEFERRABLE INITIALLY DEFERRED
          FOR EACH ROW EXECUTE FUNCTION verify_inventory_conservation();
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='reservation_allocations'::regclass AND tgname='inventory_allocation_conservation') THEN
          CREATE CONSTRAINT TRIGGER inventory_allocation_conservation
          AFTER INSERT OR UPDATE OR DELETE ON reservation_allocations DEFERRABLE INITIALLY DEFERRED
          FOR EACH ROW EXECUTE FUNCTION verify_inventory_conservation();
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='products'::regclass AND tgname='inventory_product_conservation') THEN
          CREATE CONSTRAINT TRIGGER inventory_product_conservation
          AFTER INSERT OR UPDATE ON products DEFERRABLE INITIALLY DEFERRED
          FOR EACH ROW EXECUTE FUNCTION verify_inventory_conservation();
        END IF;
      END $$;
    """)
    )
