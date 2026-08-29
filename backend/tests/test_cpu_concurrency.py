from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from functools import partial

import pytest

from app.platform.concurrency import cpu


def _echo_cpu_value(value: str) -> str:
    return value


@pytest.mark.asyncio
async def test_media_cpu_work_uses_the_bounded_process_pool_when_callable_is_picklable(monkeypatch):
    monkeypatch.setattr(cpu.settings, "worker_group", "media")
    monkeypatch.setattr(
        cpu,
        "ProcessPoolExecutor",
        lambda *, max_workers: ThreadPoolExecutor(max_workers=max_workers),
    )
    cpu._process_executor = None

    assert cpu._can_use_process_pool(partial(_echo_cpu_value, "ok")) is True
    assert cpu._can_use_process_pool(partial(lambda value: value, "no")) is False
    try:
        assert await cpu.run_cpu_bound(_echo_cpu_value, "ok") == "ok"
    finally:
        await cpu.close_cpu_executor()
