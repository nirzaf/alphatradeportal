# Architecture Health Report — ALPHA TRADE CENTRE Model

**Date:** 2026-08-09 · **Skill:** `architecture-health` (architecture-visualization plugin)
**Validated artifacts:** `docs/architecture/` — `system-context.dot`, `system-containers.dot`, `business-flow.dot`, `architecture-understanding.md`, `system-model.evidence.md`, `system-model.summary.md`
**Controlling evidence:** backend modules/platform, auth-service source, nginx config, docker-compose files, docs (DEPLOYMENT.md, VPS-INFRASTRUCTURE.md), git history

> **Current-status refresh (2026-08-14):** The 2026-08-09 findings are retained
> as architecture history. Current mail delivery is not nodemailer/SMTP only:
> every auth and internal business-mail call converges on `sendTemplateMail`,
> which selects Resend HTTPS API or STARTTLS SMTP through `MAIL_PROVIDER`.
> Admin verification is session-bound email OTP (`mfaVerifiedAt`); Super Admin
> uses a separate session-bound email OTP with a 15-minute elevation. Catalog
> V2, dependency-aware readiness, loopback-only observability ports, and
> migration 015 are now part of the trusted baseline.

> **2026-08-19 refresh:** PostgreSQL 18.4 remains the runtime baseline;
> Alembic head `024_communication_ledger` now follows the invoices/SMS outbox,
> media library, identity normalization, outbox retry scheduling, outbox
> processing state, staged product uploads, and product optimistic locking
> and the `012_postgres_performance_observability` observability extension migration.
> Migration 012 enables `pg_stat_statements`; production Compose applies the
> reviewed 4-vCPU tuning profile and bounded FastAPI pools. Super Admin now has
> audited, allowlisted, read-only database inspection and sanitized Loki
> search/export/trace tooling. Loki initialization, WAL, 14-day retention, and
> Vector checkpoint persistence are explicit. Order invoices and the Text.lk
> SMS outbox arrived with migration 021. Migration 023 adds buyer stock
> visibility, append-only order-item adjustment auditing, and pg_trgm search.
> Admin and Buyer portal UI
> refreshes are also represented in the current Markdown model; the original
> 2026-08-09 findings remain historical.

## 1. What was checked

