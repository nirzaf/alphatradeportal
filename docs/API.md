# ALPHA TRADE CENTRE API — OpenAPI Documentation

Use this document for the human-readable HTTP contract: routes, auth requirements,
status and error envelope, and pagination semantics. It does not define business
rules or state transitions ([Business lifecycles](./BUSINESS_LIFECYCLES.md)), and
the generated [`openapi.json`](./openapi.json) outranks this prose wherever they
disagree.

> Documentation map: [README](./README.md)

The backend (`backend/app`) is a FastAPI service. The canonical OpenAPI 3.1
spec is checked in at [docs/openapi.json](./openapi.json) and is generated
from the application code. Route changes must regenerate and commit that file;
the current CI contract check generates TypeScript from the checked-in JSON and
does not by itself prove that the JSON was regenerated from the running app.

FastAPI business endpoints are canonical under `/api/v1`. Existing `/api/*`
application callers remain temporarily supported by a compatibility rewrite;
Better Auth remains separately owned under `/api/auth/*`. The catalog cursor
endpoint is intentionally retained at the canonical resource path
`/api/v1/catalog/v2`, not as a global `/api/v2` boundary. The older offset
`/api/v1/catalog` route is deprecated for compatibility.

## Viewing the docs

### Buyer-feature concurrency and confirmation contracts

- Draft PUT requires `{items, expectedVersion}`; DELETE requires `?expectedVersion=N`.
  Both mutations return the authoritative versioned snapshot, including normalization notices.
  A missing draft starts at version zero. Every mutation, including checkout's atomic clear,
  increments the retained row version. Stale mutations return `409 DRAFT_VERSION_CONFLICT`.
  GET/PUT return normalization `notices` with product ID, requested and accepted quantities.
- Orders accept `deliveredOnly=true` for reorder candidates. New checkout requests reject
  requested delivery dates before today in `Asia/Colombo`; successful replay is checked first.
- Buyer/Admin claim lists accept `beforeId`, `limit` (default 20, maximum 100), `status`, and
  `orderNumber`. Results are descending by immutable claim ID; use the final ID as the next
  cursor. A short or empty page is terminal.
- Campaign broadcast requires `expectedAudienceCount` from preview. Recipient IDs are
  snapshotted for filtered and all-active campaigns; a changed count returns
  `409 CAMPAIGN_AUDIENCE_CHANGED` without persisting a job. Preview uses SQL aggregation.
- Stock subscriptions notify once, then become inactive. POST explicitly rearms an
  unavailable product; DELETE cancels. Account/channel eligibility is rechecked by the worker.

When the backend is running locally (`docker compose up -d` starts it, or
`uvicorn app.main:app` is run from `backend/`):

| Surface          | URL                                  |
| ---------------- | ------------------------------------ |
| Swagger UI       | `http://localhost:8000/docs`         |
| ReDoc            | `http://localhost:8000/redoc`        |
| Raw OpenAPI JSON | `http://localhost:8000/openapi.json` |

To browse the checked-in spec without starting the server, paste
`docs/openapi.json` into any OpenAPI viewer (e.g. Swagger Editor).

## Regenerating the spec

```bash
PYTHONPATH=backend python3 scripts/export_openapi.py
```

Re-run this after adding/changing routes and commit the updated
`docs/openapi.json`. The script also enriches FastAPI's auto-generated spec
with per-operation security requirements, tag descriptions, and admin-route
annotations (FastAPI cannot infer these because auth flows through custom
dependencies).

## Authentication

Explicit Super Admin support impersonation uses `POST /api/auth/support/start`,
`POST /api/auth/support/exchange`, and `POST /api/auth/support/end`. Start accepts
`targetUserId`, `portal` (`buyer`/`admin`), an optional `targetRole` (currently
only `catalog_staff` with `portal: "admin"`), and an optional `reason` (10–500
characters; defaults to `Super Admin support access`). When `targetRole` is
omitted, the target role must match the portal as before. No typed confirmation
is required; it returns `{code, portal, expiresIn: 60}` with Catalog Staff
mapped to the Admin portal. Invalid role/portal pairs return
`INVALID_SUPPORT_REQUEST`; unavailable or unlinked targets return
`SUPPORT_TARGET_UNAVAILABLE`. Exchange
accepts `{code, portal}` and returns `{token}`. End takes the support bearer
and returns `{ok: true}`. These Hono routes are not in FastAPI OpenAPI.
See [Portal access](./PORTAL_ACCESS.md) for fresh-elevation/origin requirements,
one-use handoff, tab isolation, live revocation, and audit semantics.
The Catalog Staff bearer carries `support_role: "catalog_staff"`, a compatible
`mfa: true` claim, and no target `session_id`; a live Super Admin grant permits
only existing CatalogManager capabilities. Normal Catalog Staff still requires
its own email-OTP session. Buyer support never accepts the Catalog Staff role.

- Tokens are issued by the separate **auth-service** (Better Auth) via email
  or verified Sri Lankan mobile-number sign-in and signed with **EdDSA**.
- The backend verifies tokens against the auth-service JWKS endpoint
  (`AUTH_JWKS_URL`), requiring `sub`, `exp`, `iat`, `iss`, `aud` claims and a
  matching issuer/audience.
- Nginx routes auth requests to the auth service before business requests are
  routed to FastAPI. Production browser builds use the shared
  same-origin `/api/v1` proxy for business calls so Better Auth cookies and
  session reads remain on the portal origin. The direct `api.<base-domain>`
  host remains available for health, JWKS, and documented API operations.
- Most FastAPI routes require `Authorization: Bearer <token>` and map the
  token's `sub` to a portal profile. The deliberate exceptions are health
  probes, `GET /api/v1/business-content`, and the signed-token invoice route
  `GET /api/v1/invoices/{token}`. The bearer invoice route
  `GET /api/v1/orders/{order_number}/invoice` accepts an active owning Buyer,
  an active Admin whose session passed email OTP, an active elevated Super
  Admin, or a valid signed query token. Catalog Staff and Buyer support-session
  bearer identities are denied; the signed-token contract is unchanged. Signed
  invoice tokens are bearer credentials: Nginx access logs, backend request and
  Uvicorn access logs, and the Vector pipeline record these routes with the
  token replaced by `[redacted]`.
- The checked-in OpenAPI security annotations are generated by a repository
  enrichment script. Treat the route dependencies and the exceptions above as
  authoritative if an operation-level security annotation has not yet caught
  up with those mixed/public authentication modes.
- Non-active accounts receive `403` with one of
  `ACCOUNT_PENDING_APPROVAL`, `ACCOUNT_REJECTED`, `ACCOUNT_SUSPENDED`,
  `ACCOUNT_DISABLED`.
- **Admin routes** (`/api/v1/admin/**`) additionally require the `admin` role
  (or `super_admin`) and completion of the current session's **Admin email OTP** gate where applicable. The auth
  service records this in `mfaVerifiedAt` and emits the compatibility JWT claim
  `mfa: true`; FastAPI retains `ADMIN_MFA_REQUIRED` as the failure code.
  On every Admin request FastAPI also confirms that the token's OTP-verified
  `auth_sessions` row is still live, exactly as for Catalog Staff, so signing
  out or revoking the session ends access before the ten-minute JWT expires
  (`401 STAFF_SESSION_REVOKED`, or `STAFF_SESSION_REQUIRED` for a token with no
  session). A verified Super Admin support grant replaces that session proof.
  Authenticator TOTP is not the current Admin Console gate: Better Auth's
  `/api/auth/two-factor/*` enrolment and management endpoints return `404`, and
  only accounts enrolled earlier may still finish a sign-in through
  `verify-totp` or `verify-backup-code`.
- **Super Admin routes** (`/api/v1/super-admin/**`) require the `super_admin`
  role and a valid email-OTP `super_admin_elevated` claim
  with a seven-day expiry (`SUPER_ADMIN_ELEVATION_REQUIRED` otherwise).
  The token's `auth_sessions` row must also still be live with a Super Admin
  email OTP verified inside that window, so sign-out or session revocation
  ends access before the ten-minute JWT expires (`401 STAFF_SESSION_REVOKED`,
  or `STAFF_SESSION_REQUIRED` for a token with no session).
  Mutations additionally require a fresh 15-minute step-up timestamp. Missing, expired, or
  insufficiently fresh elevation fails with the corresponding
  `SUPER_ADMIN_ELEVATION_REQUIRED`, `SUPER_ADMIN_ELEVATION_EXPIRED`, or
  `SUPER_ADMIN_STEP_UP_REQUIRED` code. Existing privileged user-management mutation bodies require `reason`
  (10–500 characters) and `confirmation`; mismatches return
  `422 CONFIRMATION_MISMATCH`.
  Elevation is obtained via an OTP email flow. After successful Super Admin
  credentials, the portal requests the code automatically; its destination is
  the server-only `SUPER_ADMIN_OTP_EMAIL` mailbox and is not shown in the UI:
  1. `POST /api/auth/super-admin/request-otp` — sends a 6-digit code
  2. `POST /api/auth/super-admin/verify-otp` — verifies code, returns elevated session JWT

Admin session verification is likewise email based:

1. `POST /api/auth/admin/request-otp` — sends a 6-digit code to the active Admin
2. `POST /api/auth/admin/verify-otp` — consumes the code and stamps the current session

Admin/Catalog Staff and Super Admin codes are bound to distinct purposes and
the issuing session; they cannot satisfy each other's verification routes.
Successful verification consumes the challenge and records the corresponding
session verification plus success audit atomically. Verification also checks
the current active portal role and session. Wrong-code attempts are counted on
the purpose-matched challenge, and a consumed challenge cannot be reused.

