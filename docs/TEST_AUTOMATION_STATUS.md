# Test Automation Status

The dated checkpoints below are historical local evidence. The canonical dated
record is the [October 2026 verification log](./testing/VERIFICATION_LOG_2026-10.md);
where checkpoints are repeated here, their scope and dates remain unchanged. They
do not establish the status of the current candidate or production release.

## Backend coverage aggregation

When the coverage command provisions disposable PostgreSQL through Docker,
each integration shard exports measured execution arcs alongside its XML
and JUnit reports. The host maps container source paths to the checkout and
combines those arcs with unit-test data before applying the same 55% line
and 45% branch floors. The 80% changed-line check still uses the backend,
integration, frontend and auth reports. A missing integration data file
fails the coverage command.

## CI performance candidate local measurements — 2026-12-07

These are pre-push local measurements based on `main` at
`1a7bcb72d3df625d40fafd505b59b021e7fe7274`. This section records local
qualification only; hosted exact-SHA Release Gate and Production CD results are
recorded in GitHub Actions for the released commit. The previous hosted Release Gate `47840722202` took
about 14m35s overall: coverage about 14m33s, blocking E2E about 10m08s, and
quality/build about 3m25s. Its integration report contained 1,616 cases with
592.70s cumulative case duration. Queue delay was negligible. Production CD run
`47843660901` took about 11m12s. These runs are the historical baseline, not
verification of this worktree.

On the same OrbStack host and local checkout, the full 1,616-case PostgreSQL
integration coverage runner took 330.18s with one shard and 143.70s with four
shards, including runner setup. Both runs passed all 1,616 cases. This is a
56.5% reduction for the local integration stage; it does not establish the same
wall-time improvement on GitHub-hosted runners or on the whole release path.
The host's Docker image cache was available, so a cold-cache comparison was not
measured.

The responsive browser slice now has its own mandatory workflow job. Playwright
selection was checked as an exact partition: 120 desktop/stateful plus 108
responsive test-project entries equals the prior 228 entries, with no missing,
duplicate or unexpected cases. The isolated responsive run passed 108/108 in
1m12s. The complete local `bun run test:ci` passed with EXIT 0 in 790.55s using
the repository hash-locked Python requirements. Its backend unit cohort passed
2,951 cases, all four PostgreSQL shards passed (132/377/544/563 cases), all 18
PWA scenarios passed, and Playwright passed 227 cases with one existing skip
and zero retries. The final `bun run check:phase` also passed after the workflow
contract updates. These local results do not replace hosted Release Gate or CD
qualification.

Release Gate dependency caches contain only package downloads and remain scoped
to trusted `main` runs; cache hits, cold/warm hosted timings and billing impact
are unmeasured until an authorized hosted candidate run. The bounded media
reference HEAD checks have focused concurrency tests, but no production-sized
object-store latency benchmark. The >50% target is demonstrated only for the
local integration stage, not for total commit-to-production duration. No push,
deployment or production mutation occurred.

Local catalog/inventory checkpoint (2026-10-30, T015): 351 selected migrated
PostgreSQL cases and all 1,840 backend non-integration tests passed. The cohort
includes 57 catalog-boundary cases for canonical/compatibility stock fencing,
mandatory atomic new-product opening, missing-hook/audit rollback, real mixed-import
lock contention, empty-state unit versioning and historical snapshot preservation.
At this T015 checkpoint the active-rule case was only a prospective-schema guard
probe. T035 below replaces it with the real migrated rule table; later milestones
have their own separately scoped acceptance. Pinned Pyright,
Ruff/format, backend compile/runtime smoke, no-cycle/composition, agent, docs and
API-contract checks passed. These are local wave results, not production or full
release evidence; no inventory activation occurred.

Local sequential inventory checkpoint (2026-10-30, T014): the isolated migrated
PostgreSQL cohort passed 294 cases, including 39 documented receipt/transfer/picking
cases in `backend/tests/integration/test_internal_inventory_movements.py`. Coverage
includes real signed sessions, fresh grants/OTP/elevation/support boundaries,
UUID/lost-response retry, terminal-order replay, balance/order-effect versions,
quarantine/free-stock conservation, exact owned picking, audit rollback and real
archive/receipt lock contention. The final backend non-integration run passed 1,837
tests; pinned Pyright had zero diagnostics, and Ruff/format, shared typecheck,
agent, documentation and API-contract checks passed. These are local focused-wave
results, not full release/production evidence. Catalog writer conversion, later
inventory features, whole-wave gates and controlled activation remain pending.

Recovery tooling iteration on 2026-10-29 added negative forward-only plan/evidence
and writer-observation regressions. Real Docker network/container observations
passed in disposable local environments. An earlier synthetic archive-engine
probe also passed, but archive-verifier code was deferred when the operator
selected no database restoration. None of these probes qualifies an actual
production archive restore or a live cutover.
Exact results are retained under `test-artifacts/recovery-release/` during the
implementation. The pinned Python 3.12/FastAPI 0.162 environment passed the current
phase gate, including Ruff and Pyright with zero findings. Full local CI and the
forward-migration/fallback rehearsal remain separate release gates; the production
cutover has not occurred.

The hosted Release Gate for `94e9f46a` exposed test compatibility differences:
FastAPI 0.162 included-router contexts, a flattened Docker Alembic path, absent
Git history in the integration image, and a missing measurement directory.
Focused corrections preserve coverage floors, policy checks and all test cases;
they are not a passing rerun of that hosted Release Gate.

The subsequent production-image preparation exposed an Admin test import of
`e2e/helpers.ts` missing from the Nginx build context. Adding that single COPY
passed the actual complete Nginx Docker build and both OTP-helper regressions.
The buildable schema-060-compatible fallback is `7748c2a2`; it retains the same
application behavior as `94e9f46a`. Current local full CI passed 210 browser
journeys and 15 built PWA cases without retries before this build-context fix;
exact final hosted CI and image rehearsal remain mandatory.

A later full run exposed a browser-fixture race: the settings dialog closed
before its post-save refetch settled, so the next edit could be overwritten and
leave maintenance enabled. The control-plane journey now asserts both persisted
PATCH/GET values and settled controls before continuing. The affected five-journey
cohort passed with one worker and zero retries. The final full suite remains a
separate gate.

The exact-image `77346efe` / `7748c2a2` disposable rehearsal passed all five
forward-only checks: populated 058-to-060 preservation, registry-v2 access denial,
revoked-session/invoice rejection, maintenance responses and zero-client writer
observation. This is isolated execution evidence, not a production cutover or
backup restoration. Final candidate bindings must be refreshed after test-only
follow-ups.

> **Status:** Current implementation record
> **Last code audit:** 2026-09-09

This document records the executable test gates and the remaining operational
boundary. It does not define runtime invariants
([Reliability](./RELIABILITY.md)) or workflow triggers and gate ownership
([GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md)). The two supplied
pre-change planning documents remain historical discovery artifacts; they are not
release evidence.

Requirement wording and acceptance status for a capability are owned by
[Implementation checklist](./IMPLEMENTATION-CHECKLIST.md); the Group 1 task and
acceptance register by [Access control](./ACCESS_CONTROL.md), the Group 2 register
by [Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md), and current product
behavior by [Project features](./PROJECT_FEATURES.md) §22.4. Those documents link
to the gate results recorded here instead of restating them.

## PostgreSQL version qualification

The normal disposable test stack uses the same PostgreSQL 18 patch image as the
application Compose stack. To qualify PostgreSQL 19 without touching production
or an externally configured test database, use a unique Compose project and
unset externally supplied database URLs:

```bash
env -u TEST_DATABASE_URL -u DATABASE_URL \
  TEST_POSTGRES_MAJOR=19 \
  COMPOSE_PROJECT_NAME="alphatrade-pg19-$(date +%s)" \
  TEST_DB_PORT=55439 \
  bun run test:integration
```

The integration runner adds `docker-compose.test-pg19.yml` only for this opt-in
run. Its PostgreSQL 19 image is digest-pinned; Compose teardown is scoped to the
unique project created for the run. The default remains PostgreSQL 18.7.

## Group 2 current local verification

Pre-recovery-patch `pnpm run check:phase` and full `pnpm run test:ci` v2 passed
all stages: 1,581 backend units, 371 PG, 55 auth PG, Buyer 178/Admin 231/Super
Admin 102/shared 295, auth coverage 143, 210 zero-retry browser cases and 15 built
PWA scenarios. Backend coverage: 87.65% lines/71.33% branches; changed lines 82%.
Counts are from `/tmp/atc-group2-ci-final-v2.log`. CI v1's 3 unit failures caused
by leaked `ENABLE_INVENTORY=true` are resolved by unsetting it and the full green
v2 run, without an application change. Static Compose separately passed with
existing CI placeholder environment.

**Final composite snapshot:** the six-file frontend recovery patch changes no
backend/API contract. Final 28 focused tests, typecheck/E2E compilation, lint and 15
i18n tests passed. Final Admin coverage 234 tests passed (84.96% lines/75.39%
branches), post-recovery phase/full build passed, and refreshed changed-line
coverage is 84% (3,583 changed lines/539 missing; 80% floor unchanged), with six
Cobertura source inventories verified. Logs are
`/tmp/atc-group2-admin-coverage-final.log`, `/tmp/atc-group2-final-ui-gates.log`
and `/tmp/atc-group2-changed-coverage-final.log`.

Final fresh-image root phase/build/blocking chain passed exit 0: 210 blocking
browser tests in 5.8m, zero retries, plus 15 built PWA in 33s. Target recovery test 81
passed 8.7s using actual authenticated commit→response abort→close/reopen→explicit
identical sealed body/UUID retry with replayed=true and same ID. AC-G2-065/G2-037
are Verified within that local scope. These post-patch checks supplement earlier
full CI v2; no same-source final full-CI claim is made.

Concurrent peer rule/template/architecture renames and docs-tooling changes were
preserved, not authored/staged/renamed by this documentation owner. Parent
current-tree agent/docs checks passed after the peer changes; earlier application
gates bind their stated snapshots. Physical devices, non-Chromium and production
acceptance remain unverified.

The [Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md) owner records the 51
tasks and 75 row-specific evidence boundaries. Real signed-policy/PG, populated
migration, audit/lock-race, exact reporting and bounded export cohorts passed;
these focused cohorts overlap and must not be summed. The new Chromium manager
journey passed without retry; parent IAB observed desktop 1440px, Tamil/Sinhala 390px
without horizontal overflow, invalid-date/Back/dirty-draft/focus recovery and 0
console errors. Source/browser hashes matched; parent logged out and removed its
owned browser stack. This is not physical-device/assistive-tech certification.

The actual serializer fixture passed LibreOfficeDev 26.8.0.0.alpha0 default
headless Calc import to XLSX/XML: 10 data rows, 0 formula cells, untrusted names
stored as text, multilingual/quote/multiline retained. Excel/Google Sheets and CSV
re-save protection were not exercised. Round-trip/universal spreadsheet safety
is not guaranteed. That local review preceded Group 2 commit/push `94e9f46a`; it did not perform
a production deployment. The hosted failure and current corrective verification
are recorded above.

Group 1 results below are historical candidate evidence, not Group 2 final CI.

