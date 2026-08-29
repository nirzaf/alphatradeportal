"""Enforce core ordering and notification reliability invariants.

Revision ID: 025_reliability_invariants
Revises: 024_communication_ledger
"""

from typing import Sequence, Union

from alembic import op

revision: str = "025_reliability_invariants"
down_revision: Union[str, None] = "024_communication_ledger"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


CONSTRAINTS: tuple[tuple[str, str, str], ...] = (
    ("products", "ck_products_price_nonnegative", "price >= 0"),
    ("products", "ck_products_stock_nonnegative", "stock >= 0"),
    ("products", "ck_products_reserved_stock_nonnegative", "reserved_stock >= 0"),
    ("products", "ck_products_order_increment_positive", "order_increment > 0"),
    ("products", "ck_products_minimum_order_positive", "minimum_order > 0"),
    ("products", "ck_products_max_quantity_positive", "max_quantity IS NULL OR max_quantity > 0"),
    (
        "orders",
        "ck_orders_valid_status",
        "status IN ('submitted','approved','rejected','processing','dispatched','delivered','cancelled')",
    ),
    ("orders", "ck_orders_total_nonnegative", "total_amount >= 0"),
    ("orders", "ck_orders_item_count_nonnegative", "item_count >= 0"),
    ("order_items", "ck_order_items_quantity_positive", "quantity > 0"),
    ("order_items", "ck_order_items_unit_price_nonnegative", "unit_price >= 0"),
    (
        "order_items",
        "ck_order_items_fulfilled_quantity_valid",
        "fulfilled_quantity >= 0 AND fulfilled_quantity <= quantity",
    ),
    (
        "email_outbox",
        "ck_email_outbox_valid_status",
        "status IN ('pending','processing','sent','failed')",
    ),
    ("email_outbox", "ck_email_outbox_retry_count_nonnegative", "retry_count >= 0"),
    (
        "sms_outbox",
        "ck_sms_outbox_valid_status",
        "status IN ('pending','processing','sent','failed')",
    ),
    ("sms_outbox", "ck_sms_outbox_retry_count_nonnegative", "retry_count >= 0"),
)


def upgrade() -> None:
    for table, name, condition in CONSTRAINTS:
        op.create_check_constraint(name, table, condition)


def downgrade() -> None:
    for table, name, _condition in reversed(CONSTRAINTS):
        op.drop_constraint(name, table, type_="check")
