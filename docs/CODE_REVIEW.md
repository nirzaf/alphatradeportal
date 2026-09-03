# ALPHA TRADE CENTRE — Full-Project Review

> **Historical snapshot — superseded.** This report records the repository as
> reviewed on **2026-08-06**, with dated addenda from **2026-08-13**. Its test
> totals, scores, paths, deployment statements, and release verdict are audit
> evidence for those snapshots only; they are not current release evidence.
> The current source of truth is the [documentation handbook](README.md),
> [project README](../README.md), [architecture understanding](architecture/architecture-understanding.md),
> [reliability contract](RELIABILITY.md), [API guide](API.md), and
> [project feature specification](PROJECT_FEATURES.md). As of the source audit
> on **2026-08-20**, the migration head is `025_reliability_invariants`,
> background loops run in the dedicated worker, and successful `main` CI
> releases deploy by exact SHA with automatic source rollback.

**Date:** 2026-08-06
**Scope:** Entire codebase audited against the authoritative spec (`docs/PROJECT_FEATURES.md`): backend (FastAPI), auth-service (Better Auth), shared package (`@alphatrade/shared`), buyer SPA, admin SPA, nginx, docker-compose, scripts, migrations, and test suites.
**Note:** The only open PR is a dependabot `nodemailer 7→9` bump; this is a codebase-wide audit, not a single-PR review.

> **Snapshot notice:** This is a historical review captured before the current
> production deployment and later fixes. Use `docs/PROJECT_FEATURES.md` for
> current feature status, `docs/API.md` plus `docs/openapi.json` for routes, and
> `pnpm run test` for a fresh verification. Findings below are retained as audit
> history unless explicitly marked resolved.

> **Current-status update (2026-08-13):** The release verdict, scores, test
> counts, and findings below belong to the 2026-08-06 snapshot and are not the
> current release status. Former blockers around Vitest, transactional-mail
> template allowlisting, outbox execution, pending-buyer visibility, and reject
> semantics have been corrected. Staff verification uses session-bound email
> OTP: Admin OTP stamps `mfaVerifiedAt`; Super Admin OTP stamps a separate
> seven-day `superAdminVerifiedAt` elevation, aligned with the persisted session
> requirement for the most sensitive actions. `MAIL_PROVIDER` selects Resend
> HTTPS API or STARTTLS SMTP fallback. Catalog V2 supplies cursor pagination,
> SKU, and ordered preferred images; probes use `/api/health/ready`; Grafana
> and Loki are loopback-only; and Alembic head is
> `024_communication_ledger` (migration 012 still owns `pg_stat_statements`).
> That deployment description has since been superseded by the exact-SHA
> GitHub Actions CI/CD path documented in the current deployment guides.

> **Mail-provider supersession:** The dated mail-provider statement in this
> historical review is not current release evidence. Production uses UseSend
> as the primary HTTPS provider and Resend as the fallback; see the current
> [Deployment](DEPLOYMENT.md) and [Production deployment](PRODUCTION_DEPLOYMENT.md)
> guides.

> **HEAD `83c366b` addendum (2026-08-13):** PostgreSQL is pinned to 18.4 and
> production tuning now includes bounded application pools, worker-based async
> I/O, WAL/autovacuum tuning, statement timing, and `pg_stat_statements` from
> migration 012. Super Admin operators have audited, allowlisted, read-only
> database record inspection plus bounded/redacted Loki search, live polling,
> trace lookup, and CSV/JSON export; no shell, SQL console, or arbitrary table
> access was introduced. Loki storage initialization, WAL, retention, and
> Vector checkpoint persistence are explicit. The Admin and Buyer portal UI
> refreshes add responsive auth shells, clearer account/cart flows, segmented
> OTP entry, loading skeletons, and accessible interaction states. These facts
> supersede older current-state assumptions but do not rewrite the historical
> 2026-08-06 findings or score below.

## Current disposition of snapshot findings

