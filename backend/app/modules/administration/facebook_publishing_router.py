"""OAuth and explicitly confirmed Facebook Page publishing."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Annotated, Any, Literal, cast
from urllib.parse import quote, urlencode
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, ConfigDict, Field, StrictStr, field_validator
from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.facebook_connection_health import (
    FacebookConnectionHealth,
)
from app.modules.administration.facebook_connection_health import (
    local_connection_health as local_connection_health,
)
from app.modules.administration.facebook_monitor import observation, verify_page
from app.modules.administration.facebook_publishing_models import (
    FacebookOAuthState,
    FacebookPageConnection,
    FacebookPublication,
    FacebookPublicationAttempt,
)
from app.modules.administration.facebook_token_inspection import exchange_token
from app.modules.administration.promotion_models import PromotionRevision
from app.modules.administration.promotion_service import (
    approved_promotion_revision,
    facebook_draft_revision,
    facebook_product_link,
)
from app.modules.administration.runtime_settings import SystemSetting
from app.modules.buyers.public import User
from app.platform.auth.access import (
    AUTH_SESSIONS,
    SUPER_ADMIN_ELEVATION_TTL_SECONDS,
    Admin,
    SuperAdmin,
    require_role,
)
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.auth.normal_session import lock_normal_session, recheck_normal_session
from app.platform.auth.policy import current_policy, policy_lock, require_permissions
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.http.client import get_http_client
from app.platform.observability.audit import record_event
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

router = APIRouter(prefix="/api/v1/admin/facebook", tags=["admin"])
_PAGE_ID = re.compile(r"^[0-9]{1,64}$")
_OAUTH_TTL = timedelta(minutes=10)
_CANDIDATE_TTL = timedelta(minutes=5)
_PUBLISH_PERMISSION = "business.settings.manage"
_PREVIEW_TTL_SECONDS = 300
_PUBLICATION_STALE_AFTER = timedelta(minutes=2)
_RATE_LIMIT_RETRY_DELAY = timedelta(minutes=1)
_RETRYABLE_META_ERROR_CODES = {4, 17, 32, 341, 613, 80001}


class FacebookProviderFailure(RuntimeError):
    """A bounded provider result that never retains Meta's raw error message."""

    def __init__(self, code: str, *, confirmed_rejection: bool, retryable: bool = False):
        self.code = code
        self.confirmed_rejection = confirmed_rejection
        self.retryable = retryable
        reason = {
            "provider_response_invalid": "FACEBOOK_PROVIDER_RESPONSE_INVALID",
            "provider_unavailable": "FACEBOOK_PROVIDER_UNAVAILABLE",
            "publication_unconfirmed": "FACEBOOK_PROVIDER_UNAVAILABLE",
        }.get(
            code,
            "FACEBOOK_PROVIDER_REJECTED"
            if confirmed_rejection
            else "FACEBOOK_PROVIDER_UNAVAILABLE",
        )
        super().__init__(reason)


class OAuthStartOut(BaseModel):
    authorize_url: str = Field(serialization_alias="authorizeUrl")


class HandoffIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    handoff_code: StrictStr = Field(min_length=32, max_length=128, alias="handoffCode")


class PageChoice(BaseModel):
    page_id: str = Field(serialization_alias="pageId")
    page_name: str = Field(serialization_alias="pageName")


class CandidatesOut(BaseModel):
    pages: list[PageChoice]


class ConnectPageIn(HandoffIn):
    page_id: StrictStr = Field(min_length=1, max_length=64, alias="pageId")

    @field_validator("page_id")
    @classmethod
    def page_id_is_decimal(cls, value: str) -> str:
        if not _PAGE_ID.fullmatch(value):
            raise ValueError("INPUT_INVALID")
        return value


class FacebookPageOut(BaseModel):
    page_id: str = Field(serialization_alias="pageId")
    page_name: str = Field(serialization_alias="pageName")
    connected_at: datetime = Field(serialization_alias="connectedAt")
    connection_updated_at: datetime | None = Field(
        default=None, serialization_alias="connectionUpdatedAt"
    )
    has_stored_authorization: bool = Field(
        default=False, serialization_alias="hasStoredAuthorization"
    )


class PagesOut(BaseModel):
    can_connect: bool = Field(serialization_alias="canConnect")
    pages: list[FacebookPageOut]


class PublishPreviewIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    operation_id: UUID = Field(alias="operationId")
    page_id: StrictStr = Field(min_length=1, max_length=64, alias="pageId")
    revision_id: StrictStr = Field(min_length=36, max_length=36, alias="revisionId")
    language: Literal["en", "ta", "si"]
    retry_of_operation_id: UUID | None = Field(default=None, alias="retryOfOperationId")

    @field_validator("operation_id", mode="before")
    @classmethod
    def operation_id_is_canonical(cls, value: object) -> str:
        if not isinstance(value, str) or value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value

    @field_validator("retry_of_operation_id", mode="before")
    @classmethod
    def retry_operation_id_is_canonical(cls, value: object) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str) or value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value

    @field_validator("page_id")
    @classmethod
    def publish_page_id_is_decimal(cls, value: str) -> str:
        if not _PAGE_ID.fullmatch(value):
            raise ValueError("INPUT_INVALID")
        return value

    @field_validator("revision_id")
    @classmethod
    def revision_id_is_canonical(cls, value: str) -> str:
        if value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value


class PublishIn(PublishPreviewIn):
    preview_token: StrictStr | None = Field(
        default=None, alias="previewToken", pattern=r"^[0-9]{1,12}\.[0-9a-f]{64}$"
    )


class PublishPreviewOut(PageChoice):
    image_url: str = Field(serialization_alias="imageUrl")
    caption: str
    link: str
    language: Literal["en", "ta", "si"]
    preview_token: str = Field(serialization_alias="previewToken")


class PublicationOut(BaseModel):
    operation_id: UUID = Field(serialization_alias="operationId")
    page_id: str = Field(serialization_alias="pageId")
    revision_id: str = Field(serialization_alias="revisionId")
    status: Literal["publishing", "published", "failed", "unknown"]
    post_url: str | None = Field(default=None, serialization_alias="postUrl")
    error_code: str | None = Field(default=None, serialization_alias="errorCode")
    retryable: bool = False
    correlation_id: str | None = Field(default=None, serialization_alias="correlationId")
    attempt_number: int = Field(default=1, serialization_alias="attemptNumber")
    retry_of_operation_id: UUID | None = Field(
        default=None, serialization_alias="retryOfOperationId"
    )
    created_at: datetime | None = Field(default=None, serialization_alias="createdAt")


class PublicationHistoryItem(PublicationOut):
    product_id: int = Field(serialization_alias="productId")
    product_name: str = Field(serialization_alias="productName")
    revision_version: int = Field(serialization_alias="revisionVersion")
    page_name: str = Field(serialization_alias="pageName")
    language: Literal["en", "ta", "si"]
    submitted_by: str | None = Field(default=None, serialization_alias="submittedBy")
    retry_availability: Literal[
        "eligible",
        "reconnect_required",
        "wait",
        "not_current",
        "not_authorized",
        "not_retryable",
        "unknown_outcome",
        "publishing",
        "published",
    ] = Field(default="not_retryable", serialization_alias="retryAvailability")
    retry_available_at: datetime | None = Field(
        default=None, serialization_alias="retryAvailableAt"
    )