## Group 1 final local verification — 2026-10-29

**Verified locally.** `E2E_RETRIES=0 pnpm run test:ci` and
`pnpm run check:phase` both completed with EXIT 0 on the uncommitted `main`
candidate. Application snapshot `f28870ef9388`; final source `b22df2c67492`
adds only a rollback-guard test after root unit selection. Its independent
67-test access-policy/migration cohort passed. No application source changed
between these snapshots and no deployment was performed.

| Completed gate/suite                       | Actual result                                                        |
| ------------------------------------------ | -------------------------------------------------------------------- |
| Root full CI                               | PASS, EXIT 0; builds, contracts, coverage, integration and browsers  |
| Final phase                                | PASS, EXIT 0; quality, typechecks, docs, contracts and i18n          |
| Backend non-integration                    | 1,469 passed, 261 deselected; one ReportLab deprecation warning      |
| Buyer / Admin / Super Admin / shared       | 178 / 206 / 102 / 293 passed                                         |
| Auth coverage suite                        | 143 passed, 0 failed, 0 skipped                                      |
| Migrated backend PG / auth PG              | 249 / 55 passed; auth 0 failed / 0 skipped                           |
| Built PWA                                  | 15 passed                                                            |
| Full Chromium Playwright                   | 209 passed, zero retries                                             |
| Root changed-line coverage                 | 88%; 6,474 measured lines, 769 missing; required 80% unchanged       |
| Native Group 1/catalog/navigation          | 21 passed, zero retries (5 Group 1, 1 catalog, 15 navigation)        |
| Supplemental access-policy/migration tests | 67 passed, including actual-059 unsafe rollback guard                |
| Auth helper Compose / explicit isolated DB | Both passed; 92.16% overall auth lines and 95.44% auth changed lines |

The earlier fixture, timezone, TypeScript and catalog error-code failures were
corrected and superseded by the final green gates. The actual catalog JWT
revocation assertion is HTTP 401 `SESSION_REVOKED`. The earlier no-DB coverage
measurement of 32.21% exposed the required-runner gap, now corrected through
real PG provisioning without reducing coverage thresholds. Counts across cohorts
overlap and must not be summed into a distinct total.

The integration launcher includes the auth Group 1 suite with
`AUTH_G1_TEST_DATABASE_URL` in both explicit-test-DB and Compose paths. The tests
retain cryptographic JWT, live-session, profile, OTP and mutation verification.
The completed E1–E5 journeys exercise saved-role conflict, independent sessions,
reason/version lifecycle, invitation/setup/delegation/reactivation and target
revocation, and 390px Tamil/support API denial. Existing navigation and support
regressions also passed. Parent IAB and the frontend artifact verify draft,
focus/cancel, logout/refresh and English/Tamil local layouts. Transient live-HMR
context errors recovered; the subsequent frozen-source browser gates passed.

Detailed 60-task and acceptance pointers are owned by
[Access control](./ACCESS_CONTROL.md). Local evidence artifacts remain ignored:
`test-artifacts/group1/final-verification.json`, `candidate-source-manifest.json`
and frontend/security progress reports. Canonical evidence uses commands and
short candidate fingerprints, not machine-specific temporary links.

Production writer drain/cutover approval, verified production Recovery Point and
enforcement-compatible rollback release, physical devices and non-Chromium
engines remain **UNVERIFIED externally**. Passing local gates does not mean
production deployment or acceptance. Parent reruns documentation/static checks
after final prose reconciliation; no application-source rerun is implied by
Markdown-only edits.

## Blocking gates

Super Admin unit coverage includes direct operational-filter URLs, applied versus
draft report values, Back/Forward restoration, pagination resets, retained query
namespaces, native sidebar modified clicks, dirty-settings refresh cancellation
and discard, successful-save dirty-state reset, and privileged-action error recovery
inside the active dialog. Mobile navigation tests cover shared modal-stack Escape
handling, scroll locking, and trigger-focus restoration after backdrop dismissal.
These checks are in `operational-url.test.tsx`, `navigation-regressions.test.tsx`,
`navigation.test.tsx`, and `App.test.tsx` under `super-admin-frontend/src/test/` and run with
`pnpm --filter alpha-trade-super-admin run test`. They are DOM/unit evidence,
not live browser or production proof.

`auth-service/test/mailer.test.ts` also composes an Admin OTP email through the
installed Nodemailer stream transport, checking the recipient, OTP, priority and
inline logo MIME headers without contacting a provider. This covers the actual
message composer during dependency upgrades; it does not establish SMTP delivery
or provider availability. The isolated browser journeys use Mailpit for delivery
and OTP retrieval.

| Gate                        | Command/workflow                                                                | Purpose                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fast CI                     | `CI` pull-request workflow (`Repository checks` + `Navigation regression gate`) | Unit tests, typechecks, builds, docs, API contract, Compose validation, and the `@navigation` Playwright suite                                                             |
| Navigation regression       | `pnpm run test:e2e:navigation` in CI; `pnpm run test:navigation` locally        | Static AST gate, gate tooling tests, shared navigation unit tests, and the `@navigation` browser suite                                                                     |
| Migration release safety    | `pnpm run check:migrations` and `pnpm run test:migration-safety`                | Deterministic migration-head and reversibility safety checks                                                                                                               |
| Agent phase quality         | `pnpm run check:phase` in CI and Release Gate                                   | Prettier, central ESLint, Ruff, gradual Pyright, all workspace typechecks, docs, API contract, and i18n                                                                    |
| Self-hosted release         | GitHub `Release Gate` push-to-main workflow                                     | Documentation/build, coverage with disposable PostgreSQL integration (including Auth OTP race/rollback), integration-evidence validation, and blocking Playwright E2E jobs |
| Comprehensive local release | `pnpm run test:ci`                                                              | Documentation, build, coverage, disposable PostgreSQL integration (including Auth OTP race/rollback), and blocking Playwright E2E                                          |
| Changed-line coverage       | `pnpm run test:coverage`                                                        | Per-service floors plus 80% changed executable-line coverage                                                                                                               |
| Browser smoke/regression    | `pnpm run test:e2e:blocking`                                                    | Isolated Chromium journeys excluding quarantine-tagged tests                                                                                                               |

Production CD consumes only a successful GitHub `Release Gate` workflow for the
exact `main` push SHA. All blocking jobs must pass; the repository still requires branch protection to mark
the workflow checks as required; workflow files alone cannot enable that
setting.

## Proxy trust verification — 2026-10-24

The isolated `scripts/verify-proxy-boundary.py` check passed against real Nginx,
FastAPI and disposable PostgreSQL: per-visitor auth throttling, independent
visitor buckets, IPv6 preservation, invalid-header handling, sanitized forwarding,
untrusted-peer spoof rejection and persisted audit IPs. The runtime-foundation
suite passed all 57 tests. These checks do not generate production load or
change production audit records. The full release gate and post-deployment
observations remain separate SHA-bound evidence.

## Super Admin cockpit implementation verification — 2026-10-20

The following checks passed on the local `main` candidate on 2026-10-20. The
GitHub Release Gate and production deployment are separate SHA-bound checks and
are reported by their workflow runs after the push.

| Check                                 | Result                                                                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm run check:phase`                | Passed: migration/agent, formatting, lint/quality, type, documentation, API contract, and localization gates.                  |
| `pnpm run test:ci`                    | Passed: documentation/API checks, all portal builds, coverage, disposable PostgreSQL integration, and 201 Playwright journeys. |
| `pnpm run test:e2e:blocking`          | Passed: 201 Playwright journeys, including the Super Admin cockpit journey and responsive checks.                              |
| `pnpm run check:migrations`           | Passed: no migrations added or modified; repository head remains `055_configurable_selling_units`.                             |
| Prettier check and `git diff --check` | Passed for the changed files.                                                                                                  |

## Catalog Staff management implementation verification — 2026-10-21

The following checks passed on the local `main` release candidate on 2026-10-21.
The GitHub Release Gate and Production CD remain separate SHA-bound checks and
must pass after the main push.

| Check                                                                                                                  | Result                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter alpha-trade-admin exec vitest run src/test/StaffSection.test.tsx src/test/AdminDashboard.query.test.ts` | Passed: 11 focused tests for tab history, query preservation, search/status filters, confirmed actions, and partial invitation failures. |
| `pnpm run check:phase`                                                                                                 | Passed: agent/migration safety, formatting, lint/quality, Python and workspace types, docs, API contract, and localization gates.        |
| `pnpm run test:ci`                                                                                                     | Passed: all builds and coverage gates, 138 PostgreSQL integration tests, and 203 Playwright journeys including Catalog Staff management. |
| `pnpm run check:bundle-size`                                                                                           | Passed: all three portal entry bundles remain within the existing budgets.                                                               |

## Modernization tooling gates

`pnpm run check:agent` is the fast, deterministic preflight. It first asserts
that every script in its own `requiredScripts` list still exists in
`package.json`, then
syntax-checks the agent tooling scripts, runs `pnpm run test:agent-tooling`
(which rejects intentional ESLint/Ruff violations in temporary fixtures),
`pnpm run test:quality-ratchet`, `pnpm run test:affected:unit`,
`pnpm run test:docs-tooling`,
`pnpm run check:navigation`, `pnpm run test:navigation:tooling`, and
`pnpm run test:migration-safety`, checks the diff for whitespace errors,
compiles the backend/script Python surface, and typechecks the E2E project. It
does not replace the application test suites.

`pnpm run check:phase` is the fuller phase gate. It runs
`pnpm run check:agent` and `pnpm run check:migrations` first, then the
repository-owned Prettier policy, central ESLint through `scripts/lint-ts.mjs`,
pinned Ruff lint/format checks, the gradual
Pyright profile, the checked-in warning ratchet, standalone shared-package and
portal/auth typechecks, and the existing documentation, OpenAPI, and
localization gates. The ratchet records warning counts by tool, file, and rule:
errors are always blocking, new warning category/file pairs and per-pair
increases are blocking, and the checked-in snapshot is a ceiling so reductions
are accepted. Neither gate skips tests, relaxes
coverage, or permits issue/user-controlled code. `pnpm run lint:ts` prints the
normal ESLint diagnostics and enforces the ESLint section of the same
`scripts/quality-baseline.json` snapshot; `--max-warnings` is not a second
policy.

## Navigation gate family

`navigation-regressions.spec.ts` exercises category removal with a retained
search, Admin section lookup and keyboard access to mobile Marketing Hub tools.
Quick Publish proceeds to explicit review without an action note. The optional
note contract is covered in `test_marketing_action_reason.py`, with PostgreSQL
replay and audit checks in the promotion and WhatsApp integration suites.

Acceptance coverage for the approved remaining UI fixes must verify Buyer
history beyond the first 10 rows, literal case-insensitive order-number search
(including `%`, `_`, and whitespace), matching filtered counts, search page
reset, reload and Back/Forward restoration, and native destination-link tab
actions. Saved lookup failures must recover through the displayed retry.

