"""Finite policy decisions and route completeness, without authorization bypasses."""

import ast
from pathlib import Path

import pytest
from app.main import app
from app.platform.auth.normal_session import validate_normal_session
from app.platform.auth.permissions import (
    DEFAULT_PERMISSIONS,
    PERMISSIONS,
    PERSONA_CEILINGS,
    evaluate_permissions,
    validate_permissions,
)
from app.platform.auth.route_policy import ROUTE_INVENTORY, request_policy
from fastapi import HTTPException
from fastapi.routing import APIRoute, iter_route_contexts
from starlette.requests import Request

from .conftest import FakeResult, FakeSession


def test_every_runtime_route_method_has_an_exact_policy_and_endpoint():
    actual = {
        f"{method} {route.path}": route.endpoint.__module__ + "." + route.endpoint.__name__
        for route in iter_route_contexts(app.routes)
        if isinstance(route.route, APIRoute)
        for method in route.methods or []
    }
    assert set(actual) == set(ROUTE_INVENTORY)
    for key, endpoint in actual.items():
        entry = ROUTE_INVENTORY[key]
        assert entry["endpoint"] == endpoint
        assert set(entry["permissions"]) <= set(PERMISSIONS)
        assert entry["kind"] in {
            "public",
            "self",
            "buyer",
            "signed_or_owned_invoice",
            "fixed_super_admin",
            "staff_security",
            "staff",
            "business_content",
            "catalog",
            "aggregate",
            "notifications",
            "product_fields",
        }


def test_unclassified_request_cannot_be_implicitly_allowed():
    request = Request(
        {"type": "http", "method": "GET", "path": "/api/v1/new-sensitive", "headers": []}
    )
    with pytest.raises(HTTPException) as error:
        request_policy(request)
    assert error.value.status_code == 503


def test_default_grants_are_explicit_and_no_new_security_grant_is_implicit():
    for persona, grants in DEFAULT_PERMISSIONS.items():
        assert validate_permissions(grants, persona) == grants
        assert not any(PERMISSIONS[key].new_capability for key in grants)
    assert DEFAULT_PERMISSIONS["catalog_staff"] < DEFAULT_PERMISSIONS["admin"]
    assert not any(
        "super_admin" in key or "recovery" in key or "support" in key for key in PERMISSIONS
    )


def test_prerequisites_are_registered_persona_valid_and_acyclic():
    def visit(key, ancestors):
        assert key not in ancestors
        for dependency in PERMISSIONS[key].prerequisites:
            assert dependency in PERMISSIONS
            assert PERMISSIONS[key].personas <= PERMISSIONS[dependency].personas
            visit(dependency, ancestors | {key})

    for key in PERMISSIONS:
        visit(key, set())


@pytest.mark.parametrize(
    "grant,override,expected",
    [
        (["reports.read"], [], {"reports.read"}),
        (["reports.read"], [{"permission": "reports.read", "effect": "deny"}], set()),
        ([], [{"permission": "reports.read", "effect": "allow"}], {"reports.read"}),
        ([], [], set()),
    ],
)
def test_evaluator_grants_and_deny_precedence(grant, override, expected):
    result = evaluate_permissions(
        persona="admin", role_persona="admin", grants=grant, overrides=override
    )
    assert result.valid and result.permissions == expected


@pytest.mark.parametrize(
    "change",
    [
        {"grants": ["unknown.permission"]},
        {"role_persona": None},
        {"role_persona": "catalog_staff"},
        {"archived": True},
        {"grants": ["staff.sessions.revoke"]},
        {"overrides": [{"permission": "reports.read", "effect": "invalid"}]},
        {
            "overrides": [
                {"permission": "reports.read", "effect": "deny"},
                {"permission": "reports.read", "effect": "allow"},
            ]
        },
    ],
)
def test_invalid_policy_never_falls_back_to_full_admin(change):
    values = {"persona": "admin", "role_persona": "admin", "grants": ["reports.read"]}
    result = evaluate_permissions(**(values | change))
    assert not result.valid and not result.permissions


def test_catalog_staff_ceiling_rejects_customer_and_security_grants():
    for key in {
        "buyers.read",
        "orders.read",
        "reports.read",
        "staff.manage",
        "staff.sessions.read",
    }:
        assert key not in PERSONA_CEILINGS["catalog_staff"]
        assert not evaluate_permissions(
            persona="catalog_staff", role_persona="catalog_staff", grants=[key]
        ).valid