class PublicationHistoryCursor(BaseModel):
    before_created_at: datetime = Field(serialization_alias="beforeCreatedAt")
    before_operation_id: UUID = Field(serialization_alias="beforeOperationId")


class PublicationStatusCounts(BaseModel):
    published: int = 0
    failed: int = 0
    publishing: int = 0
    unknown: int = 0


class PublicationHistoryOut(BaseModel):
    items: list[PublicationHistoryItem]
    total: int
    limit: int
    offset: int
    next_cursor: PublicationHistoryCursor | None = Field(
        default=None, serialization_alias="nextCursor"
    )
    status_counts: PublicationStatusCounts = Field(
        default_factory=PublicationStatusCounts, serialization_alias="statusCounts"
    )


RetryAvailability = Literal[
    "eligible",
    "reconnect_required",
    "wait",
    "not_current",
    "not_authorized",
    "not_retryable",
    "unknown_outcome",
    "publishing",
    "published",
]


class PublicationStatusOut(BaseModel):
    publication: PublicationOut | None


def _credentials() -> tuple[str, str]:
    credentials = settings.meta_facebook_credentials
    if credentials is None:
        raise HTTPException(status_code=503, detail="FACEBOOK_NOT_CONFIGURED")
    return credentials


def _hash(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _admin_redirect(*, handoff: str | None = None, error: str | None = None) -> RedirectResponse:
    destination = f"{settings.admin_portal_url}/?section=business-content"
    if handoff:
        destination += f"#facebook_handoff={handoff}"
    elif error:
        destination += f"#facebook_error={error}"
    return RedirectResponse(
        destination,
        status_code=status.HTTP_303_SEE_OTHER,
        headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"},
    )


async def _require_marketing_permission(
    actor: AuthenticatedUser | User, identity: CurrentIdentity, db: AsyncSession
) -> None:
    await policy_lock(db)
    if actor.role == "super_admin":
        policy = await current_policy(actor, db, refresh=True)
        profile = policy["user"]
        if profile is None or profile.status != "active" or profile.role != actor.role:
            raise HTTPException(status_code=403, detail="ACCESS_POLICY_INVALID")
        await require_role("admin")(profile, identity, db)
        return
    await require_permissions(actor, db, _PUBLISH_PERMISSION)


async def _assert_oauth_owner(
    oauth: FacebookOAuthState,
    actor: AuthenticatedUser | User,
    identity: dict,
    db: AsyncSession,
) -> None:
    if (
        identity.get("support_session_id")
        or actor.id != oauth.portal_user_id
        or actor.auth_user_id != oauth.auth_user_id
        or identity.get("sub") != oauth.auth_user_id
        or identity.get("session_id") != oauth.auth_session_id
        or type(identity.get("exp")) is not int
        or identity["exp"] <= int(time.time())
        or oauth.jwt_expires_at <= int(time.time())
        or actor.role != oauth.role
        or actor.status != "active"
    ):
        raise HTTPException(status_code=401, detail="FACEBOOK_OAUTH_SESSION_EXPIRED")

    await policy_lock(db)
    session_query = select(AUTH_SESSIONS.c.id).where(
        AUTH_SESSIONS.c.id == oauth.auth_session_id,
        AUTH_SESSIONS.c.user_id == oauth.auth_user_id,
        AUTH_SESSIONS.c.expires_at > func.now(),
    )
    if actor.sessions_valid_after is not None:
        session_query = session_query.where(AUTH_SESSIONS.c.created_at > actor.sessions_valid_after)
    if actor.role == "admin":
        session_query = session_query.where(AUTH_SESSIONS.c.mfaVerifiedAt.is_not(None))
    else:
        session_query = session_query.where(
            AUTH_SESSIONS.c.superAdminVerifiedAt
            > func.now() - timedelta(seconds=SUPER_ADMIN_ELEVATION_TTL_SECONDS),
            AUTH_SESSIONS.c.superAdminVerifiedAt <= func.now(),
        )
    session_is_valid = await db.scalar(session_query)
    if session_is_valid is None:
        raise HTTPException(status_code=401, detail="FACEBOOK_OAUTH_SESSION_EXPIRED")
    if actor.role != "super_admin":
        await require_permissions(actor, db, _PUBLISH_PERMISSION)


async def _graph_json(method: str, path: str, **kwargs: Any) -> dict:
    client = await get_http_client("meta-facebook", timeout=httpx.Timeout(15.0, connect=5.0))
    try:
        response = await client.request(method, path, **kwargs)
    except httpx.HTTPError as exc:
        raise FacebookProviderFailure("provider_unavailable", confirmed_rejection=False) from exc
    try:
        payload = response.json()
    except ValueError as exc:
        raise FacebookProviderFailure(
            "provider_response_invalid", confirmed_rejection=False
        ) from exc
    if not isinstance(payload, dict):
        raise FacebookProviderFailure("provider_response_invalid", confirmed_rejection=False)
    error = payload.get("error")
    provider_code = error.get("code") if isinstance(error, dict) else None
    status_code = response.status_code
    if method == "POST" and (
        300 <= status_code < 400 or (status_code < 300 and "error" in payload)
    ):
        raise FacebookProviderFailure("provider_response_invalid", confirmed_rejection=False)
    if status_code == 408 or status_code >= 500:
        raise FacebookProviderFailure("provider_unavailable", confirmed_rejection=False)
    if status_code == 429 or (
        isinstance(provider_code, int)
        and not isinstance(provider_code, bool)
        and provider_code in _RETRYABLE_META_ERROR_CODES
    ):
        raise FacebookProviderFailure("rate_limited", confirmed_rejection=True, retryable=True)
    if status_code == 401 or provider_code in {102, 190}:
        raise FacebookProviderFailure("session_expired", confirmed_rejection=True, retryable=True)
    if (
        status_code == 403
        or provider_code == 10
        or (isinstance(provider_code, int) and 200 <= provider_code <= 299)
    ):
        raise FacebookProviderFailure(
            "permission_missing", confirmed_rejection=True, retryable=True
        )
    if status_code >= 400 or isinstance(error, dict):
        media_failure = provider_code == 100 and "/photos" in str(path)
        raise FacebookProviderFailure(
            "media_rejected" if media_failure else "provider_rejected",
            confirmed_rejection=status_code < 500,
        )
    return payload


async def _discover_oauth_pages(version: str, user_token: str) -> tuple[list[dict[str, str]], bool]:
    """Read bounded pages from the same Graph path without following provider URLs."""
    candidates: dict[str, dict[str, str]] = {}
    seen_cursors: set[str] = set()
    params: dict[str, str | int] = {"fields": "id,name,access_token,tasks", "limit": 100}
    deadline = time.monotonic() + 15
    for _ in range(5):
        try:
            async with asyncio.timeout(max(0, deadline - time.monotonic())):
                accounts = await _graph_json(
                    "GET",
                    f"https://graph.facebook.com/{version}/me/accounts",
                    params=params.copy(),
                    headers={"Authorization": f"Bearer {user_token}"},
                )
        except TimeoutError:
            return list(candidates.values()), True
        raw_pages = accounts.get("data")
        if not isinstance(raw_pages, list):
            raise RuntimeError("FACEBOOK_PROVIDER_RESPONSE_INVALID")
        for page in raw_pages[:100]:
            if not isinstance(page, dict):
                continue
            page_id, page_name, page_token, tasks = (
                page.get("id"),
                page.get("name"),
                page.get("access_token"),
                page.get("tasks"),
            )
            if (
                isinstance(page_id, str)
                and _PAGE_ID.fullmatch(page_id)
                and page_id not in candidates
                and isinstance(page_name, str)
                and page_name.strip()
                and isinstance(page_token, str)
                and page_token
                and isinstance(tasks, list)
                and "CREATE_CONTENT" in tasks
            ):
                candidates[page_id] = {
                    "pageId": page_id,
                    "pageName": page_name.strip()[:180],
                    "token": page_token,
                }
        paging = accounts.get("paging")
        if not isinstance(paging, dict) or not paging.get("next"):
            return list(candidates.values()), len(raw_pages) > 100
        cursors = paging.get("cursors")
        cursor = cursors.get("after") if isinstance(cursors, dict) else None
        if not isinstance(cursor, str) or not re.fullmatch(r"[A-Za-z0-9_+=/-]{1,512}", cursor):
            break
        if cursor in seen_cursors:
            break
        seen_cursors.add(cursor)
        params["after"] = cursor
    return list(candidates.values()), True


def _state_identity(oauth: FacebookOAuthState) -> dict:
    return {
        "sub": oauth.auth_user_id,
        "session_id": oauth.auth_session_id,
        "exp": oauth.jwt_expires_at,
    }


@router.post("/oauth/start", response_model=OAuthStartOut)
async def start_facebook_oauth(
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    actor: Admin,
    identity: CurrentIdentity,
) -> OAuthStartOut:
    app_id, _ = _credentials()
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_SESSION_NOT_ALLOWED")
    await recheck_normal_session(identity, db)
    await _require_marketing_permission(actor, identity, db)
    if actor.auth_user_id is None or identity.get("session_id") is None:
        raise HTTPException(status_code=401, detail="STAFF_SESSION_REQUIRED")

    now = datetime.now(timezone.utc)
    await db.execute(delete(FacebookOAuthState).where(FacebookOAuthState.expires_at <= now))
    active_flows = await db.scalar(
        select(func.count())
        .select_from(FacebookOAuthState)
        .where(
            FacebookOAuthState.portal_user_id == actor.id,
            FacebookOAuthState.status.in_(("pending", "exchanging", "candidates")),
            FacebookOAuthState.expires_at > now,
        )
    )
    if active_flows and active_flows >= 3:
        raise HTTPException(status_code=409, detail="FACEBOOK_OAUTH_ALREADY_PENDING")

    state = secrets.token_urlsafe(32)
    db.add(
        FacebookOAuthState(
            state_hash=_hash(state),
            portal_user_id=actor.id,
            auth_user_id=actor.auth_user_id,
            auth_session_id=str(identity["session_id"]),
            role=actor.role,
            jwt_expires_at=identity["exp"],
            expires_at=now + _OAUTH_TTL,
        )
    )
    await db.flush()
    authorize_url = "https://www.facebook.com/" + settings.facebook_graph_api_version
    authorize_url += "/dialog/oauth?" + urlencode(
        {
            "client_id": app_id,
            "redirect_uri": settings.meta_facebook_redirect_uri,
            "response_type": "code",
            "scope": "pages_show_list,pages_manage_posts,pages_read_engagement",
            "state": state,
        }
    )
    return OAuthStartOut(authorize_url=authorize_url)


@router.get("/callback", include_in_schema=False)
async def facebook_oauth_callback(
    db: Annotated[AsyncSession, Depends(get_db)],
    state: Annotated[str | None, Query(max_length=128)] = None,
    code: Annotated[str | None, Query(max_length=4096)] = None,
    error: Annotated[str | None, Query(max_length=80)] = None,
) -> RedirectResponse:
    if not state or len(state) < 32:
        return _admin_redirect(error="invalid_state")
    oauth = await db.scalar(
        select(FacebookOAuthState)
        .where(FacebookOAuthState.state_hash == _hash(state))
        .with_for_update()
    )
    now = datetime.now(timezone.utc)
    if oauth is None or oauth.status != "pending" or oauth.expires_at <= now:
        return _admin_redirect(error="invalid_state")
    oauth.status = "exchanging"
    await db.commit()

    if error or not code:
        oauth.status = "failed"
        await db.commit()
        return _admin_redirect(error="authorization_denied")

    credentials = settings.meta_facebook_credentials
    if credentials is None:
        oauth.status = "failed"
        await db.commit()
        return _admin_redirect(error="not_configured")
    app_id, app_secret = credentials
    version = settings.facebook_graph_api_version
    try:
        short_token = await exchange_token(
            version,
            {
                "client_id": app_id,
                "client_secret": app_secret,
                "redirect_uri": settings.meta_facebook_redirect_uri,
                "code": code,
            },
        )
        user_token = await exchange_token(
            version,
            {
                "grant_type": "fb_exchange_token",
                "client_id": app_id,
                "client_secret": app_secret,
                "fb_exchange_token": short_token,
            },
        )
        candidates, partial = await _discover_oauth_pages(version, user_token)
        if not candidates:
            oauth.status = "failed"
            await db.commit()
            return _admin_redirect(
                error="page_discovery_limited" if partial else "no_eligible_pages"
            )

        owner = await db.get(User, oauth.portal_user_id)
        if owner is None:
            oauth.status = "failed"
            await db.commit()
            return _admin_redirect(error="session_expired")
        await _assert_oauth_owner(oauth, owner, _state_identity(oauth), db)
        handoff_code = secrets.token_urlsafe(32)
        oauth.handoff_hash = _hash(handoff_code)
        oauth.candidates_ciphertext = encrypt_secret(
            json.dumps(candidates, separators=(",", ":"), ensure_ascii=False)
        )
        oauth.status = "candidates"
        oauth.expires_at = datetime.now(timezone.utc) + _CANDIDATE_TTL
        await db.commit()
        return _admin_redirect(handoff=handoff_code)
    except HTTPException:
        await db.rollback()
        failed = await db.get(FacebookOAuthState, _hash(state))
        if failed is not None:
            failed.status = "failed"
            failed.candidates_ciphertext = None
            await db.commit()
        return _admin_redirect(error="session_expired")
    except (RuntimeError, httpx.HTTPError, ValueError):
        await db.rollback()
        failed = await db.get(FacebookOAuthState, _hash(state))
        if failed is not None:
            failed.status = "failed"
            failed.candidates_ciphertext = None
            await db.commit()
        return _admin_redirect(error="provider_connection_failed")


async def _get_handoff(
    body: HandoffIn,
    actor: Admin,
    identity: CurrentIdentity,
    db: AsyncSession,
) -> FacebookOAuthState:
    oauth = await db.scalar(
        select(FacebookOAuthState)
        .where(FacebookOAuthState.handoff_hash == _hash(body.handoff_code))
        .with_for_update()
    )
    if (
        oauth is None
        or oauth.status != "candidates"
        or oauth.expires_at <= datetime.now(timezone.utc)
    ):
        raise HTTPException(status_code=409, detail="FACEBOOK_OAUTH_HANDOFF_EXPIRED")
    await _assert_oauth_owner(oauth, actor, identity, db)
    return oauth


@router.post("/oauth/candidates", response_model=CandidatesOut)
async def get_facebook_oauth_candidates(
    body: HandoffIn,
    db: Annotated[AsyncSession, Depends(get_db)],
    actor: Admin,
    identity: CurrentIdentity,
) -> CandidatesOut:
    oauth = await _get_handoff(body, actor, identity, db)
    plaintext = decrypt_secret(oauth.candidates_ciphertext)
    try:
        pages = json.loads(plaintext or "")
    except (TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=503, detail="FACEBOOK_OAUTH_CANDIDATES_UNAVAILABLE"
        ) from exc
    return CandidatesOut(
        pages=[PageChoice(page_id=item["pageId"], page_name=item["pageName"]) for item in pages]
    )


@router.post("/oauth/complete", response_model=FacebookPageOut)
async def complete_facebook_oauth(
    body: ConnectPageIn,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    actor: Admin,
    identity: CurrentIdentity,
) -> FacebookPageOut:
    oauth = await _get_handoff(body, actor, identity, db)
    plaintext = decrypt_secret(oauth.candidates_ciphertext)
    try:
        pages = json.loads(plaintext or "")
    except (TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=503, detail="FACEBOOK_OAUTH_CANDIDATES_UNAVAILABLE"
        ) from exc
    page = next((item for item in pages if item.get("pageId") == body.page_id), None)
    if page is None:
        raise HTTPException(status_code=422, detail="FACEBOOK_PAGE_NOT_AVAILABLE")

    connection = await db.get(FacebookPageConnection, body.page_id)
    was_connected = connection.connected if connection is not None else False
    if connection is None:
        connection = FacebookPageConnection(
            page_id=body.page_id,
            page_name=page["pageName"],
            access_token_ciphertext=encrypt_secret(page["token"]),
            connected=True,
            connected_by=actor.id,
        )
        db.add(connection)
    else:
        connection.page_name = page["pageName"]
        connection.access_token_ciphertext = encrypt_secret(page["token"])
        connection.connected = True
        connection.connected_by = actor.id
    oauth.status = "consumed"
    oauth.candidates_ciphertext = None
    oauth.handoff_hash = None
    await db.flush()
    await record_event(
        db,
        event_type="meta_facebook_page_connected",
        actor_id=actor.id,
        target_type="meta_facebook_page_connection",
        target_id=body.page_id,
        previous={"connected": was_connected},
        new={"connected": True, "page_name": connection.page_name},
        reason="Facebook Page OAuth completed",
        request_id=request.headers.get("x-request-id"),
    )
    return FacebookPageOut(
        page_id=connection.page_id,
        page_name=connection.page_name,
        connected_at=connection.created_at,
        connection_updated_at=connection.updated_at or connection.created_at,
        has_stored_authorization=bool(connection.access_token_ciphertext),
    )


@router.get("/pages", response_model=PagesOut)
async def list_facebook_pages(
    db: Annotated[AsyncSession, Depends(get_db)], actor: Admin, identity: CurrentIdentity
) -> PagesOut:
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_SESSION_NOT_ALLOWED")
    await _require_marketing_permission(actor, identity, db)
    rows = (
        await db.scalars(
            select(FacebookPageConnection)
            .where(FacebookPageConnection.connected.is_(True))
            .order_by(FacebookPageConnection.page_name, FacebookPageConnection.page_id)
        )
    ).all()
    return PagesOut(
        can_connect=settings.meta_facebook_credentials is not None,
        pages=[
            FacebookPageOut(
                page_id=row.page_id,
                page_name=row.page_name,
                connected_at=row.created_at,
                connection_updated_at=row.updated_at,
                has_stored_authorization=bool(row.access_token_ciphertext),
            )
            for row in rows
        ],
    )


@router.post("/pages/{page_id}/check", response_model=FacebookConnectionHealth)
async def check_facebook_page(
    page_id: Annotated[str, Path(pattern=r"^[0-9]{1,64}$")],
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    actor: Admin,
    identity: CurrentIdentity,
) -> FacebookConnectionHealth:
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_SESSION_NOT_ALLOWED")
    await recheck_normal_session(identity, db)
    await _require_marketing_permission(actor, identity, db)
    connection = await db.get(FacebookPageConnection, page_id)
    if connection is None or not connection.connected:
        raise HTTPException(status_code=404, detail="FACEBOOK_PAGE_NOT_CONNECTED")

    actor_id, role = actor.id, actor.role

    async def authorize_again():
        current = await db.get(User, actor_id, populate_existing=True)
        if (
            not current
            or current.role != role
            or current.status != "active"
            or current.password_change_required
        ):
            raise HTTPException(403, "INSUFFICIENT_PERMISSION")
        await _require_marketing_permission(current, identity, db)
        await recheck_normal_session(identity, db)

    result = await verify_page(db, connection, reauthorize=authorize_again)
    if not result:
        raise HTTPException(404, "FACEBOOK_PAGE_NOT_CONNECTED")
    response.headers["Cache-Control"] = "no-store"
    return result


monitor_router = APIRouter(prefix="/api/v1/super-admin/facebook", tags=["super-admin"])


class PageMonitorOut(FacebookPageOut):
    health: FacebookConnectionHealth | None
    verified_at: datetime | None = Field(serialization_alias="verifiedAt")


@monitor_router.get("/pages")
async def facebook_monitors(
    db: Annotated[AsyncSession, Depends(get_db)],
    actor: SuperAdmin,
    identity: CurrentIdentity,
    response: Response,
) -> list[PageMonitorOut]:
    if identity.get("support_session_id"):
        raise HTTPException(403, "SUPPORT_SESSION_NOT_ALLOWED")
    await recheck_normal_session(identity, db)
    response.headers["Cache-Control"] = "no-store"
    rows = await db.execute(
        select(FacebookPageConnection, SystemSetting)
        .outerjoin(
            SystemSetting, SystemSetting.key == "fb_health:" + FacebookPageConnection.page_id
        )
        .where(FacebookPageConnection.connected.is_(True))
    )
    result = []
    for page, setting in rows:
        record = observation(setting, page)
        result.append(
            PageMonitorOut(
                page_id=page.page_id,
                page_name=page.page_name,
                connected_at=page.created_at,
                connection_updated_at=page.updated_at,
                has_stored_authorization=bool(page.access_token_ciphertext),
                health=record.health if record else None,
                verified_at=record.verified_at if record else None,
            )
        )
    return result


@router.delete("/pages/{page_id}", status_code=status.HTTP_204_NO_CONTENT)
async def disconnect_facebook_page(
    page_id: Annotated[str, Path(pattern=r"^[0-9]{1,64}$")],
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    actor: Admin,
    identity: CurrentIdentity,
) -> None:
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_SESSION_NOT_ALLOWED")
    await _require_marketing_permission(actor, identity, db)
    connection = await db.get(FacebookPageConnection, page_id, with_for_update=True)
    if connection is not None:
        was_connected = connection.connected
        connection.connected = False
        connection.access_token_ciphertext = None
        await record_event(
            db,
            event_type="meta_facebook_page_disconnected",
            actor_id=actor.id,
            target_type="meta_facebook_page_connection",
            target_id=page_id,
            previous={"connected": was_connected, "page_name": connection.page_name},
            new={"connected": False},
            reason="Facebook Page disconnected from AlphaTrade",
            request_id=request.headers.get("x-request-id"),
        )


def _publication_out(
    row: FacebookPublicationAttempt | FacebookPublication | None,
) -> PublicationOut | None:
    if row is None:
        return None
    post_url = (
        f"https://www.facebook.com/{quote(row.provider_post_id, safe='_')}"
        if row.provider_post_id
        else None
    )
    if row.provider_post_id and re.fullmatch(r"[1-9][0-9]*_[1-9][0-9]*", row.provider_post_id):
        page, post = row.provider_post_id.split("_")
        post_url = f"https://www.facebook.com/{page}/posts/{post}"
    return PublicationOut(
        operation_id=row.operation_id,
        page_id=row.page_id,
        revision_id=row.revision_id,
        status=cast(Literal["publishing", "published", "failed", "unknown"], row.status),
        post_url=post_url,
        error_code=row.error_code,
        retryable=bool(getattr(row, "retryable", False)),
        correlation_id=getattr(row, "correlation_id", None),
        attempt_number=int(getattr(row, "attempt_number", 1)),
        retry_of_operation_id=getattr(row, "retry_of_operation_id", None),
        created_at=getattr(row, "created_at", None),
    )


def _request_correlation_id(request: Request) -> str | None:
    return getattr(request.state, "request_id", None)


async def _ensure_attempt_ledger(
    db: AsyncSession, publication: FacebookPublication
) -> FacebookPublicationAttempt:
    attempt = await db.get(FacebookPublicationAttempt, publication.operation_id)
    if attempt is not None:
        return attempt
    previous_number = await db.scalar(
        select(func.max(FacebookPublicationAttempt.attempt_number)).where(
            FacebookPublicationAttempt.page_id == publication.page_id,
            FacebookPublicationAttempt.revision_id == publication.revision_id,
        )
    )
    attempt = FacebookPublicationAttempt(
        operation_id=publication.operation_id,
        page_id=publication.page_id,
        revision_id=publication.revision_id,
        request_hash=publication.request_hash,
        language=publication.language,
        status=publication.status,
        provider_post_id=publication.provider_post_id,
        error_code=publication.error_code,
        retryable=False,
        attempt_number=(previous_number or 0) + 1,
        mode="reviewed",
        actor_id=publication.actor_id,
        created_at=publication.created_at,
        updated_at=publication.updated_at,
    )
    db.add(attempt)
    await db.flush()
    return attempt


async def _mark_stale_publication_unconfirmed(
    db: AsyncSession,
    publication: FacebookPublication,
    attempt: FacebookPublicationAttempt,
    request: Request,
    *,
    actor_id: int,
) -> None:
    now = datetime.now(timezone.utc)
    if attempt.status != "publishing" or attempt.updated_at > now - _PUBLICATION_STALE_AFTER:
        return
    attempt.status = "unknown"
    attempt.error_code = "publication_unconfirmed"
    attempt.retryable = False
    attempt.updated_at = now
    if publication.operation_id == attempt.operation_id:
        publication.status = "unknown"
        publication.error_code = "publication_unconfirmed"
        publication.updated_at = now
    await _audit_publication(
        db,
        attempt,
        request,
        direct=attempt.mode == "direct",
        audit_actor_id=actor_id,
    )


async def _reconcile_unledgered_publications(db: AsyncSession) -> None:
    rows = (
        await db.scalars(
            select(FacebookPublication)
            .outerjoin(
                FacebookPublicationAttempt,
                FacebookPublicationAttempt.operation_id == FacebookPublication.operation_id,
            )
            .where(FacebookPublicationAttempt.operation_id.is_(None))
            .order_by(FacebookPublication.created_at.desc())
            .limit(100)
            .with_for_update(of=FacebookPublication)
        )
    ).all()
    for row in rows:
        await _ensure_attempt_ledger(db, row)


def _retry_projection(
    attempt: FacebookPublicationAttempt,
    *,
    revision_owner_id: int,
    current_operation_id: UUID,
    actor_id: int,
    page_connected: bool,
    has_page_token: bool,
    page_updated_at: datetime,
    now: datetime | None = None,
) -> tuple[RetryAvailability, datetime | None]:
    """Project current retry eligibility without weakening the locked retry checks."""
    if attempt.status == "published":
        return "published", None
    if attempt.status == "unknown":
        return "unknown_outcome", None
    if attempt.status == "publishing":
        return "publishing", None
    if attempt.operation_id != current_operation_id:
        return "not_current", None
    if attempt.mode == "direct" and revision_owner_id != actor_id:
        return "not_authorized", None
    if not attempt.retryable:
        return "not_retryable", None
    if not page_connected or not has_page_token:
        return "reconnect_required", None
    if attempt.error_code in {"session_expired", "permission_missing"} and (
        page_updated_at <= attempt.updated_at
    ):
        return "reconnect_required", None
    if attempt.error_code == "rate_limited":
        retry_at = attempt.updated_at + _RATE_LIMIT_RETRY_DELAY
        if (now or datetime.now(timezone.utc)) < retry_at:
            return "wait", retry_at
    return "eligible", None


def _publication_history_item(
    attempt: FacebookPublicationAttempt,
    product_id: int,
    product_name: str,
    revision_version: int,
    revision_owner_id: int,
    page_name: str,
    page_connected: bool,
    has_page_token: bool,
    page_updated_at: datetime,
    submitted_by: str | None,
    current_operation_id: UUID,
    actor_id: int,
) -> PublicationHistoryItem:
    publication = _publication_out(attempt)
    assert publication is not None
    retry_availability, retry_available_at = _retry_projection(
        attempt,
        revision_owner_id=revision_owner_id,
        current_operation_id=current_operation_id,
        actor_id=actor_id,
        page_connected=page_connected,
        has_page_token=has_page_token,
        page_updated_at=page_updated_at,
    )
    publication.retryable = retry_availability == "eligible"
    return PublicationHistoryItem(
        **publication.model_dump(),
        product_id=product_id,
        product_name=product_name,
        revision_version=revision_version,
        page_name=page_name,
        language=cast(Literal["en", "ta", "si"], attempt.language),
        submitted_by=submitted_by,
        retry_availability=retry_availability,
        retry_available_at=retry_available_at,
    )


def _history_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None or value.utcoffset() is None:
        raise HTTPException(status_code=422, detail="INVALID_FACEBOOK_HISTORY_FILTER")
    return value.astimezone(timezone.utc)


def _history_uuid(value: str | None) -> UUID | None:
    if value is None:
        return None
    try:
        parsed = UUID(value)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="INVALID_FACEBOOK_HISTORY_FILTER") from exc
    if str(parsed) != value:
        raise HTTPException(status_code=422, detail="INVALID_FACEBOOK_HISTORY_FILTER")
    return parsed


