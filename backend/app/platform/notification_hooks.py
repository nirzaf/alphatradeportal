"""Optional notification sink registered by the application composition root.

Feature modules can publish notification intents without importing the
notifications feature, preserving the modular dependency graph.
"""
from collections.abc import Awaitable, Callable
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

NotificationWriter = Callable[..., Awaitable[None]]
_writer: NotificationWriter | None = None


def register_notification_writer(writer: NotificationWriter) -> None:
    global _writer
    _writer = writer


async def publish_notification(
    db: AsyncSession,
    *,
    user_id: int,
    notification_type: str,
    title: str,
    body: str,
    title_key: str | None = None,
    body_key: str | None = None,
    variables: dict[str, Any] | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
) -> None:
    if _writer is not None:
        await _writer(
            db,
            user_id=user_id,
            notification_type=notification_type,
            title=title,
            body=body,
            title_key=title_key,
            body_key=body_key,
            variables=variables,
            entity_type=entity_type,
            entity_id=entity_id,
        )
