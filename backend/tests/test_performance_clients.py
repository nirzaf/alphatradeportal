import asyncio
import io
import time
from unittest.mock import AsyncMock

import pytest
from app.platform.auth import jwks_cache
from app.platform.auth.jwks_cache import JwksCache
from app.platform.cache import AsyncTTLCache
from app.platform.sms import service as sms_service
from app.platform.storage import image_processing
from PIL import Image


class Response:
    def __init__(self, *, body=None, content=b"", status_code=200, headers=None):
        self._body = body or {}
        self.content = content
        self.status_code = status_code
        self.headers = headers or {}

    def json(self):
        return self._body

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError("request failed")


@pytest.mark.asyncio
async def test_jwks_fetch_uses_the_shared_keepalive_client(monkeypatch):
    client = AsyncMock()
    client.get.return_value = Response(body={"keys": [{"kid": "valid"}, {"kid": 42}, "invalid"]})
    monkeypatch.setattr(jwks_cache, "get_http_client", AsyncMock(return_value=client))

    keys = await JwksCache("https://auth.example/jwks")._fetch()

    assert keys == {"valid": {"kid": "valid"}}
    client.get.assert_awaited_once_with("https://auth.example/jwks", headers=None)


@pytest.mark.asyncio
async def test_jwks_etag_negative_cache_and_bounded_stale_fallback(monkeypatch):
    client = AsyncMock()
    client.get.side_effect = [
        Response(body={"keys": [{"kid": "known", "kty": "OKP"}]}, headers={"etag": '"v1"'}),
        Response(status_code=304),
        TimeoutError("auth unavailable"),
    ]
    monkeypatch.setattr(jwks_cache, "get_http_client", AsyncMock(return_value=client))
    cache = JwksCache(
        "https://auth.example/jwks",
        ttl_seconds=1,
        stale_if_error_seconds=60,
        negative_ttl_seconds=30,
    )

    first = await cache.get("known")
    assert first == {"kid": "known", "kty": "OKP"}
    first["kid"] = "mutated"
    assert await cache.get("known") == {"kid": "known", "kty": "OKP"}

    cache._expires_at = time.monotonic() - 1
    assert await cache.get("missing") is None
    assert client.get.await_args.kwargs["headers"] == {"If-None-Match": '"v1"'}
    # Unknown-kid misses are negatively cached and do not hammer the trusted URL.
    assert await cache.get("missing") is None
    assert client.get.await_count == 2

    cache._expires_at = time.monotonic() - 1
    assert await cache.get("known") == {"kid": "known", "kty": "OKP"}
    assert client.get.await_count == 3


@pytest.mark.asyncio
async def test_bounded_cpu_executor_keeps_event_loop_responsive(monkeypatch):
    from app.platform.concurrency import cpu

    monkeypatch.setattr(cpu.settings, "media_cpu_concurrency", 1)
    active = 0
    peak = 0

    def blocking_work() -> int:
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        import time as blocking_time

        blocking_time.sleep(0.03)
        active -= 1
        return 1

    heartbeat = False

    async def mark_heartbeat():
        nonlocal heartbeat
        await asyncio.sleep(0)
        heartbeat = True

    results, _ = await asyncio.gather(
        asyncio.gather(*(cpu.run_cpu_bound(blocking_work) for _ in range(3))),
        mark_heartbeat(),
    )
    assert results == [1, 1, 1]
    assert heartbeat is True
    assert peak == 1


@pytest.mark.asyncio
async def test_ttl_cache_single_flights_concurrent_misses_and_returns_copies():
    cache = AsyncTTLCache[str, dict[str, list[int]]](ttl_seconds=60, max_entries=2)
    loads = 0

    async def load():
        nonlocal loads
        loads += 1
        await asyncio.sleep(0)
        return {"values": [1]}

    first, second = await asyncio.gather(
        cache.get_or_load("catalog", load),
        cache.get_or_load("catalog", load),
    )
    first["values"].append(2)
    assert second == {"values": [1]}
    assert cache.get("catalog") == {"values": [1]}
    assert loads == 1


@pytest.mark.asyncio
async def test_sms_delivery_reuses_client_and_propagates_bounded_delivery_key(monkeypatch):
    client = AsyncMock()
    client.post.return_value = Response(status_code=202)
    monkeypatch.setattr(sms_service, "get_http_client", AsyncMock(return_value=client))
    monkeypatch.setattr(sms_service, "request_headers", lambda: {"x-correlation-id": "corr-1"})

    await sms_service.send_transactional_sms(
        "+94770000000",
        "Order approved",
        delivery_key="x" * 300,
    )

    call = client.post.await_args
    assert call.kwargs["headers"]["x-delivery-key"] == "x" * 180
    assert call.kwargs["json"]["to"] == "+94770000000"


@pytest.mark.asyncio
async def test_image_download_reuses_client_and_validates_content(monkeypatch):
    buffer = io.BytesIO()
    Image.new("RGB", (20, 20), color="white").save(buffer, format="PNG")
    client = AsyncMock()
    client.get.return_value = Response(content=buffer.getvalue())
    monkeypatch.setattr(image_processing, "get_http_client", AsyncMock(return_value=client))

    content, mime_type = await image_processing.download_original_image(
        "https://cdn.example/product.png"
    )

    assert content.startswith(b"\x89PNG")
    assert mime_type == "image/png"
