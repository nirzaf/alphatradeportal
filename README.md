# ALPHA TRADE CENTRE – Buyers Portal

A production-grade B2B wholesale ordering platform for the Sri Lankan market,
built as a multi-service Docker stack with a shared package for cross-portal
code.

> **Last code audit:** 2026-10-19
> **Backend repository migration head:** `075_meta_facebook_publishing`
> **Documentation map:** [`docs/README.md`](docs/README.md)

## Where to read next

This README covers setup and orientation only. Every subject below is owned by
one document; this file deliberately does not restate it.

| You need                                         | Read                                                                                                 |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Any command, verbatim, with its scope            | [`AGENTS.md`](AGENTS.md) Common Workflows                                                            |
| What the product does and where code lives       | [`docs/PROJECT_FEATURES.md`](docs/PROJECT_FEATURES.md) (canonical, §22–§24)                          |
| Account, order, inventory, invoice rules         | [`docs/BUSINESS_LIFECYCLES.md`](docs/BUSINESS_LIFECYCLES.md)                                         |
| HTTP routes, auth, error and pagination contract | [`docs/API.md`](docs/API.md) over [`docs/openapi.json`](docs/openapi.json)                           |
| Environment variables and production config      | [`.env.example`](.env.example) and [`docs/PRODUCTION_DEPLOYMENT.md`](docs/PRODUCTION_DEPLOYMENT.md)  |
| Releasing, verifying, preserving, rolling back   | [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)                                                           |
| Invariants, retries, failure and recovery model  | [`docs/RELIABILITY.md`](docs/RELIABILITY.md)                                                         |
| Diagnosing an incident                           | [`docs/DEBUGGING.md`](docs/DEBUGGING.md)                                                             |
| Blocking gates, suites, coverage policy          | [`docs/TEST_AUTOMATION_STATUS.md`](docs/TEST_AUTOMATION_STATUS.md)                                   |
| System architecture and topology                 | [`docs/architecture/ARCHITECTURE_UNDERSTANDING.md`](docs/architecture/ARCHITECTURE_UNDERSTANDING.md) |
| Super Admin cross-portal support access          | [`docs/PORTAL_ACCESS.md`](docs/PORTAL_ACCESS.md)                                                     |

Run `pnpm run check:docs` after changing routes, behavior, migrations, commands,
or documentation. Historical test counts prove only their own dated audit, never
the current release.

## Getting Started

### Prerequisites

- Docker and Docker Compose v2
- Node.js 24.19.0 for local and CI workflows, and pnpm 12.1.0. Container images
  pin their own Node.js build/runtime versions. pnpm is the repository package manager; it
  uses one shared workspace virtual store and a machine-level
  content-addressable cache while keeping workspace `node_modules` isolated
  through symlinks.
- Python 3.12+

### Auth-service migrations

`pnpm --filter alpha-trade-auth-service run auth:migrate` runs a fail-closed
Better Auth 1.7 credential-account identity check before and after the
version-matched `auth` CLI schema migration. Existing tables are backfilled
before the CLI update; a fresh schema is backfilled after the CLI creates it.
The migration preserves historical `issuer` values for repository-owned
credential lookups, makes the column nullable for Better Auth 1.7.3+, and
removes the temporary issuer/account-ID index. The Admin/Super Admin migration
helper runs only after both stages succeed.

### 1. Configure environment

```bash
cp .env.example .env
```

Edit `.env` and set the required values. [`.env.example`](.env.example) is the
authoritative full list; the variables that need explanation beyond their name —
mail transport and fallback, SMS provider, JWKS and issuer/audience origins,
bucket separation for private artifacts, invoice signing, and release identity —
are documented in [`docs/PRODUCTION_DEPLOYMENT.md`](docs/PRODUCTION_DEPLOYMENT.md).
Never commit a provider secret and never expose one to the browser.

### 2. Start the development stack

```bash
docker compose up -d
```

