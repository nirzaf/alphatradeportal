# Edge-Case Analysis and Handling

Use this document for cross-domain resilience behavior across ordering,
inventory, uploads, messaging, and concurrency. Its body is a dated
2026-08-15 engineering snapshot followed by a current addendum, so read the
addendum before treating any finding as live. It does not replace the transition
tables ([Business lifecycles](./BUSINESS_LIFECYCLES.md)) or the guarantee list
([Reliability](./RELIABILITY.md)).

> Documentation map: [Documentation index](./README.md) · [API reference](./API.md) · [Registration edge cases](./REGISTRATION_EDGE_CASES.md) · [Reliability model](./RELIABILITY.md)

## Document status

This is a **historical engineering snapshot dated 2026-08-15**, followed by a
source-verified current delta dated 2026-08-30. Historical test counts and
observations are retained as evidence of that review only; they are not current
release, deployment, provider, or browser proof. When a historical statement
conflicts with the current delta, the current delta is authoritative.

The canonical focused reference for buyer registration is
[REGISTRATION_EDGE_CASES.md](./REGISTRATION_EDGE_CASES.md). Current runtime
invariants and failure recovery are documented in
[RELIABILITY.md](./RELIABILITY.md).

## 1. Historical snapshot: 2026-08-15

The original review inspected registration conflicts, identity binding,
idempotent profile creation, inventory races, order-state enforcement, staged
uploads, image-enhancement leases, transactional outboxes, and Super Admin
inspection safety.

Evidence recorded at that time was:

- backend non-integration tests: 168 passed, 29 integration tests deselected;
- auth-service typecheck and tests: 37 passed;
- five focused shared API-error and phone-normalization checks passed, while the
  full shared suite was blocked by an existing Node/jsdom `localStorage` setup
  failure;
- repository build passed for the three SPAs, backend bytecode compilation,
  auth-service TypeScript, and E2E TypeScript;
- no PostgreSQL server was listening on local port 5432, so a live migration
  check was not completed in that review.

Those numbers must not be copied into a current release report without rerunning
the commands. The historical review also predated the current order,
communication-ledger, and reliability behavior summarized below.

## 2. Current delta: 2026-08-30

### 2.1 Registration and onboarding

- `POST /api/auth/buyer/register` rejects an existing phone or normalized email
  with `409 ACCOUNT_ALREADY_EXISTS`. The buyer UI switches to explicit sign-in;
  it does not silently authenticate with registration credentials.
- SMS acceptance is mandatory for registration. An optional email is a
  supplemental copy and does not replace SMS. A registration SMS failure
  returns `503 OTP_DELIVERY_UNAVAILABLE` and triggers cleanup of the newly
  created identity and verification state.
- FastAPI onboarding derives identity from verified JWT claims. The canonical
  onboarding routes are `GET /api/v1/onboarding/status` and
  `POST /api/v1/onboarding/profile`.
- The profile API requires `business_name`, `contact_name`, `district`, and
  `city`. `province`, `street_address`, and `business_type` are optional.
  Province is inferred from district when omitted; supplied province, district,
  and city values are validated against the Sri Lankan location hierarchy.
- The current Buyer profile form additionally requires province and still
  contains some English-only validation and placeholder copy. That frontend
  behavior is stricter than the API contract and is a known localization gap.

Authoritative sources:
[`auth-service/src/app.ts`](../auth-service/src/app.ts),
[`auth-service/src/otp-delivery.ts`](../auth-service/src/otp-delivery.ts),
[`backend/app/modules/buyers/onboarding_router.py`](../backend/app/modules/buyers/onboarding_router.py),
[`backend/app/modules/buyers/user_schemas.py`](../backend/app/modules/buyers/user_schemas.py),
and [`backend/app/modules/buyers/locations.py`](../backend/app/modules/buyers/locations.py).

### 2.2 Order submission, cancellation, and adjustment

- `Idempotency-Key` is optional on `POST /api/v1/orders`. When supplied, the
  server stores a payload hash and supports TTL-bound replay/conflict handling.
  The buyer SPA generates `buyer-order-<uuid>` per cart fingerprint
  (`buyers-frontend/src/api/orders.ts`, `buyers-frontend/src/components/catalog/CartDrawer.tsx`),
  deduplicates concurrent Confirm clicks, and retries ambiguous submissions with
  the same key while the cart is unchanged; a change to the cart generates a
  fresh key.
