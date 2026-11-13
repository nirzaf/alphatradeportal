# Reporting & Sales Targets

> **Status:** Composite local verification passed; external and scoped limits remain
> **Source review:** 2026-10-29, existing `main`, baseline `028fd62c00b21744d53846d0798471d72ba1dc27`
> **Documentation map:** [Handbook](./README.md)

This document owns Group 2 business decisions, metric definitions, permission
boundaries, task dispositions and acceptance mapping. The supplied
**AlphaTradeCentre Group 2 Reporting Sales Targets Atomic Spec**, dated
2026-10-29, is the requirement source. Its proposed behavior is not proof of
implementation. Executable source and generated contracts remain authoritative.

The implementation is local and uncommitted. The pre-recovery-patch full CI v2 passed; final recovery-patch
phase/build/coverage and blocking-browser/PWA checks also passed. Scoped local evidence is reconciled below. No production cutover, live grants,
production migration or deployment is established. Historical Group 1 test results
do not verify this candidate. Existing Overview commercial order value and UTC
buyer activity/cockpit semantics stay separate from the new sales workflow.

## Business policy decisions

D01–D12 are the defaults authorized for local implementation. Business-owner
acceptance is still required before enabling them in production.

| Decision                 | Proposed default                                                                                                                                           | Rationale / boundary                                                                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D01 — attribution        | One credited internal staff member per order; null means Unassigned.                                                                                       | Smallest accountable rule; prevents double counting and fabricated credit.                                                                                   |
| D02 — default owner      | Capture the buyer's current assigned sales owner at order creation. Authorized users can correct an order's credit before delivery, with a reason/version. | Buyer-account reassignment changes future orders, not previously captured ones.                                                                              |
| D03 — eligible recipient | Active, linked `admin` or `catalog_staff` profile at assignment/create time.                                                                               | No new persona. Being credited does not grant report, buyer, order or management access. Super Admin is not a new credit-recipient category.                 |
| D04 — achievement basis  | Net delivered-sales value and/or net delivered base pieces, by the first recorded canonical delivery event.                                                | Distinguishes requested business from fulfilled sales. It is not cash received or accounting-recognized revenue.                                             |
| D05 — return timing      | Explicit later reductions/reversals restate the original delivery cohort's performance.                                                                    | Simple, reconcilable target calculation without a general ledger or period-close system. Past results may change; display that fact.                         |
| D06 — business period    | `Asia/Colombo`; week starts Monday; month is a calendar month.                                                                                             | Aligns the proposed sales workflow with the Sri Lankan business context. Do not use the operator's browser/Qatar timezone. Existing UTC dashboards stay UTC. |
| D07 — quantity           | Base pieces using the order-line selling-unit snapshot; not a sum of incompatible packs.                                                                   | Two packs of 12 are 24 pieces, not 2 pieces. Unknown historical composition remains unknown.                                                                 |
| D08 — segment            | Business type captured on the order at submission, including an Unclassified bucket.                                                                       | Existing business type is available; customer-tier pricing is Group 4, not implied here.                                                                     |
| D09 — currency           | Targets in LKR for this release. Reports use one explicitly selected stored order currency; no FX aggregation.                                             | Preserve order currency and avoid invented conversion rates. Non-LKR data remains reportable separately.                                                     |
| D10 — permissions        | Reuse `reports.read` for aggregate reporting; new export and write capabilities are deliberately ungranted by default.                                     | Fits the current finite permission model without broadening stored roles by wildcard.                                                                        |
| D11 — coverage           | Incomplete historical facts produce visible coverage warnings and unknown affected results, not invented zeros.                                            | Prevents false achieved/not-achieved decisions.                                                                                                              |
| D12 — releases           | No legacy attribution backfill, no financial changes, no automatic production cutover.                                                                     | Preserve historical truth and existing safety controls.                                                                                                      |

## Permission boundaries

Group 1 owns live policy/session/OTP/elevation enforcement. Registry version 2
adds four Admin-only capabilities with `new_capability=true`; explicit default
and stored role grants remain unchanged. Attribution is business credit and
confers no permission. Reports are organization-wide, not a self-service portal.

| Capability                                                  | Required permissions                                                                           | Additional rules                                                                                                                                          |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Aggregate sales report and staff-performance summary        | Existing `reports.read`                                                                        | Minimal staff ID/display name/status only; no auth ID, email, session data or buyer contacts.                                                             |
| Report-specific staff/segment filter options                | `reports.read`                                                                                 | Bounded options only; include historical inactive recipients when needed. No general user-directory access.                                               |
| Individual-order reporting drill-down                       | `reports.read` + `orders.read`                                                                 | Return authorized order facts, not arbitrary database rows.                                                                                               |
| Buyer-identifying details beyond permitted order projection | Also `buyers.read`                                                                             | Do not reveal buyer contacts in summary/export through a reporting loophole.                                                                              |
| CSV export                                                  | **New** `reports.export`, prerequisite `reports.read`                                          | Detail export additionally needs `orders.read`; buyer identity columns additionally need `buyers.read`. Block support-session export for the new feature. |
| Create/edit/cancel targets                                  | **New** `sales.targets.manage`, prerequisite `reports.read`                                    | Targets are business data, not auth-role assignments.                                                                                                     |
| Change buyer default/order sales owner                      | **New** `sales.attribution.manage`, prerequisites `reports.read`, `orders.read`, `buyers.read` | Does not grant buyer status-management, staff security or impersonation privileges.                                                                       |
| Post/reverse sales adjustments                              | **New** `sales.adjustments.manage`, prerequisites `reports.read`, `orders.read`                | Reason, operation ID, row locks and amount/quantity caps required.                                                                                        |

All four new permissions have the **Admin persona ceiling only**, `new_capability = true`, and are excluded from existing system/default grants. Preserve Catalog Staff's current ceiling. Existing active elevated Super Admin authorization remains as implemented; do not turn a custom permission into Super Admin elevation.

A Catalog Staff user can receive credit/targets without receiving access to the Sales & Targets screen. This release implements authorized managers' views, not a new self-service salesperson portal. Historic attribution survives suspension, disabling, renaming or persona changes. New assignments/targets require a currently eligible recipient; cancelled/old targets remain visible for history.

New writes and export reject support sessions. Supported report reads retain
the supported user's current effective permission boundary and real operator
attribution. Business mutations take the shared policy lock before domain row
locks; security writers retain the exclusive policy lock. Replays recheck current
authority. See [Access control](./ACCESS_CONTROL.md) for the shared contract.

## Metric dictionary and period semantics

### 1 Two explicitly named report bases

| Measure           | `order_activity`                                                                                      | `delivered_sales`                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Period timestamp  | Order `created_at`                                                                                    | First canonical history row whose `to_status = 'delivered'`                                              |
| Default statuses  | All existing order statuses                                                                           | `delivered` only                                                                                         |
| Count             | Distinct orders created in the period matching filters                                                | Distinct delivered orders with a known delivery timestamp in the period                                  |
| Value             | Current ordered value; separately identify commercial value using existing commercial statuses        | Known fulfilled selling units × stored unit price, minus confirmed report-only reductions plus reversals |
| Quantity          | Ordered selling units may be displayed as such; base pieces only when historical composition is known | Fulfilled base pieces minus confirmed returned base pieces plus reversals                                |
| Target comparison | Not allowed                                                                                           | Allowed using the full target scope, independent of exploratory report filters                           |
| Financial label   | Ordered/commercial order value                                                                        | Net delivered-sales value; not cash collected or accounting revenue                                      |

The status filter is meaningful in `order_activity`. In `delivered_sales`, accept an omitted status filter or exactly `delivered`; reject incompatible statuses with `422 REPORT_FILTER_INCOMPATIBLE`. Do not silently ignore the filter or reinterpret rejected/cancelled orders as sales.

A zero-shipped but legitimately delivered order may remain in delivered-order count; its known value/pieces are zero. A fully returned order also remains a delivered order; net value/pieces may be zero. The UI must not call this count “net orders” or decrease it once per return line.

### 2 Delivered-line calculations

For an eligible line `l`:

```text
shipped_units(l) = its recorded, known fulfilled_quantity
unit_value(l) = immutable order-line unit_price
base_pieces(l) = shipped_units(l) × known historical pieces_per_unit(l)
delivered_value(l) = shipped_units(l) × unit_value(l)
net_value(l) = delivered_value(l) − effective_value_reductions(l)
net_pieces(l) = base_pieces(l) − effective_returned_pieces(l)
```

A reversal negates exactly the referenced adjustment; do not delete, overwrite, or compound an adjustment. Aggregate adjustments per line before joining them to orders. Aggregate lines per order before joining delivery history or grouping by staff. This avoids multiplication from one-to-many joins.

**Historical fallback rules:**

- A captured positive `pieces_per_unit` is authoritative. The existing snapshot/legacy conversion conventions are the reference point (`orders/sales_adjustments.py::historical_pieces` and inventory order snapshot conventions). Fixed legacy units may use the repository's verified immutable fixed conversion; `each` means one. Never infer a configurable/custom unit from the current product.
- For delivered lines whose fulfillment is unknown (for example, untouched legacy zero with `fulfilled_quantity_explicit = false`), do not assume that zero means full delivery. Count and surface the unknown value/quantity coverage.
- Missing piece composition can leave monetary value known while quantity remains incomplete. Keep separate `value_complete` and `quantity_complete` flags.
- Missing delivery history makes an order undated, not a current-period order. Report undated coverage separately; never replace its date with order creation, invoice creation or the current date.
- Duplicate delivered-history rows must not duplicate sales: use the earliest canonical delivery timestamp and surface the anomaly for investigation. Do not “repair” production history during report reads.

The calculation is a **current restatement of a delivery cohort**, not an event-sourced historical-as-of ledger. `as_of_utc` records generation time, not a promise that a later call can reconstruct every prior mutable state.

### 3 Period boundaries

New sales-report dates are inclusive local business dates. Convert them once to timezone-aware UTC instants:

```text
start_utc = local date_from at 00:00 in Asia/Colombo, converted to UTC
end_exclusive_utc = day after date_to at 00:00 in Asia/Colombo, converted to UTC
predicate = event_time >= start_utc AND event_time < end_exclusive_utc
```

Return timezone, local dates, UTC boundaries and `as_of_utc`. No SQL `DATE(timestamp)` filter or implicit database-session timezone should decide report membership. PostgreSQL stores `timestamptz` instants, not the original timezone name; store target timezone explicitly.

Weekly targets are Monday-inclusive to next-Monday-exclusive. Monthly targets are first-day-inclusive to next-first-day-exclusive. Store `period_start`, `period_end_exclusive`, `timezone`, `start_utc` and `end_exclusive_utc` on creation. These are server-derived and immutable. No rolling-30-day month, Sunday week, browser-local calendar or manual end-date selection for targets.

Sales reports default to the current local calendar month; custom ranges must be paired, ordered, valid and at most 366 local dates inclusive. For an in-progress/future period, observe only facts before the report's current `as_of_utc`; show future/in-progress state rather than future achievement. Existing cockpit UTC semantics must not change.

Target creation is allowed for the current period or a future period starting no more than 366 days ahead. Do not create or edit a closed period by default. Existing closed targets remain readable and can have restated actuals after later adjustments, but their goal cannot be retroactively rewritten. There is no period-close ledger in this scope.

### 4 Progress calculation

For each configured metric, use exact server-side arithmetic:

```text
remaining = max(target − achieved, 0)
exceeded = max(achieved − target, 0)
percent = round_half_up(100 × achieved / target, 2)
visual_percent = clamp(percent, 0, 100)
```

Targets must be positive and finite. At least one of `value_target` or `quantity_target_pieces` must be configured; null means not configured, not zero. Display value and quantity separately. Both configured means overall achieved only when **both** are achieved and their coverage is complete. Do not average percentages.

Keep persisted target state (`active`/`cancelled`) separate from response `progress_status`. Use progress-status values `upcoming`, `in_progress`, `achieved`, `ended_below_target`, `incomplete_data` and `cancelled` with precedence documented in tests: cancelled first; any required metric incomplete next; upcoming before its start; then achieved if all configured metrics meet their goal; otherwise in-progress or ended-below-target by time. Do not claim a forecast or “on track” without a separate forecasting model.

Exploratory segment/status filters must not shrink target achievement. Target cards always use the complete assigned staff + target period + LKR scope and explicitly label it. Weekly and monthly targets overlap by design and are never summed together. No automatic proration for suspension, staff leaving mid-month, calendar length or a partial current period.

### 5 Deterministic acceptance fixture

Use fictional staff A, B and one Unassigned bucket; no production data.

| Order/line                         | Ordered units | Fulfilled units | Snapshot pieces/unit | Price per selling unit | Delivered value | Delivered pieces |
| ---------------------------------- | ------------: | --------------: | -------------------: | ---------------------: | --------------: | ---------------: |
| A1, credited to staff A            |             3 |               2 |                   12 |             LKR 100.00 |          200.00 |               24 |
| A2, credited to staff A            |             2 |               2 |                    1 |              LKR 50.00 |          100.00 |                2 |
| B1, credited to staff B, cancelled |            10 |               0 |                    1 |             LKR 100.00 |        Excluded |         Excluded |

A confirmed adjustment on A1 records 1 returned selling unit and LKR 100.00 of performance reduction. Staff A's delivered count is **2**, gross delivered value **300.00**, reductions **100.00**, net value **200.00**, and net pieces **14**. A value target of **250.00** gives **80.00%** and **50.00** remaining. A piece target of **20** gives **70.00%** and **6** remaining. Overall target is not achieved. Reversing the adjustment restores **300.00 / 26 pieces** and produces **120.00% / 130.00%**, while each visual bar caps at 100%.

An adjustment entered in November for an October delivery restates October under D05. It is not shown as a new November sale or cash refund. Add a separate Unassigned delivered order to prove staff totals plus Unassigned reconcile exactly.

## Persistence and command contract

Buyer `sales_owner_id` and `sales_assignment_version` are separate from security
policy versions. Orders capture owner, attribution source/version and business-type
display/key at submission. NFKC, trim and casefold produce the grouping key;
empty means Unclassified. Buyer reassignment affects future orders only. Replay
returns the original snapshots. Ineligible default owners yield Unassigned without
blocking checkout. Legacy orders remain `legacy_unknown`, never guessed from
an approver or today's buyer profile.

Order attribution can change only in submitted/approved/processing/dispatched
states, with a reason and expected version. Delivery and correction serialize on
the order lock; delivered/rejected/cancelled orders are frozen. Targets are unique
by staff/kind/start/currency, including cancelled records. Creation uses an
actor-bound UUID/request hash; updates use expected version. Omitted goals stay
unchanged; null removes a goal only if another positive goal remains. Same-value
current-version commands are no-ops without duplicate mutation audit. Closed-period
goals and target identity cannot be edited. No hard-delete endpoint exists.

Orders owns append-only `sales_performance_adjustments`: return, value_credit,
and one exact reversal per original. Under the order lock, cumulative effective
units/value cannot exceed known delivery facts or go below zero. Claim links must
reference an approved same-order claim. Claims alone never change performance.
Adjustments do not refund, restock, alter invoices or rewrite order totals. All
business writes and success audit events commit atomically.

The parent-owned [migration 060](../backend/app/migrations/versions/060_sales_reporting_targets.py)
now exists after frozen 059, covering data schema and SQL registry parity. Its
metadata is `high_risk`, `previous_release_compatible=false`,
`requires_recovery_point=true`, with irreversible downgrade strategy. Connecting
an older binary to additive columns does not establish authorization compatibility.
Migration 059 and default grants are unchanged by this contract.

### Current model and source map

This is source review of the local in-progress candidate, not executed constraint
or workflow verification. `business_type_key` is the canonical order column name;
there is no `business_type_key_snapshot` column.

