# Debugging and incident diagnosis

Use this document to trace one request from the edge to its provider with
read-only checks and to interpret health-route semantics. It does not restate
retry policy or invariants ([Reliability](./RELIABILITY.md)) and does not operate
the log pipeline ([Maintainer log operations](./MAINTAINER_LOG_OPERATIONS.md)).

> **Status:** Current read-only diagnosis guide
> **Last code audit:** 2026-09-09
> **Documentation map:** [Documentation handbook](./README.md)
> **Reliability contract:** [Reliability](./RELIABILITY.md)

Start from one failed request, order, job, release, or health check. Preserve
the correlation/request ID and gather bounded evidence before changing state.

## Cross-portal Super Admin debugging

An elevated Super Admin can reproduce UI and read-path issues in the Buyer
dashboard/catalog and Admin portal using the same authenticated browser
session. Use the links and authentication sequence in
[PORTAL_ACCESS.md](./PORTAL_ACCESS.md), confirm the visible identity and
portal, then capture the failing request's status, safe error code, and
request/correlation ID. Use the Super Admin log, trace, health, and audit
features for server-side evidence. This access does not bypass Buyer-only
ownership or mutation checks and does not authorize copying tokens, OTPs,
cookies, or personal payloads into an artifact.

## Supported diagnostic command

From a developer checkout:

```bash
pnpm run diagnose -- --correlation-id corr-example-1234
pnpm run diagnose -- --order-id AT-EXAMPLE
pnpm run diagnose -- --job-id 42
```

From `/opt/ckc`:

```bash
pnpm run diagnose -- --production --correlation-id corr-example-1234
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

### Machine-readable production incident evidence

The trusted incident workflow uses a separate metadata-only mode:

```bash
private_dir="$(mktemp -d /tmp/alphatrade-incident-manual.XXXXXX)"
chmod 700 "$private_dir"
python3 /opt/ckc/scripts/diagnose.py \
  --production \
  --incident-json \
  --incident-id manual:example-1 \
  --since-seconds 900 \
  --output-file "$private_dir/incident.json"
