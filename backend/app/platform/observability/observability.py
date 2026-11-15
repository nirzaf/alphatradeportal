"""Shared structured observability helpers for FastAPI."""

from __future__ import annotations

import json
import logging
import time
import traceback
import uuid
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Iterator, Optional, cast

from app.platform.observability.redaction import redact_sensitive, redact_text
from app.platform.settings.config import settings


@dataclass(frozen=True)
class _LogContext:
    correlation_id: Optional[str]
    request_id: Optional[str]
    parent_correlation_id: Optional[str]
    user_id: Optional[str]


_CORRELATION_ID: ContextVar[Optional[str]] = ContextVar("alphatrade_correlation_id", default=None)
_REQUEST_ID: ContextVar[Optional[str]] = ContextVar("alphatrade_request_id", default=None)
_PARENT_CORRELATION_ID: ContextVar[Optional[str]] = ContextVar(
    "alphatrade_parent_correlation_id", default=None
)
_USER_ID: ContextVar[Optional[str]] = ContextVar("alphatrade_user_id", default=None)


logger = logging.getLogger("alphatrade")


def _normalize_level(level: str) -> int:
    normalized = level.strip().upper()
    return {
        "DEBUG": logging.DEBUG,
        "INFO": logging.INFO,
        "WARNING": logging.WARNING,
        "WARN": logging.WARNING,
        "ERROR": logging.ERROR,
        "CRITICAL": logging.CRITICAL,
    }.get(normalized, logging.INFO)


def _safe_level(level: str) -> int:
    return _normalize_level(level)


