# Maintainer Log Operations Loop

This runbook defines the daily production-maintenance loop for ALPHA TRADE CENTRE. The loop is fail-safe: it investigates with read-only commands first, changes only the affected service, and stops before deployment or publication when validation fails.

## Daily schedule

The maintenance check is scheduled outside this repository for every day at
08:00 Asia/Colombo time. There is no cron definition or credential material in
the source tree. The automation checks the production stack at `/opt/ckc` and
records the result in the maintenance task.

The loop is:

```text
fetch logs → identify actionable issue → reproduce and diagnose → implement the smallest fix
→ run focused tests and required build checks → commit and push the tested tree
→ deploy that exact commit → observe health and logs again → report the verified result
```

If no actionable issue is found, no files are changed and no commit is created. If a check, build, deployment, or post-deployment observation fails, stop and report the failure instead of pushing an unverified change.

## Access and safety rules

- Use the protected deployment SSH key; never place passwords, API keys, JWTs, SMTP credentials, or database credentials in commands, logs, or commits.
- This loop is non-interactive. Never ask the repository owner for credentials during a scheduled run. Use only credentials already provisioned in the execution environment: the deployment SSH key, the Git credential helper/SSH agent, and any approved local secret store.
- The scheduled loop must not persist a Super Admin JWT. Prefer VPS-local Docker/Loki queries over loopback. Use the authenticated Super Admin API only when a valid short-lived token is already available through an approved secret store or existing session; otherwise report that API access was unavailable and continue only with safe local observability checks.
- If SSH, Git, or an approved secret-store credential is unavailable, stop before any mutation, deployment, commit, or push and report the missing non-interactive credential. Do not fall back to passwords, chat-provided secrets, browser prompts, or guessed credentials.
- Keep Cloudflare, Grafana, Loki, and database services private. Loki and Grafana are loopback-only on the VPS.
- Do not restart, edit, or inspect the unrelated `l4l` Compose project.
- Do not expose raw LogQL through public APIs. Use the authenticated, redacted Super Admin log endpoints for application-level investigations.
- Preserve the database and RustFS volumes. Database changes require a separate approved migration and backup plan.
- Never log OTP values, authorization headers, cookies, password material, provider tokens, or secret settings.
- Capture the deployed Git commit, the observed health state, and the correlation IDs for any incident.
- The automation is unattended: never wait on an interactive browser, OTP,
  password prompt, host-key confirmation, or privilege escalation prompt.

Set non-secret targets at the start of an operator session; keep credentials in
the provisioned SSH agent, Git credential helper, or approved secret store:

```bash
export BASE_DOMAIN="<production-domain>"
export API_URL="https://api.${BASE_DOMAIN}"
export ADMIN_URL="https://admin.${BASE_DOMAIN}"
export DEPLOY_HOST="<production-vps>"
export DEPLOY_KEY="$HOME/.ssh/alphatrade-vps-deploy"
```

## 1. Observe the VPS and service health

Connect to the VPS and confirm the expected ALPHA TRADE CENTRE containers are stable:

```bash
ssh -i "$DEPLOY_KEY" -o BatchMode=yes -o IdentitiesOnly=yes "root@$DEPLOY_HOST"

docker ps --format 'table {{.Names}}\t{{.Status}}' \
  | grep -E 'alphatrade-(app|auth|nginx|db|rustfs|loki|vector|grafana)'

docker logs alphatrade-app --since 24h --tail 200
docker logs alphatrade-auth --since 24h --tail 200
docker logs alphatrade-nginx --since 24h --tail 200
docker logs alphatrade-vector --since 24h --tail 200
```

Check readiness without publishing observability ports:

```bash
curl -fsS http://127.0.0.1:3100/ready
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8081/api/health
curl -skS -H "Host: api.${BASE_DOMAIN}" https://127.0.0.1:8443/api/health/ready
```

## 2. Query structured logs through Loki

First discover the indexed service labels:

```bash
curl -fsS http://127.0.0.1:3100/loki/api/v1/label/service/values
```

Query recent errors with URL-safe parameters. Loki is queried locally over loopback:

```bash
curl -G -fsS http://127.0.0.1:3100/loki/api/v1/query_range \
  --data-urlencode 'query={service=~"alphatrade-(app|auth|nginx)"} |~ "(?i)error|exception|traceback|emerg"' \
  --data-urlencode 'limit=200'
```

Query a service, level, or phrase more narrowly:

```bash
curl -G -fsS http://127.0.0.1:3100/loki/api/v1/query_range \
  --data-urlencode 'query={service="alphatrade-app"} |= "correlation_id"' \
  --data-urlencode 'limit=200'
```

For a remote operator or coding agent, use an SSH tunnel when direct observability access is needed (Loki on 3100; Grafana UI on 3001 — both loopback-only):

