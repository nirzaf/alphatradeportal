# Business Lifecycles

> **Authority:** current executable lifecycle reference.
> **Last code audit:** 2026-09-09
> **Backend migration head:** `077_facebook_publication_history`

This document describes the business state machines implemented by the portal.
Identity proof, business approval, order fulfilment, payment, and support cases
are deliberately separate concepts. It does not carry HTTP status or error
contracts ([API guide](./API.md)) or per-feature implementation status
([Project features](./PROJECT_FEATURES.md) §22).

## 1. Actors

| Actor         | Lifecycle authority                                                                                                                                                                                                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Buyer         | Completes phone-first onboarding, submits orders, and cancels an owned order before dispatch.                                                                                                                                                                                                |
| Admin         | Reviews Buyer accounts and orders, alters quantities, records fulfilment and shipment details, and manages catalog publication. An email-OTP-verified Admin session is required.                                                                                                             |
| Super Admin   | Uses recent elevated access for exceptional Buyer administration, approved/rejected order-decision overrides, and support reproduction in the Buyer dashboard/catalog and Admin portal. Cross-portal support access does not impersonate another Buyer or relax Buyer-only ownership checks. |
| System worker | Drains durable communication outboxes, runs catalog analytics retention and private feedback-artifact cleanup, runs product/media/upload work, expires submitted-order reservations, removes archived invoice cache objects, and commits bounded mail-transaction retention batches.         |

### Staff policy and lifecycle integration

The actor table describes default authority. Current ordinary staff operations
also require effective permission, while Buyer ownership and Super Admin
elevation remain independent. Group 1 staff lifecycle is owned by
`administration/staff_service.py`: reasoned, versioned suspend/disable/reactivate
changes atomically update status, session cutoff and audit. Reactivation requires
a valid assigned role and fresh login; captured-cutoff cleanup follows commit
and may remain pending. Legacy status PATCH cannot bypass these preconditions.
Buyer account transitions continue through the canonical Buyer lifecycle below.
See [Access control](./ACCESS_CONTROL.md) for the local Partially Verified
contract, defaults and remaining concurrency/browser acceptance.

## 2. Buyer identity lifecycle

Buyer registration is phone-first. Registration creates an auth identity, sends
one OTP through the configured channels, and phone OTP verification proves
control of the mobile number. A verified phone then permits profile creation and
phone login. A real email is optional and may be added and verified later.

```mermaid
stateDiagram-v2
  [*] --> Registered: phone registration
  Registered --> PhoneVerified: valid phone OTP
  PhoneVerified --> ProfileCreated: business profile submitted
  ProfileCreated --> PendingApproval
```

## 3. Buyer business-account lifecycle

The Buyers module owns the canonical account state machine. Admin and Super
Admin Buyer actions call the same service, so persistence, audit, notification,
email/SMS outbox, and session-cleanup behavior cannot diverge.

Canonical Buyer statuses: `active`, `disabled`, `email_unverified`, `pending`,
`pending_approval`, `rejected`, `suspended`.

| From               | Allowed to                               | Reason                                                                                 |
| ------------------ | ---------------------------------------- | -------------------------------------------------------------------------------------- |
| `email_unverified` | `pending_approval`, `active`, `rejected` | Required for rejection. The compatibility state does not prevent phone-first approval. |
| `pending`          | `active`, `rejected`                     | Required for rejection.                                                                |
| `pending_approval` | `active`, `rejected`                     | Required for rejection.                                                                |
| `active`           | `suspended`, `disabled`                  | Required.                                                                              |
| `suspended`        | `active`, `disabled`                     | Required only for disable.                                                             |
| `disabled`         | `active`                                 | Optional.                                                                              |
| `rejected`         | `active`                                 | Required exceptional reconsideration.                                                  |

Same-status requests are no-ops: they do not change `status_changed_at`, revoke
sessions, or create audit/notification/outbox rows. Restrictive states persist
`status_reason`; a transition to `active` clears it. Unknown or unlisted
transitions fail closed.

The canonical Buyer transition service now advances `sessions_valid_after` and
`access_version` for a restrictive transition and restoration from a restrictive
state to active. Post-commit cleanup uses that captured cutoff; a delayed cleanup
cannot delete a newer login. Initial approval from pending/pending-approval or
email-unverified states preserves the existing session; same-state requests do
not advance the cutoff. Physical cleanup failure is logged while the committed
cutoff remains authoritative. Buyer-target Super Admin status replies expose
`cleanup_status`: `success`, `cleanup_pending` or `not_required`. No-op and
initial approval transitions need no session cleanup. See
[Access control](./ACCESS_CONTROL.md) for the shared outcome contracts.

## 4. Verification and approval are independent

| Concept            | Meaning                                                              | Owner                               |
| ------------------ | -------------------------------------------------------------------- | ----------------------------------- |
| Phone verification | The person controls the registered mobile number.                    | Better Auth phone OTP flow          |
| Email verification | The person controls an optional real email address.                  | Better Auth email verification flow |
| Business approval  | ALPHA TRADE CENTRE permits the Buyer profile to trade in the portal. | Buyers business lifecycle           |

An account may validly be phone verified, email unverified, and business-active.
Business approval never calls the auth-service `verify-email` action. The
protected internal action remains available only for an explicit administrative
email-verification operation.

## 5. Account communication and security effects

Each real Buyer transition atomically writes the portal state, reason/timestamp,
business/auth audit entries, a Buyer notification, active Admin staff copies,
and eligible Buyer email/SMS outbox rows. Staff copies select the exact stored
`admin` role with `active` status, even when Super Admin performs the action.
There is no Super Admin or Catalog Staff fallback when no active Admin exists. Messages use the
Buyer's `language_preference` (`en`, `si`, or `ta`). Synthetic `@phone.invalid`
addresses are not mailed; phone-first Buyers still receive SMS.

New Buyer applications likewise notify active Admins only. The recipient policy
applies to new events; historical Super Admin notifications, their read state,
and previously queued messages remain intact. Individually requested image
completion messages and existing audit/management/support access are unaffected.

After a restrictive transition commits, Better Auth sessions are revoked as
defense in depth. If that remote call fails, structured logs retain the request
ID and the committed portal status continues to block business API access.

## 6. Order state machine

Canonical Order statuses: `approved`, `cancelled`, `delivered`, `dispatched`,
`processing`, `rejected`, `submitted`.