def _facebook_history_source():
    return (
        FacebookPublicationAttempt.__table__.join(
            PromotionRevision, PromotionRevision.id == FacebookPublicationAttempt.revision_id
        )
        .join(
            FacebookPageConnection,
            FacebookPageConnection.page_id == FacebookPublicationAttempt.page_id,
        )
        .join(
            FacebookPublication,
            (FacebookPublication.page_id == FacebookPublicationAttempt.page_id)
            & (FacebookPublication.revision_id == FacebookPublicationAttempt.revision_id),
        )
        .join(User, User.id == FacebookPublicationAttempt.actor_id)
    )


@router.get("/publications", response_model=PublicationHistoryOut)
async def list_facebook_publication_history(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    actor: Admin,
    identity: CurrentIdentity,
    limit: Annotated[int, Query(ge=1, le=50)] = 25,
    offset: Annotated[int, Query(ge=0, le=5000)] = 0,
    page_id: Annotated[str | None, Query(alias="pageId", pattern=r"^[1-9][0-9]{0,63}$")] = None,
    product_id: Annotated[int | None, Query(alias="productId", ge=1)] = None,
    revision_id: Annotated[str | None, Query(alias="revisionId")] = None,
    status_filter: Annotated[
        Literal["published", "failed", "publishing", "unknown"] | None,
        Query(alias="status"),
    ] = None,
    language_filter: Annotated[Literal["en", "ta", "si"] | None, Query(alias="language")] = None,
    created_from: Annotated[datetime | None, Query(alias="createdFrom")] = None,
    created_to: Annotated[datetime | None, Query(alias="createdTo")] = None,
    product_search: Annotated[
        str | None, Query(alias="productSearch", min_length=1, max_length=80)
    ] = None,
    before_created_at: Annotated[datetime | None, Query(alias="beforeCreatedAt")] = None,
    before_operation_id: Annotated[str | None, Query(alias="beforeOperationId")] = None,
) -> PublicationHistoryOut:
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_SESSION_NOT_ALLOWED")
    await _require_marketing_permission(actor, identity, db)

    revision_uuid = _history_uuid(revision_id)
    cursor_operation_id = _history_uuid(before_operation_id)
    from_utc = _history_utc(created_from)
    to_utc = _history_utc(created_to)
    cursor_created_at = _history_utc(before_created_at)
    if from_utc is not None and to_utc is not None and from_utc >= to_utc:
        raise HTTPException(status_code=422, detail="INVALID_FACEBOOK_HISTORY_FILTER")
    if (cursor_created_at is None) != (cursor_operation_id is None) or (
        cursor_created_at is not None and offset != 0
    ):
        raise HTTPException(status_code=422, detail="INVALID_FACEBOOK_HISTORY_FILTER")
    if product_search is not None:
        product_search = product_search.strip()
        if not product_search or len(product_search) > 80:
            raise HTTPException(status_code=422, detail="INVALID_FACEBOOK_HISTORY_FILTER")

    await _reconcile_unledgered_publications(db)
    stale_rows = (
        await db.scalars(
            select(FacebookPublication)
            .where(
                FacebookPublication.status == "publishing",
                FacebookPublication.updated_at
                <= datetime.now(timezone.utc) - _PUBLICATION_STALE_AFTER,
            )
            .order_by(FacebookPublication.created_at)
            .limit(100)
            .with_for_update()
        )
    ).all()
    for publication in stale_rows:
        attempt = await _ensure_attempt_ledger(db, publication)
        await _mark_stale_publication_unconfirmed(
            db, publication, attempt, request, actor_id=actor.id
        )

    history_source = _facebook_history_source()
    base_filters = []
    if page_id is not None:
        base_filters.append(FacebookPublicationAttempt.page_id == page_id)
    if product_id is not None:
        base_filters.append(PromotionRevision.product_id == product_id)
    if revision_uuid is not None:
        base_filters.append(FacebookPublicationAttempt.revision_id == str(revision_uuid))
    if language_filter is not None:
        base_filters.append(FacebookPublicationAttempt.language == language_filter)
    if from_utc is not None:
        base_filters.append(FacebookPublicationAttempt.created_at >= from_utc)
    if to_utc is not None:
        base_filters.append(FacebookPublicationAttempt.created_at < to_utc)
    if product_search is not None:
        escaped_search = (
            product_search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        )
        base_filters.append(
            PromotionRevision.product_name_snapshot.ilike(f"%{escaped_search}%", escape="\\")
        )

    status_counts_rows = await db.execute(
        select(FacebookPublicationAttempt.status, func.count())
        .select_from(history_source)
        .where(*base_filters)
        .group_by(FacebookPublicationAttempt.status)
    )
    status_counts = {state: count for state, count in status_counts_rows.all()}
    count_filters = list(base_filters)
    if status_filter is not None:
        count_filters.append(FacebookPublicationAttempt.status == status_filter)
    count = (
        await db.scalar(select(func.count()).select_from(history_source).where(*count_filters)) or 0
    )
    row_filters = list(count_filters)
    if cursor_created_at is not None and cursor_operation_id is not None:
        row_filters.append(
            or_(
                FacebookPublicationAttempt.created_at < cursor_created_at,
                and_(
                    FacebookPublicationAttempt.created_at == cursor_created_at,
                    FacebookPublicationAttempt.operation_id < cursor_operation_id,
                ),
            )
        )
    rows = (
        await db.execute(
            select(
                FacebookPublicationAttempt,
                PromotionRevision.product_id,
                PromotionRevision.product_name_snapshot,
                PromotionRevision.version,
                PromotionRevision.created_by,
                FacebookPageConnection.page_name,
                FacebookPageConnection.connected,
                FacebookPageConnection.access_token_ciphertext.is_not(None),
                FacebookPageConnection.updated_at,
                User.contact_name,
                FacebookPublication.operation_id,
            )
            .select_from(history_source)
            .where(*row_filters)
            .order_by(
                FacebookPublicationAttempt.created_at.desc(),
                FacebookPublicationAttempt.operation_id.desc(),
            )
            .limit(limit + 1)
            .offset(offset if cursor_created_at is None else 0)
        )
    ).all()
    has_more = len(rows) > limit
    visible_rows = rows[:limit]
    next_cursor = None
    if has_more and visible_rows:
        last_created_at = visible_rows[-1][0].created_at
        if last_created_at.tzinfo is None:
            last_created_at = last_created_at.replace(tzinfo=timezone.utc)
        next_cursor = PublicationHistoryCursor(
            before_created_at=last_created_at,
            before_operation_id=visible_rows[-1][0].operation_id,
        )
    return PublicationHistoryOut(
        items=[
            _publication_history_item(
                attempt,
                product_id,
                product_name,
                revision_version,
                revision_owner_id,
                page_name,
                page_connected,
                has_page_token,
                page_updated_at,
                contact_name,
                current_operation_id,
                actor.id,
            )
            for (
                attempt,
                product_id,
                product_name,
                revision_version,
                revision_owner_id,
                page_name,
                page_connected,
                has_page_token,
                page_updated_at,
                contact_name,
                current_operation_id,
            ) in visible_rows
        ],
        total=count,
        limit=limit,
        offset=offset,
        next_cursor=next_cursor,
        status_counts=PublicationStatusCounts(
            published=status_counts.get("published", 0),
            failed=status_counts.get("failed", 0),
            publishing=status_counts.get("publishing", 0),
            unknown=status_counts.get("unknown", 0),
        ),
    )


