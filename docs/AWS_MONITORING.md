# AWS monitoring runbook

> **Status:** Current optional production monitoring path
> **Scope:** CloudWatch Logs, SNS, Lambda, and EventBridge Scheduler in `us-east-1`

The AlphaTrade production stack keeps Loki/Grafana as its detailed, local
observability path. AWS is an optional off-host layer for critical events and
outside-in availability checks. It is intentionally provisioned separately
from the application release workflow.

## Provisioned resources

The operator script at `infra/aws/deploy-monitoring.sh` is idempotent and
provisions:

- `/alphatrade/production`, with 14-day retention for the optional critical-log
  forwarding path;
- the standard SNS topic `alphatrade-production-alerts`;
- the 128 MB arm64 Lambda `alphatrade-external-health-check`, with a 14-day
  function-log retention policy;
- `alphatrade-health-check`, an enabled EventBridge Scheduler schedule running
  every five minutes; and
- separate least-privilege Lambda and Scheduler execution roles.

The email subscription is separate from the infrastructure health of the
topic. It remains unusable until the endpoint owner confirms the SNS email.

Host disk and dedicated CI-cache alerts do not require AWS credentials or
custom CloudWatch metrics. `alphatrade-storage-health.timer` sends transition
and recovery notifications through AlphaTrade's existing transactional mail
boundary. The outside-in Lambda/SNS alarm remains the independent alert path
when the VPS or application mail path is unavailable.

## Provision or update

Run from the repository root with an authenticated AWS CLI session:

```bash
AWS_REGION=us-east-1 \
BASE_DOMAIN=alphatradecentre.com \
./infra/aws/deploy-monitoring.sh
```

The script does not modify the VPS, GitHub, or the production application
release. It does not create SSM parameters, Roles Anywhere credentials, or
CloudWatch dashboards.

## Lambda checks

The Lambda checks the public buyer, Admin, and Super Admin roots plus FastAPI
readiness and auth JWKS. It uses a five-second timeout and two attempts. A
failed check raises after retry so the managed Lambda `Errors` metric can
drive `AlphaTrade-External-Health-Errors`.

Manual verification:

```bash
aws lambda invoke \
  --function-name alphatrade-external-health-check \
  --invocation-type RequestResponse \
  --payload '{}' \
  --region us-east-1 \
  /tmp/alphatrade-health-result.json
python3 -m json.tool /tmp/alphatrade-health-result.json
```

## Optional VPS log shipping

`observability/vector/aws-cloudwatch.toml` forwards only critical structured
events to CloudWatch: warnings/errors, HTTP 5xx responses, worker supervision
failures, outbox backlog warnings, and storage failures. Loki remains the
detailed local sink.

The sink is disabled by default. Enable it only during an authorized
production release after installing a root-only IAM access key for Vector in
the production `.env`:

```dotenv
AWS_CLOUDWATCH_ENABLED=true
AWS_DEFAULT_REGION=us-east-1
AWS_CLOUDWATCH_LOG_GROUP=/alphatrade/production
AWS_ACCESS_KEY_ID=<root-only-vector-access-key>
AWS_SECRET_ACCESS_KEY=<root-only-vector-secret>
```

Never commit these values, put them in frontend configuration, or print them
in diagnostics. The Vector identity must be restricted to
`CreateLogStream`, `DescribeLogStreams`, and `PutLogEvents` for the single
`/alphatrade/production` log group. Production restart and credential
installation remain separate release actions.

## Removal

Before removal, disable the Scheduler schedule and the Vector sink. Then use
the exact names from the provisioning script to remove the Lambda, alarms,
metric filters, log groups, roles, and topic. Confirm the separate L4L Compose
project remains untouched.
