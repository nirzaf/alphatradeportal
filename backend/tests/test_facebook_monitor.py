"""Synthetic only. Never exercise the network in this suite."""

import asyncio
from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock

import pytest
from app.modules.administration import facebook_monitor as monitor
from app.modules.administration import facebook_token_inspection as inspection
from app.modules.administration.facebook_connection_health import local_connection_health

NOW = datetime(2026, 12, 1, tzinfo=UTC)
TOKEN = "SENTINEL-PAGE"
APP = "SENTINEL-APP"


def health():
    return local_connection_health(
        page_id="123",
        connection_updated_at=NOW,
        checked_at=NOW,
        configuration_present=True,
        stored_authorization=True,
    )


@pytest.mark.parametrize(
    ("data", "me", "code", "status"),
    [
        ({}, {"id": "123"}, 200, "ready"),
        ({"app_id": "other"}, {}, 200, "reconnect_required"),
        ({"profile_id": "456"}, {}, 200, "reconnect_required"),
        ({"type": "USER"}, {}, 200, "reconnect_required"),
        ({"is_valid": False}, {}, 200, "reconnect_required"),
        ({"expires_at": int(NOW.timestamp())}, {}, 200, "reconnect_required"),
        ({"data_access_expires_at": 1000}, {}, 200, "reconnect_required"),
        ({"scopes": []}, {"id": "123"}, 200, "permission_missing"),
        (
            {"granular_scopes": [{"scope": "pages_manage_posts", "target_ids": ["456"]}]},
            {"id": "123"},
            200,
            "permission_missing",
        ),
        (
            {"granular_scopes": [{"scope": "pages_manage_posts", "target_ids": ["123"]}]},
            {"id": "123"},
            200,
            "ready",
        ),
        (
            {"granular_scopes": [{"scope": "pages_manage_posts", "target_ids": None}]},
            {"id": "123"},
            200,
            "unverified",
        ),
        ({"scopes": None}, {"id": "123"}, 200, "unverified"),
        ({"is_valid": "true"}, {"id": "123"}, 200, "unverified"),
        ({}, {"id": "456"}, 200, "reconnect_required"),
        ({}, {"error": {"code": 190}}, 400, "reconnect_required"),
        ({}, {"error": {"code": 200}}, 403, "permission_missing"),
        ({}, {}, 503, "provider_unavailable"),
        ({}, {}, 429, "provider_unavailable"),
        ({}, {}, 200, "provider_unavailable"),
    ],
)
def test_inspect(monkeypatch, data, me, code, status):
    def read(version, path, bearer, params):
        assert version == "v26.0"
        if path == "debug_token":
            assert bearer == "app|" + APP
            assert params == {"input_token": TOKEN}
            return 200, {
                "data": {
                    "app_id": "app",
                    "type": "PAGE",
                    "is_valid": True,
                    "scopes": ["pages_manage_posts"],
                    "expires_at": 0,
                    **data,
                }
            }
        assert path == "me" and bearer == TOKEN and params == {"fields": "id"}
        return code, me

    monkeypatch.setattr(inspection, "_read", read)
    result = inspection.inspect_token(health(), TOKEN, ("app", APP), "v26.0")
    assert result.status == status
    assert TOKEN not in result.model_dump_json() and APP not in result.model_dump_json()


@pytest.mark.parametrize(
    "code,body",
    [
        (302, b"{}"),
        (429, b"{}"),
        (500, b"{}"),
        (200, b"x" * 65537),
        (200, b"not-json"),
        (200, b"[]"),
        (200, b'{"error":{}}'),
        (0, b""),
    ],
)
def test_transport_redacts_and_never_redirects(code, body, monkeypatch, caplog):
    conn = MagicMock()
    response = conn.return_value.getresponse.return_value
    response.status = code
    response.read.return_value = body
    if not code:
        conn.return_value.request.side_effect = TimeoutError(TOKEN + APP)
    monkeypatch.setattr(inspection, "HTTPSConnection", conn)
    result = inspection.inspect_token(health(), TOKEN, ("app", APP), "v26.0")
    assert result.status == "provider_unavailable"
    conn.assert_called_once_with("graph.facebook.com", timeout=7)
    conn.return_value.set_debuglevel.assert_called_once_with(0)
    conn.return_value.request.assert_called_once()
    conn.return_value.close.assert_called_once()
    assert TOKEN not in caplog.text and APP not in caplog.text


def test_expiry_rotation_and_missed_warning():
    record = monitor.Observation(health=health())
    assert not monitor.due_reminders(record, NOW)
    record.health.expires_at = NOW + timedelta(days=35)
    assert not monitor.due_reminders(record, NOW)
    assert len(monitor.due_reminders(record, NOW + timedelta(days=25))) == 1
    assert not monitor.due_reminders(record, NOW + timedelta(days=26))
    record.health.expires_at = NOW + timedelta(days=53)
    assert len(monitor.due_reminders(record, NOW + timedelta(days=26))) == 1
    assert "expired" in monitor.due_reminders(record, NOW + timedelta(days=54))[0]


@pytest.mark.asyncio
async def test_supervised_loop_survives_failure(monkeypatch):
    async def fail():
        raise RuntimeError(TOKEN)

    async def stop(seconds):
        assert seconds == 900
        raise asyncio.CancelledError()

    log = MagicMock()
    monkeypatch.setattr(monitor, "log_event", log)
    monkeypatch.setattr(monitor, "check_due_pages", fail)
    monkeypatch.setattr(monitor.asyncio, "sleep", stop)
    with pytest.raises(asyncio.CancelledError):
        await monitor.facebook_health_loop()
    log.assert_called_once()
    assert TOKEN not in str(log.call_args)
