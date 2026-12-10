# Group 1 access control and acceptance register

> **Status:** Verified locally; production rollout not performed
> **Source review:** 2026-10-29, existing `main` worktree, baseline `fad70ddc`
> **Backend migration head:** `077_facebook_publication_history`
> **Documentation map:** [Handbook](./README.md)

This document owns the Group 1 staff authorization contract, implementation
decisions, task traceability and release acceptance gaps. The product scope remains
in [Project features](./PROJECT_FEATURES.md); HTTP contracts belong to
[API](./API.md), support access to [Portal access](./PORTAL_ACCESS.md), and release
operations to [Deployment](./DEPLOYMENT.md). Source links below describe the local
frozen application working tree. Final local phase and full CI gates passed;
production deployment, cutover and device/browser boundaries are separate below.

The input is **AlphaTradeCentre Group 1 User Management RBAC Atomic Spec**, dated
2026-10-29, pinned to `fad70ddcd053b29f3bebcd4e4485e69707088bdb`. Its proposed
paths and examples are requirements to reconcile with source, not proof of
implementation. This register retains its G1 task and AC acceptance identifiers.
This Group 1 evidence does not establish Group 2 acceptance. New personas, policy scripting, a new identity provider, tenancy,
surveillance metrics and production operations are outside this change.

| Requirement  | Required result                                                                     | Main task ranges          |
| ------------ | ----------------------------------------------------------------------------------- | ------------------------- |
| G1-AUTH      | Reliable login/logout, live session binding and revocation, OTP/elevation preserved | 027–040, 052–055          |
| G1-PERM      | Finite roles, prerequisites, defaults and controlled exceptions                     | 004–010, 018–025, 046–051 |
| G1-ENFORCE   | Current authority at routes, aggregates, fields, files and streams                  | 002, 009–019, 033, 047    |
| G1-LIFECYCLE | Atomic staff provisioning, invitations, restriction/reactivation and delegation     | 025–032, 051              |
| G1-PANEL     | Authorized profile/access/activity and sanitized session views                      | 018, 034–044, 050–053     |
| G1-AUDIT     | Transactional attributable redacted audit and honest partial outcomes               | 010, 021–024, 031–044     |

## Authority and finite permissions

Identity/session, portal persona, account eligibility and business permissions
are separate. Ordinary Admin and Catalog Staff profiles have one assigned access
role and optional explicit per-user allow/deny exceptions. Buyer resource
ownership and the elevated Super Admin security plane retain their dedicated
checks. No permission grants elevation, recovery, impersonation or Buyer ownership.

The code-owned registry is
[`permissions.py`](../backend/app/platform/auth/permissions.py), registry version `4`. The following keys have explicit default seeds; adding
a future key never automatically broadens a stored role.

T001 extends the registry with eight explicitly ungranted internal capabilities:
`inventory.locations.manage`, `inventory.count`, `inventory.approve`,
`customer.categories.manage`, `pricing.rules.manage`, `tasks.read`, `tasks.update`,
and `tasks.manage`. Migration `061_internal_capabilities` installs a frozen SQL
evaluator with the same persona ceilings/prerequisites as Python; it changes no
role/default/override rows. The four Admin-only additions are approval, customer
categories, price rules and task management. Default permissions remain unchanged.
This registers future functionality, not new HTTP routes or completed inventory,
pricing or task workflows. The migration is high-risk and authorization-incompatible
with old binaries; activation requires the existing controlled recovery procedure.

The local migration `069_staff_low_stock_alerts` adds the separate Admin-only
`inventory.alerts.manage` capability. It requires `catalog.read`, is not granted
to either default staff role, and controls product-threshold writes and the
versioned alert-recipient settings API. Its frozen SQL evaluator is updated in
the same migration. Migration 069 is high-risk, irreversible, and requires a
verified Recovery Point and the controlled release procedure; local source
verification does not establish production activation.

| Permission                 | Persona ceiling     | Required permissions                         | Default Catalog Staff | Default Admin |
| -------------------------- | ------------------- | -------------------------------------------- | --------------------- | ------------- |
| `inventory.read`           | Both staff personas | —                                            | Yes                   | Yes           |
| `catalog.read`             | Both                | `inventory.read`                             | Yes                   | Yes           |
| `catalog.write`            | Both                | `catalog.read`                               | Yes                   | Yes           |
| `catalog.prices.write`     | Both                | `catalog.read`                               | Yes                   | Yes           |
| `inventory.adjust`         | Both                | `inventory.read`                             | Yes                   | Yes           |
| `inventory.alerts.manage`  | Admin               | `catalog.read`                               | No                    | No            |
| `categories.write`         | Both                | `catalog.read`                               | Yes                   | Yes           |
| `media.read`               | Both                | —                                            | Yes                   | Yes           |
| `media.write`              | Both                | `media.read`                                 | Yes                   | Yes           |
| `banners.write`            | Both                | —                                            | Yes                   | Yes           |
| `buyers.read`              | Admin               | —                                            | No                    | Yes           |
| `buyers.manage`            | Admin               | `buyers.read`                                | No                    | Yes           |
| `orders.read`              | Admin               | —                                            | No                    | Yes           |
| `orders.manage`            | Admin               | `orders.read`                                | No                    | Yes           |
| `reports.read`             | Admin               | —                                            | No                    | Yes           |
| `reports.export`           | Admin               | `reports.read`                               | No                    | No            |
| `sales.targets.manage`     | Admin               | `reports.read`                               | No                    | No            |
| `sales.attribution.manage` | Admin               | `reports.read`, `orders.read`, `buyers.read` | No                    | No            |
| `sales.adjustments.manage` | Admin               | `reports.read`, `orders.read`                | No                    | No            |
| `business.settings.manage` | Admin               | —                                            | No                    | Yes           |
| `staff.read`               | Admin               | —                                            | No                    | Yes           |
| `staff.manage`             | Admin               | `staff.read`                                 | No                    | Yes           |
| `staff.sessions.read`      | Admin               | `staff.read`                                 | No                    | No            |
| `staff.sessions.revoke`    | Admin               | `staff.sessions.read`                        | No                    | No            |
| `staff.audit.read`         | Admin               | `staff.read`                                 | No                    | No            |
| `feedback.submit`          | Both                | —                                            | Yes                   | Yes           |

