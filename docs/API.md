# ALPHA TRADE CENTRE API — OpenAPI Documentation

The backend (`backend/app`) is a FastAPI service. The canonical OpenAPI 3.1
spec is checked in at [docs/openapi.json](./openapi.json) and is generated
straight from the application code, so it cannot drift silently.

FastAPI business endpoints are canonical under `/api/v1`. Existing `/api/*`
application callers remain temporarily supported by a compatibility rewrite;
Better Auth remains separately owned under `/api/auth/*`. The catalog cursor
variant is intentionally retained as the deprecated resource path
`/api/v1/catalog/v2`, not as a global `/api/v2` boundary.

## Viewing the docs

When the backend is running locally (`docker compose up -d` starts it, or
`uvicorn app.main:app` is run from `backend/`):

| Surface | URL |
| --- | --- |
| Swagger UI | `http://localhost:8000/docs` |
| ReDoc | `http://localhost:8000/redoc` |
| Raw OpenAPI JSON | `http://localhost:8000/openapi.json` |

To browse the checked-in spec without starting the server, paste
`docs/openapi.json` into any OpenAPI viewer (e.g. Swagger Editor).

## Regenerating the spec

```bash
PYTHONPATH=backend python scripts/export_openapi.py
```

Re-run this after adding/changing routes and commit the updated
`docs/openapi.json`. The script also enriches FastAPI's auto-generated spec
with per-operation security requirements, tag descriptions, and admin-route
annotations (FastAPI cannot infer these because auth flows through custom
dependencies).

## Authentication

- Tokens are issued by the separate **auth-service** (Better Auth) via email
  or verified Sri Lankan mobile-number sign-in and signed with **EdDSA**.
- The backend verifies tokens against the auth-service JWKS endpoint
  (`AUTH_JWKS_URL`), requiring `sub`, `exp`, `iat`, `iss`, `aud` claims and a
  matching issuer/audience.
- Nginx routes `/api/auth/*` to the auth service before the broader `/api/*`
  location, which routes to FastAPI. Production browser builds use the shared
  same-origin `/api/v1` proxy for business calls so Better Auth cookies and session reads remain on
  the portal origin. The direct `api.<base-domain>` host remains available for
  health, JWKS, and documented API operations.
- Every FastAPI `/api/**` route except the health probes requires
  `Authorization: Bearer <token>`; the token's `sub` must map to an existing
  portal profile.
- Non-active accounts receive `403` with one of
  `ACCOUNT_PENDING_APPROVAL`, `ACCOUNT_SUSPENDED`, `ACCOUNT_DISABLED`.
- **Admin routes** (`/api/admin/**`) additionally require the `admin` role
  and completion of the current session's **Admin email OTP** gate. The auth
  service records this in `mfaVerifiedAt` and emits the compatibility JWT claim
  `mfa: true`; FastAPI retains `ADMIN_MFA_REQUIRED` as the failure code.
  Authenticator TOTP is not the current Admin Console gate.
- **Super Admin routes** (`/api/super-admin/**`) require the `super_admin`
  role and a valid email-OTP `super_admin_elevated` claim
  with a seven-day expiry (`SUPER_ADMIN_ELEVATION_REQUIRED` otherwise).
  Mutations use the same seven-day session elevation and return
  `SUPER_ADMIN_STEP_UP_REQUIRED` after it expires. Mutation bodies
  require `reason` (10–500 characters) and `confirmation`; mismatches return
  `422 CONFIRMATION_MISMATCH`.
  Elevation is obtained via an OTP email flow:
  1. `POST /api/auth/super-admin/request-otp` — sends a 6-digit code
  2. `POST /api/auth/super-admin/verify-otp` — verifies code, returns elevated session JWT

Admin session verification is likewise email based:

1. `POST /api/auth/admin/request-otp` — sends a 6-digit code to the active Admin
2. `POST /api/auth/admin/verify-otp` — consumes the code and stamps the current session

## Endpoint inventory

### Log and trace APIs

All AI coding agents and operators should use these endpoints for reproducible log inspection:

- `GET /api/super-admin/logs` — query Loki by optional `service`, `level`, `q` (full-text filter), and optional `from`/`to` timestamps.  
- `GET /api/super-admin/logs/sources` — discover available `service` labels currently indexed by Loki.
- `GET /api/super-admin/logs/export` — export a matching log slice as CSV/JSON.
- `GET /api/v1/system/logs/{correlation_id}` — direct single-request trace for a specific correlation/request id.

All four endpoints are limited to Super Admin operators with valid elevated sessions and return request IDs in response headers (`x-correlation-id`, `x-request-id`).  
The responses are sanitized: phone numbers, tokens, OTPs, and session-like values are redacted when possible.

For direct Loki investigations outside the app stack:

```bash
curl "http://127.0.0.1:3100/loki/api/v1/query_range?query=<urlencoded-loki-query>&limit=200"
```

Grafana is available on `http://127.0.0.1:3001` when run with `--profile observability`; Loki listens on `127.0.0.1:3100`. Production keeps both loopback-only and requires an explicit `GRAFANA_ADMIN_PASSWORD`; use SSH tunnelling or authenticated Super Admin APIs for remote access.

### System (public)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Compatibility process-liveness check |
| GET | `/api/health/live` | Liveness (process up, no dependency checks) |
| GET | `/api/health/ready` | Readiness (PostgreSQL + auth-service usable) |

### Users & onboarding

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/users/me` | Current user profile, including `language_preference` (`en`, `ta`, or `si`; defaults to `en`) |
| GET | `/api/v1/users/active` | Whether the current account is active |
| PATCH | `/api/v1/users/me/profile` | Update own non-identity profile fields; mobile changes require auth-service OTP verification |
| GET | `/api/v1/onboarding/status` | Onboarding state for the current identity |
| POST | `/api/v1/onboarding/profile` | Submit business onboarding profile after mobile verification; phone is copied from trusted JWT claims and the Province → District → City hierarchy is validated |

### Portal & catalog

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/portal` | Aggregated payload (products with safe stock fields, `images[]`, active `categories`, orders, retention, stats, unread notification count); admin-only sections populated for admins |
| GET | `/api/v1/catalog` | Active product list (paginated); each product includes ordered `images[]`, legacy `image`, and buyer-safe stock visibility |
| GET | `/api/v1/catalog/v2` | Cursor-paginated catalog (default 24, max 100) with `sku`, facets, pg_trgm substring search, stable ordered preferred images, approved enhancements when available, and legacy-image fallback |
| GET | `/api/v1/catalog/categories` | Active configurable product categories |
| GET | `/api/v1/catalog/{product_id}` | Single product with ordered `images[]`, legacy `image`, and buyer-safe stock visibility |

