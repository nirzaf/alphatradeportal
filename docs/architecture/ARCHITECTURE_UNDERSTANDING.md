# ALPHA TRADE CENTRE architecture understanding

Use this document for the current architecture model: system context, containers,
modules, business flows, data topology, and model confidence. Per-file code
ownership lives in [Project features](../PROJECT_FEATURES.md) §23–§24, and how to
refresh or check this model lives in
[Living architecture checks](./LIVING_ARCHITECTURE_CHECKS.md).

> **Status:** Current source model
>
> **Last code audit:** 2026-09-03 on current `main`
>
> **Backend migration head:** `060_sales_reporting_targets`
>
> **Documentation authority:** [documentation handbook](../README.md) and
> [project README](../../README.md)

This document describes the checked-in modular monolith. Runtime code,
migrations, generated contracts, manifests, and tests remain authoritative.
Production observations and dated test totals are intentionally excluded.
The Graphviz assets in this directory were not regenerated during the
2026-08-20 Markdown correction and must not override this current source model.

## 1. System boundary

ALPHA TRADE CENTRE is a Sri Lankan B2B wholesale ordering platform with three
React 19/Vite single-page applications:

- the Buyer Portal for registration, catalog search, cart, ordering, invoices,
  notifications, and order tracking;
- the Admin Console for buyer approval, order review and fulfilment, catalog,
  media, promotional content, and operational dashboards;
- the Super Admin Portal for elevated user, settings, audit, reporting,
  maintenance, bounded database inspection, and sanitized log operations.

The three SPAs share authentication, generated API types, localization, error
handling, design tokens, and common components through `@alphatrade/shared`.
Nginx serves the built applications and routes API traffic. Better Auth owns
identity and session behavior; FastAPI owns portal and commerce behavior; both
use the same PostgreSQL 18.4 database.

```text
Browser
  -> Cloudflare edge and outbound tunnel
  -> Nginx
       -> static Buyer, Admin, or Super Admin SPA
       -> /api/auth/* -> auth-service
       -> /api/*      -> FastAPI app
       -> CDN hostname -> RustFS object storage

FastAPI app -> PostgreSQL
FastAPI worker -> PostgreSQL durable queues -> auth-service provider boundary
auth-service -> email/SMS provider
```

Production hostnames derive from `BASE_DOMAIN`; executable source must not
hard-code a deployment domain. The co-located `l4l` Compose project is outside
this system boundary and must not be restarted or modified by portal releases.

Primary evidence: [Nginx configuration](../../nginx/nginx.conf),
[API routing](../../nginx/snippets/api.conf), [base Compose](../../docker-compose.yml),
and [production Compose](../../docker-compose.prod.yml).

## 2. Runtime components

| Component                    | Responsibility                                                                                                                                                                                                        | Lifecycle boundary                                                                                                                                                                                                     |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Buyer/Admin/Super Admin SPAs | Browser interaction and authenticated portal workflows                                                                                                                                                                | Built into the Nginx image; each root is wrapped by the shared error boundary                                                                                                                                          |
| Nginx                        | Host routing, static files, API proxy, request IDs, rate limits, CDN proxy                                                                                                                                            | Public ingress; `/api/auth/*` is matched before general `/api/*`                                                                                                                                                       |
| `auth-service`               | Better Auth identities, sessions, OTP, EdDSA JWT/JWKS, mail/SMS provider boundary, delivery ledger                                                                                                                    | Handles SIGTERM/SIGINT, stops accepting HTTP, drains the database pool, and has a bounded forced-exit timer                                                                                                            |
| FastAPI `app`                | Portal APIs, authorization, business transactions, notification SSE stream, health/readiness                                                                                                                          | Thin composition root; the lifespan starts and stops the notification LISTEN/SSE listener; runs no queue workers                                                                                                       |
| FastAPI `worker`             | Email/SMS outbox, durable campaign fan-out, stock-alert delivery, product-image and image-variant jobs, media jobs, staged-upload cleanup, reservation expiry, invoice cache rendering/cleanup, and bounded retention | One supervised task group per service; production partitions loops across three services by `WORKER_GROUP` (see [deployment](../DEPLOYMENT.md)); signal-driven cancellation; persisted jobs recover interrupted claims |
| PostgreSQL 18.4              | Shared identity, portal, commerce, audit, queue, and reporting data                                                                                                                                                   | Alembic for FastAPI schema; Better Auth migration for auth schema                                                                                                                                                      |
| RustFS                       | S3-compatible originals and generated media                                                                                                                                                                           | Bounded SDK timeouts and attempts; database/storage compensation is explicit                                                                                                                                           |
| Loki, Vector, Grafana        | Structured log collection, retention, search, and operator dashboards                                                                                                                                                 | Loopback-only operator services in production                                                                                                                                                                          |

