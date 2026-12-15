"""Super Admin controls. All mutations require a live elevated Super Admin session."""

import csv
import json
import re
from collections.abc import Sequence
from datetime import date, datetime, timedelta, timezone
from io import StringIO
from typing import Annotated, Any, AsyncIterator, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import String, and_, delete, func, literal_column, or_, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.access_models import AccessRole, UserPermissionOverride
from app.modules.administration.access_schemas import RevokeSessionCommand, SessionActionOut
from app.modules.administration.access_service import authorize_security_actor, ensure_version
from app.modules.administration.audit_log_access import audit_log_access as _audit_log_access
from app.modules.administration.database_inspector import get_entity, inspect_records, list_entities
from app.modules.administration.runtime_settings import (
    SETTING_DEFAULTS,
    SETTING_VALIDATORS,
    SystemSetting,
    get_values,
    invalidate_settings_cache,
)
from app.modules.administration.schemas import (
    AuditLogOut,
    BulkStatusRequest,
    DatabaseEntityListOut,
    DatabaseEntityOut,
    DatabaseRecordListOut,
    DatabaseRecordOut,
    ImageEnhancementAuditListOut,
    ImageEnhancementReprocessRequest,
    ImageEnhancementUsageOut,
    LogEntryOut,
    LogQueryOut,
    LogSourceOut,
    OrderDecisionOverride,
    ReasonRequest,
    RoleRequest,
    SessionRevokeRequest,
    SettingPatch,
    StatusRequest,
    SuperAdminUserList,
    SuperAdminUserOut,
)
from app.modules.administration.user_security_service import (
    credential_security_bridge,
    session_bridge,
)
from app.modules.buyers.public import (
    BuyerLifecycleError,
    User,
    revoke_buyer_sessions_after_commit,
    transition_buyer_account,
)
from app.modules.catalog.public import (
    Product,
    ProductImage,
    ProductImageEnhancement,
    ProductImageJob,
    enqueue_product_images,
)
from app.modules.media.public import MediaAsset, MediaAssetJob
from app.modules.notifications.public import EmailOutbox, SmsOutbox
from app.modules.orders.public import (
    ORDER_STATUSES,
    Order,
    OrderOverrideError,
    override_decision,
)
from app.platform.auth.access import RecentSuperAdmin, SuperAdmin
from app.platform.auth.admin_client import (
    AuthAdminServiceError,
    AuthAuditLog,
    revoke_sessions_batch,
)
from app.platform.auth.admin_client import (
    invoke as auth_invoke,
)
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.auth.policy import current_policy, policy_lock
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.database.search import LIKE_ESCAPE, SEARCH_MAX_LENGTH, contains_pattern
from app.platform.observability import audit as audit_service
from app.platform.observability.audit import AuditEvent
from app.platform.observability.observability import log_event
from app.platform.observability.redaction import redact_sensitive
from app.platform.settings.config import settings
from app.platform.settings.runtime_values import (
    get_image_provider_api_key,
    image_provider_auth_configured,
)
from app.platform.settings.secrets import encrypt_secret
from app.platform.storage.image_processing import ImageEnhancementError
from app.platform.storage.image_provenance import (
    MODEL_VERIFICATION_MISMATCH,
    MODEL_VERIFICATION_PENDING,
    MODEL_VERIFICATION_UNVERIFIED,
    MODEL_VERIFICATION_VERIFIED,
    verification_methods_for_job,
)

router = APIRouter(prefix="/api/v1/super-admin", tags=["super-admin"])


def _order_search_document():
    empty = literal_column("''")
    separator = literal_column("' '")
    return (
        func.coalesce(Order.order_number, empty)
        + separator
        + func.coalesce(Order.business_name, empty)
        + separator
        + func.coalesce(Order.contact_name, empty)
        + separator
        + func.coalesce(Order.po_reference, empty)
    )


SUPER_ADMIN_LOCK_ID = 821_034_117


def _require_confirmation(actual: str, *expected: str) -> None:
    normalized = actual.strip().casefold()
    if normalized not in {value.strip().casefold() for value in expected}:
        raise HTTPException(status_code=422, detail="CONFIRMATION_MISMATCH")


SENSITIVE_KEYS = (
    "password",
    "token",
    "tokens",
    "api_token",
    "secret",
    "otp",
    "authorization",
    "cookie",
    "set-cookie",
)


def _safe_csv_cell(value: object) -> str:
    rendered = "" if value is None else str(value)
    return f"'{rendered}" if rendered.startswith(("=", "+", "-", "@", "\t", "\r")) else rendered


def _redact_value(value: object) -> object:
    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for key, item in value.items():
            lower = str(key).strip().lower()
            if any(secret in lower for secret in SENSITIVE_KEYS):
                cleaned[str(key)] = "[redacted]"
            else:
                cleaned[str(key)] = _redact_value(item)
        return cleaned
    if isinstance(value, list):
        return [_redact_value(item) for item in value]
    if isinstance(value, str):
        redacted = value
        for secret in SENSITIVE_KEYS:
            redacted = re.sub(
                rf"(?i)({re.escape(secret)}\s*[:=]\s*)([^\s,;]+)",
                r"\1[redacted]",
                redacted,
            )
        return redacted
    return value


def _to_request_id(request: Request) -> str:
    return (
        request.headers.get("x-correlation-id") or request.headers.get("x-request-id") or "unknown"
    )


async def _audit_endpoint_query(
    db: AsyncSession,
    actor: int,
    event: str,
    request: Request,
    *,
    outcome: str,
    metadata: dict[str, Any] | None = None,
) -> None:
    metadata = dict(metadata or {})
    _audit_log_access(
        db, actor_id=actor, event=event, outcome=outcome, request=request, metadata=metadata
    )
    await audit_service.record_event(
        db,
        event_type=event,
        actor_id=actor,
        target_type="log_query",
        reason="Super admin log endpoint usage",
        request_id=_to_request_id(request),
        ip_address=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
    )


def _safe_parse_loki_datetime(value: datetime | None) -> int | None:
    if value is None:
        return None
    normalized = (
        value.replace(tzinfo=timezone.utc)
        if value.tzinfo is None
        else value.astimezone(timezone.utc)
    )
    return int(normalized.timestamp() * 1_000_000_000)