Dashboard checks must cover Sri Lankan month boundaries and year rollover,
zero-total months, the four qualifying statuses, exclusion of other statuses,
and totals exceeding the recent-order preview cap. The latest-order card must
show actual status without an unsupported ETA. Admin checks must exercise
upload selection with keyboard only. Super Admin feedback-review checks must
cover blocked dismissal and disabled fields during save, preserved drafts after
errors or background refresh, dialog-local save feedback, and screenshot
preview width/height metadata with safe handling of absent or invalid values.
Capture checks must verify viewport-bounded dimensions on scrolled roots.
These are acceptance requirements, not a record of passing tests or WCAG 2.2 AA
conformance; report results from the actual test run.

Portal navigation state is URL-authoritative, and the contract is enforced at
four tiers rather than by review alone:

`e2e/support-access.spec.ts` additionally verifies simultaneous Buyer/Admin
Open as tabs, selected identities, reload isolation, target permissions,
blocked account-security operations, business audit attribution, blocked tab
storage, parent logout/revocation, support logout/end, and suspended Buyer
restrictions. It runs with the ordinary
blocking regression suite. Auth/shared/picker/backend unit tests cover failure
paths; optional real SQL tests use `SUPPORT_TEST_DATABASE_URL` with temporary
tables only. Native targeted runs do not replace the production release gate.

| Tier    | Command                                      | What runs                                                                                                                          |
| ------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Static  | `pnpm run check:navigation-architecture`     | TypeScript-compiler AST scan of `buyers-frontend/src`, `admin-frontend/src`, `super-admin-frontend/src`, and `packages/shared/src` |
| Static  | `pnpm run check:navigation-requirements`     | Maps the 40-entry `NAV-*` requirement registry to its enforcing test or gate                                                       |
| Tooling | `pnpm run test:navigation:tooling`           | `node --test` over the two gate scripts and `scripts/navigation-automation.test.mjs`                                               |
| Unit    | `pnpm run test:navigation:unit`              | Shared `NotificationMenu`/`useCatalogData` plus per-portal `App`, catalog, query-state, and `navigation-regressions` tests         |
| Browser | `pnpm run test:e2e:navigation`               | `E2E_SUITE=navigation` Chromium run of `e2e/navigation-regressions.spec.ts`, no mobile projects                                    |
| Browser | `pnpm run test:e2e:navigation:cross-browser` | Same suite across Chromium, Firefox, and WebKit with `E2E_RETRIES=2`                                                               |

`pnpm run test:navigation` is the aggregate of the static, tooling, unit, and
browser tiers.

`pnpm run test:e2e:native` runs Playwright directly through
`scripts/run-e2e-tests-native.sh` without Compose. It assumes PostgreSQL,
Mailpit, RustFS, auth-service, and the backend are already listening on their
local test ports, and is intended for fast local iteration only; it is not a
release gate.

## Playwright suites

- `@smoke` covers the shortest high-value authentication, authorization, and
  order journeys.
- `@regression` covers broader cross-portal, media, responsive, and stateful
  journeys.
- `@agent-critical` marks the fixed Buyer order and Admin OTP/rejection/order
  transition journeys used by the local stability command.
- `@navigation` marks `e2e/navigation-regressions.spec.ts`, the URL-authoritative
  navigation regressions. `E2E_SUITE=navigation` selects only that spec,
  disables mobile projects, and enables `failOnFlakyTests`, so a pass on retry is
  still a failure. It runs in fast CI and in the scheduled cross-browser
  stability workflow.
- `@quarantine` is reserved for tests with a documented owner, failure reason,
  and expiry date. Quarantine runs are warn-only; failure artifacts are retained
  only when the job fails.
- Quarantine runs are scheduled/manual through `.github/workflows/quarantine.yml`
  and are not part of the deployment-triggering Release Gate.
- Blocking Playwright runs use native `failOnFlakyTests`. A test that passes
  only after a retry is a blocking failure; the CI default retry remains only
  for collecting diagnostic evidence. `E2E_RETRIES` is bounded to 0–2, and
  `pnpm run test:e2e:critical:stability` runs the fixed critical journeys with
  zero retries for at least ten fresh disposable-stack iterations. The
  independent PWA suite runs in the full and blocking E2E suites outside
  critical stability mode.
- No test is currently quarantined.

## Artifact retention

Release Gate and scheduled quarantine workflows retain Playwright, integration,
and coverage artifacts only when the relevant job fails. These failure
artifacts have a three-day retention period; successful runs do not create
duplicate stored artifacts. Failure-only capture preserves screenshots,
videos, traces, and service logs needed for diagnosis without allowing normal
CI traffic to accumulate runner storage.

## Changed-path checks

`pnpm run test:affected -- --base <git-ref> [--dry-run]` provides a conservative
changed-path selection for local iteration. It maps backend, shared, portal,
auth, E2E, infrastructure, documentation, and schema paths to their owning
checks, treats unknown paths as requiring the full phase and release gates, and
never replaces `pnpm run test:ci` or Release Gate.

## Quality-debt baseline

The current ratchet baseline is stored in
[`scripts/quality-baseline.json`](../scripts/quality-baseline.json). It is a
ceiling rather than a required exact count: a phase may reduce warnings without
an otherwise-empty baseline edit, but it is not a license to add warnings or
errors. Any deliberate baseline change requires the same review evidence as
source changes.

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

When `TEST_DATABASE_URL` is supplied, `scripts/run-coverage.sh` migrates that
isolated database and appends PostgreSQL integration results to backend unit
coverage. The Release Gate sets `TEST_INTEGRATION_COVERAGE=true`; its helper runs
the backend integration test image on the Compose service network, copies
measured Cobertura and JUnit reports back with `docker cp`, and includes
coverage in the 80% diff check. Auth coverage runs its PostgreSQL integration
cases in the same coverage job. The required standalone integration status
check validates same-run exact-SHA checksums, passing JUnit results, and
measured coverage; it does not repeat the database suites. This avoids
host-published ports with the separate CI Docker daemon. Local
`pnpm run test:ci` retains its full verification sequence.

### Auth PostgreSQL coverage execution contract

Root `pnpm run test:coverage` invokes `scripts/run-auth-coverage.sh` from
`scripts/run-coverage.sh` for auth coverage. Without `TEST_DATABASE_URL`, the
launcher provisions a unique disposable Compose project using the existing
`docker-compose.test.yml` database and migration services. Auth services use
Compose service DNS, without a host-published database port. It applies backend
and auth migrations before running the coverage suite with
`AUTH_OTP_TEST_DATABASE_URL`, `AUTH_G1_TEST_DATABASE_URL` and
`SUPPORT_TEST_DATABASE_URL`. An explicitly supplied `TEST_DATABASE_URL` uses
the caller's isolated test DB after equivalent migrations; it does not select a
production target automatically.

The Compose branch keeps the stopped coverage container until `docker cp`
retrieves `cobertura-coverage.xml`, supporting a separate CI Docker daemon without
relying on a host bind mount. It clears the stale host report before the run,
validates measured XML/source files, and rebases only the report source root to
`auth-service/coverage/cobertura-coverage.xml` for host source/diff checks. It does
not rewrite measured filenames/hits. Test failure remains failure even if a
report is copied successfully. Traps remove this run's container, Compose volumes
and temporary directory and preserve failure diagnostics in
`test-artifacts/coverage/auth`.

This is isolated test-resource provisioning; the Compose topology and production
resources are unchanged. Auth's 65% line / 55% branch floors and root 80%
changed-line requirement remain intact. Both the Compose and explicit isolated-DB paths passed 143 auth tests with no
failures/skips and matching 92.16% overall reports. Auth changed-line coverage
was 95.44%. The final aggregate root run also passed, with 88% changed-line
coverage; no coverage threshold was weakened.

Local `pnpm run test:auth` keeps optional-PG behavior. Without the dedicated test
DB variables, its PostgreSQL cases may skip; this local pass is not equivalent
to the root coverage/release execution. Existing disposable-resource boundaries
remain in force.

## Operational boundary

`pnpm run test:operational` remains a manual, warn-only backup/restore drill
against an explicitly isolated target. It is not part of production CD and
must never be pointed at the live database or media store without separate
authorization.

### Direct RustFS URLs in disposable tests

The test bucket is `products`. `TEST_RUSTFS_PUBLIC_URL` includes its path:
`http://test-rustfs:9000/products` inside Compose, and
`http://127.0.0.1:59000/products` for the native test workflow.
`TEST_RUSTFS_URL` remains the endpoint origin. Product image regression checks
assert successful browser decoding as well as the stored source URL.

## Notification panel hardening verification — 2026-10-21

The following checks passed locally on the `main` release candidate. GitHub
Release Gate and Production CD are SHA-bound checks that run after the candidate
is pushed; they are not represented by these local results.

| Check                                 | Result                                                                                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm run check:phase`                | Passed: agent/migration safety, formatting, lint/quality, Python and workspace types, documentation, API contract, and localization.                    |
| `pnpm run test:ci`                    | Passed: builds, bundle budgets, backend/frontend/auth coverage, changed-source coverage, 138 PostgreSQL integration tests, and 204 Playwright journeys. |
| `pnpm run test:e2e:blocking`          | Passed: 204 Playwright journeys with no retries, including notification destinations and responsive projects.                                           |
| Focused notification browser journeys | Passed: 4 Buyer/Admin/Super Admin destination and dirty-settings scenarios.                                                                             |
| Changed-line coverage                 | Passed: 93%, above the required 80%; every changed executable source appeared in coverage reports.                                                      |
| `git diff --check`                    | Passed after the final documentation update.                                                                                                            |

No database migration was added or modified. The deployed Release Gate and
Production CD outcomes must be recorded against the exact pushed commit SHA.

## Project-wide audit remediation verification — 2026-10-23

Checks below ran locally on `main` at base commit `74c87e0a` with an uncommitted
working tree. They are implementation evidence for this local candidate, not a
Release Gate result or production deployment qualification.

| Check                                                               | Result                                                                                                                                                                                          |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm run test`                                                     | Passed: repository unit suites, including 991 backend tests, Buyer (175), Admin (193), Super Admin (94), and auth-service tests (113 passed, 2 skipped).                                        |
| `pnpm run test:integration`                                         | Passed: 138 PostgreSQL integration tests and the isolated Auth OTP concurrency/rollback case; all 37 Auth buyer-auth tests passed.                                                              |
| `pnpm run check:phase`                                              | Passed: agent/migration safety, formatting, lint and warning ratchets, Pyright and workspace typechecks, docs, API contract, and localization.                                                  |
| `pnpm run test:ci`                                                  | Passed: documentation/API checks, all portal builds, coverage and changed-source coverage, 138 PostgreSQL integration tests, Auth OTP concurrency/rollback checks, and 204 Playwright journeys. |
| `pnpm run test:e2e:blocking`                                        | Passed: all 204 blocking Chromium journeys, including mobile viewport, navigation, support access, and Buyer OTP onboarding.                                                                    |
| Focused shared session-boundary checks                              | Passed: 10 tests covering transient identity-read recovery, authorization denial, verified-phone onboarding with optional email, and identity changes.                                          |
| Migration safety                                                    | Passed: no migrations added or modified; repository head remains `056_image_attempt_diagnostics`.                                                                                               |
| `git diff --check`                                                  | Pending final documentation update; run before commit.                                                                                                                                          |
| Release Gate, Production CD, and manual assistive-technology review | Not run; GitHub SHA-bound release checks require the deployment-triggering push, and no separate manual assistive-technology session was performed.                                             |

