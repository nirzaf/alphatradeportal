# ALPHA TRADE CENTRE — Architecture Understanding (Current State)

> Produced by the **Architecture Visualization** plugin: `explore` router →
> `system-modeler` (primary) + `graphviz` (diagram foundation), with the
> Business Application Fitness reference applied (B2B e-commerce platform).
> **Current state only.** Every claim below is tagged with confidence and
> source evidence. Diagram sources: `system-context.dot`,
> `system-containers.dot`, `business-flow.dot` (Graphviz — render with
> `dot -Tsvg -O` or open in a DOT viewer).

---

## 1. What this system is

ALPHA TRADE CENTRE is a **B2B wholesale ordering platform for the Sri Lankan
market**. Three web portals share one backend and one database:

- **Buyer Portal** (`alphatradecentre.com`) — business customers browse a
  catalog, build a cart, submit orders, and track order history.
  `buyers-frontend/` (React 19 + Vite).
- **Admin Console** (`admin.alphatradecentre.com`) — ALPHA TRADE CENTRE staff manage
  orders, approve buyers, curate the catalog, and view KPIs.
  `admin-frontend/` (React 19 + Vite).
- **Super Admin Portal** (`superadmin.alphatradecentre.com`) — platform operators
  manage users, override order decisions, view system settings, audit logs,
  and health checks. Requires OTP elevation.
  `super-admin-frontend/` (React 19 + Vite).
- All portals share `packages/shared` (`@alphatrade/shared`): auth client,
  API client, i18n (EN / SI / TA), types, and common UI components.
  *(high — README, AGENTS.md, monorepo layout)*

The business domain has three actors: **Buyer** (registered business
customer), **Administrator** (staff, MFA-protected), and **Super Administrator**
(elevated admin with OTP, platform-level controls).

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
- **External systems**: Office365 SMTP (`mail@quadrate.lk`) for all outbound
  mail; Neon Postgres for nightly offsite backup; a co-located **l4l stack**
  (Caddy/Medusa/Postgres/Redis/Meilisearch/Storefront) shares the VPS but is
  **hard-isolated** — never routed through or restarted by portal
  operations. *(high — DEPLOYMENT.md hard constraint)*

## 3. Containers (L2)

| Container | Tech | Role | Ports |
|---|---|---|---|
| `alphatrade-nginx` | nginx 1.27-alpine | Reverse proxy; serves all three built SPAs and the CDN; `/api/auth/*` → auth, `/api/*` → app; rate limiting; Origin CA TLS | host `127.0.0.1:8081/8443` |
| `alphatrade-auth` | Node 22, Better Auth 1.6 + Hono | Email/password auth, sessions, JWT/JWKS (EdDSA), TOTP 2FA, verification/reset mail | `:3000` (internal) |
| `alphatrade-app` | Python FastAPI + Uvicorn | REST API: catalog, products, orders, buyers, users, onboarding, notifications, portal; SQLAlchemy 2.0 async; outbox flusher task | `:8000` (host-published in the 2026-08-12 runtime snapshot; intended internal) |
| `alphatrade-db` | PostgreSQL 16 | Single primary datastore (`alphatrade`) | `:5432` (host-published in the 2026-08-12 runtime snapshot; intended internal) |
| `alphatrade-rustfs` | RustFS | S3-compatible product image storage and CDN origin | `:9000/:9001` (internal) |
| `migrate` / `auth-migrate` | Alembic one-shots | Schema migrations before app/auth start | — |

*(high — docker-compose*.yml, nginx/snippets/api.conf, DEPLOYMENT.md)*

**Auth topology (important):** there are **two user stores with a link**.
Better Auth owns `auth_users` / `auth_sessions` / `auth_accounts` /
`auth_jwks` / `auth_two_factor` in the same Postgres; the FastAPI backend owns
`portal_users` (role, status, business profile) and links via
`auth_user_id` (unique). The backend verifies auth-service JWTs (EdDSA,
issuer/audience) and maps `sub` → portal profile; `/api/admin/**` additionally
requires admin role + MFA. *(high — AGENTS.md, migrations 002, auth.ts)*