```mermaid
stateDiagram-v2
  [*] --> submitted
  submitted --> approved: Admin approval
  submitted --> rejected: Admin rejection
  submitted --> cancelled: Buyer/Admin/system cancellation
  approved --> processing: Admin
  approved --> cancelled: Buyer/Admin
  processing --> dispatched: Admin shipment
  processing --> cancelled: Buyer/Admin
  dispatched --> delivered: Admin
  rejected --> approved: Super Admin exception
  approved --> rejected: Super Admin exception
```

Normal terminal states are `rejected`, `cancelled`, and `delivered`. There is no
normal cancellation after dispatch. The Super Admin exception is limited to
`approved ↔ rejected` and requires recent elevation, typed confirmation, and a
reason.

The Orders lifecycle service owns row locking, policy validation, inventory,
status mutation, reason fields, one `OrderStatusHistory` row, one transition
audit, one Buyer notification, durable email/SMS, invoice hooks, and structured
logging. Admin status routes, buyer cancellation, shipment status, reservation
expiry, and Super Admin override all delegate to it. Shipment and item-adjustment
operations may add their own operation audit but never a duplicate transition.

## 7. Buyer cancellation rules

An authenticated Buyer may cancel only their own `submitted`, `approved`, or
`processing` order. Ownership is checked before transition. A dispatched order
cannot be cancelled. Cancellation stores the reason, releases the full current
reservation, revokes an existing invoice, notifies the Buyer through the normal
lifecycle, and also alerts active administrators under the cancellation policy.

## 8. Admin review, modification, and fulfilment

An Admin may approve or reject submitted orders, move approved orders to
processing, dispatch processing orders, deliver dispatched orders, and cancel
before dispatch. Rejection and cancellation require reasons.

While an order is `submitted`, Admin quantity alteration may only reduce/remove
lines. A `10 → 8` edit releases exactly two reserved units and creates an
append-only `OrderItemAdjustment` plus audit; it does not invent a same-status
history row. Removing every submitted line rejects the order.

Approval freezes commercial quantities, prices, and totals and issues the
invoice for that commercial state. After approval, Admin records actual shipped
quantity through `fulfilled_quantity` rather than rewriting the commercial
order. Alteration after approval returns `ORDER_ITEMS_FROZEN_AFTER_APPROVAL`.

`fulfilled_quantity` is the actual quantity intended to ship. An explicitness
marker distinguishes an untouched line from an Admin-entered zero. The Admin
form defaults untouched lines to the full ordered quantity; an explicit zero
means none of that line ships. Editing fulfilment before dispatch does not
change stock or reservations. Dispatch defaults only untouched lines to the
full current ordered quantity, deducts the actual fulfilled quantity, and
releases the full reservation. Fulfilment updates and dispatch serialize by
locking the Order first and then its OrderItem rows in deterministic
product/id order.

## 9. Inventory reservation and dispatch semantics

The runtime `enable_inventory` value is resolved once per operation and passed
explicitly. Static configuration only supplies the runtime setting's default;
inventory helpers do not re-read it.

Order validation aggregates repeated product lines before applying maximum and
available-stock checks. Reservation and release boundaries validate the full
aggregate before mutating any product, and product PATCH, PUT, and bulk writers
lock rows and reject `stock < reserved_stock` with `409 STOCK_BELOW_RESERVED`.
Migration 047 adds the matching database check only after a fail-closed scan of
existing rows; it never repairs an inconsistent count automatically.

When inventory enforcement is disabled, Buyer catalog payloads carry
`inventoryEnabled: false`; physical stock does not cap a valid order, while
other product rules and authorization remain active. The API and Buyer UI do
not offer stock alerts in that mode.

### Staff low-stock alert episodes (migration 069 local candidate)

A product's nullable, non-negative `low_stock_threshold` is measured in its
current sellable units. A staff alert episode is recorded only when inventory
tracking is enabled and an active, initialized product's available quantity
moves from above the threshold to at or below it. Available quantity is
on-hand minus reserved and non-sellable stock. Initial inventory opening and
threshold edits do not create episodes. Moving back above the threshold rearms
the next downward crossing.

Episode evidence and the canonical inventory command share one transaction;
a failed command leaves neither. The crossing snapshots the product name, unit,
threshold, before/after quantities, and the recipients selected at that time.
There are no default recipients, and later recipient changes do not backfill
older episodes. The worker creates in-app notifications only after rechecking
that each recipient is still selected, active, an Admin or Catalog Staff member,
and currently has `inventory.read`; removed or ineligible recipients are
suppressed. This feature adds no email/SMS channel and does not change Buyer
back-in-stock subscriptions or order messages. Managing thresholds/recipients
requires the dedicated Admin-only, ungranted-by-default
`inventory.alerts.manage` capability. Migration 069 is high-risk and requires
Recovery Point and controlled-release acceptance; production activation is not
verified by this local candidate.

New orders persist a non-null ownership marker. That marker ensures a later
cancellation, rejection, dispatch, or quantity reduction closes the reservation
created for that order even if the runtime flag changes after submission.
Reapproval uses the then-current runtime value and records whether it recreated
the reservation. Every order therefore has an explicit `true` or `false` value;
the application never infers ownership from the current runtime setting.
Migration 030 establishes the `NOT NULL DEFAULT FALSE` invariant for existing
rows.

| Event for current quantity `Q`                | On-hand stock | Reserved stock                  |
| --------------------------------------------- | ------------- | ------------------------------- |
| Submit                                        | unchanged     | `+Q`                            |
| Edit `10 → 8`                                 | unchanged     | `-2`                            |
| Reject/cancel before dispatch                 | unchanged     | `-Q`                            |
| Default full dispatch (not explicitly edited) | `-Q`          | `-Q`; persist fulfilled `Q`     |
| Explicit zero (`Q=10`, fulfilled `0`)         | unchanged     | `-10`; persist fulfilled `0`    |
| Partial dispatch (`Q=10`, fulfilled `8`)      | `-8`          | `-10`; persist fulfilled `8`    |
| Super Admin `rejected → approved`             | unchanged     | reserve full current quantities |
| Super Admin `approved → rejected`             | unchanged     | release full current quantities |

Products are locked in ascending ID order. Inconsistencies fail instead of
clamping values; database constraints prohibit negative stock and reserved
stock, and migration 047 also prohibits stock below reserved stock.

