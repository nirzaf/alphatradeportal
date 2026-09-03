# AI-agent modernization

> **Status:** Local implementation and final qualification complete 2026-08-30; exact-SHA release promotion follows the repository's normal Release Gate and Production CD path. Prior modernization phases are retained below as historical evidence.
> **Audit date:** 2026-08-30
> **Baseline source SHA:** `912d8b40fca8f5b40f39575289497e9b55fd3f96` (`origin/main` at continuation start; historical reference)
> **Current source:** `main` release candidate; the exact SHA is recorded by the commit and Release Gate
> **Working branch:** `main`
> **Scope:** zero-debt TypeScript/Pyright ratchet enforcement, admin image-enhancement notification deep links, and release qualification; production release evidence remains in the exact-SHA CI/CD records

This document records the current continuation of the AI-agent modernization
program. The continuation is implementing only recommendations that were still
pending after inspecting the actual `origin/main` baseline. `pnpm run lint:ts`
now uses `scripts/lint-ts.mjs` and the checked-in quality snapshot as its only
TypeScript warning authority; no second numeric warning ceiling is maintained.
Runtime business
rules, API contracts, provider behavior, and deployment semantics remain
unchanged; the session boundary and agent-tooling controls below are guarded by
focused regression tests and the complete release gates.

For authorized browser-based diagnosis, the AI agent may directly open the
Buyer, Admin, and Super Admin portal addresses in one authenticated browser
session. It must first confirm the elevated Super Admin state, then follow
[PORTAL_ACCESS.md](./PORTAL_ACCESS.md); it must not persist credentials, OTPs,
cookies, or bearer tokens. Backend authorization remains the source of truth,
so this browser capability does not imply Buyer impersonation or permission to
perform Buyer-only ownership-scoped writes.

## Current continuation report

| Field                      | Result                                                                                                                                              |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Starting source SHA        | `912d8b40fca8f5b40f39575289497e9b55fd3f96`                                                                                                          |
| Ending source SHA          | Recorded by the release commit and exact-SHA Release Gate                                                                                           |
| Starting worktree          | Clean `main` checkout matched `origin/main` at the baseline SHA                                                                                     |
| Current worktree           | `main` checkout with pnpm 12.1.0 dependency/runtime synchronization and documentation aligned to the current codebase; local qualification complete |
| Production mutation        | None during local qualification; production changes remain limited to the exact-SHA CD path                                                         |
| Remote repository mutation | Release publication is handled by the normal branch workflow; no branch-protection or repository-policy mutation is part of this report             |
| Deployment                 | Production status is verified through the exact-SHA Release Gate and Production CD records, not inferred from local qualification                   |

### Current phase classification

| Phase                                               | Classification at continuation start | Current implementation state                                                                                                                                               |
| --------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 — executable baseline                             | `ALREADY SATISFIED`                  | Baseline was re-run from the clean `origin/main` SHA: quality, build, coverage, PostgreSQL integration, and blocking E2E were green.                                       |
| 1 — authentication/query-cache session isolation    | `QUALIFIED LOCALLY`                  | Central cancellation/cache reset boundary, stale-refresh fencing, and focused regression tests pass in the complete release gate.                                          |
| 2 — zero-flake blocking E2E                         | `QUALIFIED LOCALLY`                  | Native blocking-flake failure policy, ten consecutive no-retry stability iterations, and the 158-scenario release run pass.                                                |
| 3 — diagnostic artifact reliability/storage control | `QUALIFIED LOCALLY`                  | Failure-only evidence retention, incident separation, and workflow contract checks pass; incident evidence remains metadata-only.                                          |
| 4 — exact quality-debt ratchet                      | `QUALIFIED LOCALLY`                  | Checked-in ESLint/Pyright category/file baseline is zero; current lint/typecheck runs report zero warnings and zero errors.                                                |
| 5 — ownership/governance                            | `QUALIFIED LOCALLY`                  | CODEOWNERS, PR evidence template, and repository contract tests pass. GitHub branch protection remains external configuration.                                             |
| 6 — affected-test loop                              | `QUALIFIED LOCALLY`                  | Conservative path-to-check mapping and fixture tests pass; it remains advisory and cannot replace full qualification.                                                      |
| 7 — technology adoption framework                   | `ALREADY SATISFIED`                  | Existing OpenAPI transport, current authenticated client, and bounded TanStack Query decisions are preserved; no duplicate client or handwritten runtime schema was added. |

