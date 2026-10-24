# Maintainer health and log operations

Use this document for the daily read-first health and log observation loop,
escalation criteria, and remediation boundaries, including the central log
pipeline's container list. It does not define invariants
([Reliability](./RELIABILITY.md)) or single-request triage
([Debugging](./DEBUGGING.md)).

> **Status:** Current read-first production operations guide
> **Last code audit:** 2026-09-03
> **Documentation map:** [Documentation handbook](./README.md)
> **Incident flow:** [Debugging guide](./DEBUGGING.md)

This runbook covers bounded health, log, release, and read-only database
inspection. It does not authorize deployment, data repair, provider retries,
database restore, or L4L access beyond the identity-only check described below.

## Safety rules

- Start with read-only evidence and a narrow time/entity scope.
- Never display `.env`, private keys, tokens, cookies, OTPs, provider payloads,
  recipient data, or unrestricted database rows.
- Do not enable shell tracing around production commands.
- Do not run global Docker cleanup or `down --volumes`.
- Do not restart multiple services to hide an unknown cause.
- Use canonical `/api/v1/*` application routes.
- Treat redaction as defense in depth. It does not make arbitrary free text or
  every IP address safe to publish.
- L4L is out of scope. Only its container identity and status may be observed.

## Daily read-only loop

1. Capture release, readiness, Compose, migration, and bounded logs.
2. Identify the failing request, entity, service, or queue.
3. Correlate application and provider-boundary evidence without exposing
   payloads.
4. Reproduce locally when practical.
5. Implement and validate the smallest fix.
6. Release through GitHub CI/CD.
7. Verify `.deployed-commit`, health, worker progress, and L4L non-interference.

## Start with the diagnostic command

The daily loop always begins with the read-only diagnostic from `/opt/ckc`:

```bash
pnpm run diagnose -- --production
pnpm run diagnose -- --production --correlation-id corr-example-1234
```

The command contract, its full flag set (`--order-id`, `--job-id`), and
everything it reports are owned by [`DEBUGGING.md`](./DEBUGGING.md)
§Supported diagnostic command. Two operator rules apply here: the Python
diagnostic does not open or print `.env`, although the Docker Compose it invokes
may load environment files for interpolation, so never use `set -x`; and
`--job-id` checks only the product-image and media-asset job tables rather than
acting as a generic worker-queue lookup.

## Automated availability incident handoff

When the optional AWS incident bridge is enabled, only the allowlisted
`AlphaTrade-External-Health-Errors` transition can create an agent-ready issue.
The workflow first validates the dedicated GitHub App bot login and numeric ID,
both fixed labels, a versioned bridge marker, and the numeric issue ID on a
hosted runner. Only then may `[self-hosted, linux, alphatrade-prod]` execute the
already-deployed diagnostic script.

The issue title, body, labels, comments, alarm reason, and SNS payload are never
command input. The production job accepts only the validated numeric issue ID,
uses a private temporary directory, uploads a maximum 256 KiB artifact for
three days, and removes the directory on every outcome. It does not check out
source, obtain an elevated portal token, start a coding agent, modify data, or
deploy.

An `agent-ready` issue is therefore a durable evidence queue, not authorization
to remediate automatically. Review the artifact and reproduce the fault before
changing source. See [AWS monitoring](./AWS_MONITORING.md) for App, SSM,
deduplication, smoke-test, and recovery-closure operations.

## Release and Compose state

Use the deployment marker, not Git metadata:

```bash
cd /opt/ckc
cat .deployed-commit
docker compose --env-file .env --env-file .release.env -p ckc \
  -f docker-compose.yml -f docker-compose.prod.yml \
  --profile observability ps
docker compose --env-file .env --env-file .release.env -p ckc \
  -f docker-compose.yml -f docker-compose.prod.yml \
  exec -T db psql -U alphatrade -d alphatrade -X -Atc \
  'SELECT version_num FROM alembic_version;'
```

Do not run `git rev-parse` as proof of the production release. `/opt/ckc` is
activated from a Git archive and may not contain `.git`.

## Health checks

Set the public domain in the shell without printing `.env`:

```bash
: "${BASE_DOMAIN:?set BASE_DOMAIN in the shell}"
curl -fsS "https://api.${BASE_DOMAIN}/api/v1/health/ready"
curl -fsS \
  -H "Host: api.${BASE_DOMAIN}" \
  -H 'X-Forwarded-Proto: https' \
  http://127.0.0.1:8081/api/v1/health/ready
docker exec alphatrade-nginx nginx -t
```

