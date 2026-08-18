from contextlib import asynccontextmanager
import logging
import time
from datetime import datetime, timezone
import re

from typing import Annotated, Any

import httpx
from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.settings.config import settings
from app.platform.database.database import engine, get_db
from app.modules.catalog import uploads_router as uploads
from app.modules.catalog import products_router as products
from app.modules.administration import router as super_admin
from app.modules.administration import business_content_router as business_content
from app.modules.administration import system_logs_router as system_logs
from app.modules.buyers import onboarding_router as onboarding
from app.modules.buyers import users_router as users
from app.modules.buyers import portal_router as portal
from app.modules.buyers import admin_router as buyers
from app.modules.orders import admin_router as admin_orders
from app.modules.orders import router as orders
from app.modules.media import router as media
from app.modules.catalog import router as catalog
from app.modules.notifications import router as notifications

try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except Exception:
    pass
from app.platform.observability.observability import (
    configure_logging,
    exception_event,
    get_context,
    get_parent_correlation_id,
    context as observability_context,
    log_event,
    log_request,
    new_correlation_id,
    request_headers,
)

@asynccontextmanager
async def lifespan(app: FastAPI):
    yield
    await engine.dispose()


logger = logging.getLogger("alphatrade")
configure_logging()
_CORRELATION_ID_RE = re.compile(r"^[0-9a-fA-F-]{8,64}$")

app = FastAPI(
    title="ALPHA TRADE CENTRE API",
    version="1.0.0",
    lifespan=lifespan,
)


def _get_correlation_context(request: Request) -> tuple[str, str | None]:
    incoming = request.headers.get("x-correlation-id") or request.headers.get("x-request-id")
    if incoming and _CORRELATION_ID_RE.fullmatch(incoming.strip()):
        parent = request.headers.get("x-parent-correlation-id")
        return incoming.strip(), parent.strip() if parent and _CORRELATION_ID_RE.fullmatch(parent.strip()) else None
    request_id = request.headers.get("x-request-id")
    if request_id and _CORRELATION_ID_RE.fullmatch(request_id.strip()):
        return request_id.strip(), None
    return new_correlation_id(), None


def _default_request_id(request: Request) -> str:
    return request.state.request_id if hasattr(request.state, "request_id") else _get_correlation_context(request)[0]


def _set_response_correlation_headers(
    response: Any | None,
    request_id: str,
    parent_correlation_id: str | None = None,
) -> None:
    if response is None:
        return
    response.headers["x-correlation-id"] = request_id
    response.headers["x-request-id"] = request_id
    if parent_correlation_id:
        response.headers["x-parent-correlation-id"] = parent_correlation_id


@app.middleware("http")
async def log_requests(request: Request, call_next):
    # Keep existing clients working while /api/v1 becomes canonical. Auth
    # traffic is owned by auth-service and is intentionally excluded.
    if request.scope["path"].startswith("/api/") and not request.scope["path"].startswith(("/api/v1/", "/api/auth/")):
        request.scope["path"] = "/api/v1" + request.scope["path"][4:]
        request.scope["raw_path"] = request.scope["path"].encode()
    request_id, parent_correlation_id = _get_correlation_context(request)
    request.state.request_id = request_id
    request.state.parent_correlation_id = parent_correlation_id
    started = time.perf_counter()
    response: Any | None = None
    status_code = 500
    suppress_request_log = request.url.path.startswith("/api/v1/health")
    try:
        with observability_context(correlation_id=request_id, request_id=request_id, parent_correlation_id=parent_correlation_id):
            response = await call_next(request)
            status_code = response.status_code
    finally:
        _set_response_correlation_headers(response, request_id, parent_correlation_id)
        tenant = request.headers.get("x-tenant")
        role = request.headers.get("x-role")
        if not (suppress_request_log and status_code < 400):
            log_request(
                method=request.method,
                path=request.url.path,
                started_at=started,
                status_code=status_code,
                request_id=request_id,
                tenant=tenant,
                role=role,
                client_host=request.client.host if request.client else None,
                user_agent=request.headers.get("user-agent"),
                parent_correlation_id=parent_correlation_id,
            )
    return response


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=[
        "Authorization",
        "Content-Type",
        "Idempotency-Key",
        "X-Correlation-ID",
        "X-Request-ID",
        "X-Parent-Correlation-ID",
    ],
)

