"""Privacy and input boundaries independent of PostgreSQL integration."""

import asyncio
import json
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from app.modules.analytics.promotion_attribution import best_effort_conversion
from app.modules.analytics.promotion_schemas import (
    MAX_OBSERVATION_AGE_MS,
    PromotionConsentUpdate,
    PromotionObservation,
    PromotionObservationIntentRequest,
)
from fastapi import HTTPException
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError


def test_promotion_inputs_require_explicit_boolean_and_bounded_integer_age():
    with pytest.raises(ValidationError):
        PromotionConsentUpdate(consented="true", intent_token="signed-intent")
    with pytest.raises(ValidationError):
        PromotionConsentUpdate(consented=True, intent_token="signed-intent", buyer_id=17)
    with pytest.raises(ValidationError):
        PromotionObservation(revision_id=uuid4(), observation_id=uuid4())
    with pytest.raises(ValidationError):
        PromotionObservationIntentRequest()
    with pytest.raises(ValidationError):
        PromotionObservationIntentRequest(revision_id=uuid4(), age_ms=0, observation_id=uuid4())
    with pytest.raises(ValidationError):
        PromotionObservation(
            revision_id=uuid4(),
            observation_id=uuid4(),
            intent_token="signed-intent",
            age_ms=0,
            destination="https://example.test",
        )
    for age in (-1, MAX_OBSERVATION_AGE_MS, True, 0.5, "1"):
        with pytest.raises(ValidationError):
            PromotionObservationIntentRequest(revision_id=uuid4(), age_ms=age)
        with pytest.raises(ValidationError):
            PromotionObservation(
                revision_id=uuid4(),
                observation_id=uuid4(),
                age_ms=age,
                intent_token="signed-intent",
            )
    for age in (0, MAX_OBSERVATION_AGE_MS - 1):
        assert PromotionObservationIntentRequest(revision_id=uuid4(), age_ms=age).age_ms == age
        assert (
            PromotionObservation(
                revision_id=uuid4(),
                observation_id=uuid4(),
                age_ms=age,
                intent_token="signed-intent",
            ).age_ms
            == age
        )


def test_runtime_openapi_and_route_inventory_cover_promotion_contract(monkeypatch, tmp_path):
    from app.platform.auth.route_policy import ROUTE_INVENTORY
    from scripts import export_openapi

    output = tmp_path / "openapi.json"
    monkeypatch.setattr(export_openapi, "OUTPUT_PATH", output)
    export_openapi.main()
    spec = json.loads(output.read_text())
    for path, methods in {
        "/api/v1/analytics/promotion-consent": ("get", "put"),
        "/api/v1/analytics/promotion-consent/intents": ("post",),
        "/api/v1/analytics/promotion-observations": ("post",),
        "/api/v1/analytics/promotion-observations/intents": ("post",),
        "/api/v1/analytics/promotion-observations/{observation_id}": ("delete",),
        "/api/v1/admin/analytics/promotions/{revision_id}": ("get",),
    }.items():
        for method in methods:
            assert spec["paths"][path][method]["security"] == [{"bearerAuth": []}]
            assert ROUTE_INVENTORY[f"{method.upper()} {path}"]["support_forbidden"] is True
    assert set(spec["components"]["schemas"]["PromotionObservation"]["required"]) == {
        "revision_id",
        "observation_id",
        "age_ms",
        "intent_token",
    }
    age_schema = spec["components"]["schemas"]["PromotionObservation"]["properties"]["age_ms"]
    assert age_schema["type"] == "integer"
    assert age_schema["minimum"] == 0
    assert age_schema["exclusiveMaximum"] == MAX_OBSERVATION_AGE_MS
    assert "untrusted" in age_schema["description"]
    assert (
        "204"
        in spec["paths"]["/api/v1/analytics/promotion-observations/{observation_id}"]["delete"][
            "responses"
        ]
    )
    for path, method in (
        ("/api/v1/analytics/promotion-observations", "post"),
        ("/api/v1/analytics/promotion-observations/intents", "post"),
        ("/api/v1/analytics/promotion-observations/{observation_id}", "delete"),
    ):
        parameters = spec["paths"][path][method]["parameters"]
        epoch = next(item for item in parameters if item["name"] == "X-Promotion-Consent-Epoch")
        assert epoch["in"] == "header" and epoch["required"] is True
        assert epoch["schema"]["format"] == "uuid"
    assert set(spec["components"]["schemas"]["PromotionConsent"]["required"]) == {
        "consented",
        "consent_epoch",
        "withdrawal_version",
    }
    assert set(spec["components"]["schemas"]["PromotionConsentUpdate"]["required"]) == {
        "consented",
        "intent_token",
    }
    assert set(spec["components"]["schemas"]["PromotionConsentRead"]["required"]) == {
        "consented",
        "consent_epoch",
        "withdrawal_version",
        "state_proof",
        "state_proof_expires_in",
    }
    assert set(spec["components"]["schemas"]["PromotionConsentIntentRequest"]["required"]) == {
        "consented",
        "expected_epoch",
        "expected_withdrawal_version",
        "state_proof",
    }
    observation_prepare = spec["components"]["schemas"]["PromotionObservationIntentRequest"]
    assert set(observation_prepare["required"]) == {"revision_id", "age_ms"}
    assert observation_prepare["properties"]["revision_id"]["format"] == "uuid"
    prepared_age = observation_prepare["properties"]["age_ms"]
    assert prepared_age["type"] == "integer"
    assert prepared_age["minimum"] == 0
    assert prepared_age["exclusiveMaximum"] == MAX_OBSERVATION_AGE_MS
    assert "untrusted" in prepared_age["description"]
    assert observation_prepare["additionalProperties"] is False
    assert set(spec["components"]["schemas"]["PromotionObservationIntentResult"]["required"]) == {
        "observation_id",
        "intent_token",
        "expires_in",
    }
    assert spec["components"]["schemas"]["PromotionObservationResult"]["required"] == ["accepted"]