Composition roots: [FastAPI app](../../backend/app/main.py),
[background worker](../../backend/app/worker.py), and
[auth server](../../auth-service/src/server.ts).

## 3. Backend modular monolith

Business code is vertically owned under `backend/app/modules/<domain>`.
Cross-cutting infrastructure is under `backend/app/platform`. The platform
layer never imports feature modules. Cross-feature imports must use a reviewed
`public.py` or `worker.py` facade; routers and roots do not bypass module
internals.

| Feature module   | Current ownership                                                                                                                                                                       |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `administration` | Super Admin workflows, runtime settings, business content, durable campaign fan-out, bounded database inspection, sanitized system logs, audited maintenance actions                    |
| `analytics`      | Privacy-safe catalog event ingestion and bounded retention cleanup; standalone, outside the enforced feature DAG                                                                        |
| `buyers`         | `portal_users`, onboarding, profile, canonical account lifecycle, and user-facing account routes                                                                                        |
| `catalog`        | Products, categories, product images, image-enhancement records/jobs, responsive image variants, staged product uploads, catalog search and pagination                                  |
| `feedback`       | Authenticated Buyer/Admin feedback submissions, private artifacts, and paginated artifact cleanup                                                                                       |
| `inventory`      | Stock-adjustment records, ordered product locks, reservation, release, deduction, and decision-override stock effects                                                                   |
| `media`          | Media-library assets, invoice-cache asset persistence, and media-enhancement jobs                                                                                                       |
| `notifications`  | In-app notifications, realtime SSE delivery, email/SMS outboxes, provider-accepted communication ledger, queue claiming and delivery                                                    |
| `orders`         | Orders, items, item-adjustment audit, status history, idempotency, canonical lifecycle, shared order-detail builder, versioned invoices/cleanup, decision overrides, reservation expiry |
| `reporting`      | Buyer/portal and sales read models, retention snapshots, bounded Super Admin cockpit summary, and owned SalesTarget goal commands                                                       |

Platform packages own JWT authorization, database sessions, HTTP middleware
and errors, health checks, observability/audit primitives, configuration,
secret handling, provider adapters, caching, concurrency, queueing, pagination,
and object storage.

The exact dependency DAG is executable policy:

```text
administration -> buyers, catalog, inventory, media, notifications, orders, reporting
buyers         -> catalog, notifications
catalog        -> none
feedback       -> buyers, notifications
inventory      -> catalog
media          -> catalog
notifications  -> none
orders         -> buyers, catalog, inventory, media, notifications
reporting      -> buyers, catalog, notifications, orders
```

The DAG covers nine of the ten feature packages; `analytics` is the standalone
ingestion/retention package and is deliberately outside the enforced graph.

[Architecture tests](../../backend/tests/test_architecture.py) assert this DAG
as equality, reject cycles and internal cross-module imports, pin facade
exports, verify model ownership, prohibit reporting commerce writes while allowing
only the exact owned-goal/export transaction boundaries below, forbid the removed
`app/config.py`, `app/database.py`, and `app/dependencies.py` compatibility
aliases, and enforce clean app/worker composition roots.

### Group 2 facade and owned-goal boundary (2026-10-29)

The exact feature DAG is unchanged. Buyers adds only
`authorize_sales_write`, `capture_sales_snapshot` and `require_sales_owner` to its
public facade; Orders adds only `SalesPerformanceAdjustment`. Reporting adds no
public export. The exact facade whitelist remains an equality assertion; these
four exports do not permit internal cross-feature imports or reverse dependencies.

Reporting now owns `SalesTarget` goal creation/amendment. Its commerce read
models still cannot write Orders, Buyers, inventory or invoices. The architecture
invariant in `test_architecture.py::test_reporting_does_not_perform_business_writes`
permits only these explicit session calls:

| File/function                                    | Allowed calls                                                        |
| ------------------------------------------------ | -------------------------------------------------------------------- |
| `reporting/target_service.py::create_target`     | `add` of the locally constructed `SalesTarget` named target; `flush` |
| `reporting/target_service.py::patch_target`      | `flush`                                                              |
| `reporting/sales_router.py::create_sales_target` | `commit`                                                             |
| `reporting/sales_router.py::update_sales_target` | `commit`                                                             |
| `reporting/sales_router.py::sales_export`        | `commit` after audited bounded generation                            |

All other session write calls and SQL commerce DML remain forbidden. This is a
source-reviewed narrow feature allowance, not a blanket Reporting write exemption
or a new architecture test pass. [Reporting & Sales Targets](../REPORTING_SALES_TARGETS.md)
owns functional/audit/concurrency acceptance; final candidate test results remain
separate from the historical Group 1 architecture cohort below.

### Group 1 facade and provider map (2026-10-29)

| Responsibility                                                                                    | Reusable platform entry                                                          | Feature-owned provider / public export                                                  | Composition or consumer                                              |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Current security actor, support prohibition, persona/OTP/elevation and optional permission checks | `platform/auth/security.py::authorize_security_actor`                            | No feature provider; composes existing platform gates                                   | Administration security services and other guarded domain operations |
| Request-local effective access                                                                    | `platform/auth/policy.py::register_policy_loader` / `current_policy`             | `administration.public.load_effective_access`, implemented in `access_policy.py`        | `main.py` registers the provider                                     |
| Security transaction lock and ordered profile locking                                             | `platform/auth/policy.py::lock_security_users` / `register_security_user_locker` | `administration.public.lock_security_profile_rows`, implemented in `access_policy.py`   | `main.py` registers the row-lock provider                            |
| Domain-filtered notification contents                                                             | Existing notification and aggregate query paths                                  | `notifications.public.notification_predicate`, implemented in `notifications/access.py` | Notifications and reporting use the reviewed facade                  |

`authorize_security_actor` is domain-neutral platform policy rather than an
administration service dependency. `lock_security_users` acquires the exclusive
policy advisory lock and passes sorted distinct actor/target profile IDs to the
registered domain locker; administration retains ORM profile-row locking and
current-policy data ownership. Missing loader/locker registration returns
`503 ACCESS_POLICY_UNAVAILABLE`. The existing lock ordering and transactional
business/audit boundaries remain intact.

The FastAPI composition root imports the two administration providers through
`administration.public` and registers them without importing `access_policy.py`
or `access_service.py` directly. Platform auth has no feature-module imports.
`notification_predicate` keeps notification entity-to-domain mapping with its
owner and lets reporting apply the same filter before aggregate/count queries;
inbox visibility alone is not permission to read every notification's contents.

`EXPECTED_PUBLIC_EXPORTS` in `test_architecture.py` intentionally gains only
`load_effective_access`, `lock_security_profile_rows` and
`notification_predicate` for this reconciliation. This is a reviewed symbol
contract extension, not permission to import domain internals or arbitrary new
exports. `EXPECTED_MODULE_DEPENDENCIES` is unchanged by the move, including its
existing Buyer/Order catalog edges; no feature cycle is introduced. These are
source-reviewed boundaries; final local verification and external release acceptance are recorded in
[Access control](../ACCESS_CONTROL.md).

## 4. Authentication and authorization flow

Better Auth owns identity, password, session, OTP, and JWT issuance. FastAPI
does not trust browser role claims by themselves: it verifies EdDSA signatures,
key ID, issuer, audience, expiry, and then maps JWT `sub` to a live
`portal_users.auth_user_id` profile.

- Buyer registration uses Sri Lankan mobile identity; email is optional.
- Admin login requires the session-bound email OTP gate. The JWT exposes this
  compatibility state as `mfa: true`; the backend legacy denial code remains
  `ADMIN_MFA_REQUIRED`.
- Super Admin uses a separate session-bound email OTP elevation with a
  seven-day read validity window. Sensitive actions additionally require a
  fresh 15-minute step-up timestamp, retain reason and
  typed-confirmation requirements.
