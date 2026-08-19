from sqlalchemy import CheckConstraint

from app.modules.catalog.models import Product
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.sms_outbox import SmsOutbox
from app.modules.orders.models import Order, OrderItem


def check_names(model) -> set[str]:
    return {
        constraint.name
        for constraint in model.__table__.constraints
        if isinstance(constraint, CheckConstraint) and constraint.name
    }


def test_core_models_declare_database_reliability_invariants():
    assert {
        "ck_products_price_nonnegative",
        "ck_products_stock_nonnegative",
        "ck_products_reserved_stock_nonnegative",
        "ck_products_order_increment_positive",
        "ck_products_minimum_order_positive",
    } <= check_names(Product)
    assert {"ck_orders_valid_status", "ck_orders_total_nonnegative"} <= check_names(Order)
    assert {
        "ck_order_items_quantity_positive",
        "ck_order_items_fulfilled_quantity_valid",
    } <= check_names(OrderItem)
    assert "ck_email_outbox_valid_status" in check_names(EmailOutbox)
    assert "ck_sms_outbox_valid_status" in check_names(SmsOutbox)
