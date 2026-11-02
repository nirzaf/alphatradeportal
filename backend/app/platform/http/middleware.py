"""HTTP middleware for correlation tracing, request logging, and CORS."""

import re
import time
from typing import Any

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import BaseHTTPMiddleware

from app.platform.observability.observability import (
    context as observability_context,
)
from app.platform.observability.observability import (
    log_request,
    new_correlation_id,
)
from app.platform.settings.config import settings

# Correlation IDs are safe bounded opaque identifiers. Accept the same
# allow-list used by the outbox and auth-service so business/request IDs are
# preserved end-to-end instead of being replaced by a new UUID at the API edge.
_CORRELATION_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$")


def get_correlation_context(request: Request) -> tuple[str, str | None]:
    incoming = request.headers.get("x-correlation-id") or request.headers.get("x-request-id")
    if incoming and _CORRELATION_ID_RE.fullmatch(incoming.strip()):
        parent = request.headers.get("x-parent-correlation-id")
        return incoming.strip(), parent.strip() if parent and _CORRELATION_ID_RE.fullmatch(
            parent.strip()
        ) else None
    request_id = request.headers.get("x-request-id")
    if request_id and _CORRELATION_ID_RE.fullmatch(request_id.strip()):
        return request_id.strip(), None
    return new_correlation_id(), None


def set_response_correlation_headers(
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


class RequestLoggingMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        # Keep existing clients working while /api/v1 becomes canonical. Auth
        # traffic is owned by auth-service and is intentionally excluded.
        if request.scope["path"].startswith("/api/") and not request.scope["path"].startswith(
            ("/api/v1/", "/api/auth/")
        ):
            request.scope["path"] = "/api/v1" + request.scope["path"][4:]
            request.scope["raw_path"] = request.scope["path"].encode()
        request_id, parent_correlation_id = get_correlation_context(request)
        request.state.request_id = request_id
        request.state.parent_correlation_id = parent_correlation_id
        started = time.perf_counter()
        response: Any | None = None
        status_code = 500
        suppress_request_log = request.url.path.startswith("/api/v1/health")
        feedback_path = (
            request.url.path.startswith("/api/v1/feedback")
            or request.url.path.startswith("/api/v1/admin/feedback")
            or request.url.path.startswith("/api/v1/super-admin/feedback")
        )
        try:
            with observability_context(
                correlation_id=request_id,
                request_id=request_id,
                parent_correlation_id=parent_correlation_id,
            ):
                response = await call_next(request)
                status_code = response.status_code
                if request.url.path.startswith("/api/") and "cache-control" not in response.headers:
                    response.headers["Cache-Control"] = "private, no-store"
        finally:
            set_response_correlation_headers(response, request_id, parent_correlation_id)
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
                    user_agent=None if feedback_path else request.headers.get("user-agent"),
                    parent_correlation_id=parent_correlation_id,
                )
        return response


def register_middleware(app: FastAPI) -> None:
    app.add_middleware(RequestLoggingMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "Idempotency-Key",
            "X-Promotion-Consent-Epoch",
            "X-Correlation-ID",
            "X-Request-ID",
            "X-Parent-Correlation-ID",
        ],
    )