@router.get("/publications/{revision_id}", response_model=PublicationStatusOut)
async def get_facebook_publication(
    revision_id: Annotated[str, Path(pattern=r"^[0-9a-f-]{36}$")],
    page_id: Annotated[str, Query(pattern=r"^[0-9]{1,64}$", alias="pageId")],
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    actor: Admin,
    identity: CurrentIdentity,
) -> PublicationStatusOut:
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_SESSION_NOT_ALLOWED")
    await _require_marketing_permission(actor, identity, db)
    current = await db.scalar(
        select(FacebookPublication)
        .where(
            FacebookPublication.page_id == page_id,
            FacebookPublication.revision_id == revision_id,
        )
        .with_for_update()
    )
    if current is None:
        return PublicationStatusOut(publication=None)
    attempt = await _ensure_attempt_ledger(db, current)
    await _mark_stale_publication_unconfirmed(db, current, attempt, request, actor_id=actor.id)
    return PublicationStatusOut(publication=_publication_out(attempt))


def _publication_hash(body: PublishPreviewIn, revision: PromotionRevision) -> str:
    # Keep the stored hash compatible with receipts from the reviewed path.
    return _hash(
        json.dumps(
            [body.page_id, body.revision_id, revision.content_hash, body.language],
            separators=(",", ":"),
        )
    )