Direct HTTP to 8081 without `X-Forwarded-Proto: https` is redirected and does
not prove readiness.

Health semantics:

- `/api/v1/health` and `/api/v1/health/live` prove FastAPI process liveness.
- `/api/v1/health/ready` performs a bounded PostgreSQL query and calls
  auth-service `/health/ready`.
- Auth-service `/health/ready` checks its database, required session schema,
  and EdDSA sign/verify capability without creating a user or session.
- Readiness does not prove login, OTP, object storage, providers, worker
  progress, or frontend behavior.

## Worker state

The worker intentionally has no Docker healthcheck:

```bash
docker inspect -f 'status={{.State.Status}} restarts={{.RestartCount}} started={{.State.StartedAt}}' ckc-worker-1
cd /opt/ckc
docker compose --env-file .env --env-file .release.env -p ckc \
  -f docker-compose.yml -f docker-compose.prod.yml \
  logs --no-color --tail=300 worker
```

Verify no restart loop, successful loop startup, stale-claim recovery, and
queue progress. A running process alone does not prove jobs are moving.
For current queue health, inspect the Super Admin cockpit
`queueHealthDetail` for bounded queue status and durable service-group heartbeat
timestamps. An absent or stale heartbeat is `unknown`/degraded evidence, not a
successful worker claim.

## Central logging coverage

Vector currently sends these containers to Loki:

- `alphatrade-app`;
- `alphatrade-auth`;
- `alphatrade-nginx`;
- `alphatrade-db`;
- `alphatrade-loki`;
- `alphatrade-vector`;
- `ckc-worker-1`;
- `ckc-worker-media-1`;
- `ckc-worker-maintenance-1`; and
- `alphatrade-health-monitor`.

All three production worker services are covered, so a cleanup-loop failure is
visible centrally and not only in Compose logs. Vector does not send RustFS or
Grafana logs; use Compose logs for those services.
Worker and health-monitor events are queryable in Loki; direct Compose logs
remain the fallback for Vector/Loki outages and process-startup evidence.

## Direct Loki queries

Loki is loopback-only. Always use `query_range`, bounded windows, and small
limits. Example recent errors:

```bash
NOW_NS="$(date +%s)000000000"
START_NS="$((($(date +%s) - 900) * 1000000000))"
curl -fsSG http://127.0.0.1:3100/loki/api/v1/query_range \
  --data-urlencode 'query={service=~"alphatrade-(app|auth|nginx)"} |~ "(?i)error|exception|traceback|emerg"' \
  --data-urlencode "start=${START_NS}" \
  --data-urlencode "end=${NOW_NS}" \
  --data-urlencode 'limit=200' \
  --data-urlencode 'direction=backward'
```

Trace a known correlation ID across centrally ingested services:

```bash
: "${CORRELATION_ID:?set a reviewed correlation ID}"
curl -fsSG http://127.0.0.1:3100/loki/api/v1/query_range \
  --data-urlencode "query={service=~\"alphatrade-(app|auth|nginx)\"} | json | correlation_id=\"${CORRELATION_ID}\"" \
  --data-urlencode "start=${START_NS}" \
  --data-urlencode "end=${NOW_NS}" \
  --data-urlencode 'limit=200' \
  --data-urlencode 'direction=forward'
```

Nginx structured logs include the visitor's `remote_addr` (restored from
Cloudflare's `CF-Connecting-IP`), the connecting `proxy_addr`, and user-agent
values. Signed invoice links appear as `/invoices/[redacted]` and
`?token=[redacted]`: Nginx, the backend, and Vector each strip the token, so
trace an invoice download by order number or correlation ID instead. Do not
paste raw Loki results into tickets or chat.

## Authenticated Super Admin log API

Use a short-lived, elevated Super Admin token held only in the current shell:

```bash
: "${API_URL:?set the API origin}"
: "${SUPER_ADMIN_JWT:?set a short-lived elevated token}"
curl -fsS \
  -H "Authorization: Bearer ${SUPER_ADMIN_JWT}" \
  "${API_URL}/api/v1/super-admin/logs/sources"
curl -fsS \
  -H "Authorization: Bearer ${SUPER_ADMIN_JWT}" \
  "${API_URL}/api/v1/super-admin/logs?service=alphatrade-app&level=error&limit=200"
```

Trace a correlation ID through the bounded system endpoint:

```bash
: "${CORRELATION_ID:?set a reviewed correlation ID}"
curl -fsS \
  -H "Authorization: Bearer ${SUPER_ADMIN_JWT}" \
  "${API_URL}/api/v1/system/logs/${CORRELATION_ID}?limit=200"
```

Log query and export access is audited. The API limits windows, result counts,
and payload size and redacts recognized sensitive keys. It does not guarantee
that arbitrary message text contains no personal data. The Live Logs JSON
export is intentionally INFO-only and matches Loki's lowercase `info` label;
service, text, and time filters still apply. A response with `{"rows":[]}` is
a no-match result, and the UI shows that state without downloading an empty file.

## Read-only database inspection

The Super Admin database API exposes an explicit entity allowlist and bounded
record pages; it does not accept SQL:

```bash
curl -fsS \
  -H "Authorization: Bearer ${SUPER_ADMIN_JWT}" \
  "${API_URL}/api/v1/super-admin/database/entities"
: "${ENTITY_KEY:?set an allowlisted entity key}"
curl -fsS \
  -H "Authorization: Bearer ${SUPER_ADMIN_JWT}" \
  "${API_URL}/api/v1/super-admin/database/entities/${ENTITY_KEY}/records?page=1&limit=25"
```

The backend uses allowlisted fields, a read-only PostgreSQL transaction, a
two-second statement timeout, pagination, and sensitive-value redaction. Keep
queries narrow and avoid exporting data unless incident scope requires it.

## Focused Docker logs

Use explicit services and bounded tails:

```bash
cd /opt/ckc
docker compose --env-file .env --env-file .release.env -p ckc \
  -f docker-compose.yml -f docker-compose.prod.yml \
  logs --no-color --since=15m --tail=500 app auth-service nginx worker
```

Never use an unbounded `docker logs` dump in a shared issue. Sanitize any output
before it leaves the secured operator environment.

## Storage maintenance and alert status

Use the fixed units and bounded status metadata rather than ad-hoc pruning:

```bash
systemctl list-timers --all 'alphatrade-storage-*'
systemctl --no-pager --full status alphatrade-storage-health.service
journalctl -u alphatrade-storage-maintenance.service --since '2 days ago' --no-pager -n 100
python3 -m json.tool /var/lib/ckc-backup/storage-health.json
```

Manual execution is allowed only through the scoped scripts:

```bash
cd /opt/ckc
pnpm run storage:health
pnpm run storage:cleanup
```

The cleanup must report `active CI workload` rather than prune when a release
gate is using the dedicated CI daemon. Never replace it with `docker system
prune` on the host.

## L4L identity-only verification

The prior blanket prohibition on observation is replaced with a narrower rule:

```bash
docker ps --format '{{.ID}}\t{{.Names}}\t{{.Status}}' | awk '$2 ~ /^l4l-/'
```

This command is allowed only to compare container identities and statuses
before and after AlphaTrade work. Do not inspect L4L logs, files, mounts,
environment, network configuration, Compose state, or container internals.

## Remediation and release

Once the cause is established:

1. Reproduce locally or with a bounded read-only request.
2. Add a regression test where practical.
3. Run checks proportional to the change; use `pnpm run test:ci` for a release
   candidate and `pnpm run test:operational` for database/recovery changes.
4. Push the reviewed commit to `main`.
5. Let successful `Release Gate` trigger `Production CD` through `workflow_run`.
6. Verify `.deployed-commit`, canonical readiness, migration, worker state,
   relevant business flow, and L4L identities.

If work began from an automated availability incident, keep the issue open
through this normal release path. The bridge closes it only after CloudWatch's
configured recovery periods and an independent public probe both succeed.

Do not manually overlay source, manually rewrite `.deployed-commit`, or bypass a
failed CI run.

## Deployment failure observation

The deployment wrapper builds staging before live mutation. If post-activation
health fails, it automatically restores and rebuilds the previous source and
checks public readiness. The job remains failed.

Automatic rollback does not restore or downgrade PostgreSQL and does not
restore RustFS. Preserve the workflow output, source-backup path, release SHA,
migration state, and focused logs. Follow [DEPLOYMENT.md](./DEPLOYMENT.md) for
manual source or database recovery.

## Evidence record

Record only sanitized operational facts:

- observation time and exact `.deployed-commit`;
- canonical readiness response and release metadata;
- Compose state and worker restart count;
- live and expected migration head;
- affected service/entity and correlation ID;
- bounded log source and time window;
- corrective commit and gate results;
- deployment and automatic rollback outcome; and
- unchanged L4L identity snapshot.
