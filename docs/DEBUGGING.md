# Debugging and incident diagnosis

> **Status:** Current read-only diagnosis guide
> **Last code audit:** 2026-08-22
> **Documentation map:** [Documentation handbook](./README.md)
> **Reliability contract:** [Reliability](./RELIABILITY.md)

Start from one failed request, order, job, release, or health check. Preserve
the correlation/request ID and gather bounded evidence before changing state.

## Supported diagnostic command

From a developer checkout:

```bash
npm run diagnose -- --correlation-id corr-example-1234
npm run diagnose -- --order-id AT-EXAMPLE
npm run diagnose -- --job-id 42
```

From `/opt/ckc`:

```bash
npm run diagnose -- --production --correlation-id corr-example-1234
```

The command reports:

- `.deployed-commit` and the migration head derived from source;
- canonical readiness data when a supported local endpoint responds;
- Compose service state;
- live Alembic version;
- bounded order plus email/SMS outbox state;
- product-image and media-asset job state for numeric `--job-id`; and
- focused, sanitized tails from app, auth-service, worker, and Nginx logs.

`--job-id` is not a generic queue lookup. It checks only
`product_image_jobs` and `media_asset_jobs`.

## Data-handling limits

The Python diagnostic does not open or print `.env`. Its Docker Compose
subprocess may load environment files for interpolation. Never enable shell
tracing around it.

The sanitizer recognizes bearer credentials, URL credentials, common secret
assignments, email addresses, Sri Lankan mobile numbers, and selected JSON
keys. It does not guarantee removal of every IP address or personal value from
arbitrary free text. Nginx structured logs include `remote_addr`. Review output
before sharing it.

## Request and background flow

```text
browser
  -> Nginx host and path routing
  -> auth-service for /api/auth/* or FastAPI for /api/v1/*
  -> PostgreSQL transaction
       -> business rows, audit, in-app notification, provider outbox
  -> dedicated worker claim
  -> auth-service/provider gateway
  -> provider acceptance or persisted retry state
```

FastAPI request logs and outbox rows can preserve correlation/entity IDs. A
worker cycle may use its own correlation ID, so continue through the entity ID,
outbox ID, or job ID when the original request ID stops appearing.

Vector/Loki ingests `ckc-worker-1` and `alphatrade-health-monitor`. Direct
bounded Compose worker logs remain useful when Loki/Vector is unavailable or
when confirming process startup and restart behavior.

## Health semantics

Canonical backend health routes:

| Route | Meaning |
| --- | --- |
| `/api/v1/health` | FastAPI process and release metadata |
| `/api/v1/health/live` | FastAPI process liveness |
| `/api/v1/health/ready` | Bounded PostgreSQL query and auth-service `/health` request |

Auth-service `/health` proves process availability and release metadata only.
It does not probe auth database access, session creation, or JWKS behavior.

Production origin check:

```bash
: "${BASE_DOMAIN:?set BASE_DOMAIN in the shell}"
curl -fsS \
  -H "Host: api.${BASE_DOMAIN}" \
  -H 'X-Forwarded-Proto: https' \
  http://127.0.0.1:8081/api/v1/health/ready
```

Omitting `X-Forwarded-Proto: https` causes a redirect and is not a readiness
test.

## Diagnosis sequence

1. Capture the failing URL, UTC time, safe error code, HTTP status, request ID,
   and affected entity identifier.
2. Run the focused diagnostic command.
3. Confirm `.deployed-commit`, health response release metadata, expected
   migration, live migration, and Compose state agree.
4. Identify the owning service and transaction boundary.
5. Follow correlation ID, then entity/outbox/job IDs through bounded logs and
   read-only rows.
6. Classify the failure: routing, authentication, authorization, database,
   object storage, provider, worker/lease, frontend, or release.
7. Reproduce locally and add a regression test before remediation where
   practical.

## Focused triage