def _preview_signature(
    body: PublishPreviewIn,
    actor: AuthenticatedUser,
    identity: CurrentIdentity,
    connection: FacebookPageConnection,
    request_hash: str,
    expires: str,
    mode: str,
) -> str:
    key = settings.runtime_settings_encryption_key
    if not key:
        raise HTTPException(status_code=503, detail="FACEBOOK_NOT_CONFIGURED")
    claims = [
        "facebook-publish-preview:feed:v3",
        settings.buyer_portal_url,
        settings.admin_portal_url,
        actor.id,
        identity["sub"],
        identity["session_id"],
        str(body.operation_id),
        str(body.retry_of_operation_id or ""),
        mode,
        connection.page_name,
        connection.updated_at.isoformat(),
        _hash(connection.access_token_ciphertext or ""),
        request_hash,
        expires,
    ]
    return hmac.new(key.encode(), json.dumps(claims).encode(), hashlib.sha256).hexdigest()


async def _connected_page(db: AsyncSession, page_id: str, *, lock: bool) -> FacebookPageConnection:
    connection = await db.get(FacebookPageConnection, page_id, with_for_update=lock)
    if connection is None or not connection.connected:
        raise HTTPException(status_code=404, detail="FACEBOOK_PAGE_NOT_CONNECTED")
    return connection


