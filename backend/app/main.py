from contextlib import asynccontextmanager
import asyncio
import json
import logging
import time
import uuid
from datetime import datetime, timezone

from typing import Annotated, Any

import httpx
from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import async_session, engine, get_db
from app.routers import admin_orders, buyers, catalog, notifications, onboarding, orders, portal, products, super_admin, uploads, users
from app.routers.system_logs import router as system_logs_router
from app.services import outbox_service
from app.services.image_enhancement import worker_loop as image_enhancement_worker_loop
from app.services.product_uploads import worker_loop as product_upload_worker_loop
from app.services.reservation_expiry import worker_loop as reservation_expiry_worker_loop
from app.security.redaction import redact_text


async def _outbox_flush_loop() -> None:
    """Background loop: deliver pending transactional emails (spec §11.2).

    Runs until the app shuts down. Each iteration drains a batch of pending
    outbox rows; failures stay pending and are retried on later ticks.
    """
    interval_seconds = settings.outbox_flush_interval_seconds
    while True:
        try:
            async with async_session() as session:
                from app.services.runtime_settings import get_values
                values = await get_values(session)
                if values["outbox_flush_enabled"]:
                    await outbox_service.flush_pending(session, max_items=values["outbox_flush_batch_size"])
                await outbox_service.backlog_snapshot(session)
                await session.commit()
                interval_seconds = values["outbox_flush_interval_seconds"]
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - the loop must survive transient failures
            pass
        await asyncio.sleep(interval_seconds)


@asynccontextmanager
async def lifespan(app: FastAPI):
    flush_task: asyncio.Task[None] | None = None
    image_task: asyncio.Task[None] | None = None
    upload_cleanup_task: asyncio.Task[None] | None = None
    reservation_expiry_task: asyncio.Task[None] | None = None
    flush_task = asyncio.create_task(_outbox_flush_loop())
    image_task = asyncio.create_task(image_enhancement_worker_loop())
    upload_cleanup_task = asyncio.create_task(product_upload_worker_loop())
    reservation_expiry_task = asyncio.create_task(reservation_expiry_worker_loop())
    yield
    # Shutdown: stop the flusher, then release pooled connections cleanly
    if flush_task is not None:
        flush_task.cancel()
        try:
            await flush_task
        except asyncio.CancelledError:
            pass
    if image_task is not None:
        image_task.cancel()
        try:
            await image_task
        except asyncio.CancelledError:
            pass
    if upload_cleanup_task is not None:
        upload_cleanup_task.cancel()
        try:
            await upload_cleanup_task
        except asyncio.CancelledError:
            pass
    if reservation_expiry_task is not None:
        reservation_expiry_task.cancel()
        try:
            await reservation_expiry_task
        except asyncio.CancelledError:
            pass
    await engine.dispose()


logger = logging.getLogger("alphatrade")

app = FastAPI(
    title="ALPHA TRADE CENTRE API",
    version="1.0.0",
    lifespan=lifespan,
)


def _get_correlation_id(request: Request) -> str:
    incoming = (
        request.headers.get("x-correlation-id")
        or request.headers.get("x-request-id")
    )
    if incoming:
        return incoming.strip()
    return str(uuid.uuid4())


@app.middleware("http")
async def log_requests(request: Request, call_next):
    request_id = _get_correlation_id(request)
    request.state.request_id = request_id
    started = time.perf_counter()
    response = None
    status_code = 500
    outcome = "failure"
    try:
        response = await call_next(request)
        status_code = response.status_code
        outcome = "success" if status_code < 400 else "failure"
        return response
    finally:
        elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
        payload = {
            "service": "backend",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "request_id": request_id,
            "correlation_id": request_id,
            "method": request.method,
            "path": request.url.path,
            "query": redact_text(str(request.url.query)) if request.url.query else None,
            "status": status_code,
            "duration_ms": elapsed_ms,
            "outcome": outcome,
            "tenant": request.headers.get("x-tenant"),
            "role": request.headers.get("x-role"),
            "client_host": request.client.host if request.client else None,
        }
        logger.info(json.dumps(payload))
        if response is not None:
            response.headers["x-correlation-id"] = request_id
            response.headers["x-request-id"] = request_id


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Correlation-ID", "X-Request-ID"],
)

