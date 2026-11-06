from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, Field, field_validator


class SuperAdminUserOut(BaseModel):
    id: int | None = None
    auth_user_id: str
    email: str | None = None
    name: str | None = None
    business_name: str | None = None
    role: str | None = None
    status: str | None = None
    status_reason: str | None = None
    status_changed_at: datetime | None = None
    email_verified: bool = False
    mfa_enabled: bool = False
    session_count: int = 0
    active_session_count: int = 0
    verification_method: Literal["email_otp", "buyer_login"] | None = None
    sessions_as_of: datetime | None = None
    access_version: int | None = None
    last_active_at: datetime | None = None


class SuperAdminUserList(BaseModel):
    items: list[SuperAdminUserOut]
    page: int
    limit: int
    totalCount: int
    nextPage: int | None = None


class ReasonRequest(BaseModel):
    reason: str = Field(min_length=10, max_length=500)
    confirmation: str = Field(min_length=1, max_length=255)

    @field_validator("reason", "confirmation", mode="before")
    @classmethod
    def trim_nonblank_values(cls, value: str) -> str:
        if not isinstance(value, str):
            raise ValueError("must be text")
        normalized = value.strip()
        if not normalized:
            raise ValueError("must not be blank")
        return normalized


class SessionRevokeRequest(ReasonRequest):
    operation_id: UUID = Field(default_factory=uuid4)


class StatusRequest(ReasonRequest):
    expected_version: int | None = Field(default=None, strict=True, ge=1)
    status: Literal["active", "rejected", "suspended", "disabled"]


class RoleRequest(ReasonRequest):
    expected_version: int | None = Field(default=None, strict=True, ge=1)
    role: Literal["admin", "super_admin"]


class BulkStatusRequest(StatusRequest):
    expected_versions: dict[int, Annotated[int, Field(strict=True, ge=1)]] | None = Field(
        default=None, max_length=100
    )
    user_ids: list[int] = Field(min_length=1, max_length=100)


class OrderDecisionOverride(ReasonRequest):
    decision: Literal["approved", "rejected"]


class SettingPatch(ReasonRequest):
    values: dict[str, Any] = Field(min_length=1)


class ImageEnhancementReprocessRequest(ReasonRequest):
    product_ids: list[int] = Field(min_length=1, max_length=100)
    force: bool = False


class ImageEnhancementUsageDay(BaseModel):
    date: str
    requested: int
    provider_attempts: int = Field(alias="providerAttempts")
    completed: int
    failed: int


class ImageEnhancementUsageOut(BaseModel):
    date_from: str = Field(alias="dateFrom")
    date_to: str = Field(alias="dateTo")
    requested: int
    provider_attempts: int = Field(alias="providerAttempts")
    completed: int
    failed: int
    queued: int
    processing: int
    status_breakdown: dict[str, int] = Field(alias="statusBreakdown")
    daily: list[ImageEnhancementUsageDay]


