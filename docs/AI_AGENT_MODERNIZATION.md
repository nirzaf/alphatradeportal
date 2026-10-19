# AI-agent modernization

Use this document for the phase-gated modernization audit, tooling decisions, and
release evidence for the quality ratchet and agent gates. It does not define
current blocking gates or coverage policy ([Test automation status](./TEST_AUTOMATION_STATUS.md)).

> **Status:** Local implementation and final qualification complete 2026-08-30; exact-SHA
> release promotion follows the repository's normal Release Gate and Production CD path. Prior
> modernization phases are retained below as historical evidence.
> **Audit date:** 2026-08-30
> **Baseline source SHA:** `912d8b40fca8f5b40f39575289497e9b55fd3f96` (`origin/main` at continuation start; historical reference)
> **Current source:** `main` release candidate; the exact SHA is recorded by the commit and Release Gate
> **Working branch:** `main`
> **Scope:** zero-debt TypeScript/Pyright ratchet enforcement, admin image-enhancement
> notification deep links, and release qualification; production release evidence remains in the
> exact-SHA CI/CD records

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

Everything after this point is the prior modernization program, reduced to its
system boundaries and a phase decision ledger. The ledger keeps each phase's
dated baseline SHA, status, and adoption decision; the superseded per-phase
verification tables were removed from this file and are preserved in git
history. Their older starting SHA and counts must not be used as current
release evidence.

## System and release boundaries

The repository is a TypeScript/React and FastAPI monorepo with one PostgreSQL
database and a separate Better Auth service. The three SPAs are
`buyers-frontend`, `admin-frontend`, and `super-admin-frontend`; shared API,
authentication, localization, and UI contracts live in `packages/shared`.
FastAPI owns business routes and domain modules. Better Auth owns sessions,
OTP, JWT issuance, JWKS, and centralized mail/SMS delivery. Three production
worker services own the durable outbox, campaign fan-out, catalog, media,
cleanup, reservation, and invoice loops.

The current release path is preserved:

```text
pull request
  -> self-hosted CI checks (Repository checks, then the Navigation regression gate)
merge / push to main
  -> self-hosted Release Gate on the exact head SHA
  -> self-hosted Production CD for that same successful SHA
  -> VPS deployment wrapper and acceptance checks
```

No phase may bypass the existing Release Gate, exact-SHA production CD, or
the separate `l4l` Compose project boundary. The authoritative operational
procedures remain [Deployment](./DEPLOYMENT.md), [GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md),
and [Reliability](./RELIABILITY.md).

## Historical phase decision ledger

Every phase below was audited from the same baseline source SHA
`2242323782f351f3c39a76b8dac666e98a602fdf`, with the modernization changes
intentionally uncommitted in the working tree. No phase created a release commit
or remote SHA, and none mutated production, the VPS, the database, or a
provider. The per-phase field tables, verification command results, baseline
command outputs, existing-capability audit, critical-flow characterization
matrix, phase plan, and baseline limitations are preserved in git history:
`git log -p --follow docs/AI_AGENT_MODERNIZATION.md`.

| Phase   | Scope                                                   | Status                  | Decision and rationale                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------- | ------------------------------------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0       | Audit, baseline, and characterization                   | `GO`                    | Baseline re-run from the clean SHA: quality, build, coverage, PostgreSQL integration, and blocking E2E were green. Known qualification: a historical run exposed a retry-only Admin status-transition race; `AdminOrderDetailModal` now sequences detail requests and ignores stale responses, and the final aggregate run completed all 158 E2E scenarios without a flake.                                             |
| 1       | Deterministic engineering gates                         | `GO`                    | `ADOPT` repository-owned ESLint, Prettier, Ruff, Pyright, and the fast/full agent gates. TanStack Query adopted incrementally; generated Zod and Hey API deferred to their own decisions. Warning debt recorded at the time: 55 ESLint and 145 gradual-profile Pyright warnings with zero errors, tracked by `scripts/quality-baseline.json` as recorded debt rather than ignored files.                                |
| 2       | TanStack Query infrastructure and low-risk pilot        | `GO`                    | `ADOPT` TanStack Query for shared read state. The existing authenticated API client remains the only transport and owns token refresh, credentials, the one-time 401 retry, aborts, request IDs, and error normalization.                                                                                                                                                                                               |
| 3A      | Shared portal-data domain migration                     | `GO`                    | `ADOPT` for the bounded portal-data domain; Buyer catalog, Admin, and Super Admin domains deferred until separate parity work justified each subphase.                                                                                                                                                                                                                                                                  |
| 3B      | Buyer server-state domain migration                     | `GO`                    | `ADOPT` for the bounded Buyer catalog, product-detail, notification, and order-detail reads.                                                                                                                                                                                                                                                                                                                            |
| 3C / 3D | Admin and Super Admin server-state domain migrations    | `GO`                    | `ADOPT` for bounded Admin and Super Admin reads; the authenticated API module is retained as the only transport boundary.                                                                                                                                                                                                                                                                                               |
| 4       | OpenAPI-to-Zod runtime schemas                          | `NO-GO`                 | Reproducible OpenAPI-to-TypeScript generation exists, but no reliable OpenAPI-to-Zod generator and drift gate is wired, and large handwritten runtime schemas would duplicate the Pydantic contracts. Intentional and reversible: revisit only after a deterministic generator can consume the checked-in OpenAPI output, emit reproducible schemas, and prove drift/error behavior without duplicating backend models. |
| 5       | Hey API generated client                                | `KEEP CURRENT APPROACH` | The shared client already centralizes authentication, credentials, retry, request IDs, diagnostics, aborts, file requests, and error normalization; no measured pilot benefit justified a second permanent client. This preserves one transport boundary for agents to discover and maintain.                                                                                                                           |
| 6       | Generated-client migration                              | Not applicable          | Conditional on Phase 5 adopting Hey API; no generated-client migration is authorized.                                                                                                                                                                                                                                                                                                                                   |
| 6/7     | Hardening, documentation, and final local qualification | `GO` for Phases 0-3D    | Phase 4 remains `NO-GO`, Phase 5 remains `KEEP CURRENT APPROACH`, and no unscoped framework migration is authorized. The warning baseline reached zero, and the full local release gate passed at that time.                                                                                                                                                                                                            |

Phase 4's `NO-GO` and Phase 5's `KEEP CURRENT APPROACH` are the decisions that
still constrain current work: the repository keeps one authenticated transport
boundary and generates TypeScript from the checked-in OpenAPI document instead
of maintaining handwritten runtime schemas.

## Documentation ownership

This report is indexed from [the documentation handbook](./README.md). Update
it after every modernization phase, and update [Project features](./PROJECT_FEATURES.md),
[Deployment](./DEPLOYMENT.md), [Reliability](./RELIABILITY.md), and the root
agent guidance whenever a phase changes behavior, commands, gates, or release
boundaries.
