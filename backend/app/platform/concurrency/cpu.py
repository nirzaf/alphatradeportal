"""Bound CPU-heavy native-library work outside asyncio event loops."""
from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from threading import Lock
from typing import Any, Callable, TypeVar
from weakref import WeakKeyDictionary

from app.platform.settings.config import settings

T = TypeVar("T")
_executor: ThreadPoolExecutor | None = None
_executor_lock = Lock()
_limiters: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore] = WeakKeyDictionary()


def _limiter() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    limiter = _limiters.get(loop)
    if limiter is None:
        limiter = asyncio.Semaphore(settings.media_cpu_concurrency)
        _limiters[loop] = limiter
    return limiter


def _pool() -> ThreadPoolExecutor:
    global _executor
    with _executor_lock:
        if _executor is None:
            _executor = ThreadPoolExecutor(
                max_workers=settings.media_cpu_concurrency,
                thread_name_prefix="alphatrade-media-cpu",
            )
        return _executor


async def run_cpu_bound(function: Callable[..., T], /, *args: Any, **kwargs: Any) -> T:
    """Run one bounded Pillow/ReportLab/hash transformation off-loop."""
    async with _limiter():
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(_pool(), partial(function, *args, **kwargs))


async def close_cpu_executor() -> None:
    """Stop accepting CPU work and join worker threads during process shutdown."""
    global _executor
    with _executor_lock:
        executor, _executor = _executor, None
    if executor is not None:
        await asyncio.to_thread(executor.shutdown, wait=True, cancel_futures=True)


__all__ = ["close_cpu_executor", "run_cpu_bound"]
