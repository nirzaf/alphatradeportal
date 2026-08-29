import base64
import hashlib
import re
from typing import Any

from app.platform.http.client import get_http_client
from app.platform.observability.observability import log_event, request_headers
from app.platform.settings.config import settings
from app.platform.storage.object_storage import read_storage_object

_ATTACHMENT_FILENAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,189}$")
_MAX_MAIL_ATTACHMENT_BYTES = 1024 * 1024


async def _resolve_mail_attachments(
    data: dict[str, Any],
) -> tuple[dict[str, Any], list[dict[str, str]]]:
    template_data = dict(data)
    references = template_data.pop("_attachments", [])
    if not references:
        return template_data, []
    if not isinstance(references, list) or len(references) > 1:
        raise ValueError("MAIL_ATTACHMENT_INVALID")

    attachments: list[dict[str, str]] = []
    for reference in references:
        if not isinstance(reference, dict):
            raise ValueError("MAIL_ATTACHMENT_INVALID")
        bucket = reference.get("bucket")
        object_key = reference.get("objectKey")
        filename = reference.get("filename")
        content_type = reference.get("contentType")
        expected_size = reference.get("sizeBytes")
        expected_sha256 = reference.get("sha256")
        if (
            not isinstance(bucket, str)
            or bucket != settings.feedback_storage_bucket
            or not isinstance(object_key, str)
            or not object_key.startswith("feedback/")
            or not isinstance(filename, str)
            or not _ATTACHMENT_FILENAME_RE.fullmatch(filename)
            or content_type != "application/json"
            or not isinstance(expected_size, int)
            or not 0 < expected_size <= _MAX_MAIL_ATTACHMENT_BYTES
            or not isinstance(expected_sha256, str)
            or not re.fullmatch(r"[0-9a-f]{64}", expected_sha256)
        ):
            raise ValueError("MAIL_ATTACHMENT_INVALID")
        content, stored_content_type = await read_storage_object(
            object_key,
            bucket=bucket,
            max_bytes=_MAX_MAIL_ATTACHMENT_BYTES,
        )
        if (
            len(content) != expected_size
            or hashlib.sha256(content).hexdigest() != expected_sha256
            or stored_content_type not in {None, "application/json"}
        ):
            raise ValueError("MAIL_ATTACHMENT_INVALID")
        attachments.append(
            {
                "filename": filename,
                "contentType": "application/json",
                "contentBase64": base64.b64encode(content).decode("ascii"),
            }
        )
    return template_data, attachments


async def send_business_mail(
    template: str,
    to: str,
    data: dict[str, Any],
    *,
    delivery_key: str | None = None,
) -> None:
    template_data, attachments = await _resolve_mail_attachments(data)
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
    client = await get_http_client("auth-service", base_url=settings.auth_service_url, timeout=10.0)
    headers = {"x-internal-mail-token": settings.internal_mail_token}
    headers.update(request_headers())
    if delivery_key:
        headers["x-delivery-key"] = delivery_key[:180]
    response = await client.post(
        "/internal/mail/send",
        headers=headers,
        json={"template": template, "to": to, "data": template_data, "attachments": attachments},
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
        delivery_key=delivery_key[:180] if delivery_key else None,
    )