async def _retry_source(
    db: AsyncSession,
    body: PublishPreviewIn,
    *,
    lock: bool,
) -> FacebookPublicationAttempt:
    source_id = body.retry_of_operation_id
    if source_id is None:
        raise HTTPException(status_code=409, detail="FACEBOOK_RETRY_NOT_AVAILABLE")
    source = await db.get(FacebookPublicationAttempt, source_id, with_for_update=lock)
    if (
        source is None
        or source.page_id != body.page_id
        or source.revision_id != body.revision_id
        or source.language != body.language
        or source.status != "failed"
        or not source.retryable
    ):
        raise HTTPException(status_code=409, detail="FACEBOOK_RETRY_NOT_AVAILABLE")
    current = await db.scalar(
        select(FacebookPublication)
        .where(
            FacebookPublication.page_id == body.page_id,
            FacebookPublication.revision_id == body.revision_id,
        )
        .with_for_update()
    )
    if current is None or current.operation_id != source.operation_id or current.status != "failed":
        raise HTTPException(status_code=409, detail="FACEBOOK_RETRY_NOT_AVAILABLE")
    connection = await _connected_page(db, body.page_id, lock=lock)
    if not connection.access_token_ciphertext:
        raise HTTPException(status_code=503, detail="FACEBOOK_PAGE_TOKEN_UNAVAILABLE")
    if source.error_code in {"session_expired", "permission_missing"} and (
        connection.updated_at <= source.updated_at
    ):
        raise HTTPException(status_code=409, detail="FACEBOOK_PAGE_RECONNECT_REQUIRED")
    if source.error_code == "rate_limited" and (
        source.updated_at > datetime.now(timezone.utc) - _RATE_LIMIT_RETRY_DELAY
    ):
        raise HTTPException(status_code=409, detail="FACEBOOK_RETRY_WAIT")
    return source