## 10. Reservation expiry

The worker selects only old submitted orders whose
`inventory_reservation_active` marker is true, locks them with `FOR UPDATE SKIP
LOCKED`, and invokes the canonical cancellation lifecycle as actor `system`,
using reason “Inventory reservation expired before approval”. The current
runtime inventory flag does not gate the sweep. False markers are ignored. A
successful sweep releases the reservation and creates exactly one history,
audit, notification, and eligible email/SMS set. A retry sees the terminal
state and cannot duplicate the transition.

## 11. Invoice lifecycle

Invoices are available only while an order is `approved`, `processing`,
`dispatched`, or `delivered`, and only when generation metadata exists,
`invoice_revoked_at` is null, and `invoice_version > 0`.

Approval increments `invoice_version`, issues a fresh pending-cache metadata
record and seven-day signed token, and queues the approval SMS link. The invoice
worker renders and uploads the cache object after commit, records its exact
size, and retries failed uploads; authenticated/token routes can render the
authoritative current invoice while that cache is pending. Cancellation after
approval or the Super Admin `approved → rejected` exception sets
`invoice_revoked_at`, clears the buyer-visible URL, and archives the cache
asset. A worker retries deletion of archived RustFS objects after the business
transaction. Cleanup failure cannot make the invoice valid.

Tokens contain order identity, invoice version, and expiry. Both invoice routes
check signature/expiry, order identity, current version, revocation, and current
order state. Responses use `Cache-Control: private, no-store`. Reapproval issues
the next version, so an old token never revives. Delivered orders retain invoice
access.

## 12. Catalog, product, and category lifecycle

`Product.active` remains the publication control; no draft workflow is implied.
Creating, moving, replacing, or restoring an active product requires an active
locked category. Deactivating a category is refused with
`CATEGORY_HAS_ACTIVE_PRODUCTS` while active products reference it. Archived
products do not block deactivation. Buyer catalog queries defensively require
both an active product and active category, protecting against legacy rows.

Product prices use one sellable basis per SKU. Supported units preserve the
legacy tokens `each`, `10pc`, `12pc`, `24pc`, `40pc`, and `60pc`, and add
`pcs`, `card`, `case`, `box`, `bottle`, `pack`, `bundle`, and `custom` with a
piece count. Free-text `pack` remains descriptive. One order quantity remains
one sellable unit, so quantity 2 of a box containing 36 pieces costs two times
the saved per-box price and reserves 2 sellable units. There is no automatic
piece conversion. Migration 055 backfills only product counts; historical new
order-line fields remain null when unknown, while new submissions snapshot the
unit, count, and custom name. Unit changes require an optimistic edit version,
explicit price and stock review, and zero reservations. Legacy catalog writers
that omit the fields preserve the saved basis.

The canonical active category set is `GLASSWARES`, `MELAMINEWARES`,
`PLASTICWARES`, `TOYS`, `KITCHEN UTENSILS`, `CLEANING ITEMS`, and
`GENERAL HOUSEHOLDS`. Migration `033_catalog_category_refresh` replaces the
legacy category set and reassigns existing products that have no supplied
category mapping to `GENERAL HOUSEHOLDS`; Admin can subsequently move a
product to a more specific active category.

Product image enhancement remains asynchronous: source upload/claim, queued
processing, durable Gemini Batch API submission/polling or bounded synchronous
Microsoft Foundry MAI and OpenAI GPT Image edits, candidate review, approved
optimized image, or retryable failure. The selected provider receives the
source image and catalog-edit prompt; credentials and image content are not
retained in failure diagnostics. The default provider path remains
`gemini-3.1-flash-lite-image` at its minimum supported 1K output; provider input
is resized to a maximum 1024px and encoded as WebP before submission. OpenAI
GPT Image 2.6 Sunburst and Flare are optional registered models, available only
when `OPENAI_API_KEY` is configured. Persisted batch references prevent worker
restarts from re-submitting and re-charging the same in-flight request.
Catalog display keeps the original safe fallback until an optimized asset is
approved.

## 13. Media lifecycle

Admin media uploads create active assets and optional enhancement jobs. Assets
in use cannot be deleted, and queued/processing enhancements block deletion.
Deletion commits database removal before background object cleanup. Invoice
cache assets are Media-owned metadata exposed to Orders through the Media
public facade: issuance starts them as
`invoice_cache_pending`, successful worker upload activates them, revocation
archives them, and cleanup marks them deleted only after object deletion
succeeds.

## 14. Notification and outbox lifecycle

Business transactions enqueue in-app notifications and email/SMS rows; they do
not call providers. Workers claim pending rows in short committed sessions,
perform provider I/O outside those claim transactions, and finalize with the
claim token. Stale claims atomically consume one retry with a sanitized reason,
bounded recovery time, and the existing terminal-attempt limit. Logs report
`retry_count + 1` as the actual delivery attempt and keep batch position
separate. Cancellation releases ownership without classifying it as a provider
failure. Delivery keys suppress provider-accepted replay. If outbox insertion
fails, the enclosing business transaction rolls back rather than committing a
half-transition.

The mail-transaction cleanup loop is worker-owned. It selects old rows in
bounded `FOR UPDATE SKIP LOCKED` batches and commits each batch in its own
transaction, up to `MAIL_TRANSACTION_CLEANUP_MAX_BATCHES_PER_CYCLE`. Retention
and cleanup controls are not read by FastAPI request processes.

## 15. Admin and Super Admin security lifecycle

Admin operations require an active Admin profile and the current email-OTP gate
(`mfa: true` remains the JWT compatibility claim). Super Admin privileged writes
also require recent elevation, explicit reason, and typed confirmation. Buyer
account restrictions are enforced from current portal state on every protected
request; session revocation is secondary defense. An elevated Super Admin may
read the Buyer dashboard for the authenticated account to reproduce a support
issue, but Buyer-only order, analytics, feedback, and ownership-scoped writes
remain restricted.

## 16. Payment boundary

Payment is negotiated and arranged outside the portal. `delivered` means the
order was delivered; it does **not** mean paid. The portal has no
`payment_pending`, `paid`, `payment_failed`, `refunded`, or gateway lifecycle.

## 17. Order-claim lifecycle