`POST /api/v1/onboarding/profile` may attach an existing legacy Buyer profile
only when the auth identity has a verified real email matching an unlinked
Buyer profile. Unverified email, another role, or an already-linked profile
returns `409 PROFILE_IDENTITY_CONFLICT`; no role, status, or credentials are
changed by this self-service attachment. The current subject's existing profile
remains idempotent.

## Group 1 access and security APIs (verified locally)

The following routes are implemented through `administration/access_router.py`,
`staff_router.py` and `user_security_router.py`. Final generated contracts,
phase/full CI, real PostgreSQL and browser journeys passed on application
`f28870ef9388`; final source `b22df2c67492` adds only the independently verified
rollback test. This is local verification, not deployment.
[Access control](./ACCESS_CONTROL.md) owns finite keys/defaults, delegation,
G1-001–060 and open acceptance evidence.

Normal bearer tokens require an owned, live, unexpired auth-session row newer
than `sessions_valid_after` where a cutoff exists, including Buyer/profile-less
identities. Normal binding uses `SESSION_REQUIRED` / `SESSION_REVOKED`, retaining
staff variants when the verified identity carries a recognized staff-role hint;
independent staff proof checks also retain `STAFF_SESSION_REQUIRED` /
`STAFF_SESSION_REVOKED`. The Catalog Staff browser journey specifically verifies
HTTP 401 `SESSION_REVOKED` for its old JWT. A display role alone does not determine
the error family. Support uses its separate validated grant chain, cannot call
security/session/activity administration, and receives target business access
without security grants/override details.

| Method    | Path (all under `/api/v1`)                                  | Authorization / contract                                                                       |
| --------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| GET       | `/users/me/access`                                          | Current profile; effective access, role/version, exceptions, restrictions and `as_of`          |
| GET       | `/users/me/security`                                        | Own live normal identity; safe summary, including profile-less onboarding                      |
| GET       | `/users/me/sessions`                                        | Own live normal identity; paginated safe session DTO                                           |
| POST      | `/users/me/sessions/revoke-others`                          | Own sessions; preserve current session                                                         |
| POST      | `/users/me/sessions/{session_id}/revoke`                    | Owned non-secret session ID; current-session result explicit                                   |
| GET       | `/users/me/activity`                                        | Own profile required; profile-less returns `PORTAL_PROFILE_REQUIRED`                           |
| GET       | `/super-admin/access/permissions`                           | Elevated Super Admin; registry version, keys, personas, prerequisites and new-capability flags |
| GET/POST  | `/super-admin/access/roles`                                 | Elevated read; recent step-up create                                                           |
| GET/PATCH | `/super-admin/access/roles/{role_id}`                       | Elevated read; recent step-up versioned edit                                                   |
| POST      | `/super-admin/access/roles/{role_id}/archive`               | Recent step-up; reject system/assigned roles                                                   |
| GET/PUT   | `/super-admin/users/{user_id}/access`                       | Elevated read; recent step-up replace ordinary staff access                                    |
| GET       | `/super-admin/users/{user_id}/security`                     | Elevated targeted profile summary                                                              |
| GET       | `/super-admin/users/{user_id}/sessions`                     | Elevated targeted safe session list                                                            |
| POST      | `/super-admin/users/{user_id}/sessions/{session_id}/revoke` | Recent step-up, reason, operation ID and confirmation                                          |
| GET       | `/super-admin/users/{user_id}/activity`                     | Elevated scoped security events                                                                |
| GET       | `/admin/staff/access-roles`                                 | `staff.manage`; delegation-filtered Catalog Staff templates                                    |
| GET/PUT   | `/admin/staff/{staff_id}/access`                            | `staff.manage`; write additionally requires recent OTP and delegation checks                   |
| POST      | `/admin/staff/{staff_id}/lifecycle`                         | `staff.manage`, recent OTP, reason and expected version                                        |
| GET       | `/admin/staff/{staff_id}/security`                          | `staff.read`; independent session/activity grants filter fields at the server                  |
| GET       | `/admin/staff/{staff_id}/sessions`                          | `staff.sessions.read`                                                                          |
| POST      | `/admin/staff/{staff_id}/sessions/{session_id}/revoke`      | `staff.sessions.revoke`, recent OTP, reason and operation ID                                   |
| GET       | `/admin/staff/{staff_id}/activity`                          | `staff.audit.read`; scoped allowlisted events                                                  |

Recent Admin OTP means verification within 15 minutes; stale verification returns
`403 ADMIN_STEP_UP_REQUIRED`. It strengthens new sensitive security actions,
not every ordinary business request. Super Admin retains its existing elevation
and step-up errors. Staff-target endpoints reject non-Catalog-Staff targets and
support impersonation. Role-definition writes remain Super Admin only.

New role/policy commands forbid unknown JSON fields. Names are trimmed 1–80,
descriptions at most 300, reasons 10–500. `expected_version` is a positive strict
integer; stale writes return `409 ACCESS_VERSION_CONFLICT`. Role creation accepts
`name`, `base_role` (`admin`/`catalog_staff`), `description`, `permissions`, `reason`.
PATCH changes provided fields; null name/permissions and empty updates are invalid.
Access PUT requires `access_role_id`, full `overrides` array, `expected_version`
and reason. Empty overrides removes all prior exceptions. Unknown/duplicate keys,
ceiling or prerequisite violations return `422 INVALID_PERMISSION_SET`.

Role errors include `404 ACCESS_ROLE_NOT_FOUND`, `409 ACCESS_ROLE_NAME_EXISTS`,
`ACCESS_ROLE_IN_USE` / `ACCESS_ROLE_ARCHIVED`, and
`422 SYSTEM_ACCESS_ROLE_IMMUTABLE`. Delegation failures use
`403 DELEGATION_NOT_ALLOWED`; invalid stored policy denies staff access with
`ACCESS_POLICY_INVALID`, and unavailable policy loading uses
`503 ACCESS_POLICY_UNAVAILABLE`. Unclassified method/path requests use
`503 ACCESS_ROUTE_UNCLASSIFIED`. Preserve the existing safe error envelope and
request/correlation IDs.

Self-session commands require UUID `operation_id` and may use the default
self-service reason. Target commands require a reason; Super Admin target revoke
also requires confirmation (`USER <portal id>` or the target email). The auth
owner records the original command snapshot/receipt; a reused operation ID with
different intent returns `SESSION_OPERATION_CONFLICT`. Do not automatically
retry a bulk revoke using a new ID/cutoff after an unknown result.
`SessionActionOut` contains `outcome`, `revoked_count`, `current_session_revoked`,
`cutoff`, `operation_id`; its outcome vocabulary is `success`, `cleanup_pending`,
`unknown`. Transport or malformed-response failures return
`503 AUTH_SESSION_OUTCOME_UNCONFIRMED` for writes or `AUTH_SESSION_UNAVAILABLE`
for reads; neither proves no remote effects occurred.

Session lists return `{items,total,active_session_count,as_of,page,limit}` with
25 default / 100 maximum. Rows contain only `id`, `created_at`, `expires_at`,
`is_current`, `portal_access_valid`, `verification_state` and `device_label`.
IDs are not session cookie tokens. Counts exclude expired/cutoff-invalid sessions;
portal eligibility and OTP/elevation are separate fields, not online presence.

`UserSecurityOut` has nullable `id`, `name`, `email`, `portal_role`, `status` and
`access` for a profile-less own identity. It never fabricates a portal ID. It
includes `last_active_at`, nullable `active_session_count`, nullable
`audited_actions_30d`, `as_of`, and `sessions_availability` /
`activity_availability` (`available`, `not_authorized`, `unavailable`). A default
Admin may see staff profile data without session/activity counts. A failed
session read is unavailable, not zero. Activity lists contain bounded event ID,
source, outcome, timestamp, actor/target IDs and redacted reason, excluding raw
previous/new audit payloads; recorded-action counts are actor-based allowlisted
30-day business events and distinct from target security history.
`BUSINESS_ACTIONS` is matched to current emitted writer events, including
`media_asset_updated`, `media_assets_uploaded`, `product_archived`,
`product_restored` and `admin_business_content_changed`; arbitrary event aliases
and auth security/notification receipts do not inflate the metric.

Legacy `GET /admin/staff` remains an array; creation adds optional `access_role_id`
without changing `invitation_sent`. Legacy status PATCH now requires
`expected_version` and reason, otherwise `428 SECURITY_PRECONDITION_REQUIRED`;
name-only compatibility remains. Lifecycle replies include cutoff/version and
`cleanup_status` (`success`, `pending`, `not_required`). Existing privileged
persona routes are not replaced by these APIs. The existing
`POST /api/v1/super-admin/users/{user_id}/sessions/revoke` accepts optional UUID
`operation_id` with reason/confirmation and returns `{ok, ...SessionActionOut}`
from the auth-owned all-session command receipt. A server UUID default preserves
legacy inputs. New clients always supply and retain one stable operation UUID
for replay reconciliation; omission on a later request creates a new operation.
`ok` reflects confirmed success; unconfirmed outcomes are not a local success.
Changed status/role responses, including Buyer-target status, expose
`cleanup_status` (`success`, `cleanup_pending`, `not_required`); bulk status
includes it beside `updated`. Buyer initial approval and no-op transitions return
`not_required` for cleanup. Same-state non-Buyer status and role branches still
return only `{ok:true}` at this checkpoint. These values differ from the Catalog
Staff lifecycle `pending` vocabulary.

