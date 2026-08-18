# Edge Case Analysis & Resilience Architecture

This document records the edge cases reviewed against the current Alpha Trade
Centre source tree. It distinguishes implemented behavior from partial coverage
and claims that still require a product or deployment change.

## Verification scope

- Reviewed against the local checkout on 2026-08-15.
- “Implemented” means the behavior is present in source and covered by a
  focused test or a directly inspectable code path.
- “Partial” means the failure is handled, but the documented status, UX,
  validation strength, or recovery guarantee differs from the implementation.
- This document does not claim that production has the same schema, runtime
  settings, external-provider behavior, deployed image, or browser state as the
  local checkout. Production verification requires live database, Compose,
  Nginx/Cloudflare, provider, and browser checks.
- The current checkout contains uncommitted changes for the fixes recorded
  below; they must be committed and deployed before they can be treated as a
  production guarantee.

## Contents

1. [Core guarantees and findings](#1-core-guarantees-and-findings)
2. [Registration and identity edge cases](#2-registration-and-identity-edge-cases)
3. [Cart, inventory, and ordering concurrency](#3-cart-inventory-and-ordering-concurrency)
4. [Order state machine and fulfillment](#4-order-state-machine-and-fulfillment)
5. [Administrative concurrency and catalog management](#5-administrative-concurrency-and-catalog-management)
6. [Outbox, messaging, and network resilience](#6-outbox-messaging-and-network-resilience)
7. [Super Admin inspection and observability](#7-super-admin-inspection-and-observability)
8. [Status matrix](#8-status-matrix)
9. [Local verification evidence](#9-local-verification-evidence)

## 1. Core guarantees and findings

The following guarantees are substantially implemented locally:

1. **Registration conflict protection:** an existing applicant is not replaced
   by a new registration attempt. The buyer client switches to explicit sign-in
   after receiving `ACCOUNT_ALREADY_EXISTS` and never submits the registration
   credentials automatically.
2. **Database-backed identity uniqueness:** registration performs a phone/email
   pre-check and maps a concurrent identity-creation collision to
   `409 ACCOUNT_ALREADY_EXISTS`; Better Auth’s phone plugin declares the phone
   field unique.
3. **Cryptographic identity binding:** onboarding requires a verified phone and
   reads the phone and subject from the signed JWT. Client profile fields cannot
   replace those identity values.
4. **Onboarding retry safety:** a concurrent profile insert is recovered through
   `IntegrityError` handling and returns the existing profile when it belongs to
   the same identity.

These guarantees do not establish live production behavior without deployment
verification.

## 2. Registration and identity edge cases

| ID | Scenario | Status | Current mechanism and behavior |
|---|---|---|---|
| E1 | Mobile number formats: `077...`, `+94...`, `94...`, `0094...`, spaces, dashes | **Implemented** | [`normalizeSriLankanMobile`](../auth-service/src/phone.ts#L5-L13) strips formatting characters, supports national, `+94`, `94`, and `0094` forms, and accepts only the documented `070`–`078` operator prefixes. The auth service and shared frontend normalizers use the same rules. |
| E2 | Malformed, landline, short, or foreign number | **Implemented** | The registration route rejects invalid normalized numbers with `422 INVALID_REGISTRATION`; the phone plugin also validates normalized phone values. |
| E3 | Concurrent registration with the same phone | **Implemented** | The registration pre-check plus the identity-creation race handler map an existing concurrent identity to `409 ACCOUNT_ALREADY_EXISTS`. The database/plugin uniqueness constraint remains the final authority. |
| E4 | Case-insensitive email duplicate | **Implemented** | Registration lowercases supplied email and checks `lower(email)` before identity creation. |
| E5 | Email collision with a different phone | **Implemented** | The registration query checks phone and case-insensitive email together and returns `409 ACCOUNT_ALREADY_EXISTS`. |
| E6 | SMS provider outage during registration | **Implemented** | The newly created identity and verification record are rolled back where possible; the route returns `503 OTP_DELIVERY_UNAVAILABLE`. Focused auth tests cover cleanup and retry. |
| E7 | Historical unverified account after a crash | **Implemented** | Phone sign-in detects an unverified account, requests a fresh OTP, and exposes the phone-verification flow. Phone-reset SMS outages return the distinct localized `otpDeliveryUnavailable` notice. |
| E8 | OTP brute force | **Implemented** | Better Auth phone configuration uses six digits, five-minute expiry, three attempts, and constant-time hash comparison in the verification path. |
| E9 | Repeated OTP requests / SMS bombing | **Implemented with bounded scope** | The buyer UI has a 60-second resend countdown and auth-service rate limiting is enabled by default and forced on in production. Provider-level anti-abuse controls are outside this repository. |
| E10 | Expired OTP | **Implemented** | Expired verification values are rejected and the user must request a new OTP. |
| E11 | User verifies phone and abandons profile setup | **Implemented** | [`/api/onboarding/status`](../backend/app/modules/buyers/onboarding_router.py#L20-L30) returns `profile_required`; the buyer app routes the user to profile setup before portal access. |
| E12 | Forged phone in profile payload | **Implemented** | The profile endpoint ignores a client-supplied phone field and uses verified `phone_number` and `sub` values from the JWT. |
| E13 | Legacy mixed-case email in `portal_users` | **Implemented** | Migration `019_identity_normalization` lowercases existing values, replaces the case-sensitive email constraint/index with partial unique `ix_portal_users_email_lower`, and adds partial unique `ix_portal_users_phone`; onboarding, admin seed, and write paths normalize with `.strip().lower()`. |
| E14 | Phone number change | **Implemented** | Better Auth’s phone-number update flow requires OTP verification; the shared profile UI uses `updatePhoneNumber`, and the callback updates the buyer profile phone. |
| E15 | Double-click/retry on onboarding profile submission | **Implemented** | [`create_profile`](../backend/app/modules/buyers/onboarding_router.py#L33-L85) catches the unique collision, rolls back, re-reads the profile, and returns its current status. |
| E16 | Suspended or disabled buyer places an order | **Implemented** | Active-user and role dependencies reject non-active buyers with `403` before the order route executes. |
| E17 | Buyer attempts to use the Admin Console | **Implemented** | `require_role("admin")` accepts only active admin/super-admin identities and requires the admin MFA claim; buyer sessions are rejected with `403`. |
| E18 | Super Admin elevation expires during an operation | **Implemented** | Super Admin dependencies validate role, elevation, expiry, and recent step-up state before protected operations. |
| E19 | Password reset for phone-first buyer | **Implemented** | Synthetic phone identities use the Better Auth phone OTP reset path; the email reset route ignores synthetic phone emails. |
| E20 | Phone-only account profile completion | **Implemented** | Active phone-verified buyers can add an email from Profile; auth-service sends a one-time verification link, `POST /api/auth/verify-email` confirms it, and the auth-service server-side identity hook synchronizes the confirmed address to `portal_users`. |

## 3. Cart, inventory, and ordering concurrency

### 3.1 Retried order submission

**Implemented, with response-code terminology corrected.** The order route accepts
`Idempotency-Key`, hashes the canonical payload, stores the result for the
default 24-hour TTL, and replays an identical request. A different payload or a
key belonging to another buyer is rejected. The actual conflict detail is
`IDEMPOTENCY_KEY_CONFLICT` (or
`IDEMPOTENCY_KEY_OWNED_BY_ANOTHER_BUYER`), not
`IDEMPOTENCY_PAYLOAD_MISMATCH`.

See [`orders.py`](../backend/app/modules/orders/router.py#L48-L95) and
[`orders.py`](../backend/app/modules/orders/router.py#L208-L281).

### 3.2 Last-unit stock race

**Implemented in the optional inventory path.** Product rows are locked in
ascending ID order with `SELECT ... FOR UPDATE`; availability is calculated as
`stock - reserved_stock`; successful orders increase `reserved_stock`, and the
losing transaction receives HTTP `409` with `INSUFFICIENT_STOCK` plus the
current `available_stock` and requested quantity. Duplicate product lines are
included in the same availability calculation. Inventory is disabled by
default and must be enabled and verified in the target runtime before treating
this as a production guarantee.

See [`orders.py`](../backend/app/modules/orders/router.py#L119-L175) and
[`config.py`](../backend/app/platform/settings/config.py#L18-L23).

### 3.3 Product price or status changes while in the cart

**Implemented.** The backend locks and re-reads the live product. An inactive
product is rejected with HTTP `422 PRODUCT_NOT_ACTIVE`. When
`expected_unit_price` differs, the order is rejected before any reservation or
order row is written with HTTP `409 PRICE_CHANGED`; the response `data` carries
the current `priceWarnings` map so the client can refresh its cart.

See [`orders.py`](../backend/app/modules/orders/router.py#L134-L170) and
[`modules/orders/schemas.py`](../backend/app/modules/orders/schemas.py#L8-L13).

## 4. Order state machine and fulfillment

### 4.1 Illegal transitions

**Implemented, with the transition list corrected.** The current state machine
is:

```text
submitted  -> approved | rejected
approved   -> processing | cancelled
processing -> dispatched | cancelled
dispatched -> delivered
```

`rejected`, `cancelled`, and `delivered` are terminal in normal portal
operations. `returned` is not a supported status, and `submitted -> cancelled`
is not currently allowed. Invalid transitions return HTTP `409`; valid changes
write an order-status history row.

See [`order_state.py`](../backend/app/modules/orders/state_machine.py#L18-L61).

### 4.2 Rejection without explanation

**Implemented.** A rejection requires a trimmed reason containing at least
three non-whitespace characters. The request field is `reason`, not
`rejection_reason`. Validation failures are HTTP `422`; state conflicts are
HTTP `409`.

See [`modules/orders/schemas.py`](../backend/app/modules/orders/schemas.py#L105-L107) and
[`admin_orders.py`](../backend/app/modules/orders/admin_router.py#L291-L303).

## 5. Administrative concurrency and catalog management

### 5.1 Concurrent product edits

**Implemented.** Product PATCH requests may include `expected_updated_at`. A
stale timestamp is rejected with HTTP `409 PRODUCT_EDIT_CONFLICT` before changes
are applied. The admin API includes this field in its update contract.

See [`products.py`](../backend/app/modules/catalog/products_router.py#L650-L664) and
[`catalog.ts`](../admin-frontend/src/api/catalog.ts#L88-L96).

### 5.2 Staged upload expiry and storage rollback

**Implemented.** Uploads are tracked in `staged_product_uploads`,
storage/database failures attempt compensating cleanup, and a background worker
deletes expired pending objects. The default TTL is one hour. Invalid ownership,
status, or tampered IDs return HTTP `422 INVALID_PRODUCT_UPLOAD`; expired IDs
return HTTP `422 EXPIRED_UPLOAD`.

See [`config.py`](../backend/app/platform/settings/config.py#L40-L45),
[`uploads.py`](../backend/app/modules/catalog/uploads_router.py#L113-L157), and
[`product_uploads.py`](../backend/app/modules/catalog/uploads.py#L155-L205).

### 5.3 AI enhancement worker crash and stale lease

**Implemented.** A claimed image job receives a two-minute `locked_until` lease.
A worker can reclaim an expired processing lease. Provider/storage failures
clear the lease, retry with bounded exponential delay, and eventually mark the
job and enhancement `failed` after the configured attempt limit. Generated
candidates remain separate from the original and require explicit review before
approval.

See [`image_enhancement.py`](../backend/app/modules/media/image_enhancement.py#L410-L455),
[`image_enhancement.py`](../backend/app/modules/media/image_enhancement.py#L489-L551),
and [`models/product.py`](../backend/app/modules/catalog/models.py#L141-L159).

## 6. Outbox, messaging, and network resilience

### 6.1 Notification failure during a database transaction

**Implemented.** Order/status changes queue email in the same application database
transaction and a separate worker claims pending rows. Auth-service mail delivery
supports Resend with SMTP fallback. Backend outbox delivery retries up to five
times with a persisted `next_attempt_at` schedule using bounded exponential
delays (15s, 30s, 60s, 120s, then terminal failure) and records the final
failure for manual retry. Claims select only due rows, while stale processing
claims are recoverable. The queue is durable locally; provider availability and
production delivery still require live verification.

See [`outbox_service.py`](../backend/app/modules/notifications/outbox.py#L120-L188),
[`outbox_service.py`](../backend/app/modules/notifications/outbox.py#L229-L268), and
[`mailer.ts`](../auth-service/src/mailer.ts#L122-L142).

## 7. Super Admin inspection and observability

### 7.1 Database inspection safety

**Implemented locally.** Super Admin record inspection uses a registry of allowed
entities, fields, filters, and sort columns. PostgreSQL inspection runs in a
read-only transaction with a two-second statement timeout, and nested sensitive
values are redacted before response serialization.

See [`database_inspector.py`](../backend/app/modules/administration/database_inspector.py#L73-L135),
[`database_inspector.py`](../backend/app/modules/administration/database_inspector.py#L138-L188),
and [`super_admin.py`](../backend/app/modules/administration/router.py#L317-L370).

### 7.2 Log query safety

**Implemented locally; production telemetry remains unverified.** Super Admin
log queries use bounded limits/cursors, validate date and query inputs, query
Loki through `query_range`, and redact sensitive values in returned rows and
exports. This source behavior does not prove that every deployed service emits
correlatable logs or that the production Loki/Vector path contains complete
request-to-worker traces.

See [`super_admin.py`](../backend/app/modules/administration/router.py#L773-L830) and
[`system_logs.py`](../backend/app/modules/administration/system_logs_router.py#L77-L109).

## 8. Status matrix

| Area | Edge case | Status | Current result |
|---|---|---|---|
| Auth | Same-phone registration race | Implemented | `409 ACCOUNT_ALREADY_EXISTS` after database/plugin uniqueness handling |
| Auth | SMS unavailable during registration | Implemented | Cleanup attempt plus `503 OTP_DELIVERY_UNAVAILABLE` |
| Auth | Phone verified, profile abandoned | Implemented | `profile_required` route state |
| Auth | Onboarding double-submit | Implemented | Existing same-identity profile is returned idempotently |
| Auth | Buyer attempts Admin operation | Implemented | Active role and admin MFA checks return `403` |
| Auth | `0094` phone format and strict operator validation | Implemented | Shared and auth-service normalizers support `0094` and enforce `070`–`078` |
| Auth | Legacy mixed-case portal email | Implemented | Onboarding matches legacy email rows with a case-insensitive database expression |
| Orders | Retried submission | Implemented | Idempotency record replays identical payloads; conflict details differ from old wording |
| Orders | Last-stock concurrent checkout | Implemented | Locked product row and `409` on insufficient available stock |
| Orders | Price changed in cart | Implemented | `409 PRICE_CHANGED` with current `priceWarnings` in the error `data` |
| Orders | Product archived in cart | Implemented | `422 PRODUCT_NOT_ACTIVE` with the product ID in error `data` |
| Orders | Illegal state transition | Implemented | `409` and append-only history for valid changes |
| Orders | Rejection reason | Implemented | Trimmed reason must contain at least three non-whitespace characters |
| Admin | Stale product editor | Implemented | `409 PRODUCT_EDIT_CONFLICT` |
| Admin | Abandoned staged upload | Implemented | One-hour default TTL, distinct invalid/expired errors, and cleanup worker |
| Admin | Enhancement worker failure | Implemented | Two-minute lease, retry/backoff, terminal failure, candidate isolation |
| Outbox | Mail provider failure | Implemented | Transactional queue, SMTP fallback, persisted due-time exponential retry, and capped terminal failure |
| Super Admin | Heavy/unsafe record inspection | Implemented locally | Allowlist, read-only transaction, two-second timeout, redaction |
| Production | Deployed schema/provider/routes/telemetry | Not verified | Requires live deployment and browser/provider checks |

## 9. Local verification evidence

Focused checks run against this checkout on 2026-08-15:

- Backend non-integration suite: **168 passed**, **29 integration tests
  deselected**.
- Auth-service typecheck plus full test suite: **37 passed**.
- Shared API-error and phone-normalization checks: **5 passed**. The full shared
  Vitest run is currently blocked by an unrelated Node/jsdom test-environment
  failure where `localStorage` is undefined in existing UI tests.
- Repository build: **passed** for all three frontends, backend compile, auth
  TypeScript, and E2E TypeScript.
- Alembic revision inspection: **021_invoices_and_sms_outbox** is the single
  migration head. Live `alembic check` still requires a PostgreSQL instance;
  none was listening on local port 5432 during this review.

These checks do not replace the following required production gates:

- confirm the deployed Git SHA and migration head;
- inspect the live auth/database schema, including uniqueness constraints;
- verify Docker Compose, Nginx, Cloudflare Tunnel, public health routes, and
  frontend/API origins;
- exercise real SMS, email, RustFS, Gemini, Loki/Vector, and browser flows;
- run integration and E2E tests against the intended deployment.