def _caption(revision: PromotionRevision, language: str) -> str:
    caption = revision.captions_json.get(language)
    if not isinstance(caption, str) or not caption.strip():
        raise HTTPException(status_code=409, detail="FACEBOOK_CAPTION_UNAVAILABLE")
    return caption.strip()


def _require_direct_admin(actor: AuthenticatedUser) -> None:
    if actor.role not in {"admin", "super_admin"}:
        raise HTTPException(status_code=403, detail="INSUFFICIENT_PERMISSION")


@router.post("/publish/preview", response_model=PublishPreviewOut)
async def preview_facebook_draft(
    body: PublishPreviewIn,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    actor: Admin,
    identity: CurrentIdentity,
) -> PublishPreviewOut:
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_SESSION_NOT_ALLOWED")
    _require_direct_admin(actor)
    await _require_marketing_permission(actor, identity, db)
    await recheck_normal_session(identity, db)
    retry_source = await _retry_source(db, body, lock=True) if body.retry_of_operation_id else None
    if retry_source is not None and retry_source.mode == "reviewed":
        revision = await approved_promotion_revision(db, body.revision_id, lock=False)
    else:
        revision = await facebook_draft_revision(db, body.revision_id, actor.id, lock=False)
    connection = await _connected_page(db, body.page_id, lock=False)
    if not connection.access_token_ciphertext:
        raise HTTPException(status_code=503, detail="FACEBOOK_PAGE_TOKEN_UNAVAILABLE")
    expires = str(int(time.time()) + _PREVIEW_TTL_SECONDS)
    signature = _preview_signature(
        body,
        actor,
        identity,
        connection,
        _publication_hash(body, revision),
        expires,
        retry_source.mode if retry_source is not None else "direct",
    )
    response.headers["Cache-Control"] = "no-store"
    return PublishPreviewOut(
        page_id=connection.page_id,
        page_name=connection.page_name,
        image_url=revision.asset_url_snapshot,
        caption=_caption(revision, body.language),
        link=facebook_product_link(revision),
        language=body.language,
        preview_token=f"{expires}.{signature}",
    )


async def _audit_publication(
    db: AsyncSession,
    publication: FacebookPublicationAttempt | FacebookPublication,
    request: Request,
    *,
    direct: bool,
    audit_actor_id: int | None = None,
) -> None:
    await record_event(
        db,
        event_type="meta_facebook_publication",
        actor_id=audit_actor_id or publication.actor_id,
        target_type="meta_facebook_publication",
        target_id=str(publication.operation_id),
        new={
            "page_id": publication.page_id,
            "revision_id": publication.revision_id,
            "language": publication.language,
            "mode": "direct" if direct else "reviewed",
            "outcome": publication.status,
            "meta_post_id": publication.provider_post_id,
            "error_code": publication.error_code,
            "attempt_number": getattr(publication, "attempt_number", 1),
            "retry_of_operation_id": str(getattr(publication, "retry_of_operation_id", None))
            if getattr(publication, "retry_of_operation_id", None)
            else None,
            "correlation_id": getattr(publication, "correlation_id", None),
        },
        request_id=_request_correlation_id(request),
    )


