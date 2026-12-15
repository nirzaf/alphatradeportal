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
The backend exporter regression test separately compares the saved JSON with a
fresh export using the repository-pinned Python dependencies.

The Pydantic 2.14 schema generator no longer emits its earlier decimal-string
regular expressions. Backend Decimal validation still applies its declared
constraints; consumers must not treat the broader string schema as proof that
every string will be accepted by the server.

FastAPI business endpoints are canonical under `/api/v1`. Existing `/api/*`
application callers remain temporarily supported by a compatibility rewrite;
Better Auth remains separately owned under `/api/auth/*`. The catalog cursor
endpoint is intentionally retained at the canonical resource path
`/api/v1/catalog/v2`, not as a global `/api/v2` boundary. The older offset
`/api/v1/catalog` route is deprecated for compatibility.

Facebook Quick Publish sends a Page feed link post. The public `GET /api/v1/business-content/facebook/{revision_id}?product={id}` serves link metadata only for a matching committed publication intent. It omits withdrawn media and private pricing.

## Coordinated application updates

`GET /api/v1/app-updates/state` returns the public release target for the
authenticated user's current portal and that user's pending request for the
target deployment generation. `POST /api/v1/app-updates/request` accepts only
`{expectedDeploymentGeneration}` and records an idempotent self-scoped intent;
the caller cannot select another user, portal, worker URL or release. Both
routes require an active authenticated account and reject Super Admin support
sessions. The response reports `requestRecorded`; it does not claim another
session received or completed the update.

After a new request is committed, connected same-account sessions receive the
payload-free `app.update.requested` event over the authenticated notification
stream. Clients refetch state after stream reconnect, focus and visibility
changes, and through a bounded online poll, so the event is only a wake-up and
not the durable source of truth. Each origin coordinates its own service worker;
one portal's request does not update a different portal's service-worker scope.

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

The Super Admin MCP server is exposed by auth-service at `/api/auth/mcp`. A
Super Admin manages personal, session-bound MCP credentials at
`/api/auth/mcp-access`; creation and revocation require fresh email step-up and
typed confirmation. These Hono routes are not part of FastAPI OpenAPI. They do
not create a new authorization path: each MCP tool calls a fixed existing
`/api/v1` operation using the issuing Super Admin's short-lived session token.
See [Super Admin MCP](./SUPER_ADMIN_MCP.md) for credential setup, tool coverage,
transport configuration, and security behavior.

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