This starts PostgreSQL, runs Alembic migrations, starts the FastAPI backend with
hot-reload, starts RustFS for product image storage, and serves the Buyer
frontend via Nginx on port **8080**.

### 3. Seed the database

```bash
docker compose --profile seed run --rm seed
```

Creates the admin account and (optionally) demo buyer data. Set
`SEED_INCLUDE_DEMO_DATA=true` in `.env` to include sample products and a buyer
account.

### 4. Access the application

| Service              | URL                        |
| -------------------- | -------------------------- |
| Buyer Portal (Nginx) | http://localhost:8080      |
| Backend API          | http://localhost:8000      |
| API docs (Swagger)   | http://localhost:8000/docs |

Admin and Super Admin local UIs are served by the Vite dev servers below
(`http://localhost:5174` and `http://localhost:5175`). The development Nginx
mount serves only the Buyer build.

### Local frontend development

For faster iteration, run the Vite dev servers separately. These commands run
from the repository root:

```bash
pnpm install

pnpm run dev:buyers-frontend      # Buyer portal  → http://localhost:5173
pnpm run dev:admin-frontend       # Admin console → http://localhost:5174
pnpm run dev:super-admin-frontend # Super Admin   → http://localhost:5175
```

Each dev server proxies `/api/auth/*` to the auth service on port 3000 and the
remaining `/api/*` traffic to FastAPI on port 8000.

Catalog Staff accounts are created and managed by Admins from the Admin console.
This restricted role can manage products and media and publish promotional
banners, using email OTP at sign-in. It cannot access buyer/order
administration, reporting, settings, or staff-account management. See
[`docs/PORTAL_ACCESS.md`](docs/PORTAL_ACCESS.md).

### Observability stack

Grafana, Loki, and Vector give end-to-end request tracing across `backend`,
`auth-service`, `nginx`, PostgreSQL, all three production worker containers, and
the health monitor. Vector includes `ckc-worker-1`, `ckc-worker-media-1`,
`ckc-worker-maintenance-1`, and `alphatrade-health-monitor`; the production
`pnpm run start` workflow enables this profile automatically so the Super Admin
live-log console stays available.

```bash
# local-only: Loki and Grafana bind to 127.0.0.1 on ports 3100 and 3001
docker compose --profile observability up -d
```

Capture `x-correlation-id` from API responses (`x-request-id` is also accepted as
an alias), then trace one request or search wider ranges through the
authenticated Super Admin APIs:

```bash
curl -H "Authorization: Bearer <super-admin-jwt>" \
  "http://localhost:8000/api/v1/system/logs/<correlation_id>"

curl -H "Authorization: Bearer <super-admin-jwt>" \
  "http://localhost:8000/api/v1/super-admin/logs?service=alphatrade-app&level=error&limit=200"
```

Production keeps both observability ports on loopback; use an SSH tunnel or these
authenticated APIs rather than exposing them. Production Compose also requires an
explicit `GRAFANA_ADMIN_PASSWORD`. Daily observation and remediation follow
[`docs/MAINTAINER_LOG_OPERATIONS.md`](docs/MAINTAINER_LOG_OPERATIONS.md).

## Testing

