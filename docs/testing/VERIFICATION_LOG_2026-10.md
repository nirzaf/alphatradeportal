# Verification log — October 2026 local waves

> **Snapshot:** 2026-10-30
> **Status:** Point-in-time local verification evidence, not release authority
> **Documentation map:** [Documentation handbook(../README.md))

This file is the single owner for the dated local verification records that
were accumulated in [Test automation status(../TEST_AUTOMATION_STATUS.md)) and
[Project features(../PROJECT_FEATURES.md)) during the October 2026 waves.
Every entry is reproduced verbatim from its source record: it is scoped to the
candidate it names, is not release or production acceptance, and must not be
summed with overlapping cohorts. Task and requirement IDs keep the values used
by the [implementation checklist(../IMPLEMENTATION-CHECKLIST.md)),
[Access control(../ACCESS_CONTROL.md)) and
[Reporting & Sales Targets(../REPORTING_SALES_TARGETS.md)).

## Combined local wave checkpoints (2026-10-29 to 2026-10-30)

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
[Access control(../ACCESS_CONTROL.md)). Local evidence artifacts remain ignored:
`test-artifacts/group1/final-verification.json`, `candidate-source-manifest.json`
and frontend/security progress reports. Canonical evidence uses commands and
short candidate fingerprints, not machine-specific temporary links.

Production writer drain/cutover approval, verified production Recovery Point and
enforcement-compatible rollback release, physical devices and non-Chromium
engines remain **UNVERIFIED externally**. Passing local gates does not mean
production deployment or acceptance. Parent reruns documentation/static checks
after final prose reconciliation; no application-source rerun is implied by
Markdown-only edits.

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

## T043 — Immutable reviewed plans (2026-10-30)

T043 local evidence: ten isolated PostgreSQL integration checks cover actor isolation, concurrent quota, payload limit, immutable rows, expiry, plan-hash reconstruction, and migration upgrade and evidence-preserving re-upgrade. They do not establish import UI or production readiness.

## T044 — Authoritative import previews (2026-10-30)

T044 local evidence: eighteen PostgreSQL preview tests include a signed-session price-permission recheck, unchanged business data, sparse changes, category/unit checks, 5,000 rows and multiline source lines. Nine focused mapping tests exercise strict conversion and error handling. This is not full release or UI acceptance.

## T045 — Atomic reviewed-plan commit (2026-10-30)

T045 local evidence: twenty-three isolated PostgreSQL commit tests cover replay, concurrent operations, ordered stale checks, fixed-SKU collisions, create and inventory opening, per-row audit rollback, signed-session and support boundaries, expiration, status restoration, category effects and paged receipts. A wider earlier checkpoint passed 1,005 integration tests before the last focused corrections; it is not a release gate or proof for changes made afterward.

## T046 — Import mapping and review UI (2026-10-30)

T046 local evidence: all 347 Admin tests passed, including mapped fields, invalid or stale plans, duplicate-submit prevention, ambiguous outcomes, the original operation ID and hash, account/permission changes and receipt recovery. An isolated synthetic browser fixture exercised preview, interrupted commit, close/reopen, status check and identical retry at 360 CSS pixels in English, Tamil and Sinhala. A separate Chromium journey against disposable PostgreSQL, auth and API services passed two creates, one update, a deliberately dropped commit response, status recovery, exact replay and invalid duplicate rows. These observations are not production evidence. The wider phase gate is blocked by formatting in the supplied untracked specification; full release checks remain pending.

## T047 — Sparse controlled bulk-edit previews (2026-10-30)

T047 local evidence: 89 isolated PostgreSQL tests passed across the new bounded bulk previews and existing adjustment proposal/decision suite. They cover sparse price edits, unchanged rows, selection limits, omitted/invalid fields, current and revoked permissions, support access, stale versions, and inventory previews without stock or proposal writes. Fifty-five architecture/parser/mapping tests and Python type checking also passed. At that checkpoint, bulk-plan commits and UI were pending T048–T049; production/release acceptance is not established.

## T048 — Commit reviewed bulk plans through owning services (2026-10-30)

T048 local evidence: 126 isolated PostgreSQL tests passed across reviewed bulk commits, bulk previews, import commits and the existing inventory-adjustment suite. These include exact replay, competing operations, direct-proposal collisions, no stock change before independent approval, stale unit/balance/SKU rejection, missing callback and audit-failure rollback, sparse catalog/category changes, and scheduled offers with unchanged window members. Thirty-two authorization/architecture checks, the import UI regression tests, generated API contract and Python type checking also passed. T049 owns the bulk editor; no production release or full release gate is claimed.

