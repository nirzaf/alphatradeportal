"""Architectural boundary enforcement and module dependency tests."""

from __future__ import annotations

import ast
import importlib
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

from app.main import app
from app.platform.database.database import Base

EXPECTED_MODULE_DEPENDENCIES: dict[str, set[str]] = {
    "administration": {
        "buyers",
        "catalog",
        "inventory",
        "media",
        "notifications",
        "orders",
        "reporting",
        "whatsapp",
    },
    "app_updates": {"notifications"},
    "buyers": {"analytics", "notifications", "catalog"},
    "catalog": set(),
    "inventory": {"catalog"},
    "media": {"catalog"},
    "notifications": set(),
    "orders": {"analytics", "buyers", "catalog", "inventory", "media", "notifications"},
    "reporting": {"buyers", "catalog", "notifications", "orders"},
    "feedback": {"buyers", "notifications"},
    "tasks": {"buyers", "catalog", "inventory", "orders"},
    "whatsapp": {"buyers", "catalog", "orders"},
}

# Canonical public-facade contracts. Any symbol a feature module exposes to
# other modules must be listed here. ORM models that remain intentionally
# exposed are justified in docs/architecture/MODULAR_MONOLITH_FINAL_REPORT.md
# (section "ORM exports intentionally retained and why").
EXPECTED_PUBLIC_EXPORTS: dict[str, set[str]] = {
    "analytics": {"best_effort_conversion"},
    "whatsapp": {
        "CampaignCommit",
        "campaign_audience",
        "campaign_detail",
        "cancel_campaign",
        "existing_campaign",
        "list_campaigns",
        "lock_campaign_operation",
        "persist_campaign",
        "create_review",
        "review_expires_at",
        "enqueue_order_update",
        "public_contact_number",
        "review_membership",
    },
    "tasks": set(),
    "administration": {
        "load_effective_access",
        "lock_security_profile_rows",
        "AuditEvent",
        "AuthAdminServiceError",
        "AuthAuditLog",
        "DEFAULT_ENHANCEMENT_PROMPT",
        "RecentSuperAdmin",
        "RetentionSnapshot",
        "SETTING_DEFAULTS",
        "SETTING_VALIDATORS",
        "SuperAdmin",
        "SystemSetting",
        "auth_invoke",
        "buyer_writes_blocked",
        "default_values",
        "get_entity",
        "get_gemini_api_key",
        "get_values",
        "inspect_records",
        "list_entities",
        "record_event",
        "require_recent_super_admin",
        "require_super_admin",
        "revoke_sessions_batch",
    },
    "app_updates": {"AppUpdateRequest"},
    "buyers": {
        "read_draft_cart",
        "preview_draft_quantity",
        "write_draft_cart",
        "DraftCartMutation",
        "BUYER_STATUSES",
        "BUYER_TRANSITIONS",
        "BuyerListResponse",
        "BuyerLifecycleError",
        "BuyerNotificationPreference",
        "BuyerOut",
        "BuyerStatusUpdate",
        "BuyerTransitionResult",
        "CurrentBuyerModel",
        "CurrentUser",
        "DraftCart",
        "SavedProduct",
        "User",
        "UserRole",
        "UserStatus",
        "get_current_buyer_model",
        "get_current_portal_user",
        "get_order_update_preferences",
        "clear_buyer_draft_cart",
        "load_user_for_auth",
        "revoke_buyer_sessions_after_commit",
        "transition_buyer_account",
        "authorize_sales_write",
        "capture_sales_snapshot",
        "normalize_business_type",
        "validate_sri_lankan_location",
        "require_sales_owner",
    },
    "catalog": {
        "quote_buyer_commerce",
        "PriceQuoteIn",
        "PriceQuoteOut",
        "read_buyer_catalog",
        "buyer_product_names",
        "read_buyer_categories",
        "read_buyer_catalog_product",
        "lock_pricing_context",
        "lock_pricing_operation",
        "assert_pricing_operation_unused",
        "bump_pricing_revision",
        "CustomerCategory",
        "CustomerPriceRule",
        "PricingContext",
        "RuleSnapshot",
        "ContextPriceSnapshot",
        "ContextBands",
        "resolve_context_price",
        "context_price_expression",
        "load_pricing_context",
        "load_quantity_prices",
        "load_catalog_prices",
        "load_context_rules",
        "aggregate_pricing_quantities",
        "refresh_product_writer",
        "validate_price_bands",
        "PriceRuleCreate",
        "PriceRuleCreated",
        "PriceRuleOut",
        "PriceRulePage",
        "PriceRulePatch",
        "PriceRuleUpdated",
        "pricing_id",
        "BuyerPriceCategory",
        "PricingRevision",
        "PricingOperation",
        "resolve_product_price",
        "AdminCategoryResponse",
        "effective_category_condition",
        "project_categories",
        "ImageEnhancementError",
        "Product",
        "ProductCategory",
        "ProductImage",
        "ProductImageEnhancement",
        "ProductImageJob",
        "LEGACY_PIECES_PER_UNIT",
        "ORDER_ITEM_SELLING_UNIT_COHERENT",
        "PRICE_UNIT_CHECK",
        "PriceUnit",
        "StagedProductUpload",
        "claim_uploads",
        "cleanup_expired_uploads",
        "delete_derived_asset",
        "enqueue_product_images",
        "enhancement_status",
        "normalize_quantity",
        "release_pending_uploads",
        "review_product_images",
    },
    "inventory": {
        "preview_adjustment_plan",
        "submit_adjustment_plan",
        "ReturnReceiptStockLine",
        "post_return_receipt",
        "post_return_disposition",
        "operator_inventory_hash",
        "lock_inventory_operation",
        "assert_inventory_operation_unused",
        "InventoryOperation",
        "Quantity",
        "Version",
        "validate_inventory_unit_change",
        "inventory_unit_changes_blocked",
        "initialize_inventory_product",
        "prepare_inventory_products",
        "prepare_reviewed_inventory_products",
        "lock_inventory_opening_location",
        "InventoryResult",
        "InventorySource",
        "begin_inventory_operator_command",
        "PickCreate",
        "inventory_request_hash",
        "post_order_pick",
        "fence_order_inventory_effects",
        "prepare_order_inventory_batch",
        "release_order_inventory",
        "dispatch_order_inventory",
        "resize_order_inventory",
        "ReservationDemand",
        "new_order_inventory_id",
        "prepare_order_reservation",
        "reserve_order_inventory",
        "InventoryError",
        "StockAdjustment",
        "InventoryLocation",
        "adjust_stock_for_decision_override",
        "apply_transition_stock_effects",
        "lock_and_validate_products_for_order",
        "get_current_reorder_items",
        "release_reservations_for_items",
        "reserve_stock_for_items",
    },
    "media": {
        "InvoiceCacheAssetClaim",
        "InvoiceCacheAssetRead",
        "MediaAsset",
        "MediaAssetJob",
        "archive_invoice_cache_asset",
        "claim_archived_invoice_cache_assets",
        "claim_pending_invoice_cache_assets",
        "create_invoice_cache_asset",
        "finalize_invoice_cache_batch",
        "get_active_invoice_cache_asset",
        "enqueue_media_asset",
        "mark_invoice_cache_active",
        "mark_invoice_cache_deleted",
        "mark_invoice_cache_pending",
        "restore_archived_invoice_cache_asset",
    },
    "notifications": {
        "notification_predicate",
        "CommunicationDeliveryEvent",
        "MailTransactionEvent",
        "USESEND_EVENT_TYPES",
        "EmailOutbox",
        "Notification",
        "StockAlert",
        "SmsOutbox",
        "backlog_snapshot",
        "buyer_account_status_sms",
        "campaign_sms",
        "flush_pending",
        "normalize_locale",
        "order_approval_sms",
        "order_status_sms",
        "queue_email",
        "queue_order_status_event",
        "queue_sms",
        "try_deliver",
        "try_deliver_sms",
        "create_notification",
        "notify_image_enhancement_ready",
        "publish_app_update_requested",
        "publish_stock_changed",
    },
    "orders": {
        "OrderCreate",
        "read_channel_order_tracking",
        "read_channel_order_page",
        "submit_channel_order",
        "IdempotencyKey",
        "INVOICE_STATUSES",
        "ORDER_STATUSES",
        "Order",
        "OrderClaim",
        "OrderClaimAttachment",
        "OrderClaimItem",
        "OrderItem",
        "OrderLifecycleError",
        "OrderOverrideError",
        "OrderStatusHistory",
        "OrderTransitionResult",
        "SalesPerformanceAdjustment",
        "PriceWarning",
        "override_decision",
        "invoice_is_available",
        "transition_order_lifecycle",
    },
    "reporting": {
        "OrderRow",
        "PortalResponse",
        "PortalStats",
        "ProductRow",
        "RetentionRow",
        "RetentionSnapshot",
        "UserRetentionRow",
    },
    "feedback": {
        "FeedbackDetail",
        "FeedbackEntry",
        "FeedbackListItem",
        "FeedbackListOut",
        "FeedbackSubmissionIn",
        "FeedbackSubmissionOut",
        "FeedbackUpdateIn",
        "create_feedback",
        "to_submission_out",
    },
}

