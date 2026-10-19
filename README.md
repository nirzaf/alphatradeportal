# ALPHA TRADE CENTRE – Buyers Portal

A production-grade B2B wholesale ordering platform for the Sri Lankan market, built as a multi-service Docker stack with a shared package for cross-portal code.

> **Last code audit:** 2026-10-19
> **Backend repository migration head:** `055_configurable_selling_units`
> **Documentation map:** [`docs/README.md`](docs/README.md)

## Documentation

Use [`docs/README.md`](docs/README.md) to choose the authoritative current
document and distinguish it from dated audit evidence. The primary references
are:

- [`docs/PROJECT_FEATURES.md`](docs/PROJECT_FEATURES.md) — canonical product
  specification, status matrix, and feature-to-code map.
- [`docs/API.md`](docs/API.md) and [`docs/openapi.json`](docs/openapi.json) —
  API guide and generated FastAPI contract.
- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — exact-commit production release,
  verification, preservation, and rollback runbook.
- [`docs/RELIABILITY.md`](docs/RELIABILITY.md) and
  [`docs/DEBUGGING.md`](docs/DEBUGGING.md) — invariants, failure recovery, and
  safe diagnosis.
- [`docs/PORTAL_ACCESS.md`](docs/PORTAL_ACCESS.md) — Super Admin cross-portal
  support access and authenticated browser-debugging procedure.
- [`AGENTS.md`](AGENTS.md) — the complete command reference and coding-agent
  ownership boundaries.

Run `pnpm run check:docs` after changing routes, behavior, migrations, commands,
or documentation. Historical test counts are evidence for their dated audit,
not a substitute for the current release gates.

## Getting Started

### Prerequisites

- Docker and Docker Compose v2
- Node.js 24.19.0 and pnpm 12.1.0. pnpm is the repository package manager;
  it uses one shared workspace virtual store and a machine-level
  content-addressable cache while keeping workspace `node_modules` isolated
  through symlinks.
- Python 3.12+

### Auth-service migrations

`pnpm --filter alpha-trade-auth-service run auth:migrate` runs the repository-owned, fail-closed Better Auth 1.7
credential-account backfill before the version-matched `auth` CLI schema
migration. It refuses unexpected provider IDs, duplicate credential accounts,
or issuer/account-ID collisions instead of guessing identity ownership. The
Admin/Super Admin migration helper runs only after that schema migration
succeeds.

### 1. Configure environment

```bash
cp .env.example .env
```

Edit `.env` and set all required values. At minimum you need:

- `DB_PASSWORD` – PostgreSQL password
- `BETTER_AUTH_SECRET` – Auth-service encryption/signing secret
- `AUTH_BASE_URL` / `AUTH_JWT_ISSUER` – Public `https://api.${BASE_DOMAIN}` URL used by auth links and JWT validation in production
- `AUTH_JWKS_URL` – Internal Better Auth JWKS endpoint in local Compose; public API hostname in production
- `INTERNAL_MAIL_TOKEN` – FastAPI-to-auth-service mail token
- `MAIL_PROVIDER` – Selects the centralized mail transport (`usesend`, `resend`, or `smtp`); production uses `usesend`
- `USESEND_API_KEY` / `USESEND_FROM` – UseSend gateway credential and approved mailbox when `MAIL_PROVIDER=usesend`
- `RESEND_API_KEY` – Resend credential, stored only in deployment secrets when `MAIL_PROVIDER=resend`
- `SMTP_PASSWORD` – Fallback SMTP credential, required only by the SMTP transport (the current production Compose interpolation still expects it)
- `CORS_ORIGINS` – Comma-separated allowed origins
- `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` – Initial admin account
- `SUPER_ADMIN_OTP_EMAIL` – Server-only security mailbox for Super Admin OTP delivery; it is never rendered in the portal

### 2. Start the development stack

```bash
docker compose up -d
```

This starts PostgreSQL, runs Alembic migrations, starts the FastAPI backend with hot-reload, starts RustFS for product image storage, and serves the Buyer frontend via Nginx on port **8080**.

### 3. Seed the database

```bash
docker compose --profile seed run --rm seed
```

Creates the admin account and (optionally) demo buyer data. Set `SEED_INCLUDE_DEMO_DATA=true` in `.env` to include sample products and a buyer account.

### 4. Access the application

| Service              | URL                        |
| -------------------- | -------------------------- |
| Buyer Portal (Nginx) | http://localhost:8080      |
| Backend API          | http://localhost:8000      |
| API docs (Swagger)   | http://localhost:8000/docs |

