"""Cloud API transport. Only the worker decides whether a message may be sent."""

import asyncio
import json
import re
from dataclasses import dataclass
from typing import Any, Literal
from urllib.parse import urlsplit
from uuid import UUID

import httpx

from app.platform.http.client import get_http_client
from app.platform.settings.config import Settings

from .schemas import (
    ButtonsMessage,
    FlowMessage,
    ImageMessage,
    ListMessage,
    OutboundMessage,
    TemplateMessage,
    TextMessage,
)

_GRAPH_ORIGIN = "https://graph.facebook.com"
_MAX_RESPONSE = 32 * 1024
_PROVIDER_ID = re.compile(r"wamid\.[A-Za-z0-9_+/=.-]{1,250}")
MetadataStatus = Literal[
    "not_configured",
    "not_verified",
    "reauthorization_required",
    "permission_missing",
    "provider_unavailable",
]


@dataclass(frozen=True, slots=True)
class SendResult:
    status: Literal["accepted", "confirmed_rejection", "unknown"]
    message_id: str | None = None
    error: str | None = None
    retry_after_seconds: int | None = None


def _payload(message: OutboundMessage, settings: Settings) -> dict[str, Any] | None:
    if isinstance(message, TextMessage):
        return {"type": "text", "text": {"body": message.body, "preview_url": False}}
    if isinstance(message, ImageMessage):
        try:
            url = urlsplit(message.link)
            allowed = (
                url.scheme == "https"
                and url.netloc == f"cdn.{settings.base_domain}"
                and url.path.startswith("/products/")
                and not (url.query or url.fragment)
                and re.fullmatch(r"/[A-Za-z0-9/_\-.]+", url.path)
                and not {".", ".."}.intersection(url.path.split("/"))
            )
        except ValueError:
            allowed = False
        if not allowed:
            return None
        return {"type": "image", "image": {"link": message.link, "caption": message.caption}}
    if isinstance(message, TemplateMessage):
        template: dict[str, Any] = {
            "name": message.name,
            "language": {"code": message.language},
        }
        if message.body_parameters:
            template["components"] = [
                {
                    "type": "body",
                    "parameters": [
                        {"type": "text", "text": value} for value in message.body_parameters
                    ],
                }
            ]
        return {"type": "template", "template": template}
    if isinstance(message, ButtonsMessage):
        action: dict[str, Any] = {
            "buttons": [
                {"type": "reply", "reply": button.model_dump()} for button in message.buttons
            ]
        }
        kind = "button"
    elif isinstance(message, ListMessage):
        action = {
            "button": message.button,
            "sections": [
                {"title": message.title, "rows": [row.model_dump() for row in message.rows]}
            ],
        }
        kind = "list"
    elif isinstance(message, FlowMessage) and settings.whatsapp_flows_enabled:
        action = {
            "name": "flow",
            "parameters": {
                "flow_message_version": "3",
                "flow_id": settings.whatsapp_flow_id,
                "flow_token": message.token,
                "flow_cta": message.cta,
                "flow_action": "data_exchange",
                "mode": "published",
            },
        }
        kind = "flow"
    else:
        return None
    return {
        "type": "interactive",
        "interactive": {"type": kind, "body": {"text": message.body}, "action": action},
    }


def _retry_after(value: str | None) -> int | None:
    if value and re.fullmatch(r"[0-9]{1,5}", value) and 1 <= int(value) <= 3600:
        return int(value)
    return None


async def _read_response(response: httpx.Response) -> dict:
    body = bytearray()
    async for chunk in response.aiter_bytes(chunk_size=4096):
        if len(body) + len(chunk) > _MAX_RESPONSE:
            return {}
        body.extend(chunk)
    try:
        payload = json.loads(body)
    except (ValueError, RecursionError):
        return {}
    return payload if isinstance(payload, dict) else {}