# Composition roots may import feature modules only through router entrypoints
# or public/worker facades.
ALLOWED_COMPOSITION_ENTRYPOINTS = ("public", "worker")


def _is_allowed_entrypoint(name: str) -> bool:
    return name in ALLOWED_COMPOSITION_ENTRYPOINTS or name.endswith("router")


@dataclass(frozen=True)
class ResolvedImport:
    lineno: int
    raw_statement: str
    resolved_module: str
    imported_name: str | None
    is_relative: bool


def resolve_file_canonical_package(file_path: Path, app_root: Path) -> list[str]:
    """Return the package parts for a Python file relative to app_root (e.g. ['app', 'modules', 'orders'])."""
    rel = file_path.relative_to(app_root)
    parts = list(rel.parts)
    if parts[-1].endswith(".py"):
        parts.pop()
    return parts


def get_all_imports(source_code: str, file_path: Path, app_root: Path) -> list[ResolvedImport]:
    """Parse python source AST and return all resolved imports with canonical targets."""
    tree = ast.parse(source_code, filename=str(file_path))
    pkg_parts = resolve_file_canonical_package(file_path, app_root)
    imports: list[ResolvedImport] = []

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imports.append(
                    ResolvedImport(
                        lineno=node.lineno,
                        raw_statement="import "
                        + alias.name
                        + (f" as {alias.asname}" if alias.asname else ""),
                        resolved_module=alias.name,
                        imported_name=None,
                        is_relative=False,
                    )
                )
        elif isinstance(node, ast.ImportFrom):
            is_relative = node.level > 0
            if is_relative:
                trim_count = node.level - 1
                if trim_count <= len(pkg_parts):
                    base_parts = list(pkg_parts[: len(pkg_parts) - trim_count])
                else:
                    base_parts = []
                if node.module:
                    base_parts.extend(node.module.split("."))
                base_module = ".".join(base_parts)
            else:
                base_module = node.module or ""

            dots = "." * node.level
            mod_part = node.module or ""
            for alias in node.names:
                imports.append(
                    ResolvedImport(
                        lineno=node.lineno,
                        raw_statement="from "
                        + dots
                        + mod_part
                        + " import "
                        + alias.name
                        + (f" as {alias.asname}" if alias.asname else ""),
                        resolved_module=base_module,
                        imported_name=alias.name,
                        is_relative=is_relative,
                    )
                )
    return imports


