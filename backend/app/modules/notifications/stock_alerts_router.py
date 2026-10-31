from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Annotated, cast

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import EmailStr, TypeAdapter, ValidationError
from sqlalchemy import BigInteger, Boolean, Integer, String, column, func, select, table
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.localization import stock_alert_sms
from app.modules.notifications.models import StockAlert
from app.modules.notifications.public import queue_email, queue_sms
from app.modules.notifications.service import create_notification
from app.modules.notifications.stock_alerts_schemas import (
    StockAlertChannel,
    StockAlertCreate,
    StockAlertOut,
)
from app.platform.auth.access import require_buyer_owner
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import async_session, get_commit_before_response_db, get_db
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.settings.runtime_values import get_runtime_values

router = APIRouter(prefix="/api/v1/notifications/stock-alerts", tags=["stock-alerts"])

_products = table(
    "products",
    column("id", BigInteger),
    column("name", String),
    column("stock", Integer),
    column("reserved_stock", Integer),
    column("non_sellable_stock", Integer),
    column("active", Boolean),
)
_users = table(
    "portal_users",
    column("id", BigInteger),
    column("email", String),
    column("phone", String),
    column("contact_name", String),
    column("business_name", String),
    column("language_preference", String),
    column("status", String),
    column("role", String),
)
_preferences = table(
    "buyer_notification_preferences",
    column("buyer_id", BigInteger),
    column("stock_alert_in_app", Boolean),
    column("stock_alert_email", Boolean),
    column("stock_alert_sms", Boolean),
)


def _valid_destination(channel: str, user) -> bool:
    if channel == "email":
        email = user.get("email") or ""
        try:
            TypeAdapter(EmailStr).validate_python(email)
        except ValidationError:
            return False
        return not email.lower().endswith("@alphatrade.invalid")
    if channel == "sms":
        return re.fullmatch(r"(?:\+94|94|0)7[0-8]\d{7}", user.get("phone") or "") is not None
    return True


def _out(alert: StockAlert) -> StockAlertOut:
    channels = cast(list[StockAlertChannel], list(alert.channels_json or ["in_app"]))
    return StockAlertOut(
        id=alert.id,
        productId=alert.product_id,
        channels=channels,
        active=alert.active,
        notifiedCycle=alert.notified_cycle,
    )


async def _inventory_enabled(db: AsyncSession) -> bool:
    return bool((await get_runtime_values(db)).get("enable_inventory", settings.enable_inventory))


