import importlib
from types import SimpleNamespace

import pytest
from app.modules.catalog.models import Product
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.sms_outbox import SmsOutbox
from app.modules.orders.models import Order, OrderItem
from sqlalchemy import CheckConstraint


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
        "ck_products_stock_not_below_reserved",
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


def test_stock_reservation_migration_fails_closed_without_repair(monkeypatch):
    migration = importlib.import_module(
        "app.migrations.versions.047_product_stock_reservation_invariant"
    )
    monkeypatch.setattr(migration.context, "is_offline_mode", lambda: False)

    class ViolatingBind:
        dialect = SimpleNamespace(name="postgresql")

        def execute(self, _statement):
            return SimpleNamespace(first=lambda: (1,))

    with pytest.raises(RuntimeError, match="resolve the inventory discrepancy"):
        migration._assert_no_existing_violations(ViolatingBind())

    assert len(migration.revision) <= 32
