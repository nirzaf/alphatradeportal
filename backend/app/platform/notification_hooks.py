"""Optional notification sink registered by the application composition root.

Feature modules can publish notification intents without importing the
notifications feature, preserving the modular dependency graph.
"""

from collections.abc import Awaitable, Callable
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

NotificationWriter = Callable[..., Awaitable[None]]
ImageEnhancementNotifier = Callable[..., Awaitable[None]]
_writer: NotificationWriter | None = None
_image_enhancement_notifier: ImageEnhancementNotifier | None = None
_order_update_notifier: NotificationWriter | None = None


def register_notification_writer(writer: NotificationWriter) -> None:
    global _writer
    _writer = writer


def register_image_enhancement_notifier(notifier: ImageEnhancementNotifier) -> None:
    global _image_enhancement_notifier
    _image_enhancement_notifier = notifier


def register_order_update_notifier(notifier: NotificationWriter) -> None:
    global _order_update_notifier
    _order_update_notifier = notifier


async def publish_optional_order_update(db: AsyncSession, **payload: Any) -> None:
    if _order_update_notifier is not None:
        await _order_update_notifier(db, **payload)


async def publish_image_enhancement_ready(db: AsyncSession, **payload: Any) -> None:
    if _image_enhancement_notifier is not None:
        await _image_enhancement_notifier(db, **payload)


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
