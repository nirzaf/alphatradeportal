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
    assert "--incident-id \"github-issue:${ISSUE_NUMBER}\"" in workflow
    assert "retention-days: 3" in workflow
    assert "permissions:\n  contents: read\n  issues: write" in workflow
    assert "cancel-in-progress: false" in workflow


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