class WhatsAppProviderClient:
    """Attempt a single dispatch. A missing receipt never proves non-delivery."""

    def __init__(self, settings: Settings, *, test_client: httpx.AsyncClient | None = None):
        if test_client is not None and settings.environment.lower() != "test":
            raise ValueError("WhatsApp test transport requires the test environment")
        self.settings = settings
        self._test_client = test_client

    async def flow_evidence(self) -> tuple[dict, dict]:
        """Only the configured Flow and phone's registered public key; no preview URL."""
        s = self.settings
        if (
            not s.whatsapp_flow_configuration_valid
            or s.whatsapp_configuration_issue is not None
            or (s.environment.lower() == "test" and self._test_client is None)
        ):
            return {}, {}
        http = self._test_client or await get_http_client(
            "meta-whatsapp", timeout=httpx.Timeout(10.0, connect=4.0)
        )
        paths = [
            (
                s.whatsapp_flow_id,
                {
                    "fields": "id,status,validation_errors,json_version,data_api_version,endpoint_uri,whatsapp_business_account,"
                    + f"health_status.phone_number({s.whatsapp_phone_number_id})"
                },
            ),
            (s.whatsapp_phone_number_id + "/whatsapp_business_encryption", {}),
        ]
        results = []
        try:
            async with asyncio.timeout(12):
                for path, params in paths:
                    async with http.stream(
                        "GET",
                        f"{_GRAPH_ORIGIN}/{s.whatsapp_graph_api_version}/{path}",
                        params=params,
                        headers={
                            "Authorization": f"Bearer {s.whatsapp_access_token.get_secret_value()}"
                        },
                        follow_redirects=False,
                    ) as response:
                        if not response.is_success:
                            return {}, {}
                        results.append(await _read_response(response))
            return results[0], results[1]
        except (httpx.HTTPError, TimeoutError, ValueError):
            return {}, {}

    async def account_metadata(
        self, collection: Literal["phone_numbers", "message_templates"]
    ) -> tuple[MetadataStatus, list]:
        settings = self.settings
        if settings.whatsapp_configuration_issue is not None:
            return "not_configured", []
        if settings.environment.lower() == "test" and self._test_client is None:
            return "provider_unavailable", []
        if collection not in ("phone_numbers", "message_templates"):
            raise ValueError("Unsupported WhatsApp metadata collection")
        fields = (
            "id,display_phone_number"
            if collection == "phone_numbers"
            else "name,language,category,status,parameter_format,components"
        )
        client = self._test_client or await get_http_client(
            "meta-whatsapp", timeout=httpx.Timeout(15.0, connect=5.0)
        )
        url = f"{_GRAPH_ORIGIN}/{settings.whatsapp_graph_api_version}/{settings.whatsapp_waba_id}/{collection}"
        try:
            async with asyncio.timeout(15):
                params = {"fields": fields, "limit": "50"}
                items: list = []
                cursors: set[str] = set()
                for _ in range(4):
                    async with client.stream(
                        "GET",
                        url,
                        params=params,
                        headers={
                            "Authorization": f"Bearer {settings.whatsapp_access_token.get_secret_value()}"
                        },
                        follow_redirects=False,
                    ) as response:
                        payload = await _read_response(response)
                        error = payload.get("error")
                        code = error.get("code") if isinstance(error, dict) else None
                        if response.status_code == 401 or code == 190:
                            return "reauthorization_required", []
                        if response.status_code == 403 or code in (10, 200):
                            return "permission_missing", []
                        records = payload.get("data")
                        if (
                            not response.is_success
                            or error
                            or not isinstance(records, list)
                            or len(records) > 50
                        ):
                            break
                        items.extend(records)
                        paging = payload.get("paging", {})
                        if not isinstance(paging, dict):
                            break
                        if not paging.get("next"):
                            return "not_verified", items
                        # A partial result is not proof of absence. The next URL may
                        # contain a credential; never request, persist or log it.
                        curs = paging.get("cursors")
                        after = curs.get("after") if isinstance(curs, dict) else None
                        if (
                            not isinstance(after, str)
                            or not re.fullmatch(r"[A-Za-z0-9_+/=-]{1,512}", after)
                            or after in cursors
                        ):
                            break
                        cursors.add(after)
                        params["after"] = after
        except (httpx.HTTPError, TimeoutError):
            pass
        return "provider_unavailable", []

    async def send(
        self, recipient: str, message: OutboundMessage, *, attempt_id: UUID | None = None
    ) -> SendResult:
        settings = self.settings
        if not settings.whatsapp_recipient_allowed(recipient):
            return SendResult("confirmed_rejection", error="recipient_not_authorized")
        if settings.environment.lower() == "test" and self._test_client is None:
            return SendResult("confirmed_rejection", error="test_transport_required")
        body = _payload(message, settings)
        if body is None:
            return SendResult("confirmed_rejection", error="invalid_message")
        if attempt_id is not None:
            if not isinstance(attempt_id, UUID) or attempt_id.version != 4:
                return SendResult("confirmed_rejection", error="invalid_message")
            # Meta echoes this value on signed status callbacks. No phone, order,
            # capability or personal information; it is NOT a POST retry key.
            body["biz_opaque_callback_data"] = str(attempt_id)
        client = self._test_client or await get_http_client(
            "meta-whatsapp", timeout=httpx.Timeout(15.0, connect=5.0)
        )
        url = f"{_GRAPH_ORIGIN}/{settings.whatsapp_graph_api_version}/{settings.whatsapp_phone_number_id}/messages"
        try:
            async with (
                asyncio.timeout(15),
                client.stream(
                    "POST",
                    url,
                    headers={
                        "Authorization": f"Bearer {settings.whatsapp_access_token.get_secret_value()}"
                    },
                    json={
                        "messaging_product": "whatsapp",
                        "recipient_type": "individual",
                        "to": recipient[1:],
                        **body,
                    },
                    follow_redirects=False,
                ) as response,
            ):
                payload = await _read_response(response)
                return _classify(response, payload)
        except (httpx.HTTPError, TimeoutError):
            return SendResult("unknown", error="provider_unavailable")


def _classify(response: httpx.Response, payload: dict) -> SendResult:
    status = response.status_code
    if response.is_success:
        messages = payload.get("messages")
        if isinstance(messages, list) and len(messages) == 1 and isinstance(messages[0], dict):
            message_id = messages[0].get("id")
            if isinstance(message_id, str) and _PROVIDER_ID.fullmatch(message_id):
                return SendResult("accepted", message_id=message_id)
        return SendResult("unknown", error="provider_response_invalid")
    error = payload.get("error")
    if isinstance(error, dict) and type(error.get("code")) is int:
        code = error["code"]
        if status in {400, 401, 403} and (status in {401, 403} or code in {10, 190, 200}):
            return SendResult("confirmed_rejection", error="provider_authorization")
        if status == 429 or (status == 400 and code in {130429, 131048, 131056}):
            return SendResult(
                "confirmed_rejection",
                error="rate_limited",
                retry_after_seconds=_retry_after(response.headers.get("Retry-After")),
            )
        if status in {400, 404, 422}:
            return SendResult("confirmed_rejection", error="provider_rejected")
    return SendResult("unknown", error="publication_unconfirmed")