@router.post("/publish", response_model=PublicationOut, status_code=status.HTTP_200_OK)
async def publish_facebook_page(
    body: PublishIn,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    actor: Admin,
    identity: CurrentIdentity,
) -> PublicationOut:
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_SESSION_NOT_ALLOWED")
    await recheck_normal_session(identity, db)
    await _require_marketing_permission(actor, identity, db)
    prior_operation = await db.get(FacebookPublicationAttempt, body.operation_id)
    if prior_operation is not None:
        if (
            prior_operation.page_id != body.page_id
            or prior_operation.revision_id != body.revision_id
            or prior_operation.language != body.language
            or prior_operation.retry_of_operation_id != body.retry_of_operation_id
        ):
            raise HTTPException(status_code=409, detail="FACEBOOK_OPERATION_ID_REUSED")
        return _publication_out(prior_operation)  # type: ignore[return-value]

    retry_source = None
    if body.retry_of_operation_id is not None:
        if body.preview_token is None:
            raise HTTPException(status_code=409, detail="FACEBOOK_RETRY_PREVIEW_REQUIRED")
        retry_source = await _retry_source(db, body, lock=True)
        mode = retry_source.mode
    else:
        mode = "direct" if body.preview_token is not None else "reviewed"

    if mode == "direct":
        _require_direct_admin(actor)
        await lock_normal_session(identity, db)
        revision = await facebook_draft_revision(db, body.revision_id, actor.id, lock=True)
    else:
        revision = await approved_promotion_revision(db, body.revision_id, lock=True)

    connection = await _connected_page(db, body.page_id, lock=True)
    request_hash = _publication_hash(body, revision)
    if retry_source is not None and retry_source.request_hash != request_hash:
        raise HTTPException(status_code=409, detail="FACEBOOK_PREVIEW_STALE")
    if body.preview_token is not None:
        await recheck_normal_session(identity, db)
        if mode == "direct":
            await require_role("admin")(actor, identity, db)
        expires, signature = body.preview_token.split(".")
        expected = _preview_signature(
            body, actor, identity, connection, request_hash, expires, mode
        )
        if int(expires) <= time.time() or not hmac.compare_digest(signature, expected):
            raise HTTPException(status_code=409, detail="FACEBOOK_PREVIEW_STALE")

    page_token = decrypt_secret(connection.access_token_ciphertext)
    if not page_token:
        raise HTTPException(status_code=503, detail="FACEBOOK_PAGE_TOKEN_UNAVAILABLE")
    message = _caption(revision, body.language)
    link = facebook_product_link(revision)
    publication = await db.scalar(
        select(FacebookPublication)
        .where(
            FacebookPublication.page_id == body.page_id,
            FacebookPublication.revision_id == body.revision_id,
        )
        .with_for_update()
    )
    if publication is not None:
        current_attempt = await _ensure_attempt_ledger(db, publication)
        await _mark_stale_publication_unconfirmed(
            db, publication, current_attempt, request, actor_id=actor.id
        )
        if publication.status in {"publishing", "published", "unknown"}:
            return _publication_out(current_attempt)  # type: ignore[return-value]
        if (
            publication.status != "failed"
            or retry_source is None
            or publication.operation_id != retry_source.operation_id
        ):
            raise HTTPException(status_code=409, detail="FACEBOOK_PUBLICATION_ALREADY_ATTEMPTED")
    elif retry_source is not None:
        raise HTTPException(status_code=409, detail="FACEBOOK_RETRY_NOT_AVAILABLE")

    attempt_number = retry_source.attempt_number + 1 if retry_source is not None else 1
    correlation_id = _request_correlation_id(request)
    attempt = FacebookPublicationAttempt(
        operation_id=body.operation_id,
        page_id=body.page_id,
        revision_id=body.revision_id,
        request_hash=request_hash,
        language=body.language,
        status="publishing",
        retryable=False,
        correlation_id=correlation_id,
        retry_of_operation_id=body.retry_of_operation_id,
        attempt_number=attempt_number,
        mode=mode,
        actor_id=actor.id,
    )
    db.add(attempt)
    if publication is None:
        publication = FacebookPublication(
            operation_id=body.operation_id,
            page_id=body.page_id,
            revision_id=body.revision_id,
            request_hash=request_hash,
            language=body.language,
            actor_id=actor.id,
            status="publishing",
        )
        db.add(publication)
    else:
        publication.operation_id = body.operation_id
        publication.request_hash = request_hash
        publication.language = body.language
        publication.status = "publishing"
        publication.provider_post_id = None
        publication.error_code = None
        publication.actor_id = actor.id
        publication.updated_at = datetime.now(timezone.utc)
    await _audit_publication(db, attempt, request, direct=mode == "direct")
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        concurrent_operation = await db.get(FacebookPublicationAttempt, body.operation_id)
        if concurrent_operation is not None:
            return _publication_out(concurrent_operation)  # type: ignore[return-value]
        concurrent_intent = await db.scalar(
            select(FacebookPublication).where(
                FacebookPublication.page_id == body.page_id,
                FacebookPublication.revision_id == body.revision_id,
            )
        )
        if concurrent_intent is not None:
            concurrent_attempt = await _ensure_attempt_ledger(db, concurrent_intent)
            return _publication_out(concurrent_attempt)  # type: ignore[return-value]
        raise HTTPException(
            status_code=409, detail="FACEBOOK_PUBLICATION_ALREADY_ATTEMPTED"
        ) from exc

    try:
        result = await _graph_json(
            "POST",
            f"https://graph.facebook.com/{settings.facebook_graph_api_version}/{body.page_id}/feed",
            data={"link": link, "message": message, "published": "true"},
            headers={"Authorization": f"Bearer {page_token}"},
        )
        post_id = result.get("id")
        if (
            not isinstance(post_id, str)
            or len(post_id) > 128
            or not re.fullmatch(re.escape(body.page_id) + r"_[1-9][0-9]*", post_id)
        ):
            attempt.status = "unknown"
            attempt.error_code = "provider_response_invalid"
        else:
            attempt.status = "published"
            attempt.provider_post_id = post_id
    except FacebookProviderFailure as exc:
        attempt.status = "failed" if exc.confirmed_rejection else "unknown"
        attempt.error_code = exc.code
        attempt.retryable = exc.retryable and exc.confirmed_rejection
    except Exception:
        attempt.status = "unknown"
        attempt.error_code = "publication_unconfirmed"
        attempt.retryable = False

    publication.status = attempt.status
    publication.provider_post_id = attempt.provider_post_id
    publication.error_code = attempt.error_code
    await _audit_publication(db, attempt, request, direct=mode == "direct")
    await db.commit()
    return _publication_out(attempt)  # type: ignore[return-value]


__all__ = ["router"]