The current source changes completed the final local qualification sequence.
These results are not production release evidence; the exact release commit,
Release Gate, Production CD, deployed marker, and post-release checks must be
verified separately.

## Current continuation qualification

| Command                                                            | Result | Observed result                                                                                                                            |
| ------------------------------------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm run check:phase`                                             | PASS   | Formatting, ESLint, Ruff, Pyright, workspace typechecks, documentation, API contract, and localization checks passed.                      |
| `pnpm run build`                                                   | PASS   | All portal builds, backend runtime smoke, auth build, E2E TypeScript compilation, bundle budgets, and infrastructure syntax checks passed. |
| `pnpm run test`                                                    | PASS   | 680 backend, 105 shared, 72 Buyer, 73 Admin, 35 Super Admin, 80 auth, incident-bridge, affected-unit, and quality-ratchet tests passed.    |
| `pnpm run test:coverage`                                           | PASS   | Backend coverage 80.94% lines / 62.95% branches; changed-line coverage 80% (77 missing of 391 changed lines).                              |
| `pnpm run test:integration`                                        | PASS   | 59/59 PostgreSQL integration tests passed; one existing Starlette/httpx deprecation warning.                                               |
| `pnpm run test:e2e:blocking`                                       | PASS   | 158/158 blocking Playwright scenarios passed with no retries on a fresh disposable Compose project.                                        |
| `E2E_STABILITY_ITERATIONS=10 pnpm run test:e2e:critical:stability` | PASS   | Ten consecutive critical no-retry stability iterations passed.                                                                             |
| `pnpm run test:ci`                                                 | PASS   | 680 backend tests, 59 PostgreSQL integration tests, and all 158 blocking Playwright scenarios passed; the aggregate gate exited 0.         |

The qualification includes the cross-portal support contract: an elevated
Super Admin can open the Buyer, Admin, and Super Admin SPAs in the same
authenticated browser session, while backend ownership, elevation, and
mutation checks remain authoritative. No impersonation route or AI-agent
credential bypass was added. See [PORTAL_ACCESS.md](./PORTAL_ACCESS.md).

The sections after this point are the prior modernization report. They remain
useful historical context, but their older starting SHA and counts must not be
used as current release evidence.

## Historical prior modernization report — Phase 0

| Field                   | Result                                                                                                                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase                   | 0 — audit, baseline, and characterization                                                                                                                                                             |
| Starting source SHA     | `2242323782f351f3c39a76b8dac666e98a602fdf`                                                                                                                                                            |
| Ending source SHA       | `2242323782f351f3c39a76b8dac666e98a602fdf`                                                                                                                                                            |
| Status                  | `GO`                                                                                                                                                                                                  |
| Worktree at audit start | Clean; `main` matched `origin/main`                                                                                                                                                                   |
| Production mutation     | None                                                                                                                                                                                                  |
| Deployment mutation     | None                                                                                                                                                                                                  |
| Known qualification     | A historical run exposed a retry-only Admin status-transition race. `AdminOrderDetailModal` now ignores stale detail responses; the final aggregate gate is clean with all 158 E2E scenarios passing. |

The source SHA is the exact code baseline audited in this phase. This report is
documentation-only and is intentionally separate from application behavior.

## Phase 1 report

| Field               | Result                                                                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase               | 1 — deterministic engineering gates                                                                                                                                                                           |
| Starting source SHA | `2242323782f351f3c39a76b8dac666e98a602fdf`                                                                                                                                                                    |
| Ending source SHA   | Same source commit while the phase changes remain in the working tree; update this field to the release commit SHA before merging.                                                                            |
| Status              | `GO`; the post-change local release gate is verified below.                                                                                                                                                   |
| Production mutation | None                                                                                                                                                                                                          |
| Deployment mutation | None                                                                                                                                                                                                          |
| Adoption decision   | `ADOPT` repository-owned ESLint, Prettier, Ruff, Pyright, and fast/full agent gates. TanStack Query is adopted incrementally; generated Zod and Hey API remain deferred to their own decisions.               |
| Warning debt        | ESLint: 55 warnings and Pyright: 145 warnings under the gradual `basic` profile, both recorded by `scripts/quality-baseline.json`; zero errors. These are recorded debt, not ignored files or skipped checks. |

Phase 1 adds only engineering controls and formatting; it does not alter the
application's API, authentication, business rules, queue semantics, or
deployment target. The root CI and self-hosted Release Gate quality jobs now
run `npm run check:phase`, while the fast `check:agent` gate also verifies that
intentional ESLint and Ruff violations are rejected.

### Phase 1 verification

| Command                                          | Result | Observed result                                                                                                    |
| ------------------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------ |
| `npm run test:agent-tooling`                     | PASS   | Temporary TypeScript and Python violations were rejected by ESLint and Ruff; temporary files were removed.         |
| `npm run check:agent`                            | PASS   | Tooling smoke, Node syntax, `git diff --check`, Python compile, and E2E TypeScript compilation passed.             |
| `npm run format:check`                           | PASS   | All Prettier-managed tracked source and documentation files matched the repository policy.                         |
| `npm run lint:ts`                                | PASS   | Zero errors; 55 documented warnings; `scripts/lint-ts.mjs` enforces the canonical warning snapshot.                |
| `npm run lint:py`                                | PASS   | Ruff lint and import ordering passed.                                                                              |
| `npm run format:py:check`                        | PASS   | All backend and script Python files matched Ruff formatting.                                                       |
| `npm run typecheck:py`                           | PASS   | Zero errors and 145 gradual-profile warnings.                                                                      |
| `pnpm --filter @alphatrade/shared run typecheck` | PASS   | Shared package standalone TypeScript check passed.                                                                 |
| `npm run check:phase`                            | PASS   | Full Phase 1 quality gate passed, including all workspace typechecks, docs, API contract, and localization checks. |

The full `npm run test:ci` release gate was rerun after the Phase 3A and
documentation changes; the result is recorded in the Phase 6/7 closeout. No
production deployment is authorized by this modernization report.

## Phase 2 report

| Field               | Result                                                                                                                                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase               | 2 — TanStack Query infrastructure and low-risk pilot                                                                                                                                                     |
| Starting source SHA | `2242323782f351f3c39a76b8dac666e98a602fdf`                                                                                                                                                               |
| Ending source SHA   | Same source commit while the phase changes remain in the working tree; record the release commit SHA before merging.                                                                                     |
| Status              | `GO`; focused pilot tests and the post-change local release gate pass.                                                                                                                                   |
| Production mutation | None                                                                                                                                                                                                     |
| Deployment mutation | None                                                                                                                                                                                                     |
| Adoption decision   | `ADOPT` TanStack Query for shared read state. The existing authenticated API client remains the only transport and owns token refresh, credentials, one-time 401 retry, diagnostics, and request errors. |
| Compatibility       | `QueryProvider` is wired at each SPA root. `useBusinessContent` keeps its public hook contract, normalized defaults, manual refetch behavior, and no automatic query retry.                              |

Phase 2 adds a shared `QueryClient`, typed query-key factories, explicit query
and mutation defaults, and a test-only QueryClient wrapper. Query state is not
used for local UI state or high-consequence optimistic mutations. The pilot
uses a ten-second stale window, five-minute garbage-collection window, no
automatic retry for business-content reads, and no focus-triggered refetch.

### Phase 2 verification

| Command                                                                                                | Result | Observed result                                                                                                                    |
| ------------------------------------------------------------------------------------------------------ | ------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @alphatrade/shared exec vitest run test/useBusinessContent.test.tsx --reporter verbose` | PASS   | Six hook tests covered normalization, defaults, safe errors, concurrent deduplication/cache reuse, invalidation, and cancellation. |
| `pnpm --filter @alphatrade/shared run typecheck`                                                       | PASS   | Shared source typecheck passed.                                                                                                    |