The working tree has no immutable candidate SHA because it has not been
committed. Keep runtime/browser acceptance and SHA-bound release evidence
separate from these local checks.

## Super Admin notification ownership verification — 2026-10-23

These checks ran on the local `main` working tree based on `40b096ba`, before
commit or release. Five producer selections now address active Admins only for
routine order, cancellation, ordinary claim, Buyer application, and account-status
staff broadcasts. Existing Buyer messages and requester-addressed results remain.

`backend/tests/integration/test_notification_recipient_ownership.py` adds 12
PostgreSQL cases covering all five producers with mixed roles/statuses and no
active Admin, historical Super Admin inbox pagination/read state and queued-mail
preservation, requester-targeted image completion, and role changes between
events. Existing transactional submission, rollback, and worker-delivery tests
now expect the Buyer and active Admin rather than a routine Super Admin copy.

| Check                                                                            | Result                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend unit suite (`python3 -m pytest -m "not integration" backend/tests -q`)   | Passed: 999 tests, including four catalog storage-key regressions.                                                                                                                                                                                       |
| Focused notification, claim, onboarding, Buyer lifecycle, and image-result tests | Passed: 61 tests.                                                                                                                                                                                                                                        |
| `pnpm run test:integration`                                                      | Passed: 150 PostgreSQL tests, including the 12 ownership cases, plus all 37 Auth integration tests.                                                                                                                                                      |
| `pnpm run check:phase`                                                           | Passed: formatting, lint/quality, Python and workspace types, navigation/agent tooling, docs, API contract, localization, and migration checks.                                                                                                          |
| `pnpm run test:ci`                                                               | Passed: docs, build, coverage (89% of 623 changed lines), 150 PostgreSQL and 37 Auth integration tests, and 204 Playwright cases. A transient Docker Hub metadata timeout was resolved before the successful full rerun.                                 |
| `pnpm run test:e2e:blocking`                                                     | Passed: all 204 cases with no flaky-success allowance (4.8 minutes), after the successful full CI run.                                                                                                                                                   |
| Production qualification                                                         | Media-reference verification passed after the guarded metadata repair: 4,088 references and 2,058 objects. Full SharePoint reconciliation and verification passed. SHA-bound Release Gate, Production CD, and the release Recovery Point remain pending. |

No migration, generated contract, frontend, authorization, or worker policy was
changed by this refinement. Old notifications and already queued email are not
removed or reassigned; an application rollback changes future recipient selection
only and does not replay omitted messages.

Catalog sync now preserves the actual storage key for images hosted under the
configured public storage base. Four regression cases cover gallery and standalone
primary images, optimized WebP keys, and bucket-path public bases. All four
failed before the correction; all 32 media-route and media-reference URL checks
passed afterward. A release preflight found one existing gallery record with a
synthetic key despite its public image being present in RustFS and SharePoint.
The release repair changed one object-key field and its update timestamp,
preserved image content and the public URL, retained a root-only rollback snapshot,
and appended an audit event. The successful final full gate includes this
correction. No production orders or outbound messages were created for testing.

Release Gate `39947878720` passed browser, coverage, and quality/build jobs, but
the Auth PostgreSQL OTP test could not reach `127.0.0.1:55432` from the separate
CI runner network namespace. Production CD was skipped. The disposable
integration wrapper now executes all 37 Auth cases in the existing Auth
migration image on the Compose network, using `test-db:5432`. The direct
`TEST_DATABASE_URL` override retains its caller-provided connection. The OTP
serialization and audit-rollback assertions remain enabled; no test is skipped
or weakened by this network correction. The corrected wrapper passed `pnpm run check:phase` and the full
`pnpm run test:ci`: 150 PostgreSQL cases, all 37 Auth cases with zero skips,
and all 204 Playwright cases. The next SHA-bound Release Gate is required
before deployment.

Release Gate `39951219525` passed PostgreSQL integration with the Compose-network
correction. Its browser job exposed a race in the category-sidebar test fixture:
it paused every catalog response after a mutable global request counter reached
one, including initialization/navigation requests before the intended click.
Installing the existing fixture before sign-in reproduced the same initial-count
timeout locally. The fixture now delays only the selected `MELAMINEWARES`
request and serves ordinary startup/refetch requests. It is installed before
sign-in so the initialization/navigation case stays covered. Sidebar node
identity, row geometry, scrolling, focus, busy state, URL history, and final
empty-result assertions remain intact. No application behavior or failure policy
changes. All five focused runs passed with retries disabled (14.6 seconds), followed
by all 204 cases in `pnpm run test:e2e:blocking` (5.0 minutes).
`pnpm run check:phase` passed. Application and integration-runner source are
unchanged from the preceding full local CI pass; the follow-up release commit
contains only this fixture correction and its verification record.

Post-deployment verification for `bc48a495` found public readiness healthy but
no matching verified Recovery Point despite a successful CD result. The remote
heartbeat probe used Docker exec with the same stdin as the script streamed to
SSH, allowing Docker to consume the checkpoint/storage-cleanup commands. Two
behavioral shell regressions reproduced this skip before the correction. The
probe now reads `/dev/null`; checkpoint execution, failure propagation, and the
existing migration/runtime checks all pass (76 targeted tests). The official helper subsequently recorded verified
Recovery Point `RP-20261023-130148` for `bc48a495`, retained three verified
records, and passed database/media verification. The full backend unit suite
also passed (1,001 tests); `pnpm run check:phase` passed. The wrapper correction
requires its own SHA-bound release verification. Application source is unchanged.

### Native Neon query mirror verification

The native mirror has focused Python tests for source provisioning, publisher
configuration and rollback, applied-LSN checkpointing, catalog drift, failure cleanup,
private files and optional deployment overrides, plus Node bootstrap contract tests
(`pnpm run test:neon-mirror`, included in `test:agent-tooling`). Local PostgreSQL 18
pilots exercised atomic apply failure/resume, initial copy, enable/drain/disable,
finite WAL retention failure and the complete 48-table schema import under a restricted
subscriber owner. These are isolated tests, not production replication evidence.
The prepared Neon account was separately observed using certificate-verified TLS and
SCRAM-SHA-256-PLUS, with only `pg_create_subscription` membership and a disabled
subscription. Activation and scheduled freshness require their own live evidence;
source inspection or an empty schema is not a successful data copy.

On 23 October 2026 the local `pnpm run test:ci` candidate run completed
successfully, including 204 Playwright browser cases, coverage, builds and the
PostgreSQL integration suite. This does not establish live replication or boot
behavior; the mirror-specific checks and activation evidence remain separate.

Native mirror activation checks additionally cover PostgreSQL inet client values
with `/32` or `/128` host masks, preserving private-network restrictions, and
approved per-endpoint schema fingerprints. Missing/unsafe baseline files,
identity changes and catalog drift on either or both sides fail closed. A live
read-only comparison on PostgreSQL 18.4 and Neon 18.6 found equivalent deparsed
array-cast forms; Neon evaluated all 17 affected constant arrays as equivalent.
These checks do not establish successful initial data synchronization.

## Production-build PWA regression suite

`pnpm run test:pwa` builds distinct A/B and emergency-removal fixtures for all
three portals and uses `pwa.playwright.config.ts` against an isolated localhost
static server with explicit unavailable business APIs. It tests manifests,
actual CacheStorage allowlists, offline shell launch, excluded sensitive
navigations, no offline mutation replay, dirty-form and other-window deferral,
manual upgrade, rollback and same-path decommission. Shared component tests
cover registration failure, support absence, installation gesture, authenticated
update deferral and reconnect validation. The fixture API is not evidence of
live authenticated business flows; the existing blocking suite retains those
journeys. All/blocking Compose E2E runs include the PWA suite; development-server
navigation tests exclude `e2e/pwa.spec.ts`. Physical-device/OS installation and
production browser smoke checks require separate observation.

On 2026-10-29, 15 built Chromium PWA scenarios passed (including mobile/tablet/desktop
reflow and keyboard interaction) across all
three portals, as did 13 focused shared registration/boundary cases. The
built Nginx image passed `nginx -t` and worker/manifest MIME, revalidation,
security-header and missing-file checks on Buyer, www, Admin and Super Admin
hosts. These are isolated local results, not production or physical-device
installation evidence.

## Local inventory availability verification (T016, 2026-10-30)

The sequential, undeployed inventory wave passed 358 selected migrated PostgreSQL
cases, including seven new availability-reader cases, and all 1,841 backend
non-integration tests (743 integration cases excluded from that unit run). The
new cases exercise non-sellable stock across catalog/filter/facet/bootstrap/cockpit
reads, draft/checkout rejection, hidden and opted-in Buyer quantity policies,
disabled tracking, legacy versus observed-zero readiness, the existing
catalog.read prerequisite, and two explicit stock-alert rearm cycles. Internal
posting creates isolated test facts; it does not verify future return/approval APIs.

Eighteen existing Admin Overview/Super Admin cockpit component cases passed, as
did pinned Pyright (zero diagnostics), shared/Admin typechecks, Ruff/format,
backend build/runtime smoke, agent and generated API-contract checks. Evidence
and the closed consumer inventory are recorded in IMPLEMENTATION-CHECKLIST.md.
These are local backend/API and component results: no interactive browser or
production exercise, inventory opening/activation, whole-wave phase/release gate
or physical-device acceptance is claimed. T017 bounded readers are next.

## Local inventory read-model verification (T017, 2026-10-30)

Eight real PostgreSQL API cases exercise order-reference/filter suppression,
location descendant isolation, missing-filter empty pages, paired UTC bounds and
equal-time pagination, 1-versus-100-row joined query counts for balances and
movements, readiness provenance, fresh staff/session denials and historical unit
basis after an allowed empty-stock composition change. The latter preserves the
product name deliberately: a shared catalog update fixture initially renamed it,
which correctly changed current-master display metadata while immutable movement
facts remained unchanged. No assertion was weakened to ignore quantity history.

The final combined inventory cohort and checks are recorded in
IMPLEMENTATION-CHECKLIST.md. Focused architecture/route-policy/exporter regressions
passed 42 cases; agent checks (including 27 migration-safety cases), pinned Pyright
(zero diagnostics), Ruff/format, generated API-contract, shared typecheck and backend
build/runtime smoke passed. Only two new API paths and their new response schemas
were added; no existing path/schema changed in the T017 contract diff.

No interactive UI/browser, production query plan/scale measurement, whole-wave
phase/full CI, production opening/activation or release is established. T018 owns
the next quantity/history interface.

## Local inventory quantity/history UI (T018, 2026-10-30)

The existing Admin Vitest/Testing Library infrastructure now covers separate
quantity/basis rendering, incompatible-unit non-totaling, explicit conflict refresh
with preserved form fields, order-link suppression, empty/network/keyboard states,
support and missing inventory.adjust denial, exact unresolved-intent recovery
through close/in-app navigation, and principal-change clearing without replay.
Backend PostgreSQL additions verify both command kinds reject a stale unit preview
without effects, retain references, replay once and conflict on a changed reference.

