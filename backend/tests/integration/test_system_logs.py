import json

import pytest

pytestmark = pytest.mark.integration


pytestmark = pytest.mark.integration


@pytest.mark.asyncio
async def test_invalid_correlation_id_rejected(api_client):
    response = await api_client.get(
        "/api/v1/system/logs/short", headers={"Authorization": "Bearer super-token"}
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "INVALID_CORRELATION_ID"


@pytest.mark.asyncio
async def test_trace_query_returns_events_for_correlation_id(api_client, monkeypatch):
    called = {}
    sample_correlation = "a1b2c3d4e5f6a7b8"

    class FakeResponse:
        status_code = 200
        is_success = True

        def raise_for_status(self):
            return None

        def json(self):
            return {
                "data": {
                    "result": [
                        {
                            "stream": {"service": "backend"},
                            "values": [
                                [
                                    "1710000000000000000",
                                    json.dumps(
                                        {
                                            "service": "backend",
                                            "otp": "123456",
                                            "method": "POST",
                                            "path": "/api/auth/login",
                                            "status": 200,
                                            "correlation_id": sample_correlation,
                                            "duration_ms": 12,
                                        },
                                    ),
                                ],
                            ],
                        }
                    ]
                }
            }

    class FakeClient:
        def __init__(self, *_args, **_kwargs):
            self.args = {}

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, url, headers=None, params=None):
            called["url"] = url
            called["params"] = params
            called["has_correlation"] = "correlation_id" in str(params)
            return FakeResponse()

    monkeypatch.setattr(
        "app.modules.administration.system_logs_router.httpx.AsyncClient", FakeClient
    )
    response = await api_client.get(
        f"/api/v1/system/logs/{sample_correlation}", headers={"Authorization": "Bearer super-token"}
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["correlation_id"] == sample_correlation
    assert payload["count"] == 1
    assert payload["events"][0]["service"] == "backend"
    assert payload["events"][0]["message"]["path"] == "/api/auth/login"
    assert payload["events"][0]["message"]["otp"] == "[redacted]"
    assert called["url"].endswith("/loki/api/v1/query_range")


@pytest.mark.asyncio
async def test_system_logs_direction_and_service_filters(api_client, monkeypatch):
    called = {}

    class FakeResponse:
        status_code = 200
        is_success = True

        def raise_for_status(self):
            return None

        def json(self):
            return {
                "data": {"result": []},
            }

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, url, headers=None, params=None):
            called["params"] = params
            return FakeResponse()

    monkeypatch.setattr(
        "app.modules.administration.system_logs_router.httpx.AsyncClient", FakeClient
    )
    response = await api_client.get(
        "/api/v1/system/logs/a1b2c3d4e5f6a7b8?service=alphatrade-app&direction=FORWARD",
        headers={"Authorization": "Bearer super-token"},
    )
    assert response.status_code == 200
    assert called["params"]["direction"] == "FORWARD"
    assert called["params"]["query"].startswith('{service="alphatrade-app"}')


@pytest.mark.asyncio
async def test_system_logs_invalid_service_filter_rejected(api_client):
    response = await api_client.get(
        "/api/v1/system/logs/a1b2c3d4e5f6a7b8?service=bad value",
        headers={"Authorization": "Bearer super-token"},
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "INVALID_SERVICE_FILTER"