Delivered orders have a separate in-portal claim lifecycle for damaged,
missing, wrong-item, quality-issue, or other replacement/shortage requests.
Claims are not order-status transitions and never reopen the order state
machine.

Canonical claim statuses: `submitted`, `under_review`, `approved`, `rejected`,
`cancelled`.

| From           | Allowed to                          | Notes                                                                |
| -------------- | ----------------------------------- | -------------------------------------------------------------------- |
| `submitted`    | `under_review`, `cancelled`         | Buyer creates the claim; Admin may move it into review or cancel it. |
| `under_review` | `approved`, `rejected`, `cancelled` | Resolution records `resolved_at` and `resolved_by`.                  |
| `approved`     | —                                   | Terminal.                                                            |
| `rejected`     | —                                   | Terminal.                                                            |
| `cancelled`    | —                                   | Terminal.                                                            |

Claims may be created only for the Buyer's own `delivered` orders. The request
is idempotent by `Idempotency-Key` (or an auto-generated server key), validates
that every requested claim item belongs to the order, rejects duplicate line
items in the same request, and prevents active claims from exceeding the line's
fulfilled quantity. Buyer claim reasons are `damaged`, `missing`,
`wrong_item`, `quality_issue`, and `other`.

Each claim writes a buyer-owned `order_claims` row plus `order_claim_items`.
Buyers may upload up to four sanitized private image attachments, stored under
the dedicated `CLAIM_STORAGE_BUCKET`. Admins review claims through the Admin
claim routes, and each status change writes audit evidence, updates the buyer's
notification feed, and queues the `claim-notification` email when the buyer has
a real email address.

## 18. Terminal and exceptional states by actor

| Lifecycle       | Terminal/exception                                                                                            | Trigger                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Buyer account   | `rejected`, `suspended`, `disabled` restrict access; each may be reconsidered only through listed transitions | Admin or elevated Super Admin                    |
| Order normal    | `rejected`, `cancelled`, `delivered`                                                                          | Admin; Buyer/system may cancel only pre-dispatch |
| Order exception | `approved ↔ rejected`                                                                                         | Recently elevated Super Admin only               |
| Claim           | `approved`, `rejected`, `cancelled`                                                                           | Admin review workflow                            |
| Invoice         | revoked on eligible cancel/reject; valid through delivery                                                     | Canonical order lifecycle                        |
| Product         | inactive/archived                                                                                             | Admin                                            |
| Category        | inactive only when no active products reference it                                                            | Admin                                            |

Executable authorities are
[`buyers/lifecycle.py`](../backend/app/modules/buyers/lifecycle.py),
[`orders/state_machine.py`](../backend/app/modules/orders/state_machine.py),
[`orders/lifecycle.py`](../backend/app/modules/orders/lifecycle.py), and
[`inventory/services.py`](../backend/app/modules/inventory/services.py).

### Three-level categories

Category assignment and subtree filtering do not change the actors or transitions
above. The model, request contract, activity rules, and navigation behavior are
owned by [Category hierarchy](./CATEGORY_HIERARCHY.md).

## Scheduled offer pricing lifecycle

A product has at most one non-recurring UTC offer window, start inclusive and
end exclusive. Regular price is never rewritten at boundaries. Archive retains
the schedule; restoring during its original window reactivates the discount.
Checkout captures one time after obtaining the existing product row locks,
validates expected effective prices, and snapshots unit/comparison/line totals.
Accepted orders, approval, dispatch, history and invoices keep their saved
amounts after expiry. Idempotent replay returns the accepted order; reorder
quotes use current effective prices. See [scheduled offers](./SCHEDULED_PRODUCT_OFFERS.md).

## Group 2 sales attribution and performance

The [Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md) owner records the
local implementation defaults and pending functional acceptance. Buyer default
sales ownership is separate from account status and permission. New orders capture
that owner and business-type segment transactionally; idempotent replay retains
the original snapshots. Ineligible defaults become Unassigned without breaking
checkout. Reassigning a Buyer does not rewrite existing orders.

Reasoned, versioned order-credit corrections are allowed only before delivery in
submitted/approved/processing/dispatched states, serialized against delivery on
the same order row. Delivered, rejected and cancelled attribution stays frozen.
Net delivered-sales performance uses the first canonical delivery event and known
historical fulfilled units/price/composition. Missing facts remain unknown.

Confirmed report-only returns/value credits and exact reversals restate the original
delivery cohort. They do not execute refunds, restock, change claims, invoices or
order totals. Claim approval alone has no performance effect. Weekly/monthly LKR
targets use the full attributed staff period in Asia/Colombo, independent of report
filters; closed goals cannot be retroactively amended. These policies require the
owner's PostgreSQL, audit and browser acceptance before release.

Inactive location foundation (T006): warehouse/zone/floor/bin master data is bounded
and versioned with immutable codes/ancestry. The protected UNALLOCATED chain means
legacy allocation is unknown; it never asserts a real warehouse/bin. Existing stock
and reservation writers remain unchanged. No location stock write is enabled until
the opening reconciliation and complete writer conversion are verified.

T009 ledger persistence extends the inactive location foundation with constrained
per-product/bin balances, immutable movements and order-line allocations. Deferred
checks enforce final quantity/reservation/non-sellable/picked conservation once a
product is initialized; a product cannot be deinitialized to bypass them. Command
receipts must be complete at commit and immutable thereafter. Existing numeric
counters, reservation-owner flags and unknown/mixed historical unit snapshots are
preserved. T011 provides explicit reconciliation tooling and T012/T013 convert order
submission/lifecycle effects; physical/catalog writer conversion remains pending.
No opening balance or physical allocation is inferred by the schema upgrade.

T010 introduces the staged single inventory posting primitive without wiring legacy
writers. It combines repeated keys, validates final balances/line allocations and
unit versions, locks in the documented order and preserves selling-unit quantities.
Commands, projections, allocations, movement snapshots and audit share the caller's
transaction; an incomplete command cannot commit even if a caller swallows an
audit exception. Replay returns the original immutable receipt after fresh authority
and Buyer order-ownership checks. Operator version 0 asserts absence of a balance;
persisted versions start at 1. New operational commands require tracking, but owned
release/dispatch survives a later disable. A constrained virtual opening can observe
legacy totals before activation; T011 independently reconciles that baseline through its read-only-first operator tool.
No production opening, lifecycle adapter or physical-stock activation is implied.