Every claim in the model was re-checked against code/config with direct greps:
mail topology, buyer lifecycle, order state machine, idempotency, JWT/JWKS chain,
routing, outbox, audit, retention, and deployment topology. See
[system-model.evidence.md](system-model.evidence.md) for the full evidence index
(updated with this review's findings).

## 2. Findings — stale or unverified claims (corrected)

| # | Claim in model | Verdict | Evidence |
|---|---|---|---|
| S1 | "auth-signup writes email_outbox row" (`business-flow.dot` edge) | **STALE — corrected** | auth-service sends verification/reset mail directly through the selected provider; it has no `email_outbox` access. Only FastAPI writes the outbox. |
| S2 | "verification email (outbox → flusher → SMTP)" node label | **STALE — corrected** | verification mail bypasses the app outbox and uses Resend HTTPS or SMTP according to `MAIL_PROVIDER` |
| S3 | "Outbox flusher drains `email_outbox` → SMTP" (summary/understanding) | **STALE — corrected again** | flusher → `send_business_mail` → authenticated `/internal/mail/send` → auth-service provider selector → Resend HTTPS or SMTP fallback |
| S4 | Buyer approval mail path missing | **GAP — added** | `buyers.py` calls `send_business_mail` **directly** on status change (templates `application-approved`/`application-rejected`) — a third mail path, not outbox-queued |
| S5 | "Exact admin approval flow unknown (U1)" | **RESOLVED (partially)** | `PATCH /api/buyers/{id}/status` confirmed with `VALID_BUYER_STATUSES` + `REASON_REQUIRED_STATUSES`; mail templates confirmed; only the exact admin UI interaction remains unverified |
| S6 | "Outbox retry/backoff unknown (U2)" | **RESOLVED (partially)** | `MAX_ATTEMPTS`, `retry_count`, `status=pending/failed` in `outbox_service.py`; 15s flush interval, batch 20 in `config.py` |
| S7 | "enable_inventory unknown (U3)" | **RESOLVED (partially)** | code default is `enable_inventory: bool = False` (`config.py:17`); only the VPS `.env` override remains unverified |
| S8 | Retention: "writer/cadence" | **NEW GAP** | `portal.py` **reads** `RetentionSnapshot` for KPIs, but **no producer/scheduler** was found in modules/main — snapshot writer unknown |
| S9 | PostgreSQL runtime/migration baseline | **SUPERSEDED** | Runtime is PostgreSQL 18.4; migration 012 enables `pg_stat_statements`; production Compose defines explicit memory, I/O, WAL, autovacuum, and statement-observability settings |
| S10 | Super Admin database/log access absent from model | **RESOLVED — added** | database inspection is entity/field allowlisted, read-only, timeout-bounded, redacted, paginated, and audited; Loki queries are bounded, sanitized, auditable, and exportable without exposing raw LogQL |

## 3. What can be trusted now (high confidence)

- **Container topology & routing** — nginx server blocks, `api.conf` upstreams (`/api/auth/*` → auth-service :3000, `/api/*` → FastAPI :8000), compose services, prod port overrides.
- **Auth trust chain** — Better Auth identity/session tables, JWT EdDSA/JWKS
  (10m), backend verifier/cache, live role/status lookup, session-bound Admin
  email OTP, and separate Super Admin email-OTP elevation. A Better Auth TOTP
  plugin/schema remains present but is not the current staff gate.
- **Order state machine** — `ORDER_TRANSITIONS` exactly as modeled; reason-required reject/cancel; `order_status_history` per transition; idempotency-keyed submission (24h).
- **Buyer lifecycle** — status enum, onboarding → `pending_approval`, admin status PATCH with reasons.
- **Catalog and operations** — Catalog V2 uses cursor pagination and ordered
  preferred images; `/api/health/ready` checks PostgreSQL and auth-service;
  Grafana/Loki publish only on loopback and production Grafana requires a
  secret password.
- **Privileged operational tooling** — Super Admin database inspection cannot
  execute arbitrary SQL or mutate records; supported entities and management
  destinations are server-owned. System logs support service/level/text/time
  filters, five-second live refresh, correlation traces, and bounded CSV/JSON
  export with server-side redaction and audit recording.
- **Observability durability** — `loki-init` fixes volume ownership before
  startup, Loki WAL and retention are enabled, and Vector stores checkpoints in
  a named volume while consuming only the ALPHA TRADE CENTRE containers.
- **Deployment topology** — tunnel, variable-derived hostnames, selectable
   Resend/SMTP mail, Neon backup, migration head 024_communication_ledger, and l4l isolation.

## 4. Corrections applied in the 2026-08-09 snapshot

1. `business-flow.dot` — auth→verify edge relabeled "nodemailer → SMTP (direct)"; verify-mail node label corrected; outbox node label now shows the full path `email_outbox → flusher → POST /internal/mail/send → SMTP`; new node `admin_approve_mail` for direct approval/rejection mail.
2. `system-context.dot` — SMTP edge now shows both paths (auth direct + app via internal endpoint).
3. `architecture-understanding.md` §5.1/§5.2 — rewritten with the three-path mail topology and current three-portal deployment.
4. `system-model.evidence.md` — outbox rows corrected; approval-mail row added; retention writer gap added; unknowns U1/U2/U3 updated; U6 reworded.
5. `system-model.summary.md` — mail paragraph corrected.

The HEAD `83c366b` Markdown refresh supersedes the SMTP-only labels in items 1–3
with the shared Resend/SMTP provider selector. The `.dot` files themselves were
outside this audit's allowed file list and therefore were not regenerated.

## 5. Remaining unknowns (validation tasks)

| ID | Unknown | Validation |
|---|---|---|
| U1 | Exact admin UI interaction for buyer status changes | admin-frontend buyer screens; E2E |
| U3 | Production `enable_inventory` override | VPS `/opt/ckc/.env` |
| U4 | Notification delivery surface (which events mail vs in-app) | notifications router + templates |
| U5 | Suspended/disabled side effects | users/buyers routers + tests |
| U6 | Retention snapshot **writer/cadence** — reader exists, producer not found | grep repo for `RetentionSnapshot` writers; cron/CI evidence |

## 6. Trust level

**Trust now:** container/routing/auth/order/buyer-lifecycle claims (all re-verified).
**Update before next use:** the Graphviz files were not changed by the
Markdown-only audit, so provider/auth, PostgreSQL 18.4, Super Admin operations,
and observability-storage labels in diagrams may remain historical until the
next permitted diagram regeneration.
**Needs evidence:** U3 (one env value), U6 (a producer that may exist in an unvisited script or cron).

## 7. Artifacts produced

| File | Purpose |
|---|---|
| `architecture-health-report.md` | This report |
| `living-architecture-checks.md` | CI/periodic checks to keep the model aligned |
| `regeneration-summary.md` | How to refresh the model safely |
| `system-model.evidence.md` (updated) | Corrected evidence index |
| `business-flow.dot`, `system-context.dot` (updated) | Corrected diagrams |
