# 01 — No External Dependencies: Outstanding Work Specification

## 1. Summary

**Repository:** `nirzaf/alphatradeportal`  
**Reviewed main:** `509cff17b5450c1f78e2dd39f1724cb141567b3d`  
**Review date:** 29 October 2026  
**Intended path:** `docs/specs/01-NO-EXTERNAL-DEPENDENCIES-OUTSTANDING-WORK.spec.md`  
**Scope:** the 15 Category A parent requirements in the supplied `ALPHATRADECENTRE-FEATURE-REQUIREMENTS-AND-IMPLEMENTATION-CHECKLIST.md:268-286`. Category B and C enhancements are excluded. Their already-existing infrastructure may remain in the application's execution path; this specification does not rebuild it.

> **Execution qualification — read before implementation.** No AlphaTradeCentre checkout was available on this environment's disk. The authenticated GitHub connector supplied the pinned source; a direct Git remote lookup from the container failed because the host could not be resolved. Therefore the requested **disk-only audit was not completed**. Existing-code findings below are confirmed against opened, immutable repository files, not an inspected local worktree. The attachment was read from disk as a requirements source, not as proof of implementation. Precondition P0 requires the executing agent to open and reconcile the actual checkout before making changes. No task may be executed against an unmatched or unread local source file. This is a conditional, pinned-source specification, not a completed disk-verified execution authorization.

The initial inspection used `94e9f46a7ca560e5e7bfab5637ee059ebdf2f78c`. Main advanced first to `ab0db99e1cc2b1271c1f81d66c8ff76f1ea16ff9`, then to `509cff17b5450c1f78e2dd39f1724cb141567b3d`. Both complete compact comparisons were inspected. The last three commits changed release tooling/documentation, a critical-journey test and Nginx image asset copying; they did not change the application modules, component files, model/migration contracts, manifests, lockfiles or source-test ranges cited for these Category A findings. AGENTS.md and the documentation index were reopened at final main. The current task spec is therefore pinned to that final SHA; the unchanged application citations retain their exact line ranges. No current CI or production-success claim is inferred from these commits. The current documentation index references **`docs/IMPLEMENTATION-CHECKLIST.md`**, not the long attachment filename (`docs/README.md:129-143`). Do not recreate the old tracked filename.

**Disposition:** 5 MISSING and 10 PARTIAL parent features. No parent is classified IMPROVABLE without a demonstrated defect or justified extension. Atomic SOUND behavior is listed in the audit table and preserved; it does not receive a rebuild task. No application tests, migrations, package installation, source changes or production operations were executed for this specification.

**Dependency meaning:** “No external dependency” means no new provider account, hosted service, external API credential or account approval. It does not waive database migrations, local package installation, internal permission grants, product decisions or production authorization. Excel parsing requires the small, explicitly proposed local library set in section 8; it is not a Microsoft 365 integration.

**Implementation order:** traceability → location identity → stock ledger and reservation integration → availability → adjustments → counts → physical returns → customer categories → pricing → imports → bulk edits → task delegation → task states → task context → public offline reading. Schema tasks shared by a phase are one release unit; do not deploy an unfinished writer conversion. Independent task work may proceed after its listed dependencies, but deployment must preserve these phase barriers.

**No zero-regression guarantee:** acceptance criteria are executable pass/fail conditions. Existing deployment, migration and authorization compatibility must be proven for the actual implementation candidate, not inferred from this document or historical local test totals.

## 2. Audit Table

“Implemented / SOUND” means the opened source satisfies the stated narrow requirement with no evidenced change needed here; it does not certify unexecuted runtime or production acceptance. “Missing” is scoped to the opened owning model, public composition and client surface, not a claim that every repository byte was executed.

| Feature    | Atomic requirement                                                                   | Status                   | Evidence                                                                                                                                                                                                                                           | Action                                                              |
| ---------- | ------------------------------------------------------------------------------------ | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 01 · G5-06 | Persist order transition, role, reason and time                                      | Implemented / SOUND      | `backend/app/modules/orders/models.py:148-164`; `backend/app/modules/orders/lifecycle.py:295-318`                                                                                                                                                  | Preserve; no replacement history system.                            |
| 01 · G5-06 | Show the responsible person without exposing unrelated account data                  | Partial / PARTIAL        | `backend/app/modules/orders/detail.py:20-108` projects role/reason/time, not a named operator; `admin-frontend/src/api/adminOrderDetail.ts:1-5` uses the shared order projection.                                                                  | T002–T003, T005. Separate admin projection.                         |
| 01 · G5-06 | Append private operational notes with accountable authorship                         | Missing / PARTIAL parent | `backend/app/modules/orders/schemas.py:100-149` contains shared order notes/history, not an admin-only notes command; `backend/app/modules/orders/admin_router.py:145-240` has list/detail.                                                        | T002, T004–T005. Do not repurpose buyer notes.                      |
| 02 · G3-02 | Warehouse/zone/floor/bin identity, hierarchy and active state                        | Missing / MISSING        | `backend/app/modules/inventory/models.py:1-21` contains only StockAdjustment; `backend/app/model_registry.py:1-97`; `backend/app/main.py:135-169` has no location entry point.                                                                     | T006–T008.                                                          |
| 02 · G3-02 | Trace balances to real or explicitly unallocated locations                           | Missing / MISSING        | `backend/app/modules/catalog/models.py:66-103` stores product totals only.                                                                                                                                                                         | T009–T011, T017–T018.                                               |
| 03 · G3-03 | Maintain atomic product reservations and shipped deductions                          | Implemented / SOUND      | `backend/app/modules/inventory/services.py:336-444`; `backend/tests/test_inventory_lifecycle.py:52-119`                                                                                                                                            | Preserve semantics while adding location/ledger effects.            |
| 03 · G3-03 | Persist receipt, reservation, release, transfer, pick, dispatch and correction facts | Missing / MISSING        | `backend/app/modules/inventory/services.py:361-444` changes counters and emits logs; `backend/app/modules/inventory/models.py:1-21` is not a general movement ledger.                                                                              | T009–T015.                                                          |
| 04 · G3-01 | Expose on-hand/reserved and conditional exact buyer stock                            | Implemented / SOUND      | `backend/app/modules/catalog/models.py:66-103`; `backend/app/modules/catalog/products_router.py:185-245`                                                                                                                                           | Preserve existing visibility permission.                            |
| 04 · G3-01 | Exclude non-sellable stock consistently from availability                            | Partial / PARTIAL        | `backend/app/modules/catalog/models.py:101-103`; `backend/app/modules/buyers/features_router.py:30-94`; `backend/app/modules/reporting/portal_router.py:209-240` use stock minus reserved.                                                         | T009, T016–T018.                                                    |
| 05 · G3-04 | Protect product edits with permissions, version preconditions and audit              | Implemented / SOUND      | `backend/app/modules/catalog/products_router.py:1446-1566`; `backend/app/modules/catalog/access.py:10-65`                                                                                                                                          | Preserve; change only stock-write ownership.                        |
| 05 · G3-04 | Require reasoned inventory corrections and independent approval                      | Partial / PARTIAL        | `backend/app/modules/inventory/models.py:8-21`; `backend/app/modules/catalog/products_router.py:1526-1552` uses product projection writes rather than an adjustment command.                                                                       | T015, T019–T021.                                                    |
| 06 · G3-08 | Count sessions, baseline versions, variance and atomic reconciliation                | Partial / PARTIAL        | `backend/app/modules/inventory/models.py:1-21`; `backend/app/modules/inventory/services.py:336-539` has order effects, not cycle-count state.                                                                                                      | T022–T025.                                                          |
| 07 · G5-01 | Preserve guarded delivery/cancellation and reservation ownership                     | Implemented / SOUND      | `backend/app/modules/orders/lifecycle.py:168-318`; `backend/tests/test_inventory_lifecycle.py:69-119`                                                                                                                                              | No replacement order state machine.                                 |
| 07 · G5-01 | Receive, quarantine, inspect, restock or write off returned goods                    | Partial / PARTIAL        | `backend/app/modules/orders/claims_router.py:583-650` resolves claims and notifications without physical receipt; `backend/app/modules/orders/models.py:291-320` defines report-only reductions separately.                                        | T026–T030.                                                          |
| 08 · G4-02 | Retain free-text business type and staff sales attribution                           | Implemented / SOUND      | `backend/app/modules/buyers/models.py:75-103`                                                                                                                                                                                                      | Do not reinterpret these fields as a pricing tier.                  |
| 08 · G4-02 | Approved commercial categories and versioned buyer assignments                       | Partial / PARTIAL        | `backend/app/modules/buyers/models.py:39-103`; `backend/app/modules/catalog/models.py:28-103` lack the requested category assignment model.                                                                                                        | T031–T034.                                                          |
| 09 · G4-03 | Resolve base and scheduled offers with explicit UTC windows                          | Implemented / SOUND      | `backend/app/modules/catalog/pricing.py:10-67`                                                                                                                                                                                                     | Preserve as inputs to contextual pricing.                           |
| 09 · G4-03 | Apply buyer/category quantity bands consistently                                     | Partial / PARTIAL        | `backend/app/modules/catalog/pricing.py:34-48` has no buyer/quantity context; `backend/app/modules/catalog/service.py:585-655,755-815`; `buyers-frontend/src/components/catalog/CartDrawer.tsx:260-340` quotes product details without quantities. | T035–T040.                                                          |
| 10 · G4-06 | Validate and atomically apply JSON product batches                                   | Implemented / SOUND      | `backend/app/modules/catalog/products_router.py:1971-2017,2240-2476`; `backend/app/modules/catalog/router.py:156-220` delegates compatibility writes.                                                                                              | Reuse validation and mutation ownership.                            |
| 10 · G4-06 | Parse CSV/XLSX, map columns, preview and replay safely                               | Partial / PARTIAL        | `backend/app/modules/catalog/products_router.py:1971-2006` accepts JSON products; `backend/requirements.in:1-19` declares no spreadsheet parser.                                                                                                   | T041–T046.                                                          |
| 11 · G4-07 | Preview only intended field changes and retain per-row outcomes                      | Partial / PARTIAL        | `backend/app/modules/catalog/products_router.py:2240-2476` supports projections and aggregate audit, but not an immutable reviewed edit plan.                                                                                                      | T043, T047–T049.                                                    |
| 11 · G4-07 | Prevent catalog bulk operations from bypassing inventory policy                      | Partial / PARTIAL        | `backend/app/modules/catalog/products_router.py:2110-2160,2345-2375`; `backend/app/modules/catalog/router.py:156-205` forward stock fields.                                                                                                        | T015, T045, T048–T049.                                              |
| 12 · G6-01 | Assign internal tasks to eligible staff with due dates and priorities                | Missing / MISSING        | `backend/app/model_registry.py:1-97`; `backend/app/main.py:135-169`; `admin-frontend/src/components/dashboard/adminDashboardQuery.ts:1-24` do not compose an internal-task model/route/section.                                                    | T050–T052.                                                          |
| 13 · G6-03 | Enforce versioned task state transitions and accountable history                     | Missing / MISSING        | Same explicit composition boundaries: `backend/app/model_registry.py:1-97`; `backend/app/main.py:135-169`.                                                                                                                                         | T053–T054.                                                          |
| 14 · G6-02 | Link tasks to authorized orders/products/locations                                   | Missing / MISSING        | `backend/app/model_registry.py:1-97`; `admin-frontend/src/components/dashboard/adminDashboardQuery.ts:37-70` has business selectors but no task links.                                                                                             | T055–T057.                                                          |
| 15 · G8-02 | Cache static assets and block unsafe offline business actions                        | Implemented / SOUND      | `buyers-frontend/vite.config.ts:46-60`; `packages/shared/src/pwa/PwaBoundary.tsx:183-205,279-313`                                                                                                                                                  | Preserve static service-worker allowlist and revalidation boundary. |
| 15 · G8-02 | Show an approved non-sensitive read view while offline                               | Partial / PARTIAL        | `packages/shared/src/pwa/PwaBoundary.tsx:279-313` shows connection controls while hiding application content; public delivery text is available at `backend/app/modules/administration/business_content_router.py:39-87`.                          | T058–T059. Public delivery guide only.                              |

## 3. Confirmed Findings

**CONFIRMED refers to pinned repository source; local-worktree equivalence remains P0.**

- **F01 — Admin history lacks a named-operator projection.** The shared history response omits actor identity. Adding private notes or staff identity to it would change the buyer-visible contract. Add an admin-owned read model instead (`backend/app/modules/orders/detail.py:20-108`; `backend/app/modules/orders/schemas.py:100-149`).
- **F02 — Existing inventory semantics are product-level and concurrency-sensitive.** Product constraints prohibit negative stock/reservations; stock mutations lock products in sorted ID order. Dispatch clears the full reservation but deducts shipped units; cancellation releases reservations. Location work must preserve those semantics (`backend/app/modules/catalog/models.py:28-38,66-103`; `backend/app/modules/inventory/services.py:361-444`; `backend/app/modules/orders/lifecycle.py:222-269`).
- **F03 — Non-sellable stock has no separate quantity.** Draft normalization and reporting contain their own available-stock expressions; changing the Product property alone would leave inconsistent consumers (`backend/app/modules/buyers/features_router.py:30-94`; `backend/app/modules/reporting/portal_router.py:209-240`; `backend/app/modules/catalog/service.py:480-550`).
- **F04 — Catalog writes are alternate stock entry points.** Canonical PATCH and JSON bulk operations assign product fields; the compatibility endpoint delegates bulk execution. They must be fenced or routed through the new inventory owner, not left as a bypass (`backend/app/modules/catalog/products_router.py:1446-1566,2240-2476`; `backend/app/modules/catalog/router.py:156-220`).
- **F05 — Claim resolution is not physical stock receipt.** Approval currently changes claim state, audit and notifications; it does not receive or inspect goods. Report-only sales reductions are a distinct model (`backend/app/modules/orders/claims_router.py:583-650`; `backend/app/modules/orders/models.py:291-320`).
- **F06 — Price context is absent end to end.** The resolver takes only product and time. Catalog sorting/cursors use the global effective price; checkout review requests individual products without quantity context (`backend/app/modules/catalog/pricing.py:34-67`; `backend/app/modules/catalog/service.py:553-582,755-815`; `buyers-frontend/src/components/catalog/CartDrawer.tsx:260-340`).
- **F07 — Atomic JSON bulk write is reusable, not a completed file import.** There is a 5,000-row request cap, duplicate-SKU validation and field authorization. A reviewed, persistent file plan is a new requirement, not a reason to replace the existing writer (`backend/app/modules/catalog/products_router.py:1971-2055,2240-2476`).
- **F08 — The modular dependency graph is explicit.** Catalog has no feature imports; inventory imports catalog; orders can use buyers/catalog/inventory; administration can coordinate these domains. Do not introduce catalog→inventory→catalog or catalog→buyers→catalog cycles (`backend/tests/test_architecture.py:14-32`). Composition-root registered callbacks already exist for cross-domain intents (`backend/app/platform/notification_hooks.py:1-34`).
- **F09 — New permission codes require two authorities to change together.** Python has a finite registry; migration 060 installs its SQL evaluator, keeps new grants unassigned and declares old-binary incompatibility (`backend/app/platform/auth/permissions.py:1-213`; `backend/app/migrations/versions/060_sales_reporting_targets.py:1-24`). Do not edit the frozen migration.
- **F10 — Current writes have a commit-before-response owner.** Use that boundary, with audit in the same transaction. The audit writer substitutes the support operator when support identity is present (`backend/app/platform/database/database.py:175-214`; `backend/app/platform/observability/audit.py:37-75`).
- **F11 — Inventory/pricing scope conflicts remain explicit.** Canonical product scope excludes multi-location inventory and tiered/advanced pricing. The requested specification is a proposed scope expansion; it is not evidence that production acceptance has occurred (`docs/PROJECT_FEATURES.md:129-135`).
- **F12 — A public offline view is possible without caching private APIs.** The public business-content route exposes delivery facts without admin authentication. Its full payload includes unrelated banner/finance fields; cache only the selected whitelist in T058 (`backend/app/modules/administration/business_content_router.py:39-87`).

## 4. Open Questions / Hypotheses

No implementation task is justified by an unconfirmed defect hypothesis. The following seven questions concern environment equivalence, business approval or missing operational facts. Defaults make local implementation deterministic; a release gate is not waived by choosing a default.

| ID    | Open question                                                                          | Recommended default for the agent                                                                                                                                                                                                | Impact / closure condition                                                                                                                                        |
| ----- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OQ-01 | Does the executing disk checkout match the audited source, including uncommitted work? | P0: inspect disk, fetch without reset, record HEAD/origin/main/diff, reopen all affected files and compare against this SHA. Do not apply tasks blindly to drift.                                                                | All execution is conditional on disk reconciliation. Preserve peer edits; update this spec's evidence when behavior changed.                                      |
| OQ-02 | Has the canonical exclusion of locations and tiers been superseded?                    | Treat this request as authorization to specify, not deploy, the expansion. Use the bounded location and pricing contracts here for local development.                                                                            | Product-owner approval is required before changing canonical release scope or enabling these capabilities in production. Other phases need not wait.              |
| OQ-03 | What are the actual physical opening allocations and legacy unit facts?                | Preserve numeric product counters in an explicitly virtual UNALLOCATED bin; never invent real bins, missing delivered quantities or unit conversions. Refuse a mismatched reservation backfill.                                  | Physical allocation/count acceptance is operational input. An unknown historical return unit is blocked, not guessed.                                             |
| OQ-04 | Which customer/quantity/offer price wins?                                              | Lowest eligible price; one non-stacked winner. Resolve each target's highest eligible quantity band first. Tie order: buyer rule, category rule, active offer, base.                                                             | Fixtures and implementation use this default. Obtain business acceptance before granting production pricing-management access.                                    |
| OQ-05 | Is independent stock approval feasible for the operator team?                          | Every correction/count application requires an active, authorized approver different from its proposer/counter. No Super Admin self-approval exception. Ordinary documented receipts/transfers do not require a second approval. | Until two authorized people are available, proposals remain unapplied. Do not add a silent bypass for small teams.                                                |
| OQ-06 | Which read content may be retained offline?                                            | Buyer portal public delivery/pickup guide only; whitelist in T058, 24-hour TTL, no prices, orders, reports, personal contacts or account-specific fields.                                                                        | Security/product acceptance is required for that whitelist. Private offline catalogs or reports need a separate specification.                                    |
| OQ-07 | Does “no external dependencies” allow a local XLSX parser?                             | Yes, consistent with the supplied checklist's dependency definition. Add only openpyxl 3.1.5, defusedxml 0.7.1 and its pinned et-xmlfile 2.0.0 dependency.                                                                       | No Microsoft account/API is needed. If policy forbids new local packages, defer XLSX explicitly; do not mark the full import requirement complete with CSV alone. |

**Hypotheses not promoted into tasks:** current production migration state, current external-provider readiness, all-device PWA compatibility, runtime latency, historical stock accuracy and the latest release run's success. None was established by this audit.

## 5. Verified Preconditions

### P0 — On-disk evidence gate (not yet satisfied in this environment)

The implementing agent must run read-only `git status --short --branch`, `git rev-parse HEAD`, `git rev-parse origin/main`, and `git diff --name-only`; fetch the remote without changing the working tree if needed. Reopen `AGENTS.md`, `docs/README.md`, each affected runtime file and both lockfiles. Compare the pinned snapshot with the actual disk version. If relevant implementation already satisfies a task, mark it SOUND/SKIP with disk `path:line` evidence; do not duplicate it. If a file differs, adapt the specification before implementing that task. No reset, stash, branch switch that discards changes, commit, push, deployment or production migration is authorized by this artifact.

### P1 — Existing conventions verified from source

| Boundary              | Established convention / requirement                                                                                                                       | Evidence                                                                                                                                                                                                                      |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend composition   | Register router entry points in the composition root and models in model discovery.                                                                        | `backend/app/main.py:135-169`; `backend/app/model_registry.py:1-97`                                                                                                                                                           |
| Module boundaries     | Public facades and exact export allowlists; no feature dependency cycles.                                                                                  | `backend/tests/test_architecture.py:14-213`; `backend/app/modules/inventory/public.py:1-23`; `backend/app/modules/catalog/public.py:1-58`                                                                                     |
| Transaction ownership | AsyncSession; function-scoped commit-before-response for successful mutations; rollback on errors.                                                         | `backend/app/platform/database/database.py:175-214`                                                                                                                                                                           |
| Authorization         | Finite permission registry, live session/OTP/elevation, request inventory and policy lock before business locks.                                           | `backend/app/platform/auth/policy.py:15-55`; `backend/app/platform/auth/route_policy.py:13-77`                                                                                                                                |
| Audit                 | Redacted, same-transaction business audit; support actor attribution.                                                                                      | `backend/app/platform/observability/audit.py:18-75`                                                                                                                                                                           |
| UI routing            | Admin section/query state is URL-authoritative; owning clients use the shared request layer.                                                               | `admin-frontend/src/components/dashboard/adminDashboardQuery.ts:1-90`; `admin-frontend/src/api/adminOrderDetail.ts:1-82`                                                                                                      |
| UI shell              | Lazy feature sections and shared controls exist.                                                                                                           | `admin-frontend/src/components/dashboard/AdminDashboard.tsx:1-120`                                                                                                                                                            |
| Localization          | Buyer/Admin English/Tamil/Sinhala parity; actual dictionary modules export en/ta/si and translations.ts aggregates them. Super Admin remains English-only. | `AGENTS.md:156-165`; `packages/shared/src/i18n/translations.ts:1-5`; `packages/shared/src/i18n/translations/en.ts:1-12`; `packages/shared/src/i18n/translations/ta.ts:1-8`; `packages/shared/src/i18n/translations/si.ts:1-8` |
| Test data             | Integration setup seeds real database users, sessions, roles and product data; default grants are explicit.                                                | `backend/tests/integration/conftest.py:1-160`                                                                                                                                                                                 |
| Migration head        | 060 follows 059 and is recovery-controlled; do not rewrite either.                                                                                         | `backend/app/migrations/versions/060_sales_reporting_targets.py:10-24`                                                                                                                                                        |
| Documentation         | Use the current shortened checklist path and index tracked Markdown.                                                                                       | `docs/README.md:125-147`                                                                                                                                                                                                      |
| Commands              | Use existing root gates, not invented service scripts.                                                                                                     | `package.json:22-103`                                                                                                                                                                                                         |

### P2 — Release-entry conditions

Before a phase is deployed, its required grants must be explicitly assigned by an authorized operator; its migration, source and rollback compatibility must match; its named tests must pass on the actual candidate. Existing implementations are not reclassified as missing merely because a deployment is unverified. The “Release Gate failed” statement from the earlier checklist is historical evidence, not automatically the status of the newer reviewed main.

## 6. Tasks

> **Current local status — 30 October 2026:** Each task below records implementation
> evidence against the current checkout. “Completed locally” means the task has
> implementation and scoped recorded verification, not that its release or every
> acceptance variant is approved. Tasks with a follow-up remain open until the
> current changes and their full acceptance criteria are verified. T062 is pending.
> The [implementation register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register)
> owns dated test results and operational blockers. The original audit and proposed
> contracts below remain historical baseline material.

### 6.1 Normative shared implementation contracts — all NEW behavior unless cited

**Contracts apply to every task by identifier. They are specifications, not claims that these APIs or schemas already exist. NEW/MODIFY refers to the audited baseline; a NEW file mentioned in a later task is extended after its creating task. No existing route or library API is implied by a NEW contract.**

**C01 — Wire values and errors.** Existing endpoints retain their current contracts. New identifiers use positive PostgreSQL bigint internally and canonical decimal strings on new response bodies; path IDs are positive decimal text, rejected above 9223372036854775807. New request reference IDs accept canonical decimal strings, never booleans or floats. Quantities are strict integers 0…2147483647, with positive-only fields noted below. SignedQuantity is a strict integer −2147483647…2147483647; it is used only for explicit deltas, never IDs or positive-only quantities. Money is a finite base-10 string with at most two fractional digits and at most 12 integer digits; encode responses with exactly two fractional digits. New request models use `extra='forbid'`. UUID operation IDs use the standard canonical lowercase form. Text is trimmed, plain text, length-bounded; reject NUL. Datetimes must be timezone-aware; persist UTC. New errors use `HTTPException(status_code, detail={"code": CODE, "field": optional_field, "row": optional_1_based_row})` without input values or database/provider messages. Common codes: 422 INPUT_INVALID, 403 INSUFFICIENT_PERMISSION, 404 RESOURCE_NOT_FOUND, 409 VERSION_CONFLICT, 409 OPERATION_CONFLICT, 409 INVALID_TRANSITION. Keep existing auth/session errors unchanged.

**C02 — Mutation transaction and replay.** Check active identity, current role, prerequisites, live session and support prohibition before replay or mutation. Acquire the existing shared policy lock; refresh authority after waiting. Acquire domain locks in C03 order. For commands with an operation_id field, lock the actor-bound operation UUID, verify the canonical request hash, then either return the original successful result or execute once. Version-only PATCH/record requests use optimistic concurrency and require a fresh read after an ambiguous result; do not invent UUID replay guarantees for them. An operation ID reused by another actor or with different semantic input returns 409 OPERATION_CONFLICT without another actor's response. Canonical hash includes resource IDs, version and normalized action fields; excludes transport request ID. A database/audit failure rolls back business rows, ledger, operation record and success audit. Domain services flush but never commit. The route commits before success bytes. No provider/network I/O inside business transactions. Reads do not create repair/backfill records.

**C03 — Lock order.** Policy lock → domain operation UUID advisory lock → pricing fence when needed → buyer row when needed → ascending order IDs → claim/return/count/adjustment/task header → category/location master locks → ascending product IDs → ascending `(product_id, location_id)` balances → reservation allocations/line rows. Do not acquire an earlier lock after a later one. NEW pricing advisory key is 6401042902, distinct from the opened policy fence; verify that key remains unused during P0. Price rule/assignment/catalog-price writes take exclusive pricing fence before buyer/category/product locks; contextual checkout takes shared pricing fence before its buyer/order/product locks. Pure location writes lock the warehouse ancestor and target parent before the target node. Inventory transfer of free stock needs no order lock. Movement of reserved/picked stock must go through the order-owned command, locking that order first. Counts and adjustments never change reservations.

**C04 — Read and UI safety.** Backend predicates govern row and field access. New list defaults: 25 rows, maximum 100; deterministic sort with ID tie-break; reject invalid filters rather than silently broadening scope. No per-row user/product/location SELECT loop. Minimal person projection is ID, display name and status; never return email, phone, auth identity, sessions or credentials for a picker. On principal/permission loss, remove new feature data and abort pending reads; do not keep denied cached results visible. Use existing shared controls and owning API clients. Every new Buyer/Admin label, error and state has English/Tamil/Sinhala entries. Keyboard Escape/focus restoration, 44px targets, visible pending/error state and 360px layout are acceptance requirements. Do not add inline raw fetch or HTML rendering.

**C05 — Internal capability set.** Add only the following codes; all are `new_capability=true` and absent from immutable default grants. Existing capabilities retain their meaning. SQL evaluator and Python registry must be equivalent.

