# System model evidence index

> **Status:** Current claim-to-source index
>
> **Source audit:** 2026-08-23 on the feedback-artifact-hardening branch
>
> **Backend migration head:** `045_image_queue_hardening`
>
> **Documentation authority:** [documentation handbook](../README.md) and
> [project README](../../README.md)

This index supports the [architecture understanding](architecture-understanding.md).
“Source-confirmed” means the checked-in implementation or executable test
directly supports the claim. “Generated-contract” means the checked-in OpenAPI
supports it at the stated date/commit. “Runtime-only” requires deployed-state
evidence and is not inferred from defaults.

## A. System context and routing

| Claim | Confidence | Evidence |
| --- | --- | --- |
| Three React/Vite SPAs are built and served through Nginx | Source-confirmed | [Nginx Dockerfile](../../nginx/Dockerfile), [Nginx configuration](../../nginx/nginx.conf), frontend manifests |
| `/api/auth/*` reaches auth-service before general `/api/*` reaches FastAPI | Source-confirmed | [API routing](../../nginx/snippets/api.conf) |
| Nginx propagates request/correlation identifiers and applies route-specific rate limits | Source-confirmed | [API routing](../../nginx/snippets/api.conf), [Nginx configuration](../../nginx/nginx.conf) |
| PostgreSQL 18.4 is the shared database; FastAPI and Better Auth use separate migration mechanisms | Source-confirmed | [Base Compose](../../docker-compose.yml), [Alembic config](../../backend/alembic.ini), [auth manifest](../../auth-service/package.json) |
| Production hostnames derive from `BASE_DOMAIN`; database and object-storage ports are unpublished | Source-confirmed | [Production Compose](../../docker-compose.prod.yml), [Nginx configuration](../../nginx/nginx.conf) |
| The Cloudflare tunnel and `l4l` preservation boundary are release constraints | Source-confirmed documentation | [Deployment runbook](../DEPLOYMENT.md), [VPS infrastructure](../VPS-INFRASTRUCTURE.md) |

## B. Modular-monolith boundaries

| Claim | Confidence | Evidence |
| --- | --- | --- |
| Business ownership is split across administration, buyers, catalog, inventory, media, notifications, orders, and reporting | Source-confirmed | [Feature module tree](../../backend/app/modules), [architecture tests](../../backend/tests/test_architecture.py) |
| Cross-cutting auth, database, HTTP, observability, provider, settings, and storage code lives under platform | Source-confirmed | [Platform tree](../../backend/app/platform), [architecture tests](../../backend/tests/test_architecture.py) |
| Cross-feature imports must use `public.py` or `worker.py` facades | Source-confirmed and enforced | [Architecture tests](../../backend/tests/test_architecture.py) |
| Platform cannot import feature modules | Source-confirmed and enforced | [Architecture tests](../../backend/tests/test_architecture.py) |
| FastAPI and worker roots are composition-only and have separate responsibilities | Source-confirmed and enforced | [FastAPI root](../../backend/app/main.py), [worker root](../../backend/app/worker.py), [architecture tests](../../backend/tests/test_architecture.py) |
| The exact feature dependency DAG is acyclic and asserted as equality | Source-confirmed and enforced | [Architecture tests](../../backend/tests/test_architecture.py) |
| Reporting is read-only; business writes remain with the owning feature | Source-confirmed and enforced | [Reporting module](../../backend/app/modules/reporting), [architecture tests](../../backend/tests/test_architecture.py) |
| SQLAlchemy model discovery is explicit and does not make platform depend on feature modules | Source-confirmed | [Model registry](../../backend/app/model_registry.py), [architecture tests](../../backend/tests/test_architecture.py) |

The enforced DAG is:

```text
administration -> buyers, catalog, inventory, media, notifications, orders, reporting
buyers -> notifications
catalog -> none
inventory -> catalog
media -> catalog
notifications -> none
orders -> buyers, inventory, media, notifications
reporting -> buyers, catalog, notifications, orders
```

## C. Authentication and authorization

