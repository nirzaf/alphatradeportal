"""Add account status context and versioned invoice revocation.

Revision ID: 030_business_lifecycle
Revises: 029_localized_search_indexes
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "030_business_lifecycle"
down_revision: str | None = "029_localized_search_indexes"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


ACCOUNT_STATUSES = (
    "email_unverified",
    "pending",
    "pending_approval",
    "active",
    "rejected",
    "suspended",
    "disabled",
)


def upgrade() -> None:
    quoted_statuses = ", ".join(f"'{value}'" for value in ACCOUNT_STATUSES)
    op.execute(
        sa.text(
            f"""
            DO $$
            DECLARE unexpected_statuses text;
            BEGIN
                SELECT string_agg(DISTINCT status, ', ' ORDER BY status)
                  INTO unexpected_statuses
                  FROM portal_users
                 WHERE status NOT IN ({quoted_statuses});
                IF unexpected_statuses IS NOT NULL THEN
                    RAISE EXCEPTION
                        'Cannot add portal user status constraint; resolve unexpected statuses first: %',
                        unexpected_statuses;
                END IF;
            END $$;
            """
        )
    )
    op.add_column("portal_users", sa.Column("status_reason", sa.String(length=500), nullable=True))
    op.add_column(
        "portal_users",
        sa.Column("status_changed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.execute(
        "UPDATE portal_users "
        "SET status_changed_at = COALESCE(last_active_at, created_at, NOW()) "
        "WHERE status_changed_at IS NULL"
    )
    op.alter_column("portal_users", "status_changed_at", nullable=False, server_default=sa.func.now())
    op.create_check_constraint(
        "valid_status",
        "portal_users",
        f"status IN ({quoted_statuses})",
    )

    op.add_column(
        "orders",
        sa.Column("invoice_version", sa.Integer(), nullable=False, server_default="0"),
    )
    # Historical orders are intentionally left NULL because the runtime flag
    # used when each order was submitted cannot be reconstructed safely.
    op.add_column(
        "orders",
        sa.Column("inventory_reservation_active", sa.Boolean(), nullable=True),
    )
    op.add_column("orders", sa.Column("invoice_revoked_at", sa.DateTime(timezone=True), nullable=True))
    op.execute(
        "UPDATE orders SET invoice_version = 1 "
        "WHERE invoice_generated_at IS NOT NULL OR invoice_asset_id IS NOT NULL"
    )
    op.create_check_constraint("invoice_version_nonnegative", "orders", "invoice_version >= 0")


def downgrade() -> None:
    op.drop_constraint(op.f("ck_orders_invoice_version_nonnegative"), "orders", type_="check")
    op.drop_column("orders", "inventory_reservation_active")
    op.drop_column("orders", "invoice_revoked_at")
    op.drop_column("orders", "invoice_version")
    op.drop_constraint(op.f("ck_portal_users_valid_status"), "portal_users", type_="check")
    op.drop_column("portal_users", "status_changed_at")
    op.drop_column("portal_users", "status_reason")