The Super Admin directory retains total stored `session_count` and legacy TOTP
`mfa_enabled` for compatibility, and now adds `active_session_count`,
`sessions_as_of` and `verification_method` (`email_otp`, `buyer_login`, or null).
The active count filters expiry and profile cutoff; the method identifies the
mechanism, not proof that a specific session passed OTP. Neither count means
online presence. Directory/detail agreement and UI labels still need acceptance.

Scoped auth activity uses exact stored event names including `sessions_revoked`,
`catalog_staff_invitation_rotated` and `emergency_password_reset`. The complete
server allowlist is `AUTH_SECURITY_EVENTS` in `user_security_service.py`; these
are not UI aliases or additional business-action counts.

Legacy Super Admin status/role mutations accept optional `expected_version`,
using nullable user-list `access_version`. Bulk status accepts optional
`expected_versions` with exactly the distinct requested user IDs; malformed maps
or a scalar bulk version return `422 BULK_EXPECTED_VERSIONS_REQUIRED`. Under-lock
stale detection returns `409 ACCESS_VERSION_CONFLICT` before any partial state,
cleanup or audit effects. Omitted versions preserve old Super Admin inputs;
updated clients must supply versions. The explicit legacy Catalog Staff PATCH
428 requirement does not extend to these Super Admin routes. Current client source maps `access_version` and supplies single/bulk versions;
stale-version/exact-map real-PG tests and the role/lifecycle browser journeys
passed. The earlier read/draft-only parent IAB session remains a narrower scope.

Unchanged custom-role edits and identical access assignment/override replacement
return `422 EMPTY_SECURITY_UPDATE` without version increment/audit; version
preconditions still apply. Unchanged old Super Admin status remains an accepted
no-op without a state-change audit. Known allowlisted auth denials preserve their
401/403/404/409/422/428 code/status. Other unconfirmed failures retain their safe
503 outcome; they do not imply rollback.

Staff creation uses `503 STAFF_CREATION_OUTCOME_UNCONFIRMED` for network or invalid
receipt/profile confirmation. A valid creation with no Boolean `invitationSent`
returns `invitation_sent:null`; do not infer false or repeat creation. A known
failure is false and a known successful mail result is true.

Forced reset responses on `/api/v1/super-admin/users/{user_id}/password-reset`,
`/mfa-reset` and Admin `/api/v1/admin/staff/{staff_id}/password-reset` now use the
credential-security bridge. The auth owner atomically locks/rechecks sponsor,
target, scope and recent verification, updates cutoff/version, revokes the
captured session cohort and appends the security audit before delivery.
FastAPI does not append a duplicate local audit. Email/recovery uses the existing
flow after commit; the receipt does not assert that a new password was chosen.

A valid public receipt is `{ok,security_committed:true,notification_sent,cutoff,revoked_count}`.
`ok:false,security_committed:true,notification_sent:false` reports committed
security effects with failed/unconfirmed notification, not a rolled-back reset.
A lost/malformed/unconfirmed security receipt returns
`503 AUTH_SECURITY_OUTCOME_UNCONFIRMED`; do not treat it as known no-effect or
blindly retry. The final phase and full CI contract checks passed for the final application
OpenAPI/types.
Reconfirm source-to-OpenAPI export freshness and regenerate/recheck the contract
after subsequent credential/session schema edits; the contract check alone does
not prove that runtime routes were exported.

The internal-only bridge is `POST /internal/auth/users/:authUserId/sessions/query`
and `/sessions/revoke` in auth-service. It checks the internal credential plus
current sponsor/session/target scope; FastAPI validates its sanitized DTO. It is
not a public FastAPI endpoint and is absent from FastAPI OpenAPI.

## Endpoint inventory

### Buyer bootstrap and catalog

- `GET /api/v1/buyer/dashboard` returns only Buyer dashboard statistics,
  recent orders, `spendingSummary`, categories, retention data, and unread notification count. An
  active Buyer or an elevated active Super Admin may call it; a Super Admin is
  scoped to the authenticated account and is not impersonating a Buyer. It does
  not serialize the product catalog.
- `spendingSummary` contains `periodStart`, exclusive `periodEnd`, `months`
  (`month`: first-of-month ISO date, `total`: monetary amount), and the combined
  `total`. It covers the current Sri Lankan calendar month and five prior months
  in `Asia/Colombo`, oldest first, including zero-total months. Amounts sum
  `total_amount` by order creation month for the authenticated account's orders
  currently in `approved`, `processing`, `dispatched`, or `delivered` status;
  `submitted`, `rejected`, and `cancelled` are excluded. This database aggregate
  has no order-row cap and is independent of the bounded recent-order preview
  and paginated history. It is order value, not a payment or cash-receipt ledger.
- `GET /api/v1/portal` remains a one-release compatibility endpoint. New Buyer
  clients do not use its legacy `products` field. Admin and elevated Super
  Admin clients use its staff-shaped response for the Admin portal.
- `GET /api/v1/catalog/v2` is the canonical cursor catalog. Optional
  `include_facets` defaults to true on the first page and false when `cursor`
  is supplied. Continuation responses may therefore return `facets: null` and
  `totalCount: null`; clients retain the metadata from the first page.
- `GET /api/v1/catalog` is the deprecated offset variant.

### Log and trace APIs

All AI coding agents and operators should use these endpoints for reproducible log inspection:

- `GET /api/v1/super-admin/logs` — query Loki by optional `service`, `level`, `q` (full-text filter), and optional `from`/`to` timestamps.
- `GET /api/v1/super-admin/logs/sources` — discover available `service` labels currently indexed by Loki.
- `GET /api/v1/super-admin/logs/export` — download a bounded, redacted INFO-level log slice as
  JSON. Loki stores the matching label as lowercase `info`; a no-match response is `{"rows":[]}`,
  which the Super Admin UI reports without downloading an empty file. Service, text, and time
  filters apply; the selected level filter does not change the INFO-only export policy.
- `GET /api/v1/system/logs/{correlation_id}` — direct single-request trace for a specific correlation/request id.

All four endpoints are limited to Super Admin operators with valid elevated sessions and return request IDs in response headers (`x-correlation-id`, `x-request-id`).
The responses are sanitized: phone numbers, tokens, OTPs, and session-like values are redacted when possible.

For direct Loki investigations outside the app stack:

```bash
curl "http://127.0.0.1:3100/loki/api/v1/query_range?query=<urlencoded-loki-query>&limit=200"
```

Grafana is available on `http://127.0.0.1:3001` when run with `--profile observability`; Loki
listens on `127.0.0.1:3100`. Production keeps both loopback-only and requires an explicit
`GRAFANA_ADMIN_PASSWORD`; use SSH tunnelling or authenticated Super Admin APIs for remote
access.

### System (public)

| Method | Path                   | Purpose                                              |
| ------ | ---------------------- | ---------------------------------------------------- |
| GET    | `/api/v1/health`       | Process-liveness compatibility response              |
| GET    | `/api/v1/health/live`  | Liveness (process up, no dependency checks)          |
| GET    | `/api/v1/health/ready` | Readiness (PostgreSQL + auth DB/session/JWKS usable) |

### Users & onboarding

| Method | Path                         | Purpose                                                                                                                                                                                                                                                                                                         |
| ------ | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/users/me`           | Current user profile, including `language_preference`, `status_reason`, and `status_changed_at`                                                                                                                                                                                                                 |
| GET    | `/api/v1/users/active`       | Whether the current account is active                                                                                                                                                                                                                                                                           |
| PATCH  | `/api/v1/users/me/profile`   | Update own non-identity profile fields; mobile changes require auth-service OTP verification                                                                                                                                                                                                                    |
| GET    | `/api/v1/onboarding/status`  | Onboarding/business-account state with additive `status_reason` and `status_changed_at` for pending/rejected/suspended/disabled screens                                                                                                                                                                         |
| POST   | `/api/v1/onboarding/profile` | Submit business onboarding after mobile verification; backend-required fields are `business_name`, `contact_name`, `district`, and `city`; `province`, `street_address`, and `business_type` are optional in the API schema; phone is copied from trusted JWT claims and supplied location values are validated |

### Portal & catalog

| Method | Path                                | Purpose                                                                                                                                                                                       |
| ------ | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/portal`                    | Aggregated payload (products with safe stock fields, `images[]`, active `categories`, orders, retention, stats, unread notification count); admin-only sections populated for admins          |
| GET    | `/api/v1/admin/reporting/retention` | Admin-only bounded legacy snapshots and buyer-order activity; supports `page` (default 1) and `limit` (default 20, max 100); Catalog Staff is forbidden                                       |
| GET    | `/api/v1/catalog`                   | Active product list (paginated); each product includes ordered `images[]`, legacy `image`, and buyer-safe stock visibility                                                                    |
| GET    | `/api/v1/catalog/v2`                | Cursor-paginated catalog (default 24, max 100) with `sku`, facets, pg_trgm substring search, stable ordered preferred images, approved enhancements when available, and legacy-image fallback |
| GET    | `/api/v1/catalog/categories`        | Active configurable product categories                                                                                                                                                        |
| GET    | `/api/v1/catalog/{product_id}`      | Single product with ordered `images[]`, legacy `image`, and buyer-safe stock visibility                                                                                                       |
| POST   | `/api/v1/analytics/events`          | Buyer-only bounded batch of allowlisted catalog analytics events; buyer identity is derived from the authenticated session                                                                    |

Buyer category filters match the primary or an additional product assignment
at the selected node and its effectively active descendants. A correlated
existence check keeps each product unique in result pages, totals, and category
facets. Inactive additional categories are not included in buyer results.