## T049 — Bounded selection and bulk-edit confirmation UI (2026-10-30)

T049 local evidence: all 356 Admin tests, localization parity, Admin type checking, TypeScript lint, the agent gate and API contract checks passed. Two isolated browser/API/PostgreSQL journeys passed for import and catalog bulk editing. A built-in browser walkthrough using synthetic responses exercised the inventory proposal and exact retry at 360px, focus return and English/Tamil/Sinhala text. A real inventory UI-to-database browser journey and full release acceptance have not been verified. The phase gate remains blocked by formatting in the supplied untracked specification, which was not modified.

## T050 — Minimal assigned-task model and immutable history (2026-10-30)

T050 local evidence: migration 068 was applied in a disposable PostgreSQL database. Four integration checks passed for task constraints, foreign keys, immutable history/operation records and preserving evidence and permission grants across an additive migration rehearsal. Twenty schema and architecture tests, the migration-safety and documentation gates, the agent gate and Python type checking also passed. Task service, interface and production release remain pending.

## T051 — Permission-scoped task creation, reassignment and reads (2026-10-30)

T051 local evidence: ten isolated PostgreSQL API tests passed for manager delegation, own-task isolation, eligibility, minimal picker data, exact actor-bound replay, conflicts, session/permission revocation while waiting and audit rollback. Sixty schema, architecture and policy tests, the generated API contract, agent gate and Python type checking passed. Task UI, state transitions and release acceptance remain pending.

## T052 — Delegation and assigned-task detail UI (2026-10-30)

T052 local evidence: all 366 Admin tests, Admin type checking, localization and shared access checks passed. A disposable browser/API/PostgreSQL journey verified task creation, exact replay after a dropped response, saved data and a conflicting edit at 360px. A separate built-in browser walkthrough with synthetic responses covered EN/TA/SI, focus and reflow. No production or full release acceptance is claimed.

## T053 — a 22-test disposable PostgreSQL wave passed (2026-10-30)

T053 local evidence: a 22-test disposable PostgreSQL wave passed across task schema, delegation and transitions. It covers state ownership, reassign/complete races, replay after later changes and revocation, no-op audit suppression, independent reopening and transactional audit failure. Seventy-seven schema, state-machine, architecture and policy tests, generated API contract checks and Python type checking passed.

## T054 — a 23-test disposable PostgreSQL task wave (2026-10-30)

T054 local evidence: a 23-test disposable PostgreSQL task wave, 17 focused Admin tests, Admin type checking, localization and lint checks passed. An isolated Chromium/API/PostgreSQL journey at 360px exercised completion and reopening; a synthetic built-in browser walkthrough checked conflict and cancellation focus plus English, Tamil and Sinhala dialogs. These results do not establish full release or production acceptance.

## T055 — 27 disposable PostgreSQL task tests and (2026-10-30)

T055 local evidence: 27 disposable PostgreSQL task tests and 29 focused validation tests passed. Context foreign keys reject invalid references and protect linked records, while normal product/location archive preserves links.

## T056 — 35 disposable PostgreSQL task tests and (2026-10-30)

T056 local evidence: 35 disposable PostgreSQL task tests and 68 focused schema, architecture and policy tests passed. Context tests cover revocation while waiting, redaction, reassignment, mismatch, exact replay and retained audit; generated API contract and Python type checks passed. Context UI and production acceptance remain pending.

## Local catalog plan persistence (T043)

Revision 067 adds bounded actor-owned reviewed-plan storage with immutable rows and retained committed evidence. This is local source only: preview and commit endpoints are not implemented by T043. Revision 067 does not remove the earlier inventory migration Recovery Point and writer-fencing requirements.

The local T044–T046 candidate adds an authorized, actor-owned import preview and paged plan read. Mapping is explicit; parsing and review do not mutate catalog or inventory. The Admin dialog presents the actual server preview, requires explicit confirmation, and retains an uncertain operation in the current authenticated session so its status can be checked and the same operation retried. Stock corrections and image changes remain in their respective workflows. Production rollout and full release validation remain pending.

The local T047–T049 candidate adds explicit selection and reviewed commit for sparse catalog edits or inventory adjustment proposals. It preserves omitted fields, reports only actual catalog differences, rechecks field permissions, and labels inventory submissions as pending approval. Inventory preview and submission share the owning service's version and conservation validation; submission creates one plan-linked proposal and does not change stock. An independent operator must approve it. The Admin editor retains exact uncertain-operation recovery within the current authenticated session and clears selection when authority changes. Production rollout remains pending.
