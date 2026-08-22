# Business Lifecycles

> **Authority:** current executable lifecycle reference, audited 2026-08-21.
> Backend migration head: `031_mail_transaction_events`.

This document describes the business state machines implemented by the portal.
Identity proof, business approval, order fulfilment, payment, and support cases
are deliberately separate concepts.

## 1. Actors

| Actor | Lifecycle authority |
| --- | --- |
| Buyer | Completes phone-first onboarding, submits orders, and cancels an owned order before dispatch. |
| Admin | Reviews Buyer accounts and orders, alters quantities, records fulfilment and shipment details, and manages catalog publication. An email-OTP-verified Admin session is required. |
| Super Admin | Uses recent elevated access for exceptional Buyer administration and approved/rejected order-decision overrides. |
| System worker | Expires abandoned submitted-order reservations, drains durable communication outboxes, and removes archived invoice cache objects. |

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

| From | Allowed to | Reason |
| --- | --- | --- |
| `email_unverified` | `pending_approval`, `active`, `rejected` | Required for rejection. The compatibility state does not prevent phone-first approval. |
| `pending` | `active`, `rejected` | Required for rejection. |
| `pending_approval` | `active`, `rejected` | Required for rejection. |
| `active` | `suspended`, `disabled` | Required. |
| `suspended` | `active`, `disabled` | Required only for disable. |
| `disabled` | `active` | Optional. |
| `rejected` | `active` | Required exceptional reconsideration. |

Same-status requests are no-ops: they do not change `status_changed_at`, revoke
sessions, or create audit/notification/outbox rows. Restrictive states persist
`status_reason`; a transition to `active` clears it. Unknown or unlisted
transitions fail closed.

## 4. Verification and approval are independent

| Concept | Meaning | Owner |
| --- | --- | --- |
| Phone verification | The person controls the registered mobile number. | Better Auth phone OTP flow |
| Email verification | The person controls an optional real email address. | Better Auth email verification flow |
| Business approval | ALPHA TRADE CENTRE permits the Buyer profile to trade in the portal. | Buyers business lifecycle |

An account may validly be phone verified, email unverified, and business-active.
Business approval never calls the auth-service `verify-email` action. The
protected internal action remains available only for an explicit administrative
email-verification operation.

## 5. Account communication and security effects

Each real Buyer transition atomically writes the portal state, reason/timestamp,
business/auth audit entries, a Buyer notification, useful active Admin/Super
Admin notifications, and eligible email/SMS outbox rows. Messages use the
Buyer's `language_preference` (`en`, `si`, or `ta`). Synthetic `@phone.invalid`
addresses are not mailed; phone-first Buyers still receive SMS.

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

`fulfilled_quantity` is the actual quantity intended to ship. Editing it before
dispatch does not change stock or reservations. At dispatch, zero means no
explicit adjustment and therefore ships the full current ordered quantity.
Fulfilment updates and dispatch serialize by locking the Order first and then
its OrderItem rows in deterministic product/id order.

## 9. Inventory reservation and dispatch semantics

The runtime `enable_inventory` value is resolved once per operation and passed
explicitly. Static configuration only supplies the runtime setting's default;
inventory helpers do not re-read it.

New orders also persist whether a reservation is currently active. That marker
ensures a later cancellation, rejection, dispatch, or quantity reduction closes
the reservation created for that order even if the runtime flag changes after
submission. Reapproval uses the then-current runtime value and records whether
it recreated the reservation. Historical orders whose original mode cannot be
inferred safely retain a nullable compatibility marker. Inventory-affecting
transitions, quantity reductions, approval, and entry into processing fail
closed with `INVENTORY_RESERVATION_STATE_UNKNOWN`; approval fails before
invoice or communication side effects. A recently elevated Super Admin may
reconcile a `submitted`, `approved`, or `processing` legacy order through
`POST /api/v1/super-admin/orders/{order_id}/reservation-reconciliation`, with
a 10–500 character reason and typed `RECONCILE <order-number>` confirmation.
The locked operation records the reviewed `true` or `false` marker and an audit
event without inferring from runtime settings or changing stock. Known markers
and terminal/dispatched orders cannot be reconciled through that operation.
Migration 030 does not guess or rewrite the history, and automatic reservation
expiry never infers a legacy NULL marker from today's runtime value.

