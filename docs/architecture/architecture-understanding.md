# ALPHA TRADE CENTRE — Architecture Understanding (Current State)

> Produced by the **Architecture Visualization** plugin: `explore` router →
> `system-modeler` (primary) + `graphviz` (diagram foundation), with the
> Business Application Fitness reference applied (B2B e-commerce platform).
> **Current state only.** Every claim below is tagged with confidence and
> source evidence. Diagram sources: `system-context.dot`,
> `system-containers.dot`, `business-flow.dot` (Graphviz — render with
> `dot -Tsvg -O` or open in a DOT viewer).

> **Refreshed 2026-08-19:** Admin verification is session-bound email OTP;
> Super Admin access uses a separate email OTP with a seven-day elevation.
> `sendTemplateMail` selects either Resend HTTPS API or STARTTLS SMTP through
> `MAIL_PROVIDER`, with optional automatic SMTP fallback. The current Alembic
> head is `024_communication_ledger`; Catalog V2, staged uploads, readiness probes, and
> loopback-only observability are included below. Deployment remains manual.

> **HEAD `83c366b` refresh:** the primary database is PostgreSQL 18.4 with a
> production-tuned 4-vCPU profile and `pg_stat_statements`. Super Admin now
> includes audited, allowlisted, read-only database inspection and a bounded,
> redacted Loki console. Loki uses initialized persistent storage, WAL, and
> configurable 14-day retention; Vector persists ingestion checkpoints. Admin
> and Buyer shells have refreshed responsive/authentication/catalog/cart
> experiences. Older audit statements are retained only as history where
> explicitly labeled.

---

## 1. What this system is

ALPHA TRADE CENTRE is a **B2B wholesale ordering platform for the Sri Lankan
market**. Three web portals share one backend and one database:

- **Buyer Portal** (`${BASE_DOMAIN}`) — business customers browse a
  catalog, build a cart, submit orders, and track order history.
  `buyers-frontend/` (React 19 + Vite).
- **Admin Console** (`admin.${BASE_DOMAIN}`) — ALPHA TRADE CENTRE staff manage
  orders, approve buyers, curate the catalog, and view KPIs.
  `admin-frontend/` (React 19 + Vite).
- **Super Admin Portal** (`superadmin.${BASE_DOMAIN}`) — platform operators
  manage users, override order decisions, view system settings, audit logs,
  health checks, allowlisted database records, and sanitized operational logs.
  Requires OTP elevation. Database access is read-only and does not expose SQL,
  shell, migrations, secrets, or arbitrary tables.
  `super-admin-frontend/` (React 19 + Vite).
- All portals share `packages/shared` (`@alphatrade/shared`): auth client,
  API client, i18n (EN / SI / TA), types, and common UI components.
  *(high — README, AGENTS.md, monorepo layout)*

The business domain has three actors: **Buyer** (registered business
customer), **Administrator** (staff, session-bound email-OTP verified), and
**Super Administrator** (email-OTP elevated operator with platform controls).

## 2. System context (L1)

```
Buyer ── browser ── Cloudflare edge (TLS) ── cloudflared (outbound-only)
   └────────────────────────────────────────────► nginx 127.0.0.1:8081
                                                   ├─ buyer SPA
                                                   ├─ admin SPA
                                                   ├─ super-admin SPA
                                                   └─ api (auth-service :3000 / FastAPI :8000)
```

- **No inbound ports**: all traffic enters through an outbound-only
  Cloudflare Tunnel (`ckc-portal`); TLS terminates at the edge; origin cert
  is only for the tunnel leg. *(high — DEPLOYMENT.md, VPS-INFRASTRUCTURE.md)*
- **External systems**: selectable Resend HTTPS email delivery or STARTTLS SMTP
  fallback, Text.lk when buyer SMS OTP is explicitly enabled,
  RustFS object storage, and Neon Postgres for offsite backup; a co-located **l4l stack**
  (Caddy/Medusa/Postgres/Redis/Meilisearch/Storefront) shares the VPS but is
  **hard-isolated** — never routed through or restarted by portal
  operations. *(high — DEPLOYMENT.md hard constraint)*