The immutable defaults preserve existing staff business capabilities, including
Catalog Staff price/stock editing and Admin staff management. The three new
cross-user session/audit grants require deliberate assignment through a custom
Admin role or valid exceptions; directory access alone does not expose them.

`catalog.read` requires `inventory.read` because the current staff catalog DTO
includes stock. This is a deliberate compatibility decision: do not advertise
stock-free staff catalog reads without changing and verifying that projection.
Prerequisites are validated transitively. They are not silently added on save.

The evaluator computes `(role grants ∪ allows) − denies`. A deny wins; duplicate
exceptions, unknown keys, missing/archived/mismatched roles, ceiling violations
or broken prerequisites invalidate the policy and grant no staff business
permissions. Removing a prerequisite also requires removing its dependants.
Current policy loads at request scope; there is no cross-request grant cache.
JWT roles, browser storage, role previews and hidden menus are not authority.

## Server enforcement and concurrency

[`route_inventory.json`](../backend/app/platform/auth/route_inventory.json)
classifies exact method/path/endpoint combinations, including public, self,
Buyer-owned, signed invoice, fixed Super Admin, staff and aggregate policies.
[`route_policy.py`](../backend/app/platform/auth/route_policy.py) rejects an
unclassified method with `503 ACCESS_ROUTE_UNCLASSIFIED`. Route-completeness
tests compare the inventory with actual registered FastAPI routes. Inventory
coverage does not alone prove that every classification is correct; direct auth,
compatibility, stream and field behavior have dedicated unit/real-PG/browser
coverage mapped below.

[`portal_router.py`](../backend/app/modules/reporting/portal_router.py) filters
aggregate query selection before querying orders/buyers/reports. A reports grant
does not authorize raw buyer/order data. Product authorization in
[`catalog/access.py`](../backend/app/modules/catalog/access.py) checks effective
metadata, price/offer/unit and stock/disclosure changes across PATCH, PUT,
create and bulk adapters, including defaults and unchanged values. An unauthorized
mixed mutation must fail as a whole before effects; reservation rules still apply.

The shared transaction advisory lock is **6401042901**. Policy/security writers
take it exclusively; guarded business mutations take it shared before policy
loading and domain row locks. Writers then lock affected user rows in ascending
ID order, role rows in ascending ID order, and grants/overrides. Recheck actor
eligibility and delegation inside this boundary. Preserve the existing Super
Admin safety lock when touching that lifecycle; opposite-target and last-active
real-PG concurrency cases passed in the completed integration cohort.

Assignments, override replacement, version increments and business audit commit
together. Stale expected versions return `409 ACCESS_VERSION_CONFLICT`, with no
automatic merge. System roles cannot be edited; an assigned role cannot be
archived. Role edits must preserve prerequisite validity for existing exceptions.
Provider I/O runs after commit, outside these locks. The activity heartbeat is
deferred to its own best-effort background transaction rather than taking an
actor-row lock before the security lock. A mutation committed before revocation
is not retroactively cancelled.

