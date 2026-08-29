# Test Automation Status

> **Status:** Current implementation record
> **Last updated:** 2026-08-29

This document records the executable test gates and the remaining operational
boundary. The two supplied pre-change planning documents remain historical
discovery artifacts; they are not release evidence.

## Blocking gates

| Gate                        | Command/workflow                             | Purpose                                                                                                     |
| --------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Fast CI                     | `CI` pull-request workflow                   | Unit tests, typechecks, builds, docs, API contract, and Compose validation                                  |
| Agent phase quality         | `npm run check:phase` in CI and Release Gate | Prettier, central ESLint, Ruff, gradual Pyright, all workspace typechecks, docs, API contract, and i18n     |
| Self-hosted release         | GitHub `Release Gate` push-to-main workflow  | Parallel documentation/build, coverage, disposable PostgreSQL integration, and blocking Playwright E2E jobs |
| Comprehensive local release | `npm run test:ci`                            | Documentation, build, coverage, disposable PostgreSQL integration, and blocking Playwright E2E              |
| Changed-line coverage       | `npm run test:coverage`                      | Per-service floors plus 80% changed executable-line coverage                                                |
| Browser smoke/regression    | `npm run test:e2e:blocking`                  | Isolated Chromium journeys excluding quarantine-tagged tests                                                |

Production CD consumes only a successful GitHub `Release Gate` workflow for the
exact `main` push SHA. All blocking jobs must pass; the repository still requires branch protection to mark
the workflow checks as required; workflow files alone cannot enable that
setting.

## Modernization tooling gates

`npm run check:agent` is the fast, deterministic preflight. It validates the
agent scripts themselves, rejects intentional ESLint/Ruff violations in
temporary fixtures, checks the diff for whitespace errors, compiles the
backend/script Python surface, and typechecks the E2E project. It does not
replace the application test suites.

`npm run check:phase` is the fuller phase gate. It runs the repository-owned
Prettier policy, central ESLint, pinned Ruff lint/format checks, the gradual
Pyright profile, standalone shared-package and portal/auth typechecks, and the
existing documentation, OpenAPI, and localization gates. ESLint currently
allows exactly the recorded 70-warning legacy budget; Pyright reports existing
typing debt as warnings while errors remain blocking. Neither gate skips tests,
relaxes coverage, or permits issue/user-controlled code.

## Playwright suites

- `@smoke` covers the shortest high-value authentication, authorization, and
  order journeys.
- `@regression` covers broader cross-portal, media, responsive, and stateful
  journeys.
- `@quarantine` is reserved for tests with a documented owner, failure reason,
  and expiry date. Quarantine runs are warn-only and always publish artifacts.
- Quarantine runs are scheduled/manual through `.github/workflows/quarantine.yml`
  and are not part of the deployment-triggering Release Gate.
- No test is currently quarantined.

## Coverage policy

Lifecycle-specific fast coverage includes the complete Buyer transition matrix
(`test_buyer_lifecycle.py`), full/partial dispatch and reservation examples
(`test_inventory_lifecycle.py`), current-version invoice access and stale-token
rejection (`test_invoices.py`), category guards (`test_product_routes.py`), and
canonical worker/route delegation (`test_orders.py`,
`test_reservation_expiry.py`). Feedback hardening has dedicated authorization,
diagnostics-limit, object-storage pagination, and cleanup tests. Docker-backed
PostgreSQL remains the authority
for constraints and concurrent row-lock behavior.

The 2026-08-20 local baseline and enforced floors are:

| Package         | Baseline lines / branches | Enforced floor lines / branches |
| --------------- | ------------------------: | ------------------------------: |
| Backend         |           69.63% / 47.48% |                       55% / 45% |
| Buyer SPA       |           57.55% / 75.79% |                       50% / 50% |
| Admin SPA       |           55.67% / 67.94% |                       50% / 50% |
| Super Admin SPA |           87.57% / 74.54% |                       80% / 60% |
| Shared package  |           94.70% / 65.54% |                       50% / 45% |
| Auth service    |           81.15% / 75.77% |                       65% / 55% |

Coverage floors are intentionally conservative and must never be raised above
the measured baseline in the same change. New or changed executable lines must
maintain at least 80% diff coverage. Floors are ratcheted upward only after a
successful release-gate baseline is recorded.

## Operational boundary

`npm run test:operational` remains a manual, warn-only backup/restore drill
against an explicitly isolated target. It is not part of production CD and
must never be pointed at the live database or media store without separate
authorization.
