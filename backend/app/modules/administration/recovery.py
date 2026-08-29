"""Client for the root-owned backup and recovery controller."""

from __future__ import annotations

import asyncio
import json
from typing import Any

from app.platform.settings.config import settings


class RecoveryControllerError(RuntimeError):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


async def call_controller(message: dict[str, Any]) -> dict[str, Any]:
    try:
        reader, writer = await asyncio.wait_for(
            asyncio.open_unix_connection(settings.recovery_controller_socket),
            timeout=settings.recovery_controller_timeout_seconds,
        )
        writer.write((json.dumps(message, separators=(",", ":")) + "\n").encode("utf-8"))
        await writer.drain()
        raw = await asyncio.wait_for(
            reader.readline(), timeout=settings.recovery_controller_timeout_seconds
        )
        writer.close()
        await writer.wait_closed()
        response = json.loads(raw.decode("utf-8"))
        if not isinstance(response, dict):
            raise RecoveryControllerError("RECOVERY_CONTROLLER_INVALID_RESPONSE")
        if response.get("ok") is False:
            raise RecoveryControllerError(
                str(response.get("error") or "RECOVERY_CONTROLLER_REJECTED")
            )
        return response
    except RecoveryControllerError:
        raise
    except (OSError, asyncio.TimeoutError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise RecoveryControllerError("RECOVERY_CONTROLLER_UNAVAILABLE") from exc


async def summary() -> dict[str, Any]:
    return await call_controller({"operation": "summary"})


async def recovery_points() -> dict[str, Any]:
    return await call_controller({"operation": "recovery_points"})


async def jobs() -> dict[str, Any]:
    return await call_controller({"operation": "jobs"})


async def job(job_id: str) -> dict[str, Any]:
    return await call_controller({"operation": "job", "jobId": job_id})


async def start_operation(name: str) -> dict[str, Any]:
    return await call_controller({"operation": "start_operation", "name": name})


async def stage_restore(recovery_point_id: str) -> dict[str, Any]:
    return await call_controller(
        {"operation": "stage_restore", "recoveryPointId": recovery_point_id}
    )


async def validate_restore(job_id: str) -> dict[str, Any]:
    return await call_controller({"operation": "validate_restore", "jobId": job_id})
