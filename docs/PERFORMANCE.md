# Performance architecture and operating contract

> Documentation map: [README](./README.md)
> **Last code audit:** 2026-09-03
> **Backend migration head:** `077_facebook_publication_history`

This document records the production performance controls implemented for the
single-VPS AlphaTrade deployment. Performance claims require measurements from
production-like data; source review and successful builds are not latency
evidence. The phase-by-phase evidence ledger is owned by the
[implementation matrix](./PERFORMANCE_IMPLEMENTATION_MATRIX.md).

## CI/CD critical path

The measured pre-change baseline was recorded from successful GitHub runs for
commit `8a7fc72740489db9628c9aa663015dbfe8827d78` on 2026-08-28:

| Stage              |     Duration | Evidence                                   |
| ------------------ | -----------: | ------------------------------------------ |
| Fast CI            |        2m11s | Run `33206416368`                          |
| Release Gate       |       10m28s | Run `33206416360`                          |
| Blocking E2E       |        5m29s | Release Gate job timing                    |
| Integration        |        2m54s | Release Gate job timing; tests were 3.5s   |
| Quarantine         |     about 3m | Warn-only job; no quarantine tests matched |
| Production CD      |        1m53s | Run `33207193069`                          |
| Push to production | about 12m31s | Push through CD completion                 |

The current implementation runs quality/build, coverage, PostgreSQL
integration, and blocking E2E as independent Release Gate jobs, moves
quarantine to scheduled/manual execution, and retains reusable images and
BuildKit layers between jobs. A post-change GitHub run is required before
claiming a measured reduction; local validation alone is not timing evidence.

## Database budget and indexes

Budgets are stated as persistent plus overflow, matching SQLAlchemy semantics:
`DATABASE_POOL_SIZE` is the kept-alive connection count and
`DATABASE_MAX_OVERFLOW` is additional temporary capacity above it. The production
API runs four uvicorn processes at `5 + 3` each, the notification, media, and
maintenance workers each use `2 + 1`, and auth-service caps its `pg` pool at a
single `max` of 8 through `AUTH_DATABASE_POOL_MAX`.

| Consumer             | Persistent |   Peak |
| -------------------- | ---------: | -----: |
| API — 4 processes    |         20 |     32 |
| Workers — 3 services |          6 |      9 |
| auth-service         |          8 |      8 |
| **Configured total** |         34 | **49** |

The 49 figure is the configured peak that only appears under load, not typical
usage; the persistent steady state is 34. Engine connections use LIFO reuse
(`pool_use_lifo`), `pool_pre_ping`, and `pool_recycle=1800`, so an idle
connection is recycled after 30 minutes instead of being dropped by the server.
The peak leaves PostgreSQL headroom for migrations and operator sessions.

Migration `038_performance_hot_path_indexes` adds concurrent composite and
partial indexes for order pagination, buyer/status filters, reservation expiry,
order relations, idempotency cleanup, outbox due/stale claims, media queues,
invoice cache claims, media URL synchronization, and the exact Admin order
search expression. Existing indexes remain until `pg_stat_user_indexes`
confirms they are redundant after a normal traffic cycle. Migration 039 adds
outbox claim ownership, migration 040 adds durable campaign fan-out, and the
migration 041 adds responsive-image metadata and cleanup; migration 042 adds
restart-safe Gemini Batch API references and cost controls; migration 043 adds
durable MAI request throttling and requester ownership; migration 044 adds
durable requested/provider/executed image-model provenance
and verification status; migration 045 adds generation-aware
queue fencing, persisted execution specifications and source checksums,
candidate/approved media projections, durable cleanup guards, immutable-key
verification, and worker heartbeat telemetry.

Migration `057_index_hygiene` drops three indexes that are structurally
redundant, so it does not wait for usage statistics:
`ix_orders_order_number` and `ix_products_sku` duplicate the unique indexes on
the same columns, and `ix_orders_buyer_date` is a key prefix of
`ix_orders_buyer_created_id`. Before dropping anything it refuses any named
index that is unique, backs a constraint, or is not a key prefix of another
valid btree index. It also adds `(created_at DESC, id DESC)` indexes on
`audit_events` and `auth_audit_logs`, which the Super Admin audit view reads
newest first.

## API and query controls

- `GET /api/v1/buyer/dashboard` is the lean Buyer bootstrap. Catalog products
  are loaded only by the canonical cursor endpoint `GET /api/v1/catalog/v2`.
- Catalog continuation requests default `include_facets` to false, avoiding
  repeated exact totals/facets. Clients preserve first-page metadata.
