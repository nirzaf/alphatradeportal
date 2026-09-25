from __future__ import annotations

from datetime import datetime
from typing import Literal
from urllib.parse import unquote, urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

FeedbackCategory = Literal["general", "bug", "feature_request", "support", "other"]
FeedbackStatus = Literal["new", "in_review", "resolved", "dismissed"]
FeedbackSource = Literal["buyer", "admin"]
ScreenshotCaptureFailureCode = Literal[
    "SCREENSHOT_CAPTURE_UNSUPPORTED", "SCREENSHOT_CAPTURE_FAILED"
]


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
        try:
            decoded = unquote(normalized, errors="strict")
        except ValueError as exc:
            raise ValueError("page_path is invalid") from exc
        if len(normalized) > 1024 or any(ord(char) < 32 or ord(char) == 127 for char in decoded):
            raise ValueError("page_path is invalid")
        if "\\" in decoded or "?" in decoded or "#" in decoded:
            raise ValueError("page_path must be a pathname")
        parsed = urlsplit(decoded)
        if (
            not decoded.startswith("/")
            or decoded.startswith("//")
            or parsed.scheme
            or parsed.netloc
        ):
            raise ValueError("page_path must be a relative path")
        if decoded.lower().startswith(("javascript:", "data:")):
            raise ValueError("page_path is invalid")
        return decoded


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


class FeedbackAttachmentOut(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: int
    kind: Literal["screenshot", "diagnostics"]
    filename: str
    mime_type: str = Field(alias="mimeType")
    size_bytes: int = Field(alias="sizeBytes")
    sha256: str
    width: int | None = None
    height: int | None = None
    created_at: datetime = Field(alias="createdAt")


class FeedbackDetail(FeedbackListItem):
    message: str
    page_path: str | None = Field(default=None, alias="pagePath")
    submitter_user_id: int | None = Field(default=None, alias="submitterUserId")
    submitter_auth_user_id: str | None = Field(default=None, alias="submitterAuthUserId")
    submitter_role: str | None = Field(default=None, alias="submitterRole")
    internal_notes: str | None = Field(default=None, alias="internalNotes")
    resolved_at: datetime | None = Field(default=None, alias="resolvedAt")
    resolved_by_user_id: int | None = Field(default=None, alias="resolvedByUserId")
    artifact_status: Literal["complete", "diagnostics_only", "legacy_missing", "expired"] = Field(
        default="legacy_missing", alias="artifactStatus"
    )
    screenshot_capture_failure_code: str | None = Field(
        default=None, alias="screenshotCaptureFailureCode"
    )
    client_release_sha: str | None = Field(default=None, alias="clientReleaseSha")
    diagnostic_event_count: int = Field(default=0, alias="diagnosticEventCount")
    diagnostic_error_count: int = Field(default=0, alias="diagnosticErrorCount")
    diagnostics_schema_version: int | None = Field(default=None, alias="diagnosticsSchemaVersion")
    attachments: list["FeedbackAttachmentOut"] = Field(default_factory=list)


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

    @field_validator("status", mode="before")
    @classmethod
    def reject_explicit_null_status(cls, value: object):
        if value is None:
            raise ValueError("status cannot be null")
        return value

    @model_validator(mode="after")
    def require_update_field(self):
        if not self.model_fields_set:
            raise ValueError("At least one feedback field must be provided")
        return self


class FeedbackDeleteIn(BaseModel):
    reason: str = Field(min_length=10, max_length=500)
    confirmation: str = Field(min_length=1, max_length=255)

    @field_validator("reason", "confirmation", mode="before")
    @classmethod
    def normalize_confirmation_text(cls, value: object) -> str:
        return _trim_required(value, field_name="confirmation")


class FeedbackQuery(BaseModel):
    status: FeedbackStatus | None = None
    source_portal: FeedbackSource | None = None
    category: FeedbackCategory | None = None
