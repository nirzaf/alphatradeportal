from typing import Any
import httpx

from app.platform.settings.config import settings
from app.platform.observability.observability import log_event, request_headers
from app.platform.http.client import get_http_client


def mask_phone_number(phone: str) -> str:
    cleaned = phone.strip()
    if len(cleaned) <= 4:
        return "****"
    return cleaned[:4] + "****" + cleaned[-2:]


async def send_transactional_sms(
    to: str,
    message: str,
    purpose: str = "order-approval",
    *,
    delivery_key: str | None = None,
) -> None:
    """Dispatch a transactional SMS via the centralized auth-service Text.lk gateway."""
    recipient_masked = mask_phone_number(to)
    log_event(
        action="sms.provider_request",
        status=200,
        level="INFO",
        status_code=200,
        message="Transactional SMS send requested",
        recipient=recipient_masked,
        purpose=purpose,
        component="sms_service",
    )
    client = await get_http_client("auth-service", base_url=settings.auth_service_url, timeout=10.0)
    headers = {"x-internal-mail-token": settings.internal_mail_token}
    headers.update(request_headers())
    if delivery_key:
        headers["x-delivery-key"] = delivery_key[:180]
    response = await client.post(
        "/internal/sms/send",
        headers=headers,
        json={"to": to, "message": message, "purpose": purpose},
    )
    response.raise_for_status()

    log_event(
        action="sms.provider_response",
        status=200,
        level="INFO",
        status_code=response.status_code,
        message="Transactional SMS request accepted",
        purpose=purpose,
        component="sms_service",
        recipient=recipient_masked,
    )