- Media synchronization, business-content updates, and invoice cache workers
  batch their database reads rather than querying per row.
- Order collection relationships use explicit `lazy="raise"`; callers must
  select the required collections deliberately.
- Active invoice cache objects are served after ownership/token validation;
  dynamic rendering remains the availability fallback.
- Public business content uses ETag validation and a 60-second shared-cache
  window with five-minute stale-while-revalidate.

## Worker and provider isolation

Production runs separate `notification`, `media`, and `maintenance` worker
groups. Notifications own outboxes and campaign fan-out; media owns image/media
jobs, image variants, and invoice rendering; maintenance owns expiry and
retention work. `WORKER_GROUP=core` combines notification and maintenance and
remains a one-release compatibility role for local operators, so a cleanup
failure cannot stop provider delivery in production. Pillow
and PDF processing execute through a bounded media CPU executor outside the
event loop. Email and SMS delivery use separate bounded concurrency limits
(default four) with one database session per claimed delivery. Provider I/O
remains outside claim transactions and retains ownership-token finalization,
stale-claim recovery, and idempotency keys.

Process-owned HTTP clients reuse bounded keep-alive pools for auth, mail, SMS,
JWKS, and media downloads. They are closed during graceful shutdown.

## Frontend and asset budgets

Buyer dashboard/drawers, Admin sections/tools, and Super Admin panels load on
demand behind focused Suspense boundaries. Vite separates React, icons, auth,
localization, and general vendor code. `pnpm run check:bundle-size` enforces:

- Buyer entry JavaScript at or below 220 KiB gzip.
- Admin and Super Admin entry JavaScript at or below 250 KiB gzip.
- No emitted JavaScript chunk above 500 KiB raw.

The shared brand component renders its inline SVG instead of loading oversized
raster logos. Product images retain lazy loading and `content-visibility`.
The media worker generates immutable 320, 640, and 960-pixel AVIF and WebP
variants, and cards expose them through AVIF-first `picture`, `srcset`, and
`sizes`. Public CDN image responses include WebP, AVIF, and SVG and are
immutable for one year. Private
feedback and invoice access remains authenticated and uncacheable.

## Measurement and acceptance

Before and after a performance release, record the top
`pg_stat_statements`, active/pool connections, query plans for catalog/order
searches, queue depth and oldest age, provider latency, worker event-loop lag,
route transfer size, LCP, INP, and CLS. Use the same data volume and traffic
profile for comparison.

Target acceptance remains: database ceiling at most 50, warm catalog page at
most four SQL statements, cold page at most seven, constant media-sync query
count, no duplicate outbox delivery, 30% lower catalog/dashboard p95 latency,
LCP at most 2.5 seconds, INP at most 200 milliseconds, and CLS at most 0.1.

Release the migration/pool budget, API changes, worker split, and frontend
chunks as separately reversible stages. Do not add Redis, PgBouncer, a paid
image service, or PostgreSQL memory changes without live evidence.

## Evidence-gated follow-up

Existing order pages remain bounded and page-based for compatibility; cursor
variants are deferred until production plans show offset depth is material.
Redis, PgBouncer, locale-dictionary splitting, and dynamic request-time image
resizing remain intentionally excluded. The responsive-image backfill is
worker-driven and must be monitored for storage growth.

The 30 percent latency target and Core Web Vitals targets remain rollout
acceptance checks. They are not claimed by this source-only implementation and
must be measured with production-like data before and after release.

## Historical local verification evidence

The implementation below was verified on 2026-08-27 against source baseline
`8f65144900e6204dced0cb792261eaa5e4514e81`:

- At that time, `pnpm run check:docs` passed with migration head
  `044_image_model_provenance`.
- `pnpm run check:api-contract` confirmed generated TypeScript matches the
  checked-in OpenAPI document.
- `pnpm run test:ci` passed, including all production builds, incident-bridge
  tests, changed-line coverage at 81%, 52 PostgreSQL integration tests, and 158
  Playwright journeys.
- The isolated migration test upgraded from an empty database through 041,
  downgraded through 038 to 037, and upgraded to 041 again.
- Production builds measured entry chunks at 99,339 bytes gzip for Buyer,
  97,690 for Admin, and 91,926 for Super Admin; every emitted JavaScript chunk
  remained below 500,000 raw bytes.
- The production Python image generated both AVIF and WebP derivatives in a
  container-level codec smoke test.

These are compatibility and implementation results, not proof of the p95 or
Core Web Vitals targets. Those remain production-like rollout measurements.
