# Reliability contract and failure model

Use this document for implemented invariants, the failure matrix, retry, timeout
and shutdown policy, and residual risk. It does not give step-by-step release or
rollback commands ([Deployment](./DEPLOYMENT.md)) and is not the interactive
triage guide ([Debugging](./DEBUGGING.md)).

> **Status:** Current implemented guarantees and known gaps
> **Last code audit:** 2026-09-03
> **Backend migration head:** `080_buyer_optional_names`
> **Documentation map:** [Documentation handbook](./README.md)
> **Diagnosis:** [Debugging guide](./DEBUGGING.md)

This document separates implemented guarantees from operational assumptions and
known gaps. Code, migrations, tests, Compose, and release scripts remain
authoritative.

## System boundaries

- Nginx owns public routing and preserves request/correlation headers.
- Auth-service owns identity, sessions, OTP, JWT/JWKS issuance, and provider
  mail/SMS delivery boundaries.
- FastAPI owns business authorization, transactions, read models, and durable
  outbox creation.
- PostgreSQL is the shared durable store and queue-coordination mechanism.
- The dedicated worker owns provider outboxes, campaign fan-out, Buyer
  back-in-stock and staff low-stock alerts, reservation expiry, invoice object
  cleanup, staged-upload cleanup, product/media enhancement, and
  mail-transaction retention loops.
- RustFS owns product and media object bytes.
- Production CD owns exact-source activation and source-level rollback.

## Authentication and server-state session boundary

Each SPA mounts one shared TanStack QueryClient above `AuthProvider`. The
central session boundary in `packages/shared/src/query/session-cache.ts` first
cancels in-flight queries and then clears the complete in-memory cache. It is
used for explicit logout, failed remote logout, unrecoverable session
establishment, unauthorized expiry, and before an OTP role/elevation refresh.
The token manager also fences an in-flight refresh generation so a stale token
cannot be restored after logout or identity change.

After a portal identity has been established, each renewed normal-session token
must retain the same JWT subject and auth-session ID. A changed subject or
session is rejected before the waiting business request is sent. The auth
boundary then hides the old account, cancels and clears owner-scoped queries and
notification intent, and re-reads `/users/me`; only that identity read may use
the transition token. If the identity read fails, the portal stays at a
retry/sign-out boundary. The exact verified-phone-only `PORTAL_PROFILE_REQUIRED`
Buyer onboarding response remains a separate safe profile-required state.

This is deliberately a complete in-memory clear rather than a manually
maintained list of private query keys. Public data refetches normally after the
boundary, while authenticated data cannot remain available to a later user or
role. The behavior is covered by shared session-boundary and token-manager
tests; `AuthProvider` consumers must use the repository QueryProvider test
wrapper.

Cross-portal links do not change this boundary. Production SPAs reuse the
authenticated browser session across the base-domain subdomains and obtain
short-lived in-memory API tokens independently. An elevated Super Admin can
use the Buyer dashboard support route and the Admin portal, but backend
ownership and Buyer-only mutation checks remain active on every request. The
full browser procedure is documented in [Portal access](./PORTAL_ACCESS.md).

## Group 1 authorization consistency

Local staff permissions fail closed for invalid assignments, unknown keys and
unavailable policy authority. Exact method/path inventory rejects unknown routes;
aggregate queries and effective product-field changes have separate guards.
The advisory transaction lock 6401042901 is exclusive for security/policy writes
and shared for guarded business mutations, before ascending user rows then role
rows. The deferred heartbeat avoids taking an actor row before this lock.
Business policy/audit changes commit together; auth session mutation/audit belong
to the auth-service transaction. Provider I/O occurs outside business locks.

Normal JWTs, including Buyer/profile-less identities, require an owned live
session newer than the profile cutoff when present. Staff suspension/reactivation
advances the cutoff atomically; post-commit cleanup is bounded to it. Cleanup
failure remains visible and never restores access. Session-list and mutation
bridge failures use `AUTH_SESSION_UNAVAILABLE` and
`AUTH_SESSION_OUTCOME_UNCONFIRMED`; summaries expose unavailable rather than
zero when session reads fail. A bulk revoke retry must retain its command
snapshot, never recompute a wider cutoff. The existing Super Admin all-session
revoke accepts optional UUID `operation_id` plus reason/confirmation and returns
the auth-owned action receipt. A server-generated default preserves legacy input;
new clients always supply a stable UUID for replay reconciliation. Changed
status/role and bulk paths, including Buyer-target status, expose `cleanup_status`
(`success`, `cleanup_pending`, `not_required`). Same-state non-Buyer status/role
branches still omit it at this checkpoint. Catalog Staff
lifecycle uses `pending` rather than `cleanup_pending`; clients must respect each
contract. Forced-reset source is now reconciled through the credential-security
bridge. Final `E2E_RETRIES=0 pnpm run test:ci` and `pnpm run check:phase` completed
with EXIT 0 on application `f28870ef9388`. Actual final counts: 1,469 backend
units, 249 backend PG, 55 auth PG, 209 Chromium browser and 15 built-PWA tests;
root changed-line coverage 88% (6,474 lines, 769 missing). The final source
`b22df2c67492` adds only an actual-059 rollback guard after root unit selection,
covered separately by 67 passing policy/migration tests. Prior fixture/timezone/
TypeScript/browser expectation failures were corrected and superseded. Both auth
coverage helper modes passed without lowering thresholds. These are verified
local guarantees; production cutover/RP/rollback, physical devices and
non-Chromium acceptance remain separate in [Access control](./ACCESS_CONTROL.md).

Credential-security commands commit sponsor/target revalidation, cutoff/version,
captured-session revocation and auth audit in the auth transaction before mail.
FastAPI writes no duplicate security audit. A valid public receipt with
`security_committed:true, notification_sent:false` is a known partial outcome;
committed security effects stay enforced despite delivery failure. An unconfirmed
receipt returns `503 AUTH_SECURITY_OUTCOME_UNCONFIRMED` and requires state
reconciliation. The recorded-actions metric separately uses actual emitted
`BUSINESS_ACTIONS` names, including media-asset, product archive/restore and Admin
business-content events, rather than invented action labels or auth receipts.

