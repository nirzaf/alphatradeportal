# Memory

## Default Git workflow

- Implement and verify new changes in the existing main worktree on the `main` branch by default.
- Create or switch to a feature branch or additional worktree only when the user explicitly requests a new branch or worktree.
  -Before editing, confirm the active worktree and branch. If the current checkout is not `main`,
  use the existing main worktree when available. If none exists, switch the current checkout to
  `main` only when it is clean; preserve uncommitted changes and never reset or discard work to
  switch branches.
- A direct user request for another branch or worktree overrides this default for that task.
  -Before each release, identify and retain the last successful production release as the quick
  application rollback target throughout the rollback window. Keep this source rollback target
  distinct from verified database/media Recovery Point evidence required for schema or data
  changes.

> **Last code audit:** 2026-12-06. Start at [docs/README.md](docs/README.md) for
> document ownership, authority, historical-snapshot rules, and the required
> documentation gate.

## Project Overview

See @README.md for project overview and @package.json for the root package scripts. The
scripts delegate frontend work to the Bun workspace; use `bun run ...` for the
documented aggregate workflows.

Pushing to `main` starts the exact-SHA Release Gate and deploys that commit to
production only after all blocking jobs pass. `.github/workflows/release-gate.yml`
runs quality/build, coverage, desktop/PWA browser, and responsive browser jobs
on separate GitHub-hosted `ubuntu-24.04` runners. Backend PostgreSQL coverage
uses four duration-weighted whole-module shards on isolated databases cloned
from one migrated test database; every shard contributes to the same source and
changed-line coverage checks. The responsive-only job exercises the existing
read-only viewport matrix; stateful desktop journeys remain serial. Release
Gate pip/Bun download caches are lock- and runner-keyed and limited to trusted
`main` runs. `.github/workflows/cd.yml` runs on a GitHub-hosted
`ubuntu-24.04` runner inside the `Production` environment and calls
`infra/github-runners/deploy-commit` against the VPS using environment-scoped
SSH key and reviewed `known_hosts` secrets. The fast CI workflow
(`.github/workflows/ci.yml`) stages public PR source on GitHub-hosted
infrastructure and runs both test jobs on separate hosted runners with no
repository secrets. Self-hosted runners remain for scheduled reliability
checks and the separately authorized incident-evidence collector. Manual
Release Gate and Production CD dispatches are restricted to `main`.
The fast CI jobs are `Repository checks` (documentation/API contract checks,
unit/typecheck suites, builds, and Compose validation) and `Navigation
regression gate` (`bun run test:e2e:navigation`). Release Gate runs
coverage, PostgreSQL integration, and both blocking Playwright jobs; operational
restore remains manual and warn-only. `navigation-stability.yml` and
`quarantine.yml` are scheduled, non-blocking signals. `bun run test:ci` remains
required before pushing a release.

## Architecture Notes

Multi-service monorepo sharing one PostgreSQL 18.7 database (`db` service in `docker-compose.yml`):

| Service                | Language                          | Entrypoint                                 | Role                                                                                                                                   |
| ---------------------- | --------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `buyers-frontend`      | TypeScript / React 19 + Vite      | `buyers-frontend/src/main.tsx`             | Buyer portal SPA (catalog, cart, order history)                                                                                        |
| `admin-frontend`       | TypeScript / React 19 + Vite      | `admin-frontend/src/main.tsx`              | Admin console SPA (orders, buyers, catalog, KPIs)                                                                                      |
| `super-admin-frontend` | TypeScript / React 19 + Vite      | `super-admin-frontend/src/main.tsx`        | Super Admin portal SPA (user mgmt, bulk ops, overrides, settings, audit, health)                                                       |
| `packages/shared`      | TypeScript (`@alphatrade/shared`) | `packages/shared/src/index.ts`             | Shared auth, API, i18n, types, common UI components                                                                                    |
| `backend`              | Python / FastAPI                  | `backend/app/main.py` (`app.main:app`)     | Portal API served via uvicorn                                                                                                          |
| `auth-service`         | TypeScript / Better Auth + Hono   | `auth-service/src/server.ts`               | Issues EdDSA JWTs; JWKS at `/api/auth/jwks`; buyer mobile, Admin email, and Super Admin email OTP endpoints; centralized mail delivery |
| `nginx`                | Config only                       | `nginx/nginx.conf`, `nginx/nginx.dev.conf` | Reverse proxy; serves built `buyers-frontend/dist` + `admin-frontend/dist` + `super-admin-frontend/dist`                               |