| NEW code                   | Persona ceiling      | Required existing/new codes       | Use                                                                         |
| -------------------------- | -------------------- | --------------------------------- | --------------------------------------------------------------------------- |
| inventory.locations.manage | admin, catalog_staff | inventory.read                    | Location master changes.                                                    |
| inventory.count            | admin, catalog_staff | inventory.read                    | Create and submit counts.                                                   |
| inventory.approve          | admin                | inventory.read                    | Apply/reject another person's adjustment/count; inspect return disposition. |
| customer.categories.manage | admin                | buyers.read                       | Commercial category definitions and buyer assignments.                      |
| pricing.rules.manage       | admin                | catalog.prices.write, buyers.read | Buyer/category price rules.                                                 |
| tasks.read                 | admin, catalog_staff | none                              | Own assigned tasks, or all tasks when tasks.manage is effective.            |
| tasks.update               | admin, catalog_staff | tasks.read                        | Own allowed task transitions.                                               |
| tasks.manage               | admin                | tasks.read, tasks.update          | Create, assign, edit, reopen and link tasks.                                |

Existing `inventory.adjust` authorizes documented receipts/transfers and adjustment proposals, `inventory.read` authorizes new stock reads, `orders.read` authorizes admin order activity/return reads, and `orders.manage` plus `inventory.adjust` authorizes physical return receipt and order picking. New sensitive writes reject support sessions using the existing request-inventory support prohibition; read paths retain the effective supported user's scope. Super Admin still requires existing live elevation and cannot self-approve inventory.

**C06 — Inventory unit and conservation contract.** Physical balances remain in the product's selling-unit basis, not an automatic conversion to pieces. Snapshot `(price_unit, pieces_per_unit, custom_unit_label, inventory_unit_version)` on each movement. For each initialized product:
`stock = sum(balance.on_hand)`;
`reserved_stock = sum(balance.reserved) = sum(open allocation.quantity)`;
`non_sellable_stock = sum(balance.non_sellable)`;
`available_stock = stock - reserved_stock - non_sellable_stock`;
`sum(balance.picked) = sum(allocation.picked_quantity)`.
Every balance satisfies `on_hand >= reserved + non_sellable`, `reserved >= picked >= 0`. A transfer has zero product-total effect. A receipt increases on-hand; quarantine receipt increases on-hand and non-sellable equally; restock decreases non-sellable only; write-off decreases on-hand and non-sellable equally. Reservations change reserved only. Dispatch reduces on-hand by shipped quantity and releases the complete order allocation, including unshipped quantities. No count/adjustment may consume reserved units.

Changing the selling-unit composition requires all balances/reservations/picks to be zero; increment inventory_unit_version and retain historical movement basis. Active contextual price rules must be archived first. Historical returns with a different/unknown basis fail with 409 RETURN_UNIT_BASIS_MISMATCH or FULFILLMENT_UNKNOWN; do not invent a conversion.

**C07 — Inventory activation.** Introduce no new external configuration or generic feature-flag subsystem. Respect existing `enable_inventory` behavior (`backend/app/modules/orders/lifecycle.py:222-269`). NEW ledger readiness is persisted per product. Existing reservation-owning orders remain responsible for release even when the runtime inventory flag changes. New inventory commands require tracking enabled. Before all product/order writers are converted and the opening invariant checks pass, do not activate location stock writes. Never run an old counter-only binary concurrently with the new ledger writer.

**C08 — Request schemas.** These names are NEW definitions, placed in each task's named owning schema file. A `Versioned` command adds `expected_version:int>0`; an `Operation` adds `operation_id:UUID`. `reason` is 10…500 characters when specified. Arrays are deduplicated only when order has no business meaning; duplicate command lines otherwise return 422 DUPLICATE_LINE. Normalized UUID retries must preserve the same body after uncertain responses; UI must not automatically retry POST or rotate UUIDs.

- `NoteCreate(Operation)`: `body:str[1..2000]`.
- `LocationCreate(Operation)`: `kind:warehouse|zone|floor|bin`, `parent_id:ID|null`, `code:str[1..40]` uppercase `[A-Z0-9_-]`, `name:str[1..120]`, `localized:{ta?:str[1..120],si?:str[1..120]}`. Warehouse alone has null parent.
- `LocationPatch(Versioned)`: optional name/localized/active; no parent/kind/code/system-bucket changes. Empty patch is invalid.
- `ReceiptCreate(Operation)`: `product_id`, `location_id`, `quantity:int>0`, `non_sellable:bool`, `expected_balance_version:int>=0` (0 means absent), `reason`, `reference:str[1..120]`. No client cost or sales fields.
- `TransferCreate(Operation)`: `product_id`, `from_location_id`, `to_location_id`, `quantity:int>0`, `stock_state:sellable|non_sellable`, both expected balance versions, reason.
- `PickCreate(Operation)`: `order_item_id`, `from_location_id`, `to_location_id`, quantity, `expected_inventory_effect_version:int>=0`, reason. An order-owned `action:pick|unpick|relocate` determines picked-state effects.
- `AdjustmentCreate(Operation)`: reason_code `damage|audit_correction|restock|write_off|other`, reason, 1…100 unique lines `{product_id,location_id,delta_on_hand:int,delta_non_sellable:int,expected_balance_version}`; no reservation/picked deltas.
- `Approval(Versioned,Operation)`: `decision:apply|reject`, reason. Apply cannot be self-approved.
- `CountCreate(Operation)`: `location_id`, 1…500 distinct product IDs, reason. `CountRecord(Versioned)`: 1…500 lines `{product_id,counted_sellable:int>=0,counted_non_sellable:int>=0}`. `CountSubmit(Versioned)`: reason. `CountApply(Approval)` uses server-calculated deltas only.
- `ReturnAuthorize(Operation)`: claim_id, 1…100 unique `{claim_item_id,quantity:int>0}`, reason. `ReturnReceive(Versioned,Operation)`: 1…100 `{return_line_id,location_id,quantity:int>0}`, reason/reference. `ReturnInspect(Versioned,Operation)`: receipt_line_id, restock_quantity:int>=0, write_off_quantity:int>=0, reason; sum must be positive. `ReturnClose(Versioned,Operation)`: `waive_unreceived:bool=false`, reason.
- `CustomerCategoryCreate(Operation)`: code `[A-Z0-9_-]` length1…30, name1…80, localized ta/si names1…80. `CustomerCategoryPatch(Versioned)`: optional name/localized/active. `BuyerCategoryPut(Operation)`: category_id nullable, expected_version:int>=0 (0 only when no assignment row exists), reason.
- `PriceRuleCreate(Operation)`: product_id; exactly one of buyer_id/customer_category_id; min_quantity:int>0; unit_price:Money>0; currency literal LKR; reason. `PriceRulePatch(Versioned)`: optional unit_price/active, reason; target/product/min_quantity immutable. New threshold means a separate rule.
- `PriceQuoteIn`: 1…100 items `{product_id,quantity:int>0}`; reject unknown fields and any buyer/category selector. Aggregate duplicate product IDs before band selection and return one row per input product ID after normalization.
- `PlanCommit(Operation)`: `plan_hash:str[64 lowercase hex]`.
- `TaskCreate(Operation)`: title1…160, description0…2000, assignee_id, priority low|normal|high, due_at nullable UTC instant, reason. `TaskPatch(Versioned)`: optional title/description/priority/due_at/assignee_id, reason. Omitted due_at preserves; null clears.
- `TaskTransition(Versioned,Operation)`: to_status pending|in_progress|blocked|completed, reason. Block/reopen requires nonempty reason.
- `TaskContextPut(Versioned,Operation)`: optional nullable order_id/product_id/location_id; one slot per type; reason. Omitted slot preserves, null removes. Result may be empty.

**C09 — Named response schemas.** NEW responses use IDs as strings, UTC ISO timestamps and page metadata. Mutation results include `operation_id`, `replayed`, resource `id`, `version` when versioned, and committed status. `InventoryResult` includes command ID and affected product/location balances; `ActivityRow` includes typed source ID, time, action, actor/operator minimal projection, actor-name provenance (`captured|current_profile|unknown`) and plaintext reason/note; `PricingSnapshotV2` includes regular/effective/comparison prices, priced quantity, source (`base|offer|category_rule|buyer_rule`), nullable winning rule ID/version, pricing revision and selling-unit snapshot. Never return competing buyers' rule data. `TaskOut` includes task fields and only currently authorized context details. Unavailable referenced context is represented by `restricted:true` without ID/name/link.

**C10 — Test fixture contract.** Use fictional operator A, independent operator B, buyer X, buyer Y and Catalog Staff S. Product P starts on-hand20/reserved 0/non-sellable0 at BIN-A with selling unit 12pc. Unless a test overrides it, tracking is enabled and grants are explicit. Unknown historical facts are null, never synthesized. Use real PostgreSQL transactions for row-lock, uniqueness, rollback and migration tests. Existing integration resets seed direct product rows (`backend/tests/integration/conftest.py:125-160`); extend that fixture to initialize the new ledger through its test-safe initializer, not by bypassing auth on endpoints.

### 6.2 Execution index

| Order | Parent feature                             | State   | Implementation tasks            |
| ----- | ------------------------------------------ | ------- | ------------------------------- |
| 01    | G5-06 — Order traceability                 | PARTIAL | T002–T005                       |
| 02    | G3-02 — Physical location hierarchy        | MISSING | T006–T008, T009–T011, T017–T018 |
| 03    | G3-03 — Stock movement records             | MISSING | T009–T015                       |
| 04    | G3-01 — Inventory visibility               | PARTIAL | T009, T016–T018                 |
| 05    | G3-04 — Stock adjustment tool              | PARTIAL | T015, T019–T021                 |
| 06    | G3-08 — Reconciliation and audit           | PARTIAL | T022–T025                       |
| 07    | G5-01 — Order lifecycle / physical returns | PARTIAL | T026–T030                       |
| 08    | G4-02 — Customer categories                | PARTIAL | T031–T034                       |
| 09    | G4-03 — Tiered pricing rules               | PARTIAL | T035–T040                       |
| 10    | G4-06 — Bulk product imports               | PARTIAL | T041–T046                       |
| 11    | G4-07 — Controlled bulk edits              | PARTIAL | T043, T047–T049                 |
| 12    | G6-01 — Task delegation                    | MISSING | T050–T052                       |
| 13    | G6-03 — Task status tracking               | MISSING | T053–T054                       |
| 14    | G6-02 — Business context links             | MISSING | T055–T057                       |
| 15    | G8-02 — Offline-friendly read experience   | PARTIAL | T058–T059                       |

T001 is the shared prerequisite; T060–T062 integrate and verify only this selected scope. Each task's cited source describes its current state; C01–C10 and D01–D08 define required NEW behavior. No execution follows from a hypothesis or a historical checkbox.

### T001 — Register the selected internal capabilities without broadening defaults

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/platform/auth/permissions.py`, `backend/tests/test_internal_capabilities.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-02/G3-04/G3-08/G4-02/G4-03/G6-01/G6-03/G6-02  
**Dependencies:** P0 and the applicable OQ approval/default only  
**Risk:** H — authorization registry parity and default access

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY `backend/app/platform/auth/permissions.py` (`REGISTRY_VERSION`, `PERMISSIONS`).
NEW `backend/app/migrations/versions/061_internal_capabilities.py` (`upgrade`, `downgrade`).
MODIFY `backend/app/platform/auth/route_inventory.json` only as individual routes are added.
NEW `backend/tests/test_internal_capabilities.py` and `backend/tests/integration/test_internal_capabilities.py`.

**Current behavior / confirmed source:** `backend/app/platform/auth/permissions.py:1-120`; `backend/app/platform/auth/policy.py:15-55`; `backend/app/platform/auth/route_policy.py:13-77`; `backend/app/migrations/versions/060_sales_reporting_targets.py:1-24`.

**Required contract, validation, edge cases, failures and security**

Implement C05 exactly, bump registry version to 3 and retain every existing grant/prerequisite. Migration 061 must install a frozen SQL evaluator with the existing registry plus C05; never import the mutable Python registry from a migration. No role, override or default grant is inserted. Declare authorization incompatibility and recovery requirements; do not provide a downgrade that removes codes while rows still contain them. Existing Super Admin elevation and support restrictions remain separate. Each later new route must get an exact method/path entry with its prerequisite codes; no permissive prefix policy. Pure evaluator signature remains unchanged. No external configuration or HTTP endpoint is added in this task.

**Required tests — named path above; inputs and expected outputs**

`test_internal_capabilities_do_not_change_default_grants`: old defaults byte-for-byte equivalent sets and eight new codes absent.
`test_internal_sql_python_policy_parity`: real migrated PG, each persona × new code × allow/deny/prerequisite removal; identical validity/effective sets.
`test_unclassified_internal_route_fails_closed`: unlisted method/path returns existing 503 policy error, not success.
`test_catalog_staff_cannot_receive_admin_only_internal_grants`: four admin-only additions rejected, including indirect assignment.

**Binary acceptance:** New capabilities and prerequisites are identical in both evaluators; unchanged defaults confer none of them; denied new actions produce no mutation.

### T002 — Add future actor snapshots and private order-note persistence

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/orders/models.py`, `backend/tests/integration/test_internal_order_activity.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G5-06  
**Dependencies:** T001  
**Risk:** M — buyer/admin privacy boundary

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY `backend/app/modules/orders/models.py` (`OrderStatusHistory`).
NEW `backend/app/modules/orders/activity_models.py` (`OrderOperationalNote`).
NEW `backend/app/migrations/versions/062_order_activity.py` (`upgrade`).
MODIFY `backend/app/model_registry.py` (model imports / `__all__`).
NEW `backend/tests/integration/test_internal_order_activity.py`.

**Current behavior / confirmed source:** `backend/app/modules/orders/models.py:148-164`; `backend/app/modules/orders/detail.py:20-108`; `backend/app/model_registry.py:1-97`.

**Required contract, validation, edge cases, failures and security**

Apply D02: nullable name/operator snapshots on existing history; a separate append-only note table with operation UUID, request hash and actor. Do not backfill historical display names as captured names. Add only the future snapshot columns to `OrderStatusHistory`; old responses stay valid and buyer notes remain unchanged. Index order/time/id for notes and history reads. Deleting a user must not erase recorded authorship; existing nullable historic actor IDs can resolve as unknown. No edit/delete note route exists. Define note body 1…2000 characters and operation replay uniqueness in the database.

**Required tests — named path above; inputs and expected outputs**

`test_order_activity_upgrade_preserves_existing_history`: seed two old rows, upgrade; original values/IDs unchanged, new snapshots null.
`test_note_operation_and_order_constraints`: duplicate UUID fails; invalid order fails; whitespace-only/overlength note is rejected before insert.
`test_notes_are_not_in_shared_order_projection`: buyer detail JSON has no notes collection or operator fields.

**Binary acceptance:** Old order history and buyer notes survive unchanged; new private notes cannot enter the shared buyer contract.

### T003 — Capture accountable operators and expose an admin-only activity projection

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/orders/lifecycle.py`, `backend/tests/integration/test_internal_order_activity.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G5-06  
**Dependencies:** T002  
**Risk:** M — identity provenance and pagination

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY `backend/app/modules/orders/lifecycle.py` (`transition_order_lifecycle`) and `backend/app/modules/orders/router.py` (`create_order` history append).
NEW `backend/app/modules/orders/activity_schemas.py` (`ActivityRow`, `ActivityPage`) and `backend/app/modules/orders/activity_service.py` (`read_order_activity`, `history_actor_snapshot`).
NEW `backend/app/modules/orders/activity_router.py` (`get_order_activity`).
MODIFY `backend/app/main.py` and `backend/app/platform/auth/route_inventory.json`.
NEW `backend/tests/integration/test_internal_order_activity.py` (projection cases).

**Current behavior / confirmed source:** `backend/app/modules/orders/lifecycle.py:295-318`; `backend/app/modules/orders/router.py:375-405`; `backend/app/platform/observability/audit.py:37-75`; `backend/app/modules/orders/detail.py:78-108`.

**Required contract, validation, edge cases, failures and security**

NEW signature `async read_order_activity(db: AsyncSession, order_id: int, actor: AuthenticatedUser, *, page: int=1, limit: int=25) -> ActivityPage`.
NEW GET `/api/v1/admin/orders/{order_id}/activity`, `orders.read`, no-store. Join bounded history/notes to person display fields in batched SQL, not one query per row. Sort `(created_at DESC, source_kind, source_id DESC)` and page the combined sequence. For future history, capture effective actor and real support operator from the transaction's support identity; snapshot current display names at write time. For legacy rows, label a live lookup `current_profile`, or `unknown` when absent; do not infer a historic support operator. Responses follow C09, including total_count and page/limit. Nonexistent orders return 404; no buyer can call this admin projection. Do not change `build_order_detail` or its history schema.

**Required tests — named path above; inputs and expected outputs**

`test_activity_captures_support_operator_without_identity_secrets`: future support transition shows operator A/effective actor B; email/auth/session fields absent.
`test_legacy_actor_name_is_labeled_current_not_historical`: rename actor after old history; provenance current_profile.
`test_activity_union_paginates_without_duplicates`: 31 mixed equal-timestamp records, two pages have stable unique source keys.
`test_activity_queries_do_not_grow_per_actor`: 1 versus 25 rows, SELECT-count increase at most 1.

**Binary acceptance:** Authorized admin activity has truthful actor provenance, stable pagination and bounded reads; buyer response shape remains unchanged.

### T004 — Implement append-only operational notes with actor-bound replay

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/orders/activity_service.py`, `backend/tests/integration/test_internal_order_activity.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G5-06  
**Dependencies:** T003  
**Risk:** M — private content and uncertain outcomes

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/orders/activity_service.py` (`append_order_note`), `backend/app/modules/orders/activity_schemas.py` (`NoteCreate`, `NoteOut`), `backend/app/modules/orders/activity_router.py` (`post_order_note`).
MODIFY `backend/app/platform/auth/route_inventory.json`.
NEW `backend/tests/integration/test_internal_order_activity.py` (note commands).

**Current behavior / confirmed source:** `backend/app/modules/orders/schemas.py:122-149`; `backend/app/platform/database/database.py:175-214`; `backend/app/platform/observability/audit.py:37-75`.

**Required contract, validation, edge cases, failures and security**

NEW `async append_order_note(db, order_id:int, actor:AuthenticatedUser, body:NoteCreate) -> NoteOut`; POST `/api/v1/admin/orders/{order_id}/notes`, `orders.manage`, support-forbidden. Use C01/C02, lock the order, and allow notes on terminal orders without reopening them. Store plaintext body in the private note table; audit note ID/order ID/body length, not note contents. Exact replay returns the same note ID with replayed=true. A note is a contextual record, not an order-state mutation. No note editing, deletion, mentions, notification delivery or attachments. Require explicit operator submission after network uncertainty; preserve the UUID/body for an explicit retry.

**Required tests — named path above; inputs and expected outputs**

`test_note_lost_response_retry_inserts_once`: repeat identical body/UUID; one note and one audit.
`test_note_uuid_other_actor_or_changed_body_conflicts`: 409 with no content disclosure.
`test_note_audit_failure_rolls_back_note`: inject audit insert failure; no note/operation survives.
`test_note_permission_and_support_denial`: reports-only, buyer, support session each denied with zero inserts.

**Binary acceptance:** Notes are private, append-only and exactly-once per authorized operation; terminal order state is unchanged.

### T005 — Add the admin activity and operational-note interface

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `admin-frontend/src/api/orderActivity.ts`, `admin-frontend/src/test/OrderActivityPanel.test.tsx`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G5-06  
**Dependencies:** T004  
**Risk:** M — pending form and identity isolation

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `admin-frontend/src/api/orderActivity.ts` (`getOrderActivity`, `postOrderNote`).
NEW `admin-frontend/src/components/dashboard/orders/OrderActivityPanel.tsx` (`OrderActivityPanel`).
MODIFY `admin-frontend/src/components/dashboard/AdminOrderDetailModal.tsx` (`AdminOrderDetailModal`).
NEW `admin-frontend/src/test/OrderActivityPanel.test.tsx`.

**Current behavior / confirmed source:** `admin-frontend/src/components/dashboard/AdminOrderDetailModal.tsx:1-68`; `admin-frontend/src/api/adminOrderDetail.ts:1-82`; `admin-frontend/src/components/dashboard/adminDashboardQuery.ts:37-70`.

**Required contract, validation, edge cases, failures and security**

Typed owning client uses generated schemas and shared request. `OrderActivityPanel({orderId,onDirtyChange})` reads activity only with orders.read; note editor appears only with orders.manage and non-support identity. Retain existing status history until the new projection loads, without presenting duplicate timelines after success. Label captured/current/unknown names accurately. Keep draft on non-auth errors, retain exact pending note body/UUID on ambiguous result, and disable editing that unresolved command until retry/discard. Principal switch clears all content and pending operation. Plaintext rendering; no HTML. Add EN/TA/SI labels, retry/pagination, busy state, keyboard focus and narrow-screen layout. On success invalidate only this order activity; do not auto-resubmit after reconnect.

**Required tests — named path above; inputs and expected outputs**

`retains_exact_note_operation_after_lost_response`: close/reopen within same identity retains body/UUID; explicit retry reuses both.
`clears_activity_on_principal_change`: previous user text is immediately absent.
`renders_current_profile_provenance_and_escaped_note`: malicious markup rendered as text.
`denied_note_editor_is_not_mounted`: orders.read without orders.manage sees activity only.

**Binary acceptance:** Activity and note editor satisfy C04; no stale-user content, hidden write permission or automatic POST retry.

### T006 — Create bounded physical-location master data

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/inventory/location_models.py`, `backend/tests/integration/test_internal_locations.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-02  
**Dependencies:** T001  
**Risk:** H — foundation for location balances

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/inventory/location_models.py` (`InventoryLocation`) and `backend/app/modules/inventory/location_schemas.py`.
NEW `backend/app/migrations/versions/063_inventory_ledger.py` (D03 location portion).
MODIFY `backend/app/model_registry.py`.
NEW `backend/tests/integration/test_internal_locations.py`.

**Current behavior / confirmed source:** `backend/app/modules/inventory/models.py:1-21`; `backend/app/modules/catalog/models.py:66-103`; `docs/PROJECT_FEATURES.md:129-135`.

**Required contract, validation, edge cases, failures and security**

Implement D03 location fields and parent-kind checks. Four levels only: warehouse→zone→floor→bin. Create one explicitly system-owned virtual UNALLOCATED chain for legacy balances; it is not a claim of a physical warehouse. Sibling codes are case-insensitively unique, including roots. Code and ancestry are immutable after creation. User-editable names/localized labels and active state are versioned. Do not seed real business warehouses/floors/bins or infer them from addresses. Parent, kind, archive and cycle validation applies in service plus database trigger for parent kind; no recursive arbitrary-depth tree. Schema remains inactive until T011 opening reconciliation and T015 writer conversion.

**Required tests — named path above; inputs and expected outputs**

`test_location_schema_rejects_wrong_parent_kind`: floor under warehouse and warehouse under bin fail.
`test_location_code_uniqueness_including_roots`: case-equivalent duplicate rejected; same code under different parent allowed.
`test_system_unallocated_chain_is_unique_and_not_physical`: exactly one protected virtual bin; no real-location seeds.

**Binary acceptance:** Only a valid four-level tree can be persisted; no fabricated physical allocation is introduced.

### T007 — Implement location commands and scoped reads

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/inventory/location_service.py`, `backend/tests/integration/test_internal_locations.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-02  
**Dependencies:** T006  
**Risk:** M — hierarchy races and archives

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/inventory/location_service.py` (`create_location`, `patch_location`, `list_locations`) and `backend/app/modules/inventory/location_router.py`.
MODIFY `backend/app/main.py`, `backend/app/platform/auth/route_inventory.json`.
NEW `backend/tests/integration/test_internal_locations.py` (command cases).

**Current behavior / confirmed source:** `backend/app/platform/auth/policy.py:27-55`; `backend/app/main.py:135-169`; `backend/app/platform/database/database.py:175-214`.

**Required contract, validation, edge cases, failures and security**

NEW GET/POST `/api/v1/admin/inventory/locations`; PATCH `/api/v1/admin/inventory/locations/{location_id}`. Reads require inventory.read; writes inventory.locations.manage and C02. `list_locations(db, parent_id=None, search='', include_inactive=False, page=1, limit=100)` returns parent ID/path labels, kind, active/version/system flag. `create_location(db, actor, LocationCreate)` locks warehouse ancestor/parent, validates parent active, enforces siblings and audits. Patch accepts only C08 fields with expected version. Archive fails 409 LOCATION_IN_USE for descendants, nonzero balances, allocations, or unfinished counts/returns referencing the bin. System nodes return 409 LOCATION_SYSTEM_PROTECTED. Other codes: LOCATION_PARENT_INVALID, LOCATION_PARENT_INACTIVE, LOCATION_CODE_EXISTS. No hard-delete endpoint; no reparent.

**Required tests — named path above; inputs and expected outputs**

`test_concurrent_same_parent_location_create_one_winner`: one committed node, other409.
`test_archive_waits_for_receipt_and_cannot_hide_stock`: race location archive/receipt; invalid final combination impossible.
`test_location_stale_patch_and_system_patch_have_no_effect`: stale version 409; virtual node409.
`test_location_reader_cannot_mutate`: read-only grant403 on POST/PATCH.

**Binary acceptance:** Location writes are versioned/audited; races cannot create invalid ancestry or archive live stock.

### T008 — Expose location management without expanding unrelated navigation

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `admin-frontend/src/api/inventory.ts`, `admin-frontend/src/test/internal-locations.test.tsx`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-02  
**Dependencies:** T007  
**Risk:** M — role and URL-state integration

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `admin-frontend/src/api/inventory.ts` (location client methods).
NEW `admin-frontend/src/components/dashboard/inventory/LocationsPanel.tsx`.
MODIFY `admin-frontend/src/components/dashboard/adminDashboardQuery.ts` (`AdminSection`, `readAdminQuery`, `updateAdminQuery`) and `admin-frontend/src/components/dashboard/AdminDashboard.tsx` (lazy inventory section).
NEW `admin-frontend/src/components/dashboard/inventory/InventorySection.tsx`.
NEW `admin-frontend/src/test/internal-locations.test.tsx`.

**Current behavior / confirmed source:** `admin-frontend/src/components/dashboard/adminDashboardQuery.ts:1-90`; `admin-frontend/src/components/dashboard/AdminDashboard.tsx:1-120`.

**Required contract, validation, edge cases, failures and security**

Add one Inventory section with Locations and later Balances/Movements/Adjustments/Counts tabs, not a top-level page for every node. New URL selectors: `section=inventory`, `inventoryTab=locations`, `locationParent`, `locationSearch`, `locationPage`; defaults omitted and invalid values normalized deterministically. `LocationsPanel` uses server pagination and a bounded four-level breadcrumb/tree selection. Only expose child kind permitted by selected parent. Mark UNALLOCATED explicitly as virtual/legacy. Preserve drafts on409 and refresh version before resubmission; never silently overwrite. Archive shows reason for in-use refusal. No labels are hard-coded outside shared translations.

**Required tests — named path above; inputs and expected outputs**

`location_url_back_restores_parent_and_page`; `location_read_only_user_has_no_mutation_controls`;
`location_conflict_preserves_name_draft`; `virtual_location_cannot_be_edited`; `locations_reflow_at_360px_and_restore_focus`.

**Binary acceptance:** Locations can be read/managed by the correct grants; URL Back/refresh and mobile keyboard behavior remain correct.

### T009 — Add inventory balance, operation, movement and allocation persistence

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/inventory/ledger_models.py`, `backend/tests/integration/test_internal_inventory_ledger.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-03/G3-01  
**Dependencies:** T006  
**Risk:** H — stock conservation and ledger cutover

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/inventory/ledger_models.py` (`InventoryBalance`, `InventoryCommand`, `StockMovement`, `ReservationAllocation`).
MODIFY `backend/app/modules/catalog/models.py` (`Product`), `backend/app/modules/orders/models.py` (`Order`), `backend/app/model_registry.py`.
NEW `backend/app/migrations/versions/063_inventory_ledger.py` (remaining D03).
NEW `backend/tests/integration/test_internal_inventory_ledger.py`.

