"""Audited business-content controls for Admin and public buyer display."""

import hashlib
import json
import re
from datetime import datetime, timezone
from html import escape
from typing import Annotated, Any
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    Header,
    HTTPException,
    Query,
    Request,
    status,
)
from fastapi.responses import HTMLResponse, JSONResponse, Response
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.campaigns import (
    campaign_audience_query,
    count_audience,
    create_campaign_job,
    get_campaign_job,
    serialize_campaign,
)
from app.modules.administration.content_schemas import BusinessContentPatch, CampaignAudienceRequest
from app.modules.administration.facebook_publishing_models import FacebookPublication
from app.modules.administration.promotion_models import PromotionDecision, PromotionRevision
from app.modules.administration.promotion_schemas import (
    PromotionActionIn,
    PromotionListOut,
    PromotionProductOption,
    PromotionReviewIn,
    PromotionRevisionCreate,
    PromotionRevisionOut,
    PromotionRevisionUpdate,
    PromotionScheduleCancelIn,
    PromotionScheduleIn,
    PromotionScheduleOut,
)
from app.modules.administration.promotion_service import (
    _public_product_asset_url,
    approved_promotion_revision,
    cancel_promotion_banner_schedule,
    create_promotion_revision,
    effective_public_banner,
    facebook_product_link,
    get_promotion_revision,
    list_promotion_products,
    list_promotions,
    review_promotion_revision,
    schedule_promotion_banner,
    submit_promotion_revision,
    update_promotion_revision,
)
from app.modules.administration.runtime_settings import (
    SETTING_DEFAULTS,
    SETTING_VALIDATORS,
    SystemSetting,
    get_values,
    invalidate_settings_cache,
)
from app.modules.buyers.public import CurrentUser
from app.modules.catalog.public import Product, ProductCategory, effective_category_condition
from app.modules.whatsapp.public import (
    CampaignCommit,
    campaign_audience,
    campaign_detail,
    cancel_campaign,
    create_review,
    existing_campaign,
    list_campaigns,
    lock_campaign_operation,
    persist_campaign,
    public_contact_number,
    review_expires_at,
)
from app.platform.auth.access import Admin, CatalogManager, require_buyer_owner
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.auth.normal_session import recheck_normal_session
from app.platform.auth.policy import current_policy, policy_lock, require_permissions
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.settings.config import settings as whatsapp_settings

router = APIRouter(prefix="/api/v1", tags=["business-content"])

BANNER_KEYS = ("promo_banner_url", "promo_banner_link_url", "promo_banner_active", "campaign_type")

PUBLIC_CONTENT_KEYS = (
    "delivery_enabled",
    "free_delivery_enabled",
    "pickup_enabled",
    "delivery_headline",
    "delivery_free_threshold",
    "delivery_coverage",
    "delivery_metro_dispatch",
    "delivery_outstation_dispatch",
    "delivery_self_pickup",
    "warehouse_quality_message",
    "supplier_assurance_description",
    "damaged_replacement_description",
    "batch_traceability_description",
    "payment_disclaimer",
    "finance_contact_message",
    "localized",
    "support_mobile_enabled",
    "support_mobile_number",
    "promo_banner_url",
    "promo_banner_link_url",
    "campaign_type",
    "promo_banner_active",
)


def _content(values: dict[str, Any]) -> dict[str, Any]:
    return {key: values[key] for key in PUBLIC_CONTENT_KEYS}


class ProductPreview(BaseModel):
    name: str
    image_url: str


def _visible_product():
    return (
        Product.active.is_(True)
        & select(ProductCategory.id)
        .where(ProductCategory.name == Product.category, effective_category_condition())
        .exists()
    )


def _referral_image(value: object) -> str | None:
    """Never serve a signed/private media query in public metadata or pending previews."""
    try:
        url = _public_product_asset_url(value)
        if not url:
            return None
        parts = urlsplit(url)
    except ValueError:
        return None
    return None if parts.query or parts.fragment else url