-The backend verifies auth-service JWTs (EdDSA, issuer/audience checks) and maps `sub` to a
portal profile. Canonical `/api/v1/admin/**` routes require an active Admin or elevated Super
Admin whose current session has completed the Admin **email OTP** gate where applicable; the JWT
still exposes this compatibility state as `mfa: true` and the backend's legacy failure code
remains `ADMIN_MFA_REQUIRED`. Authenticator TOTP is not the current Admin login gate. The
restricted `catalog_staff` role shares email OTP but is permitted only on
catalog/product/category, product-upload, media, banner-only business-content operations, and
feedback submission; Admins own its account lifecycle through `/api/v1/admin/staff`. All other
Admin dependencies remain closed to Catalog Staff. An elevated Super Admin may also inspect the
Buyer dashboard through its dedicated support access dependency; Buyer-only ownership and write
routes remain Buyer-only. Endpoint reference: [docs/API.md](docs/API.md) and
[docs/PORTAL_ACCESS.md](docs/PORTAL_ACCESS.md).
-Backend schema migrations live in `backend/app/migrations` (Alembic, repository head
`077_facebook_publication_history`, config `backend/alembic.ini`); migrations 070–072 add task reminders/comments, Buyer order-update preferences, and reviewed promotion scheduling; migration 073 adds a disabled order-webhook outbox preparation with no live sender; migration 075 adds encrypted Meta Page connection state and publication receipts under Recovery Point control; migration 076 stores bounded per-user/per-portal PWA update intent and remains compatible with the previous release; migration 077 adds an append-only Facebook publishing attempt ledger and preserves it on source rollback; migration 033 replaces legacy
catalog categories and reassigns existing products; migration 044 persists image-provider
provenance; migration 045 hardens image-queue claims, immutable source identity, candidate
cleanup, and worker heartbeat metadata; migration 046 adds Buyer saved products, draft carts,
notification preferences, claims, and stock alerts; migration 047 adds the fail-closed product
stock/reservation invariant; migration 050 adds three-level category hierarchy; migration 051
adds optional product-category assignments; migration 052 adds scheduled product offers;
migration 053 adds sellable price units and backfills existing products to each without changing
numeric prices; migration 054 expands the allowed price units to 40pc and 60pc without rewriting
rows; migration 055 adds configurable selling-unit types and immutable order composition
snapshots, backfills only product piece counts, and remains high-risk/recovery-controlled;
migration 056 adds bounded image-enhancement diagnostics without retaining provider messages,
prompts, credentials, or image content; migration 057 drops three provably redundant indexes and
indexes both audit tables' newest-first order.
Migration 059 adds finite staff access roles/overrides, security versions and normal-session
cutoffs plus the shared SQL permission evaluator. It is `high_risk`, requires a
verified Recovery Point and rejects authorization compatibility with an older
role-only release. Current Group 1 implementation/acceptance and writer-drain
requirements are owned by [docs/ACCESS_CONTROL.md](docs/ACCESS_CONTROL.md).
Final Group 1 local phase/full CI passed on application `f28870ef9388`; source
`b22df2c67492` adds only the separately verified rollback test. Local completion
does not establish production cutover, Recovery Point or device acceptance.

Migration 069 adds opt-in staff low-stock alert configuration, immutable
crossing/delivery records and the frozen permission evaluator. It is high-risk,
irreversible, and requires a verified Recovery Point and controlled release.

