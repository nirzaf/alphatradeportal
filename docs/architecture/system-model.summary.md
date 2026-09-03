# System model summary

> **Status:** Current compact source model
>
> **Last code audit:** 2026-09-03 on current `main`
>
> **Backend migration head:** `045_image_queue_hardening`
>
> **Documentation authority:** [documentation handbook](../README.md) and
> [project README](../../README.md)

## Model in one paragraph

ALPHA TRADE CENTRE is a modular B2B ordering platform delivered as Buyer,
Admin, and Super Admin React/Vite SPAs behind Nginx. Nginx sends
`/api/auth/*` to the Better Auth/Hono service and other `/api/*` traffic to the
FastAPI modular monolith. Both use PostgreSQL 18.4; RustFS stores media; a
dedicated FastAPI worker drains durable email/SMS and image/media jobs and runs
cleanup/expiry work. Better Auth issues EdDSA JWTs and owns OTP/provider
delivery, while FastAPI verifies tokens against live portal profiles and owns
commerce. The current database baseline is `045_image_queue_hardening`,
following the communication, catalog analytics, feedback, hot-index, outbox,
ownership, durable campaign, and image-provider provenance migrations, with
responsive-image metadata, queue fencing, worker-heartbeat, and cleanup state.
The platform retains its
transaction, locking, idempotency, audit, notification, outbox, and privacy
boundaries.

## Boundary map

```text
Browser -> Cloudflare tunnel -> Nginx
  Nginx -> three static SPAs
  Nginx -> auth-service for /api/auth/*
  Nginx -> FastAPI app for /api/*
  Nginx -> RustFS for CDN objects

FastAPI app -> PostgreSQL request transactions
FastAPI worker -> PostgreSQL durable claims -> auth-service -> provider
auth-service -> PostgreSQL identity/session and delivery-ledger data
Vector -> Loki -> Grafana operator views
```

Production domains derive from `BASE_DOMAIN`. The co-located `l4l` project is
outside this boundary and is not part of portal release operations.

## Modular-monolith contract

Business behavior is organized into administration, analytics, buyers, catalog,
feedback, inventory, media, notifications, orders, and reporting packages.
The enforced feature DAG covers all except the standalone analytics ingestion /
retention package. Cross-cutting auth,
database, HTTP, observability, settings, provider, and storage infrastructure
lives in `backend/app/platform`.

Cross-module imports use reviewed public/worker facades. The platform does not
import feature modules. `backend/tests/test_architecture.py` enforces the exact
acyclic DAG, facade exports, model ownership, read-only reporting, removal of
legacy horizontal packages, and clean FastAPI/worker roots.

```text
administration -> buyers, catalog, inventory, media, notifications, orders, reporting
inventory -> catalog
media -> catalog
buyers -> notifications
feedback -> buyers, notifications
orders -> buyers, inventory, media, notifications
reporting -> buyers, catalog, notifications, orders
catalog, notifications -> none
```

## Auth and order guarantees

- Better Auth owns identities, sessions, buyer mobile OTP, staff email OTP,
  EdDSA JWT issuance, and JWKS.
- FastAPI verifies signature, key, issuer, audience, expiry, live profile
  status, role, Admin verification, and Super Admin elevation. Uncertainty
  fails closed.
- Admin verification is bound to the current session; Super Admin has a
  separate seven-day elevation.
- Order submission requires a 24-hour `Idempotency-Key`, ordered product locks,
  immutable line snapshots, and atomic history/audit/notification effects.

Normal order transitions are:

```text
submitted -> approved, rejected, cancelled
approved -> processing, cancelled
processing -> dispatched, cancelled
dispatched -> delivered
```

Rejected, cancelled, and delivered orders are terminal. Rejection and
cancellation require reasons. When inventory is enabled, submission reserves
stock; dispatch deducts the actual shipped quantity and clears the full current
reservation; rejection/cancellation release the full current reservation.
Fulfilment edits do not mutate inventory. Dispatch cannot be cancelled through
the normal state machine. Every actor delegates status effects to the canonical
Orders lifecycle, including shipment, expiry, and Super Admin override.

## Reliability and lifecycle