## 3. Containers (L2)

| Container | Tech | Role | Ports |
|---|---|---|---|
| `alphatrade-nginx` | nginx 1.27-alpine | Reverse proxy; serves all three built SPAs and the CDN; `/api/auth/*` → auth, `/api/*` → app; rate limiting; Origin CA TLS | host `127.0.0.1:8081/8443` |
| `alphatrade-auth` | Node 22, Better Auth 1.6 + Hono | Email/password and buyer phone auth, sessions, JWT/JWKS (EdDSA), session-bound staff email OTP, verification/reset mail, Resend/SMTP selection | `:3000` (internal) |
| `alphatrade-app` | Python FastAPI + Uvicorn | REST API: catalog, products, orders, buyers, users, onboarding, notifications, portal; SQLAlchemy 2.0 async | host `:8000` is still inherited from the base Compose file; public traffic must use Nginx/Cloudflare |
| `alphatrade-worker` | Python worker | Background worker: transactional outbox delivery, reservation expiry, staged upload cleanup, Gemini image and media enhancement | internal only |
| `alphatrade-db` | PostgreSQL 18.4 | Single primary datastore (`alphatrade`) | `:5432` internal only in the production override |
| `alphatrade-rustfs` | RustFS | S3-compatible product image storage and CDN origin | `:9000/:9001` (internal) |
| `migrate` / `auth-migrate` | Alembic one-shots | Schema migrations before app/auth start | — |
| `alphatrade-loki-init` | Alpine one-shot | Establishes Loki volume ownership before Loki starts | — |
| `alphatrade-loki` | Loki 3.1 | Local structured-log store with WAL and configurable retention | host `127.0.0.1:3100` |
| `alphatrade-vector` | Vector 0.42 | Reads selected portal container logs, enriches structure, and ships to Loki with persistent checkpoints | internal only |
| `alphatrade-grafana` | Grafana 11.2 | Local dashboards over Loki | host `127.0.0.1:3001` |

*(high — docker-compose*.yml, nginx/snippets/api.conf, DEPLOYMENT.md)*

**Auth topology (important):** there are **two user stores with a link**.
Better Auth owns `auth_users` / `auth_sessions` / `auth_accounts` /
`auth_jwks` / `auth_two_factor` in the same Postgres; the FastAPI backend owns
`portal_users` (role, status, business profile) and links via
`auth_user_id` (unique). The backend verifies auth-service JWTs (EdDSA,
issuer/audience) and maps `sub` → portal profile. Admin routes accept Admin or
Super Admin roles and require a current-session staff verification claim;
Super Admin routes require `super_admin_elevated` with a non-expired elevation
timestamp. *(high — platform/auth/access.py, auth-factory.ts, app.ts)*

## 4. Business capabilities & entity map

| Capability | Evidence (high) |
|---|---|
| Buyer account lifecycle | `portal_users.status`: `email_unverified → pending_approval → active`, plus `suspended`/`disabled`; onboarding + buyers routers; seed/demo flows |
| Order lifecycle | `ORDER_TRANSITIONS`: `submitted → approved/rejected → processing → dispatched → delivered`, cancellations at approved/processing/dispatched |
| Catalog & stock | Catalog V2 cursor pagination; SKU; ordered original/approved-enhanced image preference; configurable categories; optional inventory module gates reservation/deduction |
| Notifications & mail | `notifications` table + `email_outbox`; outbox flusher background task; `mail_service` |
| Audit | `audit_events` + `auth_audit_logs`; audit_service records actor + request_id |
| Idempotent ordering | `idempotency_keys` (unique key, 24h retention) — order submission requires `Idempotency-Key` header |
| Buyers/KPI views | buyers router + retention snapshots (admin dashboards) |
| Super Admin operations | Allowlisted read-only database records; sanitized Loki search/live view/export/trace; every operator query is audited |

**Order lifecycle state machine** (from `backend/app/modules/orders/state_machine.py`):

```
submitted ──► approved ──► processing ──► dispatched ──► delivered
    │             │             │              │
    └── rejected  └── cancelled ┴── cancelled ─┘   (reason required)
```

