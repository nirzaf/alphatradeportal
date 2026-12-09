"""OAuth and explicitly confirmed Facebook Page publishing."""

from __future__ import annotations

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
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.facebook_publishing_models import (
    FacebookOAuthState,
    FacebookPageConnection,
    FacebookPublication,
)
from app.modules.administration.promotion_models import PromotionRevision
from app.modules.administration.promotion_service import (
    approved_promotion_revision,
    facebook_draft_revision,
)
from app.modules.buyers.public import User
from app.platform.auth.access import (
    AUTH_SESSIONS,
    SUPER_ADMIN_ELEVATION_TTL_SECONDS,
    Admin,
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


class PagesOut(BaseModel):
    can_connect: bool = Field(serialization_alias="canConnect")
    pages: list[FacebookPageOut]


class PublishPreviewIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    operation_id: UUID = Field(alias="operationId")
    page_id: StrictStr = Field(min_length=1, max_length=64, alias="pageId")
    revision_id: StrictStr = Field(min_length=36, max_length=36, alias="revisionId")
    language: Literal["en", "ta", "si"]

    @field_validator("operation_id", mode="before")
    @classmethod
    def operation_id_is_canonical(cls, value: object) -> str:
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
    actor: AuthenticatedUser, identity: CurrentIdentity, db: AsyncSession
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
        raise RuntimeError("FACEBOOK_PROVIDER_UNAVAILABLE") from exc
    try:
        payload = response.json()
    except ValueError as exc:
        raise RuntimeError("FACEBOOK_PROVIDER_RESPONSE_INVALID") from exc
    if not isinstance(payload, dict):
        raise RuntimeError("FACEBOOK_PROVIDER_RESPONSE_INVALID")
    if response.status_code >= 400 or isinstance(payload.get("error"), dict):
        raise RuntimeError("FACEBOOK_PROVIDER_REJECTED")
    return payload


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
    token_path = f"https://graph.facebook.com/{version}/oauth/access_token"
    try:
        token_result = await _graph_json(
            "GET",
            token_path,
            params={
                "client_id": app_id,
                "client_secret": app_secret,
                "redirect_uri": settings.meta_facebook_redirect_uri,
                "code": code,
            },
        )
        short_token = token_result.get("access_token")
        if not isinstance(short_token, str) or not short_token:
            raise RuntimeError("FACEBOOK_PROVIDER_RESPONSE_INVALID")
        long_token_result = await _graph_json(
            "GET",
            token_path,
            params={
                "grant_type": "fb_exchange_token",
                "client_id": app_id,
                "client_secret": app_secret,
                "fb_exchange_token": short_token,
            },
        )
        user_token = long_token_result.get("access_token")
        if not isinstance(user_token, str) or not user_token:
            raise RuntimeError("FACEBOOK_PROVIDER_RESPONSE_INVALID")
        accounts = await _graph_json(
            "GET",
            f"https://graph.facebook.com/{version}/me/accounts",
            params={"fields": "id,name,access_token,tasks", "limit": 100},
            headers={"Authorization": f"Bearer {user_token}"},
        )
        raw_pages = accounts.get("data")
        if not isinstance(raw_pages, list):
            raise RuntimeError("FACEBOOK_PROVIDER_RESPONSE_INVALID")
        candidates = []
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
                and isinstance(page_name, str)
                and page_name.strip()
                and isinstance(page_token, str)
                and page_token
                and isinstance(tasks, list)
                and "CREATE_CONTENT" in tasks
            ):
                candidates.append(
                    {"pageId": page_id, "pageName": page_name.strip()[:180], "token": page_token}
                )
        if not candidates:
            oauth.status = "failed"
            await db.commit()
            return _admin_redirect(error="no_eligible_pages")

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
                page_id=row.page_id, page_name=row.page_name, connected_at=row.created_at
            )
            for row in rows
        ],
    )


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


def _publication_out(row: FacebookPublication | None) -> PublicationOut | None:
    if row is None:
        return None
    post_url = (
        f"https://www.facebook.com/{quote(row.provider_post_id, safe='_')}"
        if row.provider_post_id
        else None
    )
    return PublicationOut(
        operation_id=row.operation_id,
        page_id=row.page_id,
        revision_id=row.revision_id,
        status=cast(Literal["publishing", "published", "failed", "unknown"], row.status),
        post_url=post_url,
        error_code=row.error_code,
    )