| Snapshot item                                           | Current disposition                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1 Vitest environment failure                           | **Resolved** — aggregate frontend Vitest/typecheck workflows are present and were green in the latest verification run; rerun `pnpm run test` for fresh evidence.                                                                                                                                                                                              |
| B2/L3 missing mail-template allowlist entries           | **Resolved** — `order-confirmation` and `order-status-update` are accepted templates.                                                                                                                                                                                                                                                                          |
| B3/S2/S3 pending/reject UI defects                      | **Resolved** — both pending statuses are recognized and rejection is a reason-confirmed `rejected` transition.                                                                                                                                                                                                                                                 |
| M1 idempotency CORS mismatch                            | **Resolved** — auth CORS allows `Idempotency-Key`.                                                                                                                                                                                                                                                                                                             |
| S1 dormant outbox                                       | **Resolved after this snapshot** — the dedicated `backend/app/worker.py` process supervises `outbox_flush_loop`; failures remain durable with bounded retries.                                                                                                                                                                                                 |
| S5 request correlation                                  | **Resolved** — one request ID is reused in headers and structured logs, with outcome derived from final status.                                                                                                                                                                                                                                                |
| S6 inaccessible older order history                     | **Superseded by later list work** — repeating management lists use bounded server pagination; buyer catalog V2 intentionally uses cursor pagination. Verify each screen's current client contract before changing it.                                                                                                                                          |
| S4 price-warning request data                           | **Still requires a dedicated current review** — the historical observation is retained below and is not marked fixed by this documentation refresh.                                                                                                                                                                                                            |
| S8/L5 reservation expiry and S9 stock-adjustment writer | **Resolved for reservation expiry** — `backend/app/modules/orders/reservation_expiry.py` implements `SKIP LOCKED` batch cancellation and release of expired unapproved order reservations, supervised by the dedicated worker and verified by `backend/tests/test_reservation_expiry.py`. Manual stock adjustments remained planned in this dated disposition. |
| Historical observability/admin-tooling coverage         | **Superseded** — the current Super Admin portal exposes audited read-only database inspection and sanitized Loki operations; PostgreSQL 18.4 and `pg_stat_statements` are part of the runtime baseline.                                                                                                                                                        |

---

## 1. Verification Run

| Check                            | Result                                                               |
| -------------------------------- | -------------------------------------------------------------------- |
| Backend pytest (`backend/tests`) | Snapshot result: **26 passed**                                       |
| Buyer frontend typecheck + build | Pass                                                                 |
| Admin frontend typecheck + build | Pass                                                                 |
| Auth-service typecheck           | Pass                                                                 |
| Admin Vitest (`admin-frontend`)  | Snapshot result: **1 failed / 3 passed** — see Blocker B1            |
| Docker compose configs           | Validated statically only (docker CLI unavailable on review machine) |

---

## 2. What's Solid

- **Security chain (§5), at the reviewed snapshot:** EdDSA/JWKS verification
  with `kid`-triggered cache refresh and live DB role/status checks. Current
  staff step-up claims are created only after session-bound email OTP; Super
  Admin elevation is separately timestamped and expires with the seven-day session.
- **Order pipeline (§8):** Idempotency with 24h TTL, SHA-256 payload hash, cross-buyer 422, and `IntegrityError` race replay; `SELECT ... FOR UPDATE` ordered by product ID (deadlock-safe); Decimal totals; immutable buyer/product snapshots; price-change warnings.
- **Order state machine (§9):** `submitted → approved/rejected → processing → dispatched → delivered` plus admin cancel; reason-required for reject/cancel; append-only `order_status_history`; stock release on reject/cancel and deduction on dispatch (gated by `ENABLE_INVENTORY`).
- **Reliability (§11):** Transactional `email_outbox` with retry (max 5 attempts); in-app notifications fan-out on order events.
- **Audit (§16):** Append-only `audit_events` recorded for orders, products, buyers, and profile changes, with request/actor/target metadata.
- **Ownership isolation:** Buyer order detail returns 404 for foreign orders
  (no existence leak); current admin routes require an accepted staff role plus
  the session-bound Admin email-OTP claim, and Super Admin routes require the
  dedicated elevation claim.
- **Tests cover the critical paths:** idempotency replay/conflict/foreign-key, insufficient stock when inventory enabled, reservation release/deduct, invalid transitions, mandatory rejection reason, price-change warnings, cross-buyer isolation.

---

## 3. Findings

### Blockers (must fix before release)

**B1 — HIGH: `pnpm run test` fails (admin Vitest, Toast render test)**

- Symptom: `TypeError: React.act is not a function` in `admin-frontend/src/test/admin.test.tsx`.
- Root cause: vitest resolves `react@19.2.8` to the **production** CJS build, where `exports.act` is missing (`NODE_ENV=production` → `react.act === undefined`; `NODE_ENV=development` → `function`). `@testing-library/react@16.3.2` requires `React.act`.
- Verified: forcing `NODE_ENV=development` makes all 4 tests pass.
- Fix: force dev mode in the vitest script/config (`vitest.config.ts` `test.env.NODE_ENV = "development"` or a `cross-env NODE_ENV=development vitest run`), or pin a react/@testing-library/react pair that exposes `act` in production builds.

**B2 — HIGH: order confirmation and status-update emails silently never send**

- `backend/app/modules/orders/router.py` dispatches `order-confirmation` via the notifications facade, and `backend/app/modules/orders/admin_router.py` dispatches `order-status-update`. Both flow through `POST /internal/mail/send`.
- However, `auth-service/src/templates.ts` `isMailTemplate()` allowlist **omits** `order-confirmation` and `order-status-update`. The internal mail API returns 422 for these templates.
- The outbox retries 5 times, then marks as "failed" — so order emails silently never send.
- Spec §11.1 requires these emails. Fix: add both templates to the `isMailTemplate` allowlist (they already exist in the `MailTemplate` union and `subjects`/`messages` maps).

