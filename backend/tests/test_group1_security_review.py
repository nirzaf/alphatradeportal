"""Independent Group 1 contracts: actual routes and reviewed mutation fields.

These expectations come from G1-002/004/011/013, not from the inventory under
test. Request-level enforcement and PostgreSQL serialization live beside these
tests in integration/test_group1_security_review.py.
"""

import ast
import inspect
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace

import pytest
from app.main import app
from app.modules.catalog.access import product_change_permissions
from app.modules.catalog.products_router import (
    ProductCreate,
    ProductPatch,
    ProductReplace,
    ProductStatusUpdate,
)
from app.modules.catalog.schemas import ProductBulkImportRow
from app.platform.auth import policy
from app.platform.auth.permissions import DEFAULT_PERMISSIONS, PERMISSIONS
from app.platform.auth.route_policy import ROUTE_INVENTORY, request_policy
from fastapi import HTTPException
from fastapi.routing import APIRoute, iter_route_contexts
from sqlalchemy.exc import SQLAlchemyError
from starlette.requests import Request


def test_inventory_covers_actual_registered_methods_including_hidden_routes():
    actual = {}
    for route in iter_route_contexts(app.routes):
        if not isinstance(route.route, APIRoute):
            # Only FastAPI's own documentation endpoints are excluded.
            assert route.path in {"/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"}
            continue
        for method in route.methods:
            key = f"{method} {route.path}"
            assert key not in actual, f"Ambiguous authorization route: {key}"
            actual[key] = f"{route.endpoint.__module__}.{route.endpoint.__name__}"
    assert actual.keys() == ROUTE_INVENTORY.keys(), {
        "unclassified": sorted(actual.keys() - ROUTE_INVENTORY.keys()),
        "stale": sorted(ROUTE_INVENTORY.keys() - actual.keys()),
    }
    assert all(ROUTE_INVENTORY[key]["endpoint"] == endpoint for key, endpoint in actual.items())
    assert "GET /api/v1/notifications/stream" in actual


def test_inventory_rejects_unknown_permissions_and_unreviewed_policy_kinds():
    reviewed_kinds = {
        "public",
        "self",
        "buyer",
        "signed_or_owned_invoice",
        "fixed_super_admin",
        "staff",
        "staff_security",
        "product_fields",
        "catalog",
        "aggregate",
        "notifications",
        "business_content",
    }
    for key, entry in ROUTE_INVENTORY.items():
        assert entry["kind"] in reviewed_kinds, key
        assert set(entry["permissions"]) <= PERMISSIONS.keys(), key
        assert len(entry["permissions"]) == len(set(entry["permissions"])), key
        if entry["kind"] == "staff":
            assert entry["permissions"], f"Unrestricted staff operation: {key}"


def test_selling_unit_correction_requires_catalog_price_write():
    entry = ROUTE_INVENTORY["POST /api/v1/admin/products/{product_id}/selling-unit-correction"]
    assert entry["kind"] == "product_fields"
    assert entry["permissions"] == ["catalog.prices.write"]


@pytest.mark.parametrize(
    "method,path",
    [("GET", "/api/v1/unreviewed"), ("DELETE", "/api/v1/admin/products/{product_id}")],
)
def test_unclassified_routes_and_methods_fail_closed(method, path):
    request = Request(
        {"type": "http", "method": method, "path": path, "route": SimpleNamespace(path=path)}
    )
    with pytest.raises(HTTPException) as error:
        request_policy(request)
    assert (error.value.status_code, error.value.detail) == (503, "ACCESS_ROUTE_UNCLASSIFIED")


def test_registry_prerequisites_are_acyclic_and_new_security_grants_are_opt_in():
    def visit(key, ancestors):
        assert key in PERMISSIONS
        assert key not in ancestors, f"Cyclic prerequisite at {key}"
        for prerequisite in PERMISSIONS[key].prerequisites:
            visit(prerequisite, ancestors | {key})

    for key in PERMISSIONS:
        visit(key, set())
    new_security = {"staff.sessions.read", "staff.sessions.revoke", "staff.audit.read"}
    assert all(PERMISSIONS[key].new_capability for key in new_security)
    assert all(not new_security.intersection(grants) for grants in DEFAULT_PERMISSIONS.values())


