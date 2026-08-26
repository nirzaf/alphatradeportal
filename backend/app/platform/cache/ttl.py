from __future__ import annotations

import asyncio
from collections import OrderedDict
from copy import deepcopy
import time
from typing import Awaitable, Callable, Generic, Hashable, TypeVar

K = TypeVar("K", bound=Hashable)
V = TypeVar("V")


class AsyncTTLCache(Generic[K, V]):
    """Bounded TTL cache with per-key single-flight and defensive copies."""

    def __init__(self, *, ttl_seconds: float, max_entries: int = 16) -> None:
        self.ttl_seconds = ttl_seconds
        self.max_entries = max_entries
        self._values: OrderedDict[K, tuple[float, V]] = OrderedDict()
        self._locks: dict[K, asyncio.Lock] = {}

    def get(self, key: K) -> V | None:
        item = self._values.get(key)
        if item is None:
            return None
        created_at, value = item
        if time.monotonic() - created_at >= self.ttl_seconds:
            self._values.pop(key, None)
            return None
        self._values.move_to_end(key)
        return deepcopy(value)

    def set(self, key: K, value: V) -> None:
        self._values[key] = (time.monotonic(), deepcopy(value))
        self._values.move_to_end(key)
        while len(self._values) > self.max_entries:
            self._values.popitem(last=False)

    async def get_or_load(self, key: K, loader: Callable[[], Awaitable[V]]) -> V:
        cached = self.get(key)
        if cached is not None:
            return cached
        lock = self._locks.setdefault(key, asyncio.Lock())
        try:
            async with lock:
                cached = self.get(key)
                if cached is not None:
                    return cached
                value = await loader()
                self.set(key, value)
                return deepcopy(value)
        finally:
            if not lock.locked() and not getattr(lock, "_waiters", None):
                self._locks.pop(key, None)

    def clear(self) -> None:
        self._values.clear()
