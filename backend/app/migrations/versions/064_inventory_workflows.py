"""Add immutable adjustment proposals and count baselines; retain legacy facts."""

import sqlalchemy as sa
from alembic import op

revision = "064_inventory_workflows"
down_revision = "063_inventory_ledger"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "064_inventory_workflows",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table("stock_adjustment_requests"):
        op.create_table(
            "stock_adjustment_requests",
            sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
            sa.Column("status", sa.String(12), nullable=False, server_default="submitted"),
            sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("reason_code", sa.String(24), nullable=False),
            sa.Column("reason", sa.String(500), nullable=False),
            sa.Column(
                "created_by",
                sa.BigInteger(),
                sa.ForeignKey("portal_users.id", ondelete="RESTRICT"),
                nullable=False,
            ),
            sa.Column(
                "decided_by", sa.BigInteger(), sa.ForeignKey("portal_users.id", ondelete="RESTRICT")
            ),
            sa.Column("decision_reason", sa.String(500)),
            sa.Column(
                "command_id",
                sa.BigInteger(),
                sa.ForeignKey("inventory_commands.id", ondelete="RESTRICT"),
                unique=True,
            ),
            sa.Column("creation_operation_id", sa.UUID(), nullable=False, unique=True),
            sa.Column("creation_request_hash", sa.String(64), nullable=False),
            sa.Column("source_plan_id", sa.BigInteger()),
            sa.Column(
                "creation_transaction_id",
                sa.BigInteger(),
                nullable=False,
                server_default=sa.text("txid_current()"),
            ),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.Column("decided_at", sa.DateTime(timezone=True)),
            sa.CheckConstraint(
                "status IN ('submitted','applied','rejected','cancelled')",
                name="adjustment_request_status",
            ),
            sa.CheckConstraint("version > 0", name="adjustment_request_version"),
            sa.CheckConstraint(
                "reason_code IN ('damage','audit_correction','restock','write_off','other')",
                name="adjustment_request_reason_code",
            ),
            sa.CheckConstraint(
                "char_length(btrim(reason)) BETWEEN 10 AND 500", name="adjustment_request_reason"
            ),
            sa.CheckConstraint(
                "creation_request_hash ~ '^[0-9a-f]{64}$'", name="adjustment_request_hash"
            ),
            sa.CheckConstraint(
                "source_plan_id IS NULL OR source_plan_id > 0",
                name="adjustment_request_source_plan",
            ),
            sa.CheckConstraint(
                "status<>'applied' OR (decided_by IS NOT NULL AND decided_by<>created_by AND command_id IS NOT NULL)",
                name="adjustment_request_independent_approval",
            ),
        )
        op.create_index(
            "ix_adjustment_request_status_time",
            "stock_adjustment_requests",
            ["status", "created_at", "id"],
        )
    header_columns = {
        column["name"] for column in inspector.get_columns("stock_adjustment_requests")
    }
    if "decision_operation_id" not in header_columns:
        op.add_column(
            "stock_adjustment_requests",
            sa.Column("decision_operation_id", sa.UUID(), nullable=True),
        )
    if "decision_request_hash" not in header_columns:
        op.add_column(
            "stock_adjustment_requests",
            sa.Column("decision_request_hash", sa.String(64), nullable=True),
        )
    header_checks = {
        constraint["name"]
        for constraint in inspector.get_check_constraints("stock_adjustment_requests")
    }
    # Alembic's application metadata prefixes names; isolated Operations contexts
    # may retain the literal name. Either spelling represents this same check.
    if (
        not {
            "adjustment_decision_identity",
            "ck_stock_adjustment_requests_adjustment_decision_identity",
        }
        & header_checks
    ):
        op.create_check_constraint(
            "adjustment_decision_identity",
            "stock_adjustment_requests",
            "(decision_operation_id IS NULL) = (decision_request_hash IS NULL) AND (decision_request_hash IS NULL OR decision_request_hash ~ '^[0-9a-f]{64}$')",
        )
    header_indexes = {index["name"] for index in inspector.get_indexes("stock_adjustment_requests")}
    if "uq_adjustment_decision_operation" not in header_indexes:
        op.create_index(
            "uq_adjustment_decision_operation",
            "stock_adjustment_requests",
            ["decision_operation_id"],
            unique=True,
        )
    if "ix_adjustment_request_time" not in header_indexes:
        op.create_index(
            "ix_adjustment_request_time", "stock_adjustment_requests", ["created_at", "id"]
        )
    if not inspector.has_table("stock_adjustment_request_lines"):
        op.create_table(
            "stock_adjustment_request_lines",
            sa.Column(
                "request_id",
                sa.BigInteger(),
                sa.ForeignKey("stock_adjustment_requests.id", ondelete="RESTRICT"),
                primary_key=True,
            ),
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
            sa.Column("delta_on_hand", sa.Integer(), nullable=False),
            sa.Column("delta_non_sellable", sa.Integer(), nullable=False),
            sa.Column("expected_balance_version", sa.Integer(), nullable=False),
            sa.Column("expected_unit_version", sa.Integer(), nullable=False),
            sa.Column("baseline_on_hand", sa.Integer(), nullable=False),
            sa.Column("baseline_reserved", sa.Integer(), nullable=False),
            sa.Column("baseline_non_sellable", sa.Integer(), nullable=False),
            sa.Column("baseline_picked", sa.Integer(), nullable=False),
            sa.Column("price_unit", sa.String(8), nullable=False),
            sa.Column("pieces_per_unit", sa.Integer(), nullable=False),
            sa.Column("custom_unit_label", sa.String(40)),
            sa.CheckConstraint(
                "delta_on_hand<>0 OR delta_non_sellable<>0", name="adjustment_line_effect"
            ),
            sa.CheckConstraint(
                "expected_balance_version >= 0 AND expected_unit_version > 0 AND pieces_per_unit > 0",
                name="adjustment_line_versions",
            ),
            sa.CheckConstraint(
                "baseline_on_hand::bigint >= baseline_reserved::bigint + baseline_non_sellable::bigint AND baseline_reserved >= baseline_picked AND baseline_picked >= 0 AND baseline_non_sellable >= 0",
                name="adjustment_line_baseline",
            ),
            sa.CheckConstraint(
                "baseline_on_hand::bigint + delta_on_hand BETWEEN 0 AND 2147483647 AND baseline_non_sellable::bigint + delta_non_sellable BETWEEN 0 AND 2147483647 AND baseline_on_hand::bigint + delta_on_hand >= baseline_reserved::bigint + baseline_non_sellable::bigint + delta_non_sellable",
                name="adjustment_line_preview",
            ),
        )
    legacy = {column["name"] for column in inspector.get_columns("stock_adjustments")}
    if "location_id" not in legacy:
        op.add_column(
            "stock_adjustments",
            sa.Column(
                "location_id",
                sa.BigInteger(),
                sa.ForeignKey(
                    "inventory_locations.id",
                    name="fk_stock_adjustment_location",
                    ondelete="RESTRICT",
                ),
            ),
        )
    if "command_id" not in legacy:
        op.add_column(
            "stock_adjustments",
            sa.Column(
                "command_id",
                sa.BigInteger(),
                sa.ForeignKey(
                    "inventory_commands.id", name="fk_stock_adjustment_command", ondelete="RESTRICT"
                ),
            ),
        )
    if "delta_non_sellable" not in legacy:
        op.add_column("stock_adjustments", sa.Column("delta_non_sellable", sa.Integer()))
    indexes = {index["name"] for index in inspector.get_indexes("stock_adjustments")}
    if "uq_stock_adjustment_command_product_location" not in indexes:
        op.create_index(
            "uq_stock_adjustment_command_product_location",
            "stock_adjustments",
            ["command_id", "product_id", "location_id"],
            unique=True,
            postgresql_where=sa.text("command_id IS NOT NULL"),
        )
    op.execute(
        sa.text("""
      CREATE OR REPLACE FUNCTION guard_adjustment_request_intent() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP='DELETE' THEN
          RAISE EXCEPTION 'ADJUSTMENT_INTENT_IMMUTABLE' USING ERRCODE='23514';
        END IF;
        IF TG_OP='INSERT' THEN
          IF NEW.status<>'submitted' OR NEW.version<>1 OR NEW.decided_by IS NOT NULL
             OR NEW.decided_at IS NOT NULL OR NEW.command_id IS NOT NULL
             OR NEW.decision_reason IS NOT NULL
             OR NEW.decision_operation_id IS NOT NULL OR NEW.decision_request_hash IS NOT NULL
             OR NEW.creation_transaction_id<>txid_current() THEN
            RAISE EXCEPTION 'ADJUSTMENT_STATE_INVALID' USING ERRCODE='23514';
          END IF;
        ELSE
          IF (to_jsonb(NEW)-ARRAY['status','version','decided_by','decision_reason','command_id','decided_at','decision_operation_id','decision_request_hash'])
               IS DISTINCT FROM
             (to_jsonb(OLD)-ARRAY['status','version','decided_by','decision_reason','command_id','decided_at','decision_operation_id','decision_request_hash']) THEN
            RAISE EXCEPTION 'ADJUSTMENT_INTENT_IMMUTABLE' USING ERRCODE='23514';
          END IF;
          IF OLD.status<>'submitted' OR NEW.status NOT IN ('applied','rejected','cancelled')
             OR NEW.version<>OLD.version+1 OR NEW.decided_by IS NULL OR NEW.decided_at IS NULL
             OR NEW.decision_operation_id IS NULL OR NEW.decision_request_hash IS NULL
             OR (NEW.status='cancelled' AND NEW.decided_by<>NEW.created_by)
             OR (NEW.status<>'applied' AND NEW.command_id IS NOT NULL)
             OR (NEW.status='rejected' AND (NEW.decision_reason IS NULL OR char_length(btrim(NEW.decision_reason)) NOT BETWEEN 10 AND 500)) THEN
            RAISE EXCEPTION 'ADJUSTMENT_STATE_INVALID' USING ERRCODE='23514';
          END IF;
        END IF;
        RETURN NEW;
      END $$;
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE FUNCTION guard_adjustment_line_intent() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE parent stock_adjustment_requests;
      BEGIN
        IF TG_OP<>'INSERT' THEN
          RAISE EXCEPTION 'ADJUSTMENT_INTENT_IMMUTABLE' USING ERRCODE='23514';
        END IF;
        SELECT * INTO parent FROM stock_adjustment_requests WHERE id=NEW.request_id;
        IF NOT FOUND OR parent.status<>'submitted' OR parent.version<>1
           OR parent.creation_transaction_id<>txid_current() THEN
          RAISE EXCEPTION 'ADJUSTMENT_INTENT_IMMUTABLE' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END $$;
    """)
    )
    op.execute(
        sa.text("""
      CREATE OR REPLACE FUNCTION check_adjustment_request_lines() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE number_of_lines integer;
      BEGIN
        SELECT count(*) INTO number_of_lines FROM stock_adjustment_request_lines WHERE request_id=NEW.id;
        IF number_of_lines NOT BETWEEN 1 AND 100 THEN
          RAISE EXCEPTION 'ADJUSTMENT_LINES_REQUIRED' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END $$;
    """)
    )
    if not op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='adjustment_request_intent_guard' AND tgrelid='stock_adjustment_requests'::regclass)"
        )
    ):
        op.execute(
            sa.text(
                "CREATE TRIGGER adjustment_request_intent_guard BEFORE INSERT OR UPDATE OR DELETE ON stock_adjustment_requests FOR EACH ROW EXECUTE FUNCTION guard_adjustment_request_intent()"
            )
        )
    if not op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='adjustment_line_intent_guard' AND tgrelid='stock_adjustment_request_lines'::regclass)"
        )
    ):
        op.execute(
            sa.text(
                "CREATE TRIGGER adjustment_line_intent_guard BEFORE INSERT OR UPDATE OR DELETE ON stock_adjustment_request_lines FOR EACH ROW EXECUTE FUNCTION guard_adjustment_line_intent()"
            )
        )
    if not op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='adjustment_lines_required' AND tgrelid='stock_adjustment_requests'::regclass)"
        )
    ):
        op.execute(
            sa.text(
                "CREATE CONSTRAINT TRIGGER adjustment_lines_required AFTER INSERT ON stock_adjustment_requests DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_adjustment_request_lines()"
            )
        )

    _count_schema(inspector)