Admin and Super Admin local UIs are served by the Vite dev servers below
(`http://localhost:5174` and `http://localhost:5175`). The development Nginx
mount serves only the Buyer build.

### Observability stack

Start Grafana, Loki, and Vector for end-to-end request tracing across `backend`, `auth-service`,
`nginx`, PostgreSQL, all three production worker containers, and the health monitor. Vector
includes `ckc-worker-1`, `ckc-worker-media-1`, `ckc-worker-maintenance-1`, and
`alphatrade-health-monitor`; the production `pnpm run start` workflow enables this profile
automatically so the Super Admin live-log console remains available:

```bash
# local-only: Loki and Grafana bind to 127.0.0.1 on ports 3100 and 3001
docker compose --profile observability up -d
```

After startup, capture `x-correlation-id` from API responses (`x-request-id` alias is also accepted).

For one request trace, use:

```bash
curl -H "Authorization: Bearer <super-admin-jwt>" \
  "http://localhost:8000/api/v1/system/logs/<correlation_id>"
```

To search wider ranges from Super Admin, prefer the log proxy endpoints:

```bash
curl -H "Authorization: Bearer <super-admin-jwt>" \
  "http://localhost:8000/api/v1/super-admin/logs?service=alphatrade-app&level=error&q=correlation_id&limit=200"
```

AI agents can query Grafana/Loki directly when scripted:

```bash
# Query range helper in raw Loki:
curl "http://127.0.0.1:3100/loki/api/v1/query_range?query=%7Bservice%3D~%22alphatrade-(app%7Cauth%7Cnginx)%22%7D%20%7C~%20%22correlation_id%22&limit=200"
```

```bash
# Export matching rows for handoff
curl -H "Authorization: Bearer <super-admin-jwt>" \
  "http://localhost:8000/api/v1/super-admin/logs/export?service=alphatrade-app&format=csv" \
  -o system-logs.csv
```

Use Grafana UI for trend dashboards, and the API endpoints above for reproducible,
machine-readable incident investigation. Production keeps both observability ports on loopback;
use an SSH tunnel or the authenticated Super Admin APIs instead of exposing them publicly.
Production Compose also requires an explicit `GRAFANA_ADMIN_PASSWORD`.

Daily production observation and remediation follow
[`docs/MAINTAINER_LOG_OPERATIONS.md`](docs/MAINTAINER_LOG_OPERATIONS.md). The scheduled 08:00
Asia/Colombo loop is non-interactive, starts with read-only health/log inspection, uses only
pre-provisioned credentials, validates the smallest fix before deployment, and stops before
mutation, commit, or push whenever credentials or checks are unavailable.

### Local frontend development

For faster iteration, run the Vite dev servers separately from the pnpm workspace (commands run from the repo root):

```bash
pnpm install

# Buyer portal (port 5173)
pnpm run dev:buyers-frontend   # → http://localhost:5173 (/api/auth -> :3000, /api -> :8000)

# Admin console (port 5174)
pnpm run dev:admin-frontend    # → http://localhost:5174 (/api/auth -> :3000, /api -> :8000)

# Super Admin portal (port 5175)
pnpm run dev:super-admin-frontend  # → http://localhost:5175 (/api/auth -> :3000, /api -> :8000)
```

Catalog Staff accounts are created and managed by Admins from the Admin console.
This restricted role can manage products and media and publish promotional banners,
using email OTP at sign-in. It cannot access buyer/order administration, reporting,
settings or staff-account management. See [portal access](docs/PORTAL_ACCESS.md).

## Testing

