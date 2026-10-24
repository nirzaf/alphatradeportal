import json
import re
import shutil
import subprocess
import textwrap
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_incident_workflow_fails_closed_before_using_production_runner():
    workflow = (ROOT / ".github/workflows/incident-remediation.yml").read_text(encoding="utf-8")
    assert "github.event.repository.private == true" in workflow
    assert "github.event.issue.user.login == vars.INCIDENT_BRIDGE_BOT_LOGIN" in workflow
    assert "toJSON(github.event.issue.user.id) == vars.INCIDENT_BRIDGE_BOT_ID" in workflow
    assert "contains(github.event.issue.labels.*.name, 'production-incident')" in workflow
    assert "contains(github.event.issue.labels.*.name, 'agent-ready')" in workflow
    assert "runs-on: [self-hosted, linux, alphatrade-prod]" in workflow
    assert "needs: authorize" in workflow
    assert "needs.authorize.outputs.authorized == 'true'" in workflow
    assert "actions/checkout" not in workflow


def test_incident_workflow_never_interpolates_issue_text_into_commands():
    workflow = (ROOT / ".github/workflows/incident-remediation.yml").read_text(encoding="utf-8")
    assert "github.event.issue.body" not in workflow
    assert "github.event.issue.title" not in workflow
    assert "/opt/ckc/scripts/diagnose.py" in workflow
    assert '--incident-id "github-issue:${ISSUE_NUMBER}"' in workflow
    assert "retention-days: 3" in workflow
    assert "permissions:\n  contents: read\n  issues: write" in workflow
    assert "cancel-in-progress: false" in workflow


def test_incident_evidence_comment_script_runs_as_an_es_module(tmp_path: Path):
    workflow = (ROOT / ".github/workflows/incident-remediation.yml").read_text(encoding="utf-8")
    scripts = re.findall(
        r"node --input-type=module <<'NODE'\n(.*?)\n[ ]*NODE\n", workflow, re.DOTALL
    )
    assert scripts, "the evidence comment script is no longer an ES module heredoc"
    node = shutil.which("node")
    assert node, "node is required to execute workflow scripts"
    incident = tmp_path / "incident.json"
    incident.write_text(
        json.dumps({"collection_status": "complete", "deployed_commit": "abc1234", "events": []}),
        encoding="utf-8",
    )
    # Stand in for the GitHub API: print what would be posted instead.
    stub = tmp_path / "fetch-stub.mjs"
    stub.write_text(
        "globalThis.fetch = async (url, init) => {\n"
        "  console.log(JSON.stringify({ url, body: JSON.parse(init.body).body }));\n"
        "  return { ok: true, status: 201 };\n"
        "};\n",
        encoding="utf-8",
    )
    environment = {
        "PATH": str(Path(node).parent),
        "GH_TOKEN": "test-token",
        "GH_REPOSITORY": "owner/repo",
        "ISSUE_NUMBER": "7",
        "INCIDENT_FILE": str(incident),
        "RUN_URL": "https://github.com/owner/repo/actions/runs/1",
    }

    bodies = []
    for script in scripts:
        result = subprocess.run(
            [node, "--input-type=module", "--import", stub.as_uri()],
            input=textwrap.dedent(script),
            env=environment,
            capture_output=True,
            text=True,
            timeout=60,
        )
        assert result.returncode == 0, result.stderr
        posted = json.loads(result.stdout.strip().splitlines()[-1])
        assert posted["url"] == "https://api.github.com/repos/owner/repo/issues/7/comments"
        bodies.append(posted["body"])
    assert any("- Deployed commit: abc1234" in body for body in bodies)


def test_monitoring_provisioner_keeps_bridge_explicit_and_bounded():
    monitoring = (ROOT / "infra/aws/deploy-monitoring.sh").read_text(encoding="utf-8")
    bridge = (ROOT / "infra/aws/deploy-incident-bridge.sh").read_text(encoding="utf-8")
    assert '"${ENABLE_INCIDENT_BRIDGE:-false}" == "true"' in monitoring
    assert "--datapoints-to-alarm 2" in monitoring
    assert "reserved-concurrent-executions 1" in bridge
    assert "ssm:GetParameter" in bridge
    assert "nodejs22.x" in bridge
    assert "--retention-in-days 14" in bridge
    assert "INCIDENT_BRIDGE_SMOKE_TEST" in bridge
    assert "Secrets Manager" not in bridge
    assert "dynamodb" not in bridge.casefold()


def test_bridge_handler_has_no_process_or_shell_execution_boundary():
    handler = (ROOT / "infra/aws/incident-bridge/handler.mjs").read_text(encoding="utf-8")
    assert "node:child_process" not in handler
    assert "exec(" not in handler
    assert "spawn(" not in handler
    assert "ISSUE_LIMIT = 100" in handler
    assert "INCIDENT_COOLDOWN_SECONDS" in handler
    assert "raw provider reason" not in handler