Install the versioned JavaScript and Python test dependencies from a clean
checkout:

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
python3 -m venv .venv
. .venv/bin/activate
python -m pip install --require-hashes -r backend/requirements-test.txt
```

`backend/requirements.txt` and `backend/requirements-test.txt` are hashed locks.
Edit the matching `requirements*.in` file, then regenerate both with
`pnpm run lock:py`.

`pnpm run test` runs the fast unit, component, typecheck, and backend suites.
`pnpm run test:ci` is the complete local release gate: documentation, build,
coverage, PostgreSQL integration, and blocking Playwright.
[`docs/TEST_AUTOMATION_STATUS.md`](docs/TEST_AUTOMATION_STATUS.md) records every
blocking gate, the navigation gate family, the Playwright suites, and the
coverage floors; [`AGENTS.md`](AGENTS.md) lists all commands verbatim.

Root `pnpm run test:coverage` includes PostgreSQL integration cases in backend
coverage when given an isolated `TEST_DATABASE_URL`. The Release Gate uses
`scripts/run-backend-integration-coverage.sh` on the Compose service network and
copies its measured report back with `docker cp`; no host database port is
required. Backend and auth migrations run before their database-backed coverage
suites. Auth reports are also copied and validated. Local `pnpm run test:auth`
retains optional-PG behavior; a no-DB pass does not prove the PostgreSQL path.

Run `pnpm run test:ci` locally before pushing, and deploy only the exact commit
that passed. Apply Alembic through the current head before recreating the API
service.

### Disposable test stacks

- **Isolation.** Docker-backed commands use only `docker-compose.test.yml` under
  isolated test project names and test-only database/service credentials.
  Auth coverage uses its own unique project and Compose service DNS, with cleanup
  restricted to that run's resources and no host-published database port.
  PostgreSQL, Mailpit, and RustFS use
  disposable storage and test-only credentials.
- **Provider proofs.** A deterministic failing Resend endpoint proves automatic
  SMTP fallback through Mailpit. Gemini workers do not start.
- **OTP tracing (agent aid).** The isolated stack enables the temporary
  `OTP_TRACE_ENABLED` aid: Buyer, Admin, and Super Admin codes are emitted as
  structured `test_otp_trace` events in `test-auth` logs. Read them with
  `pnpm run test:otp -- <recipient> [purpose]`. For automation, set
  `OTP_TRACE_LOG_FILE` to a mounted file, or override
  `TEST_AUTH_COMPOSE_FILE` and `TEST_AUTH_CONTAINER_NAME` when reading Compose
  logs.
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

For AI and automation runs, read OTPs from `test_otp_trace` logs instead of
Mailpit with `E2E_AUTONOMOUS_OTP=true pnpm run test:e2e`,
`pnpm run test:e2e:agent`, or `pnpm run test:e2e:logs-otp`. To point the suite at
a staging stack, export `BUYER_URL`, `ADMIN_URL`, `SUPER_ADMIN_URL`,
`TEST_AUTH_URL`, `TEST_APP_URL`, and `E2E_OTP_SOURCE=logs`. These paths are
intended only for disposable test stacks and do not affect production behavior.
`pnpm run test:e2e:native` skips Compose and drives Playwright against
already-running local services.

## Production Deployment

[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) is the only full tunnel-aware
release, verification, preservation, and rollback procedure, and
[`docs/PRODUCTION_DEPLOYMENT.md`](docs/PRODUCTION_DEPLOYMENT.md) is the compact
configuration reference.

Production traffic reaches `127.0.0.1:8081` through a Cloudflare Tunnel with a
Cloudflare Origin CA certificate for `${BASE_DOMAIN}` and `*.${BASE_DOMAIN}`;
the certificate and key stay in the VPS-only `nginx/ssl/` mount and are never
committed. Production overrides hide the PostgreSQL port, run four Uvicorn
workers via `fastapi run`, build all three SPAs inside the Nginx image, serve
product images from RustFS through the CDN, set `restart: always`, and apply
container resource limits. A Certbot profile exists for direct-origin
deployments outside the tunnel topology.

The co-located `l4l` Compose project is out of scope and must not be restarted
or modified.

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
docker compose --profile seed run --rm seed
```

## Architecture

The service inventory, container topology, module boundaries, request flows, and
their evidence live in
[`docs/architecture/ARCHITECTURE_UNDERSTANDING.md`](docs/architecture/ARCHITECTURE_UNDERSTANDING.md);
the backend internal structure and per-feature file map live in
[`docs/PROJECT_FEATURES.md`](docs/PROJECT_FEATURES.md) §23 and §24. This section
keeps only the shape an newcomer needs.

- **Three SPAs plus one shared package:** Buyer Portal, Admin Console, and Super
  Admin portal, all React 19 + Vite 6, sharing `@alphatrade/shared` for auth,
  API, i18n, types, and common UI.