Local sequential inventory work now extends undeployed migration 063 with balances,
commands, immutable movements and allocations. It is high-risk/forward-only and
rejects older counter-only writers after initialization. The posting primitive, cluster-bound read-only-first opening tool and allocation-backed
order submission/lifecycle adapters are locally verified. T014 adds documented receipt,
free transfer and order-owned pick/relocate/unpick APIs. T015 fences catalog stock
writes and composes mandatory, transaction-owned new-product opening and unit guards.
T016 unifies enabled availability and adds scoped admin quantity/readiness metadata.
T017 adds bounded, joined inventory readers with independent order-reference scope.
T018 adds the quantity/history interface and versioned receipt/transfer previews.
T019 adds immutable adjustment proposals through additive 064; proposing does not post stock.
T020 adds independent, versioned decision/cancel/read APIs with atomic ledger/legacy/audit effects.
T021 adds localized signed proposal/review/decision UI and exact in-memory retry recovery.
T022 adds immutable count persistence and versioned observation guards through additive 064.
T023 adds scoped count creation/record/submit/read APIs; submission does not post stock.
T024 adds independent count application/rejection and creator cancellation; zero variance
retains a completed command/audit without movements. C05 independence covers both
apply and reject for adjustments/counts; creators use their explicit cancellation path.
T025 adds localized one-bin count entry, blank-safe observations, independent review,
URL-owned selection and exact-UUID versus version-only recovery UI.
T026 adds physical-return persistence through additive 065 with no historical claim
backfill or financial mutation. T027 delivered-order authorization/read uses current
permissions/session/elevation and cumulative order-root capacity; authorization posts
no stock. T028 exact-once receipts add on-hand and non-sellable equally through the
existing writer. T029 independent inspection requires orders.manage+inventory.approve;
the receiver cannot inspect their own receipt, including Super Admin. No-stock close/
cancel requires orders.manage; short closure needs explicit waiver. Referenced empty
bins remain protected while returns are unfinished. T030 adds the localized order-owned
interface, bounded private claim options/receipt-line history and exact volatile
request retention. Refunds, invoices and Group 2 report adjustments remain separate.
T031 adds empty catalog-owned commercial category/nullable-assignment/revision/operation
storage in additive 066, with no auth role, business_type, reporting or pricing change.
T032 adds current-capability category definitions under buyers.read/customer.categories.manage
and the catalog-owned pricing fence, with no enrollment/default grants or price effect.
T033 adds explicit active-buyer assignment/clear with version-zero absent reads,
original UUID receipts and shared/exclusive pricing snapshots; no order prices change.
T034 supplies localized commercial controls; T035 adds empty contextual rule persistence.
Contextual resolution and whole-wave acceptance remain incomplete; do not activate this partial
wave or infer production readiness from schema or focused test evidence.

`auth:migrate` checks and backfills Better Auth 1.7 credential-account identity before and
after the version-matched `auth` CLI schema migration. The second pass handles a fresh
database, where the CLI creates `auth_accounts`; it keeps the legacy issuer values but makes
the column nullable for Better Auth 1.7.3+, and removes the old issuer/account-ID index.
Repository auth helpers run after both passes.

- Backend tests: `backend/tests` (pytest, wired via `pytest.ini` with `pythonpath = backend`).
  -Regenerate `docs/openapi.json` after changing API routes:
  `PYTHONPATH=backend python3 scripts/export_openapi.py`. The generated spec is the route-level
  source of truth; `docs/API.md` is the human-readable companion.
- Order lifecycle: `submitted → approved/rejected/cancelled`, then approved orders
  can move through `processing → dispatched → delivered`; cancellation is also
  allowed from `approved` and `processing`, but not after dispatch. Submission
  accepts an optional `Idempotency-Key` header for 24-hour replay protection;
  pure transition policy lives in `backend/app/modules/orders/state_machine.py`
  and every actor delegates status effects to `orders/lifecycle.py`.
  Notifications fan out via `backend/app/modules/notifications/outbox.py`;
  invoice tokens are versioned/revoked; admin review remains in
  `backend/app/modules/orders/admin_router.py`.
