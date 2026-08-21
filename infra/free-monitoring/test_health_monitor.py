from __future__ import annotations

import json
import unittest
from unittest.mock import patch

from health_monitor import Target, check_target, default_targets, run_once


class _Response:
    status = 200

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self, _size: int):
        return b"ok"


class HealthMonitorTests(unittest.TestCase):
    def test_default_public_targets_cover_all_required_surfaces(self):
        targets = default_targets("alphatradecentre.com", public=True)
        self.assertEqual([target.name for target in targets], ["buyer", "admin", "superadmin", "api-ready", "auth-jwks"])
        self.assertTrue(all(target.url.startswith("https://") for target in targets))

    @patch("health_monitor.urllib.request.urlopen", return_value=_Response())
    def test_successful_probe_has_no_secret_or_payload(self, _urlopen):
        result = check_target(Target("api-ready", "https://example.test/health"), 1)
        self.assertEqual(result["status"], "success")
        self.assertNotIn("url", result)

    @patch("health_monitor.urllib.request.urlopen", side_effect=TimeoutError())
    def test_run_once_retries_and_emits_failure_signal(self, urlopen):
        event = run_once([Target("api-ready", "https://example.test/health")], 1, 2)
        self.assertEqual(urlopen.call_count, 2)
        self.assertEqual(event["outcome"], "failure")
        self.assertEqual(event["failed_targets"], ["api-ready"])
        self.assertEqual(json.loads(json.dumps(event))["level"], "error")


if __name__ == "__main__":
    unittest.main()