The full `npm run check:phase` and `npm run test:ci` results are recorded in
the Phase 6/7 closeout below.

## Phase 3A report

| Field               | Result                                                                                                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase               | 3A — shared portal-data domain migration                                                                                                                                                                        |
| Starting source SHA | `2242323782f351f3c39a76b8dac666e98a602fdf`                                                                                                                                                                      |
| Ending source SHA   | Same source commit while the phase changes remain in the working tree; record the release commit SHA before merging.                                                                                            |
| Status              | `GO`; focused portal/API tests and the post-change local release gate pass.                                                                                                                                     |
| Production mutation | None                                                                                                                                                                                                            |
| Deployment mutation | None                                                                                                                                                                                                            |
| Adoption decision   | `ADOPT` the migration for the bounded portal-data domain; defer Buyer catalog, Admin, and Super Admin domains until separate parity work justifies each subphase.                                               |
| Compatibility       | Buyer uses the lean dashboard response and keeps products empty; staff retains the compatibility portal plus retention/reporting fan-out; unauthenticated users do not fetch and cached portal data is removed. |

`usePortalData` now uses the shared QueryClient with stable buyer/staff keys,
AbortSignal propagation through the existing API modules, bounded retry
behavior, explicit normalization, safe refetch, and cross-user cache removal.
No React Router migration or broad frontend rewrite was made.

