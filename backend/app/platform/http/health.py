"""Health and readiness endpoints for the API service."""
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.database.database import get_db
from app.platform.observability.observability import request_headers
from app.platform.settings.config import settings

router = APIRouter(prefix="/api/v1/health", tags=["system"])


@router.get("")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/live")
async def health_live() -> dict[str, str]:
    """Liveness: the application process is running (no dependency checks)."""
    return {"status": "live"}


@router.get("/ready")
async def health_ready(db: Annotated[AsyncSession, Depends(get_db)]) -> dict[str, Any]:
    """Readiness: PostgreSQL and the auth service are usable (spec §18)."""
    checks: dict[str, str] = {}
    try:
        await db.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except Exception:
        checks["database"] = "unavailable"
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            response = await client.get(f"{settings.auth_service_url}/health", headers=request_headers())
            checks["auth_service"] = "ok" if response.status_code == 200 else "unavailable"
    except Exception:
        checks["auth_service"] = "unavailable"
    ready = all(value == "ok" for value in checks.values())
    if not ready:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail={"status": "not_ready", "checks": checks})
    return {"status": "ready", "checks": checks}
