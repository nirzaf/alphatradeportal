"""Phase 2: order lifecycle, snapshots, idempotency, notifications, outbox, audit trail.

Implements spec §6.1, §7.2, §8.2, §8.3, §9, §11.2, §11.3, §14, §16.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "003"
down_revision: Union[str, None] = "002"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # --- products: optional inventory module + ordering rules (spec §7) ---
    op.add_column(
        "products", sa.Column("reserved_stock", sa.Integer, nullable=False, server_default="0")
    )
    op.add_column(
        "products", sa.Column("order_increment", sa.Integer, nullable=False, server_default="1")
    )
    op.add_column("products", sa.Column("max_quantity", sa.Integer, nullable=True))
    op.add_column("products", sa.Column("low_stock_threshold", sa.Integer, nullable=True))

    # --- orders: lifecycle + immutable snapshots (spec §8.3, §9) ---
    # New orders await administrative review (spec §9)
    op.alter_column("orders", "status", server_default="submitted")
    op.add_column("orders", sa.Column("item_count", sa.Integer, nullable=False, server_default="0"))
    op.add_column("orders", sa.Column("cancel_reason", sa.Text, nullable=True))
    op.add_column("orders", sa.Column("rejection_reason", sa.Text, nullable=True))
    op.add_column("orders", sa.Column("notes", sa.Text, nullable=True))
    op.add_column("orders", sa.Column("business_name", sa.String(160), nullable=True))
    op.add_column("orders", sa.Column("contact_name", sa.String(120), nullable=True))
    op.add_column("orders", sa.Column("phone", sa.String(40), nullable=True))
    op.add_column("orders", sa.Column("billing_address", sa.Text, nullable=True))
    op.add_column("orders", sa.Column("delivery_address", sa.Text, nullable=True))
    op.add_column(
        "orders", sa.Column("currency", sa.String(3), nullable=False, server_default="LKR")
    )
    op.add_column("orders", sa.Column("po_reference", sa.String(80), nullable=True))
    op.add_column("orders", sa.Column("payment_terms", sa.String(80), nullable=True))
    op.add_column("orders", sa.Column("requested_delivery_date", sa.Date, nullable=True))
    op.add_column("orders", sa.Column("carrier", sa.String(80), nullable=True))
    op.add_column("orders", sa.Column("tracking_reference", sa.String(120), nullable=True))
    op.add_column("orders", sa.Column("idempotency_key", sa.String(100), nullable=True))
    op.create_index("ix_orders_idempotency_key", "orders", ["idempotency_key"])

    # --- order_items: immutable product snapshot ---
    op.add_column("order_items", sa.Column("sku", sa.String(60), nullable=True))
    op.add_column("order_items", sa.Column("product_name", sa.String(180), nullable=True))
    op.add_column("order_items", sa.Column("pack", sa.String(120), nullable=True))
    op.add_column("order_items", sa.Column("original_price", sa.Numeric(14, 2), nullable=True))
    op.add_column("order_items", sa.Column("line_total", sa.Numeric(14, 2), nullable=True))
    op.add_column(
        "order_items",
        sa.Column("fulfilled_quantity", sa.Integer, nullable=False, server_default="0"),
    )

    # --- order_status_history (spec §9) ---
    op.create_table(
        "order_status_history",
        sa.Column("id", sa.BigInteger, primary_key=True, autoincrement=True),
        sa.Column("order_id", sa.BigInteger, sa.ForeignKey("orders.id"), nullable=False),
        sa.Column("from_status", sa.String(20), nullable=True),
        sa.Column("to_status", sa.String(20), nullable=False),
        sa.Column("actor_id", sa.BigInteger, nullable=True),
        sa.Column("actor_role", sa.String(10), nullable=True),
        sa.Column("reason", sa.Text, nullable=True),
        sa.Column("request_id", sa.String(64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_order_status_history_order_id", "order_status_history", ["order_id"])

    # --- idempotency_keys (spec §8.2) ---
    op.create_table(
        "idempotency_keys",
        sa.Column("id", sa.BigInteger, primary_key=True, autoincrement=True),
        sa.Column("key", sa.String(100), nullable=False),
        sa.Column("buyer_id", sa.BigInteger, sa.ForeignKey("portal_users.id"), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("order_id", sa.BigInteger, nullable=True),
        sa.Column("response_status", sa.Integer, nullable=False, server_default="200"),
        sa.Column("response", sa.JSON, nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_idempotency_keys_key", "idempotency_keys", ["key"], unique=True)

    # --- notifications (spec §11.3) ---
    op.create_table(
        "notifications",
        sa.Column("id", sa.BigInteger, primary_key=True, autoincrement=True),
        sa.Column("user_id", sa.BigInteger, sa.ForeignKey("portal_users.id"), nullable=False),
        sa.Column("type", sa.String(40), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("body", sa.Text, nullable=True),
        sa.Column("entity_type", sa.String(20), nullable=True),
        sa.Column("entity_id", sa.String(40), nullable=True),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_notifications_user_id", "notifications", ["user_id"])

    # --- email_outbox (spec §11.2) ---
    op.create_table(
        "email_outbox",
        sa.Column("id", sa.BigInteger, primary_key=True, autoincrement=True),
        sa.Column("template", sa.String(60), nullable=False),
        sa.Column("recipient", sa.String(190), nullable=False),
        sa.Column("data", sa.JSON, nullable=True),
        sa.Column("status", sa.String(20), nullable=False, server_default="pending"),
        sa.Column("retry_count", sa.Integer, nullable=False, server_default="0"),
        sa.Column("last_error", sa.Text, nullable=True),
        sa.Column("entity_type", sa.String(20), nullable=True),
        sa.Column("entity_id", sa.String(40), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
    )

    # --- audit_events (spec §16) ---
    op.create_table(
        "audit_events",
        sa.Column("id", sa.BigInteger, primary_key=True, autoincrement=True),
        sa.Column("event_type", sa.String(80), nullable=False),
        sa.Column("actor_id", sa.BigInteger, nullable=True),
        sa.Column("target_type", sa.String(40), nullable=True),
        sa.Column("target_id", sa.String(40), nullable=True),
        sa.Column("previous_values", sa.JSON, nullable=True),
        sa.Column("new_values", sa.JSON, nullable=True),
        sa.Column("reason", sa.Text, nullable=True),
        sa.Column("ip_address", sa.String(64), nullable=True),
        sa.Column("user_agent", sa.String(512), nullable=True),
        sa.Column("request_id", sa.String(64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_audit_events_event_type", "audit_events", ["event_type"])
    op.create_index("ix_audit_events_actor_id", "audit_events", ["actor_id"])

    # --- stock_adjustments (spec §7.2, optional inventory module) ---
    op.create_table(
        "stock_adjustments",
        sa.Column("id", sa.BigInteger, primary_key=True, autoincrement=True),
        sa.Column("product_id", sa.BigInteger, sa.ForeignKey("products.id"), nullable=False),
        sa.Column("delta", sa.Integer, nullable=False),
        sa.Column("reason_code", sa.String(30), nullable=False),
        sa.Column("actor_id", sa.BigInteger, nullable=True),
        sa.Column("notes", sa.Text, nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_stock_adjustments_product_id", "stock_adjustments", ["product_id"])


def downgrade() -> None:
    op.drop_table("stock_adjustments")
    op.drop_table("audit_events")
    op.drop_table("email_outbox")
    op.drop_table("notifications")
    op.drop_table("idempotency_keys")
    op.drop_table("order_status_history")
    for column in (
        "sku",
        "product_name",
        "pack",
        "original_price",
        "line_total",
        "fulfilled_quantity",
    ):
        op.drop_column("order_items", column)
    for column in (
        "item_count",
        "cancel_reason",
        "rejection_reason",
        "notes",
        "business_name",
        "contact_name",
        "phone",
        "billing_address",
        "delivery_address",
        "currency",
        "po_reference",
        "payment_terms",
        "requested_delivery_date",
        "carrier",
        "tracking_reference",
        "idempotency_key",
    ):
        op.drop_column("orders", column)
    op.alter_column("orders", "status", server_default="pending")
    op.drop_index("ix_orders_idempotency_key", table_name="orders")
    for column in ("reserved_stock", "order_increment", "max_quantity", "low_stock_threshold"):
        op.drop_column("products", column)