# A closed field review. Adding any input field requires an explicit security
# decision here, rather than inheriting the implementation's catch-all branch.
METADATA = {
    "sku",
    "name",
    "description",
    "category",
    "additional_category_ids",
    "pack",
    "badge",
    "minimum_order",
    "order_increment",
    "max_quantity",
    "featured_rank",
    "active",
    "localized",
}
PRICING = {
    "price",
    "old_price",
    "offer_price",
    "offer_starts_at",
    "offer_ends_at",
    "price_unit",
    "pieces_per_unit",
    "custom_unit_label",
}
STOCK = {"stock", "show_stock_to_buyers"}
LOW_STOCK_ALERT = {"low_stock_threshold"}
MEDIA = {"image_url", "image_urls", "staged_upload_ids"}
CONTROL = {"expected_updated_at", "reason"}


@pytest.mark.parametrize(
    "schema",
    [ProductCreate, ProductPatch, ProductReplace, ProductStatusUpdate, ProductBulkImportRow],
)
def test_every_product_input_field_has_an_explicit_reviewed_permission_domain(schema):
    assert (
        set(schema.model_fields) <= METADATA | PRICING | STOCK | LOW_STOCK_ALERT | MEDIA | CONTROL
    )


@pytest.mark.parametrize(
    "field,permission",
    [
        *[(field, "catalog.write") for field in sorted(METADATA - {"additional_category_ids"})],
        *[(field, "catalog.prices.write") for field in sorted(PRICING)],
        *[(field, "inventory.adjust") for field in sorted(STOCK)],
        *[(field, "inventory.alerts.manage") for field in sorted(LOW_STOCK_ALERT)],
        *[(field, "media.write") for field in sorted(MEDIA)],
    ],
)
def test_independent_field_matrix_requires_the_respective_grant(field, permission):
    previous = SimpleNamespace(**{field: [] if field == "image_urls" else None})
    value = ["synthetic"] if field in {"image_urls", "staged_upload_ids"} else "changed"
    assert product_change_permissions({field: value}, previous) == {permission}


def test_unchanged_pricing_and_category_order_do_not_require_write_grants():
    previous = SimpleNamespace(
        price=Decimal("100.00"),
        additional_category_links=[SimpleNamespace(category_id=2), SimpleNamespace(category_id=3)],
    )
    assert not product_change_permissions(
        {"price": Decimal("100"), "additional_category_ids": [3, 2]}, previous
    )
    assert product_change_permissions({"additional_category_ids": []}, previous) == {
        "catalog.write"
    }


def test_threshold_changes_require_only_the_dedicated_alert_permission():
    previous = SimpleNamespace(low_stock_threshold=5)
    assert product_change_permissions({"low_stock_threshold": 5}, previous) == set()
    assert product_change_permissions({"low_stock_threshold": 0}, previous) == {
        "inventory.alerts.manage"
    }
    assert product_change_permissions({"low_stock_threshold": None}, previous) == {
        "inventory.alerts.manage"
    }


def test_preflight_defaults_require_writer_and_authorization_rollback_acknowledgments():
    from app.modules.administration.access_preflight import check_access_preflight

    parameters = inspect.signature(check_access_preflight).parameters
    assert parameters["writers_confirmed"].default is False
    assert "rollback_enforcement_confirmed" in parameters
    assert parameters["rollback_enforcement_confirmed"].default is False