| Owner/source                                                                           | Model or symbols                             | Contract                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `buyers/models.py`                                                                     | `User`                                       | Nullable `sales_owner_id` BigInteger restricted FK; positive `sales_assignment_version` Integer default 1                                                                                                                                                                                               |
| `orders/models.py`                                                                     | `Order`                                      | Nullable restricted owner FK, positive Integer attribution version default 1, String(20) source default legacy_unknown, nullable String(80) business_type_snapshot and String(240) business_type_key; coherent owner/source check                                                                       |
| `orders/models.py`                                                                     | `SalesPerformanceAdjustment`                 | BigInteger IDs/FKs; Integer signed units; Numeric(14,2) value; String(3) currency; restricted claim/reversal FKs; unique operation/reversal; String(36) UUID, String(64) hash/request ID; String(40) reason code, String(500) reason, String(120) external reference; timezone-aware creation timestamp |
| `reporting/sales_models.py`                                                            | `SalesTarget`                                | BigInteger ID/user/actor/piece fields; Date local boundaries; timezone-aware UTC/timestamp fields; String(8) kind, String(40) zone, String(3) currency, Numeric(14,2) value; String(12) state default active; positive Integer version default 1; String(36) operation and String(64) hash              |
| `reporting/sales_models.py`                                                            | Target constraints                           | Unique staff/kind/start/currency across cancelled rows and unique creation operation; calendar/Colombo UTC consistency; positive finite goal and quantity ceiling 2147483647; one-goal minimum                                                                                                          |
| `buyers/sales_assignment.py`, `buyers/sales_router.py`                                 | Assignment commands/read                     | Buyer version and eligibility checks; safe assignment DTO                                                                                                                                                                                                                                               |
| `orders/sales_attribution.py`, `orders/sales_adjustments.py`, `orders/sales_router.py` | Attribution, delivered reductions/reversals  | Existing checkout/lifecycle integration and purpose-specific command/history DTOs                                                                                                                                                                                                                       |
| `reporting/sales_periods.py`, `sales_schemas.py`, `sales_service.py`                   | Canonical periods, validation, reduced facts | Reporting owns activity/delivered metrics and options; current contract exposes independent coverage/known subtotals                                                                                                                                                                                    |

Paths in this table are relative to `backend/app/modules/`. Schema scalar checks
are defense in depth. Cross-row caps, actor-bound replay and eligible-recipient
rules belong to locked services and require real PostgreSQL acceptance.

### Architecture write and facade boundary