Stock effects (reserve on processing, deduct on dispatched, release on
cancel) run **only** when the optional inventory module is enabled.
*(high — orders/state_machine.py; medium — module optionality is config-gated)*

## 5. End-to-end paths

### 5.1 Buyer registration → ordering (business flow)
1. **Sign up** — buyer submits a Sri Lankan mobile number, password, contact
   name, and optional email. Phone OTP is delivered through the configured SMS
   gateway; when an email is supplied, the verification code can also be sent
   through the selected mail provider. Auth verification/reset mail does not
   use the app outbox. *(high: auth-factory.ts, app.ts, sms.ts,
   otp-delivery.ts, mailer.ts)*
2. **Profile** — after verification the buyer submits business details
   (onboarding router) → status `pending_approval`. *(high: onboarding
   router, user model)*
3. **Approval** — admin approves/rejects via
   `PATCH /api/buyers/{id}/status` (reason required for reject/suspend);
   approval/rejection mail is sent directly from the buyers router through
   the internal mail endpoint (not outbox-queued); approved buyers become
   `active`. *(high: buyers router — statuses, templates,
   send_business_mail)*
4. **Order** — buyer submits order with `Idempotency-Key` → order created as
   `submitted`, order mail queued in `email_outbox`, in-app notification
   rows written, audit rows recorded. *(high: orders router,
   outbox_service, audit_service)*
5. **Fulfillment** — admin transitions approved → processing → dispatched →
   delivered; cancellation/rejection records a reason. *(high: order_state)*

### 5.2 Cross-cutting mechanisms
- **Two business paths, one provider selector**: (a) auth-service sends
  verification/reset/staff-OTP mail directly through `sendTemplateMail`; (b)
  the app queues order mail in
  `email_outbox`, the background flusher drains it and calls
  `POST /internal/mail/send` (x-internal-mail-token) on auth-service, which
  relays through the same provider selector. Buyer approval/rejection mail is
  sent directly from the buyers router (path b without queueing). The selector
  uses Resend HTTPS when `MAIL_PROVIDER=resend`, otherwise STARTTLS SMTP.
  *(high: config.ts, mailer.ts,
  mail_service.py, app.ts, outbox_service.py)*
- **Staff email OTP**: Admin verification consumes a session-bound challenge
  and sets `mfaVerifiedAt`; Super Admin verification sets
  `superAdminVerifiedAt`, yielding a seven-day JWT elevation. Sensitive Super
  Admin mutations use the same window while retaining reason and typed
  confirmation requirements. *(high: auth-service/src/app.ts, auth-factory.ts,
  backend/app/platform/auth/access.py)*
- **Catalog V2**: `/api/v1/catalog/v2` uses cursor pagination, pg_trgm substring
  search, and returns SKU plus
  ordered preferred image URLs, selecting approved enhanced images and falling
  back to originals/legacy `image_url`. *(high: products.py,
  product_catalog.py, product.py)*
- **JWKS + JWT**: auth-service publishes EdDSA public keys at
  `/api/auth/jwks`; backend fetches and verifies tokens (10-min expiry,
  issuer/audience checks). *(high: auth.ts, AGENTS.md)*
- **Rate limiting**: nginx `limit_req` zones on `/api/` and `/api/auth/`.
  *(high: nginx/snippets/api.conf)*
- **Health and observability**: `/api/health` and `/api/health/live` are
  liveness; `/api/health/ready` returns 503 when PostgreSQL or auth-service is
  unavailable. Nginx `/health` and the app healthcheck use readiness. Loki
  (`127.0.0.1:3100`) and Grafana (`127.0.0.1:3001`) are not publicly bound;
  production Compose requires the Grafana administrator password. *(high:
  main.py, api.conf, docker-compose.yml, docker-compose.prod.yml)*
- **Super Admin database inspection**: the backend publishes a fixed registry
  of portal entities and fields. Queries permit only declared search/filter/
  sort fields, run in a PostgreSQL read-only transaction with a two-second
  statement timeout, paginate to at most 100 records, truncate oversized
  values, redact secret-like content, and create audit events. Actions navigate
  to existing management workflows rather than mutating database rows.
  *(high: database_inspector.py, administration/router.py, DatabasePanel.tsx)*