Reusable actor authorization lives in `platform/auth/security.py`; generic
`lock_security_users` and registration hooks live in `platform/auth/policy.py`.
The application owner registers the policy loader and domain profile locker in
`backend/app/main.py` using only `administration.public.load_effective_access`
and `administration.public.lock_security_profile_rows`. The domain keeps its ORM
implementation in `access_policy.py`; platform never imports feature internals.
`notifications.public.notification_predicate` shares owner-defined notification
content filtering with reporting. The architecture facade whitelist adds only
these three provider/predicate exports, with no feature-DAG change; see the
[provider map](./architecture/ARCHITECTURE_UNDERSTANDING.md#group-1-facade-and-provider-map-2026-10-29).
Migration 059 also defines `access_effective_permissions` in PostgreSQL so the
auth-service provisioning transaction can recheck current sponsor/delegation
authority. Python/SQL evaluator parity has focused integration coverage; do not
change one contract independently.

## Delegation, lifecycle and sessions

Only Super Admin manages reusable role definitions or assigns ordinary Admin
access. An ordinary Admin needs `staff.manage`, may target only Catalog Staff,
and cannot grant beyond their own current effective set or the target ceiling.
The default Catalog Staff role is usable during provisioning only if that same
delegation check succeeds. Auth-service must recheck actor/session/policy and
create identity, credentials, profile, assignment and creation audit atomically.
A previously approved FastAPI preview is insufficient.

New sensitive Admin security operations require the existing email OTP to be
no older than 15 minutes (`ADMIN_STEP_UP_REQUIRED`); ordinary business reads and
writes retain their existing OTP gate. Super Admin uses its existing live
elevation and recent step-up policy. Support identities cannot administer
credentials, roles or normal sessions and receive target business access only.

[`staff_service.py`](../backend/app/modules/administration/staff_service.py)
owns versioned staff transitions: active → suspended/disabled, suspended →
active/disabled, disabled → active. A reason is required. Restriction and
reactivation advance a database-time `sessions_valid_after` cutoff, increment
`access_version` and audit atomically. Reactivation requires a valid assignment
and a fresh login; it does not revive sessions created before or during
restriction. Post-commit cleanup is bounded to the captured cutoff and reports
`pending` on failure without undoing the restriction.

The canonical Buyer lifecycle also advances the cutoff/security version on
restrictive transitions and restoration from restrictive states, with bounded
post-commit cleanup. Initial pending-account approval preserves the existing
session, as do same-state no-ops; this is not a blanket fresh-login requirement
for approval. Buyer behavior stays in its canonical service rather than a generic
staff status writer.

Legacy staff list output remains an array. Creation adds optional `access_role_id`;
`invitation_sent` is true/false only for a known mail outcome and null when the
otherwise valid creation receipt omits a Boolean invitation result. Creation
network/invalid-receipt failures use `503 STAFF_CREATION_OUTCOME_UNCONFIRMED`;
reconcile before creating again. A known auth denial retains its allowlisted
code/status rather than becoming an unknown 503. Account creation and delivery
remain separate outcomes.
Legacy status PATCH requires reason/version and fresh verification or returns
`428 SECURITY_PRECONDITION_REQUIRED`; name-only compatibility remains. Deploying
updated clients and testing old cached clients are activation prerequisites.

[`normal_session.py`](../backend/app/platform/auth/normal_session.py) binds normal
JWT `session_id` to `sub`, a live unexpired auth-session row and the profile cutoff
when one exists. This includes Buyer tokens and profile-less onboarding identities.
Normal binding uses `SESSION_REQUIRED` / `SESSION_REVOKED`, with
`STAFF_SESSION_REQUIRED` / `STAFF_SESSION_REVOKED` retained when the verified
identity carries a recognized staff role; downstream staff proof checks also
retain their staff errors. A staff login JWT without that role hint can therefore
receive generic `SESSION_REVOKED`. The catalog journey verifies HTTP 401 with
that exact generic code; a display persona does not select the error family. Support grants retain their separate live operator/grant/target
chain and do not require an ordinary target session.

The safe session schemas are defined in
[`access_schemas.py`](../backend/app/modules/administration/access_schemas.py):
non-secret row ID, creation/expiry, current-session flag, portal-access eligibility,
verification state and optional bounded device label. No token, raw IP, raw UA,
password, OTP or arbitrary auth row may be returned. Default pagination is 25,
maximum 100. `active_session_count` means unexpired, cutoff-valid rows, not
online presence; OTP and account eligibility are separate. Last activity is the
approximate profile heartbeat, not last login. Recorded actions must use an
allowlisted actor count, not support-target activity or productivity estimates.
`BUSINESS_ACTIONS` in `user_security_service.py` now uses actual emitted writer
names: for example `media_assets_uploaded`, `media_asset_updated`,
`media_asset_deleted`, `media_asset_enhanced`, `product_archived`,
`product_restored`, `admin_business_content_changed` and `order_items_altered`.
The source allowlist owns membership; the metric counts matching actor-attributed
business audit rows in the preceding 30 days, not invented aliases such as
`media_uploaded` or `product_status_changed`. Auth security/notification receipts
remain outside this count.

The wired `user_security_router.py` / `user_security_service.py` provide own and
scoped target security, sessions and activity APIs. Own profile-less summaries
have nullable ID/name/email/persona/status/access and no invented profile; own
activity still requires a profile. The directory now preserves legacy `session_count` and TOTP `mfa_enabled` while
adding cutoff/expiry-filtered `active_session_count`, `sessions_as_of` and a
verification-mechanism label. Those fields do not prove current OTP or online
presence; directory/detail projection and count boundaries are covered by the safe
inventory, directory and scoped-summary tests.
Session/activity summary fields are separately
permission-gated, with `available`, `not_authorized` or `unavailable` states. The
service validates sanitized auth DTOs and closes its read transaction before
calling the bridge. Auth-owned replay receipts/audit and shared logout failure
handling are covered by shared failure/cache tests, real auth PG and the completed
session/lifecycle browser journeys.
Source/schema existence does not establish that these workflows pass.
`success`, `cleanup_pending` and `unknown` must remain distinct. A timed-out bulk
revoke cannot be blindly retried with a fresh wider cutoff. Logout must clear
local identity/query state and report unconfirmed remote sign-out honestly.

The existing Super Admin all-session endpoint accepts optional UUID
`operation_id` with reason/confirmation and returns `{ok, ...SessionActionOut}`
from the auth-owned captured command/receipt. Omission preserves legacy wire
inputs by generating a server UUID for that request. New clients always retain
and supply one stable operation UUID for replay reconciliation; omitting it on
a repeated legacy request creates a new operation rather than replaying the
original receipt.
Changed status responses, including Buyer targets, and changed role responses
expose `cleanup_status`; bulk status returns it beside `updated`. Values are
`success`, `cleanup_pending`, `not_required`. Buyer no-op/initial approval cleanup
returns `not_required`. Same-state non-Buyer status and role branches still return
only `{ok:true}` at this checkpoint. Catalog Staff lifecycle retains its separate
`success` / `pending` / `not_required` vocabulary.

The scoped auth activity allowlist uses the stored event names
`sessions_revoked`, `catalog_staff_invitation_rotated` and
`emergency_password_reset` for cleanup, invitation rotation and forced reset.
`AUTH_SECURITY_EVENTS` in `user_security_service.py` owns the complete allowlist;
it does not use `session_cleanup` or `catalog_staff_invitation_resent` as aliases.
Auth history remains distinct from the allowlisted business actor-action count.

### Legacy Super Admin version compatibility

The existing status and role endpoints accept optional `expected_version`; the
user list exposes nullable `access_version` (null for profile-less identities).
Bulk status accepts optional `expected_versions`, whose keys must exactly match
the distinct requested `user_ids` and whose values are positive strict integers.
A scalar bulk `expected_version` or incomplete/extra ID map returns
`422 BULK_EXPECTED_VERSIONS_REQUIRED`. Supplied versions are checked under the
common policy/user locks before effects; any stale entry returns
`409 ACCESS_VERSION_CONFLICT` with no partial mutation, cleanup or audit.

Omitting versions on these legacy Super Admin routes preserves their existing
wire compatibility and current hard authorization/last-active safeguards. The
spec explicitly requires `428 SECURITY_PRECONDITION_REQUIRED` for legacy Catalog
Staff status PATCH; it does not impose that breaking precondition on old Super
Admin status/role/bulk callers. New Super Admin clients retain and send displayed version(s).
`superAdmin.ts`/`App.tsx` maps nullable `access_version`, supplies single/bulk
versions and disables unavailable-version actions. Stale single/bulk versions,
exact-map validation and unchanged legacy inputs passed real-PG tests. The
browser conflict/role/lifecycle journeys and client tests passed; the earlier
read/draft IAB session alone did not submit mutations.

A custom-role edit whose provided values match stored values, or access replacement
with identical assignment/override permission/effect/reason data, returns
`422 EMPTY_SECURITY_UPDATE` before version increment or audit. Existing version
preconditions still apply. Unchanged legacy Super Admin status remains an accepted
no-op without state-change audit. These contracts intentionally differ from a
meaningful security mutation.

### Forced credential-security commands

`credential_security_bridge` in `user_security_service.py` serves Admin Catalog
Staff password recovery and Super Admin password/MFA reset routes. FastAPI
performs current scope/recent-proof checks, closes its read transaction and
passes sponsor/session/target context to the internal auth endpoint. It writes
no duplicate local security audit.

Auth-service's `credentialSecurityCommand` transaction locks sponsor and target,
rechecks scope, live session and recent verification, validates recovery
availability, advances the target cutoff/access version, revokes only the captured
session cohort and writes the authoritative auth audit. Legacy MFA reset also
clears its auth-owned TOTP data inside this transaction. Mail/recovery delivery
runs after commit. The current email-OTP portal gate is unchanged.

The public valid-receipt response contains `ok`, `security_committed: true`,
`notification_sent`, `cutoff` and `revoked_count`. Confirmed notification yields
`ok: true`; failed or unconfirmed delivery after the security commit yields
`ok: false, security_committed: true, notification_sent: false`. This is a known
partial outcome: cutoff/session effects stay committed. The password itself is
replaced through the existing recovery flow. A missing, malformed or transport-
unconfirmed security receipt instead returns
`503 AUTH_SECURITY_OUTCOME_UNCONFIRMED`; reconcile state before a deliberate new
command rather than claiming rollback or retrying blindly. No distributed
business/auth transaction or duplicate FastAPI audit is implied.

## Migration, activation and rollback acceptance

[`059_staff_access_policy.py`](../backend/app/migrations/versions/059_staff_access_policy.py)
adds roles, grants, exceptions, profile assignment/version/cutoff fields, explicit
system seeds, the shared SQL evaluator and a unique auth-audit session-command
operation index. Further snapshot/activity indexing is under integration review. It is `high_risk`,
`previous_release_compatible=False`, `requires_recovery_point=True`, with
`recovery_controlled_release` and an irreversible downgrade strategy that retains
policy/cutoff data. Schema expansion is not enforcement-compatible rollback.

No production action is authorized by this register or the Group 1 spec. The
normal automatic wrapper must block a newly staged high-risk revision. Any future
operator release requires the [high-risk procedure](./DEPLOYMENT.md#recovery-controlled-high-risk-release-procedure)
and all of these acceptance gates:

1. Complete contract, route/field, security, integration, UI/localization and
   required global gate evidence for the exact candidate source.
2. Identify the last successful production source release and retain it through
   the rollback window, separately from a freshly verified DB/media Recovery Point.
3. Drain old auth/backend/profile writers and prove every writer atomically
   assigns a valid policy; test representative existing-account backfill and
   concurrent provisioning, not only an empty database upgrade.
4. Run the read-only `app.modules.administration.access_preflight` check against
   the intended environment. Both `--writers-confirmed` and
   `--rollback-enforcement-confirmed` are required; each defaults to false.
   Supply them only after separate writer-drain and enforcement-preserving
   recovery checks. Missing assertions return `WRITER_COMPATIBILITY_UNVERIFIED`
   and `ROLLBACK_ENFORCEMENT_UNVERIFIED`. Flags are operator assertions, not
   discovery of old processes or execution of a recovery rehearsal.
5. Rehearse both application and data recovery while retaining restrictions and
   session cutoffs. Record the exact compatible source artifact and decision point
   before activating custom restrictions.

There is currently **no demonstrated deployed enforcement-compatible rollback
target**. Do not restore an older role-only backend after restrictive assignments;
it would broaden access even if it can read the schema. If candidate activation
fails, keep traffic/writers fenced until compatible enforcement or an explicitly
approved recovery plan is available. The co-located `l4l` project stays excluded.

## Final local verification

**Verified locally on 2026-10-29.** Baseline `fad70ddc`, existing `main` worktree;
no commit, push or deployment. The application snapshot is `f28870ef9388`.
The final non-Markdown source fingerprint is `b22df2c67492`: its only post-CI
addition is the actual-059 rollback-guard test in `test_access_policy.py`, verified
separately after root unit selection. Application source did not change.

The integration owner confirmed EXIT 0 for `E2E_RETRIES=0 pnpm run test:ci` and
`pnpm run check:phase`. Documentation inspected their completed summaries and
`test-artifacts/group1/final-verification.json`, the source manifest, frontend
progress and security-review artifacts. These ignored artifacts remain local;
commands and short fingerprints identify the canonical record.

| Completed check                                             | Actual result                                                                 |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Full root `test:ci`                                         | PASS, EXIT 0, retries disabled                                                |
| Backend non-integration                                     | 1,469 passed, 261 deselected; one ReportLab deprecation warning               |
| Buyer / Admin / Super Admin / shared tests                  | 178 / 206 / 102 / 293 passed                                                  |
| Root auth coverage suite                                    | 143 passed, 0 failed, 0 skipped                                               |
| Migrated backend PostgreSQL integration                     | 249 passed                                                                    |
| Auth PostgreSQL integration                                 | 55 passed, 0 failed, 0 skipped                                                |
| Built PWA suite                                             | 15 passed                                                                     |
| Full Chromium Playwright                                    | 209 passed, zero retries                                                      |
| Root changed-line coverage                                  | 88%; 6,474 lines, 769 missing; unchanged 80% gate                             |
| Final `check:phase`                                         | PASS, EXIT 0; quality, typechecks, docs, contracts and localization           |
| Native Group 1/catalog/navigation cohort                    | 21 passed, zero retries; 5 Group 1 + 1 catalog + 15 navigation                |
| Auth coverage helper: Compose and explicit isolated test DB | Both passed; 92.16% overall auth lines; 95.44% auth changed lines             |
| Supplemental policy/migration cohort                        | 67 passed; includes actual-059 rollback guard added after root unit selection |

Counts overlap across runs and must not be summed as distinct tests. Earlier
TypeScript, migration-fixture, timezone and catalog error-code failures were
corrected and superseded by the completed final gate. They are not current
blockers. The historical no-DB auth coverage gap was corrected in the root
launcher without lowering coverage policy. Local `test:auth` retains optional-PG
behavior; root coverage provisions real migrated test DB resources and validates
copied reports in both supported helper modes.

The supplemental AC-U08 guard test copies actual migration sources into owned
058/059 temporary trees. `check_database_revision` blocks with
`rollback_incompatible_migration` and no decision; `check_automatic_release`
rejects `high_risk_automatic_release`. It performs no DB downgrade or old-service
exposure. This verifies local rejection of unsafe rollback; a production Recovery
Point or compatible deployed rollback release remains outside local proof.

## Acceptance and interactive evidence

The six requirement families and all spec §10 acceptance identifiers are covered
by the source/test map below. “Verified locally” means the named implementation
and its relevant local assertions passed, including failure/no-effect cases;
it is not a claim of production acceptance or absence of every possible defect.

| Acceptance IDs      | Passing local evidence                                                                                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-A01–A06, A12–A13 | P normal-session cases; I live JWT/profile-less/cutoff; C OTP/setup; AUTH native cookie/JWT and sponsor cases                                                          |
| AC-A07–A11          | AUTH safe inventory, atomic single/others/all and replay; Q bridge outage/projection; shared session, logout and cache cases; E2                                       |
| AC-A14              | Q opaque-stream/revoked-reconnect; inventory classification and bounded stream auth implementation                                                                     |
| AC-P01–P06, P14–P17 | P/R finite seeds, prerequisites, invalid policy and field inventory; AU route scopes; AUTH atomic sponsor/delegation; shared role editor                               |
| AC-P07–P09, P18     | I version race; Q archive/assignment, actor restriction and both write/revocation orders; AUTH opposite-target commands                                                |
| AC-P10–P13          | Q canonical/compatibility/bulk fields, raw invoice/retention restrictions, notification filtering and target authorization                                             |
| AC-L01–L07          | AUTH atomic provisioning/rotation/password completion and audit failure; C invitation outcomes; Q lifecycle, cutoff restoration, recent OTP and bridge failures; E3/E4 |
| AC-L08–L12          | Q opposite Super Admin/last-active/version races, persona assignment/cutoff and transactional audit rollback; B canonical Buyer lifecycle                              |
| AC-L13–L15          | I configured/inline secret redaction; Q actor-period metrics, scoped activity and no unauthorized bridge calls; AUTH attributed audits                                 |
| AC-U01–U06, U09–U10 | Admin query-gating, shared access/session/editor tests, Super Admin role/client tests, E1–E5 and existing navigation/support journeys                                  |
| AC-U07              | Q populated-058 upgrade/default backfill, old-writer inserts and preflight cases on real PostgreSQL                                                                    |
| AC-U08              | P actual-059 guard rehearsal plus migration-safety cohort; unsafe old release is blocked locally; operational recovery remains separate                                |

Parent built-in IAB covered Super Admin password/email OTP, immutable defaults,
clone prerequisite validation, dirty Cancel/Discard, scoped Admin metadata and
pagination, confirmation/cancel/focus, logout/refresh and safe account-read Retry.
It submitted no role-save/session-management mutation. Transient live-HMR
`useLanguage` errors at 11:11:12 UTC recovered on navigation/Retry. The later
frozen-source native cohort and final blocking suite passed actual mutations,
conflicts, two-session revocation, delegated lifecycle and support denial, so
that development-only observation is not an unresolved local gate.

The frontend artifact confirms 390px English/Tamil IAB without overflow and a
clean frozen-source Admin reload, plus native mobile/Tamil Escape/layout/API
assertions in E5. Ignored screenshots are corroborating artifacts only. Physical
devices and non-Chromium engines were not verified by these local results.

## Test pointer key

Paths beginning `platform/`, `modules/` or `migrations/` are relative to
`backend/app/`. Bare feature prefixes such as `administration/`, `catalog/`,
`buyers/`, `orders/`, `reporting/`, `media/` and `notifications/` are shorthand
relative to `backend/app/modules/`; an unprefixed filename uses the owning
module named in that row. `shared` denotes `packages/shared/src/`; portal and
auth-service prefixes are repository-relative. Test aliases resolve to the files
below; Python symbols after `::` are exact test functions.

| Key        | Test source                                                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P          | [Policy unit/rollback guards](../backend/tests/test_access_policy.py)                                                                                                                |
| R          | [Independent security unit review](../backend/tests/test_group1_security_review.py)                                                                                                  |
| AU         | [Access/security route tests](../backend/tests/test_access_routes.py)                                                                                                                |
| I          | [Core real-PG access tests](../backend/tests/integration/test_access_control.py)                                                                                                     |
| Q          | [Independent real-PG security review](../backend/tests/integration/test_group1_security_review.py)                                                                                   |
| C          | [Catalog Staff compatibility](../backend/tests/test_catalog_staff.py)                                                                                                                |
| B          | [Canonical Buyer lifecycle](../backend/tests/test_buyer_lifecycle.py)                                                                                                                |
| AUTH       | [Auth-owned real-PG security](../auth-service/test/group1-security.integration.test.ts)                                                                                              |
| UI-access  | [Effective access/cache](../packages/shared/test/effective-access.test.tsx)                                                                                                          |
| UI-session | [Session control tests](../packages/shared/test/AccountSecurityPanel.test.tsx)                                                                                                       |
| UI-editor  | [User access editor](../packages/shared/test/UserAccessEditor.test.tsx)                                                                                                              |
| UI-detail  | [Scoped security details](../packages/shared/test/UserSecurityDetails.test.tsx)                                                                                                      |
| UI-role    | [Super Admin role editor](../super-admin-frontend/src/test/AccessRolesSection.test.tsx)                                                                                              |
| UI-admin   | [Admin capability/query gates](../admin-frontend/src/test/access-gating.test.tsx)                                                                                                    |
| E1–E5      | [Group 1 browser journeys](../e2e/user-access.spec.ts): role conflict; own-session termination; versioned staff suspension; complete delegated lifecycle; 390px Tamil/support denial |

The full 209-test Chromium suite also includes the existing
[catalog](../e2e/catalog-staff.spec.ts), [navigation](../e2e/navigation-regressions.spec.ts)
and [support](../e2e/support-access.spec.ts) regressions. Shared
[session-boundary](../packages/shared/test/session-boundary.test.tsx),
[token manager](../packages/shared/test/token-manager.test.ts) and
[security controls](../packages/shared/test/security-controls.test.tsx) test
failed logout, principal switching and late responses.

## Task traceability

All 60 implementation work packages are **Verified locally** for the source and
checks named individually below. Live rollout assertions, recovery artifacts,
physical devices and non-Chromium qualification remain separate external gates;
no local row means they were executed. The completed root/phase runs cover the
listed production and test source, with the post-selection rollback test covered
by its supplemental 67-test run.

| Task   | Work package                                                      | Local status     | Actual source and passing verification                                                                                                                                                                                                                                      |
| ------ | ----------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1-001 | Re-ground the current repository and preserve the baseline        | Verified locally | AGENTS.md, composition roots, existing main/fad70ddc baseline and candidate manifest; final check:phase and test:ci EXIT 0.                                                                                                                                                 |
| G1-002 | Build the executable route-and-field permission inventory         | Verified locally | platform/auth/route_inventory.json and route_policy.py; P::test_every_runtime_route_method_has_an_exact_policy_and_endpoint; R::test_unclassified_routes_and_methods_fail_closed.                                                                                           |
| G1-003 | Freeze the six-requirement acceptance baseline                    | Verified locally | Six requirement families and AC register here; complete root CI, independent review suites and E1–E5 establish the local acceptance baseline.                                                                                                                               |
| G1-004 | Add the finite permission registry and prerequisites              | Verified locally | platform/auth/permissions.py; P::test_prerequisites_are_registered_persona_valid_and_acyclic; P::test_default_grants_are_explicit_and_no_new_security_grant_is_implicit.                                                                                                    |
| G1-005 | Implement the pure effective-permission evaluator                 | Verified locally | platform/auth/permissions.py::evaluate_permissions; P::test_evaluator_grants_and_deny_precedence; I::test_database_and_python_evaluators_have_identical_grant_and_deny_semantics.                                                                                           |
| G1-006 | Add authorization persistence models                              | Verified locally | modules/administration/access_models.py and buyers/models.py; I::test_policy_constraints_reject_cross_persona_and_duplicate_grants.                                                                                                                                         |
| G1-007 | Create the additive migration and default-role seed               | Verified locally | migrations/versions/059_staff_access_policy.py; P::test_migration_frozen_seed_matches_registry_defaults; Q::test_populated_058_upgrade_backfills_exact_staff_defaults_without_changing_existing_data.                                                                       |
| G1-008 | Define the cutover/preflight check                                | Verified locally | modules/administration/access_preflight.py; Q::test_preflight_requires_separate_writer_and_authorization_rollback_acknowledgments; P::test_actual_059_schema_blocks_pre_rbac_automatic_rollback (supplemental).                                                             |
| G1-009 | Implement request-scoped policy loading                           | Verified locally | platform/auth/policy.py plus administration/access_policy.py/public.py registration; R::test_policy_store_failure_is_safe_unavailable_without_retaining_stale_grants; Q::test_real_policy_query_failure_returns_safe_503_then_recovers_on_next_request.                     |
| G1-010 | Add guarded, versioned policy-write primitives                    | Verified locally | platform/auth/policy.py and administration/access_service.py; I::test_same_version_role_edits_serialize_to_one_success_and_one_conflict; Q::test_audit_flush_failure_rolls_back_assignment_overrides_status_and_cutoff.                                                     |
| G1-011 | Compose permission dependencies with current hard gates           | Verified locally | platform/auth/access.py, security.py and route_policy.py; C::test_catalog_staff_requires_email_otp_and_never_becomes_admin; C::test_temporary_password_blocks_catalog_even_after_email_otp.                                                                                 |
| G1-012 | Enforce catalog, category and media route permissions             | Verified locally | catalog routers, media/router.py and method inventory; Q::test_no_grants_denies_canonical_and_compatibility_reads; R::test_every_product_input_field_has_an_explicit_reviewed_permission_domain.                                                                            |
| G1-013 | Enforce product field-level permissions                           | Verified locally | modules/catalog/access.py and product/bulk adapters; Q::test_bulk_is_atomic_when_one_row_contains_an_ungranted_effective_change; P::test_product_change_decisions_cover_unchanged_fields_put_defaults_and_mixed_changes.                                                    |
| G1-014 | Enforce existing buyer, order and reporting operation permissions | Verified locally | buyers/orders/reporting route policies; Q::test_reports_only_retention_cannot_return_raw_customer_details; Q::test_invoice_bearer_path_requires_orders_permission_then_allows_real_grant; existing Buyer/order regressions in full CI.                                      |
| G1-015 | Filter aggregate bootstrap data at source                         | Verified locally | modules/reporting/portal_router.py; I::test_reports_only_bootstrap_never_contains_raw_orders_or_buyer_directory; C::test_staff_portal_bootstrap_contains_no_customer_or_financial_data.                                                                                     |
| G1-016 | Close remaining route, export and stream bypasses                 | Verified locally | notifications/access.py/router.py and manual invoice bearer gate; Q::test_notification_payload_never_reveals_revoked_order_capability; Q::test_stream_emits_only_opaque_invalidations_and_rejects_revoked_reconnect.                                                        |
| G1-017 | Preserve support impersonation restrictions                       | Verified locally | platform/auth/support.py and security.py; Q::test_valid_support_grant_cannot_call_new_security_operations; AU::test_support_access_exposes_target_business_access_without_security_overrides; E5 and support-access.spec.ts.                                                |
| G1-018 | Provide current effective-access read APIs                        | Verified locally | administration/access_router.py and access_service.py; AU::test_assignment_routes_return_updated_access_and_keep_target_scope; AU::test_access_read_missing_target_is_explicit; shared access API tests.                                                                    |
| G1-019 | Implement bounded delegation validation                           | Verified locally | administration/access_service.py plus auth-service sponsor transaction; Q::test_delegation_rechecks_actor_grant_after_waiting_for_security_lock; AUTH staff creation rechecks stored OTP/policy/delegation.                                                                 |
| G1-020 | Implement access-role read/list contracts                         | Verified locally | administration/access_router.py list/catalog/detail; AU::test_role_directory_projects_batched_grants_and_assignment_counts; AU::test_assignable_directory_requires_real_management_grant_and_preserves_counts.                                                              |
| G1-021 | Implement custom access-role creation                             | Verified locally | administration/access_service.py::create_access_role; AU::test_role_route_roundtrip_carries_request_id_and_returns_current_grants; AU::test_ordinary_admin_cannot_create_global_role_through_route; E1.                                                                     |
| G1-022 | Implement versioned access-role editing                           | Verified locally | administration/access_service.py::edit_access_role; I::test_same_version_role_edits_serialize_to_one_success_and_one_conflict; I::test_template_revocation_affects_existing_jwt_at_next_request; E1 conflict preserves draft.                                               |
| G1-023 | Implement archive and clone-as-custom behavior                    | Verified locally | administration/access_service.py archive and create/clone contract; Q::test_archive_racing_assignment_never_leaves_an_archived_assigned_role; UI-role system clone/in-use archive cases.                                                                                    |
| G1-024 | Implement Super Admin user-access replacement                     | Verified locally | administration/access_router.py user access PUT; AU::test_assignment_routes_return_updated_access_and_keep_target_scope; Q::test_audit_flush_failure_rolls_back_assignment_overrides_status_and_cutoff; UI-editor replacement tests.                                        |
| G1-025 | Implement ordinary-Admin staff-access assignment                  | Verified locally | Admin staff access PUT and assignable-role filtering; I::test_assignable_role_filtering_precedes_pagination_and_rejects_incoherent_templates; Q::test_delegation_rechecks_actor_grant_after_waiting_for_security_lock; E4.                                                  |
| G1-026 | Extract only the touched staff lifecycle service                  | Verified locally | administration/staff_service.py with legacy staff_router.py delegation; E3 reason/version suspension; C::test_staff_creation_and_update_refuse_role_escalation; staff lifecycle regression cohort.                                                                          |
| G1-027 | Add the recent Admin OTP gate for new sensitive actions           | Verified locally | platform/auth/security.py::authorize_security_actor; Q::test_stale_admin_otp_denies_lifecycle_without_advancing_cutoff; AUTH current/recent sponsor tests.                                                                                                                  |
| G1-028 | Make staff provisioning policy-aware and atomic                   | Verified locally | auth-service/src/staff-management.ts and shared SQL evaluator; AUTH staff creation rechecks policy and commits all rows or none, audit-insert rollback and waiting-sponsor restriction cases; E4.                                                                           |
| G1-029 | Preserve invitation and credential-setup outcomes                 | Verified locally | auth-service staff invitation/password completion and staff_router.py receipts; C::test_admin_resends_invitation_and_provider_failure_is_reported; AU::test_staff_creation_uses_authorized_role_and_preserves_unknown_invitation_delivery; AUTH credential/audit cases; E4. |
| G1-030 | Implement suspension and safe reactivation                        | Verified locally | staff_service.py, canonical buyers/lifecycle.py and optional SA versions; Q::test_staff_reactivation_rejects_before_during_and_equal_cutoff_sessions_but_accepts_fresh_login; B::test_buyer_same_status_is_an_idempotent_noop; E3/E4.                                       |
| G1-031 | Make touched Super Admin role changes transaction-safe            | Verified locally | administration/router.py persona/assignment/cutoff writer; Q::test_existing_super_role_path_clears_staff_assignment_and_commits_before_cleanup; Q::test_opposite_super_admin_changes_preserve_last_active_authority_under_concurrency; optional-version cases.              |
| G1-032 | Add bounded post-commit session cleanup                           | Verified locally | staff_service.py, buyers/lifecycle.py and auth cleanup snapshot; AUTH lifecycle cleanup and microsecond cohort tests; Q::test_existing_super_status_path_does_not_revive_old_staff_session_after_cleanup_failure.                                                           |
| G1-033 | Bind normal JWT access to live sessions                           | Verified locally | platform/auth/normal_session.py and auth-service/src/normal-session.ts; I::test_live_buyer_jwt_fails_after_session_deletion_or_wrong_owner; I::test_profileless_onboarding_requires_live_auth_session_without_portal_profile; AUTH native-cookie/JWT cutoff cases.          |
| G1-034 | Build the sanitized auth-owned session list                       | Verified locally | auth-service/src/session-management.ts safe query; AUTH consistent bounded snapshot/policy/owner case; Q::test_session_bridge_outage_or_unsafe_dto_never_becomes_empty_success; UI-session and IAB metadata checks.                                                         |
| G1-035 | Implement atomic single-session revocation                        | Verified locally | auth-service session revoke transaction and audit; AUTH single/others/all audit-failure rollback and duplicate-operation serialization; E2 current-session revoke.                                                                                                          |
| G1-036 | Implement revoke-other/all session semantics                      | Verified locally | auth-service captured command receipt; Q::test_existing_super_all_session_revoke_uses_owner_receipt_and_never_audits_unconfirmed_local_success; Q::test_legacy_super_revoke_generates_missing_command_identity_but_rejects_invalid_ids; AUTH replay/later-session case.     |
| G1-037 | Expose self-service session APIs                                  | Verified locally | administration/user_security_router.py own session endpoints; AU::test_own_session_routes_preserve_normal_subject_current_session_and_command_id; AU::test_profileless_activity_is_denied_and_support_cannot_list_own_sessions; E2.                                         |
| G1-038 | Expose authorized cross-user session APIs                         | Verified locally | administration/user_security_service.py::authorize_target and auth sponsor checks; Q::test_directory_grant_omits_session_and_activity_sections_without_bridge_calls; AUTH cross-user scope/recent-proof cases; E4/E5.                                                       |
| G1-039 | Correct logout outcome handling                                   | Verified locally | shared AuthContext.tsx, logout-intent.ts and LogoutNotice.tsx; shared security-controls and session-boundary tests for SDK errors/late identity; parent IAB logout/refresh and E2.                                                                                          |
| G1-040 | Fix active-session count and verification labels                  | Verified locally | administration/router.py directory count/method/as-of plus safe auth inventory; AUTH bounded snapshot/count case; UI-session current verification and UI-detail unavailable/zero tests; IAB metadata labels.                                                                |
| G1-041 | Build the bounded user-security summary                           | Verified locally | administration/user_security_service.py::security_summary; Q::test_directory_grant_omits_session_and_activity_sections_without_bridge_calls; AU::test_profileless_activity_is_denied_and_support_cannot_list_own_sessions; UI-detail.                                       |
| G1-042 | Implement documented activity metrics                             | Verified locally | administration/user_security_service.py BUSINESS_ACTIONS and deferred heartbeat; Q::test_activity_counts_actor_allowlist_and_period_and_hides_arbitrary_metadata; UI-detail actor metric versus target feed.                                                                |
| G1-043 | Add new security audit events and safe payload rules              | Verified locally | Business record_event plus auth-owned security transactions and central redaction; I::test_existing_super_status_mirrored_auth_audit_redacts_configured_and_inline_secrets; I::test_audit_failure_rolls_back_new_role_and_grants; AUTH credential/session audit rollback.   |
| G1-044 | Add scoped activity/audit viewing                                 | Verified locally | administration/user_security_service.py::security_activity; Q::test_activity_counts_actor_allowlist_and_period_and_hides_arbitrary_metadata; Q::test_directory_grant_omits_session_and_activity_sections_without_bridge_calls; UI-detail authorized tabs.                   |
| G1-045 | Regenerate contracts and update owning API clients                | Verified locally | Generated OpenAPI/shared client and owning access/staff/Super Admin clients; final check:phase API-contract check and test:ci build; shared/Super Admin access-api mapper tests.                                                                                            |
| G1-046 | Add the shared effective-access hook                              | Verified locally | shared hooks/useEffectiveAccess.ts and session/query boundary; UI-access fails-closed cached revalidation, old-principal abort and focus/denial invalidation cases.                                                                                                         |
| G1-047 | Gate existing navigation and data queries                         | Verified locally | AdminDashboard.tsx/useAdminData.ts and permission controls; UI-admin reports-only/catalog-only query cases; E4 raw stale-permission rejection; existing navigation suite.                                                                                                   |
| G1-048 | Build the Super Admin access-role list                            | Verified locally | super-admin components/access/AccessRolesSection.tsx and api/access.ts; UI-role and parent IAB bounded list/immutable defaults; E1 create/edit navigation.                                                                                                                  |
| G1-049 | Build the permission-role editor                                  | Verified locally | AccessRolesSection.tsx and UserAccessEditor.tsx; UI-role prerequisite/clone/archive/conflict cases; UI-editor stale draft/review/step-up cases; E1 conflict journey.                                                                                                        |
| G1-050 | Add Super Admin user access and security panels                   | Verified locally | Super Admin App.tsx, shared UserSecurityDetails.tsx/UserAccessEditor.tsx; UI-detail/UI-editor suites and Super Admin App version-map tests; E1/E4 plus parent IAB scoped detail.                                                                                            |
| G1-051 | Extend Admin staff creation and management                        | Verified locally | Admin StaffSection.tsx and api/staff.ts; Admin 206-test cohort; E3 reason/version suspension and E4 create/invitation/setup/assign/suspend/reactivate flow.                                                                                                                 |
| G1-052 | Build the shared session-management panel                         | Verified locally | shared AccountSecurityPanel.tsx; UI-session ownership/permission/confirmation/op-ID/unknown outcome/stale identity cases; E2/E4 real revocation; parent IAB pagination/cancel/focus.                                                                                        |
| G1-053 | Integrate Buyer self-service without onboarding regressions       | Verified locally | shared ProfileModal.tsx and Buyer AccountStatusScreen.tsx; Buyer 178-test cohort; I::test_profileless_onboarding_requires_live_auth_session_without_portal_profile; E2 Buyer own-session termination; existing onboarding journeys.                                         |
| G1-054 | Complete localization and accessibility                           | Verified locally | shared locale dictionaries and accessible security/dialog controls; final i18n 15 tests; E5 390px Tamil layout/Escape/support denial; frontend IAB English/Tamil/focus checks. Physical/non-Chromium scope separate.                                                        |
| G1-055 | Verify cache and cross-portal session behavior                    | Verified locally | shared principal-keyed queries/AuthContext/token manager and support boundary; UI-access/session-boundary late-response cases; E2 independent sessions; E4 stale access and support-access.spec.ts cross-portal isolation.                                                  |
| G1-056 | Complete the security unit-test matrix                            | Verified locally | P/R/AU/C/B and all backend unit suites, auth PG/security and frontend/shared suites; final root 1,469 units and auth coverage 143 pass; supplemental policy/migrations 67 pass.                                                                                             |
| G1-057 | Complete database concurrency and migration verification          | Verified locally | I/Q and AUTH actual PostgreSQL constraints/locks/audits, populated upgrade and preflight; final 249 backend PG + 55 auth PG; actual-059 rollback block in supplemental 67-test cohort.                                                                                      |
| G1-058 | Add end-to-end first-group workflows                              | Verified locally | e2e/user-access.spec.ts E1–E5 and catalog/support/navigation regressions; final 209 Chromium tests plus native 21, zero retries; built PWA 15.                                                                                                                              |
| G1-059 | Verify contracts, schemas and existing behavior                   | Verified locally | Final test:ci and check:phase EXIT 0: builds, contracts, 88% changed-line coverage, backend/auth PG and blocking browser suites; source manifest separates the sole post-selection test addition.                                                                           |
| G1-060 | Update owning documentation and release handoff                   | Verified locally | ACCESS_CONTROL.md, PROJECT_FEATURES.md sections 22/24, API, checklist and impact owners; scoped Prettier, documentation/index/link/source-pointer checks and Markdown diff-whitespace verification; final handoff JSON.                                                     |

## External acceptance and production boundary

The following remain **UNVERIFIED externally**, separate from the completed local
feature and gates:

- Production cutover authorization, live old-writer drain/compatibility, and
  separately justified preflight assertions. Local tests of both flags do not
  verify live processes or authorize activation.
- A fresh verified production DB/media Recovery Point and a deployed,
  enforcement-compatible rollback artifact/recovery rehearsal. The actual-059
  local guard blocks unsafe old code; no DB downgrade or old-service exposure was
  performed. An older role-only release is not an acceptable automatic fallback.
- Physical iOS/Android and non-Chromium browser/OS-install acceptance. Local
  Chromium mobile emulation, 390px Tamil and built-PWA upgrade/offline tests passed.
- Production provider delivery, credentials/configuration and deployed health.
  The tests use isolated synthetic identities/services and prove no deployment.

The `l4l` stack is excluded. No branch/worktree creation, commit, push, merge or
production change was performed in this task. Parent integration reruns only the
final documentation/static checks after this Markdown reconciliation; application
source remains frozen. The final progress JSON records the completed local gates
and this external boundary, without stale RUNNING/FROZEN gate status.

## Group 2 integration boundary

Registry v2 adds four Admin-only, deliberately ungranted sales/export capabilities.
[Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md) owns their metrics,
projection prerequisites and acceptance register. Existing default/system grants
and migration 059 remain frozen. The parent-owned follow-on migration must update
SQL/Python parity together; its high-risk rollout and incompatible older-registry
rollback require separate acceptance. Group 1 historical passing results above
do not prove the new routes, races or projections.

Sales credit/target receipt grants no access. New management writes/export deny
support sessions; report reads retain current supported-target authority. New
business writes use the existing shared policy lock before domain locks, preserve
normal session/OTP/elevation checks and reauthorize replays. Summary/options need
reports.read; detail adds orders.read; buyer identity adds buyers.read. Exact
method/path/endpoint inventory entries remain mandatory.

T017 locally staged inventory read routes require inventory.read and retain the
existing fresh persona/session/OTP/elevation checks. Inventory-only readers receive
stock facts and minimal current-profile authorship, not order IDs/numbers/line
references or order-linked command source references/free text. orders.read gates
those fields and the order_id filter; the latter is denied before existence lookup.
No grant/template, support write boundary or role eligibility is broadened.