**Current behavior / confirmed source:** `backend/app/modules/catalog/models.py:28-38,66-103`; `backend/app/modules/orders/lifecycle.py:222-269`; `backend/app/model_registry.py:1-97`.

**Required contract, validation, edge cases, failures and security**

Implement D03 exactly. Add product non_sellable_stock, inventory_unit_version and inventory_initialized; order inventory_effect_version. Keep original stock/reserved columns and reservation-active flag. Ledger entries are append-only; database UPDATE/DELETE trigger rejects changes. Balances enforce C06 locally; allocation quantity/picked constraints and composite balance FK prevent orphan location reservation. No historical counter recomputation in this migration. New fields default to legacy-compatible zero/false, not a fabricated real location. All new inventory APIs must distinguish not-initialized from zero stock. Protect product total integer range in the writer even when sums are calculated as bigint.

**Required tests — named path above; inputs and expected outputs**

`test_inventory_balance_constraints`: on_hand5/reserved 4/non_sellable 2 rejected; picked>reserved rejected.
`test_ledger_is_append_only`: UPDATE and DELETE movement fail.
`test_allocation_cannot_point_to_another_product_balance`: composite FK failure.
`test_063_upgrade_preserves_legacy_stock_and_order_flags`: before/after counters and flag equality.

**Binary acceptance:** Schema adds a constrained ledger without rewriting existing quantities or historical order snapshots.

### T010 — Implement the single inventory posting primitive

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/inventory/ledger_schemas.py`, `backend/tests/integration/test_internal_inventory_ledger.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-03  
**Dependencies:** T009  
**Risk:** H — atomicity, idempotency and lock ordering

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/inventory/ledger_schemas.py` (`BalanceDelta`, `InventoryResult`) and `backend/app/modules/inventory/ledger_service.py` (`post_inventory_command`, `assert_inventory_totals`).
NEW `backend/tests/integration/test_internal_inventory_ledger.py` (posting cases).

**Current behavior / confirmed source:** `backend/app/modules/inventory/services.py:361-444`; `backend/app/platform/observability/audit.py:37-75`; `backend/app/platform/database/database.py:175-214`.

**Required contract, validation, edge cases, failures and security**

NEW `async post_inventory_command(db:AsyncSession, *, operation_id:UUID, actor_id:int|None, kind:InventoryCommandKind, request_hash:str, source:InventorySource, reason_code:str|None, reason:str|None, deltas:list[BalanceDelta], allocation_changes:list[AllocationChange], order_id:int|None, request_id:str|None) -> InventoryResult`. `InventorySource` is an immutable internal DTO {type, id:int|None, version:int|None}; order_effect requires both ID and positive version. `AllocationChange` is an internal DTO {order_item_id:int, product_id:int, location_id:int, quantity_delta:SignedQuantity, picked_delta:SignedQuantity, inventory_unit_version:int}; never accept it directly from an HTTP caller. Apply zero-final-quantity allocation deletion before order-item deletion. Lifecycle adapters supply changes whose summed reserved/picked deltas equal the balance deltas; mismatch returns409 INVENTORY_ALLOCATION_MISMATCH before writes. A BalanceDelta identifies product/location and four signed deltas: on_hand, reserved, non_sellable, picked; expected version is required for operator writes, not derived lifecycle effects protected by order/product locks. Enforce C02/C03/C06, combine repeated balance keys before validation, acquire all product/balance locks in ascending order and create absent zero balances only under product lock. Validate all final balances before mutating any. Update projections, allocations supplied by the owning command, append movements and same-transaction audit. Check grouped totals once for touched products. Empty effective deltas return an actor-bound no-op result with no movement or duplicate mutation audit. No retries of a partially committed business transaction.

**Required tests — named path above; inputs and expected outputs**

`test_posting_audit_failure_rolls_back_all_rows`: fail final audit; balances, totals, allocations, ledger and operation unchanged.
`test_same_operation_parallel_replay_posts_once`: two sessions sameUUID; one movement set and one result.
`test_transfer_conserves_all_product_totals`: move7 of20 between bins; global20 unchanged.
`test_over_reserved_or_negative_command_is_all_or_nothing`: invalid second line leaves first unchanged.

**Binary acceptance:** Every successful command satisfies C06 after commit; every rejected or failed command leaves all business state unchanged.

### T011 — Initialize legacy stock without inventing physical history

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `scripts/initialize_inventory_ledger.py`, `backend/tests/integration/conftest.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-02/G3-03  
**Dependencies:** T010  
**Risk:** H — data reconciliation and unknown legacy facts

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `scripts/initialize_inventory_ledger.py` (`plan`, `apply`) and `backend/app/modules/inventory/bootstrap.py` (`initialize_product_inventory`).
MODIFY `backend/tests/integration/conftest.py` (test-only ledger seed after existing rows).
NEW `backend/tests/integration/test_internal_inventory_bootstrap.py`.

**Current behavior / confirmed source:** `backend/app/modules/catalog/models.py:66-103`; `backend/app/modules/orders/lifecycle.py:222-269`; `backend/tests/integration/conftest.py:125-160`.

**Required contract, validation, edge cases, failures and security**

The NEW script defaults to read-only JSON plan; explicit `--apply` is operator-controlled and not executed by this spec. Use an isolated database in tests. Compare each product's reserved_stock with quantities of open lines on reservation-owning orders under the verified lifecycle rules. Any discrepancy aborts apply with INVENTORY_BASELINE_MISMATCH; do not normalize or release it. Preserve stock/reserved exactly in the virtual bin, non_sellable 0 with provenance legacy_unclassified, and capture matching per-order-line allocations. Write one stable opening command per product/unit version; mark initialized in the same transaction. Bounded batches of100, resume by initialized marker, recheck immutable planned counters/version under lock; writer drain is a production prerequisite. Opening entries are baseline observations, not fabricated past receipts. Fixture initialization occurs only in disposable test data.

**Required tests — named path above; inputs and expected outputs**

`test_bootstrap_preserves_totals_and_allocates_owned_reservations`: stock 20/reserved 6 from two lines2+4; virtual balance20/6 and two allocations.
`test_bootstrap_mismatch_writes_nothing`: counter6 versus lines5; error and no initialized marker.
`test_bootstrap_resume_and_replay_do_not_double_open`: repeat apply; same operation count.
`test_bootstrap_never_assigns_real_bins_or_infers_legacy_damage`: no real location and legacy provenance retained.

**Binary acceptance:** An independently reconciled baseline preserves every legacy numeric counter; mismatches and unknown physical placement are not disguised.

### T012 — Integrate order creation with location-aware reservations

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/inventory/services.py`, `backend/tests/test_inventory_lifecycle.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-03  
**Dependencies:** T011  
**Risk:** H — checkout and duplicate-order behavior

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY `backend/app/modules/inventory/services.py` (`reserve_stock_for_items`, `lock_and_validate_products_for_order`) and `backend/app/modules/orders/router.py` (`create_order`).
NEW `backend/app/modules/inventory/reservations.py` (`reserve_order_inventory`).
MODIFY `backend/app/modules/inventory/public.py`.
MODIFY `backend/tests/test_inventory_lifecycle.py`.
NEW `backend/tests/integration/test_internal_inventory_order_races.py`.

**Current behavior / confirmed source:** `backend/app/modules/orders/router.py:275-445`; `backend/app/modules/inventory/services.py:151-163,336-358`; `backend/tests/test_inventory_lifecycle.py:52-64,198-231`.

**Required contract, validation, edge cases, failures and security**

NEW `async reserve_order_inventory(db, *, order_id:int, items:list[ReservationDemand], actor_id:int, request_id:str|None) -> None`, where each demand has persisted order_item_id/product_id/quantity/unit snapshot. Within the existing transaction, validate product rows, create/flush Order and OrderItems, then reserve once through the ledger before commit. Allocate eligible active bins deterministically by physical-bin ID, then UNALLOCATED; never allocate non-sellable stock. Retain per-line allocations even for duplicate product lines while validating aggregate quantity. Increment order inventory_effect_version under order lock; derive internal command UUID from order ID/effect version/action, not wall-clock time. Existing order replay returns its original result without a second reservation. Tracking-disabled orders keep no allocation and retain existing inventory_reservation_active=false behavior. A not-initialized tracked product returns 409 INVENTORY_NOT_INITIALIZED.

**Required tests — named path above; inputs and expected outputs**

`test_concurrent_checkout_last_units_only_one_succeeds`: stock 10, two orders6; one201 and one409; reserved 6.
`test_duplicate_lines_allocate_aggregate_once`: two lines6 on stock 12; two line allocations, reserved 12.
`test_order_replay_has_one_reservation_command`; `test_failed_order_commit_has_no_reservation_or_ledger`;
`test_tracking_disabled_order_has_no_allocation`.

**Binary acceptance:** Order creation and inventory reservation are one atomic effect; existing idempotency and inventory-disabled semantics remain intact.

### T013 — Integrate every existing reservation-release and dispatch path

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/inventory/services.py`, `backend/tests/test_inventory_lifecycle.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-03  
**Dependencies:** T012  
**Risk:** H — lifecycle parity and release-on-flag-change

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY `backend/app/modules/inventory/services.py` (`apply_transition_stock_effects`, `adjust_stock_for_decision_override`, `release_reservations_for_items`), `backend/app/modules/inventory/public.py`, and `backend/app/modules/orders/lifecycle.py` (`transition_order_lifecycle`).
NEW `backend/app/modules/inventory/reservations.py` (`release_order_inventory`, `dispatch_order_inventory`, `resize_order_inventory`).
MODIFY `backend/tests/test_inventory_lifecycle.py`.
NEW `backend/tests/integration/test_internal_inventory_order_races.py`.
MODIFY `backend/app/modules/orders/admin_router.py` (`alter_order`); preserve `backend/app/modules/orders/reservation_expiry.py` (`release_expired_reservations`) as a canonical lifecycle caller.

**Current behavior / confirmed source:** `backend/app/modules/inventory/services.py:361-539`; `backend/app/modules/orders/lifecycle.py:168-318`; `backend/tests/test_inventory_lifecycle.py:69-119,128-195`. `backend/app/modules/orders/admin_router.py:316-500`; `backend/app/modules/orders/reservation_expiry.py:20-91`.

**Required contract, validation, edge cases, failures and security**

Keep order-owned lifecycle decisions and pass exact order/line IDs into inventory effects. Release original allocations on cancellation/rejection; dispatch deducts explicit shipped quantity (or the existing canonical implicit-full decision), consumes picked allocations first then remaining allocation order, and releases all unshipped reservation/picks. Reapproval creates a new reserved effect only after availability validation. `alter_order` remains reduction/removal-only: retain order_item_id in released lines, release and delete exhausted allocations before deleting an order item, and record immutable movement order-item snapshots that survive the existing item deletion. Do not add quantity increases. Preserve `release_expired_reservations` delegating to `transition_order_lifecycle`; its system actor has a deterministic order/effect operation key and no fabricated human grant. No old counter-only release call remains. The order's persisted reservation ownership controls release even if runtime tracking is now disabled. Same-state transition is no-op before effect-version increment. Never touch price, invoice or sales-adjustment history in inventory adapters.

**Required tests — named path above; inputs and expected outputs**

`test_dispatch_partial_releases_full_reservation`: reserve 10, ship 8; on_hand 12/reserved 0/picked 0 from20.
`test_explicit_zero_dispatch_deducts_zero`; `test_cancel_after_tracking_disabled_releases_owned_allocations`;
`test_reject_reapprove_reject_has_three_distinct_effects`;
`test_ledger_exception_rolls_back_order_status_and_invoice_effects`.

**Binary acceptance:** All lifecycle effects reconcile with allocations and preserve existing shipped-quantity, flag-change and no-op behavior.

### T014 — Implement documented receipts, free transfers and order-owned picking

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/inventory/movement_service.py`, `backend/tests/integration/test_internal_inventory_movements.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-03  
**Dependencies:** T013, T007  
**Risk:** H — physical movement ownership

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/inventory/movement_service.py` (`receive_stock`, `transfer_stock`) and `backend/app/modules/inventory/movement_router.py`.
NEW `backend/app/modules/orders/picking_service.py` (`move_order_pick`) and `backend/app/modules/orders/picking_router.py`.
MODIFY `backend/app/main.py`, inventory `backend/app/modules/inventory/public.py`, `backend/app/platform/auth/route_inventory.json`.
NEW `backend/tests/integration/test_internal_inventory_movements.py`.

**Current behavior / confirmed source:** `backend/app/modules/inventory/services.py:361-444`; `backend/tests/test_architecture.py:14-32`; `backend/app/modules/orders/lifecycle.py:168-224`.

**Required contract, validation, edge cases, failures and security**

NEW POST `/api/v1/admin/inventory/receipts` and `/transfers`, inventory.adjust; POST `/api/v1/admin/orders/{order_id}/picks`, orders.manage+inventory.adjust. Use C08 commands and C02 posting. Free transfer cannot move reserved/picked stock; source and destination differ, are active bins, and available state quantity covers the transfer. Receipt requires reference/reason and either sellable or quarantine classification. Order pick/relocate locks order first, proves line belongs to it and state is approved/processing, then transfers its allocated stock and allocation identity together; pick sets picked quantity, relocate preserves it, unpick clears only the selected picked quantity without inventing an on-hand deduction. Virtual legacy allocations may be explicitly relocated to a real bin; existing dispatch may still consume virtual allocations with a clear unallocated provenance. Errors:409 INSUFFICIENT_FREE_STOCK,409 PICK_EXCEEDS_ALLOCATION,409 ORDER_PICK_STATE_INVALID;422 LOCATION_INVALID. No carrier/WMS integration.

**Required tests — named path above; inputs and expected outputs**

`test_transfer_cannot_steal_reserved_stock`: on_hand10/reserved 8, transfer3 rejected.
`test_pick_transfers_allocation_and_stock_without_global_deduction`: pick4; globalstock20/reserved unchanged.
`test_relocate_legacy_allocation_then_dispatch_is_once_only`;
`test_pick_vs_cancel_serializes`: no surviving allocation after cancel.
`test_receipt_inactive_location_and_duplicate_operation`.

**Binary acceptance:** Receipt/transfer/pick effects are replay-safe and traceable, with no unowned consumption of reserved goods.

### T015 — Fence legacy stock writes and initialize newly created products

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/catalog/products_router.py`, `backend/tests/test_architecture.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-03/G3-04/G4-07  
**Dependencies:** T014  
**Risk:** H — eliminate alternate stock writers without a module cycle

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY `backend/app/modules/catalog/products_router.py` (`create_product`, `patch_product`, `replace_product`, `execute_bulk_upsert`) and `backend/app/modules/catalog/router.py` (`upsert_product`, `bulk_upsert_products`).
NEW `backend/app/platform/inventory_hooks.py` (`register_inventory_initializer`, `initialize_inventory_product`).
MODIFY `backend/app/main.py`, `backend/app/modules/inventory/public.py`, `backend/tests/test_architecture.py`.
NEW `backend/tests/integration/test_internal_catalog_inventory_boundary.py`.

**Current behavior / confirmed source:** `backend/app/modules/catalog/products_router.py:1446-1566,2240-2476`; `backend/app/modules/catalog/router.py:48-155,156-220`; `backend/tests/test_architecture.py:14-32`; `backend/app/platform/notification_hooks.py:1-34`. `backend/app/modules/catalog/products_router.py:1205-1245,1657-1679`.

**Required contract, validation, edge cases, failures and security**

For an existing product, reject an effective stock change from canonical PATCH/PUT/JSON bulk or compatibility routes with 409 USE_INVENTORY_ADJUSTMENT; unchanged supplied stock and omitted stock remain valid. Previewed inventory corrections use T019, not a hidden exception. New products may retain their existing initial stock input: after insert/flush invoke a mandatory composition-registered inventory initializer in the same transaction to create an opening command/balance. Missing initializer fails 503 INVENTORY_WRITER_UNAVAILABLE, never silently skips. NEW callback signature `(db:AsyncSession, product_id:int, *, actor_id:int, request_id:str|None) -> Awaitable[None]`. Platform imports no domain models; main registers inventory's public initializer. This single inversion preserves catalog's no-domain dependency rule. Block selling-unit changes unless C06 empty-balance/rule conditions hold; record a new unit version, not a conversion. Do not add a new inventory service or generic event framework. For existing-product PATCH/PUT and compatibility/bulk projections, an omitted stock field preserves the stored value even if an input model supplies a default; the guard checks model_fields_set/legacy_fields and the final effective projection. An unchanged explicit stock value remains accepted.

**Required tests — named path above; inputs and expected outputs**

`test_all_five_catalog_stock_entry_points_are_fenced`: canonical patch/replace/bulk and legacy create-update behavior; unchanged values pass.
`test_product_create_initial_stock_has_matching_opening_ledger`: product/balance/ledger commit together.
`test_initializer_or_audit_failure_rolls_back_product_creation`;
`test_unit_change_with_stock_or_active_rules_is_denied`;
`test_no_catalog_inventory_dependency_cycle`.

**Binary acceptance:** No production catalog path can change tracked stock without an inventory operation; creation remains compatible and atomic.

### T016 — Unify sellable availability without exposing hidden stock

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/catalog/models.py`, `backend/tests/integration/test_internal_stock_projection.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-01  
**Dependencies:** T015  
**Risk:** H — inconsistent stock consumers can reintroduce overselling

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY `backend/app/modules/catalog/models.py` (`Product.available_stock`), `backend/app/modules/catalog/service.py` (`_build_filter_conditions`, `catalog_product_row`), `backend/app/modules/catalog/products_router.py` (`_product_row`, listing predicates).
MODIFY `backend/app/modules/buyers/features_router.py` (`_products`, `_normalize_draft_items`), `backend/app/modules/reporting/portal_router.py` (`_build_portal_data`), and `backend/app/modules/notifications/stock_alerts_router.py` (`_products`, `subscribe_stock_alert`, `process_stock_alert_batch`).
NEW `backend/tests/integration/test_internal_stock_projection.py`.

**Current behavior / confirmed source:** `backend/app/modules/catalog/models.py:101-103`; `backend/app/modules/catalog/products_router.py:185-245,315-325`; `backend/app/modules/catalog/service.py:480-550,585-675`; `backend/app/modules/buyers/features_router.py:30-94`; `backend/app/modules/reporting/portal_router.py:209-240`; `backend/app/modules/notifications/stock_alerts_router.py:29-38,119-130,191-224`.

**Required contract, validation, edge cases, failures and security**

Use C06 available quantity in every inspected Python and SQL read that decides availability. Include non_sellable_stock in table projections; maintain hidden exact-stock behavior. Update existing back-in-stock logic only so quarantine stock cannot trigger an alert; do not add low-stock alert delivery or new channels. Admin totals expose separate on_hand/reserved/non_sellable/available and initialized status; buyer payload adds no location or damaged-stock details. When inventory tracking is disabled retain the established purchase-policy behavior and visibly label admin tracking disabled; never present a disabled module as a proven zero balance. Under P0, search disk for remaining stock-minus-reserved expressions and verify each before changing it; record the final closed consumer inventory in the spec evidence, not a blanket search-and-replace.

**Required tests — named path above; inputs and expected outputs**

`test_all_availability_consumers_agree`: stock 20/reserved 6/non_sellable14 => unavailable, normalized draft excludes quantity, no back-in-stock notification.
`test_hidden_stock_does_not_leak_new_quantities`: buyer exact stock stays null and no bin/non-sellable fields.
`test_restock_quarantine_to_sellable_reuses_existing_subscription_cycle`: availability transition occurs once.
`test_inventory_disabled_semantics_unchanged`.

**Binary acceptance:** Catalog, draft, checkout, bootstrap KPI and existing subscription decisions agree on sellable availability; no restricted quantity is exposed.

### T017 — Expose bounded inventory balances and movement history

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/inventory/read_schemas.py`, `backend/tests/integration/test_internal_inventory_reads.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-01/G3-08  
**Dependencies:** T016  
**Risk:** M — read scope and query cost

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/inventory/read_schemas.py` (`InventoryBalancePage`, `MovementPage`), `backend/app/modules/inventory/read_service.py` (`read_balances`, `read_movements`) and `backend/app/modules/inventory/read_router.py`.
MODIFY `backend/app/main.py` and `backend/app/platform/auth/route_inventory.json`.
NEW `backend/tests/integration/test_internal_inventory_reads.py`.

**Current behavior / confirmed source:** `backend/app/modules/catalog/products_router.py:185-245`; `backend/app/modules/inventory/models.py:1-21`; `backend/app/platform/auth/route_policy.py:13-77`.

**Required contract, validation, edge cases, failures and security**

NEW GET `/api/v1/admin/inventory/balances` and `/movements`, inventory.read. Balance filters: product_id, location_id, descendant location scope, initialized, page/limit. Movement filters: product_id, location_id, order_id, kind and paired UTC date_from/date_to; maximum366 days. Return exact quantity basis, location path, four quantities, balance version and provenance; do not add financial cost valuation. History returns signed deltas, command kind/reason/reference, actor minimal identity, time and order reference only when orders.read also holds; otherwise suppress that reference. Use indexed predicates, stable `(created_at,id)` movement order, bound joins and at most 100 rows. Missing resource filter returns empty page without exposing existence outside authorization. No CSV export or background repair in these readers.

**Required tests — named path above; inputs and expected outputs**

`test_inventory_reader_cannot_leak_order_reference_without_orders_read`;
`test_location_descendant_filter_excludes_other_warehouse`;
`test_movement_dates_and_equal_timestamp_pagination`;
`test_100_balance_rows_do_not_issue_100_product_or_actor_queries`: SELECT count ≤ count for1row+2.

**Binary acceptance:** Read models are bounded, permission-aware and reconcile with committed ledger/balance facts.

### T018 — Complete the inventory quantity and history interface

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `admin-frontend/src/components/dashboard/inventory/BalancesPanel.tsx`, `admin-frontend/src/test/internal-inventory-ui.test.tsx`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-01  
**Dependencies:** T017, T008  
**Risk:** M — unit labels and stale data

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `admin-frontend/src/components/dashboard/inventory/BalancesPanel.tsx` and `admin-frontend/src/components/dashboard/inventory/MovementsPanel.tsx`.
NEW `admin-frontend/src/api/inventory.ts` (balance/movement/receipt/transfer client methods).
NEW `admin-frontend/src/components/dashboard/inventory/InventorySection.tsx` (Balances/Movements tabs and receipt/transfer forms).
NEW `admin-frontend/src/test/internal-inventory-ui.test.tsx`.

**Current behavior / confirmed source:** `admin-frontend/src/components/dashboard/AdminDashboard.tsx:1-120`; `admin-frontend/src/components/dashboard/adminDashboardQuery.ts:1-90`; `backend/app/modules/catalog/models.py:66-103`.

**Required contract, validation, edge cases, failures and security**

Show on-hand, reserved, non-sellable and available as separate labeled values in selling units, with unit composition. No sum of unlike products as a meaningful piece total. Add URL filters product/location/date/kind and server pagination. Expose receipt and free-transfer forms only to inventory.adjust; include required reference, reason, source/destination and version snapshot. Label UNALLOCATED and not-initialized explicitly. On conflict retain entered values and require refreshed preview; do not silently apply to new balances. On successful write invalidate affected inventory/catalog reads using existing query-client access, not polling or new SSE. Offer a link into later adjustments/counts only when those components have shipped.

**Required tests — named path above; inputs and expected outputs**

`shows_four_quantities_and_unit_basis`; `does_not_sum_incompatible_product_units`;
`balance_conflict_preserves_transfer_form`; `history_redacts_unreadable_order_navigation`;
`inventory_mobile_keyboard_and_empty_error_states`.

**Binary acceptance:** Authorized staff can distinguish stock states and audit movements without incorrect totals or unsafe write retries.

### T019 — Persist reason-coded adjustment proposals

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/inventory/workflow_models.py`, `backend/tests/integration/test_internal_inventory_adjustments.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-04  
**Dependencies:** T018  
**Risk:** H — corrections must not bypass reservations

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/inventory/workflow_models.py` (`StockAdjustmentRequest`, `StockAdjustmentRequestLine`), `backend/app/modules/inventory/adjustment_schemas.py`, `backend/app/modules/inventory/adjustment_service.py` (`propose_adjustment`).
MODIFY `backend/app/modules/inventory/models.py` (`StockAdjustment` adds nullable location/command/non-sellable fields).
NEW `backend/app/migrations/versions/064_inventory_workflows.py` (D04 adjustment portion).
NEW `backend/tests/integration/test_internal_inventory_adjustments.py`.

**Current behavior / confirmed source:** `backend/app/modules/inventory/models.py:8-21`; `backend/app/modules/catalog/products_router.py:1446-1566`; `backend/app/modules/catalog/access.py:10-65`.

**Required contract, validation, edge cases, failures and security**

Implement D04 proposal/header/line contracts and extend, rather than erase, the legacy StockAdjustment table. `async propose_adjustment(db, actor, body:AdjustmentCreate) -> AdjustmentOut` requires inventory.adjust, C02, and initialized active bins/products. Snapshot each current balance version and preview final on-hand/non-sellable/available. Reject reservation/picked fields, zero-effect lines, conflicting duplicates and any proposed violation of C06. Proposal state is submitted; it changes no balances. Reason_code other requires a meaningful reason of at least 10 characters. Store operation UUID/hash and one immutable proposal version; modifications require cancel-and-replace, not in-place edits to approved intent. Future reject/cancel retain history.

**Required tests — named path above; inputs and expected outputs**

`test_adjustment_proposal_does_not_change_stock`;
`test_adjustment_rejects_reserved_consumption_and_zero_lines`;
`test_adjustment_replay_preserves_identical_proposal`;
`test_legacy_stock_adjustment_rows_survive_064`.

**Binary acceptance:** Every proposed correction has a bounded reason, explicit location/deltas and versioned preview, with no immediate stock effect.

### T020 — Apply or reject stock corrections with independent approval

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/inventory/adjustment_service.py`, `backend/tests/integration/test_internal_inventory_adjustments.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-04  
**Dependencies:** T019  
**Risk:** H — dual control and stale balances

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/inventory/adjustment_service.py` (`decide_adjustment`, `cancel_adjustment`) and `backend/app/modules/inventory/adjustment_router.py`.
MODIFY `backend/app/main.py`, `backend/app/platform/auth/route_inventory.json`.
NEW `backend/tests/integration/test_internal_inventory_adjustments.py` (approval cases).

**Current behavior / confirmed source:** `backend/app/platform/auth/policy.py:27-55`; `backend/app/platform/observability/audit.py:37-75`; `backend/app/modules/inventory/models.py:8-21`.

**Required contract, validation, edge cases, failures and security**

NEW GET/POST `/api/v1/admin/inventory/adjustments`; GET `/{id}`; POST `/{id}/decision`; POST `/{id}/cancel`. Reads inventory.read, propose inventory.adjust, decisions inventory.approve. Submitter may cancel only submitted own proposals; approver may reject with reason. Applying requires approver != proposer, expected request version, unchanged baseline balance versions and fresh authorization. Recompute deltas, post one inventory command, append legacy StockAdjustment rows with location/command/delta_non_sellable, set applied/approver/command and audit atomically. States submitted→applied|rejected|cancelled, all terminal. Codes:409 SELF_APPROVAL_FORBIDDEN,409 ADJUSTMENT_BASELINE_CHANGED,409 ADJUSTMENT_TERMINAL. No implicit approval by elevated Super Admin. Both failure-before-commit and lost-response retry follow C02.

**Required tests — named path above; inputs and expected outputs**

