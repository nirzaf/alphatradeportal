You are working in the current `main` branch of:

`nirzaf/AlphaTradeBuyersPortal`

## Review status — 2026-08-19

All requirement gaps in this task list are implemented in the current working tree and marked done below.

- [x] P0 promotional broadcast runtime regression
- [x] P0 buyer-safe per-product stock visibility
- [x] P1 admin in-app notifications
- [x] P1 buyer cancellation history refetch
- [x] P1 server-side onboarding and billing-location validation
- [x] P2 Purchase Order alteration audit/concurrency hardening
- [x] P3 PostgreSQL substring product search
- [x] P3 invoice download signing hardening

Implement the remaining requirement gaps identified below. This is an **existing production-oriented application**, not a greenfield rewrite.

## Non-negotiable constraints

Preserve all existing functionality unless explicitly changed below.

Do NOT:

* change existing API paths or HTTP methods unnecessarily;
* introduce `/api/v2` or another parallel API;
* replace the feature-oriented modular monolith;
* introduce microservices, an event bus, or a DI framework;
* change authentication/session/MFA/RBAC behavior;
* weaken buyer/admin/super-admin authorization;
* break Idempotency-Key handling;
* break inventory reservations or order state transitions;
* rewrite the notification/outbox infrastructure;
* bypass existing transactional behavior;
* alter existing database columns or Alembic history destructively;
* introduce cross-module imports that violate architecture tests;
* import another feature module's internal files directly;
* modify generated OpenAPI/TypeScript files manually;
* remove existing behavior simply to make tests pass.

The current dependency DAG is authoritative:

```text
administration → buyers, catalog, inventory, media, notifications, orders, reporting
buyers        → none
catalog       → none
inventory     → catalog
media         → catalog
notifications → none
orders        → buyers, inventory, notifications
reporting     → buyers, catalog, notifications
```

All cross-module dependencies must continue going through the appropriate `public.py` facade.

Run the existing architecture test suite after every architectural change.

---

# P0 — Fix promotional broadcast runtime regression

Inspect:

`backend/app/modules/administration/business_content_router.py`

The broadcast implementation currently uses `User` but does not import it.

Fix this through the existing Buyers public facade, consistent with:

`administration → buyers`

Do not import `app.modules.buyers.models` directly.

Verify `/api/v1/admin/business-content/broadcast` for both:

* `new_products`
* `promotional_offers`

Add a backend regression test that actually executes the broadcast route/function far enough to query active buyers so a missing symbol/import cannot pass unnoticed again.

Preserve existing:

* banner validation;
* active buyer filtering;
* SMS queueing;
* email queueing;
* audit logging;
* campaign templates;
* response schema.

Do not create a new promotional subsystem.

---

# P0 — Implement buyer-safe per-product stock visibility

Add a product-level setting:

`show_stock_to_buyers`

Default: `false`.

Use a new additive Alembic migration based on the current migration head. Do not rewrite existing migrations.

Required behavior:

* Admins always retain exact stock visibility.
* Buyers receive exact available quantity only when `show_stock_to_buyers=true`.
* Never expose `reserved_stock` to buyers.
* When quantity visibility is disabled, buyers still receive safe availability information such as:

  * `inStock: boolean`
  * optionally `availability: "in_stock" | "out_of_stock"`
* Server-side stock/order validation must continue operating regardless of visibility.
* `enable_inventory` and `show_stock_to_buyers` are separate concerns.

Fix every buyer-facing path, especially:

* `/api/v1/catalog/v2`
* `/api/v1/portal`
* buyer product detail APIs if any
* catalog/bootstrap responses
* search responses/facets where quantity could leak

Important existing leakage:

`catalog_product_row()` currently returns raw `product.stock` when `enable_inventory=false`.

Remove that behavior.

Add `show_stock_to_buyers` to:

* product create schema;
* product update flow;
* admin product list/detail responses;
* Admin Create Product UI;
* Admin Edit Product UI.

Admin UI label:

`Show stock quantity to buyers`

Default: Off.

Update shared TypeScript contracts so buyer-facing exact stock is nullable/optional or represented by a distinct buyer-safe contract.

Do not leave:

```ts
Number(product.stock)
```

on a value that may be absent.

Update:

* `CatalogView`
* `ProductCard`
* cart quantity validation
* product details
* low-stock UI
* any other buyer component assuming numeric stock

Hidden stock must never produce `NaN`.

Server-side order submission remains the authoritative stock validator.