| Claim | Confidence | Evidence |
| --- | --- | --- |
| Better Auth owns identity/session behavior and issues EdDSA JWTs with JWKS | Source-confirmed | [Auth factory](../../auth-service/src/auth-factory.ts), [auth application](../../auth-service/src/app.ts) |
| FastAPI validates algorithm, key, issuer, audience, expiry, then loads the live portal profile | Source-confirmed | [JWT verifier](../../backend/app/platform/auth/jwt_verifier.py), [auth dependencies](../../backend/app/platform/auth/dependencies.py) |
| Admin authorization requires session-bound email OTP compatibility state (`mfa: true`) | Source-confirmed | [Auth application](../../auth-service/src/app.ts), [auth policy](../../backend/app/platform/auth/access.py) |
| Super Admin uses separate email OTP elevation with a seven-day read window and 15-minute mutation step-up | Source-confirmed | [Auth application](../../auth-service/src/app.ts), [auth factory](../../auth-service/src/auth-factory.ts), [auth policy](../../backend/app/platform/auth/access.py) |
| Authorization uncertainty fails closed for invalid tokens, unavailable required keys, inactive profiles, role mismatch, or missing elevation | Source-confirmed | [Auth policy](../../backend/app/platform/auth/access.py), [JWT verifier](../../backend/app/platform/auth/jwt_verifier.py) |
| Auth-service handles SIGTERM/SIGINT once, closes HTTP, drains the database pool, and has a bounded forced exit | Source-confirmed and tested | [Server](../../auth-service/src/server.ts), [lifecycle module](../../auth-service/src/server-lifecycle.ts), [lifecycle tests](../../auth-service/test/server-lifecycle.test.ts) |

## D. Orders, invoices, and inventory

| Claim | Confidence | Evidence |
| --- | --- | --- |
| Order submission requires a 24-hour idempotency key and uses ordered product row locks | Source-confirmed | [Order router](../../backend/app/modules/orders/router.py), [inventory service](../../backend/app/modules/inventory/services.py), [settings](../../backend/app/platform/settings/config.py) |
| Allowed transitions are submitted → approved/rejected/cancelled; approved → processing/cancelled; processing → dispatched/cancelled; dispatched → delivered | Source-confirmed | [State machine](../../backend/app/modules/orders/state_machine.py) |
| Every Order status actor delegates to one lifecycle effect path | Source-confirmed and tested | [Order lifecycle](../../backend/app/modules/orders/lifecycle.py), [order tests](../../backend/tests/test_orders.py) |
| Rejected, cancelled, and delivered are terminal; rejection/cancellation require reasons | Source-confirmed | [State machine](../../backend/app/modules/orders/state_machine.py) |
| Runtime-effective inventory is resolved once; submit reserves, pre-dispatch terminal states release the full quantity, and dispatch deducts shipped quantity while clearing the full reservation | Source-confirmed and tested | [Order router](../../backend/app/modules/orders/router.py), [inventory service](../../backend/app/modules/inventory/services.py), [lifecycle tests](../../backend/tests/test_inventory_lifecycle.py) |
| Reservation expiry is a worker-owned bounded job | Source-confirmed | [Reservation expiry](../../backend/app/modules/orders/reservation_expiry.py), [orders worker facade](../../backend/app/modules/orders/worker.py), [worker root](../../backend/app/worker.py) |
| Invoice access requires a valid order state, current version, and no revocation; archived object cleanup retries after authoritative revocation | Source-confirmed and tested | [Order lifecycle](../../backend/app/modules/orders/lifecycle.py), [invoice cleanup](../../backend/app/modules/orders/invoice_cleanup.py), [invoice tests](../../backend/tests/test_invoices.py) |
| Admin order-item alterations are append-only audited records rather than silent mutation | Source-confirmed | [Order models](../../backend/app/modules/orders/models.py), [admin order router](../../backend/app/modules/orders/admin_router.py), migration 023 |
| Static inventory configuration is only the runtime setting default; database runtime override is the business authority | Source-confirmed | [Runtime values](../../backend/app/platform/settings/runtime_values.py), [inventory service](../../backend/app/modules/inventory/services.py) |

## E. Database and transaction reliability

| Claim | Confidence | Evidence |
| --- | --- | --- |
| The current single Alembic head is `045_image_queue_hardening` | Source-confirmed | [Migration 045](../../backend/app/migrations/versions/045_image_queue_hardening.py), [migration-head helper](../../scripts/migration_head.py) |
| Migration 025 constrains order/outbox states and price, stock, quantity, fulfilment, and retry values | Source-confirmed | [Migration 025](../../backend/app/migrations/versions/025_reliability_invariants.py), [reliability tests](../../backend/tests/test_reliability_invariants.py) |
| Request-scoped database sessions commit on success and roll back on exceptions | Source-confirmed | [Database module](../../backend/app/platform/database/database.py) |
| Pool acquisition, connection, command, readiness, and object-storage waits are bounded | Source-confirmed | [Settings](../../backend/app/platform/settings/config.py), [database module](../../backend/app/platform/database/database.py), [health routes](../../backend/app/platform/http/health.py), [object storage](../../backend/app/platform/storage/object_storage.py) |
| Slow-query telemetry records operation/table/duration without SQL values | Source-confirmed | [Database module](../../backend/app/platform/database/database.py) |
| Image jobs use generation-aware claim tokens, immutable execution snapshots, and durable worker heartbeats | Source-confirmed and integration-tested | [Queueing helpers](../../backend/app/platform/queueing.py), [product image worker](../../backend/app/modules/catalog/image_enhancement.py), [media worker](../../backend/app/modules/media/media_enhancement.py), [heartbeat model](../../backend/app/platform/observability/worker_heartbeat.py), migration 045 |
| Order-side effects and provider outbox records are transactionally persisted before provider I/O | Source-confirmed | [Order router](../../backend/app/modules/orders/router.py), [admin order router](../../backend/app/modules/orders/admin_router.py), [notification outbox](../../backend/app/modules/notifications/outbox.py) |