T011 opening uses persisted reservation ownership on submitted/approved/processing
orders, regardless of the current tracking flag. Sum equality alone is insufficient:
the reviewed line IDs, quantities and known selling-unit basis must still match
under ordered locks. Unknown unit snapshots or a terminal order retaining ownership
stop the opening instead of rewriting history. Stock/reserved counters remain exact,
non-sellable/picked baseline stays zero, and only protected virtual UNALLOCATED
receives the observed quantities. Stable per-product/unit UUIDs preserve the original
receipt on retry. Planning is database-enforced read-only; explicit apply remains
an operator action under separately verified writer drain and recovery controls.

T012 replaces only new-order reservation. Before buyer/product locks, tracked
submission reserves its future order ID and deterministic version-1 command fence.
The private order header and then validated line snapshots are flushed in the same
transaction; the inventory adapter allocates each line from active physical bins by
ID before virtual UNALLOCATED, never from quarantine. Aggregate reserved deltas equal
all line allocations, and one command advances the order's persisted effect version.
Audit/outbox/order/idempotency failures roll the whole submission back. Replay stays
before price work and produces no second reservation. Tracking-disabled creation
keeps ownership=false/effect=0 and remains free of readiness/stock restrictions.
Reserve against a false persisted ownership flag is forbidden.

T013 converts every existing order release/dispatch/reapproval/resize path to the
same posting primitive. Persisted ownership, not the current runtime flag, controls
release after cancellation/rejection/expiry and dispatch. The lifecycle alone
materializes implicit-full fulfilment; explicit zero stays zero, and the dispatch
adapter refuses an undecided quantity. Dispatch consumes picked allocation segments
before unpicked ones, deducts only shipped units and clears all reservation/picks.
Reapproval validates availability and creates a new reserved effect version.
Submitted-order alteration remains reductions/removals only, releasing allocations
before line deletion; immutable movement line/location snapshots survive that delete.
Same-state transitions produce no stock command or history/effect increment.

Policy and stable per-order scope/effect fences precede order locks; location,
product, balance, line and allocation locks follow. Expiry still delegates to the
canonical lifecycle with a system actor, uses nonblocking scopes and SKIP LOCKED row
rechecks, and prepares all later resources for its whole locked batch. Transaction
markers cannot survive worker-session commit/rollback. Inventory adapters never
change commercial price, invoice or sales-adjustment history; lifecycle invoice,
audit, status/history and outbox failures roll back their inventory effects together.
T014 adds documented physical commands. A receipt requires a reference/reason and
increases on-hand; a quarantine receipt increases non-sellable equally. Free transfer
moves only the requested sellable or non-sellable quantity and never consumes a
reservation/pick. Its two expected balance versions are checked under sorted active
bin/product/balance locks. Source and destination must differ.

Order pick/relocate/unpick requires orders.manage plus inventory.adjust, approved or
processing state, persisted reservation ownership, exact line membership and the
expected inventory effect version. The shared order scope precedes the operator
UUID and order row; posting takes later location/product/balance/allocation locks.
Pick moves unpicked allocation and stock to the destination and marks those units
picked. It can also mark units picked in place. Relocate moves the allocation and
stock, preserving the selected picked portion (picked first for a partial mixed
allocation). Unpick clears only the selected picked quantity, optionally relocating
that same allocated stock; same-bin unpick does not deduct on-hand or reservations.
Every cross-bin operation has zero global on-hand/reserved effect. Legacy virtual
allocations can be explicitly moved to a real bin; no historical placement is inferred.

Normalized actor-bound UUID replay precedes mutable allocation/state reads, so later
dispatch/cancel does not prevent an exact retry from returning its original receipt.
Changed input/actor conflicts, authority loss, stale versions, invalid active-bin or
unit basis, insufficient free/owned quantity and audit failure produce no partial
physical effect. Ended sessions and support writes remain denied. The route commits
before success; no automatic replay, provider call or second-approver bypass is added.
Catalog conversion, command UI and later count/return acceptance remain pending;
this partial stage cannot be deployed against live inventory.

T015 removes catalog as an alternate stock writer. Existing-product stock changes
must use reviewed inventory commands; omission/unchanged values preserve current
stock in canonical and compatibility projections. New creation prepares private
product IDs and inventory fences before category/product locks, then records a
single initial-stock opening after insert/flush in the caller's transaction. It is
not legacy repair or physical receipt inference. Missing writer or any opening/audit
failure prevents product success and rolls back the entire import. Zero initial
stock is observed readiness, not an unavailable counter fabricated as zero.

Ordinary PATCH/PUT/import/bulk selling-unit changes remain limited by the existing
empty-inventory guard. The dedicated audited selling-unit correction command also
requires the reviewed inventory-unit version and exact on-hand, reserved and
non-sellable counters; changed quantities reject the stale confirmation. It allows
free, sellable on-hand stock when the initialized ledger reconciles and no
reservation, picked/non-sellable quantity, active order/claim/return, open count,
submitted adjustment, unexpired catalog preview, or active customer price rule can
depend on the old basis. It requires a current edit timestamp, a matching unchanged
price/offer review, explicit metadata-only confirmation, and a meaningful reason.
The command changes only the unit tuple and increments its version once; quantities,
prices, offers, immutable movements, invoices, and historical order-line bases remain
unchanged. Completed history alone does not block correction. Physical-return
authorization still rejects an unknown or mismatched historical order-line basis.
Uninitialized legacy stock is denied with `SELLING_UNIT_CORRECTION_NOT_INITIALIZED`;
initialized-ledger reconciliation failure retains the distinct
`SELLING_UNIT_CORRECTION_LEDGER_UNVERIFIED` denial.
No schema change or historical quantity conversion is part of this command.

T016 aligns sellable reads with the same on-hand − reserved − non-sellable quantity
used by reservation posting. This covers catalog filters/facets/presentation, draft
normalization, enabled reporting counters and existing stock-alert subscription and
worker checks; original population/visibility scopes stay intact. Quarantine is not
available stock. Buyer hidden/opted-in quantity and inventory-disabled purchase rules
are unchanged. Admin quantity metadata exposes the separate counters and readiness,
so uninitialized records are not conflated with observed zero ledger stock. A restock
availability change reuses the existing one-notification-per-subscription-cycle path;
this adds neither a return/approval workflow nor another delivery channel.

