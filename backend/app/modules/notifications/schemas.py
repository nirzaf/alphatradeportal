from pydantic import BaseModel


class NotificationOut(BaseModel):
    id: int
    type: str
    title: str
    body: str | None = None
    title_key: str | None = None
    body_key: str | None = None
    variables: dict[str, str | int | float | None] | None = None
    entity_type: str | None = None
    entity_id: str | None = None
    read: bool = False
    created_at: str


class NotificationListResponse(BaseModel):
    notifications: list[NotificationOut]
    unreadCount: int = 0
    totalCount: int | None = None
    nextPage: int | None = None
