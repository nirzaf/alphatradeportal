import json
import os
import unittest
from unittest.mock import patch

from handler import CheckResult, build_targets, lambda_handler


class HealthCheckTests(unittest.TestCase):
    def test_build_targets_covers_public_and_api_surfaces(self):
        targets = dict(build_targets("https://example.test/"))
        self.assertEqual(targets["buyer"], "https://example.test/")
        self.assertEqual(targets["admin"], "https://admin.example.test/")
        self.assertEqual(targets["superadmin"], "https://superadmin.example.test/")
        self.assertEqual(targets["readiness"], "https://api.example.test/api/v1/health/ready")
        self.assertEqual(targets["jwks"], "https://api.example.test/api/auth/jwks")

    @patch("handler.run_checks")
    def test_success_is_structured_and_does_not_expose_url(self, run_checks):
        run_checks.return_value = [CheckResult("buyer", True, 24, status_code=200)]
        with patch.dict(os.environ, {"BASE_DOMAIN": "example.test"}, clear=False), patch("builtins.print") as output:
            result = lambda_handler({}, None)
        self.assertEqual(result["outcome"], "success")
        serialized = output.call_args.args[0]
        self.assertEqual(json.loads(serialized)["failed_targets"], [])
        self.assertNotIn("https://", serialized)

    @patch("handler.run_checks")
    def test_failure_raises_after_results_are_logged(self, run_checks):
        run_checks.return_value = [CheckResult("jwks", False, 5000, error="TIMEOUT")]
        with patch.dict(os.environ, {"BASE_DOMAIN": "example.test"}, clear=False), patch("builtins.print") as output:
            with self.assertRaisesRegex(RuntimeError, "jwks"):
                lambda_handler({}, None)
        self.assertIn('"outcome":"failure"', output.call_args.args[0])


if __name__ == "__main__":
    unittest.main()
