"""Architectural boundary enforcement and module dependency tests."""
from __future__ import annotations

import ast
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
import pytest

from app.main import app
from app.platform.database.database import Base


ALLOWED_MODULE_DEPENDENCIES: dict[str, set[str]] = {
    "administration": {"buyers", "catalog", "inventory", "media", "notifications", "orders"},
    "buyers": {"administration", "catalog", "notifications"},
    "catalog": {"administration", "buyers", "media"},
    "inventory": {"catalog"},
    "media": {"administration", "buyers", "catalog"},
    "notifications": {"buyers"},
    "orders": {"administration", "buyers", "inventory", "notifications"},
}

KNOWN_EXISTING_CYCLES: set[tuple[str, ...]] = {
    ("administration", "buyers", "administration"),
    ("administration", "buyers", "catalog", "administration"),
    ("administration", "buyers", "catalog", "media", "administration"),
    ("administration", "catalog", "administration"),
    ("administration", "catalog", "buyers", "administration"),
    ("administration", "catalog", "media", "administration"),
    ("administration", "catalog", "media", "buyers", "administration"),
    ("administration", "inventory", "catalog", "administration"),
    ("administration", "inventory", "catalog", "buyers", "administration"),
    ("administration", "inventory", "catalog", "media", "administration"),
    ("administration", "inventory", "catalog", "media", "buyers", "administration"),
    ("administration", "media", "administration"),
    ("administration", "media", "buyers", "administration"),
    ("administration", "media", "buyers", "catalog", "administration"),
    ("administration", "media", "catalog", "administration"),
    ("administration", "media", "catalog", "buyers", "administration"),
    ("administration", "notifications", "buyers", "administration"),
    ("administration", "notifications", "buyers", "catalog", "administration"),
    ("administration", "notifications", "buyers", "catalog", "media", "administration"),
    ("administration", "orders", "administration"),
    ("administration", "orders", "buyers", "administration"),
    ("administration", "orders", "buyers", "catalog", "administration"),
    ("administration", "orders", "buyers", "catalog", "media", "administration"),
    ("administration", "orders", "inventory", "catalog", "administration"),
    ("administration", "orders", "inventory", "catalog", "buyers", "administration"),
    ("administration", "orders", "inventory", "catalog", "media", "administration"),
    ("administration", "orders", "inventory", "catalog", "media", "buyers", "administration"),
    ("administration", "orders", "notifications", "buyers", "administration"),
    ("administration", "orders", "notifications", "buyers", "catalog", "administration"),
    ("administration", "orders", "notifications", "buyers", "catalog", "media", "administration"),
    ("buyers", "catalog", "buyers"),
    ("buyers", "catalog", "media", "buyers"),
    ("buyers", "notifications", "buyers"),
    ("catalog", "media", "catalog"),
}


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
                        raw_statement="import " + alias.name + (f" as {alias.asname}" if alias.asname else ""),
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
                        raw_statement="from " + dots + mod_part + " import " + alias.name + (f" as {alias.asname}" if alias.asname else ""),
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
                return f"Direct import of feature module {dst_module!r} without using .public facade"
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
        "portal_users", "products", "product_categories", "product_images",
        "staged_product_uploads", "product_image_enhancements", "product_image_jobs",
        "stock_adjustments", "media_assets", "media_asset_jobs", "orders",
        "order_items", "order_status_history", "idempotency_keys", "notifications",
        "email_outbox", "audit_events", "auth_audit_logs", "retention_snapshots",
        "system_settings",
    }
    assert expected <= set(Base.metadata.tables)


def test_expected_module_routers_are_registered():
    paths = set()
    for route in app.routes:
        if hasattr(route, "path"):
            paths.add(route.path)
        elif hasattr(route, "routes"):
            for sub_route in getattr(route, "routes", []):
                if hasattr(sub_route, "path"):
                    paths.add(sub_route.path)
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
    app_root = Path(__file__).parents[1]
    platform_root = app_root / "app" / "platform"
    violations = []
    for source in platform_root.rglob("*.py"):
        code = source.read_text(encoding="utf-8")
        for imp in get_all_imports(code, source, app_root):
            if imp.resolved_module.startswith("app.modules") or (imp.resolved_module == "app.modules"):
                rel_path = source.relative_to(app_root)
                violations.append(
                    f"{rel_path}:{imp.lineno} -> {imp.raw_statement} (resolved: {imp.resolved_module})"
                )
    assert violations == [], f"Platform imports modules:\n" + "\n".join(violations)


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


def test_feature_dependencies_match_allowlist():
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

    unexpected_edges = []
    for src, targets in actual_dependencies.items():
        allowed = ALLOWED_MODULE_DEPENDENCIES.get(src, set())
        disallowed = targets - allowed
        if disallowed:
            unexpected_edges.append(f"{src} -> {disallowed} (allowed: {allowed})")

    assert unexpected_edges == [], "Unexpected feature dependency edges detected:\n" + "\n".join(unexpected_edges)


def test_no_new_circular_feature_dependencies():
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
    new_cycles = detected_cycles - KNOWN_EXISTING_CYCLES
    formatted_new_cycles = [" -> ".join(c) for c in sorted(new_cycles)]

    assert formatted_new_cycles == [], (
        "New circular feature dependencies detected:\n"
        + "\n".join(formatted_new_cycles)
        + f"\nTotal detected cycles: {len(detected_cycles)} (known baselined: {len(KNOWN_EXISTING_CYCLES)})"
    )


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
    assert violations == [], "Root worker direct internal imports detected:\n" + "\n".join(violations)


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
        violations = [check_cross_module_violation(imp, "orders") for imp in imps if check_cross_module_violation(imp, "orders")]
        assert violations == [], f"Expected no violation for allowed statement: {stmt}, got: {violations}"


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