Interactive checks used the real components/shared styles on a separate localhost
server with synthetic data (no production requests). At 390×844, a keyboard-opened
transfer selected warehouse/zone/floor/bin, reviewed quantity/reference/reason and
versions, confirmed, showed a receipt and returned focus to its trigger; an untouched
receipt closed via Escape and returned focus. The dialog was 360px wide and the
document 390px wide. At 320×700, history was readable, document width was 309px,
order navigation was absent, and empty/network-failure/recovery states and URL
filter application were exercised. Filter remount initially lost focus; it now
keeps Apply focused after navigation. Fixture startup issues (canonical macOS temp
paths, dev-proxy filename and bare dependency imports) were fixed in the disposable
harness, not by changing production auth or Vite delivery.

The final T018 run passed 369 migrated PostgreSQL cases and 69 focused Admin cases, including eleven new interface regressions. Types/lint have zero diagnostics; production build/bundle, agent, API-contract, localization and documentation checks passed. Exact logs and limits are recorded in IMPLEMENTATION-CHECKLIST.md. No production
query/write, live authenticated browser-to-DB journey, physical-device acceptance,
whole-wave release gate or activation is claimed.

## Local adjustment proposal persistence (T019, 2026-10-30)

The selected migrated PostgreSQL cohort passed 418 cases, including 49 in
test_internal_inventory_adjustments.py. Cases cover proposal-only/no-stock effects,
reservation safety, reason-specific restock/write-off bounds, strict input/line
limits, normalized and concurrent replay, cross-actor conflict and current policy/
session/support checks. Audit and commit injection roll back intent/evidence;
immutable SQL guards and pre-064 legacy-row plus populated-proposal application
rollback/re-upgrade are exercised. The existing pre-063 rehearsal now removes
only the known later 064 dependencies within its rolled-back disposable probe.

All 1,841 backend non-integration cases passed (803 integration cases deselected
there), with pinned Pyright zero diagnostics, Ruff/format, migration safety, agent,
backend build/runtime smoke, unchanged API contract and documentation checks.
Initial migration/gate/probe failures were investigated and corrected without
relaxing production or test policy; exact logs/limits are in IMPLEMENTATION-CHECKLIST.md.
This is a domain-service/database slice; no new HTTP API, browser, independent
decision/application/UI, production activation or release acceptance is claimed.

## Local independent adjustment decisions (T020, 2026-10-30)

The selected migrated PostgreSQL cohort passed 442 cases (73 adjustment cases),
including independent approval/Super Admin self-denial, stale-sale/unit/location
refusals, two-approver races, original proposal versus current terminal receipt,
actor/body/UUID replay boundaries, session/capability revocation, reservation
preservation, strict input, disabled tracking and restock/write-off disposition.
Injected audit and commit failures retain no partial ledger/legacy/header effects.
All 1,841 backend units passed (827 integration cases excluded from that run).
Pyright/shared types, Ruff/format, migration safety, agent, backend smoke,
API-contract and docs gates passed; exact logs and corrected initial failures are
recorded in IMPLEMENTATION-CHECKLIST.md. No browser/UI, full-wave release acceptance
or production activation is implied. T021 owns the adjustment interface.

## Local adjustment interface (T021, 2026-10-30)

All 80 focused Admin cases passed (11 new adjustment, 11 inventory, 11 location,
47 App); the final close-focus fix passed all 11 adjustment cases again. Required
proposal-not-applied, self-apply absence, stale manual recovery, exact lost-response
UUID and permission-revocation cleanup tests are present, plus navigation resume,
server denial, signed reservation safety and decider/ledger-link assertions.
82 selected migrated PostgreSQL cases passed, including exact-command history
filtering and retained permission/validation boundaries. Types, lint, localization,
agent, API contract, production Admin/PWA build and bundle budgets passed.

Actual built-in browser interactions exercised synthetic localhost proposal,
approval, unknown-response retry and stale recovery at 320/390 CSS pixels. Preview,
result and close-refresh focus were checked; no horizontal overflow or final
console warnings/errors were observed. This fixture is not live authentication,
a browser-to-database persistence journey or production acceptance. Exact logs,
initial corrected failures and limits are in IMPLEMENTATION-CHECKLIST.md.

## Local count persistence (T022, 2026-10-30)

The selected migrated PostgreSQL cohort passed 464 cases, including 21 in
internal_inventory_counts. Tests exercise per-bin/product/unit baselines, absent
balance zero/version zero, null versus entered-zero observations, unique/bounded
scope, nonnegative/range checks, immutable facts, creator/version/transaction
recording, frozen submitted/terminal rows, unique creation UUID, preservation on
application rollback/re-upgrade and checkout continuing without snapshot rewrites.
All 1,841 backend unit cases passed (849 integration cases excluded there).
Pyright, Ruff/format, migration safety, agent, backend smoke, unchanged API-contract
and docs gates passed. Exact logs and the corrected required-product-field fixture
failure are recorded in IMPLEMENTATION-CHECKLIST.md. No count HTTP/UI, production,
whole-wave release or activation acceptance is claimed.

## Local count creation/record/submission APIs (T023, 2026-10-30)

486 selected migrated PostgreSQL cases passed, including 43 count cases; all
1,841 backend units passed (871 integration cases excluded there). Named cases
verify incomplete submission, one-winner optimistic recording, transfer-invalidated
baselines and below-reserved refusal without order release. Additional cases cover
no reservation double counting, original versus current creation receipt, current
capability/session/creator/support gates, concurrent creation, cross-workflow UUID
conflicts, invalid/nonselected scope and audit/commit rollback. Active-count archive
protection and count-create/archive serialization pass against real PostgreSQL.

Pyright has zero diagnostics; Ruff/format, agent, backend smoke, shared/Admin
TypeScript, API-contract and docs gates passed. Export added four paths/five methods
without changing existing path/schema semantics. Exact logs and local-only limits
are in IMPLEMENTATION-CHECKLIST.md. No count application, UI/browser, production,
full-wave release or activation acceptance is claimed.

## Local count application and C05 correction (T024, 2026-10-30)

504 selected migrated PostgreSQL cases passed (60 count, 74 adjustment), with all
1,841 backend units passing (889 integration cases excluded there). Named tests
cover multi-product atomicity, sale/apply ordering, independent decisions and
terminal refusal, zero variance without phantom movement, and final audit rollback.
Additional cases cover unit changes even with zero variance, commit failure,
original hash replay after later stock receipts, no-stock rejection command,
creator version-only cancellation and disabled tracking. Self apply/reject tests
include normal Admin and elevated Super Admin and compare unchanged business audit
as well as stock/header/line facts. API/database tests prove D04's creator-only
recording boundary; no separate-counter workflow was invented.

The earlier T020/T021 self-reject gap is corrected in services and UI. All eleven
adjustment UI cases pass; a real built-in browser synthetic proposal showed no own
Apply/Reject, retained own Cancel, and exercised its successful outcome/focus with
no final console warnings/errors. This is not live auth/database browser evidence.
Pyright, Ruff/format, agent, API-contract, shared/Admin types, Admin production/PWA
build, bundle budgets and docs checks passed. The only expanded-run failure was
a fixture omitting the catalog's required reviewed price/stock during unit change;
the corrected test reached and passed stale-unit rejection. Two new paths/unchanged
existing schemas are exported. Exact logs and limits are in IMPLEMENTATION-CHECKLIST.md;
no count UI, full-wave release or production activation is claimed.

## Local count-entry/review acceptance (T025, 2026-10-30)

506 migrated PostgreSQL cases passed (61 count, 10 bounded-read and 74 adjustment),
plus 1,841 backend units. 100 focused Admin tests passed, including the new 20-case
internal-counts.test.tsx, App and existing inventory screens. Six access-hook cases
and 15 locale-contract cases passed. Current-label rename/read projection and
original receipt preservation are verified without widening permissions.

Count regressions cover blank versus explicit zero, incomplete pairs, reserved
refusal, keyboard no-save, submitted lock/independent decisions, current count read
after version-only uncertainty, exact UUID retry, tab retention, stale-baseline new
count, background read/draft version isolation, access loss, creator cancellation,
disabled tracking and native command-filter resets. A built-in browser separately
exercised the synthetic workflows at 360px and desktop, including lost-response
read/retry recovery, focus and no horizontal overflow. A clean fixture run had no
console errors; an earlier development hot reload temporarily broke the fixture's
provider identity and is not presented as a production pass.

Static/API/i18n/navigation, Admin production/PWA build and bundle budgets passed;
full logs and limits are in IMPLEMENTATION-CHECKLIST.md. This closes T025 locally,
not the inventory wave, real-auth browser/device acceptance, production migration
or release readiness. No production mutation, commit or push occurred.

## Local physical-return storage (T026, 2026-10-30)

The initial 25-case return cohort passed, followed by 531 broader migrated
PostgreSQL cases at head 065. Seven added edge/schema cases then brought the final
focused return cohort to 32 passing cases; these are separate overlapping runs.
All 1,841 backend units passed, with 916 integrations excluded from that unit run.
At the T026 checkpoint Pyright was clean and OpenAPI stayed at 168 paths without mounting return routes; T027 below adds authorization/read.

The named T026 cases cover same-order claim/item/product binding, unique receipt
operation, quantity projections/limits and migration preservation of claims,
sales adjustments, invoice/order/payment facts. Extra cases cover approval/delivery,
unknown units/fulfillment, immutable/late line sets, independent inspectors,
append-only events, cumulative authorization and strict explicit input. The
storage-preserving no-op downgrade/idempotent re-upgrade keeps facts; it is not
true schema rollback or a prior-application binary test. Synthetic completed
command fixtures verify links only, not actual quarantine/restock/write-off deltas.
Those services/concurrency cases remain T027–T029. Static/migration/docs/API gates
and exact logs are recorded in IMPLEMENTATION-CHECKLIST.md; production activation
and the inventory wave remain unverified/Partial.

## Local bounded return authorization (T027, 2026-10-30)

564 broader PostgreSQL cases passed, including 58 return/storage cases, and the
final focused return cohort again passed 58 after extra cross-workflow assertions.
All 1,841 backend units passed (949 integration cases excluded); Pyright is clean.
Named tests cover same-order claims, actual two-claim order-lock contention,
unknown fulfillment and actor/body-bound replay without inventory/commercial effects.
Additional coverage verifies full unit tuples/current version, closed received
capacity, private bounded reads and maximum pages, read/write permission separation,
current session/support denials, original/current receipt distinction and audit/
commit rollback. Tests do not combine overlapping run totals.

Ruff/format, shared/Admin types, API export/contract and docs/agent gates passed.
OpenAPI is now 170 paths: two new paths/three methods; existing route/schema
projections are unchanged. Exact logs and corrected fixture/diagnostic setup are
in IMPLEMENTATION-CHECKLIST.md. This is backend/API acceptance only. Actual return
quarantine posting and independent disposition/closure remain T028/T029; production
activation, operator UI, device and full-wave release remain unverified/Partial.