### Phase 3A verification

| Command                                                                                                               | Result | Observed result                                                                                           |
| --------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @alphatrade/shared exec vitest run test/usePortalData.test.tsx test/portal.test.ts --reporter verbose` | PASS   | Buyer bootstrap, anonymous behavior, safe retry/refetch, staff aggregation, and API compatibility passed. |
| `pnpm --filter @alphatrade/shared run typecheck`                                                                      | PASS   | Shared source typecheck passed.                                                                           |

## Phase 3B report

| Field               | Result                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Phase               | 3B — Buyer server-state domain migration                                                                             |
| Starting source SHA | `2242323782f351f3c39a76b8dac666e98a602fdf`                                                                           |
| Ending source SHA   | Same source commit while the phase changes remain in the working tree; record the release commit SHA before merging. |
| Status              | `GO`; focused Buyer catalog, product detail, notification, tracking, and shared hook tests pass.                     |
| Production mutation | None                                                                                                                 |
| Deployment mutation | None                                                                                                                 |
| Adoption decision   | `ADOPT` TanStack Query for the bounded Buyer catalog, product-detail, notification, and order-detail reads.          |

The Buyer SPA no longer hydrates a duplicated 1,000-product catalog from the
portal bootstrap. Catalog listing and product detail use typed QueryClient
keys, AbortSignal propagation, cursor-aware infinite loading, and first-page
facet loading only. Notifications and order tracking use the same shared
server-state boundary while local cart and dialog state remains local.

### Phase 3B verification

| Command                                                                                                     | Result | Observed result                                                                                      |
| ----------------------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------- |
| `pnpm --filter @alphatrade/shared exec vitest run test/useCatalogData.test.tsx test/usePortalData.test.tsx` | PASS   | Catalog cursor/facet behavior, product detail, portal compatibility, and cancellation passed.        |
| `pnpm --filter alpha-trade-portal run typecheck`                                                            | PASS   | Buyer TypeScript check passed.                                                                       |
| `pnpm --filter alpha-trade-portal run test`                                                                 | PASS   | Buyer frontend tests passed, including catalog, notification, tracking, and product-detail journeys. |

## Phase 3C and Phase 3D report

| Field               | Result                                                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase               | 3C — Admin and 3D — Super Admin server-state domain migrations                                                                               |
| Starting source SHA | `2242323782f351f3c39a76b8dac666e98a602fdf`                                                                                                   |
| Ending source SHA   | Same source commit while the phase changes remain in the working tree; record the release commit SHA before merging.                         |
| Status              | `GO`; focused and full Admin/Super Admin tests and typechecks pass.                                                                          |
| Production mutation | None                                                                                                                                         |
| Deployment mutation | None                                                                                                                                         |
| Adoption decision   | `ADOPT` TanStack Query for bounded Admin and Super Admin reads; retain the existing authenticated API module as the only transport boundary. |

Admin now uses typed query keys and cancellable hooks for buyers, orders,
catalog, categories, business content, product detail, image enhancements,
media lists, and media detail. Super Admin uses the same pattern for control
plane users, orders, audit, settings, health, cockpit, image usage/audit,
communications, database views, logs/traces, recovery, and feedback. Query
polling is limited to active operational states, while high-consequence
mutations remain explicit API calls with targeted cache invalidation. Previous
feedback rows remain visible during filter refetches and a successful status
save overlays the table immediately until the server snapshot catches up.

### Phase 3C/3D verification

| Command                                               | Result | Observed result                                                                   |
| ----------------------------------------------------- | ------ | --------------------------------------------------------------------------------- |
| `pnpm --filter alpha-trade-admin run typecheck`       | PASS   | Admin TypeScript check passed.                                                    |
| `pnpm --filter alpha-trade-admin run test`            | PASS   | 15 files and 65 tests passed.                                                     |
| `pnpm --filter alpha-trade-super-admin run typecheck` | PASS   | Super Admin TypeScript check passed.                                              |
| `pnpm --filter alpha-trade-super-admin run test`      | PASS   | 11 files and 35 tests passed, including hook, feedback, and recovery regressions. |

The exact changed module families for these subphases are
`packages/shared/src/query`, `packages/shared/src/hooks`,
`admin-frontend/src/hooks`, `admin-frontend/src/components/dashboard`,
`super-admin-frontend/src/hooks`, `super-admin-frontend/src/components`, and
the three SPA API modules. Formatting-only changes elsewhere are governed by
the repository-wide Phase 1 formatter gate.

## Phase 4 and Phase 5 decision report

| Phase | Decision                | Evidence and rationale                                                                                                                                                                                                     |
| ----- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4     | `NO-GO`                 | The repository has reproducible OpenAPI-to-TypeScript generation, but no reliable OpenAPI-to-Zod generator and drift gate is currently wired. Adding large handwritten runtime schemas would duplicate Pydantic contracts. |
| 5     | `KEEP CURRENT APPROACH` | The shared client already centralizes authentication, credentials, retry, request IDs, diagnostics, aborts, file requests, and error normalization. No measured pilot benefit justifies a second permanent client.         |
| 6     | Not applicable          | Phase 6 is conditional on Phase 5 adopting Hey API; no generated-client migration is authorized.                                                                                                                           |

The Phase 4 `NO-GO` is intentional and reversible: revisit it only after a
deterministic generator can consume the checked-in OpenAPI output, emit
reproducible schemas, and prove drift/error behavior without duplicating the
backend models. The Phase 5 decision preserves one transport boundary for AI
agents to discover and maintain.

## Phase 6/7 closeout

| Field               | Result                                                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase               | 6/7 — hardening, documentation, and final local release qualification                                                                                                |
| Starting source SHA | `2242323782f351f3c39a76b8dac666e98a602fdf`                                                                                                                           |
| Ending source SHA   | Same baseline commit with modernization changes intentionally uncommitted in the working tree; no release commit or remote SHA was created.                          |
| Status              | `GO` for Phases 0–3D after the refreshed gates; Phase 4 remains `NO-GO`, Phase 5 remains `KEEP CURRENT APPROACH`, and no unscoped framework migration is authorized. |
| Production mutation | None                                                                                                                                                                 |
| Deployment mutation | None                                                                                                                                                                 |
| Rollback            | Not required; no production or remote state was changed.                                                                                                             |

The completed implementation is deliberately bounded. It adds repository-owned
engineering gates, deterministic formatting and linting, shared QueryClient
infrastructure, and incremental Buyer, Admin, and Super Admin read migrations.
It does not add a second API transport, handwritten runtime schemas, a React
Router migration, or a big-bang frontend rewrite.

### Post-change verification

| Command                    | Result | Observed result                                                                                                                                                                                               |
| -------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check:phase`      | PASS   | Zero ESLint errors with 57 documented warnings, zero Pyright errors with 145 gradual-profile warnings, workspace typechecks, docs, API contract, and localization checks passed.                              |
| `npm run build`            | PASS   | Buyer/Admin/Super Admin builds, backend compile and runtime smoke, auth build, E2E TypeScript compilation, bundle budgets, and infrastructure syntax checks passed.                                           |
| `npm run test:coverage`    | PASS   | 672 backend non-integration tests passed; Buyer 85.34% lines / 74.63% branches, Admin 77.06% / 68.38%, Super Admin 87.12% / 77.07%, Shared 88.24% / 75.76%, Auth 82.99% / 78.02%; changed-line floor was 80%. |
| `npm run test:integration` | PASS   | 59 PostgreSQL integration tests passed; migrations reached `045_image_queue_hardening`.                                                                                                                       |
| `npm run test:e2e`         | PASS   | All 158 Playwright scenarios passed across Chromium, iPhone SE, Pixel 7, and iPad Mini viewport projects in 3.1 minutes.                                                                                      |
| `npm run test:ci`          | PASS   | Aggregate local gate exited 0 with all 158 E2E scenarios passing; no aggregate stage failed.                                                                                                                  |

