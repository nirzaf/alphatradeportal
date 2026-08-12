"""Direct request-trace log lookup for active Super Admin operators."""
from datetime import datetime, timezone
import json
import re
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.routers.super_admin import _redact_value
from app.security.permissions import SuperAdmin
from app.services import audit_service

router = APIRouter(prefix="/api/v1/system", tags=["system"])
CORRELATION_ID_RE = re.compile(r"^[0-9a-fA-F-]{8,64}$")
SERVICE_NAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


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
    to_ns = int(date_to.timestamp() * 1_000_000_000) if date_to else int(datetime.now(tz=timezone.utc).timestamp() * 1_000_000_000)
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
    selector = f'service="{service}"' if service else "service=~\".+\""
    query = f"{{{selector}}} |~ \"{re.escape(correlation_id)}\""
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
            event = {
                "ts": ts,
                "service": stream.get("service"),
                "stream": dict(stream),
            }
            if isinstance(message, str):
                try:
                    parsed = json.loads(message)
                    if isinstance(parsed, dict):
                        event["message"] = parsed
                    else:
                        event["message"] = str(parsed)
                except Exception:
                    event["message"] = message
            else:
                event["message"] = str(message)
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
    timestamps = [timestamp for event in events if (timestamp := _to_datetime(event["ts"])) is not None]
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
            "duration_ms": None,
            "level": row.get("stream", {}).get("level") if isinstance(row.get("stream"), dict) else None,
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
        previous={"from": date_from.isoformat() if date_from else None, "to": date_to.isoformat() if date_to else None},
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
    return JSONResponse(content=payload, headers={"x-correlation-id": correlation_id, "x-request-id": correlation_id})