G3-06 stock visibility is a best-effort invalidation hint. The canonical inventory
writer queues a fixed PostgreSQL notification inside the same transaction as an
effective ledger change, so rollback, exact replay and no-op commands emit nothing.
After commit, the existing authenticated notification SSE carries `stock.changed`
without product IDs, quantities or other stock data. Buyer and Admin clients
refetch only active stock queries they can already read; Catalog Staff do not
invalidate balance/movement queries. Duplicate wakes are coalesced, and focused,
online/resume and 60-second refreshes recover from missed events. Refetched API
values remain authoritative; the event never acknowledges or replays a mutation.

Inventory readers (T017, locally staged) distinguish physical location balances
from uninitialized legacy product counters and observed empty initialization.
They do not allocate, initialize, correct, replay or value stock. Movement history
retains its immutable signed effects and recorded selling-unit composition/version
even after an allowed empty-state product-unit change. Current product/location
names and minimal actor/operator names are identified as current provenance.
Reading inventory alone does not grant order access: order-linked identifiers
and references are suppressed and order filters denied without orders.read.
Paired inclusive UTC dates and bounded server pagination preserve an auditable
read scope; controlled opening, later count/return guards and T018 UI acceptance
are still required before activating the overall inventory wave.

T018 locally staged inventory UI uses separate stock-state quantities in each
product's selling unit. Receipt/free-transfer confirmation follows explicit unit
and balance preview; conflict keeps entered quantities/reference/reason and requires
review of refreshed versions. A previewed receipt also fences product-unit version
under location-before-product locking, closing the empty-balance/unit-change race.
References are retained for both command kinds. No direct catalog stock write,
reservation bypass, automatic retry, financial valuation, or new return/count
workflow is added. Unknown results retain their exact intent only in session memory
for manual retry; session loss/reload requires investigation before recreation.
Physical operation activation remains separate from this local implementation.

T019 adjustment proposals (locally staged) are submitted intents, not corrections
to stock. Reason-coded 1–100-line proposals snapshot locked balance/unit baselines
and preview only on-hand/non-sellable effects while preserving all reservations
and picked quantities. Invalid/zero/duplicate or overflowing effects are refused;
restock decreases non-sellable only and write-off decreases both counters equally.
Existing legacy StockAdjustment facts remain unchanged. T020 now adds independent
approval/posting APIs; T021 now supplies the local proposal/decision interface.

Authority precedes UUID replay. Creation receipts retain immutable original facts
even after a later stock or request-state change. New proposals require active
initialized products/bins and enabled tracking. Intent/lines cannot be amended or
deleted after submission; modifications require a later cancel-and-replace flow.
064 preserves history through application rollback/re-upgrade and does not relax
063's incompatible-writer or controlled-opening requirements.

T020 decisions (locally staged): only a different inventory.approve holder may
apply or reject the captured correction, even when the proposer is elevated Super Admin.
The service locks the request and original scope, rejects any changed balance or
unit baseline, and delegates the immutable deltas to the one posting writer.
Allocations, customer reservations and picked ownership are unchanged. The posting,
legacy adjustment rows, request transition and audit commit together; a failed
commit never returns success. Apply/reject/cancel are terminal version increments.
Only the submitter with inventory.adjust may cancel a submitted request; an
approver may reject with a reason without posting stock. Disabled tracking blocks
new application but still permits rejection/cancellation of outstanding intents.
Actor/body/UUID-bound retries preserve the original result after fresh authority
checks. Stale requests require an explicitly new proposal, not a baseline rewrite.

T022 count persistence (locally staged) freezes an explicit product set for one
physical bin with original balance quantities/version and selling-unit basis.
Unknown counts are null, never inferred as zero. An entered counted_sellable value
includes reserved/picked physical units; counted_non_sellable is separate. Recording
observations advances the open header version and belongs to its creator, without
posting stock or releasing any reservation. Scope and baseline/unit facts cannot
be rewritten after creation; submitted/terminal observations are sealed. Checkout
is not frozen and may invalidate the captured baseline; T023 now adds count recording/submission services
and fresh-baseline checks; application remains T024. No read repairs stock. Count
UI is supplied locally by T025 below.

T023 count creation/record/submission (locally staged) is capability-controlled.
Only the creator may record/submit with the current open header version. Counted
sellable includes reserved/picked physical units; it cannot be below protected
reserved quantity. Submission requires all selected products and still-matching
balance/unit/scope snapshots, then records derived variance/audit without posting
stock. Reconciliation/independent application remains T024. Count creation has
actor/body-bound UUID replay, while version-only observations/submission require
fresh read/review after ambiguity. An open/submitted count protects its otherwise
empty bin from archive; root-to-bin locks serialize creation with archive. Terminal
history remains retained, with unfinished-return archive guards deferred.

T024 count decisions (locally staged) require another person's inventory.approve
review, even for elevated Super Admin, for both apply and rejection. Application
rechecks the complete submitted version and original product/bin/unit/balance
facts, computes counted sellable + non-sellable minus original on-hand, and posts
only reviewed nonzero effects. Reservations/picks remain owned by orders. One
posting command, movements, legacy adjustment facts, applied header and audit
commit together. Zero variance still completes a command/audit, with no movement
or zero adjustment. A concurrent sale either follows that conserved result or
invalidates the baseline before application; no old count overwrites it.

Rejecting a submitted count cancels it with reviewer/reason and retained decision
command, without stock effects. Creator cancellation uses its separate count
capability/version-only route, including while tracking is disabled. Terminal
count evidence cannot be rewritten. Exact decision UUID replay uses frozen intent
and the original posting hash after fresh authorization, independently of later
stock activity. D04 allows recording only by the creator; another counter is
rejected rather than silently changing ownership. The C05 correction also closes
self-rejection of adjustments; creators use their explicit cancellation route.

T025 count entry/review (locally staged) uses explicit one-bin/product selection,
separate sellable/non-sellable cells and visible captured units, versions, reserved
quantity, variance and completeness. Blank remains unknown; Enter/arrow navigation
does not save. Recording partial known pairs is allowed; submission waits for all
selected observations. Submitted intent is read-only. Both review actions require
an independent actor, while the creator retains cancellation. A stale baseline
requires a new physical count, never an automatic overwrite. Ambiguous version-only
writes require a fresh read/review; only UUID-backed creation/decision requests
have an exact manual retry. Applied receipts show counter/reviewer UTC timestamps
and their exact command link, including explicit no-movement zero-variance wording.
All pending intent is volatile and cleared on identity/access changes.

