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