def check_cross_module_violation(imp: ResolvedImport, src_module: str) -> str | None:
    """Validate that a cross-module import targets only an approved public facade or dedicated entrypoint."""
    mod = imp.resolved_module
    if not mod.startswith("app.modules."):
        if mod == "app.modules" and imp.imported_name:
            dst_module = imp.imported_name
            if dst_module != src_module:
                return (
                    f"Direct import of feature module {dst_module!r} without using .public facade"
                )
        return None

    parts = mod.split(".")
    if len(parts) < 3:
        return None
    dst_module = parts[2]
    if dst_module == src_module:
        return None

    if imp.imported_name is None:
        if len(parts) == 3:
            return f"Import {mod!r} does not target public facade"
        if len(parts) > 3 and parts[3] not in ("public", "worker"):
            return f"Import {mod!r} imports internal {parts[3]!r} instead of public facade"
    else:
        if len(parts) == 3:
            if imp.imported_name not in ("public", "worker"):
                return f"Import {imp.raw_statement!r} imports internal {imp.imported_name!r} instead of public facade"
        elif len(parts) > 3:
            if parts[3] not in ("public", "worker"):
                return f"Import {imp.raw_statement!r} imports from internal {parts[3]!r} instead of public facade"
    return None


def find_simple_cycles(graph: dict[str, set[str]]) -> set[tuple[str, ...]]:
    """Compute all elementary simple cycles in a directed graph using DFS."""
    cycles: set[tuple[str, ...]] = set()

    def dfs(start_node: str, current_node: str, path: list[str], visited: set[str]) -> None:
        for neighbor in sorted(graph.get(current_node, set())):
            if neighbor == start_node:
                cycles.add(tuple(path + [neighbor]))
            elif neighbor not in visited and neighbor > start_node:
                dfs(start_node, neighbor, path + [neighbor], visited | {neighbor})

    for node in sorted(graph.keys()):
        dfs(node, node, [node], {node})
    return cycles


