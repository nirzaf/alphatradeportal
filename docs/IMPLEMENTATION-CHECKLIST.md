# AlphaTradeCentre — Feature Requirements & Implementation Checklist

Product scope and evidence register | Current codebase/release update: 7 November 2026; earlier audits remain dated history

A checked requirement means the requested implementation is complete and its
stated local verification scope has supporting code and executed evidence. It
does not certify every acceptance variant, production deployment, physical device
or browser engine. The latest status and verification record is immediately below;
older audits and release records retain their original evidence scope.

## Current codebase and release status — 7 November 2026

**Source:** At audit start, the clean `main` worktree, `HEAD` and `origin/main`
matched `0a2c2ad6f0a3f5201bb35be626d99416f657b3fc`; the repository migration
head is `076_coordinated_pwa_updates`. This update supersedes the 6 November audit below
for current source and release facts. It does not rewrite that audit's dated
inventory, restore, privacy-review or acceptance observations.

**Implementation update:** commit `61ae3e81fea4e5f150ce56133d52a95e07159b25`
adds coordinated PWA updates across Buyer, Admin and Super Admin: release-bound
identity, a compact dismissible update notice, authenticated user-and-portal
update intent, notification-stream/REST discovery, worker readiness barriers,
write quiescence and post-reload identity checks. Migration 076 adds the
self-scoped update-intent table. Corrective commit
`0a2c2ad6f0a3f5201bb35be626d99416f657b3fc` passes deployment generation into the
API health response and allows legacy generation metadata only during automatic
rollback health checks.

