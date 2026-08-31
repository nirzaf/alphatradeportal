"""Health and readiness endpoints for the API service."""

import asyncio
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.database.database import get_db
from app.platform.observability.observability import log_event, request_headers
from app.platform.settings.config import settings

router = APIRouter(prefix="/api/v1/health", tags=["system"])


def _service_metadata() -> dict[str, str]:
    """Return low-cardinality release identity without exposing infrastructure."""
    return {
        "service": "backend",
        "version": settings.app_version,
        "release": settings.release_sha,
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
    """Readiness: PostgreSQL and the auth service are usable (spec §18)."""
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
    ready = all(value == "ok" for value in checks.values())
    if not ready:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"status": "not_ready", "checks": checks, **_service_metadata()},
        )
    return {"status": "ready", "checks": checks, **_service_metadata()}