- Migration `025_reliability_invariants` constrains order/outbox states and
  non-negative or positive price, stock, quantity, fulfilment, and retry data.
  Migration `030_business_lifecycle` adds canonical Buyer status and invoice
  version/revocation constraints. Migration `031_mail_transaction_events` adds
  idempotent useSend lifecycle-event storage for Super Admin operations. Migration
  `032_mail_transaction_correlation` adds sanitized correlation metadata and
  search indexes for the mail transaction log. Migration
  `033_catalog_category_refresh` replaces legacy catalog categories and
  reassigns existing products without an approved mapping to
  `GENERAL HOUSEHOLDS`.
- Database pool acquisition/connect/command and readiness checks have explicit
  time limits; object storage has bounded SDK timeouts and attempts.
- FastAPI errors preserve compatible `detail` and add `code`, safe `message`,
  and `request_id`; correlation headers are returned to clients.
- Liveness is process-only. Readiness performs bounded PostgreSQL and auth
  checks and includes safe release metadata.
- Three production worker services partition eleven supervised loops by
  `WORKER_GROUP`: `notification` (outbox, campaign fan-out), `media`
  (product-image, image-variants, media, invoice-object-cleanup), and
  `maintenance` (staged-upload, reservation-expiry, mail-transaction-retention,
  catalog-analytics retention, feedback-artifact cleanup). `core` combines
  notification and maintenance as a one-release local compatibility role. The
  FastAPI lifespan separately starts the notification LISTEN/SSE listener.
  Email/SMS use lock-safe claims, ten-minute stale
  recovery, 15–300 second exponential delays, and a five-attempt terminal state.
- Provider delivery keys are checked at the auth boundary; accepted-delivery
  metrics exclude recipient, body, and OTP content. Signed useSend lifecycle
  callbacks retain operational metadata but never message bodies, OTP values,
  webhook secrets, IP addresses, or user-agent data.
- FastAPI disposes its engine, the worker cancels supervised tasks, and the auth
  service closes HTTP and drains its pool with a bounded forced-exit fallback.
- Every SPA root uses the shared localized ErrorBoundary with a safe client
  reference and reload action; shared API errors retain server request IDs.
- `pnpm run diagnose --` provides constrained, read-only, redacted release,
  health, migration, order/job, and focused-log diagnostics without reading
  `.env`.

## API model

The generated [OpenAPI document](../openapi.json) is route authority and
`packages/shared/src/api/generated.ts` is its generated TypeScript consumer.
The [API guide](../API.md) is the human companion.

As a dated generated-contract fact, the 2026-08-20 OpenAPI file at commit
`b93342edc0ed` contains **76 paths and 87 HTTP operations**. It includes the
bounded Super Admin cockpit summary and provider-accepted communication usage
endpoints. Recompute these counts after route changes; do not treat them as a
fixed architecture invariant.

## Test and release model

`pnpm run test` covers backend non-integration, shared, the three SPAs, and auth.
Separate gates cover coverage, PostgreSQL integration, isolated Playwright E2E,
and backup/restore. `pnpm run test:ci` is the complete local release gate.
State-mutating E2E journeys run once against the isolated database; responsive
checks repeat across requested browser/device profiles.

GitHub CI checks out the exact event SHA on `alphatrade-ci` and runs
unit/typecheck/build/documentation/API/Compose checks in `Repository checks`,
then the `@navigation` Playwright regression suite in a second
`Navigation regression gate` job. After a successful
`main` push Release Gate run, CD checks out that exact successful SHA on
`alphatrade-prod`. The deploy wrapper validates and builds in staging before
live mutation, snapshots the previous source, activates with `rsync`, verifies
health/public routes, and automatically restores/rebuilds the prior source
snapshot after a failed post-activation gate. Database downgrade is not
automatic.

## Confidence and unresolved facts

Source-confirmed: routing, modular boundaries, auth policy, order lifecycle,
inventory timing, migration head/constraints, worker/retry behavior, stable
errors, readiness, ErrorBoundary roots, auth shutdown, safe diagnostics,
generated contract at the dated snapshot, test topology, and exact-SHA CI/CD
with automatic source rollback.

Runtime-only or unresolved:

- the deployed `enable_inventory` value;
- external provider delivery after acceptance;
- a runtime writer/cadence for `retention_snapshots` beyond seed data;
- fidelity of DOT/SVG labels until those assets receive a separately authorized
  regeneration.

For detail, use the [architecture understanding](architecture-understanding.md),
[evidence index](system-model.evidence.md), [living checks](living-architecture-checks.md),
[regeneration procedure](regeneration-summary.md), and
[reliability contract](../RELIABILITY.md).