**B3 — MED: admin "reject" button actually suspends (not rejects)**

- In `AdminDashboard.tsx` overview panel, the reject button calls `handleBuyerStatus(b.id, "suspended")` instead of `"rejected"`. The handler type only accepts `"active" | "suspended"` — `"rejected"` is not even a valid status value.
- Rejecting a pending buyer via the dashboard suspends them instead of rejecting the application. The buyers-table approve path is correct; the overview reject path is semantically wrong.
- Fix: add `"rejected"` to the handler status union and update the button to call `handleBuyerStatus(b.id, "rejected")`. The backend already supports the `"rejected"` status and sends the correct `application-rejected` email template.

### Medium

**M1 — auth-service CORS header mismatch**

- `auth-service/src/server.ts` allows `X-Idempotency-Key`; the frontend sends `Idempotency-Key`. FastAPI allows `Idempotency-Key` but not `X-Idempotency-Key`. Cross-origin auth calls carrying the idempotency header would be preflight-blocked. Align both sides on `Idempotency-Key`.

**M2 — buyer account-status emails fail for some statuses**

- `backend/app/modules/buyers/admin_router.py` dispatches `application-approved`, `account-suspended`, `account-reactivated` templates via `send_business_mail()` → `POST /internal/mail/send`.
- The `isMailTemplate` allowlist **does** include these three templates, so they are accepted by the auth-service.
- However, the `send_business_mail()` function wraps the call in `except Exception: pass`, so any transient SMTP failure is silently swallowed. This is a reliability concern, not a blockage.
- Spec §11.1 requires these emails. Consider logging failures or surfacing them to admins.

### Low

**L1 — `bulk-upsert` validation errors break the error envelope**

- Pydantic `Field` validation failures return `422 {"detail": [...]}` (a list), not the spec's `{"detail": "ERROR_CODE", "message", "request_id"}` envelope. The frontend `request()` throws `err.detail` (an array), which renders as `[object Object]`.

**L2 — duplicate list key**

- Admin orders list returns both `orders` and `items`; spec §13.4 mandates `{"items": [...]}`. Retire the legacy duplicate key.

**L3 — `isMailTemplate` allowlist drift**

- `order-confirmation` and `order-status-update` are in the `MailTemplate` union but **not** in the allowlist, so the internal mail API cannot dispatch them (the outbox uses `mail_service` directly, so order emails work — but the endpoint is inconsistent with its own union).
- Note: this is the same issue as B2; documented here for the allowlist inconsistency specifically.

**L4 — default nginx `_` server**

- The catch-all server in `nginx.conf` includes both `api.conf` and `static.conf`, serving the buyer SPA on any unknown Host plus proxying `/api/*`. Minor info-leak/confusion risk; consider a bare 444 or minimal response for unknown hosts.

**L5 — `reservation_expiry_days` config is unused**

- `backend/app/platform/settings/config.py` defines it but no auto-release job exists; reserved stock is only released on reject/cancel. Spec §7.2 marks reservation expiry as Planned — document or implement.

---

## 4. Test-Coverage Gaps (spec §20)

- JWKS rotation (unknown `kid` triggers refresh then verifies) — Planned
- Concurrent orders competing for final stock units (no oversell) — Planned
- Idempotency: the DB-race branch (`IntegrityError` → replay) is untested; replay test uses a pre-seeded entry
- Cancellation releases reserved stock exactly under concurrency — Planned
- Sinhala/Tamil input round-trip — Planned
- Currency/date formatting in `si-LK`, `ta-LK`, `en-LK` — Planned
- Keyboard-only navigation through checkout — Planned
- Backup-restore drill — Planned

---

## 5. Security Notes

- Historical note: MFA step-up was claim-presence based (`mfa: true`) in this
  snapshot. **Superseded:** Admin email OTP is bound to the current session;
  Super Admin uses a separate seven-day elevation; sensitive mutations retain
  typed confirmation and reason requirements without another OTP in that window.
- No log-scrubbing test for credentials/tokens/MFA secrets (spec §15 "Planned").
- Rate limiting: general 30 r/s present; auth-endpoint-specific limits are Planned.
- No credentials, tokens, or MFA secrets in audit payloads — verified in the audit service now owned by `backend/app/platform/observability/audit.py`.

Current log/database operations add defense in depth: entity, field, filter,
and sort allowlists; PostgreSQL read-only transactions with a two-second
statement timeout; nested secret redaction and value truncation; bounded Loki
windows/responses; CSV formula neutralization; and an audit event for operator
queries and exports. These controls should still receive periodic regression
review as the allowlists evolve.