def test_model_registry_contains_all_mapped_tables():
    import app.model_registry  # noqa: F401

    expected = {
        "portal_users",
        "products",
        "product_categories",
        "product_images",
        "staged_product_uploads",
        "product_image_enhancements",
        "product_image_jobs",
        "stock_adjustments",
        "physical_returns",
        "physical_return_lines",
        "return_receipts",
        "return_receipt_lines",
        "return_dispositions",
        "return_operations",
        "media_assets",
        "media_asset_jobs",
        "orders",
        "order_items",
        "order_status_history",
        "idempotency_keys",
        "notifications",
        "email_outbox",
        "audit_events",
        "auth_audit_logs",
        "retention_snapshots",
        "system_settings",
        "feedback_entries",
    }
    assert expected <= set(Base.metadata.tables)


def test_expected_module_routers_are_registered():
    paths = set(app.openapi()["paths"].keys())
    assert {
        "/api/v1/notifications",
        "/api/v1/orders",
        "/api/v1/catalog",
        "/api/v1/portal",
        "/api/v1/feedback",
    } <= paths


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
    app_root = Path(__file__).parents[1]
    platform_root = app_root / "app" / "platform"
    violations = []
    for source in platform_root.rglob("*.py"):
        code = source.read_text(encoding="utf-8")
        for imp in get_all_imports(code, source, app_root):
            if imp.resolved_module.startswith("app.modules") or (
                imp.resolved_module == "app.modules"
            ):
                rel_path = source.relative_to(app_root)
                violations.append(
                    f"{rel_path}:{imp.lineno} -> {imp.raw_statement} (resolved: {imp.resolved_module})"
                )
    assert violations == [], "Platform imports modules:\n" + "\n".join(violations)


def test_cross_module_imports_strictly_use_public_facade():
    app_root = Path(__file__).parents[1]
    modules_root = app_root / "app" / "modules"
    violations = []

    for source in modules_root.rglob("*.py"):
        rel = source.relative_to(modules_root)
        src_module = rel.parts[0]
        code = source.read_text(encoding="utf-8")
        for imp in get_all_imports(code, source, app_root):
            reason = check_cross_module_violation(imp, src_module)
            if reason:
                violations.append(
                    f"{source.relative_to(app_root)}:{imp.lineno} [{imp.raw_statement}] in feature {src_module!r}: {reason}"
                )
    assert violations == [], "Cross-module internal imports detected:\n" + "\n".join(violations)


def test_feature_modules_do_not_query_media_tables_with_raw_sql():
    """Media persistence stays behind its public facade, including raw SQL."""
    app_root = Path(__file__).parents[1]
    modules_root = app_root / "app" / "modules"
    violations = []

    for source in modules_root.rglob("*.py"):
        if source.relative_to(modules_root).parts[0] == "media":
            continue
        tree = ast.parse(source.read_text(encoding="utf-8"), filename=str(source))
        for node in ast.walk(tree):
            if not (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Name)
                and node.func.id == "text"
                and node.args
                and isinstance(node.args[0], ast.Constant)
                and isinstance(node.args[0].value, str)
            ):
                continue
            if "media_assets" in node.args[0].value.lower():
                violations.append(
                    f"{source.relative_to(app_root)}:{node.lineno} queries media_assets directly"
                )

    assert violations == [], "Raw Media table coupling detected:\n" + "\n".join(violations)


