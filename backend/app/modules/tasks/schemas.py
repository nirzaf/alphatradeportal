"""Strict internal-task inputs and basic, non-contextual output."""

from datetime import datetime, timezone
from typing import Annotated, Literal, Self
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

TaskPriority = Literal["low", "normal", "high"]
TaskStatus = Literal["pending", "in_progress", "blocked", "completed"]
TaskVersion = Annotated[StrictInt, Field(gt=0, le=2147483647)]


def _identifier(value: object) -> str:
    if (
        not isinstance(value, str)
        or len(value) > 19
        or not value.isascii()
        or not value.isdecimal()
    ):
        raise ValueError("INPUT_INVALID")
    if value.startswith("0") or int(value) > 9223372036854775807:
        raise ValueError("INPUT_INVALID")
    return value


class TaskFields(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @field_validator("title", mode="before", check_fields=False)
    @classmethod
    def title_text(cls, value: object) -> str:
        if not isinstance(value, str) or "\x00" in value:
            raise ValueError("INPUT_INVALID")
        result = value.strip()
        if not 1 <= len(result) <= 160:
            raise ValueError("INPUT_INVALID")
        return result

    @field_validator("description", mode="before", check_fields=False)
    @classmethod
    def description_text(cls, value: object) -> str:
        if not isinstance(value, str) or "\x00" in value or len(value) > 2000:
            raise ValueError("INPUT_INVALID")
        return value

    @field_validator("assignee_id", mode="before", check_fields=False)
    @classmethod
    def identifier(cls, value: object) -> str:
        return _identifier(value)

    @field_validator("reason", mode="before", check_fields=False)
    @classmethod
    def reason_text(cls, value: object) -> str:
        if not isinstance(value, str) or "\x00" in value:
            raise ValueError("INPUT_INVALID")
        result = value.strip()
        if not 10 <= len(result) <= 500:
            raise ValueError("INPUT_INVALID")
        return result

    @field_validator("due_at", check_fields=False)
    @classmethod
    def utc_due_at(cls, value: datetime | None) -> datetime | None:
        if value is not None:
            if value.tzinfo is None or value.utcoffset() is None:
                raise ValueError("INPUT_INVALID")
            return value.astimezone(timezone.utc)
        return None

    @field_validator("due_at", mode="before", check_fields=False)
    @classmethod
    def due_at_input(cls, value: object) -> object:
        if value is not None and not isinstance(value, (str, datetime)):
            raise ValueError("INPUT_INVALID")
        return value


class TaskCreate(TaskFields):
    operation_id: UUID
    title: StrictStr
    description: StrictStr = ""
    assignee_id: StrictStr
    priority: TaskPriority = "normal"
    due_at: datetime | None = None
    reminder_enabled: StrictBool = False
    reason: StrictStr

    @field_validator("operation_id", mode="before")
    @classmethod
    def canonical_operation_id(cls, value: object) -> str:
        if not isinstance(value, str) or value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value

    @model_validator(mode="after")
    def reminder_requires_deadline(self) -> Self:
        if self.reminder_enabled and self.due_at is None:
            raise ValueError("INPUT_INVALID")
        return self


class TaskPatch(TaskFields):
    expected_version: TaskVersion
    title: StrictStr | None = None
    description: StrictStr | None = None
    assignee_id: StrictStr | None = None
    priority: TaskPriority | None = None
    due_at: datetime | None = None
    reminder_enabled: StrictBool | None = None
    reason: StrictStr

    @model_validator(mode="after")
    def valid_changes(self) -> Self:
        fields = self.model_fields_set & {
            "title",
            "description",
            "assignee_id",
            "priority",
            "due_at",
            "reminder_enabled",
        }
        if not fields or any(getattr(self, field) is None for field in fields - {"due_at"}):
            raise ValueError("INPUT_INVALID")
        return self


class RestrictedTaskContext(BaseModel):
    model_config = ConfigDict(extra="forbid")
    restricted: Literal[True] = True


class VisibleTaskContext(BaseModel):
    model_config = ConfigDict(extra="forbid")
    restricted: Literal[False] = False
    id: str
    name: str


class TaskContextOut(BaseModel):
    order: RestrictedTaskContext | VisibleTaskContext | None = None
    product: RestrictedTaskContext | VisibleTaskContext | None = None
    location: RestrictedTaskContext | VisibleTaskContext | None = None


class TaskOut(BaseModel):
    id: str
    title: str
    description: str
    assignee_id: str
    assignee_name: str
    assignee_status: str
    created_by: str
    priority: TaskPriority
    due_at: datetime | None
    reminder_enabled: bool
    status: TaskStatus
    version: int
    created_at: datetime
    updated_at: datetime
    completed_at: datetime | None
    completed_by: str | None
    allowed_transitions: list[TaskStatus]
    context: TaskContextOut = Field(default_factory=TaskContextOut)


class TaskPage(BaseModel):
    rows: list[TaskOut]
    total_count: int
    page: int
    limit: int


class TaskPerson(BaseModel):
    id: str
    display_name: str
    status: str


class TaskAssigneePage(BaseModel):
    rows: list[TaskPerson]
    total_count: int
    page: int
    limit: int


class TaskCreated(BaseModel):
    id: str
    operation_id: UUID
    replayed: bool = False
    version: int
    status: TaskStatus


class TaskUpdated(BaseModel):
    id: str
    version: int
    status: Literal["updated", "noop"]


class TaskTransition(BaseModel):
    model_config = ConfigDict(extra="forbid")
    operation_id: UUID
    expected_version: TaskVersion
    to_status: TaskStatus
    reason: StrictStr | None = None

    @field_validator("operation_id", mode="before")
    @classmethod
    def canonical_operation_id(cls, value: object) -> str:
        if not isinstance(value, str) or value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value

    @field_validator("reason", mode="before")
    @classmethod
    def valid_reason(cls, value: object) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str) or "\x00" in value:
            raise ValueError("INPUT_INVALID")
        result = value.strip()
        if not 10 <= len(result) <= 500:
            raise ValueError("INPUT_INVALID")
        return result


