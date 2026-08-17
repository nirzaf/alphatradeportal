from typing import Any

from pydantic import BaseModel, Field


class BusinessContentPatch(BaseModel):
    values: dict[str, Any] = Field(default_factory=dict)
    reason: str = Field(min_length=10, max_length=500)

