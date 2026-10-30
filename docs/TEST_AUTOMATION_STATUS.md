# Test Automation Status

The dated October 2026 local wave checkpoints live in the
[Verification log — October 2026](./testing/VERIFICATION_LOG_2026-10.md).
This document records the executable gates and the operational boundary that
remain current.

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

## Dated local verification records

The dated local verification records below were moved verbatim, with their IDs
and scope labels, to the
[Verification log — October 2026](./testing/VERIFICATION_LOG_2026-10.md).
Each entry is local evidence for the candidate named in its heading; none of it
is production, device or release acceptance.

- Group 1 final local verification — 2026-10-29 — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#group-1-final-local-verification--2026-10-29).
- Proxy trust verification — 2026-10-24 — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#proxy-trust-verification--2026-10-24).
- Super Admin cockpit implementation verification — 2026-10-20 — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#super-admin-cockpit-implementation-verification--2026-10-20).
- Catalog Staff management implementation verification — 2026-10-21 — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#catalog-staff-management-implementation-verification--2026-10-21).
- Notification panel hardening verification — 2026-10-21 — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#notification-panel-hardening-verification--2026-10-21).
- Project-wide audit remediation verification — 2026-10-23 — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#project-wide-audit-remediation-verification--2026-10-23).
- Super Admin notification ownership verification — 2026-10-23 — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#super-admin-notification-ownership-verification--2026-10-23).
- Local inventory availability verification (T016, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-inventory-availability-verification-t016-2026-10-30).
- Local inventory read-model verification (T017, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-inventory-read-model-verification-t017-2026-10-30).
- Local inventory quantity/history UI (T018, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-inventory-quantityhistory-ui-t018-2026-10-30).
- Local adjustment proposal persistence (T019, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-adjustment-proposal-persistence-t019-2026-10-30).
- Local independent adjustment decisions (T020, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-independent-adjustment-decisions-t020-2026-10-30).
- Local adjustment interface (T021, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-adjustment-interface-t021-2026-10-30).
- Local count persistence (T022, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-count-persistence-t022-2026-10-30).
- Local count creation/record/submission APIs (T023, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-count-creationrecordsubmission-apis-t023-2026-10-30).
- Local count application and C05 correction (T024, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-count-application-and-c05-correction-t024-2026-10-30).
- Local count-entry/review acceptance (T025, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-count-entryreview-acceptance-t025-2026-10-30).
- Local physical-return storage (T026, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-physical-return-storage-t026-2026-10-30).
- Local bounded return authorization (T027, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-bounded-return-authorization-t027-2026-10-30).
- Local actual quarantine receiving (T028, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-actual-quarantine-receiving-t028-2026-10-30).
- Local return inspection and closure (T029, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-return-inspection-and-closure-t029-2026-10-30).
- Local physical-return operator interface (T030, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-physical-return-operator-interface-t030-2026-10-30).
- Local commercial-category persistence (T031, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-commercial-category-persistence-t031-2026-10-30).
- Local commercial-category definitions (T032, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-commercial-category-definitions-t032-2026-10-30).
- Local buyer pricing-category assignment (T033, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-buyer-pricing-category-assignment-t033-2026-10-30).
- Local commercial category controls (T034, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-commercial-category-controls-t034-2026-10-30).
- Local contextual band persistence (T035, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-contextual-band-persistence-t035-2026-10-30).
- Local rule management and commercial fencing (T036, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-rule-management-and-commercial-fencing-t036-2026-10-30).
- Local deterministic contextual resolver (T037, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-deterministic-contextual-resolver-t037-2026-10-30).
- Local contextual catalog surfaces (T038, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-contextual-catalog-surfaces-t038-2026-10-30).
- Local quantity-aware quote and checkout (T039, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-quantity-aware-quote-and-checkout-t039-2026-10-30).
- Local Buyer quantity quote review (T040, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-buyer-quantity-quote-review-t040-2026-10-30).
- Local workbook dependency boundary (T041, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-workbook-dependency-boundary-t041-2026-10-30).
- Local bounded catalog file decoder (T042, 2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-bounded-catalog-file-decoder-t042-2026-10-30).
- T043 — Immutable reviewed plans (2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#t043--immutable-reviewed-plans-2026-10-30).
- T044 — Authoritative import previews (2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#t044--authoritative-import-previews-2026-10-30).
- T045 — Atomic reviewed-plan commit (2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#t045--atomic-reviewed-plan-commit-2026-10-30).
- T046 — Import mapping and review UI (2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#t046--import-mapping-and-review-ui-2026-10-30).
- T047 — Sparse controlled bulk-edit previews (2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#t047--sparse-controlled-bulk-edit-previews-2026-10-30).
- T048 — Commit reviewed bulk plans through owning services (2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#t048--commit-reviewed-bulk-plans-through-owning-services-2026-10-30).
- T049 — Bounded selection and bulk-edit confirmation UI (2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#t049--bounded-selection-and-bulk-edit-confirmation-ui-2026-10-30).
- T050 — Minimal assigned-task model and immutable history (2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#t050--minimal-assigned-task-model-and-immutable-history-2026-10-30).
- T051 — Permission-scoped task creation, reassignment and reads (2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#t051--permission-scoped-task-creation-reassignment-and-reads-2026-10-30).
- T052 — Delegation and assigned-task detail UI (2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#t052--delegation-and-assigned-task-detail-ui-2026-10-30).
- T053 — a 22-test disposable PostgreSQL wave passed (2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#t053--a-22-test-disposable-postgresql-wave-passed-2026-10-30).
- T054 — a 23-test disposable PostgreSQL task wave (2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#t054--a-23-test-disposable-postgresql-task-wave-2026-10-30).
- T055 — 27 disposable PostgreSQL task tests and (2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#t055--27-disposable-postgresql-task-tests-and-2026-10-30).
- T056 — 35 disposable PostgreSQL task tests and (2026-10-30) — Verified locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#t056--35-disposable-postgresql-task-tests-and-2026-10-30).
- Local catalog plan persistence (T043) and the T044–T049 catalog and internal-task candidates — Implemented locally: [verification log](./testing/VERIFICATION_LOG_2026-10.md#local-catalog-plan-persistence-t043).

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