Legacy Super Admin supplied versions are checked under locks; one stale bulk
entry conflicts before any partial state/audit/cleanup effects. Omitted versions
retain legacy compatibility; only the explicitly tightened Catalog Staff status
PATCH requires missing-version 428. Custom role/access no-ops return 422 before
version increment/audit, while old unchanged Super Admin status remains a no-op.
Known auth denials retain safe code/status; unknown staff creation uses
`STAFF_CREATION_OUTCOME_UNCONFIRMED`, with null invitation outcome distinct from
known failed mail. The final unit, real-PG and browser results cover these refinements.

The read-only activation preflight requires both `--writers-confirmed` and
`--rollback-enforcement-confirmed`, false by default. A missing assertion blocks
activation diagnostics; supplying it does not perform writer discovery or prove
recovery. [Deployment](./DEPLOYMENT.md#group-1-authorization-cutover-gate) owns
operator prerequisites.

Migration 059 is high risk and recovery-controlled; old role-only source rollback
can restore forbidden privileges. [Access control](./ACCESS_CONTROL.md) owns
the precise defaults, schemas, concurrency decisions, supplied focused test
evidence and still-open acceptance gates. These changes are Verified locally; no production deployment or deployed
enforcement-compatible rollback artifact is implied.

## Agent and release evidence invariants

The repository's fast `check:agent` gate validates its own tooling and the
quality/affected-test regression suites. `check:phase` adds the checked-in
ESLint/Pyright warning ratchet: errors, new warning category/file pairs, and
warning increases are blocking. Blocking Playwright uses native flaky-test
failure semantics; quarantine is a separate warn-only suite, and critical
stability evidence uses at least ten consecutive zero-retry disposable-stack
iterations. Ordinary CI artifacts are retained only on failure for three days;
incident evidence retains its separate privacy contract. CODEOWNERS and the PR
template document review and release evidence requirements, while actual GitHub
branch protection remains external configuration.

## Implemented reliability guarantees

| Area                                      | Implemented behavior                                                                                                                                                                                                                                                                                                                                                                                | Boundary                                                                                                                                                                                                                                 |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Request identity                          | Nginx, FastAPI, auth-service, and the email outbox preserve the original business `x-correlation-id`; worker cycles remain a separate parent/job ID                                                                                                                                                                                                                                                 | Worker may continue under a new cycle ID; trace the original business correlation through outbox, auth, provider metadata, and webhook ledger                                                                                            |
| Business transactions                     | Request-scoped commit/rollback, row locks, ordered locking, idempotency uniqueness, and atomic business/audit/notification/outbox writes                                                                                                                                                                                                                                                            | Provider I/O is deliberately outside the transaction                                                                                                                                                                                     |
| Critical HTTP mutations                   | Every FastAPI write route uses a function-scoped finalizer over the existing request session, committing before a success response starts; an explicit in-handler commit still orders later external calls, and anything written after it is committed by the finalizer before the response                                                                                                         | Commit failures surface as HTTP errors before the success response starts; this does not make external provider or auth-service calls transactional                                                                                      |
| Realtime notifications                    | Notification inserts and unread-to-read transitions issue transactional PostgreSQL `pg_notify` wake-ups; one dedicated listener per FastAPI process fans out bounded, coalescing user queues to authenticated SSE streams                                                                                                                                                                           | `NOTIFY` and SSE are ephemeral; the existing notification REST API remains authoritative and the client keeps a 60-second safety refresh                                                                                                 |
| Canonical lifecycles                      | Buyer and Order status writers share owning-feature services; same-state calls are no-ops and every real Order transition creates one history/audit/notification/email set                                                                                                                                                                                                                          | Operation-specific audits may accompany, but not duplicate, a transition                                                                                                                                                                 |
| Order commercial/fulfilment serialization | Commercial quantities are mutable only while submitted; approval freezes invoice-bearing quantities/prices/totals. Fulfilment and dispatch both lock Order first, then deterministically ordered OrderItem rows before mutation                                                                                                                                                                     | Fulfilment quantities remain operational shipment data and do not revise invoices                                                                                                                                                        |
| Inventory reservation boundary            | Duplicate product lines are aggregated before stock/max checks; reservation and release validate the complete aggregate before mutation; stock writers lock rows and reject `stock < reserved_stock`                                                                                                                                                                                                | Migration 047 fails closed on existing violations and adds the database check; inventory-disabled Buyer orderability is carried by `inventoryEnabled`                                                                                    |
| Reservation expiry authority              | Expiry selects only stale submitted orders with `inventory_reservation_active IS TRUE`, independent of the current runtime flag, and delegates cancellation to the canonical lifecycle                                                                                                                                                                                                              | False markers are inert; the database rejects NULL ownership markers                                                                                                                                                                     |
| Account restriction                       | Current portal status blocks APIs immediately; remote session revocation happens after commit                                                                                                                                                                                                                                                                                                       | Auth-service cleanup failure leaves the account blocked and is logged                                                                                                                                                                    |
| Email OTP                                 | Admin and Super Admin challenges are purpose/session-bound; successful verification consumes one challenge, stamps the active session, and records its success audit in one PostgreSQL statement                                                                                                                                                                                                    | The isolated PostgreSQL concurrency and rollback case passed via `pnpm run test:integration`; production runtime behavior remains release-gated                                                                                          |
| Session or role change                    | Query cache is cancelled and cleared before local auth state is replaced; token refresh generations are fenced against stale resurrection                                                                                                                                                                                                                                                           | A browser reload/refetch is still required to prove fresh public state after an unusual client crash                                                                                                                                     |
| Invoice revocation                        | Current order state, revocation timestamp, and version are checked on every download; archived object deletion retries in a worker                                                                                                                                                                                                                                                                  | Cache cleanup failure cannot restore invoice validity                                                                                                                                                                                    |
| Feedback artifacts                        | Authenticated submissions persist database metadata and private diagnostics/screenshot objects transactionally; diagnostic JSON is attached to the notification email; bucket lifecycle and worker metadata cleanup enforce a maximum 14-day artifact window; orphan cleanup scans paginated storage completely and fails closed on incomplete listing                                              | Object-storage listing or deletion failures require worker retry/observation; feedback content remains private and is not included in application logs                                                                                   |
| Database constraints                      | `025_reliability_invariants` adds state and non-negative/positive value checks; localized catalog, notification, and SMS fields follow in 026-028; migration 047 adds the fail-closed `stock >= reserved_stock` check after application guards; `049_category_name_case_unique` adds unique category names under `lower(name)`; 050 adds category parents; 051 adds optional product-category links | Constraints do not replace service authorization or state-machine rules; migration 047 requires clean existing data and an approved recovery point                                                                                       |
| Durable background work                   | PostgreSQL claims/leases, attempt counts, due times, terminal states, atomic stale-claim retry recovery, and read-only queue-index verification                                                                                                                                                                                                                                                     | Worker has no Docker healthcheck; index verification reports drift but never repairs it                                                                                                                                                  |
| Provider failure                          | Bounded calls, safe error classification, persisted retry state                                                                                                                                                                                                                                                                                                                                     | Ambiguous provider acceptance remains at-least-once unless provider idempotency resolves it                                                                                                                                              |
| Provider mail events                      | Canonical and legacy useSend webhooks stream and cap the raw body at 256 KB, require HMAC-SHA256 over exact bytes, matching call/event headers, a five-minute timestamp window, and idempotency by provider call ID                                                                                                                                                                                 | Message bodies, OTPs, attachments, provider secrets, tracking IPs, and user agents are not retained; the worker removes at most the configured number of 30–730-day retention batches per cycle, committing each SQL batch independently |
| Graceful shutdown                         | FastAPI lifespan shutdown, auth HTTP/pool drain, worker signal handling, and 30-second Compose grace periods                                                                                                                                                                                                                                                                                        | A terminated claim relies on persisted lease recovery                                                                                                                                                                                    |
| Release identity                          | Exact successful Release Gate SHA, `.release.env` metadata, and `.deployed-commit`                                                                                                                                                                                                                                                                                                                  | Release-gate-built images are not promoted; production rebuilds staged source                                                                                                                                                            |
| Release activation                        | Staged validation/build before live mutation and protected `rsync --delete`                                                                                                                                                                                                                                                                                                                         | Production-only exclusions must remain aligned with the wrapper                                                                                                                                                                          |
| Release recovery                          | Automatic previous-source restore/rebuild after post-activation failure                                                                                                                                                                                                                                                                                                                             | No automatic DB downgrade, dump restore, or RustFS restore                                                                                                                                                                               |
| Restore drill                             | Isolated dump/restore verifies data invariants and derives current migration head; exercises the test RustFS bucket when Docker is available, including original/optimized objects and database reference checks                                                                                                                                                                                    | Not production, Neon, or SharePoint credential proof                                                                                                                                                                                     |
| Diagnostics                               | Bounded release, readiness, Compose, migration, entity, and focused-log snapshot                                                                                                                                                                                                                                                                                                                    | Sanitization cannot guarantee arbitrary free text contains no personal data                                                                                                                                                              |

## Database invariants

The migration graph must have one head:

```bash
PYTHONPATH=backend python3 scripts/migration_head.py
```

The current repository head is `080_buyer_optional_names`; this command output does not establish the live database revision.

Product price-unit checks admit legacy `each`, `10pc`, `12pc`, `24pc`, `40pc`,
`60pc` and configurable `pcs`, `card`, `case`, `box`, `bottle`, `pack`,
`bundle`, and `custom`. Product coherence checks bind each unit to a positive
piece count and allow a custom name only for `custom`. Order-line snapshots
allow historical `NULL` composition or a complete coherent unit/count/name.
Migration 053 assigns existing products `each` through the constant database
default without changing numeric price, packaging, or stock fields. Historical
order-line units remain `NULL`; new orders capture the locked product unit.
Downgrade retains the additive columns, constraints, and values so application
rollback cannot erase unit data. Migration 054 widens both checks without
rewriting data; its downgrade refuses to narrow them while any product or order
item uses 40pc or 60pc. The Recovery-Point-controlled procedure remains required. Production row counts, pack semantics, and
backup/restore evidence remain external preflight checks and are not inferred
from local test data. Migration 055 backfills only product piece counts and
leaves historical order composition unknown; its downgrade rejects incompatible
selling-unit data while retaining the added columns and values. Migrations
053–055 are `high_risk`: previous application code cannot interpret non-Each
prices, the expanded unit tokens, or configurable compositions, so automatic
release must block and the Recovery-Point-controlled procedure in
`DEPLOYMENT.md` applies. Migration 057 is `expand`: it drops only declared
`redundant_index_drops` after proving each is non-unique and covered, and its
downgrade recreates them, so automatic release and rollback apply.

Database writes follow this order:

1. Validate request and authorization.
2. Begin the request-scoped transaction.
3. Acquire domain locks in stable order where required.
4. Apply the state machine and business mutation.
5. Add audit, in-app notification, and provider outbox rows.
6. Commit all durable effects together or roll them back together.
7. Let the dedicated worker perform external provider I/O after commit.

Order submission also requires an idempotency key retained for the documented
24-hour application window. Database uniqueness prevents concurrent duplicate
acceptance for the same scoped key.

Production CD starts migration services through Compose dependencies. It does
not create a pre-migration dump or run a downgrade. Production migrations must
retain schema and authorization compatibility with the selected rollback release until source rollback is no longer
needed, or a separately approved database recovery plan must exist.

## Realtime notification delivery

An in-app notification is written to the existing `notifications` table in the
same transaction as its business change. The notification service then executes
`pg_notify` on the request transaction with only the affected internal user ID;
PostgreSQL delivers that signal only after a successful commit, and a rollback
does not create a committed wake-up. The dedicated `asyncpg` listener is
outside the SQLAlchemy request pool and is owned by the FastAPI lifespan.

The listener fans out a bounded, coalescing in-process wake-up to the active
user's SSE stream. The browser event contains only `notification.changed` with
an empty data object. The shared clients coalesce notification-query refreshes,
reconcile once on stream connection/reconnect, and retain a 60-second REST
safety refresh. SSE parsing enforces an event-stream content type, a 64 KiB
buffer/frame bound, and a 90-second idle timeout; reconnect backoff is jittered
and pauses while offline. REST remains authoritative across lost `NOTIFY`
events, PostgreSQL/FastAPI restarts, proxy disconnects, browser sleep, and
multiple tabs. The stream uses a 25-second heartbeat and is bounded below the
verified JWT expiry; no token is placed in a query string.

After REST reconciliation, clients compare bounded notification identity and
target metadata before refreshing only the current role's related data. Read
receipts refresh inbox state only. Admin claim lists use their actual local
reader refresh signal; Catalog Staff never triggers Buyer/order management
reads. A reconnect also refreshes the currently authorized workspace to cover
an unknown event gap.

When an exact notification target request receives a terminal normal-session
401, the shared client may retain one validated semantic destination in guarded
tab-scoped storage for up to ten minutes. After authentication, the same user
and role receive an explicit Continue action; a different identity can only
dismiss it. The record contains no message, URL, token, OTP, or support grant.
Explicit logout clears it, and support-session failures never create it.

If PostgreSQL `LISTEN` is unavailable, the HTTP API remains available while the
listener retries with bounded exponential backoff. Listener connection changes
are logged as low-cardinality structured events; heartbeat and notification
payloads are not logged.

## Outbox and worker semantics

Email and SMS outbox states are `pending`, `processing`, `sent`, or `failed`.
Claims are committed before provider network I/O and finalized in a separate
short session with a claim-token compare-and-set. The worker reads runtime
settings and backlog snapshots in separate sessions, so no SQLAlchemy session
is held across provider I/O. Stale `processing` claims atomically clear
ownership, consume one retry, store the fixed sanitized reason
`Delivery claim expired before completion`, and either requeue with bounded
recovery time or become terminal at the existing attempt limit. Actual send
telemetry uses `retry_count + 1`; batch position is a separate field. Stable
`email-outbox:{id}` and `sms-outbox:{id}` keys persist across retries, and
cancellation releases a claim without counting a provider failure.

`python -m app.platform.database.index_checks` is a read-only release check
for the seven queue indexes defined by migrations 039 and 045. It verifies
schema, table, key columns, predicate, uniqueness, validity, and readiness;
missing or drifted indexes fail the check and are never repaired automatically.

Product-image and media jobs use persisted attempts, immutable execution
specifications, generation checks, claim tokens, heartbeats, and stale-claim
recovery. Provider I/O happens outside claim transactions; a late completion
cannot publish into a newer generation. Original media remains active until an
enhanced candidate is approved.
The standalone worker registers the administration-owned runtime-settings
provider before starting any loop, so worker feature flags and defaults match
the API process.

The existing `stock-alert` loop processes Buyer restock and staff low-stock
deliveries separately with independent exception handling. Staff threshold
crossings and recipient delivery records are database evidence, not provider
outbox messages: the inventory command and crossing episode commit together;
the worker handles at most 50 pending recipient records using `SKIP LOCKED`,
rechecks selection and current `inventory.read` authority, and commits the
in-app notification with its delivery state. A failed batch transaction leaves
its pending records eligible for a later loop; there is no email/SMS attempt or
external-provider retry budget. See [Business Lifecycles](./BUSINESS_LIFECYCLES.md)
for the threshold and re-arm contract.

Archived invoice assets form a durable cleanup queue. The invoice cleanup loop
uses `SKIP LOCKED`; successful object deletion marks the asset deleted, while a
storage failure leaves it archived for a later sweep. Order/invoice revocation
commits before this provider operation.

Feedback artifacts use the same post-commit storage boundary but have no
database cleanup queue. The feedback worker completes the bounded storage scan
before attempting deletes, compares object keys against the attachment
reference set, and never treats a truncated listing without a continuation
token as safe to reconcile.

The worker supervises its loops and handles SIGTERM/SIGINT, but Docker health is
disabled because it is not an HTTP process. Reliability evidence for the worker
requires:

- container process state;
- restart count;
- successful loop startup logs;
- queue counts and due times;
- advancing claim/lease timestamps; and
- successful stale-claim recovery.

A running worker container is not sufficient proof of queue progress. The
worker also persists a bounded heartbeat per service group; cockpit queue
health reports a missing heartbeat as degraded/unknown evidence and a stale
heartbeat as critical alongside queue backlog, failed work, stale claims, and
cleanup status. Deployment and rollback both require fresh post-activation
heartbeats from `notification`, `media`, and `maintenance`.

Image queue processors receive the immutable claim object returned by the claim
transaction. They do not reconstruct execution specifications from scalar IDs.
If dispatch is uncertain, the row remains historical evidence and automatic or
Admin retry is blocked to prevent a duplicate paid provider request. Safe
retries create a new generation linked through `replay_of_job_id`.

Mail-transaction retention is configured only on the worker process through
`MAIL_TRANSACTION_RETENTION_DAYS`,
`MAIL_TRANSACTION_CLEANUP_INTERVAL_SECONDS`,
`MAIL_TRANSACTION_CLEANUP_BATCH_SIZE`, and
`MAIL_TRANSACTION_CLEANUP_MAX_BATCHES_PER_CYCLE`. Each batch uses
`FOR UPDATE SKIP LOCKED`, flushes bounded deletes, and commits in its own
transaction. A later-batch failure therefore cannot roll back earlier commits.

## Facebook publication and connection recovery

The buyer referral funnel measures consenting sessions only. Steps before opt-in
stay in memory in that tab. Closing the page can lose unreported progress.
For aggregate drop-off group `catalog_analytics_events` by `session_id` within
a fixed observation window. For each adjacent pair, count journeys with the
first event and no next event, divided by journeys with the first (unavailable
when zero). Use `facebook_product_visit`, `registration_started`, `otp_completed`,
`registration_completed`, `product_reopened`, `referral_cart_added`,
`referral_checkout_started`, `delivery_completed` and `referral_order_submitted`.
Separate returning buyers who skip registration. Count each stage once per
journey. Missing steps can reflect consent, a page reload or lost telemetry.
These client signals cannot establish total Facebook traffic or order revenue.

Publication requires a successful lookup for the selected saved revision and
Page. An uncertain send retains its operation identity and is checked through
the receipt endpoint. An absent receipt after an uncertain send leaves the
operation unresolved. The operator can check the connected Page and use the
[publication recovery runbook](./DEPLOYMENT.md#facebook-publication-recovery).

The maintenance worker checks Facebook Page health daily, scanning every
15 minutes and rechecking inconclusive provider results after one hour.
It releases database locks before Graph reads and rejects late results after
reconnect or disconnect. In-app notices to active Super Admins cover known
token and data-access deadlines at 30, 14, 7 and 1 day, expiry and lost access.
A missed window catches up to the nearest threshold. Reminder state and
notification commit together. An outage keeps the previous known dates and
last successful verification without presenting the outage as revocation.
After OAuth completion, the controller rereads the Page list before restoring
the saved workspace. When the completion response is lost, a changed
connection version from fresh reads is required to confirm the result.

## Timeouts and retry policy

| Boundary                 | Default behavior                                                                                                                                                                                                                                                                 | Retry owner                                                                                                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database pool/connect    | 10-second bounded acquisition/connect                                                                                                                                                                                                                                            | Caller or later request; no hidden infinite retry                                                                                                                                   |
| Database command         | 30-second command timeout                                                                                                                                                                                                                                                        | Domain operation fails and transaction rolls back                                                                                                                                   |
| Readiness database/auth  | 3 seconds per dependency                                                                                                                                                                                                                                                         | Health caller retries later                                                                                                                                                         |
| Backend to auth mail/SMS | 10-second request boundary                                                                                                                                                                                                                                                       | Durable outbox schedules later attempt                                                                                                                                              |
| UseSend                  | Bounded request; Resend fallback once                                                                                                                                                                                                                                            | Durable email outbox                                                                                                                                                                |
| Text.lk                  | Bounded request and response validation                                                                                                                                                                                                                                          | OTP fails clearly; business SMS outbox retries                                                                                                                                      |
| Object storage           | Bounded connect/read with limited attempts                                                                                                                                                                                                                                       | Owning upload/job state                                                                                                                                                             |
| Notification SSE         | 25-second heartbeat, 540-second proxy read/send window, and a stream lifetime bounded below JWT expiry                                                                                                                                                                           | Browser reconnect with bounded backoff plus the active query's 60-second REST safety refresh                                                                                        |
| Image providers          | Gemini uses bounded requests with persisted attempt/lease and durable Batch API references; default Flash Lite 1K jobs poll without holding a database lease. Microsoft Foundry MAI 2.5 Flash uses bounded immediate image-edit requests because no MAI Batch API is documented. | Product/media worker policy; provider credentials stay server-side; terminal jobs re-enter bounded retry while transient Gemini polling failures preserve the existing provider job |
| Loki query               | Bounded timeout, window, result count, and response size                                                                                                                                                                                                                         | Operator narrows or retries query                                                                                                                                                   |

Do not document a provider idempotency retention duration as a local guarantee.
The application supplies stable delivery keys where implemented, but provider
retention and duplicate behavior require provider-specific evidence.

## Health model

| Check                  | What it proves                                         | What it does not prove                                          |
| ---------------------- | ------------------------------------------------------ | --------------------------------------------------------------- |
| `/api/v1/health`       | FastAPI process and release metadata                   | Dependencies or business paths                                  |
| `/api/v1/health/live`  | FastAPI process is responsive                          | PostgreSQL, auth, providers, worker                             |
| `/api/v1/health/ready` | Bounded PostgreSQL query and auth-service readiness    | Object storage, providers, worker, frontend, real login flow    |
| Auth `/health`         | Compatibility process and release metadata             | Dependencies or authentication behavior                         |
| Auth `/health/live`    | Auth process is responsive                             | Database, session, or JWT/JWKS capability                       |
| Auth `/health/ready`   | Bounded DB/session-schema probes and EdDSA sign/verify | Real user/session mutation, OTP, mail/SMS, or provider behavior |
| App Docker health      | Backend readiness route succeeds                       | Full business flow                                              |
| Auth Docker health     | Auth readiness route succeeds                          | Full login/OTP flow                                             |
| Worker process state   | Supervisor process is running                          | Queue progress or provider acceptance                           |

The production deployment wrapper gates:

- exact-SHA public readiness;
- app and auth Docker health;
- Buyer, Admin, and Super Admin HTTP 200;
- running `worker`, `worker-media`, and `worker-maintenance` containers with
  zero restarts across two samples; and
- fresh post-activation heartbeats from all three worker groups.

It does not gate authenticated Admin/Super Admin business flows, provider
acceptance, RustFS object operations, Loki, Vector, Grafana, or L4L identity.
Operators must verify affected paths separately.

## Backup and recovery control plane

The recovery control plane is host-owned. FastAPI and the browser submit fixed
operations and poll sanitized job metadata; they never execute shell commands,
read backup credentials, or receive archive/object paths. The root controller
uses a Unix socket, peer-credential checks, bounded JSON, atomic metadata files,
and one fixed operation enum. It reuses the existing systemd media timers and
backup scripts rather than introducing a second scheduler.

A Recovery Point is the only restore selection. It must contain successful
database archive and media-copy metadata, database and RustFS manifest
checksums, backup/reference verification timestamps, migration head, release
SHA, object count, and media watermark. Neon is a warm copy, not historical
restore storage. V1 can stage and validate a verified point without changing
production; it does not expose live cutover.

Recovery Point metadata schema version 2 distinguishes `routine_backup` from
`release_checkpoint`. Only the latter is accepted by release-controlled
migration and inventory paths. Its reports must be fresh, ordered, and bind the
same RustFS manifest through media parity and reference verification. Older
records remain readable with an unknown evidence scope, and their historical
status is not rewritten. A `verified` metadata record proves the recorded
checks and identities only; it is not evidence that the archive was restored,
the application/auth sessions were reconciled, or an independent recovery
review passed.

Every accepted production release records one point automatically.
`scripts/create-release-recovery-point.sh` runs after release health passes and
reuses the existing systemd backup timers rather than adding a scheduler, then
records verified metadata through `scripts/record-recovery-point.py`. Only a
schema-version-2 point tagged `release_checkpoint`, whose release SHA equals
the deployed SHA and whose database/media checksums and verifier lineage match,
can be used by release-controlled paths. Routine backup records are tagged
`routine_backup` and cannot stand in for that checkpoint. Existing Recovery
Point metadata records are preserved; same-ID conflicting evidence fails
without overwriting history. Sequencing, the timer set, and failure behaviour
are owned by [Deployment](./DEPLOYMENT.md) and are not restated here.

Any future cutover must first create and verify a fresh pre-cutover recovery
point, fence FastAPI/auth-service/worker/PostgreSQL writers and RustFS mutation
paths, keep Nginx serving recovery maintenance state, and continue independently
of browser or FastAPI availability. Sessions and restored ephemeral auth
artifacts must be invalidated, and invoice links must be invalidated through a
restore security epoch or signing-key rotation.

Recovery quarantine is a host status flag, not a queue state. The controller
reads `recovery-quarantine.json` under `BACKUP_STATUS_DIR`
(`/var/lib/ckc-backup`) and reports `recoveryQuarantine` as a boolean, which the
Super Admin status model exposes as `recovery_quarantine`. No outbound queue
parks messages in a quarantine state today, so after a restore operators must
reconcile notification, email, and SMS delivery before re-enabling senders;
that gap remains a residual risk rather than an implemented control.

Authorization is an operating-system trust boundary, not an identity allowlist.
A request is accepted only when the Unix-socket peer credentials match: the peer
UID equals `RECOVERY_CONTROLLER_CLIENT_UID`, the peer runs as root, or the peer
GID equals `RECOVERY_CONTROLLER_GROUP_GID`. `infra/systemd/alphatrade-recovery-controller.service`
runs the controller as `root` and pins the client UID to `100` and socket group
to `999`. The backend image pins its service UID to `100` and joins group `999`
through Compose. The socket is configured through `RECOVERY_CONTROLLER_SOCKET`
(`/run/alphatrade/recovery-controller.sock`). No operator email variable exists
and there is no dual-approval step: the peer-credential check is the only
authorization boundary, so a compromised process running as the service account
can already reach the controller.

The backup installer installs and starts the controller alongside its timers.
The runtime directory belongs to group `999` with mode `0750` and survives
controller restarts so the existing container bind mount stays valid. Linux
peer credentials are decoded from the kernel's binary `ucred` structure before
checking the configured UID/GID; malformed credentials remain denied.
The candidate source selects at most 50 recently updated recovery job files
before the portal displays its first ten; random job IDs are not used as a time
order. Production adoption remains unverified until deployment.

## Release safety

Alembic revisions 001–045 are frozen by a checked-in SHA-256 baseline. Every
new revision declares a literal classification, previous-release compatibility,
destructive operations, downgrade strategy, Recovery Point requirement, and
release strategy. The standard-library checker validates that metadata, rejects
invalid graphs and obvious destructive/opaque operations marked safe, and runs
inside `check:phase`.

Before build or live mutation, the production wrapper compares the staged tree
with `/opt/ckc`. Existing migration modification/removal and new `high_risk`
revisions fail closed. High-risk metadata can be structurally valid for review,
but it never authorizes automatic CD; only the separately approved
Recovery-Point-controlled procedure in [DEPLOYMENT.md](./DEPLOYMENT.md) can own
such a release. V1 Recovery Point staging remains metadata-only and is not
misrepresented as a restore guarantee.

Production release sequence:

1. Successful push CI selects an exact SHA.
2. CD fetches and verifies `workflow_run.head_sha`.
3. The wrapper verifies the archive hash and extracts to
   `/opt/ckc-deploy-staging/<sha>`.
4. Production environment and staged Compose are validated.
5. Migration safety is compared with the deployed source before build or live
   mutation, and the staged release must contain the live schema revision.
6. Staged source is built before live mutation.
7. Previous source is snapshotted.
8. When the Grafana image changes, the existing and staged Compose files must
   resolve Grafana to the same named volume. CD stops Grafana, creates and
   verifies a pre-upgrade SQLite/data archive, and keeps it outside the source
   rollback tree.
9. Protected `rsync -a --delete` activates the exact staged tree while
   preserving secrets, backups, certificates, caches, and local data paths.
10. `.deployed-commit` is written and the production stack starts with
    observability.
11. Automated gates accept or reject the release.

Failure before activation leaves live source unchanged. Failure after activation
triggers previous-source restoration, rebuild, stack restart, and public
readiness check. When the failed release already migrated forward, the previous
release starts on that kept, previous-release-compatible schema without running
its own upgrade, which could not locate the newer revision. The workflow still
fails so the event remains visible.

Automatic rollback cannot reverse a destructive or incompatible migration and
cannot restore provider side effects, RustFS objects, or Loki/Vector state. It
does restore Grafana's pre-upgrade volume snapshot before restarting the
previous Grafana image.

## Backup and restore guarantees

| Mechanism                   | Guarantee                                                                                                                                                                                                                                                  | Limitation                                                                                                                                                                                                                           |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Source snapshot             | Previous tracked application source is available on the same host                                                                                                                                                                                          | Excludes DB, RustFS, secrets, and certificates                                                                                                                                                                                       |
| Grafana volume archive      | When the image changes, CD stops Grafana, verifies and archives its SQLite/data volume before activation, then restores that snapshot before the previous image on automatic rollback                                                                      | Same-host rollback material only; not off-host disaster recovery or Loki/Vector backup                                                                                                                                               |
| Approved PostgreSQL dump    | Logical database recovery artifact when explicitly created and verified                                                                                                                                                                                    | Not automatic in CD; same-host copy is insufficient                                                                                                                                                                                  |
| `pnpm run test:operational` | Isolated database dump/restore plus a real Grafana 11.2→13.2→11.2 backup/upgrade/restore rehearsal with API checks; also exercises RustFS objects and database-to-object references when Docker is available                                               | Does not validate production, Neon, or SharePoint credentials                                                                                                                                                                        |
| Neon mirror script          | Fail-closed (`pipefail` and `ON_ERROR_STOP=1`) destructive full logical mirror to one target                                                                                                                                                               | Not retained history; historical recovery comes from `scripts/backup-postgres-archive.sh`                                                                                                                                            |
| Encrypted archive           | `scripts/backup-postgres-archive.sh` runs hourly, creates encrypted custom-format archives (`age`) with per-file SHA-256 and daily/weekly/monthly promotion plus off-host `rclone copy`; health and SharePoint/reference checks run on systemd timers      | Requires operator-provisioned `AGE_RECIPIENT`, `RCLONE_CONFIG`, and `RCLONE_DB_DEST`; install timers with `scripts/install-backup-services.sh`                                                                                       |
| RustFS                      | Persistent local volume plus 15-minute append-preserving off-host copy and nightly reconciliation via `scripts/backup-rustfs-to-sharepoint.sh`; each successful run publishes a fresh product-object manifest SHA-256 and count atomically with its status | Routine `sync` is prohibited; a manifest checksum is metadata evidence, while off-host parity/download verification and restore validation remain separate; SharePoint version history and tenant provisioning remain operator-owned |

The Neon script is now fail-closed with Bash `set -Eeuo pipefail` and target
`ON_ERROR_STOP=1`, so every `pg_dump`/`psql` failure fails the job. Historical
point-in-time recovery comes from the encrypted archive script and must be
restored and verified independently.

Database restore requires every writer—including app, worker, and auth-service—to
be stopped. Schema migrations must then run before reopening traffic. The
approved policy also requires clearing promotion consent and attribution from
the restored copy so that withdrawn records cannot reappear. Buyers must opt in
again and historical promotion totals are lost. The synthetic privacy rehearsal
performs a real `pg_dump`/`pg_restore` into an isolated disposable PostgreSQL
database and tests proof invalidation, business-row preservation and session
checks. This is code/test evidence only: it does not qualify a production-derived
archive, independent review, or an operator procedure. Keep writers fenced until
those recovery gates are satisfied. See [DEPLOYMENT.md](./DEPLOYMENT.md) for the
incident procedure.

## Observability guarantees

Structured application events use bounded, low-cardinality labels. Request,
entity, outbox, and job identifiers remain fields rather than Loki labels.

Vector ingests app, auth, Nginx, PostgreSQL, Loki, Vector, the dedicated worker,
and the health monitor. RustFS and Grafana remain excluded. Therefore:

- browser-to-FastAPI/auth correlation is centrally queryable;
- worker continuation can be correlated in Loki and verified with durable row
  state; and
- absence from Loki is not proof that a RustFS or Grafana event did not occur.

Super Admin log APIs enforce authentication, bounded windows and result sizes,
auditing, and recognized sensitive-key redaction. They do not guarantee that
arbitrary message text or every IP address is safe to export.

## Failure matrix

| Failure                         | Detection                                                        | Preserved state                                                                 | Recovery                                                                                          |
| ------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| PostgreSQL unavailable          | Readiness 503 and DB errors                                      | Uncommitted request rolls back                                                  | Restore DB; verify migration and transactions                                                     |
| Auth process unavailable        | Readiness 503                                                    | Existing committed business state                                               | Restore auth process; separately test DB/session/JWKS                                             |
| JWKS unavailable or unknown key | JWT verification fails closed                                    | No authorization bypass                                                         | Restore JWKS path; known cached keys may continue until refresh is needed                         |
| Staff session ended             | Live `auth_sessions` check on every staff request                | No access once a session is signed out or revoked                               | Sign in again; the unexpired JWT returns 401 `STAFF_SESSION_REVOKED`                              |
| Provider timeout/rejection      | Safe error plus persisted outbox attempt                         | Business transaction remains committed                                          | Backoff/retry or audited operator retry according to channel policy                               |
| Ambiguous provider acceptance   | Timeout/transport failure after send may be ambiguous            | Durable delivery key and attempt history                                        | Treat as at-least-once; verify provider evidence before retry                                     |
| Worker interrupted              | Process/restart/lease evidence                                   | Queue rows and leases persist                                                   | Restart worker; reclaim stale claims; verify progress                                             |
| Object-store failure            | Bounded storage error                                            | Database transaction/job state follows owner policy                             | Restore storage; retry only through owning workflow                                               |
| Gemini or MAI failure/mismatch  | Persisted safe job error, attempts, and model-verification state | Original media remains active; mismatched output is not attached                | Backoff for provider failures or reviewed reprocess after checking the per-image provenance audit |
| Loki unavailable                | Log API/Grafana query fails                                      | Application traffic continues; Docker logs remain                               | Use bounded Compose logs; restore Loki/Vector                                                     |
| Build/config failure            | Staged command fails                                             | Live source unchanged                                                           | Correct source/config and release a reviewed SHA                                                  |
| Post-activation health failure  | Automated gate fails                                             | Previous source restored; the Grafana volume is restored when its image changed | Automatic source rollback; incident if rollback fails                                             |
| Incompatible migration          | Old source fails against new schema                              | Depends on migration compatibility and backup                                   | Stop writers; use approved DB recovery plan; never infer downgrade                                |

## Known residual risks

- Local development publishes FastAPI on `8000`; the production Compose merge
  explicitly removes the app host port, leaving Nginx loopback bindings as the
  only ingress.
- Worker has no Docker healthcheck; Vector/Loki does ingest `ckc-worker-1` and
  `alphatrade-health-monitor`, while direct process/restart and queue checks
  remain necessary for worker health.
- Auth readiness verifies schema access and JWT/JWKS capability without
  creating a real user or session; authenticated login and OTP remain separate
  smoke tests.
- Automated CD creates no pre-migration PostgreSQL dump.
- Source rollback does not roll back PostgreSQL schema/data; it restores Grafana
  only from the separate verified same-host volume archive.
- Grafana SQLite snapshots are not copied off-host and are not disaster
  recovery; the archive must remain available through the rollback window.
- Neon mirror remains a destructive warm copy, not retained point-in-time
  history; retained recovery requires the encrypted archive workflow and
  independent restore verification.
- RustFS is pinned to the production-observed `1.0.0-beta.12` image digest;
  SharePoint/rclone tenant provisioning and version-history policy must still
  be completed and verified on the production tenant.
- The optional Certbot profile publishes port 80 and conflicts with L4L Caddy.
- Sanitization cannot guarantee arbitrary free-text logs contain no personal
  information.

These risks must be included in release and incident decisions; documentation
must not present them as completed guarantees.

The optional AWS incident bridge narrows—not expands—the production evidence
boundary. It converts only allowlisted external-health state transitions into
one deduplicated private issue. A separate GitHub trust gate permits the
production runner to emit a fixed-schema, size/time/row-bounded artifact from
the deployed read-only diagnostic script. Raw logs, issue instructions,
database rows, contact data, provider payloads, and secrets are excluded. The
bridge cannot start remediation or bypass Release Gate/Production CD.

## Verification commands

```bash
pnpm run check:agent
pnpm run check:phase
pnpm run test:ci
pnpm run test:operational
pnpm run diagnose -- --production
PYTHONPATH=backend python3 scripts/migration_head.py
```

Run `test:operational` when database or recovery behavior changes. Production
success additionally requires exact `.deployed-commit`, live migration,
canonical readiness, worker progress, affected business smoke tests, and L4L
identity-only comparison.

## Catalog write integrity

Catalog write dependencies commit before sending success responses. Product,
gallery, staged claims and audit mutations share the request transaction.
Completion telemetry is emitted after commit; prepared events do not prove
commit. Category locks are acquired by category ID before product locks by
product ID; locked rows are refreshed before projected-state validation.
Migration 049 adds unique `lower(name)` and fails closed on duplicate/whitespace
names or invalid category references. It performs no data repair and requires
an approved recovery-controlled release.

Staged release/expiry records `cleanup_pending` and queues the existing object
cleanup worker. Pending and expired unreferenced claimed originals are eligible;
live product, legacy primary-image and media references protect bytes. The
worker commits a deletion fence before storage I/O and finalizes only its own
claim. Failed deletion retries; stale claims are recoverable. External URL
policy and rate limits remain decisions in [Catalog robustness](./CATALOG_ROBUSTNESS.md).

## Group 2 transaction and rollback boundary

[Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md) owns Group 2 acceptance.
New guarded business writes preserve shared policy-lock-before-domain-lock order;
delivery/credit corrections and reductions/reversals serialize on the order row.
Business state and success audit commit together. Read/export snapshots identify
generation time; a later read may restate an earlier delivery cohort. Unknown
facts remain visible rather than becoming successful zero totals. Export buffers
are bounded before audit/commit and response transfer.

Migration 060 is high risk, requires recovery evidence and rejects compatibility
with an older registry/writer release. Preserve the last successful production
source rollback target separately from database/media Recovery Point evidence,
then verify that it can honor registry v2 before calling it usable for Group 2.
No production action is established by the local implementation.

The notification worker's existing WhatsApp queue loop runs a local retention sweep, then
processes up to 25 signed events and 25 eligible outbound jobs when configured,
and sleeps five seconds between cycles. Sending and ingress can remain disabled
while retention runs on the completion schema. Processing claims expire after
120 seconds; an event has at most five attempts. An early authenticated status
waits 5, 15, 45, then 120 seconds for an exact number, sender and provider-message
ID match, for at most five minutes from receipt. New sends include only the
random attempt UUID as `biz_opaque_callback_data`. Meta's [status reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status/)
documents this echo on signed callbacks: matching the exact committed attempt,
number and sender can establish a previously missing provider-message ID. A
conflicting ID is not overwritten. Unmatched callbacks never send or infer
delivery by timing. A send attempt commits before the single external
request. An abandoned attempt is `unknown`, not retryable. A confirmed throttle
with a valid Retry-After defers _new_ sends for that number; it does not replay
the failed job. Checks before handoff cannot recall a request already in flight.

If an order row is locked, the WhatsApp worker checks whether the owned
order and history event still exist. A matching unsent job becomes eligible
for review on a later worker pass, no earlier than one second or its original
expiry, whichever comes first. It acquires no send identity during the wait.
The next pass rechecks consent, link, status and template requirements.
This rule applies only before the first send attempt.

Each local cleanup category processes at most 25 deterministically ordered rows
per pass, skipping locked work. Expired/revoked link session secrets and expired,
revoked or consumed action context are cleared. Challenge hashes are removed ten
minutes after expiry. Completed, rejected, expired or unlinked checkout snapshots
are erased, not the intent, operation key, order or attribution. Expired unsent
payloads are cancelled; an active claim is left for its holder or lease expiry.
Raw event work expires at seven days (earlier on completion); event keys and
encrypted display text expire at 30 days. Message and provider receipt IDs remain.
After 30 days of inactivity the worker removes the encrypted sender address when
there is no active link, assigned/human investigation, outstanding or uncertain
delivery, retained text, or checkout snapshot. It keeps the keyed sender digest;
only a newly verified inbound message restores the address. Do not delete order,
stock, audit or receipt evidence to erase transport content. Older source must
remain channel-disabled after rollback. See [WhatsApp commerce](./WHATSAPP_COMMERCE.md).