- **Two API origins behind Nginx:** Better Auth handles `/api/auth/*`; FastAPI
  handles everything else under the canonical `/api/v1` boundary. Nginx must
  match `/api/auth/*` before the general `/api/*` location.
- **One PostgreSQL 18.4 database** shared by all services, with Alembic owning
  the portal schema and Better Auth owning its own tables.
- **One async Python worker** split into three production services by
  `WORKER_GROUP`, with the loop inventory owned by
  [`docs/RELIABILITY.md`](docs/RELIABILITY.md).
- **RustFS object storage** fronted by `cdn.${BASE_DOMAIN}`, holding public
  product images and separate private feedback and claim buckets.

### Tech Stack

- **Backend:** Python 3.12, FastAPI, async SQLAlchemy 2.0 with `asyncpg`
  pooling, Alembic migrations, Pydantic v2 plus `pydantic-settings`, PyJWT with
  cryptographic verification of Better Auth EdDSA tokens, `email-validator`, and
  `boto3` for RustFS/S3 uploads.
- **Frontends (Buyer, Admin, Super Admin):** React 19 with TypeScript, Vite 6,
  `lucide-react` icons, Tailwind CSS 4 via `@tailwindcss/vite` plus CSS-variable
  modules in `packages/shared/src/styles/`.
- **Infrastructure:** Docker Compose for local and production, separate Nginx
  dev/production configs, multi-stage builds, dependency-aware health checks on
  HTTP/database/storage services (the non-HTTP worker is verified through its
  process/import contract and logs), and non-root container execution.

### Project Structure

| Path                    | Owning service and entrypoint                               |
| ----------------------- | ----------------------------------------------------------- |
| `buyers-frontend/`      | Buyer Portal SPA — `src/main.tsx` → `src/App.tsx`           |
| `admin-frontend/`       | Admin Console SPA — `src/main.tsx` → `src/App.tsx`          |
| `super-admin-frontend/` | Super Admin SPA — `src/main.tsx` → `src/App.tsx`            |
| `packages/shared/`      | `@alphatrade/shared` — `src/index.ts`                       |
| `backend/`              | FastAPI — `app/main.py` (`app.main:app`)                    |
| `auth-service/`         | Better Auth + Hono — `src/server.ts`                        |
| `nginx/`                | Reverse proxy — `nginx.conf`, `nginx.dev.conf`              |
| `scripts/`              | Repository-owned quality gates and host operations          |
| `infra/`                | Host and cloud operations — `github-runners/`, `systemd/`   |
| `observability/`        | Log pipeline — `vector/`, `loki/`, `grafana/`               |
| `e2e/`                  | Playwright journeys                                         |
| `docs/`                 | Documentation handbook — [`docs/README.md`](docs/README.md) |

The per-directory contents, including every backend module and platform package,
are owned by [`docs/PROJECT_FEATURES.md`](docs/PROJECT_FEATURES.md) §23–§24.

## API and Data Contracts

[`docs/API.md`](docs/API.md) is the human-readable guide and
[`docs/openapi.json`](docs/openapi.json) is the generated route authority; neither
is summarized here. Two behaviors are worth knowing before you read either:

- FastAPI routes are canonical under `/api/v1`. The older `/api/*` compatibility
  forms are rewritten onto `/api/v1` by backend middleware, so both reach the
  same handler.
- `GET /api/v1/notifications/stream` is declared `include_in_schema=False`
  because it returns `text/event-stream`. Its absence from
  `docs/openapi.json` is intentional, not a contract gap.

Schema ownership is the same: per-table columns, constraints, and migration
history belong to `backend/app/migrations/versions/` and
[`docs/PROJECT_FEATURES.md`](docs/PROJECT_FEATURES.md) §14. The current source
tree's Alembic head is `075_meta_facebook_publishing`; that does not establish the
live database head. Better Auth owns
`auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_jwks`,
`auth_two_factor` (legacy compatibility TOTP data, not the current staff login
gate), and `auth_super_admin_challenges`. Canonical actor permissions and
account/order/inventory/invoice side effects are documented in
[`docs/BUSINESS_LIFECYCLES.md`](docs/BUSINESS_LIFECYCLES.md).

