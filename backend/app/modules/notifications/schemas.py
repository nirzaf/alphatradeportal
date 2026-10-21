from typing import Annotated

from pydantic import BaseModel, Field


class NotificationOut(BaseModel):
    id: int
    type: str
    title: str
    body: str | None = None
    bodyTruncated: bool = False
    title_key: str | None = None
    body_key: str | None = None
    variables: dict[str, str | int | float | None] | None = None
    entity_type: str | None = None
    entity_id: str | None = None
    read: bool = False
    readAt: str | None = None
    target: dict[str, str | int | None] | None = None
    created_at: str


class NotificationListResponse(BaseModel):
    notifications: list[NotificationOut]
    unreadCount: int = 0
    totalCount: int | None = None
    nextPage: int | None = None
    nextCursor: str | None = None
    asOfUtc: str


class NotificationReadBatch(BaseModel):
    ids: list[Annotated[int, Field(strict=True, gt=0, le=9_007_199_254_740_991)]] = Field(
        min_length=1, max_length=100
    )


class NotificationReadBatchResponse(BaseModel):
    acknowledged: list[int]
    unavailable: list[int]
    unreadCount: int