- Buyer business-account transitions are owned by
  `backend/app/modules/buyers/lifecycle.py` and shared by Admin and Super Admin.
  Business approval never verifies optional email ownership. Restrictive states
  persist a Buyer-visible reason, queue localized email/SMS durably, block API
  access immediately, and trigger best-effort post-commit session revocation.
  -Super Admin Overview is the feature-owned cockpit read model at
  `backend/app/modules/reporting/cockpit_router.py` and
  `super-admin-frontend/src/components/cockpit/`; it aggregates bounded period-scoped metrics
  without exposing raw tables. Provider-accepted communication usage is recorded in
  `communication_delivery_events` at the auth-service delivery boundary with unique outbox
  delivery keys and no recipient/body/OTP data.
- Inventory is feature-flagged: stock checks/reservations run only when the
  effective `enable_inventory` value is true. Static defaults live in
  `backend/app/platform/settings/config.py`; runtime overrides are resolved by
  `backend/app/platform/settings/runtime_values.py` and managed through
  `backend/app/modules/administration/runtime_settings.py`. Fulfilment edits do
  not mutate stock; dispatch deducts the shipped quantity and clears the full
  current order reservation.
  -All auth and business email is centralized in `auth-service/src/mailer.ts`. FastAPI calls
  `/internal/mail/send` via `INTERNAL_MAIL_TOKEN` (`backend/app/platform/email/service.py`);
  production selects the UseSend HTTPS API as the primary provider (`MAIL_PROVIDER=usesend`) and
  falls back to Resend when configured (`MAIL_FALLBACK_PROVIDER=resend`). SMTP remains a supported
  development/rollback transport. Never expose provider credentials to the browser or commit them.
  -Nginx must match `/api/auth/*` before the general `/api/*` location: auth traffic proxies to
  `auth-service:3000`, all other application API traffic proxies to FastAPI. Frontends derive the
  API origin from `VITE_API_URL` or `VITE_BASE_DOMAIN`; do not hard-code a base domain in
  executable source.
- `docs/PROJECT_FEATURES.md` is the authoritative spec; its §22 (status matrix) and §24 (navigation guide) must be updated in the same merge as any feature change.
- Every tracked Markdown file must be indexed by `docs/README.md`. Run
  `bun run check:docs` whenever behavior, commands, routes, migrations,
  infrastructure, or documentation changes. Historical audit results must stay
  explicitly labeled and must not be used as current release evidence.
  -Production hostnames are derived from `BASE_DOMAIN`: `${BASE_DOMAIN}`, `www.${BASE_DOMAIN}`,
  `admin.${BASE_DOMAIN}`, `superadmin.${BASE_DOMAIN}`, `api.${BASE_DOMAIN}`, and
  `cdn.${BASE_DOMAIN}`; keep local defaults and production values distinct.
- Production traffic uses the Cloudflare Tunnel to `127.0.0.1:8081`; the co-located `l4l` Compose project is out of scope and must not be restarted or modified.

## Code Style Guidelines

-Backend: async SQLAlchemy 2.0 + Pydantic v2 throughout; routers stay thin, business logic
belongs in the owning `backend/app/modules/<domain>/` package, and cross-cutting infrastructure
belongs in `backend/app/platform/`; extract complex conditions into named booleans; descriptive
variable names.

- Frontend: TypeScript everywhere; API calls go through the owning
  `buyers-frontend/src/api/`, `admin-frontend/src/api/`,
  `super-admin-frontend/src/api/`, or `packages/shared/src/api/` client module,
  not inline `fetch`; styling uses **Tailwind CSS 4** (via `@tailwindcss/vite`,
  `@import "tailwindcss"` in `packages/shared/src/styles/app.css`) with modular
  design-token, base, utility, and component files in `packages/shared/src/styles/`.