`test_self_approval_denied_even_super_admin`;
`test_sale_after_proposal_requires_new_proposal`: balance version changes; apply409, no stock correction.
`test_two_approvers_apply_once`;
`test_adjustment_audit_failure_rolls_back_legacy_and_ledger`;
`test_negative_adjustment_never_releases_customer_reservation`.

**Binary acceptance:** Only a different authorized person can apply the exact reviewed correction once; stale or terminal proposals are not overwritten.

### T021 — Provide adjustment preview, approval and recovery UX

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `admin-frontend/src/components/dashboard/inventory/AdjustmentsPanel.tsx`, `admin-frontend/src/test/internal-adjustments.test.tsx`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-04  
**Dependencies:** T020  
**Risk:** M — operator confirmation and retry identity

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `admin-frontend/src/components/dashboard/inventory/AdjustmentsPanel.tsx`, `admin-frontend/src/api/inventory.ts` (adjustment methods).
NEW `admin-frontend/src/test/internal-adjustments.test.tsx`.

**Current behavior / confirmed source:** `admin-frontend/src/components/dashboard/adminDashboardQuery.ts:37-90`; `backend/app/modules/catalog/access.py:10-65`.

**Required contract, validation, edge cases, failures and security**

Add proposed/applied/rejected/cancelled list and exact before/delta/after review. The quantity input is a signed correction or explicit damage/restock operation, not an unlabeled absolute stock overwrite. Explain that submitted proposals do not change stock. Own proposals cannot show Apply even when inventory.approve exists. Show the independent approver, timestamp and immutable ledger link after success. Keep the same operation body/UUID across uncertain outcomes. Conflict action refreshes without reusing obsolete baseline versions; preparing a replacement is explicit and retains previous proposal history. Add shared EN/TA/SI copy and inline validation.

**Required tests — named path above; inputs and expected outputs**

`proposal_screen_never_claims_stock_already_changed`; `self_apply_control_absent`;
`stale_balance_displays_refresh_not_auto_apply`; `lost_apply_response_reuses_same_uuid`;
`adjustment_access_revocation_clears_pending_sensitive_data`.

**Binary acceptance:** UI accurately distinguishes proposal from applied stock and cannot encourage self-approval or stale corrections.

### T022 — Add inventory count sessions and immutable baselines

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/inventory/workflow_models.py`, `backend/tests/integration/test_internal_inventory_counts.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-08  
**Dependencies:** T020  
**Risk:** H — counts must not erase movements

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/inventory/workflow_models.py` (`InventoryCount`, `InventoryCountLine`), `backend/app/modules/inventory/count_schemas.py`.
NEW `backend/app/migrations/versions/064_inventory_workflows.py` (D04 count portion).
NEW `backend/tests/integration/test_internal_inventory_counts.py`.

**Current behavior / confirmed source:** `backend/app/modules/inventory/models.py:1-21`; `backend/app/modules/catalog/models.py:66-103`; `backend/app/modules/inventory/services.py:361-444`.

**Required contract, validation, edge cases, failures and security**

Implement D04: one bin per count, explicit selected product set ≤500, immutable baseline balance values/version/unit version, nullable counted sellable/non-sellable quantities until recorded, header version and states open/submitted/applied/cancelled. Store creator/counter/approver and final command ID. A count does not freeze checkout or change reservations. Do not infer a missing line as zero. Unique `(count_id,product_id)` and strict nonnegative counted values. Count-line baseline cannot be edited after creation; a new count is required after invalidation. No automatic discrepancy repair on read.

**Required tests — named path above; inputs and expected outputs**

`test_count_baselines_are_per_bin_and_per_product`;
`test_unentered_count_is_null_not_zero`; `test_count_unique_product_and_nonnegative_constraints`;
`test_count_schema_does_not_change_existing_balances`.

**Binary acceptance:** Count persistence distinguishes unknown counts from zero and preserves the exact stock baseline used for review.

### T023 — Create, record and submit count variances

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/inventory/count_service.py`, `backend/tests/integration/test_internal_inventory_counts.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-08  
**Dependencies:** T022  
**Risk:** M — incomplete data and concurrent stock activity

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/inventory/count_service.py` (`create_count`, `record_count`, `submit_count`) and `backend/app/modules/inventory/count_router.py` (read/create/record/submit).
MODIFY `backend/app/main.py`, `backend/app/platform/auth/route_inventory.json`.
NEW `backend/tests/integration/test_internal_inventory_counts.py` (count commands).

**Current behavior / confirmed source:** `backend/app/platform/auth/policy.py:27-55`; `backend/app/platform/database/database.py:175-214`.

**Required contract, validation, edge cases, failures and security**

NEW GET/POST `/api/v1/admin/inventory/counts`; GET `/{id}`; PUT `/{id}/lines`; POST `/{id}/submit`. inventory.count for writes, inventory.read for reads. Snapshot selected balances under the product/bin lock; an absent balance has baseline0/version 0. Record only on open counts with expected header version; no silent merge of two counters. Submit requires every selected line and current matching baseline versions; compute `new_on_hand=counted_sellable+counted_non_sellable`, delta_on_hand and delta_non_sellable. `counted_sellable` must cover existing reserved quantity; do not release reservations to make a count pass. Return409 COUNT_BASELINE_CHANGED or422 COUNT_INCOMPLETE/COUNT_BELOW_RESERVED. Submission writes variance/audit only, not stock. Counted sellable means all physically sellable units, including reserved/picked units; counted_on_hand = counted_sellable + counted_non_sellable. Never add reserved units to a physical count a second time.

**Required tests — named path above; inputs and expected outputs**

`test_count_submission_requires_every_line`;
`test_count_record_optimistic_race_one_winner`;
`test_transfer_after_snapshot_invalidates_count`;
`test_count_below_reserved_is_rejected_without_releasing_orders`.

**Binary acceptance:** Only a complete count against an unchanged baseline can enter submitted state; no stock changes occur during recording.

### T024 — Apply counts atomically through the inventory ledger

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/inventory/count_service.py`, `backend/tests/integration/test_internal_inventory_counts.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-08  
**Dependencies:** T023  
**Risk:** H — physical reconciliation integrity

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/inventory/count_service.py` (`apply_count`, `cancel_count`) and `backend/app/modules/inventory/count_router.py` (decision/cancel routes).
NEW `backend/tests/integration/test_internal_inventory_counts.py` (approval/race cases).

**Current behavior / confirmed source:** `backend/app/platform/observability/audit.py:37-75`; `backend/app/modules/inventory/services.py:361-444`.

**Required contract, validation, edge cases, failures and security**

NEW POST `/api/v1/admin/inventory/counts/{id}/decision` and `/cancel`. Apply requires inventory.approve, independent actor, expected count version and still-matching every baseline/unit version. Recalculate server-side, post one command with all variance lines, append legacy adjustment evidence and mark applied atomically. Never accept client-provided deltas at apply. Zero variance is a successful applied count with audit but zero movement entries. Cancel only open/submitted with reason and no stock effect. Reject a submitted count by cancelling with rejection reason and operator; do not implement a separate auto-recount job. Preserve all count records and previous ledger entries.

**Required tests — named path above; inputs and expected outputs**

`test_count_apply_is_all_or_nothing_for_many_products`;
`test_sale_racing_count_apply_either_precedes_or_invalidates_it`;
`test_count_self_approval_and_double_apply_rejected`;
`test_zero_variance_count_has_no_phantom_movement`;
`test_count_audit_failure_rolls_back_stock`.

**Binary acceptance:** A count changes exactly its approved variance once and cannot consume reservations or overwrite intervening movements.

### T025 — Provide count entry and reconciliation review

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `admin-frontend/src/components/dashboard/inventory/CountsPanel.tsx`, `admin-frontend/src/test/internal-counts.test.tsx`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G3-08  
**Dependencies:** T024  
**Risk:** M — entry errors and completeness

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `admin-frontend/src/components/dashboard/inventory/CountsPanel.tsx`, `admin-frontend/src/api/inventory.ts` (count methods).
NEW `admin-frontend/src/test/internal-counts.test.tsx`.

**Current behavior / confirmed source:** `admin-frontend/src/components/dashboard/adminDashboardQuery.ts:37-90`; `admin-frontend/src/components/dashboard/AdminDashboard.tsx:1-120`.

**Required contract, validation, edge cases, failures and security**

One-bin count form with explicit product selection and separate counted sellable/non-sellable inputs; blank remains unknown. Show baseline version, reserved quantity, computed variance and completeness. Provide keyboard cell navigation without auto-saving a blank as zero. On submit, lock the submitted intent; show independent approval review. A baseline conflict explains that stock moved and offers a new count, not a forced overwrite. Applied count links to its command/movements and displays counter/approver/time. No spreadsheet count import or scanner hardware integration.

**Required tests — named path above; inputs and expected outputs**

`blank_count_is_not_zero`; `count_preview_shows_reserved_violation`;
`count_conflict_requires_new_session`; `counter_cannot_approve_own_count`;
`count_grid_keyboard_and_360px_layout`.

**Binary acceptance:** Operators can record and approve an explicit complete count without ambiguous blanks or silent stale overwrites.

### T026 — Persist physical return authorizations, receipts and dispositions

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/orders/return_models.py`, `backend/tests/integration/test_internal_physical_returns.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G5-01  
**Dependencies:** T024  
**Risk:** H — returned goods must not become refunds automatically

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/orders/return_models.py` (`PhysicalReturn`, `PhysicalReturnLine`, `ReturnReceipt`, `ReturnReceiptLine`, `ReturnDisposition`, `ReturnOperation`) and `backend/app/modules/orders/return_schemas.py`.
NEW `backend/app/migrations/versions/065_physical_returns.py`.
MODIFY `backend/app/model_registry.py`.
NEW `backend/tests/integration/test_internal_physical_returns.py`.

**Current behavior / confirmed source:** `backend/app/modules/orders/models.py:182-236,291-320`; `backend/app/modules/orders/claims_router.py:583-650`.

**Required contract, validation, edge cases, failures and security**

Implement D05, with one return authorization per approved claim, individual claim/order line references, authorized/received/disposed quantities, unit snapshots and version. Receipts and dispositions are append-only operation records linked to inventory commands. The parent order stays delivered; no `returned` order state is introduced. Return state is authorized/receiving/received/closed/cancelled. Report-only reductions, invoices, taxes, payment terms and order totals are not mutated. No historical receipt backfill and no assumption that an approved claim already returned goods.

**Required tests — named path above; inputs and expected outputs**

`test_return_schema_links_same_order_lines`; `test_receipt_operation_is_unique`;
`test_return_upgrade_does_not_rewrite_claims_sales_adjustments_or_invoices`;
`test_received_and_disposed_constraints`.

**Binary acceptance:** Physical return facts are separate from claim decisions and financial/report-only adjustments.

### T027 — Authorize bounded returns against known delivered quantities

**Status:** Implemented locally; follow-up in progress. **Evidence:** `backend/app/modules/orders/return_service.py`, `backend/tests/test_physical_return_validation.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register). The 100-line and duplicate-code correction is in the current uncommitted worktree.

**Requirement served:** G5-01  
**Dependencies:** T026  
**Risk:** H — duplicate claims and over-return

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/orders/return_service.py` (`authorize_return`, `read_return`) and `backend/app/modules/orders/return_router.py`.
MODIFY `backend/app/main.py`, `backend/app/platform/auth/route_inventory.json`.
NEW `backend/tests/integration/test_internal_physical_returns.py` (authorization cases).

**Current behavior / confirmed source:** `backend/app/modules/orders/claims_router.py:583-650`; `backend/app/modules/orders/models.py:120-164,182-236`; `backend/app/modules/orders/lifecycle.py:234-269`.

**Required contract, validation, edge cases, failures and security**

NEW GET/POST `/api/v1/admin/orders/{order_id}/returns`; GET `/api/v1/admin/returns/{id}`. Read requires orders.read; authorize requires orders.manage and inventory.adjust. `authorize_return(db,order_id,actor,ReturnAuthorize)` locks order then claim, proves delivered state, approved same-order claim and same-order claim-item references. Each quantity is positive, ≤claimed quantity and ≤known shipped quantity minus previously received goods and still-open authorized quantities. Under the same order lock, sum across all returns/claims; two approved claims cannot authorize the same remaining goods twice. Unknown fulfillment or incompatible unit snapshot returns 409 FULFILLMENT_UNKNOWN/RETURN_UNIT_BASIS_MISMATCH. Authorization changes no stock or sales report. Replay returns original authorization. Historical unit compatibility uses the complete immutable order-line price_unit/pieces_per_unit/custom_unit_label tuple; missing or differing composition is blocked. The return authorization captures the current inventory_unit_version only after that comparison, so a later unit change invalidates receipt rather than fabricating a historical version.

**Required tests — named path above; inputs and expected outputs**

`test_return_authorization_rejects_other_order_claim`;
`test_two_claims_cannot_over_authorize_delivered_line`;
`test_unknown_legacy_fulfillment_does_not_assume_full_delivery`;
`test_authorization_is_replay_safe_and_has_no_inventory_effect`.

**Binary acceptance:** Every authorization is bounded by approved, known delivered goods without inventing historical facts.

### T028 — Receive returned goods into non-sellable quarantine

**Status:** Implemented locally; follow-up in progress. **Evidence:** `backend/app/modules/orders/return_service.py`, `backend/tests/test_physical_return_validation.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register). The 100-line and duplicate-code correction is in the current uncommitted worktree.

**Requirement served:** G5-01  
**Dependencies:** T027, T014  
**Risk:** H — actual stock receipt and retry integrity

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/orders/return_service.py` (`receive_return`) and `backend/app/modules/orders/return_router.py` (receipt route).
NEW `backend/app/modules/inventory/public.py` export for the return posting operation.
NEW `backend/tests/integration/test_internal_physical_returns.py` (receipt cases).

**Current behavior / confirmed source:** `backend/app/modules/orders/claims_router.py:583-650`; `backend/app/modules/inventory/public.py:1-23`; `backend/tests/test_architecture.py:14-32`.

**Required contract, validation, edge cases, failures and security**

NEW POST `/api/v1/admin/returns/{id}/receipts`, orders.manage+inventory.adjust, C02. Lock order/return/lines before products/balances. Require current return version, active initialized destination bin and tracking enabled. Actual quantity may be partial but cannot exceed authorized-unreceived quantity; validate cumulative actual receipts across returns against shipped quantity under order lock. Post on_hand+q/non_sellable+q/reserved 0; returned goods are never immediately sellable. Persist immutable receipt lines and resulting state (receiving until all authorized units received, then received) in the same transaction. Operation replay cannot receive twice. Codes:409 RETURN_QUANTITY_EXCEEDED,RETURN_TERMINAL,INVENTORY_DISABLED;422 RETURN_LOCATION_INVALID. Actor/reference/reason are compulsory.

**Required tests — named path above; inputs and expected outputs**

`test_partial_return_receipt_adds_quarantine_not_available`: receive3; on_hand+3/non_sellable+3/available unchanged.
`test_lost_receipt_response_replay_does_not_double_stock`;
`test_two_receivers_cannot_exceed_authorization`;
`test_receipt_audit_failure_rolls_back_return_and_inventory`.

**Binary acceptance:** Only physically recorded, bounded receipts increase stock, always in quarantine and exactly once.

### T029 — Inspect, restock, write off and close physical returns

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/orders/return_service.py`, `backend/tests/integration/test_internal_physical_returns.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G5-01  
**Dependencies:** T028  
**Risk:** H — disposition and accounting separation

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/orders/return_service.py` (`inspect_return`, `close_return`, `cancel_return`) and `backend/app/modules/orders/return_router.py`.
NEW `backend/tests/integration/test_internal_physical_returns.py` (disposition cases).

**Current behavior / confirmed source:** `backend/app/modules/orders/models.py:291-320`; `backend/app/modules/orders/lifecycle.py:265-318`; `backend/app/platform/observability/audit.py:37-75`.

**Required contract, validation, edge cases, failures and security**

NEW POST `/api/v1/admin/returns/{id}/inspections`, inventory.approve+orders.manage; POST `/close` and `/cancel`, orders.manage. Inspection requires a different authorized inspector from the receipt actor, current version, same receipt line and remaining quarantine quantity. Restock q posts non_sellable−q with on_hand unchanged; write-off q posts both−q. Do not consume quarantine already disposed. Closure requires all actually received units disposed; if authorized quantity remains unreceived, explicit waive_unreceived=true plus reason closes only that authorization remainder. Cancel only when received0. Closed/cancelled returns are immutable. Changes never post a refund, change invoice/order totals or automatically create/reverse a Group2 sales adjustment. Errors:409 RETURN_DISPOSITION_EXCEEDED,RETURN_NOT_INSPECTED,SELF_APPROVAL_FORBIDDEN.

**Required tests — named path above; inputs and expected outputs**

`test_mixed_inspection_restock_and_writeoff_conserves_stock`: receipt3, restock2/writeoff 1 => available+2, on_hand net+2.
`test_inspection_replay_and_concurrent_double_disposition`;
`test_short_close_requires_explicit_waiver`;
`test_physical_return_preserves_invoice_order_total_and_sales_adjustments`.

**Binary acceptance:** Every received unit is either still quarantined, restocked or written off once; commercial records remain untouched.

### T030 — Add the order-owned physical-return interface

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `admin-frontend/src/api/physicalReturns.ts`, `admin-frontend/src/test/internal-returns.test.tsx`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G5-01  
**Dependencies:** T029, T005  
**Risk:** M — prevent operational/accounting confusion

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `admin-frontend/src/api/physicalReturns.ts`.
NEW `admin-frontend/src/components/dashboard/orders/PhysicalReturnsPanel.tsx`.
MODIFY `admin-frontend/src/components/dashboard/AdminOrderDetailModal.tsx`.
NEW `admin-frontend/src/test/internal-returns.test.tsx`.

**Current behavior / confirmed source:** `admin-frontend/src/components/dashboard/AdminOrderDetailModal.tsx:1-68`; `admin-frontend/src/api/adminOrderDetail.ts:1-82`.

**Required contract, validation, edge cases, failures and security**

Show approved claim selection and known maximum returnable units; do not allow arbitrary claim/order IDs without server validation. Separate Authorize, Receive, Inspect and Close actions, each role-gated and versioned. Label receipt as quarantined and show received/remaining/disposed quantities by original selling unit. A visible notice states that physical return does not issue a refund or change performance adjustments. Use existing separate SalesAdjustmentsPanel unchanged. Retain exact pending command bodies/UUIDs on uncertain outcomes; any new intended receipt gets a new UUID only after an explicit operator action. No automatic network retry or automatic stock disposition.

**Required tests — named path above; inputs and expected outputs**

`return_panel_distinguishes_physical_and_report_only_actions`;
`receipt_error_retains_exact_operation`; `unknown_fulfillment_blocks_receive_with_reason`;
`inspector_cannot_inspect_own_receipt`; `return_controls_keyboard_mobile_localized`.

**Binary acceptance:** Return operators can complete the physical workflow without implying a refund or duplicating stock on retry.

### T031 — Add commercial customer categories without repurposing buyer profiles

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/catalog/customer_pricing_models.py`, `backend/tests/integration/test_internal_customer_categories.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-02  
**Dependencies:** T001  
**Risk:** M — preserve reporting semantics

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/catalog/customer_pricing_models.py` (`CustomerCategory`, `BuyerPriceCategory`, `PricingRevision`, `PricingOperation`).
NEW `backend/app/migrations/versions/066_customer_pricing.py` (D06 category/assignment portion).
MODIFY `backend/app/model_registry.py` and `backend/app/modules/catalog/public.py`.
NEW `backend/tests/integration/test_internal_customer_categories.py`.

**Current behavior / confirmed source:** `backend/app/modules/buyers/models.py:39-103`; `backend/app/modules/catalog/pricing.py:34-48`; `backend/tests/test_architecture.py:14-32`.

**Required contract, validation, edge cases, failures and security**

Commercial category data is owned by catalog; administration coordinates user eligibility through existing public boundaries. Implement D06 category and assignment tables, nullable assignment and a single revision row. Do not add a new auth persona, alter business_type, rewrite order business_type_snapshot, or infer a price tier from historic purchases. Seed no approved business categories; provide UI create choices, not fictional data. Existing buyers have no assignment and retain base/offer pricing. Unique normalized category code, retained inactive categories, optimistic assignment version. IDs use FK references to portal_users without introducing catalog imports from buyers.

**Required tests — named path above; inputs and expected outputs**

`test_066_preserves_business_type_and_order_reporting_snapshot`;
`test_unassigned_legacy_buyer_remains_base_priced`;
`test_category_code_unique_and_assignment_fk`;
`test_catalog_does_not_import_buyers`.

**Binary acceptance:** Pricing categories are independent, versioned commercial data and do not change existing identity or reporting fields.

### T032 — Implement commercial category management and truthful eligibility

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/administration/customer_category_router.py`, `backend/tests/integration/test_internal_customer_categories.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-02  
**Dependencies:** T031  
**Risk:** M — scope approval and archived categories

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/administration/customer_category_router.py`, `backend/app/modules/administration/customer_category_schemas.py`, `backend/app/modules/administration/customer_category_service.py` (`create_customer_category`, `patch_customer_category`, `list_customer_categories`).
MODIFY `backend/app/main.py`, `backend/app/platform/auth/route_inventory.json`.
NEW `backend/tests/integration/test_internal_customer_categories.py` (management cases).

**Current behavior / confirmed source:** `backend/tests/test_architecture.py:14-32`; `backend/app/platform/auth/policy.py:27-55`; `backend/app/modules/buyers/models.py:22-36`.

**Required contract, validation, edge cases, failures and security**

NEW GET/POST `/api/v1/admin/customer-categories`; PATCH `/{id}`. Reads require buyers.read, writes customer.categories.manage. Category fields follow C08. Archive is allowed only when no current buyer assignment and no active price rule references the category; otherwise409 CATEGORY_IN_USE. Name changes preserve code/identity and audit old/new text. No hard delete, implicit VIP enrollment, eligibility scoring or pricing changes in this task. Eligibility for assignment is explicitly an active approved buyer profile; disabling that buyer later does not erase assignment history. Changes take the pricing fence exclusive and increment revision only for effective commercial state changes.

**Required tests — named path above; inputs and expected outputs**

`test_category_archive_requires_assignments_and_rules_cleared`;
`test_category_stale_patch_no_effect`; `test_catalog_staff_cannot_manage_customer_categories`;
`test_category_same_value_patch_is_noop`.

**Binary acceptance:** Only authorized managers can create/change usable categories; active assignments are not silently invalidated.

### T033 — Implement versioned buyer category assignment

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/administration/customer_category_service.py`, `backend/tests/integration/test_internal_customer_categories.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-02  
**Dependencies:** T032  
**Risk:** H — customer-price isolation and assignment races

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/administration/customer_category_service.py` (`put_buyer_price_category`, `get_buyer_price_category`) and `backend/app/modules/administration/customer_category_router.py`.
NEW `backend/tests/integration/test_internal_customer_categories.py` (assignment cases).

**Current behavior / confirmed source:** `backend/app/modules/buyers/models.py:39-103`; `backend/app/platform/auth/policy.py:27-55`; `backend/tests/test_architecture.py:14-32`.

**Required contract, validation, edge cases, failures and security**

NEW GET/PUT `/api/v1/admin/buyers/{buyer_id}/price-category`. GET buyers.read; PUT customer.categories.manage. Coordinate policy→operation→exclusive pricing fence→buyer lock→assignment. Category must be active; target must be active buyer, not Admin/Catalog Staff/Super Admin. First assignment uses expected_version=1 and a stored empty default assignment row created atomically; GET returns version 1/categorynull before a row exists. Null explicitly clears assignment; omission invalid. Same effective value with current version is no-op. Record assignment previous/new/version and bump pricing revision when changed. No side effect on already placed orders, salesperson ownership, profile status or role. Current checkout later uses this context under the shared pricing fence.

**Required tests — named path above; inputs and expected outputs**

`test_assignment_race_has_one_version_winner`;
`test_category_assignment_does_not_change_existing_order_prices`;
`test_inactive_or_nonbuyer_assignment_denied`;
`test_assignment_clear_and_exact_replay`;
`test_revoke_permission_while_waiting_on_fence_prevents_assignment`.

**Binary acceptance:** Buyer category changes are deliberate, isolated and versioned; historic orders and authority remain unchanged.

### T034 — Expose commercial categories and buyer assignment controls

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `admin-frontend/src/api/customerPricing.ts`, `admin-frontend/src/test/internal-customer-categories.test.tsx`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-02  
**Dependencies:** T033  
**Risk:** M — avoid confusing business type and price tier

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `admin-frontend/src/api/customerPricing.ts`.
NEW `admin-frontend/src/components/dashboard/pricing/CustomerCategoriesPanel.tsx`.
MODIFY `admin-frontend/src/components/dashboard/AdminDashboard.tsx` and `admin-frontend/src/components/dashboard/adminDashboardQuery.ts` for an authorized commercial-pricing subview.
NEW `admin-frontend/src/test/internal-customer-categories.test.tsx`.

**Current behavior / confirmed source:** `admin-frontend/src/components/dashboard/AdminDashboard.tsx:1-120`; `admin-frontend/src/components/dashboard/adminDashboardQuery.ts:1-90`; `backend/app/modules/buyers/models.py:75-103`.

**Required contract, validation, edge cases, failures and security**

Use one Pricing subview under catalog/commercial management, not separate navigation for each category. Explain “Pricing category” versus existing business type and salesperson assignment. Show explicit Unassigned/base pricing, current category/version and inactive state. Assignment picker shows minimal buyer ID/business display name from authorized reader; never fetch a general auth directory. Preserve stale-version draft and require refresh. Category-management actions require their capability; catalog-only staff cannot see buyer assignments. New labels and destructive/archive confirmation use shared translations and controls. No automatic migration of existing labels into categories.

**Required tests — named path above; inputs and expected outputs**

`business_type_and_price_category_are_distinct`;
`unassigned_label_does_not_imply_retail`; `assignment_conflict_preserves_choice`;
`catalog_staff_cannot_load_buyer_assignment_reader`; `category_keyboard_mobile_i18n`.

**Binary acceptance:** Managers can distinguish and change commercial categories without altering unrelated buyer attributes.

### T035 — Persist contextual price bands and revisioned commercial context

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/catalog/customer_pricing_models.py`, `backend/tests/integration/test_internal_context_pricing.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-03  
**Dependencies:** T033  
**Risk:** H — exact money, unit basis and rule uniqueness

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/catalog/customer_pricing_models.py` (`CustomerPriceRule`) and `backend/app/modules/catalog/customer_pricing_schemas.py`.
NEW `backend/app/migrations/versions/066_customer_pricing.py` (D06 rule portion).
MODIFY `backend/app/model_registry.py`.
NEW `backend/tests/integration/test_internal_context_pricing.py`.

**Current behavior / confirmed source:** `backend/app/modules/catalog/pricing.py:10-67`; `backend/app/modules/catalog/models.py:44-65`; `backend/app/modules/orders/models.py:120-145`.

**Required contract, validation, edge cases, failures and security**

Implement D06 rule table: exactly one buyer/category target, positive min_quantity, finite positive NUMERIC(14,2), LKR only, version, active state and product selling-unit snapshot. Unique target/product/threshold across active and inactive records; reactivate the existing identity rather than cloning it. Target/product/threshold/basis immutable; price and active can be amended with reason/version. Persist pricing revision in a single row; use a fixed NEW transaction advisory key for shared/exclusive price-context fencing, documented in code and tested against existing policy-lock key. No FX, currency conversion, coupons, stacks, recurring offers or price optimization.

**Required tests — named path above; inputs and expected outputs**

`test_rule_requires_exactly_one_target`; `test_rule_rejects_nonfinite_money_and_invalid_quantity`;
`test_duplicate_target_threshold_race_one_winner`; `test_rule_basis_is_immutable`;
`test_no_historical_price_or_unit_snapshot_backfill`.

**Binary acceptance:** Rules have unambiguous scope, exact prices and durable identities; historical order prices are not rewritten.

### T036 — Manage contextual rules with exact authorization and monotonic bands

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/administration/pricing_router.py`, `backend/tests/integration/test_internal_context_pricing.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-03  
**Dependencies:** T035  
**Risk:** H — unauthorized private prices and contradictory bands

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/administration/pricing_router.py` and `backend/app/modules/administration/pricing_service.py` (`create_price_rule`, `patch_price_rule`, `list_price_rules`).
NEW `backend/app/modules/catalog/customer_pricing.py` (`validate_price_bands`, `pricing_fence`).
MODIFY `backend/app/main.py`, `backend/app/modules/catalog/public.py`, route inventory and architecture public exports.
NEW `backend/tests/integration/test_internal_context_pricing.py` (management cases).