def _utc_datetime(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return (
        value.replace(tzinfo=timezone.utc)
        if value.tzinfo is None
        else value.astimezone(timezone.utc)
    )


def _build_loki_query(service: str | None, level: str | None, query: str | None) -> str:
    label_pattern = re.compile(r"^[A-Za-z0-9_.:/-]+$")
    if service and not label_pattern.fullmatch(service):
        raise HTTPException(status_code=422, detail="INVALID_LOG_SERVICE")
    if level and not label_pattern.fullmatch(level):
        raise HTTPException(status_code=422, detail="INVALID_LOG_LEVEL")
    selectors: list[str] = []
    if service:
        selectors.append(f'service="{service}"')
    if level:
        selectors.append(f'level="{level}"')
    selector = "{" + ",".join(selectors) + "}" if selectors else '{service=~".+"}'
    if query:
        escaped = query.replace("\\", "\\\\").replace('"', '\\"')
        return f'{selector} |= "{escaped}"'
    return selector


def _enforce_log_window_limit(from_ts: int | None, to_ts: int | None) -> None:
    now_ns = int(datetime.now(tz=timezone.utc).timestamp() * 1_000_000_000)
    start_ns = (
        from_ts
        if from_ts is not None
        else (now_ns - settings.loki_max_window_seconds * 1_000_000_000)
    )
    end_ns = to_ts if to_ts is not None else now_ns
    if end_ns <= start_ns:
        raise HTTPException(status_code=422, detail="INVALID_LOG_WINDOW")
    if (end_ns - start_ns) > settings.loki_max_window_seconds * 1_000_000_000:
        raise HTTPException(status_code=422, detail="TIME_WINDOW_TOO_WIDE")


def _normalize_loki_row(result: dict[str, Any], index: int) -> LogEntryOut:
    stream = result.get("stream", {})
    values = result.get("values", [])
    if not values:
        raise ValueError("No value")
    _, raw = values[index]
    message = raw
    extracted_labels: dict[str, str] = {}
    try:
        as_json = json.loads(raw)
        if isinstance(as_json, dict):
            nested_message = as_json.get("message")
            correlation_id = as_json.get("correlation_id")
            if not correlation_id and isinstance(nested_message, dict):
                correlation_id = nested_message.get("correlation_id") or nested_message.get(
                    "request_id"
                )
            if isinstance(correlation_id, str) and correlation_id:
                extracted_labels["correlation_id"] = correlation_id
            message = json.dumps(
                _redact_value(nested_message if nested_message is not None else as_json),
                ensure_ascii=False,
            )
        else:
            message = str(_redact_value(as_json))
    except Exception:
        message = _redact_value(raw) if isinstance(raw, str) else str(raw)
    if not isinstance(message, str):
        message = str(message)
    return LogEntryOut(
        ts=values[index][0],
        service=stream.get("service") if isinstance(stream, dict) else None,
        level=stream.get("level") if isinstance(stream, dict) else None,
        message=str(_redact_value(message)) if isinstance(message, str) else str(message),
        labels={
            **(
                {str(key): str(_redact_value(value)) for key, value in stream.items()}
                if isinstance(stream, dict)
                else {}
            ),
            **extracted_labels,
        },
    )


def _estimate_log_payload_size(logs: list[LogEntryOut]) -> int:
    return len(json.dumps([log.model_dump() for log in logs], separators=(",", ":")))


async def _query_loki(
    *,
    service: str | None = None,
    level: str | None = None,
    query: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    limit: int,
) -> list[LogEntryOut]:
    if limit > settings.loki_max_limit:
        raise HTTPException(status_code=422, detail="LOG_LIMIT_EXCEEDED")
    if query and len(query) > 400:
        raise HTTPException(status_code=422, detail="LOG_QUERY_TOO_LONG")

    from_ns = _safe_parse_loki_datetime(date_from)
    to_ns = _safe_parse_loki_datetime(date_to)
    _enforce_log_window_limit(from_ns, to_ns)
    to_ns = _safe_parse_loki_datetime(date_to)
    if to_ns is None:
        to_ns = int(datetime.now(tz=timezone.utc).timestamp() * 1_000_000_000)
    if from_ns is None:
        from_ns = max(
            to_ns - (3_600_000_000_000),
            to_ns - settings.loki_max_window_seconds * 1_000_000_000,
        )

    if to_ns - from_ns < 1_000:
        raise HTTPException(status_code=422, detail="INVALID_LOG_WINDOW")

    loki_query = _build_loki_query(service, level, query)
    params = {
        "query": loki_query or "{}",
        "start": from_ns,
        "end": to_ns,
        "limit": limit,
        "direction": "BACKWARD",
    }
    headers = {"Accept": "application/json"}
    if settings.loki_basic_auth:
        headers["Authorization"] = f"Basic {settings.loki_basic_auth}"

    timeout = httpx.Timeout(timeout=settings.loki_request_timeout_seconds)
    url = f"{settings.loki_url.rstrip('/')}/loki/api/v1/query_range"
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.get(url, headers=headers, params=params)
            response.raise_for_status()
            payload = response.json()
    except httpx.TimeoutException:
        raise HTTPException(status_code=504, detail="LOG_QUERY_TIMEOUT")
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="LOG_QUERY_FAILED") from exc

    values = payload.get("data", {}).get("result", [])
    rows: list[LogEntryOut] = []
    try:
        for item in values:
            value_pairs = item.get("values", [])
            for index in range(len(value_pairs)):
                row = _normalize_loki_row(item, index)
                rows.append(row)
                if len(rows) >= limit:
                    break
    except Exception as exc:
        raise HTTPException(status_code=502, detail="LOG_PAYLOAD_PARSE_ERROR") from exc

    estimated = _estimate_log_payload_size(rows)
    if estimated > settings.loki_max_response_bytes:
        raise HTTPException(status_code=422, detail="LOG_RESPONSE_TOO_LARGE")
    return rows


@router.get("/database/entities", response_model=DatabaseEntityListOut)
async def database_entities(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    super_admin: SuperAdmin,
) -> DatabaseEntityListOut:
    entities = [
        DatabaseEntityOut(
            key=entity.key,
            fields=list(entity.fields),
            searchFields=list(entity.search_fields),
            filterFields=list(entity.filter_fields),
            sortFields=list(entity.sort_fields),
            defaultSort=entity.default_sort,
            actions=list(entity.actions),
        )
        for entity in list_entities()
    ]
    await _audit_endpoint_query(
        db,
        super_admin.id,
        "super_admin_database_entities_viewed",
        request,
        outcome="success",
        metadata={"entity_count": len(entities)},
    )
    return DatabaseEntityListOut(entities=entities)


