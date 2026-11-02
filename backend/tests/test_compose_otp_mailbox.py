"""The release-test browser and auth service must use the same OTP inbox."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest


@pytest.fixture
def topology():
    path = Path(__file__).resolve().parents[2] / "scripts/check-compose-topology.py"
    spec = importlib.util.spec_from_file_location("check_compose_topology", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_matching_custom_mailbox_is_accepted(topology):
    config = {
        "services": {
            "test-auth": {"environment": {"SUPER_ADMIN_OTP_EMAIL": "ci@example.test"}},
            "test-e2e": {"environment": {"TEST_SUPER_ADMIN_OTP_EMAIL": "ci@example.test"}},
        }
    }
    topology.assert_test_super_admin_mailbox(config)


@pytest.mark.parametrize("browser_mailbox", [None, "other@example.test"])
def test_missing_or_mismatched_browser_mailbox_is_rejected(topology, browser_mailbox):
    config = {
        "services": {
            "test-auth": {"environment": {"SUPER_ADMIN_OTP_EMAIL": "ci@example.test"}},
            "test-e2e": {"environment": {"TEST_SUPER_ADMIN_OTP_EMAIL": browser_mailbox}},
        }
    }
    with pytest.raises(AssertionError, match="mailboxes differ"):
        topology.assert_test_super_admin_mailbox(config)


def test_production_workers_reject_development_source_mount(topology):
    config = {"services": {name: {} for name in ("worker", "worker-media", "worker-maintenance")}}
    topology.assert_immutable_worker_source(config)
    config["services"]["worker"]["volumes"] = [
        {"type": "bind", "target": "/code/app", "source": "/host/backend/app"}
    ]
    with pytest.raises(AssertionError, match="immutable image"):
        topology.assert_immutable_worker_source(config)


def test_loki_health_tools_must_be_read_only(topology):
    mounts = [
        {"type": "bind", "source": "/usr/bin/busybox", "target": target, "read_only": True}
        for target in ("/bin/sh", "/usr/bin/wget", "/usr/bin/grep")
    ]
    config = {"services": {"loki": {"volumes": mounts}}}
    topology.assert_loki_health_tools(config)
    mounts[0]["read_only"] = False
    with pytest.raises(AssertionError, match="read-only"):
        topology.assert_loki_health_tools(config)
