"""Private Admin activity responses, independent of shared Buyer order detail."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictStr, field_validator


class ActivityPerson(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    display_name: str | None
    status: str | None
    name_provenance: Literal["captured", "current_profile", "unknown"]


class ActivityRow(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_kind: Literal["history", "note"]
    source_id: str
    created_at: datetime
    action: str
    actor: ActivityPerson | None
    operator: ActivityPerson | None
    reason: str | None
    note: str | None
    from_status: str | None
    to_status: str | None


class ActivityPage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rows: list[ActivityRow]
    total_count: int
    page: int
    limit: int


class NoteCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    body: StrictStr = Field(min_length=1, max_length=2000)
    operation_id: UUID

    @field_validator("body", mode="before")
    @classmethod
    def normalize_body(cls, value: str) -> str:
        if not isinstance(value, str):
            raise ValueError("INPUT_INVALID")
        value = value.strip()
        if "\x00" in value or not 1 <= len(value) <= 2000:
            raise ValueError("INPUT_INVALID")
        return value

    @field_validator("operation_id", mode="before")
    @classmethod
    def canonical_operation(cls, value):
        if not isinstance(value, str):
            raise ValueError("INPUT_INVALID")
        try:
            if value != str(UUID(value)):
                raise ValueError("INPUT_INVALID")
        except (ValueError, AttributeError) as exc:
            raise ValueError("INPUT_INVALID") from exc
        return value


class NoteOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    order_id: str
    operation_id: UUID
    created_at: datetime
    replayed: bool
    status: Literal["recorded"] = "recorded"
