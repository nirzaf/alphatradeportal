"""Direct request-trace log lookup for active Super Admin operators."""

import json
import re
from datetime import datetime, timezone
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.router import _redact_value
from app.platform.auth.access import SuperAdmin
from app.platform.database.database import get_db
from app.platform.observability import audit as audit_service
from app.platform.settings.config import settings

router = APIRouter(prefix="/api/v1/system", tags=["system"])
CORRELATION_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$")
SERVICE_NAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


def _parse_message_payload(raw_message: object) -> tuple[Any, str | None, int | None, float | None]:
    if not isinstance(raw_message, str):
        return raw_message, None, None, None

    try:
        decoded = json.loads(raw_message)
    except Exception:
        return raw_message, None, None, None

    if not isinstance(decoded, dict):
        return decoded, None, None, None

    parsed_message = decoded.get("message", decoded)
    status_code = (
        parsed_message.get("status_code")
        if isinstance(parsed_message, dict)
        else decoded.get("status_code")
    )
    duration_ms = decoded.get("duration_ms")
    if duration_ms is None and isinstance(parsed_message, dict):
        duration_ms = parsed_message.get("duration_ms")
    if status_code is not None:
        try:
            status_code = int(status_code)
        except Exception:
            status_code = None
    if duration_ms is not None:
        try:
            duration_ms = float(duration_ms)
        except Exception:
            duration_ms = None
    return parsed_message, decoded.get("action"), status_code, duration_ms


def _safe_event_level(
    stream: dict[str, Any], parsed: object, status_code: int | None
) -> str | None:
    if isinstance(stream, dict):
        level = stream.get("level")
        if isinstance(level, str):
            return level.lower()
    if isinstance(parsed, dict):
        nested_level = parsed.get("level")
        if isinstance(nested_level, str):
            return nested_level.lower()
    if status_code is None:
        return None
    if status_code >= 500:
        return "error"
    if status_code >= 400:
        return "warn"
    return "info"


async def _query_loki(
    *,
    correlation_id: str,
    service: str | None,
    date_from: datetime | None,
    date_to: datetime | None,
    limit: int,
    direction: str,
) -> list[dict[str, Any]]:
    from_ns = int(date_from.timestamp() * 1_000_000_000) if date_from else None
    to_ns = (
        int(date_to.timestamp() * 1_000_000_000)
        if date_to
        else int(datetime.now(tz=timezone.utc).timestamp() * 1_000_000_000)
    )
    if not correlation_id:
        raise HTTPException(status_code=422, detail="CORRELATION_ID_REQUIRED")
    if not CORRELATION_ID_RE.fullmatch(correlation_id):
        raise HTTPException(status_code=422, detail="INVALID_CORRELATION_ID")
    if from_ns is not None and to_ns <= from_ns:
        raise HTTPException(status_code=422, detail="INVALID_LOG_WINDOW")
    window = to_ns - from_ns if from_ns is not None else 15 * 60 * 1_000_000_000
    if window > settings.loki_max_window_seconds * 1_000_000_000:
        raise HTTPException(status_code=422, detail="TIME_WINDOW_TOO_WIDE")

    if from_ns is None:
        from_ns = max(0, to_ns - min(window, settings.loki_max_window_seconds * 1_000_000_000))

    if service and not SERVICE_NAME_RE.fullmatch(service):
        raise HTTPException(status_code=422, detail="INVALID_SERVICE_FILTER")
    if direction not in {"FORWARD", "BACKWARD", "forward", "backward"}:
        raise HTTPException(status_code=422, detail="INVALID_DIRECTION")
    loki_direction = direction.upper()
    selector = f'service="{service}"' if service else 'service=~".+"'
    query = f'{{{selector}}} | json | correlation_id="{correlation_id}"'
    params = {
        "query": query,
        "start": from_ns,
        "end": to_ns,
        "limit": min(limit, settings.loki_max_limit),
        "direction": loki_direction,
    }
    headers = {"Accept": "application/json"}
    if settings.loki_basic_auth:
        headers["Authorization"] = f"Basic {settings.loki_basic_auth}"
    timeout = httpx.Timeout(timeout=settings.loki_request_timeout_seconds)
    url = f"{settings.loki_url.rstrip('/')}/loki/api/v1/query_range"
    try:
        try:
            client = httpx.AsyncClient(timeout=timeout)
        except TypeError:
            client = httpx.AsyncClient()
        async with client:
            try:
                response = await client.get(url, headers=headers, params=params, timeout=timeout)
            except TypeError:
                response = await client.get(url, headers=headers, params=params)
            response.raise_for_status()
            payload = response.json()
    except httpx.TimeoutException as exc:
        raise HTTPException(status_code=504, detail="LOG_QUERY_TIMEOUT") from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="LOG_QUERY_FAILED") from exc

    values = payload.get("data", {}).get("result", []) if isinstance(payload, dict) else []
    events: list[dict[str, Any]] = []
    for item in values:
        stream = item.get("stream") or {}
        for ts, message in item.get("values", []):
            if not ts:
                continue
            parsed_message, action, status_code, duration_ms = _parse_message_payload(message)
            event = {
                "ts": str(ts),
                "service": stream.get("service"),
                "action": action,
                "status_code": status_code,
                "duration_ms": duration_ms,
                "stream": dict(stream),
                "level": _safe_event_level(dict(stream), parsed_message, status_code),
            }
            event["message"] = parsed_message if parsed_message is not None else message
            events.append(event)
    reverse = loki_direction == "BACKWARD"
    events.sort(key=lambda event: int(event["ts"]), reverse=reverse)
    events = events[:limit]
    payload_bytes = len(json.dumps(events, ensure_ascii=False).encode("utf-8"))
    if payload_bytes > settings.loki_max_response_bytes:
        raise HTTPException(status_code=422, detail="LOG_RESPONSE_TOO_LARGE")
    return events