For Admin and elevated Super Admin portal statistics, `totalOrders` counts all
orders and statuses. `grossOrderValue` is the all-time commercial order-request
sum for `submitted`, `approved`, `processing`, `dispatched`, and `delivered`;
`rejected` and `cancelled` are excluded. This value is not recognized revenue,
paid value, or cash collection. `submittedOrders` is the global count of orders
currently awaiting review, independent of list filters/pages. `inventoryEnabled`
reports the runtime inventory setting. `inStockProducts` retains its legacy
numeric response for compatibility; when inventory checks are disabled, clients
must not present that count as enforced buyer availability.

`GET /api/v1/admin/reporting/retention` requires the existing Admin role (or an
elevated Super Admin); Catalog Staff receives `403`. Existing `retention`,
`retention7`, `retention30`, `retention90`, and `lastActive` compatibility
properties remain in the response and are not a claim that a true retention
cohort has been measured. The additive `activitySummary` contains one UTC
`asOfUtc` instant and the number of distinct Buyer accounts with an order
request created in the rolling 7/30/90 days ending at that instant. Requests of
any order status, including later rejected or cancelled requests, count as
activity. Each bounded `users` row has `orders7`, `orders30`, and `orders90`
request counts, `lastOrderAt`, and nullable `lastActiveAt` sourced only from
recorded account activity; no registration/order timestamp is substituted when
actual last-active data is absent. The Admin Overview shows these as order
activity, not retention cohorts, and requests the report only while an
authorized Admin is on Overview. A missing or failed report is distinct from a
successful zero.

### Buyer self-service features

| Method          | Path                                                                                    | Purpose                                                                                                        |
| --------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| GET/POST/DELETE | `/api/v1/buyer/saved-products`, `/api/v1/buyer/saved-products/{product_id}`             | Server-owned saved products; legacy browser favourites can be explicitly imported once                         |
| GET/PUT/DELETE  | `/api/v1/buyer/draft-cart`                                                              | Persist and clear the buyer's cart snapshot without reserving inventory or creating an order                   |
| GET/PATCH       | `/api/v1/buyer/notification-preferences`                                                | Read or partially update promotional and back-in-stock preferences; first-use defaults initialize idempotently |
| GET             | `/api/v1/notifications/stock-alerts`                                                    | List the current buyer's active back-in-stock subscriptions                                                    |
| POST/DELETE     | `/api/v1/notifications/stock-alerts`, `/api/v1/notifications/stock-alerts/{product_id}` | Subscribe or unsubscribe while inventory is enabled; availability is `stock - reserved_stock`                  |

The current active category set is `GLASSWARES`, `MELAMINEWARES`,
`PLASTICWARES`, `TOYS`, `KITCHEN UTENSILS`, `CLEANING ITEMS`, and
`GENERAL HOUSEHOLDS`. Migration `033_catalog_category_refresh` replaces the
legacy set and assigns existing products without a supplied mapping to
`GENERAL HOUSEHOLDS`.

Buyer catalog rows expose `inStock`, `availability`, and
`showStockToBuyers`, plus `inventoryEnabled`. When `inventoryEnabled` is false,
the Buyer quantity rules do not cap or block a valid order from physical stock;
minimums, increments, maximum quantities, pricing, authorization, and product
activity still apply. Exact `stock` is nullable and is returned only when that
product explicitly opts in through `show_stock_to_buyers`; Admin product
responses retain exact stock regardless of buyer visibility. Stock-alert
subscriptions are unavailable while inventory enforcement is disabled.

### Orders (buyer)

| Method | Path                                                    | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/v1/orders`                                        | Place an order. `Idempotency-Key` is optional; when supplied, identical payloads replay the stored response for the configured TTL and conflicting payloads are rejected. The buyer SPA (`buyers-frontend/src/api/orders.ts`, `buyers-frontend/src/components/catalog/CartDrawer.tsx`) generates `buyer-order-<uuid>` per cart fingerprint, deduplicates concurrent clicks, and retries ambiguous submissions with the same key |
| GET    | `/api/v1/orders`                                        | Own order history; each row includes `invoice_available: boolean` and `invoice_generated_at: string \| null`                                                                                                                                                                                                                                                                                                                    |
| GET    | `/api/v1/orders/{order_number}`                         | Single order detail                                                                                                                                                                                                                                                                                                                                                                                                             |
| GET    | `/api/v1/orders/{order_number}/reorder`                 | Preview a delivered order against current product rules, prices, and availability; unavailable or adjusted lines remain visible                                                                                                                                                                                                                                                                                                 |
| POST   | `/api/v1/orders/{order_number}/claims`                  | Submit a delivered-order replacement/damaged-item claim with fulfilled-quantity and ownership checks; supports `Idempotency-Key`                                                                                                                                                                                                                                                                                                |
| POST   | `/api/v1/orders/{order_number}/cancel`                  | Cancel an owned `submitted`, `approved`, or `processing` order before dispatch; buyer reason is optional and defaults to `Cancelled by buyer`; the persisted reservation ownership marker controls release, and Admins are notified                                                                                                                                                                                             |
| GET    | `/api/v1/claims`                                        | List the authenticated buyer's claims                                                                                                                                                                                                                                                                                                                                                                                           |
| POST   | `/api/v1/claims/{claim_id}/attachments`                 | Upload a sanitized private claim-evidence image                                                                                                                                                                                                                                                                                                                                                                                 |
| GET    | `/api/v1/claims/{claim_id}/attachments/{attachment_id}` | Download a buyer-owned private claim attachment                                                                                                                                                                                                                                                                                                                                                                                 |
| GET    | `/api/v1/orders/{order_number}/invoice`                 | Render a current PDF for an active owning Buyer, email-OTP Admin, elevated Super Admin, or matching current-version 7-day token; Catalog Staff and Buyer support sessions are denied; cancelled/rejected/revoked invoices return the safe unavailable response                                                                                                                                                                  |
| GET    | `/api/v1/invoices/{token}`                              | Direct time-limited (7-day, configured-secret-signed) inline PDF view from SMS/email links                                                                                                                                                                                                                                                                                                                                      |

`GET /api/v1/orders` accepts `page` (default 1), `limit` (default 10, range
1–10), and optional `search`. Search trims surrounding whitespace and matches
a literal, case-insensitive substring of the owned order number; `%` and `_`
are literal characters, not wildcard operators (as in every other `search` or
`target` text filter, each limited to 190 characters). Omitted or blank search leaves
history unfiltered. Both the rows and `totalCount` use the same ownership and
search predicates. Results are newest first by creation time, then ID, and
return `orders`, `page`, `limit`, `totalCount`, and nullable `nextPage`.
The Buyer history UI requests 10 rows and restores page/search from the URL.

Shipment metadata accepts optional `status` values `processing`, `dispatched`,
`delivered`, or `cancelled`; blank status is treated as null metadata-only
input. Unknown values return `422`; an illegal lifecycle transition returns
`409` without changing carrier or tracking fields.

Approval inserts pending cache metadata, increments `invoice_version`, and
clears `invoice_revoked_at`; the worker renders/uploads the optional cache after
commit and retries failures. Availability also requires an invoice-valid
order state. Cancellation/rejection after approval revokes access and archives
the cached asset; reapproval issues a new version so old tokens stay invalid.
The authenticated and token download routes currently render PDF
bytes from the current stored order snapshot and current stored line items with
`Cache-Control: private, no-store`;
they do not read and return the previously stored object bytes. Historical
orders without both generation metadata and an asset ID remain unavailable.
Generated invoice PDFs include the official Alpha Trade Centre logo and use the
current Alpha Trade Centre contact details: `No.32 MAIN STREET KURUNEGALA` and
`contact@alphatradecentre.com`. The retired `mail@quadrate.lk` and legacy
`mail@alphatradecentre.com` addresses are never rendered, including when
legacy company metadata is supplied to the generator.

### Admin

| Method | Path                                                            | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/admin/buyers`                                          | List buyers with status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| PATCH  | `/api/v1/admin/buyers/{buyer_id}/status`                        | Apply a canonical Buyer transition. Rejection/suspension/disable and rejected-to-active reconsideration require a reason; returns conflict for invalid transitions. Approval does not verify email ownership                                                                                                                                                                                                                                                                                                        |
| POST   | `/api/v1/admin/catalog`                                         | Catalog sync                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| PUT    | `/api/v1/admin/catalog`                                         | Replace catalog in the legacy bulk-sync contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| GET    | `/api/v1/admin/orders`                                          | All orders                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| GET    | `/api/v1/admin/orders/{order_id}`                               | Order detail with adjustment audit records                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| POST   | `/api/v1/admin/orders/{order_id}/approve`                       | Approve a pending order; issues versioned invoice metadata/token, queues retryable PDF caching, and queues a Text.lk SMS with a 7-day download link                                                                                                                                                                                                                                                                                                                                                                 |
| POST   | `/api/v1/admin/orders/{order_id}/reject`                        | Reject a pending order with a structured `reason_code` (`out_of_stock`, `customer_request`, `quality_issue`, `pricing_discrepancy`, `discontinued`, `logistics_limit`, `other`) plus optional `custom_reason`                                                                                                                                                                                                                                                                                                       |
| POST   | `/api/v1/admin/orders/{order_id}/alter`                         | Reduce/remove `submitted` order items only. A meaningful overall reason is required; `custom_reason` is required when `reason_code` is `other`, and optional per-item reasons override it. Full removal changes `submitted → rejected`; any non-submitted alteration returns `409 ORDER_ITEMS_FROZEN_AFTER_APPROVAL` without changing commercial or invoice state                                                                                                                                                   |
| PATCH  | `/api/v1/admin/orders/{order_id}/status`                        | Advance fulfilment state                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| PUT    | `/api/v1/admin/orders/{order_id}/items`                         | Update fulfilment quantities on approved/processing orders; explicitly saved zero means none shipped, untouched lines default to the ordered quantity, and updates lock the Order and OrderItem rows to serialize with dispatch                                                                                                                                                                                                                                                                                     |
| POST   | `/api/v1/admin/orders/{order_id}/shipment`                      | Record shipment; optional status is lifecycle-validated (`422` for unknown values, `409` for illegal transitions) before carrier/tracking mutation                                                                                                                                                                                                                                                                                                                                                                  |
| POST   | `/api/v1/admin/products`                                        | Create product; pack size and stock are optional (stock defaults to 0); `sku` is optional. An omitted or blank value auto-generates a unique `ATC-{CAT}-{YYMMDD}-{RAND}` SKU (`RAND` is six characters). An explicit SKU is trimmed and capped at 60 characters (`422` above that), and a collision returns `409 SKU_ALREADY_EXISTS` without retry. An explicit `null` returns `422`. Generated collisions are retried internally (5 attempts) and return `409 SKU_ALREADY_EXISTS` only when every attempt collides |
| GET    | `/api/v1/admin/products`                                        | Paginated products with search, category, stock, and active/archive filters (fixed maximum 10 rows)                                                                                                                                                                                                                                                                                                                                                                                                                 |
| GET    | `/api/v1/admin/products/sku-availability`                       | Debounced SKU uniqueness check; the database constraint remains authoritative                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| GET    | `/api/v1/admin/products/{product_id}`                           | Authoritative Admin product detail including exact stock, buyer visibility, inactive products, description, operational metadata, ordered images, enhancement state, and update version                                                                                                                                                                                                                                                                                                                             |
| PATCH  | `/api/v1/admin/products/{product_id}`                           | Partial product update including the editable description and `show_stock_to_buyers`; pack size may be cleared                                                                                                                                                                                                                                                                                                                                                                                                      |
| PUT    | `/api/v1/admin/products/{product_id}`                           | Full product replacement; an omitted or blank `sku` keeps the stored SKU, and an explicit `null` returns `422`                                                                                                                                                                                                                                                                                                                                                                                                      |
| PATCH  | `/api/v1/admin/products/{product_id}/status`                    | Audited archive/restore; archival requires a reason                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| POST   | `/api/v1/admin/products/bulk-upsert`                            | Spreadsheet bulk import; each row may omit or blank `sku` to receive a generated unique SKU, distinct from every other generated and explicit SKU in the payload; an explicit `null` returns `422`, and per-row errors stay keyed by row index                                                                                                                                                                                                                                                                      |
| GET    | `/api/v1/admin/categories`                                      | List configurable product categories                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| POST   | `/api/v1/admin/categories`                                      | Create a configurable product category                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| PATCH  | `/api/v1/admin/categories/{category_id}`                        | Rename, reorder, enable, or disable a category; deactivation with active products returns `CATEGORY_HAS_ACTIVE_PRODUCTS`                                                                                                                                                                                                                                                                                                                                                                                            |
| DELETE | `/api/v1/admin/categories/{category_id}`                        | Delete an unassigned leaf subcategory; roots are not deletable, categories with children return `CATEGORY_HAS_CHILDREN`, and any primary or optional product assignment (including archived products) returns `CATEGORY_HAS_PRODUCTS`                                                                                                                                                                                                                                                                               |
| POST   | `/api/v1/admin/upload/product-images`                           | Upload 1–12 product images (`files` multipart fields, 5 MB each)                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| POST   | `/api/v1/admin/upload/product-image`                            | Compatibility upload route for a single image (use the plural route for new clients)                                                                                                                                                                                                                                                                                                                                                                                                                                |
| POST   | `/api/v1/admin/upload/product-images/release`                   | Cancel administrator-owned pending staged uploads                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| POST   | `/api/v1/admin/products/{product_id}/image-enhancements`        | Manually queue selected original images for asynchronous enhancement                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| GET    | `/api/v1/admin/products/{product_id}/image-enhancements`        | Read original, approved, and candidate URLs plus processing/review state                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| POST   | `/api/v1/admin/products/{product_id}/image-enhancements/review` | Atomically approve or reject selected pending candidates                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### Admin media library

