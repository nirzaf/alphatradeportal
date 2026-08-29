import importlib.util
import json
import os
from pathlib import Path
from unittest.mock import patch

import pytest

ROOT = Path(__file__).resolve().parents[2]


def load_script(name: str):
    path = ROOT / "scripts" / name
    spec = importlib.util.spec_from_file_location(name.removesuffix(".py"), path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_migration_head_is_derived_from_the_revision_graph(tmp_path):
    module = load_script("migration_head.py")
    (tmp_path / "first.py").write_text(
        "revision = 'first'\ndown_revision = None\n", encoding="utf-8"
    )
    (tmp_path / "second.py").write_text(
        "revision = 'second'\ndown_revision = 'first'\n", encoding="utf-8"
    )
    assert module.migration_head(tmp_path) == "second"


def test_diagnostic_output_redacts_personal_and_secret_values():
    module = load_script("diagnose.py")
    cleaned = module.safe_line(
        '{"correlation_id":"corr-a1b2c3d4","recipient":"buyer@example.test",'
        '"message":"phone +94771234567 token=unsafe"}'
    )
    assert "buyer@example.test" not in cleaned
    assert "+94771234567" not in cleaned
    assert "unsafe" not in cleaned
    assert "corr-a1b2c3d4" in cleaned


def test_incident_event_uses_a_strict_allowlist():
    module = load_script("diagnose.py")
    event = module._event_from_log(
        {"service": "alphatrade-app", "level": "error", "client_ip": "192.0.2.1"},
        json.dumps(
            {
                "action": "request.completed",
                "status_code": 503,
                "correlation_id": "corr-a1b2c3d4",
                "message": "buyer@example.test token=unsafe",
                "payload": {"phone": "+94771234567"},
            }
        ),
    )
    assert event == {
        "service": "alphatrade-app",
        "action": "request.completed",
        "level": "error",
        "status_code": 503,
        "correlation_id": "corr-a1b2c3d4",
    }
    serialized = json.dumps(event)
    assert "buyer@example.test" not in serialized
    assert "+94771234567" not in serialized
    assert "unsafe" not in serialized
    assert "192.0.2.1" not in serialized


def test_incident_document_marks_unavailable_sources_as_partial():
    module = load_script("diagnose.py")
    with (
        patch.object(
            module,
            "collect_readiness",
            return_value=({"status": "unavailable", "failed_checks": []}, "unavailable"),
        ),
        patch.object(module, "collect_compose", return_value=([], "unavailable")),
        patch.object(
            module,
            "collect_migration",
            return_value=(
                {"expected": "unknown", "current": "unknown", "status": "unavailable"},
                "unavailable",
            ),
        ),
        patch.object(module, "collect_loki", return_value=([], "unavailable", False)),
        patch.object(module, "collect_release", return_value="unknown"),
    ):
        document = module.build_incident_document("github-issue:123", 900, True)
    assert document["schema_version"] == 1
    assert document["collection_status"] == "partial"
    assert document["incident_id"] == "github-issue:123"
    assert set(document["sources"]) == {"readiness", "compose", "migration", "loki"}


def test_incident_readiness_reports_only_allowlisted_failed_checks():
    module = load_script("diagnose.py")
    summary = module._readiness_summary(
        {
            "detail": {
                "status": "not_ready",
                "checks": {
                    "database": "unavailable",
                    "auth_service": "ok",
                    "customer@example.test": "unavailable",
                },
            },
        },
        "http_503",
    )
    assert summary == {"status": "not_ready", "failed_checks": ["database"]}


def test_incident_document_is_bounded_by_removing_events():
    module = load_script("diagnose.py")
    document = {
        "schema_version": 1,
        "events": [{"action": "x" * 128, "service": "app"} for _ in range(3000)],
        "truncated": False,
    }
    encoded = module.encode_bounded_incident(document)
    assert len(encoded) <= module.INCIDENT_DOCUMENT_LIMIT
    assert document["truncated"] is True
    assert len(document["events"]) < 3000


def test_incident_output_is_private_atomic_and_rejects_symlinks(tmp_path):
    module = load_script("diagnose.py")
    os.chmod(tmp_path, 0o700)
    destination = tmp_path / "incident.json"
    module.write_incident_document(
        str(destination), {"schema_version": 1, "events": [], "truncated": False}
    )
    assert json.loads(destination.read_text(encoding="utf-8"))["schema_version"] == 1
    assert destination.stat().st_mode & 0o077 == 0

    target = tmp_path / "target.json"
    target.write_text("safe", encoding="utf-8")
    link = tmp_path / "incident.json"
    destination.unlink()
    link.symlink_to(target)
    with pytest.raises(ValueError, match="symlink"):
        module.write_incident_document(
            str(link), {"schema_version": 1, "events": [], "truncated": False}
        )


@pytest.mark.parametrize("seconds", [59, 1801])
def test_incident_window_is_bounded(monkeypatch, seconds):
    module = load_script("diagnose.py")
    monkeypatch.setattr(
        "sys.argv",
        [
            "diagnose.py",
            "--production",
            "--incident-json",
            "--incident-id",
            "github-issue:123",
            "--since-seconds",
            str(seconds),
            "--output-file",
            "/tmp/incident.json",
        ],
    )
    with pytest.raises(SystemExit):
        module.parse_args()
