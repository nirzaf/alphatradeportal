# Performance remediation implementation matrix

> Documentation map: [README](./README.md)
> Governing implementation brief: user-approved performance remediation plan
> Baseline source commit: `8f65144900e6204dced0cb792261eaa5e4514e81`

This is the live requirement and evidence ledger for the end-to-end performance
remediation. A green build proves compatibility, not that latency or throughput
targets have been achieved. Rows remain **Partial** until both implementation
and the required regression evidence exist.

| Phase | Scope | Current state | Evidence already present | Remaining acceptance work |
| --- | --- | --- | --- | --- |
| 0 | Repository discovery and baseline | Measurement pending | Source baseline and pre-change bundle sizes are recorded; the working tree was inventoried before edits | Capture production-like SQL, pool, queue, transfer, load-test, and Core Web Vitals baselines without exposing sensitive data |
| 1 | Remove duplicate Buyer bootstrap | Implemented | Buyer uses `GET /api/v1/buyer/dashboard`; catalog remains owned by `/catalog/v2`; compatibility `/portal` remains | Production-like latency measurement only |
| 2 | Reduce catalog fan-out and payload | Implemented | Continuations omit facets; category/best-seller caches are bounded, single-flight, and defensively copied; aggregate and price facets share one statement; list descriptions are detail-hydrated | Production query-plan and p95 measurement only |
| 3 | Remove N+1 patterns | Implemented | Media synchronization, invoice claims, and business-content writes use batched reads; order collections use `lazy="raise"`; constant-query tests cover media and invoice batches | Production query-plan observation only |
| 4 | Reporting and retention aggregation | Implemented | Admin buyers use a page-scoped grouped order aggregate; retention moved to a bounded paginated endpoint | Production plan/latency observation only |
| 5 | Query-shaped indexes | Implemented | Migration 038 adds concurrent indexes matching order, queue, media, idempotency, reservation, relation, and Admin-search predicates; fresh-schema integration migration passes through head 042 | Observe `pg_stat_user_indexes` for a normal traffic cycle before removing older indexes |
| 6 | PostgreSQL connection budget and telemetry | Implemented | API, three worker classes, and auth-service have explicit pools and `application_name`; pool wait/timeout and slow-query telemetry are bounded; production ceiling is 49 | Validate live connection and pool-wait telemetry after rollout |
| 7 | Worker class isolation | Implemented | Notification, media, and maintenance workers have independent loop ownership, pools, memory limits, and restart boundaries | Production saturation observation only |
| 8 | CPU work outside the event loop | Implemented | Pillow/PDF work uses the bounded media CPU executor; media work is process-separated from delivery and maintenance loops | Production event-loop lag measurement only |
| 9 | Outbox claim/send/finalize | Implemented | `SKIP LOCKED`, persisted ownership tokens, provider I/O outside transactions, bounded concurrency, conditional short finalization, retry, and stale recovery are covered by unit/integration tests | Provider-quota tuning from live latency only |
| 10 | Durable promotional campaign fan-out | Implemented | Migration 040 adds durable jobs/recipients; the API returns `202`; keyset batches, deduplication, leases, progress, retries, and resumability are integration-tested | Production throughput observation only |
| 11 | Third-party connection reuse | Implemented | FastAPI dependencies share bounded process-owned clients; auth provider transports use persistent agents/pools; shutdown closes shared clients | Production connection/latency observation only |
| 12 | Multi-tier application caching | Implemented | Bounded L1 caches provide per-key single-flight, defensive copies, TTLs, and invalidation; public business content uses ETag and shared cache controls; operational settings bypass presentation caches | Multi-host/distributed cache remains intentionally out of scope |
| 13 | JWKS resilience | Implemented | ETag/304, refresh locking, bounded unknown-`kid` negative caching, stale-if-error, defensive copies, and structured outcomes are tested | Production rotation/outage observation only |
| 14 | HTTP transport and cache policy | Implemented | Nginx gzip/static policies cover both listeners, HTML revalidates, immutable media varies on `Accept`, and private invoice/feedback routes remain no-store | Verify Cloudflare Brotli/cache behavior after rollout |
| 15 | React/Vite route splitting | Implemented | Navigation panels and heavy tools are lazy, likely routes prefetch on intent, feedback capture stays dynamic, and CI enforces entry/chunk budgets | Route-level production transfer traces only |
| 16 | React state and render isolation | Implemented | Product cards are memoized; favorites use a memoized set; cart selectors isolate item subscriptions; search remains debounced and abortable | Browser profiler confirmation under production-like catalog size |
| 17 | Responsive immutable image derivatives | Implemented | Migration 041 persists typed derivative metadata and durable cleanup; the media worker generates 320/640/960 AVIF and WebP variants under immutable keys; cards render AVIF-first `picture/srcset/sizes`; production-container codec smoke passed | Existing-image backfill duration and object-storage growth must be measured during rollout |
| 18 | Gemini image-processing cost controls | Implemented | Migration 042 persists provider batch references; Flash Lite 1K is the default; asynchronous enhancement jobs use durable Gemini Batch submission/polling; model inputs are bounded to 1024px WebP; synchronous standard-model processing remains an explicit rollback path | Confirm provider acceptance and compare billed image cost and completion latency after rollout |

## Evidence policy

- **Implemented** means the checked-out code and focused automated tests satisfy
  the phase's functional requirements.
- **Measured** is reserved for a repeatable production-like observation with the
  same data and traffic profile before and after the change.
- Expected improvements remain hypotheses until the acceptance measurements in
  [Performance](./PERFORMANCE.md) have been captured.
- Local release evidence: changed-line coverage 83%, PostgreSQL integration
  52/52, Playwright 158/158, and all three entry chunks below their gzip budget.
- No production deployment is part of this implementation task.