def test_feature_dependencies_match_expected_dag():
    app_root = Path(__file__).parents[1]
    modules_root = app_root / "app" / "modules"
    actual_dependencies: dict[str, set[str]] = defaultdict(set)

    for source in modules_root.rglob("*.py"):
        rel = source.relative_to(modules_root)
        src_module = rel.parts[0]
        code = source.read_text(encoding="utf-8")
        for imp in get_all_imports(code, source, app_root):
            mod = imp.resolved_module
            if mod.startswith("app.modules."):
                parts = mod.split(".")
                if len(parts) >= 3 and parts[2] != src_module:
                    actual_dependencies[src_module].add(parts[2])
            elif mod == "app.modules" and imp.imported_name and imp.imported_name != src_module:
                actual_dependencies[src_module].add(imp.imported_name)

    all_modules = {
        "administration",
        "app_updates",
        "buyers",
        "catalog",
        "inventory",
        "media",
        "notifications",
        "orders",
        "reporting",
        "feedback",
        "tasks",
        "whatsapp",
    }
    actual_dag = {mod: actual_dependencies.get(mod, set()) for mod in all_modules}
    assert actual_dag == EXPECTED_MODULE_DEPENDENCIES, (
        f"Feature dependency DAG mismatch:\n"
        f"Actual: {actual_dag}\n"
        f"Expected: {EXPECTED_MODULE_DEPENDENCIES}"
    )


def test_no_circular_feature_dependencies():
    app_root = Path(__file__).parents[1]
    modules_root = app_root / "app" / "modules"
    actual_dependencies: dict[str, set[str]] = defaultdict(set)

    for source in modules_root.rglob("*.py"):
        rel = source.relative_to(modules_root)
        src_module = rel.parts[0]
        code = source.read_text(encoding="utf-8")
        for imp in get_all_imports(code, source, app_root):
            mod = imp.resolved_module
            if mod.startswith("app.modules."):
                parts = mod.split(".")
                if len(parts) >= 3 and parts[2] != src_module:
                    actual_dependencies[src_module].add(parts[2])
            elif mod == "app.modules" and imp.imported_name and imp.imported_name != src_module:
                actual_dependencies[src_module].add(imp.imported_name)

    detected_cycles = find_simple_cycles(actual_dependencies)
    formatted_cycles = [" -> ".join(c) for c in sorted(detected_cycles)]

    assert formatted_cycles == [], "Circular feature dependencies detected:\n" + "\n".join(
        formatted_cycles
    )


def test_domain_models_are_owned_by_feature_modules():
    """Verify that domain entities portal_users and system_settings are owned by feature modules, not platform."""
    from app.modules.administration.runtime_settings import SystemSetting
    from app.modules.buyers.models import User

    assert User.__tablename__ == "portal_users"
    assert User.__module__ == "app.modules.buyers.models"
    assert SystemSetting.__tablename__ == "system_settings"
    assert SystemSetting.__module__ == "app.modules.administration.runtime_settings"


def test_root_worker_is_clean_composition_root():
    app_root = Path(__file__).parents[1]
    worker_file = app_root / "app" / "worker.py"
    assert worker_file.exists(), "app/worker.py missing"

    code = worker_file.read_text(encoding="utf-8")
    violations = []
    for imp in get_all_imports(code, worker_file, app_root):
        mod = imp.resolved_module
        if mod.startswith("app.modules."):
            parts = mod.split(".")
            # Target must be either app.modules.<name>.public or app.modules.<name>.worker
            if len(parts) > 3 and parts[3] not in ("public", "worker"):
                violations.append(
                    f"app/worker.py:{imp.lineno} imports feature internal {mod!r} instead of worker/public entrypoint"
                )
            elif len(parts) == 3 and imp.imported_name not in ("public", "worker"):
                violations.append(
                    f"app/worker.py:{imp.lineno} imports feature internal {imp.imported_name!r} instead of worker/public entrypoint"
                )
    assert violations == [], "Root worker direct internal imports detected:\n" + "\n".join(
        violations
    )