- **i18n is mandatory:** buyer/admin user-facing string dictionaries belong in
  `packages/shared/src/i18n/translations.ts` with English/Tamil/Sinhala parity;
  the locale runtime (provider, hooks, formatters) lives in
  `packages/shared/src/i18n.tsx`. Super Admin is pinned to English by
  `<LanguageProvider fixedLanguage="en">` in `super-admin-frontend/src/main.tsx`;
  its provider is implemented and its English-only dictionaries are intentional,
  so do not describe that portal as localized. Do not add new hard-coded buyer or
  admin copy.
- Shared compact controls use `IconButton` and `Tooltip` from `@alphatrade/shared`; keep 44px touch targets, accessible names, visible labels for high-consequence actions, and reduced-motion behavior.
- Desktop side panels may persist their collapsed state in local storage; mobile navigation/filter panels must remain drawer-based with keyboard Escape handling and focus-safe controls.
- Follow existing patterns in the codebase.

## PWA verification

`bun run test:pwa` builds isolated production A/B/removal fixtures for the three
portals and runs Chromium worker/cache/offline/upgrade/rollback assertions.
The all/blocking E2E container includes it; normal navigation tests use development
servers and explicitly exclude this dedicated suite. PWA bundle/icon/precache
budgets are enforced by `bun run check:bundle-size` after production builds.

Root `bun run test:coverage` now delegates auth coverage to
`scripts/run-auth-coverage.sh`: by default it provisions a disposable project
from existing test Compose DB/migration services and runs real auth PG cases;
an explicit isolated `TEST_DATABASE_URL` uses equivalent migrations there.
Report copying/validation supports a remote Docker daemon and preserves failure
status. Local `bun run test:auth` retains optional-PG behavior. Coverage floors,
80% changed-line policy, production resources and Compose topology are unchanged.

## Common Workflows

All commands below are declared verbatim in the listed manifests.