Group 1 user management/RBAC is **Verified locally**: final `pnpm run test:ci`
and `pnpm run check:phase` passed for application `f28870ef9388`; final source
`b22df2c67492` adds one independently verified rollback-guard test. The indexed
[Access control](docs/ACCESS_CONTROL.md) register maps all 60 tasks and six
checklist requirements to source/tests. Production cutover, live writer drain,
verified Recovery Point/compatible rollback, physical devices and non-Chromium
acceptance remain separate. No production deployment was performed.

## Authentication

Better Auth owns credentials and browser sessions. `@alphatrade/shared` provides
the auth client, token manager, and API client that all three SPAs import. React
keeps the Better Auth session in a secure HttpOnly cookie and requests a
short-lived in-memory JWT for FastAPI calls. FastAPI validates the JWT through
Better Auth JWKS, loads the current `portal_users` row, and enforces status,
role, session verification/elevation, and ownership. Nginx sends `/api/auth/*`
to the auth service and the broader `/api/*` namespace to FastAPI; production
Compose builds set `VITE_API_URL=/api` so browser session and auth requests
remain same-origin, while the direct `api.${BASE_DOMAIN}` host stays available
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
  seven-day elevated read session. Privileged mutations additionally require a
  fresh step-up plus a reason and the endpoint-specific typed confirmation
  phrase. Passwords recover through the verified-email, one-time reset-link flow,
  which revokes existing sessions.
- **Auth-service health:** `/health` is process compatibility, `/health/live` is
  process-only, and the internal `/health/ready` performs bounded database and
  session-schema probes then exercises the pre-provisioned EdDSA key through
  sign/verify without creating users or sessions.

The Super Admin **Open as** support flow, its 15-minute session boundary, and the
authenticated browser-debugging procedure are owned by
[`docs/PORTAL_ACCESS.md`](docs/PORTAL_ACCESS.md).

The Super Admin Overview prioritizes attention categories and five current
queue snapshots, then shows four selected-period business metrics and expandable
reporting detail. It displays cockpit dates and activity times in UTC, keeps
period drafts separate from applied URL state, and opens queue diagnostics
through a read-only `cockpitQueue` link. See [Project features](docs/PROJECT_FEATURES.md)
§10.3 and [API](docs/API.md) for data scopes and reporting semantics.

All auth and business mail is centralized in the auth service. Production selects
the UseSend HTTPS gateway with `MAIL_PROVIDER=usesend` and retries through
Resend when `MAIL_FALLBACK_PROVIDER=resend`; SMTP remains a configurable
development/rollback transport. Transactional mail uses 27 branded templates,
each defined for English, Sinhala, and Tamil, catalogued in
[`docs/EMAIL_TEMPLATES.md`](docs/EMAIL_TEMPLATES.md). Business SMS — invoice
download links and promotional broadcasts — is delivered through Text.lk via the
durable `sms_outbox` queue.

### Installable portal apps

Buyer, Admin and Super Admin provide independent installable static app shells.
Use **App options** for browser installation guidance and waiting updates.
Current catalog, authentication and all business operations require a working
internet connection. Updates are deferred during signed-in work, changed forms
and other open app windows. See [deployment and recovery](docs/DEPLOYMENT.md)
for worker-aware rollback and `pnpm run test:pwa` for built-browser verification.

Local inventory development includes signed corrections, independent reconciliation
of physical counts, and an order-owned physical-return workflow. Returns separately
authorize approved claims, receive into quarantine, independently inspect/restock or
write off, then close or cancel under the appropriate capability. They never issue
refunds or change sales adjustments. Uncertain commands retain exact requests in the
current session for explicit retry. This staged wave is not activated in production;
current evidence and remaining pricing/activation work are recorded in [the implementation checklist](docs/IMPLEMENTATION-CHECKLIST.md).