Final T027 C03 review moved product locks before explicit claim/order item locks.
The wider cohort was rerun at 564 passing cases; afterward the new held-product/
NOWAIT-item lock probe joined the focused cohort, which passes 59/59 in
/tmp/atc-t027-focused-pg-c03.log. That later probe was not collected in the earlier
564-case run. Pyright/Ruff/format remain clean; the checkpoint records these runs
separately. Production and receipt-posting acceptance remain deferred.

## Local actual quarantine receiving (T028, 2026-10-30)

The receipt path passed 71 then 84 focused return cases and an initial 590-case
PostgreSQL inventory/order cohort. The final wider run passed 595/595 in 98.65
seconds with all 89 return cases present. The separate focused run passes 89/89 after fixing
an unavailable test-fixture reference by using the existing distinct Admin/Super
Admin sessions. Both requests must actually wait on the order root; only one posts,
and a fresh excess receipt is refused. The assertions were retained.

The four named T028 cases plus exact/concurrent replay, audit/commit rollback,
current-session/capability/support denials, stale versions/unit basis, tracking off,
invalid/virtual/legacy destinations, multi-bin receipt and a real C03 lock probe pass.
A processing order's four reserved/two picked units remain unchanged when receipt
adds three on-hand/non-sellable units; availability and financial snapshots stay
unchanged. Private validation does not echo input and order metadata stays redacted
from inventory-only viewers. All 1,841 backend units pass (975 integrations excluded);
Pyright is clean. API is 171 paths with synchronized generated types. Exact logs,
final broader-run timing and local-only limits are in IMPLEMENTATION-CHECKLIST.md.
No browser/operator UI, production or whole-wave activation acceptance is implied;
inspection/closure remains T029.

## Local return inspection and closure (T029, 2026-10-30)

The focused physical-return PostgreSQL cohort passes 140/140, and the overlapping
wider inventory/order cohort passes 646/646. Backend units pass 1,841 with 1,031
integration cases excluded. Pyright is clean; API is 174 paths with synchronized
generated types and shared/Admin typechecks. See IMPLEMENTATION-CHECKLIST.md for
exact logs, durations and corrected test-helper failures.

Actual competing order-root waits and same-UUID concurrent inspection prove one
stock release. Pure/mixed restock/write-off equations, current receipt/quarantine
limits, distinct inspector including Super Admin, exact immutable replay, revoked
session/capability and real support-grant denial, final-audit/commit rollback,
tracking/version/unit boundaries and C03 late-line locking are exercised. Full and
waived-short closure, pre-receipt-only cancellation and financial snapshot retention
pass. An empty bin with an unfinished return refuses archive until explicit close.
These are real isolated API/PostgreSQL tests, not browser/production or whole-wave
acceptance. T030 operator UI remains pending.

## Local physical-return operator interface (T030, 2026-10-30)

The final wider isolated API/PostgreSQL cohort passes 652/652 (including 146 return
cases); the preceding focused 145 and wider 651 cohorts are historical subsets,
not additive totals. New private options/current receipt reads preserve unknown vs
zero, authority, paging and same-order capacity as authorizations are cancelled.
103 focused Admin tests include 16 return cases, actual parent dirty propagation,
existing order/activity/count/App regressions; 33 backend architecture/export/
capability units pass. Admin/shared types, lint/Pyright, API (175 paths), i18n (15),
Admin production build and unchanged bundle/PWA budgets pass. See checklist for logs
and corrected fixture/mock setup failures.

Built-in browser exercised synthetic authorization, exact receipt retry after a lost
response, independent mixed inspection and closure, self-inspection denial, dirty
confirmation/focus and EN/TA/SI reflow at 360px, plus desktop 1280px. Fresh-document
recovery had no console warnings; earlier late fixture HMR caused duplicate-root
noise, explicitly separated from the clean pass. API mocks in that browser do not
prove real authentication/persistence; signed API/PG cases prove only their separate
scope. No device, production, full release or whole-wave acceptance is claimed.

## Local commercial-category persistence (T031, 2026-10-30)

14 focused native PostgreSQL cases passed, followed by the final overlapping wider
666/666 cohort in 114.39 seconds. Pre-066 upgrade preserves existing buyer business
and order reporting snapshots; empty assignment/default pricing, code/locale/name/
hash/FK constraints, retained inactive/cleared identities, monotone singleton revision,
append-only operation results and populated storage-preserving downgrade/re-upgrade
are exercised. Test setup corrections for varchar error classification and JSON
parameter parsing are documented in the checklist; no assertion was weakened.
59 architecture/migration/capability checks pass and enforce catalog's inward module
boundary. Pyright/Ruff/format, migration head 066, docs and unchanged 175-path API
contract pass. This is schema-only local acceptance: no category management/assignment
API, contextual pricing, frontend/browser, previous binary or production recovery
claim. Existing 063 activation/recovery requirements remain unmet for the whole wave.

## Local commercial-category definitions (T032, 2026-10-30)

41 focused PostgreSQL cases and the overlapping wider 693/693 cohort pass. Real
concurrent create/retry and a held pricing-fence/NOWAIT-category-row probe establish
serialization. No-op/stale edits, literal search/bounds, archive references, current
permission/session/actor/body replay, Catalog Staff/real support denial and final
success-audit/commit rollback pass. Active rule references use a disposable fixed-
contract table because actual rule persistence/CRUD remains later; T035 must replace
that fixture with real schema cases. No rule feature is claimed.

All 1,841 backend units pass (1,078 integrations excluded); Pyright/Ruff, shared/Admin
types and generated contracts (177 paths) pass. HTTP snapshot checks exclude only
existing auth last_active_at heartbeats; all other business/security profile and
product/order/report fields stay identical. Exact logs are in the checklist. No
frontend/browser/assignment/production or whole-wave acceptance is inferred.

## Local buyer pricing-category assignment (T033, 2026-10-30)

81 focused native API/PostgreSQL cases and the overlapping wider 733/733 cohort
pass. The amended absent0/first-write1 contract, no backfill GET, explicit nullable
clear, sealed no-op/original replay, current permission/session/password checks after
waits, strict private inputs, inactive/non-buyer denial and populated historical
price/profile/report conservation are exercised. Actual held-fence version and
assignment/archive races, same-UUID concurrent retry and a paused shared read with
competing real writer prove isolated outcomes. Final audit/commit failures roll back
mapping, revision and receipt. Catalog-only readers, signed support writes and other
actor/resource UUID replay are denied without business effect or result disclosure.

59 architecture/migration/capability checks, zero Pyright/Ruff, shared/Admin types
and generated API contract (178 paths) pass. The external permission-revocation
fixture is explicitly distinguished from canonical policy-lock serialization in the
checklist. Full backend units were last run for T032, not this milestone. No browser/
UI/device/current pricing resolver/production or full-wave readiness is implied.

## Local commercial category controls (T034, 2026-10-30)

`internal-customer-categories.test.tsx` has 20 focused cases: distinct business
semantics/unassigned display, manager/support/read denial, inactive history,
conflict draft preservation, exact UUID recovery across remount, version-only
PATCH refresh, archive/discard review, locale controls, identity cleanup,
close/resume, native subview href preserving unrelated state and no catalog/general
buyer fetch, plus all three transport mutation methods forbidding automatic retry.
Focused category PostgreSQL tests now pass88; overlapping wider inventory/order/
return/category cohort passes740 (125.09s). Architecture/export/capability33 and
shared effective-access6 pass. These are local scoped evidence, not summed totals
or whole-wave/release acceptance. Earlier T033 evidence remains timestamped above.

Synthetic browser scenarios exercised real components at360px EN/TA/SI and1280px:
keyboard confirmation, archive/inactive, create/assignment lost response and exact
retry, explicit fresh version keeping draft, close/resume and read-only authority.
Fresh final document had no warn/error console entries. HTTP permissions/persistence
are verified separately in PostgreSQL tests; authenticated UI-to-real-DB and physical
devices are still unverified. No production/release operation was part of T034.

## Local contextual band persistence (T035, 2026-10-30)

Real-schema category/rule/catalog focused cohort passes210 (88+65+57 overlapping
cases,24.26s). It covers exactly-one-target, nonfinite/positive money/native type
bounds, strict wire strings/IDs, real duplicate-band contention, immutable basis,
restricted FKs, active/inactive identity, operation UUID reuse, unchanged populated
history, retained downgrade/re-upgrade and shared/exclusive pricing fence behavior.
The earlier prospective rule-table probes are replaced by real storage; no production
schema is touched. Backend units pass1,841 (1,186 excluded integrations,52.77s);
architecture/export/capability/migration checks pass60. Pyright/Ruff/format and the
unchanged179-path API contract pass. This storage-only milestone adds no browser
scenario, pricing-rule HTTP route or active contextual-price behavior.

T035 broader local candidate: /tmp/atc-t035-full-pg.log passes805/805 overlapping
PostgreSQL cases in131.59s, including the65 new rule cases and existing inventory,
returns, catalog, category/assignment and order transaction races. This does not
replace whole-wave release gates or production recovery/activation evidence.

## Local rule management and commercial fencing (T036, 2026-10-30)

251 focused PostgreSQL cases (88 category+106 rule+57 catalog boundary,28.68s) and
846 overlapping broader inventory/order/return/category/rule cases pass (136.78s).
Tests cover transitive authority, active target/unit, monotonic and reactivated bands,
exact creation replay/stale/no-op, signed Buyer/support/Super and expired elevation,
live revocation after waits, audit/final-commit rollback, stable bounded private reads,
real checkout/catalog lock contention/NOWAIT probes and one revision per effective
canonical/compat bulk command. Checkout still uses base/offer pricing until T039 integrates T037’s resolver.

All1,841 backend units pass (1,231 integrations excluded,53.24s); the scoped pure route/
SKU doubles explicitly delegate the new pricing lock/revision and fake-JWT boundary,
while migrated signed HTTP tests provide independent authority/concurrency evidence.
Sixty architecture/export/capability/migration cases, shared/Admin types, Pyright,
Ruff/format and181-path API contract pass. No frontend/browser change is introduced
by T036. Existing T034 synthetic browser evidence is not relabeled as authenticated
UI-to-database acceptance or production. No whole-wave/release gate claim.

## Local deterministic contextual resolver (T037, 2026-10-30)

Thirty-eight pure resolver cases and all1,879 backend units pass (1,289 integrations
excluded,53.32s). Native focused cohort passes308/35.46s; the broader overlapping
inventory/order/returns/category/rule/resolver cohort, including the additional
multi-product/unit-basis case, passes904/143.70s. SQL/Python parity covers quantities
1/9/10/11 across both offer boundaries, each winning source/tie, foreign Buyer
isolation, staff/unassigned NULL candidates, greatest equal-price threshold identity,
invalid selected basis and stale revision rejection. Four products with distinct
each/12pc/box/custom bases still need only two batch SELECTs; no eligible bands use
one SELECT. Strict quantity aggregation/overflow, exact money and actual revisions
are tested. Initial PostgreSQL untyped-NULL failure was reproduced and corrected
using typed SQL NULL; the string predicate now declares a boolean result rather
than relying on a deprecated SQLAlchemy operator inference.

Sixty architecture/export/capability/migration cases and Pyright (zero errors or
warnings) pass. No HTTP contract or runtime price route changes in this milestone;
no UI/browser or production acceptance is claimed. Catalog and checkout integration
remain T038/T039. These results are local, not whole-wave release evidence.

