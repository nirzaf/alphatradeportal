# ALPHA TRADE CENTRE — Phase 1 Risk-ranked Test Gap Plan

Prepared: 2026-08-20  
Baseline source commit: `d485464ad612bb6e39db266b9ea6e639a23c5f6f`

> All rows are tagged. **OBSERVED** means directly found in source/configuration. **ASSUMPTION** means the proposed test is based on a risk inference and will not be treated as a defect until executed. Priorities are deployment-risk priorities, not claims that a defect exists.

| Priority | Feature | Gap / technique | Proposed executable evidence | Status before implementation |
|---:|---|---|---|---|
| P0 | CI release gate | **OBSERVED** — Coverage, PostgreSQL integration and Playwright are configured but absent from hosted CI. Failure therefore cannot block the checked-in deploy workflow. | Split fast PR gate and full release gate; upload JUnit/coverage/Playwright artifacts; make release gate a dependency of CD. | Untested by hosted gate |
| P0 | Buyer order double-submit | **OBSERVED** — Backend supports `Idempotency-Key`; current project documentation states the buyer client does not send it. Boundary/concurrency risk is duplicate B2B orders. | Unit-test key generation/reuse in buyer API client; component test double-click/retry behavior; PostgreSQL concurrent same-key contract; Playwright submit journey. | Backend partially covered; client gap open |
| P0 | Inventory and order state concurrency | **OBSERVED** — Existing PostgreSQL tests exercise oversell and cancellation races. **ASSUMPTION** — CI omission makes regressions silently deployable. | Put existing real-Postgres suite in blocking release CI; add any uncovered cross-transaction race revealed by coverage. | Tests exist; gate absent |
| P0 | Auth/role isolation across three SPAs | **OBSERVED** — A cross-service auth E2E spec exists. Endpoint-by-endpoint role parity has not yet been generated. | Generate OpenAPI route/consumer parity; negative role matrix for buyer/admin/super-admin; cross-SPA scenario proving a mutation is visible only to authorized readers. | Partially covered |
| P1 | Mutation input boundaries | **OBSERVED** — Order quantity minimum/increment, stock and price-change tests exist. | Boundary value/property tests for min−1/min/min+increment, zero/negative/extreme quantities, decimal precision, pagination limits and duplicate SKU batches. | Partially covered |
| P1 | Auth token/session failure classes | **OBSERVED** — FastAPI tests cover expired token, wrong issuer/audience and JWKS rotation; auth tests cover cookies/origin/rate limit. | Add missing-token/malformed-token/wrong-role/disabled-user matrix per mutation endpoint; test refresh/session invalidation paths actually consumed by each SPA. | Partially covered |
| P1 | Transaction/failure atomicity | **OBSERVED** — Real-Postgres tests cover forced audit failure rollback, pool exhaustion and query timeout. | Gate migrations + integration in CI; add upstream mail/object-storage timeout tests only against local doubles; assert no partial durable state. | Partially covered |
| P1 | Invoice access | **OBSERVED** — Backend and buyer component tests exist. | Equivalence partitions: owner/non-owner/admin/public signed token, valid/expired/tampered token, generated/not generated/cancelled-after-generation, stored asset unavailable. | Partially covered |
| P1 | Coverage quality | **OBSERVED** — SPA thresholds are 25/20, backend 55 aggregate, auth 65/55, shared has no threshold. | Capture real baseline first; enforce each measured baseline (floor rounded down, never above result); enforce 80% changed-line coverage; ratchet by documented increments. | Baseline pending |
| P2 | Flaky E2E handling | **OBSERVED** — Playwright retries once in CI and stores trace/video/screenshots. No explicit quarantine lane is configured. | Tag `@smoke`, `@regression`, `@quarantine`; blocking jobs exclude quarantine; warn-only quarantine job reports failures and artifacts. | Open |
| P2 | Cross-SPA shared data | **ASSUMPTION** — Existing E2E appears auth-focused; a resource write-read scenario has not yet been confirmed. | Admin changes catalog/banner/order state; buyer or super-admin reads reflected authorized state through another SPA. | To verify |
| P2 | Localization/Unicode | **OBSERVED** — Real-Postgres tests cover Sinhala/Tamil profile/catalog round trip; frontends have mixed localization coverage. | Component/E2E assertions for long Unicode values, RTL-neutral layout, fallback keys and validation messages. | Partially covered |
| P3 | Operational recovery | **OBSERVED** — Backup/restore is a separate manual script and not part of CI. | Scheduled/manual non-production job; never run against production without explicit authorization. | Intentionally warn/manual |

## Explicit edge-case catalogue

### Orders and catalog

- **OBSERVED covered in source tests** — inactive product, insufficient available stock, reservation bookkeeping, minimum/order-increment validation, stale expected price, idempotent replay, key/payload conflict, key ownership, idempotency race, cross-buyer order isolation, invalid state transitions, cancellation release-once, duplicate SKUs, Unicode data, deployed GIN search index.
- **Open** — buyer client key behavior, very large quantity/price payload limits, pagination boundaries across all list endpoints, same browser retry after network ambiguity, cross-SPA state reflection.

### Authentication and authorization

- **OBSERVED covered in source tests** — phone verification before sign-in, untrusted origin, secure cookie attributes, session round trip, expired/wrong issuer/wrong audience tokens, JWKS rotation, rate limit and log redaction.
- **Open** — complete endpoint × role matrix, malformed bearer forms, revoked session propagation to all SPAs, refresh behavior actually used by clients, rate limiting on FastAPI mutations if intended.

### Concurrency and failure modes

- **OBSERVED covered in source tests** — concurrent oversell protection, same-key replay, transaction-wide rollback, pool exhaustion, slow query timeout, concurrent cancellation.
- **Open** — double action initiated by UI, concurrent admin alteration versus buyer cancellation, object-storage failure during invoice/media transaction, worker lease recovery under competing workers (subject to existing test audit).

## CI policy to implement

- **Blocking on every PR** — lint/typecheck/build; non-integration backend; all Node/Vitest component suites; coverage floors; smoke E2E when local test stack starts successfully.
- **Blocking before deploy** — migrations against disposable PostgreSQL; all integration tests; full non-quarantined Playwright regression; exact-SHA artifact build; coverage and changed-line gate.
- **Warn-only** — explicitly tagged quarantine tests and operational backup/restore checks that require a separately provisioned disposable target.
- **Never silently ignored** — quarantine job always publishes result/artifacts; each quarantine entry requires owner/reason/expiry in the living report.