@router.get("/business-content/facebook/{revision_id}", response_class=HTMLResponse)
async def facebook_link_card(
    revision_id: UUID, request: Request, db: Annotated[AsyncSession, Depends(get_db)]
) -> HTMLResponse:
    """Public metadata for a single committed publishing intent. No draft text or buyer data."""
    row = (
        await db.execute(
            select(PromotionRevision, _visible_product())
            .join(Product, Product.id == PromotionRevision.product_id)
            .where(
                PromotionRevision.id == str(revision_id),
                select(FacebookPublication.operation_id)
                .where(
                    FacebookPublication.revision_id == PromotionRevision.id,
                    FacebookPublication.status.in_(("publishing", "published", "unknown")),
                )
                .exists(),
            )
        )
    ).one_or_none()
    if not row or request.query_params.getlist("product") != [str(row[0].product_id)]:
        raise HTTPException(404, detail="PROMOTION_PRODUCT_NOT_FOUND")
    revision, visible = row
    # An archived product still routes to the buyer's unavailable-item recovery,
    # but must no longer advertise the withdrawn media.
    image = _referral_image(revision.asset_url_snapshot) if visible else None
    image_tag = f'<meta property="og:image" content="{escape(image)}">' if image else ""
    link = escape(facebook_product_link(revision))
    return HTMLResponse(
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        '<title>Alpha Trade Centre</title><meta property="og:type" content="website">'
        '<meta property="og:title" content="Alpha Trade Centre">'
        f'{image_tag}<meta property="og:url" content="{link}">'
        '<script defer src="/assets/facebook-product-452319d18259.js"></script></head><body>'
        f'<a id="product" href="/?product={revision.product_id}&amp;source=facebook">Alpha Trade Centre</a></body></html>',
        headers={"Cache-Control": "no-store", "X-Robots-Tag": "noindex"},
    )


