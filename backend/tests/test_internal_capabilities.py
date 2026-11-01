"""T001: internal capabilities are deliberate grants, never implicit defaults."""

import json
import re
from pathlib import Path

import pytest
from app.platform.auth.permissions import (
    DEFAULT_PERMISSIONS,
    PERMISSIONS,
    REGISTRY_VERSION,
    evaluate_permissions,
    validate_permissions,
)
from app.platform.auth.route_policy import request_policy
from fastapi import HTTPException
from starlette.requests import Request

INTERNAL = {
    "inventory.locations.manage": ({"admin", "catalog_staff"}, {"inventory.read"}),
    "inventory.count": ({"admin", "catalog_staff"}, {"inventory.read"}),
    "inventory.approve": ({"admin"}, {"inventory.read"}),
    "inventory.alerts.manage": ({"admin"}, {"catalog.read"}),
    "customer.categories.manage": ({"admin"}, {"buyers.read"}),
    "pricing.rules.manage": ({"admin"}, {"catalog.prices.write", "buyers.read"}),
    "tasks.read": ({"admin", "catalog_staff"}, set()),
    "tasks.update": ({"admin", "catalog_staff"}, {"tasks.read"}),
    "tasks.manage": ({"admin"}, {"tasks.read", "tasks.update"}),
}


def required_closure(key):
    result = {key}
    while True:
        expanded = result | {p for code in result for p in PERMISSIONS[code].prerequisites}
        if expanded == result:
            return result
        result = expanded


def test_internal_capabilities_do_not_change_default_grants():
    catalog = {
        "inventory.read",
        "catalog.read",
        "catalog.write",
        "catalog.prices.write",
        "inventory.adjust",
        "categories.write",
        "media.read",
        "media.write",
        "banners.write",
        "feedback.submit",
    }
    assert DEFAULT_PERMISSIONS == {
        "catalog_staff": catalog,
        "admin": catalog
        | {
            "buyers.read",
            "buyers.manage",
            "orders.read",
            "orders.manage",
            "reports.read",
            "business.settings.manage",
            "staff.read",
            "staff.manage",
        },
    }
    assert REGISTRY_VERSION == 4
    assert all(not set(INTERNAL) & grants for grants in DEFAULT_PERMISSIONS.values())


@pytest.mark.parametrize("key", INTERNAL)
def test_internal_capability_contract_and_prerequisite_revocation(key):
    personas, required = INTERNAL[key]
    definition = PERMISSIONS[key]
    assert definition.new_capability
    assert definition.personas == personas
    assert set(definition.prerequisites) == required
    grants = required_closure(key)
    assert validate_permissions(grants, "admin") == grants
    for prerequisite in required:
        result = evaluate_permissions(
            persona="admin",
            role_persona="admin",
            grants=grants,
            overrides=[{"permission": prerequisite, "effect": "deny"}],
        )
        assert not result.valid
        assert not result.permissions


def test_low_stock_migration_freezes_the_exact_runtime_permission_registry():
    migration = Path(__file__).parents[1] / "app/migrations/versions/069_staff_low_stock_alerts.py"
    source = migration.read_text()
    match = re.search(r"registry constant jsonb := '([^']+)'::jsonb", source)
    assert match is not None
    frozen = json.loads(match.group(1))
    runtime = {
        key: {"personas": sorted(permission.personas), "requires": list(permission.prerequisites)}
        for key, permission in PERMISSIONS.items()
    }
    assert frozen == runtime
    assert "inventory.alerts.manage" not in set().union(*DEFAULT_PERMISSIONS.values())


@pytest.mark.parametrize(
    "key", [k for k, (personas, _) in INTERNAL.items() if personas == {"admin"}]
)
def test_catalog_staff_cannot_receive_admin_only_internal_grants(key):
    with pytest.raises(ValueError, match="INVALID_PERMISSION_SET"):
        validate_permissions(required_closure(key), "catalog_staff")
    result = evaluate_permissions(
        persona="catalog_staff",
        role_persona="catalog_staff",
        grants=DEFAULT_PERMISSIONS["catalog_staff"],
        overrides=[{"permission": key, "effect": "allow"}],
    )
    assert not result.valid
    assert not result.permissions


def test_unclassified_internal_route_fails_closed():
    request = Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/v1/admin/internal-unclassified",
            "headers": [],
        }
    )
    with pytest.raises(HTTPException) as error:
        request_policy(request)
    assert error.value.status_code == 503
    assert error.value.detail == "ACCESS_ROUTE_UNCLASSIFIED"