- Missing signing keys, invalid/expired tokens, inactive users, role mismatch,
  absent Admin verification, or stale Super Admin elevation fail closed.

Evidence: [auth policy](../../backend/app/platform/auth/access.py),
[JWT verification](../../backend/app/platform/auth/jwt_verifier.py),
[auth application](../../auth-service/src/app.ts), and
[Better Auth configuration](../../auth-service/src/auth-factory.ts).

### Group 1 policy and normal-session extension

The local Group 1 implementation separates portal persona from an assigned staff
access role. `permissions.py` owns finite keys/prerequisites and explicit defaults;
`policy.py` receives the application-owned loader and ordered profile locker
through `administration.public` registration in `main.py`; `security.py` owns
the reusable actor check. Administration
owns roles, overrides, lifecycle and versioned management. `route_policy.py` uses
a complete exact-method inventory; reporting selects authorized query groups
before data access, and catalog guards effective field changes.

Normal JWTs bind to a live owned auth session and profile cutoff even for Buyer
requests; profile-less onboarding remains possible with a live auth identity.
`user_security_router.py` and `user_security_service.py` project safe self/target
security data; separate grants gate cross-user sessions and activity. The auth
bridge in `session-management.ts` owns session mutation and sanitized inventory.
Its reads happen after closing the business read transaction; provider calls do
not run under policy/user locks. Profile-less summary identifiers and profile
fields are nullable, with no fabricated portal user.

Migration 059 seeds immutable defaults and the shared SQL evaluator. Both Python
and auth provisioning use the policy-lock contract (6401042901), user rows in
ascending order, then role rows; security takes exclusive, guarded business writes
shared. Heartbeats use a separate deferred transaction. Local concurrency, UI,
contracts and migration/unsafe-rollback guard tests passed in final phase/full
CI; live cutover, production RP/compatible recovery and physical/non-Chromium
proof remain outside this local verification.
[Access control](../ACCESS_CONTROL.md) owns G1-001–060 and supplied focused
evidence; [Deployment](../DEPLOYMENT.md) gates recovery-controlled activation.

Credential-security commands also cross the existing internal auth boundary:
`user_security_service.py::credential_security_bridge` closes the business read
transaction, then auth-service locks/rechecks sponsor/target scope and recent
proof and atomically commits cutoff/version, session revocation and security
audit before provider delivery. FastAPI emits no duplicate local security audit.
Receipts distinguish security committed with notification unavailable from
`AUTH_SECURITY_OUTCOME_UNCONFIRMED`; see [API](../API.md).
The recorded-actions read model counts actual emitted `BUSINESS_ACTIONS` writer
events, separately from target security history and notification receipts.

## 5. Order and inventory lifecycle

Order submission requires an `Idempotency-Key` retained for 24 hours. Products
are locked in ascending ID order, prices and quantity rules are validated, and
the order, item snapshots, inventory reservation, history/audit effects,
notifications, and provider outbox records participate in the request-scoped
transaction.

Normal order transitions are:

```text
submitted -> approved -> processing -> dispatched -> delivered
submitted -> rejected
submitted -> cancelled
approved  -> cancelled
processing -> cancelled
```

`rejected`, `cancelled`, and `delivered` are terminal. Rejection and
cancellation require a reason. A dispatched order cannot be cancelled through
the normal state machine.

When inventory is enabled:

| Event                     | Stock effect                                                               |
| ------------------------- | -------------------------------------------------------------------------- |
| Order creation            | Reserve the submitted quantity after locked validation                     |
| Fulfilment edit           | No physical or reservation mutation                                        |
| Rejection or cancellation | Release the full current reservation                                       |
| Dispatch                  | Deduct actual shipped quantity; release the full current reservation       |
| Reservation expiry        | Worker invokes canonical system cancellation in bounded, lock-safe batches |

The runtime setting is authoritative; the source environment value is only its
default and is resolved once per operation. Evidence:
[order state machine](../../backend/app/modules/orders/state_machine.py),
[order submission](../../backend/app/modules/orders/router.py), and
[inventory service](../../backend/app/modules/inventory/services.py).

## 6. Transactions and background work