class TaskTransitioned(BaseModel):
    id: str
    operation_id: UUID
    replayed: bool = False
    version: int
    status: TaskStatus
    outcome: Literal["updated", "noop"]


class TaskContextPut(TaskFields):
    operation_id: UUID
    expected_version: TaskVersion
    order_id: StrictStr | None = None
    product_id: StrictStr | None = None
    location_id: StrictStr | None = None
    reason: StrictStr

    @field_validator("operation_id", mode="before")
    @classmethod
    def canonical_operation_id(cls, value: object) -> str:
        if not isinstance(value, str) or value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value

    @field_validator("order_id", "product_id", "location_id", mode="before")
    @classmethod
    def canonical_reference(cls, value: object) -> str | None:
        return None if value is None else _identifier(value)


class TaskContextUpdated(BaseModel):
    id: str
    operation_id: UUID
    replayed: bool = False
    version: int
    status: Literal["updated", "noop"]


class TaskHistoryItem(BaseModel):
    id: str
    action: Literal["created", "edited", "assigned", "transitioned", "context_changed"]
    actor_name: str
    previous_status: TaskStatus | None
    status: TaskStatus | None
    reason: str | None
    created_at: datetime


class TaskHistoryPage(BaseModel):
    rows: list[TaskHistoryItem]
    total_count: int
    page: int
    limit: int


class TaskCommentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    operation_id: UUID
    body: StrictStr

    @field_validator("operation_id", mode="before")
    @classmethod
    def canonical_operation_id(cls, value: object) -> str:
        if not isinstance(value, str) or value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value

    @field_validator("body", mode="before")
    @classmethod
    def bounded_plain_text(cls, value: object) -> str:
        if not isinstance(value, str) or "\x00" in value:
            raise ValueError("INPUT_INVALID")
        normalized = value.strip()
        if not 1 <= len(normalized) <= 1000:
            raise ValueError("INPUT_INVALID")
        return normalized


class TaskCommentOut(BaseModel):
    id: str
    task_id: str
    author_id: str
    author_name: str
    body: str
    operation_id: UUID
    created_at: datetime
    replayed: bool = False


class TaskCommentPage(BaseModel):
    rows: list[TaskCommentOut]
    total_count: int
    page: int
    limit: int