T026 physical returned-goods persistence (locally staged) is separate from the
claim decision and Group 2 report-only reductions. New empty 065 tables retain one
authorization per approved delivered-order claim and matching claim/order/product
line scope, immutable known units, authorized/received/disposed quantities and
versions. Receipts and inspections are append-only UUID/command-linked records;
close/cancel has separate immutable operation receipts. Checks bound quantities,
match cumulative projections to events, require another receipt inspector, seal
line membership after creation and preserve terminal/identity facts. Orders do not
acquire a returned state; invoices, payment terms, totals and sales adjustments are
not rewritten. Historical approved claims generate no receipt automatically.

This is storage/schema acceptance only. T027 now adds concurrent bounded
API authorization below and T028 actual quarantine stock posting. Independent
inspection and explicit short-close waiver/cancellation are supplied by T029 below. T026 itself introduced no route; T027 now adds authorization/read APIs, while an
T030 operator UI is described below; no refund or stock movement is inferred from a
claim approval. The whole inventory wave remains inactive/Partial.

T027 bounded return authorization (locally staged) requires an approved same-order
claim on a delivered order, explicit matching claim/order/product lines and known
shipped quantities. The existing order root serializes concurrent claims. Received
goods remain consumed even after closure; only open unreceived authorizations
reserve further return capacity. Full historical unit/composition must match the
current product before capturing its current inventory-unit version; unknown
fulfillment/composition is blocked. No stock, reservation, invoice, order total or
report-only adjustment changes during authorization.

Read uses orders.read; authorization uses orders.manage plus inventory.adjust with
current session/OTP/elevation and explicit support-write refusal. Actor/body/resource
UUID replay returns the immutable original authorization after fresh policy checks,
while detail GET shows current received/disposed state. Physical workflow UUIDs
cannot be reinterpreted across return/count/correction/stock commands. Success audit
and authorization rows share the commit-before-response transaction; failure rolls
all effects back. T028 now adds quarantine receipts below; independent disposition/closure business
rules are supplied by T029 below.

T028 actual physical return receipt (locally staged) is a separate operator action
with mandatory reason/reference and positive explicit quantities at physical bins.
A return's captured units/version must still match initialized current inventory.
The delivered order root/return header bound the actual cumulative receipt and
optimistic version. A partial receipt is receiving; complete authorization receipt
is received. Every quantity adds on-hand and non-sellable equally through the one
inventory writer, so availability, reservations, picks and other order allocations
remain unchanged. Returned goods do not become sellable automatically.

C03 ordering uses header serialization/nonlocking sealed-line scope reads before
location/product/balance locks; line projection writes follow stock locks. One
UUID/command binds immutable receipt facts, operator, reference, UTC time and success
audit atomically. Exact retry returns the original receipt after fresh session/
permission checks; concurrent distinct requests cannot exceed authorization and
same-key retries post once. A later disabled flag does not erase an original receipt;
new stock work is disabled. Stale versions/unit basis, terminal state, invalid bins
or excess actual shipped quantity refuse without effects. Receipt never changes
order delivery state, claims, invoice/tax/payment facts or Group 2 report reductions.
Independent inspection, restock/write-off and short-close/cancellation are supplied by T029 below.

T029 physical disposition (locally staged): another authorized inspector with
orders.manage and inventory.approve may restock or write off no more than the
uninspected quantity of one same-return receipt line and its current recorded-bin
quarantine. This applies to Super Admin too. Restock releases quarantine without
increasing on-hand; write-off removes both. A mixed receipt of three inspected as
two restocked and one written off gives two newly available units and net on-hand
plus two relative to before receiving. Other reservations/picks are untouched.
One canonical posting command, immutable disposition, return projection/version
and audits share the transaction, with exact authorized UUID retry.

Close/cancel are no-stock orders.manage actions. Close requires every received unit
disposed; any unreceived authorization needs explicit waive_unreceived=true and a
manager reason. Cancel requires no receipts at all. Terminal rows reject new work;
original action receipts remain available for exact current-authority replay.
Neither action issues credit/refund, changes an invoice/order/claim snapshot or
posts/reverses a report-only sales adjustment. Inventory tracking off permits
terminal housekeeping but not new physical stock dispositions. Referenced empty
bins remain unarchivable while a return is unfinished; closure frees that reference.
T030 operator UI follows below; the overall wave is not production-activated.

T030 operator interface (locally staged) keeps physical returns inside the delivered
order dialog and outside the separate Group 2 sales-adjustment panel. Approved claim
choices show known shipped/remaining capacity; unknown fulfillment never becomes
zero or a guessed default. Quantities use the captured selling unit. Receive means
quarantine, inspect explicitly splits sellable/write-off, close requires completed
inspection and any explicit short waiver, and cancel is available before receipts.
The receiver cannot inspect their own goods; current capabilities remain decisive.
No UI action implies financial credit or changes an order lifecycle status.

Every stock-affecting intent receives an explicit review/confirmation. After network
uncertainty, the current identity's volatile memory retains the original UUID/body
for manual exact retry, including after closing/reopening the dialog. New intended
work cannot silently replace it. Definitive refusal leads to explicit new preview
from current evidence; dirty return versions never silently change. Identity/access
loss removes private drafts/data. EN/TA/SI and parent unsaved/unload guards apply;
there is no automatic retry, offline queue, refund, finance or notification effect.

T031 commercial categories (local storage only): category and buyer-category mapping
are separate catalog-owned facts. Existing free-text business_type and order-time
business_type_snapshot remain unchanged, and no purchase history implies enrollment.
An absent mapping means no category; a cleared mapping retains its versioned row.
There are no seeded Retail/Wholesale/VIP or other invented approved segments.
Category/assignment/price decisions are not inferred from an authentication role.

066 adds only this empty storage and its revision/operation evidence. The existing
base/scheduled-offer resolver is unchanged. T032 now supplies manager-controlled category definitions below; T033 now supplies
active-buyer/category eligibility and explicit assignment below; contextual price rules
and snapshot/checkout integration remain later tasks. Inactive categories and
operation evidence are retained, with native identity/version/FK/JSON constraints.
Storage-preserving downgrade/re-upgrade is not production activation or a verified
previous application binary/recovery cutover.

