"""Private Meta token inspection. Only the finite result may leave this boundary."""

import asyncio
import json
from datetime import UTC, datetime
from http.client import HTTPSConnection
from typing import Any
from urllib.parse import urlencode

from .facebook_connection_health import FacebookConnectionHealth, HealthCheckState


def _read(version: str, path: str, bearer: str | None, params: dict[str, str]) -> tuple[int, dict]:
    # Meta requires input_token in the query. Keep it away from HTTPX hooks,
    # access logging, environment proxies, redirects and exception telemetry.
    client = HTTPSConnection("graph.facebook.com", timeout=7)
    client.set_debuglevel(0)
    try:
        headers = {"Accept": "application/json"}
        if bearer:
            headers["Authorization"] = "Bearer " + bearer
        client.request(
            "GET",
            f"/{version}/{path}?{urlencode(params)}",
            headers=headers,
        )
        response = client.getresponse()
        body = response.read(65537)
        if len(body) > 65536 or response.status >= 500 or response.status in (408, 429):
            return 503, {}
        data = json.loads(body)
        return response.status, data if isinstance(data, dict) else {}
    except Exception:
        # Never propagate exception text, request URLs, headers or response data.
        return 503, {}
    finally:
        client.close()


def _expiry(value: Any) -> datetime | None:
    if type(value) is int and 0 < value <= 253402300799:
        return datetime.fromtimestamp(value, UTC)
    return None


def _permission(data: dict, page_id: str) -> HealthCheckState:
    scopes = data.get("scopes")
    if not isinstance(scopes, list) or not all(isinstance(s, str) for s in scopes):
        return "unknown"
    if "pages_manage_posts" not in scopes:
        return "failed"
    granular = data.get("granular_scopes", [])
    if not isinstance(granular, list):
        return "unknown"
    for item in granular:
        if not isinstance(item, dict) or not isinstance(item.get("scope"), str):
            return "unknown"
        if item.get("scope") == "pages_manage_posts" and "target_ids" in item:
            targets = item["target_ids"]
            if not isinstance(targets, list) or not all(isinstance(t, str) for t in targets):
                return "unknown"
            if page_id not in targets:
                return "failed"
    return "passed"


def inspect_token(
    health: FacebookConnectionHealth, token: str, credentials: tuple[str, str], version: str
):
    checks = {check.key: check for check in health.checks}
    for check in checks.values():
        check.diagnostic_key = None
    app_id, secret = credentials
    code, payload = _read(version, "debug_token", f"{app_id}|{secret}", {"input_token": token})
    data = payload.get("data")
    if code != 200 or not isinstance(data, dict):
        # Auth errors here can concern the *app* credential, not the Page.
        health.status = "provider_unavailable"
        return health
    if isinstance(data.get("app_id"), str):
        checks["app_identity"].state = "passed" if data["app_id"] == app_id else "failed"
    if type(data.get("is_valid")) is bool:
        checks["token_validity"].state = "passed" if data["is_valid"] else "failed"
    if data.get("type") not in (None, "PAGE"):
        checks["page_identity"].state = "failed"
    if isinstance(data.get("profile_id"), str) and data["profile_id"] != health.page_id:
        checks["page_identity"].state = "failed"
    health.expires_at = _expiry(data.get("expires_at"))
    health.data_access_expires_at = _expiry(data.get("data_access_expires_at"))
    dates = [d for d in (health.expires_at, health.data_access_expires_at) if d]
    if dates:
        checks["expiry"].state = "failed" if min(dates) <= health.checked_at else "passed"
    if any(c.state == "failed" for c in checks.values()):
        health.status = "reconnect_required"
        return health
    checks["publish_permission"].state = _permission(data, health.page_id)
    code, page = _read(version, "me", token, {"fields": "id"})
    error = page.get("error")
    reason = error.get("code") if isinstance(error, dict) else None
    if code == 200 and isinstance(page.get("id"), str) and not error:
        checks["page_identity"].state = "passed" if page["id"] == health.page_id else "failed"
    elif code in (400, 401, 403) and reason in (190, 102):
        checks["token_validity"].state = "failed"
    elif code in (400, 403) and reason in (10, 200):
        checks["publish_permission"].state = "failed"
    elif checks["publish_permission"].state != "failed":
        health.status = "provider_unavailable"
        return health
    if checks["page_identity"].state == "failed" or checks["token_validity"].state == "failed":
        health.status = "reconnect_required"
    elif checks["publish_permission"].state == "failed":
        health.status = "permission_missing"
    elif all(c.state == "passed" for c in health.checks if c.key != "expiry"):
        health.status = "ready"
    return health


async def exchange_token(version: str, params: dict[str, str]) -> str:
    # The mandated code and long-lived exchanges also contain secrets in the URL.
    code, payload = await asyncio.to_thread(_read, version, "oauth/access_token", None, params)
    token = payload.get("access_token")
    if code != 200 or not isinstance(token, str) or not token or "error" in payload:
        raise RuntimeError("FACEBOOK_PROVIDER_RESPONSE_INVALID")
    return token