FastAPI uses request-scoped async SQLAlchemy sessions: successful handlers
commit; exceptions roll back. Provider I/O does not belong inside order
transactions. Buyer and Order lifecycle writes enqueue durable email/SMS rows
atomically, and the worker performs delivery afterward. Invoice cache deletion
is also post-commit and retryable; database revocation remains authoritative.

The dedicated worker supervises fourteen queue loops plus one group-scoped
heartbeat task under a single `asyncio.TaskGroup`. Production partitions them
across three services with `WORKER_GROUP`; `core` remains a one-release
compatibility role for local operators.

1. email and SMS outbox flush;
2. durable `campaign-fanout` drained in resumable keyset batches;
3. `stock-alert` one-shot delivery with explicit Buyer rearming;
4. product-image enhancement;
5. responsive `image-variants` generation and derivative cleanup;
6. media-library enhancement;
7. staged-upload cleanup;
8. order-reservation expiry;
9. pending-cache invoice rendering and archived `invoice-object-cleanup`;
10. bounded `mail-transaction-retention` cleanup with one committed SQL batch per
    transaction;
11. bounded `catalog-analytics-cleanup` retention;
12. paginated `feedback-artifact-cleanup`, which scans private storage to
    completion before deleting only old, unreferenced objects;
13. bounded `claim-artifact-cleanup`, with age protection, paginated storage scans,
    and a fresh database reference check before deleting an orphan; and
14. hourly `idempotency-key-cleanup`, deleting expired order-submission replay
    records in bounded, separately committed batches.

Group membership: `notification` = loops 1-3; `media` = loops 4, 5, 6, and 9;
`maintenance` = loops 7, 8, 10, 11, 12, 13, and 14; `core` = `notification` ∪
`maintenance`. Evidence: [worker composition root](../../backend/app/worker.py).

Email/SMS claims use short transactions and lock-safe claiming. Delivery uses
detached sessions, records success/failure afterward, recovers rows left in
`processing` for ten minutes, and applies exponential retry delays from 15 to
300 seconds. Five failed attempts create a terminal `failed` row. The audited
Super Admin retry action resets both failed email and failed SMS rows.
Provider-accepted delivery keys are checked at the auth boundary; the delivery
ledger stores metadata and correlation identifiers, not recipient, body, or
OTP content.

Evidence: [worker root](../../backend/app/worker.py),
[notification worker](../../backend/app/modules/notifications/worker.py),
[outbox implementation](../../backend/app/modules/notifications/outbox.py),
[delivery ledger](../../auth-service/src/delivery-ledger.ts), and
[communication metrics](../../auth-service/src/communication-metrics.ts).

## 7. Data model and reliability invariants

The current Alembic head is **`060_sales_reporting_targets`**. Migration 025 adds
the foundational database checks for:

- valid order and email/SMS outbox states;
- non-negative product price, stock, reserved stock, order totals, item counts,
  unit prices, fulfilment quantities, and retry counts;
- positive order increments, minimum quantities, optional maximum quantities,
  and order-item quantities;
- fulfilled quantity not exceeding ordered quantity.

Migrations 026–029 add localization/search support. Migration 030 validates
historical Buyer statuses before adding status reason/timestamp and the status
check, then adds non-negative invoice version and revocation time. Migration 031
adds the privacy-bounded, idempotent useSend mail transaction event ledger;
migration 032 adds sanitized correlation metadata and search indexes. Migration
033 replaces legacy catalog categories and reassigns existing products without
an approved mapping to `GENERAL HOUSEHOLDS`. Migration 034 adds privacy-safe
catalog analytics, migration 035 adds portal feedback metadata, and migration
036 adds private artifact metadata/status constraints. Migration 037 adds
artifact expiry state, migration 038 adds query-shaped hot indexes, migration
039 adds outbox claim ownership, migration 040 adds durable campaign fan-out,
migration 041 adds responsive-image metadata and cleanup, and migration 042
adds durable Gemini Batch API references and cost-optimized defaults. Migration
043 adds MAI throttling and requester ownership; migration 044 adds image-model
provenance; and migration 045 adds generation-aware claims, immutable source
checks, durable worker heartbeats, and safe candidate/derived cleanup.

