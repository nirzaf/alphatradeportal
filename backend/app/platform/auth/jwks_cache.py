import asyncio
import time
from typing import Any

import httpx


class JwksCache:
    def __init__(self, url: str, ttl_seconds: int = 900) -> None:
        self.url = url
        self.ttl_seconds = ttl_seconds
        self._keys: dict[str, dict[str, Any]] = {}
        self._expires_at = 0.0
        self._lock = asyncio.Lock()

    async def _fetch(self) -> dict[str, dict[str, Any]]:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(self.url)
            response.raise_for_status()
            body = response.json()
        keys = body.get("keys", [])
        return {key["kid"]: key for key in keys if isinstance(key, dict) and isinstance(key.get("kid"), str)}

    async def get(self, kid: str) -> dict[str, Any] | None:
        now = time.monotonic()
        if now >= self._expires_at or kid not in self._keys:
            async with self._lock:
                now = time.monotonic()
                if now >= self._expires_at or kid not in self._keys:
                    self._keys = await self._fetch()
                    self._expires_at = now + self.ttl_seconds
        return self._keys.get(kid)


class JwksUnavailable(Exception):
    pass
