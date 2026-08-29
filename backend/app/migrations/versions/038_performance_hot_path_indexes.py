"""Add production hot-path indexes.

Revision ID: 038_performance_hot_path_indexes
Revises: 037_feedback_artifact_retention
"""

from collections.abc import Sequence

from alembic import op

revision: str = "038_performance_hot_path_indexes"
down_revision: str | None = "037_feedback_artifact_retention"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


INDEXES: tuple[tuple[str, str], ...] = (
    (
        "ix_products_active_category_featured_id",
        "ON products (category, featured_rank, id) WHERE active IS TRUE",
    ),
    (
        "ix_portal_users_buyer_created_id",
        "ON portal_users (created_at DESC, id DESC) WHERE role = 'buyer'",
    ),
    (
        "ix_portal_users_buyer_status_created_id",
        "ON portal_users (status, created_at DESC, id DESC) WHERE role = 'buyer'",
    ),
    ("ix_orders_created_id", "ON orders (created_at DESC, id DESC)"),
    ("ix_orders_buyer_created_id", "ON orders (buyer_id, created_at DESC, id DESC)"),
    ("ix_orders_status_created_id", "ON orders (status, created_at DESC, id DESC)"),
    (
        "ix_orders_expiring_reservations",
        "ON orders (created_at, id) WHERE status = 'submitted' AND inventory_reservation_active IS TRUE",
    ),
    ("ix_order_items_order_id_id", "ON order_items (order_id, id)"),
    ("ix_order_items_product_order", "ON order_items (product_id, order_id)"),
    ("ix_order_history_order_created_id", "ON order_status_history (order_id, created_at, id)"),
    ("ix_idempotency_keys_expires_at", "ON idempotency_keys (expires_at)"),
    (
        "ix_email_outbox_due",
        "ON email_outbox (COALESCE(next_attempt_at, created_at), created_at, id) "
        "WHERE status = 'pending' AND retry_count < 5",
    ),
    (
        "ix_sms_outbox_due",
        "ON sms_outbox (COALESCE(next_attempt_at, created_at), created_at, id) "
        "WHERE status = 'pending' AND retry_count < 5",
    ),
    ("ix_email_outbox_stale", "ON email_outbox (claimed_at, id) WHERE status = 'processing'"),
    ("ix_sms_outbox_stale", "ON sms_outbox (claimed_at, id) WHERE status = 'processing'"),
    (
        "ix_product_image_jobs_queued",
        "ON product_image_jobs (available_at, id) WHERE status = 'queued'",
    ),
    (
        "ix_media_asset_jobs_queued",
        "ON media_asset_jobs (available_at, id) WHERE status = 'queued'",
    ),
    (
        "ix_invoice_assets_claimable",
        "ON media_assets (status, updated_at, id) WHERE object_key LIKE 'invoices/%'",
    ),
    ("ix_media_assets_public_url", "ON media_assets (public_url)"),
)


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        with op.get_context().autocommit_block():
            for name, definition in INDEXES:
                op.execute(f"CREATE INDEX CONCURRENTLY IF NOT EXISTS {name} {definition}")
            op.execute(
                """
                CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_orders_admin_search_trgm
                ON orders USING gin (
                  (
                    COALESCE(order_number, '') || ' ' ||
                    COALESCE(business_name, '') || ' ' ||
                    COALESCE(contact_name, '') || ' ' ||
                    COALESCE(po_reference, '')
                  ) gin_trgm_ops
                )
                """
            )
            op.execute(
                """
                CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_product_categories_localized_trgm
                ON product_categories USING gin (
                  (
                    COALESCE(name, '') || ' ' ||
                    COALESCE(localized::text, '')
                  ) gin_trgm_ops
                )
                """
            )
        return

    # SQLite is used by lightweight migration checks. Keep its schema usable
    # without PostgreSQL-only partial/expression/concurrent index syntax.
    op.create_index("ix_orders_created_id", "orders", ["created_at", "id"])
    op.create_index(
        "ix_products_active_category_featured_id",
        "products",
        ["category", "featured_rank", "id"],
    )
    op.create_index(
        "ix_portal_users_buyer_created_id",
        "portal_users",
        ["created_at", "id"],
    )
    op.create_index(
        "ix_portal_users_buyer_status_created_id",
        "portal_users",
        ["status", "created_at", "id"],
    )
    op.create_index("ix_orders_buyer_created_id", "orders", ["buyer_id", "created_at", "id"])
    op.create_index("ix_orders_status_created_id", "orders", ["status", "created_at", "id"])
    op.create_index("ix_order_items_order_id_id", "order_items", ["order_id", "id"])
    op.create_index("ix_order_items_product_order", "order_items", ["product_id", "order_id"])
    op.create_index(
        "ix_order_history_order_created_id",
        "order_status_history",
        ["order_id", "created_at", "id"],
    )
    op.create_index("ix_idempotency_keys_expires_at", "idempotency_keys", ["expires_at"])
    op.create_index("ix_media_assets_public_url", "media_assets", ["public_url"])


def downgrade() -> None:
    names = [name for name, _definition in INDEXES] + [
        "ix_orders_admin_search_trgm",
        "ix_product_categories_localized_trgm",
    ]
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        with op.get_context().autocommit_block():
            for name in reversed(names):
                op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")
        return

    for name in reversed(
        [
            "ix_orders_created_id",
            "ix_products_active_category_featured_id",
            "ix_portal_users_buyer_created_id",
            "ix_portal_users_buyer_status_created_id",
            "ix_orders_buyer_created_id",
            "ix_orders_status_created_id",
            "ix_order_items_order_id_id",
            "ix_order_items_product_order",
            "ix_order_history_order_created_id",
            "ix_idempotency_keys_expires_at",
            "ix_media_assets_public_url",
        ]
    ):
        op.drop_index(name)
