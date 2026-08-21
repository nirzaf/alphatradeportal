"""Audited business-content controls for Admin and public buyer display."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.database.database import get_db
from app.platform.observability.audit import record_event as record_audit_event
from app.modules.administration.content_schemas import BusinessContentPatch
from app.modules.administration.runtime_settings import SETTING_DEFAULTS, SETTING_VALIDATORS, get_values, SystemSetting
from app.platform.auth.access import Admin
from app.platform.auth.identity import AuthenticatedUser
from app.modules.buyers.public import User
from app.modules.notifications.public import Notification, campaign_sms, queue_email, queue_sms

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


_CAMPAIGN_TEMPLATES: dict[str, dict[str, str]] = {
    "new_products": {
        "email_template": "promo-new-products",
        "sms_message": "New products have arrived at Alpha Trade Centre! Visit our portal to discover the latest wholesale inventory. Shop now: {portal_url}",
        "notification_title": "New products have arrived",
        "notification_body": "Explore the latest wholesale products now available at Alpha Trade Centre.",
    },
    "promotional_offers": {
        "email_template": "promo-promotional-offers",
        "sms_message": "Exclusive promotional offers are now live at Alpha Trade Centre! Don't miss out on special deals. Shop now: {portal_url}",
        "notification_title": "New promotional offers are live",
        "notification_body": "Open the catalog to view the latest wholesale offers from Alpha Trade Centre.",
    },
}

_PORTAL_URL = "https://alphatradecentre.com"


@router.post("/admin/business-content/broadcast")
async def broadcast_promo_banner(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Admin,
) -> dict[str, Any]:
    """Broadcast a promotional campaign notification, SMS, and email to all active buyers."""

    values = await get_values(db)
    banner_url: str = str(values.get("promo_banner_url", ""))
    banner_active: bool = bool(values.get("promo_banner_active", False))
    campaign_type: str = str(values.get("campaign_type", "promotional_offers"))
    link_url: str = str(values.get("promo_banner_link_url", "") or _PORTAL_URL)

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

    campaign = _CAMPAIGN_TEMPLATES.get(campaign_type, _CAMPAIGN_TEMPLATES["promotional_offers"])
    email_template = campaign["email_template"]

    # Fetch all active buyers
    result = await db.execute(
        select(User).where(
            and_(User.role == "buyer", User.status == "active")
        )
    )
    buyers = result.scalars().all()

    sms_queued = 0
    emails_queued = 0
    notifications_created = 0
    request_id = request.headers.get("x-request-id")

    for buyer in buyers:
        db.add(
            Notification(
                user_id=buyer.id,
                type="campaign",
                title=campaign["notification_title"],
                body=campaign["notification_body"],
                title_key="notificationCampaignTitle",
                body_key="notificationCampaignBody",
                variables_json={"campaignType": campaign_type},
                entity_type="campaign",
                entity_id=campaign_type,
            )
        )
        notifications_created += 1

        # SMS — mandatory channel, send to all buyers with a phone number
        if buyer.phone:
            await queue_sms(
                db,
                recipient=buyer.phone,
                message=campaign_sms(campaign_type, link_url or _PORTAL_URL, buyer.language_preference),
                purpose="promo-broadcast",
                language=buyer.language_preference,
                entity_type="campaign",
                entity_id=campaign_type,
            )
            sms_queued += 1

        # Email — supplemental, only if buyer has a verified email
        if buyer.email:
            await queue_email(
                db,
                template=email_template,
                recipient=buyer.email,
                data={
                    "name": buyer.contact_name or buyer.business_name or "",
                    "buyerName": buyer.contact_name or buyer.business_name,
                    "businessName": buyer.business_name,
                    "campaignType": campaign_type,
                    "bannerUrl": banner_url,
                    "portalUrl": link_url or _PORTAL_URL,
                    "linkUrl": link_url or _PORTAL_URL,
                },
                entity_type="campaign",
                entity_id=campaign_type,
                language=buyer.language_preference,
            )
            emails_queued += 1

    await record_audit_event(
        db,
        event_type="admin_promo_broadcast",
        actor_id=admin.id,
        target_type="system_settings",
        new={
            "campaign_type": campaign_type,
            "banner_url": banner_url,
            "link_url": link_url,
            "sms_queued": sms_queued,
            "emails_queued": emails_queued,
            "notifications_created": notifications_created,
        },
        reason=f"Admin broadcast: {campaign_type} campaign",
        request_id=request_id,
    )

    return {
        "ok": True,
        "campaign_type": campaign_type,
        "sms_queued": sms_queued,
        "emails_queued": emails_queued,
        "notifications_created": notifications_created,
    }
