"""Health and readiness endpoints for the API service."""

import asyncio
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.cache import AsyncTTLCache
from app.platform.database.database import get_db
from app.platform.observability.observability import log_event, request_headers
from app.platform.settings.config import settings

router = APIRouter(prefix="/api/v1/health", tags=["system"])

# The public edge serves readiness, so every hit must not become a database
# query plus an auth-service request. Concurrent callers share one probe.
READINESS_CACHE_SECONDS = 5.0
readiness_cache: AsyncTTLCache[str, dict[str, str]] = AsyncTTLCache(
    ttl_seconds=READINESS_CACHE_SECONDS, max_entries=1
)


def _service_metadata() -> dict[str, str]:
    """Return low-cardinality release identity without exposing infrastructure."""
    return {
        "service": "backend",
        "version": settings.app_version,
        "release": settings.release_sha,
        "deployment_generation": settings.deployment_generation,
        "deployed_at": settings.deployed_at,
    }


@router.get("")
async def health() -> dict[str, str]:
    return {"status": "ok", **_service_metadata()}


@router.get("/live")
async def health_live() -> dict[str, str]:
    """Liveness: the application process is running (no dependency checks)."""
    return {"status": "live", **_service_metadata()}


@router.get("/ready")
async def health_ready(db: Annotated[AsyncSession, Depends(get_db)]) -> dict[str, Any]:
    """Readiness: PostgreSQL and the auth service are usable (spec §18).

    Results are reused for READINESS_CACHE_SECONDS. The release SHA stays in
    the response: deployment acceptance reads it through the public edge, and
    every SPA bundle already embeds the same value.
    """
    checks = await readiness_cache.get_or_load("checks", lambda: _dependency_checks(db))
    ready = all(value == "ok" for value in checks.values())
    if not ready:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"status": "not_ready", "checks": checks, **_service_metadata()},
        )
    return {"status": "ready", "checks": checks, **_service_metadata()}


async def _dependency_checks(db: AsyncSession) -> dict[str, str]:
    checks: dict[str, str] = {}
    try:
        async with asyncio.timeout(settings.health_database_timeout_seconds):
            await db.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except Exception as exc:
        checks["database"] = "unavailable"
        log_event(
            action="health.dependency.unavailable",
            status=503,
            level="WARN",
            component="health",
            dependency="database",
            error_type=type(exc).__name__,
            message="Readiness dependency unavailable",
        )
    try:
        timeout = httpx.Timeout(
            timeout=settings.health_auth_timeout_seconds,
            connect=min(settings.health_auth_timeout_seconds, 2.0),
        )
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.get(
                f"{settings.auth_service_url}/health/ready", headers=request_headers()
            )
            checks["auth_service"] = "ok" if response.status_code == 200 else "unavailable"
    except Exception as exc:
        checks["auth_service"] = "unavailable"
        log_event(
            action="health.dependency.unavailable",
            status=503,
            level="WARN",
            component="health",
            dependency="auth_service",
            error_type=type(exc).__name__,
            message="Readiness dependency unavailable",
        )
    return checks
