import httpx

from app.platform.settings.config import settings
from app.platform.observability.observability import log_event, request_headers


class AuthAdminServiceError(RuntimeError):
    pass


async def invoke(auth_user_id: str, action: str) -> None:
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
    async with httpx.AsyncClient(timeout=10.0) as client:
        response = await client.post(url, headers=headers)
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


async def revoke_sessions_batch(auth_user_ids: list[str]) -> None:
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
    async with httpx.AsyncClient(timeout=10.0) as client:
        response = await client.post(
            url,
            headers=headers,
            json={"authUserIds": auth_user_ids},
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