| Command                                                                                                                                                           | Source                         | Purpose                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bun run dev`                                                                                                                                                     | root `package.json`            | Frontend dev server (Vite)                                                                                                                                                                                                                                                                                                                                               |
| `bun run build`                                                                                                                                                   | root `package.json`            | Build buyers-frontend + admin-frontend + super-admin-frontend, backend (compileall), auth-service, e2e (tsc), and syntax-check incident infrastructure                                                                                                                                                                                                                   |
| `bun run check:docs`                                                                                                                                              | root `package.json`            | Validate all tracked Markdown files, relative links, documentation-index coverage, portable paths, and current migration-head references; also derives worker loops, mail-template names, documented command names, the workflow inventory, and the production worker container set from source and fails on contradiction                                               |
| `bun run check:api-contract`                                                                                                                                      | root `package.json`            | Regenerate shared OpenAPI TypeScript types and fail on contract drift                                                                                                                                                                                                                                                                                                    |
| `bun run check:agent`                                                                                                                                             | root `package.json`            | Fast deterministic agent gate: asserts every script in its own `requiredScripts` list exists, tooling violation smoke tests, quality-ratchet / affected-selector / documentation-gate regression tests, navigation static gates and tooling tests, migration-safety tests, syntax/compile checks, diff whitespace, and E2E TypeScript compilation                        |
| `bun run check:phase`                                                                                                                                             | root `package.json`            | Full modernization phase gate: `check:agent`, `check:migrations`, formatting, ESLint, Ruff, Pyright, warning ratchet, all workspace typechecks, documentation, API contract, and localization checks                                                                                                                                                                     |
| `bun run format` / `bun run format:check`                                                                                                                         | root `package.json`            | Apply or verify the repository-owned Prettier policy                                                                                                                                                                                                                                                                                                                     |
| `bun run lint:ts`                                                                                                                                                 | root `package.json`            | Run central ESLint diagnostics and enforce the checked-in `scripts/quality-baseline.json` ratchet; errors, new warning pairs, and increases remain blocking                                                                                                                                                                                                              |
| `bun run lint:py` / `bun run format:py:check`                                                                                                                     | root `package.json`            | Run repository-pinned Ruff lint/format checks                                                                                                                                                                                                                                                                                                                            |
| `bun run typecheck:py`                                                                                                                                            | root `package.json`            | Run the gradual Pyright profile; current legacy findings are warnings and errors remain blocking                                                                                                                                                                                                                                                                         |
| `bun run test`                                                                                                                                                    | root `package.json`            | All services: incident-bridge/quality-ratchet/affected-selector node tests, backend pytest (`test:backend`), shared package Vitest (`test:shared`), buyers-frontend typecheck + Vitest (`test:buyers-frontend`), admin-frontend Vitest (`test:admin-frontend`), super-admin-frontend Vitest (`test:super-admin-frontend`), auth-service typecheck + Vitest (`test:auth`) |
| `bun run test:integration`                                                                                                                                        | root `package.json`            | Run PostgreSQL integration tests                                                                                                                                                                                                                                                                                                                                         |
| `bun run test:e2e`                                                                                                                                                | root `package.json`            | Run Playwright E2E browser journeys via Mailpit                                                                                                                                                                                                                                                                                                                          |
| `bun run test:e2e:blocking`                                                                                                                                       | root `package.json`            | Run blocking Playwright journeys; a passing retry is still a failure in the blocking suite                                                                                                                                                                                                                                                                               |
| `bun run test:e2e:critical:stability`                                                                                                                             | root `package.json`            | Run the fixed critical Admin/Buyer journeys for at least 10 isolated, consecutive no-retry iterations                                                                                                                                                                                                                                                                    |
| `bun run check:navigation`                                                                                                                                        | root `package.json`            | Static URL-authoritative navigation gate: `check:navigation-architecture` (TypeScript AST scan of the four production roots) plus `check:navigation-requirements` (40-entry `NAV-*` registry coverage)                                                                                                                                                                   |
| `bun run test:navigation`                                                                                                                                         | root `package.json`            | Aggregate navigation gate: static checks, `test:navigation:tooling`, `test:navigation:unit`, and `test:e2e:navigation`                                                                                                                                                                                                                                                   |
| `bun run test:e2e:navigation` / `bun run test:e2e:navigation:cross-browser`                                                                                       | root `package.json`            | Run the `@navigation` Playwright suite (`e2e/navigation-regressions.spec.ts`) on Chromium, or across Chromium/Firefox/WebKit with two retries; `failOnFlakyTests` applies                                                                                                                                                                                                |
| `bun run test:e2e:native`                                                                                                                                         | root `package.json`            | Run Playwright directly against already-running local test services, without Compose; local iteration only, never a release gate                                                                                                                                                                                                                                         |
| `bun run check:migrations` / `bun run test:migration-safety`                                                                                                      | root `package.json`            | Deterministic migration-head and reversibility safety check (`scripts/check_migration_safety.py`) plus its pytest contract                                                                                                                                                                                                                                               |
| `bun run check:compose`                                                                                                                                           | root `package.json`            | Validate Compose topology, including the prohibition on runtime dependency installation in the E2E command                                                                                                                                                                                                                                                               |
| `bun run check:i18n` / `bun run check:bundle-size` / `bun run check:quality-ratchet`                                                                              | root `package.json`            | English/Tamil/Sinhala dictionary parity, frontend bundle budgets, and the checked-in ESLint/Pyright warning ratchet                                                                                                                                                                                                                                                      |
| `bun run test:agent-tooling` / `test:quality-ratchet` / `test:affected:unit` / `test:incident-bridge` / `test:docs-tooling`                                       | root `package.json`            | Node test suites proving the repository-owned gates themselves behave correctly                                                                                                                                                                                                                                                                                          |
| `bun run storage:health` / `bun run storage:cleanup`                                                                                                              | root `package.json`            | Record root-disk and CI-cache health with transition alerts, and run the guarded cleanup limited to the dedicated AlphaTrade CI Docker daemon                                                                                                                                                                                                                            |
| `bun run backup:postgres` / `backup:media` / `backup:media:reconcile` / `backup:verify` / `backup:verify:media-references` / `backup:health`                      | root `package.json`            | Encrypted off-host PostgreSQL archive, append-preserving RustFS media backup, one-way verification, DB-to-storage reference checks, and stale-status failure                                                                                                                                                                                                             |
| `bun run test:affected -- --base <git-ref> [--dry-run]`                                                                                                           | root `package.json`            | Select conservative local checks from changed paths; advisory only and never a replacement for the full release gate                                                                                                                                                                                                                                                     |
| `bun run test:e2e:logs-otp`                                                                                                                                       | root `package.json`            | Run Playwright E2E browser journeys reading traced OTPs from logs                                                                                                                                                                                                                                                                                                        |
| `bun run test:coverage`                                                                                                                                           | root `package.json`            | Run test suites and verify coverage floors; `TEST_DATABASE_URL` or `TEST_INTEGRATION_COVERAGE=true` adds PostgreSQL integration coverage, and auth coverage provisions its own PostgreSQL test/migration resources                                                                                                                                                       |
| `bun run test:ci`                                                                                                                                                 | root `package.json`            | Full local release gate: documentation, build, coverage, integration, and E2E                                                                                                                                                                                                                                                                                            |
| `bun run test:operational`                                                                                                                                        | root `package.json`            | Manual, warn-only PostgreSQL backup/restore and Grafana upgrade/rollback verification drills                                                                                                                                                                                                                                                                             |
| `bun run diagnose -- [--production] [--correlation-id ID] [--order-id ID] [--job-id ID]`                                                                          | root `package.json`            | Read-only sanitized human diagnostics; the trusted production workflow additionally uses fixed-schema `--incident-json`, bounded `--since-seconds`, and private atomic `--output-file`                                                                                                                                                                                   |
| `bun run test:otp`                                                                                                                                                | root `package.json`            | Query latest test OTP from isolated container logs or file                                                                                                                                                                                                                                                                                                               |
| `bun run db:migrate`                                                                                                                                              | root `package.json`            | Alembic migrations for the backend                                                                                                                                                                                                                                                                                                                                       |
| `bun run db:seed`                                                                                                                                                 | root `package.json`            | Seed PostgreSQL via `scripts/seed-db.py`                                                                                                                                                                                                                                                                                                                                 |
| `bun run lock:py`                                                                                                                                                 | root `package.json`            | Regenerate the universal hashed backend Python locks (`backend/requirements*.txt`) from `requirements*.in` with a pinned `uv`; pass `-- --upgrade-package NAME` to move one dependency                                                                                                                                                                                   |
| `bun run start`                                                                                                                                                   | root `package.json`            | Production stack via docker compose                                                                                                                                                                                                                                                                                                                                      |
| `bun --filter alpha-trade-portal build` / `bun --filter alpha-trade-portal dev` / `bun --filter alpha-trade-portal preview`                                       | `buyers-frontend/package.json` | Frontend build / dev / preview (`typecheck` runs `tsc -b`)                                                                                                                                                                                                                                                                                                               |
| `bun --filter alpha-trade-auth-service build` / `bun --filter alpha-trade-auth-service dev` / `bun --filter alpha-trade-auth-service start`                       | `auth-service/package.json`    | Auth-service build / dev / run (`typecheck` runs `tsc --noEmit`)                                                                                                                                                                                                                                                                                                         |
| `bun --filter alpha-trade-auth-service auth:migrate` / `bun --filter alpha-trade-auth-service auth:generate` / `bun --filter alpha-trade-auth-service seed:admin` | `auth-service/package.json`    | Fail-closed Better Auth 1.7 account-identity checks before and after version-matched schema migration / schema generation / issuer-aware admin seed                                                                                                                                                                                                                      |

Typical local flow: start the Compose stack (`docker compose up -d`) for the
database, auth service, backend, worker, storage, and Nginx dependencies; run
`bun run dev` for the buyer frontend (or
`bun run dev:super-admin-frontend` / `bun run dev:admin-frontend` for the other
SPAs); then run the checks proportional to the change. See
[README.md](README.md) for setup, [docs/README.md](docs/README.md) for the
documentation map, and [docs/API.md](docs/API.md) for the API reference.

## AI Reliability Maps

- **Request flow:** browser → Nginx host/path route → Better Auth for
  `/api/auth/*` or FastAPI for `/api/v1/*` → PostgreSQL and the owning platform
  adapter. Preserve `x-correlation-id`/`x-request-id` through every hop.
- **Write/transaction flow:** router validation → owning domain service →
  ordered row locks/state machine → domain rows + audit + in-app notification +
  provider outbox in one request-scoped PostgreSQL transaction. Provider I/O
  never belongs inside the business transaction.
- **Background flow:** dedicated `backend/app/worker.py` supervises fourteen
  loops plus a group-scoped heartbeat: email/SMS outbox, durable campaign
  fan-out, back-in-stock alerts, product-image, responsive image-variants, media
  enhancement, staged-upload cleanup, reservation-expiry, invoice-cache
  rendering/cleanup, mail-transaction retention, catalog-analytics retention,
  private feedback-artifact cleanup, private claim-artifact cleanup, and
  idempotency-key retention.
  Production partitions them across `worker`, `worker-media`, and
  `worker-maintenance` by `WORKER_GROUP`; `core` is a one-release local
  compatibility role. Claims use `SKIP LOCKED` or leases;
  failures persist attempt/due/error; stale claims are recoverable; terminal
  email and SMS use the audited retry. The FastAPI lifespan separately starts
  the notification LISTEN/SSE listener.
- **Auth flow:** auth-service owns sessions, OTP, EdDSA issuance/JWKS, and mail/SMS
  delivery. FastAPI verifies algorithm, key, issuer, audience, expiry, live
  profile status, role, MFA, and Super Admin elevation; all uncertainty fails
  closed.
- **Error/observability flow:** return compatible `detail` plus additive `code`,
  safe `message`, and `request_id`; log full server-side classification after
  central redaction. IDs are JSON fields, never high-cardinality Loki labels.
  Frontend `RequestError` retains server request IDs and root boundaries isolate
  unexpected render failures.
- **Debugging flow:** start with `bun run diagnose -- --correlation-id <id>` (add
  `--production` only in `/opt/ckc`), then follow
  [docs/DEBUGGING.md](docs/DEBUGGING.md) and the invariants/failure matrix in
  [docs/RELIABILITY.md](docs/RELIABILITY.md). For browser diagnosis across
  Buyer, Admin, and Super Admin, follow [docs/PORTAL_ACCESS.md](docs/PORTAL_ACCESS.md)
  and use the authenticated browser session; never read/print `.env`, expose
  personal payloads, persist tokens/OTPs, or mutate production during diagnosis.

T034's localized Admin commercial controls use Catalog's URL-owned Pricing subview,
a minimal buyers.read picker and exact category read. Manager writes remain behind
customer.categories.manage; no ordinary defaults/grants change. Exact create/PUT
UUID recovery is volatile and distinct from version-only PATCH fresh review.
T035 adds contextual rule storage; T036 adds authorized monotonic rule management; T037 resolution is next. This wave is locally staged, undeployed.

T035 extends still-untracked/undeployed 066 with catalog-owned CustomerPriceRule,
exact money/target/unit guards, immutable band identity and retained downgrade.
No category/rule backfill or resolver/order price change. Active rule guards now
query the real migrated relation, not a prospective-table probe. Prior 063 high-risk
activation and recovery restrictions remain authoritative for the complete wave.

T036 adds private administration pricing-rule GET/POST/PATCH, with finite manage
permission/prerequisites, live authority after waits, exact create UUID receipts and
version-only edits. Current catalog writers take the pricing fence before masters/
products and bump revision once per effective command; checkout shared scope begins
after old idempotent replay/effect UUID and before buyer/order/product locks. Fresh
post-wait sessions are mandatory. Rules are still not applied to prices until T037.
