"""Deliver in-app notices and queue email for explicitly selected Admins."""

from sqlalchemy import BigInteger, DateTime, Integer, String, and_, column, func, select, table
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.outbox import queue_email
from app.modules.notifications.service import create_notification
from app.platform.auth.policy import policy_lock
from app.platform.database.database import async_session

_config = table(
    "staff_low_stock_alert_config",
    column("id", Integer),
    column("version", Integer),
)
_recipients = table(
    "staff_low_stock_alert_recipients",
    column("config_id", Integer),
    column("recipient_id", BigInteger),
)
_episodes = table(
    "low_stock_episodes",
    column("id", BigInteger),
    column("product_id", BigInteger),
    column("inventory_command_id", BigInteger),
    column("threshold", Integer),
    column("available_after", Integer),
    column("unit_label_snapshot", String),
    column("product_name_snapshot", String),
)
_deliveries = table(
    "low_stock_alert_deliveries",
    column("id", BigInteger),
    column("episode_id", BigInteger),
    column("recipient_id", BigInteger),
    column("status", String),
    column("suppression_code", String),
    column("processed_at", DateTime(timezone=True)),
)
_users = table(
    "portal_users",
    column("id", BigInteger),
    column("role", String),
    column("status", String),
    column("email", String),
    column("language_preference", String),
)
_BATCH_SIZE = 50


async def process_low_stock_alert_batch(db: AsyncSession | None = None) -> int:
    """Process at most 50 deliveries in one rollback-safe database transaction."""
    if db is None:
        async with async_session() as session:
            return await process_low_stock_alert_batch(session)

    # Security writers take the exclusive advisory lock. Keeping the shared lock
    # through the transaction makes role/permission validation current at commit.
    await policy_lock(db)
    config = await db.execute(
        select(_config.c.id).where(_config.c.id == 1).with_for_update(read=True)
    )
    if config.scalar_one_or_none() is None:
        raise RuntimeError("Low-stock alert configuration is missing")

    deliveries = (
        (
            await db.execute(
                select(
                    _deliveries.c.id.label("delivery_id"),
                    _deliveries.c.recipient_id,
                    _episodes.c.product_id,
                    _episodes.c.product_name_snapshot,
                    _episodes.c.threshold,
                    _episodes.c.available_after,
                    _episodes.c.unit_label_snapshot,
                )
                .select_from(
                    _deliveries.join(_episodes, _episodes.c.id == _deliveries.c.episode_id)
                )
                .where(_deliveries.c.status == "pending")
                .order_by(_deliveries.c.id)
                .limit(_BATCH_SIZE)
                .with_for_update(of=_deliveries, skip_locked=True)
            )
        )
        .mappings()
        .all()
    )
    if not deliveries:
        await db.commit()
        return 0

    recipient_ids = sorted({int(row["recipient_id"]) for row in deliveries})
    permissions = func.access_effective_permissions(_users.c.id)
    inventory_read = func.array_position(permissions, "inventory.read").is_not(None)
    recipient_rows = (
        (
            await db.execute(
                select(
                    _users.c.id,
                    _users.c.role,
                    _users.c.status,
                    _users.c.email,
                    _users.c.language_preference,
                    _recipients.c.recipient_id.is_not(None).label("selected"),
                    inventory_read.label("can_read_inventory"),
                )
                .select_from(
                    _users.outerjoin(
                        _recipients,
                        and_(
                            _recipients.c.recipient_id == _users.c.id,
                            _recipients.c.config_id == 1,
                        ),
                    )
                )
                .where(_users.c.id.in_(recipient_ids))
            )
        )
        .mappings()
        .all()
    )
    current_recipients = {int(row["id"]): row for row in recipient_rows}

    processed = 0
    for delivery in deliveries:
        recipient_id = int(delivery["recipient_id"])
        recipient = current_recipients.get(recipient_id)
        suppression_code: str | None = None
        if recipient is None or not recipient["selected"]:
            suppression_code = "recipient_removed"
        elif (
            recipient["status"] != "active"
            or recipient["role"] not in {"admin", "catalog_staff"}
            or not recipient["can_read_inventory"]
        ):
            suppression_code = "recipient_ineligible"

        delivery_status = "delivered"
        if suppression_code:
            delivery_status = "suppressed"
        else:
            await create_notification(
                db,
                user_id=recipient_id,
                notification_type="low_stock",
                title=f"Low stock: {delivery['product_name_snapshot']}",
                body=(
                    f"Available stock is {delivery['available_after']} "
                    f"{delivery['unit_label_snapshot']}; alert threshold is "
                    f"{delivery['threshold']} {delivery['unit_label_snapshot']}."
                ),
                title_key="lowStockAlertNotificationTitle",
                body_key="lowStockAlertNotificationBody",
                variables={
                    "productName": delivery["product_name_snapshot"],
                    "available": delivery["available_after"],
                    "threshold": delivery["threshold"],
                    "unit": delivery["unit_label_snapshot"],
                },
                entity_type="inventory_product",
                entity_id=str(delivery["product_id"]),
            )
            if recipient is not None and recipient["role"] == "admin" and recipient["email"]:
                await queue_email(
                    db,
                    "staff-low-stock",
                    recipient["email"],
                    {
                        "productName": delivery["product_name_snapshot"],
                        "available": delivery["available_after"],
                        "threshold": delivery["threshold"],
                        "unit": delivery["unit_label_snapshot"],
                    },
                    language=recipient["language_preference"],
                    entity_type="low_stock",
                    entity_id=delivery["delivery_id"],
                )
        await db.execute(
            _deliveries.update()
            .where(
                _deliveries.c.id == delivery["delivery_id"],
                _deliveries.c.status == "pending",
            )
            .values(
                processed_at=func.now(),
                status=delivery_status,
                suppression_code=suppression_code,
            )
        )
        processed += 1

    await db.commit()
    return processed


__all__ = ["process_low_stock_alert_batch"]
