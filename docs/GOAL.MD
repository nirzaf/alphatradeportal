Act as a Principal Software Engineer, Database Performance Specialist, and Production Reliability Engineer.

Repository:
https://github.com/nirzaf/AlphaTradeBuyersPortal.git

Target branch:
main

Objective:
Implement the full performance-optimization program described below across the FastAPI backend, PostgreSQL/SQLAlchemy data layer, background workers, auth-service integrations, Nginx/API transport, and all React/Vite frontends.

CRITICAL: Another coding agent has already worked on performance optimizations.

You MUST NOT assume any optimization is still missing.

Before implementing each individual optimization:

1. Inspect the latest repository state.
2. Inspect uncommitted and staged changes.
3. Search the current codebase for an existing implementation.
4. Inspect recent commits that may have implemented or partially implemented it.
5. Check migrations, tests, configuration, documentation, and deployment files.
6. Classify the optimization as:
   - COMPLETE
   - PARTIALLY COMPLETE
   - NOT IMPLEMENTED
   - SUPERSEDED BY A BETTER IMPLEMENTATION
   - NOT APPLICABLE, with evidence
7. Implement only the missing or incomplete parts.
8. Do not duplicate indexes, migrations, caches, endpoints, worker loops, dependencies, or configuration.
9. Do not replace a correct existing implementation merely because it differs from the suggestions below.
10. Preserve and build upon valid work already performed by another agent.

The optimization list defines required outcomes, not mandatory implementation details. You have engineering freedom to use a safer, simpler, more maintainable, or more effective solution when supported by the current codebase. Consolidate related work where appropriate. Do not follow a suggested code snippet blindly when the present architecture supports a better design.

Do not merely produce a review or plan. Inspect, implement, test, benchmark where possible, and leave the repository in a production-ready state.

======================================================================
NON-NEGOTIABLE SAFETY AND COMPATIBILITY RULES
======================================================================

1. Preserve all existing features and behavior

The following must continue to work:

- Buyer authentication and onboarding.
- Admin and Super Admin authentication, MFA, and step-up authorization.
- Buyer catalog browsing, multilingual search, filtering, sorting, favorites, product details, and pagination.
- Shopping cart and order submission.
- Idempotent order creation.
- Inventory reservation behavior when inventory is enabled.
- Admin order approval, rejection, alteration, fulfillment, shipment, and invoice flows.
- Buyer management and account status transitions.
- Product/category CRUD.
- Product image upload, staging, cleanup, and enhancement.
- Media library and media enhancement.
- Email and SMS outboxes.
- Feedback submission, diagnostics, screenshot processing, notification, and cleanup.
- Business-content management and promotional broadcasts.
- Retention, reporting, analytics, health checks, monitoring, auditing, and recovery functions.
- Existing API compatibility unless a safe compatibility layer and migration are included.
- All three React portals.
- Existing security protections, data redaction, rate limits, audit trails, and authorization checks.

2. Never discard another agent’s work

Before changing anything, run and inspect:

- `git status --short`
- `git diff`
- `git diff --cached`
- `git log --oneline --decorate -n 30`
- `git branch --show-current`
- `git rev-parse HEAD`
- `git fetch origin`
- Compare the local branch with `origin/main`.

Do not run destructive cleanup commands such as:

- `git reset --hard`
- `git clean -fd`
- force checkout over modified files
- rebases that discard local changes
- migration deletion or rewriting without proving it is safe

Preserve unrelated local modifications. If another agent has partially changed a file, integrate carefully instead of overwriting the entire file.

3. Do not perform unsafe external actions

Do not:

- Deploy to production.
- invoke real email/SMS/AI providers for testing,
- mutate real third-party production systems,
- expose or print secrets,
- modify any co-located unrelated project,
- modify the `l4l` project if it exists,
- run destructive database operations against a non-disposable database.

Use mocks, stubs, local containers, and test credentials.

4. Do not claim success without evidence

Never report a test, benchmark, coverage number, SQL query count, bundle size, performance improvement, or migration result unless you actually ran the relevant command and captured the result.

If a command cannot run because of missing infrastructure or credentials, report exactly:

- the command attempted,
- why it could not run,
- what was validated instead,
- what remains unverified.

5. Keep changes reviewable

Prefer small, cohesive implementation steps. After each optimization or tightly related optimization group:

- inspect the diff,
- run focused tests,
- fix all failures,
- run formatting/type checking relevant to the changed files,
- only then continue.

Do not allow failures to accumulate until the end.

======================================================================
PHASE 0 — REPOSITORY DISCOVERY AND BASELINE
======================================================================

Before editing code:

1. Read all repository-specific instructions, including:

- `AGENTS.md`
- README files
- test documentation
- architecture documentation
- migration conventions
- frontend package scripts
- CI/CD workflows
- production Compose and Nginx configuration

2. Record:

- `BASE_SHA`
- active branch
- local modifications
- ahead/behind status versus `origin/main`
- relevant recent optimization commits

3. Inventory the major components:

- `backend/`
- `auth-service/`
- `buyers-frontend/`
- `admin-frontend/`
- `super-admin-frontend/`
- `packages/shared/`
- `nginx/`
- database migrations
- worker entrypoints
- Docker Compose files
- test suites and scripts

4. Build an Optimization Status Matrix before making changes.

Use this structure:

| ID | Optimization | Status | Existing evidence | Missing work | Proposed action |
|----|--------------|--------|-------------------|--------------|-----------------|

Every optimization listed later in this prompt must appear in the matrix.

5. Establish a baseline where practical:

- Existing backend test results.
- Existing auth-service test results.
- Existing frontend type checks, tests, and builds.
- Current Vite chunk sizes from actual builds.
- Current SQL/query-count tests if present.
- Existing benchmarks if present.
- Current migration head.
- Docker Compose configuration validation.
- PostgreSQL `EXPLAIN` only when a local disposable PostgreSQL database with representative seed data is available.

Do not block all implementation solely because a full production-like benchmark environment is unavailable. Continue with code-level fixes and testable guarantees, while clearly separating measured results from expected results.

======================================================================
PHASE 1 — REMOVE THE DUPLICATE BUYER PORTAL CATALOG BOOTSTRAP
======================================================================

Required outcome:

The buyer portal bootstrap must no longer load or serialize up to 1,000 products while the catalog also independently uses cursor pagination.

Inspect at minimum:

- `backend/app/modules/reporting/portal_router.py`
- reporting response schemas
- `packages/shared/src/hooks/usePortalData.ts`
- `buyers-frontend/src/App.tsx`
- `packages/shared/src/api/catalog.ts`
- buyer dashboard/order consumers

Before modifying:

- Verify whether another agent has already removed, reduced, split, or cached the product bootstrap.
- Verify whether a `/portal/summary`, equivalent endpoint, or role-specific response already exists.
- Verify whether frontend state has already been decoupled.

Implement the missing outcome using the safest current architecture:

- The portal shell/summary endpoint must contain only account-shell data, categories/localization, unread notification count, bounded recent orders, and role-relevant summary data.
- Buyer products must come from the cursor-paginated catalog endpoint.
- Admin catalog data must continue to come from the existing server-paginated admin catalog endpoints.
- Detailed retention/reporting data must not be computed during every generic portal bootstrap.
- Product deep links must continue to work by fetching a product detail when it is not locally cached.
- Cart behavior must continue to work for currently loaded and persisted product IDs.
- Maintain backward compatibility if any internal client still consumes the old response shape.
- Remove duplicate client normalization and unnecessary duplicate product state where safe.

Add regression tests proving:

- Buyer portal bootstrap does not execute a product-list query.
- Admin portal bootstrap behavior remains correct.
- Catalog browsing still loads data.
- Product deep links still resolve.
- Cart and buyer dashboard behavior remain intact.
- Role-specific portal responses do not leak unauthorized data.

======================================================================
PHASE 2 — REDUCE CATALOG QUERY FAN-OUT AND PAYLOAD SIZE
======================================================================

Inspect at minimum:

- `backend/app/modules/catalog/service.py`
- catalog models
- catalog routers
- catalog response schemas
- product image/enhancement relationships
- catalog migrations
- `packages/shared/src/api/catalog.ts`
- `buyers-frontend/src/components/catalog/CatalogView.tsx`
- product-card and detail components

First determine what another agent has already implemented.

Required outcomes:

1. Product page query efficiency

- Keep `selectinload` for one-to-many collections where it prevents row multiplication.
- Prefer `joinedload` for one-to-one/scalar relationships where it safely reduces a round trip.
- Do not join a large collection into the product query.
- Avoid accidental lazy-loading.