- The buyer may cancel an owned order while it is `submitted`, `approved`, or
  `processing`. Cancellation is rejected once the order is `dispatched` or
  `delivered`.
- The buyer reason is optional. A non-empty reason is retained; if no reason is
  supplied, the server uses its default buyer-cancellation reason.
  Inventory reservations are released exactly once when the order's persisted
  reservation marker is true, history is appended, and staff notifications are
  created. The marker is always explicit and is never re-derived from the
  current runtime inventory setting.
- `POST /api/v1/admin/orders/{order_id}/alter` is limited to `submitted`
  orders. It permits quantity reduction or line removal, not quantity increases
  or new lines. Approval freezes quantities, prices, and totals; later actual
  shipment variance belongs in `fulfilled_quantity`. A non-submitted alteration
  returns `409 ORDER_ITEMS_FROZEN_AFTER_APPROVAL`. The request needs a meaningful overall reason.
  `custom_reason` is required only when `reason_code` is `other`; each line may
  override the overall reason.
- Removing every line preserves adjustment audit rows and transitions the
  submitted order to `rejected`.

Authoritative sources:
[`backend/app/modules/orders/router.py`](../backend/app/modules/orders/router.py),
[`backend/app/modules/orders/admin_router.py`](../backend/app/modules/orders/admin_router.py),
[`backend/app/modules/orders/state_machine.py`](../backend/app/modules/orders/state_machine.py),
and [`backend/app/modules/orders/schemas.py`](../backend/app/modules/orders/schemas.py).

### 2.3 Invoice access

- Approval creates pending invoice-cache metadata, records
  `invoice_generated_at`, associates `invoice_asset_id`, and queues the
  signed-link communication workflow. After commit, the worker renders and
  uploads the cache object asynchronously; download routes can render the
  authoritative current invoice while the cache is pending.
- Buyer order responses expose `invoice_available` and
  `invoice_generated_at`. Availability requires stored invoice metadata, a
  current invoice-valid order status, a matching positive invoice version, and
  no revocation timestamp. Cancellation or rejection therefore makes every
  invoice download path unavailable.
- `GET /api/v1/orders/{order_number}/invoice` and the signed-token route
  `GET /api/v1/invoices/{token}` validate stored metadata and serve an active,
  readable cached PDF from RustFS when available. If cache metadata is pending
  or unavailable, the object read fails, or the bytes are not a valid PDF, the
  routes render from the current order and line data in PostgreSQL. Bearer
  access requires an active owning Buyer, an active Admin after email OTP, or
  an active elevated Super Admin; Catalog Staff and Buyer support-session
  identities are denied.
- The signed public token expires after seven days. Authorized bearer access
  has no seven-day limit. Orders without generated invoice metadata remain
  unavailable; there is no automatic historical backfill.

Authoritative sources:
[`backend/app/modules/orders/admin_router.py`](../backend/app/modules/orders/admin_router.py),
[`backend/app/modules/orders/router.py`](../backend/app/modules/orders/router.py),
[`backend/app/modules/orders/invoice_generator.py`](../backend/app/modules/orders/invoice_generator.py),
and [`backend/app/modules/orders/schemas.py`](../backend/app/modules/orders/schemas.py).

### 2.4 Catalog, Media Gallery, and promotions

- Buyer catalog responses expose exact stock only when the product-level
  `show_stock_to_buyers` flag is enabled. Otherwise quantity is nullable and
  buyers receive safe availability state. Admin responses retain exact stock;
  product stock is optional and defaults to zero on creation.
- `GET /api/v1/admin/media` filters active assets to MIME types matching
  `image/%`. Invoice PDFs and other non-images therefore do not appear in the
  Media Gallery.
- Banner broadcasts support `new_products` and `promotional_offers`. Publishing
  creates an in-app notification for every active buyer, queues SMS for buyers
  with a phone, and queues email when a buyer profile has an email. The email
  branch checks profile presence, not a separate verified-email flag.

Authoritative sources:
[`backend/app/modules/catalog/products_router.py`](../backend/app/modules/catalog/products_router.py),
[`backend/app/modules/media/router.py`](../backend/app/modules/media/router.py),
and [`backend/app/modules/administration/business_content_router.py`](../backend/app/modules/administration/business_content_router.py).