## F. Durable worker and provider delivery

| Claim | Confidence | Evidence |
| --- | --- | --- |
| FastAPI does not start background loops; the dedicated worker supervises nine loops, including catalog-analytics retention and paginated feedback-artifact cleanup | Source-confirmed | [FastAPI root](../../backend/app/main.py), [worker root](../../backend/app/worker.py), [worker tests](../../backend/tests/test_worker.py), [analytics cleanup](../../backend/app/modules/analytics/worker.py), [feedback cleanup](../../backend/app/modules/feedback/worker.py) |
| Email and SMS use pending/processing/sent/failed durable states, lock-safe claims, and stale-processing recovery | Source-confirmed | [Notification outbox](../../backend/app/modules/notifications/outbox.py), [email model](../../backend/app/modules/notifications/email_outbox.py), [SMS model](../../backend/app/modules/notifications/sms_outbox.py) |
| Retry delay is exponential from 15 to 300 seconds; terminal failure occurs at five attempts; stale processing is recovered after ten minutes | Source-confirmed | [Notification outbox](../../backend/app/modules/notifications/outbox.py) |
| Super Admin manual retry resets failed email and SMS rows and writes an audit event | Source-confirmed and integration-tested | [Administration router](../../backend/app/modules/administration/router.py), [PostgreSQL integration tests](../../backend/tests/integration/test_super_admin_postgres.py) |
| Auth checks the provider delivery key before replay and records provider-accepted metadata with a unique key | Source-confirmed | [Delivery ledger](../../auth-service/src/delivery-ledger.ts), [communication metrics](../../auth-service/src/communication-metrics.ts), migration 024 |
| The delivery ledger excludes recipients, bodies, and OTP values | Source-confirmed | [Communication metrics](../../auth-service/src/communication-metrics.ts), migration 024 |
| Signed useSend lifecycle callbacks are timestamp-bounded, HMAC-verified, idempotent by provider call ID, and exposed only to Super Admin through an audited paginated read; canonical and legacy ingress use the same edge policy | Source-confirmed and tested | [Webhook receiver](../../backend/app/modules/notifications/usesend_webhook.py), [webhook router](../../backend/app/modules/notifications/webhook_router.py), [Nginx API locations](../../nginx/snippets/api.conf), [administration router](../../backend/app/modules/administration/router.py), [webhook tests](../../backend/tests/test_usesend_webhook.py), migration 031 |
| Provider lifecycle storage excludes message bodies, OTP values, webhook secrets, request IP/user-agent data, and click query strings/fragments | Source-confirmed and tested | [Webhook receiver](../../backend/app/modules/notifications/usesend_webhook.py), [webhook tests](../../backend/tests/test_usesend_webhook.py) |

## G. Errors, health, diagnostics, and frontend containment

| Claim | Confidence | Evidence |
| --- | --- | --- |
| FastAPI keeps compatible `detail` and adds `code`, safe `message`, and `request_id` | Source-confirmed and tested | [Exception handlers](../../backend/app/platform/http/exceptions.py), [API tests](../../backend/tests/test_api.py) |
| Error responses propagate `x-correlation-id` and `x-request-id`; unhandled details remain server-side | Source-confirmed | [Exception handlers](../../backend/app/platform/http/exceptions.py), [HTTP middleware](../../backend/app/platform/http/middleware.py) |
| Liveness is process-only; readiness performs bounded PostgreSQL and auth checks | Source-confirmed and tested | [Health routes](../../backend/app/platform/http/health.py), [API tests](../../backend/tests/test_api.py) |
| All three SPA roots use the shared localized ErrorBoundary | Source-confirmed and tested | [Shared ErrorBoundary](../../packages/shared/src/components/common/ErrorBoundary.tsx), [Buyer root](../../buyers-frontend/src/main.tsx), [Admin root](../../admin-frontend/src/main.tsx), [Super Admin root](../../super-admin-frontend/src/main.tsx), [shared coverage test](../../packages/shared/test/coverage.test.tsx) |
| The diagnostic command is read-only, constrains identifiers, redacts personal/secret data, and does not read `.env` | Source-confirmed and tested | [Diagnostic script](../../scripts/diagnose.py), [diagnostic tests](../../backend/tests/test_diagnostics.py), [debugging guide](../DEBUGGING.md) |
| Migration-head discovery follows the revision graph instead of a stale constant | Source-confirmed and tested | [Migration-head helper](../../scripts/migration_head.py), [diagnostic tests](../../backend/tests/test_diagnostics.py) |