| Method | Path                                     | Purpose                                                                                                                                      |
| ------ | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/admin/media`                    | Paginated active image-only media library with search, MIME filtering, and sorting; invoice PDFs and all other non-image assets are excluded |
| POST   | `/api/v1/admin/media/upload`             | Upload up to 20 validated JPEG, PNG, WebP, or AVIF assets                                                                                    |
| GET    | `/api/v1/admin/media/{id}`               | Read metadata, enhancement state, and catalog usage                                                                                          |
| PATCH  | `/api/v1/admin/media/{id}`               | Update title and alternative text                                                                                                            |
| DELETE | `/api/v1/admin/media/{id}`               | Delete an unused asset and purge stored objects                                                                                              |
| POST   | `/api/v1/admin/media/{id}/enhance`       | Queue a durable Gemini enhancement job (HTTP 202)                                                                                            |
| POST   | `/api/v1/admin/media/{id}/enhance/apply` | Approve a ready candidate or revert it while retaining the original                                                                          |
| POST   | `/api/v1/admin/media/sync`               | Synchronize catalog product images into the centralized media library                                                                        |

The dedicated worker processes `media_asset_jobs`; the Admin gallery polls
queued/processing assets and leaves the original active until explicit approval.
Assets referenced by `product_images` cannot be deleted.

### Catalog write contracts

Canonical product PATCH and PUT require the unmodified `updatedAt` string from
Admin detail/list as `expected_updated_at`. Missing/null tokens return 428;
malformed or timezone-naive tokens return 422; stale tokens return 409
`PRODUCT_EDIT_CONFLICT`. Gallery-only writes advance the same server timestamp.
Status accepts an optional token for external compatibility; Admin sends it.
PUT replaces commercial/localized content but preserves archival state,
reservations, creation time and low-stock threshold. PATCH preserves omissions;
explicit null clears nullable fields only. Validation responses retain existing
keys and add `errors` entries with safe `field`, `message` and `code` values.
Bulk domain errors include zero-based `products.N.field` paths in `data.errors`.

Legacy catalog PUT updates only fields actually supplied by its schema. Legacy bulk rows follow
the same `sku` rules: an omitted or blank `sku` generates a unique value, and an explicit `null`
returns `422`. Empty
legacy descriptions, translations and image lists preserve stored content.
Canonical bulk upsert is authoritative, preserves existing archival state and
accepts at most 5000 rows; the legacy feed retains its 1000-row limit. Duplicate
input SKUs return 422, explicit SKU collisions return 409 `SKU_ALREADY_EXISTS` without retry,
generated SKU collisions are retried internally (5 attempts; exhaustion returns 409
`SKU_ALREADY_EXISTS`), and the entire
batch rolls back on failure. Admin listing has the literal page limit 10 and
uses effective inventory availability (`stock > reserved_stock`) when enabled.
Generated SKU audit targets retain the generated value. Explicit SKUs longer
than the legacy 40-character audit target field use the immutable product ID
as the target and retain the full SKU in the event values; the 60-character
product SKU contract remains valid without changing the audit schema.

Product writes accept optional `additional_category_ids` (category IDs). Create
omission means no additional categories. PATCH omission preserves existing
links and `[]` clears them. Full PUT and canonical/legacy bulk updates also
preserve links when the field is omitted; a supplied list replaces the set.
Explicit `null`, duplicate IDs, unknown IDs, newly selected inactive
categories, and the primary category repeated in the additional set are
rejected with 422 field errors (`CATEGORY_NOT_FOUND`, `CATEGORY_INACTIVE`,
`DUPLICATE_ADDITIONAL_CATEGORY`, or `PRIMARY_CATEGORY_DUPLICATED`). An inactive
product may retain an existing assignment after its category becomes inactive;
that category must be active again before the product can be restored. Admin
detail/list and mutation responses return `additionalCategoryIds` for editing.

See [catalog robustness](./CATALOG_ROBUSTNESS.md) for lock order, cleanup,
rollout requirements and the separate security companion.

### Product price units

Products expose `priceUnit` and `piecesPerUnit`. Supported values preserve
`each`, `10pc`, `12pc`, `24pc`, `40pc`, and `60pc`, and add `pcs`, `card`,
`case`, `box`, `bottle`, `pack`, `bundle`, and `custom`. `customUnitLabel` is
required only for `custom`. The price is for one selected sellable unit;
`pack` remains independent descriptive text. Omitted create values default to
`each` / 1, while legacy `Npc` tokens infer their encoded count. Updates and
bulk writes preserve omitted composition. A composition change requires an
optimistic edit timestamp, explicit `price` and `stock`, zero reserved stock,
and review of existing comparison/scheduled-offer values.

Order submission accepts `expected_price_unit`, `expected_pieces_per_unit`,
and, for custom units, `expected_custom_unit_label` alongside
`expected_unit_price`. Stale composition returns `409 PRICE_CHANGED` with
expected and current values; new unit types without a confirmed composition
return `409 SELLING_UNIT_CONFIRMATION_REQUIRED`. New order lines snapshot unit
type, count, and custom name; historical new fields remain `null` when unknown.
Order detail and reorder preview return historical/current composition.
Quantity, stock, and totals remain in sellable units with no piece conversion.
Invoice PDFs use the immutable stored snapshot and remain neutral about
unknown historical composition.

### Notifications

The notification rows in PostgreSQL are the durable source of truth. The SSE
stream and PostgreSQL `NOTIFY` channel carry only an ephemeral state-change
wake-up; clients refetch the existing REST resource for notification contents,
unread counts, pagination, read state, and localization. The stream is
authenticated, scoped to the active user from the bearer identity, sends a
25-second comment heartbeat, and closes before the current JWT `exp` so the
client can reconnect with a fresh token. It is intentionally excluded from
the generated JSON OpenAPI client contract because it returns an event stream.

| Method | Path                                           | Purpose                                                                                                                                      |
| ------ | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/notifications`                        | Current-user inbox; `unreadOnly=true` filters server-side, and `cursor` pages older rows while `unreadCount` remains the global unread total |
| PATCH  | `/api/v1/notifications/{notification_id}/read` | Mark one owned notification as read                                                                                                          |
| PATCH  | `/api/v1/notifications/read`                   | Acknowledge up to 100 IDs in one owner-scoped request; returns acknowledged/unavailable IDs and the current global unread count              |
| GET    | `/api/v1/notifications/stream`                 | Authenticated SSE `notification.changed` wake-up; `/api/notifications/stream` is compatible                                                  |

