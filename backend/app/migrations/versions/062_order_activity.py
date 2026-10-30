"""Preserve future order actor snapshots and append-only private operational notes."""

import sqlalchemy as sa
from alembic import op

revision = "062_order_activity"
down_revision = "061_internal_capabilities"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "062_order_activity",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    columns = {column["name"] for column in inspector.get_columns("order_status_history")}
    history_indexes = {index["name"] for index in inspector.get_indexes("order_status_history")}
    if "actor_name_snapshot" not in columns:
        op.add_column(
            "order_status_history", sa.Column("actor_name_snapshot", sa.String(120), nullable=True)
        )
    if "operator_id" not in columns:
        op.add_column(
            "order_status_history", sa.Column("operator_id", sa.BigInteger(), nullable=True)
        )
    if "operator_name_snapshot" not in columns:
        op.add_column(
            "order_status_history",
            sa.Column("operator_name_snapshot", sa.String(120), nullable=True),
        )
    if "ix_order_history_order_time_id" not in history_indexes:
        op.create_index(
            "ix_order_history_order_time_id",
            "order_status_history",
            ["order_id", "created_at", "id"],
        )
    if not inspector.has_table("order_operational_notes"):
        op.create_table(
            "order_operational_notes",
            sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
            sa.Column(
                "order_id",
                sa.BigInteger(),
                sa.ForeignKey("orders.id", ondelete="RESTRICT"),
                nullable=False,
            ),
            sa.Column("body", sa.Text(), nullable=False),
            sa.Column("actor_id", sa.BigInteger(), nullable=True),
            sa.Column("actor_name_snapshot", sa.String(120), nullable=True),
            sa.Column("operator_id", sa.BigInteger(), nullable=True),
            sa.Column("operator_name_snapshot", sa.String(120), nullable=True),
            sa.Column("operation_id", sa.UUID(), nullable=False, unique=True),
            sa.Column("request_hash", sa.String(64), nullable=False),
            sa.Column("request_id", sa.String(64), nullable=True),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.CheckConstraint(
                "char_length(body) BETWEEN 1 AND 2000 AND char_length(btrim(body, E' \\t\\n\\r')) > 0",
                name="order_note_body_length",
            ),
            sa.CheckConstraint("request_hash ~ '^[0-9a-f]{64}$'", name="order_note_request_hash"),
        )
    if "ix_order_notes_order_time_id" not in {
        index["name"] for index in sa.inspect(op.get_bind()).get_indexes("order_operational_notes")
    }:
        op.create_index(
            "ix_order_notes_order_time_id",
            "order_operational_notes",
            ["order_id", "created_at", "id"],
        )
    op.execute(
        sa.text("""
        CREATE OR REPLACE FUNCTION reject_order_note_mutation() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'ORDER_NOTE_APPEND_ONLY' USING ERRCODE = '23514';
        END $$;
    """)
    )
    if not op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'order_operational_notes'::regclass AND tgname = 'order_notes_append_only')"
        )
    ):
        op.execute(
            sa.text("""
            CREATE TRIGGER order_notes_append_only
            BEFORE UPDATE OR DELETE ON order_operational_notes
            FOR EACH ROW EXECUTE FUNCTION reject_order_note_mutation();
        """)
        )


def downgrade() -> None:
    # Additive storage remains compatible with the preceding binary. Preserve audit
    # facts on application rollback; upgrade is idempotent for a later re-upgrade.
    op.execute(sa.text("SELECT 1"))