### Orders (buyer)

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/v1/orders` | Place an order (idempotency-key aware) |
| GET | `/api/v1/orders` | Own order history |
| GET | `/api/v1/orders/{order_number}` | Single order detail |
| POST | `/api/v1/orders/{order_number}/cancel` | Cancel own `submitted` order before admin approval; requires a reason, releases reserved stock, and notifies admins |
| GET | `/api/v1/orders/{order_number}/invoice` | View or download an existing generated PDF invoice; the owning buyer has persistent authenticated access, including after cancellation, while `?token=` links expire after 7 days |
| GET | `/api/v1/invoices/{token}` | Direct time-limited (7-day, configured-secret-signed) inline PDF view from SMS/email links; legacy `/invoices/{token}` buyer-domain links redirect here |

### Admin

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/admin/buyers` | List buyers with status |
| PATCH | `/api/v1/admin/buyers/{buyer_id}/status` | Approve / suspend a buyer |
| POST | `/api/v1/admin/catalog` | Catalog sync |
| PUT | `/api/v1/admin/catalog` | Replace catalog in the legacy bulk-sync contract |
| GET | `/api/v1/admin/orders` | All orders |
| GET | `/api/v1/admin/orders/{order_id}` | Order detail with adjustment audit records |
| POST | `/api/v1/admin/orders/{order_id}/approve` | Approve a pending order; generates the PDF invoice, links it to the media library, and queues a Text.lk SMS with a 7-day download link |
| POST | `/api/v1/admin/orders/{order_id}/reject` | Reject a pending order with a structured `reason_code` (`out_of_stock`, `customer_request`, `quality_issue`, `pricing_discrepancy`, `discontinued`, `logistics_limit`, `other`) plus optional `custom_reason` |
| POST | `/api/v1/admin/orders/{order_id}/alter` | Modify order items (quantity reduction / removal only) with mandatory structured `reason_code` and `custom_reason`; removing all items auto-rejects with a reason and preserves the full audit snapshot |
| PATCH | `/api/v1/admin/orders/{order_id}/status` | Advance fulfilment state |
| PUT | `/api/v1/admin/orders/{order_id}/items` | Replace order line items |
| POST | `/api/v1/admin/orders/{order_id}/shipment` | Record shipment |
| POST | `/api/v1/admin/products` | Create product; pack size and stock are optional (stock defaults to 0) |
| GET | `/api/v1/admin/products` | Paginated products with search, category, stock, and active/archive filters (fixed maximum 10 rows) |
| GET | `/api/v1/admin/products/sku-availability` | Debounced SKU uniqueness check; the database constraint remains authoritative |
| GET | `/api/v1/admin/products/{product_id}` | Authoritative Admin product detail including exact stock, buyer visibility, inactive products, description, operational metadata, ordered images, enhancement state, and update version |
| PATCH | `/api/v1/admin/products/{product_id}` | Partial product update including the editable description and `show_stock_to_buyers`; pack size may be cleared |
| PUT | `/api/v1/admin/products/{product_id}` | Full product replacement |
| PATCH | `/api/v1/admin/products/{product_id}/status` | Audited archive/restore; archival requires a reason |
| POST | `/api/v1/admin/products/bulk-upsert` | Spreadsheet bulk import |
| GET | `/api/v1/admin/categories` | List configurable product categories |
| POST | `/api/v1/admin/categories` | Create a configurable product category |
| PATCH | `/api/v1/admin/categories/{category_id}` | Rename, reorder, enable, or disable a category |
| POST | `/api/v1/admin/upload/product-images` | Upload 1–12 product images (`files` multipart fields, 5 MB each) |
| POST | `/api/v1/admin/upload/product-image` | Compatibility upload route for a single image (use the plural route for new clients) |
| POST | `/api/v1/admin/upload/product-images/release` | Cancel administrator-owned pending staged uploads |
| POST | `/api/v1/admin/products/{product_id}/image-enhancements` | Manually queue selected original images for asynchronous enhancement |
| GET | `/api/v1/admin/products/{product_id}/image-enhancements` | Read original, approved, and candidate URLs plus processing/review state |
| POST | `/api/v1/admin/products/{product_id}/image-enhancements/review` | Atomically approve or reject selected pending candidates |

### Admin media library

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/admin/media` | Paginated media library with search, MIME filtering, and sorting |
| POST | `/api/admin/media/upload` | Upload up to 20 validated JPEG, PNG, WebP, or AVIF assets |
| GET | `/api/admin/media/{id}` | Read metadata, enhancement state, and catalog usage |
| PATCH | `/api/admin/media/{id}` | Update title and alternative text |
| DELETE | `/api/admin/media/{id}` | Delete an unused asset and purge stored objects |
| POST | `/api/admin/media/{id}/enhance` | Queue a durable Gemini enhancement job (HTTP 202) |
| POST | `/api/admin/media/{id}/enhance/apply` | Approve a ready candidate or revert it while retaining the original |
| POST | `/api/admin/media/sync` | Synchronize catalog product images into the centralized media library |

The dedicated worker processes `media_asset_jobs`; the Admin gallery polls
queued/processing assets and leaves the original active until explicit approval.
Assets referenced by `product_images` cannot be deleted.

### Notifications

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/notifications` | Notifications for the current user, including unread count |
| PATCH | `/api/v1/notifications/{notification_id}/read` | Mark one as read |

### Auth — Super Admin OTP (auth-service)

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/auth/super-admin/request-otp` | Request OTP email (requires an active Super Admin session) |
| POST | `/api/auth/super-admin/verify-otp` | Verify OTP, returns an elevated session valid for seven days |

### Auth — Admin email OTP (auth-service)

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/auth/admin/request-otp` | Request a session-bound Admin email OTP (active Admin session required) |
| POST | `/api/auth/admin/verify-otp` | Verify the Admin email OTP and stamp `mfaVerifiedAt` on the current session |

