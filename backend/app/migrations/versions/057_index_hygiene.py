"""Drop three redundant indexes and index the audit-log sort order.

``ix_orders_order_number`` and ``ix_products_sku`` duplicate the unique
constraints on the same columns, and ``ix_orders_buyer_date`` is a key prefix
of ``ix_orders_buyer_created_id``. The Super Admin audit view reads both audit
tables newest first and had no index to read that order from.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "057_index_hygiene"
down_revision: str | None = "056_image_attempt_diagnostics"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

migration_safety = {
    "revision": "057_index_hygiene",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
    "redundant_index_drops": [
        "ix_orders_buyer_date",
        "ix_orders_order_number",
        "ix_products_sku",
    ],
}

REDUNDANT_INDEXES = ("ix_orders_buyer_date", "ix_orders_order_number", "ix_products_sku")
AUDIT_SORT_INDEXES = ("ix_audit_events_created_id", "ix_auth_audit_logs_created_id")


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        # SQLite lightweight checks keep their duplicates; it has no CONCURRENTLY.
        op.create_index("ix_audit_events_created_id", "audit_events", ["created_at", "id"])
        op.create_index("ix_auth_audit_logs_created_id", "auth_audit_logs", ["created_at", "id"])
        return

    # Refuse any named index that enforces uniqueness, backs a constraint, is
    # an expression index, or is not a key prefix of another valid plain btree
    # index with the same operator classes: dropping it could lose a guarantee
    # or the only lookup path.
    unsafe_indexes = (
        bind.execute(
            sa.text(
                """
                SELECT requested.name
                FROM unnest(CAST(:names AS text[])) AS requested(name)
                JOIN pg_class AS index_class
                  ON index_class.relname = requested.name
                 AND index_class.relnamespace = 'public'::regnamespace
                 AND index_class.relkind = 'i'
                JOIN pg_index AS dropped ON dropped.indexrelid = index_class.oid
                WHERE dropped.indisunique
                   OR dropped.indexprs IS NOT NULL
                   OR EXISTS (
                       SELECT 1 FROM pg_constraint
                       WHERE pg_constraint.conindid = dropped.indexrelid
                   )
                   OR NOT EXISTS (
                       SELECT 1
                       FROM pg_index AS covering
                       JOIN pg_class AS covering_class
                         ON covering_class.oid = covering.indexrelid
                       JOIN pg_am ON pg_am.oid = covering_class.relam
                       WHERE covering.indrelid = dropped.indrelid
                         AND covering.indexrelid <> dropped.indexrelid
                         AND covering.indisvalid
                         AND covering.indpred IS NULL
                         AND covering.indexprs IS NULL
                         AND pg_am.amname = 'btree'
                         AND covering.indnkeyatts >= dropped.indnkeyatts
                         AND (covering.indkey::int2[])[0:dropped.indnkeyatts - 1]
                             = (dropped.indkey::int2[])[0:dropped.indnkeyatts - 1]
                         AND (covering.indclass::oid[])[0:dropped.indnkeyatts - 1]
                             = (dropped.indclass::oid[])[0:dropped.indnkeyatts - 1]
                   )
                """
            ),
            {"names": list(REDUNDANT_INDEXES)},
        )
        .scalars()
        .all()
    )
    if unsafe_indexes:
        raise RuntimeError(
            f"refusing to drop indexes that are not provably redundant: {sorted(unsafe_indexes)}"
        )

    with op.get_context().autocommit_block():
        op.execute(
            "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_audit_events_created_id "
            "ON audit_events (created_at DESC, id DESC)"
        )
        op.execute(
            "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_auth_audit_logs_created_id "
            "ON auth_audit_logs (created_at DESC, id DESC)"
        )
        # IF NOT EXISTS keeps an index a failed earlier build left invalid.
        invalid_indexes = (
            bind.execute(
                sa.text(
                    """
                    SELECT index_class.relname
                    FROM pg_class AS index_class
                    JOIN pg_index ON pg_index.indexrelid = index_class.oid
                    WHERE index_class.relname = ANY(CAST(:names AS text[]))
                      AND index_class.relnamespace = 'public'::regnamespace
                      AND NOT pg_index.indisvalid
                    """
                ),
                {"names": list(AUDIT_SORT_INDEXES)},
            )
            .scalars()
            .all()
        )
        if invalid_indexes:
            raise RuntimeError(
                f"audit sort indexes are invalid; drop and rerun: {sorted(invalid_indexes)}"
            )
        op.execute("DROP INDEX CONCURRENTLY IF EXISTS ix_orders_buyer_date")
        op.execute("DROP INDEX CONCURRENTLY IF EXISTS ix_orders_order_number")
        op.execute("DROP INDEX CONCURRENTLY IF EXISTS ix_products_sku")


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        op.drop_index("ix_auth_audit_logs_created_id", table_name="auth_audit_logs")
        op.drop_index("ix_audit_events_created_id", table_name="audit_events")
        return

    with op.get_context().autocommit_block():
        op.execute(
            "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_orders_buyer_date "
            "ON orders (buyer_id, created_at)"
        )
        op.execute(
            "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_orders_order_number "
            "ON orders (order_number)"
        )
        op.execute("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_products_sku ON products (sku)")
        op.execute("DROP INDEX CONCURRENTLY IF EXISTS ix_auth_audit_logs_created_id")
        op.execute("DROP INDEX CONCURRENTLY IF EXISTS ix_audit_events_created_id")