Add tests proving:

1. visibility false → no exact buyer quantity;
2. visibility true → buyer gets available quantity;
3. admin always gets exact stock;
4. reserved stock never reaches buyer payloads;
5. inventory disabled does not expose raw stock;
6. `/portal` and `/catalog/v2` obey identical visibility rules;
7. out-of-stock state is still available without quantity disclosure.

---

# P1 — Complete admin in-app notifications

Reuse the existing `notifications` module and `Notification` model.

Do not create another notification subsystem.

## New order

Extend the existing new-order notification workflow so every active:

* `admin`
* `super_admin`

receives an individual in-app notification in addition to the existing email.

Use an appropriate canonical type such as:

`new_order`

Include:

* order number;
* buyer business name;
* buyer/contact;
* total;
* item count where useful;
* entity type `order`;
* entity ID/order number.

Clicking the notification must navigate to the corresponding admin order.

Preserve the buyer's current `order_created` notification.

## Buyer cancellation

When a buyer cancels an order, create an individual notification for every active admin and super-admin.

Suggested type:

`order_cancelled`

Include:

* order number;
* buyer/business;
* cancellation reason;
* entity type `order`;
* entity ID/order number.

Preserve existing admin cancellation emails.

Do not send admin alerts to inactive users.

Ensure notification generation participates in the same safe transactional workflow as the existing notification/outbox architecture.

Ensure Idempotency-Key replay of order creation does not duplicate admin notifications.

Add tests for:

* one admin;
* multiple admins;
* super-admin;
* inactive admin;
* missing admin email;
* creation idempotency replay;
* unread-count behavior.

---

# P1 — Fix buyer cancellation history

Inspect:

`buyers-frontend/src/components/common/TrackingDrawer.tsx`

Do not hard-code:

```ts
from_status: "submitted"
```

after cancellation.

Preferred solution:

After successful cancellation, refetch the authoritative order detail from the server.

This avoids synthesizing server-owned status history on the client.

If refetching cannot reasonably be used, capture the actual previous status before changing local state.

Backend `transition_order()` remains authoritative.

Repeated cancellation attempts must not duplicate:

* stock release;
* status history;
* email;
* notifications.

Do not change the rule that buyers may cancel only before dispatch according to the existing state machine.

---

# P1 — Enforce onboarding and billing-location rules server-side

Frontend validation is not sufficient.

Update `OnboardingProfile` and onboarding logic so direct API clients cannot bypass required buyer data.

Required:

* Business Name: mandatory and trimmed;
* Contact Name: mandatory and trimmed;
* District: mandatory;
* City: mandatory;
* Business Type: optional.

Retain Province if required by the existing Province → District → City reference hierarchy.

Use the project's existing Sri Lankan location/reference-data source.

Validate:

* submitted Province exists;
* submitted District exists;
* submitted City exists;
* District belongs to Province;
* City belongs to District.

Reject:

* whitespace-only business names;
* whitespace-only contact names;
* missing required location values;
* arbitrary/fabricated location strings;
* mismatched hierarchy values.

Apply equivalent integrity validation to profile updates when these fields are changed.

Do not trust a client-generated billing-address string when structured profile fields are available.

Preserve existing registration/auth linkage behavior.

Add direct backend API tests proving the React UI cannot be bypassed.

---

# P2 — Make Purchase Order alteration fully auditable

Extend the existing:

`POST /api/v1/admin/orders/{id}/alter`

Do not replace it.

Admins may:

* reduce requested quantities;
* remove individual items;
* reject the full order where appropriate.

Admins may NOT increase buyer-requested quantities.

Introduce an append-only per-line adjustment history, e.g.:

`order_item_adjustments`

or an equivalent domain-owned table.

Each adjustment must record:

* order ID;
* original OrderItem ID or stable line identity;
* product ID/SKU/name snapshot as required;
* original quantity;
* final quantity;
* adjustment type:

  * `reduced`
  * `removed`
* reason code;
* optional custom reason;
* admin actor ID;
* timestamp.

Each changed item must carry its own reason.

Supported reasons should include:

* Out of Stock
* Insufficient Stock
* Discontinued
* Quality Issue
* Pricing Issue
* Logistics Limitation
* Buyer Request
* Other

Require a custom explanation for `Other`.

Do not destroy the only recoverable representation of the buyer's original request.

The buyer's submitted line values must remain recoverable even after a line is removed.

Pay special attention to the current all-items-removed branch: it currently exits into the rejection transition before the later alteration audit snapshot is recorded.