```

`--since-seconds` accepts 60–1800 seconds. The output parent must be an
owner-only directory, and `incident.json` must not already exist or be a
symlink. The script writes atomically with mode `0600`, caps the document at
256 KiB and structured events at 100, and reports unavailable sources as a
partial collection rather than copying raw logs.

The version-1 schema contains only incident/release identifiers, readiness,
migration status, allowlisted Compose state/restart counts, allowlisted typed
event fields, source availability, and truncation state. It never includes raw
messages, request/provider payloads, database rows, recipient/contact data,
addresses, IPs, user agents, headers, cookies, credentials, OTPs, or `.env`
values. Do not weaken this contract to diagnose a specific incident; use the
existing human-operated bounded tools for authorized deeper investigation.

## Data-handling limits

The Python diagnostic does not open or print `.env`. Its Docker Compose
subprocess may load environment files for interpolation. Never enable shell
tracing around it.

The human-readable sanitizer recognizes bearer credentials, URL credentials, common secret
assignments, email addresses, Sri Lankan mobile numbers, and selected JSON
keys. It does not guarantee removal of every IP address or personal value from
arbitrary free text. Nginx structured logs include the visitor's `remote_addr`
and the connecting `proxy_addr`. Review output before sharing it.

Incident JSON does not rely on free-text redaction as its primary boundary: it
selects a fixed field schema and validates values before serialization.

## Session and query-cache boundary

If a user or role appears to see data from a previous identity, begin with the
shared boundary rather than deleting individual query keys. `AuthProvider`
calls `resetSessionQueryCache`, which cancels active queries before clearing the
QueryClient; the API client's terminal 401 path uses the same reset. The token
manager's generation fence prevents an older in-flight refresh from restoring a
token after the reset.

The relevant evidence is:

```text
packages/shared/src/query/session-cache.ts
packages/shared/src/contexts/AuthContext.tsx
packages/shared/src/api/client.ts
packages/shared/src/auth/token-manager.ts
packages/shared/test/session-boundary.test.tsx
packages/shared/test/token-manager.test.ts
```

Reproduce only with disposable test accounts and the existing E2E harness. A
remote sign-out failure must still leave the browser signed out. An OTP role or
elevation change must clear the old-role cache before the new identity is
hydrated. Do not inspect or export authenticated query contents from
production.

## Agent-gate failures

Run `pnpm run check:agent` first. `pnpm run lint:ts` already enforces the ESLint
section of the canonical warning snapshot while preserving normal diagnostics.
If the warning ratchet fails, compare the
normalized JSON snapshot with `scripts/quality-baseline.json`; fix the warning
or investigate the tool/dependency environment. The checked-in snapshot is a
ceiling: reductions are accepted, while new warning pairs and per-pair
increases remain blocking. Do not increase the baseline, add an ignore, or
convert a blocking test to quarantine. If a blocking E2E test passes only after a retry, treat the run as failed and use
the failure artifacts plus the zero-retry stability command to diagnose the
race.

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

Vector/Loki ingests `ckc-worker-1`, `ckc-worker-media-1`, and
`ckc-worker-maintenance-1` plus `alphatrade-health-monitor`. Direct
bounded Compose worker logs remain useful when Loki/Vector is unavailable or
when confirming process startup and restart behavior.

## Health semantics

Canonical backend health routes:

| Route                  | Meaning                                                           |
| ---------------------- | ----------------------------------------------------------------- |
| `/api/v1/health`       | FastAPI process and release metadata                              |
| `/api/v1/health/live`  | FastAPI process liveness                                          |
| `/api/v1/health/ready` | Bounded PostgreSQL query and auth-service `/health/ready` request |

Auth-service `/health` proves process/release compatibility and `/health/live`
is process-only. `/health/ready` checks database and session-schema access plus
EdDSA sign/verify without creating a user or session.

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

| Symptom                                             | First evidence                                                                           | Distinguishing check                                                                                                     |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Public 502/redirect loop                            | Public and origin readiness                                                              | Confirm tunnel target is `127.0.0.1:8081`; include forwarded-protocol header locally                                     |
| API ready but login fails                           | Auth process metadata and request ID                                                     | Exercise JWKS/session path; auth `/health` alone is insufficient                                                         |
| Database unavailable                                | Readiness `checks.database` and DB container state                                       | Run bounded `SELECT 1`; inspect connection/pool errors                                                                   |
| Migration mismatch                                  | Expected and live head                                                                   | Stop release work; do not infer a downgrade                                                                              |
| Duplicate/missing order                             | Order number and idempotency metadata                                                    | Check order/idempotency rows and transaction result without exposing session data                                        |
| Buyer remains logged in after restriction           | Current `portal_users.status`, request ID, and auth cleanup log                          | Portal API denial is authoritative; distinguish expected stale browser cookie from failed post-commit session revocation |
| Invoice link unexpectedly unavailable               | Order status, `invoice_version`, `invoice_revoked_at`, asset status                      | Compare token version without logging the token; cancelled/rejected invoices must stay unavailable                       |
| Revoked invoice object still present                | Archived `media_assets` invoice row and invoice-cleanup worker logs                      | Verify business revocation first, then retryable object cleanup; never reactivate the invoice                            |
| Feedback screenshot/diagnostics missing             | `feedback_entries.artifact_status`, attachment rows, and feedback worker summary         | Verify the private bucket and attachment reference first; do not infer a missing object from a failed cleanup scan       |
| Feedback artifact cleanup reports a listing failure | Worker summary/error classification and storage service health                           | Treat incomplete pagination as fail-closed; rerun after storage availability is restored and do not delete manually      |
| Inventory drift                                     | Runtime effective `enable_inventory`, order lines, product stock/reserved values         | Confirm one lifecycle path and full reservation semantics; do not infer behavior from static env alone                   |
| Email/SMS delayed                                   | Outbox status, attempt, due time, safe provider code                                     | Distinguish queued, claimed, failed, and provider-accepted states                                                        |
| Image/media/invoice cleanup job stuck               | Job/asset status, attempt or archive timestamps                                          | Check direct worker logs and stale-lease/archived-object recovery                                                        |
| Enhancement shows `IMAGE_EXECUTION_SPEC_INVALID`    | Job execution-spec hash, requested model/provider, claim generation, and dispatch status | Confirm the immutable claim reached the hardened processor; never rebuild the claim with an empty execution spec         |
| Enhancement dispatch is uncertain                   | `dispatch_status`, provider timestamps, and job generation                               | Do not retry; preserve the row and escalate for Super Admin review to avoid a duplicate paid request                     |
| Worker appears up but no progress                   | Process state, restart count, and `worker_heartbeats`                                    | Inspect all three direct worker logs and queue/lease timestamps; no Docker healthcheck exists                            |
| Logs missing from Loki                              | Vector container allowlist                                                               | Worker, RustFS, and Grafana require direct Compose logs                                                                  |
| Release unhealthy                                   | Deployment stage and `.deployed-commit`                                                  | Determine pre- or post-activation failure and automatic rollback result                                                  |
| Data missing after source rollback                  | Migration and storage evidence                                                           | Source rollback does not restore PostgreSQL or RustFS                                                                    |

### Inventory reservation invariant

`orders.inventory_reservation_active` is a required boolean ownership marker.
Use the order row and lifecycle history to diagnose a reservation issue; never
infer ownership from the current `enable_inventory` runtime value. A database
attempt to write `NULL` is an invariant violation and should be treated as a
failed migration or data-integrity incident.

## Bounded worker logs

From `/opt/ckc`:

```bash
COMPOSE=(docker compose --env-file .env --env-file .release.env -p ckc \
  -f docker-compose.yml -f docker-compose.prod.yml)
for service in worker worker-media worker-maintenance; do
  id="$("${COMPOSE[@]}" ps -q "$service")"
  docker inspect -f 'status={{.State.Status}} restarts={{.RestartCount}}' "$id"
done
"${COMPOSE[@]}" logs --no-color --since=15m --tail=500 \
  worker worker-media worker-maintenance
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