## Local contextual catalog surfaces (T038, 2026-10-30)

The expanded signed, live-session PostgreSQL catalog file passes36/7.35s on final
source. It covers two Buyers across canonical/compat/detail/bootstrap, minimum
selling quantities, ASC/DESC equal-price seek pagination without duplicates,
principal/assignment/revision/sort/filter/legacy cursor mismatch, preserved scheduled
offer expiry, bounded invalid/nonfinite cursor values, private/no-store and logout,
null assignment, public-offer filtering, Admin/Catalog Staff/elevated Super base-only
views and contextual price-bucket facets. The broader overlapping inventory/order/
return/catalog/category/rule cohort passed940/163.70s immediately before the final
one-branch preservation of CATALOG_CURSOR_EXPIRED; the final36 and scheduled-offer
unit cohort recheck that amendment. These counts overlap and are not additive.

All1,879 backend units pass (1,325 integrations excluded,54.46s), with107 focused
catalog/stock/API/offer adapters and60 architecture/export/capability/migration cases.
Legacy pure adapter tests explicitly mock the new context/batch boundary; they do
not supply auth or SQL-price evidence, which comes from signed migrated HTTP cases.
The native fixture's role/access-role change is atomic, preserving the actual
ACCESS_POLICY_INVALID guard. Pyright has zero errors/warnings; Ruff, shared/Buyer
types, full root build, PWA/icon/precache/bundle budgets and unchanged181-path API
contract pass. Documentation59/head066 and agent27/static/E2E-type gates pass.

No new frontend interaction is introduced, so no new browser/device journey is
claimed here. HTTP card/quote parity is explicitly deferred until T039 creates the
quote endpoint; localized cart review remains T040. No production/release action.

## Local quantity-aware quote and checkout (T039, 2026-10-30)

Seventeen signed/live-session PostgreSQL tests pass on final source in2.75s. They
exercise aggregate duplicate quantity, two-Buyer isolation, restricted staff and
selector rejection, minimum-card/quote parity, exact string money, invalid input,
quote non-reservation, price/revision change rejection, rule-update/submit locking,
old-order idempotent replay, policy-lock wait with session revocation, current
reorder price versus original, monetary overflow and preserved legacy/new order
provenance across066 downgrade/re-upgrade. Guarded new snapshots reject later price
or provenance alteration; legacy unknowns remain null on pre066 upgrade.

A broader overlapping956-case PostgreSQL cohort passes160.99s; the additional
seven final focused cases run separately and counts are not additive. All1,879
backend units pass (1,341 integrations excluded,53.40s). Fake-JWT unit fixtures
explicitly stub the live-session boundary; signed PostgreSQL cases validate real
session revocation. Pyright has zero errors/warnings, scoped Ruff/format, shared/
Buyer types, root build, PWA/bundle budgets,182-path API contract, documentation59
and agent27/static checks pass. T040 still owns the cart interface and interactive
browser acceptance; no production operation or whole-wave release claim is made.

## Local Buyer quantity quote review (T040, 2026-10-30)

54 focused cart/catalog/quote guard tests pass on final source, including changed
price and explicit confirmation, exact decimal/metadata submission, stale quantity
response, principal switch and unresolved receipt isolation, original retry body/key,
unit variants and the minimum-quantity card hint. The full Buyer suite passes184 cases on the final quote-response guards. Shared suite295, localization15 and ESLint
ratchet zero passed; Buyer types and production builds/bundle budgets are checked.

A local built-in browser exercised real cart components with synthetic data and
stubbed APIs. At desktop width, the changed two-unit quote was reviewed, an uncertain
submission retained its body/key, and a second synthetic attempt succeeded. At360
CSS pixels English, Tamil and Sinhala review states were readable with document
scrollWidth360; Escape returned focus to the cart action. A fresh locale fixture
reported no warning/error logs. This is not a signed browser-to-real-database,
physical-device or production acceptance claim. Backend signed PostgreSQL evidence
and the catalog/quote contract are recorded separately under T038/T039.

## Local workbook dependency boundary (T041, 2026-10-30)

The repository-pinned uv lock command regenerated both hashed Python locks. A
before/after version comparison reports exactly three additions: openpyxl3.1.5,
defusedxml0.7.1 and et-xmlfile2.0.0; zero other version changes or removals. The
isolated development test environment installed those three from the hashed lock.
Three focused tests pass: exact pins and both hash sets, a missing defusedxml
import, and a fresh process with OPENPYXL_DEFUSEDXML=False. Both unavailable/
disabled states fail closed with503 IMPORT_PARSER_UNAVAILABLE. No file parser or
upload route is claimed; T042 covers adversarial CSV/XLSX decoding separately.

## Local bounded catalog file decoder (T042, 2026-10-30)

Thirty focused parser/dependency tests pass on final source. They cover UTF-8
BOM, trilingual/multiline quoted CSV and physical row numbers; explicit delimiters;
blank/duplicate headers and surplus cells; formula, macro, external/missing links,
entity declarations, malformed/encrypted and forbidden/traversal/symlink/duplicate
ZIP members; upload, expanded-size, compression-ratio, entry/sheet/row/column/cell
limits; forged directory entry counts rejected before ZipFile allocation, forged dimensions,
sparse and duplicate/out-of-order cell coordinates;
explicit sheet selection, guard absence/disabled, and async CPU-executor delegation.
A broader1,907-backend-unit run passed before the final narrow malformed-coordinate
guard; that guard is covered by the final focused tests. Pyright is zero warnings,
Ruff/format and the unchanged182-path API contract pass. No upload route, browser,
production parse or import commit is claimed at this task.

T043 local evidence: ten isolated PostgreSQL integration checks cover actor isolation, concurrent quota, payload limit, immutable rows, expiry, plan-hash reconstruction, and migration upgrade and evidence-preserving re-upgrade. They do not establish import UI or production readiness.

T044 local evidence: eighteen PostgreSQL preview tests include a signed-session price-permission recheck, unchanged business data, sparse changes, category/unit checks, 5,000 rows and multiline source lines. Nine focused mapping tests exercise strict conversion and error handling. This is not full release or UI acceptance.

T045 local evidence: twenty-three isolated PostgreSQL commit tests cover replay, concurrent operations, ordered stale checks, fixed-SKU collisions, create and inventory opening, per-row audit rollback, signed-session and support boundaries, expiration, status restoration, category effects and paged receipts. A wider earlier checkpoint passed 1,005 integration tests before the last focused corrections; it is not a release gate or proof for changes made afterward.

T046 local evidence: all 347 Admin tests passed, including mapped fields, invalid or stale plans, duplicate-submit prevention, ambiguous outcomes, the original operation ID and hash, account/permission changes and receipt recovery. An isolated synthetic browser fixture exercised preview, interrupted commit, close/reopen, status check and identical retry at 360 CSS pixels in English, Tamil and Sinhala. A separate Chromium journey against disposable PostgreSQL, auth and API services passed two creates, one update, a deliberately dropped commit response, status recovery, exact replay and invalid duplicate rows. These observations are not production evidence. The wider phase gate is blocked by formatting in the supplied untracked specification; full release checks remain pending.

T047 local evidence: 89 isolated PostgreSQL tests passed across the new bounded bulk previews and existing adjustment proposal/decision suite. They cover sparse price edits, unchanged rows, selection limits, omitted/invalid fields, current and revoked permissions, support access, stale versions, and inventory previews without stock or proposal writes. Fifty-five architecture/parser/mapping tests and Python type checking also passed. At that checkpoint, bulk-plan commits and UI were pending T048–T049; production/release acceptance is not established.

T048 local evidence: 126 isolated PostgreSQL tests passed across reviewed bulk commits, bulk previews, import commits and the existing inventory-adjustment suite. These include exact replay, competing operations, direct-proposal collisions, no stock change before independent approval, stale unit/balance/SKU rejection, missing callback and audit-failure rollback, sparse catalog/category changes, and scheduled offers with unchanged window members. Thirty-two authorization/architecture checks, the import UI regression tests, generated API contract and Python type checking also passed. T049 owns the bulk editor; no production release or full release gate is claimed.

T049 local evidence: all 356 Admin tests, localization parity, Admin type checking, TypeScript lint, the agent gate and API contract checks passed. Two isolated browser/API/PostgreSQL journeys passed for import and catalog bulk editing. A built-in browser walkthrough using synthetic responses exercised the inventory proposal and exact retry at 360px, focus return and English/Tamil/Sinhala text. A real inventory UI-to-database browser journey and full release acceptance have not been verified. The phase gate remains blocked by formatting in the supplied untracked specification, which was not modified.

T050 local evidence: migration 068 was applied in a disposable PostgreSQL database. Four integration checks passed for task constraints, foreign keys, immutable history/operation records and preserving evidence and permission grants across an additive migration rehearsal. Twenty schema and architecture tests, the migration-safety and documentation gates, the agent gate and Python type checking also passed. Task service, interface and production release remain pending.

T051 local evidence: ten isolated PostgreSQL API tests passed for manager delegation, own-task isolation, eligibility, minimal picker data, exact actor-bound replay, conflicts, session/permission revocation while waiting and audit rollback. Sixty schema, architecture and policy tests, the generated API contract, agent gate and Python type checking passed. Task UI, state transitions and release acceptance remain pending.

T052 local evidence: all 366 Admin tests, Admin type checking, localization and shared access checks passed. A disposable browser/API/PostgreSQL journey verified task creation, exact replay after a dropped response, saved data and a conflicting edit at 360px. A separate built-in browser walkthrough with synthetic responses covered EN/TA/SI, focus and reflow. No production or full release acceptance is claimed.

T053 local evidence: a 22-test disposable PostgreSQL wave passed across task schema, delegation and transitions. It covers state ownership, reassign/complete races, replay after later changes and revocation, no-op audit suppression, independent reopening and transactional audit failure. Seventy-seven schema, state-machine, architecture and policy tests, generated API contract checks and Python type checking passed.

T054 local evidence: a 23-test disposable PostgreSQL task wave, 17 focused Admin tests, Admin type checking, localization and lint checks passed. An isolated Chromium/API/PostgreSQL journey at 360px exercised completion and reopening; a synthetic built-in browser walkthrough checked conflict and cancellation focus plus English, Tamil and Sinhala dialogs. These results do not establish full release or production acceptance.

T055 local evidence: 27 disposable PostgreSQL task tests and 29 focused validation tests passed. Context foreign keys reject invalid references and protect linked records, while normal product/location archive preserves links.

T056 local evidence: 35 disposable PostgreSQL task tests and 68 focused schema, architecture and policy tests passed. Context tests cover revocation while waiting, redaction, reassignment, mismatch, exact replay and retained audit; generated API contract and Python type checks passed. Context UI and production acceptance remain pending.

T057 local evidence: 24 focused Admin tests, Admin type checking, lint, localization and navigation static checks passed. An isolated 360px Chromium/API/PostgreSQL journey saved a product link and returned from the catalog; a synthetic built-in browser walkthrough exercised restricted context, editing and Tamil/Sinhala reflow. Full release and production acceptance remain pending.