def _to_datetime(ts: str) -> datetime | None:
    try:
        return datetime.fromtimestamp(int(ts) / 1_000_000_000, tz=timezone.utc)
    except Exception:
        return None


def _trace_bounds(events: list[dict[str, Any]]) -> tuple[datetime | None, datetime | None]:
    timestamps = [
        timestamp for event in events if (timestamp := _to_datetime(event["ts"])) is not None
    ]
    return (
        min(timestamps) if timestamps else None,
        max(timestamps) if timestamps else None,
    )


@router.get("/logs/{correlation_id}")
async def system_logs_by_correlation(
    request: Request,
    _super_admin: SuperAdmin,
    db: Annotated[AsyncSession, Depends(get_db)],
    correlation_id: str,
    service: str | None = Query(default=None),
    date_from: datetime | None = Query(default=None, alias="from"),
    date_to: datetime | None = Query(default=None, alias="to"),
    limit: Annotated[int, Query(ge=1, le=1000)] = 200,
    direction: str = Query(default="BACKWARD"),
) -> JSONResponse:
    rows = await _query_loki(
        correlation_id=correlation_id,
        service=service,
        date_from=date_from,
        date_to=date_to,
        limit=limit,
        direction=direction,
    )
    events = [
        {
            "ts": row["ts"],
            "service": row.get("service"),
            "action": row.get("action"),
            "duration_ms": row.get("duration_ms"),
            "status_code": row.get("status_code"),
            "level": row.get("level")
            or (
                row.get("stream", {}).get("level") if isinstance(row.get("stream"), dict) else None
            ),
            "method": _redact_value(
                row.get("message", {}).get("method")
                if isinstance(row.get("message"), dict)
                else None
            ),
            "path": _redact_value(
                row.get("message", {}).get("path") if isinstance(row.get("message"), dict) else None
            ),
            "message": _redact_value(row.get("message")),
        }
        for row in rows
    ]
    first, last = _trace_bounds(events)
    await audit_service.record_event(
        db,
        event_type="super_admin_log_trace_query",
        actor_id=_super_admin.id,
        target_type="system_log",
        target_id=correlation_id,
        previous={
            "from": date_from.isoformat() if date_from else None,
            "to": date_to.isoformat() if date_to else None,
        },
        new={"count": len(events)},
        reason="System trace lookup",
        request_id=request.headers.get("x-correlation-id"),
        ip_address=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
    )
    payload = {
        "correlation_id": correlation_id,
        "count": len(events),
        "from": first.isoformat() if first else None,
        "to": last.isoformat() if last else None,
        "duration_ms": round((last - first).total_seconds() * 1000, 2) if first and last else 0,
        "events": events,
    }
    return JSONResponse(
        content=payload,
        headers={"x-correlation-id": correlation_id, "x-request-id": correlation_id},
    )
