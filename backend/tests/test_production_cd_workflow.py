import json
import os
import subprocess
from pathlib import Path

import pytest
import yaml

RELEASE_SHA = "a" * 40


def check_manual_gate(runs, *, sha=RELEASE_SHA, ref="refs/heads/main", curl_exit=0):
    workflow = Path(__file__).resolve().parents[2] / ".github/workflows/cd.yml"
    deploy_job = yaml.safe_load(workflow.read_text(encoding="utf-8"))["jobs"]["deploy"]
    manual_gate = next(
        step["run"]
        for step in deploy_job["steps"]
        if step["name"] == "Verify Release Gate qualification for manual deployment"
    )
    return subprocess.run(
        [
            "bash",
            "-euo",
            "pipefail",
            "-c",
            'curl() { echo "Queried Release Gate" >&2; printf "%s" "$GATE_RESPONSE"; '
            'return "$CURL_EXIT"; }\n' + manual_gate,
        ],
        env={
            **os.environ,
            "RELEASE_SHA": sha,
            "GITHUB_SHA": RELEASE_SHA,
            "GITHUB_REF": ref,
            "GITHUB_REPOSITORY": "example/portal",
            "GH_TOKEN": "test-only",
            "GATE_RESPONSE": json.dumps({"workflow_runs": runs}),
            "CURL_EXIT": str(curl_exit),
        },
        capture_output=True,
        text=True,
        check=False,
    )


@pytest.fixture
def successful_run():
    return {
        "id": 42,
        "head_branch": "main",
        "head_sha": RELEASE_SHA,
        "event": "push",
        "status": "completed",
        "conclusion": "success",
    }


@pytest.mark.parametrize("event", ["push", "workflow_dispatch"])
def test_manual_cd_reuses_either_kind_of_successful_gate(successful_run, event):
    result = check_manual_gate([{**successful_run, "event": event}])
    assert result.returncode == 0, result.stderr
    assert f"Verified Release Gate run 42 for {RELEASE_SHA}" in result.stdout


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("head_branch", "feature"),
        ("head_sha", "b" * 40),
        ("event", "pull_request"),
        ("status", "in_progress"),
        ("conclusion", "failure"),
    ],
)
def test_manual_cd_rejects_unqualified_runs(successful_run, field, value):
    result = check_manual_gate([{**successful_run, field: value}])
    assert result.returncode == 1
    assert "No successful Release Gate" in result.stderr


@pytest.mark.parametrize(
    ("sha", "ref"),
    [
        ("", "refs/heads/main"),
        ("bad-sha", "refs/heads/main"),
        ("b" * 40, "refs/heads/main"),
        (RELEASE_SHA, "refs/heads/feature"),
        (RELEASE_SHA, "refs/tags/main"),
    ],
)
def test_manual_cd_rejects_invalid_or_stale_dispatch_input_before_lookup(sha, ref):
    result = check_manual_gate([], sha=sha, ref=ref)
    assert result.returncode == 1
    assert "Queried Release Gate" not in result.stderr


def test_manual_cd_fails_closed_when_github_lookup_fails(successful_run):
    result = check_manual_gate([successful_run], curl_exit=22)
    assert result.returncode == 22
    assert "Verified Release Gate" not in result.stdout