| Event for current quantity `Q` | On-hand stock | Reserved stock |
| --- | --- | --- |
| Submit | unchanged | `+Q` |
| Edit `10 → 8` | unchanged | `-2` |
| Reject/cancel before dispatch | unchanged | `-Q` |
| Full dispatch (`fulfilled=0`) | `-Q` | `-Q`; persist fulfilled `Q` |
| Partial dispatch (`Q=10`, fulfilled `8`) | `-8` | `-10`; persist fulfilled `8` |
| Super Admin `rejected → approved` | unchanged | reserve full current quantities |
| Super Admin `approved → rejected` | unchanged | release full current quantities |

Products are locked in ascending ID order. Inconsistencies fail instead of
clamping values; database constraints also prohibit negative stock and reserved
stock.

## 10. Reservation expiry

The worker selects only old submitted orders whose
`inventory_reservation_active` marker is true, locks them with `FOR UPDATE SKIP
LOCKED`, and invokes the canonical cancellation lifecycle as actor `system`,
using reason “Inventory reservation expired before approval”. The current
runtime inventory flag does not gate the sweep. False markers are ignored;
legacy NULL markers are counted and logged once per sweep for manual review but
are never inferred or automatically mutated. A successful sweep releases the
reservation and creates exactly one history, audit, notification, and eligible
email/SMS set. A retry sees the terminal state and cannot duplicate the
transition.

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

Product image enhancement remains asynchronous: source upload/claim, queued
processing, candidate review, approved optimized image, or retryable failure.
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
not call providers. Workers claim pending or stale processing rows, preserve
correlation/request IDs, use bounded retries/backoff, and persist terminal
failure. Delivery keys suppress provider-accepted replay. If outbox insertion
fails, the enclosing business transaction rolls back rather than committing a
half-transition.

## 15. Admin and Super Admin security lifecycle

Admin operations require an active Admin profile and the current email-OTP gate
(`mfa: true` remains the JWT compatibility claim). Super Admin privileged writes
also require recent elevation, explicit reason, and typed confirmation. Buyer
account restrictions are enforced from current portal state on every protected
request; session revocation is secondary defense.

## 16. Payment boundary

Payment is negotiated and arranged outside the portal. `delivered` means the
order was delivered; it does **not** mean paid. The portal has no
`payment_pending`, `paid`, `payment_failed`, `refunded`, or gateway lifecycle.

## 17. Damaged-goods and replacement boundary

Report damaged goods promptly through the configured support contact. The
operations team reviews replacement requests outside the order state machine.
There is currently no in-portal replacement case submission or tracking
lifecycle.

## 18. Terminal and exceptional states by actor

| Lifecycle | Terminal/exception | Trigger |
| --- | --- | --- |
| Buyer account | `rejected`, `suspended`, `disabled` restrict access; each may be reconsidered only through listed transitions | Admin or elevated Super Admin |
| Order normal | `rejected`, `cancelled`, `delivered` | Admin; Buyer/system may cancel only pre-dispatch |
| Order exception | `approved ↔ rejected` | Recently elevated Super Admin only |
| Invoice | revoked on eligible cancel/reject; valid through delivery | Canonical order lifecycle |
| Product | inactive/archived | Admin |
| Category | inactive only when no active products reference it | Admin |

Executable authorities are
[`buyers/lifecycle.py`](../backend/app/modules/buyers/lifecycle.py),
[`orders/state_machine.py`](../backend/app/modules/orders/state_machine.py),
[`orders/lifecycle.py`](../backend/app/modules/orders/lifecycle.py), and
[`inventory/services.py`](../backend/app/modules/inventory/services.py).