Notification rows include additive `readAt` and a versioned semantic `target`
projection where the stored entity can be resolved safely. Targets contain
entity identifiers only; they never contain a URL, permission, or action. The
shared client continues to read older rows through `entity_type` and
`entity_id`. Optional variable metadata is bounded and malformed optional row
content degrades to safe fallback text. Bodies longer than 4,000 characters are
truncated for this response and marked with `bodyTruncated`; stored business
records are not rewritten. List ordering is `created_at DESC NULLS LAST, id
DESC`; cursors are scoped to the unread filter and the current authenticated
owner. `totalCount` describes the selected All/Unread query, while `unreadCount`
always describes the whole current-user inbox.

### Auth — Super Admin OTP (auth-service)

| Method | Path                                | Purpose                                                      |
| ------ | ----------------------------------- | ------------------------------------------------------------ |
| POST   | `/api/auth/super-admin/request-otp` | Request OTP email (requires an active Super Admin session)   |
| POST   | `/api/auth/super-admin/verify-otp`  | Verify OTP, returns an elevated session valid for seven days |

### Auth — Admin email OTP (auth-service)

| Method | Path                          | Purpose                                                                     |
| ------ | ----------------------------- | --------------------------------------------------------------------------- |
| POST   | `/api/auth/admin/request-otp` | Request a session-bound Admin email OTP (active Admin session required)     |
| POST   | `/api/auth/admin/verify-otp`  | Verify the Admin email OTP and stamp `mfaVerifiedAt` on the current session |

### Auth — Buyer mobile (auth-service)

| Method   | Path                                            | Purpose                                                                                          |
| -------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| POST     | `/api/auth/buyer/register`                      | Create a buyer credential account and send one verification OTP by SMS and, when supplied, email |
| POST     | `/api/auth/phone-number/send-otp`               | Send or resend the mobile verification code by SMS and the registered real email when available  |
| POST     | `/api/auth/phone-number/verify`                 | Verify ownership; optionally update an authenticated buyer's number                              |
| POST     | `/api/auth/sign-in/phone-number`                | Sign in with verified mobile number and password                                                 |
| POST     | `/api/auth/phone-number/request-password-reset` | Send a password-recovery SMS OTP without account enumeration                                     |
| POST     | `/api/auth/phone-number/reset-password`         | Consume the SMS OTP and set a new password                                                       |
| POST     | `/api/auth/request-password-reset`              | Send an email recovery link only when the real contact email is verified                         |
| POST     | `/api/auth/buyer/add-email`                     | Send a verification link for an active phone-verified buyer to add a real email                  |
| POST/GET | `/api/auth/verify-email`                        | Confirm an add-email verification token; GET redirects to the buyer portal                       |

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

All `/api/v1/super-admin/*` routes require the `super_admin` role and a valid
seven-day email-OTP elevation. Mutations additionally require a fresh 15-minute
step-up timestamp, plus their reason and server-validated typed confirmation.
This step-up does not issue another OTP; a new email OTP is required only after
the seven-day session elevation expires.