These database constraints complement, rather than replace, route and service
validation. The database pool has configurable acquisition and connection
timeouts (10 seconds by default), a command timeout (30 seconds), and pre-ping.
Readiness bounds PostgreSQL and auth checks independently at three seconds by
default. Object storage uses five-second connect and fifteen-second read
defaults with two standard SDK attempts.

Primary evidence: [migration 033](../../backend/app/migrations/versions/033_catalog_category_refresh.py),
[migration 030](../../backend/app/migrations/versions/030_business_lifecycle_hardening.py),
[migration 025](../../backend/app/migrations/versions/025_reliability_invariants.py),
[database configuration](../../backend/app/platform/database/database.py),
[runtime settings](../../backend/app/platform/settings/config.py), and
[object storage](../../backend/app/platform/storage/object_storage.py).

## 8. Error, health, and shutdown behavior

FastAPI preserves legacy `detail` values and adds a stable error envelope:

```json
{
  "detail": "ERROR_CODE",
  "code": "ERROR_CODE",
  "message": "Safe user-facing explanation",
  "request_id": "correlation identifier"
}
```

Validation, handled HTTP errors, and unhandled failures use that shape where a
code is available. Responses propagate `x-correlation-id` and `x-request-id`;
full exception classification remains server-side and redacted.

`/api/v1/health/live` is process-only. `/api/v1/health/ready` performs bounded
PostgreSQL and auth-service dependency checks and returns release metadata
without secrets or topology details. Auth `/health/ready` covers database and
session-schema access plus pre-provisioned EdDSA sign/verify without creating
users, sessions, or OTPs. The FastAPI lifespan disposes its engine, the
worker cancels its supervised tasks and disposes its engine, and the auth
service closes HTTP once, drains its pool, and forces a bounded exit if close
hangs. Production Compose gives app, worker, auth, and Nginx 30 seconds to stop.

All three SPAs place the shared localized `ErrorBoundary` at the root. An
unexpected render failure produces a safe client reference and reload action;
shared API errors retain the server request ID for support correlation.

Evidence: [exception handlers](../../backend/app/platform/http/exceptions.py),
[health routes](../../backend/app/platform/http/health.py),
[shared ErrorBoundary](../../packages/shared/src/components/common/ErrorBoundary.tsx),
[auth lifecycle](../../auth-service/src/server-lifecycle.ts), and
[lifecycle tests](../../auth-service/test/server-lifecycle.test.ts).

## 9. API contract

`docs/openapi.json` is the route-level source of truth, and
`packages/shared/src/api/generated.ts` is regenerated from it. The human
companion is the [API guide](../API.md).

As a **dated generated-contract fact only**, the OpenAPI file audited on
**2026-08-20** at commit `b93342edc0ed` contains **76 paths and 87 HTTP
operations**. The additions since the modular-refactor snapshot include the
bounded Super Admin cockpit summary and communication-usage endpoints. Counts
must be recomputed after route changes; they are not architecture assertions.

Run `pnpm run check:api-contract` after route or schema changes. The command
regenerates shared TypeScript types and fails on drift.

## 10. Diagnostics and observability

Structured logs carry low-cardinality service/action/outcome fields plus
request, correlation, order, and job identifiers as JSON fields. Dynamic IDs
are not Loki labels. Slow-query logging records operation, table, and duration,
not SQL values.

`pnpm run diagnose --` is a read-only, sanitized diagnostic entry point. It can
show release identity, expected and applied migration heads, readiness,
Compose state, bounded order/job state, and focused logs. It never reads or
prints `.env`; identifiers are constrained and emails, phones, bearer values,
and secret-like fields are redacted. Migration-head discovery derives the
single head from the revision graph rather than pinning an old revision.

Evidence: [diagnostic script](../../scripts/diagnose.py),
[migration-head helper](../../scripts/migration_head.py),
[diagnostic tests](../../backend/tests/test_diagnostics.py), and the
[debugging guide](../DEBUGGING.md).

## 11. Frontend navigation contract

Buyer order history owns its page and search in the URL and requests 10 rows
from `/api/v1/orders`; changing search resets the page, and browser history
restores the applied query. Filtering and total counts belong to the backend,
not the dashboard's recent-order preview. Buyer destination controls use genuine
links so opening a destination in a new tab remains available. Saved lookup
errors provide an explicit retry. The dashboard's six-month spending data comes
from the independent, uncapped `spendingSummary` aggregate; the latest-order
card reports status without inventing a delivery ETA. See
[API](../API.md) and [Project features](../PROJECT_FEATURES.md) for the contract.