**Current behavior / confirmed source:** `backend/tests/test_architecture.py:14-32,95-130`; `backend/app/platform/auth/permissions.py:1-120`; `backend/app/modules/catalog/pricing.py:71-133`.

**Required contract, validation, edge cases, failures and security**

NEW GET/POST `/api/v1/admin/pricing-rules`; PATCH `/{id}`. All require pricing.rules.manage, with underlying catalog.prices.write/buyers.read. Administration validates active buyer/category through authorized public ownership; catalog owns the rule data/algorithm and does not import buyers. Under exclusive pricing fence, lock affected product/rules and validate that larger active thresholds for the same target never have a higher price. A product basis mismatch or archived target fails422 PRICE_RULE_TARGET_INVALID/PRICE_UNIT_MISMATCH; contradictory bands422 PRICE_BAND_NON_MONOTONIC; stale version 409. Increment revision and audit effective changes atomically; no-op edits do not increment. A price rule can be above a temporarily discounted offer; the resolver selects the lower eligible price rather than applying a stack.

**Required tests — named path above; inputs and expected outputs**

`test_price_rule_management_requires_all_prerequisites`;
`test_nonmonotonic_bands_rejected_without_revision_change`;
`test_rule_update_and_checkout_share_one_fence_order`;
`test_inactive_target_and_unit_mismatch_rejected`;
`test_rules_reader_does_not_exist_for_buyers`.

**Binary acceptance:** Only authorized managers can change valid contextual rules; concurrent pricing cannot produce a mixed commercial context.

### T037 — Implement one deterministic buyer/quantity price resolver

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/catalog/customer_pricing.py`, `backend/tests/test_architecture.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-03  
**Dependencies:** T036  
**Risk:** H — price correctness

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/catalog/customer_pricing.py` (`PricingContext`, `ContextPriceSnapshot`, `resolve_context_price`, `context_price_expression`, `load_pricing_context`).
MODIFY `backend/app/modules/catalog/public.py` (explicit exports) and `backend/tests/test_architecture.py` (`EXPECTED_PUBLIC_EXPORTS`).
NEW `backend/tests/test_internal_context_pricing.py`.

**Current behavior / confirmed source:** `backend/app/modules/catalog/pricing.py:26-67`; `backend/app/modules/catalog/public.py:1-58`; `backend/tests/test_architecture.py:95-130`.

**Required contract, validation, edge cases, failures and security**

NEW pure `resolve_context_price(product, *, as_of:datetime, quantity:int, buyer_band:RuleSnapshot|None, category_band:RuleSnapshot|None) -> ContextPriceSnapshot`. Select each target's greatest eligible threshold using aggregate quantity for that product. Compare its price with existing base/active-offer result, choose lowest; ties buyer→category→offer→base. Snapshot winning rule/version plus price/unit/composition/revision, but do not expose other target rules. `context_price_expression` must implement the same ordering in SQL using bound authenticated context, not browser-supplied buyer IDs. `load_pricing_context(db, actor)` uses actor.id only for buyer or supported-buyer identity; staff catalog view remains base/offer unless an explicitly authorized admin preview is implemented later. No per-product query loop; batch eligible rule retrieval. Null assignment means no category candidate.

**Required tests — named path above; inputs and expected outputs**

`test_context_price_exact_fixture`: base 100/offer 90/category80@10/buyer85@1 =>qty1=85,qty10=80.
`test_equal_price_tie_precedence_is_stable`; `test_duplicate_lines_choose_aggregate_band`;
`test_sql_python_context_price_parity`: boundary quantities1,9,10,11 plus offer starts/ends.
`test_other_buyer_rule_never_enters_candidates`; `test_money_rounding_and_invalid_unit_rejection`.

**Binary acceptance:** SQL and Python produce the same exact price and source for every fixture; rules never stack or cross buyers.

### T038 — Propagate contextual prices through all buyer catalog read surfaces

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/catalog/service.py`, `backend/tests/integration/test_internal_context_catalog.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-03  
**Dependencies:** T037, T016  
**Risk:** H — pagination and cache isolation

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY `backend/app/modules/catalog/service.py` (`_apply_sort`, `_build_cursor_condition`, `catalog_product_row`, `list_catalog_products`), `backend/app/modules/catalog/products_router.py` (`_product_row`, `list_catalog`, `list_catalog_v2` and `catalog_detail`), and `backend/app/modules/reporting/portal_router.py` (`_build_portal_data`).
NEW `backend/tests/integration/test_internal_context_catalog.py`.

**Current behavior / confirmed source:** `backend/app/modules/catalog/service.py:553-675,755-815`; `backend/app/modules/catalog/products_router.py:185-435`; `backend/app/modules/reporting/portal_router.py:40-136`. `backend/app/modules/catalog/products_router.py:808-854`.

**Required contract, validation, edge cases, failures and security**

Thread one request-derived PricingContext through cards, detail, compatibility listing, cursor listing and buyer bootstrap. Listing price is explicitly for the minimum valid selling quantity and includes `pricedForQuantity` plus `quantityPricingAvailable`. Price sort and cursor seek use exactly that contextual SQL value; add server-derived context fingerprint/revision to the cursor and reject mismatch/expired context with 409 CATALOG_PRICE_CONTEXT_CHANGED rather than mixing pages. Continue existing scheduled-offer boundary expiry. Buyer result caching must be private/no-store or keyed to effective principal/category version/pricing revision; never reuse one buyer's price response for another. Preserve existing public-offer filter semantics: tier discount alone is not a scheduled offer. Existing hidden-stock, images, category hierarchy and canonical/compat response fields remain compatible.

**Required tests — named path above; inputs and expected outputs**

`test_two_buyers_have_isolated_prices_on_all_catalog_surfaces`;
`test_contextual_price_sort_and_cursor_have_no_duplicates`;
`test_assignment_or_rule_revision_invalidates_price_cursor`;
`test_minimum_quantity_card_price_matches_quote`;
`test_staff_catalog_base_view_does_not_leak_buyer_contract_prices`.

**Binary acceptance:** Every buyer catalog surface uses the same authorized minimum-quantity price; sorting/cursors cannot mix principals or price revisions.

### T039 — Add quantity-aware quotes and revalidate contextual pricing at submission

**Status:** Implemented locally; follow-up in progress. **Evidence:** `backend/app/modules/catalog/quote_router.py`, `backend/tests/integration/test_internal_context_checkout.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register). The duplicate-line quote correction is in the current uncommitted worktree.

**Requirement served:** G4-03  
**Dependencies:** T038, T013  
**Risk:** H — authoritative checkout and stale carts

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/catalog/quote_router.py` (`quote_buyer_prices`) and quote schemas in `backend/app/modules/catalog/customer_pricing_schemas.py`.
MODIFY `backend/app/modules/inventory/services.py` (`lock_and_validate_products_for_order`, `get_current_reorder_items`) and `backend/app/modules/orders/router.py` (`create_order`).
MODIFY `backend/app/main.py`, `backend/app/modules/catalog/public.py`, `backend/app/platform/auth/route_inventory.json`.
NEW `backend/tests/integration/test_internal_context_checkout.py`.

**Current behavior / confirmed source:** `backend/app/modules/inventory/services.py:32-163,200-333`; `backend/app/modules/orders/router.py:275-445`; `buyers-frontend/src/components/catalog/CartDrawer.tsx:260-340`.

**Required contract, validation, edge cases, failures and security**

NEW POST `/api/v1/buyer/pricing/quote`, buyer-owned read, PriceQuoteIn, private/no-store, no reservation or mutation. Return exact decimal-string prices, line totals, total, unit snapshots and pricing context revision for the actual quantities. At order creation retain existing idempotency lookup before mutable price work; then shared pricing fence→buyer snapshot→sorted product locks, resolve current context and compare supplied expected price/unit/composition. Preserve existing PRICE_CHANGED recovery shape; adding optional expected rule/revision metadata must not make old clients invalid. Snapshot resolved price/source/rule/version on NEW order-line fields, leaving old lines nullable. Reorder uses current authorized context and explicitly flags changed price/basis. A quote is not a price lock or stock reservation; submission remains authoritative.

**Required tests — named path above; inputs and expected outputs**

`test_quote_uses_aggregate_quantity_without_reserving`;
`test_price_rule_change_after_quote_requires_review`;
`test_rule_update_racing_submit_serializes_one_complete_price_context`;
`test_idempotent_order_replay_retains_original_prices_after_assignment_change`;
`test_reorder_uses_current_price_but_preserves_original_order`.

**Binary acceptance:** Quoted quantity prices are consistent, and submit cannot silently use stale or another buyer's pricing; replay preserves the original order.

### T040 — Make buyer cart review quantity-aware without unsafe automatic resubmission

**Status:** Implemented locally; follow-up in progress. **Evidence:** `buyers-frontend/src/api/pricing.ts`, `buyers-frontend/src/test/checkout-metadata.test.tsx`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register). The unit-change invalidation correction is in the current uncommitted worktree.

**Requirement served:** G4-03  
**Dependencies:** T039  
**Risk:** H — stale quote and duplicate order UX

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `buyers-frontend/src/api/pricing.ts` (`quotePrices`).
MODIFY `buyers-frontend/src/components/catalog/CartDrawer.tsx` (quantity review/submit), with a NEW pure helper `buyers-frontend/src/components/catalog/quoteState.ts`.
NEW `buyers-frontend/src/test/internal-context-checkout.test.tsx`.

**Current behavior / confirmed source:** `buyers-frontend/src/components/catalog/CartDrawer.tsx:1-45,260-340`; `backend/app/modules/orders/schemas.py:1-36`.

**Required contract, validation, edge cases, failures and security**

Replace quantity-blind review hydration with the owning bulk quote client; retain existing receipt/error/idempotency behavior. Invalidate quote when product quantity, unit, principal or pending intent changes; cancel obsolete reads and ignore late responses. Show exact server line totals, applied source label and priced quantity; do not calculate the authoritative price from a client-side discount rule. Maintain the received decimal string for expected unit price on submission. A changed quote requires explicit review/confirm; unknown stock/price errors never show success. Retain the original order submission UUID/body after ambiguous outcomes; refreshing a quote must not rewrite an unresolved order submission. Product cards may display minimum-quantity price with clear “quantity pricing available” information from T038; no unsafely computed volume-discount preview.

**Required tests — named path above; inputs and expected outputs**

`quote_invalidated_on_quantity_and_identity_change`;
`late_old_quantity_quote_is_ignored`;
`changed_price_requires_explicit_confirmation`;
`unresolved_order_submission_is_not_repriced_or_rekeyed`;
`quote_decimal_strings_reach_submission_unchanged`.

**Binary acceptance:** Cart review reflects the actual selected quantities and never auto-submits, rekeys or silently reprices an uncertain order.

### T041 — Add only the pinned local workbook parsers

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/requirements.in`, `backend/tests/test_internal_import_dependency_contract.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-06  
**Dependencies:** T040  
**Risk:** M — untrusted document parser supply chain

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY `backend/requirements.in` (runtime requirements) and `backend/requirements.txt` (hashed resolved lock).
NEW `backend/tests/test_internal_import_dependency_contract.py` (`test_import_parser_security_dependencies_are_pinned`).

**Current behavior / confirmed source:** `backend/requirements.in:1-19`; `backend/requirements.txt:1-10` establishes the generated hashed-lock convention.

**Required contract, validation, edge cases, failures and security**

Propose local runtime dependencies openpyxl==3.1.5, defusedxml==0.7.1 and et-xmlfile==2.0.0; resolve using the verified repository lock command, retaining existing package versions unless the resolver demonstrates an unavoidable conflict. Do not use Microsoft Graph, Office automation or a hosted conversion API. Production importer must fail closed if the protected XML parser is unavailable. The source specification does not authorize installing them during this audit. D06 pricing can ship before these import tasks; this dependency is a recommended feature sequence, not a requirement to install a provider.

**Required tests — named path above; inputs and expected outputs**

`test_import_parser_security_dependencies_are_pinned`: exact three versions, defusedxml enabled.
`test_parser_import_fails_closed_without_xml_guard`: missing guard yields controlled startup/import readiness error, not unsafe fallback.

**Binary acceptance:** Only the three approved local additions and their integrity hashes change; no external API configuration or unrelated upgrades are introduced.

### T042 — Implement bounded CSV and XLSX decoding

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/catalog/import_parser.py`, `backend/tests/test_internal_catalog_import_parser.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-06  
**Dependencies:** T041  
**Risk:** H — hostile uploads and resource exhaustion

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/catalog/import_parser.py` (`parse_catalog_file`, `validate_xlsx_container`, `ParsedSheet`, `ParsedRow`, `ParseIssue`).
NEW `backend/tests/test_internal_catalog_import_parser.py`.

**Current behavior / confirmed source:** `backend/app/modules/catalog/products_router.py:1971-2006` currently receives JSON; parser entry points and limits below are NEW.

**Required contract, validation, edge cases, failures and security**

`parse_catalog_file(data:bytes, *, filename:str, sheet_name:str|None) -> ParsedSheet` is a synchronous, pure function with no network/filesystem writes. Accept UTF-8/UTF-8-BOM CSV and unencrypted .xlsx only; reject .xls/.xlsm, macro parts, external relationships, embedded objects, encrypted ZIPs, formula cells and unsupported archive entries. Limit upload 8MiB, aggregate uncompressed XML32MiB, ratio 100, ZIP entries2000, rows 5000 excluding header, columns 64, cell text10000 characters, and sheets 20. Detect file signature rather than trusting MIME/extension. CSV uses the standard library with newline-aware quoting and explicit comma/tab/semicolon delimiter supplied from a three-value allowlist, default comma; do not guess a delimiter on commit. XLSX requires explicit sheet selection when more than one nonempty sheet exists. First row is the header; reject blank/duplicate normalized headers. Use verified openpyxl.load_workbook(BytesIO(data), read_only=True, data_only=False, keep_links=False, keep_vba=False); iterate values with a row/column counter rather than trusting worksheet dimensions; always close workbook. Formula cells are rejected even with cached values. Bound execution through the existing CPU-offload convention after inspecting its disk implementation, or use asyncio.to_thread guarded by a local semaphore(2); no new worker service. Return 413 IMPORT_LIMIT_EXCEEDED;422 IMPORT_FORMAT_UNSUPPORTED, IMPORT_ENCODING_INVALID, IMPORT_SHEET_REQUIRED, IMPORT_FORMULA_FORBIDDEN, IMPORT_HEADER_INVALID or IMPORT_FILE_INVALID. Do not log cell contents or execute formulas. Allowed ZIP members are [Content_Types].xml, _rels/.rels, docProps/app.xml, docProps/core.xml, docProps/custom.xml, xl/workbook.xml, xl/_rels/workbook.xml.rels, xl/styles.xml, xl/sharedStrings.xml, xl/theme/theme[0-9]+.xml and xl/worksheets/sheet[0-9]+.xml. Reject duplicate normalized members, absolute/traversal paths, symlinks, worksheet relationships and every other member with 422 IMPORT_FORMAT_UNSUPPORTED. Validate relationship targets are internal normalized members; a URL/external target is forbidden even if keep_links=False. This intentionally limited table-import profile may reject workbooks with charts, drawings or embedded files; show a clear unsupported-content error rather than stripping it silently.

**Required tests — named path above; inputs and expected outputs**

`test_csv_bom_quotes_multiline_and_trilingual_values`: exact cells and row numbers.
`test_xlsx_formula_macro_external_relation_rejected`: each fixture returns the named422 code.
`test_zip_bomb_ratio_row_column_and_cell_caps`: first exceeded cap returns 413 before unbounded allocation.
`test_xlsx_multiple_sheets_requires_selection`; `test_malformed_and_encrypted_archive_is_controlled`.

**Binary acceptance:** Both formats yield bounded raw rows or deterministic errors without evaluating formulas, following links or retaining an uploaded file.

### T043 — Persist immutable reviewed import and bulk-edit plans

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/catalog/import_models.py`, `backend/tests/integration/test_internal_catalog_change_plans.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-06/G4-07  
**Dependencies:** T042  
**Risk:** M — preview/commit integrity

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/catalog/import_models.py` (`CatalogChangePlan`, `CatalogChangePlanRow`).
NEW `backend/app/migrations/versions/067_catalog_change_plans.py` (D07).
MODIFY `backend/app/model_registry.py` (model imports and **all**).
NEW `backend/tests/integration/test_internal_catalog_change_plans.py`.

**Current behavior / confirmed source:** `backend/app/modules/catalog/products_router.py:1971-2017,2240-2476`; `backend/app/model_registry.py:1-97`.

**Required contract, validation, edge cases, failures and security**

Implement D07. A plan is actor-owned, expires24h after creation, and is immutable after preview. Header includes kind import|bulk_edit|inventory_proposals, source_hash, canonical plan_hash, normalized options, row/error counts and commit result. Rows contain normalized intended fields, source row number, explicit create/update action, stable generated SKU for creates, expected_updated_at for updates, safe diff and field errors. Enforce at most 10 unexpired uncommitted plans per actor and16MiB normalized payload per plan; exceeding returns 409 IMPORT_PLAN_LIMIT or413 IMPORT_LIMIT_EXCEEDED. Raw upload bytes are discarded after parsing; persist no email/phone/auth fields. Only the header commit metadata may change. Expired uncommitted plans can be purged in a bounded actor-owned cleanup transaction on plan creation; never delete committed plan/audit evidence automatically. Use database uniqueness on plan_id,row_number and commit operation UUID. No import job or provider configuration.

**Required tests — named path above; inputs and expected outputs**

`test_plan_rows_are_immutable_after_creation`; `test_plan_actor_isolation`;
`test_plan_expiry_does_not_delete_committed_history`;
`test_plan_count_and_payload_caps`; `test_067_migration_preserves_catalog`.

**Binary acceptance:** Commit inputs can be reconstructed exactly from an immutable actor-owned plan; no business product changes occur when a plan is stored.

### T044 — Build column mapping and authoritative import previews

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/catalog/import_schemas.py`, `backend/tests/integration/test_internal_catalog_import_preview.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-06  
**Dependencies:** T043, T015, T037  
**Risk:** H — accidental field replacement and SKU drift

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/catalog/import_schemas.py` (`ImportMapping`, `ImportPreviewOptions`, `ChangePlanOut`, `ChangePlanRowOut`).
NEW `backend/app/modules/catalog/import_service.py` (`preview_import`, `read_change_plan`, `canonical_plan_hash`).
NEW `backend/app/modules/catalog/import_router.py` (`preview_catalog_import`, `get_catalog_change_plan`).
MODIFY `backend/app/modules/catalog/products_router.py` (extract a non-mutating validation/projection helper from execute_bulk_upsert only where needed), `backend/app/main.py` (router registration), `backend/app/platform/auth/route_inventory.json`.
NEW `backend/tests/integration/test_internal_catalog_import_preview.py`.

**Current behavior / confirmed source:** `backend/app/modules/catalog/products_router.py:857-1018,1971-2180,2240-2305`; `backend/app/modules/catalog/access.py:27-65`; `backend/app/main.py:135-169`.

**Required contract, validation, edge cases, failures and security**

NEW POST /api/v1/admin/catalog-imports/preview accepts multipart file plus a JSON options field; options specify mode create_only|update_only|upsert, delimiter comma|tab|semicolon, optional sheet, mapping {source_header:target_field}, and blank_policy {target_field:keep|clear}. NEW GET /api/v1/admin/catalog-change-plans/{plan_id}?page=1&limit=25 returns actor-owned bounded preview. Required permission is catalog.read plus every effective product-change permission before any sensitive diff is returned. Allowed scalar targets: sku,name,description,category,pack,price,price_unit,pieces_per_unit,custom_unit_label,old_price,offer_price,offer_starts_at,offer_ends_at,badge,minimum_order,order_increment,max_quantity,featured_rank,show_stock_to_buyers,active,stock. Optional localized and additional_category_ids accept strict JSON cells validated by existing schemas; image URLs/uploads are deliberately not imported by this new file flow. No duplicate target mappings; unknown fields are422 IMPORT_MAPPING_INVALID. For updates, unmapped/keep-blank fields are absent from the patch; clear only nullable fields; never treat blank as zero. Create rows must supply existing required fields and current selling-unit requirements. Parse money exactly, booleans only true/false, integer text canonically, and aware ISO datetimes; reject ambiguous locale dates/numbers. Existing-product stock change is a row error USE_INVENTORY_ADJUSTMENT; new-product initial stock uses T015. Enforce complete scheduled-offer fields. Preserve current SKU matching semantics; duplicate explicit SKUs are row errors; generated SKUs are fixed in the preview, not generated again at commit. Mode/action mismatch is a row error. Preview checks all 5,000 bounded rows, stores normalized errors/diffs, but never creates products, claims media, changes stock, changes prices or creates a success-mutation audit. Plan hash includes actor, mode, normalized fields, resolved SKUs, row versions and schema_version1.

**Required tests — named path above; inputs and expected outputs**

`test_preview_never_mutates_products_stock_or_audit`: before/after equality.
`test_unmapped_and_keep_blank_preserve_existing_fields`; `test_clear_nonnullable_and_partial_offer_fail`;
`test_duplicate_sku_and_mode_mismatch_have_source_row_numbers`;
`test_preview_stock_correction_is_not_applied`;
`test_preview_cannot_disclose_unauthorized_price_diffs`.

**Binary acceptance:** An operator can inspect every intended change/error using stable row numbers and a hash-bound plan before any business write.

### T045 — Commit an import plan atomically with exact replay

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/catalog/import_service.py`, `backend/tests/integration/test_internal_catalog_import_commit.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-06  
**Dependencies:** T044  
**Risk:** H — batch atomicity and duplicate products

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY NEW `backend/app/modules/catalog/import_service.py` (`commit_change_plan`) and `backend/app/modules/catalog/import_router.py` (`commit_catalog_change_plan`).
MODIFY `backend/app/modules/catalog/products_router.py` (`execute_bulk_upsert`, narrow reviewed-plan adapter).
NEW `backend/tests/integration/test_internal_catalog_import_commit.py`.

**Current behavior / confirmed source:** `backend/app/modules/catalog/products_router.py:2009-2017,2240-2476`; `backend/app/modules/catalog/router.py:156-220`; `backend/app/platform/database/database.py:175-214`.

**Required contract, validation, edge cases, failures and security**

NEW POST /api/v1/admin/catalog-change-plans/{plan_id}/commit uses PlanCommit. C02 applies: current permissions, actor-owned plan, UUID/hash lock, then canonical plan hash; require zero row errors and nonexpired uncommitted plan. Same committed plan plus same actor/UUID/body returns the original summary; another operation ID on a committed plan returns 409 PLAN_ALREADY_COMMITTED. Lock products/categories in canonical order and revalidate all expected_updated_at values, categories, pricing unit versions and fixed create-SKU availability before changing any product. Any drift returns 409 PLAN_STALE; expired returns 410 PLAN_EXPIRED; invalid returns 409 PLAN_INVALID. Do not regenerate reviewed SKUs on collision. Reuse owning product validation/mutation behavior, preserving unmapped fields; do not feed sparse updates through defaults that clear fields. Commit product changes, new-product opening ledger, per-row before/after audit with plan ID/source row, plan result and operation success atomically. Return counts created/updated/unchanged, product IDs and resolved SKUs with replay marker; detail is paginated. A connection loss after commit is recoverable by identical retry/read-plan; no automatic re-POST. Existing direct JSON bulk semantics remain compatible except the explicit T015 stock boundary.

**Required tests — named path above; inputs and expected outputs**

`test_commit_replay_returns_identical_product_ids_and_no_duplicate_audit`;
`test_one_stale_row_rolls_back_entire_batch`;
`test_reviewed_generated_sku_collision_returns_plan_stale`;
`test_audit_failure_rolls_back_products_and_opening_balances`;
`test_permission_revoked_after_preview_denies_without_bytes_or_writes`.

**Binary acceptance:** Exactly the reviewed plan is committed once, or no row is changed; uncertain outcomes never create a second batch.

### T046 — Deliver the import mapping, preview and recovery UI

**Status:** Implemented locally; follow-up in progress. **Evidence:** `admin-frontend/src/api/catalogImports.ts`, `admin-frontend/src/test/internal-catalog-import.test.tsx`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register). Localized parser-error guidance is in the current uncommitted worktree.

**Requirement served:** G4-06  
**Dependencies:** T045  
**Risk:** M — user confirmation and recovery

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `admin-frontend/src/api/catalogImports.ts` (`previewCatalogImport`, `getCatalogChangePlan`, `commitCatalogChangePlan`).
NEW `admin-frontend/src/components/dashboard/catalog/CatalogImportDialog.tsx` (`CatalogImportDialog`).
MODIFY `admin-frontend/src/components/dashboard/AdminDashboard.tsx` (`AdminDashboard`, catalog action integration).
NEW `admin-frontend/src/test/internal-catalog-import.test.tsx`.
NEW `e2e/internal-catalog-import.spec.ts`.

**Current behavior / confirmed source:** `admin-frontend/src/components/dashboard/AdminDashboard.tsx:19-40,69-120`; `backend/app/modules/catalog/products_router.py:1971-2006`.

**Required contract, validation, edge cases, failures and security**

Use existing shared Dialog and owning API client. Stages select-file → map/options → server-preview → explicit commit → result. Show mode, chosen sheet/delimiter, create/update/unchanged/error counts, paginated diffs and source-row errors; never show a commit button enabled while errors exist or permission is denied. No browser formula evaluation and no auto-upload before operator selection. Commit must identify plan hash; retain exact sealed operation/body and plan ID across dialog close/reopen in the same authenticated context after an ambiguous response. Disable changing the unresolved plan until status is read; clear on principal change. PLAN_STALE requires a new preview and explicit confirmation; no silent overwrite. Warn that stock corrections use inventory approval and image changes use existing media controls. New strings and API error localization follow C04.

**Required tests — named path above; inputs and expected outputs**

`test_commit_disabled_for_invalid_or_stale_plan`;
`test_mapping_does_not_send_unmapped_fields`;
`test_lost_commit_response_reopens_with_same_uuid_and_hash`;
`test_principal_change_clears_import_plan`;
E2E `import_preview_commit_replay_and_invalid_batch` with two creates and one update.

**Binary acceptance:** Import is usable with keyboard and 360px layout, exposes the actual server preview, and handles failure/retry without claiming uncommitted success.

