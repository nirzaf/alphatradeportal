# Business Lifecycles

> **Authority:** current executable lifecycle reference.
> **Last code audit:** 2026-09-09
> **Backend migration head:** `060_sales_reporting_targets`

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
processing, durable Gemini Batch API submission/polling or bounded Microsoft
Foundry MAI image-edit execution, candidate review,
approved optimized image, or retryable failure. The default provider path uses
`gemini-3.1-flash-lite-image` at its minimum supported 1K output; provider input
is resized to a maximum 1024px and encoded as WebP before submission. Persisted
batch references prevent worker restarts from re-submitting and re-charging the
same in-flight request.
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
