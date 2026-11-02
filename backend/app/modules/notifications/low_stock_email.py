"""Last-moment authorization for transactional low-stock Admin email."""

from collections.abc import Awaitable, Callable
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.policy import policy_lock
from app.platform.database.database import async_session


async def send_selected_admin_alert(
    delivery_id: str | None,
    recipient: str,
    data: dict[str, Any],
    delivery_key: str,
    send: Callable[[str, str, dict[str, Any], str], Awaitable[None]],
    *,
    db: AsyncSession | None = None,
) -> bool:
    """Keep eligibility locks through the bounded provider call; never broaden recipients."""
    if not delivery_id or not delivery_id.isdecimal() or len(delivery_id) > 19:
        return False
    if not 0 < int(delivery_id) <= 9223372036854775807:
        return False
    if db is None:
        async with async_session() as session:
            return await send_selected_admin_alert(
                delivery_id, recipient, data, delivery_key, send, db=session
            )
    await policy_lock(db)
    await db.execute(text("SELECT id FROM staff_low_stock_alert_config WHERE id=1 FOR SHARE"))
    eligible = await db.scalar(
        text("""
            SELECT u.id
            FROM low_stock_alert_deliveries d
            JOIN staff_low_stock_alert_recipients r ON r.recipient_id=d.recipient_id AND r.config_id=1
            JOIN portal_users u ON u.id=d.recipient_id
            JOIN auth_users a ON a.id=u.auth_user_id
            WHERE d.id=:delivery_id AND d.status='delivered'
              AND u.role='admin' AND u.status='active'
              AND u.email=:email AND a.email=:email AND a.email_verified=true
              AND array_position(access_effective_permissions(u.id),'inventory.read') IS NOT NULL
            FOR SHARE OF u,a,r
        """),
        {"delivery_id": int(delivery_id), "email": recipient},
    )
    if eligible is None:
        return False
    await send("staff-low-stock", recipient, data, delivery_key)
    return True
