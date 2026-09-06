"""Add Buyer-owned saved state, claims, stock alerts, and campaign audience metadata.

Revision ID: 046_buyer_portal_features
Revises: 045_image_queue_hardening
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "046_buyer_portal_features"
down_revision: str | None = "045_image_queue_hardening"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Required by scripts/check_migration_safety.py. This revision only expands
# the schema; the old release can continue operating while it is deployed.
migration_safety = {
    "revision": "046_buyer_portal_features",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}


def upgrade() -> None:
    op.create_table(
        "buyer_saved_products",
        sa.Column(
            "buyer_id",
            sa.BigInteger(),
            sa.ForeignKey("portal_users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "product_id",
            sa.BigInteger(),
            sa.ForeignKey("products.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint("buyer_id", "product_id", name="uq_buyer_saved_products_owner_product"),
    )
    op.create_index(
        "ix_buyer_saved_products_buyer_created", "buyer_saved_products", ["buyer_id", "created_at"]
    )
    op.create_table(
        "buyer_draft_carts",
        sa.Column(
            "buyer_id",
            sa.BigInteger(),
            sa.ForeignKey("portal_users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("items_json", sa.JSON(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_table(
        "buyer_notification_preferences",
        sa.Column(
            "buyer_id",
            sa.BigInteger(),
            sa.ForeignKey("portal_users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("promotional_in_app", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("promotional_email", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("promotional_sms", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("stock_alert_in_app", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("stock_alert_email", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("stock_alert_sms", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_table(
        "order_claims",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "order_id",
            sa.BigInteger(),
            sa.ForeignKey("orders.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "buyer_id",
            sa.BigInteger(),
            sa.ForeignKey("portal_users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="submitted"),
        sa.Column("reason", sa.String(length=40), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("idempotency_key", sa.String(length=100), nullable=False, unique=True),
        sa.Column("request_hash", sa.String(length=64), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "resolved_by",
            sa.BigInteger(),
            sa.ForeignKey("portal_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.CheckConstraint(
            "status IN ('submitted','under_review','approved','rejected','cancelled')",
            name="valid_order_claim_status",
        ),
    )
    op.create_index("ix_order_claims_buyer_created", "order_claims", ["buyer_id", "created_at"])
    op.create_index("ix_order_claims_order_status", "order_claims", ["order_id", "status"])
    op.create_table(
        "order_claim_items",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "claim_id",
            sa.BigInteger(),
            sa.ForeignKey("order_claims.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "order_item_id",
            sa.BigInteger(),
            sa.ForeignKey("order_items.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "product_id",
            sa.BigInteger(),
            sa.ForeignKey("products.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.CheckConstraint("quantity > 0", name="claim_item_quantity_positive"),
        sa.UniqueConstraint("claim_id", "order_item_id", name="uq_order_claim_items_claim_item"),
    )
    op.create_table(
        "order_claim_attachments",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "claim_id",
            sa.BigInteger(),
            sa.ForeignKey("order_claims.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("bucket_name", sa.String(length=63), nullable=False),
        sa.Column("object_key", sa.String(length=512), nullable=False, unique=True),
        sa.Column("filename", sa.String(length=190), nullable=False),
        sa.Column("mime_type", sa.String(length=100), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("width", sa.Integer(), nullable=True),
        sa.Column("height", sa.Integer(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint("size_bytes > 0", name="claim_attachment_size_positive"),
    )
    op.create_index("ix_order_claim_attachments_claim", "order_claim_attachments", ["claim_id"])
    op.create_table(
        "stock_alerts",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "buyer_id",
            sa.BigInteger(),
            sa.ForeignKey("portal_users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "product_id",
            sa.BigInteger(),
            sa.ForeignKey("products.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("channels_json", sa.JSON(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("availability_cycle", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_available", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("notified_cycle", sa.Integer(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint("buyer_id", "product_id", name="uq_stock_alerts_buyer_product"),
    )
    op.create_index(
        "ix_stock_alerts_claimable", "stock_alerts", ["active", "product_id", "availability_cycle"]
    )
    op.add_column("campaign_jobs", sa.Column("audience_criteria", sa.JSON(), nullable=True))
    op.add_column(
        "campaign_jobs",
        sa.Column("audience_count", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "campaign_jobs",
        sa.Column("audience_snapshot_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "campaign_recipients", sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("campaign_recipients", "sent_at")
    op.drop_column("campaign_jobs", "audience_snapshot_at")
    op.drop_column("campaign_jobs", "audience_count")
    op.drop_column("campaign_jobs", "audience_criteria")
    op.drop_index("ix_stock_alerts_claimable", table_name="stock_alerts")
    op.drop_table("stock_alerts")
    op.drop_index("ix_order_claim_attachments_claim", table_name="order_claim_attachments")
    op.drop_table("order_claim_attachments")
    op.drop_table("order_claim_items")
    op.drop_index("ix_order_claims_order_status", table_name="order_claims")
    op.drop_index("ix_order_claims_buyer_created", table_name="order_claims")
    op.drop_table("order_claims")
    op.drop_table("buyer_notification_preferences")
    op.drop_table("buyer_draft_carts")
    op.drop_index("ix_buyer_saved_products_buyer_created", table_name="buyer_saved_products")
    op.drop_table("buyer_saved_products")
