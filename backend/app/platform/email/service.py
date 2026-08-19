from typing import Any

import httpx

from app.platform.settings.config import settings
from app.platform.observability.observability import log_event, request_headers
from app.platform.observability.redaction import redact_sensitive


async def send_business_mail(
    template: str,
    to: str,
    data: dict[str, Any],
    *,
    delivery_key: str | None = None,
) -> None:
    recipient_masked = to.split("@")[0][0:2] + "***" if to else ""
    log_event(action="email.provider_request", status=200, level="INFO", status_code=200, message="Business email send requested", template=template, recipient=recipient_masked, component="mail_service")
    async with httpx.AsyncClient(base_url=settings.auth_service_url, timeout=10.0) as client:
        headers = {"x-internal-mail-token": settings.internal_mail_token}
        headers.update(request_headers())
        if delivery_key:
            headers["x-delivery-key"] = delivery_key[:180]
        response = await client.post("/internal/mail/send", headers=headers, json={"template": template, "to": to, "data": data})
        response.raise_for_status()
    log_event(action="email.provider_response", status=200, level="INFO", status_code=response.status_code, message="Business email request accepted", template=template, component="mail_service", recipient=recipient_masked, payload=redact_sensitive(data))