## 4. Business capabilities & entity map

| Capability | Evidence (high) |
|---|---|
| Buyer account lifecycle | `portal_users.status`: `email_unverified → pending_approval → active`, plus `suspended`/`disabled`; onboarding + buyers routers; seed/demo flows |
| Order lifecycle | `ORDER_TRANSITIONS`: `submitted → approved/rejected → processing → dispatched → delivered`, cancellations at approved/processing/dispatched |
| Catalog & stock | `products`, `stock_adjustments`; optional inventory module (`enable_inventory`) gates reservation/deduction |
| Notifications & mail | `notifications` table + `email_outbox`; outbox flusher background task; `mail_service` |
| Audit | `audit_events` + `auth_audit_logs`; audit_service records actor + request_id |
| Idempotent ordering | `idempotency_keys` (unique key, 24h retention) — order submission requires `Idempotency-Key` header |
| Buyers/KPI views | buyers router + retention snapshots (admin dashboards) |

**Order lifecycle state machine** (from `backend/app/services/order_state.py`):

```
submitted ──► approved ──► processing ──► dispatched ──► delivered
    │             │             │              │
    └── rejected  └── cancelled ┴── cancelled ─┘   (reason required)
```

Stock effects (reserve on processing, deduct on dispatched, release on
cancel) run **only** when the optional inventory module is enabled.
*(high — order_state.py; medium — module optionality is config-gated)*

## 5. End-to-end paths

### 5.1 Buyer registration → ordering (business flow)
1. **Sign up** — buyer submits name/email/password to auth-service; a
   verification email is sent **directly via nodemailer → SMTP**
   (auth-service does NOT use the app's outbox). *(high:
   auth-service/src/mailer.ts, auth.ts)*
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
- **Two mail paths**: (a) auth-service sends verification/reset mail
  **directly** via nodemailer; (b) the app queues order mail in
  `email_outbox`, the background flusher drains it and calls
  `POST /internal/mail/send` (x-internal-mail-token) on auth-service, which
  relays via nodemailer. Buyer approval/rejection mail is sent directly
  from the buyers router (path b without queueing). *(high: mailer.ts,
  mail_service.py, server.ts, outbox_service.py)*
- **JWKS + JWT**: auth-service publishes EdDSA public keys at
  `/api/auth/jwks`; backend fetches and verifies tokens (10-min expiry,
  issuer/audience checks). *(high: auth.ts, AGENTS.md)*
- **Rate limiting**: nginx `limit_req` zones on `/api/` and `/api/auth/`.
  *(high: nginx/snippets/api.conf)*

## 6. Data topology

Single Postgres `alphatrade` database, Alembic-managed (current head:
`011_catalog_performance_indexes`; migrations `001_initial` through `011`).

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
the order lifecycle state machine, admin MFA requirement, JWT verification,
idempotency-key requirement, and outbox fan-out. It does **not** document:
- The buyer approval workflow's exact statuses and admin actions as a
  business rule reference (partially inferable from routers).
- SMTP/outbox retry semantics and backoff policy.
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

## 9. Confidence summary

- **High-confidence core**: container topology, routing, auth trust chain,
  order state machine, idempotency, outbox mechanism, data model.
- **Medium/low**: exact admin UI behaviors, mail delivery guarantees,
  production inventory flag, suspension lifecycle.
- The diagrams preserve these labels — nothing inferred is drawn as
  confirmed architecture.

## Artifacts

| File | What it answers |
|---|---|
| `docs/architecture/system-context.dot` | Who/what surrounds the system (L1) |
| `docs/architecture/system-containers.dot` | Deployable units and routing (L2) |
| `docs/architecture/business-flow.dot` | Buyer journey + order lifecycle with confidence labels |
| `docs/architecture/system-model.evidence.md` | Evidence index per claim |
| `docs/architecture/system-model.summary.md` | Compact summary + next actions |

> Regenerate diagrams: `dot -Tsvg docs/architecture/system-context.dot -o docs/architecture/system-context.svg` (and same for the other two).
