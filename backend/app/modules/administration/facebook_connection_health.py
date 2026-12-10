"""Safe, local Facebook connection diagnostics.

Meta's documented token-debug contract places both the inspected token and an
app/developer token in query parameters. Until a credential-safe supported
transport is verified for the configured Graph version, provider facts remain
unverified here rather than being inferred from encrypted-token presence.
"""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

HealthStatus = Literal[
    "ready",
    "not_configured",
    "reconnect_required",
    "permission_missing",
    "provider_unavailable",
    "unverified",
]
HealthCheckKey = Literal[
    "configuration",
    "stored_authorization",
    "app_identity",
    "page_identity",
    "token_validity",
    "publish_permission",
    "expiry",
]
HealthCheckState = Literal["passed", "failed", "unknown", "not_applicable"]
HealthDiagnosticKey = Literal[
    "configuration_missing",
    "stored_authorization_missing",
    "provider_credential_transport_unsupported",
]


class FacebookHealthCheck(BaseModel):
    key: HealthCheckKey
    state: HealthCheckState
    diagnostic_key: HealthDiagnosticKey | None = Field(
        default=None, serialization_alias="diagnosticKey"
    )


class FacebookConnectionHealth(BaseModel):
    page_id: str = Field(serialization_alias="pageId")
    connection_updated_at: datetime = Field(serialization_alias="connectionUpdatedAt")
    checked_at: datetime = Field(serialization_alias="checkedAt")
    status: HealthStatus
    checks: list[FacebookHealthCheck]
    expires_at: datetime | None = Field(default=None, serialization_alias="expiresAt")
    data_access_expires_at: datetime | None = Field(
        default=None, serialization_alias="dataAccessExpiresAt"
    )


def local_connection_health(
    *,
    page_id: str,
    connection_updated_at: datetime,
    checked_at: datetime,
    configuration_present: bool,
    stored_authorization: bool,
) -> FacebookConnectionHealth:
    """Report local prerequisites without claiming that the token works at Meta."""
    checks = [
        FacebookHealthCheck(
            key="configuration",
            state="passed" if configuration_present else "failed",
            diagnostic_key=None if configuration_present else "configuration_missing",
        ),
        FacebookHealthCheck(
            key="stored_authorization",
            state="passed" if stored_authorization else "failed",
            diagnostic_key=None if stored_authorization else "stored_authorization_missing",
        ),
    ]
    provider_state: HealthCheckState = "unknown" if stored_authorization else "not_applicable"
    for key in ("app_identity", "page_identity", "token_validity", "publish_permission", "expiry"):
        checks.append(
            FacebookHealthCheck(
                key=key,
                state=provider_state,
                diagnostic_key=(
                    "provider_credential_transport_unsupported"
                    if provider_state == "unknown"
                    else None
                ),
            )
        )

    if not configuration_present:
        status: HealthStatus = "not_configured"
    elif not stored_authorization:
        status = "reconnect_required"
    else:
        status = "unverified"

    return FacebookConnectionHealth(
        page_id=page_id,
        connection_updated_at=connection_updated_at,
        checked_at=checked_at,
        status=status,
        checks=checks,
    )
