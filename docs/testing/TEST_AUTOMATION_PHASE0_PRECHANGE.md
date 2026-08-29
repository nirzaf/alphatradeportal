# ALPHA TRADE CENTRE — Phase 0 Test Discovery & Audit (Pre-change Draft)

Audit date: 2026-08-20  
Repository: `nirzaf/AlphaTradeBuyersPortal`  
Audited branch: `main`  
Audited commit: `d485464ad612bb6e39db266b9ea6e639a23c5f6f`  
Audited tree: `f4da99482a28fa25ca06199d73e2f23063d718bd`

> Classification rule: every statement is tagged **CONFIRMED**, **OBSERVED**, or **ASSUMPTION**. This document records the read-only discovery completed before application or test-source changes. Runtime results will be added only after commands run against this commit.

## Architecture correction

- **OBSERVED** — The checked-in architecture does not match the prompt's simplified description. `backend/` is the FastAPI/PostgreSQL service. `auth-service/` is a TypeScript Better Auth service. The three React SPAs are `buyers-frontend`, `admin-frontend`, and `super-admin-frontend`.
- **OBSERVED** — The repository also contains `packages/shared` and three Playwright E2E specifications under `e2e/`.

## Existing test inventory

| Component              | Framework/configuration                                |                                     Test files observed | What the files exercise (source-inspected)                                                                                                                                                                                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------ | ------------------------------------------------------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend`              | pytest, pytest-asyncio, pytest-cov; integration marker | 35 total: 32 non-integration + 3 PostgreSQL integration | API contracts; order quantity/price/idempotency rules; stock reservation and release; cross-buyer isolation; JWT issuer/audience/expiry/key rotation; onboarding/location validation; invoices; media/object storage; outbox/worker retry invariants; admin/super-admin services; database constraints, rollbacks, timeouts, concurrency and Unicode round trips. |
| `auth-service`         | Node `node:test` via `tsx`; c8 coverage                |                                                       9 | Buyer registration and phone/email OTP, origin rejection, cookie policy, session round trip, rate limiting, credential redaction, identity sync, SMS/email providers and fallback, templates, phone normalization, lifecycle/health and delivery metrics.                                                                                                         |
| `buyers-frontend`      | Vitest + React Testing Library + jsdom                 |                                                      11 | Login/OTP/session behavior, account-status routing, header search, invoice visibility/actions, catalog API behavior, mobile navigation, promo banner and application bootstrap.                                                                                                                                                                                   |
| `admin-frontend`       | Vitest + React Testing Library + jsdom                 |                                                      10 | Admin email OTP and recovery, application routing, category/product dialogs, catalog/business-content clients, user manual and bootstrap.                                                                                                                                                                                                                         |
| `super-admin-frontend` | Vitest + React Testing Library + jsdom                 |                       5 executable tests (+ setup file) | Auth flows, API wrapper behavior, navigation, application rendering and bootstrap.                                                                                                                                                                                                                                                                                |
| `packages/shared`      | Vitest + React Testing Library + jsdom                 |                                                      10 | Shared buttons/tooltips/password field, API URL and file-client behavior, auth base URL, i18n, phone normalization and a coverage-oriented import test.                                                                                                                                                                                                           |
| Cross-SPA E2E          | Playwright                                             |                                                 3 specs | Critical stateful journeys, cross-service/cross-SPA authentication behavior, and responsive desktop/mobile coverage.                                                                                                                                                                                                                                              |

- **OBSERVED** — No test file found in the inventory is named as a placeholder or stub.
- **OBSERVED** — Source-inspected representative tests contain substantive assertions over response codes/shapes, persisted side effects, security attributes, failure contracts and concurrency outcomes; they are not `pass`-bodied placeholders.
- **OBSERVED** — A complete runtime count of collected tests is not yet recorded here; file count is not a test count.

## Existing coverage configuration

- **OBSERVED** — Backend aggregate coverage runs branch coverage, fails below 55% total, and separately checks 55% line / 45% branch values through `scripts/check-python-coverage.py`.
- **OBSERVED** — Buyer, Admin and Super Admin Vitest configs each currently enforce only 25% lines and 20% branches.
- **OBSERVED** — `auth-service` c8 currently enforces 65% lines and 55% branches.
- **OBSERVED** — `packages/shared` emits text/Cobertura coverage but its checked-in config has no threshold.
- **OBSERVED** — `scripts/run-coverage.sh` supports an 80% changed-line diff coverage gate when `origin/main` is available.
- **CONFIRMED** — No current coverage percentage is claimed in this pre-change draft because coverage commands have not yet run in this session.

## CI/CD audit

- **OBSERVED** — `.github/workflows/ci.yml` runs on pull requests to `main` and pushes to `main`.
- **OBSERVED** — CI installs dependencies, runs backend non-integration pytest, shared/SPA/auth unit tests, typechecks selected workspaces, builds artifacts, checks docs/OpenAPI generation and validates Compose files.
- **OBSERVED** — Hosted CI does **not** currently invoke `npm run test:coverage`, `npm run test:integration`, `npm run test:e2e`, or `npm run test:ci`.
- **OBSERVED** — `.github/workflows/cd.yml` runs only after a successful `CI` workflow for a push to `main`, then deploys the exact successful SHA.
- **OBSERVED** — Therefore a failure in a suite CI actually runs can block deployment, while failures in coverage, PostgreSQL integration, Playwright E2E, or backup/restore cannot currently block merge/deploy through the checked-in workflow.
- **OBSERVED** — The GitHub branch response reports `main` as unprotected, with branch-protection enforcement off and no required status checks. Therefore GitHub branch rules do not currently block a direct merge or push based on test status.

## Feature/API status from source inspection (runtime confirmation pending)

| Risk area                                                                                  | Current status    | Evidence boundary                                                                                                                                       |
| ------------------------------------------------------------------------------------------ | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registration, phone verification, sign-in, password recovery                               | Partially covered | Strong auth-service integration tests observed; real PostgreSQL auth migrations/provider behavior not yet run in this session.                          |
| Buyer onboarding/profile/location hierarchy                                                | Partially covered | Unit/API and PostgreSQL Unicode/profile flows observed; complete OpenAPI-to-test endpoint parity not yet generated.                                     |
| Catalog/search/stock visibility/admin catalog mutation                                     | Partially covered | Unit and PostgreSQL search/index tests observed; browser mutation journeys and all validation partitions not yet mapped.                                |
| Order creation, price change, quantity rules, idempotency, cancellation, admin transitions | Partially covered | Extensive unit and PostgreSQL race/rollback tests observed; buyer UI does not currently send an idempotency key, and no current run evidence yet.       |
| Invoice generation/visibility/download                                                     | Partially covered | Backend and buyer component tests observed; signed-token expiry/ownership/full browser flow mapping remains to verify.                                  |
| Notifications, mail/SMS delivery, outbox and worker retries                                | Partially covered | Unit tests observed; no real third-party production provider will be contacted by this work.                                                            |
| Super Admin database/diagnostics/system logs                                               | Partially covered | Unit and PostgreSQL tests observed; destructive/admin authorization partitions require endpoint-by-endpoint parity review.                              |
| Cross-SPA shared identity/data                                                             | Partially covered | A cross-service auth Playwright spec exists; a resource mutation in one SPA reflected in another SPA has not yet been confirmed from source inspection. |
| Rate limiting                                                                              | Partially covered | Auth-service rate-limit cases observed; FastAPI mutation endpoint rate-limit behavior appears unconfigured and needs explicit confirmation.             |
| DB unavailable/timeout/partial writes                                                      | Partially covered | PostgreSQL timeout, forced rollback and atomic side-effect tests observed; service startup/degraded-readiness behavior needs run evidence.              |

## Open Phase 0 actions

- **CONFIRMED** — Existing suites and coverage have not yet been reported as passing in this document.
- **ASSUMPTION — to be tested, not accepted as fact** — The self-hosted CI runner can execute Docker-backed integration and Playwright suites without contacting real production systems.
- **ASSUMPTION — to be tested, not accepted as fact** — The checked-in test Compose environment remains isolated by its dedicated project name, local-only credentials, disposable volumes and local provider doubles.