Reporting owns SalesTarget creation/amendment while its commerce facts remain
read-only. The [architecture owner](./architecture/ARCHITECTURE_UNDERSTANDING.md#group-2-facade-and-owned-goal-boundary-2026-10-29)
records the exact target-service ORM and sales-router commit allowance; commerce
DML remains forbidden. Buyers adds only `authorize_sales_write`,
`capture_sales_snapshot`, `require_sales_owner`; Orders adds only
`SalesPerformanceAdjustment`. Reporting adds no public export or feature DAG edge.
These reviewed allowances do not establish functional or race-test acceptance.

## API and frontend integration

The API guide and generated [OpenAPI](./openapi.json) own the actual route surface.
The registered routes are under `/api/v1/admin/reporting/sales`,
`/api/v1/admin/reporting/sales-targets`, buyer `sales-owner`, and order
`sales-attribution`/`sales-adjustments`. Routes must be registered by exact method,
path and endpoint in the existing finite inventory before they are accepted.

One validated filter contract applies AND semantics for basis, inclusive local
dates, currency, owner/Unassigned, captured segment and compatible statuses.
Dates must be paired and cover at most 366 local days. Staff pages default to 25,
maximum 100; sort keys are allowlisted with stable ties. Totals cover all matches.
Minimal paged staff options retain historical recipients without exposing auth IDs,
email, session data, buyer contacts or arbitrary directory fields.

The Admin Sales & Targets section uses the existing URL navigation and API client.
Report exploration cannot narrow target actuals. Queries must include principal,
access context and normalized filters, pass cancellation signals, and discard
stale principal/filter results. Permission loss removes restricted data/downloads.
Buyer/Admin copy requires English/Tamil/Sinhala parity. Mobile/keyboard/focus and
44px touch-target acceptance remain explicit checks, not inferred from source.

## Controlled CSV export

Export reuses server filters and facts across every matching page. Projections
are `staff_summary` and one-row-per-order `orders`; identity is opt-in and
requires Buyer read authority. Initial caps are 10,000 rows, 8 MiB UTF-8 and 366
local dates. Both size caps must reject before success bytes; never truncate.
Use the standard CSV writer, exact trusted numeric strings and a tested protection
for untrusted formula-like text, including whitespace/control/full-width variants.
Quoting alone is insufficient. The actual serializer's synthetic fixture passed
one LibreOfficeDev 26.8.0.0.alpha0 default headless Calc import to XLSX: inspection
of the worksheet XML found 10 data rows, zero formula cells, and all untrusted staff
names stored as shared-string text. Multilingual, quote and multiline text was
retained. Evidence: `test-artifacts/group2/spreadsheet/import-verification.json`.
Excel and Google Sheets import were not exercised. CSV re-save may discard
protective prefixes; round-trip protection is not guaranteed. This verifies only
the stated Calc import flow, not universal spreadsheet safety.

Successful generation commits its redacted audit before returning attachment
bytes with private/no-store and nosniff headers. It does not prove the user saved
the file. Empty exports contain headers; failures must not become zero reports.
A later export is a fresh snapshot with its own generation time. No API/export
service-worker cache, public URL, token-bearing URL or raw audit/reason export.

The Admin report shows date errors beside the date fields. CSV feedback explains
export permissions, size limits and download failures. Changing filters,
projection or access cancels the old request and clears its feedback. A failed
export leaves report data and sales records untouched.

Target, attribution and reduction forms show the relevant field or lifecycle
reason when a command is rejected. Confirmed saves and reversals have their own
status messages. If a later report refresh fails, its read error remains visible
alongside the confirmed result. An unconfirmed create retains the original
operation and submitted values for deliberate retry.

## Atomic task dispositions and acceptance mapping

Each row retains exactly one disposition. `IMPLEMENT` identifies new behavior;
`IMPROVE_EVIDENCED` identifies the order end-date defect reproduced red before
correction. G2-003 is `SKIP_VERIFIED` for retaining existing dashboard calculations:
17 existing cockpit/Buyer-spending units and 18 current-060 Overview/Buyer-activity
PostgreSQL cases passed. This does not certify every UI/regression scenario.
Task implementation and acceptance are separate; the next register gives exact
local evidence and remaining limits. Original task-to-AC mappings are unchanged.

| Task   | Outcome                                                                      | Disposition         | Acceptance IDs                                                                                                                                                                                                                                                                                                                                                                       |
| ------ | ---------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| G2-001 | Refresh source and build the implementation disposition register             | `IMPLEMENT`         | AC-G2-001, AC-G2-002, AC-G2-073, AC-G2-074                                                                                                                                                                                                                                                                                                                                           |
| G2-002 | Record business policy and metric acceptance decisions                       | `IMPLEMENT`         | AC-G2-024, AC-G2-025, AC-G2-030, AC-G2-039, AC-G2-045, AC-G2-052, AC-G2-054                                                                                                                                                                                                                                                                                                          |
| G2-003 | Preserve and verify the existing dashboard                                   | `SKIP_VERIFIED`     | AC-G2-001, AC-G2-002, AC-G2-004, AC-G2-005, AC-G2-071                                                                                                                                                                                                                                                                                                                                |
| G2-004 | Repair the existing order end-date boundary when reproduced                  | `IMPROVE_EVIDENCED` | AC-G2-003, AC-G2-071                                                                                                                                                                                                                                                                                                                                                                 |
| G2-005 | Extend the finite permission registry without auto-grants                    | `IMPLEMENT`         | AC-G2-004, AC-G2-005, AC-G2-006, AC-G2-007, AC-G2-008, AC-G2-012                                                                                                                                                                                                                                                                                                                     |
| G2-006 | Migrate and verify SQL permission parity                                     | `IMPLEMENT`         | AC-G2-007, AC-G2-008, AC-G2-067, AC-G2-069                                                                                                                                                                                                                                                                                                                                           |
| G2-007 | Add buyer ownership and order snapshot schema extensions                     | `IMPLEMENT`         | AC-G2-013, AC-G2-014, AC-G2-016, AC-G2-024, AC-G2-067                                                                                                                                                                                                                                                                                                                                |
| G2-008 | Add target schema and ORM model                                              | `IMPLEMENT`         | AC-G2-047, AC-G2-048, AC-G2-049, AC-G2-051, AC-G2-067                                                                                                                                                                                                                                                                                                                                |
| G2-009 | Add immutable performance-adjustment schema                                  | `IMPLEMENT`         | AC-G2-039, AC-G2-040, AC-G2-041, AC-G2-042, AC-G2-043, AC-G2-044, AC-G2-067                                                                                                                                                                                                                                                                                                          |
| G2-010 | Register complete server route policies and write boundaries                 | `IMPLEMENT`         | AC-G2-004, AC-G2-005, AC-G2-006, AC-G2-009, AC-G2-010, AC-G2-011, AC-G2-012                                                                                                                                                                                                                                                                                                          |
| G2-011 | Implement canonical sales periods, filters and segment normalization         | `IMPLEMENT`         | AC-G2-012, AC-G2-013, AC-G2-030, AC-G2-032, AC-G2-033, AC-G2-034, AC-G2-035, AC-G2-075                                                                                                                                                                                                                                                                                               |
| G2-012 | Provide a minimal authorized staff/segment option query                      | `IMPLEMENT`         | AC-G2-004, AC-G2-005, AC-G2-012, AC-G2-019, AC-G2-023, AC-G2-037, AC-G2-055                                                                                                                                                                                                                                                                                                          |
| G2-013 | Implement buyer default-owner assignment service and API                     | `IMPLEMENT`         | AC-G2-012, AC-G2-014, AC-G2-015, AC-G2-019, AC-G2-068                                                                                                                                                                                                                                                                                                                                |
| G2-014 | Capture attribution/segment in the existing order creation transaction       | `IMPLEMENT`         | AC-G2-016, AC-G2-017, AC-G2-018, AC-G2-019, AC-G2-024, AC-G2-071                                                                                                                                                                                                                                                                                                                     |
| G2-015 | Implement order attribution read/correction with delivery freeze             | `IMPLEMENT`         | AC-G2-020, AC-G2-021, AC-G2-022, AC-G2-023, AC-G2-068                                                                                                                                                                                                                                                                                                                                |
| G2-016 | Build authoritative delivered-line facts and coverage                        | `IMPLEMENT`         | AC-G2-025, AC-G2-026, AC-G2-027, AC-G2-028, AC-G2-029, AC-G2-032, AC-G2-036, AC-G2-046                                                                                                                                                                                                                                                                                               |
| G2-017 | Implement posting of confirmed report-only adjustments                       | `IMPLEMENT`         | AC-G2-039, AC-G2-040, AC-G2-041, AC-G2-042, AC-G2-043, AC-G2-045, AC-G2-068                                                                                                                                                                                                                                                                                                          |
| G2-018 | Implement exact adjustment reversal                                          | `IMPLEMENT`         | AC-G2-042, AC-G2-043, AC-G2-044, AC-G2-045, AC-G2-068                                                                                                                                                                                                                                                                                                                                |
| G2-019 | Expose adjustment history and command routes                                 | `IMPLEMENT`         | AC-G2-004, AC-G2-011, AC-G2-012, AC-G2-039, AC-G2-040, AC-G2-041, AC-G2-044, AC-G2-068                                                                                                                                                                                                                                                                                               |
| G2-020 | Implement the order-activity read model                                      | `IMPLEMENT`         | AC-G2-024, AC-G2-030, AC-G2-031, AC-G2-032, AC-G2-037, AC-G2-038                                                                                                                                                                                                                                                                                                                     |
| G2-021 | Implement net delivered-sales grouping and totals                            | `IMPLEMENT`         | AC-G2-025, AC-G2-028, AC-G2-029, AC-G2-030, AC-G2-032, AC-G2-036, AC-G2-037, AC-G2-038, AC-G2-040, AC-G2-044, AC-G2-045, AC-G2-046                                                                                                                                                                                                                                                   |
| G2-022 | Add sales summary and authorized drill-down endpoints                        | `IMPLEMENT`         | AC-G2-004, AC-G2-005, AC-G2-009, AC-G2-012, AC-G2-035, AC-G2-036, AC-G2-038, AC-G2-046                                                                                                                                                                                                                                                                                               |
| G2-023 | Implement target domain validation and canonical periods                     | `IMPLEMENT`         | AC-G2-034, AC-G2-035, AC-G2-047, AC-G2-048, AC-G2-050, AC-G2-051, AC-G2-055, AC-G2-075                                                                                                                                                                                                                                                                                               |
| G2-024 | Implement idempotent target creation                                         | `IMPLEMENT`         | AC-G2-047, AC-G2-048, AC-G2-049, AC-G2-068                                                                                                                                                                                                                                                                                                                                           |
| G2-025 | Implement versioned target changes and cancellation                          | `IMPLEMENT`         | AC-G2-048, AC-G2-050, AC-G2-051, AC-G2-055, AC-G2-068                                                                                                                                                                                                                                                                                                                                |
| G2-026 | Compute target progress from the shared fact pipeline                        | `IMPLEMENT`         | AC-G2-025, AC-G2-045, AC-G2-046, AC-G2-052, AC-G2-053, AC-G2-054, AC-G2-055, AC-G2-056, AC-G2-075                                                                                                                                                                                                                                                                                    |
| G2-027 | Expose target list/detail/create/update contracts                            | `IMPLEMENT`         | AC-G2-004, AC-G2-007, AC-G2-009, AC-G2-047, AC-G2-048, AC-G2-049, AC-G2-050, AC-G2-051, AC-G2-052, AC-G2-053, AC-G2-054, AC-G2-055, AC-G2-056                                                                                                                                                                                                                                        |
| G2-028 | Implement bounded CSV serialization and text-cell safety                     | `IMPLEMENT`         | AC-G2-057, AC-G2-058, AC-G2-059, AC-G2-061                                                                                                                                                                                                                                                                                                                                           |
| G2-029 | Expose permission-checked transactional export                               | `IMPLEMENT`         | AC-G2-006, AC-G2-010, AC-G2-011, AC-G2-057, AC-G2-058, AC-G2-060, AC-G2-061, AC-G2-068                                                                                                                                                                                                                                                                                               |
| G2-030 | Regenerate contracts and implement owning API clients                        | `IMPLEMENT`         | AC-G2-009, AC-G2-012, AC-G2-038, AC-G2-048, AC-G2-057, AC-G2-061, AC-G2-073                                                                                                                                                                                                                                                                                                          |
| G2-031 | Add URL-authoritative Sales & Targets navigation                             | `IMPLEMENT`         | AC-G2-004, AC-G2-009, AC-G2-062, AC-G2-064, AC-G2-071                                                                                                                                                                                                                                                                                                                                |
| G2-032 | Implement sales filter toolbar                                               | `IMPLEMENT`         | AC-G2-013, AC-G2-030, AC-G2-032, AC-G2-033, AC-G2-035, AC-G2-038, AC-G2-054, AC-G2-062, AC-G2-066                                                                                                                                                                                                                                                                                    |
| G2-033 | Implement sales summary and staff table                                      | `IMPLEMENT`         | AC-G2-025, AC-G2-026, AC-G2-027, AC-G2-028, AC-G2-037, AC-G2-038, AC-G2-046, AC-G2-063, AC-G2-066                                                                                                                                                                                                                                                                                    |
| G2-034 | Implement permission-aware order drill-down                                  | `IMPLEMENT`         | AC-G2-005, AC-G2-012, AC-G2-025, AC-G2-028, AC-G2-038, AC-G2-062, AC-G2-066                                                                                                                                                                                                                                                                                                          |
| G2-035 | Add buyer default-sales-owner controls                                       | `IMPLEMENT`         | AC-G2-014, AC-G2-015, AC-G2-019, AC-G2-062, AC-G2-065, AC-G2-066, AC-G2-071                                                                                                                                                                                                                                                                                                          |
| G2-036 | Add order attribution display and correction controls                        | `IMPLEMENT`         | AC-G2-020, AC-G2-021, AC-G2-022, AC-G2-023, AC-G2-065, AC-G2-066, AC-G2-071                                                                                                                                                                                                                                                                                                          |
| G2-037 | Implement target list and creation form                                      | `IMPLEMENT`         | AC-G2-047, AC-G2-048, AC-G2-049, AC-G2-053, AC-G2-055, AC-G2-062, AC-G2-065, AC-G2-066, AC-G2-075                                                                                                                                                                                                                                                                                    |
| G2-038 | Implement target update/cancel/reactivate and amendment feedback             | `IMPLEMENT`         | AC-G2-050, AC-G2-051, AC-G2-055, AC-G2-065, AC-G2-066                                                                                                                                                                                                                                                                                                                                |
| G2-039 | Implement progress cards and scope explanation                               | `IMPLEMENT`         | AC-G2-045, AC-G2-046, AC-G2-052, AC-G2-053, AC-G2-054, AC-G2-055, AC-G2-066, AC-G2-075                                                                                                                                                                                                                                                                                               |
| G2-040 | Implement delivered-order adjustment UI                                      | `IMPLEMENT`         | AC-G2-039, AC-G2-040, AC-G2-041, AC-G2-042, AC-G2-043, AC-G2-044, AC-G2-045, AC-G2-065, AC-G2-066                                                                                                                                                                                                                                                                                    |
| G2-041 | Implement authorized CSV download UX                                         | `IMPLEMENT`         | AC-G2-006, AC-G2-057, AC-G2-058, AC-G2-060, AC-G2-061, AC-G2-064, AC-G2-066                                                                                                                                                                                                                                                                                                          |
| G2-042 | Integrate query invalidation and auth/principal boundaries                   | `IMPLEMENT`         | AC-G2-004, AC-G2-005, AC-G2-010, AC-G2-045, AC-G2-054, AC-G2-063, AC-G2-064, AC-G2-071                                                                                                                                                                                                                                                                                               |
| G2-043 | Complete language parity and accessibility                                   | `IMPLEMENT`         | AC-G2-059, AC-G2-062, AC-G2-063, AC-G2-065, AC-G2-066                                                                                                                                                                                                                                                                                                                                |
| G2-044 | Verify schema upgrades, constraints and authorization compatibility together | `IMPLEMENT`         | AC-G2-007, AC-G2-008, AC-G2-024, AC-G2-067, AC-G2-069, AC-G2-073                                                                                                                                                                                                                                                                                                                     |
| G2-045 | Run PostgreSQL race and atomicity verification                               | `IMPLEMENT`         | AC-G2-010, AC-G2-015, AC-G2-018, AC-G2-021, AC-G2-042, AC-G2-043, AC-G2-044, AC-G2-049, AC-G2-050, AC-G2-060, AC-G2-068                                                                                                                                                                                                                                                              |
| G2-046 | Run reporting and security regression matrix                                 | `IMPLEMENT`         | AC-G2-001, AC-G2-002, AC-G2-003, AC-G2-004, AC-G2-005, AC-G2-006, AC-G2-009, AC-G2-011, AC-G2-025, AC-G2-026, AC-G2-027, AC-G2-028, AC-G2-029, AC-G2-030, AC-G2-031, AC-G2-032, AC-G2-033, AC-G2-034, AC-G2-035, AC-G2-036, AC-G2-037, AC-G2-038, AC-G2-039, AC-G2-045, AC-G2-046, AC-G2-052, AC-G2-053, AC-G2-054, AC-G2-056, AC-G2-057, AC-G2-058, AC-G2-059, AC-G2-061, AC-G2-071 |
| G2-047 | Run frontend and end-to-end acceptance                                       | `IMPLEMENT`         | AC-G2-004, AC-G2-005, AC-G2-006, AC-G2-011, AC-G2-017, AC-G2-021, AC-G2-039, AC-G2-045, AC-G2-052, AC-G2-054, AC-G2-057, AC-G2-062, AC-G2-063, AC-G2-064, AC-G2-065, AC-G2-066, AC-G2-071, AC-G2-072                                                                                                                                                                                 |
| G2-048 | Measure and bound report/export query cost                                   | `IMPLEMENT`         | AC-G2-029, AC-G2-036, AC-G2-038, AC-G2-056, AC-G2-058, AC-G2-070                                                                                                                                                                                                                                                                                                                     |
| G2-049 | Synchronize feature, API, lifecycle and access documentation                 | `IMPLEMENT`         | AC-G2-001, AC-G2-002, AC-G2-039, AC-G2-045, AC-G2-054, AC-G2-069, AC-G2-073, AC-G2-074                                                                                                                                                                                                                                                                                               |
| G2-050 | Run proportional final gates and inspect the minimal diff                    | `IMPLEMENT`         | AC-G2-067, AC-G2-068, AC-G2-069, AC-G2-070, AC-G2-071, AC-G2-072, AC-G2-073, AC-G2-074                                                                                                                                                                                                                                                                                               |
| G2-051 | Prepare controlled rollout and authorization-safe rollback handoff           | `IMPLEMENT`         | AC-G2-007, AC-G2-024, AC-G2-039, AC-G2-069, AC-G2-073, AC-G2-074                                                                                                                                                                                                                                                                                                                     |

### Task delivery notes

All 51 tasks retain their original acceptance mapping. G2-037 target creation,
G2-038 versioned management, G2-042 context isolation and G2-043 localization now
include the final recovery implementation, 28 focused passes and the successful
real-server recovery E2E (test 81,8.7s). G2-037 is complete within that verified
local scope. G2-047 and G2-050 have final phase/build and 210 blocking-browser/15
PWA passes; G2-049 docs are reconciled with current source and executed scopes. G2-051 is a written
handoff, not performed production activation. The remaining external and scoped
coverage limitations are listed per acceptance row rather than all marked pending.

## Acceptance coverage register

These rows describe local executed scope, not blanket completion of all 75
scenarios. `Verified (local)` is limited to the cited automated fixture. A
`Partially Verified` row retains a specific scenario, environment or external gap.
Full CI v2 passed the pre-recovery-patch snapshot; final post-patch phase/build,
coverage, 210 blocking browsers and 15 PWA also passed as composite evidence. D01–D12 business-owner approval, physical devices,
production cutover, Recovery Point and compatible rollback are not established.

Test aliases below name source files, not separate non-overlapping test counts:

- **Q**: `backend/tests/integration/test_sales_security_review.py`.
- **A**: `backend/tests/integration/test_sales_attribution.py`.
- **J**: `backend/tests/integration/test_sales_adjustments.py`.
- **R**: `backend/tests/integration/test_sales_reporting.py`.
- **T**: `backend/tests/integration/test_sales_targets.py`.
- **U**: `backend/tests/test_sales_targets.py`.
- **AU**: `backend/tests/test_sales_attribution.py`.
- **JU**: `backend/tests/test_sales_adjustments.py`.
- **RU**: `backend/tests/test_sales_reporting.py`.
- **FS**: `admin-frontend/src/test/sales-state.test.ts`.
- **FU**: `admin-frontend/src/test/sales-ui.test.tsx`.
- **FE**: `admin-frontend/src/test/sales-editors.test.tsx`.
- **FA**: `admin-frontend/src/test/sales-api.test.ts`.

Q's independent signed-session/real-PostgreSQL cohort reports 100 passes; R/T/J/A
and pure-unit results overlap larger cohorts. Component/API/navigation evidence
comes from Admin tests and the zero-retry Chromium sales journey. Test pointers
below identify the relevant scope; they do not invent missing subassertions.

| Acceptance ID | Scenario                                  | Local evidence / remaining boundary                                                                                                                                                                                                                                                  | Status             |
| ------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ |
| AC-G2-001     | Preserve Overview                         | `backend/tests/integration/test_admin_overview_reporting.py`; 18 existing Overview/Buyer-activity PG passed on 060                                                                                                                                                                   | Verified (local)   |
| AC-G2-002     | Preserve buyer activity and cockpit       | `backend/tests/integration/test_admin_overview_reporting.py`; `backend/tests/test_cockpit.py`; 17 cockpit/Buyer-spending units +18 Overview/Buyer-activity PG passed                                                                                                                 | Verified (local)   |
| AC-G2-003     | Existing end-date regression              | `A::test_order_end_date_includes_full_utc_day_excludes_next_midnight`; `AU::test_order_list_rejects_reversed_dates`                                                                                                                                                                  | Verified (local)   |
| AC-G2-004     | Unauthorized report access                | `Q::test_denied_personas_cannot_read_any_new_projection`                                                                                                                                                                                                                             | Verified (local)   |
| AC-G2-005     | Reports-only projection                   | `Q::test_reports_only_projection_export_grant_and_live_revocation`; `FU`                                                                                                                                                                                                             | Verified (local)   |
| AC-G2-006     | Export is separately granted              | `Q::test_reports_only_projection_export_grant_and_live_revocation`; `FA`                                                                                                                                                                                                             | Verified (local)   |
| AC-G2-007     | New capabilities are not automatic        | `Q::test_existing_default_admin_cannot_invoke_any_new_management_or_export`; `Q::test_populated_upgrade_preserves_legacy_facts_restrictive_roles_and_blocks_old_registry`                                                                                                            | Verified (local)   |
| AC-G2-008     | SQL/Python policy parity                  | `Q::test_new_registry_sql_python_parity_on_real_migrated_database`                                                                                                                                                                                                                   | Verified (local)   |
| AC-G2-009     | Route completeness and compatibility      | 66 parent composition/policy/architecture units passed                                                                                                                                                                                                                               | Verified (local)   |
| AC-G2-010     | Revocation racing a write                 | `Q::test_target_waiting_behind_exclusive_policy_lock_rechecks_revocation`; `J::test_permission_revocation_before_shared_policy_lock_denies_adjustment`                                                                                                                               | Verified (local)   |
| AC-G2-011     | Support session boundaries                | `Q::test_support_uses_target_read_authority_but_cannot_export_or_manage`; `FU`                                                                                                                                                                                                       | Verified (local)   |
| AC-G2-012     | Untrusted selectors and fields            | `RU::test_invalid_filters`; `U::test_target_rejects_invalid_inputs`; `JU::test_strict_adjustment_validation`                                                                                                                                                                         | Verified (local)   |
| AC-G2-013     | Business-type normalization               | `AU::test_business_type_normalization`; `RU::test_segment_and_status_normalization`                                                                                                                                                                                                  | Verified (local)   |
| AC-G2-014     | Buyer default assignment                  | `A::test_http_attribution_assignment_and_terminal_freeze`                                                                                                                                                                                                                            | Verified (local)   |
| AC-G2-015     | Assignment optimistic concurrency         | `A::test_assignment_race_has_one_version_winner_and_atomic_audit`; `AU::test_buyer_assignment_versions_audit_and_current_version_noop`                                                                                                                                               | Verified (local)   |
| AC-G2-016     | Capture order snapshots                   | `A::test_submission_replay_retains_owner_segment_without_buyer_leak`                                                                                                                                                                                                                 | Verified (local)   |
| AC-G2-017     | Submission replay after reassignment      | `Q::test_buyer_assignment_races_checkout_and_replay_preserves_original_snapshot`                                                                                                                                                                                                     | Verified (local)   |
| AC-G2-018     | Assignment versus submission race         | `A::test_assignment_commits_one_coherent_snapshot_before_waiting_checkout`; `Q::test_buyer_assignment_races_checkout_and_replay_preserves_original_snapshot`                                                                                                                         | Verified (local)   |
| AC-G2-019     | Inactive default owner                    | `AU::test_inactive_owner_yields_unassigned_snapshot_without_losing_segment`                                                                                                                                                                                                          | Verified (local)   |
| AC-G2-020     | Pre-delivery correction                   | `A::test_http_attribution_assignment_and_terminal_freeze`                                                                                                                                                                                                                            | Verified (local)   |
| AC-G2-021     | Attribution versus delivery race          | `Q::test_attribution_correction_racing_delivery_never_changes_delivered_credit`                                                                                                                                                                                                      | Verified (local)   |
| AC-G2-022     | Terminal attribution immutability         | `AU::test_order_attribution_freeze_by_state`; `FE`                                                                                                                                                                                                                                   | Verified (local)   |
| AC-G2-023     | Historic staff identity                   | `Q::test_exact_fixture_claims_history_fanout_target_scope_and_export`; Historic credit is retained in facts; a dedicated rename/persona-change scenario matrix is not separately claimed.                                                                                            | Partially Verified |
| AC-G2-024     | No fabricated legacy backfill             | `Q::test_populated_upgrade_preserves_legacy_facts_restrictive_roles_and_blocks_old_registry`                                                                                                                                                                                         | Verified (local)   |
| AC-G2-025     | Partial fulfillment arithmetic            | `Q::test_exact_fixture_claims_history_fanout_target_scope_and_export`                                                                                                                                                                                                                | Verified (local)   |
| AC-G2-026     | Explicit zero versus unknown zero         | `Q::test_unknown_composition_and_unknown_fulfillment_are_independent`                                                                                                                                                                                                                | Verified (local)   |
| AC-G2-027     | Historical unit composition               | `JU::test_historical_composition_uses_fixed_snapshots_only`; `Q::test_unknown_composition_and_unknown_fulfillment_are_independent`                                                                                                                                                   | Verified (local)   |
| AC-G2-028     | Delivery-history reduction                | `R::test_unknown_fulfillment_and_undated_are_not_zero_sales`; `Q::test_exact_fixture_claims_history_fanout_target_scope_and_export`                                                                                                                                                  | Verified (local)   |
| AC-G2-029     | No join fan-out                           | `Q::test_exact_fixture_claims_history_fanout_target_scope_and_export`                                                                                                                                                                                                                | Verified (local)   |
| AC-G2-030     | Cancellation and state semantics          | `Q::test_exact_fixture_claims_history_fanout_target_scope_and_export`; `RU::test_invalid_filters`                                                                                                                                                                                    | Verified (local)   |
| AC-G2-031     | Current ordered adjustments               | `Q::test_exact_fixture_claims_history_fanout_target_scope_and_export`; Current ordered-value pipeline is covered; a separate alter-line workflow-to-activity fixture is not claimed.                                                                                                 | Partially Verified |
| AC-G2-032     | Currency isolation                        | `Q::test_exact_fixture_claims_history_fanout_target_scope_and_export`                                                                                                                                                                                                                | Verified (local)   |
| AC-G2-033     | Colombo date boundaries                   | `Q::test_colombo_delivery_boundaries_and_cross_period_restatement`                                                                                                                                                                                                                   | Verified (local)   |
| AC-G2-034     | Week/month calendar boundaries            | `U::test_target_rejects_invalid_inputs`; `FS`; FS explicitly tests Monday/year transition and leap February; backend canonical periods and invalid calendars are covered by U/RU.                                                                                                    | Verified (local)   |
| AC-G2-035     | Invalid and oversized periods             | `RU::test_invalid_filters`; `U::test_target_rejects_invalid_inputs`                                                                                                                                                                                                                  | Verified (local)   |
| AC-G2-036     | As-of and consistency                     | `R::test_delivered_facts_no_fanout_reconcile_and_export_projection`; One-statement totals/rows facts and fixed-fixture reconciliation are verified; no broader historical-as-of ledger claim.                                                                                        | Partially Verified |
| AC-G2-037     | Unassigned reconciliation                 | `Q::test_exact_fixture_claims_history_fanout_target_scope_and_export`                                                                                                                                                                                                                | Verified (local)   |
| AC-G2-038     | Filters/pagination parity                 | `Q::test_pagination_and_full_detail_export_use_identical_scope_and_safe_projections`                                                                                                                                                                                                 | Verified (local)   |
| AC-G2-039     | Claims do not become refunds              | `Q::test_exact_fixture_claims_history_fanout_target_scope_and_export`; `JU::test_post_adjustment_preserves_original_business_facts_and_appends_audit`                                                                                                                                | Verified (local)   |
| AC-G2-040     | Post return/value credit                  | `Q::test_exact_fixture_claims_history_fanout_target_scope_and_export`                                                                                                                                                                                                                | Verified (local)   |
| AC-G2-041     | Adjustment field validation               | `Q::test_adjustment_invalid_claim_and_currency_are_rejected_without_side_effects`; `JU::test_strict_adjustment_validation`                                                                                                                                                           | Verified (local)   |
| AC-G2-042     | Adjustment caps under concurrency         | `Q::test_adjustment_wrong_order_cap_race_and_double_reversal`                                                                                                                                                                                                                        | Verified (local)   |
| AC-G2-043     | Adjustment replay                         | `Q::test_adjustment_operation_id_cannot_be_replayed_by_a_different_authorized_actor`; `J::test_same_operation_race_posts_once_and_double_reversal_race_is_exact`                                                                                                                     | Verified (local)   |
| AC-G2-044     | Reversal integrity                        | `Q::test_adjustment_wrong_order_cap_race_and_double_reversal`                                                                                                                                                                                                                        | Verified (local)   |
| AC-G2-045     | Cross-period restatement                  | `Q::test_colombo_delivery_boundaries_and_cross_period_restatement`                                                                                                                                                                                                                   | Verified (local)   |
| AC-G2-046     | Money/quantity coverage independence      | `Q::test_unknown_composition_and_unknown_fulfillment_are_independent`                                                                                                                                                                                                                | Verified (local)   |
| AC-G2-047     | Create target variants                    | `T::test_target_http_fixture_create_replay_patch_and_history`; `U::test_target_rejects_invalid_inputs`                                                                                                                                                                               | Verified (local)   |
| AC-G2-048     | Invalid target inputs                     | `U::test_target_rejects_invalid_inputs`; `U::test_canonical_numeric_hash_input_and_patch_semantics`                                                                                                                                                                                  | Verified (local)   |
| AC-G2-049     | Target create uniqueness/replay           | `T::test_target_concurrent_creation_and_update`; `Q::test_target_race_replay_version_conflict_and_closed_period`                                                                                                                                                                     | Verified (local)   |
| AC-G2-050     | Target update concurrency                 | `Q::test_target_race_replay_version_conflict_and_closed_period`                                                                                                                                                                                                                      | Verified (local)   |
| AC-G2-051     | Cancellation/reactivation and no deletion | `T::test_target_http_fixture_create_replay_patch_and_history`; Cancellation/version/history are executed; a separate full reactivation/no-op matrix is not claimed.                                                                                                                  | Partially Verified |
| AC-G2-052     | Progress and overachievement              | `Q::test_exact_fixture_claims_history_fanout_target_scope_and_export`; `FU`                                                                                                                                                                                                          | Verified (local)   |
| AC-G2-053     | Missing target versus zero actuals        | `U::test_return_reversal_fixture_and_status_precedence`; `FU`; Component/unit scope includes null/zero semantics; no separate interactive no-target/zero-actual comparison claimed.                                                                                                  | Partially Verified |
| AC-G2-054     | Target scope independence                 | `Q::test_exact_fixture_claims_history_fanout_target_scope_and_export`                                                                                                                                                                                                                | Verified (local)   |
| AC-G2-055     | Inactive recipient and history            | `Q::test_exact_fixture_claims_history_fanout_target_scope_and_export`; New-recipient eligibility and stored historical identity are implemented; an isolated inactive-recipient delivery/target-history matrix is not separately claimed.                                            | Partially Verified |
| AC-G2-056     | Target read batching                      | `Q::test_target_queries_are_batched_for_one_versus_one_hundred_and_explain`                                                                                                                                                                                                          | Verified (local)   |
| AC-G2-057     | CSV scope and equality                    | `Q::test_pagination_and_full_detail_export_use_identical_scope_and_safe_projections`; `FA`                                                                                                                                                                                           | Verified (local)   |
| AC-G2-058     | Export row/byte limits                    | `Q::test_export_limits_fail_before_success_bytes`                                                                                                                                                                                                                                    | Verified (local)   |
| AC-G2-059     | CSV injection and escaping                | `Q::test_export_untrusted_cells_are_csv_roundtrippable_and_formula_inert`; `test-artifacts/group2/spreadsheet/import-verification.json`; Calc default import only; Excel/GoogleSheets imports and CSV resave/roundtrip not exercised.                                                | Partially Verified |
| AC-G2-060     | Export failures and permission race       | `Q::test_database_audit_failure_rolls_back_business_change_and_export_bytes`; `Q::test_target_waiting_behind_exclusive_policy_lock_rechecks_revocation`; `FU`; Audit failure and pending-file fencing covered; no separate export-specific revoke-during-generation race is claimed. | Partially Verified |
| AC-G2-061     | Export privacy and headers                | `Q::test_pagination_and_full_detail_export_use_identical_scope_and_safe_projections`                                                                                                                                                                                                 | Verified (local)   |
| AC-G2-062     | URL-authoritative navigation              | FS; parent IAB direct/Back/reversed-date/mobile state and final 210-case blocking/navigation cohort PASS.                                                                                                                                                                            | Verified (local)   |
| AC-G2-063     | Loading/error/empty/stale states          | `FU`; Component loading/stale/denied evidence; no blanket all-state interactive claim.                                                                                                                                                                                               | Partially Verified |
| AC-G2-064     | Principal/filter race and cache isolation | FU; 28 final focused tests; 6 shared readiness/allowlist checks; principal-key clearing, stale-filter cancellation and pending-file fencing passed; final composite frontend gates PASS.                                                                                             | Verified (local)   |
| AC-G2-065     | Manager forms and conflicts               | Final 28 focused tests and test 81 E2E PASS 8.7s: real target commit, lost response, close/reopen, exact body/UUID explicit retry returns replayed=true and same ID. Aggregate dirty guard, denial priority, principal clearing, no autoPOST and focus covered.                      | Verified (local)   |
| AC-G2-066     | Localization and accessibility            | IAB scenarios below; `test-artifacts/group2/iab-mobile-tamil.png`; `test-artifacts/group2/iab-desktop-report.png`; 390px browser emulation EN/Tamil/Sinhala and keyboard/focus scope; physical devices/assistive-tech acceptance not established.                                    | Partially Verified |
| AC-G2-067     | Database upgrade and constraints          | `Q::test_populated_upgrade_preserves_legacy_facts_restrictive_roles_and_blocks_old_registry`                                                                                                                                                                                         | Verified (local)   |
| AC-G2-068     | Audit atomicity and redaction             | `Q::test_database_audit_failure_rolls_back_business_change_and_export_bytes`; `J::test_audit_failure_rolls_back_adjustment_insert`                                                                                                                                                   | Verified (local)   |
| AC-G2-069     | Permission rollback safety                | `Q::test_populated_upgrade_preserves_legacy_facts_restrictive_roles_and_blocks_old_registry`; Frozen059 old-registry incompatibility demonstrated; production compatible rollback release/Recovery Point/writer-drain approval not established.                                      | Partially Verified |
| AC-G2-070     | Query shape and performance               | `Q::test_target_queries_are_batched_for_one_versus_one_hundred_and_explain`; 9vs9 SELECTs on1vs100targets; actual EXPLAIN on5001orders/10001lines/10001history/1000adjustments. No controlled cold cache or DB-server-memory measurement.                                            | Partially Verified |
| AC-G2-071     | Existing end-to-end journeys              | Composite PASS: full CI v2 backend 1581/PG 371/auth PG 55, final frontend phase/build/coverage, 210 zero-retry blocking browsers and 15 built PWA. Pre-patch full CI and final frontend snapshots are distinct.                                                                      | Verified (local)   |
| AC-G2-072     | New end-to-end journey                    | Final fresh-image Chromium sales journey test 81 PASS 8.7s includes real-commit/aborted-response exact recovery, return/reversal and CSV; full blocking 210 PASS zero retries.                                                                                                       | Verified (local)   |
| AC-G2-073     | Contract/document synchronization         | Application contract/type/i18n gates PASS. Current-tree check:agent and docs PASS after peer renames, separately parent confirmed; owned post-edit checks recorded below.                                                                                                            | Verified (local)   |
| AC-G2-074     | Release evidence and scope                | Pre-patch full CI plus final frontend phase/build/coverage/210-browser/15-PWA composite PASS. Peer normalization preserved and not authored here; no commit/push/production operation by docs owner. Final cleanup/fingerprint parent-owned.                                         | Verified (local)   |
| AC-G2-075     | Future-period behavior                    | `T::test_future_target_excludes_future_dated_delivery_without_false_undated_warning`; `U::test_return_reversal_fixture_and_status_precedence`                                                                                                                                        | Verified (local)   |

## Local verification and outstanding acceptance

Final `pnpm run check:phase` passed with exit 0 on the local source candidate:
formatting, Python/TypeScript lint, Pyright, documentation, generated API contracts,
i18n and workspace typechecks. The parent formatter-only route-inventory correction
is included; no application behavior change was made for that correction.

**Final recovery patch / composite boundary:** the close/reopen defect was
reproduced red and corrected by hoisting the exact sealed target body/operation ID
to TargetsTab. Its final 28 focused tests pass, including exact explicit retry,
no automatic POST/UUID rotation, blocked unresolved fields, principal clearing,
aggregate create/edit dirty guard, denial-priority copy and focus recovery.
Typecheck/E2E compilation, scoped lint/format and 15 i18n checks pass. Final full
Admin coverage passes 234 tests (84.96% lines, 75.39% branches); final root phase
and full build pass; refreshed changed-line coverage is 84% (3,583 measured lines,
539 missing), preserving the 80% floor. Six Cobertura source inventories were
verified. Logs: `/tmp/atc-group2-admin-coverage-final.log`,
`/tmp/atc-group2-final-ui-gates.log`, `/tmp/atc-group2-changed-coverage-final.log`.

No backend/contract changes accompany the six-file frontend patch. Full CI v2
passed the earlier UI snapshot; the results above supplement that pass. The fresh
final image's 15 built PWA scenarios passed in 33s and all 210 blocking browser
cases passed in 5.8m with zero retries. Parent confirmed the full root
phase/build/blocking chain exit 0 in `/tmp/atc-group2-final-ui-gates.log`.
Test81 passed in 8.7s: real authenticated target commit→aborted browser response→
close/reopen→explicit retry of identical sealed body/UUID, yielding replayed=true
and the same target ID, followed by adjustment/export. AC-G2-065 and G2-037 are
verified for that local recovery scope. This is composite evidence, not a
same-source final full-CI run. Physical devices, non-Chromium and production
acceptance remain unverified.

`pnpm run test:ci` **v2 passed all stages** on that pre-patch snapshot. Log:
`/tmp/atc-group2-ci-final-v2.log`. Its completed stages record:

| Current v2 stage/cohort                              | Observed/reported result                                                   |
| ---------------------------------------------------- | -------------------------------------------------------------------------- |
| Backend unit coverage                                | 1,581 passed                                                               |
| Backend PostgreSQL under coverage                    | 371 passed                                                                 |
| Backend coverage                                     | 87.65% lines; 71.33% branches                                              |
| Buyer / Admin / Super Admin / shared coverage suites | 178 / 231 / 102 / 295 passed; counts checked in v2 log                     |
| Changed-line gate                                    | PASS; log reports 82% diff coverage                                        |
| Separate static Compose validation                   | PASS with existing CI placeholder environment; no production configuration |
| Browser / built PWA                                  | 210 passed, zero retries / 15 passed                                       |
| Auth PostgreSQL / auth coverage                      | 55 / 143 passed                                                            |
| Full v2 aggregate                                    | PASS, pre-recovery-patch snapshot only                                     |

The first CI attempt failed 3 units because the parent environment leaked
`ENABLE_INVENTORY=true`. V2 unsets it and the 1,581-unit cohort passes; this is an
environment correction without an application change. The full green v2 run
resolves that environment-only failed attempt for its pre-patch snapshot. Earlier function-scoped-DB
and test-import failures were corrected and the 8 focused follow-ups passed;
the later full 1,581-unit pass supersedes that earlier 1,579-pass/2-fail unit run.

Other executed local cohorts: 17 cockpit/Buyer-spending units, 18 existing
Overview/Buyer-activity PG on 060, 66 composition/policy/architecture units, and
75 earlier policy/access/migration units (before an additional central test).
Orders owner: 93 units and 12 PG; Reporting owner: 54 units and 109 PG; independent
security owner: 100 real-PG cases and 2 units. These overlap and must not be summed.
Empty→060 plus auth migration, populated059→060 preservation, SQL/Python finite
policy parity, audit failures before/at commit, and real two-transaction races
have focused evidence in Q/A/J/T. Historical059 remains byte-identical.

Frontend owner: Admin typecheck/build, E2E TypeScript, navigation, i18n, scoped
ESLint/format and focused component/API tests passed. The sales manager journey
in `e2e/sales-targets.spec.ts` passed Chromium with zero retries. Parent added the
four-capability elevated allowlist and auth readiness guard: 6 focused tests passed.
Later focused fixes covered invalid-date duplicate alerts and nested-discard focus;
the coverage-stage Admin231/shared 295 results above are the newer aggregate counts.

Parent IAB exercised desktop report at 1440px and Tamil/Sinhala target layouts
at 390px (379px content width, no horizontal overflow), reversed dates with exactly
one validation message and disabled Refresh/Export, Back restoration, dirty target
cancel/back guard preserving values, and sequential discard returning focus to
Create target. Console: 0 errors. Evidence screenshots:
`test-artifacts/group2/iab-desktop-report.png` and `iab-mobile-tamil.png`.
The parent logged out, closed the tab, reset viewport and removed its owned browser
stack. These are observed browser scenarios, not physical-device or assistive-tech
certification. Source/browser hashes matched before stack removal.

The actual CSV serializer's harmless fixture passed LibreOfficeDev
26.8.0.0.alpha0 default headless Calc import→XLSX/XML inspection: 10 data rows,
zero formula cells, all untrusted names stored as shared-string text; multilingual,
quote and multiline text retained. Artifact:
`test-artifacts/group2/spreadsheet/import-verification.json`. Excel/Google Sheets
were not exercised. CSV re-save can discard protective prefixes; round-trip
protection and universal spreadsheet safety are not guaranteed.

Measured query scope: 1 versus 100 same-period targets used 9 versus 9 SELECTs
(10.22/15.56ms observed). EXPLAIN ANALYZE BUFFERS used 5,001 orders, 10,001 lines,
10,001 history rows and 1,000 adjustments on arm64 PostgreSQL 18.4/Python 3.13.2.
Uncontrolled cache first/repeat observations are not cold-cache benchmarks;
tracemalloc measures client/ASGI allocations, not PostgreSQL server memory. No
unmeasured latency/memory SLA or production capacity claim is made.

Documentation checks: `pnpm run check:docs` passed after 11 stale migration-head
references were corrected to 060; owned Markdown Prettier and diff-whitespace
checks passed. An independent Python check confirmed all 51 original task-to-AC
mappings,75 AC rows, D01–D12, title/links/index for the new untracked document.
The tracked-only docs gate alone does not cover an untracked owner file. Final
post-edit documentation checks are recorded separately below; the recovery-browser
outcome is PASS as stated above.

No commit, push or production operation was performed for Group 2. Production
business-policy approval, compatible rollback/recovery/writer-drain acceptance,
physical devices, non-exercised spreadsheet clients/re-save, controlled cold-cache
and DB-server-memory measurement, and explicitly noted scenario subassertions
remain outside the verified scope. Local execution logs/progress remain ignored
under `test-artifacts/group2/`; production release remains a separate authorization.

## Concurrent work and final evidence boundary

Concurrent staged rule/template/architecture renames and documentation-tooling
changes were not performed by this documentation owner. They were preserved;
owned references now use the current uppercase paths. No file was renamed,
staged, reverted or reset by this owner, and no whole-tree ownership is claimed.
Earlier application gates bind their application/build snapshots. The parent
separately confirmed current-tree `pnpm run check:agent` and documentation checks
PASS after those peer changes; owned final checks below cover the final Markdown
reconciliation. Cleanup and final whole-tree fingerprint remain parent-owned.

## Controlled rollout and rollback handoff

1. Review D01–D12 and all unresolved acceptance evidence. Refresh deployed schema,
   source, Group 1 readiness and current permissions without inferring live state
   from these documents.
2. Validate the new migration on isolated empty and representative populated data.
   Preserve totals, history, invoice/reservation state and unknown historical facts.
3. Before any separately approved production release, identify and retain the last
   successful source release as quick application rollback target, separately from
   verified database/media Recovery Point evidence. Establish whether that source
   can honor registry v2; otherwise use a tested compatible roll-forward correction.
4. Drain incompatible old order writers before enabling snapshots. Deploy Python,
   SQL evaluator and client consumers together; do not assign new keys while older
   consumers can evaluate them incorrectly. Preserve restrictive policies/history.
5. Enable capabilities deliberately through existing role/override management;
   do not auto-grant. Smoke-test normal report-only, manager, denied and support
   scenarios in the separately approved environment.
6. Observe bounded quality counters and latency. Do not repair/backfill historical
   owners, composition, fulfillment, delivery dates or claims from guesses.

No push, merge, service restart, production migration, deployment, live permission
or production-data change is authorized by this handoff. The co-located `l4l`
project is excluded. [Deployment](./DEPLOYMENT.md) owns the release procedure.