app.include_router(system_logs.router)
app.include_router(business_content.router)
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
app.include_router(media.router)
app.include_router(super_admin.router)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
    """Shape Pydantic validation failures into the spec error envelope (§13)
    instead of FastAPI's default `{"detail": [...]}` list."""
    messages = []
    for err in exc.errors():
        location = ".".join(str(part) for part in err.get("loc", ()) if part != "body")
        messages.append(f"{location}: {err.get('msg', 'invalid')}" if location else str(err.get('msg', 'invalid')))
    request_id = request.state.request_id if hasattr(request.state, "request_id") else _default_request_id(request)
    parent_correlation_id = getattr(request.state, "parent_correlation_id", None) or get_parent_correlation_id()
    log_event(
        action="api.request.validation_error",
        status=422,
        message="; ".join(messages),
        level="WARN",
        method=request.method,
        path=request.url.path,
        status_code=422,
        request_id=request_id,
        parent_correlation_id=parent_correlation_id,
        component="http",
    )

    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content={
            "detail": "VALIDATION_ERROR",
            "message": "; ".join(messages),
            "request_id": request_id,
        },
        headers={
            "x-correlation-id": request_id,
            "x-request-id": request_id,
            **({"x-parent-correlation-id": request.state.parent_correlation_id}
               if hasattr(request.state, "parent_correlation_id") and request.state.parent_correlation_id else {}),
        },
    )


@app.exception_handler(HTTPException)
async def http_error_handler(request: Request, exc: HTTPException):
    """Attach an actionable message and trace ID without changing legacy detail codes."""
    request_id = request.state.request_id if hasattr(request.state, "request_id") else _default_request_id(request)
    raw_detail = exc.detail
    error_data = None
    if isinstance(raw_detail, dict):
        coded_detail = raw_detail.get("detail") or raw_detail.get("code")
        detail = coded_detail if coded_detail is not None else raw_detail
        message = raw_detail.get("message") or (
            str(coded_detail).replace("_", " ").title()
            if coded_detail is not None
            else "The request could not be completed."
        )
        if coded_detail is not None:
            error_data = {
                key: value
                for key, value in raw_detail.items()
                if key not in {"detail", "code", "message"}
            } or None
    else:
        detail = raw_detail
        message = str(raw_detail).replace("_", " ").title() if raw_detail else "The request could not be completed."

    if 400 <= exc.status_code < 500:
        log_event(
            action="api.request.validation_error" if exc.status_code == 422 else "api.request.client_error",
            status=exc.status_code,
            level="WARN",
            method=request.method,
            path=request.url.path,
            status_code=exc.status_code,
            message=message,
            request_id=request_id,
            user_agent=request.headers.get("user-agent"),
            component="http",
        )

    headers = dict(exc.headers or {})
    if hasattr(request.state, "parent_correlation_id") and request.state.parent_correlation_id:
        headers["x-parent-correlation-id"] = request.state.parent_correlation_id
    headers.update({"x-correlation-id": request_id, "x-request-id": request_id})
    content = {"detail": detail, "message": message, "request_id": request_id}
    if isinstance(raw_detail, dict) and (raw_detail.get("code") or raw_detail.get("detail")):
        content["code"] = raw_detail.get("code") or raw_detail.get("detail")
    if error_data is not None:
        content["data"] = error_data
    return JSONResponse(
        status_code=exc.status_code,
        content=content,
        headers=headers,
    )


@app.exception_handler(Exception)
async def unhandled_error_handler(request: Request, exc: Exception):
    """Return a safe JSON error through the CORS middleware.

    Keeping unhandled failures inside the normal response pipeline prevents a
    browser from misreporting an API failure as a cross-origin policy error.
    Details remain server-side and are never exposed to clients.
    """
    request_id = request.state.request_id if hasattr(request.state, "request_id") else new_correlation_id()
    parent_correlation_id = getattr(request.state, "parent_correlation_id", None) or get_parent_correlation_id()
    exception_event(
        "api.request.unhandled_exception",
        exc,
        status_code=500,
        method=request.method,
        path=request.url.path,
        request_id=request_id,
        correlation_id=request_id,
        parent_correlation_id=parent_correlation_id,
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "detail": "INTERNAL_SERVER_ERROR",
            "message": "The service could not complete the request. Please try again.",
            "request_id": request_id,
        },
        headers={
            "x-correlation-id": request_id,
            "x-request-id": request_id,
            **({"x-parent-correlation-id": parent_correlation_id} if parent_correlation_id else {}),
        },
    )


@app.get("/api/v1/health", tags=["system"])
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/v1/health/live", tags=["system"])
async def health_live() -> dict[str, str]:
    """Liveness: the application process is running (no dependency checks)."""
    return {"status": "live"}


@app.get("/api/v1/health/ready", tags=["system"])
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