The post-change build retained the existing non-blocking Vite circular-chunk
warning (`vendor -> react-vendor -> vendor`). It did not fail the bundle budget
or any quality gate. The local checks demonstrate compatibility and regression
safety; they do not establish production p95 latency, live database wait time,
Core Web Vitals, or load-test acceptance criteria.

## System and release boundaries

The repository is a TypeScript/React and FastAPI monorepo with one PostgreSQL
database and a separate Better Auth service. The three SPAs are
`buyers-frontend`, `admin-frontend`, and `super-admin-frontend`; shared API,
authentication, localization, and UI contracts live in `packages/shared`.
FastAPI owns business routes and domain modules. Better Auth owns sessions,
OTP, JWT issuance, JWKS, and centralized mail/SMS delivery. The background
worker owns durable outbox, catalog, media, cleanup, reservation, and invoice
jobs.

The current release path is preserved:

```text
push to main
  -> hosted CI checks
  -> self-hosted Release Gate on the exact head SHA
  -> self-hosted Production CD for that same successful SHA
  -> VPS deployment wrapper and acceptance checks
```

No phase may bypass the existing Release Gate, exact-SHA production CD, or
the separate `l4l` Compose project boundary. The authoritative operational
procedures remain [Deployment](./DEPLOYMENT.md), [GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md),
and [Reliability](./RELIABILITY.md).