A likely safe loader pattern is:

`selectinload(Product.images).joinedload(ProductImage.enhancement)`

Use it only after verifying the current relationship mapping and tests.

2. Metadata efficiency

- Do not recompute exact totals, category facets, stock facets, offer facets, price buckets, category localization, and best-seller aggregation on every subsequent cursor page.
- Later cursor pages should return product rows and pagination information without rerunning stable first-page metadata work.
- Preserve the frontend’s current facet state when subsequent responses omit metadata.
- Combine count queries where PostgreSQL can compute them in one filtered aggregate.

3. Slim list responses

- Create or use a card/list response that includes only data required by the catalog grid.
- Keep descriptions, complete image galleries, enhancement/job details, and other detail-only data in the product-detail endpoint.
- Preserve multilingual card fields and stock privacy rules.
- Avoid returning duplicate aliases such as both `products` and `items` indefinitely unless compatibility requires them.

4. Cursor endpoint consistency

- Make the cursor-based catalog contract canonical.
- Do not break existing callers.
- Remove incorrect deprecation markers or obsolete offset-based implementations only after verifying every internal caller.
- Provide a compatibility route if required.

5. Search expression consistency

- Ensure query predicates exactly match the FTS/trigram expression indexes.
- Remove redundant search arms that cannot use a matching index or add unnecessary planner complexity.
- Preserve English, Sinhala, Tamil, SKU, category, badge, and pack search behavior.

6. Best-seller/facet/category caching

- Add short-lived process-local caches when they materially reduce repeated work.
- Use single-flight locking to prevent cache stampedes.
- Add deterministic invalidation or a short bounded TTL.
- Do not introduce Redis solely for this task unless the repository already uses it or measured evidence justifies it.
- Do not cache personalized or security-sensitive data.

Tests must include:

- Cursor pagination correctness.
- No duplicate/missing products across pages.
- Every supported sort direction.
- Search across multilingual content.
- Category, offer, and stock filtering.
- Facet behavior on first and subsequent pages.
- Stock privacy behavior.
- Product-detail response completeness.
- Query-count regression tests if the test infrastructure supports them.

======================================================================
PHASE 3 — N+1 PREVENTION AND DATA-ACCESS GUARDRAILS
======================================================================

Do not assume there are confirmed N+1 bugs merely because relationships exist.

Audit every high-volume endpoint for actual ORM access patterns.

Required outcomes:

- Use the correct eager-loading strategy per relationship.
- Add `lazy="raise"` or `raise_on_sql` selectively in tests/development where it can catch accidental lazy loads without breaking valid production flows.
- Add query-count tests around critical endpoints when practical.
- Avoid over-eager loading fields or nested collections that are not serialized.
- Avoid database-side N+1 patterns, including correlated subqueries repeated for every result row.

Candidate query-count targets should be treated as goals and verified against the final architecture rather than blindly enforced:

- Subsequent catalog cursor page: approximately 2 SQL statements.
- Portal summary: bounded SQL count and zero product-list queries.
- Admin list pages: a bounded number of aggregate statements independent of page row count.

======================================================================
PHASE 4 — ADMIN REPORTING AND BUYER AGGREGATION
======================================================================

Inspect at minimum:

- `backend/app/modules/reporting/admin_buyers_router.py`
- `backend/app/modules/reporting/portal_router.py`
- reporting models and schemas
- admin frontend API consumers
- retention and analytics workers

Required outcomes:

1. Buyer list aggregation

- Remove correlated order aggregate subqueries that repeat per buyer when a grouped page-scoped aggregate is more efficient.
- Page buyers first, then aggregate orders for only those buyer IDs.
- Preserve search, status filter, spend, order count, and last-active semantics.
- Preserve response shape unless all callers are safely migrated.

2. Retention/reporting

- Remove unbounded buyer-retention calculations from generic portal bootstrap.
- Add or use a dedicated paginated reporting endpoint.
- Prefer an existing or new daily rollup/read model when raw order-history aggregation is repeatedly expensive.
- Make rollup updates idempotent.
- Add backfill support for disposable/local environments.
- Avoid a large irreversible migration without tests and clear rollback behavior.

3. Pagination

- Retain bounded page sizes.
- Consider keyset pagination for deep administrative lists when appropriate.
- Do not introduce cursor pagination merely for stylistic consistency on small bounded datasets.

Tests must prove:

- Buyer totals and spend match existing behavior.
- Search and status filters remain correct.
- Retention values remain semantically consistent.
- Pagination does not duplicate or omit rows.
- Admin authorization remains enforced.

======================================================================
PHASE 5 — QUERY-SHAPED POSTGRESQL INDEXES
======================================================================

Do not blindly add every suggested index.

Before creating an index:

1. Search all migrations and model-declared indexes.
2. Verify it does not already exist under another name.
3. Verify the current query predicate/order matches the index.
4. Use `EXPLAIN (ANALYZE, BUFFERS)` against a disposable representative PostgreSQL database when available.
5. Consider index write cost and storage cost.
6. Prefer partial indexes for stable low-cardinality filters such as `active`, `pending`, or `processing` when appropriate.
7. Use `CREATE INDEX CONCURRENTLY` where the project’s Alembic conventions and PostgreSQL deployment support it.
8. Use Alembic autocommit blocks for concurrent index creation.
9. Provide a safe downgrade.
10. Do not modify or delete previously deployed migrations.

Investigate, but do not automatically create, indexes for:

- Active product category + catalog default sort.
- Admin orders by status + created time + stable ID.
- Admin order concatenated trigram search.
- Active buyer status + created time.
- Product-category localized trigram search.
- Email/SMS pending outbox dispatch ordering.
- Email/SMS processing lease recovery.
- Any new rollup/read-model access path.

Ensure SQL predicates exactly match expression indexes.

For count subqueries, remove unnecessary ordering before counting.

Add migration tests or integration checks confirming:

- Upgrade succeeds.
- Downgrade succeeds where the project tests downgrades.
- Index names are unique.
- Existing schemas remain intact.

======================================================================
PHASE 6 — EXPLICIT DATABASE CONNECTION BUDGET
======================================================================

Inspect:

- FastAPI SQLAlchemy engine configuration.
- Worker engine configuration.
- Auth-service `pg` pool.
- API worker counts.
- Docker Compose production service count.
- PostgreSQL `max_connections`.
- Health checks, migrations, and operational tools.

Required outcomes:

- Define an explicit connection budget across all application processes.
- Do not allow process multiplication to silently exceed PostgreSQL capacity.
- Configure API, notification worker, media worker, maintenance worker, and auth service separately when they have different concurrency needs.
- Reserve capacity for migrations, monitoring, health checks, and emergency operator sessions.
- Add distinct PostgreSQL `application_name` values per service.
- Preserve pool pre-ping, timeouts, and asyncpg command/connect timeouts.
- Avoid making the pool too small without load evidence.
- Do not introduce PgBouncer unless measured connection pressure justifies it.
- If PgBouncer is introduced, test asyncpg prepared-statement compatibility and transaction-pooling behavior.

Add metrics/logging for:

- pool checked-out count,
- pool size,
- overflow,
- pool timeout,
- connection acquisition latency,
- database timeouts,
- PostgreSQL connections grouped by application name.

Document the connection-budget calculation in the production configuration or operations documentation.

======================================================================
PHASE 7 — SPLIT BACKGROUND WORKER CLASSES
======================================================================

Inspect:

- `backend/app/worker.py`
- production Compose worker services
- every worker loop
- shared database engine/session behavior

Required outcome:

Separate latency-sensitive notification work from CPU-heavy media work and routine maintenance work.

A reasonable grouping is:

- notification worker,
- media/image worker,
- maintenance/cleanup worker.

However, use a different grouping if the current implementation supports a better separation.

Requirements:

- Existing durable PostgreSQL queues remain authoritative.
- Worker processes must have independent restart/resource/database-pool settings.
- Do not introduce Celery/Redis merely to split processes.
- Preserve graceful cancellation.
- Dispose database engines on shutdown.
- Ensure one failing worker class cannot stop unrelated worker classes.
- Preserve every existing cleanup and recurring job.
- Add tests for worker-role selection and invalid role handling.
- Validate production Compose configuration.

======================================================================
PHASE 8 — REMOVE EVENT-LOOP-BLOCKING CPU WORK
======================================================================

Audit all async functions for direct CPU-heavy or synchronous operations:

- Pillow decode/verify/resize/convert/WebP/AVIF encode.
- ReportLab PDF generation.
- large hashing or canonicalization work.
- synchronous SDK calls.
- synchronous S3/boto calls.
- file-system work.
- large compression or serialization work.