@router.get("/publications/{revision_id}", response_model=PublicationStatusOut)
async def get_facebook_publication(
    revision_id: Annotated[str, Path(pattern=r"^[0-9a-f-]{36}$")],
    page_id: Annotated[str, Query(pattern=r"^[0-9]{1,64}$", alias="pageId")],
    db: Annotated[AsyncSession, Depends(get_db)],
    actor: Admin,
    identity: CurrentIdentity,
) -> PublicationStatusOut:
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_SESSION_NOT_ALLOWED")
    await _require_marketing_permission(actor, identity, db)
    row = await db.scalar(
        select(FacebookPublication).where(
            FacebookPublication.page_id == page_id,
            FacebookPublication.revision_id == revision_id,
        )
    )
    return PublicationStatusOut(publication=_publication_out(row))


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
) -> str:
    key = settings.runtime_settings_encryption_key
    if not key:
        raise HTTPException(status_code=503, detail="FACEBOOK_NOT_CONFIGURED")
    claims = [
        "facebook-draft-preview:v1",
        settings.admin_portal_url,
        actor.id,
        identity["sub"],
        identity["session_id"],
        str(body.operation_id),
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
    revision = await facebook_draft_revision(db, body.revision_id, actor.id, lock=False)
    connection = await _connected_page(db, body.page_id, lock=False)
    if not connection.access_token_ciphertext:
        raise HTTPException(status_code=503, detail="FACEBOOK_PAGE_TOKEN_UNAVAILABLE")
    expires = str(int(time.time()) + _PREVIEW_TTL_SECONDS)
    signature = _preview_signature(
        body, actor, identity, connection, _publication_hash(body, revision), expires
    )
    response.headers["Cache-Control"] = "no-store"
    return PublishPreviewOut(
        page_id=connection.page_id,
        page_name=connection.page_name,
        image_url=revision.asset_url_snapshot,
        caption=_caption(revision, body.language),
        link=revision.destination_url,
        language=body.language,
        preview_token=f"{expires}.{signature}",
    )


async def _audit_publication(
    db: AsyncSession, publication: FacebookPublication, request: Request, *, direct: bool
) -> None:
    await record_event(
        db,
        event_type="meta_facebook_publication",
        actor_id=publication.actor_id,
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
        },
        request_id=request.headers.get("x-request-id"),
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
    if body.preview_token is not None:
        _require_direct_admin(actor)
        await lock_normal_session(identity, db)
        revision = await facebook_draft_revision(db, body.revision_id, actor.id, lock=True)
    else:
        revision = await approved_promotion_revision(db, body.revision_id, lock=True)

    connection = await _connected_page(db, body.page_id, lock=True)
    request_hash = _publication_hash(body, revision)
    if body.preview_token is not None:
        await recheck_normal_session(identity, db)
        await require_role("admin")(actor, identity, db)
        expires, signature = body.preview_token.split(".")
        expected = _preview_signature(body, actor, identity, connection, request_hash, expires)
        if int(expires) <= time.time() or not hmac.compare_digest(signature, expected):
            raise HTTPException(status_code=409, detail="FACEBOOK_PREVIEW_STALE")

    page_token = decrypt_secret(connection.access_token_ciphertext)
    if not page_token:
        raise HTTPException(status_code=503, detail="FACEBOOK_PAGE_TOKEN_UNAVAILABLE")
    existing = await db.scalar(
        select(FacebookPublication).where(
            FacebookPublication.page_id == body.page_id,
            FacebookPublication.revision_id == body.revision_id,
        )
    )
    if existing is not None:
        if existing.request_hash != request_hash:
            raise HTTPException(status_code=409, detail="FACEBOOK_PUBLICATION_ALREADY_ATTEMPTED")
        if existing.status == "published":
            return _publication_out(existing)  # type: ignore[return-value]
        raise HTTPException(status_code=409, detail="FACEBOOK_PUBLICATION_ALREADY_ATTEMPTED")

    message = f"{_caption(revision, body.language)}\n\n{revision.destination_url}"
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
    await _audit_publication(db, publication, request, direct=body.preview_token is not None)
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        existing = await db.scalar(
            select(FacebookPublication).where(
                FacebookPublication.page_id == body.page_id,
                FacebookPublication.revision_id == body.revision_id,
            )
        )
        if existing and existing.status == "published" and existing.request_hash == request_hash:
            return _publication_out(existing)  # type: ignore[return-value]
        raise HTTPException(
            status_code=409, detail="FACEBOOK_PUBLICATION_ALREADY_ATTEMPTED"
        ) from exc

    try:
        result = await _graph_json(
            "POST",
            f"https://graph.facebook.com/{settings.facebook_graph_api_version}/{body.page_id}/photos",
            data={"url": revision.asset_url_snapshot, "caption": message, "published": "true"},
            headers={"Authorization": f"Bearer {page_token}"},
        )
        post_id = result.get("post_id") or result.get("id")
        if not isinstance(post_id, str) or not post_id:
            publication.status = "unknown"
            publication.error_code = "provider_response_invalid"
        else:
            publication.status = "published"
            publication.provider_post_id = post_id[:128]
    except RuntimeError as exc:
        reason = str(exc)
        publication.status = "failed" if reason == "FACEBOOK_PROVIDER_REJECTED" else "unknown"
        publication.error_code = {
            "FACEBOOK_PROVIDER_REJECTED": "provider_rejected",
            "FACEBOOK_PROVIDER_UNAVAILABLE": "provider_unavailable",
        }.get(reason, "provider_response_invalid")
    await _audit_publication(db, publication, request, direct=body.preview_token is not None)
    await db.commit()
    return _publication_out(publication)  # type: ignore[return-value]


__all__ = ["router"]