```bash
ssh -i "$DEPLOY_KEY" -o BatchMode=yes -o IdentitiesOnly=yes \
  -L 3100:127.0.0.1:3100 -L 3001:127.0.0.1:3001 \
  "root@$DEPLOY_HOST"
```

## 3. Query through the authenticated application API

Use a short-lived Super Admin JWT with a fresh elevation. The API applies bounded time windows, response limits, redaction, and audit logging:

```bash
export SUPER_ADMIN_JWT='use-a-local-shell-secret-store; never commit or print this'

curl -fsS \
  -H "Authorization: Bearer $SUPER_ADMIN_JWT" \
  "${API_URL}/api/super-admin/logs/sources"

curl -fsS \
  -H "Authorization: Bearer $SUPER_ADMIN_JWT" \
  "${API_URL}/api/super-admin/logs?service=alphatrade-app&level=error&limit=200"
```

Use the application API for normal investigations because it returns sanitized entries and preserves the Super Admin audit trail. Export only the bounded slice required for the incident:

```bash
curl -fsS \
  -H "Authorization: Bearer $SUPER_ADMIN_JWT" \
  "${API_URL}/api/super-admin/logs/export?service=alphatrade-app&format=csv" \
  -o system-logs.csv
```

## 4. Trace one request

Capture `x-correlation-id` (or the accepted `x-request-id`) from the original response. Then reconstruct the request across API, auth, and Nginx logs:

```bash
export CORRELATION_ID='redacted-correlation-id'

curl -fsS \
  -H "Authorization: Bearer $SUPER_ADMIN_JWT" \
  "${API_URL}/api/v1/system/logs/$CORRELATION_ID"
```

Do not paste the JWT, cookies, or unredacted sensitive payloads into an issue, commit, or task message.

## 4b. Structured logging contract used by all services

Use this event shape when adding new logs in FastAPI, auth-service, or Nginx-visible
automation:

```json
{
  "timestamp": "2026-08-14T12:34:56.789Z",
  "level": "INFO|WARN|ERROR",
  "service": "alphatrade-app|alphatrade-auth|alphatrade-nginx|alphatrade-vector|alphatrade-loki",
  "environment": "production|staging|development",
  "component": "http|sms|email|outbox|jobs|auth",
  "correlation_id": "request/correlation id used across hops",
  "request_id": "alias for request-level identifier",
  "parent_correlation_id": "optional upstream id",
  "action": "order_submitted|admin_otp.requested|image_job_started",
  "status": 200,
  "status_code": 200,
  "duration_ms": 142,
  "method": "GET|POST",
  "path": "/api/orders",
  "user_id": "portal user id when relevant",
  "job_id": "background job id",
  "job_type": "reservation_expiry|image_enhancement",
  "attempt": 1,
  "error_type": "ValidationError|DatabaseError",
  "error_message": "safe operational message",
  "message": "human readable event summary"
}
```

Allowed `level` semantics:

- `INFO`: business lifecycle and operational success/failure states (e.g., `order_submitted`, `login_success`, `job_started`, `job_completed`).
- `WARN`: expected degraded outcomes (external provider retry, business rule rejection, rate limit).
- `ERROR`: only unexpected or infra-breaking failures.
- Avoid per-function-call spam; prefer lifecycle events with action+status fields.

## 4c. Loki label policy (keep cardinality low)

Use labels only for bounded dimensions:

- `service`
- `environment`
- `level`
- `component`
- `log_type`

Do **not** make high-cardinality fields labels (for example `correlation_id`, `user_id`, `request_id`,
`path`, `job_id`, `action`, `status_code`, `http_status`, or exception text). These remain
first-class JSON fields and are still fully searchable in LogQL.

## 4d. LogQL troubleshooting cookbook

Useful starter queries (replace values and keep bounded windows):

1. Correlation timeline

```bash
curl -G -fsS http://127.0.0.1:3100/loki/api/v1/query_range \
  --data-urlencode 'query={service=~"alphatrade-(app|auth|nginx)"} |= "$CORRELATION_ID" | json | correlation_id="$CORRELATION_ID"' \
  --data-urlencode 'limit=500'
```

2. Auth failures by action and status

```bash
curl -G -fsS http://127.0.0.1:3100/loki/api/v1/query_range \
  --data-urlencode 'query={service="alphatrade-auth"} | json | outcome="failure"' \
  --data-urlencode 'limit=300'
```

3. Background job lifecycle transitions with errors

```bash
curl -G -fsS http://127.0.0.1:3100/loki/api/v1/query_range \
  --data-urlencode 'query={service="alphatrade-app",log_type="background_job"} | json | action=~"job_(started|completed|failed|retrying)"' \
  --data-urlencode 'limit=400'
```