| Verification           | Result                                                                                                                                                                                                                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local phase gate       | `pnpm run check:phase` passed; log: `/tmp/alphatrade-pending-20261107-check-phase.log`.                                                                                                                                                                                             |
| Exact-SHA Release Gate | [Run 42339528203](https://github.com/nirzaf/alphatradeportal/actions/runs/42339528203) passed all four required jobs: coverage/changed-line gate, PostgreSQL integration, release quality/build and blocking Playwright. Candidate SHA: `0a2c2ad6f0a3f5201bb35be626d99416f657b3fc`. |
| Production CD          | [Run 42343612760](https://github.com/nirzaf/alphatradeportal/actions/runs/42343612760), attempt 2, succeeded for the same SHA. Attempt 1 stopped before activation on a Docker Hub 502 while pulling a pinned image; the normal workflow retry succeeded.                           |
| Live readiness         | Both `/api/health/ready` and `/api/v1/health/ready` returned `ready`, database/auth `ok`, release `0a2c2ad6f0a3f5201bb35be626d99416f657b3fc`, and deployment generation `42343612760-2` at verification. Buyer, www, Admin and Super Admin roots returned HTTP 200.                 |

The successful Production CD release checkpoint recorded Recovery Point
`RP-20261107-054859`, manifest SHA-256
`e030e961d03b637ebc910bb54031937c2f1f23a160a0e847d50e04d2e956f7af`, and 8,518
objects. Media-reference verification passed for 6,795 references / 3,293
objects, and three Recovery Point metadata records were preserved. This is
release-checkpoint evidence, not an independently restored production-origin
archive. By this update the point was older than the operator's 90-minute
qualification window, so it was not used as rehearsal or activation evidence.

`pnpm run test:ci` exited 0; log: `/tmp/alphatrade-pending-20261107-test-ci.log`.
Both PostgreSQL runs passed 1,608 tests (coverage run: 70.00% lines / 45.82%
branches); auth-service unit and PostgreSQL suites passed 153 and 59 tests.
Buyer/Admin/Super Admin/shared frontend suites passed 321/445/102/342 tests,
the built-PWA suite passed 18, and blocking Playwright passed 222. One opt-in
authenticated Buyer PWA Playwright case was skipped and is not counted as a
pass. The aggregate reported one external Python deprecation warning. The
separate `pnpm run check:phase` exited 0. Physical-device,
assistive-technology and non-Chromium acceptance remain unverified.

| Open scope                        | Current disposition and next completion evidence                                                                                                                                                                                                                                                                                                           |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G3-07 / ATC-INV-01, -02, -05, -06 | Crossing and delivery code is implemented. Inventory activation, approved opening/location configuration, the complete 15-scenario host qualification, independent qualification and live-alert acceptance remain incomplete. No production inventory was read or changed in this update.                                                                  |
| G5-05 / ATC-WH-02                 | The owner has no receiver and directed delivery to remain disabled. Keep the Super Admin setting preparatory; do not add or enable a production sender until a receiver and protocol are approved.                                                                                                                                                         |
| G7-06 / ATC-PRV-02, -03           | First-party attribution is implemented. Production-derived isolated restore, independent privacy review and authenticated production acceptance remain open.                                                                                                                                                                                               |
| G9-01 through G9-03               | Accountable-owner sign-offs, independent review, and physical-device/assistive-technology acceptance remain open.                                                                                                                                                                                                                                          |
| G9-04 / ATC-QA-01                 | Exact-SHA hosted coverage, PostgreSQL, quality/build and blocking Playwright jobs passed. Additional acceptance variants are still outstanding; the older 6 November “rerunning” status is historical.                                                                                                                                                     |
| G9-05 / ATC-REL-01, -02           | Ordinary deployment is complete and live-verified. Disposable tests now verify the normal-CD prepared-plan/active-marker guard and synthetic interruption/restart behavior. Full candidate-specific interruption/recovery qualification and inventory-controlled activation remain open; do not interpret the older “no release performed” row as current. |

**Disposable host-capability rehearsal — 7 November 2026:** A separate LXD
project hosted an Ubuntu 24.04 VM with systemd 255 and Docker 29.7.1 / API
1.55. On synthetic PostgreSQL 18.4 data, a systemd service's control group
terminated its child; stopping Docker during an uncommitted write caused the
writer to exit and PostgreSQL rolled the transaction back; a custom-format dump
restored with the expected row count; Docker restart and a full guest reboot
restored the `unless-stopped` database container. A guard-only harness invoked
the repository's actual `deploy-commit` script with a prepared plan and no active
marker, then with a root-owned active marker: the first passed the guard barrier,
the second exited 1 before deployment staging. These results are recorded in
`/tmp/alphatrade-host-capability-rehearsal-20261107.txt` (SHA-256
`b3f505a69213f77d49e5f797a862b4b75ddfd4624c11d6f789462f4cdeb4a406`). They are
synthetic host-capability tests, not a qualification bundle: the exact inventory
operator and its systemd template were not installed or exercised; compatible
fallback restore, exact activation resume, unknown-writer rejection, operator
lock contention, full service restoration/readiness and all fifteen ordered
scenarios were not demonstrated. No independent review or production data was
used.

**Current disposition:** G8-04's coordinated update implementation is deployed.
The exact-source release and live health checks do not qualify inventory opening
or activation, independently restored production-origin data, independent privacy
review, or every business acceptance scenario. The release Recovery Point above
was not restored for this update and is stale for the operator's rehearsal
freshness requirement. No inventory opening or webhook-delivery change was part
of this release; webhook delivery remains disabled. The 6 November
acceptance ledger below is the last recorded inventory/privacy/reviewer snapshot;
those operational facts were not re-read for this documentation update.

The checklist currently records **43 checked requirements out of 51, eight open
parent requirements** (G3-07, G5-05, G7-06 and G9-01 through G9-05), plus six
separately gated external subfeatures. The G8-04 application implementation and
ordinary release are complete; physical-device acceptance remains separate.
The Admin CSV export is implemented, while Excel/Google Sheets import and CSV
re-save protection remain unverified acceptance variants.

**Neon mirror:** schema alignment and publisher requalification remain unresolved
or unverified. The earlier “paused pending DDL alignment” statement is a dated
observation, not a current live-state check. Do not resume the publisher or
describe it as healthy without a fresh read-only status check and the separately
approved alignment/requalification procedure.

**Earlier verified Group 1 snapshot (historical baseline):** existing `main`, baseline `fad70ddc`, application
fingerprint `f28870ef9388`; final source `b22df2c67492` differs only by a post-CI
rollback-guard test independently covered by 67 passing policy/migration tests.
`E2E_RETRIES=0 pnpm run test:ci` and `pnpm run check:phase` both EXIT 0: 1,469
backend units, 249 backend PG, 55 auth PG, 209 Chromium browser, 15 built PWA,
88% changed-line coverage. Native 21 zero-retry browser cases also passed.
All 60 tasks and exact test pointers are in [Access control](./ACCESS_CONTROL.md).

**Historical Group 2 pre-commit review:** then-current `main` at `028fd62c00b21744d53846d0798471d72ba1dc27`
plus the then-uncommitted Group 2 changes; no commit or deployment in that review. Historical regression
evidence is the passing full `pnpm run test:ci` v2 pre-recovery-patch snapshot
(`/tmp/atc-group2-ci-final-v2.log`): 1,581 backend units, 371 PG, 55 auth PG,
Buyer 178/Admin 231/Super Admin 102/shared 295, auth coverage 143, 210 zero-retry
browser cases and 15 built PWA scenarios; changed-line coverage 82%.

**Historical final frontend recovery patch:** that reviewed source retains the sealed target body
and operation ID across an ambiguous outcome and close/reopen. Source and regression
review confirms 28 focused passes, final Admin coverage 234 tests (84.96% lines,
75.39% branches), final phase/full build PASS and refreshed changed-line coverage
84% (3,583 lines, 539 missing; floor 80%). Logs: `/tmp/atc-group2-admin-coverage-final.log`,
`/tmp/atc-group2-final-ui-gates.log`, `/tmp/atc-group2-changed-coverage-final.log`.
The final fresh-image blocking cohort passed all 210 tests in 5.8m with zero
retries; built PWA passed 15 in 33s. Recovery test 81 passed 8.7s with real target
commit, aborted response and exact body/UUID retry returning replayed=true and the
same target ID. AC-G2-065/G2-037 are verified within that local scope.
These are composite snapshots; no same-source final full-CI claim is made. Backend
and API contracts are unchanged by the recovery patch.

Concurrent documentation/rule renames and tooling changes were preserved.
The earlier tree’s agent/docs gates passed after normalization; application evidence is
scoped to the snapshots above. No commit or deployment was performed by that earlier documentation review.

**Acceptance boundary:** prior release authorization is separate from verified execution.
The PWA release above is confirmed for its exact source SHA and its CD checkpoint
recorded a verified Recovery Point; neither establishes production cutover for
inventory, independent restore qualification or enforcement-compatible rollback
for high-risk operations.
This documentation release does not include inventory activation, production
inventory mutation or webhook delivery. Physical devices and non-Chromium
acceptance remain unverified.

## Historical atomic-spec audit — 6 November 2026

**Scope:** the current `main` worktree is based on `109ed398720291f2ee234a6c9acfb565e3606a32`,
matching `origin/main` at task start; source migration head is `075_meta_facebook_publishing`.
The candidate is uncommitted and locally verified only. The attached specification's
confirmation codeword for irreversible actions was not supplied, so no commit, push,
merge, deployment, production setting/data change or restore was performed. Production
state was not re-read in this pass. The order-webhook sender remains disabled, the
co-located `l4l` project was untouched, and no root-level screenshot files are present.

| Story      | Status              | Verified local work and remaining boundary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ATC-00     | implemented         | Main/origin baseline and migration head recorded; 21 atomic stories have individual status below. Final working-tree file list and binary-diff fingerprint are in `.test-artifacts/local-verification-20261106.txt` (ignored local evidence).                                                                                                                                                                                                                                                                                                                                        |
| ATC-RP-01  | partially verified  | Release-bound scope, freshness, report ordering, manifest identity, collision handling and release consumers were hardened in `scripts/record-recovery-point.py`, `scripts/verify-rustfs-backup.sh`, `scripts/verify-production-media-references.sh`, `scripts/verify-media-references.py`, `scripts/recovery-controlled-release.sh`, `scripts/neon-mirror-publisher.py` and `scripts/create-release-recovery-point.sh`; 467 focused tests passed. A matching manifest/report lineage is not proof of a transaction-consistent DB/media point or a valid production archive restore. |
| ATC-RP-02  | partially verified  | `pnpm run test:operational` restored an isolated synthetic DB/media fixture at schema 075. The privacy rehearsal performs a real custom-format `pg_dump`/`pg_restore` inside a new internal Docker fixture and passed one purge/session test plus 56 attribution tests; archive SHA-256 is captured in the verification artifact. No production-origin archive, independent restore qualification or operator sign-off was available.                                                                                                                                                |
| ATC-INV-01 | partially verified  | `inventory_require_qualification` now validates the exact staged plan, Recovery Point bytes/freshness, current operator/tool/systemd/host identities, fifteen hashed rehearsal logs, a distinct reviewer record, active supervisor and immutable validation receipt. Focused operator tests cover valid fixture shape and rejection cases. No real positive rehearsal bundle or independent reviewer evidence exists, so the verifier still rejects this operation.                                                                                                                  |
| ATC-INV-02 | blocked_operational | No disposable host-equivalent VM is available. The shared VM runs systemd 255 and Docker 29.1.3/API 1.52, lacks QEMU, systemd-nspawn and an active LXD/Incus service, and was not used for destructive systemd/Docker/reboot tests. The candidate unit is not installed or production-qualified.                                                                                                                                                                                                                                                                                     |
| ATC-INV-03 | already implemented | Original-plan exact-once opening, resume and reconciliation remain in `scripts/initialize_inventory_ledger.py` and `backend/app/modules/inventory/bootstrap.py`; PostgreSQL integration and operator/preflight suites passed. No opening was started.                                                                                                                                                                                                                                                                                                                                |
| ATC-INV-04 | already implemented | Operator-only enablement and `INVENTORY_ACTIVATION_REQUIRED` settings guard remain in `backend/app/modules/administration/router.py` and runtime settings; full PostgreSQL and authorization suites passed. Inventory remains disabled.                                                                                                                                                                                                                                                                                                                                              |
| ATC-INV-05 | blocked_external    | `AlphaHOStore`, threshold 5 and `admin@alphatradecentre.com` were previously nominated but are not applied. Current production rows, approved opening balances, recipient eligibility and independent review must be re-observed and approved before activation.                                                                                                                                                                                                                                                                                                                     |
| ATC-INV-06 | partially verified  | Crossing, re-arm, rollback, delivery eligibility and Admin authorization are covered by 64 focused low-stock/webhook/attribution tests and the PostgreSQL/browser suites. No real production alert was triggered or accepted.                                                                                                                                                                                                                                                                                                                                                        |
| ATC-PRV-01 | already implemented | Explicit consent, scoped attribution, withdrawal and aggregate-only behavior were source-checked; the PostgreSQL attribution suite and current Buyer/Admin browser coverage passed. No Meta Insights ingestion is claimed.                                                                                                                                                                                                                                                                                                                                                           |
| ATC-PRV-02 | partially verified  | The synthetic privacy harness restores an actual `pg_dump` into a fresh disposable database before purge tests; old proofs fail, seeded business rows survive, and session checks run. A production-derived restored copy, independent reviewer and separately operated restore procedure remain unqualified.                                                                                                                                                                                                                                                                        |
| ATC-PRV-03 | partially verified  | Current-source PostgreSQL, browser promotion/consent journeys and privacy rehearsal pass locally. Authenticated production acceptance and independent restored-copy privacy review remain open.                                                                                                                                                                                                                                                                                                                                                                                      |
| ATC-WH-01  | already implemented | Production sending fails closed; test-only signing/identity/retry transport and receiver prerequisites are documented and covered by 64 focused and full PostgreSQL tests.                                                                                                                                                                                                                                                                                                                                                                                                           |
| ATC-WH-02  | blocked_external    | The owner reports no receiver and requested disabled, Super Admin-configurable preparation. No destination, delivery adapter or production sender was enabled.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ATC-ACC-01 | partially verified  | This dated register records the known nominations and missing sign-offs below. Formal accountable-owner acceptance and an independently completed review are not evidenced.                                                                                                                                                                                                                                                                                                                                                                                                          |
| ATC-ACC-02 | partially verified  | Local authorization, transaction, stale-session, inventory and privacy tests pass. Independent restore qualification and authorized cross-feature production acceptance remain pending.                                                                                                                                                                                                                                                                                                                                                                                              |
| ATC-ACC-03 | partially verified  | EN/Tamil/Sinhala parity and browser keyboard/responsive coverage pass. The physical-device and assistive-technology protocol below is pending execution; emulation is not physical acceptance.                                                                                                                                                                                                                                                                                                                                                                                       |
| ATC-QA-01  | partially verified  | Final `check:phase` and `test:ci` are being rerun after the qualification verifier change; the final artifact records their actual exit codes, counts, skips, hashes and any failures. Prior focused recovery/privacy suites, operational restore and opt-in PWA journey passed; synthetic qualification contract tests are not host evidence.                                                                                                                                                                                                                                       |
| ATC-REL-01 | partially verified  | Existing migration/deployment policy tests verify that preparation does not create the blocking activation marker and an active marker blocks automatic CD. A disposable end-to-end CD rehearsal was not run because no isolated VM/Docker-29.7.1 environment is available; production locks/fallback were not queried.                                                                                                                                                                                                                                                              |
| ATC-REL-02 | blocked_operational | The required codeword and current production Recovery Point/fence/rollback evidence are absent. No production release action was performed.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ATC-DOC-01 | implemented         | API, OpenAPI/shared types, deployment, reliability, feature and checklist claims are updated and checked against executed evidence; documentation gate results are in the verification artifact.                                                                                                                                                                                                                                                                                                                                                                                     |

### Acceptance ledger captured 6 November 2026

| Scope                   | Nominated business contact                                                                                        | Independent reviewer                                                                            | Decision / next action                                                                                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| G3-07 inventory         | `superadmin@example.com` (Super Admin contact supplied; formal business accountability not verified)              | `admin@alphatradecentre.com` was nominated; independence and completed review are not evidenced | Pending approval of current production locations/balances, threshold and recipients; refresh read-only inventory and obtain independent review before any opening. |
| G7-06 privacy / restore | `superadmin@example.com` (contact supplied; formal sign-off not recorded)                                         | `admin@alphatradecentre.com` was nominated; no independent review record supplied               | Pending review of a production-derived isolated restore, privacy reset and session reconciliation.                                                                 |
| G9-01..05 acceptance    | `superadmin@example.com` is the supplied contact; accountable ownership and acceptance decisions are not recorded | `admin@alphatradecentre.com` is the nominated reviewer; independence/sign-off remain unverified | Obtain named accountability, signed feature decisions, restore/device evidence and release-window acceptance.                                                      |
| G5-05 webhook           | No receiver or delivery owner selected; owner says no receiving application exists                                | Not applicable while deferred                                                                   | Keep sender disabled; revisit only after an approved receiver and signing/operations agreement exist.                                                              |

### Physical-device and assistive-technology protocol — pending

No real-device or assistive-technology session was executed. Record device/model, OS,
browser/version, assistive technology, tester, date, test account/environment, journey,
result, defect IDs and evidence for Buyer catalog/order/consent/PWA flows, Admin
inventory/low-stock/marketing flows, and Super Admin settings/recovery flows. Include
keyboard-only focus/escape/return, screen-reader labels and announcements, zoom,
reduced motion, 320–390px layouts, loading/error recovery and the required physical
iOS/Safari/VoiceOver and Android/Chrome/TalkBack combinations. Browser emulation remains
local coverage, not device acceptance.

**Parent requirements:** G3-07, G5-05, G7-06 and G9-01..05 remain open until their
production, owner, independent-review and physical-acceptance conditions are actually
met. The six external capabilities remain independently gated. This status record
supersedes older test-status summaries below, but does not rewrite their historical
production observations.

**Historical source-reviewed totals at `509cff17`:** 20 completed implementations in their stated local
scope, 20 Partial, 10 Missing and 1 Unverified (51 requirements). These totals are
superseded by the current implementation audit above and the updated requirement
rows below. All six Group 1 and five Group 2 implementations are checked. The PWA update/data-protection item
is now checked from current source and 15 executed built scenarios; the remaining
Groups 3–8 gaps were rechecked rather than blanket carried forward.

**Fresh roadmap audit — 29 October 2026:** fetched `origin/main` and confirmed
`main` / HEAD / `origin/main` at `509cff17b5450c1f78e2dd39f1724cb141567b3d`
(migration head `060_sales_reporting_targets`). Group 2 is committed, including
`94e9f46a`; the pre-commit wording below is historical evidence only. This audit
read instructions, owning documents, implementations, schemas/migrations, API and
generated contracts, test sources and exact-SHA GitHub results. Source inspection
is **Verified** only for the described code behavior; missing-path conclusions
combine searches of models, registration, routes, contracts, UI and tests. Proposed
work and gates are **Recommendation**; runtime consequences not exercised here
are **Inference**, not new passing tests. No application/DB/browser suites or
production checks are executed for this documentation-only change.

Authority: migrations and runtime behavior, then API contracts and relevant tests,
then current owning documentation; historical reports cannot override current
source. All original checked items were re-evaluated against their owning source
and retained within their stated evidence scope, not promoted to production-ready.
Two pre-existing release-tool edits are preserved and excluded from this audit’s
exact-commit CI claims. That documentation-only audit edited only this checklist.
The subsequent T001–T057 implementation is recorded below.

**Historical implementation audit — 30 October 2026:** application source `b1ad4313`
(pushed to `origin/main`) implements the T001–T057 wave locally. This review checks
13 additional requirements — G3-01, G3-02, G3-03, G3-04, G3-08, G4-02, G4-03,
G4-06, G4-07, G5-01, G6-01, G6-02 and G6-03 — bringing the current register to
**34 checked, 12 Partial, 4 Missing and 1 Unverified** of 51. T058–T060 have
subsequent focused local verification; T061 has also passed its scoped contract checks and T062 remains open. Checked items are local implementation and focused-evidence claims;
whole-wave activation, authenticated end-to-end acceptance, full CI and production
deployment remain separate gates.

**Checklist update — 2 November 2026:** this register records 43 checked and eight
unchecked requirements after the locally verified manual promotion handoff fix.
Checked status remains limited to each item's stated evidence. GitHub's Release
Gate passed all four jobs for `4a569ae13dcc62598d33495380cbb2d18668b04c`, but
the subsequent Production CD run failed because a recovery-controlled activation
was pending root review. This observation predates the current handoff changes and
is not proof of a production deployment or of the current local candidate.

## Historical release record — 3 November 2026

**Released and live-verified:** application `6349fcf511b4f786ece952e4c96e712bd9cdb7c5`
was pushed to `main` and activated at 21:13:43 UTC on 2 November (00:13:43 Qatar,
3 November). It includes the Update now explanation/disabled-state correction,
selected eligible Admin low-stock emails, immutable worker source, Loki HTTP
health-tool mounts and bounded gateway startup verification. Exact clean-candidate
`check:phase` and `test:ci` passed: 2,601 backend unit tests, PostgreSQL integration,
auth coverage, 16 built-PWA scenarios and 219 blocking browser tests; one opt-in
browser case was skipped. These are local exact-candidate results. Redundant
hosted Release Gate run `41526112557` was cancelled after direct activation;
it must not be described as a passing hosted gate. Automatic Production CD was
restored after required hosted jobs became terminal-cancelled, preventing a
second deployment. The worktree and remote `main` matched the released SHA.

Live verification at 21:18:59 UTC found Buyer/Admin/Super Admin HTTPS 200 and
candidate application HTML (Cloudflare adds its analytics script to some public
responses; origin index bytes matched exactly). API readiness reported the exact
release, JWKS returned 200 and unauthenticated Admin orders returned 401. The
application, auth, database, Loki and Vector were healthy; all three worker groups
advanced over 30 seconds with matching candidate images and zero restarts.
Products/orders remained 2,090/3. The pending activation marker was absent and
both deployment locks were available. Authenticated production business flows
were not exercised by these smoke checks.

Schema remains `074_promotion_attribution`; this application release ran no
Alembic or auth migration. The preceding `78e36f648e7ba71b19a45e532b326e0dc69ec6ea`
release completed all 16 ordered 059–074 checkpoints with qualified recovery and
writer fencing. It is retained as the quick application rollback target,
separate from prechange Recovery Point `RP-20261102-205357` and verified
postrelease point `RP-20261102-211921`. Both points bind to schema 074; the latter
binds to application `6349fcf`. Recovery remains forward-only: no operational
production database restore is claimed. Before an older notification worker
rollback, retain the guarded worker or fence/reconcile queued `staff-low-stock`
mail so current recipient eligibility remains enforced.

## Production baseline and Meta readiness — 5 November 2026

Before the pending code release, the public API readiness check returned `ready` at 03:37:35 UTC and reported
release `cc5ea9b3fc47c7c150619d30f8825c407ac78e02`; database and auth checks were
healthy. Release evidence records migration 075 and verified Recovery Point
`RP-20261104-221353`. This check does not verify production secret values or an
authenticated Facebook publishing journey.

The Meta app (`1163315516349201`) has the production OAuth callback and privacy,
terms, and data-deletion URLs configured. It remains in `dev_mode`, which allows
permission use only by app-role users. Meta's App Review dashboard says Not
submitted, and `pages_manage_posts` is absent from its new-request list. Business
verification is incomplete and the app contact email is unverified. The
DevTools `requirements` response says a prior submission is in review, but the
dashboard and separate status/history reads show no submission; treat that
requirements result as inconsistent. This release exposes Page connection
controls without promotion selection, while publishing still requires an
approved revision and explicit confirmation. No production Page connection or
post has been verified. Tech Provider enrollment is for apps serving clients or
other business portfolios and is irreversible; it is not selected for
AlphaTrade's own-Page scope.
See [Meta App Modes](https://developers.facebook.com/documentation/development/build-and-test/app-modes)
and [Meta Marketing API use cases](https://developers.facebook.com/documentation/development/create-an-app/marketing-api-use-cases).

### Remaining work and actual prerequisites

**Production checkpoint update (3 November 2026):** application commit
`9bc1ea5932d8634f12a278f4eb2d602c73fad20b` is live and both readiness routes
reported healthy database and authentication checks. Its
[Release Gate](https://github.com/nirzaf/alphatradeportal/actions/runs/41602343662)
passed, but [Production CD](https://github.com/nirzaf/alphatradeportal/actions/runs/41609273120)
failed after activation because a verified Recovery Point was not recorded.
Subsequent checkpoint attempts also failed when media created during copying was
absent from the off-host verification. Backup timers were restored. The
previously recorded recovery evidence above is historical and does not establish
a verified Recovery Point for this application release. A restored-copy drill
and independent qualification remain open.

The later metadata record `RP-20261103-095432` names the current release and
claims `verified`, but its backup and media-reference verification reports are
from 06:28 UTC, before the 09:13 UTC release; its media copy completed at
09:42 UTC, before its 09:54 UTC database archive. It does not satisfy the
release checkpoint's freshness requirement or prove a consistent database and
media recovery point. Do not use that label as release or restore evidence.
An isolated recorder reproduction confirmed that ordinary calls without
`RECOVERY_POINT_NOT_BEFORE` can label the same stale-report pattern `verified`,
while an explicitly supplied release freshness boundary rejects it. The general
recorder path and cross-artifact consistency need correction and qualification;
the isolated reproduction does not modify production records.

The owner nominated `admin@alphatradecentre.com` as the low-stock recipient and
proposed reviewer; nomination is not evidence of a configured recipient or an
independent completed review. A read-only opening validation checked 2,090
products without stock/reservation exceptions, but production contained only
the system's virtual `UNALLOCATED` location, no initialized ledger balances,
and no low-stock thresholds. The owner requested a default `AlphaHOStore`
location and a threshold of five selling units per product. These choices have
not been applied; controlled activation and verified recovery remain required.
The existing opening command assigns balances to the protected virtual bin;
moving free balances to an `AlphaHOStore` physical bin requires the existing
versioned inventory-transfer workflow. The deployed catalog bulk editor does
not support low-stock thresholds; the local candidate adds reviewed batches of
up to 500 with `inventory.alerts.manage` checked at preview, read and commit.
Product PATCH also supports thresholds under that permission. Do not infer
physical placement or bypass version, authorization, audit, or writer-fencing
controls.
The nominated Admin account was observed active with `inventory.read`, making it
eligible for selection; no recipient was configured by that read-only check.
The production opening-plan tool was subsequently run in read-only mode: it
read the database cluster identity and produced a plan hash for 2,090 products
with zero exceptions and zero already initialized. The plan was not saved or
applied and must be regenerated and reviewed after the recovery and writer-fence
prerequisites are met; this observation does not authorize activation.
The Super Admin receiver URL setting is available; order webhook delivery remains
disabled and no production receiver has been selected.

The scheduled [Navigation Stability run](https://github.com/nirzaf/alphatradeportal/actions/runs/41612890540)
failed in WebKit because its Admin notification test reopened the menu while the
order dialog was still taking focus. A local test correction waits for and
closes that dialog before checking the unread state; the complete Chromium,
Firefox and WebKit navigation suite passed 51/51 without retries. This local
result does not change the hosted run's failure.

| Requirement            | Completed portion                                                                                                                    | Remaining acceptance or prerequisite                                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G3-07 low-stock alerts | Schema, in-app crossing/deduplication and selected eligible Admin email delivery deployed; local transaction/permission tests passed | Approved production locations/opening balances, explicit recipients and controlled inventory activation; live alert acceptance. Inventory remains disabled; no recipients are invented. |
| G5-05 webhooks         | Transactional order-event preparation and isolated test transport                                                                    | Approved receiver URL, signing/operations agreement and observed signed delivery. Owner's disabled-delivery decision remains in force.                                                  |
| G7-06 measurements     | Consented first-party attribution and privacy controls deployed, with isolated PostgreSQL/browser evidence                           | Independent privacy review, qualified restored-copy purge/session reconciliation and authenticated production acceptance. Platform Insights remains separately gated.                   |
| G9-01 scope            | Ordered tasks and measurable local scenarios documented                                                                              | Named accountable business owners and remaining formal acceptance decisions.                                                                                                            |
| G9-02 security         | Exact-candidate local permission/transaction suites and live auth-deny smoke passed                                                  | Authenticated production cross-feature acceptance and independent restore qualification. The actual sign-out regression passed in an isolated browser fixture (see below).              |
| G9-03 accessibility    | Locale parity, component keyboard/mobile and Chromium responsive suites passed                                                       | Physical devices, required non-Chromium browsers and assistive technology.                                                                                                              |
| G9-04 regression       | Exact release candidate phase/full CI passed                                                                                         | Additional acceptance variants above; later edits require their own affected verification.                                                                                              |
| G9-05 rollout          | Schema cutover, application release, live smoke, backup, lock clearance and rollback source retention verified                       | Recovery/restore and business acceptance above; ongoing monitoring is not proof of every workflow.                                                                                      |

**Additional acceptance completed locally (3 November 2026):** the real-service
Chromium promotion journey now prepares a valid consent intent, calls the actual
Better Auth `/api/auth/sign-out` endpoint, and proves the previous JWT cannot
read consent or replay the intent to opt in again (200 sign-out; 401 replay and
read). The full journey passed 1/1 without retries on disposable migrated
PostgreSQL/auth/API services. A subsequent Firefox/WebKit attempt could not
build its fixture because local Docker's build-cache filesystem became read-only;
no browser assertion ran in that attempt, so it is not a feature failure or a pass. This closes the simulated-session-deletion-only
browser gap. It does not qualify a restored database, independently review privacy
or exercise real production accounts. Source: `e2e/campaign-confirmation.spec.ts`.

**Cross-browser follow-up (3 November 2026):** the same real-service promotion
journey passed Firefox and WebKit separately on disposable PostgreSQL/auth/API
fixtures, without retries. A first WebKit run reused the Firefox database and
returned 409 at the final scheduling step after completing the sign-out checks;
the scheduling service rejects overlapping active promotion windows. The clean
database WebKit run passed. These results do not establish physical-device,
assistive-technology, restored-session or production acceptance.

The eight parent checkboxes remain open for these specific gaps. Earlier dated
statements below about unactivated migrations, unqualified source or pending
cutover are historical snapshots superseded by this release record. T062's
candidate qualification/deployment portion is complete; its device, independent
privacy/restore and business acceptance portions remain open. Feature deployment
does not authorize inventory opening or activation. Neon remains paused pending
DDL alignment; the co-located `l4l` project is out of scope.

**Isolated generic restore rehearsal (3 November 2026):** a disposable Compose
project ran the repository backup/restore script with its evidence directory
redirected to a temporary location. PostgreSQL restored at schema 074; the seeded
identity, product, order, history and audit checks passed, as did the media and
claims round trips. This is synthetic local evidence, not a production Recovery
Point or qualification of promotion-data purge, restored-session reconciliation,
or an independent operational review.

**Promotion privacy rehearsal (3 November 2026):** The isolated rehearsal
passed its simulated restore-reset test (1/1) and the PostgreSQL attribution
suite (56/56) on a new internal-network, temporary database, with no skips.
The test exercises proof invalidation and preservation of synthetic business
data. It does not qualify an operator procedure, a restored production copy,
session reconciliation, or an independent privacy or recovery review.

**Local regression run (3 November 2026):** `pnpm run test` passed on the
working tree: 2,607 non-integration backend, 319 shared, 320 Buyer, 421 Admin,
102 Super Admin and 123 auth tests. Seven PostgreSQL-dependent auth tests were
skipped by that command. This is not a replacement for the full release gate
or production acceptance.

**PostgreSQL auth verification (3 November 2026):** A separate disposable
PostgreSQL-backed auth coverage run passed 153/153 tests with no skips, including
the database-dependent cases. The run redirected its reports to a temporary
directory to preserve existing local coverage artifacts.

**Blocking browser verification (3 November 2026):** On an isolated local
candidate containing the catalog export and disabled webhook receiver setting,
the blocking workflow passed 16 PWA checks and 220 browser journeys without
retries. One opt-in authenticated PWA journey was skipped by that workflow and
then passed separately (1/1) against a built Buyer app and isolated loopback
proxies to the test auth and API services. This does not establish physical-device
or production acceptance.

**PostgreSQL integration run (3 November 2026):** The disposable pre-catalog-
export snapshot passed 1,576 backend integration tests and 59 auth integration
tests. It does not verify subsequent catalog-export changes.

**Historical Meta snapshot (2 November 2026; superseded):** WhatsApp automation is deferred by the owner. Meta discovery confirmed Alpha
Trading Co (`1146780134464360`) and AlphaTradeCentre Marketing app
`1163315516349201`; Page and Instagram use cases were added and read back. The
app was then in development mode without configured base domains or a
privacy-policy URL, and business verification was not passed. Submission allowed
is not approval. Authorized publishing assets, permissions and actual publication
remain unverified; no publication was attempted. The current evidence contains app setup, not authorized Page/Instagram asset
enumeration or a publishing-token grant.
These observations do not complete EXT-01/02 or authorize webhook delivery.

## Overall Business Objectives & Requirements Framework

The 51 requirements in the AlphaTradeCentre Implementation Checklist define the intended capabilities of the platform, showing what each feature does (purpose) and the business result it should achieve (objective). These describe intended capabilities across the full functional scope, not necessarily features already deployed to production.

### How to use this checklist

- **Start with the business outcome:** each group begins with a purpose-and-objective table describing the intended capability, not a claim of implementation or deployment.
- **Check the individual requirement:** the following evidence register gives its stable ID, checkbox, status, limitations and evidence. A checked box applies only to the stated local verification scope; an unchecked box can still have partially implemented work.
- **Plan the remaining work:** use the sequential execution register and dependency roadmap for ordering, prerequisites and acceptance gates. Roadmap counts and classifications are snapshots unless explicitly updated by later progress entries.
- **Assess release readiness separately:** historical test results and local implementation do not establish current production deployment, complete acceptance, recovery readiness or authorization to release. Consult the owning documents and current evidence before making those decisions.
- **Link to the owning document instead of restating it:** gate, suite and coverage ownership is [Test automation status](./TEST_AUTOMATION_STATUS.md); Group 1 task and acceptance evidence is owned by [Access control](./ACCESS_CONTROL.md) and Group 2 by [Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md); current product behavior and the status matrix are owned by [Project features](./PROJECT_FEATURES.md) §22.4. This checklist keeps the requirement, its stable ID, its status label and its evidence pointer.

The total is **46 functional capabilities** in Groups 1–8 plus **5 cross-cutting controls** in Group 9, for **51 checklist items**. The controls are quality and release gates, not additional customer-facing features.

### Core Business Pillars

- **Security:** Protect accounts, business data and operational permissions.
- **Operations:** Manage inventory, orders and employee tasks accurately.
- **Sales:** Make wholesale purchasing faster and pricing more flexible.
- **Growth:** Attract customers, promote products and measure conversions.
- **Reliability:** Deliver a stable, accessible and maintainable platform.

> **Ultimate objective:** Build AlphaTradeCentre into a secure, efficient wholesale commerce and business-management platform that reduces manual work, improves inventory accuracy, simplifies customer ordering and supports measurable business growth.

### Functional Capability Groups

The 51 requirements are organized into 8 functional capability domains and 1 set of cross-cutting quality controls:

1. **User Management & Access Control** (6 features) — Secure access, RBAC, server enforcement, lifecycle, security panels, audit trail.
2. **Reporting & Sales Targets** (5 features) — Dashboard KPIs, representative sales attribution, targets, progress tracking, controlled exports.
3. **Inventory & Floor-Wise Stock Management** (8 features) — Stock visibility, location hierarchy (Warehouse/Zone/Floor/Bin), ledger movements, adjustments, atomic allocation, live visibility, alerts, reconciliation.
4. **Catalog & Wholesale Ordering** (7 features) — Multi-level categories, customer categories, tiered pricing rules, rapid ordering, persistent cart, bulk imports, controlled bulk edits.
5. **Order Management & Notifications** (6 features) — Order lifecycle, admin alerts, customer updates, notification preferences, integration webhooks, order traceability.
6. **Internal Task System** (4 features) — Task delegation, business context links, status tracking, visibility & reminders.
7. **Omnichannel Marketing Hub** (6 features) — Post creator, scheduled banners, Facebook/Instagram sharing, WhatsApp campaigns, campaign approvals, marketing measurements.
8. **Progressive Web App (PWA)** (4 features) — App installability, offline read experience, safe offline restrictions, updates & data protection.
9. **Cross-Cutting Implementation & Release Checks** (5 controls) — Scope & acceptance, security & correctness, accessibility & localization, regression verification, controlled rollout.

## 1. User Management & Access Control (RBAC)

### Purpose & Business Objectives

| Feature                        | Purpose                                         | Objective                                       |
| ------------------------------ | ----------------------------------------------- | ----------------------------------------------- |
| Authentication & Sessions      | Secure user login and logout.                   | Prevent unauthorized access.                    |
| Roles & Permissions            | Control what each user can do.                  | Give users only necessary access.               |
| Server-Side Access Enforcement | Validate permissions in the backend.            | Prevent security bypasses.                      |
| User Lifecycle                 | Create, activate, suspend and deactivate users. | Manage staff access safely.                     |
| User Information Panel         | Display user roles, activity and sessions.      | Improve user visibility and accountability.     |
| Security Audit Trail           | Record sensitive user actions.                  | Support security investigations and compliance. |

### Technical Status & Evidence Register

- [x] **Authentication & sessions** — Provide secure sign-in and sign-out, session expiry, session revocation, and appropriate additional authentication controls. <!-- G1-01 -->
  - **Purpose:** Secure user login and logout.
  - **Objective:** Prevent unauthorized access.
  - **Status: Verified locally** — Live JWT/session/cutoff, OTP/elevation, safe inventory, atomic revocation and failed logout/replay behavior pass unit, real-PG and two-session browser tests (G1-027–040, 052–055).
  - **Evidence:** `backend/app/platform/auth/normal_session.py`, `auth-service/src/session-management.ts`; AUTH native/session/audit tests; E2/E4 and shared session-boundary tests in the [task register](./ACCESS_CONTROL.md).
- [x] **Roles & permissions** — Define understandable role templates; allow granular permissions or per-user exceptions only where a clear business need exists. <!-- G1-02 -->
  - **Purpose:** Control what each user can do.
  - **Objective:** Give users only necessary access.
  - **Status: Verified locally** — Finite prerequisites, explicit immutable defaults, current deny-wins evaluation, guarded assignments and role editor passed (G1-004–010, 018–025, 046–051).
  - **Evidence:** `backend/app/platform/auth/permissions.py`, `backend/app/modules/administration/access_service.py`; evaluator/SQL parity, archive/assignment and role-conflict browser tests.
- [x] **Server-side access enforcement** — Validate permissions and data scope in the backend for every sensitive operation—not only by hiding frontend controls. <!-- G1-03 -->
  - **Purpose:** Validate permissions in the backend.
  - **Objective:** Prevent security bypasses.
  - **Status: Verified locally** — Exact method inventory, fields, aggregates, invoices, notification contents/streams and mutation/revocation order pass denied/no-effect and allowed tests (G1-002, 011–019, 033, 047).
  - **Evidence:** `backend/app/platform/auth/route_policy.py`, `backend/app/modules/catalog/access.py`; independent HTTP/real-PG review and E4/E5.
- [x] **User lifecycle** — Support user invitation or creation, activation, suspension, reassignment, and safe deactivation. <!-- G1-04 -->
  - **Purpose:** Create, activate, suspend and deactivate users.
  - **Objective:** Manage staff access safely.
  - **Status: Verified locally** — Atomic sponsored provisioning/setup, truthful invitation/credential outcomes, versioned staff changes, compatible legacy SA versions and fresh-login reactivation passed (G1-025–032, 051).
  - **Evidence:** `backend/app/modules/administration/staff_service.py`, `auth-service/src/staff-management.ts`; AUTH sponsor/audit rollback, Q lifecycle/version races and E3/E4.
- [x] **User information panel** — Show assigned roles, relevant activity statistics, and active-session information to authorized users. <!-- G1-05 -->
  - **Purpose:** Display user roles, activity and sessions.
  - **Objective:** Improve user visibility and accountability.
  - **Status: Verified locally** — Scoped nullable profile/security projection, independent session/audit permissions, actor-based recorded actions and mobile/Tamil panels passed (G1-018, 034–044, 050–054).
  - **Evidence:** `backend/app/modules/administration/user_security_service.py`, shared `UserSecurityDetails.tsx`/`AccountSecurityPanel.tsx`; projection/privacy tests and E2/E4/E5.
- [x] **Security audit trail** — Record role changes, user administration, and sensitive access actions without storing secrets in logs. <!-- G1-06 -->
  - **Purpose:** Record sensitive user actions.
  - **Objective:** Support security investigations and compliance.
  - **Status: Verified locally** — Transactional business/auth-owner audit, operator/target attribution, configured/inline secret redaction and safe partial/unknown outcomes passed (G1-010, 021–024, 031–044).
  - **Evidence:** central redactor and `backend/app/modules/administration/router.py`; actual PG audit-failure rollback, sponsored auth reset and configured-secret regression tests.

## 2. Reporting & Sales Targets

Local implementation follows [Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md),
which owns D01–D12, exact metrics, 51 task dispositions and 75 acceptance scenarios.
All five implementations below are complete locally. Their cited automated and
browser scopes passed on the snapshots above; final AC-G2-065 recovery E2E
also passed in the final 210-case blocking cohort. See the owning register for individual
partially verified/external scenarios. This is not production deployment evidence.

### Purpose & Business Objectives

| Feature                      | Purpose                                    | Objective                              |
| ---------------------------- | ------------------------------------------ | -------------------------------------- |
| Business Reporting Dashboard | Display sales, orders and revenue.         | Monitor overall business performance.  |
| User-Based Sales Reports     | Track sales attributed to each employee.   | Evaluate individual sales performance. |
| Sales Target Configuration   | Assign weekly or monthly sales targets.    | Establish measurable sales goals.      |
| Target Progress              | Compare achieved sales against targets.    | Identify performance gaps.             |
| Filters & Controlled Exports | Filter reports and export authorized data. | Enable secure business analysis.       |

### Technical Status & Evidence Register

- [x] **Business reporting dashboard** — Provide a centralized view of orders, sales, revenue, and other consistently defined business KPIs. <!-- G2-01 -->
  - **Purpose:** Display sales, orders and revenue.
  - **Objective:** Monitor overall business performance.
  - **Status: Verified locally** — Existing Overview remains organization-wide commercial order value and UTC ordering activity, with a separate UTC Super Admin cockpit (G2-003, G2-004).
  - **Evidence:** `backend/app/modules/reporting/portal_router.py`, `admin-frontend/src/components/dashboard/OverviewSection.tsx`; `backend/tests/integration/test_admin_overview_reporting.py`, `backend/tests/test_cockpit.py`.
- [x] **User-based sales reports** — Report order volumes and attributed revenue by sales representative or staff member using an explicit attribution rule. <!-- G2-02 -->
  - **Purpose:** Track sales attributed to each employee.
  - **Objective:** Evaluate individual sales performance.
  - **Status: Verified locally** — Explicit captured staff attribution at order submission with pre-delivery versioned corrections, buyer default-owner assignment, separate `order_activity` and `delivered_sales` bases, and known-subtotal/coverage semantics (G2-007, 012–016, 020–022, 031–036).
  - **Evidence:** `backend/app/modules/reporting/sales_service.py`, `backend/app/modules/reporting/sales_router.py`, `backend/app/modules/buyers/sales_assignment.py`, `backend/app/modules/orders/sales_attribution.py`, `admin-frontend/src/components/dashboard/sales/SalesSection.tsx`; `backend/tests/integration/test_sales_reporting.py`, `backend/tests/integration/test_sales_attribution.py`, `e2e/sales-targets.spec.ts`.
- [x] **Sales target configuration** — Allow authorized managers to set weekly or monthly targets by user, measured in value and/or quantity. <!-- G2-03 -->
  - **Purpose:** Assign weekly or monthly sales targets.
  - **Objective:** Establish measurable sales goals.
  - **Status: Verified locally** — Versioned weekly/monthly LKR targets for eligible staff, deliberate `sales.targets.manage` capability grants, idempotent creation, and reasoned amendments/cancellation; final recovery-component tests pass 28, with real-commit/aborted-response/close-reopen/exact-retry E2E passed (test 81,8.7s) (G2-005–006, 008, 023–025, 027, 037–038).
  - **Evidence:** `backend/app/modules/reporting/sales_models.py`, `backend/app/modules/reporting/target_service.py`, `backend/app/migrations/versions/060_sales_reporting_targets.py`, `admin-frontend/src/components/dashboard/sales/TargetsTab.tsx`; `backend/tests/integration/test_sales_targets.py`, `admin-frontend/src/test/sales-editors.test.tsx`, `e2e/sales-targets.spec.ts`.
- [x] **Target progress** — Show achieved versus remaining targets, reporting periods, and clear treatment of cancellations, returns, and adjustments. <!-- G2-04 -->
  - **Purpose:** Compare achieved sales against targets.
  - **Objective:** Identify performance gaps.
  - **Status: Verified locally** — Full staff-period target scope independent of exploratory filters, exact value/base-piece progress arithmetic, append-only report adjustments/reversals restating the delivery cohort, and unknown-coverage states (G2-009, 017–019, 026, 039–040).
  - **Evidence:** `backend/app/modules/reporting/target_service.py`, `backend/app/modules/orders/sales_adjustments.py`, `backend/app/modules/orders/sales_router.py`, `admin-frontend/src/components/dashboard/sales/SalesAdjustmentsPanel.tsx`; `backend/tests/integration/test_sales_adjustments.py`, `admin-frontend/src/test/sales-ui.test.tsx`, `e2e/sales-targets.spec.ts`.
- [x] **Filters & controlled exports** — Filter by date, user, customer segment, and order status; enforce permission checks on exports. <!-- G2-05 -->
  - **Purpose:** Filter reports and export authorized data.
  - **Objective:** Enable secure business analysis.
  - **Status: Verified locally** — Bounded `Asia/Colombo` date ranges, staff/Unassigned and captured business-type segment filters, compatible status filtering, and transactional CSV export gated by `reports.export` with bounded text-cell neutralization and row/byte caps; actual Calc import retained 10 rows as text with 0 formula cells, while Excel/Google Sheets imports and CSV re-save protection remain unverified (G2-010–011, 028–030, 032, 041).
  - **Evidence:** `backend/app/modules/reporting/sales_periods.py`, `backend/app/modules/reporting/sales_export.py`, `admin-frontend/src/components/dashboard/sales/SalesControls.tsx`, `admin-frontend/src/api/sales.ts`; `backend/tests/integration/test_sales_security_review.py`, `admin-frontend/src/test/sales-api.test.ts`, `e2e/sales-targets.spec.ts`.

## 3. Inventory & Floor-Wise Stock Management

### Purpose & Business Objectives

| Feature                           | Purpose                                             | Objective                               |
| --------------------------------- | --------------------------------------------------- | --------------------------------------- |
| Inventory Visibility              | Show available, reserved and unusable stock.        | Know actual sellable quantities.        |
| Physical Location Hierarchy       | Organize stock by warehouse, zone, floor and bin.   | Locate products accurately.             |
| Stock Movement Records            | Track receipts, transfers, picks and returns.       | Maintain complete stock traceability.   |
| Stock Adjustment Tool             | Correct inventory with reasons and approvals.       | Prevent unauthorized stock changes.     |
| Concurrency-Safe Stock Allocation | Reserve stock safely during simultaneous orders.    | Prevent overselling.                    |
| Live Stock Visibility             | Refresh stock information across connected screens. | Reduce outdated inventory information.  |
| Low-Stock Alerts                  | Notify staff when stock reaches reorder thresholds. | Prevent stock shortages.                |
| Reconciliation & Audit            | Compare physical counts with system records.        | Detect and correct stock discrepancies. |

### Technical Status & Evidence Register

- [x] **Inventory visibility** — Display on-hand, available, reserved, and non-sellable stock, alongside product and stock status. <!-- G3-01 -->
  - **Purpose:** Show available, reserved and unusable stock.
  - **Objective:** Know actual sellable quantities.
  - **Status: Implemented and locally verified (T016–T018)** — Scoped Admin APIs expose on-hand, reserved, non-sellable and available quantities with selling-unit, readiness and provenance metadata. The Inventory UI adds quantity/history views and explicit receipt/transfer previews; Buyer hidden-stock and disabled-inventory semantics remain unchanged. Whole-wave activation and authenticated end-to-end acceptance remain pending.
  - **Evidence:** `backend/app/modules/inventory/read_service.py`, `read_router.py`; `backend/app/modules/catalog/models.py`, `products_router.py`; `admin-frontend/src/components/dashboard/inventory/BalancesPanel.tsx`, `MovementsPanel.tsx`; `backend/tests/integration/test_internal_inventory_reads.py`, `test_internal_stock_projection.py`; `admin-frontend/src/test/internal-inventory-ui.test.tsx`
- [x] **Physical location hierarchy** — Support configurable Warehouse → Zone → Floor → Bin locations, with quantities traceable to each location. <!-- G3-02 -->
  - **Purpose:** Organize stock by warehouse, zone, floor and bin.
  - **Objective:** Locate products accurately.
  - **Status: Implemented and locally verified (T006–T018)** — Four-level master data, bounded/scoped APIs and UI, protected virtual nodes, immutable ledger balances/allocations, reviewed legacy opening and exact per-location history are implemented. Physical receipts, transfers, picks, counts and returns use the same ledger. Legacy products stay uninitialized until reviewed opening; new products initialize atomically. Physical opening acceptance and controlled activation remain pending.
  - **Evidence:** `backend/app/modules/inventory/location_models.py`, `location_service.py`, `ledger_models.py`; `admin-frontend/src/components/dashboard/inventory/`; `backend/tests/integration/test_internal_locations.py`, `test_internal_inventory_ledger.py`, `test_internal_inventory_movements.py`
- [x] **Stock movement records** — Record receipts, transfers, picks, returns, and other movements in a traceable stock ledger. <!-- G3-03 -->
  - **Purpose:** Track receipts, transfers, picks and returns.
  - **Objective:** Maintain complete stock traceability.
  - **Status: Implemented and locally verified (T009–T030)** — The immutable ledger, deferred conservation and atomic posting primitive are complete; reviewed opening reconciliation and allocation-backed order submission/lifecycle adapters replaced the legacy counter writers. Receipts, free transfers, picks/relocations, count reconciliation, adjustments and physical-return receipt/disposition all post through the same ledger, with bounded permission-aware reads and history. Whole-wave activation and release acceptance remain pending.
  - **Evidence:** `backend/app/modules/inventory/ledger_models.py`, `ledger_service.py`, `movement_service.py`, `read_service.py`; `backend/app/modules/orders/lifecycle.py`, `picking_service.py`, `return_service.py`; `backend/tests/integration/test_internal_inventory_ledger.py`, `test_internal_inventory_movements.py`, `test_internal_inventory_order_races.py`, `test_internal_physical_returns.py`
- [x] **Stock adjustment tool** — Require reason codes for corrections (damage, audit correction, restock, etc.), with approver controls where warranted. <!-- G3-04 -->
  - **Purpose:** Correct inventory with reasons and approvals.
  - **Objective:** Prevent unauthorized stock changes.
  - **Status: Implemented and locally verified (T019–T021)** — Direct effective catalog stock edits are rejected in favor of the ledger boundary. Immutable reason-coded proposals snapshot exact unit/balance baselines; a different authorized approver applies or rejects them atomically through the posting writer, while the creator retains an explicit cancellation path. The localized proposal/review UI retains sealed draft evidence for uncertain retries. Whole-wave activation remains pending.
  - **Evidence:** `backend/app/modules/inventory/adjustment_service.py`, `adjustment_router.py`, `workflow_models.py`; `admin-frontend/src/components/dashboard/inventory/AdjustmentDialog.tsx`, `AdjustmentReview.tsx`; `backend/tests/integration/test_internal_inventory_adjustments.py`; `admin-frontend/src/test/internal-adjustments.test.tsx`
- [x] **Concurrency-safe stock allocation** — Reserve, release, and deduct inventory atomically so simultaneous orders cannot oversell stock. <!-- G3-05 -->
  - **Purpose:** Reserve stock safely during simultaneous orders.
  - **Objective:** Prevent overselling.
  - **Evidence:** `backend/app/modules/inventory/services.py`; `backend/app/modules/orders/lifecycle.py`; `backend/tests/test_inventory_lifecycle.py`; `backend/tests/test_orders.py`
- [x] **Live stock visibility** — Update connected screens via WebSockets, SSE, or efficient refresh; keep the backend authoritative if updates are delayed. <!-- G3-06 -->
  - **Purpose:** Refresh stock information across connected screens.
  - **Objective:** Reduce outdated inventory information.
  - **Status: Implemented locally; production rollout pending** — Effective committed ledger changes emit a transaction-bound, payload-free PostgreSQL notification; rollback, replay and no-op remain silent. The existing authenticated SSE stream carries only a stock invalidation event. Buyer and Admin clients refetch active authorized stock reads, with coalescing and foreground/online/60-second fallback refresh; Catalog Staff inventory readers are not refreshed. Server responses remain authoritative.
  - **Evidence:** `backend/app/modules/inventory/ledger_service.py`; `backend/app/platform/stock_invalidation_hooks.py`; `backend/app/modules/notifications/realtime.py`; `packages/shared/src/api/stock-invalidation.ts`; `packages/shared/src/hooks/useNotifications.ts`; `backend/tests/integration/test_internal_inventory_ledger.py`; `packages/shared/test/notification-realtime.test.ts`; `packages/shared/test/useNotifications.test.tsx`
  - **Verification (local, 2026-10-31):** The committed-change/rollback/replay/no-op PostgreSQL integration case passed 1/1; backend notification/realtime tests passed 26/26; shared SSE/cache invalidation tests passed 16/16. Interactive browser acceptance and production rollout remain pending.
- [ ] **Low-stock alerts** — Configure sellable-unit thresholds and explicit staff recipients; send transactional in-app alerts on downward crossings. Schema and application delivery are deployed; production inventory activation and alert acceptance remain open. <!-- G3-07 -->
  - **Purpose:** Notify staff when stock reaches reorder thresholds.
  - **Objective:** Prevent stock shortages.
  - **Status: Deployed; inventory activation and live alert acceptance pending** — The dedicated Admin-only `inventory.alerts.manage` permission has no default grants. Active initialized products create an immutable episode only when enabled-inventory available stock crosses from above to at/below the threshold; opening and threshold edits do not alert. Recipients are explicitly selected, none by default, and revalidated for current `inventory.read`; eligible selected Admins additionally receive email after a final role, permission and verified-address check. Catalog Staff remain in-app only. Schema cutover and exact-candidate release gates passed; the checkbox remains open for approved inventory opening/activation, explicit recipients and live alert acceptance.
  - **Evidence:** `backend/app/migrations/versions/069_staff_low_stock_alerts.py`; `backend/app/modules/inventory/low_stock_service.py`; `backend/app/modules/inventory/low_stock_router.py`; `backend/app/modules/notifications/low_stock_alerts.py`; `admin-frontend/src/components/dashboard/inventory/LowStockAlertsPanel.tsx`; focused Admin and isolated PostgreSQL tests.
  - **Verification (local, 2026-11-01):** The focused Admin Vitest cohort passed 42/42; backend low-stock unit tests passed 15/15; an isolated PostgreSQL cohort passed 147/147, including crossing, rollback, re-arm, deduplication, live-recipient authorization and physical-return cases; backend notification/realtime tests passed 26/26; shared SSE/cache tests passed 16/16. The full `pnpm run test:ci` completed on the local working tree: 2,093 backend unit tests and 1,499 PostgreSQL integration tests passed, as did 16 built-PWA checks and 214 browser tests; one opt-in browser case was skipped. Builds, bundle budgets and 82% changed-line coverage passed. `pnpm run check:phase` passed. The low-stock settings panel has component/API coverage but no dedicated authenticated browser journey. Migration 069 is not production-activated; Recovery Point qualification, complete writer fencing, compatible fallback rehearsal and production acceptance remain outstanding. `inventory.alerts.manage` is dedicated and has no default grants. Delivery is in-app only; the current order email/SMS messages remain unchanged.
  - **Verification update (local, 2026-11-02):** An isolated Chromium journey passed (1/1) using test auth, API and PostgreSQL services: an explicitly permitted Admin selected a recipient, saved and reloaded the selection at 390px, and an Admin without the dedicated capability received 403. The test restored its recipient change. This does not verify alert delivery in a browser or production activation.
- [x] **Reconciliation & audit** — Provide cycle counts/reconciliation and a history of stock changes by user, time, quantity, and location. <!-- G3-08 -->
  - **Purpose:** Compare physical counts with system records.
  - **Objective:** Detect and correct stock discrepancies.
  - **Status: Implemented and locally verified (T022–T030)** — Explicit per-bin/product count baselines and nullable observations are persisted without freezing checkout. Scoped creation, versioned recording and reviewed submission have no stock effect; a different authorized reviewer applies or rejects server-derived variances, while the creator may cancel. Physical returns add receipt/quarantine, independent inspection/disposition and closure. Ledger history exposes actor, time, quantity and location provenance. Whole-wave activation remains pending.
  - **Evidence:** `backend/app/modules/inventory/count_service.py`, `count_router.py`, `workflow_models.py`; `backend/app/modules/orders/return_service.py`, `return_models.py`; `admin-frontend/src/components/dashboard/inventory/CountsPanel.tsx`, `CountReview.tsx`; `backend/tests/integration/test_internal_inventory_counts.py`, `test_internal_physical_returns.py`; `admin-frontend/src/test/internal-counts.test.tsx`, `internal-returns.test.tsx`

## 4. Catalog & Wholesale Ordering

### Purpose & Business Objectives

| Feature                    | Purpose                                              | Objective                                        |
| -------------------------- | ---------------------------------------------------- | ------------------------------------------------ |
| Categories & Subcategories | Organize products into navigable categories.         | Help buyers find products quickly.               |
| Customer Categories        | Classify buyers as Retail, Wholesale, VIP, etc.      | Support differentiated customer treatment.       |
| Tiered Pricing Rules       | Apply customer- and quantity-based prices.           | Offer accurate wholesale pricing.                |
| Rapid Wholesale Ordering   | Quickly add multiple products and quantities.        | Reduce ordering time.                            |
| Persistent Floating Cart   | Keep the shopping cart accessible while browsing.    | Simplify checkout.                               |
| Bulk Product Imports       | Upload products through CSV or Excel.                | Reduce manual product entry.                     |
| Controlled Bulk Edits      | Update multiple products with review and validation. | Save administration time without losing control. |

### Technical Status & Evidence Register

- [x] **Categories & subcategories** — Maintain a multi-level product taxonomy with searchable, collapsible navigation that scales as categories grow. <!-- G4-01 -->
  - **Purpose:** Organize products into navigable categories.
  - **Objective:** Help buyers find products quickly.
  - **Evidence:** `backend/app/modules/catalog/hierarchy.py`; `buyers-frontend/src/components/catalog/CatalogSidebar.tsx`; `admin-frontend/src/components/dashboard/CategoryManagerDialog.tsx`
- [x] **Customer categories** — Support Retail, Wholesale, VIP/Key Partner, or other approved segments with clear eligibility rules. <!-- G4-02 -->
  - **Purpose:** Classify buyers as Retail, Wholesale, VIP, etc.
  - **Objective:** Support differentiated customer treatment.
  - **Status: Implemented and locally verified (T031–T034)** — Catalog-owned commercial categories, revisioned definitions, explicit active-buyer assignment/clear and localized Admin controls are implemented. Eligibility, capability and support boundaries are enforced server-side; existing business_type, order/report snapshots and prices are unchanged. Approved business segments are not seeded, and no buyer is enrolled by default.
  - **Evidence:** `backend/app/modules/catalog/customer_pricing_models.py`; `backend/app/modules/administration/customer_category_service.py`, `customer_category_router.py`; `admin-frontend/src/components/dashboard/pricing/CustomerCategoriesPanel.tsx`; `backend/tests/integration/test_internal_customer_categories.py`; `admin-frontend/src/test/internal-customer-categories.test.tsx`
- [x] **Tiered pricing rules** — Apply customer-specific and quantity-based pricing, order minimums, and packaging rules consistently in the backend. <!-- G4-03 -->
  - **Purpose:** Apply customer- and quantity-based prices.
  - **Objective:** Offer accurate wholesale pricing.
  - **Status: Implemented and locally verified (T035–T040)** — Immutable buyer/category quantity bands, authorized monotonic management, a deterministic request-scoped resolver and authenticated catalog projection are implemented. Authoritative quantity quotes, checkout/reorder pricing and localized Buyer cart review use the same server resolution; base/scheduled offers, minimum/increment rules and selling units remain consistent. Live authenticated end-to-end acceptance and activation remain pending.
  - **Evidence:** `backend/app/modules/catalog/customer_pricing.py`, `customer_pricing_models.py`, `quote_router.py`; `backend/app/modules/administration/pricing_service.py`, `pricing_router.py`; `buyers-frontend/src/api/pricing.ts`, `components/catalog/CartDrawer.tsx`; `backend/tests/integration/test_internal_context_pricing.py`, `test_internal_context_checkout.py`; `buyers-frontend/src/test/internal-context-checkout.test.ts`
- [x] **Rapid wholesale ordering** — Provide quantity controls and quick-add actions for efficiently adding multiple products from the catalog. <!-- G4-04 -->
  - **Purpose:** Quickly add multiple products and quantities.
  - **Objective:** Reduce ordering time.
  - **Evidence:** `buyers-frontend/src/components/catalog/ProductCard.tsx`; `buyers-frontend/src/contexts/CartContext.tsx`; `backend/app/modules/inventory/services.py`
- [x] **Persistent floating cart** — Use an accessible, mobile-friendly sticky/slide-out cart that preserves catalog context and revalidates prices and quantities at checkout. <!-- G4-05 -->
  - **Purpose:** Keep the shopping cart accessible while browsing.
  - **Objective:** Simplify checkout.
  - **Evidence:** `buyers-frontend/src/components/catalog/CartDrawer.tsx`; `buyers-frontend/src/contexts/CartContext.tsx`; `backend/app/modules/buyers/features_router.py`; `backend/app/modules/inventory/services.py`
- [x] **Bulk product imports** — Import CSV/Excel with column mapping, validation preview, duplicate handling, row-level errors, and import summaries. <!-- G4-06 -->
  - **Purpose:** Upload products through CSV or Excel.
  - **Objective:** Reduce manual product entry.
  - **Status: Implemented and locally verified (T041–T046)** — Bounded CSV/XLSX decoding, explicit column mapping, typed validation, duplicate/SKU handling, actor-owned paged previews with row errors and summaries, and atomic reviewed-plan commits with exact replay are implemented. Inventory openings and unit/stock guards remain on the canonical path, and the Admin import UI preserves uncertain outcomes for explicit retry. Full release verification remains pending.
  - **Evidence:** `backend/app/modules/catalog/import_parser.py`, `import_service.py`, `import_router.py`, `import_plan_store.py`; `admin-frontend/src/components/dashboard/catalog/CatalogImportDialog.tsx`, `useReviewedPlanRecovery.ts`; `backend/tests/integration/test_internal_catalog_import_preview.py`, `test_internal_catalog_import_commit.py`; `admin-frontend/src/test/internal-catalog-import.test.tsx`
- [x] **Controlled bulk edits** — Allow bulk changes to products, categories, and prices with preview and audit history; route stock quantity corrections through inventory controls. <!-- G4-07 -->
  - **Purpose:** Update multiple products with review and validation.
  - **Objective:** Save administration time without losing control.
  - **Status: Implemented and locally verified (T047–T049)** — Explicit bounded selection, field authorization, sparse previews, version checks and reviewed commits are implemented. Catalog/category/price edits commit atomically with per-row audit and exact replay; stock corrections create one plan-linked inventory proposal that changes no stock until independent approval. The Admin bulk editor preserves uncertain-operation recovery. Full release verification remains pending.
  - **Evidence:** `backend/app/modules/catalog/bulk_edit_schemas.py`, `import_service.py`, `import_router.py`; `admin-frontend/src/components/dashboard/catalog/CatalogBulkEditDialog.tsx`; `backend/tests/integration/test_internal_catalog_bulk_edit.py`; `admin-frontend/src/test/internal-catalog-bulk-edit.test.tsx`

## 5. Order Management & Notifications

### Purpose & Business Objectives

| Feature                   | Purpose                                                            | Objective                             |
| ------------------------- | ------------------------------------------------------------------ | ------------------------------------- |
| Order Lifecycle           | Manage placement, fulfillment, delivery, cancellation and returns. | Ensure consistent order processing.   |
| Admin Order Notifications | Alert administrators about new orders.                             | Improve order response times.         |
| Customer Order Updates    | Inform buyers about order progress.                                | Improve customer communication.       |
| Notification Preferences  | Let users configure eligible notification channels.                | Respect preferences and consent.      |
| Integration Webhooks      | Send order events securely to external systems.                    | Enable reliable system integration.   |
| Order Traceability        | Record order changes, responsible staff and notes.                 | Establish operational accountability. |

### Technical Status & Evidence Register

- [x] **Order lifecycle** — Define permitted order transitions from placement through fulfillment, delivery, cancellation, and applicable returns. <!-- G5-01 -->
  - **Purpose:** Manage placement, fulfillment, delivery, cancellation and returns.
  - **Objective:** Ensure consistent order processing.
  - **Status: Implemented and locally verified (T026–T030)** — Placement through delivery and cancellation retain guarded transitions. A separate delivered-order physical-return workflow now covers authorization, receipt/quarantine, independent inspection, restock/write-off disposition, explicit short-close waiver and pre-receipt cancellation, with an order-owned Admin interface. Returns remain separate from refunds, invoices and report-only sales adjustments. Controlled activation remains pending.
  - **Evidence:** `backend/app/modules/orders/state_machine.py`, `lifecycle.py`, `return_service.py`, `return_router.py`; `admin-frontend/src/components/dashboard/orders/PhysicalReturnsPanel.tsx`, `PhysicalReturnForm.tsx`; `backend/tests/integration/test_internal_physical_returns.py`; migration `065_physical_returns`
- [x] **Admin order notifications** — Show prompt in-app alerts for new orders, with deduplication, reliable delivery, and clear links to the order. <!-- G5-02 -->
  - **Purpose:** Alert administrators about new orders.
  - **Objective:** Improve order response times.
  - **Evidence:** `backend/app/modules/orders/router.py`; `backend/app/modules/notifications/realtime.py`; `backend/tests/test_admin_notifications.py`; `admin-frontend/src/components/layout/AdminHeader.tsx`
- [x] **Customer order updates** — Notify buyers about confirmation, fulfillment, dispatch, and delivery through appropriate in-app or push channels. <!-- G5-03 -->
  - **Purpose:** Inform buyers about order progress.
  - **Objective:** Improve customer communication.
  - **Evidence:** `backend/app/modules/orders/lifecycle.py`; `backend/app/modules/notifications/outbox.py`; `backend/app/modules/notifications/localization.py`
- [x] **Notification preferences** — Let Buyers configure optional promotional, stock-alert and order-status in-app/email/SMS channels. Browser Push remains a separately gated capability with no enrollment prompt. <!-- G5-04 -->
  - **Purpose:** Let users configure eligible notification channels.
  - **Objective:** Respect preferences and consent.
  - **Status: Implemented and locally verified (migration 071)** — Existing promotional and stock-alert choices remain; optional order-status channels are persisted and enforced at lifecycle enqueue. Defaults preserve existing delivery. Approval/invoice SMS remains separate, and Browser Push is explicitly gated under EXT-04 rather than represented as active.
  - **Evidence:** `backend/app/modules/buyers/features_router.py`; `backend/app/modules/buyers/models.py`; `backend/app/modules/orders/lifecycle.py`; `backend/tests/integration/test_buyer_feature_hardening.py`; migration `071_buyer_order_update_preferences.py`
- [ ] **Integration webhooks** — Where external systems need updates, use authenticated/signed webhooks, retry controls, and idempotent event processing. <!-- G5-05 -->
  - **Purpose:** Send order events securely to external systems.
  - **Objective:** Enable reliable system integration.
  - **Status: Partial; local preparation only** — Migration 073 and a transactional outbox prepare the approved minimal order-status payload. An injected test transport exercises bounded retries, stable event IDs and terminal cleanup; enabling capture outside `ENVIRONMENT=test` fails closed. No live transport, scheduler, approved receiver protocol or production delivery exists, so the integration remains open.
  - **Owner decision (2026-11-02):** Leave order-webhook delivery disabled for now. The Meta Marketing API app is not an order-status receiver; select and approve a separate receiver and signing protocol before enabling this integration.
  - **Local configuration (not deployed):** Super Admin system settings can save an HTTPS receiver address for future setup. Saving the address does not enable capture or delivery; production transport, signing agreement and activation remain outstanding. Do not enter credentials or query parameters in the address.
  - **Local browser verification (2026-11-03):** The isolated Chromium, Firefox and WebKit Super Admin control-plane journeys each saved a synthetic receiver URL, verified the persisted settings response and refreshed form, and restored the original value (3/3, no retries, separate disposable stacks). This does not demonstrate external delivery or physical-device acceptance.
  - **Evidence:** `backend/app/modules/notifications/order_webhook.py`; `backend/app/modules/orders/lifecycle.py`; `backend/app/migrations/versions/073_order_webhook_outbox.py`; `backend/tests/test_order_webhook.py`; `backend/tests/integration/test_order_webhook.py`; external gate EXT-05.
  - **Verification (local, 2026-11-02):** The webhook/architecture unit cohort passed 43/43 and the isolated PostgreSQL webhook suite passed 14/14, covering transaction boundaries, stable identities, retries and the disabled-production guard. Terminal cleanup runs only when explicitly invoked; production receiver security, delivery and operations remain unverified.
- [x] **Order traceability** — Maintain a visible history of status changes, responsible users, and relevant operational notes. <!-- G5-06 -->
  - **Purpose:** Record order changes, responsible staff and notes.
  - **Objective:** Establish operational accountability.
  - **Status: Verified locally (T002–T005 focused scope)** — Private named-actor/operator provenance and append-only notes are available in the Admin order dialog; permission and identity fences, sealed retry, pagination, plaintext and EN/TA/SI rendering are implemented. Full candidate E2E/release gates remain T060–T062.
  - **Evidence:** `backend/app/modules/orders/activity_service.py`, `activity_router.py`, `activity_models.py`; `admin-frontend/src/components/dashboard/orders/OrderActivityPanel.tsx`; 94 combined PostgreSQL cases, 247 Admin tests and a synthetic actual-modal browser fixture (360px, retry/close/reopen; prior component fixture covers Tamil/Sinhala, principal switch, keyboard/focus).

## 6. Internal Task System

### Purpose & Business Objectives

| Feature                     | Purpose                                             | Objective                           |
| --------------------------- | --------------------------------------------------- | ----------------------------------- |
| Task Delegation             | Assign tasks with owners, priorities and deadlines. | Organize employee responsibilities. |
| Business Context Links      | Connect tasks to orders, products or locations.     | Provide relevant work context.      |
| Task Status Tracking        | Track pending, ongoing and completed tasks.         | Monitor work progress.              |
| Task Visibility & Reminders | Show assigned and overdue tasks with notifications. | Reduce missed deadlines.            |

### Technical Status & Evidence Register

- [x] **Task delegation** — Allow authorized managers to assign tasks to staff with owner, description, priority, and due date. <!-- G6-01 -->
  - **Purpose:** Assign tasks with owners, priorities and deadlines.
  - **Objective:** Organize employee responsibilities.
  - **Status: Implemented and locally verified (T050–T052)** — Assigned-task persistence, permission-scoped creation/editing, eligible-assignee selection, priorities, Colombo due dates, versioned reassignment and retained operation history are implemented. Ordinary staff receive no automatic assignments or grants, and the Admin task section is URL-owned.
  - **Evidence:** `backend/app/modules/tasks/models.py`, `service.py`, `router.py`; `backend/app/migrations/versions/068_internal_tasks.py`; `admin-frontend/src/components/dashboard/tasks/TasksSection.tsx`, `TaskEditor.tsx`; `backend/tests/integration/test_internal_task_authorization.py`; `admin-frontend/src/test/internal-tasks-delegation.test.tsx`
- [x] **Business context links** — Link tasks to an order, product, or stock location where relevant (e.g., restock Floor 2 or pack Order #1042). <!-- G6-02 -->
  - **Purpose:** Connect tasks to orders, products or locations.
  - **Objective:** Provide relevant work context.
  - **Status: Implemented and locally verified (T055–T057)** — Nullable typed order/product/location links reject nonexistent or inactive targets and preserve links on archive. Manager and assignee must currently hold the corresponding owning-read permissions; restricted labels are redacted, writes are versioned/audited/replay-safe, and authorized navigation returns to the selected task without granting business-operation access.
  - **Evidence:** `backend/app/modules/tasks/models.py`, `schemas.py`, `service.py`; `admin-frontend/src/components/dashboard/tasks/TaskContextFields.tsx`; `backend/tests/integration/test_internal_task_context_schema.py`, `test_internal_task_context_security.py`; `admin-frontend/src/test/internal-task-context.test.tsx`
- [x] **Task status tracking** — Provide Pending, In Progress, Completed, and optionally Blocked states with clear accountability. <!-- G6-03 -->
  - **Purpose:** Track pending, ongoing and completed tasks.
  - **Objective:** Monitor work progress.
  - **Status: Implemented and locally verified (T053–T054)** — Versioned Pending/In Progress/Blocked/Completed transitions enforce current ownership or manager authority, with manager-only reopening, reasoned blocking/reopening, no-op receipts, stale-version conflicts and append-only history. Task state never mutates an order or stock. The Admin UI exposes server-permitted transitions and conflict recovery.
  - **Evidence:** `backend/app/modules/tasks/state_machine.py`, `service.py`; `admin-frontend/src/components/dashboard/tasks/TaskStateActions.tsx`; `backend/tests/integration/test_internal_task_states.py`, `backend/tests/test_internal_task_states.py`; `admin-frontend/src/test/internal-task-states.test.tsx`
- [x] **Task visibility & reminders** — Show assigned and overdue work with history, append-only comments, and opt-in due reminders without duplicating order/stock state. <!-- G6-04 -->
  - **Purpose:** Show assigned and overdue tasks with notifications.
  - **Objective:** Reduce missed deadlines.
  - **Status: Implemented locally (migration 070)** — URL-owned overdue filtering, bounded append-only comments, and an opt-in in-app due reminder worker are added. Reminders default off, skip completed tasks, recheck current assignee authority, and send once per task/assignee/deadline. They do not change order or inventory state; full release qualification remains separate.
  - **Evidence:** `backend/app/modules/tasks/{service.py,router.py,reminders.py}`; `backend/app/worker.py`; `admin-frontend/src/components/dashboard/tasks/{TasksSection.tsx,TaskComments.tsx}`; migration `070_task_comments_and_reminders.py`; focused integration and UI tests

## 7. Omnichannel Marketing Hub

### Purpose & Business Objectives

| Feature                      | Purpose                                                   | Objective                                     |
| ---------------------------- | --------------------------------------------------------- | --------------------------------------------- |
| Product-Based Post Creator   | Generate editable promotional content from products.      | Simplify marketing content creation.          |
| Scheduled Banners            | Schedule promotional banners on the website.              | Automate planned promotions.                  |
| Facebook & Instagram Sharing | Share approved product promotions on social media.        | Reach more potential buyers.                  |
| WhatsApp Sharing & Campaigns | Share product links and consent-based promotions.         | Increase customer engagement.                 |
| Campaign Approvals           | Review and approve marketing campaigns before publishing. | Prevent incorrect or unauthorized promotions. |
| Marketing Measurements       | Track campaign clicks, registrations and sales.           | Measure marketing effectiveness.              |

### Technical Status & Evidence Register

- [x] **Product-based post creator** — Create editable, localized promotion revisions from eligible active catalog products and approved image/link snapshots. <!-- G7-01 -->
  - **Purpose:** Generate editable promotional content from products.
  - **Objective:** Simplify marketing content creation.
  - **Status: Implemented locally (migration 072)** — Admin authors EN/TA/SI captions on an immutable product revision and previews the selected image and Buyer link. No personalized price is included; a generated graphic-template renderer is outside this accepted scope.
  - **Evidence:** `admin-frontend/src/components/dashboard/PromotionWorkflowSection.tsx`; `backend/app/modules/administration/promotion_service.py`; `backend/tests/integration/test_promotions.py`
- [x] **Scheduled banners** — Preview, approve, schedule, publish, and retire reviewed promotional banner revisions. <!-- G7-02 -->
  - **Purpose:** Schedule promotional banners on the website.
  - **Objective:** Automate planned promotions.
  - **Status: Implemented locally (migration 072)** — Versioned approved schedules use timezone-aware half-open windows, reject overlap, retire by cancellation, and bound public cache lifetime to the next transition. Full production qualification remains separate.
  - **Evidence:** `backend/app/modules/administration/promotion_service.py`; `backend/app/modules/administration/business_content_router.py`; `backend/tests/integration/test_promotions.py`; migration `072_promotion_approvals.py`
- [x] **Facebook & Instagram sharing** — Provide manual handoff of approved product captions, assets, and links; Facebook Page publishing code is implemented locally, with external activation separately gated. <!-- G7-03 -->
  - **Purpose:** Share approved product promotions on social media.
  - **Objective:** Reach more potential buyers.
  - **Status (2026-11-20): Manual handoff remains available; Facebook Page OAuth/publishing code is implemented and deployed** — Admins with the required grant and Super Admins with a valid elevated session can use the Marketing Hub. Publishing is limited to independently approved revisions and requires explicit confirmation. Page tokens are encrypted at rest, never returned to the browser, and each Page/revision can be attempted once; uncertain outcomes are not retried. Meta's callback and privacy/terms/data-deletion URLs are configured. In `dev_mode`, only app-role users can exercise the integration. The latest read-only Meta snapshot reports App Review `UNSUBMITTED` with no history but blocks submission because previously submitted information is under review. The API reports business verification passing while the App Dashboard shows it incomplete; treat this as unresolved. `pages_manage_posts` and Instagram publishing permissions have no access. The `ADS_AGENTIC` use case is configured, but Meta Ads MCP is not connected. Codex uses Meta's hosted Ads MCP endpoint with a prompt-gated bearer-token environment variable (`META_ADS_MCP_TOKEN`); no token or Meta ad-account access is verified. Meta documents Employee-role system-user tokens with `ads_mcp_management` and `ads_read` or `ads_management` as a supported connection path. The separate ChatGPT Ads Manager product handles OpenAI ads, not Meta. Production secret-store configuration, an app-role account's Page authorization, and a real publication are unverified. Tech Provider enrollment is not needed for the current own-Page scope and is irreversible; broader access may require App Review and business verification.
  - **Live recheck (2026-11-20):** The app remains in `dev_mode` with `is_live=false` and an unverified contact email. The status API says `UNSUBMITTED` but returns a submission ID and approval flag; history is empty and requirements block submission because earlier information is under review. For `pages_manage_posts`, Standard/Advanced access are false, it is absent from the current request, and Meta requires Standard setup in the Dashboard. An earlier `ADS_AGENTIC` setup requirements read listed incomplete use-case, screencast, API-precheck and data-use-checkup items; a fresh compliance status is `compliant` with no open violations or required actions, which does not resolve App Review or permission state. `ads_mcp_management` has no Advanced access and the current submission marks the permissions rejected. Production readiness and the buyer/Admin/Super Admin roots return HTTP 200 on release `6f75f2ca68a5b27836a7e820d524d05f64189715`; the callback and policy URLs are reachable, but OAuth and a Page publication are unverified. The official Meta Ads MCP uses a prompt-gated bearer-token environment variable in Codex; the token and Meta account access remain unverified. The separate ChatGPT Ads Manager connector is for OpenAI ads and does not test Meta account access. VPS secret presence could not be rechecked because this machine has no trusted host key for the VPS.
  - **Hostinger read-only check (2026-11-20):** VPS `1873734` is running on KVM 4 with Ubuntu 24.04. Hostinger's Docker Manager API rejects project enumeration because this operating system is unsupported, so the running Compose configuration and Meta secret presence remain unverified. Hostinger lists backup points dated November 6 and 13; they are not integrity or restore evidence. No VPS configuration, SSH keys, projects, or backups were changed. Direct SSH remains unavailable because this machine has no trusted host key for the VPS.
  - **Meta Ads MCP auth update (2026-11-20):** Codex automatic OAuth registration without a developer App ID was declined by Meta (`invalid_client_metadata`); CIMD is not advertised for this server. The local MCP now uses Meta's hosted endpoint with prompt-gated bearer authentication through `META_ADS_MCP_TOKEN`; the token and account access remain unverified. Meta documents Employee-role system-user tokens with `ads_mcp_management` and `ads_read` or `ads_management` as a supported route.
  - **Evidence:** `backend/app/modules/administration/facebook_publishing_router.py`; `backend/tests/integration/test_facebook_publishing.py`; migration `075_meta_facebook_publishing`; `admin-frontend/src/components/dashboard/FacebookPagePublishing.tsx`; `admin-frontend/src/test/FacebookPagePublishing.test.tsx`; external gate EXT-01
  - **Prior verification (2026-11-02):** The promotion component and isolated-browser results below apply to the earlier manual-only implementation; they do not qualify the new OAuth or Page-publishing flow.
  - **Prior manual-handoff verification:** The promotion component suite passed 18/18 for native-share, fallback, revision links, clipboard failure, and unapproved-revision behavior. An earlier snapshot passed 417 Admin and 314 shared tests plus Admin typecheck and localization parity. A built-in browser fixture exercised Tamil/Sinhala fallback and copy controls at 390px. A separate isolated Chromium E2E passed revision-specific Tamil sharing; these results do not verify Facebook OAuth or publication.
- [x] **WhatsApp sharing & campaigns** — Provide an explicit user-initiated WhatsApp product-link handoff; automated messaging remains separately gated. <!-- G7-04 -->
  - **Purpose:** Share product links and consent-based promotions.
  - **Objective:** Increase customer engagement.
  - **Status: Manual product-link handoff implemented locally; automated WhatsApp campaigns remain gated** — Approved captions and Buyer links use the user-invoked `wa.me` composer. This does not send a message or inherit SMS consent.
  - **Evidence:** `admin-frontend/src/components/dashboard/PromotionWorkflowSection.tsx`; `admin-frontend/src/test/PromotionWorkflowSection.test.tsx`; external gate EXT-03
- [x] **Campaign approvals** — Require an independent decision on an immutable revision before website scheduling or campaign dispatch. <!-- G7-05 -->
  - **Purpose:** Review and approve marketing campaigns before publishing.
  - **Objective:** Prevent incorrect or unauthorized promotions.
  - **Status: Implemented locally (migration 072)** — Independent approve/reject/revoke decisions, author self-review rejection, revision-bound campaign confirmation, stable retry identity, durable delivery status, and versioned banner scheduling are enforced by routes, worker queries, and database triggers. Legacy unreviewed banners/jobs are disabled by migration; controlled release remains a separate gate.
  - **Evidence:** `admin-frontend/src/components/dashboard/PromotionWorkflowSection.tsx`; `backend/app/modules/administration/promotion_service.py`; `backend/app/modules/administration/campaigns.py`; `backend/tests/integration/test_promotions.py`; migration `072_promotion_approvals.py`
- [ ] **Marketing measurements** — Track measurable campaign outcomes such as link clicks, registrations, and attributable orders without exposing restricted data. <!-- G7-06 -->
  - **Purpose:** Track campaign clicks, registrations and sales.
  - **Objective:** Measure marketing effectiveness.
  - **Status: Deployed first-party attribution; broader privacy/recovery acceptance incomplete** — Existing catalog analytics and delivery counts remain separate from consented promotion attribution. Schema 074 and application delivery are verified above; independent privacy/restore and authenticated production acceptance remain open. Platform Insights requires EXT-06.
  - **Evidence:** `backend/app/modules/notifications/usesend_webhook.py`; `backend/app/modules/reporting/cockpit_service.py`; `backend/app/modules/administration/campaigns.py`
  - **Approved direction (2026-11-02):** The user approved aggregate attribution only with explicit Buyer consent, using the most recent approved promotion link clicked within 30 days. A registration is a new Buyer profile submitted for approval; an order is a placed order even if later cancelled. Attribution records are retained for 30 days and deleted when a Buyer withdraws consent. Implementation is in progress; no new attribution collection is active.
  - **Focused verification (2026-11-02):** An isolated Chromium journey passed independent approval, existing and new Buyer consent, registration attribution and withdrawal (1/1). In the built-in browser, a synthetic Buyer confirmed a link, withdrew consent and saw the test database observation count change from one to zero; at 390px, continuing without a link left it at zero. A normal sign-out returned to the public page and the browser console showed no errors. These checks used disposable data and an uncommitted snapshot.
  - **Privacy and recovery gates:** The user approved a minimal account-linked safety marker for up to 30 days after withdrawal, with an opaque identifier and random version and no promotion, click, order or contact details. The local backend uses a 29-day logical expiry and signed, session-bound state and intent proofs; 56 isolated PostgreSQL tests passed after adding a non-identifying proof generation. A separate synthetic transaction rotated that generation while purging attribution and preserved other business rows. That historical session-deletion cohort did not exercise the full Better Auth sign-out endpoint; the 3 November real-service browser regression above now does. After a privacy review, Buyer retry intents are memory-only; 100 focused Buyer tests and 15 localization checks passed, with synthetic browser and database probes of explicit disablement. A reload loses selective recovery of an ambiguous observation; withdrawal removes account-wide promotion history. Broader integrated acceptance and independent review remain pending. The five-minute cleanup can lag during an outage or backlog. The approved future-restore policy clears all promotion consent and attribution from the restored copy before reopening; a qualified operator purge and restored-session reconciliation remain pending. Migration 074 is classified high-risk because the previous application cannot honor withdrawal or retention; compatible recovery and an effective writer fence remain unverified. Do not activate the candidate until these gates and the required acceptance checks are resolved.

## 8. Progressive Web App (PWA)

### Purpose & Business Objectives

| Feature                          | Purpose                                                   | Objective                                   |
| -------------------------------- | --------------------------------------------------------- | ------------------------------------------- |
| Installability                   | Allow users to install the website like an app.           | Provide convenient mobile access.           |
| Offline-Friendly Read Experience | Display approved non-sensitive content offline.           | Offer limited access without internet.      |
| Safe Offline Restrictions        | Prevent orders or stock changes while offline.            | Avoid invalid transactions.                 |
| Updates & Data Protection        | Manage application updates and cached information safely. | Protect user data and maintain reliability. |

### Technical Status & Evidence Register

- [x] **Installability** — Configure a valid web app manifest, icons, HTTPS, and service worker for supported browsers/devices. <!-- G8-01 -->
  - **Purpose:** Allow users to install the website like an app.
  - **Objective:** Provide convenient mobile access.
  - **Evidence:** `buyers-frontend/vite.config.ts`; `admin-frontend/vite.config.ts`; `super-admin-frontend/vite.config.ts`; `packages/shared/src/pwa/registration.ts`; `e2e/pwa.spec.ts`
- [x] **Offline-friendly read experience** — Offer the approved bounded public service guide offline and visibly label stale data; authenticated business data remains uncached. <!-- G8-02 -->
  - **Purpose:** Display approved non-sensitive content offline.
  - **Objective:** Offer limited access without internet.
  - **Status: Implemented within the accepted public-guide scope and verified locally (T058–T060)** — The 32 KiB, 24-hour Buyer snapshot retains only public availability flags and fetch time; fixed EN/TA/SI copy replaces endpoint text. Authenticated API responses and private catalog/report data are not cached, and no writes replay offline. Physical-device acceptance remains open.
  - **Evidence:** `buyers-frontend/src/pwa/publicOfflineGuide.ts`; `buyers-frontend/src/pwa/PublicOfflineGuideView.tsx`; `buyers-frontend/src/test/public-offline-reading.test.tsx`; `e2e/pwa.spec.ts`
  - **Verification update (local, 2026-11-02):** The opt-in authenticated Buyer PWA journey passed separately against an isolated loopback auth/API/PostgreSQL stack and the production build. It checked the offline guide, excluded API requests from service-worker caches and confirmed an offline order attempt was not replayed. This is Chromium automation, not physical-device or production acceptance.
- [x] **Safe offline restrictions** — Do not silently place orders, adjust stock, or assume current prices while offline; require fresh server validation. <!-- G8-03 -->
  - **Purpose:** Prevent orders or stock changes while offline.
  - **Objective:** Avoid invalid transactions.
  - **Evidence:** `packages/shared/src/pwa/PwaBoundary.tsx`; `buyers-frontend/vite.config.ts`; `e2e/pwa.spec.ts`
- [x] **Updates & data protection** — Handle service-worker updates and cache expiry, clear sensitive data when required, and test low-connectivity behavior. <!-- G8-04 -->
  - **Purpose:** Manage application updates and cached information safely.
  - **Objective:** Protect user data and maintain reliability.
  - **Status: Implemented and released; device acceptance remains open** — The 18-case built-PWA suite passed on the release candidate, and the exact-SHA hosted Release Gate's blocking Playwright job passed. The earlier 16-case cohort result from 2026-11-02 is historical. Physical installation/device and non-Chromium acceptance remain unverified.
  - **Evidence:** `packages/shared/src/pwa/PwaBoundary.tsx`; `registration.ts`; `release-identity.ts`; `sw.ts`; `update-registry.ts`; `useUpdateBlocker.ts`; `backend/app/modules/app_updates/router.py`; migration `076_coordinated_pwa_updates`; `backend/tests/test_app_updates.py`; `e2e/pwa.spec.ts`; all three portal Vite PWA configs (`runtimeCaching: []`, `cleanupOutdatedCaches` and `selfDestroying`). Release Gate: [run 42339528203](https://github.com/nirzaf/alphatradeportal/actions/runs/42339528203).
  - **Coordinated update implementation (released 2026-11-07):** Each portal binds update state to its build, release SHA and deployment generation. A compact dismissible notice records authenticated intent for the current user and portal; connected sessions learn of it through the notification stream and bounded REST polling. A worker-owned readiness barrier, registered dirty-work blockers and write quiescence protect in-flight work; eligible pages reload once and verify the new controller and bundle identity. Static-only caching is unchanged.
  - **Interaction update (local, 2026-11-05):** A compact, dismissible top notice offers an explicit refresh that activates the waiting worker and reloads the current route without signing out. In-flight operations, unfinished form content, and other open app windows still defer activation. The later coordinated update adds cross-session intent and release-identity checks.

## 9. Cross-Cutting Implementation & Release Checks

These five items are quality and deployment controls rather than customer-facing features.

### Quality Controls & Release Objectives

| Control                      | Purpose                                                | Objective                                           |
| ---------------------------- | ------------------------------------------------------ | --------------------------------------------------- |
| Scope & Acceptance           | Define requirements and success criteria.              | Avoid incomplete or unnecessary development.        |
| Security & Correctness       | Validate permissions, transactions and business rules. | Maintain secure, accurate operations.               |
| Accessibility & Localization | Support mobile, keyboard and required languages.       | Make the system usable for all target users.        |
| Regression Verification      | Test existing functionality after changes.             | Prevent new changes from breaking working features. |
| Controlled Rollout           | Release changes with monitoring and recovery plans.    | Minimize production deployment risks.               |

### Technical Status & Evidence Register

- [ ] **Scope & acceptance** — Assign an owner, priority, and measurable acceptance criteria to each selected feature before implementation. <!-- G9-01 -->
  - **Purpose:** Define requirements and success criteria.
  - **Objective:** Avoid incomplete or unnecessary development.
  - **Status: Partial** — Groups 1 and 2 have explicit task and measurable acceptance registers; T001–T057 now provide ordered implementation and focused acceptance evidence for Groups 3–6. Accountable business owners and formal sign-offs for the remaining marketing, preferences/offline and external-adapter scope still require confirmation.
  - **Evidence:** `docs/IMPLEMENTATION-CHECKLIST.md`; `docs/ACCESS_CONTROL.md`; `docs/REPORTING_SALES_TARGETS.md`; `docs/specs/01-NO-EXTERNAL-DEPENDENCIES-OUTSTANDING-WORK.spec.md`
- [ ] **Security & correctness** — Verify permission boundaries, customer-specific prices, audit history, transaction safety, and failure recovery end to end. <!-- G9-02 -->
  - **Purpose:** Validate permissions, transactions and business rules.
  - **Objective:** Maintain secure, accurate operations.
  - **Status: Partial** — Security, permission boundaries, audit history and transaction safety have executed local Group 1/2 evidence. T001–T057 add focused PostgreSQL/API evidence for customer-specific pricing, the single inventory writer, counts/adjustments/returns, imports/bulk edits and task authorization. Authenticated browser-to-database E2E, recovery and production verification remain pending.
  - **Evidence:** `backend/app/platform/auth/`; `backend/app/modules/catalog/customer_pricing.py`; `backend/app/modules/inventory/ledger_service.py`; `backend/app/modules/tasks/service.py`; `backend/tests/integration/test_internal_context_pricing.py`, `test_internal_inventory_ledger.py`, `test_internal_task_authorization.py`; `backend/tests/integration/test_group1_security_review.py`, `test_sales_security_review.py`
  - **Reset/session correction (local, 2026-11-02):** The old-password in-flight HTTP regression was reproduced before correction. Session issuance now compares its request-local credential generation after insertion, and successful email/SMS password resets repeat session revocation after the credential transaction commits. Four isolated PostgreSQL HTTP cases cover both race orderings across email/phone sign-in and reset, including future-dated sessions; all pass. The regression now participates in the normal PostgreSQL auth coverage gate. Exact-candidate release verification, compatible fallback qualification and production activation remain pending; this local evidence does not establish live behavior.
- [ ] **Accessibility & localization** — Verify keyboard/mobile usability and required language parity on buyer and admin experiences. <!-- G9-03 -->
  - **Purpose:** Support mobile, keyboard and required languages.
  - **Objective:** Make the system usable for all target users.
  - **Status: Partial** — Shared English/Tamil/Sinhala dictionaries, accessible shared controls and Group 1/2 mobile/keyboard checks exist; inventory, pricing, import/bulk-edit, returns, task and Admin commercial controls now add localized strings and focused 320–390px keyboard/focus fixtures. Full cross-feature physical-device and assistive-technology qualification remains pending.
  - **Evidence:** `packages/shared/src/i18n/translations.ts`; `packages/shared/src/components/`; `packages/shared/src/i18n.tsx`; `admin-frontend/src/test/internal-inventory-ui.test.tsx`, `internal-tasks-delegation.test.tsx`, `internal-returns.test.tsx`
- [ ] **Regression verification** — Run focused automated tests and relevant integration/end-to-end checks before declaring an item complete. <!-- G9-04 -->
  - **Purpose:** Test existing functionality after changes.
  - **Objective:** Prevent new changes from breaking working features.
  - **Status: Partial** — Historical Group 1/2 local evidence is preserved above, and T001–T057 record focused unit, isolated PostgreSQL and synthetic-browser evidence for the new workflows. This documentation review did not rerun those suites; an exact-candidate full Release Gate, authenticated E2E and production acceptance remain required.
  - **Evidence:** `docs/ACCESS_CONTROL.md`; `docs/REPORTING_SALES_TARGETS.md`; `docs/TEST_AUTOMATION_STATUS.md`; `.github/workflows/release-gate.yml`; `package.json`
  - **Verification update (local, 2026-11-02):** `check:phase` and `test:ci` passed on the working-tree snapshot based on `4a569ae1`: 2,218 backend unit tests, two 1,520-case isolated PostgreSQL runs, 55 auth PostgreSQL tests, 16 built-PWA checks and 217 browser tests. One opt-in authenticated PWA case was skipped in `test:ci` and passed separately. Later recovery and attribution edits require their own validation; no exact committed candidate or release is implied.
- [ ] **Controlled rollout** — Update relevant documentation/contracts and monitor the release; use reversible rollout or rollback measures where appropriate. <!-- G9-05 -->
  - **Purpose:** Release changes with monitoring and recovery plans.
  - **Objective:** Minimize production deployment risks.
  - **Status: Unverified** — Repository release/rollback workflows and high-risk migration procedures are documented, but live production rollout, monitoring, and Recovery Point verification were not performed in this local check.
  - **Evidence:** `.github/workflows/release-gate.yml`; `.github/workflows/cd.yml`; `docs/DEPLOYMENT.md`
  - **Verification update (local, 2026-11-02):** An isolated rehearsal applied migrations 059–074 to a synthetic schema-058 catalog initialized from `fad70ddc`; product, category, image, media, order and related rows and references were preserved. It rejected the old application as a schema-074 fallback. The rehearsal does not establish a verified live Recovery Point, writer fence, media restoration or a compatible schema-074 fallback; those release gates remain open.

## Sequential Category A execution register

The user’s `docs/specs/01-NO-EXTERNAL-DEPENDENCIES-OUTSTANDING-WORK.spec.md` defines
T001–T062, implemented in that order. T001–T061 are implemented and recorded below;
T062 remains pending. Its bounded local-development defaults apply;
production scope approvals, recovery controls and activation remain separate.
The broader A/B/C source audit below remains the historical 509cff17 baseline.

| Task                                                           | Current local state / evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Next dependency                                                                                |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| T001 — Internal capabilities                                   | Implemented and focused-verified on 509cff17 plus uncommitted changes: registry 3; eight deliberately ungranted codes; frozen evaluator in migration 061; existing defaults unchanged; 23 unit and 64 isolated migrated-PG parity cases passed. Tests: backend/tests/test_internal_capabilities.py, backend/tests/integration/test_internal_capabilities.py, backend/tests/test_sales_permissions.py. Migration-safety gate passed. No HTTP endpoint, production grant or feature-parent completion is implied.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | T002 — Future actor snapshots/private notes persistence                                        |
| T002 — Actor snapshots/private note storage                    | Implemented with nullable historical snapshots, separate append-only notes, validated bodies, unique replay UUID/hash, account-removal-safe authorship and history/note timeline indexes. Migration 062 preserves facts on application rollback and supports re-upgrade. Focused evidence: backend/tests/integration/test_internal_order_activity.py (9 passed; 73 total including the 64 T001 parity cases).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | T003 — Capture operators and private Admin activity projection                                 |
| T003 — Operator capture/private Admin activity                 | Implemented with future actor/support-operator snapshots, captured/current_profile/unknown provenance, scoped no-store GET, combined deterministic pagination and batched profile joins. Focused evidence: backend/tests/integration/test_internal_order_activity.py; 79 migrated-PG cases including T001/T002, 1,834 backend units, exporter regression, agent/docs/API-contract gates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | T004 — Actor-bound append-only note command/replay                                             |
| T004 — Actor-bound private note command                        | Implemented with fresh policy/session checks, operation/order locking, normalized request hashes, unique append-only notes, metadata-only same-transaction audit and commit before success. Focused PostgreSQL evidence includes real lost-response retry, concurrent UUID retries, other-actor/body conflicts, audit rollback, terminal-order preservation, real signed support denial and invalid-input privacy. All 94 combined T001–T004 PostgreSQL cases and 74 dependent unit/regression cases passed; API-contract, shared typecheck, documentation and Ruff checks passed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | T005 — Admin activity/note interface and sealed retry UI                                       |
| T005 — Admin activity/note interface                           | Implemented and focused-verified: generated owning API client; read/editor permission gates; captured/current/unknown labels; escaped text; memory-only sealed UUID/body retry across close/reopen; immediate principal/access clearing; 25-row pagination; order-only invalidation and dirty-state handoff. Evidence: 13 activity tests plus 7 existing modal regressions; all 247 Admin tests; built-in-browser synthetic actual-modal lost-response/close/reopen/retry at 360px. EN/TA/SI and keyboard/focus covered by the local component fixture; backend is separately covered by T004 real-PG tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | T006 — Physical-location master data                                                           |
| T006 — Physical-location master data                           | Implemented and focused-verified: bounded four-level model/strict schemas; immutable identity; database parent-kind/version/system/archive guards; sibling/root indexes and one protected virtual chain. Isolated migrated PostgreSQL: 31 location cases plus 94 T001–T004 cases passed. Product counters remain unchanged. The additive rollback/re-upgrade test refers to the historical T006-only portion of undeployed 063; T009 now replaces that declaration with the required high-risk forward-only boundary. Current refusal/re-upgrade preserves nodes; no stock activation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | T007 — Location commands and scoped reads                                                      |
| T007 — Location commands/scoped reads                          | Implemented and focused-verified locally for the master-data schema: inventory.read GET; deliberately granted inventory.locations.manage POST/PATCH; fresh live policy/OTP/elevation, support write prohibition, UUID replay, root-to-node locks, versioned changes, audit rollback, literal scoped search and bounded parent/path context. Evidence: 136 combined PostgreSQL cases (/tmp/atc-t007-pg-context.log; the preceding pg-final log has 135 before the empty-parent-context case), 210 policy/architecture units, 1,835 backend units; agent/API-contract/shared typecheck passed. Nonzero-balance/allocation archive guards now exist and pass T009 API/database tests. T014 now passes test_archive_waits_for_receipt_and_cannot_hide_stock with an actual PostgreSQL lock wait. T023 now adds the open/submitted-count archive guard and create/archive race proof. T029 now verifies unfinished-return protection on an empty written-off bin and release after explicit closure; the final wider cohort passes 646 cases. Whole-wave production activation remains held.                                                                                                                                                                                                                                                                                                                                             | T008 — Location management UI; all later archive guards now verified locally                   |
| T008 — Location management UI                                  | Implemented and locally verified for the staged master API: one lazy Inventory section; URL-owned bounded parent/search/page; native hierarchy links; only allowed child kind; read-only/support gates; protected virtual nodes; retained conflict/uncertain drafts; explicit version refresh and sealed creation retry; existing dirty-navigation guard and mobile drawer close. Evidence: 11 location component tests, 47 App tests, all 258 Admin tests, typecheck/build/bundle/i18n/lint/navigation/agent gates; synthetic browser conflict/review/save, Tamil/Sinhala 360px, stable focus and 317px search width with no horizontal overflow. Full inventory-wave acceptance is still pending.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | T009 — Remaining inventory ledger persistence                                                  |
| T009 — Inventory ledger persistence                            | Implemented and focused-verified: four explicit ledger models; non-sellable/unit/readiness/effect fields with unchanged legacy quantities, flags and mixed known/unknown line snapshots; active-bin/product/composite-FK guards; immutable movements and completed command receipts; deferred final-state conservation with bigint totals, per-bin allocations and int-range rejection. Migration 063 is now high-risk, previous-release-incompatible and recovery-controlled forward-only. Evidence: 164 combined migrated-PG cases (/tmp/atc-t009-pg-snapshots.log), including real commit failures, prior-schema rehearsal and both two-session allocation/product races; 108 focused units and all 1,837 non-integration backend tests (/tmp/atc-t009-backend-all.log); pinned Pyright zero diagnostics; agent/migration/docs/API-contract gates passed. Location archive now blocks nonzero balances and allocations. At that T009 checkpoint no opening balances or posting/writer activation existed; T010/T011 below add isolated posting/reconciliation.                                                                                                                                                                                                                                                                                                                                                                   | T010 — Single inventory posting primitive                                                      |
| T010 — Single inventory posting primitive                      | Implemented and focused-verified: frozen internal intent/receipt schemas; fresh policy/session/support/Buyer ownership checks before replay; actor+semantic UUID binding; sorted location/product/balance locks; final-state validation, allocation ownership, unit snapshots, atomic audit and deferred completion. Expected balance version 0 asserts absence; operator versions are mandatory. Existing order-owned release/dispatch may complete after tracking is disabled; constrained legacy opening is a baseline observation before activation. Evidence: 190 combined migrated-PG cases (/tmp/atc-t010-pg-commit-final.log), including 26 posting cases, parallel UUID/first-balance/opposite-transfer races, cross-buyer mutation/replay denial, audit rollback and incomplete-commit rejection; 67 focused backend units, pinned Pyright zero diagnostics, Ruff/format, agent and documentation gates passed. No HTTP command or legacy writer switch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | T011 — Read-only-first legacy opening reconciliation                                           |
| T011 — Legacy opening reconciliation                           | Implemented and focused-verified: read-only repeatable-read plan, 100-product keyset batches, exact locked counter/unit/per-line ownership recheck, deterministic per-product UUID, virtual legacy_unclassified baseline and fail-closed unknown units/mismatch. Format-2 plans now bind PostgreSQL system_identifier/database/revision into the reviewed hash and recheck them before apply; unavailable identity fails closed. Explicit reviewed-hash apply needs a writer-drain assertion and commits each product for resumability; it neither verifies external recovery/drain evidence nor enables writers. Existing fixtures stay counter-only by default; a new opt-in isolated seed preserves later DDL. Evidence: 207 combined migrated-PG cases, including 17 bootstrap cases and a real default CLI subprocess (/tmp/atc-t011-pg-owner-final.log); 102-product planning, parallel replay, drift refusal, no partial preflight apply, line-removal replay and zero invented physical/damage facts; all 1,837 non-integration backend tests passed (/tmp/atc-t011-backend-all.log), with pinned Pyright zero diagnostics and Ruff/format/agent/docs/API-contract gates passing. T013 regression evidence adds different-reported-cluster refusal and SQL identity-read failure with no writes; the actual CLI reads the cluster ID. See DEPLOYMENT.md for the physical-clone and unverified-production-connection limits. | T012 — Location-aware order creation reservations                                              |
| T012 — Location-aware order creation reservations              | Implemented and focused-verified: deterministic private order/effect UUID fenced before buyer locks; private header and exact line snapshots flushed before one ledger reservation; ready-product/current-price/aggregate availability checks; physical-bin-ID priority then virtual, quarantine excluded, per-line allocation ownership and persisted-owner prohibition. Existing order replay returns its original payload without mutable pricing or a second command; disabled tracking retains false ownership/version 0/no allocation. The established HTTP 200 is preserved instead of the illustrative 201. Evidence: 220 combined migrated-PG cases (/tmp/atc-t012-pg-owner-final.log), including 13 T012 cases with real signed Buyer sessions, two-Buyer last-stock race, duplicate lines, audit/commit rollback, price-conflict header rollback, new-bin race/retry and primitive/adapter unowned-order denial; 74 focused order/inventory/architecture units and pinned Pyright zero diagnostics. Final evidence also includes all 1,837 non-integration backend tests (/tmp/atc-t012-backend-final.log), 91 corrected order/inventory/offer units, pinned Pyright zero diagnostics, Ruff/format, agent/docs and unchanged API-contract checks; lifecycle/catalog conversion remains mandatory and this partial wave is not releasable.                                                                                | T013 — All reservation release/dispatch/lifecycle adapters                                     |
| T013 — Allocation-backed lifecycle effects                     | Implemented and focused-verified locally: cancellation/rejection/expiry release original allocations after runtime disable; partial/explicit-zero/implicit-full dispatch consumes picked segments first and clears the full reservation; reapproval reserves a new version; reduction/removal releases before deleting lines and retains immutable per-line movement snapshots. Same-state is a no-op. Stable per-order scopes/effect UUIDs precede row locks; expiry prepares the whole batch and reused sessions discard prior transaction markers. Evidence: 255 migrated PostgreSQL cases (/tmp/atc-t013-pg-atomic-final.log), including 19 T013 cases, 14 existing lifecycle parameter cases and two opening-target regressions; 126 focused units. Final checks passed: all 1,837 non-integration backend tests (/tmp/atc-t013-backend-final.log), pinned Pyright 0 errors/0 warnings, Ruff/format, agent, docs and unchanged API-contract gates. Catalog and physical command conversion and whole-wave release remain pending.                                                                                                                                                                                                                                                                                                                                                                                              | T014 — Receipts, free transfers and order-owned picking                                        |
| T014 — Receipts, free transfers and order-owned picking        | Implemented and focused-verified locally: three strict support-forbidden POST APIs, fresh persona/live session/OTP/elevation/capabilities before actor-bound canonical UUID replay, active-bin and balance/order-effect version checks. Receipt records reference/reason and sellable/quarantine stock; transfer cannot consume reservation/picks; pick/relocate/unpick move exact owned stock/allocation and preserve global totals. Order scope precedes UUID/header; exact replay survives terminal transitions and returns original effect version. Evidence: 294 migrated PostgreSQL cases (/tmp/atc-t014-pg-complete.log), including 39 T014 cases, real archive/receipt lock wait, pick/cancel and opposite-transfer races, parallel UUID/lost-response retry, no-effect denials and audit rollback. All 1,837 backend units (/tmp/atc-t014-backend-final.log), 74 focused units, pinned Pyright zero diagnostics, Ruff/format and shared typecheck passed. API export adds exactly three paths without changes to existing paths/schemas; final docs/agent/API-contract gates passed (logs /tmp/atc-t014-docs-final.log, /tmp/atc-t014-agent-final.log and /tmp/atc-t014-api-final.log). No inventory activation, UI or production change.                                                                                                                                                                                  | T015 — Fence catalog stock writes and initialize new products                                  |
| T015 — Catalog inventory boundary                              | Implemented and focused-verified locally: canonical/compatibility stock fencing preserves omitted/unchanged values; all four creation paths prepare private IDs/UUID/location locks, initialize after insert/flush and commit product/opening/audit together. Missing callbacks fail closed. Unit changes require empty counters/balances/allocations and archived active price rules; increment unit version without rewriting quantity/history. Evidence: 351 migrated PostgreSQL cases (/tmp/atc-t015-pg-complete.log), including 57 T015 cases, creation/zero/disabled observations, four-way missing/initializer/audit rollback, actual mixed-batch lock wait, all write paths, unit/history and finite future-rule guard probe. The final full backend run passed all 1,840 non-integration tests, including 102 focused catalog/architecture cases and the named no-cycle/composition regression; pinned Pyright zero diagnostics, Ruff/format, backend build/runtime smoke, agent, docs and unchanged API-contract gates passed. Detailed evidence follows below. The existing DAG remains acyclic. No stock activation or production change.                                                                                                                                                                                                                                                                               | T016 — Unify sellable availability consumers                                                   |
| T016 — Sellable availability consumers                         | Implemented and focused-verified locally: catalog filters/facets/cards/details, draft normalization, checkout, bootstrap/cockpit metrics and stock-alert subscription/worker use on-hand minus reserved minus non-sellable when tracking is enabled. Admin responses add nullable quantity/readiness metadata; Buyer hidden-stock and disabled semantics remain unchanged. Existing catalog.read → inventory.read prerequisite protects the new fields. Evidence: 358 migrated PostgreSQL cases (/tmp/atc-t016-pg-complete.log), including 7 T016 cases and two alert cycles, all 1,841 backend units (/tmp/atc-t016-backend-complete.log), 18 Admin/Super Admin component cases, pinned Pyright zero diagnostics, shared/Admin typecheck, Ruff/format, backend build/runtime smoke, agent and API-contract passed. Closed consumer inventory and scope/evidence limits follow below. Full wave remains inactive.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | T017 — Bounded inventory balance/movement reads                                                |
| T017 — Bounded inventory balance/movement reads                | Implemented and focused-verified locally: two no-store inventory.read GETs, ≤100 rows, exact/descendant location and readiness filters, paired inclusive UTC movement dates (≤366 days), stable time/id order and joined provenance. Non-order readers cannot filter by or receive order/source/line identifiers. History retains its immutable unit basis. New history/order/kind indexes extend only undeployed 063. Evidence is recorded below; this is not activation or release acceptance.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | T018 — Inventory quantity/history interface                                                    |
| T018 — Inventory quantity/history interface                    | Implemented and focused-verified locally: Locations/Balances/Movements tabs, URL-owned filters/server pagination, separate selling-unit quantities/readiness/provenance and permission-aware order links. inventory.adjust-only, support-forbidden receipt/transfer forms use required reference/reason, explicit version/unit previews, manual conflict refresh and session-scoped exact-intent retry. Existing App dirty guards and shared Dialog/Pagination remain in use. Focused tests, actual synthetic-browser evidence and verification limits are recorded below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | T019 — Reason-coded adjustment proposals                                                       |
| T019 — Immutable reason-coded adjustment proposals             | Implemented and focused-verified locally: strict 1–100-line intents, fresh inventory.adjust/live-session/support gates, actor/hash replay before mutable validation, active initialized scope, locked version/unit/balance snapshots and bounded C06 previews. Migration 064 is additive to 063, preserves legacy rows and submitted evidence across application rollback/re-upgrade. No stock/ledger/legacy-adjustment effect occurs on proposal. Evidence: 418 selected migrated PG cases (49 T019), 1,841 backend units and static/contract gates, detailed below. No API/decision/UI or activation is claimed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | T020 — Independent adjustment decisions                                                        |
| T020 — Independent adjustment decisions                        | Implemented and focused-verified locally: five scoped HTTP methods, independent apply/reject including Super Admin, unchanged baseline/unit checks, own submitted cancellation, rejection without stock effect, actor/body/UUID-bound replay and terminal state guards. Ledger, legacy adjustment, header and audit effects commit atomically. Evidence: 442 selected migrated PostgreSQL cases (73 adjustment cases), 1,841 backend units, zero-diagnostic types and static/API/docs gates. No adjustment UI or production activation is claimed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | T021 — Adjustment preview/approval/recovery UX                                                 |
| T021 — Adjustment review and recovery UI                       | Implemented and focused-verified locally: URL-owned state/list/detail, signed before/delta/after previews, separate submitted/applied states, self-decision suppression, independent decision metadata and exact command history links. Session-memory UUID/body recovery, revocation cleanup and manual stale replacement are covered. EN/TA/SI parity, 80 focused Admin cases, 82 selected PG cases, build/static gates and actual synthetic-browser interactions passed; final focus correction separately passed 11 adjustment cases. No live authenticated UI-to-DB or production acceptance is claimed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | T022 — Inventory count baselines                                                               |
| T022 — Count sessions and immutable baselines                  | Implemented and focused-verified locally: InventoryCount/Line, strict owning schemas and additive 064 count tables. Physical bin and bounded selected set, frozen quantity/version/unit baselines, NULL unentered observations, creator/version-bound recording and immutable terminal evidence are enforced. No stock/reservation effect or checkout freeze. Evidence: 464 selected migrated PostgreSQL cases (21 count cases), 1,841 backend units, types/static/migration/API/docs gates. No count service/route/UI or production activation is claimed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | T023 — Count create/record/submit API                                                          |
| T023 — Count creation, recording and submission                | Implemented and focused-verified locally: five read/create/record/submit HTTP methods with separate inventory.read/count capabilities, fresh sessions/support denial, original creation replay and version-only observation recovery. Complete unchanged baselines, current reserved coverage and no-double-counting variances are required for submission. No stock/ledger effects. Open counts protect empty bins; archive races serialize. Evidence: 486 selected PG cases (43 count), 1,841 backend units, types/static/API/agent/docs gates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | T024 — Independent count application/cancellation                                              |
| T024 — Independent count application and cancellation          | Implemented and focused-verified locally: server-derived all-or-nothing variances, independent apply/reject with current baseline/unit/quantity checks, one posting command plus atomic legacy/header/audit evidence, zero variance without movements and creator version-only cancellation. Retained decision commands use canonical frozen-intent replay. C05 self-reject gap in T020/T021 is corrected in API/UI, with no success-audit effect on denial. Evidence: 504 selected PG cases (60 count, 74 adjustment), 1,841 backend units, 11 adjustment UI cases and actual synthetic own-cancel browser check plus static/API/docs gates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | T025 — Count entry/review UI                                                                   |
| T025 — Count entry and reconciliation review                   | Implemented and focused-verified locally: explicit one-bin/product selection, blank/zero-safe observations, completeness/variance/reserved preview, keyboard navigation, submitted lock, independent apply/reject, creator cancellation and exact command attribution. UUID-backed uncertain requests retain exact volatile intent; version-only writes require a fresh read. Current joined SKU/name/activity metadata does not change immutable baselines/receipts. Evidence: 506 selected PG, 1,841 backend units, 100 Admin cases including 20 count UI cases, 6 access-hook cases and built-in synthetic browser checks at 360px/desktop.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | T026 — Return persistence; keep activation held.                                               |
| T026 — Physical-return persistence                             | Implemented and focused-verified locally: six additive 065 tables; approved same-order claim/line/product binding, immutable unit/auth scope, append-only receipt/disposition/operation facts, unique identities/command links and cumulative quantity guards. No historical backfill or commercial mutation. Evidence: 531 broader PG cases and 32 later focused return cases, 1,841 backend units, clean Pyright/API/migration/static gates. Downgrade is storage-preserving no-op plus tested idempotent re-upgrade, not prior-binary/schema rollback acceptance.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | T027 — Bounded delivered-goods authorization/read API.                                         |
| T027 — Bounded return authorization/read                       | Implemented and focused-verified locally: delivered-order/approved same-order claim lines, known shipped and complete historical unit matching, cumulative order-root capacity, original actor/body/resource UUID replay, fresh permissions/support denial and atomic success audit. Bounded read/detail is orders.read scoped. No stock or commercial effect. Evidence: 564 broader PG, 59 later focused return cases, 1,841 backend units, clean Pyright and static/API/docs gates. Actual two-claim lock wait and one-winner refusal pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | T028 — Actual return receipt/quarantine posting.                                               |
| T028 — Actual return receipt/quarantine posting                | Implemented and focused-verified locally: partial explicit active-bin receipts, current return/balance/unit checks, order-root cumulative capacity and exact actor/body UUID replay. One canonical command posts equal on-hand/non-sellable additions; available/reserved/picked and commercial facts stay unchanged. Receipt/state/audits are atomic. Evidence: 595 final wider PG, 89 focused return cases, 1,841 backend units; actual two-identity race, retry, rollback, reservation/pick and lock-order cases pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | T029 — Independent inspection/restock/write-off/closure.                                       |
| T029 — Independent return inspection and terminal actions      | Implemented and focused-verified locally: independent inspector (including Super Admin), receipt-owned bounded quarantine, atomic pure/mixed stock disposition, explicit short-close waiver and pre-receipt-only cancel. Current-authority actor/body/source/action UUID replay, concurrency, rollback, tracking/version/unit/scope denials and no financial effects pass. T007 unfinished-return archive guard is complete locally. Evidence: 140 focused PG, 646 broader PG, 1,841 backend units; clean Pyright/types/contracts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | T030 — Physical-return operator UI.                                                            |
| T030 — Order-owned physical-return interface                   | Implemented and focused-verified locally: approved claim choices/known maximum, original-unit quantities, capability-separated versioned actions, quarantine/financial separation, independent inspector, explicit waiver/cancel and exact volatile request recovery. Parent dirty/focus/identity guards and EN/TA/SI are integrated. Added bounded private options/current receipt-line reads without Buyer DTO change. Evidence: 652 wider PG, 103 Admin, 33 backend contract cases; build/types/budgets/i18n/lint and synthetic mobile/desktop browser workflows pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | T031 — Commercial customer category persistence.                                               |
| T031 — Independent commercial-category persistence             | Implemented and focused-verified locally: catalog-owned empty category/nullable buyer mapping/single revision/append-only operation models; frozen additive 066 with retained identities, native version/FK/JSON constraints and storage-preserving downgrade/re-upgrade. No auth persona, business_type/report snapshot, seeded assignment or pricing resolver change. Evidence: 14 focused PG, 666 wider PG and 59 architecture/migration/capability cases; migration/API/docs/static gates pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | T032 — Authorized commercial-category management and eligibility.                              |
| T032 — Authorized commercial-category definitions              | Implemented and focused-verified locally: bounded buyers.read listing; customer.categories.manage creation/versioned patch; current session/persona/prerequisites, Catalog Staff/support denial, canonical actor/body UUID replay and no-op/stale semantics. Exclusive pricing fence precedes category rows; effective changes bump revision once with atomic old/new audit. Archive guards assignments and active rule references. Evidence: 41 focused PG, 693 wider PG, 1,841 units and clean types/contracts/static gates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | T033 — Explicit versioned buyer-category assignment.                                           |
| T033 — Versioned explicit buyer-category assignment            | Implemented and focused-verified locally: amended absent version 0/first write 1; private pinned GET and exact current-authority UUID PUT; active-buyer/category validation, retained clear/no-op receipts, fresh post-wait checks and canonical lock order. Assignment/version/revision/audit/receipt are atomic; existing profile/order/report/prices stay unchanged. Evidence: 81 focused PG, 733 broader PG, 59 contract/architecture/migration checks and clean types/API/static gates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | T034 — Localized commercial-category and buyer-assignment UI.                                  |
| T034 — Localized commercial category controls                  | Implemented and focused-verified locally: one URL-owned Pricing subview, minimal authorized buyer picker and exact category reader; capability/support boundaries, explicit unassigned/version/inactive history, shared confirmations, EN/TA/SI, dirty guards and identity-scoped volatile exact retry. Conflicts retain draft; version-only PATCH requires fresh review. Evidence: 88 focused / 740 wider PG, 20 Admin and 33 backend contracts, 6 shared access, synthetic mobile/desktop browser workflows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | T035 — Contextual price-band persistence.                                                      |
| T035 — Contextual price-band persistence                       | Implemented and focused-verified locally: exact LKR numeric bands with one target, immutable product/threshold/unit/creation identity, positive quantity/version and active/inactive uniqueness; no-delete trigger and retained downgrade/re-upgrade. Strict canonical/money request schemas and real active-rule guards; no historical price changes or resolver activation. Evidence: 210 focused PostgreSQL, 1,841 backend units, 60 contract/architecture/migration checks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | T036 — Authorized monotonic pricing-rule management.                                           |
| T036 — Authorized monotonic rule management                    | Implemented and focused-verified locally: private manager API, active target/unit and full band validation; actor/body UUID replay, versioned no-op/stale PATCH, atomic revision/audit and support/session/elevation boundaries. Existing catalog/bulk/checkout share C03 pricing fences with fresh post-wait authority and once-per-command revision. Evidence:251 focused /846 wider PG,1,841 units,60 contracts and clean static/API gates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | T037 — Deterministic contextual resolver.                                                      |
| T037 — Deterministic context-price resolver                    | Implemented and focused-verified locally: explicit server-derived context/revision, exact minimum price with stable tie precedence and winning provenance, shared SQL/Python policy, bounded batch loading and strict principal/unit validation. Runtime catalog/checkout integration remains later.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | T038 — Contextual catalog surfaces.                                                            |
| T038 — Contextual catalog read surfaces                        | Implemented and focused-verified locally: one authenticated pricing context across cursor/compat/detail/bootstrap, actual minimum-quantity price and explicit availability metadata, matching SQL sort/seek/facets, contextual cursor isolation and preserved offer expiry. Private/no-store and staff base/offer paths remain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | T039 — Quantity quotes, authoritative checkout and reorder.                                    |
| T039 — Quantity quotes and checkout                            | Implemented and focused-verified locally: authenticated aggregate quotes; authoritative submission and current reorder; immutable new provenance and untouched legacy lines; fresh session before replay; fixed fence order. 17 signed PostgreSQL cases, 956 broader PG and 1,879 backend units pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | T040 — Buyer cart quote review and safe retry UX.                                              |
| T040 — Buyer cart quote review                                 | Implemented and locally verified: exact server totals/decimal expectations, scoped quote cancellation, identity changes, explicit price review and preserved uncertain-order retry; localized quantity-price card hints. 54 focused and 184 Buyer tests pass; synthetic desktop and 360px browser workflows exercised.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | T041 — Pinned local workbook parsers.                                                          |
| T041 — Local workbook parser prerequisites                     | Implemented and focused-verified locally: exact three approved hashed runtime/test pins, no other version changes, and missing/disabled XML guard fails closed. Three focused tests pass; the dependency task itself adds no upload route.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | T042 — Bounded CSV/XLSX decoding.                                                              |
| T042 — Bounded CSV/XLSX decoding                               | Implemented and focused-verified locally: strict in-memory CSV and table-only guarded XLSX, explicit sheet/delimiter, bounded sizes and early hostile archive/XML/formula rejection; 30 focused tests pass. The decoder itself never writes catalog data.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | T043 — Immutable reviewed plans.                                                               |
| T043 — Immutable reviewed plans                                | Implemented and focused-verified locally: actor-scoped immutable preview storage, reconstructible hash, bounded payload and concurrent quota, retained committed evidence, and additive 067 migration. Ten isolated PostgreSQL tests cover ownership, integrity, limits, expiry and migration rehearsal. The storage task itself adds no endpoints.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | T044 — Authoritative import previews.                                                          |
| T044 — Authoritative import previews                           | Implemented and focused-verified locally: bounded CSV/XLSX mapping, exact typed values, actor-owned paged previews and effective permission checks, fixed generated SKUs, safe diffs and stock-change rejection. Eighteen isolated PostgreSQL tests and nine mapping tests pass; the preview task adds no import UI.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | T045 — Atomic reviewed-plan commit.                                                            |
| T045 — Atomic reviewed-plan commit                             | Implemented and focused-verified locally: fixed-SKU, sparse, actor-authorized commit with version/unit rechecks, ordered locks, per-row audit, inventory opening and exact operation replay. Twenty-three isolated PostgreSQL tests cover collisions, concurrency, rollback, permission/session loss, support prohibition, expiry and paged receipts. Full release verification remains pending.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | T046 — Import mapping and review UI.                                                           |
| T046 — Import mapping and review UI                            | Implemented and focused-verified locally: scoped Admin mapping, paged server review, explicit confirmation and uncertain-outcome recovery. The isolated browser/API/PostgreSQL journey passed for two creates, one update, dropped response recovery, replay and an invalid batch. All 347 Admin tests passed; a synthetic 360px browser walkthrough covered English, Tamil and Sinhala. Full release verification remains pending.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | T047 — Sparse controlled bulk-edit previews.                                                   |
| T047 — Sparse controlled bulk-edit previews                    | Implemented and focused-verified locally: bounded explicit catalog selections and inventory-proposal previews with field authorization, version checks, sparse diffs and no business writes. Eighty-nine isolated PostgreSQL preview/adjustment tests and 55 architecture/parser checks passed. Inventory proposals are explicitly pending approval; at this checkpoint bulk commits and UI were pending.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | T048 — Commit reviewed bulk plans through owning services.                                     |
| T048 — Commit reviewed bulk plans through owning services      | Implemented and focused-verified locally: exact, atomic sparse catalog commits and replay; inventory commits create one plan-linked proposal without changing stock until independent approval. A 126-test isolated PostgreSQL regression wave covers import, previews, commits, inventory decisions, collisions, stale versions and rollback. Production and full release gates remain pending.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | T049 — Bounded selection and bulk-edit confirmation UI.                                        |
| T049 — Bounded selection and bulk-edit confirmation UI         | Implemented and focused-verified locally: explicit bounded selection, sparse review, separate inventory proposal and session-scoped recovery. All 356 Admin tests and the real isolated catalog preview/commit browser journey pass. A synthetic 360px browser walkthrough covered proposal wording, interrupted-request recovery, focus and EN/TA/SI; a real inventory UI-to-database browser journey and release gates remain unverified.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | T050 — Minimal assigned-task model and immutable history.                                      |
| T050 — Assigned-task model and immutable history               | Implemented and focused-verified locally: constrained task records, append-only history and operation receipts, with no automatic assignments or grants. Four isolated PostgreSQL tests, 20 schema/architecture checks, migration safety, docs and Python type checking passed. Task APIs, UI and production activation remain pending.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | T051 — Permission-scoped task creation, reassignment and reads.                                |
| T051 — Permission-scoped task creation, reassignment and reads | Implemented and focused-verified locally: own-task reads, manager-only delegation, minimal eligible-assignee picker, current-authority replay and versioned edits. Ten isolated PostgreSQL tests cover ownership, eligibility, concurrent revocation, session loss, conflicts and audit rollback; 60 schema/architecture/policy checks, generated contract and Python type checking passed. Task UI and production remain pending.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | T052 — Delegation and assigned-task detail UI.                                                 |
| T052 — Delegation and assigned-task detail UI                  | Implemented and focused-verified locally: permission-gated task navigation, URL-owned details, eligible-assignee editing, Colombo dates, exact create recovery and preserved version-conflict drafts. Ten focused UI cases passed; an isolated browser/API/PostgreSQL journey verified creation, dropped-response replay and concurrent edits at 360px. A synthetic built-in browser walkthrough covered EN/TA/SI, focus and no horizontal overflow. Production and full release gates remain unverified.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | T053 — Task state machine and accountable transitions.                                         |
| T053 — Task state machine and accountable transitions          | Implemented and focused-verified locally: versioned, actor-scoped transitions, independent manager reopen, retained exact replay and no-op receipts, with no order or stock mutation. A 22-test PostgreSQL task wave and 77 schema/architecture/policy checks passed, including reassign/complete races, revocation and audit rollback. Transition controls and production remain pending.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | T054 — State actions and compact task history.                                                 |
| T054 — State actions and compact task history                  | Implemented and focused-verified locally: server-permitted transitions, reasons, explicit conflict recovery, exact retry and retained completion history. Seventeen focused UI tests and a 23-test isolated PostgreSQL wave passed; an isolated 360px browser/API/PostgreSQL journey exercised completion and reopening. A synthetic built-in browser check covered focus and English, Tamil and Sinhala dialogs. Full release gates and production remain unverified.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | T055 — Typed business-context slots.                                                           |
| T055 — Typed business-context slots                            | Schema and wire validation implemented and focused-verified locally: nullable single order, product and location foreign keys reject nonexistent records and protect referenced records from deletion; archive preserves links. Twenty-seven disposable PostgreSQL task tests, 29 focused validation tests, migration safety and Python type checks passed. Versioned context writes and authorization remain T056.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | T056 — Authorize context links and reassignments.                                              |
| T056 — Authorized task context                                 | Implemented and focused-verified locally: manager/assignee owning-read checks, redacted projections, restricted reassignment, versioned audited updates and exact replay. A 35-test disposable PostgreSQL task wave covers revocation while waiting, missing/archived targets, mismatch, replay, audit and denied order mutation; 68 schema/architecture/policy tests and API contract checks passed. UI context navigation and production remain pending.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | T057 — Authorized context picking and navigation.                                              |
| T057 — Authorized task context UI                              | Implemented and focused-verified locally: permission-scoped owning readers, redacted context, explicit version-conflict review, exact retry and URL-preserved return navigation. Twenty-four focused Admin tests passed, including draft protection and focus; an isolated 360px browser/API/PostgreSQL journey saved a product link and returned from the catalog. A synthetic built-in browser check covered restricted context, editing and Tamil/Sinhala reflow. Production and full release gates remain unverified.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | T058 — Bounded public offline guide.                                                           |
| T058 — Bounded public offline guide                            | Implemented and verified locally on 31 Oct 2026: successful responses supply only the two public availability flags and original fetch time; editable endpoint wording is discarded and replaced with the user-approved fixed EN/TA/SI copy. The 32 KiB bound, 24-hour expiry, legacy normalization, and exclusion of private fields remain. Twelve sanitizer/storage tests, four Buyer rendering/focus tests, and all 16 built-output PWA tests passed, including the live-headline mismatch and blank-translation case. Expired snapshots are removed while the app runs or at its next launch; a closed browser may delay physical deletion. No private API cache or service-worker runtime cache was added. Production/device acceptance remains unverified.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | T059 — Offline guide presentation and reconnect boundary.                                      |
| T059 — Public offline guide presentation                       | Implemented and focused-verified locally: the Buyer connection boundary offers an unexpired public guide with a UTC timestamp and stale warning while business content remains blocked; closing returns focus. Nine Buyer and 18 shared focused tests passed, as did all 16 built-output PWA browser scenarios. A 360px built-in-browser check exercised offline display and focus return. Production and device acceptance remain unverified.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | T060 — Cross-feature conservation, privacy and retry journeys.                                 |
| T060 — Cross-feature journeys                                  | Focused verification passed: five tests on isolated migrated PostgreSQL with signed HTTP principals cover two-bin inventory conservation, returns and independent correction, two-buyer price/sort/isolation/replay, private notes, linked task redaction, and the 5,000-row preview and concurrent import commit. One real-service Chromium journey with separate operator and Buyer sessions exercised pricing and order APIs, return authorization/receipt/inspection and independent correction dialogs, private activity, task transitions/redaction, reviewed import/replay, and English/Tamil/Sinhala task entry and import dialogs at 360px. A separate built Buyer PWA test with real isolated auth/API verified the saved guide, no cached API responses, offline write failure and no replay on reconnect; the 16-scenario synthetic PWA suite also passed. Physical-device checks and full release gates remain outstanding.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | T061 — Contracts, localization and owning documentation.                                       |
| T061 — Contracts, permissions and owning documentation         | Focused verification passed: the live-generated OpenAPI exactly matched the tracked contract, generated TypeScript contract, locale parity and docs gates passed, and 58 access-policy/architecture unit tests passed. Seven isolated PostgreSQL cross-feature tests passed, including route-inventory coverage and SQL/Python parity across Admin permissions and each individual deny. Lifecycle and offline-retention documentation now state the implemented boundaries. Production and full release evidence remain separate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | T062 — Qualify the exact candidate and prepare the operational handoff.                        |
| T062 — Candidate qualification                                 | Local `pnpm run test:ci` completed successfully on 1 Nov 2026 on the uncommitted working tree based on `ba7a5952df6aa336ffed2b7efb30f610f2458fb7`: 2,087 backend unit, 1,499 PostgreSQL integration, 16 built-PWA and 214 blocking browser tests passed; one browser case was skipped. The separate `pnpm run check:phase` gate also passed on the formatted working tree. No clean committed candidate has been qualified. Latest read-only production evidence (2026-10-31 22:53 UTC) found the storage monitor healthy but the newest Recovery Point incomplete, the writer fence blocked, and Neon mirror unhealthy; the installed release plan was last observed stale at 21:52 UTC. Recovery Point, writer fencing, compatible fallback/rehearsal and exact-candidate release gates remain open.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Run required checks and preserve the prior production rollback target and recovery boundaries. |

**T062 update — 2 November 2026:** the row above records the earlier local snapshot. The hosted Release Gate passed all four jobs for committed `4a569ae13dcc62598d33495380cbb2d18668b04c`; Production CD then failed because recovery-controlled activation was pending root review. Recovery Point, writer fencing, compatible fallback/rehearsal and production acceptance remain open. The current local handoff changes are not covered by that hosted gate.

**Read-only production observation — 2 November 2026, 06:19–06:28 Qatar:**
the deployed application marker was `fad70ddcd053b29f3bebcd4e4485e69707088bdb`
and the database revision was `058_explicit_fulfillment`. Encrypted database/media
backup freshness passed. The latest Neon mirror attempt
failed preflight with `slot_wal_budget_low`; its last successful cycle was
24 October at 23:00:57 Qatar. The inactive slot was reserved and had no reported
invalidation, with 880,314,192 bytes retained and 204,596,040 safe WAL bytes,
below the configured 268,435,456-byte minimum. The mirror timer was enabled and
active. The source catalog did not match its approved fingerprint; the target
did match, with 48 source and target tables and no unready subscription tables.
The subscription was paused with no workers. The recovery activation marker was
present. The local recovery plan profiles end at schema 069 while migration 072 is also high risk; schema-072
recovery qualification and a fresh production cutover review remain outstanding.
No production services, data, configuration or Recovery Point records were changed.
An isolated PostgreSQL migration test now also verifies the complete saved
queued/processing campaign snapshots and limits changes to the intended legacy
job fields; it passed 1/1. This does not qualify a fallback application.

The local recovery operator now verifies the plan-bound migration image's
Alembic head and complete revision chain before fencing and again before
migration. Focused recovery tests passed, and a network-isolated container test
accepted a locally built 069 image and rejected a 072 image against the 069
profile. This strengthens the existing profiles only: modified tool hashes
require fresh rehearsal, and no schema-072/073 compatible fallback is qualified.

At 06:35 Qatar, the newest Recovery Point metadata (`RP-20261102-032214`)
reported `verified`, both checksum fields present, the deployed application SHA
above and schema 058. It has not been staged or validated for the current
candidate. The read-only writer observer remained blocked with 11 running
non-database containers and 22 database clients; it does not prove host-job,
ingress or root-operator fencing.

OQ-06 decision, 2026-10-30, confirmed 2026-10-31: the user approved the bounded public delivery/pickup snapshot and specifically approved its existing fixed EN/TA/SI fallback copy. The implementation retains only the two public availability booleans, original successful fetch time, and that bundled wording; editable endpoint strings (including the live headline and blank translations) are ignored. The approval does not authorize private offline data, API caching or background replay; release remains subject to the separate Recovery Point, writer-fencing and compatible-rollback gates.

Historical T062 gate evidence: the `b1ad4313` Release Gate failed all four jobs; its
Production CD was skipped. The first full local integration rerun passed 1,450
cases and failed four; after fixture and rehearsal corrections, the full isolated
integration rerun passed 1,455 PostgreSQL cases and the auth integration checks.
The first `test:ci` attempt built successfully but stopped at Python test collection:
the system FastAPI was older than the repository's pinned version. A second attempt
used the hashed Python test lock in a separate Python 3.12 environment.
It has passed builds, 1,948 backend unit tests, frontend and database-backed auth
coverage, and 97% changed-line coverage against the current `origin/main`; its
integration stage passed 1,455 PostgreSQL tests and the built PWA stage passed 16
tests. The browser stage found a Super Admin override fixture without the unit
snapshot required by the ledger; the API rejected the operation with 409. The seed
has been corrected. That run finished with 104 browser tests passing, the override
failure, one retry-only failure caused by mutated serial test state, and 108
dependent tests not run. A fresh no-retry `test:ci` subsequently passed on the
corrected working candidate: 1,948 backend unit tests, 1,455 PostgreSQL tests,
16 built PWA tests and 214 browser tests passed; one opt-in real-service PWA case
was skipped by that command and had passed separately. The corrected Super Admin
override and password-recovery journey passed on its first attempt. The separately
required no-retry blocking gate also passed 214 browser tests and 16 built PWA
tests, with the same separately verified opt-in PWA case skipped. The separate `pnpm run test` command
passed, including the shared, Buyer, Admin, Super Admin and auth suites. The frontend bundle-budget check
also passed. The previous `check:phase` passed its agent and migration checks, then
failed because Prettier reported the supplied backlog specification. Another
documentation commit has formatted that file. A subsequent phase check stopped
when concurrent working-tree edits removed a tracked verification-log index entry;
after restoring that entry without discarding the other edits, `check:phase` passed
on the shared working tree. The exact committed candidate still requires its own
qualification because the worktree contains separate documentation edits.
The four pure test files named in the implementation specification were also run
after commit `3e589821`: all 85 tests passed in the pinned Python environment.
On clean candidate `48d38e53`, `check:phase` and `test:ci` passed, including
1,948 backend units, 1,455 PostgreSQL integration tests, 16 built PWA checks and
214 browser cases; one separately exercised opt-in PWA case was skipped. A separate
no-retry blocking run failed two Buyer responsive tests with navigation/evaluation
timeouts during high host load; 212 passed and one was skipped. Load is a possible
contributor, not a proven cause. The blocking gate must pass on a fresh candidate.
On clean candidate `d9439f11`, `check:phase`, the no-retry blocking gate and
`test:ci` passed. The latter passed 1,948 backend units, 1,455 PostgreSQL tests,
16 built PWA checks and 214 browser cases; one opt-in PWA case was skipped. The
blocking run passed the same PWA and browser counts, including both widths that
timed out previously. This is local candidate evidence, not production cutover,
Recovery Point, writer-fencing, or compatible rollback evidence.
Public liveness reported
production source `fad70ddc`; the latest fully successful Production CD run reported
`1b65314f`. Neither observation alone establishes a schema-compatible rollback or
the required Recovery Point. No candidate deployment is claimed.

**Operational evidence refresh — 2026-10-31, 11:43 UTC:** local changes are
being verified on a working tree based on exact `origin/main`
`bd3819fd3bf96e5c98d8098bf3906ed056588b33`; they are not committed. That SHA
passed Release Gate run `41189060196`; Navigation Stability run `41189070578`
passed. Production CD run `41191516529` stopped before build/activation at the
recovery-controlled high-risk migration guard. The VPS remains on application
`fad70ddcd053b29f3bebcd4e4485e69707088bdb` and database head
`058_explicit_fulfillment`; candidate source head is `068_internal_tasks`.

The 2026-10-31 checkpoint attempt refreshed the encrypted PostgreSQL archive,
completed media reconciliation and generated a 6,856-object manifest, but
off-host verification failed. At 11:09:50 UTC its verification report was from
2026-10-30 03:15:31 UTC; PostgreSQL, media and media-reference reports were
fresh. A media-reference-only run then created `RP-20261031-110926` with status
`verified` despite stale off-host verification. This record is **not an accepted
Recovery Point** and is preserved for audit. A sanitized off-host verifier retry
at 11:35:19–11:35:45 UTC failed with six HTTP 449 mentions and two difference
reports; no object names were retained in this evidence. At 11:41:20 UTC the
backup-health gate still failed: PostgreSQL age 1,447 seconds, media age 458
seconds, verification age 116,749 seconds, and media-reference age 1,914
seconds. A scheduled media-copy job then started at 11:43:24 UTC and was still
active at 11:43:55 UTC. The failed verifier report remains the blocking health
check. The local recorder, health gate and controlled-release validator now
reject stale, future-dated or timezone-naive component reports; those corrected
scripts are not deployed.

A read-only Neon probe at 11:41 UTC found all 48 published tables ready, the
subscription paused with no worker, and a valid inactive logical slot retaining
713,728,648 bytes against its 1,073,741,824-byte limit (371,181,584 bytes safe
WAL remaining). The status file still records last success at
`2026-10-24T20:00:57Z`; the latest attempt at 11:00 UTC failed with
`schema_drift`. Its timer is enabled and active, with the next run at 12:00 UTC.
The read-only writer-fence probe at 11:43:55 UTC returned `blocked`: 11 running
AlphaTrade non-database containers and 20 PostgreSQL clients. Host-job, ingress,
Neon and RustFS fences were not proven; no writer was stopped.

`pnpm run test:ci` passed before the final fractional-age boundary correction:
1,993 backend unit tests, 1,486 PostgreSQL integration tests, 16 built-PWA
checks and 214 browser tests passed, with one opt-in test skipped. After that
correction, all 95 focused recovery tests passed. `pnpm run check:agent`,
`pnpm run check:docs`, Python lint/format checks and the repository format check
passed.
`pnpm run check:phase` remains failed at the Pyright quality ratchet with 17
warnings in untouched files and zero errors; the baseline was not weakened.

The checked-in recovery release plan still targets schema 060 and fallback
`7748c2a2`, while this candidate targets schema 068; neither that old plan nor
an older application binary proves a compatible post-schema fallback. No
production activation, migration, restore, schema change or writer stop occurred.
The stale-verification Recovery Point, blocked writer fence, mirror
`schema_drift`, missing schema-068 rollback plan and failed local phase gate mean
T062 is not complete and this candidate is not released.

**Operational evidence refresh — 2026-10-31, 12:21 UTC:** a fresh production
Recovery Point was created for the currently deployed application
`fad70ddcd053b29f3bebcd4e4485e69707088bdb` and schema
`058_explicit_fulfillment`: `RP-20261031-121410`, status `verified`, created
`12:14:10Z`. Its PostgreSQL archive completed at `12:11:10Z`, media copy at
`12:12:23Z`, off-site verification at `12:13:59Z`, and media-reference check at
`12:14:10Z`. The database archive and checksums are present; the media manifest
contains 5,920 objects. The checkpoint retained three verified records, the
configured maximum, and restored the previously active backup timers. A fresh
health check at `12:21:36Z` passed all four components (ages 626, 553, 457 and
446 seconds against their configured limits).

The earlier 35-object source-only media difference was caused by objects
uploaded during or after the previous copy window: 20 were modified during that
copy and 15 afterward. The next scheduled media cycle completed successfully;
the subsequent one-way parity check found 4,976 matching product objects with
zero differences. Read-only checks of the product, feedback and claims off-site
pairs also exited successfully with no differences. No object names or contents
were retained in this evidence.

The complete local `pnpm run test:ci` run passed on the `bd3819fd` source plus
the recovery hardening working-tree changes: 1,993 backend unit tests, 1,486
PostgreSQL integration tests, 16 built-PWA checks and 214 browser tests passed;
one configured opt-in browser test was skipped. This was run with the isolated
Python 3.12 environment because the checkout's Python 3.11 virtualenv target is
missing. `pnpm run check:phase` still fails its existing Pyright warning ratchet
on 17 warnings in untouched files, with zero errors; no baseline was relaxed.
After this evidence update, `pnpm run check:agent` passed, `pnpm run check:docs`
passed, `pnpm run format:check` passed, and
the four focused recovery suites passed 95 tests. The full `test:ci` result
predates only this documentation refresh; production CI/release evidence must be
collected for a new commit SHA.

A fresh read-only production fence probe after the CI run remains `blocked`:
11 non-database containers and 20 PostgreSQL clients were active. No production
writer, ingress or storage path was stopped or fenced. The mirror remains
unhealthy with `schema_drift`; its last successful cycle is still
`2026-10-24T20:00:57Z`, so it is separate from the passing encrypted recovery
backups and must not be treated as a verified replica.

The installed/check-in recovery release plan still permits only the 058→060
schema boundary and fallback `7748c2a2`; this candidate's source head is 068.
No schema-068-compatible fallback binary or measured 058→068/fallback rehearsal
has been proven. Therefore the new Recovery Point is valid pre-change evidence,
but writer fencing and compatible rollback remain release blockers. No migration,
restore, production writer stop or activation occurred.

Operational handoff remains blocked until the exact release candidate and live
schema are identified, this Recovery Point is staged and validated through the
recovery control plane, the full writer-drain plan is proven, a schema-068
compatible fallback is measured, and opening balances and allocations reconcile.
Migrations 059–061 declare older authorization/writer contracts incompatible;
063 declares the counter-only writer incompatible and is recovery-controlled and
forward-only. Preserve the last successful application release separately from
the Recovery Point, but do not use an older binary as a rollback after incompatible
permissions or ledger facts exist. Stop cutover on any conservation, authorization,
replay, pricing, or migration mismatch; use a separately qualified compatible
release or recovery-controlled forward repair. At the 11:43 UTC snapshot above,
no Recovery Point meeting the component freshness contract had been verified;
the later `RP-20261031-121410` passes component freshness, but does not establish
writer fencing or schema-068 rollback compatibility.

**Operational evidence refresh — 2026-10-31, 13:18 UTC:** the production app
remains on `fad70ddcd053b29f3bebcd4e4485e69707088bdb`. The encrypted backup
health check passed at `13:18:23Z`: PostgreSQL, media, off-site verification and
media-reference ages were 3,236, 777, 3,864 and 3,853 seconds, respectively,
within configured limits. These correspond to last-success times of `12:24:27Z`,
`13:05:26Z`, `12:14:00Z` and `12:14:10Z` (Qatar: 15:24:27, 16:05:26, 15:14:00
and 15:14:10). The newest checkpoint file, `RP-20261031-130526`, is
`incomplete`; the latest verified record remains `RP-20261031-121410` for the
currently deployed SHA/schema. A fresh backup-health pass does not convert the
incomplete record into a validated Recovery Point.

At `13:18Z`, the read-only writer observer returned `blocked` with
`PROJECT_RUNTIME_STILL_ACTIVE` and `FOREIGN_DATABASE_CLIENTS` (11 running
non-database containers and 19 database clients); host-job, ingress, and root
operator fencing are not proven. No production writer was stopped. Neon health
returned `neon_mirror_unhealthy`; its status file records `schema_drift` at
`13:00Z` and last success at `2026-10-24T20:00:57Z`. The checked-in release plan
still targets schema 060 and fallback `7748c2a2`, while this candidate targets
068; no measured compatible 068 fallback or rehearsal exists.

**Candidate and production evidence refresh — 2026-10-31, 14:29 UTC:** T058 is
committed locally on `main` as `658dd857` and the worktree is clean. The corrected
full `pnpm run test:ci` exited successfully on the same application/test code
before the subsequent checklist-only evidence update: 1,994 backend unit tests,
1,486 PostgreSQL integration tests, Buyer 208, Admin 389, Super Admin 102, shared
297, all 16 built-output PWA tests, and 214 browser tests passed; one configured
opt-in browser test was skipped. Build and bundle budgets passed. The earlier PWA
failure was traced to the unauthenticated fixture returning 503 for
`/api/auth/token`; it now returns the expected 401 and the multi-tab
update/rollback test passes. T058's focused Buyer suite also passed all 16 tests.
After the final checklist update and formatting, `pnpm run check:phase` passed on
the committed tree, including documentation, API-contract and localization
checks. These local results do not establish hosted CI or production acceptance.

At `14:29:39Z`, the read-only production encrypted-backup health check passed.
The latest PostgreSQL, media, off-site verification and media-reference reports
completed at `14:25:17Z`, `14:21:11Z`, `12:13:59Z` and `12:14:10Z`, respectively
(Qatar: `17:25:17`, `17:21:11`, `15:13:59` and `15:14:10`). The newest
Recovery Point records, through `RP-20261031-142517`, are `incomplete`; the newest
verified record is `RP-20261031-121410` for the currently deployed application
SHA `fad70ddcd053b29f3bebcd4e4485e69707088bdb`. No staged-validation job for
this release candidate was verified.

The read-only writer-fence observer at `14:29Z` remains `blocked` with
`PROJECT_RUNTIME_STILL_ACTIVE` and `FOREIGN_DATABASE_CLIENTS` (11 running
non-database containers and 19 database clients); host-job, ingress and root
operator fencing are not proven. Neon health remains `neon_mirror_unhealthy`;
the sanitized status record reports `schema_drift` at `14:00:22Z` and last
successful mirror cycle `2026-10-24T20:00:57Z`. The production database remains
at schema 058 while this source candidate targets 068. The checked-in operator
plan covers only 058→060 with fallback `7748c2a2`; no distinct schema-068
compatible fallback binary or measured rehearsal is verified. T062 remains open:
do not push, migrate, restore or deploy until the Recovery Point is staged and
validated, writer fencing is proven, and a compatible rollback plan/rehearsal is
complete. No production writer was stopped and no production data/configuration
was changed during these checks.

The PostgreSQL check used a disposable database on the existing local test server,
with a schema-only 060 baseline and an actual Alembic upgrade to 061. It executed
64 persona × capability × grant/allow/deny/missing-prerequisite cases; database and
temporary role were removed afterward. Initial setup attempts failed because the
schema-copy role lacked extension/sequence ownership; correcting only the isolated
fixture ownership resolved them. No production resource or credential was used.
This is focused T001 evidence, not a new full-CI, browser or release-ready claim.
The pending 059/060 release candidate and its pre-existing release-tool work remain
separate from this local 061 implementation.

**Operational evidence refresh — 2026-10-31, 14:50 UTC:** the controlled
checkpoint completed successfully for the deployed application
`fad70ddcd053b29f3bebcd4e4485e69707088bdb` at schema
`058_explicit_fulfillment`. Recovery Point `RP-20261031-144414` is `verified`,
created at `14:44:14.957Z`, with a database archive/checksum and media
manifest/checksum. The database archive completed at `14:41:07Z`, media at
`14:42:23Z`, off-site verification at `14:44:03Z`, and media-reference check at
`14:44:14.957Z`. The checkpoint's health gate passed all four reports and the
previously active archive, media-copy, reconciliation and verification timers
were restored. The point was staged and validated by the root-owned recovery
control plane as metadata-only job
`95187ef2-3966-4e09-af68-aebe3afd8a29`; validation reports
`database=metadata-ready`, `media=manifest-ready`, and
`productionModified=false`. This is not a restore or a restore rehearsal.

A subsequent read-only production writer observation remains `blocked` with
`PROJECT_RUNTIME_STILL_ACTIVE` and `FOREIGN_DATABASE_CLIENTS`: 11 non-database
containers and 19 database clients are running. Host-job, ingress, Neon and
RustFS fencing, plus root-operator exclusivity, are still unproven. No writer
was stopped.

The protected-configuration Neon query confirmed the subscription is paused,
with zero workers; all 48 published relations match the 48 subscribed relations
and are ready. Its replication slot is valid, inactive and not invalidated; it
retains 729,212,848 bytes of WAL with 355,697,384 bytes safe against a
1,073,741,824-byte cap. However, `mirror-runtime.py --health` reports
`neon_mirror_unhealthy`, and the last successful cycle remains
`2026-10-24T20:00:57Z`. The current source catalog does not match its approved
fingerprint, while the target still does. A read-only source/target catalog
comparison found column/constraint differences across 12 tables (including a
column difference in `order_items`) and index differences across seven tables
(seven source-only and eight target-only indexes). This is broader than the
previously reported index-only drift; no schema baseline was changed and no
mirror cycle was started.

A final read-only recheck after local verification still reports writer-fence
status `blocked` with `PROJECT_RUNTIME_STILL_ACTIVE` and
`FOREIGN_DATABASE_CLIENTS` (11 non-database containers and 19 database clients);
`mirror-runtime.py --health` still returns `neon_mirror_unhealthy`. Production
remains at schema 058; local `main` candidate `5066366c` targets schema 068.
The installed recovery input still embeds the older Recovery Point
`RP-20261029-163547` and its metadata validation, and names candidate
`509cff17b5450c1f78e2dd39f1724cb141567b3d`, target schema 060 and fallback
`7748c2a2cb2333406a9d5c1a7a099024b0e9e6eb`; it does not reference the new
`RP-20261031-144414` or qualify the current candidate. No exact-candidate hosted
Release Gate, schema-068 fallback binary, or measured 058→068 forward/fallback
rehearsal is verified. T062 remains open; do not push or activate a release
until the exact-candidate plan, compatible fallback/rehearsal and complete
writer fence are proven. The `ai_coding` Docker
MCP gateway was already running as PID 54928, so no second gateway was started.

**Local quality-gate evidence — 2026-10-31:** `pnpm run check:phase` passed using an isolated system-site overlay containing the pinned FastAPI 0.162.0, SQLAlchemy 2.1.6, Pydantic 2.14.1, Starlette 1.10.0 and related typing packages; Pyright reported zero diagnostics. The host-default Python stack initially produced 17 warnings because its FastAPI 0.136.1, SQLAlchemy 2.0.41 and Pydantic 2.12.5 differed from repository pins. The host uses Python 3.13.2 while CI provisions Python 3.12, so the overlay confirms the package-version cause but is not an exact CI environment reproduction.

The full `pnpm run test:ci` passed on code/test SHA `ffc718cd43375b79eb829ba378aabfce664e5653`. The first attempt stopped before tests because port 55432 was published by the separate `alphatrade-pr44int-test-db-1`; that project was left untouched. The rerun used the isolated Compose project `alphatrade-ci-ffc718cd` and ephemeral `TEST_DB_PORT=0`. It completed with 1,994 selected backend unit tests and 1,486 PostgreSQL integration tests passing, all builds and bundle checks passing, the built PWA suite passing 16/16, and Playwright passing 214 tests with one internal-feature PWA case skipped (covered by the dedicated PWA suite). This is local evidence, not a hosted Release Gate result. The checklist-only update after that tested code SHA is validated separately with `check:docs`.

**Fresh read-only production recheck — 2026-10-31 15:41 UTC:** the writer-fence observer remains `blocked` with `PROJECT_RUNTIME_STILL_ACTIVE` and `FOREIGN_DATABASE_CLIENTS` (11 non-database containers and 19 database clients); host-job, ingress, and root-operator fencing remain unverified. Neon mirror health is `neon_mirror_unhealthy`; `/var/lib/ckc-backup/neon-mirror.json` reports `schema_drift` at `2026-10-31T15:00:22Z`, and the last successful cycle remains `2026-10-24T20:00:57Z` (23:00:57 Qatar). The timer is enabled and active/waiting for `2026-10-31T16:00:00Z` (19:00 Qatar). The installed plan still names candidate `509cff17b5450c1f78e2dd39f1724cb141567b3d`, target `060_sales_reporting_targets`, fallback `7748c2a2cb2333406a9d5c1a7a099024b0e9e6eb`, and old Recovery Point `RP-20261029-163547`; it does not qualify local candidate `ffc718cd` or the newer verified `RP-20261031-144414`.

The encrypted-backup health script passed at `2026-10-31T15:41:00Z`: PostgreSQL `17:54:34`, media `18:36:54`, off-site verification `17:44:03`, and media-reference check `17:44:15` Qatar. This confirms backup freshness, not a restore rehearsal. Production remains on schema 058 while the local source targets 068; no schema-068-compatible fallback or measured 058→068 forward/fallback rehearsal is verified. T062 remains open. Do not push or deploy while the exact-candidate release plan is stale, writer fencing is incomplete, and compatible rollback evidence is absent. No production writer was stopped and no production data or configuration was changed.

**Post-gate local verification — 2026-10-31:** on current local `main` `6a278aea91e95887f38dde4bc4cd230e4ea10fc8`, `pnpm run test:e2e:blocking` exited 0: 214 passed, one internal-feature PWA case skipped, and no retry-based success; the dedicated built-PWA cohort in that run passed 16/16. `pnpm run test` also exited 0 using a fresh ignored virtual environment installed only from the hash-locked backend requirements: 1,994 backend unit tests passed, and the shared, Buyer, Admin, Super Admin and auth suites completed successfully (auth 118 passed, 3 optional PostgreSQL cases skipped). The first `pnpm run test` attempt under the host-global FastAPI 0.136.1 failed collection because it lacks `iter_route_contexts`; rerunning with repository-pinned FastAPI 0.162.0 and the remaining pinned requirements passed without source changes. The prior full `pnpm run test:ci` passed on code/test SHA `ffc718cd43375b79eb829ba378aabfce664e5653`; current `main` adds checklist-only commits, separately covered by documentation/format checks. These are local results, not hosted Release Gate or production acceptance.

**Post-gate read-only production snapshot — 2026-10-31 16:01 UTC (19:01 Qatar):** the scheduled 16:00 UTC mirror cycle failed preflight with `schema_drift` at `16:00:07Z`; its systemd service exited 1 at `16:00:24Z`. `mirror-runtime.py --health` remains unhealthy. Last successful cycle is `2026-10-24T20:00:57Z` (23:00:57 Qatar), far beyond the 90-minute freshness limit. The timer is enabled and active/waiting; next run is 17:00 UTC (20:00 Qatar). A read-only query through the installed runtime and protected configuration confirms the publication is valid; all 48 published and subscribed tables match and are ready, with zero unready or other-schema tables. The subscription is disabled with zero workers and a valid target connection identity. Replication is paused between cycles; the slot is inactive, not invalidated, in `reserved` status, and within bounds at 734,321,080 retained WAL bytes against a 1,073,741,824-byte cap, with 350,589,152 bytes of safe WAL remaining. These checks confirm a quiescent, bounded replica, not a fresh successful mirror cycle; the schema-drift preflight still prevents one.

The read-only writer-fence observer remains `blocked` with `PROJECT_RUNTIME_STILL_ACTIVE` and `FOREIGN_DATABASE_CLIENTS`: 11 non-database project containers and 19 database clients. It does not verify host-job locks, ingress 503 or root-operator exclusivity. No writer was stopped. The encrypted-backup health script passed at `2026-10-31T15:58:37Z`; last successes were PostgreSQL 18:55:07, media 18:52:20, off-site verification 17:44:03 and media-reference verification 17:44:15 Qatar. The verified Recovery Point `RP-20261031-144414` remains at schema 058, but the installed plan still names the old candidate/target/schema-060 fallback and does not bind the current schema-068 candidate or this Recovery Point. No schema-068-compatible fallback binary or measured 058→068 forward/fallback rehearsal is verified. T062 therefore remains blocked: exact-candidate recovery-plan evidence, complete writer fencing and compatible rollback qualification are not established. No production configuration, data, service or writer was changed; no push or deployment was performed.

**Recovery Point diagnosis and local repair — 2026-10-31:** code tracing found
that the 15-minute `recent` media job replaced `rustfs-last-success.json` without
`manifestSha256`; only the nightly `full` job generated the manifest. The
Recovery Point recorder therefore wrote `incomplete` records, while the prior
backup-health checker still passed because it checked freshness and claims
coverage but not the manifest. Both media modes now generate a fresh remote
product-object manifest before atomically publishing the success report. A
manifest failure preserves the previous report. Backup health and Recovery
Point creation validate the checksum shape, and focused tests cover recent/full
success and failed-manifest preservation. The focused backup/Recovery Point
cohort passed 33 tests (one third-party deprecation warning). On 1 Nov 2026,
`pnpm run test:ci` completed successfully on the uncommitted local working tree
based on `ba7a5952df6aa336ffed2b7efb30f610f2458fb7`: 2,087 backend unit tests,
1,499 PostgreSQL integration tests, 16 built-PWA checks and 214 blocking
browser tests passed; one browser case was skipped. Builds, bundle budgets and
changed-line coverage also passed. This is working-tree evidence, not a committed
candidate SHA or production acceptance; `check:phase` was not run separately.

The last read-only production check at `2026-10-31T21:52:51Z` passed encrypted
backup freshness: PostgreSQL completed `20:53:57Z` (23:53:57 Qatar, 31 Oct),
media `21:42:47Z` (00:42:47 Qatar, 1 Nov), backup verification `17:43:30Z`
(20:43:30 Qatar, 31 Oct), and media-reference verification `17:43:39Z`
(20:43:39 Qatar, 31 Oct). The latest observed Recovery Point,
`RP-20261031-215355`, is still `incomplete` because its media report has no
manifest checksum; the latest previously verified record is
`RP-20261031-144414` for the deployed `fad70ddc` / schema-058 state. The local
repair is not deployed and has not yet produced a new production Recovery Point.

The same read-only snapshot found the writer fence `blocked` (11 non-database
project containers and 18 database clients; host-job, ingress and root-operator
exclusivity remain unproven), Neon mirror health `neon_mirror_unhealthy`, and an
installed v1 plan still bound to a schema-058→060 candidate/fallback rather than
the local migration-069 candidate. These are independent T062 blockers. The
storage warning has cleared: the host monitor reported healthy at
`2026-10-31T21:37:19Z`, root usage 63.3%, about 70.75 GiB available and CI
Docker images/build cache about 14.86 GiB. No production data, service,
configuration or writer was changed; no push or deployment occurred.

**Local verification update — 2026-11-01:** the full `pnpm run test:ci`
command exited successfully on the uncommitted `main` working tree based on
`ba7a5952df6aa336ffed2b7efb30f610f2458fb7`. It passed the builds, changed-line
coverage, 2,087 backend unit tests, 1,499 PostgreSQL integration tests, 16
built-PWA checks and 214 blocking browser tests; one browser case was skipped.
The local E2E sales-period fixture now derives its month boundary in the
existing Colombo business timezone. After the run, formatting-only corrections
were made to one Admin test, one backend test and this checklist; the subsequent
`pnpm run check:phase` passed on that formatted working tree. This remains local
working-tree evidence, not a clean commit or production acceptance.

**Read-only production refresh — 2026-10-31 22:53 UTC:** the storage monitor
reported `healthy` at `22:53:53Z`: root usage 63.3%, about 70.75 GiB available,
and the dedicated CI daemon's images plus build cache totaled 15.95 GB (14.86
GiB), below the 20 GiB warning threshold. The default host Docker daemon's
separate build-cache figure is not the CI-cache metric. No cache purge or other
production mutation was performed. The deployed backup freshness check passed
at `22:51:55Z`, but its newest Recovery Point, `RP-20261031-224352`, remains
`incomplete`; the deployed checker predates the local manifest-integrity fix,
so freshness success is not Recovery Point success. The Neon mirror timer was
enabled and active with its next run at `23:00Z`, while mirror health reported
`neon_mirror_unhealthy`. The read-only writer-fence observer remained blocked:
11 non-database containers and 18 database clients; it does not prove host-job,
ingress or root-operator exclusivity. No production data, configuration,
service, writer or backup job was changed. The local repair has not been
deployed; release remains blocked pending a verified Recovery Point, complete
writer fencing, a migration-compatible fallback/rehearsal and an exact
committed-candidate gate result.

## Suggested Implementation Sequence

Use the global wave sequence below; A/B/C membership is a dependency classification, not three consecutive implementation phases. Completed foundations receive regression checks rather than reimplementation.

> Current local note (30 October 2026): Waves 02–08 are implemented by T001–T057
> and remain regression/release-gated. Wave 09 (marketing), Wave 10
> (preferences/offline) and Wave 11 (external adapters) are not complete; T062
> remain open. The sequence below is retained as the dependency order.

## Dependency Classification & Ordered Implementation Roadmap

### Audit, counts and prerequisite vocabulary

**Historical source baseline (superseded by the current register above):**
`509cff17b5450c1f78e2dd39f1724cb141567b3d`,
29 October 2026, existing `main`, freshly fetched `origin/main`. Source/contract/test
inspection supports **51 original requirements: 20 checked, 20 Partial, 10 Missing,
1 Unverified**. Canonical membership below is **20 Completed/No Work + 26 Pending
functional (A 15 / B 8 / C 3) + 5 Cross-Cutting Gates**. Pending functional status
is **16 Partial + 10 Missing**. The tables below preserve that historical plan;
the current register above has since updated the checkboxes to **34 checked,
12 Partial, 4 Missing and 1 Unverified**. Stable IDs are group/ordinal references,
also attached to the original lines as HTML comments. Repeated references in
waves/substeps are dependencies, not additional membership.

- **A — No NEW external setup:** ordinary internal code, PostgreSQL, migrations,
  RBAC and UI work. Business approval or recovery controls may still block it.
- **B — Reuse an implemented specialized capability:** extend the named catalog/
  media, SSE, campaign or notification transport. Existing provider configuration
  must be verified when exercised; a config key is not credential/deployment proof.
- **C — New external authorization/configuration:** full automated scope needs an
  external account/API/permissions, receiver agreement or browser push setup.
  Internal preparation and genuinely manual alternatives can proceed earlier.

Each pending row has exactly one `primary_category`. A local XLSX dependency is
**new-package-review**, not C. Product approval, existing-provider readiness,
production migration/recovery, device qualification and CI are distinct gates.
**Ready—internal** means implementation may start with the stated prerequisites,
not that it passes acceptance. **Blocked—business approval** and **Blocked—external**
name the unmet gate; no row is called In progress without observed active work.
**Verified locally** is retained only for the historical tested implementation
scope. All minimal implementations and acceptance gates below are recommendations;
listed tests are inspected anchors or future checks, not tests executed by this audit.
Proposed accountable roles are not assigned owners: product owner signs business
rules; backend/frontend owners implement; QA/security and release owner verify.

### Canonical Pending A — 15 parents

> Historical `509cff17` plan. The current completed set and counts are in the
> register above; do not read a completed current item as pending from these rows.

| Original ID | Original feature                 | Source status / readiness                    | primary_category | reuse / required_config                                                | Predecessors                                                  | Business approval                                                                  | Minimal implementation                                                                                          | Acceptance gate                                                                                   | Evidence (repository-relative)                                                                                                                                                                   |
| ----------- | -------------------------------- | -------------------------------------------- | ---------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `G5-06`     | Order traceability               | Implemented; focused local verification      | A                | OrderStatusHistory / detail.py; existing RBAC; no provider             | 00; privacy policy                                            | Confirm actor disclosure/notes retention                                           | Bounded authorized named-actor projection and append-only notes; retain actor IDs                               | API field-denial, redaction and keyboard timeline tests                                           | backend/app/modules/orders/{models.py,detail.py,schemas.py}; admin-frontend/src/components/dashboard/AdminOrderDetailModal.tsx; backend/tests/test_orders.py                                     |
| `G3-03`     | Stock movement records           | Partial; Blocked—business approval           | A                | Existing PG, inventory services and locks; no provider                 | 01 → ledger.core; locations/returns children below            | Units, opening balances, movement taxonomy                                         | One transactional ledger/writer across product create/PATCH/PUT/bulk and order effects; append-only corrections | Concurrent orders, idempotent movements, rollback and opening-balance reconciliation              | backend/app/modules/inventory/{models.py,services.py}; backend/app/modules/catalog/products_router.py; backend/app/modules/orders/lifecycle.py; backend/tests/test_inventory_lifecycle.py        |
| `G3-01`     | Inventory visibility             | Partial; Blocked—business approval           | A                | Product stock/reserved/available projections; no provider              | 01; G3-03.core                                                | Define non-sellable inclusion and availability invariant                           | Model non-sellable quantities and scoped projections without leaking restricted stock                           | Stock >= reserved and approved non-sellable invariant; flag-off and permission cases              | backend/app/modules/catalog/{models.py,products_router.py}; buyers-frontend/src/components/catalog/ProductCard.tsx; backend/tests/test_stock_visibility.py                                       |
| `G3-02`     | Physical location hierarchy      | Partial; physical opening acceptance pending | A                | Existing PG/inventory authority; no external warehouse service         | 01; G3-03.core; G3-01                                         | Amend excluded warehouse scope; hierarchy/unit/opening allocation                  | Warehouse/Zone/Floor/Bin balances and transfers through the same writer                                         | Product/location sums and reservation reconciliation, transfer concurrency and migration recovery | backend/app/modules/inventory/{models.py,services.py}; backend/app/model_registry.py; backend/app/migrations/versions/; docs/PROJECT_FEATURES.md §3                                              |
| `G3-04`     | Stock adjustment tool            | Partial; Blocked—business approval           | A                | StockAdjustment declaration, product editor; no provider               | G3-03.core; G3-01; G3-02 for location corrections             | Reason codes, threshold and independent approver policy                            | Versioned reason-coded adjustment with actor/approver audit; eliminate parallel direct stock writes             | Denied/no-effect, simultaneous adjustment/order, approval separation and exact retry              | backend/app/modules/inventory/models.py; backend/app/modules/catalog/products_router.py; admin-frontend/src/components/dashboard/ProductFormFields.tsx; backend/app/platform/auth/permissions.py |
| `G3-08`     | Reconciliation & audit           | Partial; Blocked—business approval           | A                | Existing inventory/database inspector; no provider                     | G3-02; G3-04                                                  | Count freeze/cutoff, discrepancy approval and units                                | Cycle counts, reviewed discrepancies and ledger-linked adjustments                                              | No lost movements across count cutoff; totals, actors and location history reconcile              | backend/app/modules/inventory/{models.py,services.py}; backend/app/modules/administration/database_inspector.py                                                                                  |
| `G5-01`     | Order lifecycle                  | Partial; Blocked—business approval           | A                | Existing state_machine/lifecycle/claims; no payment provider assumed   | G3-03.core; G3-01; G3-02; G3-04                               | Return eligibility, receipt, inspection, restock/write-off; refund policy separate | Add idempotent physical return receipt/disposition; preserve existing transitions and report-only adjustments   | No double receipt/stock/financial/report effect; invalid transitions and concurrent return tests  | backend/app/modules/orders/{state_machine.py,lifecycle.py,claims_router.py,sales_adjustments.py}; backend/tests/test_claim_workflows.py                                                          |
| `G4-02`     | Customer categories              | Partial; Blocked—business approval           | A                | Buyer business_type and captured report segment; no provider           | 01                                                            | Approve category master data, eligibility and assignment authority                 | Explicit segment membership; preserve existing free-text/report snapshots                                       | Legacy buyers, assignment permissions and historical segment snapshots unchanged                  | backend/app/modules/buyers/{models.py,profile_schemas.py,sales_assignment.py}; backend/app/modules/orders/sales_attribution.py                                                                   |
| `G4-03`     | Tiered pricing rules             | Partial; Blocked—business approval           | A                | Existing pricing/MOQ/increment/selling units; no provider              | G4-02; 01                                                     | Amend excluded tiers; customer/quantity/offer precedence and rounding              | Server-side tier calculation at quote/submission, immutable order snapshots                                     | Tier boundary, scheduled offer, quantity/unit, concurrent repricing and legacy checkout tests     | backend/app/modules/catalog/{pricing.py,models.py}; backend/app/modules/inventory/services.py; backend/app/modules/orders/models.py                                                              |
| `G4-06`     | Bulk product imports             | Partial; Ready—internal                      | A                | Validated JSON bulk API; local XLSX parser requires new-package-review | G3-03.core; G4-03 for priced apply; parsing may start earlier | Duplicate/partial apply policy; parser/security approval                           | CSV/XLSX mapping, bounded validation/dry-run, row errors and idempotent apply; stock via canonical writer       | Bad/malicious/oversized rows, duplicate/retry, no unintended partial writes or stock bypass       | backend/app/modules/catalog/{products_router.py,router.py,service.py}; admin-frontend/src/components/dashboard/CatalogSection.tsx                                                                |
| `G4-07`     | Controlled bulk edits            | Partial; Ready—internal                      | A                | Existing bulk upsert/audit; no provider                                | G4-06 validation; G4-03; G3-04                                | Approve field scope and stock corrections policy                                   | Preview/version revalidation and per-row history; stock routes through inventory                                | Stale preview conflicts, permission/price isolation and retry atomicity                           | backend/app/modules/catalog/{products_router.py,service.py}; admin-frontend/src/components/dashboard/CatalogSection.tsx                                                                          |
| `G6-01`     | Task delegation                  | Missing; Blocked—business approval           | A                | Existing PG/RBAC; no task domain or new SaaS needed                    | 01; Group 1 permission boundary                               | Manager/assignee scope, priorities/due dates                                       | Small scoped task CRUD and assignment history                                                                   | Cross-user deny/no-effect, inactive assignee and concurrent assignment tests                      | backend/app/model_registry.py; backend/app/platform/auth/permissions.py; admin-frontend/src/components/dashboard/                                                                                |
| `G6-03`     | Task status tracking             | Missing; Blocked—business approval           | A                | New internal task records; existing transaction/audit conventions      | G6-01                                                         | Allowed transitions and reopen/completion accountability                           | Versioned Pending/In Progress/Completed; Blocked only if approved                                               | Transition matrix, stale version and rollback/history tests                                       | backend/app/modules/; backend/app/modules/orders/state_machine.py (pattern only); admin-frontend/src/components/dashboard/                                                                       |
| `G6-02`     | Business context links           | Missing; Ready—internal                      | A                | Existing order/product IDs and scoped reads; no provider               | G6-01; G6-03; G3-02 only for location child                   | Link visibility and deletion policy                                                | Scoped order/product links first; optional location links later; no domain side effects                         | No inaccessible target disclosure, broken/deleted target and link authorization tests             | backend/app/modules/{orders,catalog,inventory}/; backend/app/model_registry.py                                                                                                                   |
| `G8-02`     | Offline-friendly read experience | Partial; Blocked—business approval           | A                | Existing static-shell PWA; no new provider                             | 01; explicit public/non-sensitive whitelist                   | May explicitly defer/skip broader scope; never infer private-cache approval        | Retain static-only default; add only separately approved public non-sensitive read content/stale labels         | Cache inspection, logout/revocation isolation and zero mutation replay across update/rollback     | packages/shared/src/pwa/{PwaBoundary.tsx,registration.ts}; buyers-frontend/vite.config.ts; e2e/pwa.spec.ts                                                                                       |

### Canonical Pending B — 8 parents

| Original ID | Original feature            | Source status / readiness                                            | primary_category | reuse / required_config                                                                                            | Predecessors                                                                                | Business approval                                                                                                                                                      | Minimal implementation                                                                                                                               | Acceptance gate                                                                                                                                                                                                                      | Evidence (repository-relative)                                                                                                                                                                                                                                                                                                         |
| ----------- | --------------------------- | -------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `G3-06`     | Live stock visibility       | Implemented locally; production rollout pending                      | B                | notifications/realtime.py + shared notification-realtime.ts; existing PG/SSE, no mail setup                        | G3-03.core; G3-01                                                                           | Authorize consumer scopes and exposed stock fields                                                                                                                     | Publish only committed stock invalidation; scoped refetch with bounded reconnect fallback                                                            | Rollback emits no event; authorized clients refetch; stale UI never authorizes checkout                                                                                                                                              | backend/app/modules/notifications/realtime.py; packages/shared/src/api/notification-realtime.ts; backend/app/modules/catalog/products_router.py; backend/tests/integration/test_notification_realtime.py                                                                                                                               |
| `G3-07`     | Staff low-stock alerts      | Implemented locally; controlled release pending                      | B                | Existing inventory ledger and in-app notification pipeline; no mail/SMS channel                                    | G3-03.core; G3-01; G3-06                                                                    | Approved: dedicated Admin-only `inventory.alerts.manage`, no default grant or recipients, and in-app-only delivery; selected recipients need current `inventory.read`  | Record a downward available-stock threshold crossing in the ledger transaction; configure versioned recipients; suppress stale/ineligible recipients | Crossing, opening/threshold-edit exclusion, inventory-off, rollback, re-arm, deduplication, live-permission revocation and no contact-data leakage; high-risk migration Recovery Point, writer-fencing and compatible rollback gates | backend/app/migrations/versions/069_staff_low_stock_alerts.py; backend/app/modules/inventory/{low_stock_service.py,low_stock_router.py}; backend/app/modules/notifications/low_stock_alerts.py; admin-frontend/src/components/dashboard/inventory/LowStockAlertsPanel.tsx; backend/tests/integration/test_internal_inventory_ledger.py |
| `G6-04`     | Task visibility & reminders | Implemented locally; controlled release pending                      | B                | Existing in-app/SSE/outboxes/workers; optional mail/SMS require verified existing config                           | G6-01; G6-03; G6-02.core                                                                    | Approved bounded defaults: reminders off unless selected, due at or before current UTC, completed tasks excluded; comments are append-only and manager/assignee scoped | URL-owned overdue view, bounded private comments, and one-shot in-app reminders with current assignee permission rechecks                            | Overdue boundary, scope loss, append-only/idempotent comments, reassignment/deadline rearm, worker deduplication, completed-task suppression                                                                                         | backend/app/migrations/versions/070_task_comments_and_reminders.py; backend/app/modules/tasks/{router.py,service.py,reminders.py}; admin-frontend/src/components/dashboard/tasks/{TasksSection.tsx,TaskComments.tsx}; backend/tests/integration/test_internal_task_authorization.py                                                    |
| `G7-01`     | Product-based post creator  | Implemented locally; controlled release pending                      | B                | Existing catalog/media APIs and picker; existing storage access required for media; no AI SaaS                     | Approved product-based immutable revisions; personalized price is never included            | Independent revision review is required before public handoff or dispatch                                                                                              | Editable EN/TA/SI captions, selected safe product image/link snapshot, preview and copy/share controls; no generated graphic-template renderer       | Ineligible product/image rejection, no personalized price leakage, immutable revision, localized editor, and public URL safety tests                                                                                                 | backend/app/modules/administration/promotion_service.py; admin-frontend/src/components/dashboard/PromotionWorkflowSection.tsx; backend/tests/integration/test_promotions.py                                                                                                                                                            |
| `G7-05`     | Campaign approvals          | Implemented locally; controlled release pending                      | B                | Existing campaigns preview/idempotency/audit/outboxes; delivery requires selected existing channel config          | Existing campaign preview/outbox plus migration 072 immutable approved-revision enforcement | Independent approval/revocation and explicit legacy active-banner/queued-job disposition                                                                               | Immutable authored revisions, separate reviewer, stable operations, confirmed campaign audience, and dispatch bound to the approved revision         | Self-approval denial, changed payload/revision, revocation, stale preview/count, same-key retry, legacy route/worker bypass denial                                                                                                   | backend/app/modules/administration/{promotion_service.py,campaigns.py,business_content_router.py}; admin-frontend/src/components/dashboard/PromotionWorkflowSection.tsx; backend/tests/integration/test_promotions.py; migration 072                                                                                                   |
| `G7-02`     | Scheduled banners           | Implemented locally; controlled release pending                      | B                | Existing business-content banner and campaign workers; website publishing needs no mail provider                   | Versioned approved-revision schedules, no mail provider required for website banners        | Accepted Asia/Colombo input, UTC persistence, half-open windows, overlap rejection, audited cancellation                                                               | Effective approved banner projection with next-transition cache bound and minimal schedule list                                                      | Start/end, timezone, overlap, cancellation, revocation, stale version and scheduled-public-content transitions                                                                                                                       | backend/app/modules/administration/{promotion_service.py,business_content_router.py}; packages/shared/src/hooks/useBusinessContent.ts; backend/tests/integration/test_promotions.py; migration 072                                                                                                                                     |
| `G7-06`     | Marketing measurements      | In progress locally; approved policy and verification pending        | B                | Catalog analytics, promo click/impression + mail events; existing UseSend verification config for actual callbacks | G7-05 for campaign identity; attribution policy                                             | Approved: explicit Buyer consent, latest approved link within 30 days, aggregate-only results, 30-day retention and deletion on withdrawal                             | First-party registration/order attribution and bounded metrics; platform Insights is EXT-06 child                                                    | Consent, dedupe, attribution boundaries and permission-safe aggregation tests                                                                                                                                                        | backend/app/modules/analytics/promotion_router.py; buyers-frontend/src/analytics/usePromotionAttribution.ts; backend/tests/integration/test_promotion_attribution.py                                                                                                                                                                   |
| `G5-04`     | Notification preferences    | Existing channels implemented locally; Browser Push separately gated | B                | Buyer preference API + existing in-app/email/SMS outboxes; selected existing transport config must be verified     | Buyer preferences and existing in-app/email/SMS outboxes; Browser Push requires EXT-04      | Defaults preserve existing delivery; approval/invoice SMS stays a separate transactional path                                                                          | Add optional order-status channel choices and enforce each at lifecycle enqueue without changing required approval SMS                               | Partial update, default compatibility, each channel opted out, approval SMS boundary, and current Buyer locale/destination tests                                                                                                     | backend/app/modules/buyers/{features_router.py,features_schemas.py,models.py}; backend/app/modules/orders/lifecycle.py; backend/tests/integration/test_buyer_feature_hardening.py; migration 071                                                                                                                                       |

### Canonical Pending C — 3 parents

| Original ID | Original feature             | Source status / readiness                                                             | primary_category | reuse / required_config                                                                                               | Predecessors                                                                                                   | Business approval                                                                             | Minimal implementation                                                                               | Acceptance gate                                                                                                                 | Evidence (repository-relative)                                                                                                                 |
| ----------- | ---------------------------- | ------------------------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `G5-05`     | Integration webhooks         | Partial; local outbox prepared, external receiver and signing agreement missing       | C                | Existing inbound UseSend callback is not outbound delivery; approved real receiver/signing agreement needed           | 01; event contract; G5-01 only for return-event child; EXT-05                                                  | Approved minimal order-status fields; receiver, signing and operational agreement remain open | A preparation: transactional events/outbox/test transport; C activation: approved signed destination | Local rollback/retry/replay tests, then signed observed delivery and receiver idempotency                                       | backend/app/modules/orders/lifecycle.py; backend/app/modules/notifications/order_webhook.py; backend/tests/integration/test_order_webhook.py   |
| `G7-03`     | Facebook & Instagram sharing | Facebook Page publishing code deployed; external activation blocked                   | C                | Existing approved-promotion workflow plus encrypted Page-token storage; Meta settings and permissions remain external | Approved revision, authorized Admin or elevated Super Admin session, configured Meta app and Page content task | Direct Page publishing limited to approved revisions with explicit confirmation               | Retain manual handoff and add Facebook OAuth/Page publishing controls                                | OAuth/session binding, token secrecy, approved-only posts, no duplicate attempt after uncertain outcome, actual Page acceptance | `facebook_publishing_router.py`; `test_facebook_publishing.py`; `FacebookPagePublishing.tsx`; `FacebookPagePublishing.test.tsx`; migration 075 |
| `G7-04`     | WhatsApp sharing & campaigns | Manual product-link handoff implemented locally; automated messaging blocked external | C                | Existing email/SMS campaigns are not WhatsApp; new account/number/API access for automation                           | Approved `wa.me` user handoff; no inherited SMS consent or automated sender                                    | Manual user action only; EXT-03 required for automated WhatsApp messages                      | Share selected localized approved caption and Buyer product link through the WhatsApp composer       | Exact product link/caption, explicit user handoff, no automatic send or consent leakage                                         | admin-frontend/src/components/dashboard/PromotionWorkflowSection.tsx; admin-frontend/src/test/PromotionWorkflowSection.test.tsx; migration 072 |

### Canonical Completed / No Work — 20 parents

> Historical `509cff17` completed set. The current register above adds G5-06 and
> the T001–T057 wave, for 34 checked requirements.

Retain / regression check only. No evidenced defect requiring reimplementation was
found within this source review. Checked status retains the original local scope;
Group 1/2 release, device and provider acceptance remains separate. Evidence detail
and executed historical test boundaries remain in the original entries above.

| Original ID | Original feature                  | Disposition / owning evidence                                                                                                        |
| ----------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `G1-01`     | Authentication & sessions         | Retain / regression check only; docs/ACCESS_CONTROL.md; backend/app/platform/auth/; auth-service/src/session-management.ts           |
| `G1-02`     | Roles & permissions               | Retain / regression check only; docs/ACCESS_CONTROL.md; backend/app/platform/auth/; auth-service/src/session-management.ts           |
| `G1-03`     | Server-side access enforcement    | Retain / regression check only; docs/ACCESS_CONTROL.md; backend/app/platform/auth/; auth-service/src/session-management.ts           |
| `G1-04`     | User lifecycle                    | Retain / regression check only; docs/ACCESS_CONTROL.md; backend/app/platform/auth/; auth-service/src/session-management.ts           |
| `G1-05`     | User information panel            | Retain / regression check only; docs/ACCESS_CONTROL.md; backend/app/platform/auth/; auth-service/src/session-management.ts           |
| `G1-06`     | Security audit trail              | Retain / regression check only; docs/ACCESS_CONTROL.md; backend/app/platform/auth/; auth-service/src/session-management.ts           |
| `G2-01`     | Business reporting dashboard      | Retain / regression check only; docs/REPORTING_SALES_TARGETS.md; backend/app/modules/reporting/; e2e/sales-targets.spec.ts           |
| `G2-02`     | User-based sales reports          | Retain / regression check only; docs/REPORTING_SALES_TARGETS.md; backend/app/modules/reporting/; e2e/sales-targets.spec.ts           |
| `G2-03`     | Sales target configuration        | Retain / regression check only; docs/REPORTING_SALES_TARGETS.md; backend/app/modules/reporting/; e2e/sales-targets.spec.ts           |
| `G2-04`     | Target progress                   | Retain / regression check only; docs/REPORTING_SALES_TARGETS.md; backend/app/modules/reporting/; e2e/sales-targets.spec.ts           |
| `G2-05`     | Filters & controlled exports      | Retain / regression check only; docs/REPORTING_SALES_TARGETS.md; backend/app/modules/reporting/; e2e/sales-targets.spec.ts           |
| `G3-05`     | Concurrency-safe stock allocation | Retain / regression check only; backend/app/modules/inventory/services.py; backend/tests/test_inventory_lifecycle.py                 |
| `G4-01`     | Categories & subcategories        | Retain / regression check only; backend/app/modules/catalog/hierarchy.py; buyers-frontend/src/components/catalog/CatalogSidebar.tsx  |
| `G4-04`     | Rapid wholesale ordering          | Retain / regression check only; buyers-frontend/src/components/catalog/ProductCard.tsx; backend/app/modules/inventory/services.py    |
| `G4-05`     | Persistent floating cart          | Retain / regression check only; buyers-frontend/src/components/catalog/CartDrawer.tsx; backend/app/modules/buyers/features_router.py |
| `G5-02`     | Admin order notifications         | Retain / regression check only; backend/app/modules/orders/router.py; backend/tests/test_admin_notifications.py                      |
| `G5-03`     | Customer order updates            | Retain / regression check only; backend/app/modules/orders/lifecycle.py; backend/app/modules/notifications/outbox.py                 |
| `G8-01`     | Installability                    | Retain / regression check only; three portal vite.config.ts files; packages/shared/src/pwa/registration.ts                           |
| `G8-03`     | Safe offline restrictions         | Retain / regression check only; packages/shared/src/pwa/PwaBoundary.tsx; e2e/pwa.spec.ts                                             |
| `G8-04`     | Updates & data protection         | Retain / regression check only; packages/shared/src/pwa/registration.ts; e2e/pwa.spec.ts                                             |

### Canonical Cross-Cutting Gates — 5 controls

These are continuous quality/release controls, not a fourth dependency category or
new functional work. They apply to every selected wave.

| Original ID | Original feature             | Status     | Required evidence / exit gate                                                                                                                                                                                                   |
| ----------- | ---------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `G9-01`     | Scope & acceptance           | Partial    | Product owner approves scope, named accountable owner, priority and measurable scenarios before implementation; owning Group 1/2 registers remain linked above.                                                                 |
| `G9-02`     | Security & correctness       | Partial    | Backend permission/no-effect and stale-session checks, price privacy, transactional/audit rollback, stock invariants and recovery; backend/app/platform/auth/, inventory/services.py, catalog/pricing.py and relevant PG tests. |
| `G9-03`     | Accessibility & localization | Partial    | Buyer/Admin en/ta/si parity, keyboard/mobile/focus and assistive-technology scenarios; Super Admin English-only; packages/shared/src/i18n.tsx, translations.ts and shared controls.                                             |
| `G9-04`     | Regression verification      | Partial    | Focused then affected PG/API/browser checks at the exact candidate; .github/workflows/release-gate.yml and package.json; old passes do not certify new features.                                                                |
| `G9-05`     | Controlled rollout           | Unverified | docs/DEPLOYMENT.md and release authority, actual writer fence/Recovery Point/compatible recovery where required, exact deployed SHA and monitoring; application rollback target distinct from DB/media recovery.                |

### Split steps and global topological sequence

A parent closes only when its approved full scope passes; child steps below do not
add feature counts. Reference **00/01** means the relevant baseline/contract gates,
not permission to change production. No new role system, queue service, database,
cron framework or WebSocket stack is proposed.

1. **Wave 00 — Baseline (G9):** preserve current changes, resolve exact source and
   test portability/coverage/artifact status, distinguish Group 1/2 local completion
   from production. Exit: exact-candidate relevant CI green or explicitly blocked;
   059/060 compatibility and authorized release plan recorded. No deployment here.
2. **Wave 01 — Contracts (G9-01):** approve location scope, units/opening balances,
   non-sellable/reservation arithmetic, return disposition, tier precedence,
   approval separation, attribution/consent and offline whitelist. Resolve the
   source/document conflicts below before schema changes. Exit: signed acceptance
   and named owners; unresolved business gates block only their dependent branch.
3. **Wave 02 — Traceability:** G5-06 named actor and notes after field privacy and
   permission decisions. Exit: bounded authorized timeline, no new identity leak,
   focused API and realistic UI tests. Independent of warehouse onboarding.
4. **Wave 03 — Inventory:** G3-03.core defines the single transactional stock writer
   and ledger in approved current units, including restartable opening balances and
   every existing writer (product create/PATCH/PUT/bulk, reservation/order effects).
   Then G3-01 non-sellable state/projections; G3-02 hierarchy/opening allocation and
   transfers; G3-03.location-events; G3-04 approved reason/approver tool; G3-08 count
   reconciliation. Exit: product/location totals, reservation ownership, flag-off,
   concurrent orders/adjustments/transfers and migration recovery reconcile.
   G3-03.return-events closes later in Wave 04, avoiding a parent dependency cycle.
5. **Wave 04 — Physical returns:** G5-01 receipt/inspection/disposition uses
   G3-03.core and completed location/adjustment semantics; append
   G3-03.return-events and finish the ledger parent. Exit: idempotent receipt and
   no double stock/refund/reporting effect; Group 2 sales reductions remain a
   distinct reporting operation, never evidence of physical receipt or refund.
6. **Wave 05 — Pricing:** G4-02 approved segment master data, then G4-03 server
   customer/quantity/offer precedence. Exit: legacy buyer/base/scheduled offer,
   MOQ/increment/selling-unit and immutable order snapshot tests, authorization and
   simultaneous repricing. Free-text business_type is not pricing eligibility.
7. **Wave 06 — Catalog tools:** G4-06 bounded CSV/XLSX mapping/dry-run and reviewed
   local parser; apply only against stable pricing/canonical inventory; then G4-07
   versioned preview/bulk history. Exit: invalid rows, duplicates, partial failures,
   stale previews and retries cannot bypass stock controls or leak prices.
8. **Wave 07 — Stock signals:** G3-06 committed scoped invalidation/refetch, then
   G3-07 threshold crossings/re-arm/deduplication via existing notifications.
   Exit: rollback silence, authorized clients, bounded reconnect and retry tests;
   buyer back-in-stock does not satisfy Admin low-stock reorder alerts.
9. **Wave 08 — Tasks:** G6-01 assignment → G6-03 transitions → G6-02.core
   order/product links → G6-04.internal lists/comments/history → G6-04.reminders
   through existing delivery. G6-02.location-links waits for G3-02 only; it need
   not delay task/order/product core. Exit: assignee scope, concurrent edits,
   overdue boundaries and idempotent reminders; no accidental stock/order effects.
10. **Wave 09 — Marketing:** G7-01 editable copy/layouts and approved assets → G7-05 immutable
    approval revisions → G7-02 website schedule → G7-06.first-party attribution.
    G7-03.manual export/copy and G7-04.manual product links can follow approved
    templates before external authorization. Exit: only eligible public products/
    permitted prices, consent/audit, schedule/failure and attribution tests.
    Manual handoff acceptance never implies API publication or campaigns.
11. **Wave 10 — Preferences/offline:** G5-04.existing-channels expands approved
    optional-channel choices through existing outboxes. G8-02 only follows an
    explicit public/non-sensitive whitelist; defer/skip remains valid pending a
    documented scope disposition, not an automatic checkbox completion. Exit:
    consent/delivery-failure and cache/stale-label/logout/no-replay tests.
12. **Wave 11 — External adapters:** independently activate G5-05.external,
    G7-03.facebook / .instagram, G7-04.automated, G5-04.push and
    G7-06.platform-insights only after the corresponding EXT gate below. Exit:
    permission/expiry/replay/opt-out and observed delivery/publish tests per adapter;
    unavailable onboarding blocks that adapter, not internal/manual work.
13. **Wave 12 — Release acceptance (all G9):** reconcile docs/contracts, security,
    accessibility/i18n, focused/integration/browser/PWA evidence, exact-SHA release
    gates, recovery-compatible migration and monitoring ownership. Exit: separately
    authorized release with actual operational evidence, never automatic rollout.

**Parallel-safe exceptions:** after approved contracts, traceability, task core,
marketing templates, preference design and G5-05.internal event/outbox/local receiver
preparation may proceed independently. Read-only import mapping can precede priced
apply. Stock signals can start after their committed inventory contract rather than
waiting for unrelated pricing. G5-05 return-event payloads wait for the return
contract. Share one migration/contract owner; parallel work is safe only when it
cannot race mutable schemas/contracts or create a second stock/pricing writer.
Existing-channel preferences do not need warehouse completion. All external adapter
starts require their own internal predecessor and external evidence, not completion
of every other category.

### External prerequisites — six independently gated subfeatures

Meta account/app settings were inspected on 5 November 2026; production secret
configuration and authorized Page access were not inspected. Other external
account/credential/permission readiness was **not inspected**. Every external
activation below remains `blocked_external` / **Blocked—external** pending verified access,
not a claim the account does not exist. Internal mock/manual work is
`ready_for_implementation` / **Ready—internal** only after the named business/contracts
and prior waves. Owners are proposed accountable roles, awaiting assignment.

| Gate / one parent                | Provider, owner and required evidence                                                                                                                   | Internal/mock/manual preparation                                                                   | Activation and acceptance                                                                                                                                                                                                                                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EXT-01 / G7-03.facebook          | Meta; AlphaTrade Page owner and integration/security owner; app-role account with Page publishing task and applicable access level                      | Approved revisions, encrypted token storage, session-bound OAuth and explicit publish confirmation | first-party pilot pending production-secret verification, app-role/Page authorization and observed test publication; broader non-role or non-owned Page access remains blocked pending applicable App Review/business verification. Tech Provider enrollment is not selected for own-business use |
| EXT-02 / G7-03.instagram         | Meta; Professional account owner + integration/security owner; supported account, chosen Meta login/API flow, publishing permissions/token              | Manual export/handoff and approved revision mock                                                   | blocked_external; verify chosen flow’s actual linking/review rules, not a universal Facebook-Page-link requirement; actual publication                                                                                                                                                            |
| EXT-03 / G7-04.automated         | Meta WhatsApp; business messaging/consent owner; WABA/number, Cloud API access, consent/opt-out and applicable approved templates                       | User-initiated product links, channel-specific consent/template model and local delivery mock      | blocked_external; verify account access/limits, template/opt-out enforcement, retry-safe observed delivery                                                                                                                                                                                        |
| EXT-04 / G5-04.push              | Browser push transport; application security/operations + consenting user/device; VAPID signing keys in protected storage, permitted subscriptions      | Preference UX, subscription contract and mocked expiry/revocation; retain existing channels        | blocked_external; no paid provider inherently needed; verify permission-denied, expired subscription, logout and real delivery; no sensitive cached payloads                                                                                                                                      |
| EXT-05 / G5-05.external          | Actual receiver organisation/endpoint owner + application integration/security owner; approved destination, payload/signing/auth/connectivity agreement | Transactional event/outbox and local receiver with signature/retry/idempotency tests               | blocked_external; real receiver acknowledgement and observed signed delivery; internal prep does not need live destination                                                                                                                                                                        |
| EXT-06 / G7-06.platform-insights | Chosen platform account owner + analytics/privacy owner; authorized Insights API/access/metric permissions and retention agreement                      | First-party campaign clicks, registrations and order attribution can ship independently            | blocked_external; verify current API metric/access semantics and authorized ingestion; never imply first-party metrics prove platform access                                                                                                                                                      |

Existing UseSend/mail/SMS, SSE, storage and campaign configuration are B readiness
checks, not new provider dependencies. This task neither inspects secrets nor
onboards providers. Exact external API versions, permissions and terms must be
verified from authoritative platform documentation during adapter implementation.

### Independent operational and policy register (not feature counts)

| Gate                        | Observed evidence / limits at this audit                                                                                                                                                                                    | Required action before dependent work/release                                                                                                                                                                                                                                                                             |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exact-SHA CI                | [Release Gate 40917074025](https://github.com/nirzaf/alphatradeportal/actions/runs/40917074025), SHA 509cff17, completed success: PostgreSQL integration, Release quality/build, Blocking Playwright, Coverage/changed-line | Preserve exact-candidate evidence; historical 94e9f46a portability/coverage failures are not current open CI failures. Two dirty release-tool edits are outside this green SHA.                                                                                                                                           |
| Automatic production gate   | [Production CD 40920311926](https://github.com/nirzaf/alphatradeportal/actions/runs/40920311926), same SHA, failure at high-risk automatic-release guard; candidate not qualified by that run                               | Controlled 059/060 plan and actual activation evidence required. Expected guard refusal is not an application test failure. No live production refresh in this doc task.                                                                                                                                                  |
| Test portability / coverage | Current SHA includes test-harness corrections; historical local composite logs above stay historical. Hosted gate now green                                                                                                 | Recheck affected exact-source gates when code changes; do not reuse green SHA for dirty files or treat source inspection as test execution.                                                                                                                                                                               |
| Artifact quota              | Prior failure-upload/storage warning is historical; current account-wide quota not verified                                                                                                                                 | CI owner checks quota/retention if uploads fail again; do not infer quota readiness from one passing build.                                                                                                                                                                                                               |
| Migration/recovery          | 059 staff enforcement and 060 sales/reporting are high-risk; migration declarations, docs/ACCESS_CONTROL.md, docs/REPORTING_SALES_TARGETS.md, docs/DEPLOYMENT.md                                                            | Release owner verifies Recovery Point, effective writer fencing, compatible recovery/rollback and exact deployed schema. Prior authorization is not proof of execution; no restore rehearsal claimed. Keep quick application rollback distinct from data recovery; older role-only release is not enforcement-compatible. |
| Provider readiness          | Existing mail/SMS/media/SSE source does not prove deployed credentials; six EXT gates unverified                                                                                                                            | Verify selected existing transports or new adapter access through approved non-secret evidence when needed.                                                                                                                                                                                                               |
| Devices/accessibility       | Existing built Chromium PWA evidence; physical installation, non-Chromium/device/assistive-technology qualification incomplete                                                                                              | QA performs required real-device/browser and keyboard/mobile checks; do not label this source audit device-tested.                                                                                                                                                                                                        |
| Business scope / OQ-02      | PROJECT_FEATURES.md §3 excludes multi-location inventory and advanced tiers                                                                                                                                                 | Product owner explicitly amends scope before G3-02/G4-03; this backlog is a proposal, not scope authorization.                                                                                                                                                                                                            |
| Opening balances / OQ-03    | Product stock and immutable selling-unit/order snapshots exist; location/non-sellable units not defined                                                                                                                     | Approve units, unknown legacy-unit handling, opening allocation and reconciliation; never invent conversions or rewrite snapshots.                                                                                                                                                                                        |
| Pricing / OQ-04             | Existing base/scheduled offer and quantity rules; free-text business_type/report segment is not a tier                                                                                                                      | Approve segment eligibility, precedence, rounding, migration/default and checkout cases before pricing schema.                                                                                                                                                                                                            |
| Approver / OQ-05            | StockAdjustment declared with no active writer; existing Catalog Staff defaults include inventory.adjust                                                                                                                    | Decide independent approval/thresholds and finite role assignments; do not silently make adjustments Admin-only or invent an approver role.                                                                                                                                                                               |
| Offline / OQ-06             | Current PWA deliberately static-only and no API runtime caching                                                                                                                                                             | Approve public/non-sensitive whitelist or formally defer broader scope; private cache is prohibited, even if identity-partitioned.                                                                                                                                                                                        |
| Parser / OQ-07              | JSON bulk API exists; CSV/XLSX mapping not implemented                                                                                                                                                                      | Review essential local XLSX package/security/bounds and lockfile impact; this is new-package-review, not external SaaS onboarding.                                                                                                                                                                                        |

### Source/document conflicts and update protocol

- **Historical conflict (local implementation supersedes the old absence):**
  PROJECT_FEATURES.md §7.2 describes manual adjustment/reason/MFA functionality as
  implemented/Admin-only; at `509cff17` StockAdjustment had no active writer/approver
  workflow, product endpoints edited stock, and Catalog Staff defaults included
  inventory.adjust. T019–T025 now provide the reviewed adjustment/count workflow and
  T015 rejects direct effective stock edits. Reconcile the owning docs and policy
  before activation rather than silently changing permissions here.
- **Historical scope conflict:** §3 excluded multi-location inventory and advanced
  tiers, while this backlog requests them. T006–T040 now implement the local
  location/ledger and contextual-pricing workflows; the product owner still must
  amend the authoritative feature contract before release.
- **Verified date conflict corrected:** Group 2 is committed on current main;
  earlier “uncommitted” evidence above is explicitly historical. Current exact-SHA
  hosted success is distinct from older composite local snapshots and production.
- **Verified semantics:** physical returns are now implemented through a separate
  delivered-order receipt/disposition workflow, while refunds/payments remain absent;
  claims and report-only sales adjustments remain distinct. Promotional analytics
  include first-party impressions/clicks, but not campaign-linked registration/order
  attribution. Browser installation and in-app notifications do not imply browser push.

On each future wave: fetch/resolve current source without discarding changes;
re-read instructions and owning docs; trace actual UI → API → permission →
transaction/database/outbox → user result. Update the single canonical parent’s
status, child gates, evidence and **last verified SHA**, then re-evaluate global
predecessors and totals. Update owning PROJECT_FEATURES.md §§22/24 and contracts/
generated clients if behavior changes; index any newly tracked document. Preserve
historical snapshots rather than relabeling them fresh. Record test commands,
results, browser scenarios and remaining external/operational limits. A file/model
or config key alone never completes a checkbox. This audit’s canonical historical
rows share last verified source SHA 509cff17; the T001–T057 rows above were reviewed
at application source `b1ad4313`, and future rows must identify divergence explicitly.

## Implementation Safety Notes

These are implementation cautions, not new acceptance evidence or a promise of
zero regressions. The earlier checklist audit was source/focused-test only. This
2026-10-29 update incorporates current code review and the executed local
PostgreSQL/Playwright/PWA evidence above, preserving the pre-patch versus final
frontend snapshot boundary. The documentation owner did not rerun those suites.

### Safe dependency order and acceptance gates

1. **Establish an accepted baseline first.** Group 1 local acceptance is recorded above; refresh the actual candidate and deployed compatibility before layering on more permission-sensitive behavior. Enforce permissions on backend routes, exports, and workers; hiding controls is only a UI safeguard. Role/status changes must invalidate existing sessions, with stale-token tests proving revoked sessions cannot continue. Migrations `059_staff_access_policy` and `060_sales_reporting_targets` are high-risk: follow its verified Recovery Point, compatibility, and writer-drain requirements in `AGENTS.md` and `docs/ACCESS_CONTROL.md`. A focused local policy test does not establish release readiness. **Gate:** the access matrix, session invalidation, migration review, and required CI evidence pass on a stable baseline.
2. **Agree business rules before schema work.** Preserve the approved Group 2 sales-credit and target definitions (including report-only adjustments); decide customer segments and customer/quantity-price precedence; warehouse hierarchy, opening-stock allocation, non-sellable states, adjustment approvals, and return-restocking rules; and what campaign events may be measured. Approve only explicitly public/non-sensitive offline views; private business/API data remain prohibited under the current PWA contract. **Gate:** owners approve testable acceptance criteria for these choices.
3. **Expand schema and contracts compatibly.** Prefer additive tables/nullable fields and optional API additions. Keep existing product stock fields and order price/unit snapshots readable while new paths are introduced. Run bounded, restartable, idempotent backfills; compare row counts and business invariants before switching reads or writes. Update OpenAPI/generated types and documentation with route changes. Delay destructive cleanup until the new path is proven and old application versions are out of service. **Gate:** migration safety, compatibility, backfill reconciliation, and API contract checks pass.
4. **Preserve transactional inventory and order invariants.** If locations and a ledger are added, define one authoritative write path and ensure product totals equal location balances while reservations remain tied to open orders. Use a consistent lock order and commit stock movements, reservations, order transitions, and audit records together; do not turn bulk catalog edits into an alternate stock writer. Preserve historical order snapshots. Define return authorization and restocking before changing lifecycle effects. **Gate:** tests cover opening-balance reconciliation, transfers, cancellation/rejection releases, shipped-quantity deductions, returns, and simultaneous orders without overselling.
5. **Make imports and delivery retries safe.** Stage imports for preview, validate all rows with row-level errors, define duplicate behavior, and make retries idempotent before applying writes. Queue notification and outbound-webhook work transactionally; use unique event/delivery keys, signatures, replay protection, bounded retries, and observable failures. Keep provider network calls outside business transactions. **Gate:** partial/invalid imports write no unintended rows, and retry/replay tests prove no duplicate business effects or notifications.
6. **Resolve external prerequisites before external activation.** Internal contracts, mocks and manual preparation may proceed after their own approvals. Obtain the selected provider's credentials, account access, approval, and test environment; verify its current API terms and consent requirements when the integration is scoped. Confirm who owns destination endpoints and signing secrets for outbound webhooks. Do not assume platform permissions or commit secrets. **Gate:** a test integration succeeds with approved test credentials and opt-in/opt-out behavior is verified.
7. **Keep offline scope explicit.** Preserve static-shell-only caching unless a public/non-sensitive read whitelist is approved. Do not cache private catalog, prices, stock, orders, reports, API responses, tokens or grants. Identity partitioning alone does not authorize private caching; never replay writes offline, and visibly mark approved stale content. **Gate:** separate browser contexts prove no cross-account data leak, and offline-to-online tests require fresh server validation before mutation.
8. **Roll out gradually with evidence.** Use existing approved activation controls and deliberate permission assignment (Group 2 adds ungranted capabilities, not a new flag subsystem), then enable in stages while watching stock/price invariants, permission denials, outbox failures, and relevant business metrics. Before release, run focused tests plus PostgreSQL integration/migration, API-contract, and relevant browser/PWA E2E checks; use the repository release gate. **Gate:** rollback steps and monitoring owners are documented, and production evidence is reviewed before wider enablement.

### Stop conditions and rollback

Stop the rollout if access checks fail closed incorrectly, a migration/backfill count or stock balance differs unexpectedly, historical price snapshots change, imports or webhook retries create duplicates, notification failures accumulate, a user-specific cache crosses identities, or required provider approval/consent is missing. Keep affected capabilities inactive or affected writers fenced using existing approved controls while investigating; do not invent a new feature-flag subsystem. Separate application rollback from database/media recovery: retain the last successful production release as the code rollback target and a separately verified Recovery Point for data recovery. Do not roll old code onto a schema it cannot safely read; use the approved recovery plan for data-changing failures.

T003 API-generation evidence: the exporter now traverses FastAPI included-router
contexts and does not mutate the runtime OpenAPI cache. The regenerated contract
preserves existing security annotations. A semantic comparison against 509cff17
confirmed that existing path/schema differences are limited to decimal-string
pattern metadata and integer maximum metadata emitted by the repository-pinned
Pydantic 2.14.1 environment; existing fields, types, auth requirements and operations
are unchanged. No dependency upgrade was made. This pre-existing metadata drift is
recorded rather than represented as a business-contract change.

The T003 person projection retains current status because normative contract C04
explicitly defines the minimal person shape as ID, display name and status. No
email, phone, auth identity, session or credential fields are returned. Actor-name
provenance remains separate from current account status.

T004 verification uses the existing platform error envelope: HTTPException detail
dictionaries become a code plus legacy detail string/message/trace ID. The test
assertions follow that unchanged renderer. The private activity router sanitizes
request-validation responses so invalid note contents are not echoed. An early
signed-support fixture failure was traced to a late import capturing the test
verifier; importing the existing real-verifier helper at collection time resolved
it without changing production authentication.

T005 final local checks passed: 247 Admin tests, 20 focused activity/modal cases,
Admin production build/typecheck, localization (15 checks), TypeScript lint,
bundle budgets, documentation and agent checks. Browser evidence is an isolated
synthetic fixture of the actual modal (lost-response/close/reopen/exact retry at
360px) plus the earlier component fixture (identity switch, read-only/support,
Tamil/Sinhala and Escape/focus return). It is separate from T004 real-PG evidence;
no authenticated full-stack or production claim is made.

Historical T006 evidence covered only the location portion of undeployed 063. The combined 125 migrated
PostgreSQL cases passed; parent code/ancestry and virtual system nodes are guarded
in the database. T011 now supplies virtual-only legacy opening reconciliation; physical receipt/pick placement and activation remain later writer tasks.

T007 staged acceptance: master-data concurrency (same-parent create and descendant
create versus archive), stale versions, grant/revocation, Catalog Staff, real signed
support denial, audit rollback and committed-response replay are covered. The
receipt-versus-archive case was deferred until T014; it now passes against the real
receipt writer with an observed PostgreSQL lock wait.
T009 adds the nonzero-balance/allocation guards; unfinished count/return guards
remain with their owning later schemas. This does not authorize an incomplete inventory-wave deployment.
An initial Catalog Staff fixture was rejected by the existing policy-consistency
trigger; seeding persona/template atomically fixed the fixture. An initial unit
command referenced nonexistent test filenames; the corrected seven-file cohort
passed 210 cases, followed by all 1,835 non-integration backend tests.

T008 local evidence: all 258 Admin tests passed; the final spacing-only correction
then passed 14 focused location/navigation cases and a rebuilt Admin bundle/budget
check. TypeScript, localization (15), lint (zero diagnostics), static navigation and
agent gates passed. The actual InventorySection was exercised through an isolated
synthetic browser fixture: conflict retains draft, version refresh precedes reviewed
save, Escape/cancel preserves it, confirmed discard returns to the connected Create
trigger, read-only controls are absent, and Tamil/Sinhala render at 360px. Visual
inspection caught a collapsed mobile search input; after correction its measured
width is 317px at a 360px viewport with document width 349px. No browser console
warnings/errors were observed in that final fixture. This is separate from real-PG
API verification and is not a full authenticated inventory E2E or production claim.
The shared Dialog implementation was preserved; stable return focus is owned by the
location editor launcher. Note success focus was also corrected to run after inputs
are re-enabled, with a regression assertion in the actual order-modal test.

T009 preservation evidence compares stock/reserved counters, both reservation-owner
flags, and full mixed unknown/populated line snapshots (SKU/name/pack/prices/value,
quantity/fulfilment and selling-unit fields) before/after reconstructed 062 → 063
upgrade. No legacy balance, allocation or movement is synthesized. Real deferred
commit rejection exposed an existing logger assumption that every database error
has SQL text; nullable statement handling now preserves the original constraint
error and is covered by test_database_transactions.py. The two-session allocation
race waits on actual PostgreSQL lock telemetry; FOR SHARE on the line serializes
against non-key product changes in either order. A global Python environment had
older FastAPI than the repository lock; Pyright with the pinned test interpreter
reports 0 errors/0 warnings, without changing dependencies or suppressing findings.

T011 keeps opening observations distinct from operational receipts. The plan exposes
only product/order-line IDs, unit basis and quantities; it contains no credentials,
customer names, prices or provider payloads. Current source plus immutable reviewed
plan/hash and schema/database identity are checked before apply. Existing persisted
reservation owners, even with tracking now disabled, determine exact allocations;
unknown active-line units and terminal-owner inconsistencies stop reconciliation.
Per-product transactions preserve prior successful observations on a later failure,
so resume uses original UUIDs instead of duplicating balances. Neither an operator
assertion nor the isolated test evidence establishes a production writer drain,
Recovery Point, cutover or compatible recovery. These remain whole-wave release gates.

T012 changes only submission's stock effect. The private order header is now
transactionally flushed before product validation to preserve lock order; a rejected
price/stock/readiness check rolls it back before any success response. Unit tests
inspect persisted-line adapter wiring rather than simulating counter increments;
real PostgreSQL proves the stock/allocation/outbox/idempotency atomicity. Existing
scheduled-offer tests now explicitly provide initialized stock for their tracked
pricing cases; the production readiness guard is retained. A T004 submission
regression now uses the opt-in ledger seed and real signed Buyer/live-session proof.
At the T012 checkpoint lifecycle/counter-writer paths awaited T013. The T013 cohort
now opts the affected existing lifecycle tests into explicit opening and live Buyer
session fixtures; no global fixture silently backfills every legacy product.

T012 final verification: the initial full backend run exposed two scheduled-offer
fixtures lacking the new initialized-stock precondition; only those fixture inputs
were corrected, retaining the production guard. The corrected focused cohort passed
91 tests, then the full non-integration backend run passed 1,837 tests with 619
integration cases deselected. The separate migrated PostgreSQL cohort passed 220
cases, including 13 new T012 cases. This is not the full release/integration gate;
At that checkpoint lifecycle/catalog conversion and whole-wave acceptance were pending.
T013 below converts the order lifecycle, leaving catalog and physical command writers
for the next tasks. Opening-plan format 2 now binds/rechecks PostgreSQL cluster ID,
database and revision. Two local regressions prove refusal before writes on a changed
reported cluster ID or SQL identity-read failure. DEPLOYMENT.md records the remaining
physical-clone/production-connection limits and unchanged recovery/drain gates.

T013 verification exercises exact line/location movement snapshots after deletion,
explicit zero and canonical implicit-full dispatch, picked-first consumption,
rejection/reapproval/rejection, same-state and simultaneous-dispatch idempotence,
cancel-versus-dispatch, invalid later-line rollback, audit/invoice rollback,
flag-disabled expiry and reused worker sessions. A cross-warehouse expiry/receipt
race waits on actual PostgreSQL lock telemetry and finishes without deadlock or
conservation drift. Direct dispatch without the lifecycle's persisted fulfilment
decision fails closed. All 255 cases pass in the isolated migrated cohort, including
14 affected pre-existing lifecycle cases; default legacy fixtures remain untouched.
The 126 focused units inspect adapter wiring, while PostgreSQL owns stock/concurrency
proof. This backend/CLI-only change needs no new browser workflow. Final checks passed: all 1,837 backend non-integration tests (640 integration cases
deselected), pinned Pyright zero diagnostics, Ruff/format, agent, docs and API-contract.
At the T013 checkpoint full release CI, production activation and physical/catalog
conversion were pending. T014 below adds physical APIs; catalog conversion and later
acceptance still remain. T013 completion is scoped to these order lifecycle adapters.

T014 final local evidence: the disposable migrated cohort passed 294 cases, including
39 new physical command cases. Actual signed Buyer/Admin/Catalog Staff/Super Admin
sessions cover allowed receipts and denied Buyer/OTP/expired-elevation/support/end-of-
session/missing-capability paths without broadening grants. Partial picked relocation,
same-bin and cross-bin pick/unpick semantics, exact terminal replay, stale versions,
invalid line/state, strict input privacy, sellable versus quarantine conservation,
audit rollback, opposite-transfer serialization and receipt UUID/lost-response retries
are covered. The named T007 archive acceptance now observes a PostgreSQL lock wait
and proves the location remains active after the committed receipt. Count/return
archive guards remain pending with their later schemas.

Two early red runs were test-fixture defects: the existing Buyer cancel body requires
a reason, and a synthetic ownership fixture used old column names instead of the
current order schema. A later Catalog Staff fixture omitted persisted mfaVerifiedAt;
it was corrected to match the existing OTP session contract. Production authentication
was not weakened. Same-bin transfer/relocation now returns the specified domain
LOCATION_INVALID code (malformed wire values still return INPUT_INVALID). The new
InventoryResult version reports an owned order effect and is null for manual commands.
No pre-existing API path/schema changed in the generated contract. This task is
backend/API-only; no new browser interface is claimed. Whole-wave release gates,
catalog conversion, T018 quantity/history UI and previewed receipt/transfer forms are implemented locally; controlled activation and later workflow acceptance remain pending.

Final T014 gates passed: agent (including 27 migration-safety cases), documentation,
API-contract, pinned Pyright zero errors/warnings, repository Ruff/format and shared
typecheck. The last 1,837-test backend run deselected 679 integration cases; the
separate migrated cohort executed all 294 selected cases. This does not represent
a full integration/phase/release candidate. T015 is the next task in sequence.

T015 stock-fence checkpoint: omitted canonical PUT/bulk stock previously inherited
the create model's default zero. The effective projection now preserves stock unless
explicitly supplied; compatibility bulk forwards only a supplied stock field.
Unchanged explicit quantities are valid, while any effective existing-product
change returns the owning inventory-command error without echoing submitted/stored
quantities. The legacy single-product POST is create-only, so existing SKUs still
return SKU_ALREADY_EXISTS rather than becoming an alternate update path. Real-PG
matrix cases compare counters, balances, allocations, commands and movements for
unchanged/omitted inputs, and all state/audit for rejected or later invalid bulk rows.
Existing successful metadata-edit fixtures were corrected to retain stock; former
STOCK_BELOW_RESERVED assertions now require USE_INVENTORY_ADJUSTMENT. The stock-fence
slice passes 82 focused units and 311 selected migrated PostgreSQL cases.

At the initial T015 stock-fence checkpoint the initializer still needed composition without a catalog-to-
inventory module import and must run after a new product insert/flush in the same
transaction. It must not acquire earlier operation/location locks after existing
catalog product locks: account for creation and mixed-batch lock preparation before
wiring it. Those missing-hook/audit rollback, empty-state unit/version and active-rule guards
are now implemented and locally exercised in the final T015 evidence below. No
production activation or later task completion is implied by the early checkpoint.

T015 stock-fence final local checks passed: all 1,837 backend non-integration tests,
pinned Pyright zero diagnostics, Ruff/format, agent, documentation and unchanged
API-contract checks. The separate 311-case PostgreSQL cohort executed the selected
migration/lifecycle/location/physical/catalog-stock cases; it is not full integration
or release acceptance. No new browser workflow exists in this backend-only slice.

T015 final implementation evidence: 351 migrated PostgreSQL cases passed, including
57 T015 cases and the earlier 294 inventory/lifecycle tests. New-product initial
stock (0 or nonzero, each or declared 12pc basis) is initialized through all four
creation routes. No physical bin or past receipt is invented. Four route variants
prove rollback on missing initialization, failure after successful opening, inventory
audit failure and catalog audit failure. A mixed import/receipt case observes an
actual PostgreSQL lock wait before existing-product locks and completes without a
cycle; preparation keys are transaction-bound. Disabled tracking still records a
creation baseline without enabling operational commands.

Unit tests cover four update projections, nonzero uninitialized balances, allowed
zero-state version changes and immutable historic movement/order basis. The active
price-rule test creates only a minimal prospective customer_price_rules relation
inside the disposable database, proves refusal while active and acceptance after
archive, then removes it. That is a finite guard compatibility test, not evidence
that T033 pricing or T027 return authorization already exists. Historical facts do
not permanently prohibit a later empty-state unit change; T027 must reject a return
whose stored basis is unknown/different before capturing the current version.

Real-PG tests exposed and fixed an async category-collection refresh after inventory
posting, PUT's double before-validator rejection of a server-derived null label,
and compatibility bulk losing expected_updated_at by constructing its non-versioned
create model. Explicit client null remains rejected. Explicit duplicate SKUs are
checked without row locks before preparation; category validation still takes its
normal locks after inventory fences. Pure catalog/SKU tests use an explicit boundary
double to inspect handoff; no FakeSession branch or weakened authorization was added
to production. Full release/availability/read/UI/count/return/pricing acceptance is
still pending, and this partial wave remains inactive.

Final T015 checks passed: 351 selected migrated PostgreSQL cases; all 1,840 backend
non-integration tests (/tmp/atc-t015-backend-complete.log, 736 integration cases
deselected); pinned Pyright 0 errors/0 warnings; Ruff/format; backend compile/runtime
smoke; agent (27 migration-safety cases); documentation; and unchanged API-contract.
The new named no-cycle test verifies catalog imports no inventory feature, the
platform hook imports no domain module, and main registers the exact public handlers.
This is backend/CLI/API evidence; no new browser workflow or full release gate is
claimed. T015 is complete for its local scope; continue to T016 in numbered order.

T016 closed consumer inventory (current source review, 2026-10-30):

| Owner / exact symbols                                                                                                     | Availability contract and verification                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| catalog/models.py Product.available_stock                                                                                 | Existing selling-unit arithmetic already subtracts reserved and non_sellable; retained and reused by checkout and product presentation. No new conversion.                                                                                                                                              |
| catalog/service.py _build_filter_conditions, list_catalog_products, catalog_product_row                                   | Positive-stock filter and facet count now use all three quantities; cards already used the correct property. V2/filter/facet/hidden/visible cases pass in real PostgreSQL.                                                                                                                              |
| catalog/products_router.py list_catalog, list_admin_products, _product_row, _product_out                                  | Both positive filters subtract non-sellable; Buyer detail keeps its opt-in policy. Admin adds onHandStock/nonSellableStock/availableStock/inventoryInitialized alongside existing stock/reservedStock. Missing older metadata is nullable/unavailable, not a fabricated zero.                           |
| buyers/features_router.py _products, _normalize_draft_items                                                               | Projection includes non_sellable_stock; unavailable draft quantities are omitted. Tests read the current draft version, including checkout's existing clear/version effect.                                                                                                                             |
| reporting/portal_router.py _build_portal_data                                                                             | Product rows already use available_stock; enabled inStockProducts SQL now subtracts non-sellable. Legacy disabled raw-stock metric is retained with inventoryEnabled=false and the existing explicit disabled caption.                                                                                  |
| reporting/cockpit_service.py _catalog                                                                                     | This additional owner was not in T016's named-file list, but its in/out/low-stock aggregate was a confirmed availability consumer. Its expression is corrected without changing thresholds, population or response shape. Disabled coverage remains flagged and its existing panel hides stock metrics. |
| notifications/stock_alerts_router.py _products, subscribe_stock_alert, process_stock_alert_batch                          | Core projection, subscription check, worker SQL and Python recheck include non-sellable. Quarantine alone never queues delivery; posted reclassification uses the existing subscribe/notify/deactivate/rearm cycles, with no new delivery channel.                                                      |
| inventory/services.py stock validation, inventory/reservations.py allocation selection, ledger_service.py balance results | Already subtract non-sellable or use available_stock; inspected and preserved. Checkout rejects the same zero sellable quantity and ownership/conservation behavior remains covered.                                                                                                                    |
| inventory/bootstrap.py, catalog/validation.py, frozen migrations 025/047 and 063 constraints                              | Remaining raw stock/reserved comparisons are baseline, ownership or conservation checks, not availability filters. They were inspected and retained rather than mechanically replaced. The opening CLI sums observed counters; it does not make a purchase-availability decision.                       |

Every entry retains its original category/status/permission population. The enabled
math is unified; this does not make differently scoped reports identical. New read
metadata requires the existing catalog.read/inventory.read policy chain; a broken
prerequisite fails 403 before data. No permission/default grant was broadened.

T016 acceptance passed 358 selected migrated PostgreSQL cases (7 new): 20 on-hand,
6 reserved and 14 non-sellable is unavailable across public/legacy/V2/admin filters,
facets, draft, checkout and reporting. A hidden Buyer sees no exact stock or new
private fields, including compatibility bootstrap; opted-in quantities preserve
enabled available versus disabled raw on-hand policy. Disabled inventory still
allows the established untracked purchase/draft behavior and blocks stock alerts.
The admin distinguishes an uninitialized reported counter from initialized zero.

The restock availability test uses the already implemented internal posting primitive
as a disposable state fixture; it does not certify future adjustment-approval or
physical-return endpoints. It proves no notification from quarantine, one event on
sellable availability, no duplicate worker result, and a second event only after
unavailability plus explicit rearm. The initial draft test incorrectly assumed version
0 after checkout; it now reads the existing version contract. Test doubles gained the
new projection value; transient admin metadata remains nullable instead of inventing
counter values. The attempted no-inventory catalog role was rejected by the existing
prerequisite graph; no redundant parallel authorization system was added.

Final T016 checks: 1,841 backend non-integration tests passed (743 integration cases
deselected); 358 selected real-PG cases; 8 Admin Overview and 10 Super Admin cockpit
component cases; pinned Pyright zero diagnostics; shared/Admin typechecks;
Ruff/format; backend compile/runtime smoke; agent; API-contract. Generated changes
are limited to four additive nullable fields in AdminProductDetailResponse; no Buyer
schema/path changed. Existing disabled captions are component-tested. No new UI or
interactive browser acceptance is claimed in this backend/API slice; later inventory
UI and whole-wave release gates remain pending.

T017 local read-model checkpoint (2026-10-30):

- New read_schemas/read_service/read_router own GET /api/v1/admin/inventory/balances
  and /movements. Exact route-policy entries require inventory.read in addition to
  existing live staff/OTP/elevation gates. No capability is newly granted. Both
  responses are private, no-store, paginated and bounded to 100 rows.
- Balances join product and four-level location ancestry once. Product/location,
  include_descendants and initialized filters preserve missing-resource empty
  pages. Legacy counters have null location/picked/version provenance rather
  than fabricated physical placement; observed empty initialization is distinct.
  Quantities remain selling units with explicit composition/version.
- Movements retain signed deltas and after-quantities, command kind/reason/reference,
  current-profile minimal actor/operator identity, current location path and
  immutable historical unit basis. orders.read is required for order filters and
  order ID/number/line or order-source references. Unauthorized order filters
  return the same denial for existing/missing IDs. Order-linked free text is also
  redacted for those readers; email/session/request secrets and valuation are absent.
- Movement date filters are paired inclusive UTC calendar dates, at most 366
  days, translated to half-open timestamp bounds. Future dates retain existing
  read semantics; reversed/one-sided/invalid/overflow ranges fail validation.
  Stable descending (created_at,id) ordering resolves equal-time rows.
- Bounded joins avoid per-row product/actor lookups. Undeployed 063/model add
  global time/id, order/time/id and command kind/id indexes alongside existing
  product/location/time and command-entry indexes. No deployed migration is edited
  or run, and no production query plan/performance claim is made.

Final T017 evidence: 366 selected migrated PostgreSQL cases passed in 48.61s
(/tmp/atc-t017-pg-verified.log), including eight T017 API cases. The disposable
QA database/role were removed by the wrapper. All four named acceptance cases
passed, plus readiness, persona/session denial and historical-unit coverage.
The history case submitted/dispatched the whole line, changed the empty product
from each/version 1 to 12pc/version 2 through the real catalog API, then verified
unchanged movement responses and current balance basis. A shared catalog fixture
initially renamed the product; preserving its name isolated the intended unit-only
change without weakening historical assertions.

Forty-two focused architecture/route-policy/exporter cases, agent checks (27
migration-safety cases), pinned Pyright zero diagnostics, Ruff/format, shared
typecheck, backend build/runtime smoke, docs and API-contract passed. The generated
contract diff adds exactly the two new paths and new response schemas; existing
paths/schemas are unchanged. Whole-backend unit evidence remains the preceding
T016 run, not a claimed rerun for T017. No UI/browser exercise, CSV export, financial
valuation, repair, new mutation, production activation or release is included.
T017 is complete for this local backend/API scope; its T018 dependency is recorded in the subsequent checkpoint.

T018 local interface checkpoint (2026-10-30):

- InventorySection now exposes the implemented Locations, Balances and Movements
  views using genuine links and URL-authoritative inventoryTab, inventoryProduct,
  inventoryLocation, inventoryDescendants, inventoryInitialized, inventoryFrom,
  inventoryTo, inventoryKind and inventoryPage. Other query namespaces survive;
  Back/Forward restores applied filters. Dates are paired inclusive UTC, ≤366 days.
  No future adjustment/count navigation is advertised.
- Balances show on-hand/reserved/non-sellable/available separately, picked as a
  subset of reserved, balance version, selling-unit composition/version, explicit
  virtual UNALLOCATED and uninitialized legacy provenance. No unlike-product total
  is calculated. History shows signed effects/after-balances, unit snapshots, UTC
  times and current-profile/location labels; order links require both frontend
  orders.read and server order_references_visible. These are global staff reads,
  not newly invented per-warehouse or per-tenant authorization.
- Receipt/transfer affordances independently require inventory.adjust and a normal
  identity; location management remains inventory.locations.manage. A bounded
  active-location hierarchy picker avoids guessing a destination. User confirmation
  follows explicit refreshed balance and unit-version snapshots; zero destination
  version means a new balance. Conflict retains entries and requires another
  reviewed preview, rather than silently substituting versions. Unit preview
  fencing uses optional expected_unit_version on both existing commands; transfer
  reference is now optional for legacy API clients and required by the new form.
  Replay hashes bind supplied reference/units while omitted optional fields retain
  old hashes. Location-before-product locking and authorization-before-replay remain.
- Uncertain requests retain one exact body/UUID in the existing session-scoped
  memory-only QueryClient. Closing or in-app navigation offers explicit resume;
  other stock writes are disabled until it resolves. No automatic replay, offline
  queue, polling, SSE or durable client cache is added. Identity/permission changes
  and sign-out clear private drafts; browser reload also loses memory. Operators
  must reconcile history before recreating an unresolved intent after that loss.
  Logout/session invalidation is never blocked to preserve a private draft.
- Confirmed writes invalidate existing inventory, Admin catalog/product and portal
  read keys; failure to refresh cannot change a confirmed write into an automatic
  retry. The normal dirty navigation/logout/beforeunload guard and shared focus
  dialogs are retained. Buyer/Admin EN/TA/SI strings are in owning dictionaries.

Final T018 evidence: 369 selected migrated PostgreSQL cases passed in 51.40s
(/tmp/atc-t018-pg-verified.log), including three new cases for command unit/reference
preconditions, exact replay and the real empty-balance unit-change counterexample.
All 69 focused Admin cases passed (/tmp/atc-t018-ui-verified2.log): eleven new
inventory UI cases plus the existing locations/App cohorts. EN/TA/SI checks passed
15 translation-contract cases. Current pinned Pyright has zero errors/warnings,
ESLint has zero errors/warnings, and Ruff/format, shared/Admin types, Admin production
build/PWA output, bundle/icon/precache budgets, backend build/runtime smoke, agent
(including 27 migration-safety cases), API-contract and docs checks passed.

Actual built-in-browser interactions used a separate localhost synthetic fixture:
390px transfer entry/preview/keyboard confirmation and success/focus return; receipt
Escape/focus return; 320px history/restricted-order links, empty/network-failure and
recovery states; URL filtering. Filter focus loss was reproduced and corrected by
keeping draft controls mounted; subsequent Apply retained focus. Location-level
selection also retains the control while fetching. Screenshot evidence is
/tmp/atc-t018-history-320.png. No new browser errors occurred after correcting
temporary harness startup issues. The generated API diff changes only four existing
schemas (balance/movement virtual-location metadata, receipt/transfer optional
preview/reference fields); no existing path or authorization policy changed.

Session/permission changes and reloads deliberately do not retain private command
content: an operator must reconcile a lost unknown outcome before creating another
intent. The UI does not block security logout to preserve a draft. Interactive
evidence is for real UI components with synthetic data; PostgreSQL checks use
real bearer APIs independently. No live authenticated browser-to-DB, physical-device,
whole-wave release or production acceptance is claimed.

T018 is complete for its local UI/API scope; continue to T019 in numbered order.

T019 local proposal persistence checkpoint (2026-10-30):

- workflow_models.py and additive 064 own proposal headers/lines plus nullable
  location/command/non-sellable extensions to legacy StockAdjustment. Existing
  facts are neither reinterpreted nor backfilled. Explicit model discovery is in
  model_registry.py. At the T019 milestone the head was 064_inventory_workflows; undeployed 063 and
  its high-risk incompatible-writer barrier remain unchanged.
- AdjustmentCreate accepts canonical text IDs/UUID, bounded plain-text reason,
  finite reason_code and 1–100 unique strict-integer delta lines with explicit
  expected balance versions. All reasons use D04's 10–500-character contract;
  reservation/picked inputs are forbidden. Duplicate lines return DUPLICATE_LINE.
  Restock reduces non-sellable only; write-off reduces on-hand/non-sellable equally.
- propose_adjustment owns fresh inventory.adjust/session/OTP/elevation and support
  checks, policy → operation UUID → proposal header → location → product → balance
  locks. It snapshots unit composition, balance version and all baseline quantities
  and computes bounded per-line/product previews without touching stock, allocations,
  movements, inventory commands or legacy adjustment rows. Missing balances are
  explicitly version zero; inactive/uninitialized/invalid scope and C06 violations
  fail and roll back. New proposals require enabled tracking.
- The creation receipt contains immutable facts, not mutable current labels or a
  later decision state. Normalized reordered lines/trimmed reason replay the same
  proposal; another actor/different semantic input conflicts before new-request
  semantic checks. Fresh authorization precedes every replay. Runtime flag or
  balance changes do not relabel a prior successful receipt.
- Database guards prohibit changing/deleting intent and extending its lines after
  creation commits. A native transaction marker supports savepoints while sealing
  late insertion; a deferred check prevents committing an empty/oversized header.
  Versioned terminal metadata remains structurally bounded, but no T020 decision
  service/API or approval-ready claim is introduced.
- The 064 application downgrade preserves all storage/evidence and upgrade is
  idempotent. A pre-064 savepoint probe retained original legacy rows and nullable
  extensions through upgrade/downgrade/re-upgrade; another probe retained populated
  proposals. The pre-063 migration rehearsal now explicitly removes the known 064
  dependencies inside its rollback-only disposable probe before reconstructing 063.

Final local verification: 418 selected migrated PostgreSQL cases passed in 58.96s
(/tmp/atc-t019-pg-complete-r2.log), including 49 T019 cases; all 1,841 backend
non-integration cases passed (803 integration cases excluded from that unit run,
/tmp/atc-t019-backend.log). Coverage includes unchanged stock/reservations, strict
inputs/reason semantics, stable and concurrent replay, cross-actor conflict,
revoked authority/support, no-effect audit/commit failures, version/scope/range
refusals, immutable SQL facts and migration preservation. Pinned Pyright is zero
diagnostics; Ruff/format, migration safety (64 revisions), agent (27 migration-safety
cases), backend build/runtime smoke, unchanged API-contract and docs checks passed.

The initial asyncpg migration failure was corrected by separating function DDL.
The opaque trigger-generation gate failure was corrected with literal audited DDL,
without weakening policy. The broader PG failure was a pre-063 rehearsal dependency
assumption, corrected in its disposable savepoint fixture. T019 is a backend/domain
service slice; no browser, new HTTP route, approval application, UI, production
opening/activation, Recovery Point or release acceptance is claimed. Continue T020.

T020 local decisions milestone (2026-10-30):

C05 correction recorded during T024: the initial local slice blocked creator apply
but missed creator rejection through inventory.approve. That was an authorization
gap, not covered by the original 442-case evidence. T024 now rejects creator
apply/reject for normal Admin and elevated Super Admin, including replay; owners
retain inventory.adjust cancellation. The T021 UI hides both approver actions for
its owner. Fresh evidence is the 504-case PG cohort (74 adjustment cases), explicit
unchanged business-audit assertions, eleven UI cases and synthetic browser own
proposal/cancel exercise described in the T024 milestone below.

- adjustment_router.py adds scoped GET/POST collection, GET detail, POST decision
  and POST cancel methods, all private/no-store. Mutations commit before response
  bytes; route_inventory.json and generated OpenAPI/TypeScript classify the same
  methods. Existing 158 paths/schemas were semantically unchanged; four paths/five
  methods were added (162 paths total).
- inventory.approve is independent from inventory.adjust. Apply refuses the
  proposer even when elevated Super Admin, locks and validates original version,
  quantities, unit composition and active scope, and posts only immutable reviewed
  deltas. Reject and own cancellation retire intent without changing stock.
- Decision metadata/UUID/hash are immutable terminal evidence in additive 064.
  Exact actor/body/action/resource replay follows current session/permission checks;
  cross-command UUID reuse, stale baselines and terminal overwrites are refused.
  Creation retries remain submitted/version-1 original receipts; current GET is
  explicitly separate. Approval changes neither reservations nor picked ownership.
- The posting command, legacy StockAdjustment facts, terminal request and audit
  are one transaction. Audit/commit failures roll back every effect. Timestamp is
  fetched before marking terminal fields to avoid flushing incomplete metadata.

Executed evidence: 442 selected migrated PostgreSQL cases passed in 66.18s
(/tmp/atc-t020-pg-complete-r2.log), including 73 adjustment cases; all 1,841 backend
non-integration cases passed (827 integration cases deselected,
/tmp/atc-t020-backend.log). Named self-approval, stale-sale, concurrent approver,
audit rollback and reservation safety cases passed, plus live-session revocation,
permission loss, changed actor/body, cross-command UUIDs, disabled tracking,
unit/archive changes, strict decision input and damage dispositions. Earlier
failures were an operator-hash-mode mismatch, an incomplete ORM autoflush, HTTP
error-envelope assertions and fixture permission/version mistakes; the underlying
constraints and capability allowlists were preserved.

Pinned Pyright and shared types passed with zero diagnostics; Ruff/format,
64-revision migration safety, agent (27 migration-safety cases), backend build/
runtime smoke, API-contract and documentation gates passed. This is API/database
verification using isolated synthetic fixtures; no adjustment UI/browser,
whole-wave release gate, Recovery Point, production write/activation or deployment
is claimed. T020 is complete locally; continue T021 in numbered order.

T021 local interface milestone (2026-10-30):

- InventorySection now exposes Stock corrections beside Locations/Balances/History.
  Balances link only initialized physical bins into explicit proposal preparation.
  The exact selected balance is read through the owning API client. Proposal fields
  are signed selling-unit deltas with reason code, reason and before/delta/after
  review; reservation/non-sellable consumption and invalid quantities cannot preview.
  Submitted is explicitly not applied. Separate decision review requires confirmation.
- AdjustmentsPanel owns URL status/page/selected ID/new-proposal state; it uses
  bounded collection/detail queries and original immutable snapshot projections.
  It hides Apply for the proposer and independently gates adjust/approve/support.
  Terminal detail shows decider ID, UTC time, reason and immutable command ID.
  An additive command_id movement-reader filter produces an exact ledger drilldown,
  retaining inventory.read and independent order-reference redaction. Missing IDs
  return an empty page; invalid IDs fail validation and denied access remains closed.
- AdjustmentDialog seals one UUID/body before the first POST, with automatic retry
  explicitly disabled in the API client. Unknown outcomes retain the same request
  in session-scoped in-memory QueryClient state across dialog close/tab navigation.
  Retry is manual; inputs stay sealed. Identity, permission/support changes or
  denied responses remove private data and pending intent. Reload/session clearing
  loses volatile intent and requires history reconciliation before recreating it.
- Conflict never substitutes current versions into the old request. It offers
  record refresh and a separate current-balance/new-proposal path; old request
  history stays intact. Dirty-state callbacks and beforeunload protections use the
  existing App guard. Result focus moves to the stable receipt heading; closing
  and refreshing uses the stable Stock corrections heading, since refresh can
  temporarily disable/unmount the former action button.

Executed verification: 80 focused Admin cases passed across adjustment, inventory,
location and App suites (/tmp/atc-t021-ui-final.log), including 11 adjustment cases.
The final close-focus correction then passed all 11 again
(/tmp/atc-t021-ui-focus-final.log). 82 migrated PostgreSQL cases passed (73 adjustment
and 9 read cases, /tmp/atc-t021-pg.log), including exact command history filtering,
validation and no-permission denial. Pinned Pyright/shared/Admin types, ESLint,
Ruff/format, API-contract, agent (27 migration cases), i18n (15 cases), Admin
production/PWA build and unchanged bundle/precache budgets passed. Build reports
44 Admin static entries and 2,741,927 bytes audited by the budget gate.

Actual built-in browser fixture interactions used only synthetic data on localhost
18349: 390px keyboard preview/apply, lost-response/manual retry, immutable outcome
metadata, 320px signed proposal preview and self-apply absence, stale-conflict
recovery and stable focus return. Measured document width stayed within 320/390px;
final browser logs showed no warnings/errors. Fixture dependency resolution and
stale synthetic terminal metadata were corrected only in the temporary harness.
A test matcher initially selected the Applied filter option, then raced detail
loading; corrected semantic/async assertions passed. Testing Library's unsupported
exact option was removed after its type error; production build/types then passed.
The temporary browser tabs/server are closed. This is not live authenticated
browser-to-database, physical-device, full-wave release or production acceptance.
T021 is complete locally; continue T022 in the supplied order.

T022 local count persistence milestone (2026-10-30):

- workflow_models.py adds InventoryCount and InventoryCountLine; model_registry.py
  discovers both explicitly. Additive, undeployed 064 now includes one physical bin
  per header, open/submitted/applied/cancelled states, version, creator/counter/
  approver, unique creation UUID/hash, reason, final command and UTC timestamps.
  Its storage-preserving downgrade/re-upgrade and 063's high-risk writer barrier
  are unchanged. No legacy rows or counters are recomputed.
- An explicit 1–500-product set has unique count/product rows. Baseline on-hand,
  reserved, non-sellable, picked, balance version and full unit basis are immutable.
  An absent balance is captured as zero/version zero. Unknown observations are
  nullable pairs, distinct from an explicit counted zero. Counted sellable includes
  physically present reserved/picked units. Observations cannot change stock.
- SQL guards seal scope after the creating transaction, prevent baseline/header
  intent deletion/rewrites, and require open-state creator recording with the new
  header version in the same transaction. A recording with no observation cannot
  commit. Submitted lines are frozen; incomplete submitted sets cannot commit;
  final approval constraints retain independent creator/counter checks. Internal
  native transaction markers/recorded-version fields are not public wire fields.
- count_schemas.py defines strict bounded create, observation, version-only record
  and submit plus nullable read facts. As C02 requires, record/submit do not invent
  UUID replay; a future ambiguous version-only response requires a fresh read.
  Count services, HTTP policies, variance posting and UI remain T023–T025.

Executed verification: 464 selected migrated PostgreSQL cases passed in 71.99s
(/tmp/atc-t022-pg-complete.log), including 21 count cases. Required baseline,
unknown-versus-zero, unique/nonnegative and no-stock-effect cases passed. Added
checks cover separate 12-piece/single-unit bases, 500/501 scope bounds, late scope
insertion, baseline/unit immutability, versioned observation recording, sealed
submitted/terminal facts, unique creation UUID and checkout continuing while the
original count snapshot remains unchanged. Pre-063/pre-064 savepoint rehearsals
explicitly remove the known new count dependencies and restore full schema on
rollback; populated count downgrade/re-upgrade preserves evidence.

All 1,841 backend unit cases passed (849 integration cases deselected,
/tmp/atc-t022-backend.log). Pinned Pyright has zero diagnostics; Ruff/format,
64-revision migration safety, agent (27 migration cases), backend runtime smoke,
unchanged API contract and docs gates passed. The first 500-product fixture run
failed because raw SQL omitted existing required product fields; the corrected
fixture supplies the same fields as the repository's existing product fixture.
No production, browser count interface, count service/API, whole-wave release,
Recovery Point or activation is claimed. T022 is complete locally; continue T023.

T023 local count command milestone (2026-10-30):

- count_router.py owns collection GET/POST, detail GET, lines PUT and submit POST
  under /api/v1/admin/inventory/counts. Reads require inventory.read; writes require
  inventory.count and fresh active identity/session/OTP/elevation, with support
  writes forbidden. route_inventory.json classifies each method exactly; no
  grants/default permissions change. Mutations commit before successful bytes.
- count_service.py creates a selected active initialized product set at one locked
  physical bin, capturing exact current balances or absent zero/version zero and
  immutable unit metadata. Authority precedes creation UUID/hash replay. An
  identical actor/semantic request returns its original open/version-1 receipt
  even after observations change; GET returns current facts. Shared UUID fencing
  prevents reinterpreting count creation as an adjustment/decision/receipt or vice
  versa. Duplicate/unknown scope is rejected, never silently broadened.
- Record is creator-only/open, with expected header version and a single winning
  writer. It accepts only selected distinct products, bounded nonnegative counted
  values and reserved coverage; header plus observations plus audit are atomic.
  There is no record UUID. A repeated old-version request conflicts; after an
  ambiguous response the caller must read current state, not assume replay.
- Submit requires every selected observation, fresh unchanged location/product/
  unit/balance baselines and counted sellable covering existing reserved units.
  counted_on_hand is sellable + non-sellable, without adding reserved/picked stock
  again. Derived deltas are read facts and immutable submitted observation/audit
  evidence. Submission posts no command, movement or legacy adjustment and does
  not release reservations. Apply/cancel remain T024.
- Detail uses a single joined snapshot; lists use bounded stable newest-first
  headers and a batched line count. All responses are private/no-store. The deferred
  T007 guard now refuses archiving bins with open/submitted counts; terminal count
  history remains retained. Root-to-bin locking serializes count creation/archive.
  Unfinished-return archive protection remains pending with the return schema.

Executed verification: 486 selected migrated PostgreSQL cases passed in 76.92s
(/tmp/atc-t023-pg-complete-r2.log), including 43 count cases; 1,841 backend units
passed (871 integration cases deselected, /tmp/atc-t023-backend.log). Named
incomplete-submit, competing record, transfer invalidation and below-reserved
cases passed. Additional cases cover original-versus-current creation receipts,
no reservation double counting, capability loss, ended sessions, other actors,
support writes, concurrent creation, duplicate/nonselected/invalid scope, cross-
workflow UUIDs, audit/commit rollback and count-create/archive serialization.

Pinned Pyright has zero diagnostics; Ruff/format, agent (27 migration-safety
cases), backend build/runtime smoke, shared/Admin typechecks, API-contract and
required docs checks passed. API export added four paths/five methods (166 paths
now); existing paths and schemas were semantically unchanged. Logs are under
/tmp/atc-t023-*. This is a local API/database slice, not a count UI/browser or
production acceptance claim. No count application, Recovery Point, production
write/activation, push, release or full-wave verification is claimed. T023 is
complete locally; continue T024 in numbered order.

T024 local independent reconciliation milestone (2026-10-30):

- count_service.py apply_count and count_router.py decision/cancel routes complete
  the backend workflow. Decisions require current inventory.approve and a person
  different from both creator and counter, including elevated Super Admin, for
  apply and reject. Own cancellation uses inventory.count and an expected version.
  Cancellation is version-only; read/review is required after ambiguity. No default
  grant or authorization registry change occurs.
- Apply accepts no deltas. It requires submitted/current header version and every
  still-matching active location/product/unit/balance snapshot, recomputes original
  observation variances and delegates nonzero effects to the one posting writer.
  One transaction contains the command, movements, legacy StockAdjustment rows,
  applied header/independent decider/time/reason and audit. Customer reservations,
  picks, order state and intervening movements are never released or overwritten.
- Zero variance still requires independent review and fresh unit/balance baselines.
  It records a completed count_reconcile command and count audit, with no movement,
  legacy zero-adjustment row or fabricated balance update. Rejection cancels a
  submitted count with its reviewer/reason and a retained, no-stock count_decision
  command; command_id on the count remains reserved for applied stock provenance.
  Creator cancellation retains history with no posting command. It can retire an
  existing count when tracking is disabled; new posting commands still respect C07.
- Decision UUID replay rechecks current authority and actor/resource/action/version/
  reason, then rebuilds only frozen count intent. The posting owner verifies the
  original canonical hash and returns its original receipt before current-stock
  validation. Later receipts do not reinterpret the prior result. New UUID terminal
  requests, changed intent/actor and reused workflow keys refuse without effects.
- D04 requires the creator to record observations, so a distinct counter is not a
  supported workflow. API denial plus the database creator-recording guard prove
  that boundary without disabling constraints. Independent decisions check both
  creator and counted_by defensively. Self-denial tests explicitly compare business
  audit rows as well as stock/header/line facts.

Executed verification: 504 selected migrated PostgreSQL cases passed in 86.88s
(/tmp/atc-t024-pg-complete-r2.log), including 60 count and 74 adjustment cases; all
1,841 backend units passed (889 integration cases deselected,
/tmp/atc-t024-backend.log). The five named T024 transaction/race/independence/zero/
audit tests pass. Expanded cases cover multi-product later-line invalidation,
concurrent sale ordering, self apply/reject for Admin/Super Admin, terminal refusal,
actor/body/hash replay after later receipt, reserved preservation, zero-variance
unit changes, rejection-command retention, creator cancellation and audit/commit
rollback. The expanded run initially stopped at a catalog fixture that omitted
required price/stock review for changing selling units; supplying those reviewed
fields preserved the existing guard and allowed the intended stale-unit assertion.

The C05 UI correction passed all eleven adjustment cases; actual built-in browser
synthetic proposal creation confirmed zero Apply/Reject controls and one own Cancel,
then exercised successful own cancellation with stable result focus and no final
warnings/errors. It was a temporary localhost fixture, not live auth/persistence.
Pyright (zero diagnostics), Ruff/format, shared/Admin types, agent (27 migration
cases), API-contract, Admin production/PWA build and existing bundle budgets passed.
API export adds only the two decision/cancel paths (168 total); existing paths and
schemas are unchanged. Required docs checks passed. No count UI, physical-device,
whole-wave release, production, Recovery Point, activation, push or deployment is
claimed. T024 is complete locally; continue T025 in numbered order.

T025 local count-entry/reconciliation milestone (2026-10-30):

- CountsPanel/CountScope/CountDialog/CountReview and the owning inventory API client
  provide explicit one-bin/product selection, bounded status/page/detail URL state,
  separate sellable/non-sellable cells, completeness, captured balance/unit versions,
  protected reservations/picks and computed variance. Blank stays unknown and only
  explicit zero becomes zero. Keyboard Enter/Up/Down moves cells without a save.
- Only the creator records/submits/cancels; submitted intent locks. Both apply and
  reject require another authorized reviewer. Current elevated Super Admin UI
  capability keys align with existing backend policy, while ordinary/default grants,
  OTP/elevation and support denial remain unchanged. Access/identity changes clear
  private query/pending state; mutation requests have no automatic retries.
- UUID-backed creation/decision ambiguity preserves exact volatile body/UUID across
  close/tab navigation for manual retry. Version-only observation/submit/cancel
  ambiguity offers read/review, with no replay button or invented UUID. Dirty inputs
  keep their captured version during background reads. Stale stock/unit baselines
  require an explicit new count; there is no force overwrite. Applied attribution,
  UTC times, exact command-filter links and zero-variance wording are explicit.
- Existing count GET joins current product labels, and the bounded balance reader
  projects current product activity for the picker. Frozen quantity/unit facts and
  original creation/replay receipts remain unchanged. No new routes or migrations,
  financial read scope, persisted cache, scanner or spreadsheet workflow is added.

Executed local checks: 506 selected migrated PostgreSQL cases passed (61 count,
10 read, 74 adjustment) in /tmp/atc-t025-pg-r2.log. This includes current-label
rename/original-receipt preservation and current activity projection. All 1,841
backend units passed (891 integration cases excluded) in /tmp/atc-t025-backend.log.
100 focused Admin cases passed, including all 20 count cases, all existing inventory
UI/correction/location cases and App integration, in /tmp/atc-t025-ui-expanded.log.
Six shared access-hook cases and 15 locale-contract cases passed. The five named
T025 risks are exercised; component keyboard tests do not independently prove
browser geometry.

Built-in-browser synthetic acceptance separately exercised one-bin hierarchy/product
selection and creation, partial/zero-safe entry, reserved-quantity refusal, keyboard
cell movement, successful recording/submission and creator self-review absence.
An uncertain version-only recording required a fresh read; independent UUID-backed
application used exact manual retry and showed a zero-variance receipt/command link.
A stale-baseline refusal retained the count and offered a new one, with no Apply
control. Focus returned to stable result/panel headings. At 360px the document had
no horizontal overflow and the dialog measured 330px; a separate clean desktop run
had no console warnings/errors. One earlier temporary-fixture hot-reload produced a
provider-context error; a fresh fixture page reproduced the relevant workflows
without it. Temporary UI fixtures use mocked APIs/identity, so this is not real
authentication-to-database browser acceptance. No production operation occurred.

Pyright, Ruff/lint/format, shared/Admin TypeScript, API-contract, i18n/navigation,
Admin production/PWA build and unchanged bundle/precache budgets passed. The first
PG run exposed a missing eager projection for the new activity flag; it was corrected
in the existing joined query and the full 506-case cohort passed. Initial component
failures were unsupported test matchers/selectors and a reused identical React tree;
corrected observable tests passed. Documentation/agent gate evidence is recorded
with this local milestone. Whole-wave release/device/production activation remains
unverified and held; continue T026 in order.

T025 supplemental boundary evidence: /tmp/atc-t025-support-pg.log passes the
expanded real signed-support regression (1 case) after the 506-case cohort. It
checks the central support-denial code for count create/record/submit/apply/reject/
cancel and adjustment apply/reject/cancel, comparing unchanged stock, count facts,
business audit and full correction-header state after every refusal. Adjustment
proposal support denial also retains its separate existing service case. Final
Admin typecheck and production/PWA build were rerun after removing unsupported
Testing Library query options; /tmp/atc-t025-types-complete.log,
/tmp/atc-t025-build-complete.log and /tmp/atc-t025-budgets-complete.log all pass.

T026 local physical-return persistence milestone (2026-10-30):

- orders/return_models.py defines PhysicalReturn/Line, ReturnReceipt/Line,
  ReturnDisposition and ReturnOperation; model_registry.py registers them.
  return_schemas.py owns strict bounded IDs/quantities/reasons, explicit receipt
  lines, positive inspection totals, default-false strict waiver and read DTOs.
  Shared operation/quantity/version primitives are exposed through inventory's
  public facade, with architecture-contract coverage. No return route is mounted.
- Additive migration 065 creates empty storage and indexes. Guards prove claim
  approval/delivered same-order binding and matching claim-item/order-item/product,
  known shipped/composition limits, immutable snapshot identity, one claim/return,
  positive bounded quantities, exact cumulative receipt/disposition projections,
  independent receipt inspector, append-only evidence and terminal immutability.
  Native transaction markers forbid late authorization/receipt-line insertion.
  Same-order root locking/cumulative bounds protect storage authorization totals;
  simultaneous two-claim application/API race evidence remains T027.
- Receipt/disposition records require unique operation/hash/actor-matched completed
  inventory-command links. T026 tests use synthetic completed command fixtures to
  verify persistence only; they do not exercise actual stock deltas or canonical
  return posting. T028/T029 must supply and verify those effects. No refund,
  payment/invoice/total change, report-only adjustment or historical receipt
  backfill is introduced by this migration.
- The initial generic DDL executor was rejected by the existing safety gate as
  opaque SQL. Migration 065 now contains individually inspectable frozen additive
  statements, with no runtime model import or policy relaxation. Downgrade executes
  SELECT 1 and retains schema/facts. Re-upgrade restores the same definitions
  idempotently. The rolled-back pre-063 rehearsal removes only known empty later
  064/065 tables inside its isolated transaction and restores the full schema.

Executed: /tmp/atc-t026-focused-pg.log passed the original 25 return cases;
/tmp/atc-t026-full-pg.log passed 531 broader inventory/order/PostgreSQL cases at
head 065. After adding strict-schema/unknown-fulfillment/unit/cumulative-claim/late-
line cases, /tmp/atc-t026-focused-pg-r2.log passed all 32 focused return cases.
These are separate overlapping cohorts, not one claimed 538-case execution.
All 1,841 backend units passed (916 integration cases excluded) in
/tmp/atc-t026-units.log; Pyright reported zero diagnostics. The four named T026
risks are exercised against real isolated migrated PostgreSQL. Upgrade rehearsals
seed prior claims, report adjustments, invoice/payment/order snapshots and products,
prove no rewrites/backfill, and preserve authorized facts across no-op application
rollback/idempotent re-upgrade. This is not a true schema downgrade, an older
application binary test, Recovery Point or production acceptance.

Historical T026 checkpoint (before T027): Ruff/format, migration safety,
API-contract/export and agent/docs gates passed. OpenAPI was then 168 paths with
no return route; T027 below adds authorization/read.
Current schema references move to 065 without changing the high-risk 063/wave
activation barrier. No UI/browser proof is required for this storage-only task;
T027–T030 business/API/operator acceptance remains outstanding. No commit, push,
production operation or l4l change occurred. Continue T027 in numbered order.

T027 local delivered-goods authorization milestone (2026-10-30):

- return_service.py owns delivered-order authorization and bounded list/detail
  reads; return_router.py mounts GET/POST order returns and GET exact return.
  route_inventory.json requires orders.read for reads and orders.manage plus
  inventory.adjust for creation. Existing permission prerequisites, active policy,
  live session/OTP/elevation and support prohibition are preserved before replay.
- The canonical policy/operation-UUID/order-root/claim/item/sorted-product order
  binds explicit approved same-order claim lines and quantities to known shipped
  goods. Full historical price_unit/pieces_per_unit/custom_unit_label must match
  the current product before current inventory-unit version is captured. Unknown
  legacy fulfillment/composition is rejected. Cumulative received goods and open
  authorization are bounded across claims; closed received goods remain consumed.
- Successful creation returns an original authorized/version-1/zero-observation
  receipt with immutable unit/quantity scope. Actor/body/resource/hash UUID replay
  preserves it after later receipt facts; GET returns current state. Physical
  operation keys cannot be reinterpreted across stock/count/correction/return
  workflows. The existing fence is exposed through inventory's public facade;
  fixed relational return ownership reads add no order-model dependency, new grant
  or second stock writer. Routes flush and commit before success bytes, retaining
  audit and business rows atomically. Authorization posts no stock/command, alters
  no commercial/invoice/report facts and introduces no receipt/refund inference.
- List/detail projections are private/no-store. Lists have stable newest-first
  paging (default 25/max 100) and two batched return-projection queries plus fixed
  authority/order checks; detail uses a joined snapshot. Canonical bigint and
  maximum-page boundaries, duplicate/invalid scope and private input errors are
  tested. Current route export adds only two paths/three methods (170 total).

Executed: /tmp/atc-t027-focused-pg-r2.log passed the first 42 return/storage cases;
then r3 passed 52 and r4 passed 58. /tmp/atc-t027-full-pg.log passed all 564 broader
PostgreSQL inventory/order cases with 58 return cases. After extending the existing
cross-workflow reuse assertions, /tmp/atc-t027-focused-pg-final.log again passed
58/58; these overlapping runs are not added together. The four named T027 cases
pass. Both simultaneous authorization requests demonstrably wait on a held order
root, then exactly one succeeds and the other gets RETURN_QUANTITY_EXCEEDED.
Additional cases prove complete historical tuple matching, current-version capture,
closed-receipt capacity, original replay after later facts, actor/body/resource
binding, current policy/session refusal, actual signed-support denial and audit/
commit failure with unchanged authorization/stock/audit facts. Existing policy
prerequisites initially made a test fixture invalid; its missing inventory.read
prerequisite was added without relaxing production policy.

All 1,841 backend units passed (949 integrations excluded) in
/tmp/atc-t027-backend.log. Pyright has zero diagnostics; Ruff/format, shared/Admin
types, API-contract and export checks passed. The diagnostic projection comparison
uses the actual FastAPI included-router wrapper and confirms existing paths/schemas
remain unchanged when only the three new methods are excluded; the initial naive
router-filter attempts did not remove lazy included routes and were corrected.
/tmp/atc-t027-projection-check.log records the final result. Authoritative generated
OpenAPI/client files remain synchronized. Documentation and agent gates cover the
current local slice; no UI/browser, device, production, return receipt posting or
full-wave release acceptance is claimed. Continue T028 in numbered order.

T027 C03 final-review correction: explicit claim/order item locks initially preceded
product locks. authorize_return now locks the order/claim, then sorted products,
then item rows. /tmp/atc-t027-full-pg-lock-order.log reran the wider cohort at 564
passing cases on that source. A subsequently added real lock probe holds the
product, observes authorization waiting, and successfully locks the order item
NOWAIT before releasing the product; it proves the item was not acquired early.
/tmp/atc-t027-focused-pg-c03.log passes all 59 focused return cases, including that
new probe and the actual two-claim race. The earlier 564-case collection predates
the added probe; these separate cohorts are not conflated. Pyright remains zero-
diagnostic and Ruff/format passes in the c03 logs. T028's local phrase “lines before
products” conflicts with the shared C03 order: its implementation must preserve
C03, using order/return header serialization and nonlocking scope reads before
physical product/balance locks, then final line revalidation/projection updates.
No early return-line lock or second posting writer is required for that intent.

T028 local actual quarantine-receipt milestone (2026-10-30):

- receive_return and its classified commit-before-response POST require
  orders.manage + inventory.adjust, fresh active session/OTP/elevation and support
  prohibition before original replay. Explicit quantities/reference/reason,
  current return version, remaining authorization, selected same-return lines and
  cumulative actual shipped capacity are validated under the delivered-order root
  and return header. State is receiving until fully received, then received.
- Inventory's ReturnReceiptStockLine/post_return_receipt facade validates active
  physical destination paths (including ancestors), excludes virtual UNALLOCATED,
  requires initialized products and matches full captured unit tuple/version.
  It calls the existing post_inventory_command with +q on-hand/+q non-sellable,
  zero reserved/picked and no allocation changes. New work needs tracking enabled;
  exact historical retry remains readable after disable following fresh authority.
- C03 takes precedence over the local “line locks before products” wording: order/
  return header serialization protects sealed scope read without early line locks;
  location/product/balance locks precede projection line updates. The real held-
  product/NOWAIT-return-line probe passes. Receipt/operator/reference/command/unit
  evidence is append-only. Immutable response reconstruction is separate from
  current return GET, preserves original replay after later receipts, and never
  promises a second success effect. Command/movements/receipt/lines/state/audits
  commit together; final audit or commit failure rolls everything back.
- Partial/complete receipt does not make goods sellable, alter delivery/claim state,
  release another order's reservations or picks, reprice/refund, or write a Group 2
  report adjustment. Independent inspection/restock/write-off/closure remain T029
  and operator UI remains T030. No new schema migration is added by T028.

Executed: /tmp/atc-t028-focused-pg.log passed the first 71 return/storage cases;
r2 passed 84; /tmp/atc-t028-full-pg.log passed 590 broader PostgreSQL cases on the
receipt implementation. After adding the remaining scope tests, the first final
focused attempt found an unavailable imported approvers fixture. It was corrected
to use the existing distinct Admin and elevated Super Admin live test sessions,
without weakening any race assertion. /tmp/atc-t028-focused-pg-final-r2.log passes
89/89, including all four named T028 risks, the actual two-identity order-lock race,
exact/concurrent replay, session/permission/support denials, full rollback, split-
bin receipt and C03 lock probe. Tests also preserve a separate processing order's
four reserved/two picked units while quarantining three returned units, prove
inventory-history order-field redaction, recheck changed shipped capacity and
sanitize invalid private input. These overlapping runs are not summed.

All 1,841 backend units passed (975 integrations excluded) in
/tmp/atc-t028-units.log. Pyright is zero-diagnostic; shared/Admin types, Ruff/format,
API export/contract and migration/agent/docs gates cover this local slice. OpenAPI
now has 171 paths, adding only the receipt route to the T027 contract. The transient
public-export import/lint and test-fixture issues were corrected before acceptance.
The final /tmp/atc-t028-full-pg-final.log passed 595/595 in 98.65 seconds
after the corrected fixture and all 89 return cases were present. This supersedes
the earlier 590-case run for current wider evidence; overlapping runs are not summed. No UI/device/full-wave release or production
activation is claimed. No commit, push, production or l4l operation occurred;
continue T029 in numbered order.

T029 local independent disposition/terminal milestone (2026-10-30):

- Added private inspections/close/cancel methods, strict intent/action-receipt
  contracts and finite route classifications. Inspections need orders.manage plus
  inventory.approve; close/cancel need only orders.manage. No default grant changes.
  Current live identity/session/OTP/elevation and support denial precede replay.
- Receiver and inspector must differ even for Super Admin. Under the shared order/
  return header lock, inspect only this receipt's uninspected quantity in its
  recorded bin. Inventory owns location/product/balance locking and the sole stock
  writer; line updates occur later under C03. One mixed return_write_off command
  represents hand minus damaged units and quarantine minus all inspected units.
  Pure return_restock releases quarantine only; pure write-off removes both.
- Close requires complete disposition; a positive unreceived remainder requires
  explicit waiver/reason. Cancel requires zero receipts. Append-only terminal
  results retain exact actor/body/action/UUID receipts, separate from current GET.
  New terminal work is refused. Original receipts/inspection/terminal results remain
  readable by exact fresh-authority replay even when tracking later turns off.
- The T007 empty-bin unfinished-return archive guard now uses the fixed relational
  read plus a location/receipt index in the still-undeployed 065 revision. Existing
  descendant/nonzero/allocation/count guards remain, with no reverse header lock.
  Tests write off all local quarantine, refuse archive, explicitly close and then
  successfully archive. No production migration/activation occurred.
- No order, claim, invoice, refund, payment or Group 2 sales-adjustment changes.
  Stock, return state, disposition/terminal receipts and audits commit together;
  injected final-audit and commit failures leave every observed fact unchanged.

Executed evidence: /tmp/atc-t029-focused-pg-r4.log passed 140/140 in 24.08 seconds;
/tmp/atc-t029-full-pg.log passed the overlapping wider 646/646 in 111.28 seconds.
The first helper run failed on duplicate dict keyword construction; a later added
quarantine-transfer case used old helper argument names. Both test setup mistakes
were corrected without weakening assertions; the final focused and wider runs pass.
The focused cohort covers all four named T029 risks, actual competing root-lock
waits, same-UUID concurrent replay, independent approval/current revocation/support,
receipt quota vs live quarantine, stale version/balance/unit/disabled denials, strict
terminal replay boundaries, financial preservation, full rollback and C03 lock probe.
/tmp/atc-t029-units.log passed 1,841 units, with 1,031 integration cases excluded.
Pyright is zero-diagnostic; shared/Admin types and generated API contracts pass.
Current OpenAPI is 174 paths; three T029 paths are additive. No browser/operator UI,
device, full-wave release or production acceptance is claimed. T030 is next.

T030 local order-owned physical-return interface milestone (2026-10-30):

- AdminOrderDetailModal mounts PhysicalReturnsPanel separately from unchanged
  SalesAdjustmentsPanel and combines its dirty part with attribution, adjustment
  and activity guards. PhysicalReturnForm shows approved claim IDs/known maxima,
  original selling units, explicit quantities/reason/reference and frozen versions.
  Unknown fulfillment and incompatible units block authorization; receipt previews
  use existing active-bin/product/current balance reads. Native paged selection
  supports multiple intended lines of one claim and warns authorization is once.
- Receive/inspect need their separate stock capabilities; close/cancel need only
  orders.manage. Self inspection is unavailable even for Super Admin; incomplete
  inspection blocks close; unreceived quantity requires an explicit waiver.
  No refund/invoice/order/report adjustment is implied by the visible notice.
- Every command uses a reviewed generated body/new UUID and explicit confirmation.
  Uncertain requests retain the exact UUID/body in the identity-owned memory cache
  across ordinary close/reopen; no automatic retry or replacement stock write.
  Definitive denial requires explicit current-evidence preview before new intent.
  Identity/access/support changes purge or hide private data. Parent/unload guards,
  shared discard Dialog and stable return/result focus protect pending work.
- New private flat options and current receipt-line GETs provide IDs omitted by the
  existing claim DTO and current disposed totals after reopen, with bounded paging,
  joined/indexed projections and current orders.read authority. Buyer claim shape
  remains unchanged; OpenAPI is 175 paths. No migration/default grant was added.
- English/Tamil/Sinhala strings follow existing technical-token policy; Super Admin
  stays fixed English. Scope is local staged code, not production activation.

Executed: /tmp/atc-t030-read-pg.log passed 145 focused PostgreSQL cases, including
unknown vs explicit-zero fulfillment, authorization capacity and current receipt
read scope/permissions/bounds. /tmp/atc-t030-full-pg.log passed 651 wider cases.
The final /tmp/atc-t030-full-pg-final.log passes 652/652 in 113.48 seconds after adding
the additional same-order claim-capacity/cancel case; overlapping runs are not summed.
/tmp/atc-t030-ui-final.log passes 103/103 across return UI (16), actual order dialog,
activity/dirty integration, counts and App regressions. Earlier expanded failure was
an old sibling-domain mock missing useAuth; the activity test now isolates that
sibling and the new return cohort tests its own actual-parent dirty propagation.
Initial component setup also used the wrong shared Dialog props/exact text matcher;
corrected types and final tests pass. No assertion or policy was weakened.
/tmp/atc-t030-unit-contracts.log passes 33 architecture/export/capability units.
Shared/Admin types, zero Pyright/Ruff/ESLint, API contract, localization (15), Admin
production build and existing bundle/PWA budgets pass. Exact command logs are the
/tmp/atc-t030-* final/complete files. Documentation checks pass all 59 indexed
Markdown files at head 065, and agent fast checks pass, including 27 migration-safety
contracts. T030 is locally closed within the evidence limits below.

Actual built-in browser evidence (synthetic fixture, real production components):
360x800 authorization via keyboard, physical receipt with deliberately lost response,
original UUID retry without another post, receiver self-inspection restriction,
different operator mixed restock2/writeoff1, full close, EN/TA/SI rendering, dirty
confirmation and stable focus return/result all exercised. Mobile scroll width stayed
within 360; desktop within 1280. Late development HMR re-executed the temporary fixture
root and produced duplicate-root warnings; a fresh document reran authorization/lost-
response/retry with the corrected single exact-retry alert and no console warnings.
The fixture initially needed its workspace dependency path and /api proxy-colliding
filename corrected. These are fixture setup issues, not evidence of production auth.
Temporary tabs closed, viewport reset and the exact fixture server stopped. The
browser mocked API data; real signed API/PostgreSQL evidence is separate. No real
authenticated browser-to-DB/device/full-wave/release/production acceptance is claimed.
No commit, push, production or l4l operation occurred. Continue T031 in numbered order.

T031 local commercial-category storage milestone (2026-10-30):

- Added catalog/customer_pricing_models.py: CustomerCategory, BuyerPriceCategory,
  PricingRevision and PricingOperation. The composition root registers them and the
  catalog public facade deliberately exports them. Existing architecture tests
  enforce no catalog import of buyers; FKs reference portal_users by table identity.
- Frozen literal 066_customer_pricing creates only category/assignment/revision/
  operation storage. Only revision (id=1/version=1) is seeded. Existing buyers have
  no category mapping; clearing retains a nullable versioned row. No category,
  price tier, role, price rule or order provenance is invented or backfilled.
- Native code/name/locale/hash/FK/positive-version constraints, immutable category
  code/creation identity, retained inactive rows, monotone single revision and
  append-only operation results protect stored facts. Manager authorization,
  active-buyer/category eligibility, pricing-fence/revision no-ops and assignment
  commands remain T032/T033, not a claimed API from these persistence guards.
- Existing base/scheduled-offer resolver, profile business_type and historical
  order reporting/financial snapshots remain unchanged. The additive migration's
  storage-preserving no-op downgrade and repeated upgrade retain populated facts
  and revision state. No true schema removal/older binary/production restore is
  claimed; earlier 063 controlled activation and compatible recovery remain held.

Executed: /tmp/atc-t031-focused-pg-r3.log passed 14/14. The final schema (including
explicit non-autoincrement singleton ID) then passed all overlapping 666 cases in
/tmp/atc-t031-full-pg.log in 114.39 seconds. This includes an actual pre-066 upgrade
rehearsal with existing profile/order reporting snapshots and a populated downgrade/
re-upgrade cycle. The isolated test reset restores only the migrated singleton after
truncation, never business categories or assignments. Early test setup expected the
wrong SQLAlchemy class for PostgreSQL's native varchar length rejection, then used
an unbound JSON colon in a raw SQL test string. It now checks the exact native SQL
state and uses jsonb_build_object; final focused/wider assertions pass unchanged.
/tmp/atc-t031-unit-contracts.log passes 59 architecture, migration-safety and finite-
capability cases. Pyright is zero-diagnostic; Ruff/format, migration gate (head 066),
API contract (unchanged 175 paths) and documentation gate pass. No frontend/browser
scenario is required for this persistence-only task; prior T030 UI evidence remains
separate. No full release, production activation, commit, push or l4l operation was
performed. T032 is next in the supplied order.

T032 local commercial-category definition milestone (2026-10-30):

- Added administration's strict schemas/service/private router for bounded GET,
  canonical UUID POST and version-only PATCH. Exact finite route classifications
  enforce buyers.read/customer.categories.manage and current session/OTP/elevation;
  Catalog Staff/support management stays denied. No default grants or enrollment.
- Catalog owns lock_pricing_operation/assert_pricing_operation_unused and pricing
  fence/revision helpers through its public facade. Key 6401042902 was unused in
  executable source before this change. Actual held-fence/NOWAIT-row tests prove
  the pricing-before-category order; same-code concurrent creators yield one row/
  audit/revision bump, and same-UUID retries yield one immutable creation receipt.
- Trimmed uppercase codes and bounded name/ta/si labels are strict/sanitized.
  Matching-version same-value patch is noop with identical time/version/revision/
  audit; stale edits refuse even when another command already changed the value.
  Effective create/edit (including label changes) bumps revision once, with no
  numeric product price effect. Mutable current GET is distinct from original
  creation replay; ambiguous version-only patch requires fresh read.
- Assignment references block archive until explicitly cleared. The later price
  rule schema is not implemented yet: a disposable minimal fixed-reference table
  tests only the documented active-rule guard predicate, then is dropped. T035
  must replace this contract fixture with the real schema/management cases. It is
  not evidence that pricing rules exist. No physical stock, profile/business_type,
  salesperson, order/invoice/report snapshot or existing price resolver changes.
- Final audit and commit failures roll back category/revision/success audit. Replay
  rechecks current permissions/session, actor and semantic body, and cannot reuse
  an assignment operation's UUID. Literal bounded search/paging, private failures,
  Catalog Staff and actual signed support-grant denials have no business effect.

Executed: /tmp/atc-t032-focused-pg-r2.log passed 37 cases; the final focused log
passes 41/41 in 4.30 seconds. /tmp/atc-t032-full-pg.log passes the overlapping wider
693/693 in 118.29 seconds. The first HTTP business-snapshot assertion observed the
existing auth heartbeat's last_active_at change; the final HTTP assertion excludes
only that operational timestamp and still compares every other profile field plus
all product/order/report facts. Pure T031 upgrade snapshots still compare all fields.
/tmp/atc-t032-units.log passes all 1,841 backend units (1,078 integrations excluded).
Pyright is zero-diagnostic, Ruff/format and shared/Admin types pass, and generated
contracts match the 177-path OpenAPI. No browser is required for this backend-only
slice; no category UI, active-buyer assignment, actual rule CRUD, whole-wave release,
production, commit, push or l4l operation is claimed. T033 is next in numbered order.

T033 local explicit assignment milestone (2026-10-30):

- GET/PUT /api/v1/admin/buyers/{buyer_id}/price-category uses buyers.read and
  customer.categories.manage respectively, with current normal staff/super session/
  OTP/elevation/password gates, prerequisites and support denial. Catalog-only staff
  cannot read buyer assignment data. Non-buyer GET is 404, not an auth directory.
- Shared D06's explicit C08 amendment resolves older T033 local version-one wording:
  absent GET is null/version0 and writes no default row; first changed write uses
  expected0 and stores1. Explicit clear retains/increments the mapping. Strict
  canonical IDs/UUID/nullable-but-required category/expected-version/reason reject
  omission, booleans/numbers/unknown profile fields and private input without echo.
- New writes require an active buyer and active non-null category. Disabled history
  stays readable as ineligible; even clear requires active buyer. Existing profile/
  business_type/salesperson/role, numeric product price and populated historic
  order/item/report facts are compared unchanged (excluding only actor auth heartbeat).
- Policy/UUID/exclusive-pricing/buyer/category/late mapping order is preserved.
  Fresh actor/session/elevation/capability/password checks follow waits without an
  earlier lock reacquisition. Canonical exclusive-policy revocation serializes
  behind the held shared policy lock; the wait test also commits external permission/
  session/password state directly in the isolated DB, proving fresh post-wait denial.
  It does not claim a canonical revoker bypasses its own fence.
- GET holds shared pricing scope across joined current mapping/category and global
  revision. A paused-read/real competing-writer test proves no mixed snapshot.
  Actual assignment/archive and first-version races are forced behind held fences;
  one valid outcome commits, never a current mapping to an inactive category.
- Exact actor/body/buyer-bound operation receipts survive later clear/disable but
  always recheck current authority. Another actor/buyer/body or category-creation
  UUID conflicts without disclosure. Same-UUID concurrent retries post once. A
  same-value current-version command is a business no-op with one idempotency
  receipt; absent null stays absent. Stale versions refuse before no-op comparison.
  Changed mapping/revision/old-new reason audit/receipt commit together or all roll
  back; no automatic pricing/reservation/refund/profile or provider effect is added.

Executed: /tmp/atc-t033-focused-pg-r3.log passed 75 cases; the final focused log
passes 81/81 in 8.84 seconds. /tmp/atc-t033-full-pg.log passes the overlapping wider
733/733 in 122.15 seconds. Early eligibility setup reused one SQL parameter as both
varchar and concatenated text; it now supplies the explicit template key separately.
An initial text-edit assertion did not apply that correction and was retried against
formatted source; final fixtures/assertions and all five named task risks pass.
/tmp/atc-t033-unit-contracts.log passes 59 architecture/migration/finite-capability
checks. Pyright is zero-diagnostic; Ruff/format, shared/Admin types and the generated
178-path API contract pass. No new migration or frontend behavior is introduced by
T033; no browser, full backend suite, device, whole-wave release or production claim
is made for this slice. Earlier 1,841 backend units are T032 evidence, not relabeled
as T033. No commit/push/production/l4l action occurred. Continue T034 in order.

T034 localized commercial controls milestone (2026-10-30):

Implemented Catalog → Pricing (`catalogView=commercialPricing`) and generated-type
customerPricing API wrappers. Minimal private buyer picker/exact-category readers
are bounded, literal-search, no-store and buyers.read guarded. UI differentiates
business type/salesperson, explicit unassigned base/offer pricing, category status
and version. Manager actions require the finite capability; support writes and
catalog-only buyer reads remain denied. No default grants or category seeds.

Create/assign UUIDs and drafts are retained only in identity/access-scoped memory;
manual uncertain retry preserves exact body. A version-only PATCH instead requires
fresh exact evidence; conflicts keep draft choice/reason. Every write has a review;
archive/discard use shared Dialog, dirty/unload guards persist, and an unresolved
review can close/resume without losing its operation. Category choices are bounded
to the current category page, with explicit browse-before-draft instructions.

Executed: /tmp/atc-t034-focused-pg-final.log 88/88 (9.96s), overlapping wider
/tmp/atc-t034-full-pg.log 740/740 (125.09s), 20 dedicated Admin cases, 33 backend
architecture/export/capability cases and 6 shared access cases. Initial UI assertions
used uninstalled matchers and asynchronous labels too early; they were corrected to
repository-native assertions. A form-name edit accidentally named an option and an
integration fixture omitted required stats; focused type checks caught both and
both were corrected. No policy/check bypass or dependency was added.

Actual built-in browser used real production components with synthetic API modules:
360px English/Tamil/Sinhala and1280px desktop, keyboard Enter/Space, archive warning,
stale choice/reason preservation, committed-but-lost create/assignment response,
exact retry once, close/resume and read-only authority. Fresh final-document console
warn/error log was empty. No real authenticated browser-to-DB, physical device,
whole-wave release or production verification is claimed. T035–T062 remain open in
numbered order. No commit/push/deployment/l4l operation was performed.

T035 local contextual price-band persistence (2026-10-30):

The still-new/undeployed 066 adds CustomerPriceRule with exactly one target,
NUMERIC(14,2) finite positive LKR, quantity bounds, coherent full selling-unit
snapshot, restrictive FKs and creation UUID/hash/actor. Unique band identity spans
inactive rows; native immutability allows only money/activity/version/update metadata,
with exact next-version enforcement. No hard delete or historical backfill. Schema
input is exact decimal-string money, canonical IDs/UUID and reason/extra-field bounds.
No HTTP rule route or contextual resolver is advertised by this storage milestone.

Category archive and product-unit blockers now query real migrated rules, replacing
older prospective-schema probe fixtures. Policy and pricing lock keys are distinct;
real shared readers block the exclusive writer. Rule UUIDs reserve the same pricing
namespace. No-op downgrade and populated repeated re-upgrade retain all facts.

Executed: /tmp/atc-t035-focused-pg-final.log passes210/210 in24.26s (overlapping 88
category,65 rule and57 catalog-boundary cases). Backend non-integration suite passes
1,841 with1,186 integrations deselected (52.77s). Contracts/architecture/migration
cohort passes60. Early fixture expectations used the driver int-range SQLSTATE
22003 rather than observed22000 and named an order-item snapshot column `name`
instead of `product_name`; these fixtures were corrected from actual source/error
evidence. An overbroad import edit temporarily inserted an extra SQL type argument;
it was corrected before migration execution. No policy/gate weakening.

No UI behavior changed in T035, so browser evidence remains T034's separately
scoped synthetic checks. No production, migration activation, commit/push or l4l
operation is claimed; T036–T062 remain open in supplied order.

T035 broader local candidate: /tmp/atc-t035-full-pg.log passes805/805 overlapping
PostgreSQL cases in131.59s, including the65 new rule cases and existing inventory,
returns, catalog, category/assignment and order transaction races. This does not
replace whole-wave release gates or production recovery/activation evidence.

T036 local pricing-rule management (2026-10-30):

Private GET/POST/PATCH181-path contract requires pricing.rules.manage with underlying
catalog/buyer and transitive inventory/catalog reads. Active targets/product and
captured units, complete monotonic active bands, immutable inactive identity, current
normal sessions/Super elevation and support prohibition are enforced. UUID creation
replay is original actor/body bound; PATCH remains fresh-version-only, no-op and
stale are distinct, and rule/revision/reasoned old-new audit commit atomically.

Concurrency inspection required existing catalog and checkout integration now:
policy→effect UUID→pricing→buyer/master/product ordering; new product openings reserve
UUIDs before pricing/locations. Commercial create/patch/replace/status and canonical/
compatibility bulk bump revision once per effective command, not once per row; same
values/metadata do not. Fresh post-wait authority catches direct auth-service logout
without retaking earlier policy locks. Actual signed checkout and rule/catalog requests
wait behind a held fence while NOWAIT probes confirm buyer/product rows are unheld.

Executed: /tmp/atc-t036-focused-pg-r7.log passes251 (28.68s), overlapping wider
/tmp/atc-t036-full-pg.log passes846 (136.78s), /tmp/atc-t036-backend-units-final.log
passes1,841 with1,231 integrations excluded (53.24s). Sixty architecture/export/
capability/migration checks and shared/Admin types, Pyright/Ruff/format/API pass.
Fixture corrections retained security: manager roles need the existing transitive
read prerequisites; authoritative bulk media changes need media authority; isolated
new-product tests need virtual location seeds. Pure route/SKU test doubles now
support the pricing revision/lock adapter and retain their scoped fake JWT boundary;
real signed HTTP tests independently verify post-wait sessions and persistence.

No contextual price is applied yet (T037), no UI/browser/device or whole-wave release
claim is made, and no production/commit/push/l4l action occurred. T037–T062 remain open.

T037 local deterministic resolver (2026-10-30):
Explicit immutable context supplies current principal/category/assignment/global
revision; the proposed pure signature was extended with this mandatory context
rather than inventing revision or accepting unbound candidate ownership. Greatest
eligible aggregate-quantity bands compete without stacking; exact Decimal minimum
and Buyer/category/offer/base equal-price precedence agree in SQL and Python.
Only winning rule/version and coherent unit/revision are returned. Staff remain
base/offer; category NULL is explicit and no public-offer flag is inferred from a
tier. Shared-fenced batch reads use at most two queries, not one per product.
No runtime catalog/order activation, new API, UI/browser, production, commit/push
or whole-wave acceptance is implied. T038–T062 remain sequentially outstanding.

T038 local catalog projection (2026-10-30):
Cursor and compatibility catalog, detail and compatibility bootstrap all use the
same authenticated minimum-selling-quantity price. Staff remain base/public-offer;
nullable Buyer category never implies enrollment. Typed additive pricedForQuantity
and quantityPricingAvailable fields preserve existing catalog, image, category and
hidden-stock fields. Price sorting/seeking/encoded values and price buckets agree;
stable ID ties prevent duplicates. Cursors bind principal/assignment/revision and
query context; changed context is409 CATALOG_PRICE_CONTEXT_CHANGED, while the shared
D06 contract preserves the original scheduled CATALOG_CURSOR_EXPIRED code. Malformed
cursor IDs/nonfinite prices return400. No personalized cache or new API route.
At the T038 checkpoint quote parity was deferred; T039 now tests HTTP minimum-card/
quote parity. Cart/source labels and explicit review remain T040. Backend API behavior is checked
through signed live-session PostgreSQL HTTP, not claimed as a new UI/browser journey.

Executed T038 evidence:36 signed real-PG catalog cases on final source; broader940
PG cases before the final preserved-offer-expiry amendment, rechecked by final
focused tests; all1,879 backend units,107 focused adapters and60 contracts. Counts
overlap. Pyright/Ruff, shared/Buyer types, root build/PWA/bundle budgets,181-path API,
docs59 and agent27 pass. No interactive UI/device or whole-wave release claim.

## Historical candidate and release evidence — 2026-11-01

The full local `pnpm run test:ci` completed on `main` at
`646d0b45c300f98605432d3caf4a5c9f9dc865d2` plus the current allowlisted working
tree: 2,093 backend unit tests, 1,499 PostgreSQL integration tests, 16 built-PWA
checks and 214 browser tests passed; one opt-in browser test was skipped.
Builds, bundle budgets and 82% changed-line coverage passed. `pnpm run check:phase`
also passed with the repository-pinned Node and backend environment.
The evidence-only additions in this section are covered by the follow-up docs
gate, not the earlier full `test:ci` run. The candidate is local and unpushed.

The local low-stock feature uses the dedicated `inventory.alerts.manage`
capability with no default grants. Explicit Admin-selected recipients are
revalidated for current `inventory.read`; crossing records and in-app delivery
are transactionally bounded. No Buyer opt-out or new email/SMS channel was
added, and existing order email/SMS behavior is unchanged. The low-stock panel
has component/API regression tests but no dedicated authenticated browser
journey. Migration 069 remains unactivated.

**Read-only production snapshot — 2026-11-01 00:17 UTC (03:17 Qatar):** the
deployed app remains `fad70ddcd053b29f3bebcd4e4485e69707088bdb` on database
revision `058_explicit_fulfillment`. Encrypted-backup freshness passed at
`00:17:27Z` (03:17:27 Qatar): PostgreSQL completed `2026-10-31T23:54:37Z`
(02:54:37 Qatar), media `2026-11-01T00:15:59Z` (03:15:59 Qatar), off-site
verification `2026-10-31T17:43:30Z` (20:43:30 Qatar), and media-reference
verification `2026-10-31T17:43:39Z` (20:43:39 Qatar). The newest point,
`RP-20261101-001559`, is **incomplete**: its checksum record has only database
and media metadata hashes and no media-manifest checksum. The latest verified
point is `RP-20261031-175354` at `17:53:54Z` (20:53:54 Qatar), for the current
`fad70ddc` / schema-058 state; it is not fresh enough for the candidate release.
Backup freshness is not Recovery Point qualification.

Neon health is `neon_mirror_unhealthy`; the latest attempt is a `preflight`
`schema_drift` failure and the last successful cycle remains
`2026-10-24T20:00:57Z` (23:00:57 Qatar). The timer is enabled and active; after
the failed `00:00Z` service cycle, the next scheduled run is `01:00Z` (04:00
Qatar). A separate read-only subscription query at `2026-10-31T23:56Z` found
48/48 published tables ready, the subscription paused with zero workers, and a
valid inactive slot retaining 768,229,576 bytes against a 1,073,741,824-byte
WAL cap. These facts do not establish a fresh successful cycle or clear source
schema drift.

The read-only writer-fence probe at `00:17Z` is `blocked`: 11 running
non-database containers and 18 database clients. It cannot prove host-job
locks, ingress 503 or root-operator exclusivity; no writer was stopped. The
installed production release plan remains version 1, with old candidate
`509cff17`, target schema 060 and fallback `7748c2a2`; it does not bind this
schema-069 candidate or a measured 058→069 rehearsal. The latest observed
storage monitor result remains healthy (`2026-10-31T22:53:53Z`, root 63.3%,
about 70.75 GiB available, dedicated CI images/build cache 14.86 GiB).

T062 remains blocked. Do not push to `main` or deploy: the current backup
freshness pass does not supply a complete candidate-bound Recovery Point, the
production writer fence is not established, and the installed recovery plan
and compatible-fallback rehearsal do not match schema 069. No production
backup job, service, database, configuration or writer was changed in this
snapshot.

**Read-only release recheck — 2026-11-02 06:43 UTC (09:43 Qatar):** the running
application is `fad70ddc` on schema 058, with 2,090 products. The encrypted
database, media, backup-verification and media-reference freshness checks
passed. Recovery Point metadata `RP-20261102-063838` reported `verified` for
`fad70ddc` / schema 058, an available database archive and a media-manifest
checksum; it was not checked against a final candidate plan or restored. All
127 Recovery Point metadata records observed at that time were preserved.
The Neon mirror remains unhealthy: its last successful cycle was
2026-10-24 20:00:57 UTC, and its latest preflight reported low replication-slot
WAL headroom. The inactive slot was `reserved`, with approximately 857 MiB
retained and 178 MiB of safe WAL remaining. The paused subscriber had 48/48
tables ready and zero active workers, but its product count was 1,430; the
counts were read separately and do not establish row-level consistency. A
subsequent read-only ID comparison found all 1,430 mirror product IDs in the
source and 660 source IDs absent from the mirror. It does not prove what queued
WAL will do. Its approved schema lacks the schema-058
`order_items.fulfilled_quantity_explicit` column present on the source. The
subscriber still matched its approved catalog. Do not treat the mirror as
current or merely approve the schema drift.

A separate, isolated two-node PostgreSQL 18 trial replayed synthetic product and
fulfilment changes after adding the subscriber column and backfilling its prior
positive quantities. A second trial added the subscriber column without any
target backfill and replayed the source updates successfully. The resulting
synthetic rows matched, and a bounded file-based WAL cap reloaded. An earlier
trial showed that a command-line WAL setting takes precedence over `ALTER
SYSTEM`. These trials did not exercise Neon, its protected catalog approvals or
live data, and do not authorize repair.

The existing protected activation marker names an earlier schema-069 attempt;
no recovery operator was observed running. Its saved container inventory and
database identity matched the current host in a read-only comparison, but this
does not prove the full resume preconditions or qualify a schema-074 release.
The latest remote-main Production CD was blocked by that marker. No marker,
product, database setting, subscription, backup or service was changed during
this recheck. A fresh candidate-bound Recovery Point, complete writer and
ingress fencing, reviewed mirror repair and compatible schema-074 recovery
remain outstanding.

**Local release-gate recheck — 2026-11-02:** the later uncommitted candidate
passed `pnpm run check:phase` and `pnpm run test:ci` with browser retries
disabled. The latter included 2,323 backend unit tests, two 1,576-case isolated
PostgreSQL runs, 92% changed-line coverage, 16 PWA checks and 219 browser tests;
one opt-in browser test was skipped. The focused password-toggle fix also
passed component and Chromium/Firefox/WebKit checks. These results do not close
the separate opt-in credential-reset race or qualify a schema-074 fallback.

A read-only source check at 08:30 UTC found 2,090 products and a valid inactive
mirror slot with about 166 MiB of safe WAL remaining, below the runner's 256 MiB
minimum. The last successful mirror cycle remained 2026-10-24 20:00:57 UTC.
No live slot, configuration, service, marker or product was changed. A bounded
capacity exception, queue audit and replay require a separately reviewed plan;
an old application is not a compatible schema-074 fallback.

The local recovery tooling now preserves and verifies host-unit backups when a
replacement plan resumes an earlier activation. A review-only 074 planning
profile names a prospective fallback source but rejects build, rehearsal receipt
validation and activation; its marker, runner and fallback remain unqualified.
This work does not repair the stopped Neon mirror or authorize a release.

A later disposable 058-to-074 rehearsal passed the 069 baseline and measured
the subsequent synthetic migrations, authorization and attribution behavior.
Both application roles used the same local image. The real Recovery Point,
writer fence, product-ID comparison and distinct fallback remain unqualified.