## H. API and reporting changes

| Claim | Confidence | Evidence |
| --- | --- | --- |
| `docs/openapi.json` is route authority and shared TypeScript API types are generated from it | Source-confirmed | [OpenAPI document](../openapi.json), [generated types](../../packages/shared/src/api/generated.ts), [root scripts](../../package.json) |
| On 2026-08-20 at `b93342edc0ed`, the generated contract contained 76 paths and 87 HTTP operations | Dated generated-contract fact | [OpenAPI document](../openapi.json); count recomputed during the source audit |
| `/api/v1/super-admin/cockpit/summary` is a protected bounded reporting read model | Source-confirmed | [Cockpit router](../../backend/app/modules/reporting/cockpit_router.py), [cockpit service](../../backend/app/modules/reporting/cockpit_service.py) |
| `/api/v1/super-admin/communications/usage` reports provider-accepted communication usage without recipient/body data | Source-confirmed | [Administration router](../../backend/app/modules/administration/router.py), [communication metrics](../../auth-service/src/communication-metrics.ts) |
| Generated-contract counts are observations, not fixed architecture tests | Process rule | [Living architecture checks](living-architecture-checks.md), [regeneration procedure](regeneration-summary.md) |

## I. Test and release architecture

| Claim | Confidence | Evidence |
| --- | --- | --- |
| Root scripts separate unit, coverage, PostgreSQL integration, E2E, operational restore, and full release gates | Source-confirmed | [Root scripts](../../package.json), [integration runner](../../scripts/run-integration-tests.sh), [E2E runner](../../scripts/run-e2e-tests.sh), [coverage runner](../../scripts/run-coverage.sh), [restore drill](../../scripts/test-backup-restore.sh), [Release Gate](../../.github/workflows/release-gate.yml) |
| Stateful E2E journeys run once; responsive tests can repeat across requested browser/device projects | Source-confirmed | [Playwright configuration](../../playwright.config.ts) |
| GitHub CI fetches the exact event SHA and runs unit/typecheck/build/docs/API/Compose checks on `alphatrade-ci` | Source-confirmed | [CI workflow](../../.github/workflows/ci.yml) |
| Release Gate runs integration, E2E, and full coverage before deployment | Source-confirmed | [Release Gate workflow](../../.github/workflows/release-gate.yml), [documentation handbook](../README.md) |
| CD deploys only the exact successful `main` Release Gate SHA on `alphatrade-prod` | Source-confirmed | [CD workflow](../../.github/workflows/cd.yml) |
| Deployment builds in staging before live mutation and automatically restores the previous source snapshot after a failed post-activation gate | Source-confirmed | [Deploy wrapper](../../infra/github-runners/deploy-commit), [reliability contract](../RELIABILITY.md) |
| Automatic rollback covers source and rebuild; database downgrade is not automatic | Source-confirmed | [Deploy wrapper](../../infra/github-runners/deploy-commit), [deployment runbook](../DEPLOYMENT.md) |

## J. Unresolved or runtime-only facts

| ID | Fact | Classification | Required evidence |
| --- | --- | --- | --- |
| U1 | Deployed `enable_inventory` value | Runtime-only | Sanitized production configuration check; do not print `.env` |
| U2 | External email/SMS delivery after provider acceptance | Runtime-only | Provider-safe delivery evidence correlated by delivery/request key |
| U3 | Runtime writer and cadence for `retention_snapshots` | Unresolved in source | Owning service/job and test; seed insertion alone is insufficient |
| U4 | Current fidelity of DOT/SVG labels | Known lag risk | Authorized diagram review and regeneration from this evidence index |

Outbox retry timing, dedicated-worker ownership, migration-head derivation,
ErrorBoundary coverage, auth graceful shutdown, diagnostics safety, API count at
the dated snapshot, exact-SHA CI/CD, and automatic source rollback are no longer
unknowns; each has direct evidence above.