Install the versioned JavaScript and Python test dependencies from a clean checkout:

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements-test.txt
```

Run `pnpm run test` for the fast unit, component, typecheck, and backend suite.
[`AGENTS.md`](AGENTS.md) is the complete command reference and
[`docs/TEST_AUTOMATION_STATUS.md`](docs/TEST_AUTOMATION_STATUS.md) records the
blocking gates, the navigation gate family, Playwright suites, and the coverage
policy. The release-critical commands are:

| Command                      | Purpose                                                                                                         |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `pnpm run check:phase`       | Full modernization quality gate: `check:agent`, migration safety, formatting, lint, types, docs, contract, i18n |
| `pnpm run test:ci`           | Complete local release gate: documentation, build, coverage, PostgreSQL integration, and blocking Playwright    |
| `pnpm run test:e2e:blocking` | Blocking smoke/regression journeys; a pass on retry is still a failure                                          |
| `pnpm run test:navigation`   | Static, tooling, unit, and browser tiers of the URL-authoritative navigation contract                           |
| `pnpm run test:operational`  | Dump/restore drill against an isolated target; manual and warn-only                                             |
| `pnpm run diagnose`          | Read-only sanitized health, Compose, migration, entity, and focused-log diagnostic snapshot                     |

Run `pnpm run test:ci` locally before pushing; deploy only the exact commit
that passed. Apply Alembic through the current head before recreating the API
service. Migration 033 replaces the legacy product categories and moves
existing products without a supplied mapping into `GENERAL HOUSEHOLDS`.

### Disposable test stacks

- **Isolation.** Docker-backed commands use only `docker-compose.test.yml` under
  the fixed `alphatrade-test` project name and generate fresh database and
  service credentials for each run. PostgreSQL, Mailpit, and RustFS use
  disposable storage and test-only credentials.
- **Provider proofs.** A deterministic failing Resend endpoint proves automatic
  SMTP fallback through Mailpit. Gemini workers do not start.
- **OTP tracing (agent aid).** The isolated stack enables the temporary
  `OTP_TRACE_ENABLED` aid: Buyer, Admin, and Super Admin codes are emitted as
  structured `test_otp_trace` events in `test-auth` logs. Read them with
  `pnpm run test:otp -- <recipient> [purpose]`. For automation, set
  `OTP_TRACE_LOG_FILE` to a mounted file, or override `TEST_AUTH_COMPOSE_FILE`
  and `TEST_AUTH_CONTAINER_NAME` when reading compose logs.
- **Rate limiting.** The per-IP auth limiter is disabled because every browser
  reaches auth through one disposable Docker gateway. The auth service rejects
  OTP tracing or a disabled limiter when `ENVIRONMENT=production`. Ordinary and
  production SMS diagnostics stay masked and never contain OTP values.
- **Without Docker networking.** `TEST_DATABASE_URL` lets the integration suite
  use an already-isolated PostgreSQL database; `TEST_DATABASE_PSQL_URL` enables
  the same local backup and restore drill.
- **Artifacts.** On failure, browser diagnostics and service logs are retained
  under `.test-artifacts/`. The restore drill always writes its compact report
  there.

### Automated and staging runs

- For AI and automation runs, read OTPs from `test_otp_trace` logs instead of
  Mailpit with `E2E_AUTONOMOUS_OTP=true pnpm run test:e2e`,
  `pnpm run test:e2e:agent`, or `pnpm run test:e2e:logs-otp`.
- To point the suite at a staging stack, export `BUYER_URL`, `ADMIN_URL`,
  `SUPER_ADMIN_URL`, `TEST_AUTH_URL`, `TEST_APP_URL`, and
  `E2E_OTP_SOURCE=logs`. These paths are intended only for disposable test
  stacks and do not affect production behavior.
- `pnpm run test:e2e:native` skips Compose entirely and drives Playwright
  against already-running local services.

## Production Deployment

[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) is the only full tunnel-aware
release, verification, preservation, and rollback procedure, and
[`docs/PRODUCTION_DEPLOYMENT.md`](docs/PRODUCTION_DEPLOYMENT.md) is the compact
configuration reference. Production traffic reaches `127.0.0.1:8081` through a
Cloudflare Tunnel with a Cloudflare Origin CA certificate for
`${BASE_DOMAIN}` and `*.${BASE_DOMAIN}`; the certificate and key stay in the
VPS-only `nginx/ssl/` mount and are never committed. The co-located `l4l`
Compose project is out of scope and must not be restarted or modified.

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
docker compose --profile seed run --rm seed
```

Production overrides hide the PostgreSQL port, run four Uvicorn workers via
`fastapi run`, build all three SPAs inside the Nginx image, serve product images
from RustFS through the CDN, set `restart: always`, and apply container resource
limits. For a direct-origin deployment outside the tunnel topology, a Certbot
profile is available:

```bash
docker compose --profile certificates run --rm certbot certonly \
  --webroot --webroot-path /var/www/certbot \
  -d your-domain.com --email ops@your-domain.com --agree-tos
```

## Scripts

[`AGENTS.md`](AGENTS.md) Common Workflows is the complete, verbatim command
reference for all 76 root scripts. The most-used entries:

| Command                                                | Description                                                                                        |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `pnpm run dev`                                         | Buyer SPA dev server; `dev:admin-frontend` / `dev:super-admin-frontend` for the others             |
| `pnpm run build`                                       | Build all services (three frontends, backend, auth-service, e2e) plus infrastructure syntax checks |
| `pnpm run start`                                       | Production stack via docker compose                                                                |
| `pnpm run db:migrate` / `pnpm run db:seed`             | Alembic migrations and PostgreSQL seeding                                                          |
| `pnpm run check:docs`                                  | Validate the complete tracked Markdown set and current migration-head ownership                    |
| `pnpm run check:phase`                                 | Full modernization quality gate                                                                    |
| `pnpm run test` / `pnpm run test:ci`                   | Fast all-service suite / complete local release gate                                               |
| `PYTHONPATH=backend python3 scripts/export_openapi.py` | Regenerate the OpenAPI spec, then `pnpm run generate:api`                                          |