async def test_support_and_missing_subject_never_attempt_collection():
    db = AsyncMock()
    await best_effort_conversion(db, {"sub": "buyer", "support_session_id": "support"}, "order", 1)
    await best_effort_conversion(db, {}, "registration", 1)
    db.flush.assert_not_awaited()


@pytest.mark.parametrize(
    ("identity", "status"),
    [
        ({"sub": "buyer", "session_id": "s", "exp": True}, 401),
        ({"sub": "buyer", "session_id": "s", "exp": "123"}, 401),
        ({"sub": "buyer", "session_id": "s", "exp": 0}, 401),
        ({"sub": "buyer", "exp": 1000}, 401),
        ({"sub": "buyer", "session_id": "s", "exp": 1000, "support_session_id": "x"}, 403),
    ],
)
async def test_session_fence_rejects_invalid_identity_before_lock(identity, status):
    from app.platform.auth.normal_session import lock_normal_session

    db = AsyncMock()
    with pytest.raises(HTTPException) as error:
        await lock_normal_session(identity, db)
    assert error.value.status_code == status
    db.scalar.assert_not_awaited()


async def test_promotion_consent_epoch_cors_preflight():
    from app.main import app
    from app.platform.settings.config import settings

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for method, path in (
            ("POST", "/api/v1/analytics/promotion-observations"),
            ("POST", "/api/v1/analytics/promotion-observations/intents"),
            ("DELETE", f"/api/v1/analytics/promotion-observations/{uuid4()}"),
        ):
            headers = {
                "Origin": settings.cors_origin_list[0],
                "Access-Control-Request-Method": method,
                "Access-Control-Request-Headers": "authorization,content-type,x-promotion-consent-epoch",
            }
            response = await client.options(path, headers=headers)
            assert response.status_code == 200
            assert response.headers["access-control-allow-origin"] == settings.cors_origin_list[0]
            assert (
                "x-promotion-consent-epoch"
                in response.headers["access-control-allow-headers"].lower()
            )
            headers["Access-Control-Request-Headers"] += ",x-unrelated-disallowed"
            assert (await client.options(path, headers=headers)).status_code == 400


async def test_business_flush_failure_is_not_hidden_as_analytics_failure():
    db = AsyncMock()
    db.flush.side_effect = RuntimeError("business flush failed")
    with pytest.raises(RuntimeError, match="business flush failed"):
        await best_effort_conversion(db, {"sub": "buyer"}, "order", 1)
    db.begin_nested.assert_not_called()


async def test_promotion_cleanup_is_scheduled_and_bounded(monkeypatch):
    from app.modules.analytics import worker

    session = AsyncMock()

    class SessionContext:
        async def __aenter__(self):
            return session

        async def __aexit__(self, *_args):
            return False

    cleanup = AsyncMock(return_value=1000)
    sleep = AsyncMock(side_effect=asyncio.CancelledError)
    monkeypatch.setattr(worker, "async_session", SessionContext)
    monkeypatch.setattr(worker, "cleanup_promotion_attribution_batch", cleanup)
    monkeypatch.setattr(worker.asyncio, "sleep", sleep)
    with pytest.raises(asyncio.CancelledError):
        await worker.promotion_attribution_cleanup_loop()
    assert cleanup.await_count == 10
    assert all(call.kwargs["batch_size"] == 500 for call in cleanup.await_args_list)
    assert session.commit.await_count == 10
    sleep.assert_awaited_once_with(300)


async def test_existing_analytics_worker_starts_promotion_cleanup(monkeypatch):
    from app.modules.analytics import worker

    catalog_started, promotion_started = asyncio.Event(), asyncio.Event()

    async def catalog():
        catalog_started.set()
        await asyncio.Future()

    async def promotion():
        promotion_started.set()
        await asyncio.Future()

    monkeypatch.setattr(worker, "_catalog_analytics_cleanup_loop", catalog)
    monkeypatch.setattr(worker, "promotion_attribution_cleanup_loop", promotion)
    task = asyncio.create_task(worker.catalog_analytics_cleanup_loop())
    await asyncio.wait_for(
        asyncio.gather(catalog_started.wait(), promotion_started.wait()), timeout=1
    )
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
