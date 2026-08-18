"""Audited business-content controls for Admin and public buyer display."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.database.database import get_db
from app.modules.administration.system_setting import SystemSetting
from app.modules.administration.content_schemas import BusinessContentPatch
from app.modules.buyers.public import Admin
from app.modules.administration.audit import record_event as record_audit_event
from app.modules.administration.runtime_settings import SETTING_DEFAULTS, SETTING_VALIDATORS, get_values

router = APIRouter(prefix="/api/v1", tags=["business-content"])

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
    "support_mobile_enabled",
    "support_mobile_number",
    "promo_banner_url",
)


def _content(values: dict[str, Any]) -> dict[str, Any]:
    return {key: values[key] for key in PUBLIC_CONTENT_KEYS}


@router.get("/business-content")
async def get_public_business_content(
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    """Return approved customer-facing business facts without requiring admin access."""

    return {"content": _content(await get_values(db))}


@router.get("/admin/business-content")
async def get_admin_business_content(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Admin,
) -> dict[str, Any]:
    values = await get_values(db)
    return {"values": _content(values), "defaults": _content(SETTING_DEFAULTS)}


@router.patch("/admin/business-content")
async def patch_admin_business_content(
    body: BusinessContentPatch,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Admin,
) -> dict[str, Any]:
    """Update only allowlisted business facts and append an audit event."""

    invalid_keys = sorted(set(body.values) - set(PUBLIC_CONTENT_KEYS))
    if invalid_keys:
        raise HTTPException(status_code=422, detail=f"Unsupported content setting '{invalid_keys[0]}'")

    audit_values: dict[str, Any] = {}
    for key, value in body.values.items():
        validator = SETTING_VALIDATORS.get(key)
        if validator is None or not validator(value):
            raise HTTPException(status_code=422, detail=f"Invalid content setting '{key}'")
        existing = (await db.execute(select(SystemSetting).where(SystemSetting.key == key))).scalar_one_or_none()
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
    return {"values": _content(await get_values(db))}