| Symptom | First evidence | Distinguishing check |
| --- | --- | --- |
| Public 502/redirect loop | Public and origin readiness | Confirm tunnel target is `127.0.0.1:8081`; include forwarded-protocol header locally |
| API ready but login fails | Auth process metadata and request ID | Exercise JWKS/session path; auth `/health` alone is insufficient |
| Database unavailable | Readiness `checks.database` and DB container state | Run bounded `SELECT 1`; inspect connection/pool errors |
| Migration mismatch | Expected and live head | Stop release work; do not infer a downgrade |
| Duplicate/missing order | Order number and idempotency metadata | Check order/idempotency rows and transaction result without exposing session data |
| Buyer remains logged in after restriction | Current `portal_users.status`, request ID, and auth cleanup log | Portal API denial is authoritative; distinguish expected stale browser cookie from failed post-commit session revocation |
| Invoice link unexpectedly unavailable | Order status, `invoice_version`, `invoice_revoked_at`, asset status | Compare token version without logging the token; cancelled/rejected invoices must stay unavailable |
| Revoked invoice object still present | Archived `media_assets` invoice row and invoice-cleanup worker logs | Verify business revocation first, then retryable object cleanup; never reactivate the invoice |
| Inventory drift | Runtime effective `enable_inventory`, order lines, product stock/reserved values | Confirm one lifecycle path and full reservation semantics; do not infer behavior from static env alone |
| Email/SMS delayed | Outbox status, attempt, due time, safe provider code | Distinguish queued, claimed, failed, and provider-accepted states |
| Image/media/invoice cleanup job stuck | Job/asset status, attempt or archive timestamps | Check direct worker logs and stale-lease/archived-object recovery |
| Worker appears up but no progress | Process state and restart count | Inspect direct worker logs and queue/lease timestamps; no Docker healthcheck exists |
| Logs missing from Loki | Vector container allowlist | Worker, RustFS, and Grafana require direct Compose logs |
| Release unhealthy | Deployment stage and `.deployed-commit` | Determine pre- or post-activation failure and automatic rollback result |
| Data missing after source rollback | Migration and storage evidence | Source rollback does not restore PostgreSQL or RustFS |

### Legacy reservation-marker review

Migration 030 intentionally preserved unknown historical reservation state as
NULL. Use this read-only query when the worker logs
`inventory.reservations.legacy_unknown_detected`:

```sql
SELECT
    id,
    order_number,
    status,
    inventory_reservation_active
FROM orders
WHERE inventory_reservation_active IS NULL
  AND status IN ('submitted', 'approved', 'processing')
ORDER BY id;
```

If it returns zero rows, no manual compatibility action is needed. If rows
exist, operations must review each one against the historical inventory
configuration before changing reservation state. Do not infer state from the
current `enable_inventory` value and do not run an automatic data migration.

## Bounded worker logs

From `/opt/ckc`:

```bash
docker inspect -f 'status={{.State.Status}} restarts={{.RestartCount}}' ckc-worker-1
docker compose --env-file .env --env-file .release.env -p ckc \
  -f docker-compose.yml -f docker-compose.prod.yml \
  logs --no-color --since=15m --tail=500 worker
```

Do not call the worker healthy. Verify process stability, loop startup, claim
movement, retry timing, and stale-claim recovery.

## Release mismatch

Production release identity is `/opt/ckc/.deployed-commit`, not a Git checkout:

```bash
cd /opt/ckc
cat .deployed-commit
```

The deployment wrapper builds under `/opt/ckc-deploy-staging/<sha>` before live
activation, then synchronizes source through protected `rsync --delete`.
Post-activation failure triggers automatic previous-source restoration,
rebuild, restart, and public readiness verification.

Automatic rollback never creates or restores a database dump, runs a downgrade,
or restores RustFS. If schema or data is implicated, follow the separately
approved recovery procedure in [DEPLOYMENT.md](./DEPLOYMENT.md).

## Safe escalation record

Include:

- UTC time and environment;
- `.deployed-commit` and migration head;
- safe error code, status, and request/correlation ID;
- affected service and entity ID;
- bounded log window and source;
- whether worker evidence came from direct Compose logs;
- whether automatic rollback ran and its result; and
- the next reversible action.

Exclude secrets, cookies, OTPs, provider request bodies, raw personal data, and
unbounded logs.

## Prohibited shortcuts

- Do not print `.env` or use shell tracing.
- Do not disable TLS, JWT, role, MFA, or ownership checks to diagnose access.
- Do not mutate production rows with ad hoc SQL.
- Do not repeatedly retry ambiguous provider delivery without reviewing
  idempotency and outbox state.
- Do not use `docker compose down --volumes` or global Docker prune.
- Do not inspect or mutate L4L beyond the identity-only `docker ps` comparison.
- Do not manually overlay source or rewrite `.deployed-commit` to bypass CD.