T058 local evidence: five public-guide sanitization/storage tests and seven public-content hook tests passed, along with Buyer build and TypeScript lint. The tests cover expiry, bounded output, invalid inputs, rejected contact/price patterns, storage exceptions and the original successful-fetch timestamp. Offline presentation, human review of editable copy and production acceptance remain pending.

T059 local evidence: nine Buyer and 18 shared focused tests passed, and the built-output PWA suite passed all 16 scenarios across the three portals. A built-in browser at 360px exercised the Buyer offline guide, stale warning and focus return. Physical-device and production acceptance remain unverified; editable public wording still requires review.

T060–T061 local evidence: five cross-feature cases passed with signed principals on
an isolated migrated PostgreSQL database. A real-service Chromium journey passed
with two operators and two Buyers, including physical-return and correction UI,
task state/redaction, import replay and 360px localized forms/dialogs. A separate
opt-in built Buyer PWA test (`e2e/internal-features-pwa.spec.ts`, requiring an
isolated local backend/auth stack and `E2E_REAL_PWA=true`) passed authenticated
offline guide, API cache exclusion and no-replay checks; it is not part of the
standard synthetic PWA gate. Two additional PostgreSQL route/permission parity
cases, 58 access-policy/architecture unit tests, i18n, docs and API-contract checks
passed; a fresh OpenAPI export also matched the tracked JSON. These results do not
establish physical-device, full candidate or production acceptance.

T062 local evidence: two additional PostgreSQL tests passed for product/location
ledger reconciliation and fail-closed behavior of the prior authorization registry.
The test-container image now includes the migration revisions and inventory opening
script needed by its existing fixtures; seven focused container tests passed. The
`b1ad4313` Release Gate failed (coverage, quality, PostgreSQL and browser jobs), so
neither that run nor these focused checks qualify the current candidate for release.

Local checklist verification, 2026-11-02: on the uncommitted working-tree snapshot
based on `4a569ae13dcc62598d33495380cbb2d18668b04c`, `check:phase` and `test:ci`
passed. The latter included 2,218 backend unit tests, two isolated 1,520-test
PostgreSQL runs, 55 PostgreSQL-backed auth tests, 16 built-PWA cases and 217 browser
cases. The standard browser run skipped one opt-in authenticated Buyer PWA case;
that case passed separately with the production build and isolated loopback
services. This snapshot predates subsequent recovery-tool work. Neither these
results nor automated Chromium viewport emulation establishes physical-device,
exact committed-candidate, hosted Release Gate or production acceptance.

Later local promotion verification, 2026-11-02: on a further uncommitted snapshot,
the focused attribution PostgreSQL suite passed 56 tests and the isolated
`campaign-confirmation.spec.ts` Chromium journey passed 1/1. A built-in browser
exercise used a synthetic Buyer to confirm and withdraw a link, checked the test
database count before and after, and exercised the mobile continue-without path
and normal logout. This is not a full-candidate release gate, a restore rehearsal,
or evidence about existing application data.

The isolated `recovery_catalog_rehearsal_058_to_074.py` rehearsal initialized
schema 058 from `fad70ddc` and applied migrations 059–074 to synthetic catalog
and order data. It preserved the compared rows and references and rejected the
old application as a schema-074 fallback. Its 28 isolation and preservation guard
tests passed. This is not an exact-image release rehearsal, a physical-media
restore, a live Recovery Point, a writer fence, or a compatible fallback proof.

Local recovery-tool tests also cover preservation of protected host-unit backups
during replacement-plan resume and verify that the draft 074 profile rejects
operator build, rehearsal receipt validation and activation. These tests do not
qualify a 074 release or establish a production writer fence.
Additional tests check the draft profile's handling of supplied original
activation records. A matching synthetic record is not evidence of a live
fence or preservation of production products.
Focused continuation tests exercise the protected-record binding, source
ancestry boundary, tampering failures and same-attempt retry using synthetic
records; they do not activate production.
The final disposable-database fence rejects remaining rehearsal processes,
database clients, changed ownership and the wrong schema. Focused negative tests
exercise each rejection; production fence qualification remains separate.
The optional whole-service startup probe uses the review plan's exact
backend/auth/nginx image sets and build domain. It measures readiness, portal
assets, JWKS routing and unauthenticated Admin denial on the internal fixture
network. The expanded fixture also executes both release sets' auth migrations,
storage initializers and all three worker entrypoints, requiring two advancing
heartbeats per worker and zero restarts. Authenticated workflows and live
production acceptance remain separate gates. Receipt validation rejects missing
workers, stale heartbeats, wrong images, failed one-offs and incomplete portal
or auth-routing observations.
The guarded 074 operator checkpoint tests exercise sequential revision commands
and stop after migration, schema, product-ID, fence or checkpoint-write failures.
Earlier checkpoint records remain intact. These tests do not activate production.
Evidence-bundle tests verify verbatim baseline retention, checksum integrity,
private permissions, refusal to overwrite or follow a directory symlink, and
absence of a completion manifest when artifact serialization fails.
Focused operator tests exercise the draft product-ID comparison and failure
handling. Production activation still requires a complete exact-candidate
receipt and the independently checked root continuation/fence/recovery gates.
An earlier isolated 058-to-074 rehearsal passed the existing 069 checks and
exercised later migrations, authorization and attribution using one local image
for both roles. A subsequent AMD64 rehearsal used distinct candidate `b3d51c22`
and prospective fallback `a44f5e37` images bound to supplied recovery records.
Both backend/auth/nginx sets passed startup and 14 HTTP probes each on schema
074, followed by a zero-client disposable-database fence. This is synthetic
evidence; live activation, authenticated workflows and worker jobs remain
separate from these startup probes. Neither run qualifies a production receipt.
The review-only preservation supplement binds synthetic per-revision row,
manifest and sequence measurements to a supplied plan and image identities.
It excludes two tables intentionally changed by 072; their behavior and the
remaining plan-bound release evidence are not qualified by this supplement.
The isolated E2E Compose configuration passes a configured Super Admin OTP
mailbox to both auth and browser services; the Compose gate checks they match.
On 2026-11-02, the manually dispatched Release Gate for tagged source
`7e2b89f5` passed its PostgreSQL integration job but its blocking browser job
failed because the Buyer privacy-dialog focus test passed only on retry. That
run does not qualify the source for release.
A controlled reproduction showed that a late category reorder can change the
test's live first-item locator while focus returns to the original button. The
revised test passed ten consecutive isolated Chromium runs and checks keyboard
entry and exit. The failed hosted run did not retain a focus trace, so its
exact sequence remains unverified.

An additional isolated promotion-privacy rehearsal, 2026-11-02, rotated the
non-identifying proof generation and purged synthetic attribution rows in one
transaction. It exercised old proofs, session validity, lock ordering, rollback
after a partial failure and preservation of synthetic business rows. All 56
PostgreSQL attribution tests passed after the generation change. This is not an
operational restore, proof that restored sessions are safe, or a release gate.

The CI repository-checks and Release Gate coverage checkouts now fetch the
specific historical 073 fallback fixture when it is absent. A synthetic Git
exercise passed for shallow depth-one and depth-two checkouts without changing
the checked-out candidate, and 57 focused recovery tests passed locally.
The updated workflows have not yet run in hosted CI.

The subsequent local `pnpm run check:phase` passed after promotion-fragment
navigation and documentation formatting were corrected. This is an uncommitted
working-tree result, not a full CI run or release approval. The opt-in
credential-reset race regression still fails and the recovery profile remains
unqualified.

A later isolated `test:ci` attempt without PostgreSQL integration coverage
stopped at the unchanged 80% changed-line gate with 68%. With
`TEST_INTEGRATION_COVERAGE=true`, as in the hosted Release Gate, coverage reached
93%, PostgreSQL integration completed, and all 16 PWA checks passed. The browser
suite then failed four Buyer catalog layout cases (desktop category stability and
EN/TA/SI mobile product-first layout); 105 passed, one was skipped and 108 did
not run. These results precede the layout correction and are not a release pass.
The `test:ci` command now enables the same PostgreSQL integration-coverage mode
by default; the revised command still requires a complete rerun on the final candidate.

The Buyer layout correction subsequently passed six isolated Chromium journeys
without retries, including the four previously failing catalog cases and privacy
focus and confirmation paths. Its focused unit suite passed 173 tests. In the
in-app browser, a synthetic Buyer exercised category selection and privacy access
at 320 CSS pixels; the first product started at 356 pixels. These results cover
the layout change, not the complete release candidate.

The FastAPI 0.162.0 dependency refresh was resolved with the repository's pinned
`uv` version and universal hashed locks. An isolated environment installed the
updated runtime and test locks with hash enforcement and passed 476 focused API,
authorization, migration and recovery tests. The lock contract's three tests and
`uv lock --check` also passed after applying the locks.

Another local `test:ci` run began before that lock refresh. Its 2,323 backend
unit tests, both 1,576-case PostgreSQL runs and 16 PWA checks passed. Its browser
run was stopped after the test auth service and browser fixture used different
Super Admin OTP mailboxes; those failures were caused by the local test setup.
An unrelated password-visibility keyboard test failed once and passed on retry;
the focus fix later passed eight focused component tests and six isolated browser
tests across Chromium, Firefox and WebKit. This interrupted run is not a release
pass and does not validate the refreshed lockfiles.

On the later uncommitted candidate, `pnpm run check:phase` and `pnpm run test:ci`
passed with the refreshed dependency locks and browser retries disabled. The run
included 2,323 backend unit tests, two 1,576-case isolated PostgreSQL runs, 92%
changed-line coverage, 16 PWA checks and 219 browser tests; one opt-in browser
test was skipped. A built-in browser check also exercised the empty password
field's pointer and keyboard visibility controls without submitting the form;
focus remained on the toggle and no console errors were observed. These results
do not qualify the 074 recovery path, resolve the opt-in credential-reset race,
or establish a hosted Release Gate or production deployment.

Buyer promotion privacy follow-up, 2026-11-02: 100 focused Buyer tests and
Buyer type, lint, formatting and localization checks passed on a subsequent
uncommitted snapshot. Synthetic Chromium exercises covered popup storage,
ambiguous observation and cleanup retries, reload, explicit consent disablement
and conflict handling. Disposable PostgreSQL probes exercised both delayed-grant
orderings. Retry intent is now memory-only; a reload loses selective observation
recovery, and withdrawal is the available account-wide cleanup. This does not
establish full integrated acceptance, physical-device behavior or release readiness.

### Password-reset race correction — local evidence, 2026-11-02

The current old-password in-flight regression failed before the correction.
Four private-schema PostgreSQL HTTP cases now pass across email/phone sign-in
and email/SMS reset: each forces both pre-reset credential verification and
session insertion between reset deletion and credential commit. Future-dated
sessions are revoked, old credentials are rejected and new credentials work.
The regression consumes the normal `AUTH_G1_TEST_DATABASE_URL` coverage fixture;
its explicit local URL retains the disposable-database restriction. Local auth
tests passed 122 cases with seven PostgreSQL-dependent skips; the separate four
PostgreSQL race cases passed. These are focused results, not final release or
production acceptance. The earlier dated open-race observations above remain
historical evidence of the reproduced failure.