4. Cross-service error burst (last 5 minutes)

```bash
curl -G -fsS http://127.0.0.1:3100/loki/api/v1/query_range \
  --data-urlencode 'query={service=~"alphatrade-(app|auth|nginx)",level="error"}' \
  --data-urlencode 'limit=250'
```

5. Route-level health-check suppression check (verify only actionable entries remain)

```bash
curl -G -fsS http://127.0.0.1:3100/loki/api/v1/query_range \
  --data-urlencode 'query={service="alphatrade-app"} | json | message_path="/api/health/ready" | json' \
  --data-urlencode 'limit=50'
```

All new logs should include the service component fields above so a teammate or AI coding
agent can start from correlation and then pivot by action, user, or business entity.

## 4e. Inspect allowlisted database records

The Super Admin database surface is read-only and audited. It does not accept
SQL. First list the entity allowlist, then request a bounded page using only the
advertised search, filter, and sort fields:

```bash
curl -fsS -H "Authorization: Bearer $SUPER_ADMIN_JWT" \
  "${API_URL}/api/super-admin/database/entities"

curl -fsS -H "Authorization: Bearer $SUPER_ADMIN_JWT" \
  "${API_URL}/api/super-admin/database/entities/products/records?page=1&limit=25&sort=created_at&direction=desc"
```

The backend executes PostgreSQL inspection in a read-only transaction with a
two-second statement timeout, redacts sensitive nested values and settings, and
truncates oversized text. Use normal Admin/Super Admin workflows for mutations.

## 5. Diagnose and fix

1. Classify the finding as infrastructure, deployment/configuration, backend, auth, frontend, database, or external-provider failure.
2. Reproduce it locally or with a safe read-only production request.
3. Inspect the relevant code, tests, Compose interpolation, and generated configuration.
4. Implement the smallest scoped fix. Preserve existing API contracts, data volumes, hostname routing, and the `l4l` stack.
5. Add or update regression coverage for the failure.

## 6. Validate before deployment

Run the narrowest relevant checks first, then the complete applicable build/test
workflow. Use the root scripts exactly as declared in `package.json`. At minimum
for a frontend change:

```bash
npm run test:shared
npm run test:buyers-frontend
npm run test:admin-frontend
npm run test:super-admin-frontend
npm run test:auth
npm run build
```

For backend, database, Compose, or critical journey changes, also run the
applicable isolated checks before deployment:

```bash
npm run test:backend
npm run test:integration
npm run test:e2e
docker compose -f docker-compose.yml -f docker-compose.prod.yml config --quiet
```

Backend tests must run with the repository's supported Python environment. If the environment cannot run them, stop before deployment and report the missing dependency; a compile-only check is not a substitute for pytest.

## 7. Deploy the exact tested commit

Commit only the intended files, push the exact tested commit, and ship that same commit to `/opt/ckc`. Rebuild only the affected service where safe; frontend changes are included in the production Nginx image:

```bash
git status --short
git diff --check
git add <intended-files>
git commit -m '<concise maintenance fix>'
git push origin main
```

The deployment must use the protected source-transfer procedure in `docs/DEPLOYMENT.md`. Never upload secrets or overwrite `nginx/ssl/`, `nginx/acme/`, or `nginx/cache/`.

## 8. Observe again after deployment

Immediately verify the exact commit, container health, Nginx configuration, public host routing, API health, and fresh logs:

```bash
git rev-parse HEAD
docker ps --format 'table {{.Names}}\t{{.Status}}' \
  | grep -E 'alphatrade-(app|auth|nginx|db|rustfs|loki|vector|grafana)'
docker logs alphatrade-app --since 10m --tail 100
docker logs alphatrade-auth --since 10m --tail 100
docker logs alphatrade-nginx --since 10m --tail 100
curl -skS -H "Host: admin.${BASE_DOMAIN}" https://127.0.0.1:8443/
curl -skS -H "Host: api.${BASE_DOMAIN}" https://127.0.0.1:8443/api/health/ready
curl -fsS http://127.0.0.1:3100/ready
```

A clean deployment has no restart loop, no new error burst, healthy readiness checks, valid host routing, and a successful focused smoke test. If any post-deployment check fails, stop, preserve the evidence and correlation IDs, and roll back or prepare a corrective change according to the deployment runbook; do not claim success or push an unverified follow-up.

## References

- `docs/API.md` — log, trace, export, and authentication endpoint contracts.
- `docs/DEPLOYMENT.md` — protected source transfer, Compose deployment, and post-deployment checks.
- `docs/VPS-INFRASTRUCTURE.md` — production topology, loopback-only observability, and service names.
- `README.md` — local observability commands and Super Admin API examples.
- `backend/app/migrations/versions/012_postgres_performance_observability.py` — `pg_stat_statements` migration ownership.
