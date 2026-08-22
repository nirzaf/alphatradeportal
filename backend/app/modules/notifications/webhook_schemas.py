from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class UseSendWebhookEnvelope(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: str = Field(min_length=1, max_length=120)
    type: str = Field(min_length=1, max_length=40)
    version: str | None = Field(default=None, max_length=40)
    created_at: datetime = Field(alias="createdAt")
    team_id: int = Field(alias="teamId")
    data: dict[str, Any]
    attempt: int = Field(default=1, ge=1, le=6)


class WebhookAcknowledgement(BaseModel):
    accepted: bool
    duplicate: bool = False