Ensure complete removal still preserves an auditable representation of all original lines and all reasons.

When an alteration succeeds:

* recalculate quantities;
* recalculate line totals;
* recalculate order total;
* update item count consistently;
* release/re-reserve inventory correctly;
* append status/history/audit data;
* notify buyer;
* expose relevant adjustment reasons in buyer order detail where appropriate.

Resolve the existing status mismatch:

Backend currently permits:

* submitted
* approved
* processing

while Admin UI modification controls currently expose:

* submitted
* approved

Choose one canonical rule based on the existing order state machine and apply it in backend, frontend and tests.

Do not independently invent a new status rule.

Add concurrency protection.

Use the existing SQLAlchemy transaction and PostgreSQL approach, for example row locking/optimistic concurrency appropriate to the current codebase, so two administrators cannot silently overwrite each other's order alterations.

Add concurrency and rollback tests.

---

# P3 — Complete production-grade partial product search

Preserve the existing PostgreSQL FTS implementation and GIN index for exact/prefix matching.

Do not replace server-side search with React filtering.

Extend `/api/v1/catalog/v2` with indexed substring matching.

Prefer PostgreSQL `pg_trgm` with appropriate trigram indexes rather than unrestricted `%LIKE%` scans.

Search at minimum:

* name;
* SKU;
* category;
* badge;
* pack.

Expected examples:

* `colg` → `Colgate`
* `COLG` → `Colgate`
* `gate` → `Colgate`
* `AT10` → SKU `AT10025`
* whitespace-normalized searches behave identically.

Preserve:

* category filtering;
* offer filtering;
* availability filtering;
* cursor pagination;
* deterministic ordering;
* totalCount;
* facets.

Add a migration for extension/index changes based on the current Alembic head.

Do not assume PostgreSQL extensions are available without explicitly managing/checking them.

Add tests for:

* exact;
* prefix;
* substring;
* SKU prefix/substring;
* case insensitivity;
* pack;
* multiple tokens;
* special characters;
* empty input;
* pagination;
* combined filters;
* consistent total/facets.

---

# P3 — Harden invoice download signing

Do not redesign the existing:

approval → PDF → signed URL → SMS

flow.

Keep the existing seven-day token behavior and authenticated invoice-download endpoint.

Remove the predictable fallback signing key:

`"alphatrade-secure-invoice-key"`

Production must fail closed if no valid signing secret is configured.

Prefer a dedicated invoice signing secret if that fits the existing settings architecture.

Requirements:

* strong production secret required;
* startup/config validation catches missing production secret;
* development/test behavior remains explicit rather than silently insecure;
* existing tokens validate only with the configured key;
* expired tokens fail;
* wrong-order tokens fail;
* authenticated buyer download continues to enforce ownership;
* admin authorization remains unchanged.

Do not roll back an already approved order because SMS delivery later fails.

---

# Verification gate

Before declaring completion, run all existing and new relevant checks.

At minimum:

```bash
npm run test:backend
npm run generate:api
npm run check:api-contract
npm run build
```

Also run each frontend's typecheck/test suite if the root build does not already cover it.

Explicitly verify:

* `backend/tests/test_architecture.py`
* no new circular dependency;
* exact dependency DAG unchanged;
* all cross-module imports use `public.py`;
* Alembic has exactly one head;
* migrations upgrade cleanly from the previous production head;
* generated OpenAPI/TypeScript contracts have only intentional diffs;
* no raw stock quantity remains in buyer-facing payloads when visibility is off;
* promo broadcasting actually executes in a test;
* new-order/cancellation admin notifications appear for the correct users;
* order alteration is concurrency-safe and fully auditable;
* registration cannot be bypassed by direct API requests;
* existing order approval/invoice/SMS workflow remains functional.

Search the entire repository for old assumptions after implementation, including:

```text
product.stock
Number(product.stock)
from_status: "submitted"
_notify_admins_new_order
_notify_admins_cancelled_order
OrderItemAlteration
OnboardingProfile
alphatrade-secure-invoice-key
```

Classify every remaining occurrence as either:

1. legitimate admin/internal usage, or
2. a remaining defect.

Do not stop at compilation.

Provide a final implementation report containing:

* files changed;
* migrations added;
* API contract changes;
* tests added;
* tests executed and results;
* any intentionally unchanged behavior;
* confirmation that architecture tests remain green;
* confirmation that no existing feature was intentionally removed or weakened.
