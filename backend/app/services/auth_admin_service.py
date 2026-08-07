import httpx

from app.config import settings


class AuthAdminServiceError(RuntimeError):
    pass


async def invoke(auth_user_id: str, action: str) -> None:
    url = f"{settings.auth_service_url}/internal/auth/users/{auth_user_id}/{action}"
    async with httpx.AsyncClient(timeout=10.0) as client:
        response = await client.post(url, headers={"x-internal-auth-admin-token": settings.internal_auth_admin_token})
    if response.status_code >= 400:
        raise AuthAdminServiceError("Authentication service action failed")
