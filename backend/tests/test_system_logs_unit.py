import pytest
from app.modules.administration.system_logs_router import _query_loki, _trace_bounds


class FakeLokiResponse:
    def raise_for_status(self):
        return None

    def json(self):
        return {
            "data": {
                "result": [
                    {
                        "stream": {"service": "backend"},
                        "values": [["1710000000000000000", "first"]],
                    },
                    {
                        "stream": {"service": "auth-service"},
                        "values": [["1710000001000000000", "second"]],
                    },
                ],
            },
        }


class FakeLokiClient:
    def __init__(self, *_args, **_kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    async def get(self, *_args, **_kwargs):
        return FakeLokiResponse()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("direction", "expected"),
    [
        ("FORWARD", ["1710000000000000000", "1710000001000000000"]),
        ("BACKWARD", ["1710000001000000000", "1710000000000000000"]),
    ],
)
async def test_loki_events_are_globally_sorted(monkeypatch, direction, expected):
    monkeypatch.setattr(
        "app.modules.administration.system_logs_router.httpx.AsyncClient", FakeLokiClient
    )

    events = await _query_loki(
        correlation_id="a1b2c3d4e5f6a7b8",
        service=None,
        date_from=None,
        date_to=None,
        limit=200,
        direction=direction,
    )

    assert [event["ts"] for event in events] == expected


def test_trace_bounds_use_minimum_and_maximum_timestamps():
    first, last = _trace_bounds(
        [
            {"ts": "1710000001000000000"},
            {"ts": "invalid"},
            {"ts": "1710000000000000000"},
        ]
    )

    assert first is not None and last is not None
    assert (last - first).total_seconds() == 1