def test_ast_import_analyzer_detects_forbidden_and_allowed_patterns():
    app_root = Path(__file__).parents[1]
    fake_orders_file = app_root / "app" / "modules" / "orders" / "router.py"

    forbidden_cases = [
        "import app.modules.catalog.models",
        "from app.modules.catalog.models import Product",
        "from app.modules.catalog import models",
        "from app.modules.catalog import Product",
        "from ..catalog import models",
        "from ..catalog.models import Product",
        "from .. import catalog",
    ]

    for stmt in forbidden_cases:
        imps = get_all_imports(stmt, fake_orders_file, app_root)
        has_violation = any(check_cross_module_violation(imp, "orders") is not None for imp in imps)
        assert has_violation, f"Expected violation for forbidden statement: {stmt}"

    allowed_cases = [
        "from app.modules.catalog.public import Product",
        "from app.modules.catalog import public as catalog_public",
        "from .models import Order",
        "from app.modules.orders.models import Order",
    ]

    for stmt in allowed_cases:
        imps = get_all_imports(stmt, fake_orders_file, app_root)
        violations = [
            check_cross_module_violation(imp, "orders")
            for imp in imps
            if check_cross_module_violation(imp, "orders")
        ]
        assert violations == [], (
            f"Expected no violation for allowed statement: {stmt}, got: {violations}"
        )


def test_cycle_detector_identifies_synthetic_cycles():
    synthetic_graph = {
        "a": {"b"},
        "b": {"c"},
        "c": {"a", "d"},
        "d": set(),
    }
    cycles = find_simple_cycles(synthetic_graph)
    assert ("a", "b", "c", "a") in cycles
    assert len(cycles) == 1


def test_root_main_is_clean_composition_root():
    """Composition root may wire only router entrypoints and public/worker facades."""
    app_root = Path(__file__).parents[1]
    main_file = app_root / "app" / "main.py"
    assert main_file.exists(), "app/main.py missing"

    code = main_file.read_text(encoding="utf-8")
    violations = []
    for imp in get_all_imports(code, main_file, app_root):
        mod = imp.resolved_module
        if mod.startswith("app.modules."):
            parts = mod.split(".")
            if len(parts) > 3:
                if not _is_allowed_entrypoint(parts[3]):
                    violations.append(
                        f"app/main.py:{imp.lineno} imports feature internal {mod!r} instead of router/public/worker entrypoint"
                    )
            elif len(parts) == 3:
                if imp.imported_name is not None and not _is_allowed_entrypoint(imp.imported_name):
                    violations.append(
                        f"app/main.py:{imp.lineno} imports feature internal {imp.imported_name!r} instead of router/public/worker entrypoint"
                    )
                elif imp.imported_name is None:
                    violations.append(
                        f"app/main.py:{imp.lineno} imports module {mod!r} without an entrypoint target"
                    )
        elif mod == "app.modules":
            violations.append(
                f"app/main.py:{imp.lineno} imports feature package {mod!r} without an entrypoint target"
            )
    assert violations == [], "Root main direct internal imports detected:\n" + "\n".join(violations)


def test_reporting_does_not_perform_business_writes():
    """Read models never mutate commerce; only owned goals and audited export commit."""
    app_root = Path(__file__).parents[1]
    reporting_root = app_root / "app" / "modules" / "reporting"
    session_like_names = {"db", "session", "conn", "connection", "tx", "transaction"}
    write_attrs = {"add", "commit", "flush", "merge", "delete", "rollback"}
    dml_keywords = ("INSERT", "UPDATE", "DELETE", "MERGE")
    violations = []

    for source in reporting_root.rglob("*.py"):
        tree = ast.parse(source.read_text(encoding="utf-8"), filename=str(source))
        # Group 2 introduces reporting-owned goals, not permission to mutate
        # Orders/Buyers. Keep exact command boundaries; all other writes fail.
        owned_commands = {
            "target_service.py": {
                "create_target": {"add", "flush"},
                "patch_target": {"flush"},
            },
            "sales_router.py": {
                "create_sales_target": {"commit"},
                "update_sales_target": {"commit"},
                "sales_export": {"commit"},
            },
        }.get(source.name, {})
        allowed_calls = set()
        for function in tree.body:
            if isinstance(function, (ast.FunctionDef, ast.AsyncFunctionDef)):
                allowed_methods = owned_commands.get(function.name, set())
                for call in ast.walk(function):
                    if not isinstance(call, ast.Call) or not isinstance(call.func, ast.Attribute):
                        continue
                    if call.func.attr not in allowed_methods:
                        continue
                    if call.func.attr == "add":
                        # The sole insert must be the locally constructed goal.
                        assert call.args and isinstance(call.args[0], ast.Name)
                        assert call.args[0].id == "target"
                        assert any(
                            isinstance(n, ast.Assign)
                            and any(isinstance(t, ast.Name) and t.id == "target" for t in n.targets)
                            and isinstance(n.value, ast.Call)
                            and isinstance(n.value.func, ast.Name)
                            and n.value.func.id == "SalesTarget"
                            for n in ast.walk(function)
                        )
                    allowed_calls.add(call)
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.ImportFrom)
                and node.module
                and node.module.split(".")[0] == "sqlalchemy"
            ):
                for alias in node.names:
                    if alias.name in {"insert", "update", "delete"}:
                        violations.append(
                            f"{source.name}:{node.lineno} imports write statement {alias.name!r} from sqlalchemy"
                        )
            if isinstance(node, ast.Call):
                func = node.func
                if isinstance(func, ast.Attribute):
                    if (
                        func.attr in write_attrs
                        and isinstance(func.value, ast.Name)
                        and func.value.id in session_like_names
                        and node not in allowed_calls
                    ):
                        violations.append(
                            f"{source.name}:{node.lineno} calls {func.attr}() on {func.value.id} (business write)"
                        )
                    if func.attr == "execute" and node.args:
                        first_arg = node.args[0]
                        if (
                            isinstance(first_arg, ast.Call)
                            and isinstance(first_arg.func, ast.Name)
                            and first_arg.func.id == "text"
                        ):
                            for arg in first_arg.args:
                                if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                                    if any(
                                        f" {kw} " in f" {arg.value.upper()} " for kw in dml_keywords
                                    ):
                                        violations.append(
                                            f"{source.name}:{node.lineno} executes write SQL literal in text(): {arg.value[:60]!r}"
                                        )
    assert violations == [], "Reporting performs business writes:\n" + "\n".join(violations)


