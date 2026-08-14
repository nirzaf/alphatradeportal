from typing import Any

import httpx

from app.config import settings
from app.security.observability import log_event, request_headers
from app.security.redaction import redact_sensitive


async def send_business_mail(template: str, to: str, data: dict[str, Any]) -> None:
    recipient_masked = to.split("@")[0][0:2] + "***" if to else ""
    log_event(
        action="email.provider_request",
        status=200,
        level="INFO",
        status_code=200,
        message="Business email send requested",
        template=template,
        recipient=recipient_masked,
        component="mail_service",
    )
    async with httpx.AsyncClient(base_url=settings.auth_service_url, timeout=10.0) as client:
        headers = {
            "x-internal-mail-token": settings.internal_mail_token,
        }
        headers.update(request_headers())
        response = await client.post(
            "/internal/mail/send",
            headers=headers,
            json={"template": template, "to": to, "data": data},
        )
        response.raise_for_status()
    log_event(
        action="email.provider_response",
        status=200,
        level="INFO",
        status_code=response.status_code,
        message="Business email request accepted",
        template=template,
        component="mail_service",
        recipient=recipient_masked,
        payload=redact_sensitive(data),
    )
