"""Add empty commercial categories, contextual bands and assignment evidence; no price backfill."""

from alembic import op

revision = "066_customer_pricing"
down_revision = "065_physical_returns"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "066_customer_pricing",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    # Frozen additive DDL. Contextual rule resolution is not enabled by storage.
    op.execute(r"""
CREATE TABLE IF NOT EXISTS customer_categories (
	id BIGSERIAL NOT NULL,
	code VARCHAR(30) NOT NULL,
	name VARCHAR(80) NOT NULL,
	localized JSONB DEFAULT '{}'::jsonb NOT NULL,
	active BOOLEAN DEFAULT true NOT NULL,
	version INTEGER DEFAULT '1' NOT NULL,
	created_by BIGINT NOT NULL,
	creation_operation_id UUID NOT NULL,
	creation_request_hash VARCHAR(64) NOT NULL,
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
	CONSTRAINT pk_customer_categories PRIMARY KEY (id),
	CONSTRAINT ck_customer_categories_customer_category_code CHECK (code ~ '^[A-Z0-9_-]{1,30}$'),
	CONSTRAINT ck_customer_categories_customer_category_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
	CONSTRAINT ck_customer_categories_customer_category_version CHECK (version > 0),
	CONSTRAINT ck_customer_categories_customer_category_hash CHECK (creation_request_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT ck_customer_categories_customer_category_localized CHECK (jsonb_typeof(localized)='object' AND localized-ARRAY['ta','si']='{}'::jsonb AND (NOT localized ? 'ta' OR (jsonb_typeof(localized->'ta')='string' AND char_length(btrim(localized->>'ta')) BETWEEN 1 AND 80)) AND (NOT localized ? 'si' OR (jsonb_typeof(localized->'si')='string' AND char_length(btrim(localized->>'si')) BETWEEN 1 AND 80))),
	CONSTRAINT fk_customer_categories_created_by_portal_users FOREIGN KEY(created_by) REFERENCES portal_users (id) ON DELETE RESTRICT,
	CONSTRAINT uq_customer_categories_creation_operation_id UNIQUE (creation_operation_id)
)

""")
    op.execute(
        r"""CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_category_code ON customer_categories (lower(code))"""
    )
    op.execute(r"""
CREATE TABLE IF NOT EXISTS buyer_price_categories (
	buyer_id BIGINT NOT NULL,
	category_id BIGINT,
	version INTEGER DEFAULT '1' NOT NULL,
	changed_by BIGINT NOT NULL,
	changed_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
	CONSTRAINT pk_buyer_price_categories PRIMARY KEY (buyer_id),
	CONSTRAINT ck_buyer_price_categories_buyer_price_category_version CHECK (version > 0),
	CONSTRAINT fk_buyer_price_categories_buyer_id_portal_users FOREIGN KEY(buyer_id) REFERENCES portal_users (id) ON DELETE RESTRICT,
	CONSTRAINT fk_buyer_price_categories_category_id_customer_categories FOREIGN KEY(category_id) REFERENCES customer_categories (id) ON DELETE RESTRICT,
	CONSTRAINT fk_buyer_price_categories_changed_by_portal_users FOREIGN KEY(changed_by) REFERENCES portal_users (id) ON DELETE RESTRICT
)

""")
    op.execute(
        r"""CREATE INDEX IF NOT EXISTS ix_buyer_price_category ON buyer_price_categories (category_id, buyer_id)"""
    )
    op.execute(r"""
CREATE TABLE IF NOT EXISTS pricing_revision (
	id SMALLINT NOT NULL,
	version BIGINT NOT NULL,
	CONSTRAINT pk_pricing_revision PRIMARY KEY (id),
	CONSTRAINT ck_pricing_revision_pricing_revision_singleton CHECK (id=1),
	CONSTRAINT ck_pricing_revision_pricing_revision_version CHECK (version > 0)
)

""")
    op.execute(r"""
CREATE TABLE IF NOT EXISTS pricing_operations (
	operation_id UUID NOT NULL,
	actor_id BIGINT NOT NULL,
	buyer_id BIGINT NOT NULL,
	request_hash VARCHAR(64) NOT NULL,
	result_json JSONB NOT NULL,
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
	CONSTRAINT pk_pricing_operations PRIMARY KEY (operation_id),
	CONSTRAINT ck_pricing_operations_pricing_operation_hash CHECK (request_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT ck_pricing_operations_pricing_operation_result CHECK (jsonb_typeof(result_json)='object'),
	CONSTRAINT fk_pricing_operations_actor_id_portal_users FOREIGN KEY(actor_id) REFERENCES portal_users (id) ON DELETE RESTRICT,
	CONSTRAINT fk_pricing_operations_buyer_id_portal_users FOREIGN KEY(buyer_id) REFERENCES portal_users (id) ON DELETE RESTRICT
)

""")
    op.execute(
        r"""INSERT INTO pricing_revision(id,version) VALUES(1,1) ON CONFLICT(id) DO NOTHING"""
    )
    op.execute(r"""CREATE OR REPLACE FUNCTION customer_category_facts_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CATEGORY_FACT_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.version<>1 THEN RAISE EXCEPTION 'CATEGORY_VERSION_INVALID' USING ERRCODE='23514'; END IF;
  ELSIF NEW.version<>OLD.version+1 OR
    (to_jsonb(NEW)-ARRAY['name','localized','active','version','updated_at']) IS DISTINCT FROM
    (to_jsonb(OLD)-ARRAY['name','localized','active','version','updated_at']) THEN
    RAISE EXCEPTION 'CATEGORY_FACT_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$""")
    op.execute(
        r"""CREATE OR REPLACE TRIGGER customer_categories_facts BEFORE INSERT OR UPDATE OR DELETE ON customer_categories FOR EACH ROW EXECUTE FUNCTION customer_category_facts_guard()"""
    )
    op.execute(r"""CREATE OR REPLACE FUNCTION buyer_price_category_facts_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'BUYER_CATEGORY_FACT_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.version<>1 THEN RAISE EXCEPTION 'BUYER_CATEGORY_VERSION_INVALID' USING ERRCODE='23514'; END IF;
  ELSIF NEW.buyer_id<>OLD.buyer_id OR NEW.version<>OLD.version+1 THEN
    RAISE EXCEPTION 'BUYER_CATEGORY_FACT_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$""")
    op.execute(
        r"""CREATE OR REPLACE TRIGGER buyer_price_categories_facts BEFORE INSERT OR UPDATE OR DELETE ON buyer_price_categories FOR EACH ROW EXECUTE FUNCTION buyer_price_category_facts_guard()"""
    )
    op.execute(r"""CREATE OR REPLACE FUNCTION pricing_revision_facts_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'PRICING_REVISION_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.id<>1 OR NEW.version<>1 THEN RAISE EXCEPTION 'PRICING_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  ELSIF NEW.id<>OLD.id OR NEW.version<>OLD.version+1 THEN
    RAISE EXCEPTION 'PRICING_REVISION_INVALID' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$""")
    op.execute(
        r"""CREATE OR REPLACE TRIGGER pricing_revision_facts BEFORE INSERT OR UPDATE OR DELETE ON pricing_revision FOR EACH ROW EXECUTE FUNCTION pricing_revision_facts_guard()"""
    )
    op.execute(r"""CREATE OR REPLACE FUNCTION pricing_operation_facts_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'PRICING_OPERATION_IMMUTABLE' USING ERRCODE='23514';
END $$""")
    op.execute(
        r"""CREATE OR REPLACE TRIGGER pricing_operations_facts BEFORE UPDATE OR DELETE ON pricing_operations FOR EACH ROW EXECUTE FUNCTION pricing_operation_facts_guard()"""
    )

    op.execute(r"""
CREATE TABLE IF NOT EXISTS customer_price_rules (
	id BIGSERIAL NOT NULL,
	product_id BIGINT NOT NULL,
	buyer_id BIGINT,
	customer_category_id BIGINT,
	min_quantity INTEGER NOT NULL,
	unit_price NUMERIC(14, 2) NOT NULL,
	currency CHAR(3) NOT NULL,
	price_unit VARCHAR(8) NOT NULL,
	pieces_per_unit INTEGER NOT NULL,
	custom_unit_label VARCHAR(40),
	inventory_unit_version INTEGER NOT NULL,
	active BOOLEAN DEFAULT true NOT NULL,
	version INTEGER DEFAULT '1' NOT NULL,
	created_by BIGINT NOT NULL,
	updated_by BIGINT NOT NULL,
	creation_operation_id UUID NOT NULL,
	creation_request_hash VARCHAR(64) NOT NULL,
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
	CONSTRAINT pk_customer_price_rules PRIMARY KEY (id),
	CONSTRAINT ck_customer_price_rules_price_rule_target CHECK ((buyer_id IS NOT NULL)::int + (customer_category_id IS NOT NULL)::int = 1),
	CONSTRAINT ck_customer_price_rules_price_rule_quantity CHECK (min_quantity > 0),
	CONSTRAINT ck_customer_price_rules_price_rule_money CHECK (unit_price > 0 AND unit_price::text NOT IN ('NaN','Infinity','-Infinity')),
	CONSTRAINT ck_customer_price_rules_price_rule_currency CHECK (currency='LKR'),
	CONSTRAINT ck_customer_price_rules_price_rule_unit CHECK (price_unit IN ('each', '10pc', '12pc', '24pc', '40pc', '60pc', 'pcs', 'card', 'case', 'box', 'bottle', 'pack', 'bundle', 'custom')),
	CONSTRAINT ck_customer_price_rules_price_rule_unit_basis CHECK (pieces_per_unit > 0 AND ((price_unit = 'each' AND pieces_per_unit = 1 AND custom_unit_label IS NULL) OR (price_unit IN ('10pc', '12pc', '24pc', '40pc', '60pc') AND pieces_per_unit = substring(price_unit from '^[0-9]+')::integer AND custom_unit_label IS NULL) OR (price_unit = 'custom' AND custom_unit_label IS NOT NULL AND custom_unit_label = btrim(custom_unit_label) AND char_length(custom_unit_label) BETWEEN 1 AND 40 AND custom_unit_label !~ '[[:cntrl:]]') OR (price_unit IN ('pcs', 'card', 'case', 'box', 'bottle', 'pack', 'bundle') AND custom_unit_label IS NULL))),
	CONSTRAINT ck_customer_price_rules_price_rule_versions CHECK (inventory_unit_version > 0 AND version > 0),
	CONSTRAINT ck_customer_price_rules_price_rule_hash CHECK (creation_request_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT fk_customer_price_rules_product_id_products FOREIGN KEY(product_id) REFERENCES products (id) ON DELETE RESTRICT,
	CONSTRAINT fk_customer_price_rules_buyer_id_portal_users FOREIGN KEY(buyer_id) REFERENCES portal_users (id) ON DELETE RESTRICT,
	CONSTRAINT fk_customer_price_rules_customer_category_id_customer_c_97c2 FOREIGN KEY(customer_category_id) REFERENCES customer_categories (id) ON DELETE RESTRICT,
	CONSTRAINT fk_customer_price_rules_created_by_portal_users FOREIGN KEY(created_by) REFERENCES portal_users (id) ON DELETE RESTRICT,
	CONSTRAINT fk_customer_price_rules_updated_by_portal_users FOREIGN KEY(updated_by) REFERENCES portal_users (id) ON DELETE RESTRICT,
	CONSTRAINT uq_customer_price_rules_creation_operation_id UNIQUE (creation_operation_id)
)

""")
    op.execute(
        r"""CREATE INDEX IF NOT EXISTS ix_price_rules_buyer_active ON customer_price_rules (buyer_id, product_id, min_quantity DESC) WHERE active"""
    )
    op.execute(
        r"""CREATE INDEX IF NOT EXISTS ix_price_rules_category_active ON customer_price_rules (customer_category_id, product_id, min_quantity DESC) WHERE active"""
    )
    op.execute(
        r"""CREATE UNIQUE INDEX IF NOT EXISTS uq_buyer_price_rule_band ON customer_price_rules (product_id, buyer_id, min_quantity) WHERE buyer_id IS NOT NULL"""
    )
    op.execute(
        r"""CREATE UNIQUE INDEX IF NOT EXISTS uq_category_price_rule_band ON customer_price_rules (product_id, customer_category_id, min_quantity) WHERE customer_category_id IS NOT NULL"""
    )
    op.execute(r"""CREATE OR REPLACE FUNCTION customer_price_rule_facts_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'PRICE_RULE_FACT_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.version<>1 THEN RAISE EXCEPTION 'PRICE_RULE_VERSION_INVALID' USING ERRCODE='23514'; END IF;
  ELSIF NEW.version<>OLD.version+1 OR
    (to_jsonb(NEW)-ARRAY['unit_price','active','version','updated_by','updated_at']) IS DISTINCT FROM
    (to_jsonb(OLD)-ARRAY['unit_price','active','version','updated_by','updated_at']) THEN
    RAISE EXCEPTION 'PRICE_RULE_FACT_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$""")
    op.execute(
        r"""CREATE OR REPLACE TRIGGER customer_price_rules_facts BEFORE INSERT OR UPDATE OR DELETE ON customer_price_rules FOR EACH ROW EXECUTE FUNCTION customer_price_rule_facts_guard()"""
    )

    op.execute(r"""
ALTER TABLE order_items
 ADD COLUMN IF NOT EXISTS price_source VARCHAR(16),
 ADD COLUMN IF NOT EXISTS price_rule_id BIGINT,
 ADD COLUMN IF NOT EXISTS price_rule_version INTEGER,
 ADD COLUMN IF NOT EXISTS pricing_revision BIGINT;
""")
    op.execute(r"""
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fk_order_items_price_rule_id_customer_price_rules' AND conrelid='order_items'::regclass) THEN
  ALTER TABLE order_items ADD CONSTRAINT fk_order_items_price_rule_id_customer_price_rules FOREIGN KEY(price_rule_id) REFERENCES customer_price_rules(id) ON DELETE RESTRICT;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ck_order_items_order_item_price_provenance' AND conrelid='order_items'::regclass) THEN
  ALTER TABLE order_items ADD CONSTRAINT ck_order_items_order_item_price_provenance CHECK (
   (price_source IS NULL AND price_rule_id IS NULL AND price_rule_version IS NULL AND pricing_revision IS NULL) OR
   (price_source IS NOT NULL AND pricing_revision IS NOT NULL AND pricing_revision>0 AND
    ((price_source IN ('base','offer') AND price_rule_id IS NULL AND price_rule_version IS NULL) OR
     (price_source IN ('buyer_rule','category_rule') AND price_rule_id IS NOT NULL AND price_rule_version IS NOT NULL AND price_rule_version>0))));
 END IF;
END $$;
""")
    op.execute(r"""
CREATE OR REPLACE FUNCTION order_item_price_provenance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.price_source,NEW.price_rule_id,NEW.price_rule_version,NEW.pricing_revision)
    IS DISTINCT FROM ROW(OLD.price_source,OLD.price_rule_id,OLD.price_rule_version,OLD.pricing_revision)
 OR (OLD.price_source IS NOT NULL AND ROW(NEW.unit_price,NEW.price_unit,NEW.pieces_per_unit,NEW.custom_unit_label)
    IS DISTINCT FROM ROW(OLD.unit_price,OLD.price_unit,OLD.pieces_per_unit,OLD.custom_unit_label)) THEN
  RAISE EXCEPTION 'ORDER_PRICE_SNAPSHOT_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
""")
    op.execute(r"""
CREATE OR REPLACE TRIGGER order_item_price_provenance BEFORE UPDATE ON order_items
 FOR EACH ROW EXECUTE FUNCTION order_item_price_provenance_guard();
""")


def downgrade() -> None:
    # Prior code can ignore additive storage; keep all commercial evidence and
    # revision state on application rollback. Re-upgrade is idempotent, not a
    # destructive schema reset. Earlier wave recovery barriers still apply.
    op.execute("SELECT 1")
