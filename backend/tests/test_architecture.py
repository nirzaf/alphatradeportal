from pathlib import Path

from app.main import app
from app.platform.database.database import Base


def test_model_registry_contains_all_mapped_tables():
    import app.model_registry  # noqa: F401

    expected = {
        "portal_users", "products", "product_categories", "product_images",
        "staged_product_uploads", "product_image_enhancements", "product_image_jobs",
        "stock_adjustments", "media_assets", "media_asset_jobs", "orders",
        "order_items", "order_status_history", "idempotency_keys", "notifications",
        "email_outbox", "audit_events", "auth_audit_logs", "retention_snapshots",
        "system_settings",
    }
    assert expected <= set(Base.metadata.tables)


def test_expected_module_routers_are_registered():
    paths = {route.path for route in app.routes}
    assert {"/api/v1/notifications", "/api/v1/orders", "/api/v1/catalog"} <= paths


def test_active_modules_do_not_import_legacy_horizontal_packages():
    root = Path(__file__).parents[1] / "app" / "modules"
    forbidden = ("app.routers", "app.services", "app.models", "app.schemas")
    violations = []
    for source in root.rglob("*.py"):
        text = source.read_text(encoding="utf-8")
        for prefix in forbidden:
            if prefix in text:
                violations.append(f"{source}: {prefix}")
    assert violations == []


def test_legacy_horizontal_packages_are_removed():
    app_root = Path(__file__).parents[1] / "app"
    for package in ("routers", "schemas", "models", "services", "security"):
        package_root = app_root / package
        assert not list(package_root.glob("*.py")), f"legacy package remains: {package_root}"
