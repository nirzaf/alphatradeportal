"""Add empty physical-return evidence; never convert claims into receipts."""

from alembic import op

revision = "065_physical_returns"
down_revision = "064_inventory_workflows"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "065_physical_returns",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    # Frozen, independently inspectable additive DDL; no runtime model imports.
    op.execute(r"""
CREATE TABLE IF NOT EXISTS physical_returns (
	id BIGSERIAL NOT NULL,
	order_id BIGINT NOT NULL,
	claim_id BIGINT NOT NULL,
	status VARCHAR(12) DEFAULT 'authorized' NOT NULL,
	version INTEGER DEFAULT '1' NOT NULL,
	created_by BIGINT NOT NULL,
	reason VARCHAR(500) NOT NULL,
	creation_operation_id UUID NOT NULL,
	creation_request_hash VARCHAR(64) NOT NULL,
	creation_transaction_id BIGINT DEFAULT txid_current() NOT NULL,
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
	closed_at TIMESTAMP WITH TIME ZONE,
	CONSTRAINT pk_physical_returns PRIMARY KEY (id),
	CONSTRAINT ck_physical_returns_return_status CHECK (status IN ('authorized','receiving','received','closed','cancelled')),
	CONSTRAINT ck_physical_returns_return_version CHECK (version > 0),
	CONSTRAINT ck_physical_returns_return_reason CHECK (char_length(btrim(reason)) BETWEEN 10 AND 500),
	CONSTRAINT ck_physical_returns_return_creation_hash CHECK (creation_request_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT ck_physical_returns_return_terminal_time CHECK ((status IN ('closed','cancelled')) = (closed_at IS NOT NULL)),
	CONSTRAINT fk_physical_returns_order_id_orders FOREIGN KEY(order_id) REFERENCES orders (id) ON DELETE RESTRICT,
	CONSTRAINT uq_physical_returns_claim_id UNIQUE (claim_id),
	CONSTRAINT fk_physical_returns_claim_id_order_claims FOREIGN KEY(claim_id) REFERENCES order_claims (id) ON DELETE RESTRICT,
	CONSTRAINT fk_physical_returns_created_by_portal_users FOREIGN KEY(created_by) REFERENCES portal_users (id) ON DELETE RESTRICT,
	CONSTRAINT uq_physical_returns_creation_operation_id UNIQUE (creation_operation_id)
)

""")
    op.execute(
        r"""CREATE INDEX IF NOT EXISTS ix_physical_return_order_time ON physical_returns (order_id, created_at, id)"""
    )
    op.execute(r"""
CREATE TABLE IF NOT EXISTS physical_return_lines (
	id BIGSERIAL NOT NULL,
	return_id BIGINT NOT NULL,
	claim_item_id BIGINT NOT NULL,
	order_item_id BIGINT NOT NULL,
	product_id BIGINT NOT NULL,
	authorized_quantity INTEGER NOT NULL,
	received_quantity INTEGER DEFAULT '0' NOT NULL,
	disposed_quantity INTEGER DEFAULT '0' NOT NULL,
	price_unit VARCHAR(8) NOT NULL,
	pieces_per_unit INTEGER NOT NULL,
	custom_unit_label VARCHAR(40),
	inventory_unit_version INTEGER NOT NULL,
	CONSTRAINT pk_physical_return_lines PRIMARY KEY (id),
	CONSTRAINT ck_physical_return_lines_return_line_price_unit CHECK (price_unit IN ('each', '10pc', '12pc', '24pc', '40pc', '60pc', 'pcs', 'card', 'case', 'box', 'bottle', 'pack', 'bundle', 'custom')),
	CONSTRAINT ck_physical_return_lines_return_line_composition CHECK ((pieces_per_unit IS NULL AND custom_unit_label IS NULL) OR (pieces_per_unit > 0 AND ((price_unit = 'each' AND pieces_per_unit = 1 AND custom_unit_label IS NULL) OR (price_unit IN ('10pc', '12pc', '24pc', '40pc', '60pc') AND pieces_per_unit = substring(price_unit from '^[0-9]+')::integer AND custom_unit_label IS NULL) OR (price_unit = 'custom' AND custom_unit_label IS NOT NULL AND custom_unit_label = btrim(custom_unit_label) AND char_length(custom_unit_label) BETWEEN 1 AND 40 AND custom_unit_label !~ '[[:cntrl:]]') OR (price_unit IN ('pcs', 'card', 'case', 'box', 'bottle', 'pack', 'bundle') AND custom_unit_label IS NULL)))),
	CONSTRAINT ck_physical_return_lines_return_line_quantities CHECK (authorized_quantity > 0 AND received_quantity >= 0 AND disposed_quantity >= 0 AND authorized_quantity >= received_quantity AND received_quantity >= disposed_quantity),
	CONSTRAINT ck_physical_return_lines_return_line_basis CHECK (pieces_per_unit > 0 AND inventory_unit_version > 0),
	CONSTRAINT uq_return_claim_line UNIQUE (return_id, claim_item_id),
	CONSTRAINT fk_physical_return_lines_return_id_physical_returns FOREIGN KEY(return_id) REFERENCES physical_returns (id) ON DELETE RESTRICT,
	CONSTRAINT fk_physical_return_lines_claim_item_id_order_claim_items FOREIGN KEY(claim_item_id) REFERENCES order_claim_items (id) ON DELETE RESTRICT,
	CONSTRAINT fk_physical_return_lines_order_item_id_order_items FOREIGN KEY(order_item_id) REFERENCES order_items (id) ON DELETE RESTRICT,
	CONSTRAINT fk_physical_return_lines_product_id_products FOREIGN KEY(product_id) REFERENCES products (id) ON DELETE RESTRICT
)

""")
    op.execute(
        r"""CREATE INDEX IF NOT EXISTS ix_return_line_order_item ON physical_return_lines (order_item_id, return_id)"""
    )
    op.execute(r"""
CREATE TABLE IF NOT EXISTS return_receipts (
	id BIGSERIAL NOT NULL,
	return_id BIGINT NOT NULL,
	received_by BIGINT NOT NULL,
	reason VARCHAR(500) NOT NULL,
	reference VARCHAR(120) NOT NULL,
	operation_id UUID NOT NULL,
	request_hash VARCHAR(64) NOT NULL,
	command_id BIGINT NOT NULL,
	creation_transaction_id BIGINT DEFAULT txid_current() NOT NULL,
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
	CONSTRAINT pk_return_receipts PRIMARY KEY (id),
	CONSTRAINT ck_return_receipts_return_receipt_reason CHECK (char_length(btrim(reason)) BETWEEN 10 AND 500),
	CONSTRAINT ck_return_receipts_return_receipt_reference CHECK (char_length(btrim(reference)) BETWEEN 1 AND 120),
	CONSTRAINT ck_return_receipts_return_receipt_hash CHECK (request_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT fk_return_receipts_return_id_physical_returns FOREIGN KEY(return_id) REFERENCES physical_returns (id) ON DELETE RESTRICT,
	CONSTRAINT fk_return_receipts_received_by_portal_users FOREIGN KEY(received_by) REFERENCES portal_users (id) ON DELETE RESTRICT,
	CONSTRAINT uq_return_receipts_operation_id UNIQUE (operation_id),
	CONSTRAINT uq_return_receipts_command_id UNIQUE (command_id),
	CONSTRAINT fk_return_receipts_command_id_inventory_commands FOREIGN KEY(command_id) REFERENCES inventory_commands (id) ON DELETE RESTRICT
)

""")
    op.execute(
        r"""CREATE INDEX IF NOT EXISTS ix_return_receipt_return ON return_receipts (return_id, created_at, id)"""
    )
    op.execute(r"""
CREATE TABLE IF NOT EXISTS return_receipt_lines (
	id BIGSERIAL NOT NULL,
	receipt_id BIGINT NOT NULL,
	return_line_id BIGINT NOT NULL,
	location_id BIGINT NOT NULL,
	quantity INTEGER NOT NULL,
	CONSTRAINT pk_return_receipt_lines PRIMARY KEY (id),
	CONSTRAINT ck_return_receipt_lines_return_receipt_line_quantity CHECK (quantity > 0),
	CONSTRAINT uq_return_receipt_line_bin UNIQUE (receipt_id, return_line_id, location_id),
	CONSTRAINT fk_return_receipt_lines_receipt_id_return_receipts FOREIGN KEY(receipt_id) REFERENCES return_receipts (id) ON DELETE RESTRICT,
	CONSTRAINT fk_return_receipt_lines_return_line_id_physical_return_lines FOREIGN KEY(return_line_id) REFERENCES physical_return_lines (id) ON DELETE RESTRICT,
	CONSTRAINT fk_return_receipt_lines_location_id_inventory_locations FOREIGN KEY(location_id) REFERENCES inventory_locations (id) ON DELETE RESTRICT
)

""")
    op.execute(
        r"""CREATE INDEX IF NOT EXISTS ix_return_receipt_line_return_line ON return_receipt_lines (return_line_id, id)"""
    )
    op.execute(
        r"""CREATE INDEX IF NOT EXISTS ix_return_receipt_line_location ON return_receipt_lines (location_id, receipt_id)"""
    )
    op.execute(r"""
CREATE TABLE IF NOT EXISTS return_dispositions (
	id BIGSERIAL NOT NULL,
	receipt_line_id BIGINT NOT NULL,
	inspected_by BIGINT NOT NULL,
	restock_quantity INTEGER DEFAULT '0' NOT NULL,
	write_off_quantity INTEGER DEFAULT '0' NOT NULL,
	reason VARCHAR(500) NOT NULL,
	operation_id UUID NOT NULL,
	request_hash VARCHAR(64) NOT NULL,
	command_id BIGINT NOT NULL,
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
	CONSTRAINT pk_return_dispositions PRIMARY KEY (id),
	CONSTRAINT ck_return_dispositions_return_disposition_quantities CHECK (restock_quantity >= 0 AND write_off_quantity >= 0 AND restock_quantity::bigint + write_off_quantity::bigint BETWEEN 1 AND 2147483647),
	CONSTRAINT ck_return_dispositions_return_disposition_reason CHECK (char_length(btrim(reason)) BETWEEN 10 AND 500),
	CONSTRAINT ck_return_dispositions_return_disposition_hash CHECK (request_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT fk_return_dispositions_receipt_line_id_return_receipt_lines FOREIGN KEY(receipt_line_id) REFERENCES return_receipt_lines (id) ON DELETE RESTRICT,
	CONSTRAINT fk_return_dispositions_inspected_by_portal_users FOREIGN KEY(inspected_by) REFERENCES portal_users (id) ON DELETE RESTRICT,
	CONSTRAINT uq_return_dispositions_operation_id UNIQUE (operation_id),
	CONSTRAINT uq_return_dispositions_command_id UNIQUE (command_id),
	CONSTRAINT fk_return_dispositions_command_id_inventory_commands FOREIGN KEY(command_id) REFERENCES inventory_commands (id) ON DELETE RESTRICT
)

""")
    op.execute(
        r"""CREATE INDEX IF NOT EXISTS ix_return_disposition_receipt ON return_dispositions (receipt_line_id, id)"""
    )
    op.execute(r"""
CREATE TABLE IF NOT EXISTS return_operations (
	operation_id UUID NOT NULL,
	actor_id BIGINT NOT NULL,
	return_id BIGINT NOT NULL,
	action VARCHAR(12) NOT NULL,
	request_hash VARCHAR(64) NOT NULL,
	result_json JSONB NOT NULL,
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
	CONSTRAINT pk_return_operations PRIMARY KEY (operation_id),
	CONSTRAINT ck_return_operations_return_operation_action CHECK (action IN ('close','cancel')),
	CONSTRAINT ck_return_operations_return_operation_hash CHECK (request_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT ck_return_operations_return_operation_result CHECK (jsonb_typeof(result_json) = 'object'),
	CONSTRAINT fk_return_operations_actor_id_portal_users FOREIGN KEY(actor_id) REFERENCES portal_users (id) ON DELETE RESTRICT,
	CONSTRAINT fk_return_operations_return_id_physical_returns FOREIGN KEY(return_id) REFERENCES physical_returns (id) ON DELETE RESTRICT
)

""")
    op.execute(
        r"""CREATE INDEX IF NOT EXISTS ix_return_operation_return ON return_operations (return_id, created_at)"""
    )
    op.execute(r"""
CREATE OR REPLACE FUNCTION physical_return_header_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'RETURN_FACT_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  -- Every writer shares the order root before any return/line/stock locks.
  PERFORM 1 FROM orders WHERE id=NEW.order_id FOR UPDATE;
  IF TG_OP='INSERT' THEN
    IF NEW.status<>'authorized' OR NEW.version<>1 OR NEW.closed_at IS NOT NULL
       OR NEW.creation_transaction_id<>txid_current() OR NOT EXISTS (
      SELECT 1 FROM order_claims c JOIN orders o ON o.id=c.order_id
      WHERE c.id=NEW.claim_id AND c.order_id=NEW.order_id
      AND c.status='approved' AND o.status='delivered'
    ) THEN RAISE EXCEPTION 'RETURN_CLAIM_SCOPE_INVALID' USING ERRCODE='23514'; END IF;
  ELSE
    IF OLD.status IN ('closed','cancelled') OR NEW.version<>OLD.version+1
       OR (to_jsonb(NEW)-ARRAY['status','version','closed_at']) IS DISTINCT FROM
          (to_jsonb(OLD)-ARRAY['status','version','closed_at'])
       OR (OLD.status='authorized' AND NEW.status NOT IN ('authorized','receiving','received','closed','cancelled'))
       OR (OLD.status='receiving' AND NEW.status NOT IN ('receiving','received','closed'))
       OR (OLD.status='received' AND NEW.status NOT IN ('received','closed'))
    THEN RAISE EXCEPTION 'RETURN_FACT_IMMUTABLE' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$""")
    op.execute(r"""CREATE OR REPLACE FUNCTION physical_return_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h physical_returns%ROWTYPE;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'RETURN_FACT_IMMUTABLE' USING ERRCODE='23514'; END IF;
  SELECT * INTO h FROM physical_returns WHERE id=NEW.return_id;
  IF NOT FOUND OR h.status IN ('closed','cancelled') THEN
    RAISE EXCEPTION 'RETURN_TERMINAL' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' THEN
    IF h.creation_transaction_id<>txid_current() OR h.status<>'authorized' OR h.version<>1
       OR NEW.received_quantity<>0 OR NEW.disposed_quantity<>0 OR NOT EXISTS (
      SELECT 1 FROM order_claim_items ci JOIN order_items oi ON oi.id=ci.order_item_id
      JOIN products p ON p.id=oi.product_id
      WHERE ci.id=NEW.claim_item_id AND ci.claim_id=h.claim_id
      AND ci.order_item_id=NEW.order_item_id AND oi.order_id=h.order_id
      AND ci.product_id=NEW.product_id AND oi.product_id=NEW.product_id
      AND NEW.authorized_quantity<=ci.quantity
      AND (oi.fulfilled_quantity_explicit OR oi.fulfilled_quantity>0)
      AND NEW.authorized_quantity<=oi.fulfilled_quantity
      AND ROW(NEW.price_unit,NEW.pieces_per_unit,NEW.custom_unit_label)
          IS NOT DISTINCT FROM ROW(oi.price_unit,oi.pieces_per_unit,oi.custom_unit_label)
      AND ROW(NEW.price_unit,NEW.pieces_per_unit,NEW.custom_unit_label)
          IS NOT DISTINCT FROM ROW(p.price_unit,p.pieces_per_unit,p.custom_unit_label)
      AND NEW.inventory_unit_version=p.inventory_unit_version
    ) THEN RAISE EXCEPTION 'RETURN_LINE_SCOPE_INVALID' USING ERRCODE='23514'; END IF;
  ELSE
    IF (to_jsonb(NEW)-ARRAY['received_quantity','disposed_quantity']) IS DISTINCT FROM
       (to_jsonb(OLD)-ARRAY['received_quantity','disposed_quantity'])
       OR NEW.received_quantity<OLD.received_quantity OR NEW.disposed_quantity<OLD.disposed_quantity
    THEN RAISE EXCEPTION 'RETURN_FACT_IMMUTABLE' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$""")
    op.execute(r"""CREATE OR REPLACE FUNCTION physical_return_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h physical_returns%ROWTYPE; r return_receipts%ROWTYPE; l physical_return_lines%ROWTYPE;
DECLARE cmd inventory_commands%ROWTYPE;
BEGIN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'RETURN_FACT_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF TG_TABLE_NAME='return_receipts' THEN
    SELECT * INTO h FROM physical_returns WHERE id=NEW.return_id;
    SELECT * INTO cmd FROM inventory_commands WHERE id=NEW.command_id;
    IF h.id IS NULL OR h.status IN ('closed','cancelled') OR NOT COALESCE(cmd.completed,false)
       OR cmd.kind<>'return_receive' OR cmd.operation_id IS DISTINCT FROM NEW.operation_id
       OR cmd.request_hash IS DISTINCT FROM NEW.request_hash OR cmd.actor_id IS DISTINCT FROM NEW.received_by
       OR NEW.creation_transaction_id<>txid_current()
    THEN RAISE EXCEPTION 'RETURN_RECEIPT_INVALID' USING ERRCODE='23514'; END IF;
  ELSIF TG_TABLE_NAME='return_receipt_lines' THEN
    SELECT * INTO r FROM return_receipts WHERE id=NEW.receipt_id;
    SELECT * INTO l FROM physical_return_lines WHERE id=NEW.return_line_id;
    SELECT * INTO h FROM physical_returns WHERE id=r.return_id;
    IF r.id IS NULL OR l.id IS NULL OR l.return_id<>r.return_id
       OR r.creation_transaction_id<>txid_current() OR h.status IN ('closed','cancelled')
       OR NOT EXISTS(SELECT 1 FROM inventory_locations WHERE id=NEW.location_id AND kind='bin' AND active AND NOT is_system_unallocated)
    THEN RAISE EXCEPTION 'RETURN_RECEIPT_SCOPE_INVALID' USING ERRCODE='23514'; END IF;
  ELSIF TG_TABLE_NAME='return_dispositions' THEN
    SELECT rr.* INTO r FROM return_receipts rr JOIN return_receipt_lines rl ON rl.receipt_id=rr.id WHERE rl.id=NEW.receipt_line_id;
    SELECT * INTO h FROM physical_returns WHERE id=r.return_id;
    SELECT * INTO cmd FROM inventory_commands WHERE id=NEW.command_id;
    IF r.id IS NULL OR h.status IN ('closed','cancelled') OR NEW.inspected_by=r.received_by
       OR NOT COALESCE(cmd.completed,false) OR cmd.kind NOT IN ('return_restock','return_write_off')
       OR cmd.operation_id IS DISTINCT FROM NEW.operation_id OR cmd.request_hash IS DISTINCT FROM NEW.request_hash
       OR cmd.actor_id IS DISTINCT FROM NEW.inspected_by
    THEN RAISE EXCEPTION 'RETURN_DISPOSITION_INVALID' USING ERRCODE='23514'; END IF;
  ELSE
    SELECT * INTO h FROM physical_returns WHERE id=NEW.return_id;
    IF h.id IS NULL OR (NEW.action='close' AND h.status<>'closed') OR (NEW.action='cancel' AND h.status<>'cancelled')
    THEN RAISE EXCEPTION 'RETURN_OPERATION_INVALID' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$""")
    op.execute(r"""CREATE OR REPLACE FUNCTION physical_return_totals_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rid bigint; h physical_returns%ROWTYPE; authorized bigint; received bigint; disposed bigint; n bigint;
BEGIN
  IF TG_TABLE_NAME='physical_returns' THEN rid:=NEW.id;
  ELSIF TG_TABLE_NAME='physical_return_lines' OR TG_TABLE_NAME='return_receipts' OR TG_TABLE_NAME='return_operations' THEN rid:=NEW.return_id;
  ELSIF TG_TABLE_NAME='return_receipt_lines' THEN SELECT return_id INTO rid FROM return_receipts WHERE id=NEW.receipt_id;
  ELSE SELECT rr.return_id INTO rid FROM return_receipt_lines rl JOIN return_receipts rr ON rr.id=rl.receipt_id WHERE rl.id=NEW.receipt_line_id;
  END IF;
  SELECT * INTO h FROM physical_returns WHERE id=rid;
  SELECT count(*),COALESCE(sum(authorized_quantity),0),COALESCE(sum(received_quantity),0),COALESCE(sum(disposed_quantity),0)
    INTO n,authorized,received,disposed FROM physical_return_lines WHERE return_id=rid;
  IF n NOT BETWEEN 1 AND 500 OR EXISTS (
    SELECT 1 FROM physical_return_lines l WHERE l.return_id=rid AND (
      l.received_quantity<>COALESCE((SELECT sum(rl.quantity) FROM return_receipt_lines rl WHERE rl.return_line_id=l.id),0)
      OR l.disposed_quantity<>COALESCE((SELECT sum(d.restock_quantity::bigint+d.write_off_quantity) FROM return_dispositions d JOIN return_receipt_lines rl ON rl.id=d.receipt_line_id WHERE rl.return_line_id=l.id),0)
    )
  ) OR EXISTS (
    SELECT 1 FROM return_receipt_lines rl JOIN return_receipts r ON r.id=rl.receipt_id WHERE r.return_id=rid AND
    COALESCE((SELECT sum(d.restock_quantity::bigint+d.write_off_quantity) FROM return_dispositions d WHERE d.receipt_line_id=rl.id),0)>rl.quantity
  ) OR EXISTS (
    SELECT 1 FROM return_receipts r WHERE r.return_id=rid AND NOT EXISTS (SELECT 1 FROM return_receipt_lines rl WHERE rl.receipt_id=r.id)
  ) OR (h.status='authorized' AND received<>0)
    OR (h.status='receiving' AND NOT (received>0 AND received<authorized))
    OR (h.status='received' AND received<>authorized)
    OR (h.status='cancelled' AND received<>0)
    OR (h.status='closed' AND disposed<>received)
  THEN RAISE EXCEPTION 'RETURN_QUANTITY_INVALID' USING ERRCODE='23514'; END IF;
  -- The order root is the serialization boundary for duplicate approved claims.
  IF EXISTS (
    SELECT 1 FROM physical_return_lines l JOIN order_items oi ON oi.id=l.order_item_id
    JOIN physical_returns r ON r.id=l.return_id WHERE r.order_id=h.order_id
    GROUP BY oi.id,oi.fulfilled_quantity
    HAVING sum(CASE WHEN r.status IN ('closed','cancelled') THEN l.received_quantity ELSE l.authorized_quantity END)>oi.fulfilled_quantity
  ) THEN RAISE EXCEPTION 'RETURN_QUANTITY_EXCEEDED' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;
""")
    op.execute(
        r"""CREATE OR REPLACE TRIGGER physical_returns_facts BEFORE INSERT OR UPDATE OR DELETE ON physical_returns FOR EACH ROW EXECUTE FUNCTION physical_return_header_guard()"""
    )
    op.execute(
        r"""DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='physical_returns_totals' AND tgrelid='physical_returns'::regclass) THEN CREATE CONSTRAINT TRIGGER physical_returns_totals AFTER INSERT OR UPDATE ON physical_returns DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION physical_return_totals_guard(); END IF; END $$"""
    )
    op.execute(
        r"""CREATE OR REPLACE TRIGGER physical_return_lines_facts BEFORE INSERT OR UPDATE OR DELETE ON physical_return_lines FOR EACH ROW EXECUTE FUNCTION physical_return_line_guard()"""
    )
    op.execute(
        r"""DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='physical_return_lines_totals' AND tgrelid='physical_return_lines'::regclass) THEN CREATE CONSTRAINT TRIGGER physical_return_lines_totals AFTER INSERT OR UPDATE ON physical_return_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION physical_return_totals_guard(); END IF; END $$"""
    )
    op.execute(
        r"""CREATE OR REPLACE TRIGGER return_receipts_facts BEFORE INSERT OR UPDATE OR DELETE ON return_receipts FOR EACH ROW EXECUTE FUNCTION physical_return_event_guard()"""
    )
    op.execute(
        r"""DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='return_receipts_totals' AND tgrelid='return_receipts'::regclass) THEN CREATE CONSTRAINT TRIGGER return_receipts_totals AFTER INSERT OR UPDATE ON return_receipts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION physical_return_totals_guard(); END IF; END $$"""
    )
    op.execute(
        r"""CREATE OR REPLACE TRIGGER return_receipt_lines_facts BEFORE INSERT OR UPDATE OR DELETE ON return_receipt_lines FOR EACH ROW EXECUTE FUNCTION physical_return_event_guard()"""
    )
    op.execute(
        r"""DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='return_receipt_lines_totals' AND tgrelid='return_receipt_lines'::regclass) THEN CREATE CONSTRAINT TRIGGER return_receipt_lines_totals AFTER INSERT OR UPDATE ON return_receipt_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION physical_return_totals_guard(); END IF; END $$"""
    )
    op.execute(
        r"""CREATE OR REPLACE TRIGGER return_dispositions_facts BEFORE INSERT OR UPDATE OR DELETE ON return_dispositions FOR EACH ROW EXECUTE FUNCTION physical_return_event_guard()"""
    )
    op.execute(
        r"""DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='return_dispositions_totals' AND tgrelid='return_dispositions'::regclass) THEN CREATE CONSTRAINT TRIGGER return_dispositions_totals AFTER INSERT OR UPDATE ON return_dispositions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION physical_return_totals_guard(); END IF; END $$"""
    )
    op.execute(
        r"""CREATE OR REPLACE TRIGGER return_operations_facts BEFORE INSERT OR UPDATE OR DELETE ON return_operations FOR EACH ROW EXECUTE FUNCTION physical_return_event_guard()"""
    )
    op.execute(
        r"""DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='return_operations_totals' AND tgrelid='return_operations'::regclass) THEN CREATE CONSTRAINT TRIGGER return_operations_totals AFTER INSERT OR UPDATE ON return_operations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION physical_return_totals_guard(); END IF; END $$"""
    )


def downgrade() -> None:
    # Application rollback retains append-only goods evidence. Re-upgrade is
    # idempotent; no claims, stock, financial facts or return rows are deleted.
    op.execute("SELECT 1")
