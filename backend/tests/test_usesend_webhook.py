import hashlib
import hmac
import json
import time

from app.platform.settings.config import settings
from sqlalchemy.dialects import postgresql

from .conftest import FakeResult, FakeSession, queue_session


def signed_headers(payload: dict, *, timestamp: int | None = None, secret: str | None = None):
    raw = json.dumps(payload, separators=(",", ":")).encode()
    timestamp_value = str(timestamp if timestamp is not None else int(time.time() * 1000))
    digest = hmac.new(
        (secret or settings.usesend_webhook_secret).encode(),
        timestamp_value.encode() + b"." + raw,
        hashlib.sha256,
    ).hexdigest()
    return raw, {
        "Content-Type": "application/json",
        "X-UseSend-Signature": f"v1={digest}",
        "X-UseSend-Timestamp": timestamp_value,
        "X-UseSend-Event": payload["type"],
        "X-UseSend-Call": payload["id"],
    }


def mail_event() -> dict:
    return {
        "id": "call_alpha_1",
        "type": "email.delivered",
        "version": "2026-01-18",
        "createdAt": "2026-08-22T08:00:00Z",
        "teamId": 1,
        "data": {
            "id": "email_alpha_1",
            "status": "DELIVERED",
            "from": "mail@alphatradecentre.com",
            "to": ["buyer@example.test"],
            "subject": "Order approved",
            "occurredAt": "2026-08-22T08:00:01Z",
            "metadata": {
                "alphatradeDeliveryKey": "email-outbox:42",
                "alphatradeTemplate": "order-status",
                "alphatradeCorrelationId": "corr-mail-1",
            },
        },
        "attempt": 1,
    }


def test_usesend_webhook_accepts_verified_event_and_is_idempotent(client):
    payload = mail_event()
    raw, headers = signed_headers(payload)
    session = FakeSession([FakeResult(value=101)])
    client.sessions.append(session)
    first = client.post("/api/v1/webhooks/usesend", content=raw, headers=headers)
    assert first.status_code == 200
    assert first.json() == {"accepted": True, "duplicate": False}
    compiled = session.statements[0].compile(dialect=postgresql.dialect())
    assert compiled.params["correlation_id"] == "corr-mail-1"

    queue_session(client, FakeResult(value=None))
    duplicate = client.post("/api/v1/webhooks/usesend", content=raw, headers=headers)
    assert duplicate.status_code == 200
    assert duplicate.json() == {"accepted": True, "duplicate": True}


def test_legacy_usesend_webhook_path_uses_the_canonical_signed_handler(client):
    payload = mail_event()
    payload["id"] = "call_legacy_1"
    payload["data"]["id"] = "email_legacy_1"
    raw, headers = signed_headers(payload)
    session = FakeSession([FakeResult(value=202)])
    client.sessions.append(session)

    response = client.post("/api/webhooks/usesend", content=raw, headers=headers)

    assert response.status_code == 200
    assert response.json() == {"accepted": True, "duplicate": False}


def test_usesend_webhook_rejects_bad_signature_expired_replay_and_mismatched_headers(client):
    payload = mail_event()
    raw, headers = signed_headers(payload, secret="wrong-secret-with-at-least-32-bytes")
    queue_session(client)
    invalid = client.post("/api/v1/webhooks/usesend", content=raw, headers=headers)
    assert invalid.status_code == 401
    assert invalid.json()["detail"] == "WEBHOOK_SIGNATURE_INVALID"

    old_timestamp = int(time.time() * 1000) - 301_000
    raw, headers = signed_headers(payload, timestamp=old_timestamp)
    queue_session(client)
    expired = client.post("/api/v1/webhooks/usesend", content=raw, headers=headers)
    assert expired.status_code == 401
    assert expired.json()["detail"] == "WEBHOOK_TIMESTAMP_EXPIRED"

    raw, headers = signed_headers(payload)
    headers["X-UseSend-Event"] = "email.failed"
    queue_session(client)
    mismatch = client.post("/api/v1/webhooks/usesend", content=raw, headers=headers)
    assert mismatch.status_code == 400
    assert mismatch.json()["detail"] == "WEBHOOK_HEADERS_MISMATCH"


def test_usesend_webhook_test_event_is_acknowledged_without_database_write(client):
    payload = {
        "id": "call_test_1",
        "type": "webhook.test",
        "version": "2026-01-18",
        "createdAt": "2026-08-22T08:00:00Z",
        "teamId": 1,
        "data": {"test": True, "webhookId": "wh_1", "sentAt": "2026-08-22T08:00:00Z"},
        "attempt": 1,
    }
    raw, headers = signed_headers(payload)
    queue_session(client)
    response = client.post("/api/v1/webhooks/usesend", content=raw, headers=headers)
    assert response.status_code == 200
    assert response.json() == {"accepted": True, "duplicate": False}


def test_usesend_webhook_rejects_oversized_body_before_json_or_signature_work(client):
    queue_session(client, FakeResult())
    response = client.post(
        "/api/v1/webhooks/usesend",
        content=b"x" * 256_001,
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 413
    assert response.json()["detail"] == "WEBHOOK_PAYLOAD_TOO_LARGE"


def test_usesend_webhook_rejects_unsupported_event_type(client):
    payload = mail_event()
    payload["type"] = "email.unknown"
    raw, headers = signed_headers(payload)
    queue_session(client)

    response = client.post("/api/v1/webhooks/usesend", content=raw, headers=headers)

    assert response.status_code == 422
    assert response.json()["detail"] == "WEBHOOK_EVENT_UNSUPPORTED"