@router.get("", response_model=list[StockAlertOut])
async def list_stock_alerts(
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> list[StockAlertOut]:
    if not await _inventory_enabled(db):
        return []
    rows = (
        (
            await db.execute(
                select(StockAlert)
                .where(StockAlert.buyer_id == buyer.id, StockAlert.active.is_(True))
                .order_by(StockAlert.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [_out(row) for row in rows]


@router.post("", response_model=StockAlertOut, status_code=201)
async def subscribe_stock_alert(
    body: StockAlertCreate,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> StockAlertOut:
    if not await _inventory_enabled(db):
        raise HTTPException(status_code=409, detail="INVENTORY_DISABLED")
    product = (
        (
            await db.execute(
                select(
                    _products.c.id,
                    _products.c.stock,
                    _products.c.reserved_stock,
                    _products.c.non_sellable_stock,
                ).where(
                    _products.c.id == body.product_id,
                    _products.c.active.is_(True),
                )
            )
        )
        .mappings()
        .one_or_none()
    )
    if product is None:
        raise HTTPException(status_code=404, detail="PRODUCT_NOT_FOUND")
    if (
        int(product.get("stock") or 0)
        - int(product.get("reserved_stock") or 0)
        - int(product.get("non_sellable_stock") or 0)
        > 0
    ):
        raise HTTPException(status_code=409, detail="PRODUCT_ALREADY_AVAILABLE")
    channels: list[str] = list(dict.fromkeys(body.channels)) or ["in_app"]
    user = (await db.execute(select(_users).where(_users.c.id == buyer.id))).mappings().one()
    preference = (
        (await db.execute(select(_preferences).where(_preferences.c.buyer_id == buyer.id)))
        .mappings()
        .one_or_none()
    )
    for channel in channels:
        enabled = (
            preference.get(f"stock_alert_{channel}")
            if preference is not None
            else channel == "in_app"
        )
        if not enabled:
            raise HTTPException(status_code=422, detail="STOCK_ALERT_CHANNEL_DISABLED")
        if not _valid_destination(channel, user):
            raise HTTPException(status_code=422, detail="STOCK_ALERT_DESTINATION_REQUIRED")
    await db.execute(
        pg_insert(StockAlert)
        .values(buyer_id=buyer.id, product_id=body.product_id, channels_json=channels, active=True)
        .on_conflict_do_nothing(index_elements=[StockAlert.buyer_id, StockAlert.product_id])
    )
    alert = (
        await db.execute(
            select(StockAlert)
            .where(StockAlert.buyer_id == buyer.id, StockAlert.product_id == body.product_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if alert is None:
        alert = StockAlert(
            buyer_id=buyer.id, product_id=body.product_id, channels_json=channels, active=True
        )
        db.add(alert)
    else:
        alert.channels_json = channels
        alert.active = True
        alert.last_available = False
    await db.flush()
    return _out(alert)


@router.delete("/{product_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_stock_alert(
    product_id: int,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> None:
    alert = (
        await db.execute(
            select(StockAlert)
            .where(StockAlert.buyer_id == buyer.id, StockAlert.product_id == product_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if alert is not None:
        await db.delete(alert)


async def process_stock_alert_batch() -> int:
    """Queue each eligible subscription once; return the number actually notified."""
    async with async_session() as db:
        if not await _inventory_enabled(db):
            return 0
        rows = (
            await db.execute(
                select(
                    StockAlert,
                    _products.c.name,
                    _products.c.stock,
                    _products.c.reserved_stock,
                    _products.c.non_sellable_stock,
                )
                .join(_products, _products.c.id == StockAlert.product_id)
                .join(_users, _users.c.id == StockAlert.buyer_id)
                .where(
                    StockAlert.active.is_(True),
                    _products.c.active.is_(True),
                    func.coalesce(_products.c.stock, 0)
                    - func.coalesce(_products.c.reserved_stock, 0)
                    - func.coalesce(_products.c.non_sellable_stock, 0)
                    > 0,
                    _users.c.status == "active",
                    _users.c.role == "buyer",
                )
                .order_by(StockAlert.product_id, StockAlert.id)
                .limit(settings.stock_alert_batch_size)
                .with_for_update(skip_locked=True, of=StockAlert)
            )
        ).all()
        notified = 0
        now = datetime.now(timezone.utc)
        for alert, product_name, stock, reserved_stock, non_sellable_stock in cast(
            list[tuple[StockAlert, str | None, int | None, int | None, int | None]], rows
        ):
            available = (
                int(stock or 0) - int(reserved_stock or 0) - int(non_sellable_stock or 0) > 0
            )
            if not available:
                alert.last_available = False
                continue
            alert.last_available = True
            alert.availability_cycle += 1
            if alert.notified_cycle == alert.availability_cycle:
                continue
            user = (
                (
                    await db.execute(
                        select(_users).where(
                            _users.c.id == alert.buyer_id,
                            _users.c.status == "active",
                            _users.c.role == "buyer",
                        )
                    )
                )
                .mappings()
                .one_or_none()
            )
            if user is None:
                continue
            preference = (
                (
                    await db.execute(
                        select(_preferences).where(_preferences.c.buyer_id == alert.buyer_id)
                    )
                )
                .mappings()
                .one_or_none()
            )

            def opted_in(channel: str) -> bool:
                key = f"stock_alert_{channel}"
                return bool(preference.get(key)) if preference is not None else channel == "in_app"

            title = f"{product_name} is back in stock"
            body = "The product you requested is available again. Open the catalog to order it."
            queued = False
            if "in_app" in alert.channels_json and opted_in("in_app"):
                await create_notification(
                    db,
                    user_id=alert.buyer_id,
                    notification_type="stock_alert",
                    title=title,
                    body=body,
                    title_key="notificationStockAlertTitle",
                    body_key="notificationStockAlertBody",
                    variables={"productName": product_name},
                    entity_type="product",
                    entity_id=str(alert.product_id),
                )
                queued = True
            if (
                "email" in alert.channels_json
                and opted_in("email")
                and _valid_destination("email", user)
            ):
                email_entry = await queue_email(
                    db,
                    "stock-alert",
                    user.get("email"),
                    {
                        "name": user.get("contact_name") or user.get("business_name") or "Buyer",
                        "productName": product_name,
                    },
                    entity_type="product",
                    entity_id=alert.product_id,
                    language=user.get("language_preference"),
                )
                queued = email_entry is not None or queued
            if "sms" in alert.channels_json and opted_in("sms") and _valid_destination("sms", user):
                sms_entry = await queue_sms(
                    db,
                    user.get("phone"),
                    stock_alert_sms(
                        product_name,
                        f"{settings.buyer_portal_url}/?product={alert.product_id}",
                        user.get("language_preference"),
                    ),
                    purpose="stock-alert",
                    language=user.get("language_preference"),
                    entity_type="product",
                    entity_id=alert.product_id,
                )
                queued = sms_entry is not None or queued
            if not queued:
                alert.active = False
                alert.updated_at = now
                log_event(
                    action="stock_alert.skipped",
                    status=200,
                    level="INFO",
                    status_code=200,
                    message="Stock alert skipped because no eligible channel was queued",
                    stock_alert_id=alert.id,
                    product_id=alert.product_id,
                )
                continue
            alert.notified_cycle = alert.availability_cycle
            alert.active = False
            alert.updated_at = now
            notified += 1
        await db.commit()
        return notified


__all__ = ["process_stock_alert_batch", "router"]
