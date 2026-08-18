import ast
from pathlib import Path

import pytest

from app.main import app
from app.platform.database.database import Base


def _get_imports(file_path: Path) -> list[tuple[int, str]]:
    """Parse a python file with AST and return list of (lineno, imported_module_path)."""
    tree = ast.parse(file_path.read_text(encoding="utf-8"), filename=str(file_path))
    imports = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imports.append((node.lineno, alias.name))
        elif isinstance(node, ast.ImportFrom):
            if node.module:
                imports.append((node.lineno, node.module))
    return imports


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


def test_platform_never_imports_modules():
    platform_root = Path(__file__).parents[1] / "app" / "platform"
    violations = []
    for source in platform_root.rglob("*.py"):
        for lineno, module in _get_imports(source):
            if module.startswith("app.modules"):
                violations.append(f"{source.name}:{lineno} -> {module}")
    assert violations == [], f"Platform imports modules:\n" + "\n".join(violations)


def test_cross_module_imports_strictly_use_public_facade():
    modules_root = Path(__file__).parents[1] / "app" / "modules"
    violations = []
    for source in modules_root.rglob("*.py"):
        # source_module is the direct directory under app/modules
        rel = source.relative_to(modules_root)
        source_module = rel.parts[0]
        for lineno, module in _get_imports(source):
            if not module.startswith("app.modules."):
                continue
            parts = module.split(".")
            if len(parts) >= 3:
                target_module = parts[2]
                if target_module != source_module:
                    # Must be app.modules.<target_module>.public or app.modules.<target_module>
                    if len(parts) > 3 and parts[3] != "public":
                        violations.append(f"{source.relative_to(modules_root)}:{lineno} imports internal {module}")
    assert violations == [], "Cross-module internal imports detected:\n" + "\n".join(violations)