## Existing capability audit

| Area                          | Current state at the baseline SHA                                                                                                                                                             | Phase decision                                                                                            |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| TypeScript compiler           | Strict TypeScript is enabled in all three frontends and auth-service; the shared package now also has a standalone typecheck script.                                                          | Retain; central lint/format gates are active.                                                             |
| Backend tests                 | Pytest is configured for `backend/tests`, with integration tests separated by marker.                                                                                                         | Retain; add Ruff and a realistic Pyright profile in Phase 1.                                              |
| Documentation/API gates       | `check:docs`, `check:api-contract`, and `check:i18n` are executable gates. OpenAPI is generated and checked against the shared TypeScript contract.                                           | Retain as blocking gates.                                                                                 |
| Build/runtime checks          | Frontend builds, bundle budgets, backend compile/runtime smoke, auth build, E2E TypeScript compilation, and infrastructure syntax checks are part of `npm run build`.                         | Retain; fast and phase agent checks are separate blocking quality gates.                                  |
| Compose topology              | `check:compose` validates production topology, worker groups, and the connection budget. It requires explicit non-secret CI placeholder values for required settings.                         | Retain; do not weaken validation.                                                                         |
| Worker/runtime safety         | Worker groups, pool budgets, runtime smoke imports, durable claims, and worker acceptance expectations already exist.                                                                         | Retain; cover with Phase 1 lint/type gates and later characterization tests.                              |
| ESLint                        | Root-owned flat config with pinned ESLint 10, TypeScript ESLint, React Hooks, browser/Node/Vitest globals, generated-output boundaries, and a 70-warning legacy ceiling.                      | Adopted in Phase 1; errors block and warning debt is documented.                                          |
| Prettier                      | Root-owned Prettier 3.9.6, `.prettierrc.json`, and `.prettierignore`; tracked source/docs are normalized and `format:check` is blocking.                                                      | Adopted in Phase 1.                                                                                       |
| Ruff                          | Backend-owned Ruff 0.11.10 test dependency, configuration in `backend/pyproject.toml`, and lint/format scripts.                                                                               | Adopted in Phase 1.                                                                                       |
| Pyright                       | Pinned Pyright 1.1.413 with a `basic` profile; existing findings are warnings while new type errors remain blocking.                                                                          | Adopted in Phase 1; warning debt is gradual and explicit.                                                 |
| TanStack Query                | Shared QueryClient/provider infrastructure, typed query keys, explicit defaults, and a business-content pilot are present; the portal-data domain is migrated incrementally.                  | Adopted for bounded read domains in Phases 2 and 3A; continue domain-by-domain only with parity evidence. |
| Generated Zod                 | No generated Zod contract is present; OpenAPI-to-TypeScript remains reproducible and checked.                                                                                                 | `NO-GO` in Phase 4 until a reliable generator and drift gate exist; avoid handwritten duplicate schemas.  |
| Hey API                       | No dependency or generated client is present; the shared authenticated client remains the transport boundary.                                                                                 | `KEEP CURRENT APPROACH` in Phase 5; no measured advantage justifies a second client.                      |
| `check:agent` / `check:phase` | `check:agent` runs fixture rejection, syntax, whitespace, Python compile, and E2E TypeScript checks; `check:phase` adds formatting, lint, Pyright, workspace typechecks, docs, API, and i18n. | Adopted in Phase 1 and wired into CI and Release Gate quality jobs.                                       |

