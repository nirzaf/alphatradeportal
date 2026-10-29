"""Audited business-content controls for Admin and public buyer display."""

import hashlib
import json
import re
from typing import Annotated, Any
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from fastapi.responses import JSONResponse, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.campaigns import (
    CAMPAIGN_TEMPLATES,
    count_audience,
    create_campaign_job,
    get_campaign_job,
    serialize_campaign,
)
from app.modules.administration.content_schemas import BusinessContentPatch, CampaignAudienceRequest
from app.modules.administration.runtime_settings import (
    SETTING_DEFAULTS,
    SETTING_VALIDATORS,
    SystemSetting,
    get_values,
    invalidate_settings_cache,
)
from app.platform.auth.access import Admin, CatalogManager
from app.platform.auth.policy import current_policy, require_permissions
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.settings.config import settings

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


@router.get("/business-content")
async def get_public_business_content(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    """Return approved customer-facing business facts without requiring admin access."""

    payload = {"content": _content(await get_values(db))}
    encoded = json.dumps(
        payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode()
    etag = f'"{hashlib.sha256(encoded).hexdigest()}"'
    headers = {
        "ETag": etag,
        "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
    }
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return JSONResponse(payload, headers=headers)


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

    values = await get_values(db)
    banner_url: str = str(values.get("promo_banner_url", ""))
    banner_active: bool = bool(values.get("promo_banner_active", False))
    campaign_type: str = str(values.get("campaign_type", "promotional_offers"))
    link_url: str = str(values.get("promo_banner_link_url", "") or settings.buyer_portal_url)

    if not banner_active:
        raise HTTPException(
            status_code=409,
            detail="Cannot broadcast: promotional banner is not active. Enable the banner before broadcasting.",
        )
    if not banner_url:
        raise HTTPException(
            status_code=409,
            detail="Cannot broadcast: no promotional banner image is set.",
        )

    if campaign_type not in CAMPAIGN_TEMPLATES:
        campaign_type = "promotional_offers"
    resolved_idempotency_key = idempotency_key.strip() if idempotency_key else str(uuid4())
    if not _IDEMPOTENCY_KEY_RE.fullmatch(resolved_idempotency_key):
        raise HTTPException(status_code=422, detail="INVALID_IDEMPOTENCY_KEY")
    if body is None or body.expected_audience_count is None:
        raise HTTPException(status_code=422, detail="CAMPAIGN_PREVIEW_REQUIRED")
    job = await create_campaign_job(
        db,
        campaign_type=campaign_type,
        banner_url=banner_url,
        link_url=link_url or settings.buyer_portal_url,
        created_by=admin.id,
        idempotency_key=resolved_idempotency_key,
        audience_criteria=(
            body.audience.model_dump(exclude_none=True) if body and body.audience else None
        ),
        expected_audience_count=body.expected_audience_count,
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
    criteria = body.audience.model_dump(exclude_none=True) if body and body.audience else None
    audience_count = await count_audience(db, criteria or {})
    return {"audience_count": audience_count, "audience_criteria": criteria}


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