@router.get("/database/entities/{entity_key}/records", response_model=DatabaseRecordListOut)
async def database_records(
    entity_key: str,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    super_admin: SuperAdmin,
    page: Annotated[int, Query(ge=1)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    search: Annotated[str | None, Query(max_length=190)] = None,
    filter_field: Annotated[str | None, Query(max_length=80)] = None,
    filter_value: Annotated[str | None, Query(max_length=500)] = None,
    sort: Annotated[str | None, Query(max_length=80)] = None,
    direction: Literal["asc", "desc"] = "desc",
) -> DatabaseRecordListOut:
    entity = get_entity(entity_key)
    if entity is None:
        raise HTTPException(status_code=404, detail="DATABASE_ENTITY_NOT_FOUND")
    if bool(filter_field) != (filter_value is not None):
        raise HTTPException(status_code=422, detail="DATABASE_FILTER_INCOMPLETE")
    if filter_field and filter_field not in entity.filter_fields:
        raise HTTPException(status_code=422, detail="DATABASE_FILTER_NOT_ALLOWED")
    if sort and sort not in entity.sort_fields:
        raise HTTPException(status_code=422, detail="DATABASE_SORT_NOT_ALLOWED")
    if search and not entity.search_fields:
        raise HTTPException(status_code=422, detail="DATABASE_SEARCH_NOT_SUPPORTED")
    try:
        items, total_count = await inspect_records(
            entity,
            page=page,
            limit=limit,
            search=search,
            filter_field=filter_field,
            filter_value=filter_value,
            sort=sort,
            direction=direction,
        )
    except SQLAlchemyError as exc:
        raise HTTPException(status_code=503, detail="DATABASE_INSPECTION_UNAVAILABLE") from exc
    await _audit_endpoint_query(
        db,
        super_admin.id,
        "super_admin_database_records_viewed",
        request,
        outcome="success",
        metadata={
            "entity": entity.key,
            "page": page,
            "limit": limit,
            "search": bool(search),
            "filter_field": filter_field,
            "sort": sort or entity.default_sort,
            "direction": direction,
            "result_count": len(items),
        },
    )
    return DatabaseRecordListOut(
        entity=entity.key,
        page=page,
        limit=limit,
        totalCount=total_count,
        nextPage=page + 1 if page * limit < total_count else None,
        items=[DatabaseRecordOut.model_validate(item) for item in items],
    )


async def _lock_super_admin_changes(
    db: AsyncSession, *, actor_id: int | None = None, target_ids: list[int] | None = None
) -> None:
    # Policy serialization precedes the retained last-Super-Admin lock and
    # ascending profile locks. No provider call occurs before these commit.
    await policy_lock(db, exclusive=True)
    await db.execute(
        text("SELECT pg_advisory_xact_lock(:lock_id)"), {"lock_id": SUPER_ADMIN_LOCK_ID}
    )
    if actor_id is not None:
        identity = db.info.get("request_identity")
        if not isinstance(identity, dict):
            raise HTTPException(status_code=503, detail="ACCESS_CONTEXT_REQUIRED")
        users = list(
            (
                await db.execute(
                    select(User)
                    .where(User.id.in_(sorted({actor_id, *(target_ids or [])})))
                    .order_by(User.id)
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            ).scalars()
        )
        actor = next((user for user in users if user.id == actor_id), None)
        await authorize_security_actor(actor, identity, db, recent=True, super_only=True)


async def _get_user(db: AsyncSession, user_id: int) -> User:
    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    return user


async def _active_super_admin_count(db: AsyncSession) -> int:
    return (
        await db.execute(
            select(func.count())
            .select_from(User)
            .where(User.role == "super_admin", User.status == "active")
        )
    ).scalar_one()


async def _guard_target(
    actor: AuthenticatedUser, target: User, db: AsyncSession, action: str
) -> None:
    if actor.id == target.id and action in {"disable", "demote", "mfa_reset"}:
        raise HTTPException(status_code=409, detail="SUPER_ADMIN_SELF_ACTION_FORBIDDEN")
    if (
        target.role == "super_admin"
        and target.status == "active"
        and action in {"disable", "demote"}
        and await _active_super_admin_count(db) <= 1
    ):
        raise HTTPException(status_code=409, detail="LAST_SUPER_ADMIN_PROTECTED")


async def _require_user_confirmation(db: AsyncSession, target: User, actual: str) -> None:
    values = [f"USER {target.id}"]
    if target.email:
        values.append(target.email)
    normalized = actual.strip().casefold()
    if normalized in {value.casefold() for value in values}:
        return
    if target.auth_user_id:
        try:
            auth_email = await db.scalar(
                text("SELECT email FROM auth_users WHERE id=:auth_user_id"),
                {"auth_user_id": target.auth_user_id},
            )
        except SQLAlchemyError as exc:
            # Integration test databases and some deployment environments expose only
            # portal tables under the backend connection; confirmation can still
            # proceed using portal records.
            if 'relation "auth_users" does not exist' not in str(exc):
                raise
        else:
            if auth_email:
                values.append(str(auth_email))
    _require_confirmation(actual, *values)


async def _revoke_sessions_after_status_commit(
    target: User,
    *,
    request_id: str | None,
) -> str:
    """Best-effort defense in depth after portal status is authoritative."""
    if not target.auth_user_id:
        return "not_required"
    try:
        if target.sessions_valid_after is None:
            raise AuthAdminServiceError("Captured cutoff missing")
        await auth_invoke(
            target.auth_user_id,
            "revoke-sessions",
            payload={"cutoff": target.sessions_valid_after.isoformat()},
        )
    except (AuthAdminServiceError, httpx.HTTPError) as exc:
        log_event(
            action="account.sessions.revoke_failed",
            status=502,
            level="ERROR",
            status_code=502,
            message="Sessions could not be revoked after account restriction",
            target_user_id=target.id,
            request_id=request_id,
            error_type=type(exc).__name__,
        )
        return "cleanup_pending"
    return "success"


@router.get("/users", response_model=SuperAdminUserList)
async def list_users(
    db: Annotated[AsyncSession, Depends(get_db)],
    _super_admin: SuperAdmin,
    page: Annotated[int, Query(ge=1)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    search: Annotated[str | None, Query(max_length=190)] = None,
    role: Annotated[str | None, Query()] = None,
    account_status: Annotated[str | None, Query(alias="status")] = None,
) -> SuperAdminUserList:
    conditions = []
    params: dict[str, Any] = {"limit": limit, "offset": (page - 1) * limit}
    if search:
        conditions.append(
            "(a.email ILIKE :search ESCAPE '\\' OR COALESCE(a.phone_number,'') ILIKE :search ESCAPE '\\'"
            " OR COALESCE(p.contact_name,'') ILIKE :search ESCAPE '\\'"
            " OR COALESCE(p.business_name,'') ILIKE :search ESCAPE '\\')"
        )
        params["search"] = contains_pattern(search.strip())
    if role:
        conditions.append("p.role = :role")
        params["role"] = role
    if account_status:
        conditions.append("p.status = :account_status")
        params["account_status"] = account_status
    where = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    base = f"""
      FROM auth_users a
      LEFT JOIN portal_users p ON p.auth_user_id = a.id
      LEFT JOIN (
        SELECT sessions.user_id, COUNT(*) AS session_count,
          COUNT(*) FILTER (WHERE sessions.expires_at>NOW() AND (profile.sessions_valid_after IS NULL OR sessions.created_at>profile.sessions_valid_after)) AS active_session_count
        FROM auth_sessions sessions LEFT JOIN portal_users profile ON profile.auth_user_id=sessions.user_id
        GROUP BY sessions.user_id
      ) s ON s.user_id = a.id
      {where}
    """
    total = (await db.execute(text(f"SELECT COUNT(*) {base}"), params)).scalar_one()
    rows = (
        (
            await db.execute(
                text(f"""
      SELECT p.id, a.id AS auth_user_id,
             CASE WHEN a.email LIKE '%@phone.invalid' THEN NULL ELSE a.email END AS email,
             COALESCE(NULLIF(p.contact_name,''), CASE WHEN p.role <> 'buyer' THEN NULLIF(a.name,'') END, '#' || p.id::text, '—') AS name,
             p.business_name, p.role, p.status, p.status_reason, p.status_changed_at, p.access_version,
             COALESCE(a.email_verified,false) AS email_verified,
             COALESCE(a."twoFactorEnabled",false) AS mfa_enabled, COALESCE(s.session_count,0) AS session_count,
             COALESCE(s.active_session_count,0) AS active_session_count,
             CASE WHEN p.role IN ('admin','catalog_staff','super_admin') THEN 'email_otp' WHEN p.role='buyer' THEN 'buyer_login' ELSE NULL END AS verification_method,
             NOW() AS sessions_as_of,
             p.last_active_at
      {base}
      ORDER BY COALESCE(p.last_active_at, p.created_at, a.created_at) DESC, a.id DESC
      LIMIT :limit OFFSET :offset
    """),
                params,
            )
        )
        .mappings()
        .all()
    )
    items = [SuperAdminUserOut(**dict(row)) for row in rows]
    return SuperAdminUserList(
        items=items,
        page=page,
        limit=limit,
        totalCount=total,
        nextPage=page + 1 if page * limit < total else None,
    )


@router.patch("/users/{user_id}/status")
async def update_user_status(
    user_id: int,
    body: StatusRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> dict[str, Any]:
    await _lock_super_admin_changes(db, actor_id=super_admin.id, target_ids=[user_id])
    target = (
        await db.execute(select(User).where(User.id == user_id).with_for_update())
    ).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")
    if body.expected_version is not None:
        ensure_version(target.access_version, body.expected_version)
    await _require_user_confirmation(db, target, body.confirmation)
    request_id = request.headers.get("x-request-id")
    if target.role == "buyer":
        try:
            transition = await transition_buyer_account(
                db,
                buyer=target,
                to_status=body.status,
                actor_id=super_admin.id,
                actor_role="super_admin",
                reason=body.reason,
                request_id=request_id,
                ip_address=request.client.host if request.client else None,
            )
        except BuyerLifecycleError as error:
            status_code = 422 if error.code.startswith("BUYER_STATUS_REASON") else 409
            raise HTTPException(status_code=status_code, detail=error.code) from error
        await db.commit()
        cleanup = await revoke_buyer_sessions_after_commit(
            transition,
            buyer_id=target.id,
            request_id=request_id,
        )
        return {"ok": True, "cleanup_status": cleanup}

    if body.status == "rejected":
        raise HTTPException(status_code=422, detail="REJECTED_STATUS_IS_BUYER_ONLY")
    if body.status in {"suspended", "disabled"}:
        await _guard_target(super_admin, target, db, "disable")
    previous = target.status
    if previous == body.status:
        return {"ok": True}
    target.status = body.status
    target.status_reason = body.reason.strip() if body.status in {"suspended", "disabled"} else None
    cutoff = (await db.execute(select(func.clock_timestamp()))).scalar_one()
    target.status_changed_at = cutoff
    target.sessions_valid_after = cutoff
    target.access_version = (target.access_version or 1) + 1
    if body.status == "active" and target.role in {"admin", "catalog_staff"}:
        if not (await current_policy(target, db, refresh=True))["result"].valid:
            raise HTTPException(status_code=409, detail="ACCESS_POLICY_INVALID")
    await audit_service.record_event(
        db,
        event_type="super_admin_user_status_changed",
        actor_id=super_admin.id,
        target_type="portal_user",
        target_id=target.id,
        previous={"status": previous},
        new={"status": body.status},
        reason=body.reason,
        request_id=request_id,
        ip_address=request.client.host if request.client else None,
    )
    db.add(
        AuthAuditLog(
            auth_user_id=target.auth_user_id,
            portal_user_id=target.id,
            actor_user_id=super_admin.id,
            event_type="super_admin_status_changed",
            outcome="success",
            metadata_json=redact_sensitive(
                {
                    "previous_status": previous,
                    "status": body.status,
                    "reason": body.reason,
                }
            ),
        )
    )
    await db.commit()
    cleanup = await _revoke_sessions_after_status_commit(target, request_id=request_id)
    return {"ok": True, "cleanup_status": cleanup}


@router.post("/users/{user_id}/mfa-reset")
async def reset_user_mfa(
    user_id: int,
    body: ReasonRequest,
    request: Request,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> dict[str, Any]:
    target = await _get_user(db, user_id)
    await _require_user_confirmation(db, target, body.confirmation)
    await _guard_target(super_admin, target, db, "mfa_reset")
    if not target.auth_user_id:
        raise HTTPException(status_code=409, detail="AUTH_IDENTITY_REQUIRED")
    return await credential_security_bridge(
        db,
        identity=identity,
        actor=super_admin,
        target=target,
        scope="super_admin",
        action="reset-mfa",
        reason=body.reason,
    )


@router.post("/users/{user_id}/password-reset")
async def emergency_password_reset(
    user_id: int,
    body: ReasonRequest,
    request: Request,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> dict[str, Any]:
    target = await _get_user(db, user_id)
    await _require_user_confirmation(db, target, body.confirmation)
    if not target.auth_user_id:
        raise HTTPException(status_code=409, detail="AUTH_IDENTITY_REQUIRED")
    return await credential_security_bridge(
        db,
        identity=identity,
        actor=super_admin,
        target=target,
        scope="super_admin",
        action="password-reset",
        reason=body.reason,
    )


@router.post("/users/{user_id}/sessions/revoke")
async def revoke_user_sessions(
    user_id: int,
    body: SessionRevokeRequest,
    request: Request,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> dict[str, Any]:
    target = await _get_user(db, user_id)
    await _require_user_confirmation(db, target, body.confirmation)
    result = await session_bridge(
        db,
        identity=identity,
        actor=super_admin,
        target=target,
        scope="super_admin",
        command=RevokeSessionCommand(
            operation_id=body.operation_id, reason=body.reason, confirmation=body.confirmation
        ),
        mode="all",
    )
    assert isinstance(result, SessionActionOut)
    # Auth owner has already persisted the authoritative command receipt and audit
    # atomically. Do not report an unconfirmed remote outcome as a local success.
    return {"ok": result.outcome == "success", **result.model_dump(mode="json")}


@router.patch("/users/{user_id}/role")
async def update_user_role(
    user_id: int,
    body: RoleRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> dict[str, Any]:
    await _lock_super_admin_changes(db, actor_id=super_admin.id, target_ids=[user_id])
    target = await _get_user(db, user_id)
    if body.expected_version is not None:
        ensure_version(target.access_version, body.expected_version)
    await _require_user_confirmation(db, target, body.confirmation)
    if body.role == "super_admin" and (target.role != "admin" or target.status != "active"):
        raise HTTPException(status_code=422, detail="ONLY_ACTIVE_ADMINS_CAN_BE_PROMOTED")
    if body.role == "admin":
        await _guard_target(super_admin, target, db, "demote")
    previous = target.role
    if previous == body.role:
        return {"ok": True}
    target.role = body.role
    if body.role == "super_admin":
        target.access_role_id = None
    else:
        target.access_role_id = (
            await db.execute(
                select(AccessRole.id).where(
                    AccessRole.key == "system_admin",
                    AccessRole.is_system.is_(True),
                    AccessRole.archived_at.is_(None),
                )
            )
        ).scalar_one()
    await db.execute(
        delete(UserPermissionOverride).where(UserPermissionOverride.user_id == target.id)
    )
    target.access_version = (target.access_version or 1) + 1
    target.sessions_valid_after = (await db.execute(select(func.clock_timestamp()))).scalar_one()
    await audit_service.record_event(
        db,
        event_type="super_admin_role_changed",
        actor_id=super_admin.id,
        target_type="portal_user",
        target_id=target.id,
        previous={"role": previous},
        new={"role": body.role},
        reason=body.reason,
        request_id=request.headers.get("x-request-id"),
    )
    await db.commit()
    cleanup = await _revoke_sessions_after_status_commit(
        target, request_id=request.headers.get("x-request-id")
    )
    return {"ok": True, "cleanup_status": cleanup}


@router.post("/users/bulk-status")
async def bulk_update_status(
    body: BulkStatusRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> dict[str, Any]:
    unique_ids = sorted(set(body.user_ids))
    _require_confirmation(body.confirmation, f"UPDATE {len(unique_ids)} USERS")
    await _lock_super_admin_changes(db, actor_id=super_admin.id, target_ids=unique_ids)
    targets = (
        (
            await db.execute(
                select(User).where(User.id.in_(unique_ids)).order_by(User.id).with_for_update()
            )
        )
        .scalars()
        .all()
    )
    if len(targets) != len(unique_ids):
        raise HTTPException(status_code=404, detail="One or more users were not found")
    if body.expected_version is not None:
        raise HTTPException(status_code=422, detail="BULK_EXPECTED_VERSIONS_REQUIRED")
    if body.expected_versions is not None:
        if set(body.expected_versions) != set(unique_ids):
            raise HTTPException(status_code=422, detail="BULK_EXPECTED_VERSIONS_REQUIRED")
        for target in targets:
            ensure_version(target.access_version, body.expected_versions[target.id])
    restrictive_change = body.status in {"suspended", "disabled"}
    affected_active_super_admins = [
        target for target in targets if target.role == "super_admin" and target.status == "active"
    ]
    if restrictive_change and affected_active_super_admins:
        if any(target.id == super_admin.id for target in affected_active_super_admins):
            raise HTTPException(status_code=409, detail="SUPER_ADMIN_SELF_ACTION_FORBIDDEN")
        if len(affected_active_super_admins) >= await _active_super_admin_count(db):
            raise HTTPException(status_code=409, detail="LAST_SUPER_ADMIN_PROTECTED")
    if body.status == "rejected" and any(target.role != "buyer" for target in targets):
        raise HTTPException(status_code=422, detail="REJECTED_STATUS_IS_BUYER_ONLY")
    request_id = request.headers.get("x-request-id")
    auth_user_ids: list[str] = []
    cutoffs: dict[str, str] = {}
    updated = 0
    for target in targets:
        if restrictive_change:
            await _guard_target(super_admin, target, db, "disable")
        if target.role == "buyer":
            try:
                transition = await transition_buyer_account(
                    db,
                    buyer=target,
                    to_status=body.status,
                    actor_id=super_admin.id,
                    actor_role="super_admin",
                    reason=body.reason,
                    request_id=request_id,
                    ip_address=request.client.host if request.client else None,
                )
            except BuyerLifecycleError as error:
                status_code = 422 if error.code.startswith("BUYER_STATUS_REASON") else 409
                raise HTTPException(status_code=status_code, detail=error.code) from error
            if transition.changed:
                updated += 1
                if transition.revoke_sessions and transition.auth_user_id:
                    if transition.sessions_valid_after is None:
                        raise RuntimeError("Captured lifecycle cutoff missing")
                    auth_user_ids.append(transition.auth_user_id)
                    cutoffs[transition.auth_user_id] = transition.sessions_valid_after.isoformat()
            continue

        if target.status == body.status:
            continue
        previous = target.status
        target.status = body.status
        target.status_reason = (
            body.reason.strip() if body.status in {"suspended", "disabled"} else None
        )
        cutoff = (await db.execute(select(func.clock_timestamp()))).scalar_one()
        target.status_changed_at = cutoff
        target.sessions_valid_after = cutoff
        target.access_version = (target.access_version or 1) + 1
        if (
            body.status == "active"
            and target.role in {"admin", "catalog_staff"}
            and not (await current_policy(target, db, refresh=True))["result"].valid
        ):
            raise HTTPException(status_code=409, detail="ACCESS_POLICY_INVALID")
        updated += 1
        if target.auth_user_id:
            auth_user_ids.append(target.auth_user_id)
            cutoffs[target.auth_user_id] = cutoff.isoformat()
        await audit_service.record_event(
            db,
            event_type="super_admin_bulk_status_changed",
            actor_id=super_admin.id,
            target_type="portal_user",
            target_id=target.id,
            previous={"status": previous},
            new={"status": body.status},
            reason=body.reason,
            request_id=request_id,
        )

    await db.commit()
    cleanup = "success" if auth_user_ids else "not_required"
    try:
        await revoke_sessions_batch(auth_user_ids, cutoffs=cutoffs)
    except (AuthAdminServiceError, httpx.HTTPError) as exc:
        cleanup = "cleanup_pending"
        log_event(
            action="accounts.sessions.bulk_revoke_failed",
            status=502,
            level="ERROR",
            status_code=502,
            message="Sessions could not be revoked after bulk status changes",
            target_count=len(auth_user_ids),
            request_id=request_id,
            error_type=type(exc).__name__,
        )
    return {"updated": updated, "cleanup_status": cleanup}


@router.post("/orders/{order_id}/override-decision")
async def override_order_decision(
    order_id: int,
    body: OrderDecisionOverride,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> dict[str, Any]:
    order_number = await db.scalar(select(Order.order_number).where(Order.id == order_id))
    if order_number is None:
        raise HTTPException(status_code=404, detail="ORDER_NOT_FOUND")
    _require_confirmation(body.confirmation, order_number)
    try:
        await override_decision(
            db,
            order_id=order_id,
            decision=body.decision,
            actor=super_admin,
            reason=body.reason,
            request_id=request.headers.get("x-request-id"),
            ip_address=request.client.host if request.client else None,
        )
    except OrderOverrideError as exc:
        raise HTTPException(
            status_code=404 if exc.code == "ORDER_NOT_FOUND" else 409, detail=exc.code
        ) from exc
    return {"ok": True, "status": body.decision}


@router.get("/orders")
async def list_eligible_orders(
    db: Annotated[AsyncSession, Depends(get_db)],
    _super_admin: SuperAdmin,
    page: Annotated[int, Query(ge=1)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    decision: Annotated[str | None, Query()] = None,
    search: Annotated[str | None, Query(max_length=190)] = None,
) -> dict[str, Any]:
    if decision is not None and decision not in ORDER_STATUSES:
        raise HTTPException(status_code=422, detail="INVALID_ORDER_STATUS")

    conditions = []
    if decision:
        conditions.append(Order.status == decision)
    if search:
        pattern = contains_pattern(search.strip())
        conditions.append(_order_search_document().ilike(pattern, escape=LIKE_ESCAPE))
    total = int(await db.scalar(select(func.count()).select_from(Order).where(*conditions)) or 0)
    orders = (
        (
            await db.execute(
                select(Order)
                .where(*conditions)
                .order_by(Order.created_at.desc(), Order.id.desc())
                .offset((page - 1) * limit)
                .limit(limit)
            )
        )
        .scalars()
        .all()
    )
    return {
        "items": [
            {
                "id": order.id,
                "order_number": order.order_number,
                "business": order.business_name,
                "contact": order.contact_name,
                "status": order.status,
                "total": str(order.total_amount),
                "currency": order.currency,
                "item_count": order.item_count,
                "created_at": order.created_at,
                "impact": (
                    {
                        "next_status": "rejected" if order.status == "approved" else "approved",
                        "inventory": "release_reservation"
                        if order.status == "approved"
                        else "reserve_stock",
                        "buyer_notification": True,
                        "email_outbox": True,
                        "sms_outbox": True,
                        "invoice": "revoke" if order.status == "approved" else "issue_new_version",
                    }
                    if order.status in {"approved", "rejected"}
                    else None
                ),
            }
            for order in orders
        ],
        "page": page,
        "limit": limit,
        "totalCount": total,
        "nextPage": page + 1 if page * limit < total else None,
    }


@router.get("/settings")
async def get_settings(
    db: Annotated[AsyncSession, Depends(get_db)], _super_admin: SuperAdmin
) -> dict[str, Any]:
    return {"values": await get_values(db), "defaults": SETTING_DEFAULTS}


@router.patch("/settings")
async def patch_settings(
    body: SettingPatch,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> dict[str, Any]:
    _require_confirmation(body.confirmation, "APPLY SETTINGS")
    # Starting inventory is a coordinated, forward-only cutover. Ordinary
    # settings writes cannot prove the writer fence or opening reconciliation.
    # Permit a no-op true value so a full settings form remains usable after
    # the controlled operator has enabled inventory.
    if body.values.get("enable_inventory") is True:
        inventory_setting = (
            await db.execute(
                select(SystemSetting)
                .where(SystemSetting.key == "enable_inventory")
                .with_for_update()
            )
        ).scalar_one_or_none()
        enabled = (
            inventory_setting.value_json
            if inventory_setting is not None
            else SETTING_DEFAULTS["enable_inventory"]
        )
        if enabled is not True:
            raise HTTPException(status_code=409, detail="INVENTORY_ACTIVATION_REQUIRED")
    audit_values: dict[str, Any] = {}
    for key, value in body.values.items():
        if key == "image_enhancement_api_key":
            if not isinstance(value, str) or len(value) > 500:
                raise HTTPException(
                    status_code=422, detail="Invalid setting 'image_enhancement_api_key'"
                )
            existing_secret = (
                await db.execute(select(SystemSetting).where(SystemSetting.key == key))
            ).scalar_one_or_none()
            if value:
                encrypted_value = encrypt_secret(value)
                if existing_secret:
                    existing_secret.value_json = encrypted_value
                    existing_secret.updated_by = super_admin.id
                else:
                    db.add(
                        SystemSetting(
                            key=key, value_json=encrypted_value, updated_by=super_admin.id
                        )
                    )
                audit_values[key] = "updated"
            elif existing_secret:
                await db.delete(existing_secret)
                audit_values[key] = "cleared"
            continue
        validator = SETTING_VALIDATORS.get(key)
        if validator is None or not validator(value):
            raise HTTPException(status_code=422, detail=f"Invalid setting '{key}'")
        existing = (
            await db.execute(select(SystemSetting).where(SystemSetting.key == key))
        ).scalar_one_or_none()
        if existing:
            existing.value_json = value
            existing.updated_by = super_admin.id
        else:
            db.add(SystemSetting(key=key, value_json=value, updated_by=super_admin.id))
        audit_values[key] = "updated" if key == "order_webhook_receiver_url" else value
    await audit_service.record_event(
        db,
        event_type="super_admin_settings_changed",
        actor_id=super_admin.id,
        target_type="system_settings",
        new=audit_values,
        reason=body.reason,
        request_id=request.headers.get("x-request-id"),
    )
    invalidate_settings_cache()
    return {"values": await get_values(db)}


async def _audit_rows(
    db: AsyncSession,
    limit: int,
    *,
    source: Literal["business", "auth"] | None = None,
    event_type: str | None = None,
    actor: int | None = None,
    target: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
) -> list[AuditLogOut]:
    business_query = (
        select(AuditEvent).order_by(AuditEvent.created_at.desc(), AuditEvent.id.desc()).limit(limit)
    )
    auth_query = (
        select(AuthAuditLog)
        .order_by(AuthAuditLog.created_at.desc(), AuthAuditLog.id.desc())
        .limit(limit)
    )
    if event_type:
        business_query = business_query.where(AuditEvent.event_type == event_type)
        auth_query = auth_query.where(AuthAuditLog.event_type == event_type)
    if actor is not None:
        business_query = business_query.where(AuditEvent.actor_id == actor)
        auth_query = auth_query.where(AuthAuditLog.actor_user_id == actor)
    if target:
        target_pattern = contains_pattern(target)
        business_query = business_query.where(
            AuditEvent.target_id.ilike(target_pattern, escape=LIKE_ESCAPE)
        )
        auth_query = auth_query.where(
            func.coalesce(
                func.cast(AuthAuditLog.portal_user_id, String), AuthAuditLog.auth_user_id
            ).ilike(target_pattern, escape=LIKE_ESCAPE)
        )
    if date_from:
        business_query = business_query.where(AuditEvent.created_at >= date_from)
        auth_query = auth_query.where(AuthAuditLog.created_at >= date_from)
    if date_to:
        business_query = business_query.where(AuditEvent.created_at <= date_to)
        auth_query = auth_query.where(AuthAuditLog.created_at <= date_to)
    business = [] if source == "auth" else (await db.execute(business_query)).scalars().all()
    auth = [] if source == "business" else (await db.execute(auth_query)).scalars().all()
    rows = [
        AuditLogOut(
            source="business",
            event_type=row.event_type,
            actor_id=row.actor_id,
            target_id=row.target_id,
            reason=row.reason,
            created_at=row.created_at,
            metadata={"previous": row.previous_values, "new": row.new_values},
        )
        for row in business
    ]
    rows += [
        AuditLogOut(
            source="auth",
            event_type=row.event_type,
            outcome=row.outcome,
            actor_id=row.actor_user_id,
            target_id=str(row.portal_user_id) if row.portal_user_id else row.auth_user_id,
            created_at=row.created_at,
            metadata=row.metadata_json,
        )
        for row in auth
    ]
    return sorted(
        rows,
        key=lambda row: row.created_at or datetime.min.replace(tzinfo=timezone.utc),
        reverse=True,
    )[:limit]


@router.get("/logs/sources", response_model=LogSourceOut)
async def log_sources(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    _super_admin: SuperAdmin,
) -> LogSourceOut:
    headers = {"Accept": "application/json"}
    if settings.loki_basic_auth:
        headers["Authorization"] = f"Basic {settings.loki_basic_auth}"
    timeout = httpx.Timeout(timeout=settings.loki_request_timeout_seconds)
    url = f"{settings.loki_url.rstrip('/')}/loki/api/v1/label/service/values"
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.get(url, headers=headers)
            response.raise_for_status()
    except httpx.TimeoutException as exc:
        raise HTTPException(status_code=504, detail="LOG_SERVICE_TIMEOUT") from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="LOG_SERVICE_UNAVAILABLE") from exc
    payload = response.json()
    services = payload.get("data", []) if isinstance(payload, dict) else []
    if not isinstance(services, list):
        services = []
    services = sorted({service for service in services if isinstance(service, str)})
    await _audit_endpoint_query(
        db,
        _super_admin.id,
        event="super_admin_log_sources_viewed",
        request=request,
        outcome="success",
        metadata={"source_count": len(services)},
    )
    return LogSourceOut(sources=[str(service) for service in services if service])


@router.get("/logs", response_model=LogQueryOut)
async def logs(
    db: Annotated[AsyncSession, Depends(get_db)],
    _super_admin: SuperAdmin,
    request: Request,
    service: str | None = Query(default=None, max_length=120),
    level: str | None = Query(default=None, max_length=30),
    query: str | None = Query(default=None, alias="q", max_length=300),
    date_from: datetime | None = Query(default=None, alias="from"),
    date_to: datetime | None = Query(default=None, alias="to"),
    limit: int = Query(default=100, ge=1, le=1000),
    page: int = Query(default=1, ge=1),
    cursor: str | None = Query(default=None, max_length=30),
) -> LogQueryOut:
    if page > 1:
        raise HTTPException(
            status_code=429,
            detail="Page-based pagination is not supported for logs; narrow your filters.",
        )
    cursor_value: int | None = None
    if cursor is not None:
        if not cursor.isdigit() or int(cursor) <= 0:
            raise HTTPException(status_code=422, detail="INVALID_LOG_CURSOR")
        cursor_value = int(cursor)
    cursor_from = (
        datetime.fromtimestamp((cursor_value + 1) / 1_000_000_000, tz=timezone.utc)
        if cursor_value
        else None
    )
    effective_from = max(filter(None, (_utc_datetime(date_from), cursor_from)), default=None)
    rows = await _query_loki(
        service=service,
        level=level,
        query=query,
        date_from=effective_from,
        date_to=date_to,
        limit=limit,
    )
    if cursor_value is not None:
        rows = [row for row in rows if row.ts.isdigit() and int(row.ts) > cursor_value]
    rows.sort(key=lambda row: int(row.ts) if row.ts.isdigit() else 0, reverse=True)
    next_cursor_value = max(
        (int(row.ts) for row in rows if row.ts.isdigit()), default=cursor_value or 0
    )
    next_cursor = str(next_cursor_value) if next_cursor_value > 0 else None
    # Audit each operator-initiated query. Five-second cursor polls continue the
    # same query and are intentionally not written back into the log stream.
    if cursor is None:
        await _audit_endpoint_query(
            db,
            _super_admin.id,
            event="super_admin_logs_query",
            request=request,
            outcome="success",
            metadata={
                "service": service,
                "level": level,
                "query": _redact_value(query),
                "limit": limit,
                "from": date_from.isoformat() if date_from else None,
                "to": date_to.isoformat() if date_to else None,
            },
        )
    return LogQueryOut.model_validate(
        {
            "service": service or "all",
            "level": level,
            "from": effective_from,
            "to": date_to,
            "query": query,
            "limit": limit,
            "results": rows,
            "cursor": next_cursor,
        }
    )


@router.get("/logs/export")
async def export_logs(
    db: Annotated[AsyncSession, Depends(get_db)],
    _super_admin: SuperAdmin,
    request: Request,
    service: str | None = Query(default=None, max_length=120),
    query: str | None = Query(default=None, alias="q", max_length=300),
    date_from: datetime | None = Query(default=None, alias="from"),
    date_to: datetime | None = Query(default=None, alias="to"),
) -> StreamingResponse:
    rows = await _query_loki(
        service=service,
        level="info",
        query=query,
        date_from=date_from,
        date_to=date_to,
        limit=min(settings.loki_max_limit, 1_000),
    )
    response = {"rows": [row.model_dump() for row in rows]}
    await _audit_endpoint_query(
        db,
        _super_admin.id,
        event="super_admin_logs_export",
        request=request,
        outcome="success",
        metadata={
            "service": service,
            "level": "info",
            "format": "json",
            "count": len(rows),
            "query": _redact_value(query),
        },
    )
    return StreamingResponse(
        iter([json.dumps(response)]),
        media_type="application/json",
        headers={"Content-Disposition": "attachment; filename=super-admin-logs.json"},
    )


@router.get("/audit-logs")
async def audit_logs(
    db: Annotated[AsyncSession, Depends(get_db)],
    _super_admin: SuperAdmin,
    page: Annotated[int, Query(ge=1)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 10,
    source: Literal["business", "auth"] | None = None,
    event_type: str | None = None,
    actor: int | None = None,
    target: Annotated[str | None, Query(max_length=SEARCH_MAX_LENGTH)] = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
) -> dict[str, Any]:
    rows = await _audit_rows(
        db,
        50_000,
        source=source,
        event_type=event_type,
        actor=actor,
        target=target,
        date_from=date_from,
        date_to=date_to,
    )
    total = len(rows)
    start = (page - 1) * limit
    return {
        "items": rows[start : start + limit],
        "page": page,
        "limit": limit,
        "totalCount": total,
        "nextPage": page + 1 if page * limit < total else None,
    }


@router.get("/audit-logs/export")
async def export_audit_logs(
    db: Annotated[AsyncSession, Depends(get_db)],
    _super_admin: SuperAdmin,
    source: Literal["business", "auth"] | None = None,
    event_type: str | None = None,
    actor: int | None = None,
    target: Annotated[str | None, Query(max_length=SEARCH_MAX_LENGTH)] = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    format: Literal["csv", "json"] = Query(default="csv"),
) -> StreamingResponse:
    rows = await _audit_rows(
        db,
        50_001,
        source=source,
        event_type=event_type,
        actor=actor,
        target=target,
        date_from=date_from,
        date_to=date_to,
    )
    if len(rows) > 50_000:
        raise HTTPException(status_code=422, detail="AUDIT_EXPORT_LIMIT_EXCEEDED")

    if format == "json":
        response = {"rows": [row.model_dump(mode="json") for row in rows]}
        return StreamingResponse(
            iter([json.dumps(response)]),
            media_type="application/json",
            headers={"Content-Disposition": "attachment; filename=super-admin-audit.json"},
        )

    async def stream_csv() -> AsyncIterator[str]:
        output = StringIO()
        writer = csv.writer(output)
        writer.writerow(["time", "source", "event", "outcome", "actor", "target", "reason"])
        yield output.getvalue()
        for row in rows:
            output.seek(0)
            output.truncate(0)
            writer.writerow(
                [
                    _safe_csv_cell(row.created_at.isoformat() if row.created_at else ""),
                    _safe_csv_cell(row.source),
                    _safe_csv_cell(row.event_type),
                    _safe_csv_cell(row.outcome),
                    _safe_csv_cell(row.actor_id),
                    _safe_csv_cell(row.target_id),
                    _safe_csv_cell(row.reason),
                ]
            )
            yield output.getvalue()

    return StreamingResponse(
        stream_csv(),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=super-admin-audit.csv"},
    )


@router.get("/system/health")
async def system_health(
    db: Annotated[AsyncSession, Depends(get_db)], _super_admin: SuperAdmin
) -> dict[str, Any]:
    checks: dict[str, str] = {"database": "ok"}
    async with httpx.AsyncClient(timeout=3.0) as client:
        for name, url in (
            ("auth_service", f"{settings.auth_service_url}/health"),
            ("object_storage", f"{settings.rustfs_endpoint}/minio/health/live"),
            ("logs", f"{settings.loki_url.rstrip('/')}/ready"),
        ):
            try:
                response = await client.get(url)
                checks[name] = "ok" if response.is_success else f"http_{response.status_code}"
            except httpx.TimeoutException:
                checks[name] = "timeout"
            except httpx.HTTPError:
                checks[name] = "unavailable"
    values = await get_values(db)
    image_enhancement_model = str(values.get("image_enhancement_model", settings.gemini_model))
    if values["image_enhancement_enabled"]:
        image_provider_api_key = await get_image_provider_api_key(db, image_enhancement_model)
    else:
        image_provider_api_key = ""
    if values["image_enhancement_enabled"] and not image_provider_auth_configured(
        image_enhancement_model, image_provider_api_key
    ):
        checks["gemini"] = "not_configured"
    elif not values["image_enhancement_enabled"]:
        checks["gemini"] = "disabled"
    else:
        checks["gemini"] = "configured"
    pending = (
        await db.execute(
            select(func.count()).select_from(EmailOutbox).where(EmailOutbox.status == "pending")
        )
    ).scalar_one()
    outbox_failed = (
        await db.execute(
            select(func.count()).select_from(EmailOutbox).where(EmailOutbox.status == "failed")
        )
    ).scalar_one()
    queued = (
        await db.execute(
            select(func.count())
            .select_from(ProductImageJob)
            .where(ProductImageJob.status == "queued")
        )
    ).scalar_one()
    processing = (
        await db.execute(
            select(func.count())
            .select_from(ProductImageJob)
            .where(ProductImageJob.status.in_(("processing", "provider_pending")))
        )
    ).scalar_one()
    failed = (
        await db.execute(
            select(func.count())
            .select_from(ProductImageEnhancement)
            .where(ProductImageEnhancement.status == "failed")
        )
    ).scalar_one()
    failure = (
        await db.execute(
            select(ProductImageEnhancement.last_error)
            .where(
                ProductImageEnhancement.status == "failed",
                ProductImageEnhancement.last_error.is_not(None),
            )
            .order_by(ProductImageEnhancement.updated_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    critical_checks = {
        key: value
        for key, value in checks.items()
        if key != "gemini" or values["image_enhancement_enabled"]
    }
    dependencies_healthy = all(
        value in {"ok", "configured", "disabled"} for value in critical_checks.values()
    )
    outbox_healthy = (
        pending < settings.outbox_pending_warning_threshold
        and outbox_failed < settings.outbox_failed_warning_threshold
    )
    return {
        "status": "ok" if dependencies_healthy and outbox_healthy else "degraded",
        "checks": checks,
        "outboxPending": pending,
        "outboxFailed": outbox_failed,
        "settings": values,
        "imageEnhancement": {
            "queued": queued,
            "processing": processing,
            "failed": failed,
            "lastError": failure,
        },
    }


async def _image_enhancement_usage_rows(
    db: AsyncSession,
    model: type[ProductImageJob] | type[MediaAssetJob],
    start: datetime,
    end: datetime,
) -> list[tuple[datetime, str, int, int]]:
    day = func.date_trunc("day", model.created_at).label("day")
    result = await db.execute(
        select(
            day,
            model.status,
            func.count().label("requested"),
            func.coalesce(func.sum(model.attempts), 0).label("provider_attempts"),
        )
        .where(model.created_at >= start, model.created_at < end)
        .group_by(day, model.status)
        .order_by(day)
    )
    return [(row.day, row.status, int(row.requested), int(row.provider_attempts)) for row in result]


@router.get("/image-enhancements/usage", response_model=ImageEnhancementUsageOut)
async def image_enhancement_usage(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    _super_admin: SuperAdmin,
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
) -> dict[str, Any]:
    today = datetime.now(timezone.utc).date()
    first_of_month = today.replace(day=1)
    start_date = date_from or first_of_month
    end_date = date_to or today
    if end_date < start_date:
        raise HTTPException(status_code=422, detail="INVALID_ENHANCEMENT_DATE_RANGE")
    if (end_date - start_date).days > 366:
        raise HTTPException(status_code=422, detail="ENHANCEMENT_DATE_RANGE_TOO_LARGE")

    start = datetime.combine(start_date, datetime.min.time(), tzinfo=timezone.utc)
    end = datetime.combine(end_date + timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc)
    rows = [
        *await _image_enhancement_usage_rows(db, ProductImageJob, start, end),
        *await _image_enhancement_usage_rows(db, MediaAssetJob, start, end),
    ]
    status_breakdown: dict[str, int] = {}
    daily = {
        (start_date + timedelta(days=offset)).isoformat(): {
            "requested": 0,
            "providerAttempts": 0,
            "completed": 0,
            "failed": 0,
        }
        for offset in range((end_date - start_date).days + 1)
    }
    provider_attempts = 0
    for created_at, status, requested, attempts in rows:
        status_breakdown[status] = status_breakdown.get(status, 0) + requested
        provider_attempts += attempts
        bucket = daily.get(created_at.date().isoformat())
        if bucket is None:
            continue
        bucket["requested"] += requested
        bucket["providerAttempts"] += attempts
        if status == "completed":
            bucket["completed"] += requested
        if status == "failed":
            bucket["failed"] += requested

    _audit_log_access(
        db,
        actor_id=_super_admin.id,
        event="super_admin_image_enhancement_usage_viewed",
        outcome="success",
        request=request,
        metadata={"date_from": start_date.isoformat(), "date_to": end_date.isoformat()},
    )
    return {
        "dateFrom": start_date.isoformat(),
        "dateTo": end_date.isoformat(),
        "requested": sum(status_breakdown.values()),
        "providerAttempts": provider_attempts,
        "completed": status_breakdown.get("completed", 0),
        "failed": status_breakdown.get("failed", 0),
        "queued": status_breakdown.get("queued", 0),
        "processing": status_breakdown.get("processing", 0),
        "statusBreakdown": status_breakdown,
        "daily": [{"date": key, **value} for key, value in daily.items()],
    }


@router.get("/image-enhancements/audit", response_model=ImageEnhancementAuditListOut)
async def image_enhancement_audit(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    _super_admin: SuperAdmin,
    page: int = Query(default=1, ge=1, le=100),
    limit: int = Query(default=25, ge=1, le=50),
    search: str | None = Query(default=None, max_length=120),
    model: str | None = Query(default=None, max_length=120),
    status: str | None = Query(default=None, max_length=30),
    source: Literal["product", "media"] | None = Query(default=None),
    image_id: int | None = Query(default=None, ge=1),
) -> dict[str, Any]:
    """Return bounded per-image model provenance for Super Admin review.

    The endpoint intentionally returns metadata and public image URLs only.
    Provider credentials, prompts, and raw provider responses never enter the
    audit record or response.
    """
    normalized_search = search.strip() if search else None
    normalized_model = model.strip() if model else None
    normalized_status = status.strip() if status else None
    verification_statuses = {
        MODEL_VERIFICATION_PENDING,
        MODEL_VERIFICATION_VERIFIED,
        MODEL_VERIFICATION_UNVERIFIED,
        MODEL_VERIFICATION_MISMATCH,
    }
    latest_product_job = select(
        ProductImageJob.id.label("latest_job_id"),
        ProductImageJob.enhancement_id,
        func.row_number()
        .over(
            partition_by=ProductImageJob.enhancement_id,
            order_by=(ProductImageJob.generation.desc(), ProductImageJob.id.desc()),
        )
        .label("job_rank"),
    ).subquery()
    product_model = func.coalesce(ProductImageJob.model, ProductImageEnhancement.model)
    product_from = (
        ProductImageEnhancement,
        ProductImage,
        Product,
        ProductImageJob,
    )
    product_query = (
        select(*product_from)
        .join(ProductImage, ProductImage.id == ProductImageEnhancement.product_image_id)
        .join(Product, Product.id == ProductImage.product_id)
        .outerjoin(
            latest_product_job,
            and_(
                latest_product_job.c.enhancement_id == ProductImageEnhancement.id,
                latest_product_job.c.job_rank == 1,
            ),
        )
        .outerjoin(ProductImageJob, ProductImageJob.id == latest_product_job.c.latest_job_id)
    )
    product_count_query = (
        select(func.count(ProductImageEnhancement.id))
        .select_from(ProductImageEnhancement)
        .join(ProductImage, ProductImage.id == ProductImageEnhancement.product_image_id)
        .join(Product, Product.id == ProductImage.product_id)
        .outerjoin(
            latest_product_job,
            and_(
                latest_product_job.c.enhancement_id == ProductImageEnhancement.id,
                latest_product_job.c.job_rank == 1,
            ),
        )
        .outerjoin(ProductImageJob, ProductImageJob.id == latest_product_job.c.latest_job_id)
    )
    product_filters = []
    if normalized_search:
        product_filters.append(
            or_(
                Product.name.ilike(contains_pattern(normalized_search), escape=LIKE_ESCAPE),
                Product.sku.ilike(contains_pattern(normalized_search), escape=LIKE_ESCAPE),
            )
        )
    if normalized_model:
        product_filters.append(product_model == normalized_model)
    if normalized_status:
        if normalized_status in verification_statuses:
            verification_filter = ProductImageJob.model_verification_status == normalized_status
            if normalized_status == MODEL_VERIFICATION_UNVERIFIED:
                # Enhancements created before the provenance migration have no
                # job row and are conservatively represented as unverified.
                verification_filter = or_(verification_filter, ProductImageJob.id.is_(None))
            product_filters.append(verification_filter)
        else:
            product_filters.append(ProductImageEnhancement.status == normalized_status)
    if image_id is not None:
        product_filters.append(ProductImage.id == image_id)
    product_query = product_query.where(*product_filters).order_by(
        ProductImageEnhancement.updated_at.desc(), ProductImageEnhancement.id.desc()
    )
    product_count_query = product_count_query.where(*product_filters)

    latest_media_job = select(
        MediaAssetJob.id.label("latest_job_id"),
        MediaAssetJob.media_asset_id,
        func.row_number()
        .over(
            partition_by=MediaAssetJob.media_asset_id,
            order_by=(MediaAssetJob.generation.desc(), MediaAssetJob.id.desc()),
        )
        .label("job_rank"),
    ).subquery()
    media_query = (
        select(MediaAssetJob, MediaAsset)
        .join(
            latest_media_job,
            and_(
                latest_media_job.c.latest_job_id == MediaAssetJob.id,
                latest_media_job.c.job_rank == 1,
            ),
        )
        .join(MediaAsset, MediaAsset.id == MediaAssetJob.media_asset_id)
    )
    media_count_query = (
        select(func.count(MediaAssetJob.id))
        .select_from(MediaAssetJob)
        .join(
            latest_media_job,
            and_(
                latest_media_job.c.latest_job_id == MediaAssetJob.id,
                latest_media_job.c.job_rank == 1,
            ),
        )
        .join(MediaAsset, MediaAsset.id == MediaAssetJob.media_asset_id)
    )
    media_filters = []
    if normalized_search:
        media_filters.append(
            or_(
                MediaAsset.title.ilike(contains_pattern(normalized_search), escape=LIKE_ESCAPE),
                MediaAsset.filename.ilike(contains_pattern(normalized_search), escape=LIKE_ESCAPE),
            )
        )
    if normalized_model:
        media_filters.append(MediaAssetJob.model == normalized_model)
    if normalized_status:
        if normalized_status in verification_statuses:
            media_filters.append(MediaAssetJob.model_verification_status == normalized_status)
        else:
            media_filters.append(
                or_(
                    MediaAsset.enhancement_status == normalized_status,
                    MediaAssetJob.status == normalized_status,
                )
            )
    if image_id is not None:
        media_filters.append(MediaAsset.id == image_id)
    media_query = media_query.where(*media_filters).order_by(
        MediaAssetJob.updated_at.desc(), MediaAssetJob.id.desc()
    )
    media_count_query = media_count_query.where(*media_filters)

    if source == "media":
        product_count = 0
        media_count = int((await db.execute(media_count_query)).scalar_one())
        product_rows: Sequence[Any] = []
        media_rows = (await db.execute(media_query.limit(min(page * limit, 5000)))).all()
    elif source == "product":
        product_count = int((await db.execute(product_count_query)).scalar_one())
        media_count = 0
        product_rows = (await db.execute(product_query.limit(min(page * limit, 5000)))).all()
        media_rows: Sequence[Any] = []
    else:
        product_count = int((await db.execute(product_count_query)).scalar_one())
        media_count = int((await db.execute(media_count_query)).scalar_one())
        fetch_limit = min(page * limit, 5000)
        product_rows = (await db.execute(product_query.limit(fetch_limit))).all()
        media_rows = (await db.execute(media_query.limit(fetch_limit))).all()

    merged: list[tuple[datetime, dict[str, Any]]] = []
    for enhancement, image, product, job in product_rows:
        requested_model = job.model if job and job.model else enhancement.model
        verification_status = (job.model_verification_status if job else None) or "unverified"
        sort_at = (
            enhancement.updated_at
            or enhancement.created_at
            or datetime.min.replace(tzinfo=timezone.utc)
        )
        merged.append(
            (
                _utc_datetime(sort_at) or datetime.min.replace(tzinfo=timezone.utc),
                {
                    "sourceType": "product",
                    "imageId": image.id,
                    "jobId": job.id if job else None,
                    "label": product.name,
                    "originalUrl": image.url,
                    "outputUrl": enhancement.optimized_url or enhancement.candidate_url,
                    "candidateUrl": enhancement.candidate_url,
                    "approvedUrl": enhancement.optimized_url,
                    "requestedModel": requested_model,
                    "executedModel": job.executed_model if job else None,
                    "providerModel": job.provider_model if job else None,
                    "provider": job.provider if job else None,
                    "modelVerificationStatus": verification_status,
                    "modelVerificationMethods": verification_methods_for_job(job) if job else [],
                    "status": enhancement.status,
                    "attempts": job.attempts if job else enhancement.attempts,
                    "lastError": enhancement.last_error or (job.last_error if job else None),
                    "attemptDiagnostics": list(getattr(job, "diagnostics", None) or []),
                    "createdAt": enhancement.created_at,
                    "processedAt": enhancement.processed_at,
                    "reviewedAt": enhancement.reviewed_at,
                    "reviewedBy": enhancement.reviewed_by,
                },
            )
        )
    for job, asset in media_rows:
        verification_status = job.model_verification_status or "unverified"
        sort_at = job.updated_at or job.created_at or asset.updated_at or asset.created_at
        merged.append(
            (
                _utc_datetime(sort_at) or datetime.min.replace(tzinfo=timezone.utc),
                {
                    "sourceType": "media",
                    "imageId": asset.id,
                    "jobId": job.id,
                    "label": asset.title or asset.filename,
                    "originalUrl": asset.public_url,
                    "outputUrl": (asset.candidate_url or asset.approved_url or asset.enhanced_url),
                    "candidateUrl": asset.candidate_url
                    or (asset.enhanced_url if asset.enhancement_status == "ready" else None),
                    "approvedUrl": asset.approved_url
                    or (asset.enhanced_url if asset.enhancement_status == "approved" else None),
                    "requestedModel": job.model,
                    "executedModel": job.executed_model,
                    "providerModel": job.provider_model,
                    "provider": job.provider,
                    "modelVerificationStatus": verification_status,
                    "modelVerificationMethods": verification_methods_for_job(job),
                    "status": asset.enhancement_status,
                    "attempts": job.attempts,
                    "lastError": asset.enhancement_error or job.last_error,
                    "attemptDiagnostics": list(getattr(job, "diagnostics", None) or []),
                    "createdAt": job.created_at or asset.created_at,
                    "processedAt": job.updated_at if job.status == "completed" else None,
                    "reviewedAt": None,
                    "reviewedBy": None,
                },
            )
        )

    merged.sort(key=lambda item: item[0], reverse=True)
    total_count = product_count + media_count
    start = (page - 1) * limit
    items = [item for _sort_at, item in merged[start : start + limit]]
    _audit_log_access(
        db,
        actor_id=_super_admin.id,
        event="super_admin_image_enhancement_audit_viewed",
        outcome="success",
        request=request,
        metadata={
            "page": page,
            "limit": limit,
            "search": normalized_search,
            "model": normalized_model,
            "status": normalized_status,
            "source": source,
            "image_id": image_id,
        },
    )
    return {
        "items": items,
        "page": page,
        "limit": limit,
        "totalCount": total_count,
        "nextPage": page + 1 if start + limit < total_count else None,
    }


@router.post(
    "/image-enhancements/reprocess",
    responses={409: {"description": "An earlier provider dispatch has an unresolved outcome."}},
)
async def reprocess_image_enhancements(
    body: ImageEnhancementReprocessRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> dict[str, Any]:
    requested_ids = sorted(set(body.product_ids))
    _require_confirmation(body.confirmation, f"REPROCESS {len(requested_ids)} PRODUCTS")
    products = (
        (await db.execute(select(Product.id).where(Product.id.in_(requested_ids)))).scalars().all()
    )
    if len(products) != len(requested_ids):
        raise HTTPException(status_code=404, detail="One or more products were not found")
    queued = 0
    try:
        for product_id in products:
            queued += await enqueue_product_images(
                db, product_id, force=body.force, requested_by=super_admin.id
            )
    except ImageEnhancementError as error:
        if error.code == "IMAGE_DISPATCH_UNCERTAIN":
            raise HTTPException(status_code=409, detail=error.code) from error
        raise
    await audit_service.record_event(
        db,
        event_type="super_admin_image_enhancement_reprocess",
        actor_id=super_admin.id,
        target_type="products",
        new={"product_ids": products, "queued": queued, "force": body.force},
        reason=body.reason,
        request_id=request.headers.get("x-request-id"),
    )
    return {"ok": True, "queued": queued, "products": len(products)}


@router.post("/maintenance/outbox/retry")
async def retry_outbox(
    body: ReasonRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> dict[str, int]:
    _require_confirmation(body.confirmation, "RETRY OUTBOX")
    failed_email = (
        (
            await db.execute(
                select(EmailOutbox)
                .where(EmailOutbox.status == "failed")
                .limit(100)
                .with_for_update(skip_locked=True)
            )
        )
        .scalars()
        .all()
    )
    failed_sms = (
        (
            await db.execute(
                select(SmsOutbox)
                .where(SmsOutbox.status == "failed")
                .limit(100)
                .with_for_update(skip_locked=True)
            )
        )
        .scalars()
        .all()
    )
    for entry in [*failed_email, *failed_sms]:
        entry.status = "pending"
        entry.retry_count = 0
        entry.last_error = None
        entry.claimed_at = None
        entry.claim_token = None
        entry.next_attempt_at = datetime.now(timezone.utc)
    retried = len(failed_email) + len(failed_sms)
    await audit_service.record_event(
        db,
        event_type="super_admin_outbox_retry",
        actor_id=super_admin.id,
        target_type="notification_outbox",
        new={
            "retried": retried,
            "retried_email": len(failed_email),
            "retried_sms": len(failed_sms),
            "delivered": 0,
        },
        reason=body.reason,
        request_id=request.headers.get("x-request-id"),
    )
    return {
        "retried": retried,
        "retried_email": len(failed_email),
        "retried_sms": len(failed_sms),
        "delivered": 0,
    }