- **Super Admin operational logs**: Loki-backed endpoints discover service
  labels and support bounded service/level/text/time queries, cursor polling,
  correlation traces, and CSV/JSON export. Raw LogQL is never accepted;
  responses are redacted and size/time limited, exports neutralize spreadsheet
  formulas, and operator-initiated access is audited. The UI can poll every
  five seconds and caps its visible in-browser stream at 500 entries.
  *(high: administration/router.py, LogsPanel.tsx, config.py)*
- **Maintenance loop**: `docs/MAINTAINER_LOG_OPERATIONS.md` defines a daily,
  non-interactive, read-first operational procedure that stops when provisioned
  SSH/Git/secret-store access or any verification gate is unavailable. It is an
  operator/automation runbook; no repository-hosted deployment scheduler is
  introduced. *(high: runbook and current deployment policy)*

## 6. Data topology

Single Postgres `alphatrade` database, Alembic-managed (current head:
`024_communication_ledger`; migrations `001_initial` through `024`).

Migration 011 adds the catalog sort/search indexes used by Catalog V2; migration
023 adds the buyer stock-visibility flag, append-only order-item adjustment
audit table, and PostgreSQL pg_trgm substring index. Its
PostgreSQL search expression is aligned with the query's `coalesce(...)`
concatenation.

Migration 012 creates `pg_stat_statements`. The PostgreSQL 18.4 production
profile allocates 512 MB shared buffers within a 2 GB container limit, selects
worker-based asynchronous I/O (`io_method=worker`, four I/O workers), tunes
WAL/checkpoints and autovacuum for the current 4-vCPU VPS, enables I/O/WAL
timing and query IDs, and logs statements slower than 500 ms. FastAPI runs four
workers with five pooled plus five overflow connections each, keeping the
application budget below PostgreSQL's connection ceiling. These values are a
deployment profile, not universal tuning defaults.

| Store group | Tables | Owner |
|---|---|---|
| Identity | `auth_users`, `auth_accounts`, `auth_sessions`, `auth_jwks`, `auth_two_factor`, `auth_super_admin_challenges` | auth-service (Better Auth) |
| Portal | `portal_users`, `auth_audit_logs` | app (FastAPI) |
| Commerce | `products`, `product_images`, `product_image_enhancements`, `product_categories`, `orders`, `order_items`, `order_status_history`, `idempotency_keys`, `stock_adjustments` | app |
| Engagement | `notifications`, `email_outbox` | app |
| Audit/analytics | `audit_events`, `retention_snapshots`, `system_settings` | app |

Transactional boundary for orders: submission is idempotency-keyed
(24h replay window); order transitions write `order_status_history` rows in
the same transaction as the status change. *(high: models + migrations)*

## 7. Agent-instruction coverage (Business Application Fitness)

`AGENTS.md` explains the **stack and build/test commands well** and covers
the order lifecycle state machine, staff verification requirement, JWT verification,
idempotency-key requirement, and outbox fan-out. It does **not** document:
- The buyer approval workflow's exact statuses and admin actions as a
  business rule reference (partially inferable from routers).
- Selected mail-provider operation and outbox retry timing.
- The optional inventory module's operational meaning (reserve/deduct
  windows) — only its code-level gating.
- Retention/analytics snapshot semantics beyond "KPI data".

**Fitness verdict:** medium-high. An agent can work safely on most paths with
the lifecycle and idempotency context in AGENTS.md; the buyer-approval and
inventory behaviors deserve explicit business-rule documentation.

## 8. Unknowns & validation tasks