## Baseline commands and results

Commands were run from the repository root against the baseline source SHA.
Durations are wall-clock observations on the audit machine and are not
production performance claims.

| Command                                                | Result                             | Observed result                                                                                                                                         |
| ------------------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `git fetch origin main`                                | PASS                               | `origin/main` matched the baseline checkout.                                                                                                            |
| `npm run check:docs`                                   | PASS                               | 43 tracked Markdown files after removing the obsolete CircleCI guide; current migration head `045_image_queue_hardening`.                               |
| `npm run check:api-contract`                           | PASS                               | Generated API types matched `docs/openapi.json`.                                                                                                        |
| `npm run check:i18n`                                   | PASS                               | 10 shared localization tests passed.                                                                                                                    |
| `npm run check:compose`                                | PASS with required CI placeholders | Direct invocation correctly refused missing required values; a rerun with safe CI-only placeholder values passed and reported a database ceiling of 49. |
| `npm run check:bundle-size`                            | PASS                               | Buyer 99,547 B gzip; Admin 97,963 B gzip; Super Admin 92,226 B gzip; all raw chunks stayed below 500,000 B.                                             |
| `python3 -m pytest -m 'not integration' backend/tests` | PASS                               | 672 passed, 59 deselected; one existing ReportLab deprecation warning. Wall time 33.86 s.                                                               |
| `pnpm --filter @alphatrade/shared run test`            | PASS                               | 22 files and 78 tests passed.                                                                                                                           |
| `pnpm --filter alpha-trade-portal run typecheck`       | PASS                               | Buyer TypeScript check passed.                                                                                                                          |
| `pnpm --filter alpha-trade-portal run test`            | PASS                               | 20 files and 70 tests passed.                                                                                                                           |
| `pnpm --filter alpha-trade-admin run typecheck`        | PASS                               | Admin TypeScript check passed.                                                                                                                          |
| `pnpm --filter alpha-trade-admin run test`             | PASS                               | 14 files and 62 tests passed.                                                                                                                           |
| `pnpm --filter alpha-trade-super-admin run typecheck`  | PASS                               | Super Admin TypeScript check passed.                                                                                                                    |
| `pnpm --filter alpha-trade-super-admin run test`       | PASS                               | 10 files and 32 tests passed.                                                                                                                           |
| `pnpm --filter alpha-trade-auth-service run typecheck` | PASS                               | Auth TypeScript check passed.                                                                                                                           |
| `pnpm --filter alpha-trade-auth-service run test`      | PASS                               | 80 tests passed.                                                                                                                                        |
| `npm run build`                                        | PASS                               | All frontends, backend runtime smoke, auth, E2E TypeScript, bundle budgets, and infrastructure syntax checks passed; wall time 13.17 s.                 |
| `npm run test:coverage`                                | PASS                               | Backend 81.02% lines / 63.09% branches; Buyer 86.37%; Admin 76.34%; Super Admin 90.31%; Shared 93.77%; Auth 83.32% lines / 78.11% branches.             |
| `npm run test:integration`                             | PASS                               | 59 PostgreSQL integration tests passed; migrations reached `045_image_queue_hardening`.                                                                 |
| `npm run test:e2e`                                     | PASS                               | 158 scenarios passed in the final run. An earlier independent run recorded one retry-only Admin journey timeout; its retry passed.                      |
| `npm run test:ci`                                      | PASS                               | Full local release gate exited 0; all 158 E2E scenarios passed; wall time 281.44 s.                                                                     |

The full gate is the release decision for this baseline. The individual
results above are retained to make future regressions attributable.

## Critical-flow characterization matrix

