"""Daily checks of encrypted Page credentials. No user token or session is retained."""

import asyncio
from datetime import UTC, datetime, timedelta

from pydantic import BaseModel, Field
from sqlalchemy import select

from app.modules.buyers.public import User
from app.platform.database.database import async_session
from app.platform.notification_hooks import publish_notification
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret

from .facebook_connection_health import FacebookConnectionHealth, local_connection_health
from .facebook_publishing_models import FacebookPageConnection
from .facebook_token_inspection import inspect_token
from .runtime_settings import SystemSetting


class Observation(BaseModel):
    health: FacebookConnectionHealth
    verified_at: datetime | None = None
    reminders: dict[str, int] = Field(default_factory=dict)


def _key(page_id: str) -> str:
    return "fb_health:" + page_id


def observation(setting: SystemSetting | None, page: FacebookPageConnection) -> Observation | None:
    if not setting:
        return None
    previous = Observation.model_validate(setting.value_json)
    if (
        previous.health.connection_updated_at != page.updated_at
        or previous.health.page_id != page.page_id
    ):
        return None
    return previous


def due_reminders(record: Observation, now: datetime) -> list[str]:
    """Catch up to the closest missed warning, once per real expiry and threshold."""
    notices = []
    keep = {}
    for label, deadline in (
        ("Page token", record.health.expires_at),
        ("Data access", record.health.data_access_expires_at),
    ):
        if not deadline:
            continue
        key = f"{label}:{int(deadline.timestamp())}"
        previous = record.reminders.get(key, 31)
        remaining = deadline - now
        threshold = next((d for d in (0, 1, 7, 14, 30) if remaining <= timedelta(days=d)), 31)
        if threshold < previous:
            when = "expired" if not threshold else "expires"
            notices.append(f"{label} {when} {deadline.astimezone(UTC):%Y-%m-%d %H:%M} UTC.")
        keep[key] = min(threshold, previous)
    record.reminders = keep
    return notices


async def verify_page(
    db, page: FacebookPageConnection, *, scheduled: bool = False, reauthorize=None
) -> FacebookConnectionHealth | None:
    page_id, version, ciphertext = page.page_id, page.updated_at, page.access_token_ciphertext
    record = observation(await db.get(SystemSetting, _key(page_id)), page)
    now = datetime.now(UTC)
    if record:
        interval = timedelta(minutes=1)
        if scheduled:
            interval = timedelta(
                hours=1 if record.health.status in ("unverified", "provider_unavailable") else 24
            )
        if now < record.health.checked_at + interval:
            return record.health

    credentials = settings.meta_facebook_credentials
    token = decrypt_secret(ciphertext)
    health = local_connection_health(
        page_id=page_id,
        connection_updated_at=version,
        checked_at=now,
        configuration_present=bool(credentials),
        stored_authorization=bool(token),
    )
    # No policy locks, row locks, or pooled DB connections during network I/O.
    await db.rollback()
    if token and credentials:
        try:
            health = await asyncio.wait_for(
                asyncio.to_thread(
                    inspect_token,
                    health.model_copy(deep=True),
                    token,
                    credentials,
                    settings.facebook_graph_api_version,
                ),
                timeout=18,
            )
        except TimeoutError:
            health.status = "provider_unavailable"
    if reauthorize:
        await reauthorize()
    current = await db.get(
        FacebookPageConnection, page_id, with_for_update=True, populate_existing=True
    )
    if (
        not current
        or not current.connected
        or current.updated_at != version
        or current.access_token_ciphertext != ciphertext
    ):
        return None
    setting = await db.get(SystemSetting, _key(page_id), populate_existing=True)
    record = observation(setting, current)
    if record and record.health.checked_at >= now:
        return record.health
    previous = record.health.status if record else None
    if not record:
        record = Observation(health=health)
    elif health.status in ("provider_unavailable", "unverified", "not_configured"):
        # A transient read must not erase a known upcoming deadline.
        health.expires_at = health.expires_at or record.health.expires_at
        health.data_access_expires_at = (
            health.data_access_expires_at or record.health.data_access_expires_at
        )
    record.health = health
    if health.status == "ready":
        record.verified_at = now
    messages = due_reminders(record, now)
    if (
        health.status in ("reconnect_required", "permission_missing", "not_configured")
        and health.status != previous
    ):
        messages.append("Review the Page connection and publishing permissions.")
    if messages:
        admins = await db.scalars(
            select(User.id).where(User.role == "super_admin", User.status == "active")
        )
        for admin_id in admins:
            await publish_notification(
                db,
                user_id=admin_id,
                notification_type="facebook_page_access",
                title="Facebook Page access needs attention",
                body=f"{current.page_name} — {' '.join(messages)} Open System settings to review Facebook access.",
            )
    if setting is None:
        setting = SystemSetting(key=_key(page_id))
        db.add(setting)
    setting.value_json = record.model_dump(mode="json")
    return health


async def check_due_pages():
    async with async_session() as db:
        ids = (
            await db.scalars(
                select(FacebookPageConnection.page_id).where(
                    FacebookPageConnection.connected.is_(True)
                )
            )
        ).all()
    for page_id in ids:
        try:
            async with async_session() as db:
                page = await db.get(FacebookPageConnection, page_id)
                if page and page.connected:
                    await verify_page(db, page, scheduled=True)
                    await db.commit()
        except Exception:
            log_event(
                action="facebook.health.check_failed", status=503, level="WARN", component="worker"
            )


async def facebook_health_loop():
    while True:
        try:
            await check_due_pages()
        except Exception:
            log_event(
                action="facebook.health.scan_failed", status=503, level="WARN", component="worker"
            )
        await asyncio.sleep(900)
