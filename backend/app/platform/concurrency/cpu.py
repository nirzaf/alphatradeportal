"""Bound CPU-heavy native-library work outside asyncio event loops."""

from __future__ import annotations

import asyncio
import pickle
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from functools import partial
from threading import Lock
from typing import Any, Callable, TypeVar
from weakref import WeakKeyDictionary

from app.platform.settings.config import settings

T = TypeVar("T")
_executor: ThreadPoolExecutor | None = None
_process_executor: ProcessPoolExecutor | None = None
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


def _process_pool() -> ProcessPoolExecutor:
    global _process_executor
    with _executor_lock:
        if _process_executor is None:
            _process_executor = ProcessPoolExecutor(
                max_workers=min(settings.media_cpu_concurrency, 2),
            )
        return _process_executor


def _can_use_process_pool(work: partial[Any]) -> bool:
    """Keep legacy/local callables on the thread pool without failing jobs.

    Media worker production call sites pass top-level functions and immutable
    bytes/DTO arguments. The pickle check is a compatibility guard for local
    test doubles and older callers that still pass an ORM object; it avoids
    silently retrying a CPU operation after a process submission failure.
    """
    try:
        pickle.dumps(work)
    except (AttributeError, TypeError, pickle.PicklingError):
        return False
    return True


async def run_cpu_bound(function: Callable[..., T], /, *args: Any, **kwargs: Any) -> T:
    """Run one bounded Pillow/ReportLab/hash transformation off-loop."""
    async with _limiter():
        loop = asyncio.get_running_loop()
        work = partial(function, *args, **kwargs)
        executor = (
            _process_pool()
            if settings.worker_group == "media" and _can_use_process_pool(work)
            else _pool()
        )
        return await loop.run_in_executor(executor, work)


async def close_cpu_executor() -> None:
    """Stop accepting CPU work and join worker threads/processes on shutdown."""
    global _executor, _process_executor
    with _executor_lock:
        executor, _executor = _executor, None
        process_executor, _process_executor = _process_executor, None
    if executor is not None or process_executor is not None:
        await asyncio.gather(
            *(
                asyncio.to_thread(pool.shutdown, wait=True, cancel_futures=True)
                for pool in (executor, process_executor)
                if pool is not None
            )
        )


__all__ = ["close_cpu_executor", "run_cpu_bound"]