Inspect at minimum:

- `backend/app/platform/storage/image_processing.py`
- catalog image enhancement
- media enhancement
- feedback screenshot canonicalization
- product uploads
- invoice generation and invoice caching
- object-storage helpers

Required outcomes:

- No significant Pillow encode/decode work runs directly on a FastAPI or worker event loop.
- No boto3 operation runs directly on the event loop.
- No synchronous Gemini/AI SDK call runs directly on the event loop.
- PDF generation remains offloaded.
- Consolidate duplicated image-processing implementations.
- Use a bounded thread or process executor.
- Do not create unbounded parallel image conversions.
- Bound image dimensions, compressed size, decoded pixel count, and concurrency.
- Preserve existing image security checks and decompression-bomb handling.
- Ensure memory use remains bounded under concurrent uploads.

Use a process pool only when it improves isolation/throughput and remains safe for the deployment environment. A bounded thread pool is acceptable when the native library releases the GIL and measured behavior is satisfactory.

Tests must cover:

- valid and invalid formats,
- decompression-bomb rejection,
- corrupt/truncated image rejection,
- upload size/dimension limits,
- worker cancellation,
- conversion failures,
- storage failures,
- cleanup compensation.

======================================================================
PHASE 9 — OUTBOX CLAIM, SEND, AND FINALIZE REFACTOR
======================================================================

Inspect the current email and SMS outbox implementation before changing it.

Preserve the existing good properties if already present:

- transactional enqueueing,
- idempotency/delivery keys,
- retry counters,
- exponential backoff,
- stale-processing recovery,
- `FOR UPDATE SKIP LOCKED`,
- audit/observability context,
- safe error redaction.

Required outcomes:

1. Claim phase

- Claim a bounded batch in a short transaction.
- Return immutable delivery payloads.
- Commit and release the database connection before waiting on external providers.

2. Delivery phase

- Deliver with bounded provider-specific concurrency.
- Use separate email and SMS limits.
- Respect provider timeouts and rate limits.
- Do not hold a database session/connection during provider network I/O.

3. Finalization phase

- Open a short transaction to finalize success or failure.
- Guard finalization using row ID, expected processing status, and claim identity/timestamp/token.
- Do not allow a stale worker to finalize a row reclaimed by another worker.

4. Queue scheduling

- Normalize `next_attempt_at` for pending rows.
- Use a query/index shape that avoids `next_attempt_at IS NULL OR ...` when safe.
- Add partial dispatch and processing-lease indexes only when missing.

5. Polling

- Immediately process another batch while the previous claim returned work.
- Back off gradually when the queue is empty.
- Optionally use PostgreSQL `LISTEN/NOTIFY` only as a wake-up signal; the table remains the source of truth.

6. Backlog metrics

- Replace multiple independent count queries with filtered aggregates where practical.
- Do not query all backlog counts after every tiny batch.
- Export queue depth, oldest pending age, retry count, provider latency, success/failure, and claim-to-send latency.

Tests must include:

- two workers claiming concurrently with no duplicate claim,
- successful delivery,
- retryable failure,
- terminal failure,
- stale claim recovery,
- provider timeout,
- claim ownership protection,
- idempotency-key preservation,
- email and SMS concurrency bounds,
- cancellation and restart behavior.

======================================================================
PHASE 10 — MOVE PROMOTIONAL CAMPAIGN FAN-OUT OUT OF HTTP REQUESTS
======================================================================

Inspect whether another agent has already introduced a campaign job or batched fan-out.

Required outcome:

- Admin HTTP request creates a durable campaign job and returns promptly, preferably `202 Accepted`.
- A worker processes active buyers in bounded keyset-paginated batches.
- Bulk insert notifications and email/SMS outbox records using efficient SQLAlchemy Core or equivalent batch operations.
- Commit progress after every bounded batch.
- Store a resumable cursor such as `last_buyer_id`.
- Ensure the job is idempotent and safe to resume after a worker restart.
- Preserve audit data and frontend success feedback.
- Avoid duplicate notifications/messages if a job resumes.
- Preserve campaign localization and current channel rules.

Add job-status visibility if needed by the current admin UI.

======================================================================
PHASE 11 — THIRD-PARTY CLIENT AND PROVIDER EFFICIENCY
======================================================================

Inspect:

- auth-service mailer,
- SMS gateway,
- backend auth/JWKS calls,
- Gemini client usage,
- backend HTTP clients,
- object storage.

Required outcomes:

- Reuse HTTP connection pools instead of creating a new client for every call.
- Close shared clients during application/worker shutdown.
- Configure bounded SMTP pooling where appropriate.
- Preserve mail fallback-provider behavior.
- Preserve SMS timeout/cancellation behavior.
- Add bounded provider concurrency.
- Add circuit-breaker behavior only where it improves resilience without losing durable queue semantics.
- Circuit breakers must leave durable jobs retryable.
- Do not put Redis or another remote dependency in the token-verification hot path.
- Do not call real providers during tests.

Add metrics for provider latency, timeout, rate limiting, breaker state, and delivery outcome.

======================================================================
PHASE 12 — MULTI-TIER CACHING
======================================================================

First search for caches already implemented by another agent.

Implement only missing, justified caches.

Candidate process-local caches:

- runtime settings,
- public business content,
- active categories and localized category names,
- catalog facets,
- best-seller IDs,
- JWKS keys.

Requirements:

- Use single-flight locking.
- Use bounded TTLs.
- Return defensive copies for mutable values.
- Invalidate settings/content/category caches after successful writes.
- Use PostgreSQL notification only when immediate multi-process invalidation is necessary.
- Never cache decrypted secrets in shared caches.
- Never shared-cache personalized responses.
- Never cache authorization decisions longer than their security semantics allow.
- Do not add Redis unless multi-host cache consistency or measured load makes it necessary.

Public business content:

- Add an ETag or equivalent validator.
- Support `If-None-Match`.
- Use a safe short public cache lifetime.
- Ensure updates invalidate/revalidate promptly.

======================================================================
PHASE 13 — JWKS CACHE HARDENING
======================================================================

Preserve the existing valid JWKS cache and issuer/audience/signature checks.

Add only missing features:

- reusable HTTP client,
- ETag/conditional refresh,
- bounded negative cache for unknown `kid`,
- bounded stale-if-error grace for previously trusted known keys,
- refresh single-flight locking,
- refresh/error/cache-age metrics.

Security constraints:

- Never accept an unknown key from anywhere except the configured trusted JWKS URL.
- Never skip signature, issuer, audience, expiry, subject, or algorithm validation.
- Clear negative-key entries after a successful refresh.
- Bound stale-key use and document its duration.
- Keep authentication failure behavior stable.

======================================================================
PHASE 14 — API TRANSPORT, COMPRESSION, AND CACHE HEADERS
======================================================================

Inspect current Nginx and CDN/proxy behavior before changing it.

Required outcomes:

- Compress eligible HTML, CSS, JavaScript, JSON, SVG, and text responses at one layer.
- Do not double-compress at both Nginx and FastAPI.
- Do not dynamically compress already compressed image, PDF, archive, or video formats.
- Keep immutable one-year caching for content-hashed frontend assets.
- Make the SPA HTML shell revalidate rather than remain publicly stale after deployment.
- Preserve security headers, rate limiting, request IDs, and proxy behavior.
- Use `no-store` for authentication, privileged, or sensitive personalized responses.
- Do not shared-cache authenticated API responses.
- Keep upload buffering/timeouts appropriate for current upload semantics.
- Add `Vary` headers where required.

Validate the final Nginx configuration using the repository’s supported method or `nginx -t` in the built image/container.

======================================================================
PHASE 15 — REACT/VITE CODE SPLITTING
======================================================================

Audit all three applications:

- buyer portal,
- admin portal,
- Super Admin portal.

Search for work another agent may already have completed.

Required outcomes:

- Lazy-load major authenticated views.
- Lazy-load infrequently opened dialogs and operational panels.
- Admin portal must split dashboard sections rather than only wrapping one monolithic dashboard.
- Super Admin portal must split database, logs, audit, settings, communications, recovery, feedback, and other heavy panels.
- Preserve authentication gates and route behavior.
- Add appropriate `Suspense` fallbacks.
- Prefetch likely next sections on navigation hover/focus only where useful.
- Avoid excessive tiny chunks.
- Keep shared vendor chunking stable.
- Do not blindly place every dependency into a manual chunk.

Add an actual bundle-analysis step and CI/local bundle budget.

Suggested starting targets, to be adjusted using measured current output:

- initial JS per portal under approximately 200–250 KB gzip,
- operational section chunks under approximately 100 KB gzip where practical,
- no unexplained chunk increase above 10%.

Do not report these targets as achieved unless actual builds and size calculations confirm them.

Tests must verify:

- lazy sections render,
- loading states work,
- navigation works,
- authentication redirects work,
- dynamic import failures are handled reasonably,
- production builds succeed.

Do not re-enable a blocking E2E deployment gate unless explicitly required by the repository’s current policy. Local E2E execution is still expected when the environment supports it.

======================================================================
PHASE 16 — FRONTEND RENDER AND STATE OPTIMIZATION
======================================================================

Audit before modifying:

- `buyers-frontend/src/contexts/CartContext.tsx`
- catalog grid,
- product cards,
- favorites,
- drawers/modals,
- admin tables,
- Super Admin large panels

Required outcomes:

- Replace repeated linear product lookup with a memoized `Map` where beneficial.
- Avoid one large context causing every product card to rerender for an unrelated cart-line change.
- Split state/actions contexts or use selector-based subscriptions if it improves the existing architecture.
- Memoize provider values and stable callbacks.
- Memoize card components only after ensuring props are stable.
- Use a `Set` for repeated favorite membership checks.
- Preserve existing debouncing and abort-controller behavior.
- Preserve accessibility, focus behavior, and live-region announcements.
- Do not introduce virtualization on small, already paginated lists.
- Introduce windowing only when actual list size makes it beneficial.
- Preserve `content-visibility`, fixed image dimensions, lazy loading, and async image decoding when they are already correct.

Add render-focused tests where practical, but avoid brittle tests based on implementation details.

======================================================================
PHASE 17 — RESPONSIVE IMAGE DELIVERY
======================================================================

First determine whether responsive variants or a CDN transformation layer already exists.

Required outcome:

Product-card views should not download a single oversized image variant for every viewport.

Choose the best architecture available:

- pre-generated WebP/AVIF variants in background workers,
- an existing CDN image-transformation service,
- or another secure deterministic variant pipeline.

Requirements:

- Produce bounded card/detail sizes.
- Use immutable object names.
- Store variant metadata safely.
- Use `<picture>`, `srcset`, and `sizes`.
- Preserve product-detail image quality.
- Preserve original source images and enhancement approval semantics.
- Do not run expensive variant generation in the request path.
- Do not regenerate identical variants unnecessarily.
- Clean up obsolete derived variants.
- Preserve image failure fallback UI.
- Only prioritize the genuine LCP image, not every card.

Add tests for variant metadata, fallback behavior, cleanup, and frontend markup.

======================================================================
TESTING REQUIREMENT AFTER EVERY OPTIMIZATION
======================================================================

For every optimization or tightly coupled optimization group:

1. Write or update tests before or alongside the implementation.
2. Run the smallest relevant test suite immediately.
3. Run type checking/static checks for affected packages.
4. Inspect the diff.
5. Fix all regressions.
6. Record the exact commands and results in the implementation log.
7. Do not proceed while relevant tests are failing.

Examples of focused validation:

Backend Python change:

- affected pytest module
- related integration tests
- Python formatting/lint/type checks used by this repository

SQLAlchemy/migration change:

- migration upgrade
- integration tests using PostgreSQL
- query behavior tests
- downgrade test when supported
- schema-head check

Auth-service change:

- relevant Node tests
- TypeScript build/type check
- mail/SMS/JWKS unit tests

Buyer frontend change:

- relevant Vitest tests
- TypeScript check
- Vite production build

Admin frontend change:

- relevant tests
- TypeScript check
- Vite production build

Super Admin change:

- relevant tests
- TypeScript check
- Vite production build

Nginx/Compose change:

- Compose configuration validation
- Nginx configuration validation in the correct image/container
- health-routing tests where available

Worker change:

- worker unit tests
- concurrency/lease tests
- cancellation tests
- local worker startup smoke test

======================================================================
FINAL FULL VALIDATION
======================================================================

After all implementation steps, run the repository’s complete supported validation suite.

Discover the exact commands from the current repository rather than assuming command names.

At minimum, where supported, validate:

- Python unit tests.
- Python PostgreSQL integration tests.
- Auth-service tests and build/type checking.
- Shared-package tests and type checking.
- Buyer frontend tests, type checking, and production build.
- Admin frontend tests, type checking, and production build.
- Super Admin frontend tests, type checking, and production build.
- Migration head and upgrade.
- Docker Compose configuration.
- Nginx configuration.
- API/OpenAPI contract generation or validation.
- Local E2E suite when the required local environment is available.
- Performance/query-count tests added by this work.
- Bundle budget checks.
- Security-sensitive regression tests.

Do not modify CI merely to make failing tests disappear.

Do not:

- delete tests,
- weaken assertions,
- increase timeouts without evidence,
- lower coverage thresholds,
- skip suites,
- mark failures as expected,
- remove release safeguards,
- change production behavior solely to satisfy a test.

If an existing test is incorrect because the intended contract legitimately changed, update it only after documenting the contract change and preserving compatibility where required.

======================================================================
PERFORMANCE MEASUREMENT
======================================================================

Where practical, collect before-and-after evidence for:

- SQL statement count per critical endpoint.
- Catalog endpoint latency.
- Portal bootstrap payload size.
- Portal bootstrap query count.
- Admin buyer query plan.
- Outbox throughput and provider concurrency.
- Event-loop responsiveness during image work.
- Database connection budget.
- Vite chunk sizes.
- Image transferred bytes for representative mobile and desktop sizes.

Use repository-supported tools first.

For PostgreSQL, use a disposable representative database and:

`EXPLAIN (ANALYZE, BUFFERS, WAL, SETTINGS)`

Do not run `EXPLAIN ANALYZE` for mutating production queries.

Use `pg_stat_statements` documentation/configuration already present in the repository, but do not claim production measurements without production data.

Suggested performance goals are directional, not permission to break correctness:

- Subsequent catalog pages should perform a bounded minimum set of SQL queries.
- Buyer portal bootstrap should no longer serialize the entire catalog.
- Outbox delivery must not hold DB connections while waiting for providers.
- Initial portal bundles should be materially smaller after code splitting.
- Event-loop CPU work must be bounded/offloaded.
- Database connection maximum must fit within an explicit safe envelope.

Correctness, security, and compatibility take priority over an artificial benchmark target.

======================================================================
ENGINEERING FREEDOM
======================================================================

The optimization suggestions above are not strict implementation mandates.

You may:

- combine related optimizations,
- use a different loader strategy,
- use a different cache structure,
- use a different job schema,
- use different worker boundaries,
- select different safe pool sizes,
- replace a proposed migration with a better query rewrite,
- avoid an index that the planner does not use,
- use a CDN transformation path instead of pre-generated variants,
- retain an existing implementation that already achieves the required outcome,
- introduce a cleaner abstraction when it reduces duplication.

However, every deviation must be justified with current-code evidence, test results, or measured behavior.

Do not overengineer. Prefer the smallest production-ready design that achieves the required outcome and is consistent with this repository.

======================================================================
REQUIRED FINAL REPORT
======================================================================

At completion, provide:

1. Repository state

- Base branch.
- `BASE_SHA`.
- final working-tree status.
- whether pre-existing changes from another agent were present.
- how those changes were preserved.

2. Final optimization matrix

| ID | Optimization | Initial status | Final status | Files changed | Validation |
|----|--------------|----------------|--------------|---------------|------------|

Final status must distinguish:

- already complete before this task,
- completed during this task,
- existing implementation improved,
- superseded by a better implementation,
- not implemented with an explicit evidence-based reason.

3. Changes by component

- Database/migrations.
- FastAPI/backend.
- Workers/outbox.
- Auth-service/providers/JWKS.
- Caching/transport/Nginx.
- Buyer frontend.
- Admin frontend.
- Super Admin frontend.
- Tests/benchmarks/documentation.

4. Exact test evidence

For every command:

- exact command,
- exit code,
- pass/fail count where produced,
- coverage only if generated,
- reason for any command not run.

5. Performance evidence

Include only actually measured values.

Separate:

- measured improvement,
- expected improvement,
- unverified production assumptions.

6. Compatibility statement

List the critical user flows validated and any compatibility layer retained.

7. Remaining risks

- unresolved issues,
- production-only validation required,
- indexes requiring production query-plan observation,
- recommended rollout order,
- rollback considerations.

8. Important file references

Provide exact paths and useful line ranges for every major change.

Start now by inspecting the latest branch, preserving any other agent’s work, creating the Optimization Status Matrix, and then implementing only the missing or incomplete optimizations.
