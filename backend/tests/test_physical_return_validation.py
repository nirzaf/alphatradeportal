"""Physical-return command bounds and private HTTP validation contracts."""

from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from app.modules.orders import return_router
from app.modules.orders.return_schemas import ReturnAuthorize, ReturnReceive
from app.platform.auth.access import require_catalog_manager
from app.platform.database.database import get_commit_before_response_db
from app.platform.http.exceptions import register_exception_handlers
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError


def command(kind, count):
    common = {"operation_id": str(uuid4()), "reason": "Private return reason"}
    if kind == "authorize":
        return {
            **common,
            "claim_id": "1",
            "lines": [{"claim_item_id": str(i), "quantity": 1} for i in range(1, count + 1)],
        }
    return {
        **common,
        "expected_version": 1,
        "reference": "private reference",
        "lines": [
            {
                "return_line_id": str(i),
                "location_id": "1",
                "quantity": 1,
                "expected_balance_version": 0,
            }
            for i in range(1, count + 1)
        ],
    }


@pytest.mark.parametrize("kind,model", [("authorize", ReturnAuthorize), ("receive", ReturnReceive)])
@pytest.mark.parametrize("count", [0, 1, 100, 101])
def test_command_line_count_bounds(kind, model, count):
    if 1 <= count <= 100:
        assert len(model.model_validate(command(kind, count)).lines) == count
    else:
        with pytest.raises(ValidationError):
            model.model_validate(command(kind, count))


@pytest.mark.parametrize("kind,model", [("authorize", ReturnAuthorize), ("receive", ReturnReceive)])
def test_duplicate_line_identity_has_typed_validation_error(kind, model):
    body = command(kind, 2)
    body["lines"][1] = {**body["lines"][0], "quantity": 2}
    if kind == "receive":
        body["lines"][1]["expected_balance_version"] = 3
    with pytest.raises(ValidationError) as error:
        model.model_validate(body)
    assert error.value.errors()[0]["type"] == "duplicate_line"


def test_receipt_line_identity_is_the_return_line_and_location_pair():
    body = command("receive", 3)
    body["lines"][1].update(return_line_id="1", location_id="2")
    body["lines"][2].update(return_line_id="2", location_id="1")
    assert len(ReturnReceive.model_validate(body).lines) == 3


@pytest.mark.parametrize("model", [ReturnAuthorize, ReturnReceive])
def test_command_openapi_schema_has_exact_line_bounds(model):
    lines = model.model_json_schema()["properties"]["lines"]
    assert lines["minItems"] == 1
    assert lines["maxItems"] == 100


@pytest.fixture
def return_http(monkeypatch):
    app = FastAPI()
    register_exception_handlers(app)
    app.include_router(return_router.router)
    app.dependency_overrides[require_catalog_manager] = lambda: object()
    app.dependency_overrides[get_commit_before_response_db] = lambda: object()
    authorize = AsyncMock(side_effect=HTTPException(409, detail={"code": "REACHED_SERVICE"}))
    receive = AsyncMock(side_effect=HTTPException(409, detail={"code": "REACHED_SERVICE"}))
    monkeypatch.setattr(return_router, "authorize_return", authorize)
    monkeypatch.setattr(return_router, "receive_return", receive)
    with TestClient(app) as client:
        yield client, {"authorize": authorize, "receive": receive}


@pytest.mark.parametrize("kind", ["authorize", "receive"])
@pytest.mark.parametrize("count", [0, 1, 100, 101])
def test_http_line_count_bounds(return_http, kind, count):
    client, services = return_http
    path = (
        "/api/v1/admin/orders/1/returns"
        if kind == "authorize"
        else "/api/v1/admin/returns/1/receipts"
    )
    response = client.post(path, json=command(kind, count))
    if 1 <= count <= 100:
        assert response.status_code == 409
        assert response.json()["code"] == "REACHED_SERVICE"
        services[kind].assert_awaited_once()
    else:
        assert response.status_code == 422
        assert response.json()["code"] == "INPUT_INVALID"
        services[kind].assert_not_awaited()
        assert "Private return reason" not in response.text


@pytest.mark.parametrize("kind", ["authorize", "receive"])
def test_http_duplicate_code_is_stable_and_does_not_echo_private_input(return_http, kind):
    client, services = return_http
    path = (
        "/api/v1/admin/orders/1/returns"
        if kind == "authorize"
        else "/api/v1/admin/returns/1/receipts"
    )
    body = command(kind, 2)
    body["lines"][1] = {**body["lines"][0], "quantity": 2}
    if kind == "receive":
        body["lines"][1]["expected_balance_version"] = 3
    response = client.post(path, json=body)
    assert response.status_code == 422
    assert response.json()["code"] == response.json()["detail"] == "DUPLICATE_LINE"
    assert "Private return reason" not in response.text
    assert "private reference" not in response.text
    assert body["operation_id"] not in response.text
    services[kind].assert_not_awaited()


@pytest.mark.parametrize("kind", ["authorize", "receive"])
@pytest.mark.parametrize("bad_quantity", [True, 0, "1"])
def test_http_invalid_line_remains_input_invalid(return_http, kind, bad_quantity):
    client, services = return_http
    path = (
        "/api/v1/admin/orders/1/returns"
        if kind == "authorize"
        else "/api/v1/admin/returns/1/receipts"
    )
    body = command(kind, 1)
    body["lines"][0]["quantity"] = bad_quantity
    response = client.post(path, json=body)
    assert response.status_code == 422
    assert response.json()["code"] == "INPUT_INVALID"
    assert "Private return reason" not in response.text
    services[kind].assert_not_awaited()


def test_http_receipt_distinct_pairs_reach_service(return_http):
    client, services = return_http
    body = command("receive", 3)
    body["lines"][1].update(return_line_id="1", location_id="2")
    body["lines"][2].update(return_line_id="2", location_id="1")
    response = client.post("/api/v1/admin/returns/1/receipts", json=body)
    assert response.status_code == 409
    assert response.json()["code"] == "REACHED_SERVICE"
    services["receive"].assert_awaited_once()


@pytest.mark.parametrize("kind", ["authorize", "receive"])
async def test_mounted_app_duplicate_line_error_uses_the_global_envelope(monkeypatch, kind):
    from app.main import app

    monkeypatch.setitem(app.dependency_overrides, require_catalog_manager, lambda: object())
    monkeypatch.setitem(app.dependency_overrides, get_commit_before_response_db, lambda: object())
    service_name = "authorize_return" if kind == "authorize" else "receive_return"
    service = AsyncMock()
    monkeypatch.setattr(return_router, service_name, service)
    path = (
        "/api/v1/admin/orders/1/returns"
        if kind == "authorize"
        else "/api/v1/admin/returns/1/receipts"
    )
    body = command(kind, 2)
    body["lines"][1] = dict(body["lines"][0])
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post(path, json=body, headers={"x-request-id": "returns-c08-test"})
    assert response.status_code == 422
    assert response.json()["code"] == response.json()["detail"] == "DUPLICATE_LINE"
    assert response.json()["request_id"] == "returns-c08-test"
    assert "Private return reason" not in response.text
    assert "private reference" not in response.text
    service.assert_not_awaited()


def test_other_return_validation_remains_input_invalid(return_http):
    client, services = return_http
    body = {"operation_id": str(uuid4()), "reason": "Private return reason", "expected_version": 0}
    response = client.post("/api/v1/admin/returns/1/close", json=body)
    assert response.status_code == 422
    assert response.json()["code"] == "INPUT_INVALID"
    assert "Private return reason" not in response.text
    services["authorize"].assert_not_awaited()
    services["receive"].assert_not_awaited()
