from collections.abc import Iterator

import pytest
from app.platform.http.exceptions import register_exception_handlers
from app.platform.http.middleware import register_middleware
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import BaseModel


class AmountRequest(BaseModel):
    amount: int


@pytest.fixture
def error_contract_client() -> Iterator[TestClient]:
    app = FastAPI()
    register_exception_handlers(app)
    register_middleware(app)

    @app.post("/validation")
    async def validation(body: AmountRequest) -> dict[str, int]:
        return {"amount": body.amount}

    @app.get("/conflict")
    async def conflict() -> None:
        raise HTTPException(
            status_code=409,
            detail={"code": "DRAFT_VERSION_CONFLICT", "message": "Reload the saved draft."},
            headers={"Retry-After": "2"},
        )

    @app.get("/unhandled")
    async def unhandled() -> None:
        raise RuntimeError("postgresql://private:unpublished-secret@database/app")

    with TestClient(app, raise_server_exceptions=False) as client:
        yield client


def test_validation_contract_excludes_submitted_input_and_context(error_contract_client):
    response = error_contract_client.post(
        "/validation",
        headers={"X-Correlation-ID": "validation-contract-42"},
        json={"amount": "private-selector-value"},
    )

    assert response.status_code == 422
    assert response.json()["detail"] == "VALIDATION_ERROR"
    assert response.json()["code"] == "VALIDATION_ERROR"
    assert response.json()["request_id"] == "validation-contract-42"
    assert response.json()["errors"][0]["field"] == "amount"
    assert set(response.json()["errors"][0]) == {"field", "message", "code"}
    assert response.headers["x-request-id"] == "validation-contract-42"
    assert "private-selector-value" not in response.text
    assert "database/app" not in response.text


def test_coded_http_error_preserves_status_headers_and_legacy_code(error_contract_client):
    response = error_contract_client.get(
        "/conflict", headers={"X-Correlation-ID": "conflict-contract-42"}
    )

    assert response.status_code == 409
    assert response.headers["retry-after"] == "2"
    assert response.headers["x-request-id"] == "conflict-contract-42"
    assert response.json() == {
        "detail": "DRAFT_VERSION_CONFLICT",
        "message": "Reload the saved draft.",
        "request_id": "conflict-contract-42",
        "code": "DRAFT_VERSION_CONFLICT",
    }


def test_unhandled_error_returns_redacted_traceable_500(error_contract_client, caplog):
    response = error_contract_client.get(
        "/unhandled", headers={"X-Correlation-ID": "internal-error-42"}
    )

    assert response.status_code == 500
    assert response.json() == {
        "detail": "INTERNAL_SERVER_ERROR",
        "code": "INTERNAL_SERVER_ERROR",
        "message": "The service could not complete the request. Please try again.",
        "request_id": "internal-error-42",
    }
    assert response.headers["x-correlation-id"] == "internal-error-42"
    assert "unpublished-secret" not in response.text
    assert "postgresql://" not in response.text
    assert "unpublished-secret" not in caplog.text
