from typing import Any

import httpx

from app.config import settings


async def send_business_mail(template: str, to: str, data: dict[str, Any]) -> None:
    async with httpx.AsyncClient(base_url=settings.auth_service_url, timeout=10.0) as client:
        response = await client.post(
            "/internal/mail/send",
            headers={"x-internal-mail-token": settings.internal_mail_token},
            json={"template": template, "to": to, "data": data},
        )
        response.raise_for_status()