## Environment Variables

[`.env.example`](.env.example) is the authoritative full list. The variables
that need explanation beyond their name:

| Variable                                                             | Description                                                                                                                                                  | Default                                                                                                                    |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `BASE_DOMAIN` / `PORTAL_DOMAIN`                                      | Base domain for all subdomains and the primary portal domain                                                                                                 | `localhost` / `${BASE_DOMAIN}`                                                                                             |
| `AUTH_JWKS_URL`                                                      | JWKS URL used by FastAPI                                                                                                                                     | Internal `http://auth-service:3000/api/auth/jwks` locally; public `https://api.${BASE_DOMAIN}/api/auth/jwks` in production |
| `AUTH_JWT_ISSUER` / `AUTH_JWT_AUDIENCE`                              | JWT `iss` and `aud` claims                                                                                                                                   | `https://api.${BASE_DOMAIN}` / `alpha-trade-fastapi`                                                                       |
| `MAIL_PROVIDER` / `MAIL_FALLBACK_PROVIDER`                           | Centralized auth-service mail transport and fallback                                                                                                         | `smtp` in source defaults; production sets `usesend` with `resend`                                                         |
| `USESEND_API_BASE_URL` / `USESEND_FROM`                              | UseSend gateway origin and approved Microsoft 365 mailbox or alias                                                                                           | `https://mailserver.quadrate.lk/api/v1` / `mail@alphatradecentre.com`                                                      |
| `SMS_PROVIDER` / `TEXTLK_API_TOKEN` / `TEXTLK_SENDER_ID`             | Buyer OTP and business-SMS transport plus the server-only Text.lk credential and approved sender ID                                                          | Source defaults to `console` outside production; `.env.example` pins `disabled`; production should use `textlk`            |
| `VITE_API_URL` / `VITE_BASE_DOMAIN`                                  | Frontend API origin and base domain for cross-portal links; never hard-code a base domain in executable source                                               | `/api` / `${BASE_DOMAIN}`                                                                                                  |
| `RUSTFS_BUCKET` / `FEEDBACK_STORAGE_BUCKET` / `CLAIM_STORAGE_BUCKET` | Public product bucket plus the private feedback-artifact and claim-attachment buckets; the private buckets must remain separate from the public media bucket | `products` / `feedback-private` / `claims-private`                                                                         |
| `FEEDBACK_ARTIFACT_RETENTION_DAYS`                                   | Maximum private feedback artifact retention enforced by the cleanup loop                                                                                     | `14`                                                                                                                       |
| `INVOICE_SIGNING_SECRET`                                             | Dedicated secret for seven-day public invoice tokens; production requires at least 32 characters                                                             | –                                                                                                                          |
| `GEMINI_MODEL` / `GEMINI_ALLOWED_MODELS` / `GEMINI_BATCH_ENABLED`    | Default and allowlisted image-editing models and the discounted asynchronous Batch API                                                                       | `gemini-3.1-flash-lite-image` / Flash Lite + Flash / `true`                                                                |
| `RELEASE_SHA` / `DEPLOYED_AT`                                        | Immutable release identity written by deployment automation                                                                                                  | `unknown` outside deployment                                                                                               |

Database, health, object-storage, and batch-polling deadline variables are
bounded in `backend/app/platform/settings/config.py` and documented in
[`docs/PRODUCTION_DEPLOYMENT.md`](docs/PRODUCTION_DEPLOYMENT.md).

## Architecture

Portal behavior that is easy to regress is summarized below. Status and
verification qualifications live in
[`docs/PROJECT_FEATURES.md`](docs/PROJECT_FEATURES.md) §12, §13, and §22.
WCAG 2.2 AA remains a target.

- **Admin business content:** the editor confirms before discarding unsaved
  changes on Dashboard section changes, header notification navigation, logout,
  and browser Back/Forward. Cancelling keeps the draft and URL. Campaign
  broadcasts require saved banner settings and confirm the saved campaign.
- **Media picker:** paginated, keeps selections across pages, and presents
  retryable library and upload errors.
- **Buyer history:** 10-row server pagination with URL-backed search, genuine
  destination links, Saved retry, a latest-order status card, and six Sri Lankan
  calendar months of server-aggregated spending.
