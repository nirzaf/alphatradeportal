from datetime import UTC, datetime
from importlib import import_module
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.modules.app_updates.router import (
    UpdateRequestAccepted,
    UpdateRequestBody,
    _state,
    get_update_state,
    portal_for_role,
    release_target,
    request_update,
)
from app.platform.settings.config import settings
from fastapi import HTTPException, Response
from pydantic import ValidationError

from .conftest import FakeResult

app_updates_router = import_module("app.modules.app_updates.router")


@pytest.mark.parametrize(
    ("role", "portal"),
    [
        ("buyer", "buyer"),
        ("admin", "admin"),
        ("catalog_staff", "admin"),
        ("super_admin", "super_admin"),
    ],
)
def test_update_portal_comes_from_the_authenticated_role(role, portal):
    assert portal_for_role(role) == portal


def test_update_portal_rejects_unmapped_roles():
    with pytest.raises(HTTPException) as error:
        portal_for_role("unknown")
    assert error.value.status_code == 403


def test_release_target_uses_public_portal_and_current_deployment_identity():
    target = release_target("admin")
    assert target.model_dump(by_alias=True) == {
        "portal": "admin",
        "buildId": f"admin:{settings.release_sha}:{settings.deployment_generation}",
        "releaseSha": settings.release_sha,
        "deploymentGeneration": settings.deployment_generation,
        "protocolVersion": 1,
    }


def test_update_state_exposes_only_the_current_generation_request():
    target = release_target("buyer")
    now = datetime.now(UTC)
    current = _state(
        SimpleNamespace(deployment_generation=target.deployment_generation, requested_at=now),
        target,
    )
    stale = _state(
        SimpleNamespace(deployment_generation="previous-release", requested_at=now), target
    )
    assert current.request is not None
    assert current.request.requested_at == now
    assert stale.request is None


@pytest.mark.asyncio
async def test_update_state_rejects_support_session_before_database_read():
    db = SimpleNamespace(get=AsyncMock())
    with pytest.raises(HTTPException) as error:
        await get_update_state(
            Response(),
            db,
            SimpleNamespace(id=7, role="buyer"),
            {"support_session_id": "support-session"},
        )
    assert error.value.status_code == 403
    db.get.assert_not_awaited()


@pytest.mark.asyncio
async def test_update_request_records_only_self_intent_and_does_not_claim_delivery(monkeypatch):
    target = release_target("buyer")
    db = SimpleNamespace(execute=AsyncMock(return_value=FakeResult(value=7)))
    publish = AsyncMock()
    monkeypatch.setattr(app_updates_router, "publish_app_update_requested", publish)
    response = Response()
    result = await request_update(
        UpdateRequestBody(expectedDeploymentGeneration=target.deployment_generation),
        response,
        db,
        SimpleNamespace(id=7, role="buyer"),
        {"sub": "auth-7"},
    )
    assert result.model_dump(by_alias=True) == {
        "requestRecorded": True,
        "target": target.model_dump(by_alias=True),
    }
    assert response.headers["cache-control"] == "no-store"
    publish.assert_awaited_once_with(db, 7)
    statement = db.execute.await_args.args[0]
    assert statement.table.name == "app_update_requests"


@pytest.mark.asyncio
async def test_duplicate_update_request_is_idempotent_without_false_delivery_claim(monkeypatch):
    target = release_target("buyer")
    db = SimpleNamespace(execute=AsyncMock(return_value=FakeResult(value=None)))
    publish = AsyncMock()
    monkeypatch.setattr(app_updates_router, "publish_app_update_requested", publish)
    result = await request_update(
        UpdateRequestBody(expectedDeploymentGeneration=target.deployment_generation),
        Response(),
        db,
        SimpleNamespace(id=7, role="buyer"),
        {"sub": "auth-7"},
    )
    assert result.request_recorded is True
    publish.assert_not_awaited()


@pytest.mark.asyncio
async def test_update_request_rejects_support_and_stale_generation_without_writes():
    db = SimpleNamespace(execute=AsyncMock())
    target = release_target("buyer")
    with pytest.raises(HTTPException) as support_error:
        await request_update(
            UpdateRequestBody(expectedDeploymentGeneration=target.deployment_generation),
            Response(),
            db,
            SimpleNamespace(id=7, role="buyer"),
            {"support_session_id": "support-session"},
        )
    assert support_error.value.status_code == 403
    with pytest.raises(HTTPException) as stale_error:
        await request_update(
            UpdateRequestBody(expectedDeploymentGeneration="stale-generation"),
            Response(),
            db,
            SimpleNamespace(id=7, role="buyer"),
            {"sub": "auth-7"},
        )
    assert stale_error.value.status_code == 409
    db.execute.assert_not_awaited()


def test_update_request_contract_rejects_caller_selected_users():
    with pytest.raises(ValidationError):
        UpdateRequestBody.model_validate(
            {"expectedDeploymentGeneration": "generation", "userId": 999}
        )
    assert "requestRecorded" in UpdateRequestAccepted.model_json_schema(by_alias=True)["properties"]
    assert (
        "notifiedSessions"
        not in UpdateRequestAccepted.model_json_schema(by_alias=True)["properties"]
    )