### 2.5 Authentication and API exceptions

- FastAPI business routes are canonical under `/api/v1`. Better Auth remains
  under `/api/auth`; see [API.md](./API.md) for the route contract.
- Most FastAPI routes require bearer authentication. Public business-content
  reads and the signed invoice-token download are intentional exceptions. The
  invoice download route also supports authenticated ownership. The checked-in
  OpenAPI document is useful for route shape but does not encode every public or
  optional-auth exception perfectly; route dependencies remain authoritative.
- Admin access uses the current email-OTP compatibility state. Super Admin
  elevation is session-bound and remains valid for seven days from successful
  email OTP verification, subject to session validity and live authorization
  checks.

Authoritative sources:
[`backend/app/main.py`](../backend/app/main.py),
[`backend/app/platform/auth/access.py`](../backend/app/platform/auth/access.py),
[`auth-service/src/auth-factory.ts`](../auth-service/src/auth-factory.ts), and
[`scripts/export_openapi.py`](../scripts/export_openapi.py).

### 2.6 Reliability and schema state

- Migration `024_communication_ledger` adds the metadata-only
  `communication_delivery_events` ledger with a unique delivery key for
  provider-accepted communication accounting and replay suppression.
- The Alembic head recorded in the 2026-08-30 source snapshot was
  `054_expand_price_units`. Migration 025 adds
  database invariants for catalog, order, adjustment, and outbox state;
  migrations 038–041 add hot indexes, claim ownership, durable campaign fan-out,
  and responsive-image lifecycle state; migration 042 adds restart-safe Gemini
  Batch API metadata and cost controls; migration 043 adds the global MAI
  request throttle and enhancement requester ownership; migration 044 adds
  image-model provenance; and migration 045 adds generation-aware queue
  fencing, immutable source and candidate cleanup state, durable worker
  heartbeats, and hardened queue constraints/indexes.
- Email/SMS and media/image work run through durable queues handled by the
  dedicated backend worker. Claims, retry timing, terminal failure, and stale
  claim recovery are persisted rather than held only in process memory.
- Shared English, Tamil, and Sinhala dictionaries in
  `packages/shared/src/i18n/translations.ts` cover the Buyer and Admin shells,
  but localization is not complete: Super Admin is pinned to English by
  `<LanguageProvider fixedLanguage="en">`, and the Buyer onboarding form retains
  hard-coded English example placeholders in `ProfileSetupScreen.tsx`.

Authoritative sources:
[`backend/app/migrations/versions/024_communication_ledger.py`](../backend/app/migrations/versions/024_communication_ledger.py),
[`backend/app/migrations/versions/030_business_lifecycle_hardening.py`](../backend/app/migrations/versions/030_business_lifecycle_hardening.py),
[`backend/app/migrations/versions/025_reliability_invariants.py`](../backend/app/migrations/versions/025_reliability_invariants.py),
[`backend/app/migrations/versions/045_image_queue_hardening.py`](../backend/app/migrations/versions/045_image_queue_hardening.py),
[`backend/app/worker.py`](../backend/app/worker.py), and
[`packages/shared/src/i18n.tsx`](../packages/shared/src/i18n.tsx).

## 3. Current edge-case matrix

