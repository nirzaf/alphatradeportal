"""Process-owned HTTP clients for connection pooling across dependencies."""

from __future__ import annotations

import asyncio
from typing import Any

import httpx

_clients: dict[str, httpx.AsyncClient] = {}
_lock = asyncio.Lock()


async def get_http_client(
    name: str,
    *,
    base_url: str | None = None,
    timeout: httpx.Timeout | float = 10.0,
    follow_redirects: bool = False,
) -> httpx.AsyncClient:
    client = _clients.get(name)
    if client is not None and not getattr(client, "is_closed", False):
        return client
    async with _lock:
        client = _clients.get(name)
        if client is None or getattr(client, "is_closed", False):
            kwargs: dict[str, Any] = {
                "timeout": timeout,
                "follow_redirects": follow_redirects,
                "limits": httpx.Limits(
                    max_connections=20,
                    max_keepalive_connections=10,
                    keepalive_expiry=30,
                ),
            }
            if base_url:
                kwargs["base_url"] = base_url
            client = httpx.AsyncClient(**kwargs)
            _clients[name] = client
        return client


async def close_http_clients() -> None:
    clients = list(_clients.values())
    _clients.clear()
    close_operations = [client.aclose() for client in clients if hasattr(client, "aclose")]
    if close_operations:
        await asyncio.gather(*close_operations, return_exceptions=True)
