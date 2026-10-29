# Test Automation Status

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

| Gate                        | Command/workflow                                                                | Purpose                                                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Fast CI                     | `CI` pull-request workflow (`Repository checks` + `Navigation regression gate`) | Unit tests, typechecks, builds, docs, API contract, Compose validation, and the `@navigation` Playwright suite                                 |
| Navigation regression       | `pnpm run test:e2e:navigation` in CI; `pnpm run test:navigation` locally        | Static AST gate, gate tooling tests, shared navigation unit tests, and the `@navigation` browser suite                                         |
| Migration release safety    | `pnpm run check:migrations` and `pnpm run test:migration-safety`                | Deterministic migration-head and reversibility safety checks                                                                                   |
| Agent phase quality         | `pnpm run check:phase` in CI and Release Gate                                   | Prettier, central ESLint, Ruff, gradual Pyright, all workspace typechecks, docs, API contract, and i18n                                        |
| Self-hosted release         | GitHub `Release Gate` push-to-main workflow                                     | Parallel documentation/build, coverage, disposable PostgreSQL integration (including Auth OTP race/rollback), and blocking Playwright E2E jobs |
| Comprehensive local release | `pnpm run test:ci`                                                              | Documentation, build, coverage, disposable PostgreSQL integration (including Auth OTP race/rollback), and blocking Playwright E2E              |
| Changed-line coverage       | `pnpm run test:coverage`                                                        | Per-service floors plus 80% changed executable-line coverage                                                                                   |
| Browser smoke/regression    | `pnpm run test:e2e:blocking`                                                    | Isolated Chromium journeys excluding quarantine-tagged tests                                                                                   |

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
  zero retries for at least ten fresh disposable-stack iterations.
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

### Auth PostgreSQL coverage execution contract

Root `pnpm run test:coverage` invokes `scripts/run-auth-coverage.sh` from
`scripts/run-coverage.sh` for auth coverage. Without `TEST_DATABASE_URL`, the
launcher provisions a unique disposable Compose project using the existing
`docker-compose.test.yml` database and migration services, with an ephemeral
published DB port. It applies backend and auth migrations before running the
auth coverage suite with `AUTH_OTP_TEST_DATABASE_URL`, `AUTH_G1_TEST_DATABASE_URL`
and `SUPPORT_TEST_DATABASE_URL`. An explicitly supplied `TEST_DATABASE_URL` uses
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
