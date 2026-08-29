"""Add privacy-safe first-party buyer catalog analytics."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "034_catalog_analytics"
down_revision: str | None = "033_catalog_category_refresh"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "catalog_analytics_events",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("event_id", sa.UUID(), nullable=False),
        sa.Column(
            "buyer_id",
            sa.BigInteger(),
            sa.ForeignKey("portal_users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("session_id", sa.UUID(), nullable=False),
        sa.Column("event_type", sa.String(length=40), nullable=False),
        sa.Column(
            "product_id",
            sa.BigInteger(),
            sa.ForeignKey("products.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("category", sa.String(length=100), nullable=True),
        sa.Column("quantity", sa.Integer(), nullable=True),
        sa.Column("search_term", sa.String(length=100), nullable=True),
        sa.Column("result_count", sa.Integer(), nullable=True),
        sa.Column("device_class", sa.String(length=16), nullable=True),
        sa.Column(
            "metadata_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint("event_id", name="uq_catalog_analytics_events_event_id"),
    )
    op.create_index(
        "ix_catalog_analytics_event_type_created",
        "catalog_analytics_events",
        ["event_type", "created_at"],
    )
    op.create_index(
        "ix_catalog_analytics_product_created",
        "catalog_analytics_events",
        ["product_id", "created_at"],
    )
    op.create_index(
        "ix_catalog_analytics_buyer_created", "catalog_analytics_events", ["buyer_id", "created_at"]
    )
    op.create_index(
        "ix_catalog_analytics_session_created",
        "catalog_analytics_events",
        ["session_id", "created_at"],
    )
    op.create_index("ix_catalog_analytics_created_at", "catalog_analytics_events", ["created_at"])

    op.execute(
        sa.text("""
        CREATE VIEW catalog_analytics_daily_funnel AS
        WITH events AS (
            SELECT created_at::date AS day,
                   COUNT(DISTINCT session_id) FILTER (WHERE event_type = 'catalog_view') AS catalog_sessions,
                   COUNT(DISTINCT session_id) FILTER (WHERE event_type = 'product_view') AS product_view_sessions,
                   COUNT(DISTINCT session_id) FILTER (WHERE event_type = 'add_to_cart') AS add_to_cart_sessions,
                   COUNT(DISTINCT session_id) FILTER (WHERE event_type = 'checkout_started') AS checkout_sessions
            FROM catalog_analytics_events
            GROUP BY created_at::date
        ), orders AS (
            SELECT created_at::date AS day, COUNT(*) AS submitted_orders
            FROM orders
            WHERE status = 'submitted'
            GROUP BY created_at::date
        )
        SELECT COALESCE(events.day, orders.day) AS day,
               COALESCE(catalog_sessions, 0) AS catalog_sessions,
               COALESCE(product_view_sessions, 0) AS product_view_sessions,
               COALESCE(add_to_cart_sessions, 0) AS add_to_cart_sessions,
               COALESCE(checkout_sessions, 0) AS checkout_sessions,
               COALESCE(submitted_orders, 0) AS submitted_orders
        FROM events FULL OUTER JOIN orders USING (day)
    """)
    )
    op.execute(
        sa.text("""
        CREATE VIEW catalog_analytics_product_performance AS
        SELECT e.created_at::date AS day,
               e.product_id,
               MAX(p.name) AS product_name,
               COALESCE(MAX(e.category), MAX(p.category)) AS category,
               COUNT(*) FILTER (WHERE e.event_type = 'product_view') AS views,
               COUNT(DISTINCT e.session_id) FILTER (WHERE e.event_type = 'product_view') AS unique_view_sessions,
               COUNT(*) FILTER (WHERE e.event_type = 'add_to_cart') AS add_to_cart_events,
               COALESCE(SUM(e.quantity) FILTER (WHERE e.event_type = 'add_to_cart'), 0) AS add_to_cart_quantity,
               COUNT(*) FILTER (WHERE e.event_type = 'favourite_toggled' AND e.metadata_json->>'state' = 'added') AS favourites_added
        FROM catalog_analytics_events e
        LEFT JOIN products p ON p.id = e.product_id
        WHERE e.product_id IS NOT NULL
        GROUP BY e.created_at::date, e.product_id
    """)
    )
    op.execute(
        sa.text("""
        CREATE VIEW catalog_analytics_category_performance AS
        SELECT category,
               COUNT(DISTINCT session_id) AS sessions,
               COUNT(*) FILTER (WHERE event_type = 'product_view') AS product_views,
               COUNT(*) FILTER (WHERE event_type = 'add_to_cart') AS add_to_cart_events
        FROM catalog_analytics_events
        WHERE category IS NOT NULL
        GROUP BY category
    """)
    )
    op.execute(
        sa.text("""
        CREATE VIEW catalog_analytics_search_performance AS
        SELECT lower(trim(search_term)) AS search_term,
               COUNT(*) AS search_count,
               COUNT(*) FILTER (WHERE COALESCE(result_count, 0) = 0) AS zero_result_count,
               ROUND(AVG(COALESCE(result_count, 0))::numeric, 2) AS average_result_count
        FROM catalog_analytics_events
        WHERE event_type = 'catalog_search' AND search_term IS NOT NULL
        GROUP BY lower(trim(search_term))
    """)
    )
    op.execute(
        sa.text("""
        CREATE VIEW catalog_analytics_promo_performance AS
        SELECT COALESCE(metadata_json->>'campaignType', 'unknown') AS campaign_type,
               COUNT(*) FILTER (WHERE event_type = 'promo_impression') AS impressions,
               COUNT(*) FILTER (WHERE event_type = 'promo_clicked') AS clicks,
               CASE WHEN COUNT(*) FILTER (WHERE event_type = 'promo_impression') = 0 THEN 0
                    ELSE ROUND(
                        COUNT(*) FILTER (WHERE event_type = 'promo_clicked')::numeric * 100
                        / COUNT(*) FILTER (WHERE event_type = 'promo_impression'), 2
                    ) END AS click_through_rate
        FROM catalog_analytics_events
        WHERE event_type IN ('promo_impression', 'promo_clicked')
        GROUP BY COALESCE(metadata_json->>'campaignType', 'unknown')
    """)
    )


def downgrade() -> None:
    for view in (
        "catalog_analytics_promo_performance",
        "catalog_analytics_search_performance",
        "catalog_analytics_category_performance",
        "catalog_analytics_product_performance",
        "catalog_analytics_daily_funnel",
    ):
        op.execute(sa.text(f"DROP VIEW IF EXISTS {view}"))
    for index in (
        "ix_catalog_analytics_created_at",
        "ix_catalog_analytics_session_created",
        "ix_catalog_analytics_buyer_created",
        "ix_catalog_analytics_product_created",
        "ix_catalog_analytics_event_type_created",
    ):
        op.drop_index(index, table_name="catalog_analytics_events")
    op.drop_table("catalog_analytics_events")