### T047 — Create sparse controlled bulk-edit previews

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/catalog/bulk_edit_schemas.py`, `backend/tests/integration/test_internal_catalog_bulk_edit.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-07  
**Dependencies:** T043, T045  
**Risk:** M — unintended field defaults

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/catalog/bulk_edit_schemas.py` (`BulkEditPreview`, `BulkInventoryProposalPreview`).
MODIFY NEW `backend/app/modules/catalog/import_service.py` (`preview_bulk_edit`) and `backend/app/modules/catalog/import_router.py` (`preview_catalog_bulk_edit`).
NEW `backend/tests/integration/test_internal_catalog_bulk_edit.py`.

**Current behavior / confirmed source:** `backend/app/modules/catalog/products_router.py:2240-2476`; `backend/app/modules/catalog/access.py:27-65`.

**Required contract, validation, edge cases, failures and security**

NEW POST /api/v1/admin/catalog-bulk-edits/preview. `mode:catalog|inventory_proposals` is mandatory and cannot mix scopes. Catalog mode has1…500 distinct product IDs, expected_updated_at per product, reason, and explicit changes drawn from name/description/category/additional_category_ids/price/offer fields/badge/featured_rank/minimum_order/order_increment/max_quantity/show_stock_to_buyers/active. Unit composition, image mutations and stock are not silently part of this new batch editor; use owning dedicated flows. Omitted fields are preserved, null only clears nullable fields, and no effective changes yields422 EMPTY_BULK_EDIT. Validate every selected row and current permissions, then persist D07 plan/diffs. Selection is explicit IDs, never an unbounded mutable “all results” query. Inventory mode accepts1…100 product/location lines, expected_balance_version, signed deltas and reason_code/reason; preview adjustment proposals under T019 and clearly reports pending_approval, not applied stock. Plan immutable and actor-bound.

**Required tests — named path above; inputs and expected outputs**

`test_sparse_bulk_price_edit_preserves_category_stock_media_and_units`;
`test_unbounded_filter_selection_rejected`;
`test_bulk_stock_is_proposal_mode_only`;
`test_same_field_values_are_not_fabricated_mutations`.

**Binary acceptance:** Every batch shows only intended changes; a stock-correction batch can create approval proposals but cannot apply inventory.

### T048 — Commit bulk catalog changes or adjustment proposals through owning services

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/catalog/import_service.py`, `backend/tests/integration/test_internal_bulk_inventory_boundary.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-07  
**Dependencies:** T047, T020  
**Risk:** H — alternate writer prevention

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY NEW `backend/app/modules/catalog/import_service.py` (`commit_change_plan`) and NEW `backend/app/platform/inventory_hooks.py` (one explicit `submit_inventory_adjustment_plan` callback).
MODIFY `backend/app/main.py` (callback registration) and `backend/app/modules/inventory/public.py` (public proposal command export).
NEW `backend/tests/integration/test_internal_bulk_inventory_boundary.py`.

**Current behavior / confirmed source:** `backend/tests/test_architecture.py:14-32`; `backend/app/platform/notification_hooks.py:1-34`; `backend/app/modules/catalog/access.py:22-65`.

**Required contract, validation, edge cases, failures and security**

Catalog mode uses T045 exact plan/version/replay rules with per-row audit. Inventory mode performs no product projection mutation: a typed registered callback submits exactly one T019 adjustment proposal containing the reviewed bounded lines, linked to plan ID and operation UUID. Callback signature `(db:AsyncSession, actor:AuthenticatedUser, request:AdjustmentCreate, *, source_plan_id:int, request_id:str|None) -> AdjustmentOut`; define types in domain-neutral protocol or pass an immutable primitive DTO so catalog imports neither inventory models nor schemas. The owning inventory service rechecks versions/permissions and returns submitted; a separate eligible operator applies it. Plan commit success means proposal created and must be labeled so. Missing callback503, any line version 409, proposal/audit failure rollback plan and proposal. No generic workflow engine.

**Required tests — named path above; inputs and expected outputs**

`test_bulk_inventory_commit_leaves_balances_unchanged_until_second_approver`;
`test_bulk_proposal_replay_does_not_duplicate_proposal`;
`test_missing_inventory_callback_fails_closed`;
`test_bulk_catalog_mode_cannot_smuggle_stock`;
`test_architecture_graph_has_no_catalog_to_inventory_cycle`.

**Binary acceptance:** Bulk edits cannot bypass independent inventory approval or domain ownership; replay is safe in both modes.

### T049 — Add bounded selection and explicit bulk-edit confirmation UI

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `admin-frontend/src/components/dashboard/catalog/CatalogBulkEditDialog.tsx`, `admin-frontend/src/test/internal-catalog-bulk-edit.test.tsx`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G4-07  
**Dependencies:** T048  
**Risk:** M — misleading batch status

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `admin-frontend/src/components/dashboard/catalog/CatalogBulkEditDialog.tsx` (`CatalogBulkEditDialog`).
MODIFY NEW `admin-frontend/src/api/catalogImports.ts`.
MODIFY `admin-frontend/src/components/dashboard/AdminDashboard.tsx` (explicit selected-product action).
NEW `admin-frontend/src/test/internal-catalog-bulk-edit.test.tsx`.

**Current behavior / confirmed source:** `admin-frontend/src/components/dashboard/AdminDashboard.tsx:19-40,69-120`; `backend/app/modules/catalog/products_router.py:1971-2006`.

**Required contract, validation, edge cases, failures and security**

Keep explicit ID selection with a visible selected count; clear selections on principal loss, not unrelated display sorting. Show only fields operator chose to change, allow clear only for nullable fields and display each preview's before/after values. Separate inventory correction action and pending-approval outcome. Confirmation identifies selected count, mode, reason and hash. Use exact uncertain-outcome recovery from T046 as a concrete shared helper only if both dialogs need it; no broad form framework. Never say stock updated after proposal submission. Preserve existing individual product edit and category management routes. Creating pricing/category rules is independent from importing product base prices; this bulk editor does not silently create private customer price contracts.

**Required tests — named path above; inputs and expected outputs**

`test_unchecked_fields_are_omitted_from_bulk_request`;
`test_inventory_proposal_success_does_not_claim_stock_changed`;
`test_selection_and_preview_clear_on_permission_loss`;
`test_bulk_conflict_requires_new_preview`.

**Binary acceptance:** Operators can review a bounded batch and distinguish applied catalog changes from inventory awaiting approval.

### T050 — Add a minimal assigned-task model and immutable history

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/tasks/models.py`, `backend/tests/test_architecture.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G6-01/G6-03  
**Dependencies:** T001  
**Risk:** M — ownership boundaries

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/tasks/__init__.py`, `backend/app/modules/tasks/models.py` (`InternalTask`, `TaskHistory`, `TaskOperation`), `backend/app/modules/tasks/schemas.py` (`TaskCreate`, `TaskPatch`, `TaskOut`) and `backend/app/modules/tasks/public.py`.
NEW `backend/app/migrations/versions/068_internal_tasks.py` (D08 core).
MODIFY `backend/app/model_registry.py` and `backend/tests/test_architecture.py` (explicit tasks dependency/public contract).
NEW `backend/tests/integration/test_internal_task_schema.py`.

**Current behavior / confirmed source:** `backend/app/model_registry.py:1-97`; `backend/app/main.py:135-169`; `backend/tests/test_architecture.py:14-32,35-210`.

**Required contract, validation, edge cases, failures and security**

Implement D08 with task title/description/assignee/creator/priority/due_at/status/version and append-only action history. No project board, subtasks, comments, attachments or reminder scheduler. TaskOperation supports create/update/transition/context command replay, tied to actor, hash, task ID and committed result. Set initial status pending; completion fields nullable until completed. Task creation is not authorization provisioning: no role/default-grant changes. Add tasks to architecture dependency expectations with only buyers/catalog/orders/inventory public façades; introduce no reverse dependency into these features. Keep model registry explicit.

**Required tests — named path above; inputs and expected outputs**

`test_task_schema_rejects_unknown_status_and_priority`;
`test_task_version_positive_and_assignee_fk`;
`test_task_history_is_append_only`;
`test_no_unapproved_module_dependency_edges`.

**Binary acceptance:** A constrained internal task exists independently from orders and stock, with immutable history and no implicit permission grants.

### T051 — Implement permission-scoped task creation, reassignment and basic reads

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/tasks/service.py`, `backend/tests/integration/test_internal_task_authorization.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G6-01  
**Dependencies:** T050  
**Risk:** H — horizontal privilege escalation

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/tasks/service.py` (`create_task`, `patch_task`, `read_task`, `list_tasks`, `list_eligible_assignees`) and `backend/app/modules/tasks/router.py`.
MODIFY `backend/app/main.py` (tasks router) and `backend/app/platform/auth/route_inventory.json`.
NEW `backend/tests/integration/test_internal_task_authorization.py`.

**Current behavior / confirmed source:** `backend/app/platform/auth/identity.py:7-35`; `backend/app/platform/auth/route_policy.py:17-77`; `backend/app/modules/buyers/models.py:22-103`; `backend/app/main.py:135-169`.

**Required contract, validation, edge cases, failures and security**

NEW /api/v1/admin/tasks: GET bounded basic list and POST TaskCreate; GET/PATCH /{task_id}; GET /assignees declared before /{task_id}. Create/reassign/edit requires tasks.manage; reads require tasks.read and task.assignee_id==actor.id unless tasks.manage is effective; creation alone does not confer manager scope. Assignees must be active linked admin/catalog_staff and have effective tasks.read+tasks.update; reject422 TASK_ASSIGNEE_INELIGIBLE. The eligible-assignee picker requires tasks.manage and returns minimal person fields. Record assignment under shared policy lock and lock both changed staff profiles in ascending ID order before task lock when needed; this explicit staff-validation suborder precedes the task header and is used by security writers consistently. Closed task metadata cannot change until reopened;409 TASK_COMPLETED. New assignment never grants the assignee orders/buyers/inventory access. GET other staff's task returns 404, not a title-leaking403; list supports status, assignee for managers, priority and stable created_at/id sorting. C02 for create; PATCH requires expected_version, has immutable creator/ID/created_at, and appends task history plus redacted audit. Inactive assignee remains visible in authorized history; manager can reassign to an eligible user.

**Required tests — named path above; inputs and expected outputs**

`test_staff_reads_only_assigned_tasks_and_cannot_reassign`;
`test_manager_create_replay_and_assignment_race`;
`test_inactive_or_unlinked_or_ungranted_assignee_rejected`;
`test_revoked_manager_cannot_replay_create`;
`test_no_email_or_auth_id_in_assignee_picker`.

**Binary acceptance:** Only managers delegate/edit tasks, and ordinary staff see only currently assigned tasks without gaining linked-business permissions.

### T052 — Expose basic delegation and assigned-task detail

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `admin-frontend/src/api/tasks.ts`, `admin-frontend/src/test/internal-tasks-delegation.test.tsx`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G6-01  
**Dependencies:** T051  
**Risk:** M — correct navigation and ownership UX

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `admin-frontend/src/api/tasks.ts` (`listTasks`, `getTask`, `createTask`, `patchTask`, `listTaskAssignees`).
NEW `admin-frontend/src/components/dashboard/tasks/TasksSection.tsx` and `admin-frontend/src/components/dashboard/tasks/TaskEditor.tsx`.
MODIFY `admin-frontend/src/components/dashboard/AdminDashboard.tsx` and `admin-frontend/src/components/dashboard/adminDashboardQuery.ts` (section tasks and taskId).
NEW `admin-frontend/src/test/internal-tasks-delegation.test.tsx`.

**Current behavior / confirmed source:** `admin-frontend/src/components/dashboard/AdminDashboard.tsx:69-120`; `admin-frontend/src/components/dashboard/adminDashboardQuery.ts:1-24,37-89`.

**Required contract, validation, edge cases, failures and security**

Add a tasks section visible only with tasks.read; manager-only Create/Reassign controls, ordinary staff own-task list and read detail. Show title, plain description, assignee, priority, due time with timezone, status and versioned-save errors. Due date accepts local Asia/Colombo input converted to UTC and displays the zone; blank means no due date. Direct URL/Back restore selected task with permission recheck. Preserve unsaved edit on a409 and offer reload, not silent overwrite. Initial manager create uses sealed UUID, no automatic POST retry. No reminder channel settings, comments, overdue KPI dashboard or task calendar in this Category A scope.

**Required tests — named path above; inputs and expected outputs**

`test_tasks_section_permission_and_direct_url_boundary`;
`test_manager_only_assignment_controls`;
`test_task_save_conflict_preserves_draft`;
`test_create_uncertain_response_reuses_same_operation`;
`test_360px_keyboard_task_editor`.

**Binary acceptance:** Delegation is usable through existing admin navigation without exposing manager controls or adding Category B task features.

### T053 — Enforce the task state machine and accountable transitions

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/tasks/state_machine.py`, `backend/tests/test_internal_task_states.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G6-03  
**Dependencies:** T051  
**Risk:** M — stale transitions and hidden automation

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/app/modules/tasks/state_machine.py` (`validate_task_transition`).
MODIFY NEW `backend/app/modules/tasks/service.py` (`transition_task`), `backend/app/modules/tasks/schemas.py` (`TaskTransition`) and `backend/app/modules/tasks/router.py`.
NEW `backend/tests/test_internal_task_states.py` and `backend/tests/integration/test_internal_task_states.py`.

**Current behavior / confirmed source:** `backend/app/model_registry.py:1-97` has no pre-existing task state model; task transitions below are NEW, not order lifecycle edits.

**Required contract, validation, edge cases, failures and security**

NEW POST /api/v1/admin/tasks/{task_id}/transitions. Allowed pending→in_progress|blocked|completed; in_progress→blocked|completed; blocked→pending|in_progress; completed→pending only manager. Assignee requires tasks.update and ownership; manager requires tasks.manage. Any transition requires expected_version and operation UUID; blocked and reopen reasons must satisfy reason 10…500. For same-current-state at current version return no-op without duplicate history/audit; stale version still409 VERSION_CONFLICT. Completed writes completed_at/by; manager reopen clears live completion fields but retains history and reason. No task action updates order status, inventory, target achievement or fulfillment. Task reassignment and transition serialize on the task row after authority/profile checks. Replays must recheck current access before returning prior response.

**Required tests — named path above; inputs and expected outputs**

`test_task_transition_matrix_all_source_target_pairs`;
`test_completed_reopen_requires_manager_and_reason`;
`test_simultaneous_reassign_and_staff_complete_rechecks_owner`;
`test_state_noop_has_no_extra_audit`;
`test_task_completion_does_not_mutate_order_or_stock`.

**Binary acceptance:** Every transition is authorized, versioned and audited, with explicit reopen semantics and no business-domain side effects.

### T054 — Add state actions and compact task history

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `admin-frontend/src/api/tasks.ts`, `admin-frontend/src/test/internal-task-states.test.tsx`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G6-03  
**Dependencies:** T052, T053  
**Risk:** M — stale capability presentation

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY NEW `admin-frontend/src/api/tasks.ts` (`transitionTask`), `admin-frontend/src/components/dashboard/tasks/TasksSection.tsx` and `admin-frontend/src/components/dashboard/tasks/TaskEditor.tsx`.
NEW `admin-frontend/src/components/dashboard/tasks/TaskStateActions.tsx`.
NEW `admin-frontend/src/test/internal-task-states.test.tsx`.

**Current behavior / confirmed source:** `admin-frontend/src/components/dashboard/adminDashboardQuery.ts:37-89` is the existing URL-state pattern; task UI is NEW.

**Required contract, validation, edge cases, failures and security**

Only render the server-permitted next actions for current task status and current actor ownership. Show block/reopen reason entry, pending lock and explicit conflict response. Compact history lists timestamp/action/actor/reason; no activity-feed framework. Cancel/close does not resend a transition. After completed→pending, explain reopen rather than erasing the completion history. Keyboard focus returns to action trigger after cancel and to changed status after success; English/Tamil/Sinhala strings required.

**Required tests — named path above; inputs and expected outputs**

`test_assignee_cannot_render_reopen_control`;
`test_state_conflict_reload_does_not_repeat_post`;
`test_completed_history_survives_reopen`;
`test_action_dialog_focus_and_trilingual_errors`.

**Binary acceptance:** UI action availability agrees with the state machine and never treats a rejected transition as success.

### T055 — Add typed business-context slots to tasks

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/tasks/models.py`, `backend/tests/integration/test_internal_task_context_schema.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G6-02  
**Dependencies:** T050, T006  
**Risk:** M — invalid or leaking cross-domain references

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY NEW `backend/app/modules/tasks/models.py` (`InternalTask` typed optional order_id/product_id/location_id) and `backend/app/modules/tasks/schemas.py` (`TaskContextPut`, `TaskContextOut`).
NEW `backend/app/migrations/versions/068_internal_tasks.py` (D08 context portion, same unreleased revision).
NEW `backend/tests/integration/test_internal_task_context_schema.py`.

**Current behavior / confirmed source:** `backend/app/modules/orders/models.py:120-164`; `backend/app/modules/catalog/models.py:28-103`; `backend/tests/test_architecture.py:14-32`.

**Required contract, validation, edge cases, failures and security**

Use nullable real FKs, one order/product/location slot per task; not arbitrary URLs or entity_type/entity_id strings. Context is optional and slots may coexist. ON DELETE RESTRICT protects task history; normal catalog/location archive does not delete context. Context changes increment task version and append before/after IDs to authorized audit. New source schema additions can be one068 revision because it is not deployed yet; do not amend an applied migration. IDs are validated under C01. No physical location link until T006 model and migration exist.

**Required tests — named path above; inputs and expected outputs**

`test_task_context_uses_real_fk_and_rejects_invalid_ids`;
`test_archive_preserves_historical_context`;
`test_duplicate_context_slot_cannot_exist`;
`test_empty_context_is_valid`.

**Binary acceptance:** Task context cannot reference a nonexistent record or an unchecked arbitrary destination.