def test_policy_migration_does_not_advertise_role_only_application_rollback_as_safe():
    migration = Path(__file__).parents[1] / "app/migrations/versions/059_staff_access_policy.py"
    tree = ast.parse(migration.read_text())
    safety = next(
        ast.literal_eval(node.value)
        for node in tree.body
        if isinstance(node, ast.Assign)
        and any(
            isinstance(target, ast.Name) and target.id == "migration_safety"
            for target in node.targets
        )
    )
    assert safety["previous_release_compatible"] is False
    assert safety["requires_recovery_point"] is True
    assert safety["classification"] == "high_risk"
    assert (
        "authorization_and_session_cutoff_incompatible_with_role_only_rollback"
        in safety["destructive_operations"]
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("refresh", [False, True])
async def test_policy_store_failure_is_safe_unavailable_without_retaining_stale_grants(
    monkeypatch, refresh
):
    user = SimpleNamespace(id=941)
    key = ("access_policy", user.id)
    db = SimpleNamespace(info={key: {"stale": "previously allowed"}} if refresh else {})
    calls = []

    async def unavailable_loader(current_user, current_db):
        calls.append((current_user, current_db))
        raise SQLAlchemyError("SYNTHETIC-PRIVATE-DATABASE-ERROR")

    monkeypatch.setattr(policy, "_loader", unavailable_loader)
    with pytest.raises(HTTPException) as error:
        await policy.current_policy(user, db, refresh=refresh)
    assert (error.value.status_code, error.value.detail) == (503, "ACCESS_POLICY_UNAVAILABLE")
    assert key not in db.info and len(calls) == 1
    # A failed load cannot become a cached empty/full policy on the next call.
    with pytest.raises(HTTPException) as repeated:
        await policy.require_permissions(user, db, "reports.read")
    assert repeated.value.status_code == 503 and len(calls) == 2


@pytest.mark.parametrize("layout", ["source/backend", "packaged/code"])
def test_migration_harness_finds_config_beside_app_even_when_tests_are_packaged_elsewhere(
    tmp_path, monkeypatch, layout
):
    import app as app_package

    from .integration.test_group1_security_review import isolated_backend_directory

    root = tmp_path / layout
    (root / "app").mkdir(parents=True)
    (root / "backend/tests/integration").mkdir(parents=True)
    (root / "alembic.ini").write_text("[alembic]\nscript_location = app/migrations\n")
    monkeypatch.setattr(app_package, "__file__", str(root / "app/__init__.py"))
    assert isolated_backend_directory() == root


def test_migration_cli_failure_reports_both_streams_with_bounded_output():
    from .integration.test_group1_security_review import isolated_cli_diagnostics

    message = isolated_cli_diagnostics(
        255, "x" * 4000 + "FAILED: No config file", "y" * 4000 + "stderr tail"
    )
    assert "255" in message and "FAILED: No config file" in message and "stderr tail" in message
    assert len(message) < 6100


@pytest.mark.parametrize(
    "status,payload,expected_status,expected_detail",
    [
        (404, {"error": "STAFF_NOT_FOUND"}, 404, "STAFF_NOT_FOUND"),
        (428, {"error": "SECURITY_PRECONDITION_REQUIRED"}, 428, "SECURITY_PRECONDITION_REQUIRED"),
        (409, {"error": "EMAIL_ALREADY_EXISTS"}, 409, "EMAIL_ALREADY_EXISTS"),
        (
            403,
            {"error": "SYNTHETIC_PRIVATE_PROVIDER_DETAIL"},
            503,
            "AUTH_SECURITY_OUTCOME_UNCONFIRMED",
        ),
        (
            403,
            {"error": {"private": "SYNTHETIC_PRIVATE_PROVIDER_DETAIL"}},
            503,
            "AUTH_SECURITY_OUTCOME_UNCONFIRMED",
        ),
        (
            403,
            {"error": ["SYNTHETIC_PRIVATE_PROVIDER_DETAIL"]},
            503,
            "AUTH_SECURITY_OUTCOME_UNCONFIRMED",
        ),
    ],
)
def test_auth_bridge_preserves_known_denials_and_fails_closed_on_unknown_error_shapes(
    status, payload, expected_status, expected_detail
):
    from app.modules.administration.user_security_service import auth_action_error

    with pytest.raises(HTTPException) as error:
        auth_action_error(status, payload, "AUTH_SECURITY_OUTCOME_UNCONFIRMED")
    assert (error.value.status_code, error.value.detail) == (expected_status, expected_detail)
    assert "SYNTHETIC_PRIVATE_PROVIDER_DETAIL" not in str(error.value.detail)