Super Admin operational panels use `useOperationalQuery` namespaces (`cockpit`,
`database`, `log`, `feedback`, `mail`, `imageAudit`, `imageUsage`, and
`communication`). Overview owns its UTC reporting presets and applied interval;
custom-date/month drafts remain unapplied until Apply, while same-period refresh
retains the last successful summary. The allowlisted `cockpitQueue` value selects
read-only inline queue diagnostics and participates in browser Back/Forward
history without discarding an unrelated period draft. Cockpit-specific typed
destinations reset only the target section's filters and preserve other query
namespaces. All destination controls retain a real native `href`; ordinary
same-tab navigation passes through the App's unsaved-settings guard. The
Super Admin rail uses a bounded desktop scroll region and a separate Support
access launcher for direct portal links and the existing Buyer/Admin/Catalog
Staff support picker; authorization and support-session behavior remain owned
by the existing backend and shared flow.

All three SPAs use `react-router-dom` and treat the **URL as the single
authoritative navigation state**. Component state must not mirror URL state;
updates that preserve existing parameters use functional search-parameter
setters, and router-owned code never calls native History APIs or dispatches
synthetic `PopStateEvent` instances.

The Admin Console's existing `section=staff` route opens the Catalog Staff
Manage view by default. The allowlisted `staffTab=create` query selects account
creation; native tab links preserve unrelated query state, and Back/Forward
restores the selected view.

The pre-React support bootstrap has one narrowly checked exception: removing
the one-time handoff fragment with `replaceState`, preserving the exact current
pathname/query and history length. Blocked tab storage retains only a fixed,
non-secret failure fragment. The scrub runs before routing or diagnostics and
cannot navigate to a different route. Normal routing remains Router-owned.
Super Admin **Open as** keeps its own tab and cookie while a new Buyer/Admin
tab holds the target support bearer. See [Portal access](../PORTAL_ACCESS.md).

The contract is enforced at three tiers:

| Tier    | Mechanism                                                                                                                                                                           | Command                         |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Static  | TypeScript-compiler AST scan of the four production roots against a 40-requirement registry (`NAV-ARCH`, `NAV-NOTIFY`, `NAV-DATA`, `NAV-BUYER`, `NAV-ADMIN`, `NAV-SUPER`, `NAV-CI`) | `pnpm run check:navigation`     |
| Unit    | Shared navigation and query-state tests (`NotificationMenu`, catalog data, Admin dashboard)                                                                                         | `pnpm run test:navigation:unit` |
| Browser | `e2e/navigation-regressions.spec.ts` tagged `@navigation`, run as the `navigation` Playwright suite with `failOnFlakyTests`                                                         | `pnpm run test:e2e:navigation`  |

Fast CI runs the browser tier on every pull request; `navigation-stability.yml`
repeats it across Chromium, Firefox, and WebKit daily as a non-blocking signal.

Evidence: [navigation architecture gate](../../scripts/check-navigation-architecture.mjs),
[navigation requirements gate](../../scripts/check-navigation-requirements.mjs),
[requirement registry](../../scripts/navigation-requirements.mjs),
[Playwright configuration](../../playwright.config.ts), and
[navigation regressions](../../e2e/navigation-regressions.spec.ts).

## 12. CI, deployment, and rollback

GitHub CI runs on the self-hosted `alphatrade-ci` runner for pull requests and
manual runs. It fetches the exact event SHA, runs backend and frontend unit and
type checks, validates documentation and generated API contracts, builds all
artifacts, and validates test/production Compose configuration. Pushes to
`main` are owned by the parallel Release Gate so these fast checks are not
repeated on the deployment critical path.