app.include_router(system_logs_router)
app.include_router(users.router)
app.include_router(onboarding.router)
app.include_router(portal.router)
app.include_router(buyers.router)
app.include_router(catalog.router)
app.include_router(orders.router)
app.include_router(admin_orders.router)
app.include_router(products.catalog_router)
app.include_router(products.admin_product_bulk_router)
app.include_router(products.admin_products_router)
app.include_router(products.admin_categories_router)
app.include_router(notifications.router)
app.include_router(uploads.router)
app.include_router(super_admin.router)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
    """Shape Pydantic validation failures into the spec error envelope (§13)
    instead of FastAPI's default `{"detail": [...]}` list."""
    messages = []
    for err in exc.errors():
        location = ".".join(str(part) for part in err.get("loc", ()) if part != "body")
        messages.append(f"{location}: {err.get('msg', 'invalid')}" if location else str(err.get("msg", "invalid")))
    request_id = request.state.request_id if hasattr(request.state, "request_id") else _get_correlation_id(request)
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content={
            "detail": "VALIDATION_ERROR",
            "message": "; ".join(messages),
            "request_id": request_id,
        },
        headers={"x-correlation-id": request_id, "x-request-id": request_id},
    )


@app.exception_handler(HTTPException)
async def http_error_handler(request: Request, exc: HTTPException):
    """Attach an actionable message and trace ID without changing legacy detail codes."""
    request_id = request.state.request_id if hasattr(request.state, "request_id") else _get_correlation_id(request)
    raw_detail = exc.detail
    if isinstance(raw_detail, dict):
        coded_detail = raw_detail.get("detail") or raw_detail.get("code")
        detail = coded_detail if coded_detail is not None else raw_detail
        message = raw_detail.get("message") or (
            str(coded_detail).replace("_", " ").title()
            if coded_detail is not None
            else "The request could not be completed."
        )
    else:
        detail = raw_detail
        message = str(raw_detail).replace("_", " ").title() if raw_detail else "The request could not be completed."
    headers = dict(exc.headers or {})
    headers.update({"x-correlation-id": request_id, "x-request-id": request_id})
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": detail, "message": message, "request_id": request_id},
        headers=headers,
    )


@app.exception_handler(Exception)
async def unhandled_error_handler(request: Request, exc: Exception):
    """Return a safe JSON error through the CORS middleware.

    Keeping unhandled failures inside the normal response pipeline prevents a
    browser from misreporting an API failure as a cross-origin policy error.
    Details remain server-side and are never exposed to clients.
    """
    request_id = request.state.request_id if hasattr(request.state, "request_id") else str(uuid.uuid4())
    logger.exception(
        json.dumps(
            {
                "service": "backend",
                "correlation_id": request_id,
                "request_id": request_id,
                "path": request.url.path,
                "method": request.method,
                "error": redact_text(str(exc)),
            }
        )
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "detail": "INTERNAL_SERVER_ERROR",
            "message": "The service could not complete the request. Please try again.",
            "request_id": request_id,
        },
        headers={"x-correlation-id": request_id, "x-request-id": request_id},
    )


@app.get("/api/health", tags=["system"])
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/health/live", tags=["system"])
async def health_live() -> dict[str, str]:
    """Liveness: the application process is running (no dependency checks)."""
    return {"status": "live"}


@app.get("/api/health/ready", tags=["system"])
async def health_ready(db: Annotated[AsyncSession, Depends(get_db)]) -> dict[str, Any]:
    """Readiness: PostgreSQL and the auth service are usable (spec §18)."""
    checks: dict[str, str] = {}
    try:
        await db.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except Exception:  # noqa: BLE001 - readiness reports, never leaks details
        checks["database"] = "unavailable"
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            response = await client.get(f"{settings.auth_service_url}/health")
            checks["auth_service"] = "ok" if response.status_code == 200 else "unavailable"
    except Exception:  # noqa: BLE001
        checks["auth_service"] = "unavailable"
    ready = all(value == "ok" for value in checks.values())
    if not ready:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail={"status": "not_ready", "checks": checks})
    return {"status": "ready", "checks": checks}