| Method | Path                                                                     | Purpose                                                                                                                                                                                                                                                                                                                                                              |
| ------ | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/super-admin/users`                                              | List users with search, status filter, pagination                                                                                                                                                                                                                                                                                                                    |
| PATCH  | `/api/v1/super-admin/users/{user_id}/status`                             | Change user status (active/suspended/disabled)                                                                                                                                                                                                                                                                                                                       |
| POST   | `/api/v1/super-admin/users/{user_id}/mfa-reset`                          | Reset a user's MFA (revokes sessions)                                                                                                                                                                                                                                                                                                                                |
| POST   | `/api/v1/super-admin/users/{user_id}/password-reset`                     | Auth-owned atomic security cutoff/audit before recovery delivery; receipt separates security_committed from notification_sent                                                                                                                                                                                                                                        |
| POST   | `/api/v1/super-admin/users/{user_id}/sessions/revoke`                    | Reason/confirmation plus optional operation_id (server UUID default); new clients supply stable UUID; returns ok and action receipt                                                                                                                                                                                                                                  |
| PATCH  | `/api/v1/super-admin/users/{user_id}/role`                               | Promote active Admin to Super Admin or demote Super Admin to Admin                                                                                                                                                                                                                                                                                                   |
| POST   | `/api/v1/super-admin/users/bulk-status`                                  | Bulk status change (up to 100 users)                                                                                                                                                                                                                                                                                                                                 |
| GET    | `/api/v1/super-admin/orders`                                             | List all orders with search, status filtering, pagination, and override impact preview for approved/rejected orders                                                                                                                                                                                                                                                  |
| POST   | `/api/v1/super-admin/orders/{order_id}/override-decision`                | Override an approved decision to rejected or a rejected decision to approved                                                                                                                                                                                                                                                                                         |
| GET    | `/api/v1/super-admin/settings`                                           | Get runtime system settings                                                                                                                                                                                                                                                                                                                                          |
| PATCH  | `/api/v1/super-admin/settings`                                           | Update runtime system settings                                                                                                                                                                                                                                                                                                                                       |
| GET    | `/api/v1/admin/business-content`                                         | Read the approved customer-facing delivery, payment, warehouse, and finance content                                                                                                                                                                                                                                                                                  |
| PATCH  | `/api/v1/admin/business-content`                                         | Update customer-facing business content, including promotional banner settings (`promo_banner_url`, `promo_banner_link_url`, `campaign_type`, `promo_banner_active`); requires an audited reason (10–500 characters)                                                                                                                                                 |
| POST   | `/api/v1/admin/business-content/broadcast`                               | Broadcast `new_products` or `promotional_offers`: create an unread in-app notification for every active buyer, queue Text.lk SMS for buyers with a phone, and queue supplemental email for buyers whose portal profile has an email. Requires an active banner URL, returns `{notifications_created, sms_queued, emails_queued}`, and audits `admin_promo_broadcast` |
| POST   | `/api/v1/admin/business-content/broadcast/preview`                       | Preview the durable AND audience count for province, district, business type, purchased category, recent purchase, and inactivity criteria                                                                                                                                                                                                                           |
| GET    | `/api/v1/admin/claims`                                                   | List buyer replacement/damaged-item claims for Admin review                                                                                                                                                                                                                                                                                                          |
| PATCH  | `/api/v1/admin/claims/{claim_id}`                                        | Move a claim through `under_review`, `approved`, `rejected`, or `cancelled`, with audit, notification, and email outbox effects                                                                                                                                                                                                                                      |
| GET    | `/api/v1/admin/claims/{claim_id}/attachments/{attachment_id}`            | Download a private claim attachment after Admin authorization                                                                                                                                                                                                                                                                                                        |
| POST   | `/api/v1/feedback`                                                       | Submit multipart authenticated Buyer Portal feedback with required diagnostics and a sanitized screenshot normally required; source and identity snapshots are assigned server-side                                                                                                                                                                                  |
| POST   | `/api/v1/admin/feedback`                                                 | Submit multipart authenticated Admin Console feedback with required diagnostics and a sanitized screenshot normally required; requires the existing Admin email-OTP gate                                                                                                                                                                                             |
| GET    | `/api/v1/super-admin/feedback`                                           | List bounded newest-first feedback entries with status, source, category, search, date, and pagination filters                                                                                                                                                                                                                                                       |
| GET    | `/api/v1/super-admin/feedback/{feedback_id}`                             | Read one feedback entry, including its server-side identity snapshot and internal notes                                                                                                                                                                                                                                                                              |
| PATCH  | `/api/v1/super-admin/feedback/{feedback_id}`                             | Update only status and internal notes; requires a fresh Super Admin step-up and creates a sanitized audit event                                                                                                                                                                                                                                                      |
| GET    | `/api/v1/super-admin/feedback/{feedback_id}/attachments/{attachment_id}` | Retrieve a feedback screenshot inline or diagnostic JSON as a private authenticated Super Admin response; no public URL is returned                                                                                                                                                                                                                                  |
| GET    | `/api/v1/business-content`                                               | Public explicitly allowlisted customer-facing business content projection (no private/runtime secrets)                                                                                                                                                                                                                                                               |
| GET    | `/api/v1/super-admin/database/entities`                                  | List the fixed registry of inspectable operational entities, fields, filters, sorting, and domain actions                                                                                                                                                                                                                                                            |
| GET    | `/api/v1/super-admin/database/entities/{entity}/records`                 | Read a bounded, filtered, sorted, redacted page of operational records; no mutation methods are exposed                                                                                                                                                                                                                                                              |
| GET    | `/api/v1/super-admin/logs/sources`                                       | List Loki service labels available to the live-log console                                                                                                                                                                                                                                                                                                           |
| GET    | `/api/v1/super-admin/logs`                                               | Query redacted Loki entries by service, level, text, time window, and incremental cursor                                                                                                                                                                                                                                                                             |
| GET    | `/api/v1/super-admin/logs/export`                                        | Download a bounded redacted INFO-only log query as JSON (`{"rows":[]}` when no INFO entries match); the UI reports no matches without downloading an empty file                                                                                                                                                                                                      |
| GET    | `/api/v1/super-admin/audit-logs`                                         | Combined audit logs filtered by source, event, actor, target, and date                                                                                                                                                                                                                                                                                               |
| GET    | `/api/v1/super-admin/audit-logs/export`                                  | Download the same filtered audit logs as formula-safe CSV or JSON with a 50,000-row cap (`format=csv\|json`; CSV is the default)                                                                                                                                                                                                                                     |
| GET    | `/api/v1/super-admin/system/health`                                      | Independent database, auth-service, object-storage, outbox, and image-worker diagnostics                                                                                                                                                                                                                                                                             |
| GET    | `/api/v1/super-admin/image-enhancements/usage`                           | View bounded AI enhancement job/provider-attempt totals and daily activity for the current month or a supplied UTC date range (maximum 367 days)                                                                                                                                                                                                                     |
| GET    | `/api/v1/super-admin/image-enhancements/audit`                           | Review per-image original/output URLs, requested/executed/provider model metadata, verification status, and up to 10 sanitized failed-attempt diagnostics per job                                                                                                                                                                                                    |
| GET    | `/api/v1/super-admin/communications/usage`                               | View successful provider-accepted Email and SMS delivery totals for a custom date range or month filter                                                                                                                                                                                                                                                              |
| GET    | `/api/v1/super-admin/communications/transactions`                        | View paginated verified useSend mail lifecycle events with event/search/date filters; search supports recipient/sender/subject/template prefixes and exact provider email/call, delivery-key, and correlation IDs; elevated Super Admin only                                                                                                                         |
| GET    | `/api/v1/super-admin/cockpit/summary`                                    | Read the protected Super Admin cockpit summary: period-scoped buyer, commercial-order, catalog/inventory, communication-ledger, queue, health, security, and bounded activity metrics                                                                                                                                                                                |
| POST   | `/api/v1/super-admin/maintenance/outbox/retry`                           | Retry terminal outbox entries through the supported audited maintenance contract                                                                                                                                                                                                                                                                                     |
| POST   | `/api/v1/super-admin/image-enhancements/reprocess`                       | Queue up to 100 products for forced image reprocessing with a reason                                                                                                                                                                                                                                                                                                 |
| GET    | `/api/v1/super-admin/backups/summary`                                    | Read sanitized backup health, RPO/RTO thresholds, worker/queue status, and recovery-quarantine state                                                                                                                                                                                                                                                                 |
| GET    | `/api/v1/super-admin/backups/jobs`                                       | List bounded metadata for host backup and staged-recovery jobs                                                                                                                                                                                                                                                                                                       |
| GET    | `/api/v1/super-admin/backups/jobs/{job_id}`                              | Read one sanitized backup/recovery job                                                                                                                                                                                                                                                                                                                               |
| GET    | `/api/v1/super-admin/recovery-points`                                    | List paired database/media recovery-point metadata                                                                                                                                                                                                                                                                                                                   |
| POST   | `/api/v1/super-admin/backups/operations/{operation}`                     | Start one fixed safe host operation with audited reason and typed confirmation                                                                                                                                                                                                                                                                                       |
| POST   | `/api/v1/super-admin/restores/{recovery_point_id}/stage`                 | Stage a verified recovery point without modifying production                                                                                                                                                                                                                                                                                                         |
| POST   | `/api/v1/super-admin/restores/{job_id}/validate`                         | Validate a staged recovery job without production cutover                                                                                                                                                                                                                                                                                                            |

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
`periodGrossOrderValue`, `duringPeriod`, and `averageOrderValue` are
selected-period values. `createdToday` is the UTC calendar-day count and does
not follow a historical reporting-period selection. `buyers.withOrdersDuringPeriod`
counts buyers of any status with any order status in the selected period;
`buyers.withoutRecentOrder` counts active buyers with no order in that period.
These are different populations and must not be subtracted from one another.

The operations read model includes email/SMS, image-enhancement, media, and
staged product-upload queues where those persisted queues exist. `queueHealth`
and `queueHealthDetail` report bounded backlog, retry, failure, stale-claim,
cleanup, latency, and durable worker-heartbeat signals. Status values are
`healthy`, `degraded`, `critical`, or `unknown`; provider latency is `null`
until a provider start/end pair is persisted. Queue entries also expose the
oldest pending/provider-pending ages, cleanup age, and worker-heartbeat age in
seconds when those timestamps are available. Email, SMS, image enhancement,
media processing, and product upload completed counts have different scopes:
email/SMS/product-upload are retained queue records across time; image/media
are selected-period aggregates. Their latency aggregates are not necessarily
period-scoped. The `attention.total` field counts categories, not incidents or
the sum of heterogeneous queue and business counts. Each queue contributes at
most one category: recorded failures take precedence, then critical/degraded/
unknown status, then the existing email/SMS backlog threshold. Email/SMS
failure categories remain critical; image failure records remain warning;
media/upload failures are critical only when their reported queue status is
critical. Failure totals describe retained records/attempts, not open customer
incidents, and retries do not imply that historical failure records disappear.

`health.status` is the current Services & queues snapshot based on dependency
probe/configuration state, persisted queue failures/status, and Loki sample
availability. The bounded Loki sample is a separate projection of up to 100
entries from the preceding 24 hours; its sampled error/warning counts do not
directly determine the overall health status. A missing sample or worker heartbeat is unavailable telemetry,
not proof of a zero count or empty queue. Recent activity is an all-time,
bounded projection of up to 20 qualifying business/auth events; six routine
Super Admin read events are excluded before limiting, while their audit records
remain persisted. The dashboard displays at most five events from this result.

The cockpit intentionally does not claim aged-image SLAs, retention/churn
analytics, recipient-level communication history, or pre-ledger communication
totals. Those require authoritative source data or thresholds that are not
currently persisted; the response reports only the bounded signals described
above.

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

`POST /api/v1/webhooks/usesend` is the public provider callback. It requires
the signed raw body, matching `X-UseSend-Event` and `X-UseSend-Call` headers,
and an `X-UseSend-Timestamp` within five minutes. The request body is streamed
with a 256 KB application limit and exact bytes are used for HMAC verification;
the Nginx edge applies a dedicated 300 KB limit and rate limit. Events are
idempotent by provider call ID. Supported events include queued, sent, delivery
delayed, delivered, bounced, rejected, rendering failure, complained, failed,
cancelled, suppressed, opened, clicked, and `webhook.test`. The mail
transaction ledger stores sender/recipient routing, subject, template/delivery
correlation, status, bounded failure/bounce detail, and occurrence time; it
never stores bodies, attachments, OTPs, secrets, tracking IPs, user agents, or
click-query parameters. Events default to a 30-day query window and are
retained for 180 days by a bounded daily cleanup configurable from 30–730 days.
The legacy `/api/webhooks/usesend` callback remains accepted by the FastAPI
compatibility rewrite and has its own exact Nginx location with the same 300 KB,
streaming, timeout, and rate-limit policy; both paths reach the same signed
handler.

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

The image-enhancement audit endpoint is the operator view for model quality and
provenance review. New jobs persist the selected model before processing and
record the provider identity and exact model passed at the provider boundary.
When a provider returns a bounded model identifier, that echo is recorded as
additional evidence. A contradictory echo fails the job before its output is
attached and is shown as `mismatch`; provider calls without a usable echo can
still be verified from the durable queue selection and request-boundary model.
Jobs created before migration `044_image_model_provenance` are shown as
`unverified` unless a new execution records fresh evidence. The endpoint is
read-only, bounded to 50 rows per page, returns only metadata and existing
image URLs, and records access in the Super Admin audit trail. Each product or
Media Gallery job retains at most its 10 latest failed-attempt diagnostics:
stage, safe application/provider error codes, HTTP status, an allowlisted MAI
request ID when supplied, and provider/attempt durations. Provider response messages and
bodies, prompts, credentials, and image bytes are never retained in this record.
Older jobs without these records remain without historical diagnostics; they
cannot be reconstructed from the stored error code alone.

## Notes

- Authentication and business emails are rendered and sent by the auth
  service. Production uses the UseSend HTTPS API; Resend is the supported
  fallback selected with `MAIL_FALLBACK_PROVIDER`. The same 26 branded
  templates, each defined for English, Sinhala, and Tamil, provide
  embedded-logo HTML and plain-text parity, with available
  decision reasons, order references, and status context. Provider secrets are
  deployment-only.
- The backend schema head is `060_sales_reporting_targets`. Migration 013 adds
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
  adjustment audit records, and the PostgreSQL pg_trgm catalog search index;
  migration 024 adds the unique provider-accepted
  `communication_delivery_events` ledger; migrations 026-028 add localized
  catalog, notification, and SMS fields; migration 029 rebuilds localized
  catalog search indexes; migration 030 adds Buyer status reason/timestamp and
  status checking plus invoice version/revocation; migration 031 adds the
  verified useSend mail transaction event ledger; migration 032 adds sanitized
  correlation metadata and search indexes; migration 033 replaces the legacy
  catalog categories and reassigns existing products; migration 034 adds the
  privacy-safe catalog analytics event table and aggregate reporting views;
  migrations 035–037 add portal feedback and bounded private-artifact
  retention; migration 038 adds concurrent hot-path pagination, queue,
  relation, and search indexes; migration 039 adds outbox claim ownership;
  migration 040 adds durable campaign fan-out; migration 041 adds responsive
  image metadata and durable derivative cleanup; migration 042 adds durable
  Gemini Batch API references and cost-optimized image settings; migration 043
  adds the global MAI request throttle and enhancement requester ownership;
  migration 044 adds requested/provider/executed image model provenance and
  verification status; and migration 045 adds generation-aware queue fencing,
  immutable source identity, durable worker heartbeats, and safe candidate/
  original cleanup state.
  Migration 028 adds database check constraints for catalog, order, order-item,
  and email/SMS outbox invariants.
- Admin products use strict `POST /api/v1/admin/products`, paginated
  `GET /api/v1/admin/products`, detail and SKU-availability reads, and audited
  archive/restore through `PATCH /api/v1/admin/products/{id}/status`. Uploads are
  decoded and validated server-side, return both compatibility URLs and staged
  IDs, and can be released with
  `POST /api/v1/admin/upload/product-images/release`.
- `/api/v1/health` and `/api/v1/health/live` are process-liveness probes.
  `/api/v1/health/ready` checks PostgreSQL and auth-service `/health/ready`
  (database, session schema, and EdDSA sign/verify) and returns `503` when a
  dependency is unavailable; Docker, Nginx `/health`, deployment, and
  acceptance checks use readiness. Each API process reuses one probe result for
  five seconds, so public hits cannot turn into a query plus an auth-service call
  each. The response keeps the release SHA that deployment acceptance compares;
  every SPA bundle already embeds the same value.
- The order lifecycle (`submitted → approved/rejected`, `approved → processing`,
  `processing → dispatched`, `dispatched → delivered`, with cancellation from
  `submitted`, `approved`, or `processing`), optional idempotency keys, invoice
  generation, and reservation expiry are described
  in [Business lifecycles](./BUSINESS_LIFECYCLES.md).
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
`GET /api/v1/super-admin/settings` also returns a credential-safe
`image_enhancement_providers` catalog. Each provider exposes its identifier,
display label, configured/not-configured state, Batch capability, request-start
interval, and registered model identifiers; it never returns API keys or token
material. `PATCH /api/v1/super-admin/settings` accepts the registered
`image_enhancement_model` as the default for newly queued jobs. Jobs already in
the queue retain the model persisted when they were created.

## Catalog Staff account management

Active Admins with email OTP and elevated Super Admins own `/api/v1/admin/staff`:
`GET` lists Catalog Staff; `POST` creates an active fixed-role account from
`name`, `email`, an initial 8–20-character password and optional approved
`access_role_id`. Legacy `PATCH /{staff_id}` preserves name-only updates;
status changes (`active`/`disabled`) require reason, expected version and recent
OTP or return the documented 428. The lifecycle endpoint additionally supports
suspension. Password reset uses the sponsored auth-owned security receipt.
Persona escalation remains rejected; duplicate email returns 409. The finite
permissions/delegation and exact outcome contracts above also apply.

Catalog Staff use the Admin email OTP gate and can call catalog/product/category,
product-upload and media APIs. `/admin/business-content` returns and accepts only
`promo_banner_url`, `promo_banner_link_url`, `promo_banner_active`, `campaign_type`
for this role, with the existing audited reason requirement. Broadcast endpoints,
orders, buyer administration, reports, settings and staff management remain closed.
The `/portal` staff bootstrap contains no orders, customer metrics or retention data.

Catalog Staff onboarding sends `catalog-staff-welcome` to the account email with a temporary
password and Admin portal link. Staff must verify email OTP and replace the temporary password
through `/api/auth/catalog-staff/complete-password` before catalog access. Admins can resend
through `POST /api/v1/admin/staff/{staff_id}/invitation`; this rotates credentials and revokes
sessions. Creation reports `invitation_sent`: true/false only for known mail outcomes,
null when unavailable. Unknown creation receipts require reconciliation, not a
blind second creation. Migration 048 adds `portal_users.password_change_required` without changing existing
accounts.

`POST /api/v1/admin/feedback` accepts Catalog Staff with completed password setup,
email OTP and a live verified session. Their submission source is `admin` and
their actual role is retained in the server-derived submitter snapshot. This
permission does not allow access to Super Admin feedback review routes.

### Three-level categories

See [Category hierarchy](./CATEGORY_HIERARCHY.md). Category create and patch
accept additive `parentId` (null means root); responses add depth, path, ancestor
IDs and effective activity. Buyer dashboard retains `categories: string[]` and
adds `categoryHierarchy`. Existing name-based product/category links remain
valid. Parent catalog filters and counts include eligible descendants.

## Scheduled product offers

Canonical product POST/PATCH/PUT and bulk-upsert accept nullable snake-case
`offer_price`, `offer_starts_at`, `offer_ends_at`. Supply the complete triple to
replace a window, or three explicit nulls to remove it. Omission preserves a
stored schedule in PUT, PATCH and both bulk adapters. Legacy catalog POST/PUT
accept the same explicit fields. RFC3339 timestamps must include an offset;
the server normalizes to UTC. Regular `price` stays unchanged. A scheduled
offer requires `old_price` to be explicitly cleared and `0 < offer_price < price`.
An unchanged expired window permits unrelated edits; a new/replaced window
must end in the future. Edit preconditions and Catalog Staff access are unchanged.

Admin detail retains regular `price` and legacy `oldPrice`; additional fields are
`offerPrice`, `offerStartsAt`, `offerEndsAt`, `offerStatus`, `effectivePrice`.
Buyer v1/v2/detail and portal expose effective `price` and comparison `oldPrice`.
Future offer amounts are private. V2 pages and products add `asOfUtc`,
`nextOfferBoundaryAt`; active products also expose `offerEndsAt`. The global
page boundary includes eligible products outside the current filters.
Price sort/cursors, offer counts and price buckets use the same UTC snapshot.
New cursors expire at that boundary with `409 CATALOG_CURSOR_EXPIRED`; restart
page one retaining filters. Older cursors without expiry remain accepted.

Validation returns 422 with field errors: `OFFER_FIELDS_INCOMPLETE`,
`OFFER_INVALID_PRICE`, `OFFER_INVALID_WINDOW`, `OFFER_TZ_REQUIRED`,
`OFFER_LEGACY_CONFLICT`, `OFFER_END_IN_PAST`. Bulk projected errors include row
indices and roll back the entire batch. Existing stale-edit 409/428 remain.
Buyer checkout sends each confirmed `expected_unit_price`; the server resolves
prices after ascending product locks and returns existing `409 PRICE_CHANGED`
on mismatch. Refresh quotes and require another explicit confirmation.
See [scheduled offers](./SCHEDULED_PRODUCT_OFFERS.md) for rollback boundaries.

## Group 2 Sales & Targets contracts

The local Group 2 routes and generated contracts passed phase and full CI v2 on
the pre-recovery-patch snapshot. The later frontend-only recovery fix passed separate final phase/build/coverage
and 210 blocking-browser/15-PWA checks; no same-source full CI claim is made. The route-level authority is
[generated OpenAPI](./openapi.json); the owning
[Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md) document defines metric,
period, privacy, export and task/acceptance policy. The registered surface is summarized below; exact generated schemas remain
authoritative:

| Route family under `/api/v1/admin`     | Intended operations                             | Authority                                                                         |
| -------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------- |
| `/reporting/sales`                     | Summary, `/options`, `/orders`, `/export` reads | reports.read; orders additionally orders.read; export additionally reports.export |
| `/reporting/sales-targets`             | List/create and `/{target_id}` read/patch       | reports.read; writes additionally sales.targets.manage                            |
| `/buyers/{buyer_id}/sales-owner`       | Read/set-clear future-order assignment          | reports.read + buyers.read; write sales.attribution.manage                        |
| `/orders/{order_id}/sales-attribution` | Read/pre-delivery correction                    | reports.read + orders.read; write sales.attribution.manage                        |
| `/orders/{order_id}/sales-adjustments` | History/create and `/{adjustment_id}/reversal`  | reports.read + orders.read; writes additionally sales.adjustments.manage          |

New money/aggregate-piece fields use exact decimal/integer strings. Inclusive
Asia/Colombo dates become half-open UTC bounds; existing order-list UTC and cockpit
contracts stay distinct. Unknown authoritative totals are null with separately
named known subtotals and coverage. Target persisted state and derived progress
state are different fields. No client-submitted achieved state, arbitrary SQL
selectors or hard-delete operation is permitted.

New commands reject extra fields, require reasons and version/operation controls,
and commit audit with business data. New management writes/export reject support
sessions. Optional buyer identity projections additionally require buyers.read.
Export is bounded CSV generated before response, private/no-store/nosniff, with no
silent truncation. Exact response schemas/error codes and compatibility routes
are checked against generated contracts by the passing final phase gate; post-recovery-patch final
phase/build/coverage and blocking-browser/PWA checks passed as composite evidence.