- **Admin and Super Admin refinements:** keyboard upload in the Admin console;
  save protection, dialog-local feedback, and screenshot preview dimensions in
  Super Admin feedback review.
- **Side panels:** the Buyer catalog filter rail and the Admin and Super Admin
  navigation rails are collapsible. Desktop state persists locally and derives
  from the URL. Mobile uses a drawer with a scrim, Escape handling, and no
  horizontal page overflow. Compact repeated actions use shared Lucide icons
  with tooltips; save, submit, approval, rejection, archive, restore, and
  security actions keep visible text labels.

```
Internet ──▶ Nginx (SSL, HTTP/2, Gzip, static caching)
               │
               ├── ${BASE_DOMAIN} ──▶ Buyer Portal SPA (React + Vite)
               ├── admin.${BASE_DOMAIN} ──▶ Admin Console SPA (React + Vite)
               ├── superadmin.${BASE_DOMAIN} ──▶ Super Admin SPA (React + Vite)
               ├── api.${BASE_DOMAIN}/api/auth/* ──▶ Better Auth :3000
               ├── api.${BASE_DOMAIN}/api/* ──▶ FastAPI (Uvicorn) :8000
               │                                        │
               │                                        └──▶ PostgreSQL :5432
               ├── cdn.${BASE_DOMAIN} ──▶ RustFS (S3-compatible object storage) :9000
               │
               └── /* ──▶ Static SPA builds (buyer + admin + super-admin)
```

| Layer              | Technology                                                                                   | Purpose                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Reverse proxy      | Nginx 1.27 (Alpine)                                                                          | SSL termination, HTTP/2, Gzip, static asset caching, API proxy, CDN proxy, rate limiting                                                                                                                                                                                                                                                                                                         |
| Buyer Portal       | React 19 + Vite 6                                                                            | Buyer SPA: catalog, cart, order history, dashboard                                                                                                                                                                                                                                                                                                                                               |
| Admin Console      | React 19 + Vite 6                                                                            | Admin SPA: order management, buyer approval, catalog, KPIs; accessible to active Admins and elevated Super Admins                                                                                                                                                                                                                                                                                |
| Super Admin Portal | React 19 + Vite 6                                                                            | Super Admin cockpit plus user management, bulk actions, order overrides, curated database inspection, live logs, settings, audit, communications, and health; email-OTP elevation required                                                                                                                                                                                                       |
| Shared Package     | TypeScript (`@alphatrade/shared`)                                                            | Auth client, API client, i18n runtime and dictionaries, types, common UI components                                                                                                                                                                                                                                                                                                              |
| Authentication     | Better Auth + TypeScript                                                                     | Email/password, verified-mobile buyer auth, sessions, verification/reset, Admin email OTP, Super Admin email OTP, JWT/JWKS                                                                                                                                                                                                                                                                       |
| Email delivery     | UseSend HTTPS API (production); Resend fallback                                              | Centralized auth and business mail through the auth service; high-priority delivery headers                                                                                                                                                                                                                                                                                                      |
| SMS delivery       | Text.lk via `sms_outbox` queue                                                               | Mandatory buyer registration OTP, invoice download links, promotional campaign broadcasts                                                                                                                                                                                                                                                                                                        |
| Background worker  | Python async supervisor                                                                      | Three production services partition thirteen supervised loops by `WORKER_GROUP`: email/SMS outboxes, campaign fan-out, back-in-stock alerts, product-image and image-variant jobs, media enhancement, staged-upload cleanup, reservation expiry, invoice cache rendering/cleanup, mail-transaction retention, catalog analytics retention, feedback-artifact cleanup, and claim-artifact cleanup |
| Backend            | FastAPI + Uvicorn                                                                            | REST API, authorization, async SQLAlchemy, notification SSE stream, super-admin operations                                                                                                                                                                                                                                                                                                       |
| Object Storage     | RustFS (S3-compatible)                                                                       | Product image storage with CDN proxy at `cdn.<domain>`                                                                                                                                                                                                                                                                                                                                           |
| Database           | PostgreSQL 18.4                                                                              | Primary data store                                                                                                                                                                                                                                                                                                                                                                               |
| Migrations         | Alembic                                                                                      | Async schema management                                                                                                                                                                                                                                                                                                                                                                          |
| Certificates       | Cloudflare Origin CA (production); Certbot available for direct-origin/reference deployments | TLS on the tunnel origin and optional ACME renewal                                                                                                                                                                                                                                                                                                                                               |

## Tech Stack