### T056 — Authorize task-context links without broadening assignee access

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `backend/app/modules/tasks/service.py`, `backend/tests/integration/test_internal_task_context_security.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G6-02  
**Dependencies:** T051, T053, T055, T017  
**Risk:** H — indirect disclosure to restricted staff

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY NEW `backend/app/modules/tasks/service.py` (`put_task_context`, `project_task_context`) and `backend/app/modules/tasks/router.py`.
MODIFY NEW `backend/app/modules/tasks/public.py` only for deliberately exposed neutral types.
NEW `backend/tests/integration/test_internal_task_context_security.py`.

**Current behavior / confirmed source:** `backend/app/platform/auth/route_policy.py:17-77`; `backend/tests/test_architecture.py:14-32,35-210`; `backend/app/modules/buyers/models.py:22-103`.

**Required contract, validation, edge cases, failures and security**

NEW PUT /api/v1/admin/tasks/{task_id}/context uses TaskContextPut, tasks.manage and C02. For each nonnull slot both manager and assignee must currently have the owning read permission: orders.read for order, catalog.read for product, inventory.read for location. Use current policy, never infer visibility from being assigned the task; reject403 TASK_CONTEXT_FORBIDDEN without foreign title. For new links require active product/location and existing order; return 404 for unauthorized/missing targets. Validate optional product belongs to the selected order when both slots supplied, else422 TASK_CONTEXT_MISMATCH; location is an operational destination and need not currently hold product stock. On reads, if actor can read task but loses owning permission, return restricted:true for that slot without ID/name/link, while preserving task itself. On reassignment, validate existing context for the new assignee; reject incompatible reassign409 TASK_CONTEXT_REASSIGNMENT_BLOCKED with no hidden context details. Remove slots explicitly before reassign where permitted. Context does not grant work execution privileges or authorize stock/order mutations.

**Required tests — named path above; inputs and expected outputs**

`test_catalog_staff_task_cannot_leak_order_identity`;
`test_context_read_redacted_after_owning_permission_revoked`;
`test_reassignment_to_context_ineligible_staff_fails_atomically`;
`test_product_not_in_linked_order_rejected`;
`test_task_link_does_not_grant_order_mutation`.

**Binary acceptance:** Task linkage never becomes an alternative authorization path into another module.

### T057 — Add authorized context picking and navigation

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `admin-frontend/src/api/tasks.ts`, `admin-frontend/src/test/internal-task-context.test.tsx`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G6-02  
**Dependencies:** T054, T056  
**Risk:** M — unsafe navigation and indirect data leakage

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY NEW `admin-frontend/src/api/tasks.ts` (`putTaskContext`) and `admin-frontend/src/components/dashboard/tasks/TaskEditor.tsx`.
NEW `admin-frontend/src/components/dashboard/tasks/TaskContextFields.tsx`.
MODIFY `admin-frontend/src/components/dashboard/adminDashboardQuery.ts` (task return location).
NEW `admin-frontend/src/test/internal-task-context.test.tsx`.

**Current behavior / confirmed source:** `admin-frontend/src/components/dashboard/adminDashboardQuery.ts:37-89`; `admin-frontend/src/api/adminOrderDetail.ts:1-5`.

**Required contract, validation, edge cases, failures and security**

Manager context fields use bounded owning readers and server validation. For order/product/location links use the existing admin URL vocabulary with validated typed IDs; no user-entered URL. Display a translated Restricted context label when projection is redacted; do not reconstruct IDs from cached previous data. Returning from order/catalog/inventory restores task selection. Linking a task is not a Pack/Dispatch/Transfer action and must not present it as one. Location picker is disabled until location prerequisite is available, without disabling independent task delegation.

**Required tests — named path above; inputs and expected outputs**

`test_restricted_context_has_no_clickable_or_hidden_identifier`;
`test_task_navigation_back_restores_selected_task`;
`test_context_conflict_preserves_form_without_silent_reassign`;
`test_context_picker_uses_only_owning_authorized_readers`.

**Binary acceptance:** Users can navigate permitted context and cannot learn or execute restricted business operations through tasks.

### T058 — Cache only a sanitized public delivery guide

**Status:** Implemented and verified locally on 31 October 2026; production and physical-device acceptance remain pending. **Evidence:** 12 sanitizer/storage tests, four Buyer rendering/focus tests, and all 16 `pnpm run test:pwa` built-output browser tests passed. Sources: `buyers-frontend/src/pwa/publicOfflineGuide.ts`, the focused Buyer tests, and `e2e/pwa.spec.ts`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register). The user approved the existing fixed EN/TA/SI wording on 31 October. Endpoint text is shape-checked but discarded; all five localized fields in the snapshot are constructed from those approved static defaults.

**Requirement served:** G8-02  
**Dependencies:** P0 and the applicable OQ approval/default only  
**Risk:** M — durable browser data and privacy

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `buyers-frontend/src/pwa/publicOfflineGuide.ts` (`PublicOfflineGuideV1`, `sanitizePublicGuide`, `savePublicGuide`, `readPublicGuide`).
MODIFY `packages/shared/src/hooks/useBusinessContent.ts` (`useBusinessContent`: add successful sourceContent/sourceUpdatedAtMs metadata without changing its normalized content return).
MODIFY `buyers-frontend/src/App.tsx` (`AppContent`: persist only verified successful source metadata).
NEW `buyers-frontend/src/test/public-offline-guide.test.ts`.

**Current behavior / confirmed source:** `backend/app/modules/administration/business_content_router.py:39-87`; `buyers-frontend/vite.config.ts:46-60`; `packages/shared/src/pwa/PwaBoundary.tsx:279-313`. `packages/shared/src/hooks/useBusinessContent.ts:37-69`; `buyers-frontend/src/App.tsx:80-94`.

**Required contract, validation, edge cases, failures and security**

After OQ06 approval, cache a derived public object, never the full API response. Require the public response to contain boolean `delivery_enabled`/`pickup_enabled` and bounded string values (maximum 500 characters) for `delivery_headline`, `delivery_coverage`, `delivery_metro_dispatch`, `delivery_outstation_dispatch`, and `delivery_self_pickup`; optional localized values, when present, must have the expected object/string shape and the same bound. The response text is never persisted. Always construct those five fields and their EN/TA/SI values from the approved fixed defaults in `publicOfflineGuide.ts`, even when the live headline differs or localized values are blank. Preserve only the two availability booleans and the original successful fetch timestamp from the response. Exclude phone, support/finance contact, banner, products, prices, stock, user, session, order and report data. Store JSON `{schema_version:1,fetched_at_utc,content}` under localStorage key `atc:public-offline-guide:v1`; maximum 32 KiB, 24-hour TTL, UTC timestamp no more than 5 minutes in the future. Validators discard unknown output keys and reject invalid types, malformed/oversized/expired snapshots; older valid snapshots are normalized to the fixed copy on access. Storage exceptions are nonfatal and no alternative private cache is created. `savePublicGuide` accepts only a successful response from the existing public content endpoint and sanitizer output. Do not change service-worker `runtimeCaching`, cache authenticated fetches, or introduce IndexedDB/network replay. Cache is deliberately public and may survive signout; this is not an assertion that private revocation can be enforced offline. `useBusinessContent` currently supplies normalized defaults, so never persist its default-filled `content` as a successful fetch. Add `sourceContent = query.data?.content` and `sourceUpdatedAtMs = query.dataUpdatedAt`; the buyer effect saves only a valid source object with positive source time and uses that original timestamp, not render time. Re-renders and stale-query errors must not extend cache life.

**Required tests — named path above; inputs and expected outputs**

Tests include `strips non-whitelisted fields and never persists account, contact, price or banner data`, `uses approved defaults when the live headline differs and Tamil/Sinhala are blank`, `normalizes legacy snapshots to approved copy`, expired/future/malformed/oversized snapshots, the 24-hour original-fetch-time bound, and nonfatal storage failures. Buyer rendering tests cover the approved localized wording, expired-guide absence, and focus restoration. The built-output PWA case verifies that endpoint mismatch/blank translations still produce only the static copy and that offline business actions remain blocked.

**Binary acceptance:** The only new persisted offline content is a strictly bounded, expiring public delivery guide with fixed, user-approved EN/TA/SI text; endpoint-authored text is never stored.

### T059 — Expose public offline reading without unlocking business screens

**Status:** Completed locally (implementation and scoped verification). **Evidence:** `packages/shared/src/pwa/PwaBoundary.tsx`, `buyers-frontend/src/test/public-offline-reading.test.tsx`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** G8-02  
**Dependencies:** T058  
**Risk:** H — accidental offline authorization bypass

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `buyers-frontend/src/pwa/PublicOfflineGuide.tsx` (`PublicOfflineGuide`).
MODIFY `packages/shared/src/pwa/PwaBoundary.tsx` (`PwaProps`, `EnabledPwaBoundary`) with optional publicOfflineContent:ReactNode; existing default behavior unchanged.
MODIFY `buyers-frontend/src/main.tsx` (existing root PwaBoundary composition): pass `<PublicOfflineGuide />` through the new optional publicOfflineContent prop.
NEW `buyers-frontend/src/test/public-offline-reading.test.tsx`.
MODIFY `e2e/pwa.spec.ts` (add public-guide fixture case without removing existing scenarios).

**Current behavior / confirmed source:** `packages/shared/src/pwa/PwaBoundary.tsx:16-35,183-205,279-313`; `buyers-frontend/vite.config.ts:46-60`; `backend/app/modules/administration/business_content_router.py:69-87`. `buyers-frontend/src/main.tsx:23-39`. `e2e/pwa.spec.ts:1-48`.

**Required contract, validation, edge cases, failures and security**

On the buyer connection-required screen, offer Read saved delivery guide only if readPublicGuide returns a valid snapshot; show fetched UTC timestamp and explicit offline/stale warning. Render publicOfflineContent as a separate read-only section in the blocked boundary, not as children with hidden/inert removed. Do not display it during worker activation or when storage is invalid. Admin/Super Admin do not receive the prop. Closing the guide restores focus to its trigger. Connectivity returning still requires existing refreshUser/query validation before any business interaction. No cart, stock, order, login or mutation action is placed in the cached guide; no background data submission. Update shared language copy to distinguish static-shell-only from this narrowly public guide without promising offline catalog access.

**Required tests — named path above; inputs and expected outputs**

`test_offline_public_guide_does_not_unhide_children_or_enable_mutation`;
`test_guide_is_absent_for_admin_and_expired_cache`;
`test_reconnect_requires_existing_auth_validation`;
`test_signout_second_identity_sees_only_public_fields`;
E2E `public_guide_offline_cold_launch_then_authenticated_reconnect` plus retained worker-upgrade/removal cases.

**Binary acceptance:** An approved public read view works offline while all existing business authorization, mutation and worker-update restrictions remain intact.

### T060 — Verify cross-feature conservation, privacy and retry journeys

**Status:** Implemented locally; follow-up in progress. **Evidence:** `backend/tests/integration/test_internal_features_workflows.py`, `e2e/internal-features.spec.ts`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register). Prior focused journeys do not qualify the current changes or close the T058 privacy follow-up.

**Requirement served:** G3-01/G3-02/G3-03/G3-04/G3-08/G4-02/G4-03/G4-06/G4-07/G5-01/G5-06/G6-01/G6-02/G6-03/G8-02  
**Dependencies:** T005, T018, T021, T025, T030, T034, T040, T046, T049, T057, T059  
**Risk:** H — end-to-end integration

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

NEW `backend/tests/integration/test_internal_features_workflows.py`.
NEW `e2e/internal-features.spec.ts`.
MODIFY `backend/tests/integration/conftest.py` (`reset_database`) only for explicit ledger-compatible fixture initialization.
MODIFY `backend/tests/test_inventory_lifecycle.py` only where the new adapter signature requires equivalent assertions.

**Current behavior / confirmed source:** `backend/tests/integration/conftest.py:11-160`; `backend/tests/test_inventory_lifecycle.py:52-231`; `backend/app/modules/orders/lifecycle.py:168-318`.

**Required contract, validation, edge cases, failures and security**

Use real PostgreSQL transactions and actual browser fixtures, never production data. Fixture: Product P starts at 20; reserve 10 across two bins; pick 6 and dispatch 8 gives on_hand 12/reserved 0/picked 0. Authorize and receive return 2 gives on_hand 14/non_sellable 2. Independently restock 1 and write off 1 gives on_hand 13/non_sellable 0. A separate approved correction +3 gives on_hand 16. After every command, movement totals, product/location balances and allocations agree; original order money remains unchanged. Buyer X has category band quantity 10 at 80; Buyer Y has no assignment and base 100. Assert quote/submit/sort parity and cross-identity isolation. Assert a 5,000-row preview boundary and identical concurrent commit requests yield one plan result. Complete/reopen a task without altering its linked order; revoke owning read access and verify context redaction. Private order activity identifies the true operator without entering buyer responses. Offline public guide tests must prove no authenticated API data is cached. Exercise English/Tamil/Sinhala, desktop and 360px dialogs. Preserve existing Group1/2 regressions; do not replace actual services with successful mocks.

**Required tests — named path above; inputs and expected outputs**

`test_order_inventory_return_count_and_ledger_reconcile`;
`test_two_buyers_contextual_price_isolation_and_submission_replay`;
`test_import_adjustment_and_task_operations_remain_idempotent`;
`test_private_order_activity_never_enters_buyer_projection`;
E2E `inventory_return_pricing_import_task_and_offline_journey` with separate operator sessions.

**Binary acceptance:** All listed end-to-end assertions pass with no cross-domain side effects, overselling, duplicate effects, private-data leaks or lost-operation recovery.

### T061 — Integrate exact contracts, localization and owning documentation

**Status:** Implemented locally; follow-up in progress. **Evidence:** `backend/tests/test_architecture.py`, `backend/tests/integration/test_internal_features_workflows.py`; [dated task register](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register). Contract and localization changes require verification with the current candidate and outstanding cross-feature acceptance.

**Requirement served:** ALL CATEGORY A  
**Dependencies:** T060  
**Risk:** M — contract drift and permission inconsistencies

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY `docs/openapi.json` and `packages/shared/src/api/generated.ts` through the repository generators, not hand edits.
MODIFY `packages/shared/src/i18n/translations/en.ts` (`en`), `packages/shared/src/i18n/translations/ta.ts` (`ta`) and `packages/shared/src/i18n/translations/si.ts` (`si`) for new messages; preserve the existing translations.ts aggregator.
MODIFY `docs/README.md`, `docs/IMPLEMENTATION-CHECKLIST.md`, `docs/PROJECT_FEATURES.md`, `docs/API.md`, `docs/BUSINESS_LIFECYCLES.md` and `docs/ACCESS_CONTROL.md` only for implemented Category A changes.
MODIFY `backend/tests/test_architecture.py` for justified public exports and dependencies only.

**Current behavior / confirmed source:** `AGENTS.md:92-97,133-165`; `docs/README.md:108-143`; `backend/tests/test_architecture.py:14-32,35-210`; `package.json:35-41,58`. `packages/shared/src/i18n/translations.ts:1-5`; `packages/shared/src/i18n/translations/en.ts:1-12`; `packages/shared/src/i18n/translations/ta.ts:1-8`; `packages/shared/src/i18n/translations/si.ts:1-8`. `docs/API.md:1-14`; `docs/BUSINESS_LIFECYCLES.md:1-11`; `docs/ACCESS_CONTROL.md:1-12`; `docs/openapi.json:1-12`; `packages/shared/src/api/generated.ts:1-18`; `docs/IMPLEMENTATION-CHECKLIST.md:1-12`.

**Required contract, validation, edge cases, failures and security**

As each implementation slice lands, generate its API contract and shared types, add EN/TA/SI keys, document exact permissions/migrations/rollback and update its scoped acceptance evidence; this final task verifies accumulated changes rather than postponing all contract updates. Open every target document first. Keep current tracked checklist basename IMPLEMENTATION-CHECKLIST.md. Describe new schema as implemented only after migration/test evidence; preserve historical reports as historical. Record customer-tier/location scope approvals without silently expanding canonical scope. Do not mark private offline cache or CategoryB/C complete. Add this spec to documentation index only in implementation integration; authoring this standalone artifact does not edit docsREADME. Do not publish invented production deployment facts.

**Required tests — named path above; inputs and expected outputs**

Existing documentation/API/i18n/architecture gates plus NEW `test_internal_feature_route_inventory_complete` and `test_internal_sql_python_permission_parity` in `backend/tests/integration/test_internal_features_workflows.py`.
Generated route/schema set equals new routers; denied routes have explicit policy inventory; every UI message key present in all threeBuyer/Admin locales.

**Binary acceptance:** Contracts, policy evaluators, owning docs and translations agree with the actual implementation and leave external features explicitly unimplemented.

### T062 — Qualify the exact candidate and prepare a reversible operational handoff

**Status:** Pending — exact-current-candidate qualification and operational handoff. **Evidence:** `backend/tests/integration/test_internal_features_workflows.py`; [candidate gate and handoff record](../IMPLEMENTATION-CHECKLIST.md#sequential-category-a-execution-register).

**Requirement served:** ALL CATEGORY A  
**Dependencies:** T061  
**Risk:** H — migration and production authorization

**Files and exact symbols (NEW/MODIFY relative to the audited baseline)**

MODIFY implementation evidence in `docs/IMPLEMENTATION-CHECKLIST.md` and the owning feature docs only after checks execute.
No new generic release framework, no production configuration writes, and no deployment command execution authorized by this task.

**Current behavior / confirmed source:** `AGENTS.md:12-14,27-37,65-87`; `backend/app/migrations/versions/060_sales_reporting_targets.py:10-24`; `package.json:58,67-85`.

**Required contract, validation, edge cases, failures and security**

Execute section 9 commands against the same identified candidate; record exit codes, test scope and the minimal diff. Record an unrelated baseline failure separately, but do not treat it as a passing release. Never delete assertions, reduce coverage or claim an earlier green run proves this candidate. Review migration data/authorization compatibility and bounded backfill verification. Retain the previous known production code separately from the database/media Recovery Point. Prepare the section 10 stop/recovery plan and exact operator approvals. Do not push main, merge, deploy, restart services, mutate production data or touch l4l. CI/backup configuration outside the repository requires separate operational authorization. If P0 or approval gates remain closed, mark the affected candidate blocked; retain work and do not claim completion.

**Required tests — named path above; inputs and expected outputs**

Execute existing suites and new fixtures in section 9.
NEW `test_all_inventory_products_balances_movements_and_allocations_reconcile` and `test_previous_authorization_registry_cannot_silently_widen_new_grants` in `backend/tests/integration/test_internal_features_workflows.py`.
The handoff identifies exact commit/worktree fingerprint, commands, results, migrations, approvals and remaining limits.

**Binary acceptance:** A single-source candidate has passing required gates and a truthful handoff; production activation is separately authorized and no old incompatible writer is used as rollback.

## 7. Data / Migration Plan

### 7.1 Revision and release ordering

All paths in this subsection are **NEW proposed migration files**, not current repository files. The opened current revision is `060_sales_reporting_targets` (`backend/app/migrations/versions/060_sales_reporting_targets.py:10-24`). Recheck the actual disk head under P0; never create a second head or reuse an already-applied revision. The initial proposed chain is:

| Revision file                                                    | Parent                      | Contract | Deployment boundary                                                             |
| ---------------------------------------------------------------- | --------------------------- | -------- | ------------------------------------------------------------------------------- |
| `backend/app/migrations/versions/061_internal_feature_access.py` | 060_sales_reporting_targets | D01      | Permission registry and SQL evaluator move together; no automatic grants.       |
| `backend/app/migrations/versions/062_order_activity.py`          | 061_internal_feature_access | D02      | Nullable historical metadata; new private notes.                                |
| `backend/app/migrations/versions/063_inventory_ledger.py`        | 062_order_activity          | D03      | High-risk coordinated stock-writer cutover and opening reconciliation.          |
| `backend/app/migrations/versions/064_inventory_workflows.py`     | 063_inventory_ledger        | D04      | New approval/count workflows; no legacy adjustment reinterpretation.            |
| `backend/app/migrations/versions/065_physical_returns.py`        | 064_inventory_workflows     | D05      | Empty physical-return tables; no automatic claim conversion.                    |
| `backend/app/migrations/versions/066_customer_pricing.py`        | 065_physical_returns        | D06      | Empty commercial categories/rules, revision seed only; no historical repricing. |
| `backend/app/migrations/versions/067_catalog_change_plans.py`    | 066_customer_pricing        | D07      | New actor-owned preview evidence; existing products unchanged.                  |
| `backend/app/migrations/versions/068_internal_tasks.py`          | 067_catalog_change_plans    | D08      | Empty task tables; no invented assignments.                                     |

The task dependency graph describes implementation dependencies; migration numbering is a single linear history. Independent feature branches are not authorized by this specification. If the executing worktree already has a newer migration, reconcile names and parents before implementing; do not run a migration just to find out.

Use existing SQLAlchemy naming conventions (`backend/app/platform/database/database.py:30-42`). DDL below is the required logical schema. Alembic may express it through supported `op.create_table`, columns, constraints and explicit SQL, retaining equivalent names and types. Do not import mutable runtime permission registries into old migrations. Use the current migration-safety metadata schema verified from disk; for access-registry and inventory/pricing writer cutovers, require `classification="high_risk"`, `previous_release_compatible=false`, `requires_recovery_point=true`, and a recovery-controlled forward-only strategy. Do not label a release compatible solely because columns are additive.

### 7.2 D01 — Finite capability migration

Freeze a new SQL permission-registry literal equal to the current reviewed registry plus the eight C05 codes and their exact persona/prerequisite sets. Increment Python registry version from the opened version to its next integer. Replace the existing SQL evaluator definition without widening default grants or changing deny precedence. Existing role grants/overrides remain byte-for-byte semantically identical. An unknown permission or invalid prerequisite graph must remain fail-closed.

There is no permission-seeding DML for the new capabilities. Do not insert “all permissions” or wildcard grants into system roles. Human authorization grants are a separate administrative action after release acceptance. Preserve migrations 059/060 unchanged.

### 7.3 D02 — Admin order activity and notes

```sql
ALTER TABLE order_status_history
  ADD COLUMN actor_name_snapshot VARCHAR(120),
  ADD COLUMN operator_id BIGINT,
  ADD COLUMN operator_name_snapshot VARCHAR(120);

CREATE INDEX ix_order_history_order_time_id
  ON order_status_history(order_id, created_at, id);

CREATE TABLE order_operational_notes (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  actor_id BIGINT,
  actor_name_snapshot VARCHAR(120),
  operator_id BIGINT,
  operator_name_snapshot VARCHAR(120),
  operation_id UUID NOT NULL UNIQUE,
  request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  request_id VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_order_notes_order_time_id
  ON order_operational_notes(order_id, created_at, id);
```

Historical actor IDs are retained; newly captured names are nullable for system actors. Do not add destructive user cascades. A history row without a snapshot may use a current minimal profile name labeled `current_profile`, never “captured.” Unknown/deleted actors render `unknown`. Private notes never enter `OrderDetailOut` or buyer endpoints. Attach an UPDATE/DELETE rejecting trigger to `order_operational_notes`; test setup resets tables through its existing isolated fixture rather than disabling triggers in production.

### 7.4 D03 — Location, ledger and allocation schema

```sql
CREATE TABLE inventory_locations (
  id BIGSERIAL PRIMARY KEY,
  parent_id BIGINT REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  kind VARCHAR(12) NOT NULL CHECK (kind IN ('warehouse','zone','floor','bin')),
  code VARCHAR(40) NOT NULL CHECK (code ~ '^[A-Z0-9_-]{1,40}$'),
  name VARCHAR(120) NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  localized JSONB NOT NULL DEFAULT '{}',
  active BOOLEAN NOT NULL DEFAULT true,
  is_system_unallocated BOOLEAN NOT NULL DEFAULT false,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by BIGINT,
  creation_operation_id UUID UNIQUE,
  creation_request_hash CHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind='warehouse' AND parent_id IS NULL)
      OR (kind<>'warehouse' AND parent_id IS NOT NULL))
);
CREATE UNIQUE INDEX uq_inventory_root_code
  ON inventory_locations(lower(code)) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX uq_inventory_child_code
  ON inventory_locations(parent_id, lower(code)) WHERE parent_id IS NOT NULL;
CREATE UNIQUE INDEX uq_inventory_unallocated_kind
  ON inventory_locations(kind) WHERE is_system_unallocated;
CREATE INDEX ix_inventory_location_parent_active
  ON inventory_locations(parent_id, active, id);

ALTER TABLE products
  ADD COLUMN non_sellable_stock INTEGER NOT NULL DEFAULT 0
    CHECK (non_sellable_stock >= 0),
  ADD COLUMN inventory_unit_version INTEGER NOT NULL DEFAULT 1
    CHECK (inventory_unit_version > 0),
  ADD COLUMN inventory_initialized BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT product_sellable_reservation_bound
    CHECK (stock::bigint >= reserved_stock::bigint + non_sellable_stock::bigint);

ALTER TABLE orders
  ADD COLUMN inventory_effect_version INTEGER NOT NULL DEFAULT 0
    CHECK (inventory_effect_version >= 0);

CREATE TABLE inventory_balances (
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  location_id BIGINT NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  on_hand INTEGER NOT NULL DEFAULT 0,
  reserved INTEGER NOT NULL DEFAULT 0,
  non_sellable INTEGER NOT NULL DEFAULT 0,
  picked INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY(product_id, location_id),
  CHECK (on_hand >= 0 AND reserved >= 0 AND non_sellable >= 0 AND picked >= 0),
  CHECK (on_hand::bigint >= reserved::bigint + non_sellable::bigint),
  CHECK (picked <= reserved)
);
CREATE INDEX ix_inventory_balance_location_product
  ON inventory_balances(location_id, product_id);