| Method | Path                         | Purpose                                                                                                                                                  |
| ------ | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/users/me`           | Current user profile, including `language_preference`, `status_reason`, and `status_changed_at`                                                          |
| GET    | `/api/v1/users/active`       | Whether the current account is active                                                                                                                    |
| PATCH  | `/api/v1/users/me/profile`   | Active users and verified pending buyers can edit only their own profile fields. Phone and email identity require separate verification.                 |
| GET    | `/api/v1/onboarding/status`  | Onboarding/business-account state with additive `status_reason` and `status_changed_at` for pending/rejected/suspended/disabled screens                  |
| POST   | `/api/v1/onboarding/profile` | Create the pending profile of a verified buyer. Empty input or language alone is valid. Optional business, contact and location fields remain supported. |

### Product referrals and checkout

- `GET /api/v1/business-content/facebook/{revision_id}?product={id}` renders
  public Open Graph metadata for an eligible committed publishing intent.
  The storefront routes `/p/{revision_id}` here and uses the matching numeric
  product for the same-origin return. It never accepts an external destination.
- `GET /api/v1/business-content/product-preview/{product_id}` returns only
  `name` and `image_url` to an eligible pending buyer. It requires
  a current normal session and returns a private non-cacheable response.
- `POST /api/v1/orders` accepts `delivery` containing `recipient_name`,
  `province`, `district`, `city` and `street_address`. Optional fields are
  `business_name`, `business_type` and `save_for_future` (default false).
  Legacy complete profile delivery remains available. A verified
  phone and complete address are required before submission. Use the same exact
  request and idempotency key if the write result is uncertain.
- `POST /api/v1/analytics/referral-progress` requires a current buyer and
  `X-Promotion-Consent-Epoch`. A `journey_id` UUID, integer `product_id` and
  one to nine allowed `stages` yield 204. Stale consent is rejected. The
  browser sends no contact details, URL, credentials, addresses or free text.
  Withdrawal deletes these records. Retention is bounded by 30 days and the
  existing catalog cleanup policy. This does not credit a campaign or prove a sale.

### Portal & catalog

| Method  | Path                                                        | Purpose                                                                                                                                                                                       |
| ------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET     | `/api/v1/portal`                                            | Aggregated payload (products with safe stock fields, `images[]`, active `categories`, orders, retention, stats, unread notification count); admin-only sections populated for admins          |
| GET     | `/api/v1/admin/reporting/retention`                         | Admin-only bounded legacy snapshots and buyer-order activity; supports `page` (default 1) and `limit` (default 20, max 100); Catalog Staff is forbidden                                       |
| GET     | `/api/v1/catalog`                                           | Active product list (paginated); each product includes ordered `images[]`, legacy `image`, and buyer-safe stock visibility                                                                    |
| GET     | `/api/v1/catalog/v2`                                        | Cursor-paginated catalog (default 24, max 100) with `sku`, facets, pg_trgm substring search, stable ordered preferred images, approved enhancements when available, and legacy-image fallback |
| GET     | `/api/v1/catalog/categories`                                | Active configurable product categories                                                                                                                                                        |
| GET     | `/api/v1/catalog/{product_id}`                              | Single product with ordered `images[]`, legacy `image`, and buyer-safe stock visibility                                                                                                       |
| POST    | `/api/v1/analytics/events`                                  | Buyer-only bounded batch of allowlisted catalog analytics events; buyer identity is derived from the authenticated session                                                                    |
| GET/PUT | `/api/v1/analytics/promotion-consent`                       | Read or explicitly change the current Buyer's promotion-attribution consent.                                                                                                                  |
| POST    | `/api/v1/analytics/promotion-consent/intents`               | Prepare an explicit consent choice against the signed state returned by the preceding read.                                                                                                   |
| POST    | `/api/v1/analytics/promotion-observations/intents`          | Prepare a server-generated observation identity after consent, scoped to the current consent epoch.                                                                                           |
| POST    | `/api/v1/analytics/promotion-observations`                  | Record an approved promotion revision using the prepared observation identity and intent.                                                                                                     |
| DELETE  | `/api/v1/analytics/promotion-observations/{observation_id}` | Discard the current Buyer's observation and associated conversions without withdrawing unrelated consent or history.                                                                          |
| GET     | `/api/v1/admin/analytics/promotions/{revision_id}`          | Read rolling aggregate promotion observations, registrations, and placed orders; requires `reports.read` or elevated Super Admin.                                                             |

Promotion attribution is local candidate behavior from migration 074; its
presence in source does not establish production activation. The Buyer routes
require a live normal session, including a phone-verified pre-profile session,
and reject support sessions. Consent is account-scoped and independent of
message preferences. Consent GET is read-only and returns a session-bound state
proof with its remaining lifetime, at most 900 seconds. After an explicit
choice, prepare an intent with that proof and the same returned epoch and
withdrawal version; the PUT accepts the resulting intent. A stale, expired or
mismatched proof is rejected with 409. Refresh the displayed state and obtain
a new explicit choice instead of silently replaying an old one.

Withdrawing consent deletes that account's observations and conversions in the
same transaction. A minimal account-linked withdrawal fence contains an opaque
subject, random version and expiry, and no promotion, click, order or contact
details. It expires logically after 29 days; the periodic cleanup normally has
a day of margin before 30 days, but physical deletion can lag during an outage
or backlog. The approved future-restore policy clears promotion consent and
attribution from the restored copy before reopening; a qualified purge and
verification procedure, including invalidation of pre-restore promotion proofs,
remains a release gate. The local candidate binds proofs to a non-identifying
generation; an isolated test rotated that generation in the same transaction as
an attribution purge. The test is not an operational restore procedure and does
not establish that restored authentication sessions have been reconciled.

Observation preparation requires the `X-Promotion-Consent-Epoch` header and
the approved revision plus an `age_ms` value from zero to less than 30 days. It
returns a server-generated UUID and a session-bound intent that binds those
values to one server-anchored encounter time. The observation POST requires the
same header, UUID, intent, revision and age; retry an ambiguous request with all
of those original values. Age is approximate and client-reported, not trusted
proof of when a link was clicked. An eligible first observation returns
`accepted: true`; an unknown or ineligible revision returns `accepted: false`.
The server does not extend the recorded time on retry. The epoch-scoped DELETE
returns 204 for a discarded, already removed, unknown or stale-epoch observation.
Invalid, mismatched or expired intents return 409.

The Buyer client keeps promotion attempts and their original retry intents in
memory only. A reload loses the identifier needed to selectively remove an
ambiguous observation; the Buyer can instead explicitly ensure consent is
disabled, which withdraws consent and removes the account's promotion history.
The UI confirms that action only after a matching fresh read. On startup it
tries to remove the former promotion recovery key from session storage; copies
already held by other tabs remain until those tabs run the updated code or close.

The server attributes a registration submitted for approval or a placed order
to the most recent still approved observation within 30 days. Later cancellation
or rejection does not remove the placed-order event. Attribution is best effort:
optional analytics failure or a bounded lock timeout does not block signup or
checkout.

The Admin result counts distinct consenting Buyers with recorded observations,
not all clicks or Meta reach, plus recorded registrations and orders. Results
exclude records at 30 days and can decrease on withdrawal. A bounded worker
deletes expired records; physical deletion may lag during an outage or backlog.
No Meta reporting access or external event delivery is implied.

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

| Method          | Path                                                                                    | Purpose                                                                                                                                                 |
| --------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET/POST/DELETE | `/api/v1/buyer/saved-products`, `/api/v1/buyer/saved-products/{product_id}`             | Server-owned saved products; legacy browser favourites can be explicitly imported once                                                                  |
| GET/PUT/DELETE  | `/api/v1/buyer/draft-cart`                                                              | Persist and clear the buyer's cart snapshot without reserving inventory or creating an order                                                            |
| GET/PATCH       | `/api/v1/buyer/notification-preferences`                                                | Read or partially update promotional, back-in-stock, and optional order-status in-app/email/SMS preferences; first-use defaults initialize idempotently |
| GET             | `/api/v1/notifications/stock-alerts`                                                    | List the current buyer's active back-in-stock subscriptions                                                                                             |
| POST/DELETE     | `/api/v1/notifications/stock-alerts`, `/api/v1/notifications/stock-alerts/{product_id}` | Subscribe or unsubscribe while inventory is enabled; availability is `stock - reserved_stock`                                                           |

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

`GET /api/v1/admin/products/export` streams all catalog products, including
archived products, as UTF-8 CSV. It requires `catalog.read` and a normal Admin
or Catalog Staff session; support sessions cannot export. Text cells are
protected against spreadsheet formula interpretation on initial import.
Filters and pagination do not limit the download.

Admin Buyer status updates can include `expected_status` from the current
Buyer row. If it differs from the locked account, the API returns
`409 BUYER_STATUS_CHANGED` before writing. A successful response reports
`notification_queued` when an email or SMS was queued and `cleanup_status`
for the separate session cleanup. A queued message has no delivery confirmation.

| Method       | Path                                                            | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET          | `/api/v1/admin/buyers`                                          | List buyers with status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| PATCH        | `/api/v1/admin/buyers/{buyer_id}/status`                        | Apply a canonical Buyer transition. Rejection/suspension/disable and rejected-to-active reconsideration require a reason; returns conflict for invalid transitions. Approval does not verify email ownership                                                                                                                                                                                                                                                                                                        |
| POST         | `/api/v1/admin/catalog`                                         | Catalog sync                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| PUT          | `/api/v1/admin/catalog`                                         | Replace catalog in the legacy bulk-sync contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| GET          | `/api/v1/admin/orders`                                          | All orders                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| GET          | `/api/v1/admin/orders/{order_id}`                               | Order detail with adjustment audit records                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| POST         | `/api/v1/admin/orders/{order_id}/approve`                       | Approve a pending order; issues versioned invoice metadata/token, queues retryable PDF caching, and queues a Text.lk SMS with a 7-day download link                                                                                                                                                                                                                                                                                                                                                                 |
| POST         | `/api/v1/admin/orders/{order_id}/reject`                        | Reject a pending order with a structured `reason_code` (`out_of_stock`, `customer_request`, `quality_issue`, `pricing_discrepancy`, `discontinued`, `logistics_limit`, `other`) plus optional `custom_reason` Field rejections retain their HTTP 422 status and add submitted field paths in the error envelope.                                                                                                                                                                                                    |
| POST         | `/api/v1/admin/orders/{order_id}/alter`                         | Reduce/remove `submitted` order items only. A meaningful overall reason is required; `custom_reason` is required when `reason_code` is `other`, and optional per-item reasons override it. Full removal changes `submitted → rejected`; any non-submitted alteration returns `409 ORDER_ITEMS_FROZEN_AFTER_APPROVAL` without changing commercial or invoice state Field rejections retain their HTTP 422 status and add submitted field paths in the error envelope.                                                |
| PATCH        | `/api/v1/admin/orders/{order_id}/status`                        | Advance fulfilment state                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| PUT          | `/api/v1/admin/orders/{order_id}/items`                         | Update fulfilment quantities on approved/processing orders; explicitly saved zero means none shipped, untouched lines default to the ordered quantity, and updates lock the Order and OrderItem rows to serialize with dispatch A stale fulfilment state returns `422 ORDER_FULFILLMENT_STATE_CHANGED`.                                                                                                                                                                                                             |
| POST         | `/api/v1/admin/orders/{order_id}/shipment`                      | Record shipment; optional status is lifecycle-validated (`422` for unknown values, `409` for illegal transitions) before carrier/tracking mutation                                                                                                                                                                                                                                                                                                                                                                  |
| POST         | `/api/v1/admin/products`                                        | Create product; pack size and stock are optional (stock defaults to 0); `sku` is optional. An omitted or blank value auto-generates a unique `ATC-{CAT}-{YYMMDD}-{RAND}` SKU (`RAND` is six characters). An explicit SKU is trimmed and capped at 60 characters (`422` above that), and a collision returns `409 SKU_ALREADY_EXISTS` without retry. An explicit `null` returns `422`. Generated collisions are retried internally (5 attempts) and return `409 SKU_ALREADY_EXISTS` only when every attempt collides |
| GET          | `/api/v1/admin/products`                                        | Paginated products with search, category, stock, and active/archive filters (fixed maximum 10 rows)                                                                                                                                                                                                                                                                                                                                                                                                                 |
| GET          | `/api/v1/admin/products/sku-availability`                       | Debounced SKU uniqueness check; optional `exclude_product_id` ignores the product being edited; the database constraint remains authoritative                                                                                                                                                                                                                                                                                                                                                                       |
| GET          | `/api/v1/admin/products/{product_id}`                           | Authoritative Admin product detail including exact stock, buyer visibility, inactive products, description, operational metadata, ordered images, enhancement state, and update version                                                                                                                                                                                                                                                                                                                             |
| PATCH        | `/api/v1/admin/products/{product_id}`                           | Partial product update; an optional nonblank `sku` is trimmed, limited to 60 characters and may be changed by catalog writers; duplicates return `409 SKU_ALREADY_EXISTS`, with the database uniqueness constraint authoritative. `low_stock_threshold` is nullable, non-negative, measured in sellable units, and requires `inventory.alerts.manage`                                                                                                                                                               |
| GET          | `/api/v1/admin/inventory/low-stock-alerts`                      | Read versioned selected and eligible staff recipients; no email addresses are returned                                                                                                                                                                                                                                                                                                                                                                                                                              |
| PUT          | `/api/v1/admin/inventory/low-stock-alerts`                      | Replace selected recipient IDs with an `expectedVersion` guard; Admin-only `inventory.alerts.manage` capability, not granted by default                                                                                                                                                                                                                                                                                                                                                                             |
| GET          | `/api/v1/admin/tasks`                                           | List assigned or manager-visible tasks with status, priority, assignee, overdue, and bounded page filters                                                                                                                                                                                                                                                                                                                                                                                                           |
| GET/POST     | `/api/v1/admin/tasks/{task_id}/comments`                        | Read a bounded private comment page or append a replay-safe, immutable task comment                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| GET/POST/PUT | `/api/v1/admin/promotions` and `/api/v1/admin/promotions/*`     | Author product-based immutable revisions, submit and independently review them, and schedule or cancel approved banner windows                                                                                                                                                                                                                                                                                                                                                                                      |
| PUT          | `/api/v1/admin/products/{product_id}`                           | Full product replacement; an omitted or blank `sku` keeps the stored SKU, and an explicit `null` returns `422`                                                                                                                                                                                                                                                                                                                                                                                                      |
| PATCH        | `/api/v1/admin/products/{product_id}/status`                    | Audited archive/restore; archival requires a reason                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| POST         | `/api/v1/admin/products/bulk-upsert`                            | Spreadsheet bulk import; each row may omit or blank `sku` to receive a generated unique SKU, distinct from every other generated and explicit SKU in the payload; an explicit `null` returns `422`, and per-row errors stay keyed by row index                                                                                                                                                                                                                                                                      |
| GET          | `/api/v1/admin/categories`                                      | List configurable product categories                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| POST         | `/api/v1/admin/categories`                                      | Create a configurable product category                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| PATCH        | `/api/v1/admin/categories/{category_id}`                        | Rename, reorder, enable, or disable a category; deactivation with active products returns `CATEGORY_HAS_ACTIVE_PRODUCTS`                                                                                                                                                                                                                                                                                                                                                                                            |
| DELETE       | `/api/v1/admin/categories/{category_id}`                        | Delete an unassigned leaf subcategory; roots are not deletable, categories with children return `CATEGORY_HAS_CHILDREN`, and any primary or optional product assignment (including archived products) returns `CATEGORY_HAS_PRODUCTS`                                                                                                                                                                                                                                                                               |
| POST         | `/api/v1/admin/upload/product-images`                           | Upload 1–12 product images (`files` multipart fields, 5 MB each)                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| POST         | `/api/v1/admin/upload/product-image`                            | Compatibility upload route for a single image (use the plural route for new clients)                                                                                                                                                                                                                                                                                                                                                                                                                                |
| POST         | `/api/v1/admin/upload/product-images/release`                   | Cancel administrator-owned pending staged uploads                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| POST         | `/api/v1/admin/products/{product_id}/image-enhancements`        | Manually queue selected original images for asynchronous enhancement; returns 409 when a previous provider dispatch has an unresolved outcome                                                                                                                                                                                                                                                                                                                                                                       |
| GET          | `/api/v1/admin/products/{product_id}/image-enhancements`        | Read original, approved, and candidate URLs plus processing/review state                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| POST         | `/api/v1/admin/products/{product_id}/image-enhancements/review` | Atomically approve or reject selected pending candidates                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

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

`POST /api/v1/admin/products/{product_id}/selling-unit-correction` is the
explicit audited path for correcting a previously mis-entered unit while free
stock exists. It requires `catalog.prices.write`, the current
`expected_updated_at`, a corrected unit definition, the unchanged current
price/previous-price/offer snapshot, `confirmed_metadata_only: true`, and a
10–500-character reason. The server locks the product, verifies initialized
ledger totals, and rejects reservations, non-sellable stock, active orders or
claims, unfinished returns/counts/adjustments, unexpired catalog previews, and
active customer price rules. It changes only the unit fields and unit version;
stock, prices, offers, orders, invoices, and movement history remain unchanged.
Ordinary PATCH/PUT, import, and bulk paths retain the existing unit-change
inventory guard.

### Staff low-stock settings (migration 069)

The dedicated `inventory.alerts.manage` capability is Admin-only, requires
`catalog.read`, and is not granted to either default staff role. `GET` accepts
an optional literal substring `search` up to 80 characters and returns a
configuration `version`, `selectedRecipients`, at most 100 `eligibleRecipients`,
and `eligibleTruncated`. Recipient records contain ID, display name, role,
status, and eligibility; email addresses are not exposed. A selectable recipient
must be an active Admin or Catalog Staff account with current `inventory.read`.

`PUT` accepts `expectedVersion` and at most 100 unique canonical decimal
`recipientIds`. Stale configuration returns `409 LOW_STOCK_SETTINGS_CONFLICT`;
an inactive, wrong-role, or currently unauthorized recipient returns
`422 LOW_STOCK_RECIPIENT_INELIGIBLE`. Empty recipients are valid and mean no
notifications will be delivered. Product PATCH threshold edits and recipient
settings require this capability; reads and notifications revalidate current
recipient eligibility. Delivery is in-app only. Migration 069 requires a
verified Recovery Point and controlled release; this API contract alone is not
evidence of production activation.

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

### Private Admin order activity

`GET /api/v1/admin/orders/{order_id}/activity` requires the live Admin/elevated
Super Admin boundary and `orders.read` (the elevated security plane retains its
existing rules). Buyer and Catalog Staff access are denied. The canonical positive
decimal order ID is bounded by PostgreSQL bigint; `page` defaults to 1 and `limit`
to 25 (maximum 100). Nonexistent orders return 404. Responses are private/no-store.

The independent `ActivityPage` combines status history and private notes, ordered
by UTC timestamp descending, source kind ascending, then source ID descending.
It contains rows, total_count, page and limit. Source IDs and person IDs are
strings. Actor/operator projections contain only ID, display name, current status
when available and name provenance: captured, current_profile or unknown. Emails,
phones, auth/session/support-grant identifiers are excluded. Historical names are
not backfilled; future transitions and submissions capture names in their owning
transaction, including the real support operator when present. Read queries batch
profile joins; they never repair historical records. The shared Buyer order detail
schema remains unchanged.

`POST /api/v1/admin/orders/{order_id}/notes` requires `orders.manage` and rejects
support sessions before replay/mutation. The body has only `body` (trimmed plaintext,
1–2000 characters, no NUL) and a canonical lowercase UUID `operation_id`. Unknown
fields are rejected. Validation responses for this private activity router do not
echo note input. Service exceptions use coded detail dictionaries; the established
HTTP handler exposes the code and legacy detail string plus a safe message/trace ID.

The command refreshes authority under the policy fence, locks the operation UUID
and order, then creates one note and one same-transaction audit containing only
note/order IDs and body length. Function-scoped transaction ownership commits
before success bytes. Response fields are string note/order IDs, operation_id,
created_at, status=recorded and replayed. An exact authorized retry returns the
same ID with replayed=true; changed text/order or another actor using that UUID
returns OPERATION_CONFLICT without note content. Current permission/session checks
precede replay. Terminal orders accept contextual notes without state, stock,
invoice or delivery effects. There is no edit/delete command, notification fanout,
attachment or automatic mutation replay.

The Admin order dialog now includes the private activity panel (T005), with
permission-gated read/editor controls, localized name-provenance labels, pagination,
and plain-text notes. An unresolved note body/UUID is sealed in the existing
memory-only QueryClient through same-identity close/reopen; explicit retry reuses
both. Principal/access changes clear it. Ordinary network failures retain the draft;
authorization failures hide the private content. Successful submission invalidates
only the selected order activity. No reconnect-triggered POST is introduced.

### Inactive inventory location master (T006–T007)

`GET /api/v1/admin/inventory/locations` requires inventory.read through the existing
live staff/elevated Super Admin gate. It lists roots when parent_id is absent, or
immediate children of a canonical decimal parent_id. Search (maximum 120 characters)
is a literal name/code substring, with page ≥1 and limit 1–100. include_inactive
opts into archived rows. Response IDs are decimal strings; rows include bounded
path labels/IDs, localized labels, active/version and the virtual-system flag. A
selected parent is returned even when it has no children; missing parents return
RESOURCE_NOT_FOUND. Private/no-store applies to all three methods.

`POST` on that collection requires inventory.locations.manage (not granted by
default) and rejects support sessions. LocationCreate accepts canonical operation_id,
four-level kind, nullable canonical parent_id for warehouses only, normalized
uppercase code, name and optional ta/si labels. Parent/code/ancestry/system identity
cannot later change. Root-to-parent locks serialize sibling/archive races; one
same-transaction audit accompanies a successful create. Exact authorized UUID retry
returns its immutable creation receipt (id, version=1, status=created, operation_id,
replayed), even when the current node has subsequently been renamed. Another actor
or changed semantic body conflicts without exposing its result.

`PATCH /api/v1/admin/inventory/locations/{location_id}` requires the same write
capability and support prohibition. It accepts expected_version plus a nonempty
subset of name/localized/active; null or immutable-field patches are invalid. It
returns id/version/status=recorded. Stale versions fail VERSION_CONFLICT; virtual
nodes fail LOCATION_SYSTEM_PROTECTED; descendants, nonzero balances and existing
allocations prevent archive with LOCATION_IN_USE.
Other coded conflicts include LOCATION_PARENT_INVALID, LOCATION_PARENT_INACTIVE,
LOCATION_CODE_EXISTS and OPERATION_CONFLICT. No hard-delete route exists. Request
validation can include allowlisted form fields under `data.errors`. Supplied
values and diagnostics stay private.

The Admin Inventory → Locations UI owns locationParent/locationSearch/locationPage
in URL state and omits the default inventoryTab=locations. It preserves unrelated
query namespaces and uses canonical bigint text IDs throughout. Conflict/uncertain
edit responses retain fields and require an explicit latest-version read before
resubmission; uncertain creates seal the exact operation/body for manual retry.
No reconnect POST or durable client storage is introduced. Virtual nodes have no
edit control and remain protected by the API independently.

This stage does not activate location stock. Balance/allocation archive guards
exist in T009; unfinished count/return guards and actual receipt races join the
master guard when their owning later tasks land;
the complete inventory writer/reconciliation wave is required before release.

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

| Method | Path                                | Purpose                                                                                                                                                     |
| ------ | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/auth/super-admin/request-otp` | Request an OTP email (requires an active Super Admin session); success returns `expiresIn` and `resendAfterSeconds`, while throttling returns `Retry-After` |
| POST   | `/api/auth/super-admin/verify-otp`  | Verify OTP, returns an elevated session valid for seven days                                                                                                |

### Auth — Admin email OTP (auth-service)

| Method | Path                          | Purpose                                                                                                                                                               |
| ------ | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/auth/admin/request-otp` | Request a session-bound Admin email OTP (active Admin session required); success returns `expiresIn` and `resendAfterSeconds`, while throttling returns `Retry-After` |
| POST   | `/api/auth/admin/verify-otp`  | Verify the Admin email OTP and stamp `mfaVerifiedAt` on the current session                                                                                           |

### Auth — Buyer mobile (auth-service)

| Method   | Path                                            | Purpose                                                                                         |
| -------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| POST     | `/api/auth/buyer/register`                      | Stage a registration with phone and password. SMS acceptance is mandatory.                      |
| POST     | `/api/auth/phone-number/send-otp`               | Send or resend the mobile verification code by SMS and the registered real email when available |
| POST     | `/api/auth/phone-number/verify`                 | Verify ownership; optionally update an authenticated buyer's number                             |
| POST     | `/api/auth/sign-in/phone-number`                | Sign in with verified mobile number and password                                                |
| POST     | `/api/auth/phone-number/request-password-reset` | Send a password-recovery SMS OTP without account enumeration                                    |
| POST     | `/api/auth/phone-number/reset-password`         | Consume the SMS OTP and set a new password                                                      |
| POST     | `/api/auth/request-password-reset`              | Send an email recovery link only when the real contact email is verified                        |
| POST     | `/api/auth/buyer/add-email`                     | Send a verification link for an active phone-verified buyer to add a real email                 |
| POST/GET | `/api/auth/verify-email`                        | Confirm an add-email verification token; GET redirects to the buyer portal                      |

`POST /api/auth/buyer/register` requires `phoneNumber` and `password`. Legacy `email` and `name` are optional. Existing phone-only accounts can still sign in. The success response remains
`{ otpRequired: true, maskedPhoneNumber, expiresIn }`. It stores only a
short-lived encrypted pending record and a password hash; it does not create or
bind a user or credential before the phone OTP is verified. SMS and optional
email delivery run concurrently, but Text.lk SMS acceptance is mandatory; email
is a supplemental copy and cannot satisfy delivery by itself. After successful
phone verification, the auth service creates the credential identity and
requests a separate Better Auth email-verification link for a supplied real
email. Email sign-in remains unavailable until that link is used. If SMS
delivery fails, the pending registration and OTP row are removed and the route
returns `503` with `{ "error": "OTP_DELIVERY_UNAVAILABLE" }`. Existing
identities are never removed by this cleanup and continue to return `409
ACCOUNT_ALREADY_EXISTS`. A phone verification without a staged registration
cannot create a user. Password-recovery and later phone-change OTPs remain
SMS-only.

### Super Admin (backend)

All `/api/v1/super-admin/*` routes require the `super_admin` role and a valid
seven-day email-OTP elevation. Mutations additionally require a fresh 15-minute
step-up timestamp, plus their reason and server-validated typed confirmation.
This step-up does not issue another OTP; a new email OTP is required only after
the seven-day session elevation expires.

The locally implemented `order_webhook_receiver_url` setting accepts an empty
value or an HTTPS URL without credentials, query, or fragment. It stores an
address for future setup only: webhook capture and delivery remain disabled in
production. Do not put secrets in the URL path. Production transport and receiver
approval are separate outstanding work.

| Method   | Path                                                                     | Purpose                                                                                                                                                                                                                                                                  |
| -------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET      | `/api/v1/super-admin/users`                                              | List users with search, status filter, pagination                                                                                                                                                                                                                        |
| PATCH    | `/api/v1/super-admin/users/{user_id}/status`                             | Change user status (active/suspended/disabled)                                                                                                                                                                                                                           |
| POST     | `/api/v1/super-admin/users/{user_id}/mfa-reset`                          | Reset a user's MFA (revokes sessions)                                                                                                                                                                                                                                    |
| POST     | `/api/v1/super-admin/users/{user_id}/password-reset`                     | Auth-owned atomic security cutoff/audit before recovery delivery; receipt separates security_committed from notification_sent                                                                                                                                            |
| POST     | `/api/v1/super-admin/users/{user_id}/sessions/revoke`                    | Reason/confirmation plus optional operation_id (server UUID default); new clients supply stable UUID; returns ok and action receipt                                                                                                                                      |
| PATCH    | `/api/v1/super-admin/users/{user_id}/role`                               | Promote active Admin to Super Admin or demote Super Admin to Admin                                                                                                                                                                                                       |
| POST     | `/api/v1/super-admin/users/bulk-status`                                  | Bulk status change (up to 100 users)                                                                                                                                                                                                                                     |
| GET      | `/api/v1/super-admin/orders`                                             | List all orders with search, status filtering, pagination, and override impact preview for approved/rejected orders                                                                                                                                                      |
| POST     | `/api/v1/super-admin/orders/{order_id}/override-decision`                | Override an approved decision to rejected or a rejected decision to approved                                                                                                                                                                                             |
| GET      | `/api/v1/super-admin/settings`                                           | Get runtime system settings                                                                                                                                                                                                                                              |
| PATCH    | `/api/v1/super-admin/settings`                                           | Update runtime system settings                                                                                                                                                                                                                                           |
| GET      | `/api/v1/admin/business-content`                                         | Read the approved customer-facing delivery, payment, warehouse, and finance content                                                                                                                                                                                      |
| PATCH    | `/api/v1/admin/business-content`                                         | Update allowlisted business content with an audited reason; banner values are controlled by approved promotion revisions and direct legacy banner writes are rejected                                                                                                    |
| POST     | `/api/v1/admin/business-content/broadcast`                               | Queue a durable campaign only for an approved `promotionRevisionId` after a matching audience preview; retain the same `Idempotency-Key` for an exact retry                                                                                                              |
| POST     | `/api/v1/admin/business-content/broadcast/preview`                       | Count the selected approved revision audience with SQL aggregation; a changed count blocks submission and requires a fresh preview                                                                                                                                       |
| GET      | `/api/v1/admin/business-content/broadcast/{job_id}`                      | Read durable campaign state and recipient progress                                                                                                                                                                                                                       |
| GET/POST | `/api/v1/admin/promotions`                                               | List product promotion revisions or create an immutable revision                                                                                                                                                                                                         |
| GET      | `/api/v1/admin/promotions/products`                                      | List eligible active products, search by name or SKU with `productSearch`, or resolve one exact `productId`                                                                                                                                                              |
| GET      | `/api/v1/admin/promotions/revisions/{revision_id}`                       | Read one exact saved revision, including historical lifecycle state, under existing Marketing Hub read permission                                                                                                                                                        |
| PUT      | `/api/v1/admin/promotions/{draft_id}`                                    | Create the next draft revision using an expected version and stable operation ID                                                                                                                                                                                         |
| POST     | `/api/v1/admin/promotions/revisions/submit`                              | Submit an immutable revision for independent review                                                                                                                                                                                                                      |
| POST     | `/api/v1/admin/promotions/revisions/review`                              | Approve, reject, or revoke a revision; author self-approval is rejected                                                                                                                                                                                                  |
| POST     | `/api/v1/admin/promotions/schedules`                                     | Schedule a reviewed banner for a timezone-aware half-open window; overlapping windows conflict                                                                                                                                                                           |
| POST     | `/api/v1/admin/promotions/schedules/{schedule_id}/cancel`                | Cancel a scheduled banner with a version guard and optional note                                                                                                                                                                                                         |
| POST     | `/api/v1/admin/facebook/oauth/start`                                     | Start Page Login with one-time state bound to an active, OTP-verified Admin session                                                                                                                                                                                      |
| GET      | `/api/v1/admin/facebook/callback`                                        | Validate the one-time session-bound OAuth state and redirect with an opaque, short-lived handoff code                                                                                                                                                                    |
| POST     | `/api/v1/admin/facebook/oauth/candidates`                                | List eligible Pages for the current OAuth handoff without returning Page tokens                                                                                                                                                                                          |
| POST     | `/api/v1/admin/facebook/oauth/complete`                                  | Store the chosen Page token encrypted at rest and consume the handoff code                                                                                                                                                                                               |
| GET      | `/api/v1/admin/facebook/pages`                                           | List connected Pages without credentials and report whether OAuth can be started                                                                                                                                                                                         |
| POST     | `/api/v1/admin/facebook/pages/{page_id}/check`                           | Check Page identity, token and posting grant with Meta; `Cache-Control: no-store`                                                                                                                                                                                        |
| DELETE   | `/api/v1/admin/facebook/pages/{page_id}`                                 | Disconnect a Page and clear its stored token; does not revoke Meta-side app permissions                                                                                                                                                                                  |
| GET      | `/api/v1/admin/facebook/publications/{revision_id}?pageId={page_id}`     | Read publication status for one revision and Page                                                                                                                                                                                                                        |
| GET      | `/api/v1/admin/facebook/publications`                                    | Read bounded publishing-attempt history with legacy offset and additive filters, stable cursor, attempt counts, and server-derived retry availability                                                                                                                    |
| POST     | `/api/v1/admin/facebook/publish/preview`                                 | Preview a single Page post from an Admin or elevated Super Admin's own current draft; returns a five-minute confirmation token without contacting Meta or writing an approval                                                                                            |
| POST     | `/api/v1/admin/facebook/publish`                                         | Publish one approved revision or explicitly confirm an Admin or elevated Super Admin's own draft; exact operation replays return the stored attempt, unknown attempts never resend, and a retry requires an explicit fresh preview after a confirmed retryable rejection |
| GET      | `/api/v1/admin/claims`                                                   | List buyer replacement/damaged-item claims for Admin review                                                                                                                                                                                                              |
| PATCH    | `/api/v1/admin/claims/{claim_id}`                                        | Move a claim through `under_review`, `approved`, `rejected`, or `cancelled`, with audit, notification, and email outbox effects                                                                                                                                          |
| GET      | `/api/v1/admin/claims/{claim_id}/attachments/{attachment_id}`            | Download a private claim attachment after Admin authorization                                                                                                                                                                                                            |
| POST     | `/api/v1/feedback`                                                       | Submit multipart authenticated Buyer Portal feedback with required diagnostics and a sanitized screenshot normally required; source and identity snapshots are assigned server-side                                                                                      |
| POST     | `/api/v1/admin/feedback`                                                 | Submit multipart authenticated Admin Console feedback with required diagnostics and a sanitized screenshot normally required; requires the existing Admin email-OTP gate                                                                                                 |
| GET      | `/api/v1/super-admin/feedback`                                           | List bounded newest-first feedback entries with status, source, category, search, date, and pagination filters                                                                                                                                                           |
| GET      | `/api/v1/super-admin/feedback/{feedback_id}`                             | Read one feedback entry, including its server-side identity snapshot and internal notes                                                                                                                                                                                  |
| PATCH    | `/api/v1/super-admin/feedback/{feedback_id}`                             | Update only status and internal notes; requires a fresh Super Admin step-up and creates a sanitized audit event                                                                                                                                                          |
| GET      | `/api/v1/super-admin/feedback/{feedback_id}/attachments/{attachment_id}` | Retrieve a feedback screenshot inline or diagnostic JSON as a private authenticated Super Admin response; no public URL is returned                                                                                                                                      |
| GET      | `/api/v1/business-content`                                               | Public explicitly allowlisted customer-facing business content projection (no private/runtime secrets)                                                                                                                                                                   |
| GET      | `/api/v1/super-admin/database/entities`                                  | List the fixed registry of inspectable operational entities, fields, filters, sorting, and domain actions                                                                                                                                                                |
| GET      | `/api/v1/super-admin/database/entities/{entity}/records`                 | Read a bounded, filtered, sorted, redacted page of operational records; no mutation methods are exposed                                                                                                                                                                  |
| GET      | `/api/v1/super-admin/logs/sources`                                       | List Loki service labels available to the live-log console                                                                                                                                                                                                               |
| GET      | `/api/v1/super-admin/logs`                                               | Query redacted Loki entries by service, level, text, time window, and incremental cursor                                                                                                                                                                                 |
| GET      | `/api/v1/super-admin/logs/export`                                        | Download a bounded redacted INFO-only log query as JSON (`{"rows":[]}` when no INFO entries match); the UI reports no matches without downloading an empty file                                                                                                          |
| GET      | `/api/v1/super-admin/audit-logs`                                         | Combined audit logs filtered by source, event, actor, target, and date                                                                                                                                                                                                   |
| GET      | `/api/v1/super-admin/audit-logs/export`                                  | Download the same filtered audit logs as formula-safe CSV or JSON with a 50,000-row cap (`format=csv\|json`; CSV is the default)                                                                                                                                         |
| GET      | `/api/v1/super-admin/system/health`                                      | Independent database, auth-service, object-storage, outbox, and image-worker diagnostics                                                                                                                                                                                 |
| GET      | `/api/v1/super-admin/image-enhancements/usage`                           | View bounded AI enhancement job/provider-attempt totals and daily activity for the current month or a supplied UTC date range (maximum 367 days)                                                                                                                         |
| GET      | `/api/v1/super-admin/image-enhancements/audit`                           | Review per-image original/output URLs, requested/executed/provider model metadata, verification status, and up to 10 sanitized failed-attempt diagnostics per job                                                                                                        |
| GET      | `/api/v1/super-admin/communications/usage`                               | View successful provider-accepted Email and SMS delivery totals for a custom date range or month filter                                                                                                                                                                  |
| GET      | `/api/v1/super-admin/communications/transactions`                        | View paginated verified useSend mail lifecycle events with event/search/date filters; search supports recipient/sender/subject/template prefixes and exact provider email/call, delivery-key, and correlation IDs; elevated Super Admin only                             |
| GET      | `/api/v1/super-admin/cockpit/summary`                                    | Read the protected Super Admin cockpit summary: period-scoped buyer, commercial-order, catalog/inventory, communication-ledger, queue, health, security, and bounded activity metrics                                                                                    |
| POST     | `/api/v1/super-admin/maintenance/outbox/retry`                           | Retry terminal outbox entries through the supported audited maintenance contract                                                                                                                                                                                         |
| POST     | `/api/v1/super-admin/image-enhancements/reprocess`                       | Queue up to 100 products for forced image reprocessing with a reason; returns 409 when a previous provider dispatch has an unresolved outcome                                                                                                                            |
| GET      | `/api/v1/super-admin/backups/summary`                                    | Read sanitized backup health, RPO/RTO thresholds, worker/queue status, and recovery-quarantine state                                                                                                                                                                     |
| GET      | `/api/v1/super-admin/backups/jobs`                                       | List bounded metadata for host backup and staged-recovery jobs                                                                                                                                                                                                           |
| GET      | `/api/v1/super-admin/backups/jobs/{job_id}`                              | Read one sanitized backup/recovery job                                                                                                                                                                                                                                   |
| GET      | `/api/v1/super-admin/recovery-points`                                    | List paired database/media recovery-point metadata                                                                                                                                                                                                                       |
| POST     | `/api/v1/super-admin/backups/operations/{operation}`                     | Start one fixed safe host operation with audited reason and typed confirmation                                                                                                                                                                                           |
| POST     | `/api/v1/super-admin/restores/{recovery_point_id}/stage`                 | Stage a verified recovery point without modifying production                                                                                                                                                                                                             |
| POST     | `/api/v1/super-admin/restores/{job_id}/validate`                         | Validate a staged recovery job without production cutover                                                                                                                                                                                                                |

The OAuth callback reports limited Page discovery when Meta indicates more
results and no eligible Page was found within five responses or the discovery budget. The
callback continues to use the existing one-time state and handoff contract.

**Facebook connections** — Elevated, normal-session Super Admins can read
`GET /api/v1/super-admin/facebook/pages` for connected Pages, their connection
timestamps, latest persisted `health` and nullable `verifiedAt`. The existing
`POST /api/v1/admin/facebook/pages/{page_id}/check` requires the current
marketing permission, rejects support sessions and accepts no provider input.
Both responses use `Cache-Control: no-store`. The server can reuse a result for
one minute on the same connection version. It checks the issuing app, Page
identity, validity and publishing scope. `expiresAt` and `dataAccessExpiresAt`
are separate nullable UTC deadlines. A missing date conveys no lifetime promise.
The check stores only diagnostic facts and notification state. It cannot
authorize a post or override the publication ledger.

**Direct Facebook confirmation:** The preview returns the Page name and ID, saved
image URL, caption, link and language. Send its `previewToken` in the existing
publish body after explicit confirmation. The API rechecks the email-OTP session,
live `business.settings.manage` grant, draft ownership, current revision and
Page connection. Changing the Page, language, revision, session or connection
invalidates the preview. Without the token, independent approval is still required.
A draft publication does not write a promotion decision. The unique Page/revision
publication row remains the server-side active-intent fence, while migration 077
stores each attempt in an append-only history ledger. Exact operation replays
return that stored attempt without contacting Meta. A request accepted by the
application but not confirmed by Meta remains `unknown` and cannot be retried;
stale `publishing` attempts are converted to `unknown` on a later authorized
read. No reliable provider lookup is used to infer a missing post. Only a
provider-confirmed, retryable rejection can be retried, with a new operation ID,
fresh saved-revision and Page preview, and explicit confirmation. Audit events
record actor, Page, revision, attempt number, sanitized error code, correlation
ID, outcome and Meta post ID without credentials or raw provider errors. The
authorized publication-history response provides product/revision, Page,
language, submitter, timestamp, status and a post link only when a provider post
ID was persisted. Each attempt also reports `retryAvailability` as one of
`eligible`, `reconnect_required`, `wait`, `not_current`, `not_authorized`,
`not_retryable`, `unknown_outcome`, `publishing` or `published`. The legacy
`retryable` field is true only for `eligible`. `retryAvailableAt` is populated
only for the existing one-minute rate-limit delay; it is derived from the saved
attempt time and is not a provider guarantee. Clients may refresh eligibility
when that time passes, but must never publish automatically. Existing clients
that ignore the new fields continue to receive the original response shape and
retryable value.

History filtering is additive. `pageId` is a canonical decimal string;
`productId` is positive; `revisionId` is a canonical UUID; `status` is one of
`published`, `failed`, `publishing`, or `unknown`; and `language` is `en`, `ta`,
or `si`. `createdFrom` is inclusive and `createdTo` is exclusive; both require
timezone-aware ISO 8601 timestamps and, when supplied together, `createdFrom`
must be earlier. `productSearch` is a trimmed literal substring of the saved
product-name snapshot (1–80 characters), so SQL wildcard characters are treated
literally. The response `total` applies all filters including selected status.
`statusCounts` reports counts for all four attempt statuses using the other
filters but before the selected status filter; retries count as separate
attempts. Cursor requests provide both `beforeCreatedAt` and
`beforeOperationId`, use the existing descending `(created_at, operation_id)`
ordering, and cannot be combined with nonzero `offset`. `nextCursor` is null
when no later page is available. Cursor pages are a live view and can reflect
status changes between requests; they are not a frozen history snapshot.

Recovery-point responses include optional `evidenceScope`: `routine_backup` or
`release_checkpoint`. Older records may omit it. `verified` reports successful
metadata checks; it does not claim an executed restore or independent recovery
qualification.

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
stage, safe application/provider error codes, HTTP status, an allowlisted
provider request ID when supplied, and provider/attempt durations. Provider
response messages and bodies, prompts, credentials, and image bytes are never
retained in this record.
Older jobs without these records remain without historical diagnostics; they
cannot be reconstructed from the stored error code alone.

## Notes

- Authentication and business emails are rendered and sent by the auth
  service. Production uses the UseSend HTTPS API; Resend is the supported
  fallback selected with `MAIL_FALLBACK_PROVIDER`. The same 27 branded
  templates, each defined for English, Sinhala, and Tamil, provide
  embedded-logo HTML and plain-text parity, with available
  decision reasons, order references, and status context. Provider secrets are
  deployment-only.
- The backend schema head is `062_order_activity`. Migration 013 adds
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

Inventory persistence note (T009): the repository schema now contains inactive
location balances, operation receipts, immutable movements and order-line allocations.
At the T009 checkpoint it had no balance/movement/receipt HTTP API; T014 below now
adds documented receipt/transfer/picking commands. Existing products remain
inventory_initialized=false with unchanged stock/reserved and unknown historical
facts. New inventory reads must distinguish this from observed zero stock when
introduced. Completed commands cannot be edited or receive extra movements;
transaction-end guards reject incomplete receipts or initialized conservation drift.
No existing request/response schema changes in T009; generated contracts are unchanged.

Inventory posting note (T010): `ledger_schemas.py` defines internal frozen intent
and receipts; `post_inventory_command` is not an HTTP endpoint. It owns fresh
policy/session checks, actor-bound replay, Buyer order ownership, sorted locks,
versioned balance updates, allocations, immutable movements and audit in one
caller-owned transaction. No network delivery or commit occurs there. Operator
expected_version=0 asserts that a balance row is absent. A typed validation failure
stages no stock changes; incomplete commands cannot commit after a later failure.
Existing API routes, counter writers and generated response contracts are unchanged.

Order submission stock effect (T012, staged): the existing `POST /api/v1/orders`
request/response and HTTP 200 success contract stay unchanged. With tracking enabled,
uninitialized stock returns 409 INVENTORY_NOT_INITIALIZED; validated lines and their
location allocations post atomically with the order, audit, outboxes and idempotency.
Unknown unit snapshots fail closed. Reserved quantity excludes non-sellable stock;
no location/quarantine details enter the Buyer response. Existing idempotency replay
precedes mutable pricing and does not reserve again. A bin first observed after
preparation returns 409 VERSION_CONFLICT for explicit retry. With tracking disabled,
there is no allocation or effect-version increment and uninitialized/zero stock does
not block ordering. Internal reserve commands also reject false persisted order
ownership (INVENTORY_RESERVATION_NOT_OWNED). Generated API types are unchanged.

Order lifecycle stock effects (T013, staged): existing route request/response shapes
are unchanged. Owned cancellation/rejection/expiry release exact allocations even
when tracking has since been disabled. Dispatch consumes the owning lifecycle's
persisted explicit or implicit-full decision (explicit zero deducts zero), clears
the full reservation/picked quantity and records exact line/location movement
snapshots. Reapproval creates a new effect only after fresh availability checks.
Submitted alteration is still reduction/removal-only and releases before deleting
a line. Same-state transitions are no-ops. Missing fences, uninitialized stock,
allocation/unit/version mismatch or an undecided dispatch quantity fail closed;
no counter-only fallback exists. Inventory effects, lifecycle audit/history,
invoice and outboxes share one transaction. At T013 these were internal adapters, not new
receipt/transfer/picking endpoints. T014 below adds those APIs; catalog conversion
and whole-wave release acceptance remain pending.

Documented physical commands (T014; locally staged, not activated in production):

| Method/path                                  | Required capabilities            | Body and behavior                                                                                                                                                                                                                                                                                     |
| -------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST `/api/v1/admin/inventory/receipts`      | inventory.adjust                 | ReceiptCreate: operation_id, product_id, location_id, positive quantity, strict non_sellable boolean, expected_balance_version (0 means absent), reason (10–500 trimmed characters), reference (1–120). Adds sellable or quarantine stock without cost/sales input.                                   |
| POST `/api/v1/admin/inventory/transfers`     | inventory.adjust                 | TransferCreate: operation_id, product_id, from_location_id, to_location_id, positive quantity, stock_state sellable/non_sellable, expected_from_balance_version, expected_to_balance_version (0 means absent), reason. Moves only free selected-state stock; no reserved/picked quantity is consumed. |
| POST `/api/v1/admin/orders/{order_id}/picks` | orders.manage + inventory.adjust | PickCreate: operation_id, order_item_id, from_location_id, to_location_id, positive quantity, expected_inventory_effect_version, action pick/unpick/relocate, reason. Requires exact owned line and approved/processing reservation-owning order; increments its effect version.                      |

New reference IDs are canonical positive bigint strings; quantities/versions are
strict bounded integers and unknown fields are rejected without echoing body values.
Commands return InventoryResult (command ID, operation_id, kind, recorded/noop,
replayed, version (owned order-effect version; null for manual commands), affected
balances/products and UTC created_at) and private/no-store headers.
Services do not commit; the route commits before returning success. Existing API
shapes are unchanged; generated OpenAPI/shared types include these three additions.

Transfer source/destination and relocation source/destination must differ; invalid
bins/same-bin moves return 422 LOCATION_INVALID. Picking/unpicking in place is
supported; unpick removes picked state only, while cross-bin actions move equal
on-hand/reserved quantities and their owned allocation. Relocating a partial mixed
allocation preserves its selected picked portion, choosing picked units first.
Receipt validation keeps 422 `INPUT_INVALID` and can include `data.errors`
with field identifiers `location_id`, `quantity`, `reference`, and `reason`.
Unsupported text characters use the stable field code `INVALID_CHARACTERS`.
The response omits submitted values and validator internals.
409 INSUFFICIENT_FREE_STOCK, PICK_EXCEEDS_ALLOCATION, ORDER_PICK_STATE_INVALID,
VERSION_CONFLICT, INVENTORY_NOT_INITIALIZED or INVENTORY_ALLOCATION_MISMATCH reject
new work without a partial effect. New physical work requires inventory enabled.
Normal persona, live-session, OTP/elevation, prerequisite and support restrictions
apply before replay. Same UUID/normalized body/actor returns the original receipt,
even after a later terminal transition; another actor or semantic input returns
409 OPERATION_CONFLICT. Transport request IDs do not change command identity.
No balance/movement read UI, count/return endpoint or inventory activation is implied.

Catalog stock boundary (T015, locally staged): existing-product PATCH/PUT,
canonical JSON bulk and compatibility bulk reject an effective stock change with
409 USE_INVENTORY_ADJUSTMENT. Omitted stock preserves the stored value even when an
input model defaults to zero; an unchanged explicit value remains accepted. The
single-product compatibility POST remains create-only with SKU_ALREADY_EXISTS for
an existing SKU. An invalid later bulk row stages no earlier product/audit change.
Request/response shapes stay unchanged. New-product creation keeps its initial-stock
input and invokes mandatory preparation/opening in the same transaction. Missing
initialization returns 503 INVENTORY_WRITER_UNAVAILABLE; failed initializer/inventory
or catalog audit rolls back the whole product and opening. Initial stock is observed
in protected virtual UNALLOCATED, not inferred as physical receipt history. Zero
initial stock is initialized with a completed opening receipt and no fictitious
movement. Inventory-disabled creation still observes that baseline without enabling
operational stock writes. Explicit existing SKUs still return SKU_ALREADY_EXISTS
before opening preparation, including when the initializer is unavailable.

Ordinary PATCH/PUT/import/bulk selling-unit changes require zero counters, zero
balances/picks and no allocations; otherwise 409 INVENTORY_UNIT_CHANGE_NOT_EMPTY
(or the existing reserved-stock review error) is returned. Active customer price rules block with
INVENTORY_UNIT_ACTIVE_PRICE_RULE when that catalog-owned relation exists. Approved
empty-state changes increment inventory_unit_version without converting quantities
or rewriting historic order/movement facts. Existing price/stock/offer review and
optimistic timestamp rules still apply; compatibility bulk preserves that precondition.
The PUT normalizer allows a server-derived standard-unit label clear once while
rejecting explicit client null. Future return authorization must still reject missing
or different historic unit basis (T027); the pricing API is a separate T033 task.
This overall partial wave is not approved for activation or release.

`POST /api/v1/admin/products/{product_id}/selling-unit-correction` is the audited
metadata-only path for a previously mis-entered selling unit. It requires
`catalog.prices.write`, an edit timestamp, a reason, explicit confirmation, an
unchanged price/offer review, and the displayed `inventoryUnitVersion`, `stock`,
`reservedStock` and `nonSellableStock` snapshot. A stale stock or unit snapshot
returns 409 `SELLING_UNIT_CORRECTION_INVENTORY_STALE`. The handler locks the product,
reconciles the initialized ledger, and rejects reserved/quarantined/picked stock,
active obligations and active customer price rules. It preserves all stock and
historical order/movement snapshots and increments the unit version once.
An uninitialized or unknown inventory ledger returns 409
`SELLING_UNIT_CORRECTION_NOT_INITIALIZED`; an initialized ledger that fails its
conservation check returns 409 `SELLING_UNIT_CORRECTION_LEDGER_UNVERIFIED`.

Sellable stock reads (T016, locally staged): while inventory is enabled, catalog
positive-stock filters/facets, product availability, saved draft normalization,
checkout, portal KPI/cockpit stock metrics and stock-alert eligibility use
on-hand − reserved − non-sellable. Existing product/category/status scopes remain
unchanged. Quarantine stock alone is not buyable and cannot trigger back-in-stock.
The existing stock-alert channel/preferences/cycle contract is unchanged.

Admin product detail/list/mutation responses add onHandStock, nonSellableStock,
availableStock, inventoryInitialized and inventoryUnitVersion alongside legacy
stock/reservedStock. These
are nullable additive metadata for compatibility; absent data is unavailable, not
zero. A false initialization flag distinguishes legacy reported counters from
ledger-observed zero. The existing catalog.read prerequisite inventory.read protects
the staff projection. No Buyer response gains these private fields or location data;
stock remains null when hidden and is available quantity only when tracking is
enabled and disclosure is opted in. With tracking disabled, existing purchase and
opted-in raw on-hand disclosure behavior remains intact. inventoryEnabled=false is
explicit in bootstrap/reporting and the existing panels explain disabled checks
rather than treating their fallback stock metrics as observed zeros. This T016
projection does not add an alert channel; staff low-stock episodes are the separate
G3-07 migration 069 candidate described above, and do not alter Buyer back-in-stock
preferences or existing order messages.

Inventory read models (T017, locally staged): GET
/api/v1/admin/inventory/balances and /api/v1/admin/inventory/movements require
inventory.read and existing live staff gates. Both return rows, total_count, page
and limit (1–100), with private, no-store caching. Balance filters are product_id,
location_id, include_descendants (default false), initialized, page and limit.
Unknown resource filters return an empty page after authorization. Product-wide
legacy counters have provenance=legacy_counters and no physical location/picked
count/balance version; initialized_empty distinguishes observed empty products.
Location balances expose on_hand, reserved, non_sellable, picked, available,
balance_version, unit composition/version and current location path. Quantities
are selling units, not money or a sum across unlike products.

Movement filters are product_id, location_id (exact), order_id, kind, paired
date_from/date_to, page and limit. Dates are inclusive UTC dates with a 366-day
maximum; invalid, reversed or one-sided intervals fail 422 INPUT_INVALID. Results
use descending created_at/id ordering, immutable signed deltas/after-balances and
historical quantity basis. Product labels/location paths and minimal actor/operator
names are current-master/current-profile provenance; missing profiles retain only
the recorded ID. Without orders.read, order_references_visible=false and
order_id/order_number/order_item_id_snapshot and order-linked source_id/version,
reference and reason are null. An order_id filter returns 403 for such readers
regardless of resource existence. No emails, credentials, command result payloads,
valuation, export or background repair are exposed.

T018 previewed stock commands: ReceiptCreate and TransferCreate accept optional
expected_unit_version (positive integer). New UI requests send it; a locked product
basis mismatch returns 409 VERSION_CONFLICT before any effect. Existing clients
may omit it. TransferCreate also accepts an optional trimmed, nonempty reference
(up to 120 characters); new UI requires it and a 10–500 character reason. Supplied
reference/version fields participate in actor-bound exact replay; omitted optional
fields do not alter legacy canonical hashes. Replay still precedes mutable-state
checks, and all changes/audit commit through the existing writer.

Balance and movement rows additionally report location_is_system_unallocated from
the master, so clients can label virtual legacy placement without parsing names.
The Admin interface keeps uncertain command bodies/UUIDs only in the session's
in-memory query cache for explicit retry; clearing a session or reloading loses
that draft and requires history reconciliation before recreating an operation.
There is no background replay or client-durable business-data cache.

Adjustment proposals and decisions (T019/T020, locally staged):
AdjustmentCreate has operation_id, reason_code (damage/audit_correction/restock/
write_off/other), trimmed 10–500 character reason and 1–100 unique product/location
lines. Lines contain strict signed delta_on_hand/delta_non_sellable plus
expected_balance_version; reserved/picked fields are rejected. Canonical decimal
IDs, UUID, quantity limits and extra-field rejection follow the inventory contract.
Restock only reduces non-sellable; write-off reduces both quantities equally.

propose_adjustment requires current inventory.adjust, live identity/session and
OTP/elevation, forbids support, and returns a version-1 submitted creation preview
with captured balance quantities/version and unit basis. It flushes but never
commits or posts stock. Original actor/hash replay precedes mutable scope/stock
checks; other actors/changed semantic bodies return OPERATION_CONFLICT. No new
proposal-only public API was introduced in the historical T019 slice; T020 now
exposes the read/decision/cancel API with commit-before-response mutations.

Adjustment API (all responses private, no-store): GET/POST
`/api/v1/admin/inventory/adjustments`, GET `/{adjustment_id}`, POST
`/{adjustment_id}/decision` and POST `/{adjustment_id}/cancel`.
Reads require inventory.read; creation and own submitted cancellation require
inventory.adjust; apply/reject require inventory.approve. Existing live-session,
OTP/elevation, active-account and support restrictions remain authoritative.
List status defaults to submitted; all/applied/rejected/cancelled are supported,
with page >= 1, limit 1–100 (default 25), total_count and stable newest-first IDs.

Decision bodies contain operation_id, expected_version, a 10–500-character reason
and decision apply|reject; cancel omits decision. Deltas are never decision input.
Apply/reject require a different person, including elevated Super Admin. Apply requires unchanged
captured unit composition and balance versions/quantities, active initialized
scope and enabled tracking. It posts the original deltas through the single writer
and atomically appends legacy adjustment facts, terminal request metadata and audit.
Reject/cancel post no stock effects. States are terminal; errors include
SELF_APPROVAL_FORBIDDEN, ADJUSTMENT_BASELINE_CHANGED, ADJUSTMENT_TERMINAL and
VERSION_CONFLICT (409). Safe correction after stale review requires a new proposal.

Adjustment mutation validation keeps the `INPUT_INVALID` response and can add
`data.errors` with known fields, one-based proposal line numbers and the
`INVALID_CHARACTERS` code for unsupported reason characters. Domain conflicts
can include `data.row` for the affected request or stored review line. These
responses carry no submitted values or validation internals.

Every decision retry rechecks current authority before matching the exact actor,
UUID, resource, action and canonical body. An identical successful retry returns
its terminal receipt with replayed=true; changed intent/actor or cross-command UUID
reuse returns OPERATION_CONFLICT. Creation retries still return their original
submitted/version-1 receipt; GET returns current terminal status and the independent
decider, reason/time and command ID. No automatic retry or mutation replay is added.

T021 adds optional canonical positive command_id to GET
`/api/v1/admin/inventory/movements` for exact ledger drilldowns. Existing filters,
page limits, inventory.read and separate order-reference visibility remain intact;
no command-mutation endpoint is introduced. The Admin correction UI uses the
existing private API methods with noAutomaticRetry; uncertain outcomes can only
be retried manually with the sealed original body/UUID.

The T022 persistence-only slice introduced count_schemas.py; T023 now exports
its count API and schemas. Creation will accept an explicit
bounded product set at one physical bin; version-only record/submit inputs preserve
C02's fresh-read recovery after ambiguity. Nullable read observations distinguish
unentered from counted zero. T023 adds read/create/record/submit behavior; T024 adds stock application,
without changing the existing adjustment contract.

Count API (T023, locally staged; all responses private/no-store):
GET/POST `/api/v1/admin/inventory/counts`, GET `/{count_id}`, PUT `/{count_id}/lines`
and POST `/{count_id}/submit`. Reads require inventory.read; writes require
inventory.count and current live-session/OTP/elevation checks and forbid support.
List filters are status=open|submitted|applied|cancelled|all (default open), optional
canonical positive location_id, page >= 1 and limit 1–100 (default 25); order is
created_at,id descending with total_count and batched line_count.

CountCreate contains canonical operation_id/location_id, 1–500 distinct product_ids
and a trimmed 10–500-character reason. It captures active initialized selected
products at a locked physical bin, with immutable quantity/version/unit baselines.
Fresh authorization precedes exact actor/hash UUID replay. Creation replay returns
original open/version-1/null-observation facts; current GET is a separate projection.
Cross-workflow UUID use conflicts with OPERATION_CONFLICT; no actor's receipt is
returned to a different actor.

PUT lines has expected_version and 1–500 selected distinct observations with
product_id/counted_sellable/counted_non_sellable. The quantities are strict bounded
nonnegative integers. Only the creator may record an open count. POST submit has
expected_version/reason and requires every observation plus current unchanged
location/product/unit/balance baselines. Counted sellable includes physically
present reserved/picked units. counted_on_hand = sellable + non-sellable; deltas
subtract baseline quantities without adding reservations again. These are nullable
read facts until entered, never stock writes. Submission freezes reviewed
observation/variance and audit evidence with no inventory command or movement.

Record/submit are version-only: no operation_id is accepted and no replay result
is promised. After an ambiguous response, read current state and explicitly review
the new version. Refusals include VERSION_CONFLICT, COUNT_TERMINAL and
COUNT_BASELINE_CHANGED (409), plus COUNT_INCOMPLETE/COUNT_BELOW_RESERVED and invalid
or duplicate/nonselected products (422). Other actors cannot record/submit a count.
Domain/audit/commit failures roll back all count mutations before any success bytes.
T024 adds application/cancellation; T025 now provides the locally staged count UI.

Count decisions (T024, locally staged): POST
`/api/v1/admin/inventory/counts/{count_id}/decision` accepts canonical operation_id,
expected_version, decision=apply|reject and a 10–500-character reason. It requires
inventory.approve and an actor different from both creator and counter for either
decision, even elevated Super Admin. Apply requires submitted state, enabled
tracking and fresh matching scope/unit/balance baselines. Deltas are recomputed
server-side from frozen observations; client lines/deltas are forbidden. The posting
command, nonzero movements, legacy adjustment rows, terminal header and audit are
atomic. Zero variance applies with a completed command/audit and no phantom movement
or zero legacy adjustment. Reservations/picks and orders are unchanged.

Reject cancels a submitted count with the reviewer/reason and a retained no-stock
count_decision command; all new posting commands retain the tracking-enabled gate.
The count's command_id remains the applied-stock command ID, so it is null for
rejection. GET exposes terminal reviewer/reason and original immutable count facts.
POST `/{count_id}/cancel` is creator-only inventory.count, for open/submitted states,
with expected_version/reason and no operation_id. It posts no command or stock and
can retire existing intent when tracking is disabled. Version-only cancellation
requires a fresh read after ambiguous response.

Decision replay rechecks authorization and canonical actor/body/source/version
identity, reconstructs only immutable original intent, and uses the posting owner's
hash/receipt check before mutable-stock validation. Reusing UUID for other actors,
resources or bodies returns OPERATION_CONFLICT. Fresh-key terminal changes return
COUNT_TERMINAL; baseline/unit changes return COUNT_BASELINE_CHANGED; self apply or
reject returns SELF_APPROVAL_FORBIDDEN. Exact prior decision replay is distinct
from version-only recording/submission/cancellation recovery.

C05 correction to the earlier adjustment implementation: both apply and reject
through inventory.approve require another person's proposal. The creator cannot
self-reject, including elevated Super Admin or terminal replay. Its explicit
inventory.adjust cancellation route remains the creator path. No default grants,
request/response shape or existing adjustment endpoint was broadened.

Count UI/read metadata (T025, locally staged): current count GET joins product
SKU/name into nullable sku/product_name fields without changing captured baselines,
unit basis or original creation receipts. Mutation/replay receipts leave these
current labels null. The existing bounded balances reader adds the current active
flag for explicit active-product selection; it stays inventory.read scoped and
contains no catalog pricing or extra permission grant. These are additive private
read fields, with no new route or migration.

The UI never turns blank observations into zero or adds reserved/picked quantities
twice. Its version-only record/submit/cancel operations disable automatic retry and
require a successful current-state read after an uncertain response. Creation and
review decisions retain the exact UUID/body only in volatile identity-scoped memory
for manual retry. COUNT_BASELINE_CHANGED requires a new count; the old baseline is
not rewritten. The UI's elevated Super Admin inventory capability set reflects
existing live-elevation backend policy; ordinary-role grants and support prohibitions
are unchanged.

Physical returned goods (T026 persistence only, locally staged): migration 065 and
orders/return_models.py add physical_returns/physical_return_lines, return_receipts/
return_receipt_lines, return_dispositions and return_operations. Return state is
finite authorized/receiving/received/closed/cancelled; the parent order remains
in its delivered lifecycle. One approved same-order claim has at most one physical
return. Each line binds its claim item, order item and product with immutable known
unit/quantity snapshots. Unknown fulfillment/composition is never filled in.

Receipt/disposition/terminal-operation evidence is append-only, with unique UUIDs
and command links for stock-affecting records. Native creation-transaction markers
seal authorization and receipt line membership after commit. Nonnegative cumulative
received/disposed projections must match retained event totals; receipt/disposition
amounts cannot exceed their respective limits. The order root serializes cumulative
same-order authorization. No financial field or report-only adjustment is owned by
these tables; no approved historical claim is backfilled as returned goods.

return_schemas.py supplies strict bounded intent/read models. The finite quantity,
version and common operation types are exported through inventory/public.py for
this use, preserving module boundaries. T026 itself mounted no endpoint; the current T027 authorization/read API is described
below, followed by T028 real quarantine posting and T029 independent inspection/closure. The T026 storage tests use synthetic command links; T028 separately
verifies real receipt posting without refund behavior.

Physical-return authorization/read API (T027, locally staged):

- GET /api/v1/admin/orders/{order_id}/returns returns a bounded stable newest-first
  page (default 25, maximum 100), with line_count batched in the list query.
- POST /api/v1/admin/orders/{order_id}/returns accepts ReturnAuthorize:
  operation_id, approved same-order claim_id, reason (10–500), and 1–100 distinct
  {claim_item_id, quantity} lines with positive strict integer quantities.
- GET /api/v1/admin/returns/{return_id} returns current header/line facts from one
  joined snapshot. IDs use canonical positive bigint decimal strings. All three
  methods return private, no-store. New private validation errors never echo input.

Read requires orders.read. Creation requires both orders.manage and inventory.adjust,
including their existing prerequisites, current active policy and live session/OTP
or elevated Super Admin. Support writes are forbidden before resources/replay.
Authorization services refresh policy under the shared lock, lock the operation UUID,
then order root, same-order approved claim, sorted products and finally referenced
item rows, preserving C03.
Each selected item must match its claim/order/product and known shipped quantity.
Nonzero recorded legacy fulfillment is known; unknown zero/unset fulfillment is
FULFILLMENT_UNKNOWN. No missing historical unit/composition is invented: full
price_unit/pieces_per_unit/custom_unit_label must match the current product before
its current inventory_unit_version is captured. Incompatible history is
RETURN_UNIT_BASIS_MISMATCH (409).

Quantities cannot exceed the claimed amount or shipped goods minus existing
received goods and still-open authorization. A closed return consumes its actual
received goods, preserving short-close remainder semantics. Two approved claims
serialize at the same order root; only available remaining goods can be authorized.
One claim has one authorization, including after cancellation. Codes also include
RETURN_ORDER_NOT_DELIVERED, RETURN_CLAIM_INVALID, RETURN_ALREADY_AUTHORIZED and
RETURN_QUANTITY_EXCEEDED (409), plus RETURN_CLAIM_LINE_INVALID (422).

Successful creation returns the original authorized/version-1/zero-received-disposed
receipt. Exact actor/body/resource-bound UUID replay returns those same original
facts after fresh authority, even after later receipt facts; GET is current state.
UUID ownership shares the existing physical-operation fence with stock, correction,
count and return intents. A key cannot become another semantic operation. New
rows, line snapshots and physical_return_authorized audit commit before success;
audit/commit failure rolls everything back. Authorization creates no inventory
command, stock/reservation effect, refund, invoice or sales-adjustment change.
T028 adds receipt/quarantine posting below; T029 adds inspection/close/cancel.

Physical return receipts (T028, locally staged): POST
/api/v1/admin/returns/{return_id}/receipts requires orders.manage plus inventory.adjust,
current session/OTP/elevation and support-write refusal before replay. ReturnReceive
accepts operation_id, expected_version, trimmed 10–500-character reason, 1–120-character
reference and 1–100 explicit {return_line_id, location_id, quantity,
expected_balance_version} rows. Quantity is positive strict integer; the balance
version may be zero only for an absent balance. Duplicate authorization lines or
receipt line/location pairs return 422 DUPLICATE_LINE; unknown fields are refused.
Actor and frozen unit basis come from server-owned facts.
Physical-return mutation validation may add allowlisted field names and bounded
one-based line numbers under `data.errors`. Validation preserves existing
status codes and keeps submitted input and diagnostics private.

The route is private/no-store and commits before success. Order root and return
header serialize quantity/version decisions. C03 is preserved: sealed line identity
is read without early line locks, then active physical location ancestors, sorted
initialized products and balances are locked by inventory; projection updates take
line write locks afterward. A held-product/NOWAIT-line PostgreSQL probe verifies this
order. Tracking must be enabled for a new receipt; inactive/virtual/invalid locations
are RETURN_LOCATION_INVALID (422), uninitialized stock is INVENTORY_NOT_INITIALIZED,
and changed captured unit tuple/version is RETURN_UNIT_BASIS_MISMATCH (409).

Partial actual receipt cannot exceed authorization minus received quantity. Cumulative
actual receipts across all returns/claims are rechecked against known shipped goods
under the order root. State advances to receiving or received and version advances
once. RETURN_TERMINAL, VERSION_CONFLICT, RETURN_QUANTITY_EXCEEDED and INVENTORY_DISABLED
are 409 refusals. Each positive quantity posts on_hand +q and non_sellable +q through
post_inventory_command; reserved/picked/allocation state and available stock do not
increase or release. The parent order, invoices, payment terms and sales adjustments
are untouched. No automatic inspection, refund, claim resolution or receipt backfill
is performed.

ReturnReceiptOut is immutable receipt/operator/reference/UTC-time/command evidence
with per-line location, quantity and captured unit basis. GET return remains the
current authorization/received/disposed projection; a receipt response does not
relabel current return state. Exact actor/body/resource UUID replay reconstructs the
original receipt without posting again, even after later receipts or tracking disable,
after fresh authority. Different semantic input conflicts. Command, movements, receipt
header/lines, cumulative state and both success audits share one transaction;
audit/commit failure rolls all of them back. Inspection/restock/write-off and
close/cancel are implemented below; T030 now supplies the operator UI.

Physical-return inspection and terminal actions (T029, locally staged):

- POST /api/v1/admin/returns/{return_id}/inspections requires orders.manage and
  inventory.approve, with its existing inventory.read prerequisite. It accepts
  ReturnInspect: operation_id, expected_version, receipt_line_id, restock_quantity,
  write_off_quantity, expected_balance_version and reason (10–500). Quantities are
  strict nonnegative integers with a positive combined maximum of 2,147,483,647.
  The receiver cannot inspect their own receipt, including an elevated Super Admin.
- The locked order/return header bounds each inspection to the same-return receipt
  and its received-minus-disposed quantity. Active physical location, initialized
  product, captured unit version, current balance version, tracking and sufficient
  quarantine are checked under the inventory-owned C03 lock order. Restock changes
  only non_sellable by minus quantity. Write-off reduces on_hand and non_sellable.
  A mixed inspection uses one return_write_off command: delta_on_hand is minus the
  write-off quantity; delta_non_sellable is minus the total inspected quantity.
  Pure restock uses return_restock. Neither affects reservations or picked units.
- ReturnInspectionOut is an immutable action receipt with inspection/return/receipt-
  line IDs, inspector, quantities, reason, UUID, command and UTC time. It is not a
  current parent snapshot. Exact actor/body/source UUID replay returns the original
  receipt with replayed=true, even after later closure or tracking disable, but
  always rechecks current session/capabilities/elevation. A new disabled operation
  is refused. There is no automatic inspection or stock replay.
- POST /api/v1/admin/returns/{return_id}/close and /cancel require orders.manage
  only. ReturnClose/ReturnCancel accept UUID, expected_version and required reason;
  close also accepts strict waive_unreceived (default false). Close requires every
  received unit disposed; unreceived authorization needs explicit true plus the
  manager's reason. Cancel is allowed only before any receipt. These no-stock
  actions remain available with inventory tracking disabled.
- ReturnTerminalOut retains action, terminal state/version, return ID, actor, UUID,
  reason, waiver and UTC closure time. An append-only return_operations result
  supports exact authorized replay; current GET remains separate. New work on a
  terminal return is rejected. All three routes are private/no-store, reject support
  writes and commit before a successful response. Action receipt, state, canonical
  stock command where relevant and audits either all commit or all roll back.
- 409 errors include RETURN_DISPOSITION_EXCEEDED, RETURN_NOT_INSPECTED,
  SELF_APPROVAL_FORBIDDEN, RETURN_WAIVER_REQUIRED, RETURN_ALREADY_RECEIVED,
  RETURN_TERMINAL, VERSION_CONFLICT, OPERATION_CONFLICT and INVENTORY_DISABLED.
  Wrong receipt scope is 422 RETURN_LINE_INVALID. Unit/location checks retain the
  receipt contract's errors. No refund, invoice/order total or sales adjustment
  changes are made. Transferring quarantine does not move receipt ownership; an
  inspection must find sufficient quarantine in its recorded receipt bin.

T007 archive completion: a fixed indexed receipt/return read refuses archiving even
an empty bin while a referenced return is unfinished. Existing descendant, balance,
allocation and open/submitted-count guards remain. A completed return does not
prevent an otherwise valid versioned archive. The guard never locks return headers
from inside inventory, preserving the order/header-before-location lock boundary.

T030 bounded private operator reads (orders.read, current live staff/elevation):

- GET /api/v1/admin/orders/{order_id}/returns/options returns ReturnAuthorizationPage
  with flat approved same-order claim-line choices, stable claim-descending/line-ID
  order, total_count/page/limit (default 25, maximum 100). Each row has exact claim,
  claim-line, order-item and product IDs, display name, claimed/known shipped quantity,
  maximum_quantity and blocked_code. Unknown fulfillment remains null, explicit zero
  remains zero. Non-delivered orders, already-authorized claims, incompatible units,
  invalid scope or exhausted capacity cannot be offered as authorizable stock.
  Other open authorizations reserve capacity; cancelled/closed ones consume only
  actually received quantity. These are unlocked preview facts: POST always rechecks
  the authoritative locked scope. No arbitrary claim identifier is accepted by UI.
- GET /api/v1/admin/returns/{return_id}/receipts returns ReturnReceivedPage, a flat
  paged list of receipt lines (same limits) ordered by newest receipt/time/ID then
  line ID. It carries immutable receipt/line/bin/product/unit/receiver/reference/
  time evidence and current disposed_quantity. It does not overwrite or redefine the
  original POST receipt replay. Indexed per-line aggregation is one bounded joined
  projection, not one application query per row. Both reads return private/no-store,
  sanitized validation/404/403 and never expose invoice URLs, claim attachments or
  Buyer responses. No schema migration or default authority is added by T030.

Admin return mutations are manual, use noAutomaticRetry and retain the exact sealed
body/UUID in memory while outcome is uncertain. No durable browser storage or offline
queue is introduced. A successful action receipt is separate from fresh GET state;
server denial/identity loss hides sensitive cached data. The read additions leave
all pre-existing Buyer claim response fields unchanged.

At the T031 checkpoint commercial categories were persistence-only; T032 adds the
private definition routes below. New catalog-owned
066 tables are customer_categories, buyer_price_categories, pricing_revision and
pricing_operations. Existing Buyer profile/business_type and all API response shapes
remain unchanged (175 paths at this checkpoint). No buyer receives an inferred/default
category and current base/offer prices are unchanged. T032 category definition CRUD is below; active-buyer
eligibility and versioned assignment APIs are supplied by T033 below; do not treat direct
storage FK/version guards as an authorization API. No auth persona/default capability
or order price/source field is added by this schema-only task.

T032 commercial-category definitions (locally staged):

- GET /api/v1/admin/customer-categories requires buyers.read and returns
  CustomerCategoryPage: rows, total_count, page and limit (25 default, 100 maximum),
  stable code/ID order. Optional search (trimmed, at most 120, no NUL) matches literal
  code/name with escaped LIKE wildcards; include_inactive defaults false. Output
  is ID/code/name/ta-si labels/active/version/UTC creation/update time, without user,
  session, assignment or operation-hash details. Invalid filters are 422 INPUT_INVALID.
- POST the same collection requires customer.categories.manage (buyers.read
  prerequisite) and a normal current Admin or live elevated Super Admin. Strict
  CustomerCategoryCreate accepts canonical lowercase UUID operation_id, code
  normalized to uppercase ASCII letters/digits/underscore/hyphen (1–30), trimmed
  name (1–80), optional localized ta/si names (1–80). Extra/null/invalid values are
  rejected without echo. No active/category-assignment/price/role input is accepted.
- CustomerCategoryCreated is an immutable creation receipt: id, version=1,
  status=created, operation_id and replayed. Current labels/state come from GET.
  Fresh authority precedes domain UUID locking and original actor/body replay;
  changed body/actor or another assignment operation's UUID is 409 OPERATION_CONFLICT.
  Duplicate normalized code is 409 CATEGORY_CODE_EXISTS, including inactive records.
- PATCH /api/v1/admin/customer-categories/{category_id} accepts positive canonical
  ID, expected_version (1…2147483647) and nonempty optional name/localized/active.
  Localized replaces the supplied label object; an empty object explicitly clears
  translated labels. Code/identity/creation facts cannot be changed or deleted.
  Result is id/version/status updated|noop. A matching-version same-value patch is
  noop: no row/time/version/revision/audit change. Stale versions return 409 even
  if the intended value currently matches. Version-only ambiguity requires fresh
  GET; PATCH has no UUID replay promise.
- Archiving refuses current non-null buyer assignments, including retained disabled
  buyer mappings, and active price-rule references (409 CATEGORY_IN_USE). Clear or
  move assignments/deactivate rules explicitly; no cascading enrollment/history
  deletion or implicit eligibility score exists. Rules are a later feature; the
  fixed reference-read guard is tested separately from actual rule CRUD.
- Every effective category creation/edit takes exclusive pricing fence 6401042902
  before category locks and advances the single pricing revision exactly once.
  Label-only definition changes count as effective category state; numeric product
  prices are unchanged. No-op edits and exact creation replay do not advance it.
  Caller policy lock and creation UUID fence precede the pricing fence (C03).
- All routes preserve current active persona/prerequisites/live session/OTP/elevation;
  Catalog Staff cannot manage and support sessions cannot write. Mutations commit
  definition/revision/success audit together before response, or roll all back.
  Required audits retain changed old/new category text and versions. Private/no-store
  applies throughout. No default permission grant, Buyer profile, sales ownership,
  product price, invoice or historical reporting snapshot changes are introduced.

Active approved buyer eligibility is enforced by the T033 assignment
API below, not an implied enrollment result of creating a category. Category definitions
are not auth roles and no Retail/Wholesale/VIP group is automatically populated.
The generated API has 177 paths at this checkpoint.

T033 explicit buyer pricing-category assignment (locally staged):

- GET /api/v1/admin/buyers/{buyer_id}/price-category requires buyers.read and returns
  BuyerCategoryOut: buyer_id, buyer_status, eligible, category_id, current category
  labels/activity/version, assignment version, changed_by/changed_at and the pricing
  revision. No email/phone/auth identity/business_type/salesperson data is returned.
  Non-buyers and absent IDs are 404; inactive Buyer profiles remain readable with
  eligible=false and retained assignment state. This is not a general auth directory.
- An absent mapping is category null/version **0**, changed_by/time null. GET never
  creates a default mapping. Shared pricing fence 6401042902 pins category/mapping/
  revision consistently; current reader authority is checked again after waiting.
- PUT the same path requires customer.categories.manage with buyers.read, current
  active normal Admin/live elevated Super Admin, no support. BuyerCategoryPut requires
  canonical UUID, category_id (canonical string or explicit null), expected_version
  (0…2147483647) and trimmed 10–500 reason; omission is invalid. Unknown fields and
  invalid scalar/ID/UUID/private text never echo back.
- Shared amended D06/C08 overrides the older T033 local paragraph: expected_version
  **0** is required only while the row is absent; the first changed assignment is
  stored at **1**, then increments. No read-side or implicit empty version-1 row is
  created. Clearing retains an explicit null/versioned row; it does not reset to 0.
- New writes require the target profile's actual role buyer and business status
  active (the existing approved business-account state). They never approve/verify
  the account or infer an eligibility score. An inactive/non-buyer target is 422
  CATEGORY_BUYER_INELIGIBLE; missing target 404. Non-null category must exist/active
  (422 CATEGORY_TARGET_INVALID). This also means new clears are refused for inactive
  buyers, while their history and original successful receipts remain retained.
- Policy → UUID → exclusive pricing fence → buyer → category → late mapping update
  is the lock order. Fresh session/permission/password/elevation checks run after
  UUID/pricing waits without reacquiring an earlier lock. Canonical policy revocation
  serializes via its own fence; an external committed state change while waiting is
  also rechecked. Target row/version/activity is validated under the domain locks.
- BuyerCategoryResult is the sealed original action receipt: buyer/category IDs,
  resulting assignment version, status assigned|cleared|noop, UUID/replayed,
  pricing revision and last actual changed_by/time. Current labels/activity come
  from GET. Exact own-actor/body/resource replay returns the original result even
  after later assignment/clear/disable, with fresh authority and no second effect.
  Another actor/resource/body or category-creation UUID gives 409 OPERATION_CONFLICT.
- Matching-version same-effective assignment is noop: no mapping/version/time/
  pricing revision/business-change audit mutation. Its new UUID still retains one
  operation receipt so later exact replay cannot reinterpret the request. Null on
  an absent mapping remains absent/version 0. Stale expected version is 409 before
  no-op comparison, even if the intended value now matches.
- Actual assign/clear increments the global revision once and records old/new
  category/version/reason with mapping and operation result atomically, or rolls
  all back on final audit/commit failure. Concurrent assigns have one version winner;
  archive/assign cannot create a mapped inactive category. No profile, salesperson,
  role, product price, historic order/invoice/report snapshot or price resolver is
  changed. All responses are private/no-store; no default enrollment/grant is added.

OpenAPI is 178 paths. Category/assignment UI is T034; actual contextual pricing,
rule management, catalog and checkout integration remain T035–T040.

T034 private commercial UI reads (locally staged):

- GET /api/v1/admin/customer-categories/buyers requires buyers.read plus the
  existing current staff session/persona/OTP/elevation gates. It selects only buyer
  id and business_name, never contact/email/phone/auth-directory/profile fields.
  All buyer statuses remain selectable for read-only historical inspection; the
  existing PUT still refuses new writes for inactive buyers.
- Search is trimmed, at most 120 characters and NUL-free. Percent/underscore are
  literal; a canonical positive numeric term also matches the exact buyer ID.
  Stable business_name/id ordering, default25/max100 and page≤2147483647 bound the
  response. GET /api/v1/admin/customer-categories/{category_id} has the same reader
  authority and returns an exact current category or 404. This enables safe refresh
  after an uncertain label PATCH even if the new name no longer matches the page.
- Both reads are private/no-store, have finite route classification, and perform no
  enrollment, pricing change or assignment write. OpenAPI now has 179 paths.
- The Admin API client explicitly disables automatic transport retries on create,
  PATCH and assignment PUT. Create/PUT uncertainty keeps the exact original UUID
  and body for manual retry; PATCH has version-only semantics and requires a fresh
  exact read and another deliberate review, never a claim of UUID replay.

T035 commercial band persistence adds no HTTP route. OpenAPI remains179 paths.
PriceRuleCreate/Patch schemas are prepared for T036; they are not an available API
until mounted. Money input is a positive finite base-10 string (≤12 integer and≤2
fractional digits); outputs serialize exactly two decimals. Exactly one buyer or
category reference is required; IDs/operation UUIDs are canonical strings. Request
unit-basis, target/product/threshold PATCH fields and extra properties are forbidden.
Persistent NUMERIC(14,2)/LKR bands have immutable identities across active/inactive
state; no hard-delete route or data backfill. Storage does not authorize commands,
enforce active buyer/target eligibility or activate prices by itself. T036 owns the
current-authority/monotonic-band write coordinator; existing price resolution is
unchanged at this checkpoint.

T036 private pricing-rule management (locally staged; OpenAPI181 paths):

- GET/POST /api/v1/admin/pricing-rules and PATCH /{rule_id} require
  pricing.rules.manage plus effective catalog.prices.write/buyers.read and their
  existing transitive catalog.read/inventory.read prerequisites. Active Admin or
  currently elevated Super Admin, live normal staff session/email OTP and password
  state remain mandatory. Catalog Staff/Buyer access is denied. Support may retain
  the effective target's read scope; writes reject support sessions.
- GET lists rows,total_count,page,limit (default25/max100). Optional canonical
  product_id, buyer_id or customer_category_id and active=true|false filter scope;
  buyer/category filters together or invalid inputs fail422 instead of broadening.
  Stable product/id order; all states by default. Exact-money strings and immutable
  unit snapshots contain no buyer contacts, auth directory, reasons or operator PII.
  Responses remain private/no-store. No Buyer rule-directory or DELETE route exists.
- POST validates PriceRuleCreate, derives unit basis from the locked active product,
  and requires an active Buyer/category target. Immutable create receipt is
  id/version1/statuscreated/operation_id/replayed, separate from mutable GET state.
  Fresh-authority exact own actor/body UUID replay retains that original receipt
  after edits/archive. Cross actor/body/pricing-command reuse fails409
  OPERATION_CONFLICT. An existing active or inactive threshold identity fails409
  PRICE_RULE_BAND_EXISTS; reactivate its existing identity instead of cloning.
- Under policy→UUID(if present)→exclusive pricing→buyer/category→product→rule locks,
  full active bands are nonincreasing in price as quantity rises. Contradiction is
  422 PRICE_BAND_NON_MONOTONIC; missing/inactive target/product is422
  PRICE_RULE_TARGET_INVALID; incompatible captured basis is422 PRICE_UNIT_MISMATCH.
  A rule may exceed a temporary public offer; no stacking, conversion or FX is added.
- PATCH expected_version/reason plus unit_price and/or active is version-only;
  stale409 precedes no-op comparison. Same effective values are noop with unchanged
  rule/revision/audit. Changed rule/version/global revision/old-new audit are atomic,
  or all roll back on audit/final commit failure. Refresh after an ambiguous PATCH;
  no invented UUID replay. Unit/target/product/threshold/creation identity stay fixed.
- Existing catalog create/patch/replace/status and canonical/compatibility bulk
  writers share the exclusive fence and increment global revision once per effective
  commercial command, including multiple-row batches; metadata-only/no-op changes
  do not bump it. Checkout takes shared pricing after old replay/effect UUID and
  before buyer/order/product locks. Catalog/checkout/rule authority is revalidated
  after waits. This prepares a consistent context; actual rule application and
  price-aware catalog/cursor/quote/submission remain T037–T040. Historic prices stay.

T038 contextual catalog reads (locally staged; same181 paths):

- GET /api/v1/catalog/v2, compatibility GET /api/v1/catalog, product detail and
  compatibility /api/v1/portal product rows derive one PricingContext from the
  authenticated effective actor. Staff have no Buyer/category rule candidates;
  no query parameter can select another Buyer's contracts. Cards/detail/bootstrap
  use the product's minimum selling quantity and return pricedForQuantity plus
  quantityPricingAvailable (any active coherent band for that authorized target).
- Pure resolution and batch loading supply actual prices; only winning prices,
  not competing private rule directories/target identities, enter catalog rows.
  Hidden stock, gallery/category hierarchy and existing compatibility fields are
  preserved. All responses remain private, no-store; shared best-seller/category
  metadata caches contain no personalized price responses.
- Price sorting, seek predicates, encoded last-price values and price-bucket facets
  use exactly the same contextual SQL value. ID tie-breaking is deterministic.
  Cursors include an opaque fingerprint of principal/category assignment version,
  pricing revision and current sort/filter/inventory context. Missing/mismatched
  context returns409 CATALOG_PRICE_CONTEXT_CHANGED; an elapsed scheduled-offer
  boundary retains409 CATALOG_CURSOR_EXPIRED. Restart listing with current context. Invalid/nonfinite price values
  or invalid cursor IDs return400; cursor input is bounded to4096 characters.
- Scheduled/legacy public-offer filter and offer counts retain their established
  meaning; a private tier alone does not become a public scheduled offer. Invalid
  selected commercial/unit facts return an explicit conflict, never a zero price.
- This task changes backend catalog projection only. Quantity quote/submission and
  the Buyer cart's explicit contextual review remain T039/T040; HTTP quote parity
  cannot be claimed before that endpoint exists. Historic orders stay unchanged.

T039 quantity quote and order pricing (locally staged):

- POST /api/v1/buyer/pricing/quote accepts1–100 strict canonical product ID and
  positive integer quantity pairs. Unknown fields, Buyer/category selectors and
  invalid inputs return422 INPUT_INVALID without reflecting submitted values.
  Each submitted line must meet its product's minimum and increment and the
  checkout line limit. Duplicate product quantities are summed for the product
  maximum and pricing-band selection. The private/no-store response has one row per product, exact two-decimal LKR
  strings, a total, actual quantity, unit composition/version, winning source and
  rule/version (when present), revision and UTC offer boundary. It does not reserve
  stock, mutate price rules, create an order, or guarantee price or availability.
- New order requests retain their existing optional expected-unit-price and unit
  composition fields; optional source/rule/version, pricing revision and unit
  version add a review fence without invalidating old clients. A mismatch keeps
  the existing409 PRICE_CHANGED/priceWarnings recovery shape. A successful new
  line records immutable unit price and nullable source/rule/version/revision;
  legacy rows retain unknown provenance. Duplicate order lines use the aggregate
  quantity for band selection. Order replay returns its original receipt after a
  current Buyer/session check and before mutable pricing work.
- Reorder previews use the current authenticated pricing context and expose
  priced_for_quantity, which may reflect a normalized available quantity. Changed
  price or unit basis is flagged; stored historical order lines remain unchanged.
  A subsequent quote and order submission are authoritative at their own time.
- Validation, session and access errors retain existing auth boundaries; inactive
  products/categories and invalid quantities never return invented prices. Totals
  exceeding NUMERIC(14,2) fail with422 PRICE_TOTAL_OVERFLOW. API schemas/clients
  are generated from the owning routes; the Buyer cart integration remains T040.

### Catalog import preview (local candidate)

`POST /api/v1/admin/catalog-imports/preview` accepts a multipart `file` and JSON `options` containing mode, delimiter, optional sheet, explicit source-to-product mapping, and blank policies. It stores an actor-owned, bounded 24-hour review plan without changing products, stock or mutation audit records. `GET /api/v1/admin/catalog-change-plans/{plan_id}?page=1&limit=25` reads its paged rows after rechecking the actor and relevant permissions. Each response includes plan-wide action counts, not just counts for the selected page. Both require the existing staff authentication gates, `catalog.read`, and effective field permissions; responses are private and no-store. Rows retain physical source line numbers. Existing-product stock corrections are reported as `USE_INVENTORY_ADJUSTMENT`. The preview alone performs no business mutation.

`POST /api/v1/admin/catalog-change-plans/{plan_id}/commit` accepts a canonical `operation_id` UUID and the reviewed `plan_hash`. Current staff permissions and live session are rechecked; support sessions cannot commit or replay. Import and catalog-edit plans revalidate product timestamps, inventory-unit versions, categories and fixed generated SKUs under the existing ordered locks. All reviewed product changes, inventory openings, per-row audits and the retained result commit together; stale, invalid or expired plans make no product changes. Inventory-proposal plans instead call the inventory owner to create one linked proposal after rechecking the reviewed SKU, unit and balance versions. Their receipt has `outcome: pending_approval` and a `proposal_id`: it records submission, not a stock change or current approval status. An identical retry returns the original receipt with `replayed: true`; reuse with different semantics is a conflict. The receipt shows the first 25 rows, and the plan GET returns paged committed results. Clients must explicitly retry an uncertain outcome with the same operation ID and hash.

`POST /api/v1/admin/catalog-bulk-edits/preview` creates an actor-owned review plan in one of two mutually exclusive modes. `catalog` accepts one to 500 explicit product IDs, their expected update timestamps, a reason and only the chosen supported catalog fields; an unchanged selection returns `EMPTY_BULK_EDIT`. `inventory_proposals` accepts one to 100 product/location deltas with expected balance versions and a reason. It uses the inventory owner's proposal validation and labels the reviewed outcome `pending_approval`; preview itself does not create a proposal or update stock. Unit composition, images and direct stock changes are not catalog bulk fields. A separately authorized operator must approve any resulting inventory proposal through the existing inventory workflow.

The catalog mode also accepts nullable, non-negative `low_stock_threshold` in
selling units. Changing it requires `inventory.alerts.manage` at preview, plan
read and commit; clearing it disables the threshold. The retained plan and
per-product audit record show the old and new values. Omitted thresholds remain
unchanged and editing a threshold alone does not generate a stock crossing.

### Internal task delegation, overdue work, comments, and reminders

`GET /api/v1/admin/tasks` and `GET /api/v1/admin/tasks/{task_id}` require `tasks.read`, a current staff session and the existing OTP or elevation checks. Staff without `tasks.manage` see only their current assignments; another task returns `RESOURCE_NOT_FOUND`. The bounded list supports status and priority filters, and managers can also filter by assignee. Responses are private and no-store.

`GET /api/v1/admin/tasks/assignees` requires `tasks.manage` and returns only IDs, display names and statuses for active, linked Admin or Catalog Staff with effective `tasks.read` and `tasks.update`. `POST /api/v1/admin/tasks` requires `tasks.manage`, a canonical operation UUID, a reason and an eligible assignee. An exact retry by the same currently authorized actor returns its original receipt; changed input or another actor returns `OPERATION_CONFLICT`. `PATCH /api/v1/admin/tasks/{task_id}` uses `expected_version` and a reason; a stale version fails rather than overwriting changes, and completed tasks must be reopened before metadata changes. Support sessions cannot create or modify tasks. Creation or assignment grants no business permissions. The local Admin task section consumes these endpoints.

`POST /api/v1/admin/tasks/{task_id}/transitions` requires `tasks.update`, current ownership or `tasks.manage`, an operation UUID and the expected version. Pending tasks can move to in-progress, blocked or completed; in-progress tasks can be blocked or completed; blocked tasks can return to pending or in-progress. Only a manager can reopen a completed task to pending. Blocking and reopening require a reason. A current-version same-state request is a retained no-op without a second history or audit event; stale versions conflict. Exact replays recheck current session, permission and ownership before returning the original result. A transition records task evidence but does not alter an order, inventory or other business outcome. Task responses expose the currently allowed transitions; the Admin interface uses those values and preserves an uncertain request for an explicit exact retry.

`GET /api/v1/admin/tasks/{task_id}/history` requires `tasks.read` and the same task ownership or manager access as task detail. Its bounded, private no-store page contains action, actor name, status change, reason and timestamp; it does not expose raw evidence snapshots. Reopening retains prior completion history.

`PUT /api/v1/admin/tasks/{task_id}/context` requires `tasks.manage`, a canonical operation UUID, expected version and reason. Its optional order, product and location slots preserve omitted values and remove explicitly null values. Both manager and assignee must currently hold the corresponding owning read permissions. New products and locations must be active; a linked product must belong to a linked order. Reassignment rejects an assignee who cannot read retained context. Task reads return only currently authorized names and IDs; unavailable permissions yield a restricted marker without the identifier. Context writes are audited and replay-safe, are unavailable to support sessions, and do not confer order or inventory mutation rights. The Admin picker uses existing authorized readers and retains the task selection when navigating to a permitted record.

`GET /api/v1/admin/tasks?overdue=true` returns only tasks visible to the current
assignee or manager where `due_at <= now` and status is not completed. The
overdue filter is URL-owned by the Admin task view. Comments use
`GET/POST /api/v1/admin/tasks/{task_id}/comments`; reads are bounded newest
first, and writes require `tasks.update`, current task access, a canonical
`operation_id`, and 1–1000 characters of plain text. Comments are append-only;
an exact same-operation retry replays the original comment, while changed
content conflicts.

Task reminders are in-app notifications created by a bounded worker when an
explicitly enabled task reaches its due time. They require a due date, skip
completed tasks, and recheck the current active assignee and task-read
permission at delivery. A receipt is unique to task, assignee, and due time, so
reassignment or a changed deadline can create a new reminder episode. The
default is disabled; reminders do not repeat and do not send email or SMS.

### Buyer order-update preferences

`GET/PATCH /api/v1/buyer/notification-preferences` includes the existing
promotional and stock-alert channels plus in-app, email, and SMS choices for
optional order-status updates. PATCH is partial and accepts strict booleans.
Existing delivery remains enabled by default for compatibility. The selected
order-status choices gate lifecycle status notifications; the separate
approval/invoice SMS is unaffected. This contract does not add browser push.

### Promotion revisions, independent review, and scheduling

`GET /api/v1/admin/promotions` lists revisions and banner schedules;
`GET /api/v1/admin/promotions/products` returns active products suitable for
public promotion. The optional `productSearch` accepts 1–80 characters. It
matches a trimmed, case-insensitive literal substring of the product name or
SKU before the 200-row limit, ranking an exact SKU first and then sorting
by name and ID. Search returns the same public-safe fields (`id`, `name`,
`assetUrl`). Blank or NUL-containing terms and combinations with `productId`
return 422. Supplying the optional positive `productId` returns only
that exact active product, reusing the same public-image and authorization
checks; an inactive/missing product or ineligible image returns the established
safe product error and never substitutes another item. The additive
`GET /api/v1/admin/promotions/revisions/{revision_id}` reads one canonical UUID
revision even when it is outside the bounded current list. It is a read only
projection under `business.settings.manage`; it does not grant revision edit,
approval, scheduling, campaign or Facebook publishing authority. POST creates an immutable product-derived draft revision
with EN/TA/SI captions, approved product image/link snapshots, campaign type,
audience criteria, an optional internal reason, and an operation ID. PUT creates the next draft
revision using `expectedVersion`. Submission and review decisions are
append-only and idempotent. A revision author cannot approve their own
submission; an authorized different operator must approve it before campaign
dispatch, manual handoff, or banner scheduling. Approval can be revoked.

The `reason` field is optional for promotion creation, revision updates,
submission, review, scheduling, cancellation, WhatsApp campaign commits and
conversation assignments. An omitted, empty or whitespace-only value becomes
the same empty string for storage and exact replay. Supplied text must be
10–500 characters after trimming and cannot contain NUL. Changing a note
changes the command, even when other fields are identical. Audit events still
record the action and actor. Website content edits keep their required reason.

Campaign preview is bound to the exact approved revision and audience criteria.
Broadcast requires the preview count and a stable `Idempotency-Key`; recipients
are snapshotted for filtered and all-active audiences. A changed count returns
`409 CAMPAIGN_AUDIENCE_CHANGED` and requires renewed confirmation. Current
account/channel preferences are checked during delivery, so actual sends may be
lower than the confirmed audience count. Legacy unreviewed active banners are
disabled and legacy queued campaign jobs are stopped by migration 072; direct
writes to legacy banner settings are rejected.

Banner schedules require an approved revision, a timezone-aware start/end,
stable operation ID and expected schedule version. Windows are
half-open, limited to 90 days, and overlapping windows are rejected. The Admin
editor accepts `Asia/Colombo` local time and sends UTC timestamps. Cancellation
is versioned and audited. The public business-content response exposes only
the effective approved banner and its next transition time; its cache lifetime
is bounded by that transition.

### WhatsApp ordering controls

`GET /api/v1/super-admin/whatsapp` returns the saved mode, version, masked
number, pilot size, utility mappings and observed receipt evidence. There
is no credential readback. A normal elevated Super Admin session is required.
`POST /api/v1/super-admin/whatsapp/check` reads the configured account and
approved template metadata. After provider I/O the service rechecks actor,
session, elevation and connection version. It never sends a message.
`PATCH /api/v1/super-admin/whatsapp` requires an exact `expected_version`,
`action` (save, pilot, disable or live) and uppercase `confirmation`. Only
save accepts the complete replacement `connection`. Check and change require
recent elevation and reject support sessions. A stale version returns 409.
Read status again after an ambiguous response. Successful responses use
`Cache-Control: no-store`. See [pilot requirements](./WHATSAPP_COMMERCE.md).

### WhatsApp provider ingress

`GET /api/v1/webhooks/whatsapp` verifies a configured Meta subscription with
`hub.mode`, `hub.verify_token` and `hub.challenge`. The challenge response is
plain text with `Cache-Control: no-store`. `POST /api/v1/webhooks/whatsapp`
checks `X-Hub-Signature-256` against the raw body before parsing. The input cap
is 1 MiB. Matched events are encrypted and deduplicated before the HTTP 200
acknowledgement. A database failure returns 503. Requests return 404 when
the channel configuration is disabled or incomplete.

This ingress accepts provider events only. The authenticated Buyer endpoints
`GET/DELETE /api/v1/buyer/whatsapp/link` report or revoke a link.
`POST /api/v1/buyer/whatsapp/link/inspect` and `/link/confirm` accept a single-use
challenge from a matching verified Buyer phone. `GET/PATCH /api/v1/buyer/whatsapp/preferences`
read and explicitly version order-update and marketing consent. See the
[implementation register](./WHATSAPP_COMMERCE.md).

Authorized Admins can read `GET /api/v1/admin/whatsapp/connection`, check
configured WABA membership with `POST /api/v1/admin/whatsapp/connection/check`
and inspect up to 50 approved-template results with
`GET /api/v1/admin/whatsapp/templates`. A membership result confirms the
provider returned the configured number for that account. Send authorization,
registration and subscription need independent verification. Diagnostics do
not send messages and are unavailable to support sessions. Both provider
reads recheck the current session and permissions after network I/O.
Template `mappings` compares configured purpose and locale against the
approved inventory. `matched` checks category and variable count,
`mismatch` indicates an incompatible definition and `unavailable` means
the required approved name and locale were absent from the returned set.
A null projection indicates unavailable evidence. An empty list does not
qualify the configuration. Pilot acceptance and delivery are separate states.

Admin WhatsApp campaigns require `business.settings.manage` and `buyers.read`
in a current normal session. `POST /api/v1/admin/whatsapp/campaigns/preview`
returns the approved revision, eligible `asset_url`, localized captions,
template names, exact `recipient_count` and aggregate `excluded_eligibility`
and `excluded_template` counts. Human-mode conversations are excluded.
The review token includes a UTC `expires_at` in the response. To queue, send
that token, revision and operation ID with an optional internal note to
`POST /api/v1/admin/whatsapp/campaigns`. An exact replay reads the existing
receipt. For an unconfirmed response, check the campaign by operation ID
before retrying the exact command. Campaign cancellation stops unsent work.
Already started attempts continue to reconcile through the outbox.
`POST /api/v1/admin/whatsapp/campaigns/{campaign_id}/cancel` accepts queued
or processing work. Repeating a successful cancellation returns the current
receipt without a second audit event. A completed campaign returns 409.
Completion means no dispatch work remains. Delivery receipts may still arrive.

`GET /api/v1/admin/whatsapp/analytics?days=30` accepts 1–90 days and requires
`business.settings.manage`, `reports.read`, `orders.read` and `buyers.read`.
It returns distinct order buyers and counts and order values by canonical
current status. The date range uses the order creation timestamp in UTC.
These figures represent WhatsApp order source and order value, not payments or
campaign conversions. All counts are scoped to the configured business number.
`active_linked_buyers` counts active Buyer profiles with unrevoked, unexpired
link records (not proof of a current session or send eligibility). The two
`*_opt_ins` fields count distinct buyers with those links and a current grant
for that sender and purpose. These three counts are current snapshots, not
events within the selected period. `campaign_recipients` counts distinct buyers
in campaign snapshots created in the period, including cancelled campaigns.
`messages` counts each outbound job once by its current authoritative status.
The message window uses its outbound display record's creation time, falling
back to the stored due time for legacy jobs without a display record. All
periods include `since` and exclude `until`.

The staff inbox reads `GET /api/v1/admin/whatsapp/conversations` and
`GET /api/v1/admin/whatsapp/conversations/{conversation_id}/messages`, bounded
to the latest 25 conversations and 50 messages. Both require
`business.settings.manage` and `buyers.read`. The versioned
`POST .../{conversation_id}/mode` and `POST .../{conversation_id}/reply`
also require `orders.manage`. A reply receipt confirms the database queue
operation. Accepted, delivered, read, failed, and unknown remain separate.