---

## 6. Score

| Dimension                  | Score |
| -------------------------- | ----- |
| Architecture & conventions | 4/5   |
| Correctness                | 3/5   |
| Security                   | 4/5   |
| Test coverage              | 3/5   |
| Production readiness       | 3/5   |

**Historical verdict: 3/5 — mergeable for staging, not yet production-ready at
the 2026-08-06 snapshot. This rating is superseded and was not recalculated by
the 2026-08-13 documentation audit.**

The core order/auth/audit machinery is excellent and well-tested, but the red `pnpm run test` (environment-dependent Vitest failure), the silently-failing order confirmation/status-update emails, and the admin "reject → suspends instead of rejects" button are release blockers. The email outbox retry mechanism masks the mail template issue until the retry budget is exhausted.

---

## 7. Supplemental Findings — Second Pass (deeper verification)

Additional bugs verified after the first report. These are in addition to (and partly interact with) the original findings.

### HIGH (release-blocking)

**S1 — Outbox emails are enqueued but never delivered**
At this snapshot, `queue_email()` only inserted a row and the then-current
delivery functions had **zero external callers**: no worker, scheduler, or
on-request flush drained `email_outbox`. This finding is preserved because it
motivated the later dedicated-worker implementation; it does not describe the
current `backend/app/modules/notifications/outbox.py` execution path.

**S2 — New applicants are invisible to the admin approval panel**
Onboarding (`create_profile`) sets new buyers to `status="pending_approval"`, but `AdminDashboard` filters `b.status === "pending"` for the approval queue and the buyers-table approve button. Fresh applicants never appear in the panel, even though the KPI metric counts them (portal SQL uses `IN ('pending','pending_approval')`). The approve/reject workflow is effectively unreachable for new signups.

**S3 — No `rejected` flow in the admin UI**
Backend `update_buyer_status` supports `rejected` with a mandatory reason (§6.2, §10.1), but `AdminDashboard` only ever calls `active`/`suspended` (and the overview reject button calls `suspended`, see M2). The application-rejection path is unreachable from the UI.

### MEDIUM

**S4 — Price-change warnings are dead**
`CartDrawer` submits only `{product_id, quantity}`; the backend compares `expected_unit_price` to current price to emit `priceWarnings` (§8.2). The client never sends it, so `priceWarnings` is always empty and the "buyer re-confirms price changes" flow never triggers.

**S5 — `x-request-id` is never generated or propagated** (resolved in current branch)
Correlation ids are now generated in backend middleware and emitted as
`x-correlation-id` / `x-request-id`; audit/history records now receive a request id
for end-to-end traceability.

**S6 — Buyer order history capped at 25 with no pagination UI**
`getMyOrders()` sends no `page`/`limit`; backend defaults to 25. The buyer dashboard never fetches more (unlike admin). Older orders are unreachable.

**S7 — CORS default missing the buyer production origin**
`config.py` default `cors_origins` omits `https://${BASE_DOMAIN}` (the buyer portal). Prod compose requires `CORS_ORIGINS` explicitly, so this is a footgun only if unset — but the default is wrong for prod.

### LOW

**S8 — `reservation_expiry_days` is dead config**
Defined in `config.py` but no auto-release job exists; abandoned orders tie up reserved stock forever (only reject/cancel releases). Spec §7.2 marks expiry "Planned" — document or implement.

**S9 — `StockAdjustment` is dead code**
Table (migration `003`) and model exist, but nothing writes it — no admin adjustment endpoint, no stock-change logging from dispatch/fulfillment. Spec §7.2's "stock adjustment history (who, when, delta, reason code)" is unimplemented despite the table.

**S10 — Replay envelope edge case**
On replay, `OrderCreateResponse(**replay)` fails with missing required fields if `response_json` is ever `null`/empty (e.g. legacy or malformed row).

---

## 8. Recommended Fix Order (historical)

1. **Fix outbox delivery** — wire `flush_pending` into a background loop (config + service + lifespan) (S1)
2. **Fix admin pending filters** — match both `pending` and `pending_approval` in `AdminDashboard` + `NotificationMenu` (S2)
3. **Implement admin reject-with-reason flow** — API client + dashboard UI (S3, resolves M2)
4. Fix the Vitest NODE_ENV / test-script issue (B1)
5. Add `order-confirmation` and `order-status-update` to `isMailTemplate` allowlist (B2)
6. Align CORS header names on `Idempotency-Key` (M1)
7. Address L1–L10 and S4–S10 before production sign-off

The first six actions in this historical sequence have since been implemented.
Remaining low-level or explicitly planned items require a fresh code review
before being promoted to current release blockers.
