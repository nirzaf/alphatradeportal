# AWS monitoring and incident bridge runbook

Use this document for the optional off-host CloudWatch/SNS checks and the
sanitized GitHub incident bridge, including deployment, smoke tests, and removal.
It does not cover the self-hosted log pipeline
([Maintainer log operations](./MAINTAINER_LOG_OPERATIONS.md)) or request-level
triage ([Debugging](./DEBUGGING.md)).

> **Status:** Current optional production monitoring path
> **Scope:** CloudWatch Logs, SNS, Lambda, EventBridge Scheduler, and the
> optional sanitized GitHub incident bridge in `us-east-1`

AlphaTrade keeps Loki/Grafana as its detailed local observability path. AWS is
an independently provisioned, off-host layer for outside-in availability. It
is intentionally separate from the application release workflow.

## Provisioned resources

`infra/aws/deploy-monitoring.sh` idempotently provisions:

- the standard SNS topic `alphatrade-production-alerts`;
- the 128 MB arm64 Lambda `alphatrade-external-health-check`, with 14-day logs;
- the enabled `alphatrade-health-check` EventBridge Scheduler schedule running
  every five minutes;
- `AlphaTrade-External-Health-Errors`, which requires two consecutive failed
  five-minute checks and publishes both `ALARM` and `OK` transitions; and
- separate least-privilege Lambda and Scheduler execution roles.

The SNS email subscription is independent of topic health and remains
unusable until its owner confirms it. Host-disk and CI-cache alerts do not use
AWS credentials or custom metrics; `alphatrade-storage-health.timer` continues
to send transition/recovery messages through AlphaTrade mail.

With `ENABLE_INCIDENT_BRIDGE=true`, the same provisioner also adds:

- the 128 MB arm64 Node.js 22 Lambda `alphatrade-incident-bridge`;
- a direct subscription from the existing SNS topic;
- reserved concurrency one and 14-day logs;
- `AlphaTrade-Incident-Bridge-Errors` using the managed Lambda `Errors` metric;
  and
- an execution role that can read one SSM parameter and write only its own
  CloudWatch logs.

The bridge handles only `AlphaTrade-External-Health-Errors` `ALARM`/`OK`
transitions. It does not ingest VPS logs, storage alerts, database records,
provider payloads, issue instructions, or source code.

## Base monitoring provision or update

Run from the repository root with a currently authenticated AWS CLI session:

```bash
AWS_REGION=us-east-1 \
BASE_DOMAIN=alphatradecentre.com \
./infra/aws/deploy-monitoring.sh
```

Without the explicit bridge flag, this does not read SSM or modify GitHub. It
never changes the VPS or application release and does not create Roles
Anywhere credentials, custom metrics, DynamoDB tables, API Gateway endpoints,
Secrets Manager secrets, or CloudWatch dashboards.

## External health checks

The Python Lambda checks buyer, Admin, Super Admin, canonical FastAPI readiness,
and auth JWKS with a five-second timeout and two attempts. A failed check raises
so the managed Lambda `Errors` metric drives the alarm.

```bash
aws lambda invoke \
  --function-name alphatrade-external-health-check \
  --invocation-type RequestResponse \
  --payload '{}' \
  --region us-east-1 \
  /tmp/alphatrade-health-result.json
python3 -m json.tool /tmp/alphatrade-health-result.json
```

## GitHub App prerequisite

Create a dedicated GitHub App and install it only on the private
`alphatradeportal` repository. Grant only repository Metadata read and
Issues read/write. Do not grant Contents, Actions, Pull requests,
Administration, Secrets, Deployments, or organization permissions.

Record the App ID, installation ID, bot login ending in `[bot]`, and numeric bot
user ID. Store the PEM private key in the default AWS-managed SSM
`SecureString`; the file-loader form avoids copying it into shell history:

```bash
private_key_file=/absolute/path/to/github-app-private-key.pem
aws_file_prefix='file:'
aws ssm put-parameter \
  --name /alphatrade/production/incident-bridge/github-app-private-key \
  --type SecureString \
  --value "${aws_file_prefix}//${private_key_file}" \
  --overwrite \
  --region us-east-1
```

Never put the private key in GitHub Actions, `.env`, Lambda environment
variables, logs, or the repository. The bridge deployment verifies the
parameter type and access without printing its value.

Configure the workflow's separate trusted-actor gate as repository variables:

```bash
gh variable set INCIDENT_BRIDGE_BOT_LOGIN --body 'your-app-name[bot]'
gh variable set INCIDENT_BRIDGE_BOT_ID --body '<numeric-bot-user-id>'
```

The issue author login and numeric ID must both match. Labels alone cannot
authorize the production runner.

## Enable or update the incident bridge

Refresh AWS authentication first, then supply every non-secret identifier:

```bash
AWS_REGION=us-east-1 \
BASE_DOMAIN=alphatradecentre.com \
ENABLE_INCIDENT_BRIDGE=true \
INCIDENT_BRIDGE_GITHUB_APP_ID='<numeric-app-id>' \
INCIDENT_BRIDGE_GITHUB_INSTALLATION_ID='<numeric-installation-id>' \
INCIDENT_BRIDGE_GITHUB_OWNER='nirzaf' \
INCIDENT_BRIDGE_GITHUB_REPOSITORY='alphatradeportal' \
INCIDENT_BRIDGE_GITHUB_BOT_LOGIN='your-app-name[bot]' \
INCIDENT_BRIDGE_GITHUB_BOT_ID='<numeric-bot-user-id>' \
./infra/aws/deploy-monitoring.sh
```

Provisioning fails before bridge mutations when an identifier or the
`SecureString` is missing. Every enabled run invokes the no-mutation
`{"mode":"validate"}` operation, which obtains a short-lived installation
token and reads repository metadata without creating an issue.

Set `INCIDENT_BRIDGE_SMOKE_TEST=true` for an explicit live smoke test. It
creates and closes one temporary `incident-smoke-test` issue without
`agent-ready`, so production diagnostics do not run.

## Incident and recovery lifecycle

The bridge fingerprints by environment plus allowlisted alarm name, searches
at most 100 open `production-incident` issues, requires one valid hidden marker,
serializes execution, and suppresses duplicate comments for 15 minutes.
Malformed or ambiguous issue state fails closed.

On `ALARM`, it probes only the five fixed public targets and records status
classifications without response bodies. It creates one issue labeled
`production-incident` and `agent-ready`. The trusted workflow then:

1. Verifies the private repository, exact App bot login and numeric ID, labels,
   hidden marker, and numeric issue number on a hosted runner.
2. Runs only `/opt/ckc/scripts/diagnose.py` on the production runner, without a
   checkout and without using issue text in commands.
3. Uploads a maximum 256 KiB `incident.json` for three days and comments a
   bounded summary.

No coding agent, source change, branch, pull request, or deployment starts.

On `OK`, CloudWatch has already observed two non-breaching periods. The bridge
requires one additional successful probe of all five targets before adding
`incident-recovered` and closing the issue. Failed recovery verification leaves
the issue open.

The bridge error alarm publishes to the existing SNS topic and is ignored by
the bridge itself to prevent recursion. Its email fallback is not considered
operational until an SNS email subscription is confirmed.

## Verification

```bash
aws lambda get-function \
  --function-name alphatrade-incident-bridge \
  --region us-east-1 \
  --query 'Configuration.{state:State,lastUpdate:LastUpdateStatus}'
aws lambda get-function-concurrency \
  --function-name alphatrade-incident-bridge \
  --region us-east-1
aws cloudwatch describe-alarms \
  --alarm-names AlphaTrade-External-Health-Errors AlphaTrade-Incident-Bridge-Errors \
  --region us-east-1 \
  --query 'MetricAlarms[].{name:AlarmName,state:StateValue,actions:AlarmActions}'
```

These commands verify AWS configuration, not GitHub workflow completion or SNS
email confirmation. Use `INCIDENT_BRIDGE_SMOKE_TEST=true` to verify the GitHub
create/comment/close path.

## Optional VPS log shipping

`observability/vector/aws-cloudwatch.toml` remains disabled by default. It can
forward critical structured events, but is not part of incident-bridge V1.
Enable it only during a separately authorized production release with a
root-only identity limited to the single `/alphatrade/production` log group.
Never expose its credentials to diagnostics, GitHub issues, or frontends.

## Removal and rotation

Remove the bridge SNS subscription before deleting its Lambda, error alarm,
log group, inline role policy, and role. Deleting the SSM private-key parameter
is a separate deliberate credential-destruction step; GitHub App key rotation
or uninstall is also separate. Then remove the health alarm, Lambda, Scheduler,
roles, and topic by their exact configured names if the complete AWS monitoring
layer is being retired. Keep the unrelated L4L Compose project untouched.