### Auth — Buyer mobile (auth-service)

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/auth/buyer/register` | Create a buyer credential account and send one verification OTP by SMS and, when supplied, email |
| POST | `/api/auth/phone-number/send-otp` | Send or resend the mobile verification code by SMS and the registered real email when available |
| POST | `/api/auth/phone-number/verify` | Verify ownership; optionally update an authenticated buyer's number |
| POST | `/api/auth/sign-in/phone-number` | Sign in with verified mobile number and password |
| POST | `/api/auth/phone-number/request-password-reset` | Send a password-recovery SMS OTP without account enumeration |
| POST | `/api/auth/phone-number/reset-password` | Consume the SMS OTP and set a new password |
| POST | `/api/auth/request-password-reset` | Send an email recovery link only when the real contact email is verified |
| POST | `/api/auth/buyer/add-email` | Send a verification link for an active phone-verified buyer to add a real email |
| POST/GET | `/api/auth/verify-email` | Confirm an add-email verification token; GET redirects to the buyer portal |

`POST /api/auth/buyer/register` keeps its success response as
`{ otpRequired: true, maskedPhoneNumber, expiresIn }`. SMS and optional email
delivery run concurrently, but Text.lk SMS acceptance is mandatory; email is a
supplemental copy and cannot satisfy delivery by itself. The shared
OTP verifies only the phone number; email sign-in remains unavailable until the
separate Better Auth email-verification link is used. If SMS delivery fails,
the newly created identity, credential records, and OTP
row are rolled back and the route returns `503` with
`{ "error": "OTP_DELIVERY_UNAVAILABLE" }`. Existing identities are never
removed by this cleanup and continue to return `409 ACCOUNT_ALREADY_EXISTS`.
Password-recovery and later phone-change OTPs remain SMS-only.

### Super Admin (backend)

All `/api/super-admin/*` routes require the `super_admin` role and a valid seven-day email-OTP elevation. Mutations retain reason and server-validated typed confirmation requirements, but do not request another OTP during that authenticated session window.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/super-admin/users` | List users with search, status filter, pagination |
| PATCH | `/api/super-admin/users/{user_id}/status` | Change user status (active/suspended/disabled) |
| POST | `/api/super-admin/users/{user_id}/mfa-reset` | Reset a user's MFA (revokes sessions) |
| POST | `/api/super-admin/users/{user_id}/password-reset` | Send a one-time password-reset link and revoke sessions |
| POST | `/api/super-admin/users/{user_id}/sessions/revoke` | Revoke all sessions for a user |
| PATCH | `/api/super-admin/users/{user_id}/role` | Promote active Admin to Super Admin or demote Super Admin to Admin |
| POST | `/api/super-admin/users/bulk-status` | Bulk status change (up to 100 users) |
| GET | `/api/super-admin/orders` | List approved/rejected orders eligible for override, including impact preview |
| POST | `/api/super-admin/orders/{order_id}/override-decision` | Override an approved decision to rejected or a rejected decision to approved |
| GET | `/api/super-admin/settings` | Get runtime system settings |
| PATCH | `/api/super-admin/settings` | Update runtime system settings |
| GET | `/api/admin/business-content` | Read the approved customer-facing delivery, payment, warehouse, and finance content |
| PATCH | `/api/admin/business-content` | Update customer-facing business content, including promotional banner settings (`promo_banner_url`, `promo_banner_link_url`, `campaign_type`, `promo_banner_active`); requires an audited reason (10–500 characters) |
| POST | `/api/admin/business-content/broadcast` | Broadcast the active promotional campaign via an unread in-app notification for every active buyer, SMS (mandatory, Text.lk, buyers with a phone), and email (supplemental, verified-email buyers only); requires `promo_banner_active` and a `promo_banner_url` (409 otherwise); returns `{notifications_created, sms_queued, emails_queued}` and audits `admin_promo_broadcast` |
| GET | `/api/business-content` | Read the explicitly allowlisted customer-facing business content projection (no private/runtime secrets) |
| GET/PATCH | `/api/admin/business-content` | Read/update the audited customer-facing settings, including support mobile visibility and number |
| GET | `/api/super-admin/database/entities` | List the fixed registry of inspectable operational entities, fields, filters, sorting, and domain actions |
| GET | `/api/super-admin/database/entities/{entity}/records` | Read a bounded, filtered, sorted, redacted page of operational records; no mutation methods are exposed |
| GET | `/api/super-admin/logs/sources` | List Loki service labels available to the live-log console |
| GET | `/api/super-admin/logs` | Query redacted Loki entries by service, level, text, time window, and incremental cursor |
| GET | `/api/super-admin/logs/export` | Export the same bounded redacted log query as CSV or JSON |
| GET | `/api/super-admin/audit-logs` | Combined audit logs filtered by source, event, actor, target, and date |
| GET | `/api/super-admin/audit-logs/export` | Stream the same filtered logs as formula-safe CSV (50,000-row cap) |
| GET | `/api/super-admin/system/health` | Independent database, auth-service, object-storage, outbox, and image-worker diagnostics |
| GET | `/api/super-admin/image-enhancements/usage` | View bounded AI enhancement job/provider-attempt totals and daily activity for the current month or a supplied UTC date range (maximum 367 days) |
| GET | `/api/v1/super-admin/communications/usage` | View successful provider-accepted Email and SMS delivery totals for a custom date range or month filter |
| GET | `/api/v1/super-admin/cockpit/summary` | Read the protected Super Admin cockpit summary: period-scoped buyer, commercial-order, catalog/inventory, communication-ledger, queue, health, security, and bounded activity metrics |
| POST | `/api/super-admin/maintenance/outbox/retry` | Retry failed outbox email entries |
| POST | `/api/super-admin/image-enhancements/reprocess` | Queue up to 100 products for forced image reprocessing with a reason |

`/api/v1/super-admin/cockpit/summary` accepts either `month=YYYY-MM` or the
inclusive UTC pair `date_from=YYYY-MM-DD&date_to=YYYY-MM-DD`. The default is the
current UTC month through today; conflicting or one-sided filters return `422`,
and ranges longer than 366 inclusive days are rejected. The response is a
bounded read model rather than a raw table dump. Commercial order value uses
`submitted`, `approved`, `processing`, `dispatched`, and `delivered` only;
`rejected` and `cancelled` are reported in the status breakdown but excluded
from gross and average value.

The cockpit order average is the selected-period average of commercial orders;
`grossOrderValue` remains the all-time commercial total, while
`periodGrossOrderValue`, `duringPeriod`, and `createdToday` are period-scoped.
The operations read model includes email/SMS, image-enhancement, media, and
staged product-upload queues where those persisted queues exist. `queueHealth`
describes queue configuration only; it is not a worker-heartbeat claim.
Health exposes `healthy`, `degraded`, or `critical` based on dependency state
and meaningful failed queues, plus bounded recent Loki error/warning counts.

The cockpit intentionally does not claim worker heartbeats, aged-image SLAs,
retention/churn analytics, recipient-level communication history, or
pre-ledger communication totals. Those require authoritative source data or
thresholds that are not currently persisted; the response reports only the
bounded signals described above.

Cockpit source map: buyer totals and registrations come from `portal_users`;
order counts/status/value/recent orders come from `orders`; inventory comes
from `products` (`stock - reserved_stock`) and runtime `enable_inventory`;
accepted communications come only from `communication_delivery_events`; queue
state comes from `email_outbox`, `sms_outbox`, `product_image_jobs`,
`media_asset_jobs`, and `staged_product_uploads`; security aggregates use
`auth_audit_logs`, `auth_sessions`, `portal_users`, and `audit_events`; health
uses bounded dependency probes and Loki readiness/query results.

Communication totals come from `communication_delivery_events`, written only
after the centralized auth-service provider accepts an email or SMS. The
ledger has a unique delivery key so outbox retries cannot double-count. A
ledger write failure does not turn a provider-successful delivery into an
outbox failure, and the ledger stores no recipient, message, OTP, token, or
credential data. The older `/communications/usage` route remains as a
compatibility view during migration and falls back to historical audit rows
only when no ledger rows exist for the requested period.

The database endpoints are intentionally not a general SQL or CRUD interface.
The service exposes a fixed SQLAlchemy entity registry, validates all
search/filter/sort fields against that registry, defaults record pages to 25
items (maximum 100), executes PostgreSQL reads in a read-only transaction with
a two-second statement timeout, truncates oversized values, and recursively
redacts secret-like fields. Auth/session/OTP/JWK/idempotency internals and hard
deletes are not exposed; supported changes link operators to existing validated
domain workflows instead. Entity and record queries append an audit event.

The log endpoints proxy Loki without exposing LogQL. `GET /logs` accepts
allowlisted service and level filters, `q`, `from`, `to`, and a bounded `limit`;
its timestamp cursor supports five-second incremental polling while page-based
pagination beyond page 1 is rejected. Results and exports are redacted and
bounded, initial operator queries are audited, and
`GET /api/v1/system/logs/{correlation_id}` reconstructs one request trace with
ordered bounds and a non-negative duration.

The image-enhancement usage endpoint combines product-image and Media Gallery
queue jobs. It reports requested jobs, persisted provider attempts, completed
and failed jobs, queued/processing counts, a status breakdown, and daily
activity. `date_from` and `date_to` are inclusive ISO dates; omitted values
default to the current UTC month. The endpoint is read-only and records access
in the Super Admin audit trail.

## Notes

- Authentication and business emails are rendered and sent by the auth
  service. Production currently uses the Resend HTTPS API; SMTP is a supported
  fallback selected with `MAIL_PROVIDER`. The same 19 branded English
  templates provide embedded-logo HTML and plain-text parity, with available
  decision reasons, order references, and status context. Provider secrets are
  deployment-only.
- The backend schema head is `025_reliability_invariants`. Migration 013 adds
  administrator-owned staged upload lifecycle records; migration 014 adds the
  product update timestamp used to reject stale concurrent edits; migration 015
  adds correlation fields used by the transactional outbox and trace logging;
  migration 016 adds the editable product description; migration 017 adds
  outbox processing-state tracking; migration 018 adds the outbox retry
  schedule; migration 019 normalizes portal identity fields (case-insensitive
  email and nullable unique phone indexes); migration 020 adds the centralized
  media library and durable media-enhancement queue; migration 021 adds order
  invoice metadata (`invoice_url`, `invoice_asset_id`, `invoice_generated_at`)
  and the Text.lk `sms_outbox` delivery queue; migration 022 adds buyer billing
  address fields (`province`, `city`, `street_address`) captured during
  onboarding; migration 023 adds buyer stock visibility, append-only order-item
  adjustment audit records, and the PostgreSQL pg_trgm catalog search index.
- Admin products use strict `POST /api/admin/products`, paginated
  `GET /api/admin/products`, detail and SKU-availability reads, and audited
  archive/restore through `PATCH /api/admin/products/{id}/status`. Uploads are
  decoded and validated server-side, return both compatibility URLs and staged
  IDs, and can be released with
  `POST /api/admin/upload/product-images/release`.
- `/api/health` and `/api/health/live` are process-liveness probes.
  `/api/health/ready` checks PostgreSQL and the auth service and returns `503`
  when either dependency is unavailable; Docker, Nginx `/health`, deployment,
  and acceptance checks use readiness.
- The order lifecycle (`submitted → approved/rejected → processing → dispatched →
  delivered`, plus buyer `submitted → cancelled` before approval), idempotency
  keys, invoice generation, and reservation expiry are described
  in [PROJECT_FEATURES.md](./PROJECT_FEATURES.md).
- Deployment endpoints and environment variables are covered in
  [PRODUCTION_DEPLOYMENT.md](./PRODUCTION_DEPLOYMENT.md).

### Pagination limits

Offset-paginated Admin buyer, Admin product, Admin order, and buyer order
lists are fixed at 10 items per page. The Admin and Super Admin SPAs preserve
page and applicable filters in the URL and return `items`, `page`, `limit`,
`totalCount`, and `nextPage` metadata. Catalog V2 remains a cursor-paginated
buyer catalog with a default page size of 24 and `nextCursor`/`hasMore` fields;
it is intentionally optimized for the responsive product grid rather than the
10-row administrative tables. Super Admin database records default to 25 and
logs use bounded cursor queries for live polling and export.
