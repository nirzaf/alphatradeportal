import asyncio
import time
from collections import OrderedDict
from copy import deepcopy
from typing import Any

from app.platform.http.client import get_http_client
from app.platform.observability.observability import log_event


class JwksCache:
    def __init__(
        self,
        url: str,
        ttl_seconds: int = 900,
        *,
        stale_if_error_seconds: int = 300,
        negative_ttl_seconds: int = 30,
        negative_cache_size: int = 128,
        min_unknown_kid_refresh_seconds: int = 30,
    ) -> None:
        self.url = url
        self.ttl_seconds = ttl_seconds
        self.stale_if_error_seconds = stale_if_error_seconds
        self.negative_ttl_seconds = negative_ttl_seconds
        self.negative_cache_size = negative_cache_size
        self.min_unknown_kid_refresh_seconds = min_unknown_kid_refresh_seconds
        self._keys: dict[str, dict[str, Any]] = {}
        self._expires_at = 0.0
        self._stale_until = 0.0
        self._unknown_kid_refreshed_at: float | None = None
        self._etag: str | None = None
        self._negative: OrderedDict[str, float] = OrderedDict()
        self._lock = asyncio.Lock()

    async def _fetch(self) -> dict[str, dict[str, Any]]:
        client = await get_http_client("jwks", timeout=5.0)
        headers = {"If-None-Match": self._etag} if self._etag else None
        response = await client.get(self.url, headers=headers)
        if response.status_code == 304:
            return dict(self._keys)
        response.raise_for_status()
        body = response.json()
        keys = body.get("keys", [])
        response_headers = getattr(response, "headers", {})
        self._etag = response_headers.get("etag") if hasattr(response_headers, "get") else None
        return {
            key["kid"]: key
            for key in keys
            if isinstance(key, dict) and isinstance(key.get("kid"), str)
        }

    async def get(self, kid: str) -> dict[str, Any] | None:
        now = time.monotonic()
        known = self._keys.get(kid)
        if known is not None and now < self._expires_at:
            return deepcopy(known)
        negative_expiry = self._negative.get(kid)
        if negative_expiry is not None and now < negative_expiry:
            return None
        if now >= self._expires_at or known is None:
            async with self._lock:
                now = time.monotonic()
                known = self._keys.get(kid)
                negative_expiry = self._negative.get(kid)
                if known is not None and now < self._expires_at:
                    return deepcopy(known)
                if negative_expiry is not None and now < negative_expiry:
                    return None
                # A fresh key set refreshes for the first unfamiliar kid so a
                # rotated key verifies at once, but random kids must not force
                # one auth-service fetch per request.
                cache_is_fresh = now < self._expires_at
                if cache_is_fresh:
                    unknown_kid_refresh_throttled = (
                        self._unknown_kid_refreshed_at is not None
                        and now - self._unknown_kid_refreshed_at
                        < self.min_unknown_kid_refresh_seconds
                    )
                    if unknown_kid_refresh_throttled:
                        return None
                    self._unknown_kid_refreshed_at = now
                try:
                    refreshed = await self._fetch()
                except Exception as exc:
                    if known is not None and now < self._stale_until:
                        log_event(
                            action="auth.jwks.stale_key_used",
                            status=200,
                            level="WARN",
                            cache_age_seconds=max(
                                0, round(now - (self._expires_at - self.ttl_seconds), 2)
                            ),
                            error_type=type(exc).__name__,
                            message="Bounded stale JWKS key used during refresh failure",
                        )
                        return deepcopy(known)
                    log_event(
                        action="auth.jwks.refresh_failed",
                        status=503,
                        level="WARN",
                        error_type=type(exc).__name__,
                        message="JWKS refresh failed",
                    )
                    raise JwksUnavailable("JWKS_REFRESH_FAILED") from exc
                self._keys = refreshed
                self._expires_at = now + self.ttl_seconds
                self._stale_until = self._expires_at + self.stale_if_error_seconds
                # Keep other misses cached; clearing them would let each refresh
                # reopen every forged kid.
                for refreshed_kid in refreshed:
                    self._negative.pop(refreshed_kid, None)
                known = self._keys.get(kid)
                log_event(
                    action="auth.jwks.refreshed",
                    status=200,
                    key_count=len(self._keys),
                    message="JWKS cache refreshed",
                )
                if known is None:
                    self._negative[kid] = now + self.negative_ttl_seconds
                    self._negative.move_to_end(kid)
                    while len(self._negative) > self.negative_cache_size:
                        self._negative.popitem(last=False)
        return deepcopy(known) if known is not None else None


class JwksUnavailable(Exception):
    pass
