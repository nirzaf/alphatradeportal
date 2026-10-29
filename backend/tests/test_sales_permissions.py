"""Group 2 extends the finite contract without silently granting capabilities."""

import pytest
from app.platform.auth.permissions import (
    DEFAULT_PERMISSIONS,
    PERMISSIONS,
    REGISTRY_VERSION,
    evaluate_permissions,
    validate_permissions,
)
from app.platform.auth.route_policy import authorize_request_user
from fastapi import HTTPException
from starlette.requests import Request

NEW_CAPABILITIES = {
    "reports.export": {"reports.read"},
    "sales.targets.manage": {"reports.read"},
    "sales.attribution.manage": {"reports.read", "orders.read", "buyers.read"},
    "sales.adjustments.manage": {"reports.read", "orders.read"},
}


@pytest.mark.parametrize("key,required", NEW_CAPABILITIES.items())
def test_sales_capabilities_are_deliberate_admin_only_grants(key, required):
    assert REGISTRY_VERSION == 2
    definition = PERMISSIONS[key]
    assert definition.personas == {"admin"}
    assert definition.new_capability
    assert set(definition.prerequisites) == required
    assert all(key not in defaults for defaults in DEFAULT_PERMISSIONS.values())
    assert validate_permissions(required | {key}, "admin") == required | {key}
    with pytest.raises(ValueError):
        validate_permissions(required | {key}, "catalog_staff")
    with pytest.raises(ValueError):
        validate_permissions({key}, "admin")


@pytest.mark.parametrize("key,required", NEW_CAPABILITIES.items())
def test_revoking_sales_prerequisite_does_not_leave_a_live_capability(key, required):
    result = evaluate_permissions(
        persona="admin",
        role_persona="admin",
        grants=required | {key},
        overrides=[{"permission": "reports.read", "effect": "deny"}],
    )
    assert not result.valid
    assert not result.permissions


@pytest.mark.asyncio
async def test_support_reporting_command_is_denied_before_domain_or_policy_queries(monkeypatch):
    monkeypatch.setattr(
        "app.platform.auth.route_policy.request_policy",
        lambda request: {"kind": "staff", "permissions": [], "support_forbidden": True},
    )

    class UnusedDatabase:
        info = {}

        async def execute(self, *_args, **_kwargs):
            raise AssertionError("Support commands must fail before accessing business rows")

    request = Request({"type": "http", "method": "POST", "path": "/", "headers": []})
    with pytest.raises(HTTPException) as error:
        await authorize_request_user(
            None, {"support_session_id": "support-fixture"}, UnusedDatabase(), request
        )
    assert error.value.status_code == 403
    assert error.value.detail == "SUPPORT_REPORTING_ACTION_FORBIDDEN"
