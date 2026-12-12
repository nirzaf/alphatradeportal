"""Standard exception handlers for the FastAPI application."""

from typing import cast

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.types import ExceptionHandler

from app.platform.http.middleware import get_correlation_context
from app.platform.observability.observability import (
    exception_event,
    get_parent_correlation_id,
    log_event,
    new_correlation_id,
)


def _default_request_id(request: Request) -> str:
    return (
        request.state.request_id
        if hasattr(request.state, "request_id")
        else get_correlation_context(request)[0]
    )


async def validation_error_handler(request: Request, exc: RequestValidationError):
    """Shape Pydantic validation failures into the spec error envelope (§13)
    instead of FastAPI's default `{"detail": [...]}` list."""
    if request.url.path in {"/api/v1/buyer/pricing/quote", "/api/v1/super-admin/whatsapp"}:
        # The new quote contract never reflects invalid buyer selectors or values.
        return JSONResponse(
            status_code=422, content={"detail": "INPUT_INVALID", "code": "INPUT_INVALID"}
        )
    messages = []
    field_errors = []
    for err in exc.errors():
        location = ".".join(str(part) for part in err.get("loc", ()) if part != "body")
        field_errors.append(
            {
                "field": location,
                "message": str(err.get("msg", "invalid")),
                "code": err.get("type", "invalid"),
            }
        )
        messages.append(
            f"{location}: {err.get('msg', 'invalid')}"
            if location
            else str(err.get("msg", "invalid"))
        )
    request_id = (
        request.state.request_id
        if hasattr(request.state, "request_id")
        else _default_request_id(request)
    )
    parent_correlation_id = (
        getattr(request.state, "parent_correlation_id", None) or get_parent_correlation_id()
    )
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
            "code": "VALIDATION_ERROR",
            "errors": field_errors,
            "message": "; ".join(messages),
            "request_id": request_id,
        },
        headers={
            "x-correlation-id": request_id,
            "x-request-id": request_id,
            **(
                {"x-parent-correlation-id": request.state.parent_correlation_id}
                if hasattr(request.state, "parent_correlation_id")
                and request.state.parent_correlation_id
                else {}
            ),
        },
    )


async def http_error_handler(request: Request, exc: HTTPException):
    """Attach an actionable message and trace ID without changing legacy detail codes."""
    request_id = (
        request.state.request_id
        if hasattr(request.state, "request_id")
        else _default_request_id(request)
    )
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
        message = (
            str(raw_detail).replace("_", " ").title()
            if raw_detail
            else "The request could not be completed."
        )

    if 400 <= exc.status_code < 500:
        log_event(
            action="api.request.validation_error"
            if exc.status_code == 422
            else "api.request.client_error",
            status=exc.status_code,
            level="WARN",
            method=request.method,
            path=request.url.path,
            status_code=exc.status_code,
            message=message,
            request_id=request_id,
            user_agent=None
            if request.url.path.startswith(
                ("/api/v1/feedback", "/api/v1/admin/feedback", "/api/v1/super-admin/feedback")
            )
            else request.headers.get("user-agent"),
            component="http",
        )

    headers = dict(exc.headers or {})
    if hasattr(request.state, "parent_correlation_id") and request.state.parent_correlation_id:
        headers["x-parent-correlation-id"] = request.state.parent_correlation_id
    headers.update({"x-correlation-id": request_id, "x-request-id": request_id})
    content = {"detail": detail, "message": message, "request_id": request_id}
    if isinstance(raw_detail, dict) and (raw_detail.get("code") or raw_detail.get("detail")):
        content["code"] = raw_detail.get("code") or raw_detail.get("detail")
    if isinstance(raw_detail, str) and raw_detail.isupper() and " " not in raw_detail:
        content["code"] = raw_detail
    if isinstance(raw_detail, str) and raw_detail.isupper() and " " not in raw_detail:
        content["code"] = raw_detail
    if error_data is not None:
        content["data"] = error_data
    return JSONResponse(
        status_code=exc.status_code,
        content=content,
        headers=headers,
    )


async def unhandled_error_handler(request: Request, exc: Exception):
    """Return a safe JSON error through the CORS middleware.

    Keeping unhandled failures inside the normal response pipeline prevents a
    browser from misreporting an API failure as a cross-origin policy error.
    Details remain server-side and are never exposed to clients.
    """
    request_id = (
        request.state.request_id if hasattr(request.state, "request_id") else new_correlation_id()
    )
    parent_correlation_id = (
        getattr(request.state, "parent_correlation_id", None) or get_parent_correlation_id()
    )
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
            "code": "INTERNAL_SERVER_ERROR",
            "message": "The service could not complete the request. Please try again.",
            "request_id": request_id,
        },
        headers={
            "x-correlation-id": request_id,
            "x-request-id": request_id,
            **({"x-parent-correlation-id": parent_correlation_id} if parent_correlation_id else {}),
        },
    )


def register_exception_handlers(app: FastAPI) -> None:
    app.add_exception_handler(
        RequestValidationError, cast(ExceptionHandler, validation_error_handler)
    )
    app.add_exception_handler(HTTPException, cast(ExceptionHandler, http_error_handler))
    app.add_exception_handler(Exception, unhandled_error_handler)