T032 commercial definition management (locally staged) requires buyers.read to list
and customer.categories.manage to create/edit; Catalog Staff management and support
writes are denied. Creating a segment does not enroll buyers, change roles, rewrite
business_type, change salesperson ownership or create a price rule. Every effective
category definition change takes the exclusive pricing context fence and increments
its revision once, with a versioned row and old/new success audit. Matching-version
same-value edits are true no-ops. Original creation UUID receipts remain exact across
later edits, after checking current authority. Version-only edits need a fresh read
if their result is uncertain.

Archive requires all current assignments cleared and all active price-rule references
removed/deactivated, even when the assigned buyer itself is disabled. It never erases
history. Only explicit active-approved-buyer assignment in T033 below enrolls anyone;
there are still no seeded categories or inferred tiers. Actual prices and existing
base/offer resolution remain unchanged at this definition-only stage.

T033 assignment (locally staged) changes only the catalog-owned buyer mapping.
Business type, salesperson, role/status/approval, existing prices and historical
order/invoice/report snapshots do not change. New assignment or clear requires a
currently active buyer; a non-null selected category must be active. There is no
implicit tier from past purchases or profile labels, no automatic default category,
and no approval/email-ownership side effect. Disabled buyers retain history and can
be read as ineligible, but cannot receive a new assignment/clear under this contract.

Absence is version zero with no stored row; first actual write is one, following the
shared amended D06/C08 over the older local T033 wording. Clear retains a versioned
null row. Matching-version same-value PUT leaves business state/revision/audit alone
but seals its UUID receipt; absent null remains absent. Stale versions refuse before
no-op comparison. Exact current-authority replay returns the original result even
after later changes; current GET remains a separate pinned snapshot.

Shared/exclusive pricing fences keep assignment/category/revision reads consistent
and prevent assign/archive races. Fresh identity/session/capabilities are rechecked
after waits, before buyer/category/mapping mutation. Actual changes bump revision
once with old/new/reason audit and operation result, all atomically. No automatic
checkout or pricing behavior is activated; UI and contextual price work remain later.

T035 (local storage milestone) retains one immutable buyer/category/product/quantity
band identity including its captured selling unit. Archiving/reactivating changes
activity/version, not identity; inactive bands still reserve their threshold.
Native money must be finite/positive LKR; request validation rejects JSON floats and
subcent strings rather than rounding user intent. Native relational/type guards
remain separate from T036 authorization/target eligibility and full-band validation.
The still-new 066 downgrade retains all commercial facts/revision; re-upgrade does
not rewrite historical orders, profiles, prices, units or reporting snapshots.
No existing buyer is enrolled and rules do not yet influence the base/offer resolver.

T036 rule management is an explicit authorized commercial command, not an automatic
buyer-profile rewrite or price application. A full target/product band set is checked
before any effective change: a greater threshold may not raise its unit price. Inactive
bands retain their identities and require valid reactivation. A public scheduled offer
can temporarily be lower; it is not another tier in this validation. Current active
buyer/category/product and immutable unit basis are checked; no currency conversion.

Rule/version/revision/audit commit together. Exact same-actor creation replay preserves
the original receipt even after rule edits; PATCH is optimistic version-only. New
catalog commercial changes increment revision once per command (including bulk), with
shared checkout context before buyer/order/product locks and original order replay first.
Session/logout/elevation remain authoritative after waiting; no provider I/O enters the
transaction. Deterministic rule application and immutable NEW order-line provenance
remain T037–T040; no historical order price, invoice or report snapshot is rewritten.

T037's pure commercial calculation compares base, active scheduled offer and the
single greatest eligible threshold for each authorized Buyer/category target.
Quantities are aggregate selling units per product, not pieces or independent
cart lines. Prices never stack; equal values deterministically prefer Buyer rule,
category rule, offer, base. Only winning provenance is retained, with the actual
request revision and coherent unit snapshot. Staff get no Buyer/category context.
The loader holds the shared pricing fence; a context is transaction-local and
cannot be cached/reused across sessions or revisions. Invalid selected units do
not silently fall back to a public price. Runtime listing/quote/order integration
remains T038/T039; existing order/invoice/report facts are unchanged.

T038 applies the request-owned resolver to current Buyer catalog cards, detail and
compatibility bootstrap at each product's minimum selling quantity. Staff get only
base/public offers. Price sorting/seeking/buckets agree with the returned price;
context/revision or offer-boundary changes force a pagination restart rather than
combining prices from different commercial contexts. Results are private/no-store,
while shared metadata caches contain no private prices. A tier is not itself a
public scheduled offer. Quantity-aware quote/submission/reorder integration still
belongs to T039 and cart confirmation to T040; no historical order changes occur.

T039 adds a Buyer-scoped quantity quote, not a reservation or promise of later
availability. Duplicate input products are aggregated before choosing the greatest
eligible threshold; exact price, unit basis, winner and current revision are visible
only for that authorized Buyer. At submission the current active Buyer/live session,
optional expectations, price and units are checked again under the shared pricing
fence. An uncertain existing submission replays the original receipt before pricing
is recomputed, but only after renewed authorization. New lines retain their actual
winner and price; old lines remain unknown rather than receiving inferred history.
Reorder displays current-context price at its stated normalized quantity, with a
change indicator against the immutable old price. No quote changes inventory.

T040 Buyer review displays the actual server quantity quote and labels prices shown
before review as estimates. A quote belongs to one Buyer and the exact cart quantity
set; changed identity or quantity makes an in-flight or received quote unusable.
The quote is not a reservation. Explicit confirmation sends the server's decimal
price and context metadata unchanged; server-side submission remains authoritative.
An uncertain order submission stays locked to the exact original key/body and is
never silently re-quoted or rekeyed. Price/unit conflict returns the Buyer to fresh
review. The old order and invoice snapshots are unaffected.

Internal task delegation is separate from the linked business record. An authorized
manager creates and assigns a task to eligible staff; the assignee can make the
server-permitted state transitions, while reopening a completed task requires a
manager and a reason. History and exact operation receipts are retained. Linking an
order, product or location requires both manager and assignee to have the owning
read permission, and a later loss of that permission redacts its identifying
details. Task transitions and links do not change the linked order, inventory or
other business outcome. The local cross-feature PostgreSQL and browser tests verify
this boundary; production activation remains separately gated.
