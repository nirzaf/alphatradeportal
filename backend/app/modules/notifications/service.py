from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.models import Notification


async def create_notification(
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
    db.add(
        Notification(
            user_id=user_id,
            type=notification_type,
            title=title,
            body=body,
            title_key=title_key,
            body_key=body_key,
            variables_json=variables,
            entity_type=entity_type,
            entity_id=entity_id,
        )
    )
