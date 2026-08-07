from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.system_setting import SystemSetting

def default_values() -> dict[str, Any]:
    """Return defaults from the current application configuration.

    Reading these at call time keeps the service aligned with test overrides and
    deployment configuration while database values remain the runtime override.
    """

    return {
        "buyer_maintenance_mode": False,
        "enable_inventory": settings.enable_inventory,
        "outbox_flush_enabled": settings.outbox_flush_enabled,
        "outbox_flush_interval_seconds": settings.outbox_flush_interval_seconds,
        "outbox_flush_batch_size": settings.outbox_flush_batch_size,
        "idempotency_ttl_hours": settings.idempotency_ttl_hours,
    }


SETTING_DEFAULTS = default_values()

SETTING_VALIDATORS = {
    "buyer_maintenance_mode": lambda value: isinstance(value, bool),
    "enable_inventory": lambda value: isinstance(value, bool),
    "outbox_flush_enabled": lambda value: isinstance(value, bool),
    "outbox_flush_interval_seconds": lambda value: isinstance(value, int) and 5 <= value <= 300,
    "outbox_flush_batch_size": lambda value: isinstance(value, int) and 1 <= value <= 100,
    "idempotency_ttl_hours": lambda value: isinstance(value, int) and 1 <= value <= 168,
}


async def get_values(db: AsyncSession) -> dict[str, Any]:
    rows = (await db.execute(select(SystemSetting))).scalars().all()
    values = default_values()
    values.update({row.key: row.value_json for row in rows if row.key in values})
    return values


async def buyer_writes_blocked(db: AsyncSession) -> bool:
    return bool((await get_values(db))["buyer_maintenance_mode"])