CREATE TABLE inventory_commands (
  id BIGSERIAL PRIMARY KEY,
  operation_id UUID NOT NULL UNIQUE,
  request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  kind VARCHAR(40) NOT NULL,
  actor_id BIGINT,
  operator_id BIGINT,
  source_type VARCHAR(24) NOT NULL,
  source_id BIGINT,
  source_version INTEGER,
  reason_code VARCHAR(40),
  reason VARCHAR(500),
  reference VARCHAR(120),
  request_id VARCHAR(64),
  result_json JSONB,
  completed BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_inventory_order_effect
  ON inventory_commands(source_id, source_version)
  WHERE source_type='order_effect';
CREATE INDEX ix_inventory_command_source
  ON inventory_commands(source_type, source_id, id);

CREATE TABLE stock_movements (
  id BIGSERIAL PRIMARY KEY,
  command_id BIGINT NOT NULL REFERENCES inventory_commands(id) ON DELETE RESTRICT,
  entry_no INTEGER NOT NULL CHECK (entry_no > 0),
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  location_id BIGINT NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  order_id BIGINT REFERENCES orders(id) ON DELETE RESTRICT,
  order_item_id_snapshot BIGINT,
  delta_on_hand INTEGER NOT NULL DEFAULT 0,
  delta_reserved INTEGER NOT NULL DEFAULT 0,
  delta_non_sellable INTEGER NOT NULL DEFAULT 0,
  delta_picked INTEGER NOT NULL DEFAULT 0,
  after_on_hand INTEGER NOT NULL,
  after_reserved INTEGER NOT NULL,
  after_non_sellable INTEGER NOT NULL,
  after_picked INTEGER NOT NULL,
  price_unit VARCHAR(8) NOT NULL,
  pieces_per_unit INTEGER NOT NULL CHECK (pieces_per_unit > 0),
  custom_unit_label VARCHAR(40),
  inventory_unit_version INTEGER NOT NULL CHECK (inventory_unit_version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(command_id, entry_no),
  CHECK (delta_on_hand<>0 OR delta_reserved<>0 OR delta_non_sellable<>0 OR delta_picked<>0),
  CHECK (after_on_hand::bigint >= after_reserved::bigint + after_non_sellable::bigint),
  CHECK (after_reserved >= after_picked AND after_picked >= 0 AND after_non_sellable >= 0)
);
CREATE INDEX ix_stock_movement_product_time
  ON stock_movements(product_id, created_at, id);
CREATE INDEX ix_stock_movement_location_time
  ON stock_movements(location_id, created_at, id);

CREATE TABLE reservation_allocations (
  order_item_id BIGINT NOT NULL REFERENCES order_items(id) ON DELETE RESTRICT,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  location_id BIGINT NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  picked_quantity INTEGER NOT NULL DEFAULT 0 CHECK (picked_quantity >= 0),
  inventory_unit_version INTEGER NOT NULL CHECK (inventory_unit_version > 0),
  PRIMARY KEY(order_item_id, location_id),
  FOREIGN KEY(product_id, location_id)
    REFERENCES inventory_balances(product_id, location_id) ON DELETE RESTRICT,
  CHECK (picked_quantity <= quantity)
);
CREATE INDEX ix_reservation_product_location
  ON reservation_allocations(product_id, location_id, order_item_id);
```

**Required database checks beyond the scalar DDL:** `inventory_location_parent_guard` validates exact adjacent parent kinds and rejects ancestry/code/kind changes; `inventory_balance_bin_guard` rejects non-bin balance destinations; `inventory_allocation_product_guard` verifies `order_items.product_id` matches allocation product. These are NEW triggers implemented in 063. A virtual-chain node is immutable except deployment-owned initialization; user create must not accept `is_system_unallocated`.

`stock_movements` is append-only. A completed inventory command cannot change its operation identity, hash or result. A deferred constraint trigger rejects a command at transaction end when `completed=false` or `result_json IS NULL`; state-only approval/count commands may have zero movements. Command `kind` is restricted to opening, receipt, transfer, reserve, release, pick, unpick, relocate, dispatch, adjustment, count_reconcile, return_receive, return_restock, return_write_off, adjustment_decision, count_decision. Stateful domain creation records its own creation-operation fields; it does not need a fake stock movement.

After each changed balance, a DEFERRABLE INITIALLY DEFERRED constraint trigger validates C06 product-total and allocation conservation for touched initialized products. After allocation changes, the same guard verifies reserved/picked equality, including line deletion. Services still perform all validation before flush to return typed errors; the database trigger is the final guard. Aggregate in bigint and reject outside product integer bounds. Do not trigger repair or silently recalculate production history.

**Opening plan:** the NEW bootstrap script is read-only unless `--apply` is supplied after operator authorization. It prints product count, stock/reserved totals, active-order reservation sum and unknown-unit exceptions without credentials. Under writer drain, lock order rows then sorted products; create one opening command per product with positive stock/reserved balances in the explicitly virtual UNALLOCATED bin; zero-stock products may have an opening command with no movement. Build allocations from persisted reservation-owning order items, not from current feature-flag assumptions. Require exact equality to existing reserved totals before marking inventory_initialized. Mismatch leaves that product uninitialized and blocks activation; never guess or repair its values. Historical movements before opening remain unknown. Repeat execution returns the same result without duplicating opening balances or allocations.

### 7.5 D04 — Adjustment and count workflows

```sql
CREATE TABLE stock_adjustment_requests (
  id BIGSERIAL PRIMARY KEY,
  status VARCHAR(12) NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('submitted','applied','rejected','cancelled')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  reason_code VARCHAR(24) NOT NULL
    CHECK (reason_code IN ('damage','audit_correction','restock','write_off','other')),
  reason VARCHAR(500) NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 10 AND 500),
  created_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  decided_by BIGINT REFERENCES portal_users(id) ON DELETE RESTRICT,
  decision_reason VARCHAR(500),
  command_id BIGINT UNIQUE REFERENCES inventory_commands(id) ON DELETE RESTRICT,
  creation_operation_id UUID NOT NULL UNIQUE,
  creation_request_hash CHAR(64) NOT NULL,
  source_plan_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ,
  CHECK (status<>'applied' OR (decided_by IS NOT NULL AND decided_by<>created_by AND command_id IS NOT NULL))
);
CREATE TABLE stock_adjustment_request_lines (
  request_id BIGINT NOT NULL REFERENCES stock_adjustment_requests(id) ON DELETE RESTRICT,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  location_id BIGINT NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  delta_on_hand INTEGER NOT NULL,
  delta_non_sellable INTEGER NOT NULL,
  expected_balance_version INTEGER NOT NULL CHECK (expected_balance_version >= 0),
  expected_unit_version INTEGER NOT NULL CHECK (expected_unit_version > 0),
  PRIMARY KEY(request_id, product_id, location_id),
  CHECK (delta_on_hand<>0 OR delta_non_sellable<>0)
);
CREATE INDEX ix_adjustment_request_status_time
  ON stock_adjustment_requests(status, created_at, id);

ALTER TABLE stock_adjustments
  ADD COLUMN location_id BIGINT REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  ADD COLUMN command_id BIGINT REFERENCES inventory_commands(id) ON DELETE RESTRICT,
  ADD COLUMN delta_non_sellable INTEGER;
CREATE UNIQUE INDEX uq_stock_adjustment_command_product_location
  ON stock_adjustments(command_id, product_id, location_id)
  WHERE command_id IS NOT NULL;

CREATE TABLE inventory_counts (
  id BIGSERIAL PRIMARY KEY,
  location_id BIGINT NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  status VARCHAR(12) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','submitted','applied','cancelled')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  counted_by BIGINT REFERENCES portal_users(id) ON DELETE RESTRICT,
  approved_by BIGINT REFERENCES portal_users(id) ON DELETE RESTRICT,
  reason VARCHAR(500) NOT NULL,
  decision_reason VARCHAR(500),
  command_id BIGINT UNIQUE REFERENCES inventory_commands(id) ON DELETE RESTRICT,
  creation_operation_id UUID NOT NULL UNIQUE,
  creation_request_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at TIMESTAMPTZ,
  applied_at TIMESTAMPTZ,
  CHECK (status<>'applied' OR
    (approved_by IS NOT NULL AND approved_by<>created_by
      AND approved_by IS DISTINCT FROM counted_by AND command_id IS NOT NULL))
);
CREATE TABLE inventory_count_lines (
  count_id BIGINT NOT NULL REFERENCES inventory_counts(id) ON DELETE RESTRICT,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  baseline_on_hand INTEGER NOT NULL CHECK (baseline_on_hand >= 0),
  baseline_non_sellable INTEGER NOT NULL CHECK (baseline_non_sellable >= 0),
  baseline_version INTEGER NOT NULL CHECK (baseline_version >= 0),
  inventory_unit_version INTEGER NOT NULL CHECK (inventory_unit_version > 0),
  counted_sellable INTEGER CHECK (counted_sellable >= 0),
  counted_non_sellable INTEGER CHECK (counted_non_sellable >= 0),
  PRIMARY KEY(count_id, product_id)
);
CREATE INDEX ix_inventory_count_location_status
  ON inventory_counts(location_id, status, created_at, id);
```

Adjustment intention rows and count baseline fields are immutable. Count observations may change only while the header is open and only through versioned recording by its creator; submission requires every selected product counted. Count `counted_sellable` includes physically present reserved/picked units. Apply computes `counted_sellable + counted_non_sellable - baseline_on_hand` and `counted_non_sellable - baseline_non_sellable`. Require every current balance version/unit version equal the baseline; otherwise409 COUNT_BASELINE_CHANGED and no ledger writes. Do not “refresh” a submitted baseline invisibly. The zero-variance case has a completed command/audit but no zero-delta movement.

Proposal source_plan_id is a nullable provenance reference initially, because067 follows064;067 adds its FK after creating plan tables. All decision operation IDs are retained in inventory_commands with domain source identity; terminal-state replay rechecks authority and returns only the original actor-bound result. Reasoned cancellation does not apply stock.

### 7.6 D05 — Physical return lifecycle

```sql
CREATE TABLE physical_returns (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  claim_id BIGINT NOT NULL UNIQUE REFERENCES order_claims(id) ON DELETE RESTRICT,
  status VARCHAR(12) NOT NULL DEFAULT 'authorized'
    CHECK (status IN ('authorized','receiving','received','closed','cancelled')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  reason VARCHAR(500) NOT NULL,
  creation_operation_id UUID NOT NULL UNIQUE,
  creation_request_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);
CREATE TABLE physical_return_lines (
  id BIGSERIAL PRIMARY KEY,
  return_id BIGINT NOT NULL REFERENCES physical_returns(id) ON DELETE RESTRICT,
  claim_item_id BIGINT NOT NULL REFERENCES order_claim_items(id) ON DELETE RESTRICT,
  order_item_id BIGINT NOT NULL REFERENCES order_items(id) ON DELETE RESTRICT,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  authorized_quantity INTEGER NOT NULL CHECK (authorized_quantity > 0),
  received_quantity INTEGER NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
  disposed_quantity INTEGER NOT NULL DEFAULT 0 CHECK (disposed_quantity >= 0),
  price_unit VARCHAR(8) NOT NULL,
  pieces_per_unit INTEGER NOT NULL CHECK (pieces_per_unit > 0),
  custom_unit_label VARCHAR(40),
  inventory_unit_version INTEGER NOT NULL CHECK (inventory_unit_version > 0),
  UNIQUE(return_id, claim_item_id),
  CHECK (authorized_quantity >= received_quantity AND received_quantity >= disposed_quantity)
);
CREATE TABLE return_receipts (
  id BIGSERIAL PRIMARY KEY,
  return_id BIGINT NOT NULL REFERENCES physical_returns(id) ON DELETE RESTRICT,
  received_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  reason VARCHAR(500) NOT NULL,
  reference VARCHAR(120) NOT NULL,
  operation_id UUID NOT NULL UNIQUE,
  request_hash CHAR(64) NOT NULL,
  command_id BIGINT NOT NULL UNIQUE REFERENCES inventory_commands(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE return_receipt_lines (
  id BIGSERIAL PRIMARY KEY,
  receipt_id BIGINT NOT NULL REFERENCES return_receipts(id) ON DELETE RESTRICT,
  return_line_id BIGINT NOT NULL REFERENCES physical_return_lines(id) ON DELETE RESTRICT,
  location_id BIGINT NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  UNIQUE(receipt_id, return_line_id, location_id)
);
CREATE TABLE return_dispositions (
  id BIGSERIAL PRIMARY KEY,
  receipt_line_id BIGINT NOT NULL REFERENCES return_receipt_lines(id) ON DELETE RESTRICT,
  inspected_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  restock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (restock_quantity >= 0),
  write_off_quantity INTEGER NOT NULL DEFAULT 0 CHECK (write_off_quantity >= 0),
  reason VARCHAR(500) NOT NULL,
  operation_id UUID NOT NULL UNIQUE,
  request_hash CHAR(64) NOT NULL,
  command_id BIGINT NOT NULL UNIQUE REFERENCES inventory_commands(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (restock_quantity::bigint + write_off_quantity::bigint > 0)
);
CREATE TABLE return_operations (
  operation_id UUID PRIMARY KEY,
  actor_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  return_id BIGINT NOT NULL REFERENCES physical_returns(id) ON DELETE RESTRICT,
  action VARCHAR(12) NOT NULL CHECK (action IN ('close','cancel')),
  request_hash CHAR(64) NOT NULL,
  result_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_physical_return_order_time ON physical_returns(order_id, created_at, id);
CREATE INDEX ix_return_line_order_item ON physical_return_lines(order_item_id, return_id);
CREATE INDEX ix_return_disposition_receipt ON return_dispositions(receipt_line_id, id);
```

All receipt/disposition/operation rows are append-only. Under the canonical order lock, validate claim ownership/approval, requested quantities against claim lines, and cumulative authorized quantities across noncancelled returns against known shipped quantity. A receipt cannot exceed remaining authorization; an inspection cannot exceed uninspected receipt quantity or quarantine balance. Inspector differs from receipt operator. No physical-return path calls report-adjustment posting or modifies financial/order snapshots.

Allowed state effects: authorization→authorized; partial receipt→receiving; all authorized quantities received→received; close only when every received unit is disposed and either all authorized units are received or `waive_unreceived=true` with manager reason. Cancellation is allowed only before any receipt. Closed/cancelled returns reject new receipt/inspection. Partial inspections do not invent an order status. No physical return is backfilled from historic claims.

### 7.7 D06 — Commercial categories, assignments and contextual prices

```sql
CREATE TABLE customer_categories (
  id BIGSERIAL PRIMARY KEY,
  code VARCHAR(30) NOT NULL CHECK (code ~ '^[A-Z0-9_-]{1,30}$'),
  name VARCHAR(80) NOT NULL,
  localized JSONB NOT NULL DEFAULT '{}',
  active BOOLEAN NOT NULL DEFAULT true,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  creation_operation_id UUID NOT NULL UNIQUE,
  creation_request_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_customer_category_code ON customer_categories(lower(code));

CREATE TABLE buyer_price_categories (
  buyer_id BIGINT PRIMARY KEY REFERENCES portal_users(id) ON DELETE RESTRICT,
  category_id BIGINT REFERENCES customer_categories(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  changed_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_buyer_price_category ON buyer_price_categories(category_id, buyer_id);

CREATE TABLE pricing_revision (
  id SMALLINT PRIMARY KEY CHECK (id=1),
  version BIGINT NOT NULL CHECK (version > 0)
);
INSERT INTO pricing_revision(id, version) VALUES(1,1);

CREATE TABLE customer_price_rules (
  id BIGSERIAL PRIMARY KEY,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  buyer_id BIGINT REFERENCES portal_users(id) ON DELETE RESTRICT,
  customer_category_id BIGINT REFERENCES customer_categories(id) ON DELETE RESTRICT,
  min_quantity INTEGER NOT NULL CHECK (min_quantity > 0),
  unit_price NUMERIC(14,2) NOT NULL,
  currency CHAR(3) NOT NULL CHECK (currency='LKR'),
  price_unit VARCHAR(8) NOT NULL,
  pieces_per_unit INTEGER NOT NULL CHECK (pieces_per_unit > 0),
  custom_unit_label VARCHAR(40),
  inventory_unit_version INTEGER NOT NULL CHECK (inventory_unit_version > 0),
  active BOOLEAN NOT NULL DEFAULT true,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  updated_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  creation_operation_id UUID NOT NULL UNIQUE,
  creation_request_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((buyer_id IS NOT NULL)::int + (customer_category_id IS NOT NULL)::int = 1),
  CHECK (unit_price > 0 AND unit_price::text NOT IN ('NaN','Infinity','-Infinity'))
);
CREATE UNIQUE INDEX uq_buyer_price_rule_band
  ON customer_price_rules(product_id, buyer_id, min_quantity) WHERE buyer_id IS NOT NULL;
CREATE UNIQUE INDEX uq_category_price_rule_band
  ON customer_price_rules(product_id, customer_category_id, min_quantity)
  WHERE customer_category_id IS NOT NULL;
CREATE INDEX ix_price_rules_buyer_active
  ON customer_price_rules(buyer_id, product_id, min_quantity DESC) WHERE active;
CREATE INDEX ix_price_rules_category_active
  ON customer_price_rules(customer_category_id, product_id, min_quantity DESC) WHERE active;

CREATE TABLE pricing_operations (
  operation_id UUID PRIMARY KEY,
  actor_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  buyer_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  request_hash CHAR(64) NOT NULL,
  result_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE order_items
  ADD COLUMN price_source VARCHAR(16)
    CHECK (price_source IN ('base','offer','category_rule','buyer_rule')),
  ADD COLUMN price_rule_id BIGINT REFERENCES customer_price_rules(id) ON DELETE RESTRICT,
  ADD COLUMN price_rule_version INTEGER CHECK (price_rule_version > 0),
  ADD COLUMN pricing_revision BIGINT CHECK (pricing_revision > 0);
```

Store no new category on the authentication context and do not replace `portal_users.business_type`. Absence of a buyer assignment means no category; on first assignment use expected_version0 to distinguish absent mapping, then versions start at1. Amend C08 BuyerCategoryPut to accept expected_version>=0 only for this first-assignment case. Category archive is rejected while active assignments/rules use it; reassignment/archival are explicit commands. Categories and rules are not hard-deleted.

Within each target/product scope, active threshold prices must be nonincreasing as quantity rises. Serialize writers using the exclusive pricing fence; validate the full active band set after changes. The fixed greatest-eligible threshold rule is used independently for buyer and category; compare those candidates with active offer/base and select the lowest unit price. Equal-price provenance precedence is buyer→category→offer→base. Do not combine discounts. A below-minimum quantity gets ordinary quantity validation, not a special price bypass.

Every contextual price-affecting change—buyer assignment, category/rule activity, rule price, product base/offer/unit and relevant quantity minimum—takes exclusive pricing fence and increments pricing_revision exactly once per command. Shared pricing fence covers contextual catalog snapshot and checkout; old order replay is checked first. Cursor fingerprint includes principal/category assignment version/global pricing revision, search/filter/sort/quantity basis and next scheduled boundary; changed-principal/assignment/rule context returns409 CATALOG_PRICE_CONTEXT_CHANGED; retain the existing scheduled-boundary expiry code for its original case. Neither cursor is reused across buyers. Do not add per-product N+1 rule queries; batch or SQL-correlate candidates.

Old order-line source fields remain null. New lines record resolved source/rule/version/revision alongside immutable unit_price. Historical totals and reports remain based on stored order lines.

### 7.8 D07 — Import/edit plan schema

```sql
CREATE TABLE catalog_change_plans (
  id BIGSERIAL PRIMARY KEY,
  actor_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  kind VARCHAR(24) NOT NULL CHECK (kind IN ('import','bulk_edit','inventory_proposals')),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version=1),
  source_hash CHAR(64) NOT NULL,
  plan_hash CHAR(64) NOT NULL,
  options_json JSONB NOT NULL,
  row_count INTEGER NOT NULL CHECK (row_count BETWEEN 1 AND 5000),
  error_count INTEGER NOT NULL CHECK (error_count >= 0),
  status VARCHAR(12) NOT NULL DEFAULT 'previewed'
    CHECK (status IN ('previewed','committed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  commit_operation_id UUID UNIQUE,
  commit_request_hash CHAR(64),
  committed_at TIMESTAMPTZ,
  result_json JSONB,
  CHECK (expires_at > created_at),
  CHECK (status<>'committed' OR
    (commit_operation_id IS NOT NULL AND committed_at IS NOT NULL AND result_json IS NOT NULL))
);
CREATE TABLE catalog_change_plan_rows (
  plan_id BIGINT NOT NULL REFERENCES catalog_change_plans(id) ON DELETE CASCADE,
  row_number INTEGER NOT NULL CHECK (row_number BETWEEN 1 AND 5000),
  action VARCHAR(24) NOT NULL
    CHECK (action IN ('create','update','unchanged','inventory_proposal','invalid')),
  product_id BIGINT REFERENCES products(id) ON DELETE RESTRICT,
  resolved_sku VARCHAR(60),
  expected_updated_at TIMESTAMPTZ,
  intended_json JSONB NOT NULL,
  diff_json JSONB NOT NULL,
  errors_json JSONB NOT NULL DEFAULT '[]',
  PRIMARY KEY(plan_id, row_number)
);
CREATE INDEX ix_catalog_plan_actor_expiry
  ON catalog_change_plans(actor_id, status, expires_at, id);
ALTER TABLE stock_adjustment_requests
  ADD CONSTRAINT fk_adjustment_source_plan
  FOREIGN KEY(source_plan_id) REFERENCES catalog_change_plans(id) ON DELETE RESTRICT;
```

Reject UPDATE on plan rows. Reject header mutations outside the one-way previewed→committed metadata change; plan_hash/options/source/actor/rows never change. Cleanup deletes only expired, uncommitted, actor-owned plans with no business references; header/row delete triggers enforce this exception and forbid committed evidence deletion. The plan is not permission to write: all access, row versions and semantic validity are rechecked at commit.

### 7.9 D08 — Internal task schema

```sql
CREATE TABLE internal_tasks (
  id BIGSERIAL PRIMARY KEY,
  title VARCHAR(160) NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  description VARCHAR(2000) NOT NULL DEFAULT '',
  assignee_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  created_by BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  priority VARCHAR(8) NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  due_at TIMESTAMPTZ,
  status VARCHAR(16) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','in_progress','blocked','completed')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  order_id BIGINT REFERENCES orders(id) ON DELETE RESTRICT,
  product_id BIGINT REFERENCES products(id) ON DELETE RESTRICT,
  location_id BIGINT REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  completed_by BIGINT REFERENCES portal_users(id) ON DELETE RESTRICT,
  CHECK ((status='completed' AND completed_at IS NOT NULL AND completed_by IS NOT NULL)
      OR (status<>'completed' AND completed_at IS NULL AND completed_by IS NULL))
);
CREATE INDEX ix_internal_task_assignee_status_time
  ON internal_tasks(assignee_id, status, created_at, id);
CREATE INDEX ix_internal_task_manager_status_time
  ON internal_tasks(status, created_at, id);

CREATE TABLE task_history (
  id BIGSERIAL PRIMARY KEY,
  task_id BIGINT NOT NULL REFERENCES internal_tasks(id) ON DELETE RESTRICT,
  action VARCHAR(16) NOT NULL CHECK (action IN ('created','edited','assigned','transitioned','context_changed')),
  actor_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  actor_name_snapshot VARCHAR(120) NOT NULL,
  previous_json JSONB,
  new_json JSONB NOT NULL,
  reason VARCHAR(500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_task_history_task_time ON task_history(task_id, created_at, id);

CREATE TABLE task_operations (
  operation_id UUID PRIMARY KEY,
  actor_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE RESTRICT,
  task_id BIGINT NOT NULL REFERENCES internal_tasks(id) ON DELETE RESTRICT,
  action VARCHAR(16) NOT NULL CHECK (action IN ('create','transition','context')),
  request_hash CHAR(64) NOT NULL,
  result_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

Task history and successful operation records are append-only. Version-only edits/reassignments use expected_version, not an invented retry token. A single edit with assignment changes may record one `assigned` action containing the full intended before/after delta; do not append contradictory duplicate events. No hard-delete task route. New context values must be validated by the service; an FK alone is not an authorization check.

### 7.10 Backfill and rollback rules

Only the virtual location-chain seed, pricing revision seed and explicit operator-approved inventory opening plan populate data. No customer category, physical warehouse, salesperson, task, return, historical author name or price-rule backfill is invented.

Take a verified database/media Recovery Point before coordinated cutover; retain the source rollback candidate separately. With all stock writers drained, apply schema, execute/verify opening, deploy the complete new writer set, prove conservation and then grant/enable approved user capabilities. Never expose partially converted inventory endpoints. Failed opening or mismatched sums keep new writes disabled and preserve legacy facts for investigation.

After any new ledger/return/price facts exist, do not restore an old counter-only or old-permission evaluator binary onto the new schema. Prefer forward repair or the explicitly qualified recovery-controlled release. A schema downgrade may be permitted only when an isolated migration test proves that its new tables are unused and no authority/data semantics changed; otherwise refuse destructive downgrade. Reversal records correct facts; historical movement/note/return evidence is not deleted to “roll back” a business action.

## 8. Config / Environment / Dependencies

### 8.1 Existing locked runtime — retain, do not upgrade for this scope

| Dependency           | Verified resolved version | Existing source                      |
| -------------------- | ------------------------- | ------------------------------------ |
| FastAPI              | 0.162.0                   | `backend/requirements.txt:513-516`   |
| SQLAlchemy           | 2.1.6                     | `backend/requirements.txt:1844-1852` |
| Pydantic             | 2.14.1                    | `backend/requirements.txt:1366-1373` |
| Alembic              | 1.20.1                    | `backend/requirements.txt:7-10`      |
| asyncpg              | 0.32.0                    | `backend/requirements.txt:30-33`     |
| React / React DOM    | 19.2.8                    | `pnpm-lock.yaml:160-242`             |
| React Router DOM     | 7.18.4                    | `pnpm-lock.yaml:160-242`             |
| TypeScript           | 5.9.3                     | `pnpm-lock.yaml:160-242`             |
| Vite                 | 6.4.3                     | `pnpm-lock.yaml:160-242`             |
| Tailwind CSS         | 4.3.3                     | `pnpm-lock.yaml:160-242`             |
| vite-plugin-pwa      | 2.0.0                     | `pnpm-lock.yaml:160-242`             |
| Workbox window/build | 7.4.1                     | `pnpm-lock.yaml:160-242`             |
| Vitest               | 3.2.7                     | `pnpm-lock.yaml:160-242`             |
| Better Auth          | 1.7.2                     | `pnpm-lock.yaml:160-242`             |
| Hono                 | 4.13.13                   | `pnpm-lock.yaml:160-242`             |

The table is source provenance, not a claim these packages were installed or executed here. Reopen lockfiles in P0. Use API forms already exercised in the source where possible: async SQLAlchemy session/row locks, supported Pydantic validation, the function-scoped commit dependency, owning request clients and shared React controls. Do not introduce a new ORM, state-management framework, queue, database, scheduler or dependency-injection container.

### 8.2 Proposed local parser additions — NEW, not present implementation

- **openpyxl==3.1.5**, **defusedxml==0.7.1**, **et-xmlfile==2.0.0** are the proposed bounded XLSX stack. Add exact roots and regenerate repository hash lock during T041; no installations or lock changes were made for this document.
- Assert protected parsing with DTD/entity fixtures and fail import readiness closed if the pinned XML guard cannot be imported; do not rely on an undocumented internal parser attribute. ZIP expansion and spreadsheet row/cell limits remain necessary even with protected XML.
- Use `load_workbook` parameters verified in the official reader API: `read_only=True`, `data_only=False`, `keep_links=False`, `keep_vba=False`. Reject formula cells rather than trusting cached values.
- Primary external references used only for the NEW dependency proposal: [openpyxl 3.1.5 package/security notice](https://pypi.org/project/openpyxl/3.1.5/), [official reader API](https://openpyxl.pages.heptapod.net/openpyxl/api/openpyxl.reader.excel.html), [defusedxml 0.7.1](https://pypi.org/project/defusedxml/0.7.1/), [et-xmlfile 2.0.0](https://pypi.org/project/et-xmlfile/2.0.0/). These references do not establish any repository implementation.

### 8.3 Configuration contract

**No new environment variables, provider secrets, external account registrations, OAuth grants, network services or production-domain constants.** All bounded limits above are code constants within their owner, not a new user-configurable policy subsystem.

Reuse the existing inventory enablement contract without inventing a new activation flag (`AGENTS.md:116-123`). Persist ledger readiness and explicit capability grants as described; do not confuse readiness with inventory being disabled. Product creation/opening initialization is an internal consistency operation even when optional stock enforcement is disabled; public receipt/transfer/count/adjustment/return-stock commands require enforcement enabled. Reservation-owned release still follows the stored order flag.

A local XLSX package is a software dependency, not an external integration. Manual approval, real opening balances, user grants and a verified Recovery Point are operational inputs, not credentials that can be fabricated. No external email/SMS channel is added by this specification.

## 9. Verification Plan

### 9.1 Checks performed for this artifact

Opened the scope attachment on disk; opened pinned repository source through the authenticated connector; inspected the main-advance comparison; reopened changed documentation; inspected the relevant lock entries; defined NEW contracts separately from existing claims; checked task references/dependency direction and the final artifact structure. **No application tests, database commands, builds, package installation, repository documentation gate or deployment were executed here. Disk equivalence is not established.**

An executor must not convert these source inspections into “tests passed.” Existing named tests are evidence of test intent only unless the current execution output is recorded. New test names are requirements, not claims those tests already exist.

### 9.2 Executable verification sequence after implementation

Run from the actual repository root unless the command states otherwise. First inspect the command definition in the current manifest; the cited baseline definitions are `package.json:35-41,58,67-85,98-102`.

| Stage                     | Command / action                                                                                                                                                                                                                               | Required result                                                                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Disk baseline             | `git status --short --branch`; `git rev-parse HEAD`; `git rev-parse origin/main`; `git diff --name-only`                                                                                                                                       | Identify exact source and peer edits. No reset/cleanup of other work.                                                                          |
| Parser lock only          | `pnpm run lock:py`                                                                                                                                                                                                                             | Proposed exact parser versions resolve with hashes; existing unrelated pins unchanged. Review diff before proceeding.                          |
| Fast source gate          | `pnpm run check:agent`                                                                                                                                                                                                                         | Exit0; no disabled checks or new unrelated violations.                                                                                         |
| Focused pure units        | `PYTHONPATH=backend python -m pytest backend/tests/test_internal_import_dependency_contract.py backend/tests/test_internal_catalog_import_parser.py backend/tests/test_internal_context_pricing.py backend/tests/test_internal_task_states.py` | Exit0 and all requested inputs/outputs asserted; use the repository's isolated environment.                                                    |
| Integration / migration   | `pnpm run test:integration`                                                                                                                                                                                                                    | Exit0 against disposable PostgreSQL only; includes new files and existing Group1/2 regressions. Verify no production DATABASE_URL is selected. |
| Generated OpenAPI         | `PYTHONPATH=backend python3 scripts/export_openapi.py`                                                                                                                                                                                         | Only intended route/schema changes; hidden routes remain explicitly inventoried.                                                               |
| Shared contract           | `pnpm run check:api-contract`                                                                                                                                                                                                                  | Exit0; generated types agree with APIs after the repository's documented generation workflow.                                                  |
| Localized UI              | `pnpm run check:i18n`                                                                                                                                                                                                                          | Exit0; exact EN/TA/SI keys and placeholder parity.                                                                                             |
| Documentation             | `pnpm run check:docs`                                                                                                                                                                                                                          | Exit0; current filename/index, relative links and migration-head references valid.                                                             |
| Broad quality             | `pnpm run check:phase`                                                                                                                                                                                                                         | Exit0, with no weaker coverage/type/lint policy.                                                                                               |
| Service regressions       | `pnpm run test`                                                                                                                                                                                                                                | Exit0; existing sound behavior preserved.                                                                                                      |
| Production builds         | `pnpm run build`                                                                                                                                                                                                                               | Exit0; all owning clients compile with generated types.                                                                                        |
| Browser critical journeys | `pnpm run test:e2e:blocking`                                                                                                                                                                                                                   | Exit0 with required no-retry policy; actual denied and allowed actors, lost-response recovery and mobile dialogs.                              |
| Built PWA                 | `pnpm run test:pwa`                                                                                                                                                                                                                            | Exit0; existing static-cache/update/removal cases plus approved public-guide behavior.                                                         |
| Candidate release gate    | `pnpm run test:ci`                                                                                                                                                                                                                             | Exit0 on the same final candidate, or a precisely recorded blocker; never substitute an older/composite run for current evidence.              |

The direct unit command above covers only pure tests; it does not replace the repository-owned integration wrapper or its shared test-database isolation rules. Integration fixtures may truncate only their disposable test database. Never run fixture cleanup against development data that must be retained or against production.

### 9.3 Binary cross-task checks

1. Every NEW router method has an explicit finite policy entry, and SQL/Python permission results agree for default, narrowed, overridden, suspended and support-session cases.
2. Every new business mutation rolls back when audit insertion/commit fails; no success response is produced before commit.
3. Every operation-ID command rejects cross-actor or changed-body replay and returns the same successful result for an authorized exact replay.
4. Every initialized product satisfies all C06 sums after receipt, reservation, partial dispatch, release, transfer, picking, adjustment, count and return disposition.
5. Both catalog compatibility and canonical APIs reject unauthorized existing-product stock changes; only the ledger owner changes stock.
6. Product unit changes cannot reinterpret nonzero balances, reservations, active pricing rules or historical returns.
7. Both buyer catalog price ordering and checkout quote/submit use the same contextual quantity/period rules; another buyer's contractual price never enters a response/cache.
8. Invalid, stale or unauthorized plan commits produce zero product/stock/approval effects. An uncertain successful commit replays once.
9. Task ownership/context checks hold after role changes, reassignment, support sessions and direct URL navigation; task status never mutates the linked business object.
10. Buyer order endpoints do not expose internal note bodies or named staff projections. Offline storage contains only the approved public guide and never enables writes.
11. Relevant UI journeys pass keyboard/focus, English/Tamil/Sinhala and 360px checks. Physical devices/browser engines not actually exercised remain labeled unverified.
12. Every migration preserves historical stock, price, order, claim and reporting facts except its explicitly approved opening procedure; no historical fact is synthesized.

## 10. Rollout / Rollback

### 10.1 Implementation and activation waves

| Wave                               | Tasks     | Must be true before release                                                                                                                                        |
| ---------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| W0 — evidence and access           | P0, T001  | Actual disk facts reconciled; product decisions recorded; registry parity and no automatic grant.                                                                  |
| W1 — order accountability          | T002–T005 | Private admin activity separated from buyer schema; audit and note replay pass.                                                                                    |
| W2 — location/ledger foundation    | T006–T018 | Complete writer conversion, isolated bootstrap rehearsal, conservation/race tests and approved real-location plan. Never deploy only schema plus half the writers. |
| W3 — correction/reconciliation     | T019–T025 | Independent approval works; counts fail closed on baseline drift; no catalog bypass.                                                                               |
| W4 — physical returns              | T026–T030 | Known delivery/unit facts, quarantine and partial disposition caps, no financial side effects.                                                                     |
| W5 — commercial categories/pricing | T031–T040 | Pricing business default approved; old orders unchanged; all buyer read/quote/write/cache surfaces agree.                                                          |
| W6 — imports/bulk                  | T041–T049 | Parser protections, full preview/commit atomicity and adjustment-only stock corrections.                                                                           |
| W7 — internal tasks                | T050–T057 | Ownership, versioned transitions and linked-context redaction pass. May be developed earlier once dependencies exist.                                              |
| W8 — public offline reading        | T058–T059 | Public whitelist approved; business screens remain locked offline; PWA regressions pass.                                                                           |
| W9 — integrated candidate          | T060–T062 | Exact candidate checks, migration compatibility and separate operator handoff.                                                                                     |

Waves are a recommended execution order, not a promise that one giant release is safest. Deliver reviewed vertical slices after their complete release barriers; task dependencies permit development of the independent public-guide or task core without waiting for unrelated imports. Do not activate a child capability before its required schema/write/permission contracts exist.

### 10.2 Operational controls

This audit authorizes no deployment. Implementation code must be reviewed and tested locally first. Before production, require the designated authorization process, writer-drain plan, verified Recovery Point, known source fallback and schema/authorization compatibility assessment. Keep the co-located `l4l` project out of all scripts/actions (`AGENTS.md:138-142`).

For inventory, record opening totals and allocation exceptions; introduce no “best guess” repair. For contextual pricing, begin with explicit approved test buyers and documented rule fixtures; all legacy buyers remain base/offer priced until deliberately assigned. For imports, validate a small reviewed batch before general operator access. For tasks, assign new permissions deliberately; do not grant broad order access just to make a task link work. Offline data stays public-only.

### 10.3 Stop and recovery criteria

Stop activation when any balance/ledger/allocation invariant differs, a permission denial becomes an allow, a private projection leaks, a replay duplicates effects, a context price differs between catalog and submit, an import changes an unselected field, or the actual migration/rollback evidence is absent. Disable only the affected entry points through an already-reviewed operational control; do not invent a broad global feature-flag mechanism.

Rollback before new writes may restore a qualified compatible application candidate; after new facts/grants, forward repair or recovery-controlled restoration is required. Do not delete evidence rows, clear live allocations, truncate task/import tables, change constraints or reduce authorization simply to make an older binary start. Inventory business corrections are compensating movements with audit. Unknown outcomes are resolved by operation lookup/replay, not by blindly repeating a new request.

## 11. Out-of-Scope

- Category B enhancements: live stock SSE, new low-stock alerting, email/SMS reminders, broader notification preferences, marketing post creation, campaign approvals/scheduling and first-party campaign attribution.
- Category C integrations: Facebook/Instagram automated publishing, WhatsApp Cloud API, Web Push/VAPID, outbound order webhooks and external platform insights.
- Hosted spreadsheets, Microsoft Graph, Google Sheets integration, third-party document conversion and Office desktop automation.
- New cloud accounts, provider secrets, network services, queues, Redis, WebSockets, scheduler frameworks, service decomposition and generic workflow engines.
- Payments, refunds, accounting journals, tax calculations, credit-note posting and automatic coupling of physical returns to report-only sales reductions.
- Customer loyalty, coupons, discount stacking, FX conversion, recurring offers, forecasting, replenishment optimization and supplier purchasing.
- Automatic inference of warehouses, historical authors, missing fulfilled quantities, stock provenance, old buyer categories or historical order prices.
- Serial/lot/batch/expiry tracking, barcode scanners, warehouse hardware, costing/FIFO and per-unit financial valuation.
- Task comments, attachments, subtasks, boards, calendars, reminder delivery and automated fulfillment actions.
- Private offline catalogs, customer-specific price caches, offline order creation, queued write replay and guaranteed remote revocation while disconnected.
- Arbitrary UI redesign, state-management replacement, unrelated refactors, dependency upgrades, historical migration edits and weakening repository gates.
- Fixing unrelated production/CI/infra incidents without a newly confirmed finding and separate scope; historical failures are not assumed still present.
- Source/config/dependency/migration edits during this audit; commits, pushes, merges, production migrations, data changes, deployments and any `l4l` operation.