def test_root_compat_aliases_are_removed_from_active_dependencies():
    """Removed root compatibility paths must not return to active app code."""
    app_root = Path(__file__).parents[1]
    aliases = ("app/config.py", "app/database.py", "app/dependencies.py")
    assert all(not (app_root / rel_path).exists() for rel_path in aliases)

    violations = []
    for source in (app_root / "app").rglob("*.py"):
        code = source.read_text(encoding="utf-8")
        for imp in get_all_imports(code, source, app_root):
            if imp.resolved_module in {"app.config", "app.database", "app.dependencies"}:
                violations.append(
                    f"{source.relative_to(app_root)}:{imp.lineno} -> {imp.raw_statement}"
                )
    assert violations == [], "Active app code imports root compatibility aliases:\n" + "\n".join(
        violations
    )


def test_public_facades_expose_only_documented_symbols():
    """Public facades may export exactly the reviewed contract (see EXPECTED_PUBLIC_EXPORTS)."""
    mismatches = []
    for module_name, expected in sorted(EXPECTED_PUBLIC_EXPORTS.items()):
        facade = importlib.import_module(f"app.modules.{module_name}.public")
        actual = set(facade.__all__)
        if actual != expected:
            missing = sorted(expected - actual)
            extra = sorted(actual - expected)
            mismatches.append(f"{module_name}/public.py: missing={missing} extra={extra}")
    assert mismatches == [], "Public facade contract drift:\n" + "\n".join(mismatches)


def test_no_catalog_inventory_dependency_cycle():
    """The required initializer is composed without a reverse feature import."""
    from app.modules.inventory import public
    from app.platform import inventory_hooks

    app_root = Path(__file__).parents[1]
    for source in (app_root / "app/modules/catalog").rglob("*.py"):
        imports = get_all_imports(source.read_text(), source, app_root)
        assert not any(
            imp.resolved_module.startswith("app.modules.inventory")
            or (imp.resolved_module == "app.modules" and imp.imported_name == "inventory")
            for imp in imports
        ), source
    source = app_root / "app/platform/inventory_hooks.py"
    assert not any(
        imp.resolved_module.startswith("app.modules")
        for imp in get_all_imports(source.read_text(), source, app_root)
    )
    assert inventory_hooks._initializer is public.initialize_inventory_product
    assert inventory_hooks._preparer is public.prepare_inventory_products
    assert inventory_hooks._unit_validator is public.validate_inventory_unit_change
    assert inventory_hooks._batch_unit_validator is public.inventory_unit_changes_blocked
    assert inventory_hooks._reviewed_preparer is public.prepare_reviewed_inventory_products
    assert inventory_hooks._opening_location_locker is public.lock_inventory_opening_location