| Area         | Edge case                                        | Current result                                                                                                                              | Primary evidence                                                                                                                     |
| ------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Registration | Duplicate phone or normalized email              | `409 ACCOUNT_ALREADY_EXISTS`; explicit sign-in path, no silent login                                                                        | `auth-service/src/app.ts`, `buyers-frontend/src/components/auth/LoginScreen.tsx`                                                     |
| Registration | SMS unavailable during account creation          | `503 OTP_DELIVERY_UNAVAILABLE` plus cleanup attempt                                                                                         | `auth-service/src/app.ts`, `auth-service/src/otp-delivery.ts`                                                                        |
| Onboarding   | Forged identity fields                           | Identity comes from verified JWT claims                                                                                                     | `backend/app/modules/buyers/onboarding_router.py`                                                                                    |
| Onboarding   | Concurrent profile submission                    | Unique collision rolls back and returns the same identity's existing profile                                                                | `backend/app/modules/buyers/onboarding_router.py`                                                                                    |
| Orders       | Duplicate submit without a key (raw API)         | No idempotency guarantee; the buyer SPA generates `buyer-order-<uuid>` per cart fingerprint, so ordinary buyer submissions are deduplicated | `buyers-frontend/src/api/orders.ts`, `buyers-frontend/src/components/catalog/CartDrawer.tsx`, `backend/app/modules/orders/router.py` |
| Orders       | Duplicate submit with the same key and payload   | Existing order is replayed within the configured TTL                                                                                        | `backend/app/modules/orders/router.py`                                                                                               |
| Orders       | Buyer cancellation during processing             | Allowed; history/notifications are recorded and an explicitly owned reservation is released                                                 | `backend/app/modules/orders/router.py`, `state_machine.py`                                                                           |
| Orders       | Buyer cancellation after dispatch                | Rejected by the state machine                                                                                                               | `backend/app/modules/orders/state_machine.py`                                                                                        |
| Orders       | Admin alters an approved order                   | `409 ORDER_ITEMS_FROZEN_AFTER_APPROVAL`; approved commercial lines remain unchanged                                                         | `backend/app/modules/orders/admin_router.py`                                                                                         |
| Orders       | Admin removes every line from a submitted order  | Submitted becomes rejected; adjustment history remains                                                                                      | `backend/app/modules/orders/admin_router.py`                                                                                         |
| Inventory    | Reservation ownership marker is missing          | The database rejects the write; repair the migration/data-integrity issue before retrying the lifecycle operation                           | `backend/app/modules/orders/models.py`, `030_business_lifecycle_hardening.py`                                                        |
| Invoices     | Generated order later cancelled/rejected         | Current invoice is revoked, stale URL cleared, cached asset archived for retryable cleanup, and all download paths return unavailable       | `backend/app/modules/orders/lifecycle.py`, `invoice_cleanup.py`, `router.py`                                                         |
| Invoices     | Rejected order is reapproved                     | A new version/token is issued; the old signed token cannot revive                                                                           | `backend/app/modules/orders/invoice_tokens.py`, `lifecycle.py`                                                                       |
| Accounts     | Business approval with unverified optional email | Buyer may become active; approval does not change Better Auth email verification                                                            | `backend/app/modules/buyers/lifecycle.py`                                                                                            |
| Categories   | Deactivation with active products                | Rejected with `CATEGORY_HAS_ACTIVE_PRODUCTS`; Buyer catalog also hides legacy active products under inactive categories                     | `backend/app/modules/catalog/products_router.py`, `service.py`                                                                       |
| Invoices     | Historical order without invoice metadata        | No view/download action and no automatic generation                                                                                         | `backend/app/modules/orders/router.py`                                                                                               |
| Inventory    | Buyer cannot see an exact hidden quantity        | Nullable stock plus safe availability                                                                                                       | `backend/app/modules/catalog/products_router.py`                                                                                     |
| Media        | Invoice PDF stored as a media asset              | Excluded from the image-only Media Gallery list                                                                                             | `backend/app/modules/media/router.py`                                                                                                |
| Promotions   | Banner is broadcast                              | In-app notification to active buyers; SMS/email queued when corresponding contact data exists                                               | `backend/app/modules/administration/business_content_router.py`                                                                      |
| Super Admin  | OTP was verified less than seven days ago        | Elevation remains valid while the session and authorization checks remain valid                                                             | `auth-service/src/auth-factory.ts`, `backend/app/platform/auth/access.py`                                                            |

## 4. Evidence boundaries

Source inspection and automated tests establish repository behavior, not live
provider or production behavior. The fast self-hosted `CI` workflow covers the
unit/typecheck, documentation/API-contract, build, and Compose checks configured
there, plus the `@navigation` Playwright regression suite in its second job.
The separate `Release Gate` workflow covers coverage, PostgreSQL integration,
and blocking Playwright E2E before CD.
Blocking Playwright E2E is also the local/manual pre-release browser check
using `pnpm run test:e2e:blocking`; backup/restore verification is the separate
local/manual `pnpm run test:operational` gate.

Production claims require independent evidence for the deployed commit,
migration head, Compose health, Nginx/Cloudflare routing, object storage, SMS,
email, browser flows, and worker queues. See
[DEBUGGING.md](./DEBUGGING.md) and [RELIABILITY.md](./RELIABILITY.md) for the
current diagnostic and failure-handling procedures.