- **Backend:** Python 3.12, FastAPI, async SQLAlchemy 2.0 with `asyncpg`
  pooling, Alembic migrations, Pydantic v2 plus `pydantic-settings`, PyJWT with
  cryptographic verification of Better Auth EdDSA tokens, `email-validator`, and
  `boto3` for RustFS/S3 uploads.
- **Frontends (Buyer, Admin, Super Admin):** React 19 with TypeScript, Vite 6,
  `lucide-react` icons, Tailwind CSS 4 via `@tailwindcss/vite` plus CSS-variable
  modules in `packages/shared/src/styles/`, and `@alphatrade/shared` for auth,
  API, i18n, types, and common UI.
- **Infrastructure:** Docker Compose for local and production, separate Nginx
  dev/production configs, multi-stage builds, dependency-aware health checks on
  HTTP/database/storage services (the non-HTTP worker is verified through its
  process/import contract and logs), and non-root container execution.

## Project Structure

One pnpm workspace with three SPAs, a shared package, a FastAPI backend, and a
Better Auth service, all sharing one PostgreSQL database.

| Path                    | Owning service and entrypoint                      | Contents                                                                                                                                                     |
| ----------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `buyers-frontend/`      | Buyer Portal SPA — `src/main.tsx` → `src/App.tsx`  | `api/`, `components/{auth,catalog,dashboard/buyer,layout,common}`, `contexts/CartContext.tsx`; dev proxy `/api/auth/*`→:3000, `/api/*`→:8000                 |
| `admin-frontend/`       | Admin Console SPA — `src/main.tsx` → `src/App.tsx` | `api/{adminOrders,buyers,catalog}`, `components/{auth,dashboard,layout}`, isolated dashboard query state                                                     |
| `super-admin-frontend/` | Super Admin SPA — `src/main.tsx` → `src/App.tsx`   | `api/superAdmin.ts`, `DatabasePanel.tsx` (allowlisted read-only browser), `LogsPanel.tsx`, isolated privileged dialogs                                       |
| `packages/shared/`      | `@alphatrade/shared` — `src/index.ts`              | `i18n.tsx` (locale runtime) + `i18n/translations.ts` (dictionaries), `auth/`, `api/` (14 modules), `contexts/`, `hooks/`, `components/`, `types/`, `styles/` |
| `backend/`              | FastAPI — `app/main.py` (`app.main:app`)           | `app/modules/<domain>/` feature packages, `app/platform/` cross-cutting infrastructure, `app/worker.py`, `app/migrations/versions/` (Alembic)                |
| `auth-service/`         | Better Auth + Hono — `src/server.ts`               | `app.ts`/`auth-factory.ts`, `mailer.ts`, `templates.ts`, `otp-delivery.ts`, `delivery-ledger.ts`, `sms.ts`, seeding and migration helpers                    |
| `nginx/`                | Reverse proxy — `nginx.conf`, `nginx.dev.conf`     | Multi-stage `Dockerfile` building all three SPAs, `snippets/` per-root static and API proxy rules, `ssl/` and `letsencrypt/` mount points                    |
| `scripts/`              | Repository-owned gates and operations              | `check-docs.mjs`, `check-api-contract.mjs`, `check-agent.mjs`, `check-navigation-*.mjs`, `check_migration_safety.py`, `diagnose.py`, backup/storage runners  |
| `infra/`                | Host and cloud operations                          | `github-runners/deploy-commit`, `systemd/`, `aws/`, `free-monitoring/`                                                                                       |
| `observability/`        | Log pipeline                                       | `vector/vector.toml`, `loki/`, `grafana/`                                                                                                                    |
| `e2e/`                  | Playwright journeys                                | `critical-journeys`, `cross-service-auth`, `navigation-regressions`, `mobile-responsive`, `feedback-screenshot` specs and `helpers.ts`                       |
| `docs/`                 | Documentation handbook                             | [`docs/README.md`](docs/README.md) owns authority, classification, and the documentation gate                                                                |
| `docker-compose.yml`    | Local development stack                            | Overridden by `docker-compose.prod.yml`; `docker-compose.test.yml` is the disposable test topology                                                           |

The file-level map, including every backend module and platform package, is
[`docs/PROJECT_FEATURES.md`](docs/PROJECT_FEATURES.md) §23 and §24.

## API Endpoints

[`docs/API.md`](docs/API.md) is the human-readable guide and
[`docs/openapi.json`](docs/openapi.json) is the generated route authority.
FastAPI routes are canonical under `/api/v1`; the older `/api/*` compatibility
forms are rewritten by backend middleware. Primary flows:

| Method    | Path                                                   | Auth                   | Purpose                                                                                                                                 |
| --------- | ------------------------------------------------------ | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| ANY       | `/api/auth/*`                                          | Public/session         | Better Auth sign-in, registration/recovery, staff email OTP, JWT and sessions; Nginx routes this prefix to auth-service before `/api/*` |
| GET       | `/api/v1/health`, `/health/live`, `/health/ready`      | Public                 | Liveness and bounded dependency-aware readiness with release identity                                                                   |
| GET/PATCH | `/api/v1/users/me`, `/api/v1/onboarding/*`             | Session                | Portal profile, active status, and Buyer onboarding submission                                                                          |
| GET       | `/api/v1/portal`                                       | Active session         | Aggregated portal data including unread notification count                                                                              |
| GET       | `/api/v1/catalog`, `/api/v1/catalog/v2`                | Session                | Offset and cursor-paginated catalog with facets and search                                                                              |
| POST/GET  | `/api/v1/orders`, `/api/v1/orders/{order_number}`      | Buyer                  | Idempotent submission, owned history and detail, cancellation, invoice access                                                           |
| GET       | `/api/v1/invoices/{token}`                             | Public (token)         | Time-limited seven-day invoice download used by SMS/email links                                                                         |
| GET/PATCH | `/api/v1/admin/buyers*`                                | Admin + email OTP      | Buyer list with spend metrics and status transitions                                                                                    |
| GET/POST  | `/api/v1/admin/orders*`                                | Admin                  | Review, approve, reject, alter, fulfilment, items, and shipment                                                                         |
| ANY       | `/api/v1/admin/products*`, `/api/v1/admin/categories*` | Admin                  | Product CRUD, bulk upsert, archive/restore, SKU availability, configurable categories                                                   |
| ANY       | `/api/v1/admin/media*`                                 | Admin                  | Media library CRUD, upload, and durable Gemini enhancement review                                                                       |
| GET/PATCH | `/api/v1/notifications*`                               | Session                | Notification list, mark-read, and the authenticated SSE `notification.changed` stream                                                   |
| POST      | `/api/auth/admin/*-otp`, `/api/auth/super-admin/*-otp` | Session                | Staff email OTP request and verification                                                                                                |
| ANY       | `/api/v1/super-admin/*`                                | Super Admin (elevated) | Users, overrides, allowlisted database inspection, Loki logs, settings, audit, health, cockpit summary, outbox retry                    |
| GET/PATCH | `/api/v1/admin/business-content*`                      | Admin                  | Audited customer-facing content and promotional broadcast                                                                               |
| GET       | `/api/v1/system/logs/{correlation_id}`                 | Super Admin (elevated) | Reconstruct one request by correlation ID                                                                                               |

`GET /api/v1/notifications/stream` is declared `include_in_schema=False` because
it returns `text/event-stream`, so its absence from `docs/openapi.json` is
intentional.

## Database Schema

Alembic owns the portal schema in `backend/app/migrations/versions/` through
head `055_configurable_selling_units`; Better Auth owns `auth_users`,
`auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_jwks`,
`auth_two_factor` (legacy compatibility TOTP data, not the current staff login
gate), and `auth_super_admin_challenges`.

Portal tables cover `portal_users` and their lifecycle context, `products`,
`product_categories`, `orders`, `order_items`, `order_item_adjustments`,
`order_status_history`, `idempotency_keys`, `notifications`, `email_outbox`,
`sms_outbox`, `audit_events`, `auth_audit_logs`, `retention_snapshots`,
`stock_adjustments`, `system_settings`, `staged_product_uploads`,
`product_image_enhancements`/`product_image_jobs`, `media_assets`/
`media_asset_jobs`, and `communication_delivery_events`.

Canonical actor permissions and account/order/inventory/invoice side effects are
documented in [Business lifecycles](docs/BUSINESS_LIFECYCLES.md). All order
status writers—including shipment, reservation expiry, and Super Admin
override—use the Orders lifecycle service. The runtime `enable_inventory`
setting is resolved once per operation. Invoice revocation is authoritative in
PostgreSQL; a supervised worker retries archived cache-object deletion.
Per-table columns and constraints are owned by the migrations and by
[`docs/PROJECT_FEATURES.md`](docs/PROJECT_FEATURES.md) §14.

## Authentication

OTP emails use a compact branded layout with the code, expiry, and a short
security reminder. Buyer registration also includes a brief email-verification note.

