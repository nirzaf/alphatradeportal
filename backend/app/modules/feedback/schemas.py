from __future__ import annotations

from datetime import datetime
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


FeedbackCategory = Literal["general", "bug", "feature_request", "support", "other"]
FeedbackStatus = Literal["new", "in_review", "resolved", "dismissed"]
FeedbackSource = Literal["buyer", "admin"]


def _trim_required(value: object, *, field_name: str) -> str:
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string")
    normalized = value.strip()
    if not normalized:
        raise ValueError(f"{field_name} cannot be blank")
    return normalized


class FeedbackSubmissionIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    category: FeedbackCategory
    subject: str = Field(min_length=3, max_length=160)
    message: str = Field(min_length=10, max_length=5000)
    page_path: str | None = Field(default=None, alias="pagePath", max_length=1024)

    @field_validator("subject", "message", mode="before")
    @classmethod
    def normalize_required_text(cls, value: object, info):
        return _trim_required(value, field_name=info.field_name)

    @field_validator("page_path", mode="before")
    @classmethod
    def validate_page_path(cls, value: object) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("page_path must be a string")
        normalized = value.strip()
        if not normalized:
            return None
        if len(normalized) > 1024 or any(ord(char) < 32 or ord(char) == 127 for char in normalized):
            raise ValueError("page_path is invalid")
        parsed = urlsplit(normalized)
        if not normalized.startswith("/") or normalized.startswith("//") or parsed.scheme or parsed.netloc:
            raise ValueError("page_path must be a relative path")
        if normalized.lower().startswith(("javascript:", "data:")):
            raise ValueError("page_path is invalid")
        return normalized


class FeedbackSubmissionOut(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: int
    source_portal: FeedbackSource = Field(alias="sourcePortal")
    category: FeedbackCategory
    subject: str
    status: FeedbackStatus
    created_at: datetime = Field(alias="createdAt")


class FeedbackListItem(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: int
    source_portal: FeedbackSource = Field(alias="sourcePortal")
    category: FeedbackCategory
    subject: str
    status: FeedbackStatus
    submitter_name: str | None = Field(default=None, alias="submitterName")
    submitter_email: str | None = Field(default=None, alias="submitterEmail")
    submitter_business_name: str | None = Field(default=None, alias="submitterBusinessName")
    created_at: datetime = Field(alias="createdAt")
    updated_at: datetime = Field(alias="updatedAt")


class FeedbackDetail(FeedbackListItem):
    message: str
    page_path: str | None = Field(default=None, alias="pagePath")
    submitter_user_id: int | None = Field(default=None, alias="submitterUserId")
    submitter_auth_user_id: str | None = Field(default=None, alias="submitterAuthUserId")
    submitter_role: str | None = Field(default=None, alias="submitterRole")
    internal_notes: str | None = Field(default=None, alias="internalNotes")
    resolved_at: datetime | None = Field(default=None, alias="resolvedAt")
    resolved_by_user_id: int | None = Field(default=None, alias="resolvedByUserId")


class FeedbackListOut(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    items: list[FeedbackListItem]
    page: int
    limit: int
    total_count: int = Field(alias="totalCount")
    next_page: int | None = Field(alias="nextPage")


class FeedbackUpdateIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    status: FeedbackStatus | None = None
    internal_notes: str | None = Field(default=None, alias="internalNotes", max_length=5000)

    @field_validator("internal_notes", mode="before")
    @classmethod
    def normalize_notes(cls, value: object) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("internal_notes must be a string")
        normalized = value.strip()
        return normalized or None

    @model_validator(mode="after")
    def require_update_field(self):
        if not self.model_fields_set:
            raise ValueError("At least one feedback field must be provided")
        return self


class FeedbackQuery(BaseModel):
    status: FeedbackStatus | None = None
    source_portal: FeedbackSource | None = None
    category: FeedbackCategory | None = None