| # | Unknown | Why it matters | Validate via |
|---|---|---|---|
| U1 | Exact admin approval UI flow (endpoint + mail confirmed; UI interaction unverified) | Business-critical communication path | `admin-frontend` buyer screens; integration test |
| U2 | Outbox retry/backoff — partially resolved (`MAX_ATTEMPTS`, `retry_count`, 15s interval, batch 20) | Mail reliability claim | delivery timing under failure; logs |
| U3 | Whether inventory module is enabled in production (code default `False`) | Stock reservation/deduction may not run at all | VPS `.env` / settings |
| U4 | Notification delivery surface (in-app only? email for which events?) | Feature completeness | notifications router + mail templates |
| U5 | Suspended/disabled buyer semantics (PATCH status exists; side effects unverified) | Permission boundary correctness | users/buyers routers + tests |
| U6 | Retention snapshot writer/cadence — reader exists, no producer found | Dashboard claims | retention service + cron/scheduler evidence |
| U7 | Effectiveness of PostgreSQL 18 tuning under real production load | Capacity and latency | `pg_stat_statements`, I/O timing, connection saturation, and slow-query review after a representative period |

## 9. Confidence summary

- **High-confidence core**: container topology, routing, auth trust chain,
  order state machine, idempotency, outbox mechanism, data model.
- **Medium/low**: exact admin UI behaviors, mail delivery guarantees,
  production inventory flag, suspension lifecycle.
- The diagrams preserve these labels — nothing inferred is drawn as
  confirmed architecture.

## 10. Modular monolith structure (enforced)

The backend is a modular monolith: vertical feature modules under
`app/modules/`, cross-cutting infrastructure under `app/platform/`, with an
exact, cycle-free dependency graph enforced by `backend/tests/test_architecture.py`
(16 tests — see `docs/architecture/modular-monolith-final-report.md` for the
full DoD report).

**Feature modules and ownership**

| Module | Owns | Routers |
| --- | --- | --- |
| `administration` | Super Admin, `system_settings`, `audit_events`/`auth_audit_logs`/`retention_snapshots` access, DB inspector, Loki logs | `router.py`, `system_logs_router.py`, `business_content_router.py` |
| `buyers` | `portal_users`, onboarding/approval/users flows | `admin_router.py`, `onboarding_router.py`, `users_router.py` |
| `catalog` | Products, categories, images, enhancement, staged uploads, catalog V2 | `products_router.py`, `router.py`, `uploads_router.py` |
| `inventory` | `stock_adjustments`, reservation/deduction (flag-gated) | — |
| `media` | `media_assets`, enhancement jobs | `router.py` |
| `notifications` | notifications, `email_outbox`/`sms_outbox`, outbox flusher | `router.py` |
| `orders` | Orders, items, status history, idempotency keys, state machine | `router.py`, `admin_router.py` |
| `reporting` | Buyer retention/portal analytics and the read-only Super Admin cockpit read model | `portal_router.py`, `admin_buyers_router.py`, `cockpit_router.py`, `cockpit_service.py` |

**Dependency DAG (exact contract, asserted as equality):**

```
administration → buyers, catalog, inventory, media, notifications, orders, reporting
buyers → (none) · catalog → (none) · notifications → (none)
inventory → catalog · media → catalog
orders → buyers, inventory, notifications
reporting → buyers, catalog, notifications, orders   (read-model; order state is consumed through `orders.public`)
```

**Rules:**

- Cross-module imports must target `app/modules/<mod>/public.py` (or
  `worker.py`); internal files are private.
- Composition roots (`app/main.py`, `app/worker.py`) wire only router
  entrypoints and `public`/`worker` facades.
- `app/platform/` never imports `app.modules.*`; domain providers register
  into platform hooks (user loader, settings provider) at the composition root.
- Reporting and database inspection run read-only; business writes live in the
  owning module.
- Root aliases `app/config.py`, `app/database.py`, `app/dependencies.py` are
  inert re-exports (test/script compat only) and are not imported by active
  app code.

## Artifacts

| File | What it answers |
|---|---|
| `docs/architecture/system-context.dot` | Who/what surrounds the system (L1) |
| `docs/architecture/system-containers.dot` | Deployable units and routing (L2) |
| `docs/architecture/business-flow.dot` | Buyer journey + order lifecycle with confidence labels |
| `docs/architecture/system-model.evidence.md` | Evidence index per claim |
| `docs/architecture/system-model.summary.md` | Compact summary + next actions |

> Regenerate diagrams: `dot -Tsvg docs/architecture/system-context.dot -o docs/architecture/system-context.svg` (and same for the other two).