Better Auth owns credentials and browser sessions. `@alphatrade/shared` provides
the auth client, token manager, and API client that all three SPAs import. React
keeps the Better Auth session in a secure HttpOnly cookie and requests a
short-lived in-memory JWT for FastAPI calls. FastAPI validates the JWT through
Better Auth JWKS, loads the current `portal_users` row, and enforces status,
role, session verification/elevation, and ownership. Nginx sends `/api/auth/*`
to the auth service and the broader `/api/*` namespace to FastAPI; production
Compose builds set `VITE_API_URL=/api` so browser session/auth requests remain
same-origin, while the direct `api.<VITE_BASE_DOMAIN>` host remains available
for health, JWKS, and documented API operations.

- **Buyer:** registration requires a successful Text.lk SMS delivery before the
  account is retained; the optional email receives the same code as a
  supplemental copy but cannot replace SMS. After one-time mobile verification,
  sign-in uses mobile number and password, and an unverified sign-in returns to
  the OTP screen for a fresh code.
- **Admin:** email/password plus a required session-bound 6-digit **email OTP**.
  Verification stamps `mfaVerifiedAt`, which the JWT exposes as the
  compatibility field `mfa: true` to satisfy FastAPI's Admin gate. Authenticator
  TOTP is not the current Admin login gate.
- **Super Admin:** email/password plus a required six-digit email OTP granting a
  seven-day elevated read session. After credentials succeed, the portal requests
  the OTP automatically and never displays its destination; the server sends it
  to `SUPER_ADMIN_OTP_EMAIL`. Privileged mutations additionally require a fresh
  step-up plus a 10–500 character reason and the endpoint-specific typed
  confirmation phrase. JWTs carry `super_admin_elevated`,
  `super_admin_elevated_at`, and `super_admin_elevated_until`; absent or expired
  elevation fails closed and the SPA reopens OTP verification. Passwords can be
  recovered through the verified-email, one-time reset-link flow, which revokes
  existing sessions.
- **Auth-service health:** `/health` is the compatibility process endpoint,
  `/health/live` is process-only, and the internal `/health/ready` performs
  bounded database and session-schema probes then exercises the pre-provisioned
  EdDSA key through sign/verify without creating users or sessions.
  `auth:migrate` provisions that key so recurring health checks stay read-only.

The Super Admin Buyer Portal and Admin Console links offer **Open as**: select
an existing user and open their portal without a reason field or typed confirmation in a
new tab while retaining the Super Admin dashboard and login. Support sessions
last up to 15 minutes, retain target permissions/account restrictions, and
attribute business audit events to the operator, with an automatic support-access
reason. Account-security operations
are unavailable. The security boundary and authenticated browser procedure are
documented in [`docs/PORTAL_ACCESS.md`](docs/PORTAL_ACCESS.md).

Email verification, password reset, Admin OTP, Super Admin OTP, account notices,
and business outbox mail all use the centralized auth-service mail endpoint.
Production selects the UseSend HTTPS gateway with `MAIL_PROVIDER=usesend` and
retries through Resend when `MAIL_FALLBACK_PROVIDER=resend`; SMTP remains a
configurable development/rollback transport. Transactional mail uses 26 branded
templates, each defined for English, Sinhala, and Tamil, catalogued in
[`docs/EMAIL_TEMPLATES.md`](docs/EMAIL_TEMPLATES.md). Business SMS (invoice
download links, promo broadcasts) is delivered through Text.lk via the durable
`sms_outbox` queue. Never commit any provider secret or expose it to the browser.

## Nginx Features

The production Nginx configuration provides:

- **SSL termination** with TLS 1.2/1.3
- **HTTP/2** for multiplexed connections
- **Gzip compression** for text, CSS, JS, JSON, SVG, and fonts
- **Static asset caching** – 1 year for content-hashed `/assets/`, 1 hour for HTML
- **Multi-host routing** – buyer portal at `${BASE_DOMAIN}`/`www`, Admin Console at
  `admin.${BASE_DOMAIN}`, Super Admin portal at `superadmin.${BASE_DOMAIN}`, API/auth at
  `api.${BASE_DOMAIN}`, and CDN at `cdn.${BASE_DOMAIN}`
- **CDN proxy** – product images served from `cdn.${BASE_DOMAIN}` via RustFS (S3-compatible object storage) with 30-day image caching
- **API reverse proxy** with rate limiting (30 req/s, burst 50), plus exact
  protected locations for the signed UseSend webhooks and the notification SSE
  stream with request/response buffering disabled
- **Security headers** – X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy
- **ACME challenge** serving for optional Certbot renewal; production edge routing uses Cloudflare Tunnel
- **Health check** endpoint at `/health`
- **Unknown host dropping** – returns 444 for unrecognized Host headers