class ImageEnhancementAttemptDiagnosticOut(BaseModel):
    attempt: int = Field(ge=1)
    occurred_at: datetime = Field(alias="occurredAt")
    stage: Literal[
        "provider_request", "source_validation", "output_validation", "processing_pipeline"
    ]
    error_code: str = Field(alias="errorCode", max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")
    attempt_duration_ms: int = Field(alias="attemptDurationMs", ge=0, le=600_000)
    provider: Literal["azure-mai", "google-gemini"] | None = None
    provider_http_status: int | None = Field(
        default=None,
        alias="providerHttpStatus",
        ge=100,
        le=599,
        description="HTTP status returned by the image provider, when available.",
    )
    provider_request_id: str | None = Field(
        default=None,
        alias="providerRequestId",
        max_length=128,
        pattern=r"^[A-Za-z0-9._:-]+$",
        description="Allowlisted MAI request ID when supplied by the provider.",
    )
    provider_error_code: str | None = Field(
        default=None,
        alias="providerErrorCode",
        max_length=128,
        pattern=r"^[A-Za-z0-9._:-]+$",
        description="Token-shaped provider error/status code; provider messages are excluded.",
    )
    provider_duration_ms: int | None = Field(
        default=None, alias="providerDurationMs", ge=0, le=600_000
    )


class ImageEnhancementAuditItemOut(BaseModel):
    source_type: Literal["product", "media"] = Field(alias="sourceType")
    image_id: int = Field(alias="imageId")
    job_id: int | None = Field(default=None, alias="jobId")
    label: str
    original_url: str = Field(alias="originalUrl")
    output_url: str | None = Field(default=None, alias="outputUrl")
    candidate_url: str | None = Field(default=None, alias="candidateUrl")
    approved_url: str | None = Field(default=None, alias="approvedUrl")
    requested_model: str | None = Field(default=None, alias="requestedModel")
    executed_model: str | None = Field(default=None, alias="executedModel")
    provider_model: str | None = Field(default=None, alias="providerModel")
    provider: str | None = None
    model_verification_status: Literal["pending", "verified", "unverified", "mismatch"] = Field(
        alias="modelVerificationStatus"
    )
    model_verification_methods: list[str] = Field(
        default_factory=list, alias="modelVerificationMethods"
    )
    status: str
    attempts: int
    last_error: str | None = Field(default=None, alias="lastError")
    attempt_diagnostics: list[ImageEnhancementAttemptDiagnosticOut] = Field(
        default_factory=list, alias="attemptDiagnostics", max_length=10
    )
    created_at: datetime | None = Field(default=None, alias="createdAt")
    processed_at: datetime | None = Field(default=None, alias="processedAt")
    reviewed_at: datetime | None = Field(default=None, alias="reviewedAt")
    reviewed_by: int | None = Field(default=None, alias="reviewedBy")


class ImageEnhancementAuditListOut(BaseModel):
    items: list[ImageEnhancementAuditItemOut]
    page: int
    limit: int
    total_count: int = Field(alias="totalCount")
    next_page: int | None = Field(default=None, alias="nextPage")


class CommunicationUsageOut(BaseModel):
    date_from: str = Field(alias="dateFrom")
    date_to: str = Field(alias="dateTo")
    email_sent: int = Field(alias="emailSent")
    sms_sent: int = Field(alias="smsSent")
    total_sent: int = Field(alias="totalSent")


class MailTransactionEventOut(BaseModel):
    id: int
    provider_email_id: str = Field(alias="providerEmailId")
    event_type: str = Field(alias="eventType")
    status: str
    sender: str | None = None
    recipient: str | None = None
    recipient_count: int = Field(alias="recipientCount")
    subject: str | None = None
    template: str | None = None
    delivery_key: str | None = Field(default=None, alias="deliveryKey")
    correlation_id: str | None = Field(default=None, alias="correlationId")
    details: dict[str, Any] | None = None
    occurred_at: datetime = Field(alias="occurredAt")
    attempt: int


class MailTransactionListOut(BaseModel):
    items: list[MailTransactionEventOut]
    page: int
    limit: int
    total_count: int = Field(alias="totalCount")
    next_page: int | None = Field(alias="nextPage")
    event_counts: dict[str, int] = Field(alias="eventCounts")


class AuditLogOut(BaseModel):
    source: str
    event_type: str
    outcome: str | None = None
    actor_id: int | None = None
    target_id: str | None = None
    reason: str | None = None
    created_at: datetime | None = None
    metadata: dict[str, Any] | None = None


class LogEntryOut(BaseModel):
    ts: str
    service: str | None = None
    level: str | None = None
    message: str
    labels: dict[str, str] = Field(default_factory=dict)


class LogSourceOut(BaseModel):
    sources: list[str]


class LogQueryOut(BaseModel):
    service: str
    level: str | None = None
    from_: datetime | None = Field(default=None, alias="from", validation_alias="from")
    to: datetime | None = None
    query: str | None = None
    limit: int
    results: list[LogEntryOut]
    cursor: str | None = None


class DatabaseEntityOut(BaseModel):
    key: str
    fields: list[str]
    searchFields: list[str]
    filterFields: list[str]
    sortFields: list[str]
    defaultSort: str
    actions: list[str]


class DatabaseEntityListOut(BaseModel):
    entities: list[DatabaseEntityOut]


class DatabaseRecordOut(BaseModel):
    id: str
    values: dict[str, Any]
    redactedFields: list[str] = Field(default_factory=list)
    truncatedFields: list[str] = Field(default_factory=list)


class DatabaseRecordListOut(BaseModel):
    entity: str
    page: int
    limit: int
    totalCount: int
    nextPage: int | None
    items: list[DatabaseRecordOut]


class RecoveryCheckOut(BaseModel):
    name: str
    status: Literal["healthy", "degraded", "critical", "unknown"]
    completed_at: datetime | None = Field(default=None, alias="completedAt")
    age_seconds: int | None = Field(default=None, alias="ageSeconds")
    warning_after_seconds: int = Field(alias="warningAfterSeconds")
    critical_after_seconds: int = Field(alias="criticalAfterSeconds")


class RecoverySummaryOut(BaseModel):
    status: Literal["healthy", "degraded", "critical", "unknown"]
    checked_at: datetime = Field(alias="checkedAt")
    recovery_quarantine: bool = Field(alias="recoveryQuarantine")
    checks: list[RecoveryCheckOut]
    rpo: dict[str, int]
    rto: dict[str, str]


class RecoveryPointOut(BaseModel):
    schema_version: int = Field(alias="schemaVersion")
    recovery_point_id: str = Field(alias="recoveryPointId")
    evidence_scope: Literal["routine_backup", "release_checkpoint"] | None = Field(
        default=None, alias="evidenceScope"
    )
    status: Literal["verified", "incomplete"]
    created_at: datetime = Field(alias="createdAt")
    database: dict[str, Any]
    media: dict[str, Any]
    verification: dict[str, Any]
    application_release_sha: str = Field(alias="applicationReleaseSha")
    checksums: dict[str, str]


class RecoveryPointListOut(BaseModel):
    items: list[RecoveryPointOut]
    total_count: int = Field(alias="totalCount")


class RecoveryJobOut(BaseModel):
    job_id: str = Field(alias="jobId")
    operation: str | None = None
    state: str
    recovery_point_id: str | None = Field(default=None, alias="recoveryPointId")
    requested_at: datetime | None = Field(default=None, alias="requestedAt")
    started_at: datetime | None = Field(default=None, alias="startedAt")
    updated_at: datetime | None = Field(default=None, alias="updatedAt")
    finished_at: datetime | None = Field(default=None, alias="finishedAt")
    metadata_only: bool = Field(default=False, alias="metadataOnly")
    message: str | None = None
    failure: str | None = None
    production_modified: bool | None = Field(default=None, alias="productionModified")


class RecoveryJobListOut(BaseModel):
    items: list[RecoveryJobOut]
    total_count: int = Field(alias="totalCount")


class RecoveryOperationRequest(ReasonRequest):
    pass


class StageRestoreRequest(ReasonRequest):
    pass