def downgrade() -> None:
    # Roll back the application without erasing submitted intent/audit evidence.
    # Upgrade is idempotent, including the nullable legacy extensions.
    op.execute(sa.text("SELECT 1"))


def _count_schema(inspector: sa.Inspector) -> None:
    if not inspector.has_table("inventory_counts"):
        op.create_table(
            "inventory_counts",
            sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
            sa.Column(
                "location_id",
                sa.BigInteger(),
                sa.ForeignKey("inventory_locations.id", ondelete="RESTRICT"),
                nullable=False,
            ),
            sa.Column("status", sa.String(12), nullable=False, server_default="open"),
            sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
            sa.Column(
                "created_by",
                sa.BigInteger(),
                sa.ForeignKey("portal_users.id", ondelete="RESTRICT"),
                nullable=False,
            ),
            sa.Column(
                "counted_by", sa.BigInteger(), sa.ForeignKey("portal_users.id", ondelete="RESTRICT")
            ),
            sa.Column(
                "approved_by",
                sa.BigInteger(),
                sa.ForeignKey("portal_users.id", ondelete="RESTRICT"),
            ),
            sa.Column("reason", sa.String(500), nullable=False),
            sa.Column("decision_reason", sa.String(500)),
            sa.Column(
                "command_id",
                sa.BigInteger(),
                sa.ForeignKey("inventory_commands.id", ondelete="RESTRICT"),
                unique=True,
            ),
            sa.Column("creation_operation_id", sa.UUID(), nullable=False, unique=True),
            sa.Column("creation_request_hash", sa.String(64), nullable=False),
            sa.Column(
                "creation_transaction_id",
                sa.BigInteger(),
                nullable=False,
                server_default=sa.text("txid_current()"),
            ),
            sa.Column("recording_transaction_id", sa.BigInteger()),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.Column("submitted_at", sa.DateTime(timezone=True)),
            sa.Column("applied_at", sa.DateTime(timezone=True)),
            sa.CheckConstraint(
                "status IN ('open','submitted','applied','cancelled')",
                name="inventory_count_status",
            ),
            sa.CheckConstraint("version > 0", name="inventory_count_version"),
            sa.CheckConstraint(
                "char_length(btrim(reason)) BETWEEN 10 AND 500", name="inventory_count_reason"
            ),
            sa.CheckConstraint(
                "creation_request_hash ~ '^[0-9a-f]{64}$'", name="inventory_count_hash"
            ),
            sa.CheckConstraint(
                "counted_by IS NULL OR counted_by=created_by",
                name="inventory_count_creator_records",
            ),
            sa.CheckConstraint(
                "status<>'applied' OR (approved_by IS NOT NULL AND approved_by<>created_by AND approved_by IS DISTINCT FROM counted_by AND command_id IS NOT NULL)",
                name="inventory_count_independent_approval",
            ),
        )
        op.create_index(
            "ix_inventory_count_location_status",
            "inventory_counts",
            ["location_id", "status", "created_at", "id"],
        )
    if not inspector.has_table("inventory_count_lines"):
        op.create_table(
            "inventory_count_lines",
            sa.Column(
                "count_id",
                sa.BigInteger(),
                sa.ForeignKey("inventory_counts.id", ondelete="RESTRICT"),
                primary_key=True,
            ),
            sa.Column(
                "product_id",
                sa.BigInteger(),
                sa.ForeignKey("products.id", ondelete="RESTRICT"),
                primary_key=True,
            ),
            sa.Column("baseline_on_hand", sa.Integer(), nullable=False),
            sa.Column("baseline_reserved", sa.Integer(), nullable=False),
            sa.Column("baseline_non_sellable", sa.Integer(), nullable=False),
            sa.Column("baseline_picked", sa.Integer(), nullable=False),
            sa.Column("baseline_version", sa.Integer(), nullable=False),
            sa.Column("inventory_unit_version", sa.Integer(), nullable=False),
            sa.Column("price_unit", sa.String(8), nullable=False),
            sa.Column("pieces_per_unit", sa.Integer(), nullable=False),
            sa.Column("custom_unit_label", sa.String(40)),
            sa.Column("counted_sellable", sa.Integer()),
            sa.Column("counted_non_sellable", sa.Integer()),
            sa.Column("recorded_version", sa.Integer()),
            sa.CheckConstraint(
                "baseline_version >= 0 AND inventory_unit_version > 0 AND pieces_per_unit > 0",
                name="inventory_count_line_versions",
            ),
            sa.CheckConstraint(
                "baseline_on_hand::bigint >= baseline_reserved::bigint + baseline_non_sellable::bigint AND baseline_reserved >= baseline_picked AND baseline_picked >= 0 AND baseline_non_sellable >= 0",
                name="inventory_count_line_baseline",
            ),
            sa.CheckConstraint(
                "(counted_sellable IS NULL AND counted_non_sellable IS NULL AND recorded_version IS NULL) OR (counted_sellable >= 0 AND counted_non_sellable >= 0 AND counted_sellable::bigint + counted_non_sellable <= 2147483647 AND recorded_version > 1 AND counted_sellable IS NOT NULL AND counted_non_sellable IS NOT NULL AND recorded_version IS NOT NULL)",
                name="inventory_count_line_observation",
            ),
        )
    op.execute(
        sa.text("""
    CREATE OR REPLACE FUNCTION guard_inventory_count_header() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP='DELETE' THEN RAISE EXCEPTION 'COUNT_BASELINE_IMMUTABLE' USING ERRCODE='23514'; END IF;
      IF TG_OP='INSERT' THEN
        IF NEW.status<>'open' OR NEW.version<>1 OR NEW.counted_by IS NOT NULL OR NEW.approved_by IS NOT NULL
          OR NEW.command_id IS NOT NULL OR NEW.submitted_at IS NOT NULL OR NEW.applied_at IS NOT NULL
          OR NEW.decision_reason IS NOT NULL OR NEW.recording_transaction_id IS NOT NULL
          OR NEW.creation_transaction_id<>txid_current() THEN
          RAISE EXCEPTION 'COUNT_STATE_INVALID' USING ERRCODE='23514';
        END IF;
        PERFORM 1 FROM inventory_locations WHERE id=NEW.location_id AND kind='bin' AND active AND NOT is_system_unallocated;
        IF NOT FOUND THEN RAISE EXCEPTION 'COUNT_BIN_REQUIRED' USING ERRCODE='23514'; END IF;
        RETURN NEW;
      END IF;
      IF ROW(NEW.id,NEW.location_id,NEW.created_by,NEW.reason,NEW.creation_operation_id,NEW.creation_request_hash,NEW.creation_transaction_id,NEW.created_at)
        IS DISTINCT FROM ROW(OLD.id,OLD.location_id,OLD.created_by,OLD.reason,OLD.creation_operation_id,OLD.creation_request_hash,OLD.creation_transaction_id,OLD.created_at) THEN
        RAISE EXCEPTION 'COUNT_BASELINE_IMMUTABLE' USING ERRCODE='23514';
      END IF;
      IF OLD.status IN ('applied','cancelled') THEN RAISE EXCEPTION 'COUNT_TERMINAL' USING ERRCODE='23514'; END IF;
      IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'VERSION_CONFLICT' USING ERRCODE='23514'; END IF;
      IF OLD.status='open' AND NEW.status='open' THEN
        IF NEW.counted_by IS DISTINCT FROM NEW.created_by OR NEW.recording_transaction_id IS DISTINCT FROM txid_current()
          OR ROW(NEW.approved_by,NEW.decision_reason,NEW.command_id,NEW.submitted_at,NEW.applied_at)
          IS DISTINCT FROM ROW(OLD.approved_by,OLD.decision_reason,OLD.command_id,OLD.submitted_at,OLD.applied_at) THEN
          RAISE EXCEPTION 'COUNT_STATE_INVALID' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.counted_by IS DISTINCT FROM OLD.counted_by OR NEW.recording_transaction_id IS DISTINCT FROM OLD.recording_transaction_id THEN
          RAISE EXCEPTION 'COUNT_STATE_INVALID' USING ERRCODE='23514';
        END IF;
        IF OLD.status='open' AND NEW.status='submitted' THEN
          IF NEW.counted_by IS NULL OR NEW.submitted_at IS NULL OR NEW.approved_by IS NOT NULL
            OR NEW.decision_reason IS NOT NULL OR NEW.command_id IS NOT NULL OR NEW.applied_at IS NOT NULL THEN
            RAISE EXCEPTION 'COUNT_STATE_INVALID' USING ERRCODE='23514';
          END IF;
        ELSIF NEW.status='cancelled' THEN
          IF NEW.approved_by IS NULL OR NEW.decision_reason IS NULL OR char_length(btrim(NEW.decision_reason)) NOT BETWEEN 10 AND 500
            OR NEW.command_id IS NOT NULL OR NEW.applied_at IS NOT NULL OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN
            RAISE EXCEPTION 'COUNT_STATE_INVALID' USING ERRCODE='23514';
          END IF;
        ELSIF OLD.status='submitted' AND NEW.status='applied' THEN
          IF NEW.applied_at IS NULL OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at OR NEW.decision_reason IS NULL
            OR char_length(btrim(NEW.decision_reason)) NOT BETWEEN 10 AND 500 THEN
            RAISE EXCEPTION 'COUNT_STATE_INVALID' USING ERRCODE='23514';
          END IF;
        ELSE RAISE EXCEPTION 'COUNT_STATE_INVALID' USING ERRCODE='23514';
        END IF;
      END IF;
      RETURN NEW;
    END $$;
    """)
    )
    op.execute(
        sa.text("""
    CREATE OR REPLACE FUNCTION guard_inventory_count_line() RETURNS trigger
    LANGUAGE plpgsql AS $$
    DECLARE parent inventory_counts%ROWTYPE;
    BEGIN
      IF TG_OP='DELETE' THEN RAISE EXCEPTION 'COUNT_BASELINE_IMMUTABLE' USING ERRCODE='23514'; END IF;
      IF TG_OP='UPDATE' AND ROW(NEW.count_id,NEW.product_id,NEW.baseline_on_hand,NEW.baseline_reserved,NEW.baseline_non_sellable,NEW.baseline_picked,NEW.baseline_version,NEW.inventory_unit_version,NEW.price_unit,NEW.pieces_per_unit,NEW.custom_unit_label)
        IS DISTINCT FROM ROW(OLD.count_id,OLD.product_id,OLD.baseline_on_hand,OLD.baseline_reserved,OLD.baseline_non_sellable,OLD.baseline_picked,OLD.baseline_version,OLD.inventory_unit_version,OLD.price_unit,OLD.pieces_per_unit,OLD.custom_unit_label) THEN
        RAISE EXCEPTION 'COUNT_BASELINE_IMMUTABLE' USING ERRCODE='23514';
      END IF;
      SELECT * INTO parent FROM inventory_counts WHERE id=NEW.count_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'COUNT_STATE_INVALID' USING ERRCODE='23514'; END IF;
      IF parent.status<>'open' THEN RAISE EXCEPTION 'COUNT_TERMINAL' USING ERRCODE='23514'; END IF;
      IF TG_OP='INSERT' THEN
        IF parent.creation_transaction_id<>txid_current() OR parent.version<>1 OR NEW.counted_sellable IS NOT NULL
          OR NEW.counted_non_sellable IS NOT NULL OR NEW.recorded_version IS NOT NULL THEN
          RAISE EXCEPTION 'COUNT_BASELINE_IMMUTABLE' USING ERRCODE='23514';
        END IF;
      ELSE
        IF parent.counted_by IS DISTINCT FROM parent.created_by OR parent.recording_transaction_id IS DISTINCT FROM txid_current()
          OR NEW.recorded_version IS DISTINCT FROM parent.version OR NEW.recorded_version<=COALESCE(OLD.recorded_version,0)
          OR NEW.counted_sellable IS NULL OR NEW.counted_non_sellable IS NULL THEN
          RAISE EXCEPTION 'COUNT_RECORD_VERSION_REQUIRED' USING ERRCODE='23514';
        END IF;
      END IF;
      RETURN NEW;
    END $$;
    """)
    )
    op.execute(
        sa.text("""
    CREATE OR REPLACE FUNCTION check_inventory_count_lines() RETURNS trigger
    LANGUAGE plpgsql AS $$
    DECLARE parent inventory_counts%ROWTYPE; line_count integer;
    BEGIN
      SELECT * INTO parent FROM inventory_counts WHERE id=NEW.id;
      SELECT count(*) INTO line_count FROM inventory_count_lines WHERE count_id=NEW.id;
      IF line_count NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'COUNT_LINES_REQUIRED' USING ERRCODE='23514'; END IF;
      IF parent.status IN ('submitted','applied') AND EXISTS (SELECT 1 FROM inventory_count_lines WHERE count_id=NEW.id AND (counted_sellable IS NULL OR counted_non_sellable IS NULL)) THEN
        RAISE EXCEPTION 'COUNT_INCOMPLETE' USING ERRCODE='23514';
      END IF;
      IF parent.status='open' AND parent.version>1 AND NOT EXISTS (SELECT 1 FROM inventory_count_lines WHERE count_id=NEW.id AND recorded_version=parent.version) THEN
        RAISE EXCEPTION 'COUNT_OBSERVATIONS_REQUIRED' USING ERRCODE='23514';
      END IF;
      RETURN NULL;
    END $$;
    """)
    )
    if not op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='inventory_count_header_guard' AND tgrelid='inventory_counts'::regclass)"
        )
    ):
        op.execute(
            sa.text(
                "CREATE TRIGGER inventory_count_header_guard BEFORE INSERT OR UPDATE OR DELETE ON inventory_counts FOR EACH ROW EXECUTE FUNCTION guard_inventory_count_header()"
            )
        )
    if not op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='inventory_count_line_guard' AND tgrelid='inventory_count_lines'::regclass)"
        )
    ):
        op.execute(
            sa.text(
                "CREATE TRIGGER inventory_count_line_guard BEFORE INSERT OR UPDATE OR DELETE ON inventory_count_lines FOR EACH ROW EXECUTE FUNCTION guard_inventory_count_line()"
            )
        )
    if not op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='inventory_count_lines_required' AND tgrelid='inventory_counts'::regclass)"
        )
    ):
        op.execute(
            sa.text(
                "CREATE CONSTRAINT TRIGGER inventory_count_lines_required AFTER INSERT OR UPDATE ON inventory_counts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_inventory_count_lines()"
            )
        )