class _RedactAccessLogFilter(logging.Filter):
    """Uvicorn prints the raw request target, including signed invoice links."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple):
            record.args = tuple(
                redact_text(arg) if isinstance(arg, str) else arg for arg in record.args
            )
        return True


def configure_logging() -> None:
    """Configure the shared logger hierarchy used by observability helpers."""
    root_logger = logging.getLogger()
    root_level = _normalize_level(settings.log_level)
    root_logger.setLevel(root_level)
    logger.setLevel(root_level)
    access_logger = logging.getLogger("uvicorn.access")
    if not any(isinstance(item, _RedactAccessLogFilter) for item in access_logger.filters):
        access_logger.addFilter(_RedactAccessLogFilter())


def new_correlation_id() -> str:
    """Create a fresh correlation identifier."""
    return str(uuid.uuid4())


def set_context(
    *,
    correlation_id: Optional[str] = None,
    request_id: Optional[str] = None,
    parent_correlation_id: Optional[str] = None,
    user_id: Optional[str] = None,
) -> _LogContext:
    """Overwrite request context values for the current task."""
    active = get_context()
    next_correlation_id = correlation_id or active.correlation_id or new_correlation_id()
    next_request_id = request_id or active.request_id or next_correlation_id
    next_parent = parent_correlation_id or active.parent_correlation_id
    _CORRELATION_ID.set(next_correlation_id)
    _REQUEST_ID.set(next_request_id)
    _PARENT_CORRELATION_ID.set(next_parent)
    _USER_ID.set(user_id if user_id is not None else active.user_id)
    return _LogContext(
        correlation_id=next_correlation_id,
        request_id=next_request_id,
        parent_correlation_id=next_parent,
        user_id=active.user_id if user_id is None else user_id,
    )


def get_context() -> _LogContext:
    correlation_id = _CORRELATION_ID.get()
    request_id = _REQUEST_ID.get() or correlation_id
    parent_correlation_id = _PARENT_CORRELATION_ID.get()
    user_id = _USER_ID.get()
    return _LogContext(
        correlation_id=correlation_id,
        request_id=request_id,
        parent_correlation_id=parent_correlation_id,
        user_id=user_id,
    )


def get_correlation_id() -> Optional[str]:
    return _CORRELATION_ID.get()


def get_request_id() -> Optional[str]:
    return _REQUEST_ID.get()


def get_parent_correlation_id() -> Optional[str]:
    return _PARENT_CORRELATION_ID.get()


def get_user_id() -> Optional[str]:
    return _USER_ID.get()


def request_headers() -> dict[str, str]:
    """Return correlation headers for outbound service-to-service calls."""
    context = get_context()
    correlation_id = context.correlation_id or ""
    request_id = context.request_id or correlation_id
    headers: dict[str, str] = {}
    if correlation_id:
        headers["x-correlation-id"] = correlation_id
    if request_id:
        headers["x-request-id"] = request_id
    if context.parent_correlation_id:
        headers["x-parent-correlation-id"] = context.parent_correlation_id
    return headers


@contextmanager
def context(
    *,
    correlation_id: Optional[str] = None,
    request_id: Optional[str] = None,
    parent_correlation_id: Optional[str] = None,
    user_id: Optional[str] = None,
) -> Iterator[None]:
    """Temporarily set logging context for a request/job block."""
    previous = get_context()
    set_context(
        correlation_id=correlation_id or previous.correlation_id,
        request_id=request_id or previous.request_id,
        parent_correlation_id=parent_correlation_id
        if parent_correlation_id is not None
        else previous.parent_correlation_id,
        user_id=user_id,
    )
    try:
        yield
    finally:
        set_context(
            correlation_id=previous.correlation_id,
            request_id=previous.request_id,
            parent_correlation_id=previous.parent_correlation_id,
            user_id=previous.user_id,
        )


def _safe_error_payload(error: object) -> dict[str, Any]:
    if isinstance(error, BaseException):
        payload: dict[str, Any] = {
            "error_type": type(error).__name__,
            "error_message": redact_sensitive(str(error)),
        }
        if settings.environment != "production":
            payload["error_stack"] = "".join(traceback.format_exception(error)).strip()
        return payload
    return {
        "error_type": "error",
        "error_message": redact_sensitive(str(error)),
    }


def _build_payload(
    *,
    action: str,
    status: int,
    message: str,
    level: str,
    outcome: str,
    correlation_id: Optional[str] = None,
    request_id: Optional[str] = None,
    parent_correlation_id: Optional[str] = None,
    user_id: Optional[str] = None,
    method: str | None = None,
    path: str | None = None,
    status_code: int | None = None,
    duration_ms: float | None = None,
    component: str | None = None,
    error_type: str | None = None,
    **extra: object,
) -> dict[str, Any]:
    ctx = get_context()
    resolved_status_code = status_code if status_code is not None else status
    parent = (
        parent_correlation_id if parent_correlation_id is not None else ctx.parent_correlation_id
    )
    payload: dict[str, Any] = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "level": level.upper(),
        "service": "backend",
        "environment": settings.environment,
        "component": component or "backend",
        "correlation_id": correlation_id or ctx.correlation_id,
        "request_id": request_id or ctx.request_id,
        "action": action,
        "status": status,
        "status_code": resolved_status_code,
        "outcome": outcome,
        "message": message,
    }
    if parent:
        payload["parent_correlation_id"] = parent
    if user_id or ctx.user_id:
        payload["user_id"] = user_id or ctx.user_id
    if method is not None:
        payload["method"] = method
    if path is not None:
        payload["path"] = path
    if duration_ms is not None:
        payload["duration_ms"] = round(duration_ms, 2)
    if error_type is not None:
        payload["error_type"] = error_type
    for key, value in extra.items():
        if key == "message":
            continue
        if value is None:
            continue
        payload[key] = value
    return redact_sensitive(payload)


def log_event(
    *,
    action: str,
    status: int = 200,
    message: str = "",
    level: str = "INFO",
    outcome: str | None = None,
    status_code: int | None = None,
    component: str | None = None,
    user_id: str | None = None,
    request_id: str | None = None,
    correlation_id: str | None = None,
    parent_correlation_id: str | None = None,
    method: str | None = None,
    path: str | None = None,
    duration_ms: float | None = None,
    error: object | None = None,
    error_type: str | None = None,
    **extra: object,
) -> None:
    resolved_status_code = status_code if status_code is not None else status
    resolved_outcome = outcome or ("success" if resolved_status_code < 400 else "failure")
    payload = _build_payload(
        action=action,
        status=status,
        message=message,
        level=level,
        status_code=resolved_status_code,
        outcome=resolved_outcome,
        method=method,
        path=path,
        duration_ms=duration_ms,
        component=component,
        user_id=user_id,
        request_id=request_id,
        correlation_id=correlation_id,
        parent_correlation_id=parent_correlation_id,
        error_type=error_type,
        **extra,
    )
    if error is not None:
        payload.update(redact_sensitive(_safe_error_payload(error)))
    logger.log(_safe_level(level), json.dumps(payload, ensure_ascii=False))


def log_request(
    *,
    method: str,
    path: str,
    started_at: float,
    status_code: int,
    request_id: str | None,
    user_id: str | None = None,
    client_host: str | None = None,
    user_agent: str | None = None,
    tenant: str | None = None,
    role: str | None = None,
    parent_correlation_id: str | None = None,
) -> None:
    duration_ms = (time.perf_counter() - started_at) * 1000
    if status_code >= 500:
        level = "ERROR"
    elif status_code >= 400:
        level = "WARN"
    elif duration_ms >= settings.slow_request_threshold_ms:
        level = "WARN"
    else:
        level = (
            "DEBUG"
            if path
            in {"/api/health", "/api/health/live", "/api/health/ready", "/api/health/metrics"}
            else "INFO"
        )

    action = "api.request.completed"
    log_event(
        action=action,
        status=status_code,
        level=level,
        method=method,
        path=path,
        status_code=status_code,
        message=f"{method} {path}",
        component="http",
        user_id=user_id,
        request_id=request_id,
        parent_correlation_id=parent_correlation_id,
        duration_ms=duration_ms,
        client_host=client_host,
        user_agent=user_agent,
        tenant=tenant,
        role=role,
        slow_request_threshold_ms=settings.slow_request_threshold_ms if level == "WARN" else None,
    )


def exception_event(
    action: str,
    error: BaseException,
    *,
    status_code: int,
    method: str,
    path: str,
    request_id: str | None,
    correlation_id: str | None = None,
    parent_correlation_id: str | None = None,
) -> None:
    log_event(
        action=action,
        status=status_code,
        level="ERROR",
        method=method,
        path=path,
        status_code=status_code,
        message="Unhandled exception",
        outcome="failure",
        request_id=request_id,
        correlation_id=correlation_id,
        parent_correlation_id=parent_correlation_id,
        error=error,
        error_type=type(error).__name__,
        component="request_exception",
    )


def trace_event(
    action: str,
    *,
    message: str,
    status_code: int = 200,
    outcome: str | None = None,
    **extra: object,
) -> None:
    """Emit a compact business-event log entry for auditability."""
    resolved_outcome = outcome or ("success" if status_code < 400 else "failure")
    log_event(
        action=action,
        status=status_code,
        message=message,
        status_code=status_code,
        level="INFO" if status_code < 400 else "WARN",
        outcome=resolved_outcome,
        **cast(dict[str, Any], extra),
    )