The active GitHub self-hosted Release Gate runs documentation/localization, API
contract, build, coverage, PostgreSQL integration, and blocking Playwright E2E
as independent blocking jobs; every job must pass before the workflow can
trigger CD. Quarantine E2E is scheduled/manual warn-only in a separate
workflow.
The same browser check is run locally with `pnpm run test:e2e:blocking` before a
deployment-triggering change; the comprehensive local `pnpm run test:ci`
additionally includes it. The fast CI workflow runs
unit/typecheck/build/documentation/API/Compose checks in `Repository checks`
and the `@navigation` Playwright regression suite in a second
`Navigation regression gate` job; it runs neither coverage nor PostgreSQL
integration.

Production CD starts only after a successful `main` push Release Gate. The
`alphatrade-prod` runner fetches and verifies that exact successful CI SHA.
The deploy wrapper then:

1. transfers and verifies an archive of the exact commit;
2. validates production configuration and builds in a staging directory before
   changing live source;
3. snapshots the previous source while excluding secrets, certificates,
   backups, caches, and persistent data;
4. activates with `rsync`, starts the stack, and checks readiness and public
   routes;
5. automatically restores and rebuilds the previous source snapshot if a
   post-activation gate fails.

This is automatic **source rollback**, not an automatic database downgrade.
For Group 1/migration 059, it additionally requires proven authorization
compatibility: older role-only code cannot be restored after restrictions are
assigned. No deployed enforcement-compatible rollback target has been established.
Evidence: [CI workflow](../../.github/workflows/ci.yml),
[CD workflow](../../.github/workflows/cd.yml), and
[deploy wrapper](../../infra/github-runners/deploy-commit).

## 13. Test architecture

| Layer                            | Purpose                                                                                  | Command or source                                                     |
| -------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Static architecture              | Exact DAG, facades, roots, model ownership, bounded Reporting goal writes                | `pnpm run test:backend` includes `backend/tests/test_architecture.py` |
| Backend unit                     | Routes, services, worker behavior, reliability, errors, diagnostics                      | `pnpm run test:backend`                                               |
| Frontend/shared unit             | UI behavior, API clients, root providers, ErrorBoundary                                  | `pnpm run test`                                                       |
| Auth unit/integration-style      | OTP, JWT/provider boundary, delivery ledger, graceful shutdown                           | `pnpm run test:auth`                                                  |
| PostgreSQL integration           | Constraints, concurrency, outbox claims/retry, audit, Super Admin operations             | `pnpm run test:integration`                                           |
| Browser E2E                      | Stateful buyer/admin journeys once; responsive matrix across requested profiles          | `pnpm run test:e2e`                                                   |
| Coverage                         | Per-package floors plus changed-line coverage when `origin/main` exists                  | `pnpm run test:coverage`                                              |
| Operational                      | Backup, restore, migrate-to-derived-head, and data assertions                            | `pnpm run test:operational`                                           |
| Active self-hosted release gate  | Documentation/localization, API contract, build, coverage, integration, and blocking E2E | GitHub `Release Gate` workflow                                        |
| Comprehensive local release gate | Documentation, build, coverage, integration, and blocking E2E                            | `pnpm run test:ci`                                                    |

Do not copy historical test counts into current release evidence. Record the
command, source SHA, environment, and result for each new verification run.

## 14. Confidence and source-only unknowns

Source-confirmed by this model: routing, modular boundaries, auth policy, order
lifecycle, inventory timing, migration head and constraints, worker and retry
behavior, stable errors, readiness, ErrorBoundary roots, auth shutdown, safe
diagnostics, the generated contract at its dated snapshot, test topology, and
exact-SHA CI/CD with automatic source rollback.

Runtime-only or unresolved:

- The deployed value of `enable_inventory` cannot be inferred from the
  repository default.
- External provider acceptance and delivery remain runtime facts even when the
  local queue and ledger are correct.
- `retention_snapshots` has readers and seed data, but no runtime writer or
  cadence is present in the inspected application/worker sources.
- The unregenerated DOT/SVG files may contain historical labels and should be
  refreshed separately when diagram edits are authorized.

Use the [system-model evidence index](SYSTEM_MODEL_EVIDENCE.md) for the
claim-to-source map and [living architecture checks](LIVING_ARCHITECTURE_CHECKS.md)
for repeatable validation.

The catalog public facade exposes `AdminCategoryResponse`,
`effective_category_condition`, and `project_categories` for the reporting
bootstrap. Reporting retains its name list while sharing catalog-owned ancestry
and effective-activity rules rather than duplicating tree logic.