| Critical flow                                                                 | Evidence                                            | Baseline                                                                                   |
| ----------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Buyer authentication and mandatory phone OTP                                  | `e2e/critical-journeys.spec.ts`, auth-service tests | PASS                                                                                       |
| Buyer catalog, keyboard-operable cart, and order submission                   | `e2e/critical-journeys.spec.ts`                     | PASS                                                                                       |
| Buyer access is rejected by the Admin console                                 | `e2e/critical-journeys.spec.ts`                     | PASS                                                                                       |
| Admin email OTP, buyer decision, and order lifecycle                          | `e2e/critical-journeys.spec.ts`                     | PASS in final full gate; an earlier detail-response race was fixed with request sequencing |
| Admin staged product media upload and buyer visibility                        | `e2e/critical-journeys.spec.ts`                     | PASS                                                                                       |
| Super Admin elevation, control-plane operations, and recovery journey         | `e2e/critical-journeys.spec.ts`                     | PASS                                                                                       |
| Cross-service JWT, JWKS refresh, and suspended/disabled profile rejection     | `e2e/cross-service-auth.spec.ts`                    | PASS                                                                                       |
| Buyer and Admin sanitized feedback screenshots                                | `e2e/feedback-screenshot.spec.ts`                   | PASS                                                                                       |
| Responsive shell at configured desktop/mobile viewport matrix                 | `e2e/mobile-responsive.spec.ts`                     | PASS; 150 responsive scenarios in the full suite                                           |
| Backend schema migration and PostgreSQL integration behavior                  | `npm run test:integration`                          | PASS; migration head 045                                                                   |
| Worker composition, invoice renderer, image processing, and provider adapters | `backend/app/runtime_smoke.py`, `npm run build`     | PASS                                                                                       |
| Sanitized incident-bridge validation                                          | `infra/aws/incident-bridge/handler.test.mjs`        | PASS; 12 tests                                                                             |

These are characterization checks, not permission to change behavior. Any
modernization phase that changes a flow must add or update evidence before the
phase can receive `GO`.

## Phase plan and gates

1. **Phase 1 — deterministic engineering gates.** Own ESLint and Prettier
   centrally, add Ruff and an honest Pyright profile, and add fast
   `check:agent` plus fuller `check:phase`. Test that intentional violations
   fail. Do not use broad ignores, `any` defaults, skipped tests, or relaxed
   coverage.
2. **Phase 2 — query infrastructure pilot.** Add TanStack Query only with a
   provider, typed keys, explicit defaults, test utilities, and a low-risk
   `useBusinessContent` pilot. Preserve request, caching, invalidation, error,
   localization, and loading parity. **Completed: `GO`.**
3. **Phase 3 — incremental domain migration.** Migrate one bounded domain at
   a time using a shared client boundary. Do not perform a big-bang rewrite or
   migrate React Router. **Phases 3A, 3B, 3C, and 3D completed: `GO`.**
4. **Phase 4 — generated Zod decision.** Adopt generated runtime validation
   only if the OpenAPI-driven path is reliable and drift-tested; otherwise
   record `NO-GO` with evidence and keep current validation. **Current
   decision: `NO-GO`.**
5. **Phase 5 — Hey API decision.** Run a focused pilot only if it has a
   measurable advantage over the current client. Record `ADOPT`, `KEEP
CURRENT`, or `RE-EVALUATE LATER`; Phase 6 is conditional on `ADOPT`.
   **Current decision: `KEEP CURRENT APPROACH`.**
6. **Phase 6/7 — hardening and closeout.** Remove duplication only after a
   compatibility period, verify deterministic gates, update current docs and
   architecture evidence, and run the complete release gate.

Each phase must report its start/end SHA, status (`GO`, `NO-GO`, or
`ROLLED BACK`), exact changed files, commands and results, coverage, duration,
baseline comparison, and its adoption decision. A failed or unexplained gate
stops progression.

## Baseline limitations

- This is a source and local-gate audit. It does not include live
  `pg_stat_statements`, production traces, production pool waits, or a
  production-like load test.
- The global Ruff executable and the absence of a local Pyright executable are
  audit observations, not toolchain policy. Phase 1 must make tool versions
  reproducible through repository configuration and CI.
- The Compose topology check intentionally requires explicit values for
  required settings; tests used safe placeholders and did not read production
  secrets.
- A prior post-migration E2E run exposed one retry-only Admin journey timeout
  during the first status-transition attempt. The cause was overlapping detail
  responses: a late older response could overwrite the post-approval state.
  `AdminOrderDetailModal` now sequences detail requests, and the final aggregate
  run completed all 158 E2E scenarios without a flake.
- No modernization-phase deployment, VPS mutation, production restart, database
  mutation, or provider call was performed. The final local release gate passed;
  production release remains a separate explicitly authorized action.

## Documentation ownership

This report is indexed from [the documentation handbook](./README.md). Update
it after every modernization phase, and update [Project features](./PROJECT_FEATURES.md),
[Deployment](./DEPLOYMENT.md), [Reliability](./RELIABILITY.md), and the root
agent guidance whenever a phase changes behavior, commands, gates, or release
boundaries.