@pytest.mark.asyncio
async def test_normal_session_binds_subject_expiry_and_cutoff_even_without_profile():
    session = FakeSession([FakeResult("live-session")])
    await validate_normal_session({"sub": "profile-less", "session_id": "live-session"}, session)
    query = str(session.statements[0])
    assert "s.user_id=:subject" in query and "s.expires_at>NOW()" in query
    assert "s.created_at>p.sessions_valid_after" in query and "LEFT JOIN portal_users" in query


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "identity,detail",
    [
        ({"sub": "buyer"}, "SESSION_REQUIRED"),
        ({"sub": "admin", "role": "admin"}, "STAFF_SESSION_REQUIRED"),
        ({"sub": "buyer", "session_id": "revoked"}, "SESSION_REVOKED"),
        ({"sub": "admin", "role": "admin", "session_id": "revoked"}, "STAFF_SESSION_REVOKED"),
    ],
)
async def test_missing_or_revoked_normal_sessions_fail_closed(identity, detail):
    with pytest.raises(HTTPException) as error:
        await validate_normal_session(identity, FakeSession([FakeResult(None)]))
    assert error.value.detail == detail


def test_migration_frozen_seed_matches_registry_defaults():
    path = Path(__file__).parents[1] / "app/migrations/versions/059_staff_access_policy.py"
    tree = ast.parse(path.read_text())
    seed = next(
        ast.literal_eval(node.value)
        for node in tree.body
        if isinstance(node, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == "DEFAULT_GRANTS" for t in node.targets)
    )
    assert {k: frozenset(v) for k, v in seed.items()} == DEFAULT_PERMISSIONS


def test_product_change_decisions_cover_unchanged_fields_put_defaults_and_mixed_changes():
    from decimal import Decimal
    from types import SimpleNamespace

    from app.modules.catalog.access import product_change_permissions

    product = SimpleNamespace(
        name="Tea",
        price=Decimal("20"),
        old_price=Decimal("25"),
        stock=5,
        price_unit="each",
        image_urls=["https://cdn.example.test/a.png"],
        image_url="https://cdn.example.test/a.png",
    )
    assert (
        product_change_permissions({"name": "Tea", "price": Decimal("20.00"), "stock": 5}, product)
        == set()
    )
    assert product_change_permissions({"name": "Tea II", "price": Decimal("20.00")}, product) == {
        "catalog.write"
    }
    assert product_change_permissions({"price": Decimal("21")}, product) == {"catalog.prices.write"}
    assert product_change_permissions({"old_price": None}, product) == {"catalog.prices.write"}
    assert product_change_permissions({"name": "Tea II", "stock": 0}, product) == {
        "catalog.write",
        "inventory.adjust",
    }
    assert product_change_permissions({"image_urls": []}, product) == {"media.write"}
    assert product_change_permissions(
        {"name": "New", "price": Decimal("5"), "stock": 0, "image_urls": [], "image_url": None},
        None,
    ) == {"catalog.write", "catalog.prices.write", "inventory.adjust"}


