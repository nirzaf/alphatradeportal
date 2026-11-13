"""Strict location commands; no reparenting or system-bucket input is accepted."""

import re
from datetime import datetime
from typing import Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    StrictStr,
    field_validator,
    model_validator,
)
from pydantic_core import PydanticCustomError

LocationKind = Literal["warehouse", "zone", "floor", "bin"]


def location_text(value: object) -> str:
    if not isinstance(value, str):
        raise ValueError("INPUT_INVALID")
    result = value.strip()
    if "\x00" in result or not 1 <= len(result) <= 120:
        raise ValueError("INPUT_INVALID")
    return result


def location_id(value: object) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or not re.fullmatch(r"[1-9][0-9]{0,18}", value):
        raise ValueError("INPUT_INVALID")
    if int(value) > 9223372036854775807:
        raise ValueError("INPUT_INVALID")
    return value


class LocalizedLocationLabels(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ta: StrictStr | None = None
    si: StrictStr | None = None

    @field_validator("ta", "si", mode="before")
    @classmethod
    def label(cls, value: object) -> str:
        return location_text(value)


class LocationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    operation_id: UUID
    kind: LocationKind
    parent_id: StrictStr | None = None
    code: StrictStr = Field(min_length=1, max_length=40)
    name: StrictStr = Field(min_length=1, max_length=120)
    localized: LocalizedLocationLabels = Field(default_factory=LocalizedLocationLabels)

    @field_validator("operation_id", mode="before")
    @classmethod
    def operation(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("INPUT_INVALID")
        try:
            if value != str(UUID(value)):
                raise ValueError("INPUT_INVALID")
        except (ValueError, AttributeError) as exc:
            raise ValueError("INPUT_INVALID") from exc
        return value

    @field_validator("parent_id", mode="before")
    @classmethod
    def parent(cls, value: object) -> str | None:
        return location_id(value)

    @field_validator("name", mode="before")
    @classmethod
    def label(cls, value: object) -> str:
        return location_text(value)

    @field_validator("code", mode="before")
    @classmethod
    def normalize_code(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("INPUT_INVALID")
        code = value.strip().upper()
        if not re.fullmatch(r"[A-Z0-9_-]{1,40}", code):
            raise ValueError("INPUT_INVALID")
        return code

    @model_validator(mode="after")
    def root_shape(self) -> Self:
        if (self.kind == "warehouse") != (self.parent_id is None):
            raise PydanticCustomError("location_parent_invalid", "LOCATION_PARENT_INVALID")
        return self


class LocationPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_version: StrictInt = Field(gt=0, le=2147483647)
    name: StrictStr | None = None
    localized: LocalizedLocationLabels | None = None
    active: StrictBool | None = None

    @field_validator("name", mode="before")
    @classmethod
    def label(cls, value: object) -> str:
        return location_text(value)

    @model_validator(mode="after")
    def nonempty_patch(self) -> Self:
        changed = self.model_fields_set - {"expected_version"}
        if not changed or any(getattr(self, key) is None for key in changed):
            raise ValueError("INPUT_INVALID")
        return self


class LocationOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    parent_id: str | None
    kind: LocationKind
    code: str
    name: str
    localized: dict[str, str]
    active: bool
    version: int
    is_system_unallocated: bool
    path: list[str]
    path_ids: list[str]
    created_at: datetime
    updated_at: datetime


class LocationPage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rows: list[LocationOut]
    parent: LocationOut | None = None
    total_count: int
    page: int
    limit: int


class LocationCreated(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    version: Literal[1] = 1
    status: Literal["created"] = "created"
    operation_id: UUID
    replayed: bool


class LocationUpdated(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    version: int
    status: Literal["recorded"] = "recorded"