@router.get("/business-content/product-preview/{product_id}", response_model=ProductPreview)
async def pending_product_preview(
    product_id: int,
    user: CurrentUser,
    identity: CurrentIdentity,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ProductPreview:
    await require_buyer_owner(user, identity)
    if user.status not in {"pending", "pending_approval", "email_unverified", "active"}:
        raise HTTPException(403, detail="INSUFFICIENT_PERMISSION")
    if not 0 < product_id <= 2147483647:
        raise HTTPException(404, detail="PROMOTION_PRODUCT_NOT_FOUND")
    published = (
        select(FacebookPublication.operation_id)
        .where(
            FacebookPublication.revision_id == PromotionRevision.id,
            FacebookPublication.status == "published",
        )
        .exists()
    )
    decision = (
        select(PromotionDecision.action)
        .where(PromotionDecision.revision_id == PromotionRevision.id)
        .order_by(PromotionDecision.id.desc())
        .limit(1)
        .scalar_subquery()
    )
    row = (
        await db.execute(
            select(Product.name, PromotionRevision.asset_url_snapshot)
            .join(PromotionRevision, PromotionRevision.product_id == Product.id)
            .where(
                Product.id == product_id, _visible_product(), published | (decision == "approved")
            )
            .order_by(PromotionRevision.created_at.desc(), PromotionRevision.id.desc())
            .limit(1)
        )
    ).one_or_none()
    image = _referral_image(row[1]) if row else None
    if not row or not image:
        raise HTTPException(404, detail="PROMOTION_PRODUCT_NOT_FOUND")
    response.headers["Cache-Control"] = "private, no-store"
    return ProductPreview(name=row[0], image_url=image)


@router.get("/business-content")
async def get_public_business_content(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    """Return approved customer-facing business facts without requiring admin access."""

    content = _content(await get_values(db))
    banner, next_change_at = await effective_public_banner(db)
    content.update(banner)
    content["promo_banner_next_change_at"] = (
        next_change_at.isoformat() if next_change_at is not None else None
    )
    background = BackgroundTasks()
    content["whatsapp_contact_number"] = await public_contact_number(
        whatsapp_settings, db, background
    )
    payload = {"content": content}
    encoded = json.dumps(
        payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode()
    etag = f'"{hashlib.sha256(encoded).hexdigest()}"'
    max_age = 60
    if next_change_at is not None:
        seconds_until_change = max(
            0, int((next_change_at - datetime.now(timezone.utc)).total_seconds())
        )
        max_age = min(max_age, seconds_until_change)
    headers = {"ETag": etag, "Cache-Control": f"public, max-age={max_age}, must-revalidate"}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers, background=background)
    return JSONResponse(payload, headers=headers, background=background)


@router.get("/admin/business-content")
async def get_admin_business_content(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: CatalogManager,
) -> dict[str, Any]:
    values = await get_values(db)
    keys = BANNER_KEYS if _admin.role == "catalog_staff" else PUBLIC_CONTENT_KEYS
    if _admin.role != "super_admin":
        grants = (await current_policy(_admin, db))["result"].permissions
        keys = tuple(
            key
            for key in keys
            if ("banners.write" if key in BANNER_KEYS else "business.settings.manage") in grants
        )
    return {
        "values": {key: values[key] for key in keys},
        "defaults": {key: SETTING_DEFAULTS[key] for key in keys},
    }


@router.get("/admin/promotions", response_model=PromotionListOut, response_model_exclude_none=True)
async def get_admin_promotions(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Admin,
) -> PromotionListOut:
    return await list_promotions(db, admin)


@router.get("/admin/promotions/products", response_model=list[PromotionProductOption])
async def get_admin_promotion_products(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Admin,
    product_id: Annotated[int | None, Query(alias="productId", gt=0)] = None,
    product_search: Annotated[
        str | None, Query(alias="productSearch", min_length=1, max_length=80)
    ] = None,
) -> list[PromotionProductOption]:
    if product_search is not None:
        product_search = product_search.strip()
        if product_id is not None or not product_search or "\x00" in product_search:
            raise HTTPException(status_code=422, detail="INPUT_INVALID")
    return await list_promotion_products(
        db, admin, product_id=product_id, product_search=product_search
    )


@router.get(
    "/admin/promotions/revisions/{revision_id}",
    response_model=PromotionRevisionOut,
    response_model_exclude_none=True,
)
async def get_admin_promotion_revision(
    revision_id: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Admin,
) -> PromotionRevisionOut:
    try:
        parsed_revision_id = UUID(revision_id)
    except ValueError as error:
        raise HTTPException(status_code=422, detail="INPUT_INVALID") from error
    if str(parsed_revision_id) != revision_id:
        raise HTTPException(status_code=422, detail="INPUT_INVALID")
    return await get_promotion_revision(db, admin, revision_id)


@router.post(
    "/admin/promotions",
    response_model=PromotionRevisionOut,
    response_model_exclude_none=True,
)
async def create_admin_promotion(
    body: PromotionRevisionCreate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Admin,
) -> PromotionRevisionOut:
    return await create_promotion_revision(
        db, admin, body, request_id=request.headers.get("x-request-id")
    )


@router.put(
    "/admin/promotions/{draft_id}",
    response_model=PromotionRevisionOut,
    response_model_exclude_none=True,
)
async def update_admin_promotion(
    draft_id: str,
    body: PromotionRevisionUpdate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Admin,
) -> PromotionRevisionOut:
    return await update_promotion_revision(
        db, admin, draft_id, body, request_id=request.headers.get("x-request-id")
    )


@router.post(
    "/admin/promotions/revisions/submit",
    response_model=PromotionRevisionOut,
    response_model_exclude_none=True,
)
async def submit_admin_promotion(
    body: PromotionActionIn,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Admin,
) -> PromotionRevisionOut:
    return await submit_promotion_revision(
        db, admin, body, request_id=request.headers.get("x-request-id")
    )


@router.post(
    "/admin/promotions/revisions/review",
    response_model=PromotionRevisionOut,
    response_model_exclude_none=True,
)
async def review_admin_promotion(
    body: PromotionReviewIn,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Admin,
) -> PromotionRevisionOut:
    return await review_promotion_revision(
        db, admin, body, request_id=request.headers.get("x-request-id")
    )


@router.post("/admin/promotions/schedules", response_model=PromotionScheduleOut)
async def schedule_admin_promotion(
    body: PromotionScheduleIn,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Admin,
) -> PromotionScheduleOut:
    return await schedule_promotion_banner(
        db, admin, body, request_id=request.headers.get("x-request-id")
    )


@router.post(
    "/admin/promotions/schedules/{schedule_id}/cancel", response_model=PromotionScheduleOut
)
async def cancel_admin_promotion_schedule(
    schedule_id: int,
    body: PromotionScheduleCancelIn,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Admin,
) -> PromotionScheduleOut:
    return await cancel_promotion_banner_schedule(
        db, admin, schedule_id, body, request_id=request.headers.get("x-request-id")
    )


@router.patch("/admin/business-content")
async def patch_admin_business_content(
    body: BusinessContentPatch,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: CatalogManager,
) -> dict[str, Any]:
    """Update only allowlisted business facts and append an audit event."""

    allowed_keys = BANNER_KEYS if admin.role == "catalog_staff" else PUBLIC_CONTENT_KEYS
    invalid_keys = sorted(set(body.values) - set(allowed_keys))
    if invalid_keys:
        raise HTTPException(
            status_code=422, detail=f"Unsupported content setting '{invalid_keys[0]}'"
        )
    legacy_banner_keys = sorted(set(body.values) & set(BANNER_KEYS))
    if legacy_banner_keys:
        raise HTTPException(status_code=409, detail="PROMOTION_WORKFLOW_REQUIRED")

    if admin.role != "super_admin":
        required = {
            "banners.write" if key in BANNER_KEYS else "business.settings.manage"
            for key in body.values
        }
        await require_permissions(admin, db, *sorted(required))
    keys_to_update = tuple(body.values)
    existing_by_key = {}
    if keys_to_update:
        existing_by_key = {
            setting.key: setting
            for setting in (
                await db.execute(select(SystemSetting).where(SystemSetting.key.in_(keys_to_update)))
            )
            .scalars()
            .all()
        }

    audit_values: dict[str, Any] = {}
    for key, value in body.values.items():
        validator = SETTING_VALIDATORS.get(key)
        if validator is None or not validator(value):
            raise HTTPException(status_code=422, detail=f"Invalid content setting '{key}'")
        existing = existing_by_key.get(key)
        if existing:
            existing.value_json = value
            existing.updated_by = admin.id
        else:
            db.add(SystemSetting(key=key, value_json=value, updated_by=admin.id))
        audit_values[key] = value

    if audit_values:
        await record_audit_event(
            db,
            event_type="admin_business_content_changed",
            actor_id=admin.id,
            target_type="system_settings",
            new=audit_values,
            reason=body.reason,
            request_id=request.headers.get("x-request-id"),
        )
        invalidate_settings_cache()
    values = await get_values(db)
    return {"values": {key: values[key] for key in allowed_keys}}


_IDEMPOTENCY_KEY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{7,79}$")


@router.post("/admin/business-content/broadcast", status_code=status.HTTP_202_ACCEPTED)
async def broadcast_promo_banner(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Admin,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
    body: CampaignAudienceRequest | None = None,
) -> dict[str, Any]:
    """Create a durable campaign job; fan-out never runs in this request."""

    if body is None or body.expected_audience_count is None:
        raise HTTPException(status_code=422, detail="CAMPAIGN_PREVIEW_REQUIRED")
    if body.promotion_revision_id is None:
        raise HTTPException(status_code=422, detail="PROMOTION_REVISION_REQUIRED")
    revision = await approved_promotion_revision(db, body.promotion_revision_id)
    submitted_audience = body.audience.model_dump(exclude_none=True) if body.audience else {}
    if submitted_audience != (revision.audience_criteria or {}):
        raise HTTPException(status_code=409, detail="PROMOTION_AUDIENCE_MISMATCH")
    campaign_type = revision.campaign_type
    banner_url = revision.asset_url_snapshot
    link_url = revision.destination_url
    resolved_idempotency_key = idempotency_key.strip() if idempotency_key else str(uuid4())
    if not _IDEMPOTENCY_KEY_RE.fullmatch(resolved_idempotency_key):
        raise HTTPException(status_code=422, detail="INVALID_IDEMPOTENCY_KEY")
    job = await create_campaign_job(
        db,
        campaign_type=campaign_type,
        banner_url=banner_url,
        link_url=link_url,
        created_by=admin.id,
        idempotency_key=resolved_idempotency_key,
        audience_criteria=revision.audience_criteria or {},
        expected_audience_count=body.expected_audience_count,
        promotion_revision_id=revision.id,
    )
    request_id = request.headers.get("x-request-id")
    await record_audit_event(
        db,
        event_type="admin_promo_broadcast_requested",
        actor_id=admin.id,
        target_type="campaign_job",
        target_id=job.id,
        new={
            "campaign_type": campaign_type,
            "banner_url": banner_url,
            "link_url": link_url,
            "status": job.status,
        },
        reason=f"Admin broadcast: {campaign_type} campaign",
        request_id=request_id,
    )

    return {"ok": True, **serialize_campaign(job)}


@router.post("/admin/business-content/broadcast/preview")
async def preview_promo_broadcast(
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    _admin: Admin,
    body: CampaignAudienceRequest | None = None,
) -> dict[str, Any]:
    if body is None or body.promotion_revision_id is None:
        raise HTTPException(status_code=422, detail="PROMOTION_REVISION_REQUIRED")
    revision = await approved_promotion_revision(db, body.promotion_revision_id)
    criteria = revision.audience_criteria or {}
    submitted_audience = body.audience.model_dump(exclude_none=True) if body.audience else {}
    if submitted_audience != criteria:
        raise HTTPException(status_code=409, detail="PROMOTION_AUDIENCE_MISMATCH")
    audience_count = await count_audience(db, criteria)
    return {
        "audience_count": audience_count,
        "audience_criteria": criteria,
        "promotion_revision_id": revision.id,
        "content_hash": revision.content_hash,
    }


@router.get("/admin/business-content/broadcast/{job_id}")
async def get_promo_broadcast_job(
    job_id: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Admin,
) -> dict[str, Any]:
    if not re.fullmatch(r"[0-9a-f-]{36}", job_id):
        raise HTTPException(status_code=404, detail="CAMPAIGN_JOB_NOT_FOUND")
    job = await get_campaign_job(db, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="CAMPAIGN_JOB_NOT_FOUND")
    return serialize_campaign(job)


class WhatsAppCampaignPreviewIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation_id: UUID
    revision_id: UUID


class WhatsAppCampaignPreviewOut(BaseModel):
    preview: str
    expires_at: datetime
    recipient_count: int
    excluded_eligibility: int
    excluded_template: int
    asset_url: str | None
    revision_id: UUID
    content_hash: str
    destination_url: str
    captions: dict[str, str]
    templates: dict[str, str]


class WhatsAppCampaignOut(BaseModel):
    id: UUID
    revision_id: UUID
    status: str
    recipient_counts: dict[str, int]


CampaignReadDb = Annotated[AsyncSession, Depends(get_db)]
CampaignWriteDb = Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")]


async def _authorize_whatsapp_campaign(admin, identity, db):
    if identity.get("support_session_id"):
        raise HTTPException(403, detail="INSUFFICIENT_PERMISSION")
    await policy_lock(db)
    await recheck_normal_session(identity, db)
    await require_permissions(admin, db, "business.settings.manage", "buyers.read")


def _campaign_output(row, counts=None):
    return WhatsAppCampaignOut(
        id=row.id, revision_id=row.revision_id, status=row.status, recipient_counts=counts or {}
    )


@router.post("/admin/whatsapp/campaigns/preview", response_model=WhatsAppCampaignPreviewOut)
async def preview_whatsapp_campaign(
    body: WhatsAppCampaignPreviewIn,
    admin: Admin,
    identity: CurrentIdentity,
    db: CampaignReadDb,
    response: Response,
):
    await _authorize_whatsapp_campaign(admin, identity, db)
    revision = await approved_promotion_revision(db, str(body.revision_id))
    criteria = revision.audience_criteria
    members, templates, missing_template = await campaign_audience(
        db, whatsapp_settings, campaign_audience_query(criteria), lock=False
    )
    reviewed_at = datetime.now(timezone.utc)
    preview = create_review(
        whatsapp_settings,
        actor_id=admin.id,
        session_id=identity["session_id"],
        operation_id=body.operation_id,
        revision_id=body.revision_id,
        content_hash=revision.content_hash,
        criteria=criteria,
        templates={locale: item.model_dump(mode="json") for locale, item in templates.items()},
        members=members,
        now=reviewed_at,
    )
    response.headers["Cache-Control"] = "no-store"
    return WhatsAppCampaignPreviewOut(
        preview=preview,
        expires_at=review_expires_at(reviewed_at),
        recipient_count=len(members),
        excluded_eligibility=max(
            0, await count_audience(db, criteria) - len(members) - missing_template
        ),
        excluded_template=missing_template,
        asset_url=_public_product_asset_url(revision.asset_url_snapshot),
        revision_id=body.revision_id,
        content_hash=revision.content_hash,
        destination_url=revision.destination_url,
        captions={locale: revision.captions_json[locale] for locale in templates},
        templates={locale: item.name for locale, item in templates.items()},
    )


@router.post("/admin/whatsapp/campaigns", response_model=WhatsAppCampaignOut)
async def commit_whatsapp_campaign(
    body: CampaignCommit,
    admin: Admin,
    identity: CurrentIdentity,
    db: CampaignWriteDb,
    response: Response,
):
    await _authorize_whatsapp_campaign(admin, identity, db)
    await lock_campaign_operation(db, body.operation_id)
    await _authorize_whatsapp_campaign(admin, identity, db)
    current = await existing_campaign(db, whatsapp_settings, admin.id, body)
    response.headers["Cache-Control"] = "no-store"
    if current is not None:
        row, counts = await campaign_detail(db, current.id)
        return _campaign_output(row, counts)
    revision = await approved_promotion_revision(db, str(body.revision_id), lock=True)
    criteria = revision.audience_criteria
    members, templates, _ = await campaign_audience(
        db, whatsapp_settings, campaign_audience_query(criteria), lock=True
    )
    await _authorize_whatsapp_campaign(admin, identity, db)
    row = await persist_campaign(
        db,
        whatsapp_settings,
        actor_id=admin.id,
        session_id=identity["session_id"],
        body=body,
        content_hash=revision.content_hash,
        criteria=criteria,
        templates=templates,
        members=members,
    )
    await record_audit_event(
        db,
        event_type="whatsapp_campaign_queued",
        actor_id=admin.id,
        target_type="whatsapp_campaign",
        target_id=str(row.id),
        new={"recipient_count": len(members)},
    )
    return _campaign_output(row, {"queued": len(members)})


@router.get("/admin/whatsapp/campaigns", response_model=list[WhatsAppCampaignOut])
async def read_whatsapp_campaigns(
    admin: Admin,
    identity: CurrentIdentity,
    db: CampaignReadDb,
    response: Response,
    offset: Annotated[int, Query(ge=0, le=5000)] = 0,
    limit: Annotated[int, Query(ge=1, le=50)] = 25,
):
    await _authorize_whatsapp_campaign(admin, identity, db)
    response.headers["Cache-Control"] = "no-store"
    return [_campaign_output(row) for row in await list_campaigns(db, offset=offset, limit=limit)]


@router.get("/admin/whatsapp/campaigns/{campaign_id}", response_model=WhatsAppCampaignOut)
async def read_whatsapp_campaign(
    campaign_id: UUID,
    admin: Admin,
    identity: CurrentIdentity,
    db: CampaignReadDb,
    response: Response,
):
    await _authorize_whatsapp_campaign(admin, identity, db)
    response.headers["Cache-Control"] = "no-store"
    row, counts = await campaign_detail(db, campaign_id)
    return _campaign_output(row, counts)


@router.post("/admin/whatsapp/campaigns/{campaign_id}/cancel", response_model=WhatsAppCampaignOut)
async def cancel_whatsapp_campaign(
    campaign_id: UUID,
    admin: Admin,
    identity: CurrentIdentity,
    db: CampaignWriteDb,
    response: Response,
):
    await _authorize_whatsapp_campaign(admin, identity, db)
    await lock_campaign_operation(db, campaign_id)
    await _authorize_whatsapp_campaign(admin, identity, db)
    row, changed = await cancel_campaign(db, campaign_id)
    await _authorize_whatsapp_campaign(admin, identity, db)
    if changed:
        await record_audit_event(
            db,
            event_type="whatsapp_campaign_cancelled",
            actor_id=admin.id,
            target_type="whatsapp_campaign",
            target_id=str(row.id),
        )
    response.headers["Cache-Control"] = "no-store"
    _, counts = await campaign_detail(db, campaign_id)
    return _campaign_output(row, counts)
