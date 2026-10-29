from datetime import datetime

import httpx  # noqa: F401 - retained as the test/provider patch seam
from sqlalchemy import JSON, BigInteger, DateTime, Index, String, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base
from app.platform.http.client import get_http_client
from app.platform.observability.observability import log_event, request_headers
from app.platform.settings.config import settings


class AuthAuditLog(Base):
    __tablename__ = "auth_audit_logs"
    __table_args__ = (
        Index(
            "ux_auth_audit_session_operation",
            "auth_user_id",
            text("(metadata->>'operation_id')"),
            unique=True,
            postgresql_where=text("event_type='session_command'"),
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    auth_user_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    portal_user_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True, index=True)
    actor_user_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True, index=True)
    event_type: Mapped[str] = mapped_column(String(80), nullable=False)
    outcome: Mapped[str] = mapped_column(String(20), nullable=False)
    ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(512), nullable=True)
    metadata_json: Mapped[dict | None] = mapped_column("metadata", JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AuthAdminServiceError(RuntimeError):
    pass


async def invoke(auth_user_id: str, action: str, *, payload: dict | None = None) -> None:
    url = f"{settings.auth_service_url}/internal/auth/users/{auth_user_id}/{action}"
    headers = {
        "x-internal-auth-admin-token": settings.internal_auth_admin_token,
    }
    headers.update(request_headers())
    log_event(
        action="auth.admin.action.started",
        status=200,
        level="INFO",
        status_code=200,
        message="Auth service administrative action started",
        action_name=action,
        target_auth_user_id=auth_user_id,
        component="auth_admin_service",
    )
    client = await get_http_client("auth-admin", timeout=10.0)
    try:
        if payload is None:
            response = await client.post(url, headers=headers)
        else:
            response = await client.post(url, headers=headers, json=payload)
    except httpx.HTTPError as exc:
        raise AuthAdminServiceError("Authentication service action is unconfirmed") from exc
    if response.status_code >= 400:
        log_event(
            action="auth.admin.action.failed",
            status=500,
            level="ERROR",
            status_code=response.status_code,
            message="Auth service administrative action failed",
            action_name=action,
            target_auth_user_id=auth_user_id,
            error=f"{action} failed with status={response.status_code}",
            component="auth_admin_service",
        )
        raise AuthAdminServiceError("Authentication service action failed")
    log_event(
        action="auth.admin.action.completed",
        status=200,
        level="INFO",
        status_code=response.status_code,
        message="Auth service administrative action completed",
        action_name=action,
        target_auth_user_id=auth_user_id,
        component="auth_admin_service",
    )


async def revoke_sessions_batch(
    auth_user_ids: list[str], *, cutoffs: dict[str, str] | None = None
) -> None:
    if not auth_user_ids:
        return
    url = f"{settings.auth_service_url}/internal/auth/users/revoke-sessions"
    headers = {
        "x-internal-auth-admin-token": settings.internal_auth_admin_token,
    }
    headers.update(request_headers())
    log_event(
        action="auth.admin.sessions.revoke.started",
        status=200,
        level="INFO",
        status_code=200,
        message="Auth session revocation request started",
        component="auth_admin_service",
        target_count=len(auth_user_ids),
    )
    client = await get_http_client("auth-admin", timeout=10.0)
    response = await client.post(
        url,
        headers=headers,
        json={
            "authUserIds": auth_user_ids,
            **({"cutoffs": cutoffs} if cutoffs is not None else {}),
        },
    )
    if response.status_code >= 400:
        log_event(
            action="auth.admin.sessions.revoke.failed",
            status=500,
            level="ERROR",
            status_code=response.status_code,
            message="Auth session revocation request failed",
            component="auth_admin_service",
            target_count=len(auth_user_ids),
            error=f"revoke_sessions_batch failed status={response.status_code}",
        )
        raise AuthAdminServiceError("Authentication service batch action failed")
    log_event(
        action="auth.admin.sessions.revoke.completed",
        status=200,
        level="INFO",
        status_code=response.status_code,
        message="Auth sessions revoked",
        component="auth_admin_service",
        target_count=len(auth_user_ids),
    )
