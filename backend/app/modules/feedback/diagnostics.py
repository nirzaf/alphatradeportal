"""Strict, privacy-bounded validation for client diagnostic reports."""

from __future__ import annotations

import json
import re
from datetime import datetime
from typing import Literal
from urllib.parse import unquote, urlsplit

from pydantic import BaseModel, ConfigDict, Field

_SECRET_RE = re.compile(
    r"bearer\s+[A-Za-z0-9._~+/=-]+|(password|token|secret|otp|authorization|cookie)=([^&\s]+)|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|(?<!\d)(?:\+?94|0)7\d{8}(?!\d)",
    re.IGNORECASE,
)
_JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b")


def redact_diagnostic_text(value: str | None, limit: int) -> str | None:
    if value is None:
        return None
    text = value[:limit]
    text = _JWT_RE.sub("[REDACTED]", text)
    text = _SECRET_RE.sub(lambda match: "[REDACTED]", text)
    return text


class DiagnosticRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    method: str = Field(max_length=10)
    path: str = Field(max_length=1024)
    status: int | None = Field(default=None, ge=100, le=599)
    code: str | None = Field(default=None, max_length=80)
    requestId: str | None = Field(default=None, max_length=128)


class DiagnosticEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    timestamp: datetime
    kind: Literal[
        "react_error", "window_error", "unhandled_rejection", "api_failure", "capture_failure"
    ]
    level: Literal["error", "warn", "info"] = "error"
    name: str | None = Field(default=None, max_length=160)
    message: str = Field(max_length=1000)
    stack: str | None = Field(default=None, max_length=8000)
    componentStack: str | None = Field(default=None, max_length=8000)
    referenceId: str | None = Field(default=None, max_length=128)
    request: DiagnosticRequest | None = None


class DiagnosticClient(BaseModel):
    model_config = ConfigDict(extra="forbid")
    releaseSha: str | None = Field(default=None, max_length=128)
    appVersion: str | None = Field(default=None, max_length=80)
    language: str | None = Field(default=None, max_length=12)


class DiagnosticCapture(BaseModel):
    model_config = ConfigDict(extra="forbid")
    screenshotStatus: Literal["captured", "not_available"]
    diagnosticsStatus: Literal["captured"]


class DiagnosticDocument(BaseModel):
    model_config = ConfigDict(extra="forbid")
    schemaVersion: int = Field(ge=1, le=10)
    generatedAt: datetime
    pagePath: str | None = Field(default=None, max_length=1024)
    client: DiagnosticClient
    capture: DiagnosticCapture
    events: list[DiagnosticEvent] = Field(max_length=50)


def _safe_path(value: str | None) -> str | None:
    if not value:
        return None
    try:
        decoded = unquote(value, errors="strict")
    except ValueError:
        return None
    if any(ord(char) < 32 or ord(char) == 127 for char in decoded) or "\\" in decoded:
        return None
    parsed = urlsplit(decoded)
    if parsed.scheme or parsed.netloc or not decoded.startswith("/") or decoded.startswith("//"):
        return None
    return parsed.path[:1024] or "/"


def canonicalize_diagnostics(
    raw: bytes,
    *,
    source_portal: str,
    request_id: str | None,
    submitter_user_id: int,
    server_release_sha: str,
    feedback_created_at: datetime,
    max_bytes: int,
) -> tuple[bytes, DiagnosticDocument, int, int]:
    if max_bytes <= 0:
        raise ValueError("DIAGNOSTICS_TOO_LARGE")
    try:
        document = DiagnosticDocument.model_validate_json(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise ValueError("DIAGNOSTICS_INVALID") from exc
    events: list[dict] = []
    for event in document.events:
        item = event.model_dump(by_alias=True, exclude_none=True)
        item["timestamp"] = event.timestamp.isoformat()
        item["message"] = redact_diagnostic_text(item.get("message"), 1000) or ""
        item["stack"] = redact_diagnostic_text(item.get("stack"), 8000)
        item["componentStack"] = redact_diagnostic_text(item.get("componentStack"), 8000)
        if item.get("request"):
            item["request"]["path"] = _safe_path(item["request"].get("path")) or "/"
            item["request"]["requestId"] = redact_diagnostic_text(
                item["request"].get("requestId"), 128
            )
        events.append(item)
    payload = {
        "schemaVersion": document.schemaVersion,
        "generatedAt": document.generatedAt.isoformat(),
        "pagePath": _safe_path(document.pagePath),
        "client": document.client.model_dump(by_alias=True, exclude_none=True),
        "capture": document.capture.model_dump(by_alias=True),
        "events": events,
        "server": {
            "sourcePortal": source_portal,
            "requestId": request_id,
            "submitterUserId": submitter_user_id,
            "releaseSha": server_release_sha,
            "feedbackCreatedAt": feedback_created_at.isoformat(),
        },
    }
    serialized = json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True).encode("utf-8")
    if len(serialized) > max_bytes:
        raise ValueError("DIAGNOSTICS_TOO_LARGE")
    error_count = sum(1 for event in document.events if event.level == "error")
    return serialized, document, len(document.events), error_count


__all__ = ["DiagnosticDocument", "canonicalize_diagnostics", "redact_diagnostic_text"]