@pytest.mark.asyncio
async def test_session_store_failure_is_unavailable_not_invalid_identity(monkeypatch):
    from app.platform.auth import jwt_verifier
    from sqlalchemy.exc import SQLAlchemyError

    class SessionUnavailable:
        async def __aenter__(self):
            raise SQLAlchemyError("synthetic store unavailable")

        async def __aexit__(self, *args):
            return False

    async def get_key(_kid):
        return {}

    monkeypatch.setattr(
        jwt_verifier.jwt, "get_unverified_header", lambda token: {"alg": "EdDSA", "kid": "test"}
    )
    monkeypatch.setattr(jwt_verifier.jwks_cache, "get", get_key)
    monkeypatch.setattr(
        jwt_verifier.jwt.PyJWK, "from_dict", lambda data: type("Key", (), {"key": "public"})()
    )
    monkeypatch.setattr(
        jwt_verifier.jwt,
        "decode",
        lambda *args, **kwargs: {"sub": "synthetic", "session_id": "session"},
    )
    monkeypatch.setattr(jwt_verifier, "async_session", SessionUnavailable)
    with pytest.raises(HTTPException) as error:
        await jwt_verifier.verify_access_token("synthetic")
    assert error.value.status_code == 503
    assert error.value.detail == "AUTH_SESSION_UNAVAILABLE"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "status,payload,expected",
    [
        (
            200,
            {
                "securityCommitted": True,
                "notificationSent": True,
                "cutoff": "2026-10-29T08:00:00.123456Z",
                "revoked_count": 2,
            },
            "success",
        ),
        (
            503,
            {
                "securityCommitted": True,
                "notificationSent": False,
                "cutoff": "2026-10-29T08:00:00.123456Z",
                "revoked_count": 2,
            },
            "partial",
        ),
        (
            503,
            {"error": "Internal provider details must not escape"},
            "AUTH_SECURITY_OUTCOME_UNCONFIRMED",
        ),
        (403, {"error": "ADMIN_STEP_UP_REQUIRED"}, "ADMIN_STEP_UP_REQUIRED"),
        (
            200,
            {
                "securityCommitted": True,
                "notificationSent": True,
                "cutoff": "bad",
                "revoked_count": 2,
            },
            "AUTH_SECURITY_OUTCOME_UNCONFIRMED",
        ),
    ],
)
async def test_credential_bridge_projects_committed_partial_and_unknown_outcomes(
    monkeypatch, status, payload, expected
):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    import httpx
    from app.modules.administration import user_security_service as service

    proof = AsyncMock()
    monkeypatch.setattr(service, "authorize_security_actor", proof)
    db = FakeSession([])
    db.commit = AsyncMock()
    actor = SimpleNamespace(id=1)
    target = SimpleNamespace(id=2, auth_user_id="target")
    captured = []

    class Client:
        async def post(self, url, **kwargs):
            db.commit.assert_awaited_once()
            captured.append(kwargs["json"])
            return httpx.Response(status, json=payload)

    async def get_client(*args, **kwargs):
        return Client()

    monkeypatch.setattr(service, "get_http_client", get_client)
    args = dict(
        identity={"session_id": "actor-session"},
        actor=actor,
        target=target,
        scope="staff",
        action="password-reset",
        reason="Admin requested password recovery",
    )
    if expected in {"success", "partial"}:
        result = await service.credential_security_bridge(db, **args)
        assert result["security_committed"] is True
        assert result["notification_sent"] is (expected == "success")
        assert result["ok"] is (expected == "success")
        assert result["revoked_count"] == 2
        assert result["cutoff"].endswith("123456+00:00")
    else:
        with pytest.raises(HTTPException) as error:
            await service.credential_security_bridge(db, **args)
        assert error.value.detail == expected
    proof.assert_awaited_once()
    assert captured == [
        {
            "actorId": 1,
            "actorSessionId": "actor-session",
            "scope": "staff",
            "reason": "Admin requested password recovery",
        }
    ]
    assert not db.added, "Auth owner persists audit atomically; do not fabricate a local duplicate"


@pytest.mark.parametrize("value", [None, 123, True, [], {}])
@pytest.mark.parametrize("field", ["reason", "confirmation"])
def test_legacy_security_commands_reject_nontext_fields_as_validation_errors(field, value):
    from app.modules.administration.schemas import ReasonRequest
    from pydantic import ValidationError

    body = {"reason": "Review account access carefully", "confirmation": "USER 2", field: value}
    with pytest.raises(ValidationError):
        ReasonRequest.model_validate(body)


def test_actual_059_schema_blocks_pre_rbac_automatic_rollback(tmp_path):
    """Rehearse the existing gate with actual migration sources, no DB downgrade.

    Blocking every old release at the new schema is stronger than depending on
    which accounts currently happen to have restrictive custom policies.
    """
    import shutil

    from scripts import check_migration_safety as policy

    root = Path(__file__).resolve().parents[2]
    current, previous = tmp_path / "candidate", tmp_path / "previous"
    for target in (current, previous):
        shutil.copytree(
            root / policy.MIGRATION_DIRECTORY,
            target / policy.MIGRATION_DIRECTORY,
            ignore=shutil.ignore_patterns("__pycache__"),
        )
        (target / policy.BASELINE_PATH).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(root / policy.BASELINE_PATH, target / policy.BASELINE_PATH)
    (previous / policy.MIGRATION_DIRECTORY / "059_staff_access_policy.py").unlink()
    result = policy.check_database_revision(current, "059_staff_access_policy", previous)
    assert result["status"] == "blocked" and result["decision"] is None
    assert any(error["code"] == "rollback_incompatible_migration" for error in result["errors"])
    release = policy.check_automatic_release(current, previous)
    assert not release.ok
    assert "high_risk_automatic_release" in {error.code for error in release.issues}
