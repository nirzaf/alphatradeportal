# ALPHA TRADE CENTRE – Buyers Portal: Production Specification

Use this document as the canonical product contract: implemented feature status
(§22), the system architecture map (§23), and the file-level navigation guide
(§24). It does not carry retry or timeout guarantees
([Reliability](./RELIABILITY.md)), release steps ([Deployment](./DEPLOYMENT.md)),
or per-route contracts ([API guide](./API.md)). Section numbers here are cited by
[`AGENTS.md`](../AGENTS.md) and other documents and must never be renumbered.

A B2B wholesale ordering platform for the Sri Lankan market, built on a
**React frontend**, **FastAPI backend**, **Better Auth service**, and
**PostgreSQL database**.

> **Backend migration head:** `080_buyer_optional_names`
>
> Documentation map: [README](./README.md). FastAPI paths in current sections use
> the canonical `/api/v1` boundary. See [API.md](./API.md) for routing and
> authentication exceptions.

This document is the authoritative specification for implementation, testing,
and deployment. Every capability is marked with its current status:

| Status           | Meaning                                                               |
| ---------------- | --------------------------------------------------------------------- |
| **Implemented**  | Present in code and covered by at least one test or verified behavior |
| **Partial**      | Present but incomplete; gaps noted inline                             |
| **Planned**      | Specified here, scheduled for a named phase                           |
| **Deferred**     | Specified but not scheduled for the current release                   |
| **Out of scope** | Explicitly excluded from this product                                 |

**Contents** — section numbers are cited by `AGENTS.md`, the root [README](../README.md),
[docs/README.md](./README.md), and [CODE_REVIEW.md](./CODE_REVIEW.md), so they are stable
identifiers: never renumber or repurpose a section number.

1. [Document Control & Revision History](#1-document-control--revision-history) — dated revision ledger, owner, and maintenance rules
2. [Product Goals](#2-product-goals) — intended outcomes and explicit non-goals
3. [Scope & Out-of-Scope Items](#3-scope--out-of-scope-items) — current release boundary
4. [User Roles & Permissions](#4-user-roles--permissions) — role capabilities and enforcement layers
5. [Authentication Trust Model](#5-authentication-trust-model) — JWT chain, token handling, cookies, Admin email OTP
6. [Account & Onboarding Lifecycle](#6-account--onboarding-lifecycle) — identity/status separation and application states
7. [Product & Inventory Model](#7-product--inventory-model) — product fields, reservation-based stock, concurrency guarantees
8. [Cart & Ordering Workflows](#8-cart--ordering-workflows) — cart, submission, reorder and claims, immutable snapshots
9. [Order State Machine](#9-order-state-machine) — transitions, actors, and side effects
10. [Administrative Operations](#10-administrative-operations) — staff management and the order processing suite
11. [Notifications & Email Ownership](#11-notifications--email-ownership) — outbox, template ownership, in-app delivery
12. [Localization & Accessibility](#12-localization--accessibility) — trilingual dictionaries and accessibility status
13. [API Contracts](#13-api-contracts) — endpoint inventory, list semantics, bulk import
14. [Database Ownership & Entities](#14-database-ownership--entities) — table ownership boundaries
15. [Security Requirements](#15-security-requirements) — implemented controls and residual gaps
16. [Audit Requirements](#16-audit-requirements) — audit event coverage
17. [Non-Functional Requirements](#17-non-functional-requirements) — reliability, capacity, and observability targets
18. [Deployment & Operations](#18-deployment--operations) — production topology and release entry points
19. [Backup & Disaster Recovery](#19-backup--disaster-recovery) — recovery points and verification
20. [Testing Strategy](#20-testing-strategy) — gate tiers and what each proves
21. [Acceptance Criteria](#21-acceptance-criteria) — release definition of done
22. [Implementation-Status Matrix](#22-implementation-status-matrix) — behavior notes, UI-correction ledger, and the feature status matrix
23. [System Architecture](#23-system-architecture) — components, backend structure, and key request flows
24. [Codebase Navigation Guide](#24-codebase-navigation-guide) — entry points, feature-to-file map, and conventions

---

## 1. Document Control & Revision History

The table below is historical. It records what earlier releases claimed or
introduced, including route names and test plans that were current at the time.
Sections 2–24 and the current status/navigation tables are authoritative for
the present checkout.

| Version  | Date                    | Author | Changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------- | ----------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.1–1.9  | 2026-08-03 → 2026-08-12 | —      | Foundation era: initial feature inventory, restructure into a production specification, simplified order lifecycle, the Admin Console monorepo split, workspace renames, historical review fixes, the blue→red brand change, Super Admin launch, Gemini product-image enhancement, the first production documentation sync, and the historical test-gate plan                                                                                                                                                                                                                                                  |
| 2.0–2.9  | 2026-08-12 → 2026-08-14 | —      | Reliability and platform era: Buyer mobile-auth reliability with Text.lk, documentation syncs, the professional transactional mail system, the PostgreSQL 18.4 major upgrade and production profile, the Super Admin operations console, the portal/operations refresh, production hardening, and release-candidate verification                                                                                                                                                                                                                                                                               |
| 3.0–3.9  | 2026-08-14 → 2026-08-19 | —      | Portal and media era: shared portal interaction updates, the centralized Admin Media Gallery, the Tailwind CSS 4 styling-architecture migration, Buyer Favourites and Notification menus, orders-and-promotions and onboarding-and-catalog work, requirement-gap completion, and the Super Admin cockpit read model                                                                                                                                                                                                                                                                                            |
| 4.0–4.3  | 2026-08-20 → 2026-08-21 | —      | Enterprise hardening and observability era: enterprise reliability hardening, null-safe contextual email rendering, free self-hosted Vector/Loki/Grafana monitoring, and the optional off-host AWS monitoring layer                                                                                                                                                                                                                                                                                                                                                                                            |
| 5.0–5.13 | 2026-08-21 → 2026-08-29 | —      | Canonical lifecycle and image-provider era: canonical Buyer and Order lifecycles, verified useSend mail lifecycle webhooks, pre-production lifecycle hardening, feedback artifact hardening and Buyer/Admin screenshots, the sanitized production incident bridge, Gemini image cost controls, Microsoft Foundry MAI editing, capacity-safe review, pluggable image-provider selection, image model provenance audit, production-safe image enhancement, and media enhancement queue repair                                                                                                                    |
| 5.14     | 2026-08-29              | —      | AI-agent modernization controls: centralized session/query-cache reset and stale-token fencing, native blocking-E2E flake failures with no-retry stability runs, failure-only three-day CI artifacts, non-increasing ESLint/Pyright warning ratchet, critical-path CODEOWNERS/PR evidence, and conservative affected-test selection; no API, business, deployment, or production-data semantics changed.                                                                                                                                                                                                       |
| 5.15     | 2026-08-31              | —      | Migration compatibility enforcement: revisions 001–045 are frozen by SHA-256; later migrations require literal safety metadata; AST and graph checks run in `check:phase`; production compares staged and deployed migration trees before build or activation; existing-revision changes and high-risk migrations fail closed, with high-risk work reserved for a separately authorized Recovery-Point-controlled procedure.                                                                                                                                                                                   |
| 5.16     | 2026-08-31              | —      | Immutable RustFS runtime: the healthy live `1.0.0-beta.12` image identity is pinned by repository digest in both base and disposable-test Compose; topology validation rejects floating or divergent RustFS references; isolated bucket initialization, object round-trip, and restore-drill evidence protect production/test parity without touching production storage.                                                                                                                                                                                                                                      |
| 5.17     | 2026-08-31              | —      | Frontend transport reconciliation: concrete OpenAPI responses now own Admin buyer/media/catalog, Buyer catalog/order, shared portal/profile/notification/analytics, and Super Admin read boundaries; explicit mappers normalize Decimal strings, nullable/default fields, and intentional UI models; an endpoint inventory records every retained OpenAPI gap without broad casts or API behavior changes.                                                                                                                                                                                                     |
| 5.18     | 2026-08-31              | —      | Ownership hotspot hardening without runtime behavior changes: Super Admin communication reporting routes and audit-log access are isolated from the broad administration router; privileged Super Admin dialogs, Admin dashboard query-state parsing, and static translation dictionaries now have focused modules while their existing shells retain orchestration and public APIs.                                                                                                                                                                                                                           |
| 5.19     | 2026-09-03              | —      | Documentation re-audit and compression: corrected the runtime shape (eleven worker loops across three `WORKER_GROUP` services, the FastAPI notification listener, the twenty-edge DAG over nine enforced feature packages, with `analytics` standalone), recorded the fast-CI `Navigation regression gate` and the URL-authoritative navigation gate family, corrected the mail-template catalog wording, recorded the notification SSE stream and its intentional OpenAPI exclusion, normalized every command to pnpm and every header key, and replaced content duplicated by its owning document with links |

Individual revisions 0.1 through 5.13 are preserved in git history:
`git log -p --follow docs/PROJECT_FEATURES.md`.

The dated October 2026 local verification records are owned by the
[verification log](./testing/VERIFICATION_LOG_2026-10.md). The summaries retained
in this document describe historical local candidates, not production acceptance.

**Document owner:** Engineering lead. Changes to sections 5, 9, 13, 15 require review sign-off before merge.

**Maintenance rule:** this document is kept current with the codebase — every change that adds,
moves, or removes a feature implementation must update §22 (status matrix) and §24 (navigation
guide) in the same merge.

---

## 2. Product Goals

1. Let approved wholesale buyers browse a trade catalog and place orders online, in English, Sinhala, or Tamil.
2. Give the distributor's staff a single console to approve buyers, manage the catalog, and process orders end to end.
3. Provide accurate inventory behavior under concurrent ordering — no overselling, no phantom stock — **when the optional inventory module is enabled** (§7).
4. Provide a verifiable audit trail for account, pricing, inventory, and order decisions.
5. Operate as a single-server Docker Compose deployment (see §18) with defined recovery targets (§19).

**Non-goals:** marketplace multi-vendor selling, in-app payments, native mobile apps.

---

## 3. Scope & Out-of-Scope Items

### 3.1 In scope (current release)

-Email/password authentication with email verification and password reset; phone-only buyers can
add a verified email from Profile; Admin and Super Admin portals use session-bound email OTP
verification

- Buyer onboarding with business profile submission and admin approval
- Catalog browsing, search, filtering; cart and order submission
- Buyer dashboard with order history, spend stats, and retention metrics
- Admin console: KPI overview, buyer approval/management, catalog management
  -Super Admin portal: user management, bulk actions, order decision overrides, curated database
  record inspection, live system-log monitoring, runtime system settings, audit export, system
  health checks, and image-enhancement operations
- Trilingual UI (English, Sinhala, Tamil) with Sri Lankan locale formatting
- Single-server Docker Compose production deployment behind Nginx with TLS
- **Inventory & stock management — optional module**, enabled per deployment via feature flag; the platform is fully functional without it (see §7)

A single scheduled discounted price per product is in scope as simple offer pricing.
The owner requested implementation on 2026-10-15; scope is limited to the
non-recurring window described in [Scheduled product offers](./SCHEDULED_PRODUCT_OFFERS.md).

### 3.2 Out of scope

- Online payment collection (orders use negotiated/offline payment terms)
- Released multi-warehouse operations (T006–T014 internal location/ledger/opening and order/physical-command foundations are staged locally; full writer conversion and activation remain pending)
- Supplier/vendor portal
- Loyalty, coupons, tiers, recurring campaigns or promotional pricing engines beyond simple per-product offer prices (including one optional non-recurring scheduled window)

---

## 4. User Roles & Permissions

The role table below describes persona ceilings and default business access.
Ordinary staff access may be narrowed by an assigned access role and explicit
allow/deny exceptions. [Access control](./ACCESS_CONTROL.md) owns the finite
registry, immutable defaults and Group 1 acceptance register. This local
implementation is **Verified locally** by final phase/full CI and browser gates.
Production/cutover/Recovery Point/device acceptance is separate.

| Role              | Capabilities                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Buyer**         | Sign in, complete onboarding, browse catalog, manage cart, submit own orders, view own order history and dashboard, update profile                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Admin**         | Approve/reject buyer applications, suspend/restore buyers, manage products and prices, process and fulfill orders (§10), and view platform analytics. Admin CSV export, picking lists, and delivery notes are planned (§10.2); only Super Admin audit and log exports exist today. The Admin portal is not a Buyer impersonation view.                                                                                                                                                                                                                                                                                                                                                                        |
| **Catalog Staff** | Manage catalog products, categories, product media, promotional banners, and feedback from the restricted Admin Console. Staff cannot access Buyer, order, reporting, settings, staff-security, or Super Admin capabilities. Normal sign-in requires email OTP and completed first-password setup.                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Super Admin**   | Everything an Admin can do (admin endpoints accept `super_admin` role), plus: email-OTP-elevated access to the Super Admin portal (`superadmin.<BASE_DOMAIN>`) and the Buyer dashboard/catalog for support reproduction. The Buyer support view is scoped to the authenticated account and does not grant Buyer-only order, analytics, feedback, or other ownership-scoped writes. Super Admin also has cross-cutting system operations — user status changes, role changes, bulk actions, MFA resets, emergency password resets, session revocation, order decision overrides, runtime system settings, audit log viewing/export, system health checks, outbox retry, and image-enhancement control (§10.3). |

Enforcement (Implemented):

- Frontend routes users by role; this is presentation only.
- Backend `require_role(...)` dependency rejects mismatched roles with `403 INSUFFICIENT_PERMISSION`. The admin role check accepts `super_admin` as a superset.
- `require_active_user` rejects non-`active` portal statuses with typed `403`
  details (`ACCOUNT_PENDING_APPROVAL`, `ACCOUNT_REJECTED`,
  `ACCOUNT_SUSPENDED`, `ACCOUNT_DISABLED`).
  -Admin endpoints additionally require the current session's Admin email OTP verification. The
  session column/claim and legacy backend error retain `mfa` terminology for compatibility, but
  authenticator TOTP is not the current Admin Console gate.
  -Super Admin endpoints require **two conditions**: (1) an active `super_admin` role and (2)
  email-OTP elevation within the current seven-day authenticated session
  (`SUPER_ADMIN_ELEVATION_REQUIRED` / `SUPER_ADMIN_ELEVATION_EXPIRED`). Privileged mutations
  additionally require a fresh 15-minute step-up timestamp. Authenticator MFA is not required for
  Super Admin access.
- Cross-portal navigation is presentation only. The three SPAs use the shared
  authenticated browser session and derive links from `BASE_DOMAIN`; backend
  role, elevation, active-status, and ownership dependencies remain enforced.
  See [Portal access](./PORTAL_ACCESS.md) for the authenticated browser and
  AI-agent debugging procedure.
- Explicit **Open as** is separate from direct cross-portal navigation: a
  recently elevated Super Admin selects an existing Buyer, Admin, or Catalog
  Staff account without entering a reason or typed confirmation, then opens an
  audited, 15-minute support session in a new tab. Catalog Staff uses the Admin
  portal but retains only Catalog Staff permissions. The original login remains
  unchanged; target permissions and account restrictions apply. Account-security
  operations are blocked. See [Portal access](./PORTAL_ACCESS.md).

Portal-persona changes use the dedicated Super Admin endpoints and are audited (§16). Super Admin can promote active admins to
`super_admin` and demote `super_admin` back to `admin`. Self-action restrictions prevent a Super
Admin from disabling or demoting themselves, and the last active Super Admin cannot be demoted
or disabled (`LAST_SUPER_ADMIN_PROTECTED`).

---

## 5. Authentication Trust Model

### 5.1 Trust flow (Implemented)

1. React signs the user in through Better Auth (`/api/auth/*`).
2. Better Auth creates an **HttpOnly session cookie** (7-day expiry, refreshed if idle >1 day — `expiresIn: 7d`, `updateAge: 1d`).
3. The frontend obtains a **short-lived EdDSA API JWT (10 min)** from Better Auth's JWT plugin for API calls.
4. React sends the JWT to FastAPI via `Authorization: Bearer <token>`.
5. FastAPI validates: **EdDSA signature**, `kid` (via JWKS), `iss`, `aud`, `exp`, `iat`, and presence of `sub` (`backend/app/platform/auth/jwt_verifier.py`).
6. FastAPI then loads the user's **current role and status from PostgreSQL** (`portal_users`) — the token alone never grants access.
7. Suspended, disabled, or deleted users are rejected even while their JWT is unexpired.

> Design rule: role/status is never trusted from the token. The JWT carries identity plus
> session-verification/elevation hints (`mfa`, `super_admin_elevated*`); authority always comes
> from the database row read per request. The current `mfa` hint means that Admin email OTP was
> completed for the session.

### 5.2 Token & key management

| Concern                              | Value / behavior                                                                                                                              | Status                                                      |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Access token lifetime                | 10 minutes (`expirationTime: "10m"`)                                                                                                          | Implemented                                                 |
| Refresh                              | Frontend re-issues JWT from the live Better Auth session on expiry; no long-lived API tokens exist                                            | Implemented                                                 |
| JWKS cache TTL                       | 900 s (`JwksCache`); the first unfamiliar `kid` refreshes at once, later unknown kids at most every 30 s                                      | Implemented                                                 |
| Key rotation                         | Better Auth manages `auth_jwks` rows; rotation is a manual admin procedure today                                                              | Partial                                                     |
| Logout                               | Normal JWTs bind to live owned sessions and profile cutoffs, including Buyer tokens; local implementation, full session/UI acceptance pending | Verified locally                                            |
| Session revocation on password reset | `revokeSessionsOnPasswordReset: true`                                                                                                         | Implemented                                                 |
| Session revocation on suspension     | Status check rejects immediately; Better Auth sessions are revoked automatically after the status commit                                      | Implemented — best-effort after commit; failures are logged |

### 5.3 Cookie & CSRF requirements (Implemented)

Because Better Auth session cookies are browser-facing:

- `HttpOnly`, `Secure`, `SameSite=Lax`, cookie domain restricted to the portal domain.
- State-changing Better Auth routes validate the browser `Origin`/`Referer`
  against `AUTH_TRUSTED_ORIGINS`; hostile or missing browser origins fail
  closed. Non-browser internal clients remain supported.
- Session rotation after sign-in (provided by Better Auth), and after MFA enable/disable.

### 5.4 Admin and Super Admin email OTP (Implemented)

Admin access uses email/password followed by a session-bound six-digit email
OTP. `POST /api/auth/admin/request-otp` sends the code and
`POST /api/auth/admin/verify-otp` consumes it, then stamps
`auth_sessions.mfaVerifiedAt`. JWT generation maps that timestamp to the
compatibility claim `mfa: true`, which satisfies the existing FastAPI Admin
gate. FastAPI also requires that OTP-verified session to remain live on every
Admin request, so sign-out or revocation ends access immediately. Authenticator
TOTP is not required by the current Admin Console flow; its enrolment and
management endpoints return 404, and only accounts enrolled earlier can finish
a sign-in with an authenticator or backup code.

Super Admin access uses email/password followed by a session-bound email one-time code. Authenticator TOTP is not used for Super Admin portal access.

| Step                | Detail                                                                                                                                                                                                                                                                                                       | Status      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| 1. Sign-in          | Email/password via Better Auth (same as admin)                                                                                                                                                                                                                                                               | Implemented |
| 2. Request OTP      | `POST /api/auth/super-admin/request-otp` — validates the active Super Admin session, generates a 6-digit code, hashes with HMAC-SHA256, stores it, and sends email to the server-only `SUPER_ADMIN_OTP_EMAIL` mailbox; the portal requests it automatically after sign-in and never displays the destination | Implemented |
| 3. Verify OTP       | `POST /api/auth/super-admin/verify-otp` — compares the timing-safe hash, consumes the challenge, and sets `super_admin_verified_at`                                                                                                                                                                          | Implemented |
| 4. Elevated session | JWT includes `super_admin_elevated`, `super_admin_elevated_at`, and `super_admin_elevated_until`; reads remain elevated for seven days, while mutations require the separate 15-minute step-up window                                                                                                        | Implemented |

OTP constraints: 6-digit numeric, 5-minute expiry, max 5 verification attempts per code,
60-second cooldown between successful OTP requests per session. Delivery failure clears the
client cooldown. Super Admin delivery failures use portal-specific copy explaining that no
code is active for the failed attempt and directing users to the system administrator; buyer
registration retains its separate account-creation message. On verify success the challenge is consumed and the session is stamped with
`super_admin_verified_at`. Reads remain elevated for **seven days** without another OTP;
mutations require a fresh 15-minute step-up timestamp, a 10–500 character reason, and
endpoint-specific typed confirmation. An expired session requires sign-in and verification
again.

Auth-service internal endpoints (called by the FastAPI backend via `x-internal-auth-admin-token`):

| Endpoint                                                 | Purpose                                        |
| -------------------------------------------------------- | ---------------------------------------------- |
| `POST /internal/auth/users/{authUserId}/revoke-sessions` | Bounded cleanup at a captured server cutoff    |
| `POST /internal/auth/users/{authUserId}/reset-mfa`       | Clear 2FA enrollment + revoke sessions         |
| `POST /internal/auth/users/{authUserId}/password-reset`  | Trigger password reset email + revoke sessions |

All OTP and internal auth-service actions are recorded in `auth_audit_logs`.

---

## 6. Account & Onboarding Lifecycle

### 6.1 Identity and business status separation

Identity verification and business permission are separate. The current portal
uses one explicit business-account status column plus independent Better Auth
verification state:

| Dimension                         | Values                                                                                           | Owner                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| **Authentication status**         | `unverified`, `verified`, `locked`, `disabled`                                                   | Better Auth (`emailVerified`, locks)                                  |
| **Buyer business-account status** | `email_unverified`, `pending`, `pending_approval`, `active`, `rejected`, `suspended`, `disabled` | Buyers lifecycle service                                              |
| **Profile completeness**          | Derived boolean (business name, contact, phone, district present)                                | Computed                                                              |
| **Admin session verification**    | `admin_email_otp_requested`, `admin_email_otp_verified`                                          | Auth service session (`mfaVerifiedAt`; JWT compatibility claim `mfa`) |

`portal_users.status` is the authoritative business-access state. It does not
prove phone or email ownership. In particular, a phone-verified, email-unverified
Buyer may be `active`. Migration 030 adds current `status_reason`,
`status_changed_at`, and a canonical status check constraint.

### 6.2 Application state machine

```mermaid
stateDiagram-v2
    [*] --> pending_approval: phone verified + profile submitted
    pending_approval --> active: Admin/Super Admin approval
    pending_approval --> rejected: Admin/Super Admin rejection
    active --> suspended
    active --> disabled
    suspended --> active
    suspended --> disabled
    disabled --> active
    rejected --> active: exceptional reconsideration
```

Every real transition records the current reason/timestamp, audit, localized
Buyer notification, and durable email/SMS entries. Restrictive changes commit
first and then revoke Better Auth sessions. Same-state requests are no-ops.
Approval never marks email verified. See [Business lifecycles](./BUSINESS_LIFECYCLES.md).

### 6.3 Onboarding routing (Implemented)

- `GET /api/v1/onboarding/status` tells the frontend which screen to show.
- Unverified users → verification screen; verified but profile-required users → `ProfileSetupScreen`; pending users → `AccountStatusScreen`; suspended/disabled → dedicated status screens.
- `POST /api/v1/onboarding/profile` accepts language alone after verified phone
  sign-up. The Buyer UI requires mobile number, personal name, business name and password.
  Existing phone-only accounts remain supported. Business details can be added
  later. A pending account has only a permitted promoted-product preview until
  approval. Suspended, rejected and disabled buyers retain their restrictions.

---

## 7. Product & Inventory Model

> **Inventory is an optional module.** The effective runtime
> `system_settings.enable_inventory` value controls it; `ENABLE_INVENTORY` is
> only the static default when no runtime override exists.
>
> **When disabled:** order submission performs no stock-availability checks and
> order transitions do not reserve, release, or deduct stock. Admin forms still
> expose the optional stock value and the per-product buyer-visibility toggle.
> Buyer catalog responses always expose safe `inStock`/`availability`; exact
> `stock` stays nullable unless `show_stock_to_buyers` is enabled for that
> product. **When enabled:** the reservation rules below are binding.

### 7.1 Product fields

| Area                          | Fields                                                                                                                           | Status                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity                      | id, **sku** (unique), slug                                                                                                       | Implemented (unique SKU; optional on create/bulk-upsert and server-generated when omitted/blank; existing SKU can be edited through audited, versioned PATCH; edits require trimmed, nonblank values up to 60 characters; duplicate or racing conflicts return `409 SKU_ALREADY_EXISTS`; explicit `null` returns 422; generated collisions retry up to five attempts); slug Planned |
| Classification                | **category**, badge, featured_rank; brand, tags                                                                                  | Implemented (admin-configurable category, badge); canonical categories are `GLASSWARES`, `MELAMINEWARES`, `PLASTICWARES`, `TOYS`, `KITCHEN UTENSILS`, `CLEANING ITEMS`, and `GENERAL HOUSEHOLDS`; brand/tags Planned                                                                                                                                                                |
| Packaging                     | **pack** description; numeric pack size, case size                                                                               | Partial                                                                                                                                                                                                                                                                                                                                                                             |
| Ordering                      | **minimum_order** (MOQ); order increment; max quantity                                                                           | Implemented (MOQ, `order_increment`, `max_quantity`)                                                                                                                                                                                                                                                                                                                                |
| Pricing                       | **price**, **old_price** (offer); scheduled offer start/end; **price_unit**, **pieces_per_unit**, optional **custom_unit_label** | Implemented; each price and comparison/offer price is for one selected sellable unit. Existing fixed tokens remain valid; product composition is shown with localized standard labels or its authored custom label. Existing products default to Each without changing numeric values.                                                                                              |
| Inventory _(optional module)_ | **stock** (on-hand); reserved; available; low-stock threshold                                                                    | Implemented (`reserved_stock`, `available_stock`, `low_stock_threshold`); logic uses the effective runtime `system_settings.enable_inventory` value — see §7.2                                                                                                                                                                                                                      |
| Content                       | English name/description; Sinhala & Tamil names/descriptions                                                                     | English name and Admin-editable description implemented; si/ta Planned                                                                                                                                                                                                                                                                                                              |
| Media                         | centralized `media_assets`; ordered `product_images` gallery (max 12); authored alt text; approved AI candidate                  | Implemented with legacy fallback and usage-safe deletion                                                                                                                                                                                                                                                                                                                            |
| Lifecycle                     | `active` boolean; draft/discontinued states                                                                                      | Partial                                                                                                                                                                                                                                                                                                                                                                             |
| Audit                         | created_at; created_by, updated_by, version                                                                                      | Partial                                                                                                                                                                                                                                                                                                                                                                             |

The Admin product editor distinguishes malformed money, non-positive regular
or offer prices, allowed zero previous prices, offers not below regular price,
incomplete dates, invalid offer chronology, and previous-price conflicts.
Offer date feedback uses the editor's Asia/Colombo time convention; the API
remains authoritative. See [Scheduled product offers](./SCHEDULED_PRODUCT_OFFERS.md).

**Quantity and pricing basis (Implemented — enforced at order submission):** One product SKU has
one sellable basis. `each` means one item; legacy `Npc` tokens keep their encoded counts; `pcs`,
`card`, `case`, `box`, `bottle`, `pack`, `bundle`, and `custom` use the stored `pieces_per_unit`
count, with a product-local name for `custom`. `quantity`, MOQ, order increment, `stock`, and
reservations count sellable units. For a `box` containing 36 pieces and priced at Rs. 120,
quantity 2 totals Rs. 240 and reserves 2 units; no price or inventory multiplication by 36
occurs. The free-text `pack` description remains separate. Selling-basis changes require
explicit price and stock review, an optimistic edit version, and zero reserved stock.

Migrations `053_product_price_unit` and `054_expand_price_units` add the legacy fixed unit
tokens with a database default of `each`; existing commercial values and historical unknown
order snapshots remain unchanged. Migration `055_configurable_selling_units` adds package types
and piece counts, backfills only product counts from the stored token, and snapshots unit
type/count/custom name on new order lines. Historical order composition stays `NULL`. Its
downgrade refuses incompatible unit data and retains the additive metadata columns and values.

Migrations 053, 054, and 055 declare `high_risk`: older application code cannot interpret the
expanded unit tokens and compositions. The standard Release Gate/CD path must block these
revisions; release requires the Recovery-Point-controlled procedure in `DEPLOYMENT.md`, and any
application rollback needs an explicitly approved plan for persisted non-Each units.

### 7.2 Inventory model — reservation-based stock control _(applies only when the inventory module is enabled)_

The reservation model is implemented and gated by the effective runtime setting
resolved by `backend/app/platform/settings/runtime_values.py`. Current staged T012/T013
checkout and lifecycle effects post against initialized ledger stock, exact persisted
lines and allocations with audit/outboxes in one transaction. The old counter-only
submission/release/dispatch writes are gone. T014 adds physical command APIs;
T015 catalog writers now use mandatory creation opening and unit guards; T016
availability consumers are unified. T017 bounded inventory reads are present;
T018 quantity/history UI is implemented locally; later wave acceptance remains pending;
the overall inventory wave is **Partial** and must not be activated or deployed yet.
The established release/full-versus-explicit-shipped policy below remains authoritative.

Model:

```text
on_hand_stock          -- physical units counted
reserved_stock         -- units committed to open orders
available_stock = on_hand_stock - reserved_stock - non_sellable_stock
```

**Order submission (within one DB transaction):**

1. Check existing order idempotency before mutable work. For tracked new work, reserve an order sequence ID and its deterministic inventory operation fence before buyer locks; rejected requests may leave ordinary sequence gaps.
2. Capture the buyer snapshot and flush a private order header; prepare active-bin ancestry locks before sorted product validation.
3. Require initialized products, re-check aggregate duplicate-line availability and current prices/units under ascending product locks, then persist and flush exact order-line snapshots.
4. Allocate physical bins by ascending ID before virtual UNALLOCATED, excluding non-sellable stock. Post one order/effect-version command with per-line ownership, grouped balance movements and audit; synchronize the owning Order version.
5. Commit the entire order/effect/outbox/idempotency result before success. A newly observed eligible bin after preparation returns a clean VERSION_CONFLICT for explicit retry instead of acquiring earlier location locks late. Tracking-disabled orders retain false reservation ownership, effect version 0 and no allocation even for uninitialized/zero-stock products.

**Order dispatched:** an untouched fulfilment value defaults to the full
current quantity; an explicitly entered `fulfilled_quantity`, including zero,
is the actual quantity shipped. Deduct only shipped units from on-hand stock
and release the full current reservation. **Order rejected/cancelled:** release
the full current reservation without deducting stock. Fulfilment edits before
dispatch do not mutate either inventory value.

Additional requirements:

| Requirement                                                                                                                              | Status                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Reservation expiry policy (auto-release after N days unconfirmed; default 7 days)                                                        | Implemented (`backend/app/modules/orders/reservation_expiry.py`, `reservation_expiry_days` default 7 in `config.py`) |
| Stock adjustment history table (who, when, delta, reason code)                                                                           | Implemented (`stock_adjustments` table; manual adjustment operation gated to admins)                                 |
| `reason_code` is a required short string (`String(30)`) recorded with actor, delta, and notes; no database-level enumeration is enforced | Implemented (free-text code, not a fixed set)                                                                        |
| Only admins may perform manual adjustments; adjustments > threshold trigger MFA step-up                                                  | Implemented                                                                                                          |

### 7.3 Concurrency guarantee (Implemented today, inventory-enabled deployments)

The staged `POST /api/v1/orders` locks products in ascending order and posts its
initialized ledger reservation in the same transaction, so concurrent checkouts cannot
oversell below zero. When the inventory module is disabled, no row locking for
stock is performed.

---

## 8. Cart & Ordering Workflows

### 8.1 Cart (Implemented)

- `CartContext` + `CartDrawer`: add/remove, quantities, live totals, mobile-friendly.
- Cart interactions are client-side; all validation is re-run server-side at submission.
  -Authenticated drafts require `expectedVersion` for writes and return `409` on a stale version.
  Clears retain an empty versioned row, including inside successful order transactions, preventing
  delayed writes from resurrecting a submitted cart. Restore adjustments and save failures are
  visible, with explicit local/server conflict recovery.
- Requested delivery dates use `Asia/Colombo`; new submissions reject past dates while successful idempotent replays remain valid. Checkout fields survive profile refresh and failed submission.
- Checkout review details and an unresolved submission's exact payload/key are held only in the Buyer-scoped in-memory `CartProvider`. They survive closing/remounting the cart drawer in the same app session; checkout fields and submission payloads are not written to browser storage. The versioned draft cart remains server-owned and account-scoped.

### 8.2 Order submission

Implemented today:

- Per-line checks: product active, quantity ≥ MOQ, quantity ≤ stock (stock check applies only when the inventory module is enabled).
- Server-side Decimal totals (no floating point).
- Auto-generated order numbers `AT-XXXXXXXXXX`.
- Single transaction with row locking (§7.3).

**Additional guarantees (Implemented):**

#### Idempotent order creation

`POST /api/v1/orders` accepts an optional `Idempotency-Key` header. When a
client supplies it, identical payloads replay the stored response during the
configured TTL, a changed payload returns a conflict, and concurrent reuse is
resolved through the unique key record. The Buyer SPA sends a generated
`buyer-order-<uuid>` key with the exact reviewed payload. Before sending, the
Buyer-scoped in-memory `CartProvider` retains both values, blocks cart
mutations, and reuses that exact pair after an ambiguous network/5xx/408/429
result, including if the drawer is closed and reopened in the same app session.
The payload and key are not written to browser storage; the separate versioned
cart draft remains server-owned. Known client errors release the lock for
correction, and a confirmed success clears the cart once and presents an
in-session order receipt. See
`buyers-frontend/src/components/catalog/CartDrawer.tsx` and
`buyers-frontend/src/contexts/CartContext.tsx`.

Contract:

| Condition                   | Response                                                                      |
| --------------------------- | ----------------------------------------------------------------------------- |
| New key                     | Process; store key + buyer + request hash + order id + status + expiry (24 h) |
| Same key, same payload      | Return the original response (200/201)                                        |
| Same key, different payload | `409 IDEMPOTENCY_KEY_CONFLICT`                                                |
| Key owned by another buyer  | `422`                                                                         |

#### Price-change handling

If a product's price or price unit changed while items sit in a client-side cart, submission
uses the **current server price and unit**; the response surfaces `PRICE_CHANGED` line-level
warnings with expected/current unit details so the buyer can review the refreshed line prices
and confirm again. Checkout sends `expected_unit_price` and `expected_price_unit`. Checkout
details are validated server-side and may be prefixed from the authenticated profile.

### 8.3 Immutable order snapshots (Implemented)

An order must not depend on live product/buyer records for historical display.
Each order line snapshots: sku, product name, pack size, price unit (nullable for
older orders), unit price, original price, ordered quantity, fulfilled quantity,
and line total. The order header snapshots: business name, contact person,
telephone, billing address, delivery address, currency, buyer PO reference,
payment terms, requested delivery date, and buyer notes. Original snapshot
columns were introduced in migration `003_phase2_ordering.py`; price unit is
added by migration `053_product_price_unit`. Description/discount/tax fields
remain out of scope until pricing promotions exist.

### 8.4 Buyer reorder and claims

Buyer Overview reserves the notification-preferences controls while loading so
order links do not move during activation. Controls remain disabled until the
account-scoped values arrive; failed loads expose an explicit retry action.

- `GET /api/v1/orders/{order_number}/reorder` is delivered-only and previews every line against
  current product rules, price, unit, and availability. Unit changes are called out even when the
  numeric price is unchanged. Adjusted and unavailable lines remain visible; only explicitly
  accepted available lines enter the cart. Buy Again hydrates all selected products before changing
  the cart, reports added/skipped/adjusted items and final quantities, and opens the cart on request.
  Repeating the same preview is disabled after a successful merge/replace until that preview is
  successfully refreshed.
- Order numbers use native links to the matching Buyer order-detail URL while preserving unrelated
  query parameters. Cancelling requires a successfully loaded current order detail; a failed detail
  load offers retry and never assumes the list-row status is current.
  -Delivered orders can create replacement or damaged-item claims through a separate lifecycle
  (`submitted → under_review → approved/rejected/cancelled`). The API locks fulfilled quantities
  and active claims, enforces Buyer ownership, records audit/notification/outbox effects, and
  accepts sanitized private evidence images.

---

## 9. Order State Machine

Buyers submit an **order request**; the administrator either approves or rejects
it. `submitted` (not `pending`) indicates that the order is waiting for review.
Buyers cannot alter line items after submission, but may cancel their own order
while it is `submitted`, `approved`, or `processing`; cancellation is blocked
after dispatch.

```mermaid
stateDiagram-v2
    [*] --> Submitted
    Submitted --> Approved: Admin approves
    Submitted --> Rejected: Admin rejects (stock released)
    Submitted --> Cancelled: Buyer cancels (stock released)
    Approved --> Processing
    Processing --> Dispatched
    Dispatched --> Delivered
    Approved --> Cancelled: Buyer or Admin cancels (stock released)
    Processing --> Cancelled: Buyer or Admin cancels (stock released)
    Rejected --> [*]
    Cancelled --> [*]
    Delivered --> [*]
```

| Status       | Meaning                                                                                   |
| ------------ | ----------------------------------------------------------------------------------------- |
| `submitted`  | Buyer has submitted the order; awaiting administrative review                             |
| `approved`   | Admin has accepted the order                                                              |
| `rejected`   | Admin has rejected the order (final)                                                      |
| `processing` | Approved order is being prepared                                                          |
| `dispatched` | Order has been sent for delivery                                                          |
| `delivered`  | Order has been completed (final)                                                          |
| `cancelled`  | Order cancelled by the buyer before dispatch or by an authorized Admin transition (final) |

| Transition                                             | Actor | Reason required                                              | Stock effect           | Notification                                                                                                 |
| ------------------------------------------------------ | ----- | ------------------------------------------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| Submit → `submitted`                                   | Buyer | No                                                           | Reserve                | Order confirmation email                                                                                     |
| `submitted` → `approved`                               | Admin | No                                                           | Keep reserved          | In-app + buyer email; approval generates the PDF invoice and queues a Text.lk SMS with a 7-day download link |
| `submitted` → `rejected`                               | Admin | **Yes**; `custom_reason` is required for reason code `other` | Release                | In-app + buyer email                                                                                         |
| `submitted` / `approved` / `processing` → `cancelled`  | Buyer | Optional; defaults to `Cancelled by buyer`                   | Release                | Buyer in-app confirmation + Admin in-app/email alert                                                         |
| `approved` / `processing` → `cancelled`                | Admin | **Yes**                                                      | Release                | In-app + buyer email                                                                                         |
| `approved` → `processing` → `dispatched` → `delivered` | Admin | No                                                           | Deduct on `dispatched` | In-app + email on `dispatched`/`delivered`                                                                   |

> The **Stock effect** column applies only when the inventory module is enabled; with it disabled, transitions never touch stock.

- Rejected and delivered orders are final — no backward moves through normal portal operations.
- Every transition appends to `order_status_history` (order id, from, to, actor, reason, timestamp, request id). **Implemented.**

---

## 10. Administrative Operations

The Admin Console covers buyers, catalog, and order processing. **Order review and fulfilment is a core Admin Console feature**, while inventory remains optional.

### 10.1 Implemented

- Overview prioritizes global submitted-order and pending-buyer review work, then shows current active buyers, all-status order count, all-time commercial order value (submitted through delivered; rejected/cancelled excluded; not revenue), active products, and truthful inventory-check state. A separately fetched, UTC-anchored buyer-order activity report shows distinct buyers and per-buyer order-request counts for rolling 7/30/90-day windows; these are not retention cohorts. Recent-buyer preview is bounded to five of the 20 newest registrations and labels latest order and recorded last-active time separately. Missing report data stays unavailable rather than becoming zero; refresh freshness uses the last successful query time.
- Submitted-order and buyer-review actions navigate to the existing server-filtered Orders or all-status Buyers views; Catalog Staff does not load the Admin reporting endpoint.
- Approval queue: approve/reject from an email-OTP-verified Admin session (`PATCH /api/v1/admin/buyers/{id}/status`).
- Buyer management: searchable list with spend, order count, status, last active.
- Catalog management: product list and add-product modal; bulk upsert endpoint.
  -Product add/edit forms require the canonical English product name; Tamil and Sinhala fields are
  optional, and failed English-name validation returns focus to that field without discarding
  translations.

### 10.2 Implemented — order processing suite

- Admin order list with search/filters (status, buyer, date range, order number, PO reference) and pagination.
- Order detail with line items, snapshot data, buyer notes, and status timeline.
- Approve a submitted order (`POST /api/v1/admin/orders/{order_id}/approve`) — approval creates
  pending invoice-cache metadata and queues a Text.lk SMS with a seven-day secure download link;
  the worker renders/uploads the cache asynchronously after commit, while download routes can
  render the authoritative current invoice on demand.
- Reject a submitted order with a mandatory structured reason visible to the buyer
  (`POST /api/v1/admin/orders/{order_id}/reject`) — fixed `reason_code` set (`out_of_stock`,
  `customer_request`, `quality_issue`, `pricing_discrepancy`, `discontinued`, `logistics_limit`,
  `other`) plus optional `custom_reason`, except that `other` requires custom text.
- Alter a `submitted` order (`POST /api/v1/admin/orders/{order_id}/alter`) — quantity
  reduction/removal only; increases are rejected. Approval freezes quantities, prices, and totals,
  and later alteration returns `ORDER_ITEMS_FROZEN_AFTER_APPROVAL`. A meaningful overall reason is
  required, `custom_reason` is required for `other`, and optional per-item reasons override the
  request-level reason. Adjustment rows preserve original/final quantities and reasons. Removing
  every item causes `submitted → rejected`.
- Buyer self-cancellation (`POST /api/v1/orders/{order_number}/cancel`) is allowed through
  `processing`; the buyer reason is optional and defaults to `Cancelled by buyer`. Reservations
  are released according to the persisted `inventory_reservation_active` marker, which is
  `NOT NULL` and independent of later runtime setting changes. Admins receive in-app/email alerts.
- Update fulfilment status of approved orders — `processing` / `dispatched` / `delivered` / `cancelled` per §9 (`PATCH /api/v1/admin/orders/{order_id}/status`).
- Edit fulfillment quantities before dispatch (partial and zero fulfillment are supported). Untouched lines default to the full ordered quantity; explicitly entering 0 ships none of that line.
- Record shipment and delivery information (carrier, tracking reference).
- All decisions are audited (§16) and buyers receive in-app + email notifications on approve, reject, dispatch, delivery, and cancellation.
- Persistent buyer dashboard access to eligible invoices, with separate View PDF and Download PDF
  actions in Recent Orders, My Orders, and order details. `GET /api/v1/orders` exposes
  `invoice_available` and `invoice_generated_at`; availability additionally requires an
  invoice-valid order state (`approved`, `processing`, `dispatched`, or `delivered`), current
  `invoice_version`, and no revocation. Cancellation/rejection revokes access and archives cached
  objects; reapproval issues a new version so old seven-day tokens never revive. Orders own and
  persist whether an inventory reservation is active so later terminal transitions close the
  correct reservation even after a runtime inventory-flag change.
- Promotional campaign broadcast (`POST /api/v1/admin/business-content/broadcast`) supports
  `new_products` and `promotional_offers`. It snapshots an optional AND audience (province,
  district, business type, purchased category, recent purchase window, and inactivity window) at
  job creation, previews the count, and applies promotional preferences at send time. With no
  audience it preserves the all-active-buyer behavior; an active banner URL is required.
- Planned: picking list, delivery note; CSV export (exports audited per §16).

### 10.3 Implemented — Super Admin operations control plane

`backend/app/modules/administration/router.py` owns the `/api/v1/super-admin`
surface: curated database inspection (`/database/entities` and
`/database/entities/{entity_key}/records`), user administration (`/users`, status,
role, MFA reset, password reset, session revocation, bulk status), order review and
`/orders/{order_id}/override-decision`, runtime `/settings` read and patch, Loki
backed `/logs` with sources and export, `/audit-logs` with export,
`/system/health`, image-enhancement usage, audit and reprocess, and
`/maintenance/outbox/retry`.

The image-enhancement audit includes up to 10 privacy-bounded failed-attempt
diagnostics per product or Media Gallery job; it never returns provider messages
or payloads.

Authorization is a two-condition gate in `backend/app/platform/auth/access.py`:
`require_super_admin` plus an elevation granted by email OTP. Elevation reads use
`SUPER_ADMIN_ELEVATION_TTL_SECONDS` (seven days) and fail closed with typed
`SUPER_ADMIN_ELEVATION_REQUIRED`, `SUPER_ADMIN_ELEVATION_EXPIRED`, or
`SUPER_ADMIN_ELEVATION_INVALID`, evaluated with `SUPER_ADMIN_CLOCK_SKEW_SECONDS`
tolerance. Privileged mutations additionally require a step-up within
`SUPER_ADMIN_STEP_UP_TTL_SECONDS` (15 minutes) and otherwise return
`SUPER_ADMIN_STEP_UP_REQUIRED`.

Neighboring surfaces are deliberately split out so ownership stays single:
communications reporting in `communications_router.py`, recovery job submission in
`recovery_router.py`, correlation and system logs in `system_logs_router.py`,
audit-row access in `audit_log_access.py`, the allowlisted record model in
`database_inspector.py`, and flag resolution in `runtime_settings.py` — all under
`backend/app/modules/administration/`. Cockpit aggregation belongs to
`backend/app/modules/reporting/`, private feedback review to
`backend/app/modules/feedback/` and [Portal feedback](./PORTAL_FEEDBACK.md),
staff-account lifecycle to `staff_router.py`, and the cross-portal support session
boundary to [Portal access](./PORTAL_ACCESS.md).

Super Admin Overview presents severity-ordered attention and all five queue
snapshots before its period toolbar and four business metrics. It retains the
bounded summary response: active buyers without a period order are counted
against active buyers only; each queue contributes at most one attention
category; and the activity projection omits the six routine cockpit/database/
log reads before its limit without deleting audit records. Queue details use
the URL allowlist `cockpitQueue=email|sms|imageEnhancement|mediaProcessing|productUpload`
and are read-only. The same-key refresh keeps the last successful summary
visible. Support access is a separate, reachable launcher; direct Buyer/Admin
portal links and the audited account picker retain their existing semantics.

---

## 11. Notifications & Email Ownership

### 11.1 Ownership split

| Sender                                                 | Messages                                                                                                                                                          |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Better Auth / auth-service routes** (central mailer) | Email verification, password reset, password-changed notice, Admin email OTP, Super Admin email OTP, security notices                                             |
| **FastAPI business services**                          | Enqueue application approved/rejected, account suspended/restored, order confirmation, order status updates, and delivery notices with available business context |

Both groups use `auth-service/src/mailer.ts`: auth routes call it directly and
FastAPI calls the authenticated `/internal/mail/send` endpoint. Production
uses the UseSend HTTPS gateway (`MAIL_PROVIDER=usesend`) with the approved
`USESEND_FROM` mailbox; with `MAIL_FALLBACK_PROVIDER=resend`, failed UseSend
delivery is retried through Resend using the same durable idempotency key.
All 27 templates, each defined for English, Sinhala, and Tamil, use the official embedded ATC
logo, brand palette, responsive email-safe HTML, matching plain text, and
contextual details where available. Provider secrets remain deployment-only.

useSend lifecycle events are received at `POST /api/v1/webhooks/usesend` (with
the protected legacy compatibility path `/api/webhooks/usesend`) with
HMAC-SHA256 signature verification, a five-minute replay window, matching
call/event headers, and provider-call idempotency. The Super Admin
Communications workspace exposes the verified event history without retaining
message bodies, OTPs, attachments, provider secrets, tracking IPs, user agents,
or click-query parameters.

### 11.2 Delivery reliability (Implemented)

-Transactional outbox table (`email_outbox`): order creation never fails because the configured
mail provider is down. Records: email type, recipient, delivery status, retry count, last error,
related entity id, sent timestamp.

- Retry policy: max 5 attempts, then flagged for manual review.
- Structured pending/failed backlog snapshots degrade Super Admin health at
  configured thresholds and feed the loopback Grafana dashboard.
- Text.lk SMS is queued in `sms_outbox` (status, next-attempt, correlation
  tracking) and flushed by the same worker — used for invoice download links
  (approval) and promotional broadcasts; provider acceptance is mandatory for
  buyer OTPs (§5).
- Operational email alerts `admin-order-submitted`, `admin-order-cancelled`,
  and `claim-notification` select only active accounts whose stored role is
  exactly `admin` for new orders, Buyer cancellations, and ordinary claims.
  Existing per-recipient email eligibility is preserved. Promotional campaigns
  send `promo-new-products` /
  `promo-promotional-offers` to active buyer profiles that contain an email as
  the supplemental broadcast channel. The broadcast route itself does not read
  a separate email-verification field.

### 11.3 In-app notifications (Implemented)

- Routine staff broadcasts for `new_order`, `order_cancelled`, `order_claim`,
  `buyer_application`, and the staff copy of `buyer_status` select active Admins
  only. Buyer application and account-status staff copies remain in-app only;
  the affected Buyer's own notifications and eligible email/SMS are unchanged.
  Catalog Staff and Super Admin accounts are not fallback recipients, including
  when an elevated Super Admin performs the action. With no active Admin the
  business operation still succeeds without a staff broadcast; an active Admin
  must be assigned to these operational queues before release.
- This policy applies when recipients are selected for new events. Historical
  Super Admin rows, read/unread state, targets, and already queued email remain
  intact; mail queued before cutover may still arrive. Requester-targeted image
  results, authorized management/support access, and audit records remain
  available. Ordinary claims are not newly classified as critical escalations;
  optional Super Admin digests and a new incident-alert taxonomy are deferred.
  A source rollback restores the prior audience for future events without a
  database rollback or replay of messages omitted by this policy.
- The shared panel provides All and server-filtered Unread views, a global unread
  total, stable cursor paging, safe body/metadata bounds, and visible load/receipt
  errors. Deliberately viewing a row acknowledges only that notification;
  opening the bell, fetching, or scrolling does not mark anything read. “Mark
  displayed as read” acknowledges only visible unread IDs in one owner-scoped
  batch. Failed receipts retain owner-scoped retry IDs across panel remounts;
  successful and partial receipts update only acknowledged rows and use the
  server's global unread count. Read status does not imply that the business task
  was completed.
- Versioned semantic targets retain entity identity without storing URLs or
  actions. The resolver preserves compatible legacy rows, rejects malformed or
  contradictory targets, and limits Catalog Staff actions to catalog/media
  work. Exact Buyer, Admin, claim, image, media, and Super Admin cross-portal
  destinations reuse their owning readers and authorization checks.
- Notification creation and unread-to-read transitions issue transactional
  PostgreSQL `NOTIFY` signals; one FastAPI listener fans out bounded, user-scoped
  SSE wake-ups at `GET /api/v1/notifications/stream`. The shared clients keep
  bearer tokens out of URLs, coalesce refreshes, use jittered reconnects with
  offline pause, enforce bounded SSE parsing, and retain a 60-second REST safety
  refresh. PostgreSQL/SSE signals carry no notification content; REST remains
  authoritative. See [API](./API.md#notifications) and
  [Reliability](./RELIABILITY.md#realtime-notification-delivery).
- Meaningful changes refresh only the related data for the current authorized
  role; read receipts refresh only the inbox. Admin claims use their real list
  reader, and Catalog Staff cannot trigger Buyer/order management reads.
- An exact target request interrupted by normal-session expiry can offer a
  same-user, same-role Continue action after sign-in. The short-lived tab record
  stores only a validated target; logout and explicit dismissal clear it, and
  support-session failures do not create a continuation.

---

## 12. Localization & Accessibility

### 12.1 Localization (Implemented for Buyer/Admin)

- The shared dictionary has exact English/Sinhala/Tamil key and placeholder
  parity, and the Buyer and Admin portals support locale selection plus Sri
  Lankan currency, number, and date formatting.
- The Super Admin root intentionally mounts `LanguageProvider` with
  `fixedLanguage="en"`; translated dictionary entries exist but the operator UI
  does not currently expose locale selection.
- Buyer/Admin dynamic business content, catalog fields, in-app notifications,
  transactional email labels, and localized SMS helpers are implemented with
  field-level English fallback. Native UAT remains a release gate; see the
  [translation UAT checklist](./localization/TRANSLATION_UAT_CHECKLIST.md).
- Super Admin is pinned to English by `<LanguageProvider fixedLanguage="en">`
  in `super-admin-frontend/src/main.tsx`; the shared provider is implemented and
  the English-only dictionaries are an intentional product decision. Buyer
  onboarding and any unsupported dynamic content still use the documented
  English fallback.

### 12.2 Accessibility (Implemented foundations; conformance unverified)

-Implemented: skip-to-content link, semantic landmarks, ARIA labels, live regions for
loading/error states, keyboard-visible focus states, responsive layout with mobile bottom tab
bar/drawers, and semantic table-to-card rendering.
-Buyer business-profile fields are locked for the complete save-and-refresh transaction, preserve
drafts on failure, and expose an accessible pending status without locking independent email or
phone verification forms.
-Shared `IconButton` and `Tooltip` primitives provide 44px minimum targets, accessible names,
keyboard-focus tooltips, disabled/loading states, contextual labels, and reduced-motion support.
High-consequence actions such as save, submit, approve, reject, archive, restore, and security
actions retain visible text.
-Desktop Buyer filters, Admin navigation, and Super Admin navigation can collapse to compact icon
rails; the preference is persisted locally per portal. Mobile layouts reset to drawer behavior
so controls remain discoverable and do not create horizontal overflow. Escape closes mobile
drawers and focus-visible states remain available.

- Super Admin Overview uses explicit UTC dates and times for the response
  interval, generated timestamp, queue heartbeat, and activity. This
  cockpit-scoped display convention does not change Buyer/Admin locale
  formatters. Its queue rows, native query-backed links, inline read-only
  diagnostics, disclosures, and support launcher remain keyboard operable with
  visible focus and 44px action targets. Responsive and assistive-technology
  conformance remains unverified until browser acceptance review.

- Targeted control fixes include genuine Buyer destination links,
  keyboard-operable Admin upload triggers, explicit Saved retry, and pending,
  success, and error feedback within the relevant dialog. Save protection must
  preserve drafts throughout asynchronous work.
- Target: **WCAG 2.2 AA**, not a conformance claim. The listed foundations and
  targeted fixes do not establish complete keyboard, screen-reader, focus,
  contrast, or responsive coverage; remaining defects require verification
  and remediation through assistive-technology and browser testing.

---

## 13. API Contracts

FastAPI business routes are canonical under `/api/v1`. Most require a valid
EdDSA bearer JWT. Public exceptions are the health probes, `GET
/api/v1/business-content`, and signed-token invoice downloads. The bearer
invoice route `GET /api/v1/orders/{order_number}/invoice` accepts an active
owning Buyer, an active Admin after the session email-OTP gate, an active
elevated Super Admin, or a valid signed query token. Catalog Staff and Buyer
support-session bearer identities are denied. The checked-in OpenAPI security annotations are a
generated aid and may not yet model every mixed/public exception perfectly;
route dependencies remain authoritative. Responses are normally JSON; PDF and
export routes return their documented binary formats. Errors use a consistent
envelope:

```json
{ "detail": "ERROR_CODE", "message": "Human-readable detail", "request_id": "..." }
```

### 13.1 Endpoint inventory

The route-level authority is the generated [`docs/openapi.json`](./openapi.json);
[`docs/API.md`](./API.md) is the human-readable companion grouped by portal and
auth level, and the root README keeps a primary-flow summary. This section does
not repeat that inventory. Regenerate the contract after any route change:

```bash
PYTHONPATH=backend python3 scripts/export_openapi.py
bun run generate:api
bun run check:api-contract
```

Route groups owned by this specification: Better Auth `/api/auth/*`;
auth-service `/health`, `/health/live`, and `/health/ready`; session profile and
onboarding; portal bootstrap; catalog (offset and cursor); Buyer orders,
cancellation, and invoices; Admin buyers, orders, products, categories, media,
staged uploads, and business content; notifications including the SSE stream;
Super Admin users, overrides, allowlisted database inspection, logs, settings,
audit, health, cockpit summary, communications usage, mail transactions,
recovery, and outbox retry; the signed useSend webhook; and analytics event
ingestion.

`GET /api/v1/health` is the process-liveness compatibility response. Docker,
Nginx, deployment checks, and production acceptance use
`/api/v1/health/ready`, which returns `503` if PostgreSQL or dependency-aware
auth readiness is unavailable. Auth readiness checks database/session schema
and the migration-provisioned EdDSA key without creating users or sessions.

### 13.2 Method semantics

- `POST` = create, `PATCH` = partial update, `PUT` = full idempotent replace. The ambiguous "upsert via POST" semantics of the current catalog endpoint are retired with the endpoints above.
- `/api/auth/*` uses multiple HTTP methods and is documented as `ANY` here; individual Better Auth routes are authoritative.

### 13.3 Portal bootstrap scope

`GET /api/v1/portal` is limited to: current user summary, permissions, feature flags, small
dashboard summary (counts + totals), notification **unread count**, localization preference.
Full catalogs, order lists, notification lists, and analytics move to their own paginated
endpoints.

The Buyer dashboard uses `GET /api/v1/buyer/dashboard`. Its `spendingSummary`
aggregates all qualifying owned orders across six `Asia/Colombo` calendar
months (current plus five prior), independently of the recent-order row cap.
Creation month determines the bucket; only current `approved`, `processing`,
`dispatched`, and `delivered` statuses contribute. Empty months are zero-filled.
The dashboard renders these server totals and a latest-order status card;
no delivery ETA is inferred from order date or status. See [API](./API.md)
for the response fields and exclusive period end.

### 13.4 List endpoint contract

Offset-paginated buyer order history and Admin buyer, product, and order lists
use a UI page size of 10 and return `page`, `limit`, `totalCount`,
and `nextPage`, with rows in `orders` for Buyer history and `items` for Admin
lists. Buyer order-number search is optional, trimmed, literal, and
case-insensitive, and applies to both rows and the total count. Buyer history
page controls remain available while a same-page background refresh has cached
rows; the initial pending request still blocks page navigation. Admin and Buyer
SPA filters, sort state, active section, and
page are restored through `URLSearchParams`; changing a search/filter resets
the page to 1. Empty states are explicit and scoped to the affected list.

Catalog V2 remains cursor-paginated for the Buyer product grid with a default
page size of 24, stable `nextCursor`/`hasMore` metadata, and preferred image
resolution. Super Admin users, orders, and audit logs use their endpoint
specific limits: users/orders/audit UI requests are 10 rows, while the
allowlisted database record browser defaults to 25 and Loki log queries use a
bounded cursor window for live polling/export. Summary widgets intentionally
remain bounded previews rather than full list endpoints; the Buyer spending
aggregate is not computed from those previews.

### 13.5 Bulk import semantics

Bulk product upsert is **validate-before-execute**: all rows are validated first; any invalid
row aborts with per-row error details and no writes. This makes imports predictable and
reversible via audit (§16).

---

## 14. Database Ownership & Entities

Group 1 migration 059 adds `access_roles`, `access_role_permissions`,
`user_permission_overrides`, and `portal_users.access_role_id`, `access_version`,
`sessions_valid_after`, plus the shared SQL evaluator and auth session-command
receipt index. Identity/session writes remain auth-owned. The revision is
recovery-controlled because older role-only code ignores restrictions/cutoffs;
[Access control](./ACCESS_CONTROL.md) records schema, defaults and rollout gaps.

| Schema area         | Owner service | Tables                                                                                                                                                                                                                                                                                  |
| ------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity & sessions | Better Auth   | `auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_jwks`, `auth_two_factor`, `auth_super_admin_challenges`                                                                                                                                                     |
| Portal domain       | FastAPI       | `portal_users`, `products`, `product_categories`, `orders`, `order_items`, `order_status_history`, `idempotency_keys`, `notifications`, `email_outbox`, `sms_outbox`, `media_assets`, `media_asset_jobs`, `audit_events`, `retention_snapshots`, `stock_adjustments`, `system_settings` |

**Key rule:** FastAPI never writes to `auth_*` tables; Better Auth never writes to portal tables. Linking is by `portal_users.auth_user_id → auth_users.id` (read-only from FastAPI's perspective).

Portal domain tables are managed by Alembic migrations (`backend/app/migrations/versions/`).
Auth tables are managed by `auth:migrate`: a repository-owned, transactional Better Auth 1.7
credential-account identity check and backfill runs before the version-matched `auth` CLI, then
runs again after the CLI creates or reconciles `auth_accounts`; the remaining repository auth
helpers run last. The second pass gives a fresh database the application-owned issuer column.
The current application has no OAuth/social account providers; the backfill therefore accepts
only `credential`, maps it to `issuer = local:credential` with the linked auth-user ID as
`account_id`, and fails closed on duplicate or unexpected provider data. Better Auth 1.7.3+
does not write `issuer`, so the column remains nullable with a repository default for new
credential rows; the legacy issuer/account-ID unique index is removed to match the restored
provider/account identity.

Buyer checkout uses a saved recipient and address when complete. Otherwise it
collects a recipient, province, district, city and street before review. The
verified phone comes from the identity service. Billing defaults to delivery.
Profile updates require opt-in and the order retains its own immutable snapshot.

---

## 15. Security Requirements

| Requirement                                                                                                     | Status                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TLS 1.2/1.3 termination at Nginx; HTTP/2                                                                        | Implemented                                                                                                                                                                                                |
| Security headers (CSP, HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy)      | Implemented                                                                                                                                                                                                |
| API rate limiting                                                                                               | Implemented: Nginx applies auth, order, Super Admin-mutation, Admin-upload, and general API zones to `/api/v1/` and legacy paths per visitor (Cloudflare `CF-Connecting-IP`); safe methods keep API quotas |
| CORS restricted to configured origins                                                                           | Implemented                                                                                                                                                                                                |
| Password policy: 8–20 chars                                                                                     | Implemented — Auth-service and all password creation/reset forms enforce the shared 8–20 character range                                                                                                   |
| Mandatory Admin email OTP — session-bound and enforced by the backend through the compatibility JWT `mfa` claim | Implemented                                                                                                                                                                                                |
| Authenticator TOTP as an Admin or Super Admin portal gate                                                       | Not used by current portal flows; enrolment/management endpoints return 404; compatibility data and Super Admin reset controls remain                                                                      |
| **Admin step-up freshness** beyond the current session email OTP                                                | Planned; the present Admin gate checks only the session-derived `mfa` claim                                                                                                                                |
| Secrets only via environment injection; Resend/SMTP credentials never reach the browser                         | Implemented                                                                                                                                                                                                |
| No credentials, tokens, OTPs, provider keys, or MFA secrets in logs/audit/outbox diagnostics                    | Implemented with recursive configured-secret redaction and backend/auth tests                                                                                                                              |
| fail2ban / host hardening on the VPS                                                                            | Implemented at host level (see VPS report)                                                                                                                                                                 |

---

## 16. Audit Requirements

Two audit tables exist:

| Table             | Owner       | Scope                                                                                                     |
| ----------------- | ----------- | --------------------------------------------------------------------------------------------------------- |
| `auth_audit_logs` | Better Auth | Security-scoped: sign-in success/failure, password reset, email verification, MFA enable/disable/recovery |
| `audit_events`    | FastAPI     | Business-scoped: buyer approval/rejection/suspension, product creation/modification, order status changes |

**Business audit trail (Implemented):** `audit_events` is an append-only table recording
business mutations via `backend/app/platform/observability/audit.py`. It is called from the
owning order, buyer, catalog, and administration workflows.

**Record schema:** event type, actor id, target type, target id, previous values (JSON), new values (JSON), reason, IP address, user agent, correlation id, timestamp.

**Retention:** audit records retained ≥ 2 years, then archived (proposed; pending compliance sign-off). Records are append-only; no UPDATE/DELETE grants for application roles.

---

## 17. Non-Functional Requirements

Proposed initial targets — **pending sign-off against expected traffic and hosting capacity**:

| Area                    | Target                                                                                        |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| Availability            | 99.5% monthly (single-server constraint acknowledged)                                         |
| API latency             | P95 < 300 ms for reads; P95 < 800 ms for `POST /api/v1/orders`                                |
| Capacity planning basis | 500 active buyers, 5,000 products, 200 orders/day                                             |
| Backup RPO              | ≤ 24 hours (Phase 2: ≤ 1 hour with WAL archiving)                                             |
| Recovery RTO            | ≤ 4 hours                                                                                     |
| Audit retention         | ≥ 24 months                                                                                   |
| Accessibility           | WCAG 2.2 AA                                                                                   |
| Browser support         | Latest 2 versions of Chrome, Safari, Firefox, Edge; Android WebView for common retail devices |
| Mobile support          | Minimum viewport 360 px; touch targets ≥ 44 px                                                |
| Upload limits           | Product images JPEG/WebP/PNG, max 5 MB each, max 12 images per product                        |
| Localization            | English fallback for any missing si/ta string                                                 |
| Timezone/currency       | All storage UTC; display Asia/Colombo; amounts LKR, Decimal end-to-end                        |

---

## 18. Deployment & Operations

**Deployment assumption (explicit):** single-server Docker Compose behind Nginx. Horizontal
scaling of FastAPI workers is supported (stateless services); scaling beyond one host requires
externalizing PostgreSQL and is out of scope for the current release.

Implemented:

- Docker Compose stack: PostgreSQL 18.7, auth service, FastAPI (Uvicorn), Nginx (static build + reverse proxy), Alembic migrate step, optional seed profile.
  -Three SPA builds served by one Nginx container: buyer portal from `/usr/share/nginx/html/`
  (`${BASE_DOMAIN}`) and Admin Console from `/usr/share/nginx/admin/` (`admin.${BASE_DOMAIN}`),
  Super Admin portal from `/usr/share/nginx/super-admin/` (`superadmin.${BASE_DOMAIN}`), all built
  in a single pnpm workspace stage (`nginx/Dockerfile`).
  -Production TLS uses a Cloudflare Tunnel at the edge and a Cloudflare Origin CA certificate on
  the VPS for the apex and wildcard hostnames; HTTP/2, gzip, immutable caching for hashed static
  assets, and an optional ACME challenge path remain available for direct-origin/reference
  deployments.
- Health check endpoint used by Nginx/Docker monitoring.

Operational controls:

| Control                           | Detail                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Liveness vs readiness             | Implemented: backend and auth `/health/live` routes are process-only; backend `/api/v1/health/ready` requires PostgreSQL plus auth DB/session/JWKS sign-verify readiness and drives Docker/Nginx/deployment probes                                                                                                                                                             |
| PostgreSQL backups                | Hourly encrypted historical `pg_dump` archive to SharePoint with off-host checksum verification; the separate Neon warm mirror is not retained history and uses its operator-managed schedule (§19)                                                                                                                                                                            |
| Migration safety                  | Alembic migrations backed up; documented rollback procedure (downgrade script per release)                                                                                                                                                                                                                                                                                     |
| Log aggregation                   | Centralized structured JSON logs with correlation IDs across FastAPI, auth-service, and Nginx; per-request reconstruction at `/api/v1/system/logs/{correlation_id}`; and Super Admin wide-query/export at `/api/v1/super-admin/logs` + `/api/v1/super-admin/logs/export`. For AI-debug runs, prefer scripted log APIs over UI clicks.                                          |
| Structured observability workflow | Implemented; Standardized JSON event fields (`action`, `status`, `status_code`, `duration_ms`, `error_type`, `error_message`), bounded Loki labels (`service`, `environment`, `level`, `component`, `log_type`), cross-service correlation propagation, production worker capture, free self-hosted health-monitor signals, and an optional critical-event CloudWatch/SNS path |
| Metrics & alerts                  | Grafana panels cover request volume/errors/latency, order submission rate, auth failures, mail outbox backlog, log-pipeline errors, and top `pg_stat_statements`; disk/TLS alerts remain host-provider responsibilities                                                                                                                                                        |
| Error tracking                    | No separate third-party error-tracking SDK is configured; structured logs, request IDs, Loki, Grafana, audited diagnostics, and frontend error boundaries are the implemented evidence surfaces                                                                                                                                                                                |
| Graceful shutdown                 | Uvicorn lifespan drain, auth HTTP/pool drain, SIGTERM-aware supervised worker cancellation, persisted stale-claim recovery, and 30-second production Compose grace periods                                                                                                                                                                                                     |
| Dependency timeouts               | DB pool/connect/command defaults 10 s/10 s/30 s; readiness DB/auth 3 s; JWKS 5 s; object storage connect/read 5 s/15 s with two total attempts; mail/SMS 10 s; Gemini 120 s                                                                                                                                                                                                    |
| Deployment failure recovery       | Exact CI commit is validated and built in staging before activation; live source is snapshotted and automatically restored/rebuilt if post-activation health gates fail; persistent secrets/certificates/backups/data are excluded; a release that already migrated forward rolls back onto its kept previous-release-compatible schema                                        |
| Safe diagnostics                  | Human mode: `bun run diagnose -- [--production] [--correlation-id ID] [--order-id ID] [--job-id ID]`; incident mode: production-only, fixed-schema `--incident-json --incident-id ID --since-seconds 60..1800 --output-file .../incident.json`, capped at 100 typed events and 256 KiB; documented in `docs/DEBUGGING.md`                                                      |
| Auth-service degradation          | If auth-service is down: existing valid JWTs continue to work for read endpoints; sign-in and token issuance fail closed with a clear maintenance message                                                                                                                                                                                                                      |

Runbook note: incident correlation, Loki/Grafana access, and the authenticated
Super Admin log APIs are owned by [`docs/DEBUGGING.md`](./DEBUGGING.md) and
[`docs/MAINTAINER_LOG_OPERATIONS.md`](./MAINTAINER_LOG_OPERATIONS.md).

---

## 19. Backup & Disaster Recovery

Backup execution, verification, retention, and the restore drill are owned by
[`docs/DEPLOYMENT.md`](./DEPLOYMENT.md) and
[`docs/RELIABILITY.md`](./RELIABILITY.md). The specification-level targets are
an RPO of ≤ 24 h and an RTO of ≤ 4 h (§17), a fail-closed two-hourly warm
`pg_dump` plus an hourly encrypted historical archive, an append-preserving
RustFS → SharePoint object backup with one-way size verification and
database-to-storage reference checks, per-migration Alembic downgrades with a
per-release rollback runbook, an encrypted off-server copy of the deployment
environment, and `bun run test:operational` as the manual, warn-only restore
drill.

---

## 20. Testing Strategy

The fast suite covers backend units, frontend components/typechecks, and auth-service behavior.
Docker-backed suites run the Auth OTP database cases inside the existing Compose network
so a separate Docker daemon does not require runner-local PostgreSQL ports. They add
migrated PostgreSQL integration tests, a real Better Auth → JWKS →
FastAPI chain, Mailpit OTP delivery, critical browser journeys, and a backup/restore drill. The
isolated stack may temporarily emit machine-readable `test_otp_trace` events for autonomous
agents; `bun run test:otp -- <recipient> [purpose]` reads the latest matching code. This
facility is disabled by default and the auth service rejects it in production. The following
tests remain the production sign-off checklist — **Planned where not yet present**:

| #   | Test                                                                                                                                                                 | Status                                                                                                                                                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Cookie + JWT end-to-end authentication flow                                                                                                                          | Implemented                                                                                                                                            |
| 2   | Expired JWT rejected                                                                                                                                                 | Implemented                                                                                                                                            |
| 3   | Invalid issuer/audience rejected                                                                                                                                     | Implemented                                                                                                                                            |
| 4   | JWKS rotation: unknown `kid` triggers refresh then verifies                                                                                                          | Implemented                                                                                                                                            |
| 5   | Suspended/disabled user rejected despite valid JWT                                                                                                                   | Implemented                                                                                                                                            |
| 6   | Buyer cannot access another buyer's order                                                                                                                            | Implemented                                                                                                                                            |
| 7   | Admin endpoints rejected without MFA                                                                                                                                 | Implemented                                                                                                                                            |
| 8   | Concurrent orders competing for final stock units — no oversell _(inventory module enabled)_                                                                         | Implemented (real PostgreSQL concurrency test)                                                                                                         |
| 9   | Duplicate submission with same idempotency key returns original order                                                                                                | Implemented (real uniqueness race and replay)                                                                                                          |
| 10  | Cancellation releases reserved stock exactly _(inventory module enabled)_                                                                                            | Implemented (real PostgreSQL, repeated cancellation checked)                                                                                           |
| 11  | Price change while item in cart surfaces `PRICE_CHANGED`                                                                                                             | Implemented                                                                                                                                            |
| 12  | Invalid order-state transitions rejected                                                                                                                             | Implemented                                                                                                                                            |
| 13  | Bulk product import partial-failure reporting                                                                                                                        | Implemented (validate-before-write/all-or-nothing test)                                                                                                |
| 14  | Sinhala/Tamil input round-trips correctly                                                                                                                            | Implemented (real PostgreSQL profile and catalog data)                                                                                                 |
| 15  | Currency/date formatting in `si-LK`, `ta-LK`, `en-LK`                                                                                                                | Implemented (snapshot and formatting test suites in `packages/shared/test/i18n.test.ts`)                                                               |
| 16  | Keyboard-only navigation through checkout                                                                                                                            | Implemented (Chromium Playwright journey with visible focus assertions)                                                                                |
| 17  | Database backup restoration drill                                                                                                                                    | Implemented as the local/manual `bun run test:operational` command; no scheduled hosted restore workflow is checked in                                 |
| 18  | Buyer registration → SMS OTP → profile → logout → mobile/password login                                                                                              | Implemented (fake SMS plus Mailpit code retrieval in Chromium Playwright)                                                                              |
| 19  | Super Admin mutation freshness, confirmation, last-operator concurrency, atomic override and CSV safety                                                              | Implemented (real PostgreSQL endpoint tests)                                                                                                           |
| 20  | Super Admin recovery, elevation retry, filters, settings payload and privileged controls                                                                             | Implemented (Vitest component coverage; Chromium journey in production gate)                                                                           |
| 21  | Post-approval PDF invoice generation, official-logo branding, 7-day token download, and Text.lk SMS queue                                                            | Implemented (`backend/tests/test_invoices.py`, `auth-service/test/sms.test.ts`)                                                                        |
| 22  | Buyer cancellation through processing releases stock and alerts Admins                                                                                               | Implemented (`backend/tests/test_orders.py`, `auth-service/test/templates.test.ts`); dispatched cancellation is rejected                               |
| 23  | Promo broadcast creates unread in-app notifications for all active buyers, queues SMS for buyers with a phone, and queues email when the portal profile has an email | Implemented — backend coverage verifies per-buyer notification creation and channel counts; the route does not separately test email verification      |
| 24  | Database/provider/worker failure bounds, transaction rollback, stale recovery, duplicate suppression, and terminal retry                                             | Implemented — unit and PostgreSQL integration suites cover timeouts/configuration, rollback, concurrency, retry budgets, leases, and operator recovery |
| 25  | Frontend render failure isolation and server request-ID retention                                                                                                    | Implemented — shared Vitest coverage plus all three SPA root integration points                                                                        |
| 26  | Buyer account transition matrix, reasons, no-op idempotency, phone-only SMS, and session-revocation failure                                                          | Implemented (`backend/tests/test_buyer_lifecycle.py`, authorization and mail-context suites)                                                           |
| 27  | Full/partial dispatch, full pre-dispatch release, runtime flag authority, override re-reservation                                                                    | Implemented (`backend/tests/test_inventory_lifecycle.py` plus PostgreSQL integration suite)                                                            |
| 28  | Invoice state/version/revocation and stale-token rejection                                                                                                           | Implemented (`backend/tests/test_invoices.py`)                                                                                                         |
| 29  | Category deactivation and inactive-category product guards                                                                                                           | Implemented (`backend/tests/test_product_routes.py` plus catalog query coverage)                                                                       |

---

## 21. Acceptance Criteria

The release is production-ready when:

1.All **Planned (high priority)** items — idempotency, order state machine with history, admin
order processing — are Implemented and covered by tests 9 and 12; where the deployment enables
the inventory module, stock reservation (test 8) and cancellation stock release (test 10)
additionally pass. 2. Self-hosted CI passes its `Repository checks` job (unit/typecheck,
documentation/API-contract, build, and Compose validation) and its
`Navigation regression gate` job (`bun run test:e2e:navigation`). Before
release, the active self-hosted GitHub
Release Gate runs documentation/localization, API contract, build, coverage,
migrated PostgreSQL integration, and blocking E2E. The developer or operator
also runs local `bun run test:e2e:blocking`; local `bun run test:ci` remains
comprehensive. A status row must not imply that quarantine, navigation
stability, or operational restore checks authorize deployment. 3. §17 NFR targets signed off by stakeholders and measured in staging. 4. One successful backup-restore drill documented. 5. Security checklist §15 has no open items; VPS hardening (fail2ban, firewall, key-only SSH) closed per the infrastructure report. 6. This document's status matrix (§22) contains no row marked Implemented without evidence (test or verified behavior).

---

T001 internal-capability foundation (local implementation): registry version 3 and
migration `061_internal_capabilities` add eight ungranted codes for locations, counts,
independent inventory approval, commercial categories, pricing rules and tasks.
Defaults and existing route policies remain unchanged. These registrations do not
complete the associated feature workflows; see [Access control](./ACCESS_CONTROL.md).

T002 storage foundation (local implementation): nullable future actor/operator
snapshots and append-only private order notes are registered in migration
`062_order_activity`. Historical names remain unknown; shared Buyer responses are
unchanged. T003 now provides the permission-classified private activity read endpoint with
truthful actor provenance and bounded combined pagination. T004 now provides the private note command with actor-bound replay and same-transaction
audit. T005 adds the localized Admin timeline/editor, scoped memory-only drafts,
explicit exact retry after uncertain outcomes, and identity/access fences. Focused
verification includes 94 PostgreSQL cases, 247 Admin tests, and a local synthetic
browser fixture exercising the actual order modal at 360px; this is not an
authenticated end-to-end or production release claim. The additive storage
survives application rollback and a subsequent idempotent re-upgrade. Migration 061
still imposes the controlled-release boundary for the combined candidate.

T006 location foundation (local): migration `063_inventory_ledger` began with
bounded warehouse → zone → floor → bin master data. Codes/ancestry are immutable;
versioned names/localized labels and active state have database guards. Four
system-owned UNALLOCATED nodes mean virtual legacy provenance, never real physical
allocation. T009 now completes the persisted ledger portion of this still-undeployed
revision and changes its safety declaration to high-risk/forward-only. Inventory
remains Partial until all writer adapters and controlled activation are verified; T010/T011 now add the isolated posting primitive and virtual opening reconciliation.

T007 location master API (local staged implementation): exact inventory.read and
inventory.locations.manage policies cover scoped list and create/versioned patch.
Deliberately granted Catalog Staff is supported; support writes are prohibited.
Creation replay is actor-bound; audits commit with changes; path/parent context is
bounded. Descendants, nonzero balances and allocations block archive now;
T023 adds unfinished-count protection; T029 adds unfinished-return protection even
for empty bins. T014/T023/T029 now verify the dependent receipt/count/archive cases. This is not complete multi-location inventory or
a release-ready writer cutover.

T008 Inventory navigation/UI (local staged implementation): one lazy Inventory
section originally added Locations; T018 extends it with Balances/Movements. The location master uses parent/search/page in the URL, bounded
breadcrumbs and server pagination. Reads require inventory.read; editor controls
require inventory.locations.manage and a normal identity. Virtual legacy nodes are
explicit and protected. Conflict drafts survive and require an explicit version
refresh; uncertain creates retain their exact body/UUID for manual retry. Existing
navigation/dirty guards remain authoritative. EN/TA/SI, 360px layout, connected
focus return and mobile drawer closure have local fixture/regression evidence;
T018 adds quantity/history views and previewed stock commands; complete inventory-wave acceptance remains pending.

T009 ledger persistence (local): inventory_balances, inventory_commands,
stock_movements and reservation_allocations add constrained location stock,
actor-bound operation provenance, immutable unit snapshots and order-line ownership.
Product non-sellable/unit/readiness and order effect versions default to 0/1/false/0;
existing stock, reservations and historical line snapshots are not rewritten.
Deferred guards check final product/balance/allocation conservation for initialized
products and reject incomplete command commits. Movements and completed receipts
are immutable; initialized products cannot revert to counter-only mode. Migration
063 requires a Recovery Point, fenced writer cutover and compatible forward recovery;
older counter-only binaries are incompatible. Focused isolated tests pass; no opening
balances or stock-writer activation have occurred.

T010 posting primitive (local staged implementation): frozen internal balance,
allocation/source and receipt DTOs feed one transaction-owned service. It refreshes
policy/live session and checks support/Buyer ownership before replay; UUIDs bind
actor and normalized intent. Operators supply balance versions (0 means absent),
while order-derived effects use locked effect versions. Combined keys are validated
before writes, allocations match reserved/picked deltas, and sorted locks protect
balance creation. Projections, movements, allocations, command and audit succeed
or roll back together. No-op receipts have no movement/mutation audit. Existing
reservation-owned completion remains possible after tracking is disabled; constrained
virtual opening only records an exact baseline and does not enable stock workflows.
All 190 combined isolated PostgreSQL cases pass (26 posting cases); production,
production opening and legacy writer conversion remain unverified/pending.

## 22. Implementation-Status Matrix

**Local candidate — referral checkout.** A Facebook feed link opens the selected
product via `?product=`. Signed-out visitors start with mobile and password registration, entering required personal and business names
or switch to login. Pending previews exclude prices, quantities and purchase
actions. A complete address skips data entry. Buyers can edit before final
confirmation. The Admin approval and stock reservation rules still apply.
Provider rendering, real SMS delivery and production rollout require separate verification.

The local Buyer catalogue uses 15 inline SVG category illustrations. The
original category key selects the illustration across languages. Newly
named categories retain their label and a fallback icon.

Facebook Page monitoring is implemented locally. Super Admin can review
connection and verification dates, check access and return to authorized
OAuth. The encrypted Page credential has no application-imposed expiry.

Super Admin WhatsApp settings are local and disabled by default. Encrypted
configuration, utility mapping checks and pilot receipts are separate from
the Admin inbox. Live mode requires version-bound deployment approval and
verified pilot evidence. Marketing stays disabled for this configuration.

The [WhatsApp commerce implementation](./WHATSAPP_COMMERCE.md) is disabled by default. Local English, Tamil and Sinhala browser journeys cover signed linking, shared cart and checkout, status notifications, staff transfer, reviewed campaigns and consent withdrawal with a fake provider. The Admin template view compares configured mappings with available approval evidence. Production qualification, provider approvals and a real pilot remain open.

Migration 079 supplies storage, not activation: action context and exact link instance,
immutable keyed outbox payload identity, encrypted campaign review/cancellation, and
recipient consent version/locale. Existing records acquire no inferred authority.

Additional local acceptance (3 November 2026): the real-service promotion browser
journey exercises Better Auth sign-out and rejects stale JWT consent reads and
replay of a valid prepared consent intent. This is isolated test evidence, not
production account or restored-copy qualification.

Current operational qualification: application `6349fcf511b4` and schema 074 were
live-verified on 3 November 2026 Qatar time. The checklist's dated release record
separates completed local/full-CI and production smoke from remaining inventory,
privacy/restore, external-provider and physical-device acceptance. Historical
local-candidate labels are not evidence that the current schema cutover is pending.

Local candidate T044–T049 provides bounded catalog import review, explicitly replayable import and sparse bulk catalog commits, and separate inventory-proposal review/submission. Admin operators can select bounded product batches, review only selected fields and submit stock corrections for separate approval. The Admin import dialog distinguishes file and mapping errors; explains row-level data, SKU, selling-unit, category, offer and inventory problems in English, Tamil and Sinhala; retains source row numbers and full-plan counts across pages; and states that preview does not apply changes. Unknown server codes use safe generic copy. The all-valid confirmation gate, immutable plan and exact-operation recovery remain unchanged.

The local reviewed bulk editor also supports setting or clearing a low-stock
threshold in selling units for selected products. It requires
`inventory.alerts.manage`, retains the preview and per-product audit, and does
not change stock or create a crossing by itself. This addition is not yet
released.

The local T050–T057 candidate adds assigned-task records, append-only action and operation evidence, permission-scoped delegation and transition APIs, and an Admin task section. Ordinary authorized staff can read and transition only their own assigned tasks; managers can create, edit and reassign to eligible staff and reopen completed tasks. The interface exposes server-permitted transitions and compact history, preserves uncertain requests and stale edit drafts, and requires an explicit reload after a conflict. Existing users receive no automatic assignments or grants. Typed context links use current owning-domain permissions for both manager and assignee, redact restricted details, and do not grant business-operation access. Authorized navigation retains the selected task for return. Production acceptance remains pending.

The local T058–T059 Buyer candidate offers a public delivery/pickup snapshot for up to 24 hours, based on the original successful public-content fetch. The response contributes only the two public availability flags and source timestamp; bounded DTO-shape validation does not retain its editable text. The snapshot always uses the fixed English/Tamil/Sinhala wording in `buyers-frontend/src/pwa/publicOfflineGuide.ts`, so a live headline mismatch or blank translations cannot put unreviewed copy in offline storage. The user approved those existing static strings on 31 October 2026. Existing snapshots are validated and normalized on access. Expired snapshots are removed while the app runs or on its next launch; a closed browser can delay physical deletion. The snapshot excludes non-whitelisted fields and never caches authenticated API data. The offline connection boundary offers the unexpired guide separately from hidden business controls, with its UTC fetch time and a stale warning. Admin and Super Admin do not receive the guide; production acceptance remains pending.

Recovery release tooling is being qualified separately from the V1 recovery UI.
The root operator, plan validator and read-only writer observer are owned by
[Deployment](./DEPLOYMENT.md). The explicitly selected forward-only mode does not
restore historical data, remove the high-risk CD block or make metadata staging
a real restore. Forward migration, compatible fallback, current authorization
and complete writer-fence rehearsals remain activation gates.

Group 2 local implementation and scoped acceptance are tracked in
[Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md). D01–D12 use explicit
order credit, Colombo delivery cohorts, snapshot base pieces and report-only
adjustments. Production activation and business-owner acceptance remain pending;
existing Overview commercial value and UTC activity/cockpit meanings are preserved.

This section is the implementation ledger for the current checkout. It has four
parts: behavior notes recorded while features landed (§22.1), the targeted
UI-correction ledger (§22.2), support-access evidence (§22.3), and the feature
status matrix (§22.4) that `AGENTS.md` requires updating in the same merge as any
feature change. Behavior notes describe implemented code; they are not
production-release evidence.

Group 1 finite RBAC remains Partially Verified in §22.4. Its task-by-task and
acceptance register is owned by [Access control](./ACCESS_CONTROL.md).

Requirement wording and its acceptance status are owned by
[Implementation checklist](./IMPLEMENTATION-CHECKLIST.md), and dated gate results
by [Test automation status](./TEST_AUTOMATION_STATUS.md). This matrix records the
behavior of the current checkout and links to those owners; it does not restate
their registers.

### 22.1 Current-release behavior notes

Buyer registration requires mobile and password only. Legacy clients may provide name and email. Registration stages the optional details and Better Auth password hash in
an encrypted, ten-minute verification record. No auth user or credential is
created until the phone OTP is valid; an OTP without a staged registration
cannot create an identity. Optional email OTP remains supplemental, and a
separate email-verification link is requested after phone proof. Focused
coverage is in `auth-service/test/buyer-auth.integration.test.ts` and
`auth-service/test/pending-buyer-registration.test.ts`; this source note is not
production-release evidence.

Auth identity hydration is fenced by both session and request generation.
Superseded concurrent reads and completions after provider unmount cannot
replace the current identity; focused regressions live in
`packages/shared/test/session-boundary.test.tsx`.

Admin Sales reports (UX-044) distinguish invalid filters, unavailable reads,
empty results and CSV download failures. The export explains permission and
size limits and discards files from an obsolete selection.

Admin Sales commands (UX-045) explain rejected targets, attribution and report
reductions beside the relevant fields or lifecycle controls. Confirmed results
remain visible when a later report refresh fails.

Admin stock receipts (UX-038) show field-specific quantity, reference, reason
and destination feedback, explain inventory initialization and stale previews,
and retain the original command after an unconfirmed write. The preview and
version checks still apply to new receipts.

Admin stock transfers (UX-039) explain invalid bins, missing balances, disabled
or uninitialized inventory, insufficient stock in the selected state, and
version conflicts. A timeout keeps the exact transfer for retry. Inventory
reads distinguish failed requests from empty results, show support references,
and label any authorized data retained after a temporary failure.

Local inventory activation safeguard: the Super Admin settings endpoint rejects
an attempt to switch inventory on through an ordinary settings update. A request
that retains an already-enabled value can still update other settings. A dedicated
recovery-controlled activation procedure is still required; this safeguard does not
initialize stock or establish a writer fence.

Local catalog download: Admin and Catalog Staff with catalog-read access can
download all active and archived products as CSV. Support sessions cannot export.
The download is not yet deployed.

Local Super Admin settings allow saving a prospective HTTPS order-webhook receiver
address. Delivery remains disabled and no production transport is configured;
saving an address does not activate the integration.

Outbound order webhooks stay deferred. Before an owner reverses that decision,
record the receiver organization and accountable operator, minimal payload and
PII policy, HTTPS destination/egress allowlist, HMAC header and timestamp window,
key rotation owner, receiver idempotency key, timeout/retry/dead-letter behavior,
and delivery monitoring. The inbound UseSend mail callback is a different
integration and cannot serve as the order receiver.

Local Recovery Point recorder hardening (not deployed): schema version 2 tags
routine backup records separately from release checkpoints. Release-critical
consumers require the exact release SHA/cutoff pair, ordered archive/media and
verification reports, and matching manifest identity across both verifiers.
Conflicting same-second Recovery Point IDs fail without replacing history.
This does not qualify restoration of an actual backup or prove independent
session/privacy recovery; those operation gates remain open.

Local low-stock email extension: explicitly selected active Admins with current
inventory-read permission and verified matching account email receive transactional
localized mail through the existing outbox. Eligibility is checked again at send
time; Catalog Staff remain in-app only. Production deployment is pending.

Local deployment follow-up: production notification workers remove the development
source bind; Loki health commands receive read-only static host tools, and controlled
activation waits a bounded time for all public health gates. See the deployment
runbook for host prerequisites; these source corrections await a new deployment.

Coordinated PWA update implementation: a compact, dismissible notice is bound to
the portal build, source SHA and deployment generation. An authenticated request
is durably scoped to the current user and portal; connected sessions discover it
through the existing notification stream and bounded REST polling. Same-origin
tabs use a worker-owned readiness barrier, explicit owner blockers and a short
write quiescence gate; eligible pages reload once and verify the new controller
and bundle identity. The worker continues to cache only the static app shell.
Production rollout and physical-device acceptance are established separately by
the exact-SHA release evidence.

Local password-reset correction: credential-based session creation is bound to
its request-local credential generation, checked again after insertion. Email
and SMS resets sweep sessions again after the credential transaction commits,
covering both in-flight sign-in orderings without relying on clock agreement.
Four isolated PostgreSQL HTTP regression cases pass; live activation and the
new exact-candidate release gate remain pending.

**Recovery job history (candidate).** The controller selects the 50 most
recently updated job records before the portal displays ten. This corrects
random-ID ordering; production adoption remains unverified until deployment.

**Installable portal shells (PWA).** Buyer, Admin and Super Admin have distinct
origin-scoped manifests, branded icons and prompt-controlled service workers.
Only generated JS/CSS, HTML, manifest and an explicit icon/logo list are precached;
API responses, invoices, remote media, credentials and business records are never
runtime-cached or queued. A connection boundary hides business screens until
session revalidation; existing drafts remain in memory. App options in the page
footer provides installation guidance and coordinated update controls. A
worker-owned readiness barrier protects owner-registered drafts, pending writes
and uncertain outcomes before activation; missing Web Locks do not disable the
protocol. Buyer/Admin copy has English/Tamil/Sinhala parity; Super Admin remains
English-only. Built browser tests cover multiple tabs, rollback generations,
static-cache isolation, offline launch, legacy activation and same-path worker
decommission. Physical-device installation remains a separate acceptance check.

**Dependency update ownership.** Dependabot resolves JavaScript dependencies
from the root pnpm workspace through `.github/dependabot.yml`. The root
`pnpm-lock.yaml` is the installation authority; workspace-local npm lockfiles
are obsolete and excluded. Hono, Nodemailer and brace-expansion security updates
are verified through the existing authentication/mail and build checks; local
verification does not establish a successful hosted Dependabot run or release.
Dependabot also maintains the hashed backend Python locks (`pip` at
`/backend`) and the digest-pinned Dockerfile and Compose images (`docker`,
`docker-compose`).

**Admin Console Overview.** Action-needed counts come from the global Admin
aggregate, independently of visible list pages. `totalOrders` includes every
status; `grossOrderValue` is an all-time commercial order-request total for
submitted, approved, processing, dispatched, and delivered orders, excluding
rejected/cancelled and not representing revenue. `submittedOrders` is the
global review queue. Inventory availability is labeled only when the runtime
inventory check is enabled. Overview freshness follows successful React Query
responses; the buyer-order activity report is requested only on Overview for
Admin/elevated Super Admin and is independent of the portal bootstrap. Its
UTC-anchored 7/30/90-day counts include requests of any order status and are
not retention cohorts. Legacy retention response fields remain for
compatibility but are no longer presented as retention percentages.

**Live stock invalidation (G3-06 local implementation; production rollout pending).**
The inventory ledger queues a payload-free PostgreSQL notification in the same
transaction as an effective stock change. PostgreSQL emits it only after commit;
rollback, exact replay and no-op commands do not wake clients. The existing
authenticated notification SSE carries only a stock-change signal. Buyer and Admin
clients invalidate active authorized stock reads, coalesce duplicate wakes, and
retain foreground/online and 60-second safety refreshes; Catalog Staff do not
refetch inventory balances or movements. Refetched API data remains authoritative.
The event contains no product ID, quantity, or private inventory data.

**Staff low-stock alerts (G3-07 local candidate; not production activated).** Product
thresholds are nullable non-negative counts in the product's sellable units. A
downward crossing of available stock from above to at/below a configured threshold
is recorded atomically with the inventory command, only for active initialized
products while inventory tracking is enabled; opening stock and threshold edits do
not alert. Recipients are explicitly configured, with none selected by default,
and are revalidated as active Admin/Catalog Staff with `inventory.read` at delivery.
The worker creates in-app notifications only; Buyer back-in-stock behavior and
existing email/SMS order messages are unchanged. The dedicated Admin-only
`inventory.alerts.manage` capability is ungranted by default. Migration 069 is
high-risk, irreversible and requires Recovery Point and controlled-release
acceptance; this local candidate does not establish production activation.

**Super Admin cockpit.** Overview puts attention categories and the five queue
states ahead of the applied reporting period and four business metrics. The
read model counts active buyers with no order in the selected period, while
`withOrdersDuringPeriod` includes any buyer and order status. Attention totals
count categories, with at most one failure/status/backlog category per queue;
retained failure records do not mean open incidents. Queue snapshots preserve
reported values when telemetry is missing and distinguish a bounded Loki
sample from dependency/queue health. Completed and latency fields retain their
per-queue time scopes. Activity is a qualifying all-time projection with six
routine Super Admin reads removed before its 20-row bound; audit records remain
stored and Overview shows at most five. The cockpit alone formats selected
period dates and operational timestamps in UTC; shared Buyer/Admin formatters
are unchanged. `cockpitQueue` is an allowlisted, history-aware URL value for
read-only inline queue diagnostics.

**Image enhancement diagnostics.** Product-image and Media Gallery jobs retain
their 10 latest failed-attempt records with stage, safe error classification,
provider HTTP status, allowlisted provider request ID/error code, and provider
and total-attempt durations. The Super Admin audit view exposes these records.
Provider response text, prompts, credentials, and image content are excluded;
older failures cannot be reconstructed from the previously stored error code.

**Category hierarchy.** Categories support three levels through nullable parent IDs. Products retain
one required primary category and may also have optional ID-based category
assignments. Existing products keep their primary category and receive no
additional links during migration. Admin and Catalog Staff manage the tree;
Buyer/Admin subtree filters match either assignment, keep each product unique,
and exclude inactive additional categories from public results. Ancestor
activity governs visibility and new assignments; archived products with an
inactive optional assignment must clear or reactivate it before restore.
Admin category management uses separate Level 1 and Level 2 parent dropdowns
and states the resulting category level and parent path. Duplicate names show a
localized, actionable existing-category message. It retains the selected parent after successful child
creation and expands the selected branch when a parent is chosen. Add main
category and Cancel return creation to the root. Admins can delete leaf
subcategories when no products are assigned; roots and categories with children
are protected, and active or archived primary/optional product assignments
block deletion. The shared Add/Edit product form progressively selects a
required main category and optional direct-child subcategory levels; the deepest
choice remains the existing primary category name. The editor derives saved
ancestry without mutating drafts, displays localized paths and category-state
warnings, and lets the Admin retry a failed category fetch. Numbered vertical
steps distinguish the required main category from optional descendant choices;
the selected primary path is summarized below them. Separate optional
cross-listings retain their stable IDs and selected chips independently of the
hierarchy controls.
See [Category hierarchy](./CATEGORY_HIERARCHY.md) for transaction and rollout rules.

**Catalog paging.** Buyer catalog uses a fixed 24-product visible page with localized Previous/Next
controls and a total range. Cursor batches remain cached; `catalogPage` owns
page history in the URL, and filter changes reset the page. Favourites use the
same visible page size without changing cart quantities.

**Buyer portal UX.** Catalog counts are shown only when server totals are known; the rendered page
length is not presented as the catalog total. Product cards replace the add button with an in-cart
status while retaining quantity controls, and catalog paging offers top/bottom controls with
result-heading focus after explicit page navigation. Favorites loading/failure remains distinct
from an empty saved list, and favorite controls stay unavailable until the signed-in buyer's IDs
load. Cart summaries distinguish products from selling units; dashboard previews identify their
bounded latest-order scope, while spending remains the reporting aggregate. Checkout retry and the
success receipt follow §8.2. “Buy again” is the Buyer-facing label; the existing `buyerSection=reorders`
URL value remains stable.

**Catalog Staff role.** Catalog Staff (`catalog_staff`) is a restricted Admin-console role. Staff can submit
feedback through the Admin header and `/api/v1/admin/feedback` after password setup
and email OTP, with a live session; feedback review remains Super Admin-only.

**Buyer product details.** Buyer product details use the saved base description when no localized description
is available, preserve line breaks, and show a missing-description message when empty.

**Packaging display.** Buyer packaging descriptions are optional display metadata: `ProductCard.tsx`,
`ProductDetailDrawer.tsx`, and `CartDrawer.tsx` render the resolved localized `pack`
only when it contains non-whitespace text. `priceUnit` remains independently visible;
empty pack text does not change purchasing or historical order snapshots.

**Sellable price units.** §7.1 owns the sellable-basis contract; the enforcing
database rule is `PRODUCT_SELLING_UNIT_COHERENT` in
`backend/app/modules/catalog/validation.py`. Admin/Buyer labels, checkout
confirmation, reorder preview, order snapshots, and invoices all render that same
basis without converting price or inventory quantities. Migration
`055_configurable_selling_units` remains under the Recovery-Point-controlled
release gate.

**Staff account management.** Active Admins and elevated Super Admins can create fixed-role staff accounts, edit staff names,
disable/reactivate accounts, resend welcome invitations and request password-reset mail. The existing
Catalog Staff sidebar opens a management-first workspace; Add Catalog Staff is a separate inner tab
(`staffTab=create`), while Manage is the default. Search and status filters run over the successfully
loaded restricted-role list. Disable, reactivate, reset and invitation resend require confirmation that
explains access, session and credential effects; invitation delivery failure can follow a credential
rotation, so the UI warns before retry. These controls use the existing Admin staff endpoints and do not
change account roles or API permissions.
Creation emails the temporary password and dashboard link to the supplied address;
new staff must verify email OTP and choose their own password before catalog access.
Delivery failures are explicit and resending rotates credentials and revokes sessions. Catalog Staff can
manage products, categories, product uploads and media, and publish promotional
banners. Banner writes allow only image/link URLs, campaign type and active state;
staff cannot change business policies or broadcast messages. Staff use the Admin
email OTP gate. Orders, buyers, reporting, settings and staff-account management
remain Admin-only. Disabling a staff account blocks API access immediately and
attempts session revocation after commit. Auth identity, credential, portal profile
and creation audit are inserted atomically; names/status changes are audited.

**Buyer feature hardening.** Buyer-feature hardening adds server-enforced draft concurrency, stock-private valid reorder
quantities, a delivered-order Reorders view with Merge/Replace, and one-time account-scoped
saved-product import decisions. Campaign confirmation requires a current count and every new
job snapshots recipients. Stock subscriptions are one-shot and can be cancelled or explicitly
rearmed; they do not automatically repeat on subsequent availability cycles. Claims have
cursor-filtered lists, concurrent replay handling, private evidence backups and orphan cleanup.
These implementation statements are not production-release evidence; release gates remain mandatory.

**Invoice, preference, and edge-routing hardening.** Invoice bearer downloads check the live portal profile and require an active
owner Buyer, an email-OTP Admin, or an elevated Super Admin. Catalog Staff and
Buyer support-session bearers are denied; signed invoice tokens retain their
existing version and revocation checks. Notification-preference initialization
uses a conflict-safe insert and database reload, while partial updates lock and
refresh the row. Production and development Nginx apply the existing specialized
zones to canonical and supported legacy order, Super Admin, and Admin upload
paths. Production zones key on the visitor address that Nginx restores from
Cloudflare's `CF-Connecting-IP`, so tunnel traffic no longer shares one bucket.

**Project-wide audit remediation (local candidate, 2026-10-23).** The current
working tree adds verified-email/Buyer-only legacy profile binding; purpose- and
session-bound single-use Admin/Super Admin OTP verification; commit-before-
response dependencies for the inspected critical mutation routes and Buyer
profile creation; media mutation/audit transaction ordering; inventory-independent delivered quantity
finalization; subject/session fencing on refreshed API tokens; recoverable auth
read unavailable/denied screens; Buyer restriction context; private stock error
projection; owner-scoped notification reconciliation; bounded catalog page
parsing; localized stock-alert SMS; failure-tolerant optional locale storage;
and configured-origin campaign links. These statements describe local code,
not a merge or production release. The isolated PostgreSQL OTP concurrency and
rollback case passed through the integration runner. Browser/accessibility
checks, the complete `test:ci` gate, and production qualification remain
outstanding; local execution evidence is recorded in
[Test Automation Status](./TEST_AUTOMATION_STATUS.md).

### 22.2 Targeted UI corrections and interface behavior

The targeted UI corrections are recorded below. Their automated and browser
checks must pass before release; documentation alone is not release or
accessibility evidence.

| UI correction                                         | Implemented behavior                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Scheduled product offers                              | Implemented; local verification passed, deployment separate; One UTC window per product, Colombo editor, SQL effective pricing/facets, boundary refresh, locked checkout snapshots; see [scheduled offers](./SCHEDULED_PRODUCT_OFFERS.md).                                                                                                                                                                                                       |
| Buyer order history                                   | Server pagination of 10 rows; URL-owned page/search, page reset on search changes, filtered totals, native order-detail links preserving unrelated query parameters, and page controls that remain usable during same-page background refresh when cached results exist                                                                                                                                                                          |
| Buyer spending and latest order                       | Six Sri Lankan calendar months of uncapped qualifying order value; latest actual order status; dashboard latest-order preview scope is explicit                                                                                                                                                                                                                                                                                                  |
| Buyer mobile catalog                                  | The Buyer catalogue has sticky search, swipeable highlights, mobile category shortcuts and a desktop category menu. The grid has two columns at 320px, four from 768px and six from 1200px. Only server-priced discounts with a confirmed active offer end receive a flash deal label.                                                                                                                                                           |
| Buyer navigation and Saved recovery                   | Native destinations retain browser tab actions; favorite loading, empty, and failed states are distinct, with retry after lookup failure                                                                                                                                                                                                                                                                                                         |
| Buyer checkout and Buy Again                          | Cart/product counts are explicit; exact retry stays in Buyer-scoped memory; Buy Again preloads before mutation, reports adjusted final quantities, and prevents duplicate application until its preview is refreshed                                                                                                                                                                                                                             |
| Checkout and operational action feedback              | Unknown checkout keeps its support reference and exact retry identity; confirmed sales validation, Admin order reads/writes, and Super Admin recovery actions distinguish rejection, accepted work, refresh failure, and uncertain outcomes                                                                                                                                                                                                      |
| Admin catalog validation (UX-013–015)                 | Product text limits, price/offer causes, and numeric/unit constraints ship with backend-aligned localized guidance. UX-015 is verified live at `831f50b4da1a59b195f4cdc30d67811d9b7b66fc`; Release Gate `42677913741` and Production CD `42683391835` passed, and deployed readiness/portal checks passed.                                                                                                                                       |
| Admin catalog import feedback (UX-020–021)            | File/mapping issues and row-level SKU, value, unit, category, offer and inventory errors have safe localized corrective guidance. Source rows and whole-plan counts persist across pages; preview is explicitly distinguished from applying changes. Existing all-valid review, immutable-plan and retry safeguards remain.                                                                                                                      |
| Admin category feedback (UX-016)                      | Category duplicate, hierarchy, child/product dependency, and active-product disable failures have localized actionable guidance; active-product conflict remains visible in its confirmation dialog. Live at `34d5e4025f50e5d0c68a81bccfae1737fdf74610`; Release Gate `42717684864` and Production CD `42722291239` passed.                                                                                                                      |
| Admin media feedback (UX-017)                         | Media read/upload/sync and detail-save failures use safe localized guidance; title and alt-text validation is field-specific, and confirmed writes remain distinct from refresh failures. Live at `d74580e0ca512aaf4340a988703ecc8ef558578f`; Release Gate `42737211278` and Production CD `42741261401` passed with healthy readiness and all four portal roots HTTP 200.                                                                       |
| Admin media deletion feedback (UX-018)                | Multi-selection deletion follows the API's independent per-asset transactions, reports each known/uncertain result and request reference, retains failed selections, and requires explicit reconciliation before repeating an uncertain delete. Live at `0fbb28c4711bd923843e81e78aea368c2f66dc9b`; Release Gate `42751675933` and Production CD `42755477012` passed with healthy readiness and all four portal roots HTTP 200.                 |
| Admin enhancement feedback (UX-019)                   | Retries are available only for confirmed safe failures; unknown and possibly dispatched work requires explicit status reconciliation. Provider configuration and stale review errors are actionable, awaiting approval and rejection are distinct, and queue acceptance is not described as completed publication. Focused tests, full local CI, and 10 critical no-retry iterations pass; exact-SHA production release verification is pending. |
| Buyer category-filter stability                       | Sidebar and compact chips share bounded in-memory navigation facets; category changes retain ordering through pending requests, changed filter scopes hide old counts until refreshed, missing values stay unknown, and visible selection does not scroll the document                                                                                                                                                                           |
| Admin upload and Super Admin feedback save protection | Keyboard-operable upload selection; review drafts survive background refresh; saving disables review fields and blocks dismissal                                                                                                                                                                                                                                                                                                                 |
| Super Admin directory/settings feedback (UX-054)      | Directory, order, audit, settings and health failures use section-specific safe copy; stale authorized data is labeled, denied data is hidden, incomplete settings are not rendered as off, and known settings validation keeps the unsaved draft.                                                                                                                                                                                               |
| Super Admin cockpit and support shell                 | Severity-first triage with five queue states; four scoped business metrics; five closed reporting detail disclosures; same-period refresh retains successful data; native filter-aware links; `cockpitQueue` detail/history; bounded rail and reachable support launcher                                                                                                                                                                         |
| Super Admin collapsed navigation                      | Collapsed desktop links span their navigation rows with centered 20px, 2.25-stroke icons and at least 44px targets; expanded labels, active styling, tooltips, route behavior, and mobile drawer remain intact                                                                                                                                                                                                                                   |
| Dialog feedback and screenshot dimensions             | Review success and errors appear inside the detail dialog; screenshot previews use positive attachment dimensions when available                                                                                                                                                                                                                                                                                                                 |
| Accessibility qualification                           | Targeted control improvements; WCAG 2.2 AA remains a target pending broader verification                                                                                                                                                                                                                                                                                                                                                         |

**Favourites and filters.** Buyer favourites use the visible search, price sort, stock and offer filters,
with matching counts, clear-filter recovery, and retry for failed saved-product
lookups (including partial failures). A failed lookup is not shown as an empty
saved list, and favorite controls remain unavailable until the current buyer's
IDs load. Checkout failures remain in the review dialog with localized error-code
guidance or a safe request reference; ambiguous submissions retain the cart and
exact review payload/key in Buyer-scoped memory, with cart mutation locked until
the same submission resolves. Buyer mobile filters remain expanded independently
of the persisted desktop collapse state.
Buyer, Admin and Super Admin modal navigation/inspectors share the dialog focus
stack, scroll lock and focus restoration; nested backdrops layer above the parent
surface and dismiss only the top dialog. Narrow Buyer headers use compact
language controls, and filter/sort controls share a compact row without localized overflow.
Profile and feedback drafts prompt
before all modal close paths; feedback validation identifies and focuses the
invalid field. Optional profile values can be cleared. Phone enrollment and
profile updates support cooldown-controlled resend and number correction without
persisting OTPs. Shared primary/async buttons use an accessible dark-red action
token; the brand artwork token is unchanged. Buyer login is an on-demand chunk
with a localized loading state, within the unchanged bundle budget.

**URL-backed operational state.** Super Admin operational filter state is URL-backed across cockpit periods and the allowlisted `cockpitQueue` detail selection, database entity/search/sort/page, logs and trace selection, feedback filters/page, mail events/search/page, image usage dates, image audit filters/page, and communication reporting periods. Queue open/close and Back/Forward preserve unrelated period and panel namespaces. Native sidebar links preserve these parameters; ordinary section navigation pushes history through the unsaved-settings guard. Report-form drafts remain transient until Apply/Run, and history restores the applied controls. The Overview formats its response period and operational timestamps in UTC without changing Buyer/Admin formatters. Dirty settings refresh requires discard confirmation, and
privileged-action failures remain visible inside their confirmation dialog.

**Campaign draft protection.** Admin campaign draft protection covers Dashboard section navigation, header
notification destinations, logout, browser Back/Forward, and browser unload.
React Router's data-router blocker owns in-app transitions; cancelling preserves
the editor and URL, discarding follows the original history destination, and
successful saves clear the warning. Logout waits for discard confirmation; a
failed logout retains the draft and offers retry. Failed saves
retain the draft and keep campaign broadcasting blocked. Broadcast confirmation
uses the last saved campaign settings. Media-picker pagination retains selections
across pages and resets to page 1 when search or format changes; failed library
loads offer retry and failed or empty uploads show an inline alert. Mobile media
inspectors retain editable details after failed saves with inline retry guidance,
and share dialog focus handling, including nested-preview Escape and
returning focus to the initiating asset. Focus and draft behavior are covered by
Admin component regressions; these checks are not production-browser evidence.

**OTP email presentation.** OTP email presentation is implemented as a compact branded layout across Buyer,
Admin, and Super Admin templates in English, Tamil, and Sinhala: code, expiry,
and a brief security reminder. See [Email templates](./EMAIL_TEMPLATES.md).
The Super Admin portal uses a dedicated delivery-failure message that states no
code is active for the failed attempt and directs the user to the system
administrator; buyer-registration copy remains specific to account creation.

**Offset pagination defaults.** Offset-paginated buyer order and Admin catalog/order/buyer screens use a fixed
10-row page size. Super Admin users, orders, and audit UI requests use 10 rows;
the allowlisted database record browser defaults to 25 and Loki logs use a
bounded cursor window. Catalog V2 remains cursor based (default 24, maximum 100) and returns `nextCursor`/`hasMore`. Offset responses expose `page`,
`limit`, `totalCount`, and `nextPage`; portal controls preserve applicable
filters and page state in the URL. Dashboard summary widgets remain
intentionally bounded previews.

### 22.3 Support-access evidence

| Support feature                                         | Status      | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open as existing Buyer/Admin/Catalog Staff in a new tab | Implemented | Catalog Staff target role maps strictly to the Admin portal; tab-scoped staff support grants preserve live operator/target checks, catalog-only authorization, audit attribution, and local termination on revoke failure. `auth-service/src/support-sessions.ts`; `backend/app/platform/auth/{support,access}.py`; shared support-session client; `e2e/support-access.spec.ts` covers retained Super Admin session and restricted role access. |

### 22.4 Feature status matrix

Super Admin Backup & Recovery retains each accepted job ID and initial server state,
refreshes job history after an unconfirmed command response without retrying the
operation, and keeps all recovery writes blocked after dialog closure until an
operator reviews the refreshed job IDs/states and explicitly acknowledges.
Reason or confirmation rejections point to the corresponding input. Missing job
states remain Unknown. Focused regressions live in
`super-admin-frontend/src/test/RecoveryPanel.test.tsx`.

The Admin `business-content` section is presented as the localized Marketing Hub.
It brings product promotion authoring/review, website banner scheduling, approved
manual social sharing, audience-confirmed campaigns, and aggregate first-party
outcomes into one permissioned workspace. The existing URL key and banner-only
Catalog Staff view are preserved. Page connection is independent of promotion
selection. Support sessions cannot publish to Facebook.

**Quick Publish** opens directly in Marketing Hub. It is the only Facebook
post editor. Start a new post or reopen an eligible saved draft or approved
post. Search by product name or SKU,
or start from an eligible Catalog product. Selecting a product suggests editable
English, Tamil and Sinhala captions. Choose the language for this post and
review the other two captions before saving. Switching products or templates
asks before replacing authored text.

**Add price or offer** previews an optional public LKR price with its selling
unit, offer terms, or both. **Add to caption** appends the text only to the
selected language. The operator supplies this copy and checks the terms,
dates and selling unit. The editor has no access to private prices through
the promotion product selector. Adding text leaves catalog prices, inventory
and customer offers unchanged.

**Reason for this action** is optional. Leave it blank or add an internal
note of 10–500 characters. This applies to promotion revisions and decisions,
banner schedules and cancellations, WhatsApp campaign confirmation and inbox
transfers. A blank note leaves the audit trail intact. **Save new revision** saves even
without a connected Page. When the Page is eligible, **Save & preview** saves
the revision and requests its signed preview. Admins can also use **Preview &
publish to Facebook** for their own current saved, unsubmitted draft. Review
the Page, loaded image, caption, language and product link before choosing
**Publish to Facebook**. The server sends the caption and product link to
the Page feed (`POST /{page-id}/feed`). The product image comes from link
preview metadata. No separate photo upload is issued. Facebook controls the
rendered preview and placement. A direct post
leaves approval, scheduling, manual sharing and campaign permissions unchanged.
Independently approved Facebook posts remain available to authorized Admins
and elevated Super Admins.

**Banner schedule** lists approved revisions for website banners only. A
one-, three- or seven-day preset fills the editable end time from the selected
start time in Sri Lanka. Review the dates and optional note, then choose **Schedule
approved revision**. Selecting a preset makes no scheduling request. The
calendar cannot schedule a Facebook post.

Page credentials are encrypted. Each Page and revision pair has one publish
intent, with a separate audited attempt for each send. Authorized staff can
review saved revision, Page, language, submitter, time and outcome in history.
The post link appears only when Meta returned a post ID. An ambiguous response
stays unconfirmed and is never automatically sent again. A new attempt requires
a confirmed retryable rejection, fresh preview and explicit confirmation.
Migration 077 preserves the audit history across application rollback and
remains recovery-controlled.

**Historical Meta configuration (2026-11-19).** The Meta app had its
production OAuth callback and privacy, terms, and data-deletion URLs configured,
but remained unpublished in development mode. A read-only Meta snapshot
returned `UNSUBMITTED`, but also included a submission ID and an
approval flag despite an empty history; its requirements endpoint blocks a new
submission because earlier information is under review. Business verification
also conflicts between API and Dashboard. Treat Meta review readiness as
unresolved. `pages_manage_posts` has no Standard or Advanced access and needs
Standard setup in the App Dashboard; Ads permissions show Standard but no
Advanced access, with rejected review state. The `ADS_AGENTIC` use case is
configured, while Meta Ads MCP remains disconnected. The separate ChatGPT Ads
Manager product is for OpenAI ads, not Meta, and its account lookup returned no
accessible OpenAI ad accounts. Codex CLI has the Meta Ads MCP endpoint
configured with the AlphaTrade app ID but remains unauthenticated after Meta
rejected its temporary loopback callback. The deployed callback and policy
pages are reachable, but no production Page connection or publication has been
verified. Do not treat deployment, an app-role test, or a configured use case as
Meta approval. The app-mode rules limit development testing to app-role users.
The 2026-11-20 Meta review snapshot confirms `dev_mode`, `is_live=false`, an
unverified contact email, and no Standard or Advanced `pages_manage_posts`
access; submission is blocked by the prior-under-review state even though the
status response includes an approval flag and ID. Meta also reports incomplete
use-case, screencast, API-precheck and data-use steps for the Ads MCP use case.
Tech Provider enrollment is for serving clients or other business portfolios
and is irreversible in the current dashboard; it is not selected for
AlphaTrade's own-Page scope. Instagram publishing, automated
WhatsApp delivery, and platform Insights remain separately gated; first-party
outcomes do not imply those integrations are connected. See [Meta App Modes](https://developers.facebook.com/documentation/development/build-and-test/app-modes)
and [Meta Marketing API use cases](https://developers.facebook.com/documentation/development/create-an-app/marketing-api-use-cases).

The Admin catalog preserves ordinary product editing when no inventory exists.
When a selling unit changes while any stock balance exists, Save Changes opens
the existing audited correction dialog instead of sending a normal PATCH. The
correction requires pricing authority, a 10–500 character reason, explicit
metadata-only confirmation, and the server's inventory and order-safety checks;
it never converts quantities or prices.

The local sign-out safety candidate confirms removal of the signed-cookie
session against the auth database before reporting success. A failed or
unconfirmable removal returns an error and preserves the cookie for retry.
Focused auth and shared logout tests passed; full cross-service and browser
acceptance remain pending.

Admin product text validation (UX-013) explains the backend-aligned maximums in the Admin editor: SKU 60, name 180, description 10,000, pack 120, and badge 40 characters; localized name/description/pack fields use the same limits. It counts Unicode code points, retains draft text for correction, and distinguishes duplicate SKU errors. The API and its limits are unchanged. Live at `0cf492083700356e728391de3d5351f98ad4a6dc`; Release Gate `42558527650` and Production CD `42563252761` passed; verified Recovery Point `RP-20261109-045614` is recorded. Readiness reports healthy database/auth and all four portal roots return HTTP 200.

Admin price/offer validation (UX-014) is live at `90450de986f93c826f27641d4b19075fcde2ccda`; Release Gate `42589736505` and Production CD `42597302058` passed. Numeric and selling-unit guidance (UX-015) mirrors existing integer limits and required/optional semantics, with regression tests for local and server validation. UX-015 is included in deployed source `831f50b4da1a59b195f4cdc30d67811d9b7b66fc`; Release Gate `42677913741` and Production CD `42683391835` passed, and live readiness plus the four portal roots were healthy. No API, inventory, or pricing rules changed.

| Feature                                                                 | Status                                                                                                     | Evidence / Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Super Admin MCP access and tool server                                  | Partially verified locally; not deployed                                                                   | Personal session-bound credentials are managed under Administration → MCP access. The auth-service fixed allowlist exposes 58 reviewed OpenAPI operations with same-identity authorization, auditing, input validation, sensitive-field redaction, explicit write confirmation, and per-write idempotency fencing. Focused auth-service and Super Admin UI tests cover issuance, revocation, operation mapping, dispatch identity, and uncertain writes; isolated PostgreSQL and aggregate release checks are still being verified. No production access token or deployment is included. See [Super Admin MCP](./SUPER_ADMIN_MCP.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Group 1 user management / finite RBAC (G1-001–060)**                  | Verified locally                                                                                           | Final application f28870ef9388 / source b22df2c67492: check:phase and E2E_RETRIES=0 test:ci EXIT 0; 1,469 backend units, 249 backend PG, 55 auth PG, 209 Chromium browser and 15 built-PWA tests; 88% changed-line coverage. Native 21 zero-retry tests and supplemental 67 policy/migration tests passed. Six Group 1 checklist requirements and all 60 task rows map to actual source/tests in [Access control](./ACCESS_CONTROL.md). Production cutover/writer drain/RP/compatible rollback, physical devices and non-Chromium remain external/unverified.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Installable portal shells                                               | Implemented; device installation unverified                                                                | Per-origin manifests, static-only precache, connection boundary, release-aware dismissible notice, self-scoped cross-session intent, worker readiness barrier, owner-registered blockers and mutation gate, verified same-route reload, multi-tab and rollback-generation PWA tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Project-wide audit remediation (2026-10-23 working tree)                | Partially verified — local candidate                                                                       | `pnpm run test`, `pnpm run test:integration`, `pnpm run check:phase`, and `pnpm run build` passed on the uncommitted local candidate; this is not production-release evidence. Browser/accessibility, full `test:ci`/blocking E2E, dependency-artifact, and production qualifications remain open.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Email/password sign-in + session cookie                                 | Implemented                                                                                                | Better Auth config (`auth-service/src/auth-factory.ts`) keeps secure parent-domain cookies; production SPAs use same-origin API requests through Nginx, explicitly include credentials, and raise a localized session-establishment error instead of looping when the immediate session read is empty; shared/auth integration and frontend regression tests cover the round trip and failure path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Email verification enforced                                             | Implemented                                                                                                | `requireEmailVerification: true`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Buyer mobile registration, OTP verification, sign-in, and recovery      | Implemented                                                                                                | Text.lk SMS acceptance is mandatory and optional email is supplemental; name/email/password hash stay in an encrypted ten-minute pending record and Better Auth creates the credential identity only after phone OTP proof; failed SMS removes pending/challenge state; an OTP without a staged registration cannot create an identity; the separate email-verification link is requested after phone proof; Sri Lankan E.164 normalization; masked provider diagnostics; recoverable unverified-login OTP UI; auth-service integration and Playwright registration-to-login coverage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Phone-only buyer email enrollment                                       | Implemented                                                                                                | Active phone-verified Profile flow sends a single-use `verify-email` link; auth-service updates `auth_users.email`/`email_verified` and server-side identity synchronization updates the linked buyer profile; localized status/resend UI                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Password reset + session revocation                                     | Implemented                                                                                                | Buyers use SMS OTP recovery; verified-email administrators can request a self-service reset link from the Admin Console, complete it at `/reset-password`, and revoke existing sessions via `revokeSessionsOnPasswordReset: true`; covered by auth integration and admin component tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Catalog Staff account management                                        | Implemented                                                                                                | Existing `catalog_staff` accounts are managed from the Admin Console's default Manage tab; Add Catalog Staff uses the URL-owned `staffTab=create` value and preserves unrelated query state. Existing API actions are confirmed, localized in English/Tamil/Sinhala, and disclose reset, disable/reactivate and invitation-rotation effects; focused StaffSection and query-state tests plus the existing Catalog Staff E2E journey cover the interactions. No role, API or migration was added.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Admin email OTP enforcement                                             | Implemented                                                                                                | Successful Admin sign-in automatically calls `/api/auth/admin/request-otp` and opens the OTP input; `/verify-otp` stamps `mfaVerifiedAt`; JWT compatibility claim `mfa` is checked by `require_role`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Authenticator TOTP / backup-code recovery workflow                      | Retained but inactive as a portal gate                                                                     | Better Auth plugin/schema and reset endpoint remain for compatibility; Admin and Super Admin portals use email OTP; Better Auth enrolment, disable, and backup-code endpoints return 404, so only accounts enrolled earlier can still finish a sign-in with a code                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| JWT/JWKS validation (EdDSA, kid, iss, aud, exp)                         | Implemented                                                                                                | `backend/app/platform/auth/jwt_verifier.py`; unit claim/refresh tests and `e2e/cross-service-auth.spec.ts` exercise the live auth-service JWKS chain                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Live DB status enforcement on every request                             | Implemented                                                                                                | `backend/app/platform/auth/dependencies.py` maps the JWT identity and `backend/app/platform/auth/access.py` enforces active status, role, Admin OTP compatibility state, and seven-day Super Admin elevation; Admin, Catalog Staff, and Super Admin requests also require their OTP-verified `auth_sessions` row to be live, so sign-out or revocation ends access before the JWT expires                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Super Admin cross-portal support access                                 | Implemented                                                                                                | Elevated Super Admins can open Buyer and Admin targets plus Catalog Staff in the Admin portal; Catalog Staff grants retain only live `CatalogManager` permissions and target status/password gates; `/api/v1/buyer/dashboard` uses `require_buyer_portal_access`, emits a safe support-view event, and forces the Buyer-shaped read model while Buyer-only ownership and mutation dependencies remain unchanged; navigation URLs are derived from `VITE_BASE_DOMAIN`/local Vite ports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Buyer onboarding & profile submission                                   | Implemented                                                                                                | `backend/app/modules/buyers/onboarding_router.py` performs server-side trimming, required-field validation, and Province → District → City hierarchy validation using `backend/app/modules/buyers/locations.py`; profile updates apply equivalent validation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Buyer approval/suspend/disable                                          | Implemented                                                                                                | `backend/app/modules/buyers/lifecycle.py` is shared by Admin and Super Admin; persists reason/timestamp, queues localized notification/email/SMS, and never marks email verified                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Buyer optional packaging display                                        | Implemented                                                                                                | Buyer `ProductCard.tsx`, `ProductDetailDrawer.tsx`, and `CartDrawer.tsx` render resolved localized `pack` only when it contains non-whitespace text; `priceUnit` stays independent. Numeric pack/case-size fields remain Partial (§6).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Catalog browse/search/filter/sort                                       | Implemented                                                                                                | Buyer `CatalogView` uses server totals when available, exposes top/bottom paging with focus on the result heading after explicit navigation, and keeps unknown totals distinct from loaded-page length; cursor `GET /api/v1/catalog/v2` supplies optional first-page facets/totals, preferred images, approved enhancements, and legacy fallback                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Buyer catalog category navigation                                       | Implemented                                                                                                | `buyers-frontend/src/components/catalog/CatalogSidebar.tsx` keeps shortcuts and availability controls visible around a bounded desktop category scroller; categories sort by descendant product count from highest to lowest within each hierarchy level, with localized alphabetical tie-breaks, in both the sidebar and compact category chips; localized category search matches descendants in collapsed branches and displays paths; the mobile drawer retains one scroll region and a delivery-policy link remains available below the filters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| End-to-end performance controls                                         | Implemented; production measurement pending                                                                | Migrations 038–041 add hot-path indexes, outbox claim ownership, durable campaign fan-out, and responsive-image derivatives; explicit API/notification/media/maintenance/auth connection budgets cap peak demand at 49; Buyer startup uses `/api/v1/buyer/dashboard`; continuation catalog pages omit repeated facets by default; N+1 worker reads are batched; provider HTTP clients are reused; outbox delivery is bounded and concurrent; navigation panels are lazy-loaded and bundle budgets are enforced. See `docs/PERFORMANCE.md`; latency acceptance remains measurement-dependent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Buyer catalog merchandising and analytics                               | Implemented                                                                                                | Controlled API merchandising fields (`discountPercent`, `merchandisingBadge`) use discount precedence, deterministic trailing-90-day best-seller qualification, and a 30-day new-product window; the first unfiltered page shows up to six authorized offers from the loaded catalog response without another list request; `ProductCard.tsx`/`ProductDetailDrawer.tsx` provide equal-height controls and image fallbacks; `POST /api/v1/analytics/events`, migration 034, bounded retention worker, aggregate views, and the read-only Grafana dashboard record catalog engagement without buyer-level analytics exposure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Cart & order submission with locking                                    | Implemented                                                                                                | Buyer `CartDrawer` retains the exact in-memory review payload and idempotency key across drawer remount, locks mutation on unknown outcomes, retries the same pair, then clears once and shows an in-session receipt; backend row locking remains in §7.2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Stock reservation model** _(optional module)_                         | Implemented                                                                                                | Runtime-authoritative `enable_inventory`; duplicate product lines aggregate before validation/reservation, submission reserves only, fulfilment edits do not mutate inventory, dispatch deducts shipped quantity and clears the full reservation, and stock writers reject values below open reservations; lifecycle/integration tests (§7.2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Commercial customer categories**                                      | Partial; T031–T040 locally staged                                                                          | Catalog-owned empty categories, nullable versioned buyer mapping, one pricing revision and append-only operation evidence in 066. No persona/business_type/report snapshot rewrite, inferred tier, seeded category/assignment or inferred enrollment. T032 adds capability-controlled definition CRUD; T033 adds explicit versioned active-buyer assignment/clear and pinned private reads. T034 adds authorized localized Pricing controls; T035 adds rule persistence; T036 adds private authorized rule management; T037 owns deterministic resolution and T038 applies authenticated minimum-quantity catalog prices. T039 stages quote/checkout and reorder; T040 connects Buyer cart review locally. Authenticated end-to-end and deployment acceptance remain outstanding.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Internal location inventory wave**                                    | Partial; T006–T030 locally staged                                                                          | Master/API/UI, constrained ledger, reviewed cluster-bound opening and allocation-backed order lifecycle. Documented receipt, sellable/quarantine free transfer and owned pick/relocate/unpick APIs now use canonical actor-bound replay and the single posting writer. T015 now fences stock writes, initializes new-product stock atomically and guards/version-controls unit changes; T016 now unifies enabled availability and adds admin quantity/readiness metadata; T017 bounded inventory reads are present; T018 quantity/history and T021 correction UI are implemented locally; T020 adds independent correction posting and T022 adds count persistence; T025 count entry/review is implemented locally; T029 adds independent return disposition/closure and the unfinished-return archive guard; T030 adds the order-owned return UI; controlled production activation remains pending; no production opening has run. Current local evidence (T030: 652 broader PG, 103 Admin cases and 33 backend contract units; T029: 1,841 backend units) is recorded in IMPLEMENTATION-CHECKLIST.md.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Abandoned reservation expiry** _(optional inventory module)_          | Implemented                                                                                                | PostgreSQL worker selects only stale submitted orders marked `inventory_reservation_active=true`, independent of the current runtime flag, locks with `SKIP LOCKED`, and delegates system cancellation to the canonical lifecycle, producing one inventory/history/audit/notification/outbox effect set; false markers are inert and NULL ownership is rejected by the database; configured by `RESERVATION_EXPIRY_*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Optional idempotent order creation**                                  | Implemented                                                                                                | When supplied, `Idempotency-Key` + SHA-256 payload hash provide TTL-bound replay/conflict protection; the buyer SPA sends `buyer-order-<uuid>` per cart fingerprint, deduplicating concurrent clicks and retaining the key for retries (§8.2); test_orders.py; the maintenance worker's hourly `idempotency-key-cleanup` deletes expired records in bounded batches                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Reliability, diagnostics, and recoverability contract**               | Implemented                                                                                                | `docs/RELIABILITY.md` classifies existing/partial/missing/incorrect/not-justified mechanisms and defines invariants/failure matrix; migration `033_catalog_category_refresh`; `bun run diagnose`; bounded DB/storage/provider boundaries; symmetric outbox recovery; graceful shutdown; staged automatic deployment rollback; deterministic unit/integration coverage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Sanitized production incident bridge**                                | Implemented, optional provisioning                                                                         | Existing external-health SNS `ALARM`/`OK` transitions feed an issue-only GitHub App Lambda with exact topic/alarm allowlists, one-at-a-time deduplication, status-only public probes, and independent recovery verification; `.github/workflows/incident-remediation.yml` gates the production runner by private-repository/App identity/labels/marker, invokes only deployed read-only diagnostics, and retains bounded `incident.json` evidence for three days without starting remediation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Immutable order snapshots**                                           | Implemented                                                                                                | Buyer + product snapshots on Order/OrderItem at submission (§8.3); test_orders.py                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Order state machine + history**                                       | Implemented                                                                                                | `submitted → approved/rejected/cancelled`, `approved → processing/cancelled`, `processing → dispatched/cancelled`, `dispatched → delivered`; buyer cancellation is allowed through processing and blocked after dispatch; `backend/app/modules/orders/state_machine.py` + `order_status_history` (§9); test_orders.py                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Admin order processing suite**                                        | Implemented                                                                                                | `backend/app/modules/orders/admin_router.py`: list/detail, approve, reject, alter, fulfilment, and shipment. Alteration supports reduction/removal only while submitted; approval freezes quantity/price/total, while fulfilment remains editable on approved/processing orders; untouched lines default to full quantity, explicitly saved zero means none ships, and migration 058 preserves this distinction; untouched lines default to full quantity, explicitly saved zero means none ships, and migration 058 preserves this distinction; custom text is required for reason code `other`; full removal rejects submitted; shipment status is lifecycle-validated before metadata mutation (§10.2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Admin order alterations & structured rejection reasons**              | Implemented                                                                                                | `POST /api/v1/admin/orders/{order_id}/alter` validates every line before mutation, locks Order then deterministically ordered lines, records append-only per-line snapshots/reasons, preserves full-removal audit data, and follows submitted full removal to rejection; non-submitted requests return `409 ORDER_ITEMS_FROZEN_AFTER_APPROVAL` without revising invoice state; rollback/concurrency coverage is included Admin order actions label failures, associate validation with submitted fields, and require a fresh read after an unconfirmed write.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Versioned PDF invoice lifecycle**                                     | Implemented                                                                                                | Approval increments `invoice_version`, stores asset metadata, and queues a seven-day token; generated PDFs include the bundled official ATC logo, `No.32 MAIN STREET KURUNEGALA`, and `contact@alphatradecentre.com`; retired mailboxes are sanitized from legacy overrides; cancel/reject sets `invoice_revoked_at`, clears stale URLs, and queues archived-object cleanup; authenticated/token routes enforce current version, state, and revocation; delivered invoices remain valid Buyer invoice controls distinguish read failures, show safe request references, and retry the same read. If preview windows are blocked, Buyers can still download the PDF.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Buyer Order Cancellation & Admin Email Alerts**                       | Implemented                                                                                                | `POST /api/v1/orders/{order_number}/cancel` allowing buyers to cancel before dispatch, automated stock reservation release, immediate admin email alerts upon new order submission (`admin-order-submitted`) and buyer order cancellation (`admin-order-cancelled`), and Buyer Tracking Drawer cancellation dialog that refetches authoritative order detail/history after success (§9, §10.2, §11); test_orders.py                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Buyer order history                                                     | Implemented                                                                                                | `GET /api/v1/orders` paginates history; Buyer order numbers use native order-detail links that retain unrelated query parameters, and cancellation requires a successfully loaded current detail with retry on failure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Buyer checkout details and persistent draft cart                        | Implemented                                                                                                | Profile-prefilled checkout and fenced cart drafts remain server-owned; review details and an unresolved exact order payload/key remain only in Buyer-scoped memory for same-session retry, with cart mutations locked until resolution The cart shows pending and unconfirmed writes, preserves local quantities on failed reload, and requires explicit conflict recovery.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Delivered-order Buy Again / reorder                                     | Implemented                                                                                                | Delivered-only reorder previews current rules, prices, units, and availability; all products hydrate before cart mutation, merge/replace reports adjusted final quantities, and the same preview cannot be applied again until a successful refresh                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Server-owned Saved Products                                             | Implemented                                                                                                | Buyer-only saved-product CRUD and confirmed one-time import from `atc.buyer.favorites`; Admin/support sessions cannot read or mutate Buyer saved state A failed save or removal restores the last confirmed state and shows an account-scoped notice.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Replacement and damaged-item claims                                     | Implemented                                                                                                | Delivered-only owned claims lock fulfilled quantities, enforce active-claim limits, sanitize private evidence images, expose Buyer/Admin workflows, and write audit, notification, and transactional outbox effects                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Admin order cancellation                                                | Implemented                                                                                                | `PATCH /api/v1/admin/orders/{id}/status` with reason; closes reserved stock when the order marker is true and fails closed for unknown legacy ownership; test_orders.py                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Staff sales reporting, targets and controlled export                    | Implemented and verified locally through composite phase/build/coverage and final 210-browser/15-PWA gates | Group 2 owner: [Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md), with all 51 task dispositions and 75 acceptance scenarios. Four new capabilities are ungranted by default; no production acceptance is claimed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Admin KPI dashboard & buyer-order activity                              | Implemented                                                                                                | Overview prioritizes global review queues and scoped all-time commercial totals; its separately fetched `/api/v1/admin/reporting/retention` compatibility response now also carries UTC-anchored distinct-buyer and per-buyer 7/30/90-day order-request counts. These are activity counts, not retention cohorts; missing activity or legacy fields are not shown as real zeros. The snapshot table and legacy response fields remain unchanged for compatibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Product management (strict create, edit, archive/restore + bulk upsert) | Implemented                                                                                                | `backend/app/modules/catalog/products_router.py`: active-category and positive-price validation, optional pack size and optional stock (defaults to 0), optional `sku` with server-side auto-generation (`backend/app/modules/catalog/sku.py`) using an unambiguous `ATC-{CAT}-{YYMMDD}-{RAND}` candidate with 5-attempt collision retry (exhaustion returns `409 SKU_ALREADY_EXISTS`), explicit `null` returning 422, audited, versioned SKU PATCH edits and race-safe unique conflict mapping, duplicate-SKU conflict/availability checks, server-paginated Admin list/detail, required lossless `expected_updated_at` preconditions for PATCH/PUT, optional status compatibility token, complete commercial/localized editing, field errors, legacy-feed preservation, ordered category/product locks, queued reference-aware upload cleanup, optimistic conflict recovery, server-timestamp refresh before async response serialization, audited reversible archival, and validate-before-execute bulk-upsert (§13)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Audited selling-unit correction                                         | Implemented locally; release pending                                                                       | A dedicated Admin command corrects a previously mis-entered unit with a current edit token, matching price/offer review, exact inventory-unit and stock-counter snapshot, reason and metadata-only confirmation. The Admin blocks legacy/uninitialized stock until reviewed inventory opening and labels unknown readiness; the API returns `SELLING_UNIT_CORRECTION_NOT_INITIALIZED` separately from initialized-ledger reconciliation failure. It permits only reconciled free stock and blocks active inventory/order obligations and customer price rules; ordinary price-only edits and PATCH/PUT/import/bulk guards remain unchanged. It never converts stock or edits history. Backend and Admin UI regression coverage is included.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Multi-image product gallery                                             | Implemented                                                                                                | Ordered `product_images`, decoded JPEG/PNG/WebP/AVIF validation (5 MB each, maximum 12), centralized Media Gallery uploads plus legacy staged-upload compatibility, approved-only enhanced URLs without replacing originals, buyer gallery/slider, and legacy `image_url` fallback; Nginx permits a 64 MB multipart request                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Centralized Admin Media Gallery                                         | Implemented                                                                                                | `media_assets` and durable `media_asset_jobs`; `GET /api/v1/admin/media` lists active image MIME types only, excluding invoice PDFs and other non-images; paginated search/filter/sort, metadata/usage inspector, safe deletion, local upload, product picker, catalog sync preserving existing owned storage keys, before/after provider review, approval/revert, localized safe failure categories, uncertain-dispatch blocking, and retry polling; camera capture distinguishes unavailable browser APIs, permission blocks, missing devices, cameras in use, startup/playback failures and photo failures; file upload remains available, and closing releases tracks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Configurable product categories                                         | Implemented                                                                                                | Canonical active set is `GLASSWARES`, `MELAMINEWARES`, `PLASTICWARES`, `TOYS`, `KITCHEN UTENSILS`, `CLEANING ITEMS`, and `GENERAL HOUSEHOLDS`; migration `033_catalog_category_refresh` replaces legacy categories and assigns unmapped existing products to `GENERAL HOUSEHOLDS`; deactivation refuses active-product orphans, product create/move/restore locks and requires an active category, and Buyer catalog queries defensively hide legacy inconsistent rows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Buyer stock-count privacy & optional stock                              | Implemented                                                                                                | Product-level `show_stock_to_buyers` is persisted by migration `023_feature_improvements`; Catalog V2, catalog detail, portal bootstrap, legacy admin compatibility writes, and buyer UI contracts keep hidden quantities nullable while exposing `inStock`/`availability`; Admin responses retain exact stock and forms default the visibility toggle off                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Extended product model (barcode, MOQ increment, si/ta content)          | Partial                                                                                                    | `order_increment`, `max_quantity`, `low_stock_threshold` done; barcode + si/ta fields planned (§7.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Localization shell                                                      | Implemented                                                                                                | Shared en/si/ta dictionaries, Buyer/Admin locale selection, runtime normalization, critical wording fixtures, and English fallback; Super Admin remains fixed to English (§12.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Public privacy, terms, and data-deletion pages                          | Implemented; Meta review pending                                                                           | Build-generated static HTML in English, Tamil, and Sinhala, linked from the public landing page; content reflects current repository data flows and provides a deletion request route. Legal-owner review and Meta acceptance remain outstanding.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| si/ta product content & emails                                          | Implemented                                                                                                | Catalog localized JSON fields, Admin translation editors, Buyer field-level fallback, locale-aware outbox payloads, and all 27 auth-service mail templates (§12.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| In-app notifications (REST + realtime wake-up)                          | Implemented                                                                                                | Owner-scoped All/Unread inbox with stable cursor paging, global unread count, validated semantic targets, bounded metadata/SSE parsing, deliberate per-row receipts, batched displayed-row receipts, and owner-scoped retry state across panel remounts. Routine order/claim/Buyer staff broadcasts select active Admins only; historical Super Admin rows and requester-targeted results remain. Buyer, Admin, Catalog Staff, and Super Admin destinations reuse existing exact readers and role checks; PostgreSQL wake-ups remain content-free, clients coalesce SSE refreshes with jittered reconnect and retain REST recovery. See §11.3 and `docs/API.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Outbound order webhooks (G5-05)                                         | Partial — isolated test preparation only                                                                   | Migration 073 and a transactional outbox prepare minimal order-status events with stable IDs, bounded retry state, and an injected test transport. Production activation fails closed; no live sender, scheduler, receiver agreement, or observed delivery exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Live stock invalidation (G3-06)                                         | Implemented locally; production rollout pending                                                            | Effective committed inventory ledger changes publish a payload-free transaction-bound PostgreSQL NOTIFY; rollback, replay and no-op are silent. Existing authenticated SSE carries only `stock.changed`. Buyer/Admin active stock reads refetch with coalescing, foreground/online and 60-second safety refresh; Catalog Staff inventory reads are not invalidated. API data remains authoritative. PostgreSQL integration passed 1/1, backend notification/realtime 26/26, and shared stream/cache 16/16. Browser acceptance and production rollout remain pending. Evidence: `backend/app/modules/inventory/ledger_service.py`, `backend/app/platform/stock_invalidation_hooks.py`, `backend/app/modules/notifications/realtime.py`, `packages/shared/src/api/stock-invalidation.ts`, `packages/shared/src/hooks/useNotifications.ts`, `backend/tests/integration/test_internal_inventory_ledger.py`, `packages/shared/test/notification-realtime.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Staff low-stock threshold alerts (G3-07)                                | Partially verified — local candidate; production activation pending                                        | Migration 069 records threshold crossings in the inventory transaction and creates explicit-recipient in-app notifications after current role/permission revalidation. The dedicated Admin-only `inventory.alerts.manage` capability has no default grants; no recipients are selected by default. No email/SMS channel or Buyer preference was added; existing Buyer back-in-stock and order messages are unchanged. Focused evidence: Admin Vitest 42/42; backend low-stock unit tests 15/15; isolated PostgreSQL 147/147 including crossing, rollback, re-arm, deduplication, live-recipient authorization and physical returns; notification/realtime 26/26; shared stream/cache 16/16. The full local `test:ci` passed with 2,093 backend units, 1,499 PostgreSQL integration tests, 16 built-PWA checks and 214 browser tests (one opt-in browser case skipped); builds, bundle budgets, 82% changed-line coverage and `check:phase` passed. Authenticated 390px Chromium save/reload and denied-access journey passed in E2E (1/1). Recovery Point qualification, complete writer fencing, compatible fallback rehearsal and production activation remain blocked/unverified. Evidence: `backend/app/migrations/versions/069_staff_low_stock_alerts.py`, `backend/app/modules/inventory/low_stock_router.py`, `backend/app/modules/inventory/low_stock_service.py`, `backend/app/modules/notifications/low_stock_alerts.py`, `admin-frontend/src/components/dashboard/inventory/LowStockAlertsPanel.tsx`, `backend/tests/integration/test_internal_inventory_ledger.py` |
| Buyer back-in-stock alerts                                              | Implemented                                                                                                | Inventory-flagged Buyer subscriptions use `stock - reserved_stock`, one notice per explicitly armed subscription, row locking/worker processing, channel preferences, product notification destinations, and a Buyer catalog/detail UI; a preference/destination change that leaves no eligible channel records a sanitized skip without claiming notification success                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Portal feedback                                                         | Implemented                                                                                                | Authenticated Buyer `/api/v1/feedback` and Admin `/api/v1/admin/feedback` share Tailwind CSS 4-compatible, privacy-masked screenshot capture with bounded font/image readiness, cross-origin/background/media neutralization, and a safe all-image fallback; they submit multipart feedback with server-side identity snapshots, required redacted diagnostics bounded after canonical serialization, optional private screenshot artifacts, and one transactional `feedback-notification` outbox row whose email carries the redacted diagnostic JSON attachment. Super Admin `/api/v1/super-admin/feedback` provides bounded filters, detail review, combined status/internal-note updates, protected artifact downloads, sanitized audit events, and `feedbackId` deep links. The private bucket and worker enforce a maximum 14-day artifact retention window, while paginated orphan reconciliation remains bounded. See `docs/PORTAL_FEEDBACK.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Transactional email transport (UseSend production, Resend fallback)     | Implemented                                                                                                | FastAPI internal mail client + centralized `auth-service/src/mailer.ts`; UseSend JSON/Base64 delivery, approved sender enforcement, durable idempotency, and automatic Resend fallback selected by `MAIL_FALLBACK_PROVIDER`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Professional branded transactional templates                            | Implemented                                                                                                | 27 templates in `auth-service/src/templates.ts` (English/Sinhala/Tamil definitions), including claim and back-in-stock notifications, feedback notification, and distinct suspended and disabled account communication; official CID logo, responsive HTML/plain-text parity, contextual fallbacks, and no fabricated OTPs/links                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Email outbox for reliability                                            | Implemented                                                                                                | `backend/app/modules/notifications/outbox.py`; retry tracking, max 5 attempts (§11.2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| SMS outbox for Text.lk delivery                                         | Implemented                                                                                                | `backend/app/modules/notifications/sms_outbox.py`; durable queue with status/next-attempt/correlation tracking, flushed by the outbox worker (`modules/notifications/worker.py`); used by invoice links and promo broadcasts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Business audit trail                                                    | Implemented                                                                                                | `backend/app/platform/observability/audit.py` + append-only `audit_events` (§16), alongside `auth_audit_logs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Health endpoint                                                         | Implemented                                                                                                | Canonical backend and auth compatibility/liveness routes remain process-only; backend `/api/v1/health/ready` requires PostgreSQL and auth `/health/ready`, whose bounded DB/session-schema and EdDSA sign/verify checks drive Docker/Nginx/acceptance without creating users, sessions, or OTPs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Canonical API boundary                                                  | Implemented                                                                                                | FastAPI business routes and generated OpenAPI use `/api/v1`; Better Auth remains under `/api/auth`; see `docs/API.md` for the route contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Generated TypeScript API contracts                                      | Partial                                                                                                    | `docs/openapi.json` generates `packages/shared/src/api/generated.ts`; CI runs `bun run check:api-contract`; broader handwritten DTO replacement remains in progress                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Server-side identity synchronization                                    | Implemented                                                                                                | `auth-service/src/identity-sync.ts` reconciles verified Better Auth email/phone into buyer portal profiles idempotently; browser-side email reconciliation was removed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Curated Super Admin database operations                                 | Implemented                                                                                                | Fixed SQLAlchemy entity registry exposes bounded read-only operational records with allowlisted search/filter/sort fields, nested secret redaction, two-second PostgreSQL read-only transactions, query auditing, and links to existing validated management workflows; raw auth/session/OTP/JWK/idempotency tables and all hard deletes are excluded                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Super Admin live-log console                                            | Implemented                                                                                                | Service/level/text/time filtering, five-second incremental cursor polling, pause/resume, bounded deduplication, correlation tracing, structured metadata, and bounded redacted INFO-only JSON export over the Loki proxy API; the UI explains the fixed export level and reports no-match results without downloading an empty file                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Observability stack                                                     | Implemented                                                                                                | Production startup enables persistent Loki, Vector, and Grafana; ports remain loopback-only, Grafana requires an explicit password, and provisioned Loki/PostgreSQL dashboards cover order/auth/mail/pipeline/query health                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| End-to-end correlation and job lifecycle logging                        | Implemented                                                                                                | Nginx/auth-service/backend correlation propagation across HTTP hops plus domain-namespaced lifecycle actions recorded through `log_event` in background workflows (workers, reservation expiry, image enhancement): `email.outbox.process_started`/`process_completed`, `inventory.reservations.sweep_started`/`sweep_completed`, `media.asset.enhancement.completed`, `worker.started`, and `worker.shutdown_completed`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Pagination contract                                                     | Implemented                                                                                                | Endpoint-specific offset limits plus cursor-based Catalog V2; portal list pages cap buyer/Admin rows at 10 (§13.4)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| CSRF + cookie hardening                                                 | Implemented                                                                                                | State-changing Better Auth browser requests validate trusted origins; production cookies are `HttpOnly`, `Secure`, `SameSite=Lax`, and base-domain scoped (§5.3); auth responses record only safe path/status/correlation diagnostics                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Automated backups + restore drills                                      | Implemented (V1 control plane)                                                                             | Existing host jobs remain authoritative. The backup installer activates the controller with service-group socket access and binary Linux peer-credential validation. `alphatrade-recovery-controller.service` exposes sanitized health, paired Recovery Points, bounded job history, fixed backup operations, and metadata-only staged restore validation through the Super Admin portal. `scripts/record-recovery-point.py` pairs database/media checksums and verification metadata; live production cutover and rollback remain deliberately unavailable in V1 (§19) Archive success follows verified off-host uploads; media manifests inherit the configured shell values, and reference checks resolve configured CDN/direct-storage URL bases.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Hourly incremental Neon query mirror                                    | Implemented (explicit operator activation)                                                                 | Native PostgreSQL transaction-preserving catch-up into an isolated database; dedicated TLS/SCRAM accounts, current regional NAT allowlist, bounded WAL, approved per-endpoint catalog fingerprints, publication/FK checks and applied-LSN verification. Hourly UTC systemd scheduling and daily publisher refresh are separate from encrypted recovery archives; no DDL replication, sequence replication or automatic promotion. Operator procedure: `scripts/neon-mirror.py` and `docs/DEPLOYMENT.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Release Recovery Point recording                                        | Implemented                                                                                                | `infra/github-runners/deploy-commit` records one verified point per accepted release through `scripts/create-release-recovery-point.sh`. A point must match the deployed release SHA and carry both a database and a media manifest checksum. Heartbeat probes receive closed stdin so Docker cannot consume the remaining SSH release script. Failure leaves the healthy release active but fails the deployment step; procedure owned by `docs/DEPLOYMENT.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| PostgreSQL 18.7 runtime and major-upgrade safety                        | Implemented                                                                                                | Runtime/CI images are pinned to `postgres:18.7-alpine` by digest; PostgreSQL 18's `/var/lib/postgresql` mount is used. The test Compose file accepts a digest-pinned PostgreSQL 19 image for isolated qualification; production remains on PostgreSQL 18. §18 and `docs/PRODUCTION_DEPLOYMENT.md` require a verified logical restore into a fresh volume while retaining the PostgreSQL 16 rollback volume                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| PostgreSQL 18 production performance profile                            | Implemented                                                                                                | Four-worker AIO (the VPS blocks `io_uring`), 512 MB shared buffers within a 2 GB limit, SSD planner/I/O concurrency, compressed WAL, smoother checkpoints, lower autovacuum thresholds, data/WAL I/O timing, `pg_stat_statements`, and bounded per-worker FastAPI pools; fsync, full-page writes, synchronous commit, and checksums remain enabled                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Release testing gates                                                   | Implemented with evidence split                                                                            | Pull-request CI runs `bun run check:phase` plus fast unit/typecheck, documentation/API-contract, builds, and Compose validation. Push-to-main self-hosted GitHub Release Gate runs the same phase gate plus quality/build, coverage, PostgreSQL integration, and blocking E2E as independent blocking jobs; disposable Auth OTP integration uses Compose service DNS rather than runner-local ports; local `bun run test:ci` remains the comprehensive local gate. Scheduled/manual quarantine and restore verification remain warn-only gates                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Agent engineering gates                                                 | Implemented with evidence split                                                                            | Root-owned ESLint 10/Prettier 3.9.6, Ruff 0.17.2, gradual Pyright 1.1.413, standalone shared-package typecheck, and fixture-backed `check:agent`/`check:phase` gates are versioned in the repository and run on pull requests and Release Gate quality                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Migration compatibility and recovery gate                               | Implemented                                                                                                | `scripts/check_migration_safety.py` and `backend/app/migrations/safety-baseline.json` freeze revisions 001–045, require explicit metadata for later revisions, reject invalid graphs and destructive/opaque operations mislabeled safe, admit as automatic only declared `redundant_index_drops` that drop concurrently and are recreated by downgrade, and compare staged migrations with deployed source before production build or activation. High-risk declarations validate only for review and are always blocked from automatic CD; `backend/tests/test_migration_safety.py` covers safe, destructive, redundant-index, missing, historical-modification, graph, and deployment-order cases.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Immutable RustFS image identity                                         | Implemented                                                                                                | Base/production and disposable-test Compose use the production-observed RustFS `1.0.0-beta.12` repository digest; `scripts/check-compose-topology.py` rejects a floating reference or environment drift. Live inspection was read-only; disposable health, bucket initialization, object round-trip, storage tests, and operational restore drill provide change evidence.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Pinned build inputs                                                     | Implemented                                                                                                | Every Dockerfile `FROM` and pulled Compose image names an `@sha256` digest; `scripts/check-compose-topology.py` rejects floating references, tag-to-digest drift, and a production Nginx base default that differs from the Dockerfile. The backend installs only the universal hashed `backend/requirements.txt` lock with `--require-hashes`, `bun run lock:py` regenerates it, `backend/tests/test_python_dependency_lock.py` proves both locks are exact, hashed, and consistent, and the production validator rejects an unpinned `NGINX_BASE_IMAGE`. Images are still built on the production host until CI moves off it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Edge security headers                                                   | Implemented                                                                                                | `nginx/snippets/security-headers.conf` sends CSP, HSTS (`max-age=31536000`, portal hosts only), X-Frame-Options, nosniff, Referrer-Policy, and Permissions-Policy on every response, re-included in each location that sets its own `add_header`. Per-host maps in `nginx/nginx.conf` give the portals `script-src 'self'`, the API host `default-src 'none'`, the CDN a sandboxed policy, and only the Admin host camera access; the validator pins `RUSTFS_PUBLIC_URL` to the CSP image origin.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Read-only public CDN                                                    | Implemented                                                                                                | Both `cdn.${BASE_DOMAIN}` server blocks accept only GET/HEAD, drop client query strings before RustFS (so `?uploads`, `?acl`, and listing parameters never reach it), and return 404 for the bucket root; `test_runtime_foundation.py` enforces the structure.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| URL-authoritative portal navigation                                     | Implemented                                                                                                | Buyer, Admin, and Super Admin derive section, filter, search, and drawer state from the router location rather than mirrored component state; preserving updates use functional search-parameter setters, and no production code calls native History APIs or dispatches synthetic `PopStateEvent` instances. `scripts/check-navigation-architecture.mjs` enforces this statically across the four production roots, `scripts/check-navigation-requirements.mjs` proves coverage of the 40-entry `NAV-*` registry in `scripts/navigation-requirements.mjs`, `bun run test:navigation:unit` covers shared and per-portal navigation behavior, and `e2e/navigation-regressions.spec.ts` (`@navigation`) verifies it in the browser via `bun run test:e2e:navigation` in fast CI and `bun run test:e2e:navigation:cross-browser` in the daily `navigation-stability.yml` run                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Generated frontend transport ownership                                  | Implemented                                                                                                | Concrete response schemas are consumed directly or through explicit wire-to-view mappers; Admin and Buyer share the generated order-detail mapper; endpoint-level tests cover decimal serialization and optional/default normalization; `docs/architecture/FRONTEND_API_TRANSPORT_INVENTORY.md` records category A-E ownership and preserves handwritten models only for UI/file boundaries or explicit OpenAPI gaps.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Authenticated session/query-cache isolation                             | Implemented                                                                                                | `packages/shared/src/query/session-cache.ts` is the single cancellation-and-clear boundary used by `AuthContext` and terminal API 401 handling; token-generation fencing prevents stale refresh resurrection; shared regression tests cover failed logout, role elevation, and cancellation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Blocking E2E flake contract                                             | Implemented                                                                                                | `playwright.config.ts` uses native `failOnFlakyTests` for blocking suites, retry input is bounded, quarantine remains separate, and `scripts/run-e2e-stability.sh` runs the tagged critical journeys with zero retries on disposable services                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| AI-agent warning ratchet                                                | Implemented                                                                                                | `scripts/check-quality-ratchet.mjs` compares normalized ESLint/Pyright category/file snapshots with `scripts/quality-baseline.json`; errors, new pairs, and per-pair increases block `check:phase`, while the checked-in snapshot remains a ceiling so dependency-driven reductions do not create baseline-only release failures                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Conservative affected-test selection                                    | Implemented                                                                                                | `scripts/test-affected.mjs` maps changed paths to owning checks, selects full phase/release validation for shared/auth/schema/workflow/infrastructure/root changes and unknown paths, and never replaces the complete release gate                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Repository review ownership and release evidence                        | Implemented                                                                                                | `.github/CODEOWNERS`, `.github/PULL_REQUEST_TEMPLATE.md`, and `backend/tests/test_agent_modernization_contract.py` cover critical paths and require problem, test, contract, localization, rollback, and production-data evidence; remote branch protection remains external configuration                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Shared `BrandLogo` component                                            | Implemented                                                                                                | `packages/shared/src/components/common/BrandLogo.tsx`; SVG logo with `variant` prop ("white" or default); used across all auth screens and headers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Shared `Dialog` component                                               | Implemented                                                                                                | `packages/shared/src/components/common/Dialog.tsx`; accessible modal with kicker/title/close label; replaces ad-hoc product modal and buyer status `window.prompt`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Shared `ResponsiveTable` component                                      | Implemented                                                                                                | `packages/shared/src/components/common/ResponsiveTable.tsx`; type-safe columns, mobile card layout via `data-label`, empty/loading states                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Brand assets (logo PNGs)                                                | Implemented                                                                                                | `packages/shared/src/assets/atc-logo-transparent.png`, `atc-logo-white.png`; `assets.d.ts` for module resolution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Brand color rebrand (blue → red)                                        | Implemented                                                                                                | CSS variables `--brand-red: #ed1c24`, `--brand-red-dark`, `--brand-red-soft`, `--brand-black` in `theme.css` / `@theme`; hero, metric cards, charts, focus rings, active states, skip link, badges                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Favicon + theme-color                                                   | Implemented                                                                                                | Both `index.html` files: `theme-color` → `#ed1c24`, `<link rel="icon">` → `atc-logo-transparent.png`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Buyer status Dialog (replaces prompt)                                   | Implemented                                                                                                | `AdminDashboard.tsx` keeps invalid reasons in the dialog. It shows confirmed account changes, queued email/SMS and session cleanup separately. Unconfirmed or stale actions require a fresh Buyer read before retry.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Admin catalog filters                                                   | Implemented                                                                                                | `AdminDashboard.tsx`: server-backed 10-row pagination with URL-restorable search, category, stock, and active/archive filters; obsolete requests are aborted and stale results ignored                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Admin buyer status filter                                               | Implemented                                                                                                | `AdminDashboard.tsx`: server-backed 10-row pagination with URL-restorable search and active/pending/suspended/disabled/rejected filters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Admin mobile nav                                                        | Implemented                                                                                                | `AdminDashboard.tsx` + `AdminHeader.tsx`: hamburger `Menu` trigger, `.adminNavScrim` overlay, `.dashNav.show` slide-in; `onCloseNav` callback on section change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Admin portal UX refresh                                                 | Implemented                                                                                                | Shared `AdminAuthShell` for login, email OTP, reset, and access-denied states; branded responsive header with localized controls and profile/notification affordances; Admin Overview has truthful success/error freshness, action-first review links, explicit metric scopes, independent buyer activity loading, translated EN/TA/SI content, and responsive labeled recent-buyer cards                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Accessible responsive UI foundation                                     | Implemented                                                                                                | Shared dialog focus management, keyboard-visible focus, localized async states, semantic tables with mobile card rendering, 44px action targets, reduced-motion support, responsive search flow, safe-area handling, and trilingual responsive navigation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Shared password visibility control                                      | Implemented                                                                                                | `PasswordField` provides exact label association, localized Eye/EyeOff toggle state, 44px target, disabled-state parity, and pointer focus/caret preservation across Buyer, Admin, and Super Admin auth flows; covered by shared component and Playwright tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Buyer portal UX redesign                                                | Implemented                                                                                                | Buyer-only design tokens and responsive CSS preserve the Admin/Super Admin appearance while improving auth hierarchy, contrast, 44px controls, safe-area navigation, catalog skeletons, equal-height responsive product cards with aligned purchasing controls, cart review/removal, and dashboard data accessibility. URL-backed catalog search lives in the masthead; My orders remains available from the header or mobile navigation, while Overview and Favourites remain in the account menu. Buyer OTP entry is six segmented numeric fields with paste, keyboard navigation, auto-advance, disabled/error semantics, and screen-reader labels.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Daily maintenance observation loop                                      | Implemented as an operational runbook                                                                      | `docs/MAINTAINER_LOG_OPERATIONS.md` defines the 08:00 Asia/Colombo non-interactive sequence: read-only health/log observation, smallest scoped fix, focused/full validation, exact-commit deployment, post-deployment observation, and fail-safe stop rules when credentials or checks are unavailable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| URL-synchronized portal navigation and filters                          | Implemented                                                                                                | Admin and buyer SPA query state for sections, search, filters, sorting, stock state, and order pagination                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Super Admin OTP elevation flow                                          | Implemented                                                                                                | 6-digit email OTP, HMAC-SHA256 hashed, 5-min challenge expiry, 5 attempts, 60s cooldown, and seven-day session elevation for reads; privileged mutations additionally require a fresh 15-minute step-up timestamp; JWT includes elevation start/end. The responsive verification card provides explicit delivery state, masked destination, associated numeric input, auto-focus, inline recovery, localized loading/error feedback, 44px actions, expiry guidance, and session-security context.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Super Admin backend endpoints                                           | Implemented                                                                                                | Complete user lifecycle/bulk operations, eligible-order listing and transactional override, allowlisted database inspection, redacted Loki query/export, settings, filtered formula-safe audit export, independent health probes, and locked outbox retry; mutations use `RecentSuperAdmin`, reason and typed confirmation; migration `010_super_admin_history_role` permits the full role name in order history                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| AI product-image enhancement                                            | Implemented                                                                                                | Existing product-image workflow and Media Gallery queue in `backend/app/modules/media/media_enhancement.py`: manual queueing, server-side provider routing for Gemini, Microsoft Foundry MAI, and OpenAI GPT Image, bounded inputs, optional Gemini Batch, durable provider polling, approved-only activation, Admin review, and Super Admin reprocessing/settings/health. Super Admin selects from the credential-safe provider registry; new jobs persist the chosen model. Microsoft Foundry MAI Image 2.7 (Preview) is optional in Super Admin Settings as deployment alias `mai-image-2-7`; default remains `mai-image-2-6-flash`. MAI uses synchronous edits and one-request-per-minute throttling. MAI 2.6 Flash (Preview, without an SLA) and 2.5 Flash use PNG normalization; 2.5 remains selectable. OpenAI GPT Image 2.6 Sunburst and Flare are optional synchronous edit models and require server-side `OPENAI_API_KEY`; neither changes the active model automatically. See [Microsoft Foundry MAI image guidance](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/how-to/use-foundry-models-mai-image). API keys remain deployment-only, optional Entra ID uses `DefaultAzureCredential`, and providers use the registry plus bounded adapters.                                                                                                                                                                                                                                                                                                  |
| Super Admin AI enhancement usage reporting                              | Implemented                                                                                                | `GET /api/v1/super-admin/image-enhancements/usage` combines product-image and Media Gallery queue history with bounded inclusive date filters and audit logging; `super-admin-frontend/src/components/ImageEnhancementUsagePanel.tsx` provides month/date-range filters, totals, provider-attempt counts, status metrics, and an accessible daily activity chart                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Super Admin image enhancement provenance audit                          | Implemented                                                                                                | Product and Media Gallery jobs persist the selected model/provider before execution; provider adapters record request-boundary evidence and bounded response model echoes; contradictory provider/model evidence is rejected and shown as mismatch; legacy rows remain unverified. `GET /api/v1/super-admin/image-enhancements/audit` is bounded, audited, and metadata-only; `super-admin-frontend/src/components/ImageEnhancementAuditPanel.tsx` provides per-image original/candidate previews, requested/executed/provider model fields, verification status, evidence methods, filters, and pagination; failed rows with retained diagnostics open those bounded HTTP-status and provider-code details by default                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Super Admin Communication usage reporting                               | Implemented                                                                                                | `GET /api/v1/super-admin/communications/usage` is compatibility-backed by the provider-accepted `communication_delivery_events` ledger; custom inclusive date range or month filtering remains supported; `super-admin-frontend/src/components/CommunicationUsagePanel.tsx` provides date range and month filters, provider-accepted email, SMS, and total metrics (provider acceptance does not confirm recipient delivery), and responsive layout                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Super Admin mail transaction log                                        | Implemented                                                                                                | Signed useSend events are stored idempotently in `mail_transaction_events`; sensitive bodies, OTPs, attachments, secrets, tracking IPs, user agents, and click-query parameters are excluded; exact/prefix correlation search is available and retention cleanup is worker-owned with one transaction per bounded batch; `super-admin-frontend/src/components/MailTransactionsPanel.tsx` provides event counters, search, event filtering, pagination, and failure/bounce detail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Super Admin cockpit overview                                            | Implemented                                                                                                | `GET /api/v1/super-admin/cockpit/summary` is a protected, bounded reporting read model with strict UTC periods, commercial-order exclusions, period-scoped order average, authoritative buyer registration timestamps, inventory-flag awareness, queue/health/security signals, bounded Loki observations, merged business/auth activity, and sanitized activity; reporting depends on feature public facades only; `super-admin-frontend/src/components/cockpit/` provides an English-only compact Overview with severity-ordered attention, five current queue states, four selected-period business metrics, five closed reporting detail disclosures, read-only URL-backed queue diagnostics, honest dependency/Loki states, bounded meaningful activity, and native filter-aware links; same-key refresh retains the last successful summary while preserving existing route, authorization, and support contracts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Super Admin frontend (dedicated SPA)                                    | Implemented                                                                                                | English-only operator UI; login/recovery → role check → automatic email OTP elevation without showing the destination → cockpit sections for Overview, Users, Orders, Database, Logs, Audit, Image enhancement, Communications, Settings, Health, and Backup & Recovery; curated record inspection, live-log monitoring, role/status filters, lifecycle controls, staged recovery-point validation, impact confirmation, exports, and diagnostics; Backup & Recovery shows quarantine as Active, Clear only from an explicit boolean, or Unknown when unavailable, and labels cached health as last known after refresh failure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Scoped storage maintenance and alerts                                   | Implemented                                                                                                | Per-job CI Compose isolation and always-run teardown now fully prune the job's isolated Docker daemon when idle; concurrent work is fenced. Successful Production CD runs best-effort post-health cleanup for the VPS's dedicated CI daemon, one source rollback snapshot, exited `ckc` one-shot helpers, and unreferenced dangling `ckc` images. The daily fallback retains stale-workload recovery, 24-hour aging, and a 10 GiB BuildKit floor; 15-minute root-disk/CI-cache health metadata and transition/recovery email alerts remain visible in Backup & Recovery. No global host Docker prune or L4L access.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Super Admin nginx routing                                               | Implemented                                                                                                | `superadmin.<BASE_DOMAIN>` server blocks generated from `nginx/nginx.conf` (HTTP + HTTPS), `snippets/super-admin-static.conf` serving `/usr/share/nginx/super-admin/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Base-domain portability                                                 | Implemented                                                                                                | Runtime hostnames are generated from `BASE_DOMAIN`; `packages/shared/src/portal-urls.ts` derives Buyer/Admin/Super Admin links from build-time `VITE_BASE_DOMAIN` and local Vite ports; no production base domain is embedded in executable source or Nginx configuration                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Public buyer SEO and crawl controls                                     | Implemented                                                                                                | Buyer entry metadata includes a descriptive title, description, canonical URL, social preview tags, and Organization/WebSite structured data; the root Nginx host serves a domain-aware `robots.txt` and one-URL sitemap, while Admin and Super Admin hosts return `noindex` metadata and disallow crawling                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Public buyer landing page                                               | Implemented                                                                                                | Public buyer entry now explains the portal purpose, objectives, features, account flow, and access controls in English, Tamil, and Sinhala; native links lead to sign-in or buyer registration while authenticated portal routes remain private                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Super Admin docker-compose service                                      | Implemented                                                                                                | `super-admin-frontend` service in `docker-compose.prod.yml` (build + static serve), exposed via nginx                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Runtime system settings                                                 | Implemented                                                                                                | `system_settings` table; `backend/app/modules/administration/runtime_settings.py` (`SETTING_DEFAULTS`, `SETTING_VALIDATORS`, `get_values`); `GET/PATCH /api/v1/super-admin/settings` for buyer maintenance, inventory, outbox, idempotency TTL, and promo banner settings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Admin-managed business content                                          | Implemented with reviewed banner workflow                                                                  | `business_content_router.py` and `runtime_settings.py` own audited non-banner copy and its safe public projection; migration 072 routes banner publication through immutable, independently approved promotion revisions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Product promotion, campaign approval, and banner scheduling**         | Implemented locally; controlled release pending                                                            | Migration 072 adds immutable product-derived revisions, independent approve/reject/revoke decisions, revision-bound preview and campaign dispatch, retry identity, scheduled half-open banner windows, overlap protection, cache expiry, and legacy banner/job shutdown. Manual share/copy/WhatsApp uses the selected caption and a revision-specific link; no external publisher credentials are assumed. Isolated PostgreSQL and browser checks passed; controlled rollout remains pending.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Marketing Hub experience upgrade (MH-00–MH-VERIFY)                      | Local candidate; full acceptance open                                                                      | Quick Publish is the default and sole Facebook composer. It suggests three editable captions and supports an optional action note, public price with unit or offer. Publication needs explicit confirmation. Page checks and history guide recovery. Duration presets apply to approved website banners only. See the UI feedback register for local tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Consented promotion attribution                                         | In progress locally; rollout and end-to-end acceptance pending                                             | Migration 074 and the analytics module record eligible, account-consented observations and best-effort registration/order attribution with rolling 30-day aggregate reporting and withdrawal deletion. Buyer consent UI and complete end-to-end verification remain in progress; external Meta insights are separate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Buyer order-update channel preferences                                  | Implemented locally; controlled release pending                                                            | Migration 071 adds optional in-app/email/SMS choices, enabled by default to preserve delivery; order lifecycle honors them while approval/invoice SMS remains separate. Browser Push remains externally gated.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Internal task overdue view, comments, and reminders                     | Implemented locally; controlled release pending                                                            | Migration 070 adds a URL-owned overdue filter, bounded append-only task comments, and default-off one-shot in-app reminders that recheck current task access.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Auth-service internal admin endpoints                                   | Implemented                                                                                                | Single and batch session revocation plus MFA/password reset; guarded by `x-internal-auth-admin-token`; bulk changes use one atomic auth-service operation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Super Admin seed profiles                                               | Implemented                                                                                                | `SEED_SUPER_ADMIN_EMAIL`, `SEED_SUPER_ADMIN_PASSWORD`, `SEED_SUPER_ADMIN_NAME`, `SEED_SUPER_ADMIN_BUSINESS` in `.env.example`; seed scripts create super-admin identity                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| JWT extended payload (Super Admin elevation)                            | Implemented                                                                                                | `auth-service/src/auth-factory.ts` adds `super_admin_elevated`, `super_admin_elevated_at`, and `super_admin_elevated_until` from the session verification timestamp                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Permissions: SuperAdmin dependencies                                    | Implemented                                                                                                | `require_super_admin` enforces active role + seven-day session elevation; `require_recent_super_admin` requires the separate 15-minute step-up window for mutations; Admin endpoints accept elevated Super Admin as a superset                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Focused ownership boundaries for architecture hotspots                  | Implemented                                                                                                | `backend/app/modules/administration/communications_router.py` owns Super Admin communication-usage and mail-transaction reads while `audit_log_access.py` provides their shared audit query; `PrivilegedActionDialogs.tsx` owns privileged confirmation/reprocessing dialogs; `adminDashboardQuery.ts` owns Admin URL-state parsing/serialization; `packages/shared/src/i18n/translations.ts` owns static dictionaries while `i18n.tsx` retains provider, formatting, interpolation, and fallback behavior. Existing route paths, query semantics, UI flows, and the public i18n API remain unchanged and are characterized by focused tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

| Contextual Recovery Guidance (local candidate, 2026-11-25) | Partially verified — local; not deployed | Shared localized guidance is used for the selling-unit inventory blocker, stock-rejected checkout, product edit conflicts, category dependencies, and permission-gated recovery links. Existing exact retry, approval, inventory and server guards remain authoritative. Focused evidence and unresolved acceptance are in [UI feedback coverage](./UI_FEEDBACK_COVERAGE.md#contextual-recovery-guidance--2026-11-25). |

---

## 23. System Architecture

### 23.1 Component overview

Single-server Docker Compose deployment (`docker-compose.prod.yml`) behind Nginx TLS termination.

The Super Admin MCP server is an authenticated capability of `auth-service`, not
a separate service or database access layer. It serves Streamable HTTP at
`/api/auth/mcp`, issues and revokes personal credentials at
`/api/auth/mcp-access`, and provides a local STDIO bridge to the same remote
endpoint. Its explicit operation registry and audit boundary are in
`auth-service/src/mcp/`; configuration is owned by the Super Admin portal.

| Component                  | Technology                                                            | Role                                                                                                                                                                                                                                                                                                                                                                                                                     | Source                                                                 |
| -------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| **nginx**                  | Nginx 1.27-alpine                                                     | Cloudflare Origin CA origin TLS, static SPA hosting (buyer + admin + super-admin roots), auth-service and FastAPI reverse proxies, CDN proxy, caching                                                                                                                                                                                                                                                                    | `nginx/nginx.conf`, `nginx/snippets/`, `nginx/ssl/`                    |
| **buyers-frontend**        | React 19 + Vite + TypeScript                                          | Buyer portal SPA (catalog, cart, buyer dashboard); trilingual (en/si/ta)                                                                                                                                                                                                                                                                                                                                                 | `buyers-frontend/src/`                                                 |
| **admin-frontend**         | React 19 + Vite + Vitest + TypeScript                                 | Admin Console SPA (orders, buyers, catalog management, KPI overview); served at `admin.${BASE_DOMAIN}`; unit-tested with Vitest                                                                                                                                                                                                                                                                                          | `admin-frontend/src/`                                                  |
| **super-admin-frontend**   | React 19 + Vite + TypeScript                                          | Super Admin portal SPA (users, bulk actions, order overrides, curated database records, live logs, settings, audit, image operations, and health); served at `superadmin.${BASE_DOMAIN}`; email-OTP elevation required                                                                                                                                                                                                   | `super-admin-frontend/src/`                                            |
| **packages/shared**        | TypeScript source package (`@alphatrade/shared`)                      | Shared auth client/token manager, API client, types, i18n dictionary, common UI (BrandLogo, Dialog, ResponsiveTable, Toast, NotificationMenu, ProfileModal, Pagination, IconButton, Tooltip), brand assets (logo PNGs), globals stylesheet; consumed by all three SPAs via pnpm `workspace:*`. Subpath exports (`./auth`, `./api`, `./i18n`, `./types`, `./styles`) keep auth-client init out of i18n/types-only imports | `packages/shared/src/`                                                 |
| **RecoveryGuidance**       | React presentational component                                        | Localized recovery title, ordered steps, safe request reference and owner-supplied permission-aware actions; it performs no API work                                                                                                                                                                                                                                                                                     | `packages/shared/src/components/common/RecoveryGuidance.tsx`           |
| **auth-service**           | Hono + Better Auth (TypeScript)                                       | Authentication authority: sign-in/up, email verification, password reset, Admin/Super Admin email OTP, compatibility TOTP data, EdDSA JWT issuance via JWKS, internal admin endpoints (session revocation, MFA reset, password reset), and centralized branded mail                                                                                                                                                      | `auth-service/src/`                                                    |
| **app**                    | FastAPI + async SQLAlchemy 2 + asyncpg                                | Business API: onboarding, catalog, orders, admin operations, notifications, audit, and **super-admin operations** (users, database/log inspection, overrides, settings, audit, and health)                                                                                                                                                                                                                               | `backend/app/`                                                         |
| **db**                     | PostgreSQL 18.7                                                       | Shared database; Better Auth tables and portal tables coexist with distinct ownership (§14); includes `auth_super_admin_challenges` and `system_settings`                                                                                                                                                                                                                                                                | `backend/app/migrations/`                                              |
| **migrate / auth-migrate** | Alembic / Better Auth migrate                                         | One-shot migration jobs that run before `app` / `auth-service` start; auth migration backfills legacy credential identity around the version-matched schema CLI and keeps the issuer column nullable for Better Auth 1.7.3+                                                                                                                                                                                              | `docker-compose.prod.yml`                                              |
| **TLS tooling**            | Cloudflare Origin CA in production; certbot for reference deployments | Edge-to-origin certificate management; optional ACME issuance/renewal                                                                                                                                                                                                                                                                                                                                                    | Cloudflare dashboard; `scripts/issue-cert.sh`, `scripts/renew-cert.sh` |

### 23.2 Backend internal structure (`backend/app/`)

Feature-owned modules with a shared platform layer; routers stay thin and delegate business logic to their module:

```
main.py (FastAPI app, router registration, health endpoints, notification LISTEN/SSE lifespan listener)
  ├── model_registry.py       explicit SQLAlchemy model discovery
  ├── runtime_smoke.py        build-time runtime import smoke check
  ├── worker.py               fourteen supervised loops plus a group-scoped heartbeat, partitioned by WORKER_GROUP
  ├── modules/                 feature-owned business logic (one package per domain)
  │     ├── administration/    router.py (super-admin), business_content_router.py, communications_router.py, system_logs_router.py, recovery_router.py + recovery.py, database_inspector.py, runtime_settings.py, campaigns.py + campaign_models.py, audit_log_access.py, content_schemas.py, schemas.py, public.py, worker.py
  │     ├── analytics/         privacy-safe catalog event ingestion plus bounded retention worker
  │     ├── buyers/            users_router.py, onboarding_router.py, admin_router.py (approve/suspend/reject), lifecycle.py, schemas.py
  │     ├── catalog/           products_router.py (catalog + admin CRUD + categories), router.py (legacy bulk sync), uploads_router.py, image_enhancement.py, image_variants.py, service.py, uploads.py, worker.py
  │     ├── feedback/          authenticated submissions, private artifacts, review, paginated cleanup worker
  │     ├── inventory/         services.py (feature-flagged stock checks/reservations)
  │     ├── media/             router.py (media library CRUD/upload/enhance/sync), media_enhancement.py, worker.py
  │     ├── notifications/     router.py, realtime.py (LISTEN/SSE delivery), service.py, outbox.py (email + SMS outbox), localization.py, mail_transaction_cleanup.py, image_enhancement_ready.py, webhook_router.py + usesend_webhook.py + webhook_schemas.py (signed provider events), sms_outbox.py, email_outbox.py, models.py, schemas.py, public.py, worker.py
  │     ├── orders/            router.py (submit/list/detail/cancel/invoice), admin_router.py (approve/reject/alter/status/items/shipment), detail.py (shared detail builder), state_machine.py, lifecycle.py, invoice_generator.py, invoice_tokens.py, invoice_cleanup.py, reservation_expiry.py, override.py, models.py, schemas.py, public.py, worker.py
  │     └── reporting/         portal_router.py (buyer read model), cockpit_router.py + cockpit_service.py (Super Admin read model), models.py (RetentionSnapshot), schemas.py, public.py
  ├── platform/                cross-cutting infrastructure shared by all modules
  │     ├── auth/              identity.py (AuthenticatedUser), dependencies.py, access.py (roles/guards), admin_client.py (AuthAuditLog/invoke), jwt_verifier.py (EdDSA/JWKS), jwks_cache.py
  │     ├── http/              health.py, middleware.py (request context and HTTP middleware), exceptions.py, client.py
  │     ├── database/          database.py, pagination.py
  │     ├── cache/             bounded in-process caching helpers
  │     ├── concurrency/       CPU executor and concurrency limits
  │     ├── email/             service.py (internal mail client)
  │     ├── sms/               service.py (Text.lk client)
  │     ├── storage/           object_storage.py (RustFS / S3 operations), image_processing.py (provider routing and WebP processing), image_provenance.py, gemini_image.py, mai_image.py, openai_image.py
  │     ├── observability/     audit.py (AuditEvent & audit logging), observability.py, redaction.py, worker_heartbeat.py
  │     ├── settings/          runtime_values.py (dynamic-value projection), config.py (validated/static settings), secrets.py
  │     ├── google_genai.py    Gemini SDK re-export boundary
  │     ├── notification_hooks.py  registered in-app notification writer/notifier hooks
  │     └── queueing.py        shared queue-claim helpers
  └── migrations/              Alembic head 080_buyer_optional_names
                              (050 three-level category hierarchy; 051 optional product-category assignments; 033 canonical catalog categories and product reassignment; 031 useSend mail transaction event ledger; 030 Buyer status context/check + invoice version/revocation; 025 core catalog/order/outbox checks; 024 provider-accepted communication ledger; 023 stock visibility, order-item adjustments, and pg_trgm search; 022 buyer billing address;
                               021 invoices + SMS outbox;
                               014 optimistic locking; 013 staged uploads;
                               012 pg_stat_statements; 020 media library)
```

Configuration is centralized in `platform/settings/config.py` (feature flags:
`enable_inventory`, `idempotency_ttl_hours`, `reservation_expiry_days`, `outbox_flush_*`) and
runtime-editable values in `modules/administration/runtime_settings.py` (`SETTING_DEFAULTS`).

### 23.3 Authenticated request flow

1. Browser holds a Better Auth session; `packages/shared/src/auth/token-manager.ts` exchanges it for an EdDSA access token (`auth-service`).
2. `packages/shared/src/api/client.ts` attaches `Authorization: Bearer <token>` to protected business calls resolved under the canonical `/api/v1` boundary.
3. Nginx routes `/api/v1/*` to FastAPI. `platform/auth/jwt_verifier.py`
   validates signature (JWKS cached by `jwks_cache.py`), `kid`, `iss`, `aud`,
   and `exp`.
4. `dependencies.get_current_portal_user` maps the token `sub` to a
   `portal_users` row; `platform/auth/access.py` enforces live account status,
   role, and the Admin session-verification claim on every protected request.
   For `/api/v1/super-admin/*` routes, the `SuperAdmin`
   dependency additionally requires the `super_admin_elevated` JWT claim and
   checks that the elevation timestamp is within seven days. Mutation routes
   also require a `super_admin_elevated_at` timestamp within 15 minutes.
5. Router runs business logic through the owning module's services, appends audit/notification/outbox rows in the same transaction, then commits.

### 23.4 Order submission flow (`POST /api/v1/orders`)

```
optional Idempotency-Key lookup (replay / conflict / foreign-key checks)
  → lock products ORDER BY id FOR UPDATE (deadlock-safe, §7.3)
  → per-line validation: active, MOQ, increment, max, available stock (inventory-enabled only)
  → price-change warnings; Decimal totals
  → reserve stock (inventory-enabled only)
  → write Order + OrderItems (immutable snapshots) + OrderStatusHistory(submitted)
  → when supplied, store IdempotencyKey (race → rollback → replay)
  → Notification + AuditEvent + EmailOutbox (order-confirmation)
  → commit
```

Admin, Buyer, Super Admin, and worker status changes delegate to
`modules/orders/lifecycle.py`. The pure `state_machine.py` validates policy;
the lifecycle service applies inventory, exactly one history/audit/notification,
durable email/SMS, and versioned invoice issuance/revocation. Item alteration is
submitted-only and keeps its separate adjustment audit without creating a fake
status transition. Approval freezes commercial lines; post-approval shipment
variance uses fulfilment quantities.

### 23.5 Email flow

Authentication emails (verification, reset, Admin OTP, and Super Admin OTP) are
sent directly by `auth-service/src/mailer.ts`. Business emails are written to
`email_outbox` in the business transaction and delivered best-effort by
`modules/notifications/outbox.py` through `platform/email/service.py` and the
authenticated auth-service mail endpoint; Text.lk SMS messages are queued in
`sms_outbox` and flushed by the same worker. After provider acceptance, the
auth-service tracker writes the metadata-only `communication_delivery_events`
ledger using a unique outbox delivery key (native auth sends use a generated
key). The centralized mailer selects the
UseSend HTTPS API in production or the supported Resend fallback;
embeds the official logo by CID, and renders the shared professional HTML and
plain-text templates. Failures stay `pending` and retry up to five attempts, so
provider outages do not break ordering.

### 23.6 Data ownership

- **Better Auth** owns `user`, `session`, `account`, `verification`, `twoFactor*`, `jwks`, `auth_audit_logs`, `auth_super_admin_challenges` (managed by auth-service migrations).
- **FastAPI** owns `portal_users`, `products`, `product_categories`, `orders`,
  `order_items`, `order_item_adjustments`, `order_status_history`,
  `idempotency_keys`, `notifications`, `email_outbox`, `sms_outbox`,
  `communication_delivery_events`, `media_assets`, `media_asset_jobs`,
  `audit_events`, `retention_snapshots`, `stock_adjustments`, `inventory_locations`,
  `inventory_balances`, `inventory_commands`, `stock_movements`,
  `reservation_allocations`, `stock_adjustment_requests`,
  `stock_adjustment_request_lines`, `inventory_counts`, `inventory_count_lines`,
  `physical_returns`, `physical_return_lines`, `return_receipts`, `return_receipt_lines`,
  `return_dispositions`, `return_operations`, `customer_categories`,
  `buyer_price_categories`, `pricing_revision`, `pricing_operations`,
  `meta_facebook_publication_attempts`, and
  `system_settings`, `mail_transaction_events`, `derived_asset_cleanup_jobs`,
  and `worker_heartbeats`, `order_webhook_outbox` (managed by Alembic; current head
  `080_buyer_optional_names`).
- Cross-service joins are by `portal_users.auth_user_id → user.id`; the FastAPI app never writes to Better Auth tables.

---

## 24. Codebase Navigation Guide

Buyer entry follows `productIntent.ts`, `LoginScreen.tsx`, automatic
`ProfileSetupScreen.tsx` and `AccountStatusScreen.tsx`. Approved buyers review
`DeliveryForm.tsx` in `CartDrawer.tsx`. The order router locks the buyer after replay
lookup and snapshots delivery independently of optional profile saving.

**Product referrals.** In Buyer, open `/?product=123&source=facebook`, register
or sign in, then verify the mobile number if required. Admin → Buyer management
is the approval surface. Use Check approval status to reopen the product, then
Cart → Submit order → Delivery address (if missing) → Review your order.
`buyers-frontend/src/productIntent.ts` owns safe returns. `AccountStatusScreen`
owns the pending preview. `DeliveryForm` and `CartDrawer` own delivery review.
`backend/app/modules/orders/router.py` validates and snapshots the final order.

Buyer → Filters places availability before the mobile category list.
**Show products** returns focus to the results. Removing the category chip
keeps the product search and other filters (`CatalogSidebar`, `CatalogView`).

Expanded Admin and Super Admin menus with more than five destinations offer
**Find a section**. Type words in any order and press Enter for one match.
Escape clears the search first. The next Escape closes the mobile drawer.
`NavigationSearch` only filters the destinations supplied by each portal.

Admin → Marketing Hub shows the current section beside **All tools** on
smaller screens. Open it for the same links as the desktop grid.
`BusinessContentSection` keeps the current tab in the URL. `ActionReason`
presents the optional note without changing independent approval or send
confirmation. Website content changes still require their separate reason.

Admin → Marketing Hub → WhatsApp uses `WhatsAppConnectionPanel.tsx` for provider checks and `WhatsAppCampaignPanel.tsx` for reviewed audiences and cancellation. The campaign routes are in `administration/business_content_router.py`. The worker uses `whatsapp/campaigns.py`, `dispatch.py` and `order_updates.py` under `backend/app/modules/`.

Buyer category artwork lives in `components/catalog/CategoryIcon.tsx` and
is used by the discovery tiles, category menu and filter list.

Facebook connection monitoring lives in `facebook_monitor.py` and
`facebook_token_inspection.py` under the administration module.
Super Admin → System settings → Facebook Page connections opens the
read-only monitor and links to Admin → Marketing Hub → Connections.

Super Admin → System settings → WhatsApp ordering opens
[WhatsAppSettingsPanel](../super-admin-frontend/src/components/WhatsAppSettingsPanel.tsx).
The [fixed Super Admin routes](../backend/app/modules/whatsapp/control_router.py)
and [channel controls](../backend/app/modules/whatsapp/control.py) enforce
current authority, configuration versions, delivery evidence and expiry.

For the Buyer storefront, start at `App.tsx` and `components/layout/Header.tsx` for masthead search, then `components/catalog/CatalogView.tsx` for URL-backed browse state and `CatalogDiscovery.tsx` for offer and category previews. `CatalogHero.tsx` shows the active campaign, wholesale introduction and image-backed featured results. Only the displayed campaign can record an impression. `CatalogMenu.tsx` and the mobile shortcuts use the existing category selection. The masthead brings search onto the primary row at 768px. Offers, categories, cards and cart thumbnails reuse `CatalogProductImage.tsx`. `MobileTabBar.tsx` opens the existing filter drawer and links to the Buyer overview. Privacy stays available in the utility strip and account menu. `ProductDetailDrawer.tsx` and `CartDrawer.tsx` use split views on wide screens and stack on phones. Checkout still requires the reviewed quote and explicit confirmation.

The Admin Marketing Hub has a WhatsApp tab at `section=business-content&marketingTab=whatsapp` for authorized staff. Buyer link and consent controls appear in the Buyer profile after linking. See the [implementation register](./WHATSAPP_COMMERCE.md) for current gate evidence and outstanding work.

WhatsApp review evidence stays in the [channel models](../backend/app/modules/whatsapp/models.py).
The [079 migration](../backend/app/migrations/versions/079_whatsapp_completion.py) retains
the twelve original tables; the [PostgreSQL tests](../backend/tests/integration/test_whatsapp_completion_migration.py)
exercise the constraints and retained order/send receipts.

Super Admin directory, order, audit, settings and health read feedback is owned by `super-admin-frontend/src/App.tsx`; query definitions remain in `super-admin-frontend/src/hooks/useSuperAdminData.ts`. The UI distinguishes empty success, labeled stale data and access denial; settings edits are withheld until required values are present. Focused regressions live in `super-admin-frontend/src/test/App.test.tsx`.

Backup & Recovery quarantine and health freshness are owned by
`super-admin-frontend/src/components/RecoveryPanel.tsx`;
`super-admin-frontend/src/test/RecoveryPanel.test.tsx` covers explicit, missing,
loading and stale-summary states. Recovery actions preserve returned job IDs and
states; ambiguous responses trigger a read-only job-history refresh and keep all
recovery writes blocked after dialog closure until the operator reviews the jobs
and acknowledges. Reason and confirmation validation point to their controls,
and a missing job state renders Unknown. A missing quarantine flag is Unknown,
never Clear.

Admin Sales report filters and CSV feedback are owned by `sales/SalesSection.tsx`
and `useSalesData.ts`. The reporting API and export limits are documented in
[Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md#controlled-csv-export).
`TargetsTab.tsx`, `SalesAttributionPanel.tsx` and `SalesAdjustmentsPanel.tsx`
own their mutation feedback and use the shared sales command state.

OTP send/verify feedback and cooldown ownership: `packages/shared/src/auth/otp-feedback.ts`, `packages/shared/src/api/request-error.ts`, and `packages/shared/src/auth/auth-client.ts`; Buyer consumers are `buyers-frontend/src/components/auth/LoginScreen.tsx`, `PhoneEnrollmentScreen.tsx`, and `packages/shared/src/components/common/ProfileModal.tsx`; Admin and Super Admin use `admin-frontend/src/components/auth/AdminEmailOtpScreen.tsx` and the email OTP gate in `super-admin-frontend/src/App.tsx`. The auth service returns the one-minute resend interval and a `Retry-After` header on throttling. Localized UI states never render raw provider errors or claim delivery based only on request acceptance.

Auth identity hydration and its stale-request fence are owned by
`packages/shared/src/contexts/AuthContext.tsx`; session, token, and support
boundaries are in `packages/shared/src/auth/`. Deterministic request-order,
principal-switch, and unmount regressions are in
`packages/shared/test/session-boundary.test.tsx`.

Reviewed low-stock threshold batches use
`backend/app/modules/catalog/bulk_edit_schemas.py`, `import_service.py`, and
`products_router.py`, with the Admin control in
`admin-frontend/src/components/dashboard/catalog/CatalogBulkEditDialog.tsx`.

Promotion sign-out boundary: `e2e/campaign-confirmation.spec.ts` uses the actual
auth endpoint and subsequent backend consent calls; supporting session-lock and
no-effect cases remain in `backend/tests/integration/test_promotion_attribution.py`.

Release evidence navigation (3 November 2026): the current dated section in
[Implementation checklist](./IMPLEMENTATION-CHECKLIST.md#current-release-and-remaining-acceptance--3-november-2026)
records production application `6349fcf511b4`, schema 074, exact local full-CI
results, live smoke and remaining acceptance. Follow that record instead of
historical local-candidate labels below. Deployment does not enable inventory
or complete external provider, restore or real-device acceptance.

Recovery rehearsal measurement (§22/§24 supplement; local, not activated):
`scripts/recovery-forward-probe-058-to-074.py` measures intentional legacy
campaign changes and consent/deletion behavior; the runtime runner emits bounded
artifacts checked by `scripts/recovery_release_plan.py`. These plan/image-bound
synthetic checks do not authorize activation, qualify a receipt or establish
production fallback compatibility.
The runtime runner can also inspect all three original activation records
against the review plan and reject changed record bytes or pre-change images.
It does not authenticate their host provenance or enable continuation.
After the 074 probes, the runtime runner measures that only its owned disposable
database remains running, at schema 074 with no other database clients. This
check covers local rehearsal cleanup and does not qualify the live writer fence.
The runtime runner's optional `--service-domain` startup probe boots each
review-plan-bound backend/auth/nginx set with disposable storage, executes each
set's auth migration and storage initializer, checks readiness and portal assets,
and requires advancing heartbeats without restarts from notification, media and
maintenance workers. Authenticated workflows and live production acceptance
remain separate. `--receipt-directory` retains complete isolated 074 outputs
validated against the bound plan. The root operator requires this evidence,
exact candidate verification and its protected continuation/live-fence checks.
The guarded operator's `migrate_074_revisions` path commits one reviewed revision
at a time and records schema, product-ID and fence checkpoints under a single
maintenance window. An isolated receipt does not authorize production activation.
The optional `--evidence-directory` retains the original synthetic 069 receipt,
verbatim artifacts and raw 074 security observations in a new private directory.
A checksum manifest is written last; this bundle does not authorize activation.

The shared password visibility control preserves pointer selection without
reclaiming focus after a user moves to the keyboard toggle.

Catalog import and bulk review are owned by `backend/app/modules/catalog/import_router.py`, `import_service.py`, `import_parser.py`, `bulk_edit_schemas.py` and `import_plan_store.py`; inventory openings and proposal validation remain owned by `backend/app/modules/inventory/product_initialization.py` and `adjustment_service.py`. The Admin entry points and dialogs live in `admin-frontend/src/components/dashboard/CatalogSection.tsx` and `catalog/`, with API calls in `admin-frontend/src/api/catalogImports.ts` and session-scoped reviewed-plan recovery in `catalog/useReviewedPlanRecovery.ts`. `CatalogImportDialog.tsx` gives localized file, mapping and row-level corrective guidance while keeping preview separate from commit; backend errors use an explicit safe allowlist and unknown-code fallback.

Internal task persistence, delegation, authorization, state transitions, context projection, comments and reminders are owned by `backend/app/modules/tasks/` (migrations `068_internal_tasks` and `070_task_comments_and_reminders`) with explicit capability classification in the route inventory. The Admin overdue view, transition controls, history, comments and authorized context picker are in `admin-frontend/src/components/dashboard/tasks/`, its client is `admin-frontend/src/api/tasks.ts`, and task filters/selection are URL-owned. Buyer order-update preference storage and lifecycle enforcement are in `backend/app/modules/buyers/` and `backend/app/modules/orders/lifecycle.py` (migration `071_buyer_order_update_preferences`). Product promotion revisions, review decisions, banner scheduling and legacy publication guards are owned by `backend/app/modules/administration/promotion_{models,schemas,service}.py` and `business_content_router.py` (migration `072_promotion_approvals`); the Admin editor is `admin-frontend/src/components/dashboard/PromotionWorkflowSection.tsx`.

Manual promotion handoffs carry the selected revision in the Buyer URL fragment;
constructing or opening that link does not itself record attribution.

First-party promotion consent, observations, conversion capture and bounded
retention are owned by `backend/app/modules/analytics/promotion_*.py` and
`retention.py` (migration `074_promotion_attribution`). The Admin aggregate
client and panel are `admin-frontend/src/api/promotions.ts` and
`admin-frontend/src/components/dashboard/PromotionOutcomesPanel.tsx`. These
counts are not a Meta Insights integration or a guarantee that every conversion
was recorded. The Buyer header and mobile navigation open promotion privacy
settings without shifting the catalog; a pending linked promotion is presented
after its product detail closes. Buyer consent controls keep retry intents in
memory, offer an explicit ensure-disabled action, and remove the former recovery
key at startup.
After a reload an ambiguous individual observation cannot be selectively removed;
withdrawing consent removes the account's promotion history. The local proof
generation supports invalidation in a synthetic dump/restore privacy rehearsal;
the isolated Docker fixture restores an actual custom-format PostgreSQL archive
before exercising purge and session checks. A production-derived restore,
independent review and operator procedure remain unqualified.
End-to-end acceptance and rollout remain in progress.

Outbound order-event preparation is owned by `backend/app/modules/notifications/order_webhook.py` and migration `073_order_webhook_outbox.py`. It uses the existing order lifecycle transaction and a test-only injected transport; no live delivery or scheduled cleanup is installed.

Recovery operator preparation and evidence checks live in
`scripts/recovery-controlled-release.sh`, `scripts/recovery_release_plan.py`,
and `scripts/recovery_writer_fence.py`. The operator checks the plan-bound
migration image's actual Alembic head and full revision chain before fencing
and migration; changed recovery tools require fresh rehearsal evidence.
The offline `scripts/neon_mirror_schema_forward.py` emits bounded mirror DDL
for operator review; it cannot apply changes or approve schema drift.
Their qualification limits and forward-only operator workflow are in
[Deployment](./DEPLOYMENT.md); there is no new portal activation action.

The promotion migration is high risk and recovery-controlled: its CI/integration pass does not certify a production Recovery Point, writer fence, or compatible fallback. See [Deployment](./DEPLOYMENT.md) and the current candidate evidence in [Implementation Checklist](./IMPLEMENTATION-CHECKLIST.md).

Group 2 ownership: `backend/app/modules/reporting/` owns report/target reads and
metrics; `backend/app/modules/orders/` owns attribution snapshots and immutable
performance adjustments; `backend/app/modules/buyers/` owns future-order default
assignment. Platform auth owns registry/route checks, and Admin dashboard/API
modules own the Sales & Targets workflow. The parent owns the new migration and
composition. Exact source/test pointers and pending acceptance are reconciled in
[Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md); Orders never imports
Reporting to maintain achievement counters.

Group 1 ownership: `backend/app/platform/auth/permissions.py`, `policy.py`, `security.py`,
`route_policy.py`, `route_inventory.json` and `normal_session.py` own platform
checks. `security.py` owns reusable actor authorization; `policy.py` owns generic
security-user locking and registers the administration-owned loader/row locker
through `administration.public` in `main.py`. Notifications shares content
filtering via `notifications.public.notification_predicate`; the reviewed facade
whitelist grows by these three exports without changing the feature DAG.
`backend/app/modules/administration/access_models.py`, `access_policy.py`,
`access_router.py`, `access_schemas.py`, `access_service.py`, `access_preflight.py`,
`staff_service.py`, `user_security_router.py` and `user_security_service.py` own
policy data, management, lifecycle and security projections. Migration 059 owns
seeds and the SQL evaluator; `auth-service/src/session-management.ts` owns the
sanitized ID-based session bridge. `backend/tests/test_access_policy.py` and
`backend/tests/integration/test_access_control.py` cover focused local slices.
Frontend source ownership: `packages/shared/src/api/access.ts`,
`hooks/useEffectiveAccess.ts`, `components/common/AccountSecurityPanel.tsx`,
`UserSecurityDetails.tsx`, `UserAccessEditor.tsx`, `SecurityStepUp.tsx`,
`PermissionGate.tsx` and `LogoutNotice.tsx`; Super Admin role management lives in
`super-admin-frontend/src/components/access/AccessRolesSection.tsx` with
`src/api/access.ts`. Staff integration remains in `StaffSection.tsx`, Buyer
self-service in shared `ProfileModal.tsx` / Buyer `AccountStatusScreen.tsx`.
Shared logout uses `AuthContext.tsx` and `auth/logout-intent.ts`. These are local
source paths verified by final local shared/frontend and browser gates. Physical
devices, non-Chromium and production-origin acceptance remain external.
The local server-side confirmation for native sign-out is in
`auth-service/src/auth-factory.ts`; its failure and retry cases are in
`auth-service/test/buyer-auth.integration.test.ts` and
`auth-service/test/group1-security.integration.test.ts`.
`user_security_service.py::credential_security_bridge` delegates atomic sponsored
credential-security cutoff/version/audit changes to auth before notification,
with separate committed/notification outcomes and no duplicate local audit. The
same service owns the emitted-writer `BUSINESS_ACTIONS` allowlist for the 30-day
recorded-action metric. Final credential/session schemas require OpenAPI and
shared-contract regeneration after source integration.
Legacy Super Admin status/role/bulk keeps optional version fields for backward
compatibility; supplied versions are checked under locks, with nullable
`access_version` on user rows. Client source maps/sends versions; real-PG stale/exact-map and browser conflict/
lifecycle tests passed in the final local gates. The legacy Catalog Staff PATCH-only 428 rule is unchanged. Role/access
no-ops reject with `EMPTY_SECURITY_UPDATE`; staff creation preserves known auth
denials and exposes unknown creation/invitation outcomes honestly.
`scripts/run-auth-coverage.sh` supplies isolated migrated PG for the root coverage
gate; local `test:auth` retains optional-PG behavior and thresholds stay intact.
The evolving frontend/client contracts and acceptance gaps are tracked in
[Access control](./ACCESS_CONTROL.md); presence here is not release acceptance.

PWA manifests/Workbox policies live in each portal's `vite.config.ts`; entry
points mount `packages/shared/src/pwa/PwaBoundary.tsx` beneath existing auth,
query and language providers. `pwa/registration.ts` owns single native worker
registration. `scripts/pwa-build-checks.mjs` enforces emitted static-only entries,
icon geometry, a 4 MiB precache ceiling and 64 KiB worker ceiling through the
bundle gate. `e2e/pwa.spec.ts`, `pwa.playwright.config.ts` and the isolated fixture
scripts validate built applications separately from development-server journeys.

Image enhancement attempt diagnostics are implemented in
`backend/app/platform/storage/mai_image.py` and `image_processing.py`, retained
on product/media job rows by migration `056_image_attempt_diagnostics`, and
returned through the Super Admin administration audit route/schema to
`super-admin-frontend/src/components/ImageEnhancementAuditPanel.tsx`. Failed rows with
retained diagnostics open the bounded HTTP status and provider code by default; provider
messages, prompts, credentials, and image contents are not retained or displayed.

The image-provider catalog and capability flags are owned by
`backend/app/platform/storage/image_provider_registry.py`; the Azure MAI edit
transport in `mai_image.py` sends the selected model ID as the Foundry deployment
alias. Super Admin Settings selects `image_enhancement_model` from this catalog
for newly queued jobs. `mai-image-2-7` is optional and does not change the current
default model.

Category hierarchy validation/projection and transaction fencing live in
`backend/app/modules/catalog/hierarchy.py`; migration 050 adds parent links and
migration 051 adds `product_additional_categories`. The catalog service owns
additional-assignment validation, synchronization, duplicate-safe subtree
filters and distinct facets. `ProductFormFields.tsx` derives a numbered,
progressive main/subcategory/specific-subcategory picker from the single saved
primary category, summarizes its selected path, and separately edits optional
ID-based cross-listings; Buyer filtering stays in the existing catalog query.
`CategoryManagerDialog` owns separate, branch-scoped Level 1 and Level 2 parent
selection and destination-level guidance for creation and editing;
`AdminDashboard.tsx` maps `CATEGORY_ALREADY_EXISTS` to localized actionable copy.
The dialog retains the chosen parent
after successful child creation and expands selected parents and ancestors.
It also offers confirmed deletion for leaf subcategories, with the API checking
all product assignments before removal. `CatalogSidebar` renders the
Admin/Buyer trees; shared `categoryPathLabel` formats localized paths. Buyer category search matches localized names at every level, including collapsed branches; desktop category scrolling is bounded while shortcuts, availability controls, and delivery policy stay accessible, and mobile uses the existing single-scroll drawer.

Buyer catalog pagination: `buyers-frontend/src/components/catalog/CatalogView.tsx`
owns URL page selection and cached cursor navigation; `useCatalogData.ts` retains
the existing cursor API and query cache.

Product description rendering: `buyers-frontend/src/components/catalog/ProductDetailDrawer.tsx`;
staff feedback entry: `admin-frontend/src/components/layout/AdminHeader.tsx` and
`backend/app/modules/feedback/router.py`.

Buyer packaging display belongs to `ProductCard.tsx`, `ProductDetailDrawer.tsx`,
and `CartDrawer.tsx`; each omits pack-only markup when the resolved localized value
is blank. Regression coverage lives in `catalog-correctness.test.tsx` and
`catalog.test.tsx`. Sellable price-unit display remains separate.

Catalog Staff ownership: `backend/app/modules/administration/staff_router.py`
(account lifecycle), `backend/app/platform/auth/access.py` (catalog capability),
`auth-service/src/app.ts` (atomic account creation, welcome mail, email OTP and first-login password completion),
`admin-frontend/src/components/auth/StaffPasswordScreen.tsx` (mandatory password setup),
`admin-frontend/src/components/dashboard/StaffSection.tsx` (URL-backed Manage/Add tabs, account search/status filters, and confirmed Admin account controls using the existing `/admin/staff` client),
`BannerSection.tsx` (restricted publishing), and `AdminDashboard.tsx` (role-scoped,
URL-owned navigation). The existing catalog/media routers share CatalogManager;
all other Admin dependencies retain their original scope.

Buyer hardening: current quantity rules are owned by `backend/app/modules/catalog/quantity.py`;
draft versioning and saved imports by `backend/app/modules/buyers/features_router.py`;
claim evidence cleanup by `backend/app/modules/orders/claim_artifacts.py`. Campaign audience
counts/snapshots remain in `backend/app/modules/administration/campaigns.py`. Buyer recovery
controls live in `CartContext`; existing order, claim and product-detail components own their UI.

List screens share the accessible pagination pattern: localized previous/next and numbered
controls, disabled boundary states, live “showing X–Y of Z” feedback, and responsive wrapping
for narrow screens.

Locate any feature by domain. Paths are relative to the repository root. When a feature changes, update this table in the same merge (see §1 maintenance rule).

| Support access                       | Implementation                                                                                                                                                                                     |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open as user selection/new tab       | `super-admin-frontend/src/components/OpenAsDialog.tsx`, `SuperAdminNavigation.tsx`; existing paginated user-management API; Buyer/Admin/Catalog Staff target roles map to Buyer/Admin destinations |
| One-use support handoff/revocation   | `auth-service/src/support-sessions.ts`, `packages/shared/src/auth/support-session.ts`, `packages/shared/src/api/support.ts`                                                                        |
| Live support authorization/audit     | `backend/app/platform/auth/support.py`, `jwt_verifier.py`, `dependencies.py`; `backend/app/platform/observability/audit.py`                                                                        |
| Visible support identity/session end | `packages/shared/src/components/common/SupportSessionBoundary.tsx`; Buyer/Admin `main.tsx` bootstrap; remote-revoke failure closes the local tab and reports uncertainty                           |

### 24.1 Entry points

Buyer signup requires both names in the UI only and passes them from `LoginScreen.tsx` through Buyer `App.tsx`
to `ProfileSetupScreen.tsx` after SMS verification for the matching phone.

| Start here                                                                                                                                                                                                                                                                                                                                                                                                                                                        | What you'll find                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/app/main.py`                                                                                                                                                                                                                                                                                                                                                                                                                                             | FastAPI app, router registration order, `/api/v1/health`, `/api/v1/health/live`, `/api/v1/health/ready`                                                                                                                                                                                                                                                                                                                                                  |
| `backend/app/modules/`                                                                                                                                                                                                                                                                                                                                                                                                                                            | Feature-owned business routers and application logic                                                                                                                                                                                                                                                                                                                                                                                                     |
| `backend/app/modules/notifications/router.py`, `backend/app/modules/notifications/service.py`, `backend/app/modules/notifications/realtime.py`                                                                                                                                                                                                                                                                                                                    | Durable notification REST/read state, transactional PostgreSQL wake-ups, one-per-process LISTEN lifecycle, bounded user fan-out, and authenticated SSE stream                                                                                                                                                                                                                                                                                            |
| `buyers-frontend/src/App.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                     | Buyer SPA root: auth gating, onboarding routing, catalog + buyer dashboard                                                                                                                                                                                                                                                                                                                                                                               |
| `admin-frontend/src/App.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                      | Admin SPA root: shared branded auth shell → role check → session-bound Admin email OTP → Admin Console shell                                                                                                                                                                                                                                                                                                                                             |
| `super-admin-frontend/src/App.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                | Super Admin SPA shell: login/reset-link recovery → role check → email OTP step-up → cockpit sections for Overview, Users, Orders, Feedback, Database, Logs, Audit, Image enhancement, Communications, Settings, Health, and Backup & Recovery                                                                                                                                                                                                            |
| `super-admin-frontend/src/components/LogsPanel.tsx`, `super-admin-frontend/src/api/superAdmin.ts`, `backend/app/modules/administration/router.py`, `backend/tests/integration/test_super_admin_postgres.py`                                                                                                                                                                                                                                                       | Elevated, bounded, redacted live-log reads and INFO-only JSON export; validates non-empty responses before browser download                                                                                                                                                                                                                                                                                                                              |
| `packages/shared/src/index.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                    | Barrel of shared auth/API/i18n/UI building blocks consumed by all three SPAs                                                                                                                                                                                                                                                                                                                                                                             |
| `packages/shared/src/components/common/`                                                                                                                                                                                                                                                                                                                                                                                                                          | Shared accessible UI primitives including `PasswordField`, `Dialog`, `ResponsiveTable`, `BrandLogo`, profile/session UI, and localized feedback patterns                                                                                                                                                                                                                                                                                                 |
| `auth-service/src/server.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                      | Production entrypoint composing the injected Hono app and Better Auth service                                                                                                                                                                                                                                                                                                                                                                            |
| `auth-service/src/app.ts`, `auth-service/src/auth-factory.ts`                                                                                                                                                                                                                                                                                                                                                                                                     | Testable Hono and Better Auth factories; compatibility/liveness/dependency readiness, migration-provisioned JWT sign/verify, encrypted pending buyer registration and post-OTP credential creation, mandatory mobile verification, auth routes, and internal admin endpoints                                                                                                                                                                             |
| `auth-service/src/otp-delivery.ts`, `auth-service/src/templates.ts`, `auth-service/src/mailer.ts`, `auth-service/src/otp-trace.ts`                                                                                                                                                                                                                                                                                                                                | Mandatory SMS plus supplemental-email buyer OTP policy; 27 trilingual (en/si/ta) mail definitions, shared official branding, null-safe localized contextual rendering, storage-transition alerts, safe missing-credential recovery copy, UseSend/Resend/SMTP delivery, and test-only OTP tracing                                                                                                                                                         |
| `docker-compose.prod.yml`                                                                                                                                                                                                                                                                                                                                                                                                                                         | Production topology: PostgreSQL 18.7 → migrate/auth-migrate → app/auth-service → nginx; persistent observability profile (Loki/Vector/Grafana plus health monitor) starts with `bun run start`, with optional disabled-by-default CloudWatch critical-event forwarding; image workers default to Gemini Flash Lite plus Batch API cost controls and can select Microsoft Foundry MAI 2.5 Flash immediate edits; Super Admin frontend is served via nginx |
| `infra/aws/deploy-monitoring.sh`                                                                                                                                                                                                                                                                                                                                                                                                                                  | Explicit operator provisioning for the optional CloudWatch/SNS/Lambda/EventBridge monitoring layer; separate from application CD                                                                                                                                                                                                                                                                                                                         |
| `scripts/check-storage-health.py`, `scripts/cleanup-ci-run.sh`, `scripts/cleanup-ci-storage.sh`, `scripts/cleanup-post-deploy-storage.sh`, `infra/systemd/alphatrade-storage-*.{service,timer}`                                                                                                                                                                                                                                                                   | Bounded root-disk/CI-cache status, transition-only operational email alerts, idle-only per-job and post-deploy cleanup inside dedicated CI daemons, scoped `ckc` deployment-leftover cleanup, active-workload-aware daily fallback, and fixed systemd schedules; status is surfaced through Backup & Recovery                                                                                                                                            |
| `docker-compose.test.yml`                                                                                                                                                                                                                                                                                                                                                                                                                                         | Isolated ephemeral PostgreSQL and Mailpit topology used by integration, browser, and restore tests; production services are not contacted                                                                                                                                                                                                                                                                                                                |
| `eslint.config.mjs`, `.prettierrc.json`, `pyrightconfig.json`, `backend/pyproject.toml`, `scripts/check-agent.mjs`, `scripts/test-agent-tooling.mjs`, `scripts/check-quality-ratchet.mjs`, `scripts/quality-baseline.json`, `scripts/test-affected.mjs`, `scripts/check-navigation-architecture.mjs`, `scripts/check-navigation-requirements.mjs`, `scripts/navigation-requirements.mjs`, `scripts/run-e2e-tests-native.sh`, `e2e/navigation-regressions.spec.ts` | Repository-owned lint, format, gradual type, fast-agent, warning-ceiling, and conservative affected-test tooling; intentional TypeScript/Python violations and path-selection regressions are tested as rejected/covered fixtures                                                                                                                                                                                                                        |
| `scripts/check_migration_safety.py`, `backend/app/migrations/safety-baseline.json`, `backend/tests/test_migration_safety.py`, `infra/github-runners/deploy-commit`                                                                                                                                                                                                                                                                                                | Migration safety declaration/graph validation, immutable historical hashes, fixture-backed policy tests, and staged-versus-deployed automatic-release enforcement before production build or activation                                                                                                                                                                                                                                                  |
| `docker-compose.yml`, `docker-compose.test.yml`, `scripts/check-compose-topology.py`                                                                                                                                                                                                                                                                                                                                                                              | Matching immutable RustFS `1.0.0-beta.12` digest across production-derived and disposable-test models; topology validation rejects floating tags and identity drift                                                                                                                                                                                                                                                                                      |
| `packages/shared/src/api/`, `packages/shared/src/api/notification-stream.ts`, `admin-frontend/src/api/`, `buyers-frontend/src/api/`, `super-admin-frontend/src/api/superAdmin.ts`, `docs/architecture/FRONTEND_API_TRANSPORT_INVENTORY.md`                                                                                                                                                                                                                        | Generated frontend wire contracts, explicit UI mappers, authenticated fetch SSE/chunk-safe parser, endpoint ownership classification, and documented OpenAPI response gaps                                                                                                                                                                                                                                                                               |
| `backend/app/modules/administration/communications_router.py`, `super-admin-frontend/src/components/PrivilegedActionDialogs.tsx`, `admin-frontend/src/components/dashboard/adminDashboardQuery.ts`, `packages/shared/src/i18n/translations.ts`                                                                                                                                                                                                                    | Focused ownership boundaries extracted from architecture hotspots; the original router and SPA/provider shells retain registration and orchestration                                                                                                                                                                                                                                                                                                     |
| `nginx/nginx.conf`                                                                                                                                                                                                                                                                                                                                                                                                                                                | Routing rules for buyer, Admin, and Super Admin static roots plus auth-service and FastAPI API proxies                                                                                                                                                                                                                                                                                                                                                   |

Catalog robustness owns `backend/app/modules/catalog/validation.py`,
`transactions.py`, `admin_schemas.py`, migration 049, and
`backend/tests/integration/test_catalog_robustness.py`. Its contracts and open
security decisions are in [Catalog robustness](./CATALOG_ROBUSTNESS.md).

### 24.2 Feature → files

Super Admin MCP configuration is owned by
`super-admin-frontend/src/components/McpAccessPanel.tsx` and
`super-admin-frontend/src/api/mcpAccess.ts`. Credential issuance and revocation
are in `auth-service/src/mcp/access-routes.ts`; current session/elevation,
rate-limit, and user identity checks are in `credential.ts`. The fixed
OpenAPI-derived tool set is in `operations.ts` and `server.ts`; Streamable HTTP
and local STDIO transports are in `route.ts` and `stdio.ts`. Setup, security,
tool coverage, and the local-versus-deployed boundary are documented in
[Super Admin MCP](./SUPER_ADMIN_MCP.md).

Outcome-aware action feedback is shared through
`packages/shared/src/api/error-presentation.ts`; Buyer checkout is presented in
`buyers-frontend/src/components/catalog/CartDrawer.tsx`, Admin order actions in
`admin-frontend/src/components/dashboard/AdminOrderDetailModal.tsx`, sales
commands in `admin-frontend/src/hooks/useSalesData.ts`, and recovery operations
in `super-admin-frontend/src/components/RecoveryPanel.tsx`.

The Admin Marketing Hub is the existing `section=business-content` workspace.
Its shell entry and access boundary are in
`admin-frontend/src/components/dashboard/AdminDashboard.tsx`; customer-facing
content, audience previews, and campaign handoff are in
`BusinessContentSection.tsx`; reviewed promotions, schedules, sharing, and
revision outcomes are in `PromotionWorkflowSection.tsx` and
`PromotionOutcomesPanel.tsx`. Existing links retain the section key.
The URL selects Quick Publish, History, Connections, Overview, Banner Schedule,
Performance, Business Content or
WhatsApp under the current access policy.

- **Marketing Hub** opens `marketingTab=quick-publish`. The old promotions
  and templates links lead here. Old promotions links with a saved revision
  open that snapshot read-only in History. Caption templates are inline.
  `QuickPublishEditor.tsx` owns product search, editable captions and the draft
  preview. `promotion_service.py` searches eligible products by name or SKU
  before applying the list limit. Catalog launches resolve the exact product
  by ID. `marketingCaptionTemplates.ts` supplies localized suggestions.
  `PublicOfferCaption.tsx` appends reviewed public text to one caption.
  `PromotionWorkflowSection.tsx` saves the revision and passes its identity
  to `FacebookPagePublishing.tsx` for final review.
- **Banner schedule** opens `marketingTab=calendar`. Its **Banner and campaign
  drafts** link (`marketingView=campaigns`) retains independent review, manual
  sharing and audience confirmation without a Facebook publishing control. In
  `PromotionWorkflowSection.tsx`, `setBannerDuration` fills the banner end
  time and `createSchedule` submits the approved revision and schedule version.
- **Manage Pages** opens `marketingTab=connections` independently of the
  selected product. `FacebookConnectionCentre.tsx`
  shows the selected Page's check result. The Admin check calls
  `facebook_monitor.py` to verify access or reuse a recent observation for the
  same connection. Stored authorization alone cannot establish readiness or
  Meta App Review status. OAuth return restores validated saved context after
  explicit Page confirmation and a fresh authorized Page read.
- **Facebook publishing history** uses `FacebookPublicationHistory.tsx` and the
  session-scoped `useFacebookPublishing.ts` query owner. Server counts and cursors
  describe attempts. Select a count to filter by status, or select it again
  to clear that status. **View attempts for this post** shows the same Page
  and revision across statuses and dates. **Review saved revisions** opens
  the exact saved version read-only within History. A failed lookup or unresolved send blocks posting
  even if a previous rejection is still visible.

`backend/app/modules/administration/facebook_publishing_router.py` owns OAuth,
preview and publication. The credential, receipt and attempt models live in
`facebook_publishing_models.py` (migrations 075 and 077). See
[UI feedback coverage](./UI_FEEDBACK_COVERAGE.md#marketing-hub-experience-upgrade-mh-00mh-verify--2026-12-10).

Catalog CSV export: `backend/app/modules/catalog/export.py` and its route in
`products_router.py`, with the download control in
`admin-frontend/src/components/dashboard/CatalogSection.tsx` and its API client
in `admin-frontend/src/api/catalog.ts`.

Admin receipt feedback (UX-038): `StockCommandDialog.tsx` and `LocationPicker.tsx`
under `admin-frontend/src/components/dashboard/inventory/` own validation,
focus and exact retry. `backend/app/modules/inventory/movement_router.py`
exposes sanitized receipt validation fields and delegates stock posting to
`movement_service.py`.

Admin transfer and inventory reads (UX-039): `StockCommandDialog.tsx` owns
transfer preview and retry. `inventoryUi.tsx` renders read failures and
references. The inventory and order-return panels own retained rows, cache
cleanup and authorization handling.

Admin selling-unit correction: `products_router.py` and the shared inventory
eligibility guard own the audited correction endpoint. In
`admin-frontend/src/components/dashboard/AdminDashboard.tsx`, a stocked unit
change submitted through Save Changes opens the reason-and-confirmation dialog;
the corrected unit is then persisted through the dedicated API.

Contextual recovery guidance is presented by
`packages/shared/src/components/common/RecoveryGuidance.tsx`; stable selling-unit
conditions are selected in `admin-frontend/src/components/dashboard/catalog/sellingUnitRecovery.ts`.
Admin product/inventory, category and order contexts own their current permission
checks and destinations. Buyer stock-rejection recovery remains in
`buyers-frontend/src/components/catalog/CartDrawer.tsx`, while exact uncertain-order
replay remains owned by `CartContext.tsx`. Task IDs, focused tests, current local
dispositions and non-production acceptance limits are recorded in
[UI feedback coverage](./UI_FEEDBACK_COVERAGE.md#contextual-recovery-guidance--2026-11-25).

Admin product field guidance (UX-013–015): text, price/offer, and numeric/unit
validation are handled by `admin-frontend/src/components/dashboard/AdminDashboard.tsx`
and rendered by `admin-frontend/src/components/dashboard/ProductFormFields.tsx`;
English/Tamil/Sinhala copy is in `packages/shared/src/i18n/translations/`.

Order-webhook receiver preparation: Super Admin settings in
`super-admin-frontend/src/App.tsx`, validation in
`backend/app/modules/administration/runtime_settings.py`, and the disabled
delivery boundary in `backend/app/modules/notifications/order_webhook.py`.

Low-stock email eligibility: `backend/app/modules/notifications/low_stock_email.py`,
`low_stock_alerts.py`, `outbox.py` and central `auth-service/src/templates.ts`;
focused guards in `backend/tests/test_low_stock_email.py` and the migrated ledger
integration test cover queueing and current-recipient suppression.

Production runtime recovery contracts: `docker-compose.prod.yml`,
`scripts/check-compose-topology.py`, `scripts/recovery-controlled-release.sh`,
`backend/tests/test_compose_otp_mailbox.py` and
`backend/tests/test_recovery_controlled_release.py`.

PWA release identity and worker protocol live in `packages/shared/src/pwa/` and
the three portal `vite.config.ts` files. The public no-store `app-release.json`
exposes build ID, source SHA and deployment generation; the worker is built with
`injectManifest` and keeps APIs/private data outside precaching. Authenticated
per-user update intent is owned by `backend/app/modules/app_updates/` and migration
076; `app.update.requested` reuses the authenticated notification stream, with
focus/reconnect/polling REST recovery. `PwaBoundary.tsx` presents the compact
notice only while a matching waiting worker exists; its refresh action is shown
only while the update state allows that action. A missing update or disabled
action does not render a disabled refresh button. `useUpdateBlocker` connects
actual product, business-content and checkout work to the shared registry and
API write gate. Buyer/Admin strings are localized in English/Tamil/Sinhala. Unit coverage is in
`packages/shared/test/PwaBoundary.test.tsx` and `update-registry.test.ts`; built
multi-tab browser coverage is in `e2e/pwa.spec.ts` via `bun run test:pwa`.
Manifest/API identity disagreement is recoverable after a fresh full-identity
match; stale manifest and API responses are fenced, while worker/controller
mismatch refusals remain separate.

Password-reset/session ordering is owned by `auth-service/src/auth-factory.ts`;
`auth-service/test/credential-reset-race.integration.test.ts` exercises real HTTP
and PostgreSQL with private schemas. It runs with the existing
`AUTH_G1_TEST_DATABASE_URL` coverage fixture or an explicitly disposable local
`AUTH_RESET_RACE_DATABASE_URL`.

The public privacy policy, service terms, and deletion instructions are authored
in `buyers-frontend/src/legal/legal-pages.json`. The Buyer package generates
crawler-readable static HTML at build and dev startup through
`buyers-frontend/scripts/generate-legal-pages.mjs`; the landing-page links use
the shared English/Tamil/Sinhala dictionaries. The legal paths bypass PWA
precaching and SPA navigation fallback. Configure their Meta app URLs only
after the documents are publicly released.

The current audit-remediation paths are owned by `AuthContext.tsx` and
`token-manager.ts` for session identity; `AuthReadBoundaryScreen.tsx` and the
three portal `App.tsx` files for recoverable auth reads; `onboarding_router.py`
for verified legacy Buyer binding; `auth-service/src/app.ts` for atomic
purpose-bound email OTPs; `database.py` and the affected mutation routers for
commit-before-response; `media/router.py` for media/audit transaction ordering;
`orders/lifecycle.py` and migration `058_explicit_fulfillment.py` for default-versus-explicit-zero shipment quantities; and the owning catalog,
notification, inventory, localization and business-content modules for their
bounded corrections. Focused tests are kept alongside each owning feature.
The real PostgreSQL OTP race/rollback case is in
`auth-service/test/buyer-auth.integration.test.ts` and runs through
`scripts/run-integration-tests.sh` using the existing Auth migration image and
Compose service DNS for the disposable stack; ASGI commit/response ordering is covered by
`backend/tests/test_database_transactions.py`.

Live stock invalidation (G3-06): `ledger_service.py` publishes through
`platform/stock_invalidation_hooks.py`; `main.py` and `worker.py` register the
existing payload-free PostgreSQL publisher. `notifications/realtime.py` forwards
the fixed event over the authenticated SSE connection, and shared
`api/stock-invalidation.ts`, `api/notification-realtime.ts` and
`hooks/useNotifications.ts` refetch only active authorized stock reads. The
database commit remains the event boundary; periodic/focus/online refresh is a
fallback and API reads remain authoritative.

Staff low-stock alerts (G3-07 local candidate): migration
`069_staff_low_stock_alerts.py` installs the ungranted capability and immutable
episode/delivery records; `backend/app/modules/inventory/low_stock_service.py`
records downward crossings from `ledger_service.py` in the inventory transaction;
`backend/app/modules/inventory/low_stock_router.py` owns versioned, explicit
recipient configuration; and `backend/app/modules/notifications/low_stock_alerts.py`
rechecks current recipient eligibility before in-app delivery. Admin controls live
in `admin-frontend/src/components/dashboard/inventory/LowStockAlertsPanel.tsx` and
product threshold fields; focused tests sit in `backend/tests/test_low_stock_alerts.py`,
`backend/tests/integration/test_internal_inventory_ledger.py`, and the Admin Vitest
suite. The migration is high-risk and has not been activated in production.

Remaining UI-fix ownership: Buyer history requests live in
`buyers-frontend/src/api/orders.ts`; `BuyerOrders.tsx` under
`buyers-frontend/src/components/dashboard/buyer/` owns URL parameters
`buyerOrderPage` and `buyerOrderSearch`. Spending, latest-order
status, destination links, and Saved retry live in
`buyers-frontend/src/components/dashboard/buyer/BuyerDashboard.tsx` and its
`buyers-frontend/src/App.tsx` wiring. Server search belongs to
`backend/app/modules/orders/router.py`; the uncapped monthly aggregate belongs
to `backend/app/modules/reporting/buyer_spending.py`, with response composition
in `portal_router.py` and fields in `schemas.py` in that reporting module.
Admin upload controls live in `MediaPickerModal.tsx` and `ProductFormFields.tsx`
under `admin-frontend/src/components/dashboard/`. Super Admin feedback-review
draft/save protection, dialog-local success/error messages, and screenshot
preview dimensions belong to
`super-admin-frontend/src/components/FeedbackPanel.tsx`. Shared submission
feedback lives in `packages/shared/src/components/common/FeedbackDialog.tsx`;
viewport capture sizing belongs to `packages/shared/src/diagnostics/screenshot.ts`.

Buyer catalog totals, paging, and favourite loading/error states live in
`buyers-frontend/src/components/catalog/CatalogView.tsx`; saved-product lookup
ordering/refetch is owned by `packages/shared/src/hooks/useCatalogData.ts`.
Buyer category-navigation facet retention and result-query separation also live
in `CatalogView.tsx`; `CatalogSidebar.tsx` owns unknown-count presentation and
conditional list-local reveal, while `CatalogToolbar.tsx` shares the same
count/order projection for compact category chips. Focused regressions live in
`buyers-frontend/src/test/catalog.test.tsx` and
`buyers-frontend/src/test/ui-coverage.test.tsx`; the browser stability case is
in `e2e/category-hierarchy.spec.ts`.
`CartContext.tsx` owns Buyer-scoped checkout draft, unresolved exact submission,
cart lock, and in-session receipt state; `CartDrawer.tsx` owns checkout review,
quantity entry, and errors. `BuyerOrders.tsx` owns order-detail links, current-detail
cancellation gating, and Buy Again hydration/merge/replace results. `CatalogSidebar.tsx` reuses the
shared `Dialog.tsx` mobile presentation; `Header.tsx` supplies native navigation
links. `LoginScreen.tsx`, `PhoneEnrollmentScreen.tsx` and shared `ProfileModal.tsx`
own OTP recovery controls. Shared `ProfileModal.tsx` and `FeedbackDialog.tsx`
protect transient drafts; translations remain in the canonical dictionary.
Regressions live in Buyer `catalog.test.tsx`, `HeaderSearch.test.tsx`,
`LoginScreen.test.tsx`, `ui-coverage.test.tsx`, and shared `Dialog.test.tsx`,
`ProfileModal.test.tsx`, `FeedbackDialog.test.tsx`, `coverage.test.tsx`, and
`useCatalogData.test.tsx`.

Super Admin operational query ownership lives in
`super-admin-frontend/src/hooks/useOperationalQuery.ts` and the consuming
`components/*Panel.tsx` / `components/cockpit/CockpitOverview.tsx` files.
`components/SuperAdminNavigation.tsx` supplies native sidebar destinations,
centers full-width collapsed navigation targets, and owns their icon sizing;
`App.tsx` owns guarded section transitions. Regression coverage lives in
`super-admin-frontend/src/test/operational-url.test.tsx`,
`navigation-regressions.test.tsx`, and `App.test.tsx`.

Campaign draft tracking and browser-unload warnings live in Admin
`BusinessContentSection.tsx`; `AdminDashboard.tsx` reports draft state to `App.tsx`,
which owns the React Router blocker and shared discard dialog, including logout.
Regression coverage is in `admin-frontend/src/test/BusinessContentSection.test.tsx`.
`MediaPickerModal.test.tsx` covers selection, pagination, and load/upload recovery;
`ui-coverage.test.tsx` exercises mobile `MediaSection.tsx` inspector focus with the
shared `useModalFocus` implementation in `packages/shared/src/components/common/Dialog.tsx`.

Compact OTP email rendering and localized copy belong to
`auth-service/src/templates.ts`; rendering and registration coverage live in
`auth-service/test/templates.test.ts` and `auth-service/test/buyer-auth.integration.test.ts`.

Buyer registration is initiated in `auth-service/src/app.ts`; its short-lived
pending identity fields are encrypted by
`auth-service/src/pending-buyer-registration.ts`. The Better Auth
`signUpOnVerification` callback in `auth-service/src/auth-factory.ts` creates
the credential identity only after OTP verification and rejects un-staged
phone verification. Registration/delivery regressions live in
`auth-service/test/buyer-auth.integration.test.ts`; staging-envelope tamper and
secret checks live in `auth-service/test/pending-buyer-registration.test.ts`.

| Feature                                                                                              | Spec             | Backend                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Frontend / Other                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scheduled product offers                                                                             | §7, §13, §14     | `catalog/pricing.py`, `products_router.py`, `service.py`, `inventory/services.py`, migration `052_product_scheduled_offers.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `ProductFormFields.tsx`, `AdminDashboard.tsx`, `useCatalogData.ts`, `CartDrawer.tsx`, `CartContext.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Product price units                                                                                  | §7, §8, §13, §14 | `catalog/validation.py`, `products_router.py`, `orders/schemas.py`, `inventory/services.py`, migrations 053 and 054                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `ProductFormFields.tsx`, `ProductCard.tsx`, `ProductDetailDrawer.tsx`, `CartDrawer.tsx`, order detail and reorder views                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Sign-in, sessions, email/mobile verification, password reset, and staff email OTP                    | §5               | — (owned by auth authority)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `auth-service/src/auth-factory.ts`, `auth-service/src/app.ts`, `auth-service/src/otp-delivery.ts`, `auth-service/src/sms.ts`, `auth-service/src/templates.ts`; `admin-frontend/src/components/auth/AdminEmailOtpScreen.tsx`; shared auth helpers and tests; `packages/shared/src/contexts/AuthContext.tsx` handles strict post-login session establishment; production SPA builds use same-origin API requests; Better Auth TOTP plugin/schema remains compatibility-only for portal access                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Authenticated session/cache boundary                                                                 | §5, §17          | `packages/shared/src/contexts/AuthContext.tsx`, `packages/shared/src/api/client.ts`, `packages/shared/src/auth/token-manager.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `packages/shared/src/query/session-cache.ts` cancels and clears the shared QueryClient at logout, failed session establishment, terminal unauthorized expiry, and OTP role/elevation changes; `packages/shared/test/session-boundary.test.tsx` and `token-manager.test.ts` provide regression coverage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Admin and Super Admin OTP flows                                                                      | §5.4             | `auth-service/src/app.ts` (Admin/Super Admin request and verify routes), `auth-service/src/templates.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Admin UI: `AdminEmailOtpScreen.tsx` automatically requests the code and opens the input; Super Admin responsive verification card: `super-admin-frontend/src/App.tsx` with presentation/accessibility rules in `packages/shared/src/styles/`; shared methods and safe error/cooldown mapping in `packages/shared/src/auth/auth-client.ts` and `packages/shared/src/auth/otp-feedback.ts`; auth responses expose `Retry-After` and accepted-request cooldown metadata without claiming mailbox delivery; `packages/shared/test/auth-otp-feedback.test.ts` and auth-service integration tests cover the contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Super Admin backend endpoints (users, database inspection, logs, overrides, settings, audit, health) | §10.3            | `backend/app/modules/administration/router.py`, `backend/app/modules/administration/communications_router.py`, `backend/app/modules/administration/database_inspector.py`, `backend/app/platform/auth/admin_client.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `super-admin-frontend/src/api/superAdmin.ts`, `components/DatabasePanel.tsx`, `components/LogsPanel.tsx`; PostgreSQL coverage in `backend/tests/integration/test_super_admin_postgres.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Super Admin cockpit summary                                                                          | §10.3, §11.3     | `backend/app/modules/reporting/cockpit_router.py`, `cockpit_service.py`, `cockpit_schemas.py`; reporting imports cross-feature contracts through `public.py` facades and records only a safe view audit event                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `super-admin-frontend/src/components/cockpit/` (including `CockpitOverview.tsx`, `CockpitOperationsPanel.tsx`, and `navigation.tsx`), `super-admin-frontend/src/api/superAdmin.ts`, `super-admin-frontend/src/test/`, `backend/tests/test_cockpit.py`, and `backend/tests/integration/test_super_admin_postgres.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Super Admin frontend (dedicated SPA)                                                                 | —                | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `super-admin-frontend/src/App.tsx` (login/recovery → OTP step-up → complete control plane), `super-admin-frontend/src/components/PrivilegedActionDialogs.tsx` (typed confirmation and image-reprocessing dialogs), `super-admin-frontend/src/main.tsx`, `super-admin-frontend/src/api/superAdmin.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Cross-portal support navigation and browser debugging                                                | §4, §5, §10.3    | `backend/app/platform/auth/access.py` (`require_buyer_portal_access`) and `backend/app/modules/reporting/portal_router.py` keep server authorization/elevation and Buyer-shaped read boundaries; see `docs/PORTAL_ACCESS.md` for the agent/operator procedure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `packages/shared/src/portal-urls.ts`; Buyer `App.tsx`/`Header.tsx`; Admin `AdminHeader.tsx`; Super Admin `SuperAdminNavigation.tsx`; focused portal URL, Buyer routing/header, and navigation tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Super Admin frontend language policy                                                                 | —                | The Super Admin shell currently mounts the shared provider with a fixed `en` locale, while all Cockpit strings are defined in `packages/shared/src/i18n/translations.ts` for future locale selection; `packages/shared/src/i18n.tsx` retains locale runtime behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `super-admin-frontend/src/main.tsx`, `super-admin-frontend/src/App.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Super Admin AI enhancement usage reporting                                                           | §10.3, §11.3     | `backend/app/modules/administration/router.py` and `backend/app/modules/administration/schemas.py` expose read-only, audited usage totals and daily aggregation across both enhancement queues                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `super-admin-frontend/src/components/ImageEnhancementUsagePanel.tsx`, `super-admin-frontend/src/api/superAdmin.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Super Admin image enhancement provenance audit                                                       | §10.3, §11.3     | `GET /api/v1/super-admin/image-enhancements/audit` returns bounded, audited, metadata-only per-image provenance for product and Media Gallery jobs; provider identity, queued model, executed model, and bounded response echo are cross-checked, while legacy records remain unverified                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `super-admin-frontend/src/components/ImageEnhancementAuditPanel.tsx`, `super-admin-frontend/src/api/superAdmin.ts`; `backend/app/platform/storage/image_provenance.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Image enhancement queue hardening                                                                    | §7, §10.3, §11.3 | Product and Media Gallery work uses durable generation/claim fencing, persisted execution specs, source-content checksums, immutable candidate/approved projections, safe derived/original cleanup, and worker heartbeat telemetry; concurrent enqueue is protected by PostgreSQL locks and partial uniqueness, provider I/O remains outside claim transactions, and late completions cannot publish into newer work                                                                                                                                                                                                                                                                                                                                                                                                            | `backend/app/modules/catalog/image_enhancement.py`, `backend/app/modules/media/media_enhancement.py`, `backend/app/platform/queueing.py`, `backend/app/platform/observability/worker_heartbeat.py`, `backend/app/migrations/versions/045_image_queue_hardening.py`, `backend/tests/integration/test_image_queue_concurrency.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Super Admin Communication usage reporting                                                            | §10.3, §11.3     | `backend/app/modules/notifications/models.py` owns the metadata-only `communication_delivery_events` ledger; auth-service records provider-accepted sends with unique delivery keys; `backend/app/modules/administration/communications_router.py` owns the compatibility read route and reads the ledger first                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `super-admin-frontend/src/components/CommunicationUsagePanel.tsx`, `super-admin-frontend/src/api/superAdmin.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Super Admin mail transaction log                                                                     | §10.3, §11.3     | `backend/app/modules/notifications/webhook_router.py` streams and verifies signed useSend callbacks, while `usesend_webhook.py` stores an idempotent, privacy-bounded ledger in `mail_transaction_events`; `backend/app/modules/administration/communications_router.py` exposes audited date-bounded filtering, exact/prefix filtering, correlation metadata, and pagination; the worker retains events for configurable 30–730 days with a bounded batch-count-per-cycle and independent commits                                                                                                                                                                                                                                                                                                                              | `super-admin-frontend/src/components/MailTransactionsPanel.tsx`, `super-admin-frontend/src/api/superAdmin.ts`; English/Tamil/Sinhala copy in `packages/shared/src/i18n/translations.ts`; migrations `031_mail_transaction_events` and `032_mail_transaction_correlation`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| AI product-image enhancement                                                                         | §7, §10.3        | `backend/app/modules/catalog/image_enhancement.py`, `backend/app/platform/storage/gemini_image.py`, `backend/app/platform/storage/mai_image.py`, `backend/app/platform/storage/openai_image.py`, `backend/app/platform/storage/image_provider_rate_limit.py`, `backend/app/platform/storage/image_provenance.py`, `backend/app/modules/catalog/models.py`, migrations `006_image_enhancement.py`, `009_image_enhancement_approval.py`, `042_gemini_batch_cost_controls.py`, `043_mai_queue_notifications.py`, `044_image_model_provenance.py`, and `045_image_queue_hardening.py`, `backend/app/modules/catalog/products_router.py`, `backend/app/modules/administration/router.py`; Media Gallery enhancement is separately owned by `backend/app/modules/media/media_enhancement.py` and shares the durable provider throttle | `admin-frontend/src/components/dashboard/AdminDashboard.tsx`, `admin-frontend/src/components/dashboard/MediaSection.tsx`, `packages/shared/src/components/common/NotificationMenu.tsx`, `auth-service/src/templates.ts`, `super-admin-frontend/src/App.tsx`, `super-admin-frontend/src/components/ImageEnhancementAuditPanel.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Super Admin nginx + deployment                                                                       | —                | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `nginx/nginx.conf` (superadmin server blocks), `nginx/snippets/super-admin-static.conf`, `docker-compose.prod.yml` (super-admin-frontend service), `.env.example` (SEED_SUPER_ADMIN_* vars)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| JWT/JWKS validation & permission gates                                                               | §5               | `backend/app/platform/auth/jwt_verifier.py`, `backend/app/platform/auth/jwks_cache.py`, `backend/app/platform/auth/dependencies.py`, `backend/app/platform/auth/access.py`, with no root compatibility alias (`backend/app/dependencies.py` must not exist; `backend/tests/test_architecture.py` enforces this)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `packages/shared/src/auth/token-manager.ts`, `packages/shared/src/api/client.ts`; tests: `backend/tests/test_security.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Onboarding & profile submission                                                                      | §6               | `backend/app/modules/buyers/onboarding_router.py`, `backend/app/modules/buyers/user_schemas.py`, `users_router.py`, and `locations.py` require the verified JWT phone and backend fields business/contact/district/city; province/street/business type are API-optional; direct phone mutation is blocked; legacy profile linking requires a verified real email match to an unlinked Buyer, and new profile success commits before response                                                                                                                                                                                                                                                                                                                                                                                    | `ProfileSetupScreen.tsx` additionally requires province for its selectors; street and business type are optional; shared `ProfileModal` owns later profile edits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Buyer portal UI/UX refresh                                                                           | §6–§9, §12.2     | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Buyer-only shell in `buyers-frontend/src/App.tsx`; auth layout and `SegmentedOtpInput.tsx`; catalog skeleton/virtualization in `CatalogView.tsx`; accessible spend chart and empty actions in `BuyerDashboard.tsx`; cart removal/review confirmation in `CartDrawer.tsx` and `CartContext.tsx`; modular design tokens in `packages/shared/src/styles/theme.css`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Admin portal UI/UX refresh & modular sections                                                        | §10, §12.2       | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `AdminAuthShell.tsx` shared by staff authentication states; `AdminHeader.tsx` responsive brand/status/account controls; `AdminDashboard.tsx` delegates URL parsing/serialization to `adminDashboardQuery.ts` and renders modular `OverviewSection.tsx`, `OrdersSection.tsx`, `BuyersSection.tsx`, `CatalogSection.tsx`, `ProductFormFields.tsx`, and `CategoryManagerDialog.tsx`; shared presentation rules in `packages/shared/src/styles/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Customer-facing business content and promotion publishing                                            | §10, §12.1       | `backend/app/modules/administration/business_content_router.py`, `content_schemas.py`, and `runtime_settings.py` own allowlisted business copy; `promotion_service.py` and migration `072_promotion_approvals.py` own reviewed banner publication                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Admin `BusinessContentSection.tsx` edits business copy; `PromotionWorkflowSection.tsx` owns product revisions, review, schedules, campaign confirmation, and user-initiated sharing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Internal task overdue view, comments, and reminders                                                  | §10, §11.3       | `backend/app/modules/tasks/{router.py,service.py,reminders.py}`; migrations `068_internal_tasks.py` and `070_task_comments_and_reminders.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Admin `tasks/{TasksSection.tsx,TaskComments.tsx}` and `admin-frontend/src/api/tasks.ts`; URL-owned overdue filter and current task visibility guards                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Buyer notification preferences                                                                       | §6, §9, §11.3    | `backend/app/modules/buyers/{features_router.py,features_schemas.py,models.py}` and `backend/app/modules/orders/lifecycle.py`; migration `071_buyer_order_update_preferences.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Buyer dashboard preference editor and `buyers-frontend/src/api/buyerFeatures.ts`; approval/invoice SMS remains separate The editor in `BuyerDashboard.tsx` restores last confirmed settings on failure and ignores late writes from another account.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Product promotions, review, banner scheduling, and campaign dispatch                                 | §10, §12.1       | `backend/app/modules/administration/{promotion_models.py,promotion_schemas.py,promotion_service.py,business_content_router.py,campaigns.py}`; migration `072_promotion_approvals.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Admin `PromotionWorkflowSection.tsx`, promotion API client, shared business-content hook; dispatch requires the exact approved immutable revision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Internal task overdue view, comments, and reminders                                                  | §10, §11.3       | `backend/app/modules/tasks/{router.py,service.py,reminders.py}`; migrations `068_internal_tasks.py` and `070_task_comments_and_reminders.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Admin `tasks/{TasksSection.tsx,TaskComments.tsx}` and `admin-frontend/src/api/tasks.ts`; URL-owned overdue filter and current task visibility guards                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Buyer notification preferences                                                                       | §6, §9, §11.3    | `backend/app/modules/buyers/{features_router.py,features_schemas.py,models.py}` and `backend/app/modules/orders/lifecycle.py`; migration `071_buyer_order_update_preferences.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Buyer dashboard preference editor and `buyers-frontend/src/api/buyerFeatures.ts`; transactional approval/invoice SMS remains a separate policy path The editor in `BuyerDashboard.tsx` restores last confirmed settings on failure and ignores late writes from another account.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Product promotions, approvals, banner scheduling, and campaign dispatch                              | §10, §12.1       | `backend/app/modules/administration/{promotion_models.py,promotion_schemas.py,promotion_service.py,business_content_router.py,campaigns.py}`; migration `072_promotion_approvals.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Admin `PromotionWorkflowSection.tsx`, promotion API client, shared business-content hook; campaign dispatch requires an approved immutable revision, and manual sharing uses the selected caption language                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Buyer approval / suspend / reject                                                                    | §6, §10.1        | `backend/app/modules/buyers/lifecycle.py`, `public.py`, Admin router and Administration router; migration 030 account context                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Admin `BuyersSection.tsx`, Buyer `AccountStatusScreen.tsx`, and Super Admin action matrix; business approval is independent of auth-service email verification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Optional multi-category product assignments                                                          | §7, §13, §14     | `backend/app/modules/catalog/models.py` (`ProductAdditionalCategory`), `service.py`, `products_router.py`, `router.py`, and migration `051_product_extra_categories.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `admin-frontend/src/components/dashboard/ProductFormFields.tsx` and `AdminDashboard.tsx`; Buyer filters use the existing cursor/offset catalog APIs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Catalog browse, categories & product gallery                                                         | §7, §13          | `backend/app/modules/catalog/models.py` (`ProductImage`, `ProductCategory`, `StagedProductUpload`), `backend/app/modules/media/models.py` (`MediaAsset`), `backend/app/modules/catalog/service.py`, `uploads.py`, `products_router.py`, `uploads_router.py`, `backend/app/modules/reporting/portal_router.py`, `backend/app/modules/media/router.py`, migrations `013_staged_product_uploads.py`, `020_media_library.py`, `023_feature_improvements.py`, and `033_catalog_category_refresh.py`                                                                                                                                                                                                                                                                                                                                  | Buyer `Header.tsx` provides Catalog and My orders workflow navigation; `CatalogView.tsx`, `CatalogToolbar.tsx`, `ProductCard.tsx`, `ProductDetailDrawer.tsx`, and `CartContext.tsx` render/filter results; search remains URL-backed in the catalog toolbar, mobile banners are hidden and the compact product grid uses two columns from 360px, mobile filters report selected state, and the grid uses equal-height implicit rows and full-height card wrappers so purchasing controls align despite optional promotional content; the canonical category set is maintained by migration 033; Admin stock visibility: `CatalogSection.tsx`, `ProductFormFields.tsx`, `ProductDetailModal.tsx`; Media Gallery/picker: `MediaSection.tsx`, `MediaPickerModal.tsx`                                                                                                                                                                                                                                                                                                                                                         |
| Admin Media Gallery                                                                                  | §10, §12.2       | `backend/app/modules/media/router.py`, `backend/app/modules/media/media_enhancement.py`, `backend/app/modules/media/models.py`, migration `020_media_library.py`, RustFS object storage (`backend/app/platform/storage/object_storage.py`); list query enforces `image/%` MIME types                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `admin-frontend/src/components/dashboard/MediaSection.tsx`, `MediaPickerModal.tsx`, `CameraCaptureModal.tsx`, `ProductFormFields.tsx`, `admin-frontend/src/api/media.ts`; invoice PDFs do not appear in the gallery; catalog sync preserves owned object keys for gallery images and standalone primary images, including configured bucket-path public bases; camera fallback and error handling are covered by `admin-frontend/src/test/CameraCaptureModal.test.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Admin product detail modal and descriptions                                                          | §7, §12.2, §13   | `backend/app/modules/catalog/models.py`, `backend/app/modules/catalog/products_router.py`, migration `016_product_description.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `admin-frontend/src/components/dashboard/ProductDetailModal.tsx`, `CatalogSection.tsx`, `ProductFormFields.tsx`, and `admin-frontend/src/api/catalog.ts`; view-only modal, ordered image gallery, operational metadata, description editing, URL-restorable `productId`, and existing editor reuse                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Cart                                                                                                 | §8.1             | — (client-side only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `buyers-frontend/src/contexts/CartContext.tsx`, `buyers-frontend/src/components/catalog/CartDrawer.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Order submission: idempotency, locking, snapshots, price warnings                                    | §8.2, §8.3       | `backend/app/modules/orders/router.py` (`create_order`, `_payload_hash`, `_lookup_idempotency`), `backend/app/modules/orders/schemas.py` (`OrderCreate`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `buyers-frontend/src/api/orders.ts`; tests: `backend/tests/test_orders.py` (creation + idempotency blocks)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Order state machine & stock effects                                                                  | §9, §7.2         | `backend/app/modules/orders/state_machine.py` owns pure policy; `orders/lifecycle.py` coordinates inventory, history, audit, communication, and invoices; migration `058_explicit_fulfillment.py` distinguishes untouched lines from explicitly saved zero quantities; routes, expiry, shipment, and override delegate to it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | tests: `test_orders.py`, `test_inventory_lifecycle.py`, `test_invoices.py`, `test_reservation_expiry.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Buyer order history & detail                                                                         | §9               | `backend/app/modules/orders/router.py` (`list_orders`, `order_detail`, `_get_owned_order`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `buyers-frontend/src/components/dashboard/buyer/BuyerDashboard.tsx`, `buyers-frontend/src/components/common/TrackingDrawer.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Buyer order cancellation                                                                             | §9, §10.2        | `backend/app/modules/orders/router.py` (`cancel_order`), `backend/app/modules/orders/state_machine.py` (cancellation from submitted/approved/processing), `backend/app/modules/inventory/services.py` (stock release), `auth-service/src/templates.ts` (`admin-order-cancelled`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `TrackingDrawer.tsx` cancellation dialog accepts an optional reason; `buyers-frontend/src/api/orders.ts` supplies the default; tests cover approved/processing success and dispatched rejection                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Admin order review: list, detail, approve, reject, alter, fulfilment, shipment                       | §10.2            | `backend/app/modules/orders/admin_router.py` (`POST .../approve`, `POST .../reject`, `POST .../alter`, `PATCH .../status`, `PUT .../items`, `POST .../shipment`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `admin-frontend/src/components/dashboard/OrdersSection.tsx`, `AdminOrderDetailModal.tsx` (modification UI with reason-code select + custom reason), `admin-frontend/src/api/adminOrders.ts` `AdminOrderDetailModal.tsx` owns action feedback and explicit refresh recovery.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Versioned buyer PDF invoices & Text.lk SMS                                                           | §9, §10.2        | `orders/lifecycle.py`, `invoice_tokens.py`, `invoice_cleanup.py`, `router.py`, `invoice_generator.py`, bundled `backend/app/assets/atc-logo-transparent.png`, SMS outbox, migrations 021 and 030                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Buyer invoice actions; official-logo PDF branding with current Alpha Trade Centre contact details; current-state/version/revocation enforcement and retryable archived-object cleanup; invoice and inventory lifecycle tests Buyer retrieval and retry live in `buyers-frontend/src/components/common/InvoiceActions.tsx` and `buyers-frontend/src/api/orders.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Buyer Order Cancellation & Admin Email Alerts                                                        | §9, §10.2, §11   | `backend/app/modules/orders/router.py`, `backend/app/modules/orders/state_machine.py`, `backend/app/modules/inventory/services.py`, `auth-service/src/templates.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `buyers-frontend/src/components/common/TrackingDrawer.tsx`, `buyers-frontend/src/api/orders.ts`, `packages/shared/src/i18n.tsx`; tests: `backend/tests/test_orders.py`, `auth-service/test/templates.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Admin product management, categories & bulk upsert                                                   | §13              | `backend/app/modules/catalog/products_router.py` (strict create/detail/list/SKU/status plus bulk; stock optional; SKU optional with server-side auto-generation; explicit `null` returns 422), `backend/app/modules/catalog/sku.py` (unique `ATC-{CAT}-{YYMMDD}-{RAND}` SKU generation with 5-attempt collision retry; exhaustion returns `409 SKU_ALREADY_EXISTS`), `backend/app/modules/catalog/uploads_router.py` (validated staged single/multi upload and release), `backend/app/modules/catalog/uploads.py` (claim and cleanup worker), migrations `013_staged_product_uploads.py`, `014_product_optimistic_lock.py`, and `033_catalog_category_refresh.py`; pack size is optional, and product mutation responses refresh the server timestamp before serialization                                                      | `admin-frontend/src/components/dashboard/AdminDashboard.tsx` (product text validation and server-error mapping), `CatalogSection.tsx`, `ProductFormFields.tsx` (SKU optional on create and editable for existing products; enhancement previews preserve originals), `CategoryManagerDialog.tsx`, `admin-frontend/src/api/catalog.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| In-app notifications                                                                                 | §11.3            | `backend/app/modules/notifications/router.py`, `service.py`, `realtime.py`, `models.py`, unread count in `backend/app/modules/reporting/portal_router.py`, and producer-owned recipient selection in `orders/router.py`, `orders/claims_router.py`, `buyers/onboarding_router.py`, and `buyers/lifecycle.py`; mixed-role SQL coverage in `backend/tests/integration/test_notification_recipient_ownership.py`; campaign producers retain their own policy                                                                                                                                                                                                                                                                                                                                                                       | `packages/shared/src/api/client.ts` + `notification-stream.ts` provide authenticated fetch SSE and chunk-safe parsing; `useNotifications.ts` invalidates the existing key, reconnects, and keeps a 60-second safety refresh; `NotificationMenu.tsx` fetches buyer/staff rows, marks them read, and routes order entities; Admin and Super Admin headers expose the menu                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Transactional email & SMS outboxes                                                                   | §11              | `backend/app/modules/notifications/outbox.py`, `backend/app/modules/notifications/email_outbox.py`, `backend/app/modules/notifications/sms_outbox.py`, `backend/app/platform/email/service.py`; order/account producers pass contextual status, reason, and reference data; claims commit before provider I/O, stale claims consume bounded retries, and stable delivery keys persist; invoice and promo SMS queue through `sms_outbox`                                                                                                                                                                                                                                                                                                                                                                                         | `auth-service/src/mailer.ts`, `auth-service/src/templates.ts`, `auth-service/src/sms.ts`, `auth-service/assets/atc-logo-email.png`; tests: `auth-service/test/templates.test.ts`, `auth-service/test/mailer.test.ts`, `auth-service/test/sms.test.ts`, `backend/tests/test_mail_context.py`, `backend/tests/test_orders.py`, `backend/tests/test_invoices.py`, `backend/tests/test_outbox.py`, `backend/tests/test_worker.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Business audit trail                                                                                 | §16              | `backend/app/platform/observability/audit.py` (`AuditEvent`, `record_audit_event`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | auth audit: Better Auth `auth_audit_logs` (§14)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Admin Overview and buyer-order activity                                                              | §10.1            | `backend/app/modules/reporting/portal_router.py`, `backend/app/modules/reporting/schemas.py`; compatibility snapshot model remains in `backend/app/modules/reporting/models.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `admin-frontend/src/components/dashboard/OverviewSection.tsx`, `admin-frontend/src/hooks/useAdminData.ts`, `admin-frontend/src/components/dashboard/AdminDashboard.tsx`, `packages/shared/src/hooks/usePortalData.ts`, `packages/shared/src/api/portal.ts`, `packages/shared/src/api/generated.ts`, `packages/shared/src/i18n/translations.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Pagination contract                                                                                  | §13.4            | `backend/app/platform/database/pagination.py` plus Catalog V2 cursor helpers in `backend/app/modules/catalog/service.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | fixed 10-row buyer order/Admin list requests, endpoint-specific Super Admin/database/log limits, and cursor state in buyer `CatalogView.tsx`; shared `Pagination.tsx` provides accessible numbered controls                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Localization (en/si/ta)                                                                              | §12.1            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `packages/shared/src/i18n.tsx`, catalog/business-content/notification locale resolvers, `auth-service/src/templates.ts`; tests: `packages/shared/test/i18n.test.ts`, backend locale/outbox tests, and `docs/localization/TRANSLATION_UAT_CHECKLIST.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Password visibility across auth flows                                                                | §5, §12.2        | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `packages/shared/src/components/common/PasswordField.tsx` and shared `packages/shared/src/styles/`; consumed by Buyer, Admin, and Super Admin sign-in, registration, recovery, and MFA password inputs; component coverage in `packages/shared/test/PasswordField.test.tsx` and cross-portal coverage in `e2e/critical-journeys.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Responsive portal navigation and accessible list patterns                                            | Implemented      | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `AdminDashboard.tsx`, `CatalogView.tsx`, `BuyerDashboard.tsx`, `super-admin-frontend/src/App.tsx`, `packages/shared/src/components/common/Dialog.tsx`, `ResponsiveTable.tsx`, and shared `packages/shared/src/styles/`; mobile navigation uses drawers, tables become labeled cards, action targets are at least 44px, search remains in document flow, and migrated sections/filters use React Router URL APIs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| URL-authoritative navigation state and its gates                                                     | Implemented      | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `buyers-frontend/src/App.tsx`, `buyers-frontend/src/components/catalog/CatalogView.tsx`, `buyers-frontend/src/components/dashboard/buyer/BuyerDashboard.tsx`, `admin-frontend/src/App.tsx`, `admin-frontend/src/components/dashboard/adminDashboardQuery.ts`, `super-admin-frontend/src/App.tsx`, `packages/shared/src/components/common/NotificationMenu.tsx`; gates: `scripts/check-navigation-architecture.mjs`, `scripts/check-navigation-requirements.mjs`, `scripts/navigation-requirements.mjs`, `e2e/navigation-regressions.spec.ts`, `.github/workflows/navigation-stability.yml`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Icon-led responsive controls and tooltips                                                            | Implemented      | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Shared `IconButton` and `Tooltip` primitives use Lucide icons, 44px touch targets, keyboard-focus tooltips, accessible names, loading/disabled states, contextual action copy, and reduced-motion behavior across buyer, Admin, and Super Admin controls; primary and destructive actions retain visible labels                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Collapsible portal side panels                                                                       | Implemented      | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Buyer `CatalogView.tsx` filter rail, Admin `AdminDashboard.tsx` navigation rail, and Super Admin `SuperAdminNavigation.tsx` expose localized collapse/expand controls; `localStorage` restores desktop preferences, while mobile layouts use drawer/scrim behavior and preserve keyboard access                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Shared brand logo & assets                                                                           | —                | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `packages/shared/src/components/common/BrandLogo.tsx` (SVG, `variant` prop), `packages/shared/src/assets/atc-logo-transparent.png`, `atc-logo-white.png`, `packages/shared/src/assets.d.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Brand color and theme system (Tailwind CSS 4)                                                        | —                | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `packages/shared/src/styles/app.css` & `theme.css`: `@theme` tokens `--color-brand`, `--color-brand-dark`, `--color-brand-soft`, `--color-ink`, `--color-success`, `--color-warning`, `--color-error`, typography (`DM Sans`, `Manrope`); modular UI primitives in `packages/shared/src/components/ui/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Admin mobile navigation                                                                              | —                | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `admin-frontend/src/components/layout/AdminHeader.tsx` (hamburger `Menu` trigger), `admin-frontend/src/components/dashboard/AdminDashboard.tsx` (`.adminNavScrim`, `.dashNav.show`), `admin-frontend/src/App.tsx` (`adminNavOpen` state); responsive toolbars and touch-sized actions are shared through `packages/shared/src/styles/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Icon-led actions and compact mobile controls                                                         | §12.2            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `packages/shared/src/components/common/IconButton.tsx` and `Tooltip.tsx` are the shared source for compact edit, view, close, refresh, filter, pagination, image, cart, and navigation controls; tooltips appear on hover/focus, labels remain available to screen readers and touch users, and high-consequence actions keep visible text                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Admin catalog search, category, stock & archive filters                                              | —                | `GET /api/v1/admin/products`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `CatalogSection.tsx`: URL-restorable server filters and fixed 10-row pagination; catalog loading/errors are isolated from orders and buyers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Admin product detail modal                                                                           | §12.2, §13       | `GET/PATCH /api/v1/admin/products/{product_id}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Catalog rows open an accessible, view-only modal with ordered image gallery with lightbox viewer, approved enhancement previews, stock status indicators, SKU copy button, description, operational metadata, timestamps, and an Edit action that reuses the existing product editor; `productId` is preserved in the URL alongside catalog filters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Admin Buyer status actions and filters                                                               | —                | `GET /api/v1/admin/buyers`, `PATCH /api/v1/admin/buyers/{buyer_id}/status`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `BuyersSection.tsx` owns the URL-restorable list and row actions. `AdminDashboard.tsx` shows action feedback and checks the exact Buyer after an unconfirmed change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Super Admin control plane                                                                            | §5.4, §10.3      | `backend/app/modules/administration/router.py`, `backend/app/modules/administration/database_inspector.py`, `backend/app/platform/auth/admin_client.py`, `backend/app/modules/administration/runtime_settings.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Separate `super-admin-frontend/` workspace with Database and Logs panels; not part of `admin-frontend`; `nginx/snippets/super-admin-static.conf`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Monorepo workspace & shared package                                                                  | —                | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `pnpm-workspace.yaml` (`buyers-frontend`, `admin-frontend`, `super-admin-frontend`, `packages/shared`, `auth-service`), `packages/shared/package.json` (source-only exports), root `package.json` aggregate scripts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Portal feedback and private artifacts                                                                | §10.3, §11       | `backend/app/modules/feedback/` owns authenticated submissions, canonical diagnostics/screenshot artifacts, private storage access, 14-day expiry, and paginated orphan cleanup; migrations `035_portal_feedback.py`, `036_feedback_artifacts.py`, and `037_feedback_artifact_retention.py`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `packages/shared/src/components/common/FeedbackDialog.tsx` and `packages/shared/src/diagnostics/screenshot.ts` provide the shared modern-CSS-compatible Buyer/Admin capture flow; `super-admin-frontend/src/components/FeedbackPanel.tsx` provides protected review; see `docs/PORTAL_FEEDBACK.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Database schema & migrations                                                                         | §14              | Feature-owned SQLAlchemy models under `backend/app/modules/`, head `080_buyer_optional_names`; bounded engine configuration in `backend/app/platform/database/database.py`; new revisions require literal compatibility/recovery metadata and existing revisions are immutable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | PostgreSQL 18.7 runtime/CI; PostgreSQL 19 is exercised only through an isolated test-image override; `scripts/check_migration_safety.py` validates the graph and metadata in `check:phase`, while production compares the staged tree with deployed source and blocks changed historical or high-risk migrations before build/activation; migrations 048–051 add Catalog Staff onboarding, category-name uniqueness, category hierarchy, and optional product-category assignments; migration 053 defaults existing products to Each without repricing and leaves historical order units unknown; migration 054 widens the checks without rewriting rows; migration 055 adds configurable product compositions and immutable order snapshots under recovery control; migration 056 adds bounded image-attempt diagnostics; migrations 031–047 retain the current communication, catalog, feedback, performance, campaign, responsive-image, cost-control, provenance, queue-hardening, Buyer-feature, and reservation-invariant history; migration 077 adds recovery-controlled append-only Facebook publication attempts |
| Tests                                                                                                | §20              | Fast backend tests in `backend/tests/`; real PostgreSQL cases in `backend/tests/integration/`; `pytest.ini`; `backend/requirements-test.txt`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Hosted `.github/workflows/ci.yml` runs fast checks; `.github/workflows/release-gate.yml` runs coverage, integration, and blocking E2E; restore drills remain manual, with `bun run test:ci` as the complete local release gate                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Deployment & operations                                                                              | §18, §19         | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `docker-compose.prod.yml`, `nginx/` (`nginx.conf`, `snippets/static.conf`, `snippets/admin-static.conf`, `snippets/super-admin-static.conf`), `scripts/issue-cert.sh` (`CERT_EXTRA_DOMAINS`), `scripts/renew-cert.sh`, `scripts/create-release-recovery-point.sh`, `scripts/record-recovery-point.py`, `docs/PRODUCTION_DEPLOYMENT.md`, `docs/DEPLOYMENT.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Reliability and debugging                                                                            | §17–§20          | `backend/app/platform/http/`, `database/`, `observability/`, `storage/`; durable feature jobs under `backend/app/modules/*`; `scripts/diagnose.py`; `infra/github-runners/deploy-commit`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Shared `ErrorBoundary`, request-ID-aware `RequestError`, `docs/RELIABILITY.md`, `docs/DEBUGGING.md`, and AI maps in `AGENTS.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Sanitized production incident bridge                                                                 | §18, §20         | `infra/aws/incident-bridge/handler.mjs`, `infra/aws/deploy-monitoring.sh`, `infra/aws/deploy-incident-bridge.sh`, and `scripts/diagnose.py` incident mode                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `.github/workflows/incident-remediation.yml` performs hosted trust validation before bounded read-only collection on `alphatrade-prod`; `docs/AWS_MONITORING.md` owns GitHub App, SSM, smoke-test, recovery, and removal operations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Daily production maintenance loop                                                                    | §19              | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `docs/MAINTAINER_LOG_OPERATIONS.md`: non-interactive credential policy, loopback Loki/Grafana observation, authenticated redacted API fallback, correlation tracing, validation/deployment gates, and post-deployment checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Base-domain configuration                                                                            | §18, §19         | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `.env` `BASE_DOMAIN` is the single hostname root; `nginx/Dockerfile` generates host routing; Vite receives `VITE_BASE_DOMAIN`; certificate SAN defaults derive from the same value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

Super Admin OTP delivery-failure copy is selected in
`super-admin-frontend/src/App.tsx`; localized strings live in
`packages/shared/src/i18n/translations/`. It remains distinct from the buyer
registration message for `OTP_DELIVERY_UNAVAILABLE`.

### 24.3 Conventions for navigating

-**Routers** are thin: validation via the owning module's `schemas`, business rules in the
module's services, persistence via the module's models. Search router files for endpoint paths
(`@router.get/post/patch/put`); `backend/app/platform/` holds cross-cutting infrastructure
(auth, http, database, email, sms, storage, observability, settings).

- **Cross-cutting effects** of order transitions (history, stock, audit, notification, email,
  invoice issuance/revocation) are centralized: pure policy in
  `backend/app/modules/orders/state_machine.py`, side effects in
  `backend/app/modules/orders/lifecycle.py`; routes and workers delegate to that lifecycle
  service.
- **Feature flags** live in `backend/app/platform/settings/config.py`; new reservation behavior
  uses the effective runtime `enable_inventory` value, while existing order-owned reservation
  effects follow `inventory_reservation_active` so later flag changes cannot strand stock.
  Runtime-editable settings live in `backend/app/modules/administration/runtime_settings.py`.
- **Tests mirror endpoints**: fast unit tests use `conftest.py`'s queued `FakeSession`;
  `backend/tests/integration/` uses migrated PostgreSQL for concurrency and transaction behavior;
  `e2e/` owns cross-service and browser journeys without public test routes.
- **Invoice and edge authorization**: `backend/app/modules/orders/router.py` applies live-profile,
  ownership/support, Admin OTP, and Super Admin elevation checks before invoice rendering;
  `backend/app/platform/auth/access.py` owns the shared gates. Preference initialization and PATCH
  locking live in `backend/app/modules/buyers/features_router.py`; canonical and legacy edge
  selectors live in `nginx/snippets/api.conf` and `nginx/nginx.dev.conf`.
  Production trust is generated by `nginx/19-trusted-ingress.sh`; the internal
  proxy network is declared in `docker-compose.prod.yml`.
  `scripts/verify-proxy-boundary.py` verifies real Nginx throttling and persisted
  audit addresses using disposable containers and the actual audit writer.

- **Status vocabulary**: order statuses appear only in `backend/app/modules/orders/state_machine.py` (`ORDER_STATUSES`); UI rendering of delivery progress is in `BuyerDashboard.tsx`.

### 24.4 Operational pointers

Dependency updates are configured in `.github/dependabot.yml`, with package
constraints in the owning workspace `package.json` and resolved versions in
the root `pnpm-lock.yaml`. Backend Python ranges live in
`backend/requirements*.in`; `bun run lock:py` regenerates the hashed
`requirements*.txt` locks that images and CI install. See [GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md#dependency-updates)
for the update schedule, lockfile boundary and review requirements.

Catalog Staff onboarding — the `catalog-staff-welcome` template, the temporary
password and email-OTP completion route, invitation resend with credential
rotation and session revocation, and the `password_change_required` column added
by migration 048 — is owned by [API](./API.md) and
[Email templates](./EMAIL_TEMPLATES.md); account-permission boundaries are in
[Portal access](./PORTAL_ACCESS.md). The route and status names above are the
lookup keys for that material.

Backup verification is owned by `scripts/backup-postgres-archive.sh`,
`scripts/backup-rustfs-to-sharepoint.sh`, `scripts/verify-rustfs-backup.sh` and
`scripts/verify-media-references.py`. Tests in
`backend/tests/test_postgres_archive_job.py` cover upload failures, remote
checksum mismatch, plain shell configuration, recent/full manifest generation
and preservation of the last successful report on a failed manifest scan.
`backend/tests/test_backup_health.py` and `test_record_recovery_point.py` cover
required checksum validation. URL layout regressions live in
`backend/tests/test_media_reference_urls.py`. The release and recovery
procedure is documented in [Deployment](./DEPLOYMENT.md).
The bounded recovery job history is selected by last update in
`scripts/alphatrade_recovery_controller.py`; its ordering regression is covered
by `backend/tests/test_recovery_control_plane.py`.
`backend/tests/test_release_checkpoint.py` runs the remote health/post-health shell
with a stdin-consuming Docker stub, proving that the checkpoint executes and
that a checkpoint failure propagates to the deployment result.

The optional hourly Neon query mirror is owned by `scripts/neon-mirror.py`,
`scripts/neon-mirror-publisher.py`, `scripts/neon-mirror-source.py` and
`infra/neon-mirror/bootstrap.mjs`; dedicated units live in `infra/systemd/`.
Its root-only `schema-baseline.json` approval binds both endpoint identities and
exact catalog hashes after a verified schema import; the job never creates approvals.
`backend/tests/test_neon_mirror.py`, `test_neon_mirror_publisher.py`,
`test_neon_mirror_source.py` and `test_neon_mirror_deployment.py` cover failure,
credential and deployment boundaries; `infra/neon-mirror/bootstrap.test.mjs`
checks the administrative connection/schema contract. Run the Node contract
suite with `bun run test:neon-mirror` and installed freshness check with
`bun run backup:neon:health`. The deployment procedure and query-only limitations
are owned by [Deployment](./DEPLOYMENT.md).

`scripts/install-backup-services.sh` also installs and starts the recovery
controller. Its persistent runtime directory permits only root and service
group `999`; `backend/tests/test_recovery_control_plane.py` covers decoding
kernel peer credentials and rejecting unauthorized callers.

Internal capability navigation (§24 supplement): registry definitions live in
`backend/app/platform/auth/permissions.py`; the frozen SQL snapshot lives in
`backend/app/migrations/versions/061_internal_capabilities.py`. Focused regression
coverage is in `backend/tests/test_internal_capabilities.py` and
`backend/tests/integration/test_internal_capabilities.py`. There is no new menu or
HTTP endpoint in T001. Later tasks must classify each added method/path explicitly.

Order activity persistence (§24 supplement):
`backend/app/modules/orders/activity_models.py` owns private notes;
`backend/app/modules/orders/models.py` owns nullable history snapshots.
`backend/app/migrations/versions/062_order_activity.py` installs private storage and
its append-only trigger. `backend/tests/integration/test_internal_order_activity.py`
covers migration preservation, note constraints, buyer privacy and rollback/re-upgrade.

Private order activity (§24 supplement):
`backend/app/modules/orders/activity_router.py`, `activity_service.py` and
`activity_schemas.py` own the Admin-only read model. The exact GET entry is in
`backend/app/platform/auth/route_inventory.json`; shared Buyer order-detail schemas
are intentionally unchanged. Lifecycle/submission writers capture future names
through history_actor_snapshot; old rows are labeled from current profiles or unknown.

Private note command (§24 supplement): append_order_note in the activity service
owns UUID serialization, order locking and metadata-only audit. The activity router
uses the existing commit-before-response transaction owner and exact orders.manage
policy entry with support_forbidden. Note input and output contracts are in
activity_schemas.py; client errors retain the platform envelope. No order transition
or stock side effect is introduced.

Admin order activity UI (§24 supplement):
`admin-frontend/src/api/orderActivity.ts` consumes the generated private schemas;
`components/dashboard/orders/OrderActivityPanel.tsx` is mounted by
`AdminOrderDetailModal.tsx` and contributes to its existing dirty-state callback.
Private drafts remain in memory, retain sealed retry body/UUID across close/reopen,
and are cleared on principal/access transitions. Focused regression coverage is
`admin-frontend/src/test/OrderActivityPanel.test.tsx`, including real parent-modal
composition, escaped content, permission denial, pagination and late-response fencing.

Location foundation (§24 supplement):
`backend/app/modules/inventory/location_models.py` and `location_schemas.py`
own the master/strict commands, registered through `model_registry.py`.
`063_inventory_ledger.py` owns the bounded parent-kind/immutability/version guards
and explicitly virtual seeds. `backend/tests/integration/test_internal_locations.py`
verifies invalid ancestry, sibling/root uniqueness, system protection and localized
bounds on isolated PostgreSQL. The historical T006-only additive rollback rehearsal
is superseded by T009: current 063 refuses downgrade and preserves facts for
recovery-controlled forward recovery. T007 services/routes and T009 constrained
balance/allocation persistence and T010 canonical posting are present; T011 opening
reconciliation and order lifecycle adapters are present; physical command/catalog
conversion remains a later task.

Location API (§24 supplement): `backend/app/modules/inventory/location_router.py`
composes collection GET/POST and versioned node PATCH; `location_service.py` owns
fresh authorization, UUID serialization, root-to-node locks, scoped literal search,
immutable command receipts and transaction-owned audit. Their exact policies are
in `route_inventory.json`, and the schemas are generated into shared API types.
No hard-delete or stock command is added by this stage.

Inventory navigation/UI (§24 supplement): `AdminDashboard.tsx` lazy-loads
`inventory/InventorySection.tsx` only for inventory.read; `adminDashboardQuery.ts`
owns section=inventory, inventoryTab=locations (default omitted), locationParent
(canonical bigint text), locationSearch and locationPage. LocationsPanel mounts
bounded hierarchy links, filters, pagination and versioned editors through the
owning `admin-frontend/src/api/inventory.ts` generated types. Editor drafts feed
existing App dirty-navigation protection; support/read-only users cannot mount
write controls. UX-043 associates location-code, name and hierarchy errors with
the form. Archived parents and protected locations have their own guidance.
The picker distinguishes an empty branch from an unavailable list and disables
stale choices. `internal-locations.test.tsx` and App mobile navigation cases own
focused regressions. T018 adds the implemented Balances/Movements tabs and T021 adds Stock corrections;
Count UI remains pending. T021 owns inventoryAdjustment, inventoryProposal and
inventoryAdjustmentStatus; inventoryCommand scopes an exact ledger drilldown.

Inventory ledger persistence (§24 supplement):
`backend/app/modules/inventory/ledger_models.py` owns InventoryBalance,
InventoryCommand, StockMovement and ReservationAllocation; model_registry.py
registers them explicitly. `063_inventory_ledger.py` freezes DDL, active-bin and
line-product guards, append-only facts, completed-command constraints and deferred
conservation. Product/Order own readiness/unit/effect columns; the existing
available_stock property excludes non-sellable stock. `location_service.py` and
its database guard reject archive of nonzero balances or allocated bins.
`test_internal_inventory_ledger.py` covers real commits, migration preservation,
integer bounds, isolation races and no-effect refusal. T012 now replaces submission's
counter-only reservation and T013 replaces lifecycle effects; T014 physical command
APIs and T015 catalog writer boundaries are present; T016 availability consumers are unified; T017 bounded inventory reads are present; T018 quantity/history UI is implemented locally; later wave acceptance remains pending. Do not
activate this partial inventory wave.

Inventory posting (§24 supplement): `backend/app/modules/inventory/ledger_schemas.py`
owns frozen internal BalanceDelta/AllocationChange/InventorySource/InventoryResult;
these are not direct HTTP request schemas. `ledger_service.py` owns
post_inventory_command, the operation fence and assert_inventory_totals. The
optional reference is existing command provenance; request IDs are excluded from
intent hashing. Callers own commit and must take policy/operation fences before
pre-acquiring order/header locks. Orders retains lifecycle decisions; minimal Core
ownership projections avoid a reverse feature-service dependency. The existing
inventory public facade and stock writers are unchanged at T010. PostgreSQL posting
coverage lives beside T009 constraints in test_internal_inventory_ledger.py.

Legacy opening (§24 supplement): `backend/app/modules/inventory/bootstrap.py` owns
bounded read_opening_products and initialize_product_inventory. The operator CLI
is `scripts/initialize_inventory_ledger.py`: default read-only plan, explicit
reviewed-hash apply, format-2 cluster/database/schema binding and one product
transaction at a time. An unreadable cluster identifier fails closed; actual production
connection/role and physical-clone identity require independent operator verification.
It never creates physical locations or enables inventory. PostgreSQL coverage is
`test_internal_inventory_bootstrap.py`; conftest.py has opt-in virtual seed/opening
fixtures rather than changing legacy order tests before their adapters exist.
Staff/system command replay is deliberately resolved before mutable-line lookup,
so the original opening receipt survives a legitimate later order-line removal;
Buyer replay still checks live order ownership before returning data.

Location-aware checkout (§24 supplement): `inventory/reservations.py` owns frozen
ReservationDemand, new_order_inventory_id, prepare_order_reservation and
reserve_order_inventory. Inventory's public facade exposes those boundaries;
`services.reserve_stock_for_items` is now asynchronous delegation, never a counter
mutation. `orders/router.py` establishes the private effect fence and earlier locks,
flushes order/line snapshots, awaits the adapter and refreshes its effect version.
`test_internal_inventory_order_races.py` exercises real signed Buyer HTTP, two-Buyer
stock contention, duplicate lines, immutable replay, audit/commit rollback, disabled
tracking, quarantine/physical priority and new-bin preparation races. A false persisted
reservation-owner flag rejects reserve before any allocation in both adapter and
primitive. Public status remains the existing HTTP 200 (not the story's illustrative
201); generated request/response shapes are unchanged.

Order lifecycle inventory (§24 supplement): `inventory/reservations.py` owns stable
per-order scope/effect fencing, whole-batch preparation and release/dispatch/resize
adapters. `services.py` delegates using exact order/line IDs. `orders/lifecycle.py`
retains transition, implicit fulfilment, invoice and outbox decisions; Admin/Buyer
routers and expiry establish fences before row locks. Persisted reservation ownership
survives runtime disable. Dispatch requires the lifecycle's persisted decision,
consumes picked allocations first and releases every unshipped reservation/pick.
Alter stays submitted-only reduction/removal, releasing allocations before deleting
lines; immutable per-line movement IDs survive deletion. Reapproval reserves under
fresh availability at a new effect version; same-state returns before a new effect.
Expiry retains the canonical lifecycle with a system actor and deterministic effect,
nonblocking scope/row selection and all-batch resource preparation. Transaction-bound
session markers prevent stale lock assumptions on worker reuse. The 255-case migrated
cohort covers original lifecycle cases plus new races/rollback/explicit-zero paths;
receipt/pick/catalog adapters and whole-wave activation remain pending.

Documented inventory commands (§24 supplement, T014):
`inventory/movement_schemas.py` owns strict ReceiptCreate, TransferCreate and PickCreate;
`movement_router.py` provides POST receipts/transfers under `/api/v1/admin/inventory`.
`movement_service.py` owns normalized request hashing, free-state availability and
posting adapters. `orders/picking_router.py` provides POST orders/{order_id}/picks;
`picking_service.py` owns fresh capabilities, per-order scope/header locks,
approved/processing membership and effect-version checks. The inventory public facade
exposes bounded DTO/command boundaries; no reverse inventory-to-orders service import
is added. `ledger_service.py` resolves canonical operator-body replay before mutable
resources while retaining existing internal/lifecycle intent hashes. Exact replay
can return the original receipt after dispatch/cancellation, following fresh authority.
All three routes are support-forbidden and commit before success. Their generated
contracts expose canonical string IDs and no client-supplied deltas/cost/sales fields.
`test_internal_inventory_movements.py` owns real signed bearer, physical movement,
concurrency, no-effect denial and audit rollback coverage. There is no command UI or
carrier integration at this task; whole-wave activation remains prohibited.

Catalog inventory boundary (§24 supplement, T015):
`catalog/validation.py::validate_projected_product` rejects effective existing-product
stock changes with USE_INVENTORY_ADJUSTMENT. `products_router.py` preserves omitted
PUT/canonical bulk stock; compatibility bulk forwards only supplied stock and retains
its row precondition through BulkProductUpsert. Legacy single POST remains create-only.
`platform/inventory_hooks.py` is one composition boundary with explicit preparation,
initialization and unit-validation callbacks; it imports no domain models and fails
closed if a required writer is missing. `main.py` registers inventory's public handlers.
Preparation reserves private product IDs/UUID fences and virtual ancestry before any
catalog category/product locks. Both single-create seams and bulk call the initializer
after flush and before commit. `inventory/product_initialization.py` records declared
initial stock as a virtual opening, including zero readiness, never a past receipt or
invented physical placement. The callback does not commit, enable inventory or repair
legacy rows. Catalog explicitly reloads its category collection after posting refresh.

Unit changes require empty product counters, balances and allocations; any existing
active customer_price_rules relation must first be archived. Allowed changes increment
inventory_unit_version once without multiplying quantities or rewriting order/movement
snapshots. T035/T036 still own the full pricing-rule schema/API; T027 must enforce historic
return basis/version matching. A partial-future-schema probe tests the active-rule gate
without claiming those later features exist. ProductReplace's normalizer overrides its
parent once, so a derived standard-unit label clear is valid while explicit client null
still fails. `test_internal_catalog_inventory_boundary.py` owns real-PG creation,
rollback, stock fencing, mixed-batch lock-wait and unit/history evidence. Pure catalog
unit suites use an explicit boundary double; production identity/stock checks remain
intact. T015 does not complete the overall inventory wave or authorize activation.

Sellable availability (§24 supplement, T016): Product.available_stock is the existing
selling-unit formula. Catalog service/router SQL filters and facet metadata, Buyer
draft Core projection, portal KPI SQL, cockpit catalog aggregate and stock-alert Core
projection/worker now subtract non_sellable_stock consistently. The cockpit owner is
included because source inspection found the same consumer outside the initial file
list. AdminProductDetailResponse adds nullable onHandStock, nonSellableStock,
availableStock and inventoryInitialized; _product_out fills observed persisted values
without inventing values for unavailable metadata. The existing catalog.read →
inventory.read prerequisite remains the authority. Buyer payloads add no damaged/bin
quantities and retain opt-in exact-stock behavior. Disabled semantics and existing
Admin/Super Admin disabled captions are preserved. test_internal_stock_projection.py
covers real consumer parity, two existing alert cycles, hidden/opted-in stock,
readiness and disabled behavior. The closed consumer inventory, remaining invariant
comparisons and exact verification limits are in IMPLEMENTATION-CHECKLIST.md.

Inventory readers (§24 supplement, T017): read_router.py registers two bounded,
private inventory.read GETs through main.py and the exact route registry.
read_service.py joins product/location and minimal current actor/operator identity
without N+1 reads; read_schemas.py separates physical/legacy/empty provenance and
historical unit basis. orders.read independently gates order filters/references.
Paired UTC dates, stable time/id ordering and a 100-row limit bound history; staged
063 supplies time/order/kind index support. test_internal_inventory_reads.py owns
policy redaction, descendant isolation, date/equal-time pagination, query-count,
readiness and historical unit-basis regressions. T018 now owns the implemented UI; whole-wave activation/release and production performance remain unverified.

Inventory quantity/history (§24 supplement, T018): the existing lazy
InventorySection, adminDashboardQuery and api/inventory.ts own three implemented
views and namespaced URL filters/server pagination. BalancesPanel/MovementsPanel
keep quantities and unit provenance separate. StockCommandDialog/LocationPicker
compose the existing shared Dialog, QueryClient and bounded master/read APIs for
explicit receipt/transfer previews, manual conflict review and memory-only exact
retry. Unit/reference additions are backward compatible on the staged APIs; no
new route/grant/schema migration is introduced. Inventory-only staff cannot navigate
order references; support identities cannot start these writes.
internal-inventory-ui.test.tsx and the existing locations/App cases own regression
coverage; local browser measurements exercise 390px confirmation/Escape/focus and
320px history, empty/error recovery and URL filters. Synthetic browser data is not
production acceptance. Later count/return workflows and controlled
activation remain pending.

Adjustment proposals (§22/§24 supplement, T019; locally staged): additive migration
064, workflow_models.py and the extended legacy models.py retain bounded proposal
headers/lines and nullable legacy location/command/non-sellable metadata.
adjustment_schemas.py freezes canonical 1–100-line intent; adjustment_service.py
propose_adjustment uses fresh inventory.adjust and current session/support gates,
ordered locks, C06 baseline/unit previews, actor-bound replay and atomic audit.
Proposing never posts stock, ledger or legacy adjustment effects. Creation receipts
remain original facts even after balances or terminal metadata change.

SQL guards freeze intent/line insertion after creation commits and require a
nonempty bounded line set. Downgrade retains evidence for the preceding 063
application; re-upgrade is idempotent. 063's incompatible stock-writer barrier remains
in force. Historical T019 evidence was 49 real PostgreSQL cases, a combined
418-case cohort and 1,841 backend units. T020 now adds the read/decision/cancel
API; interface T021 is now locally implemented. The inventory wave remains Partial and inactive.

Independent adjustment decisions (§22/§24 supplement, T020; locally staged):
`adjustment_router.py` owns the five documented GET/POST methods under
`/api/v1/admin/inventory/adjustments`; route_inventory.json classifies their exact
read/adjust/approve capabilities. `adjustment_service.py` owns independent apply,
approver rejection and submitter-only cancellation. Both apply and reject refuse self-decisions; application also refuses
changed unit/balance baselines and terminal requests; it posts only original
captured deltas, retaining reservations/picks. One transaction contains the ledger,
legacy adjustment rows, terminal header and audit. Failed audit/commit rolls it
all back. Exact actor-bound decision UUID/body retry is checked after current
session/capability gates, with cross-workflow UUID conflicts refused. GET returns
current metadata; creation replay preserves original submitted facts. Nullable
decision identity/hash fields extend the undeployed additive 064; no role grants
or relaxation of 063's activation barrier is introduced. API and lifecycle details
are in API.md and BUSINESS_LIFECYCLES.md; T021 supplies its local interface.

Adjustment interface (§22/§24 supplement, T021; locally staged): InventorySection's
Stock corrections tab is owned by AdjustmentsPanel.tsx, AdjustmentDialog.tsx and
AdjustmentReview.tsx, with generated API types in api/inventory.ts. The selected
balance opens a signed correction preview; submitted proposals remain unapplied.
Status/page/selected request and proposal preparation are URL-owned. Self Apply/Reject
are hidden even for an approve holder; own cancellation and approver rejection
remain separate actions. Terminal detail displays recorded decider/time/reason
and links to exact immutable command movements via the bounded command_id filter.
Unknown writes keep the exact UUID/body in volatile session memory for manual
retry; denied access/session changes clear sensitive state. Stale requests require
explicit replacement after current-balance review. EN/TA/SI parity, existing dirty
navigation guards, stable dialog/result focus and native links are preserved.
UX-040 adds field-specific reason and signed-quantity feedback, bounded proposal
line references and guidance for stale balances and independent review. The
dialog retains the same operation after a timeout, and the success notice
reports the returned proposal or decision status.
Focused and synthetic-browser evidence and limits are in IMPLEMENTATION-CHECKLIST.md.
Whole inventory activation/acceptance remains Partial; T022 adds count persistence and T023 adds creation/record/submit APIs; T024 now supplies application; T025 supplies the local UI.

Count persistence (§22/§24 supplement, T022; locally staged): workflow_models.py
InventoryCount/InventoryCountLine and count_schemas.py own selected per-bin product
scope, immutable quantity/version/unit baselines and nullable counted facts.
Additive 064 guards physical-bin scope, unique/bounded lines, creation sealing,
creator/versioned open observations and terminal evidence. Unentered counts stay
null; entered zero is distinct. Neither stock nor reservations change, and checkout
continues against current balances independently. T023 now adds count creation/record/submit/read APIs; variance
application is now T024 and T025 supplies the local UI. Existing adjustment/ledger behavior and 063's
activation barrier remain intact. Current local evidence/limits are recorded in
IMPLEMENTATION-CHECKLIST.md; this is not production count availability.

Count commands (§22/§24 supplement, T023; locally staged): count_router.py exposes
five capability-classified collection/detail/create/record/submit methods;
count_service.py owns exact scope creation, original actor-bound UUID replay,
creator-only optimistic observations, locked baseline validation and complete
submission. Counted sellable includes reserved/picked physical units. Submitted
variances are computed from captured observations/baselines and audited without
posting stock, releasing reservations or generating movements. Version-only
record/submit require a fresh read after ambiguity. Detail uses a joined snapshot;
lists are bounded and batch their line counts. Counts share the existing global
inventory UUID fence with physical commands/adjustments. Open/submitted counts
now prevent empty-bin archive; terminal history remains readable. API.md and
BUSINESS_LIFECYCLES.md own the exact semantics; IMPLEMENTATION-CHECKLIST.md records
486-case PG and 1,841-unit local evidence. T024 now adds count application/cancellation; T025 now supplies the local UI, with production activation still held for the partial wave.

Independent count application (§22/§24 supplement, T024; locally staged):
apply_count/cancel_count in count_service.py and the two Count decision/cancel
routes use server-derived variances, independent creator/counter review, complete
fresh baseline checks and one transaction for ledger/legacy/header/audit evidence.
Zero variance has a completed command/audit and no phantom movement. Reviewer
rejection is cancelled state with retained no-stock decision command; creator
cancellation is version-only and posts no stock. Frozen-intent canonical replay
is checked by the posting owner before consulting mutable balances. C05's other-
person restriction now covers both apply/reject in adjustment/count services and
hides both approver controls on own adjustments; the earlier self-reject gap and
fresh 504-case PG, 1,841-unit and UI/browser correction evidence are recorded in
IMPLEMENTATION-CHECKLIST.md. This closes local T024, not count UI or production
activation; T025 supplies the interface and the inventory wave remains Partial.

Count entry/review (§22/§24 supplement, T025; locally staged): the lazy Inventory
section adds the counts tab with allowlisted inventoryCount/inventoryCountNew/
inventoryCountStatus query state and shared inventoryPage. CountsPanel owns bounded
list/detail views, identity/access cleanup, native command links and independent
review controls; CountScope selects one physical bin and up to 500 explicitly
chosen active initialized products from existing paged inventory readers.
CountDialog owns guarded preview/write/recovery, and CountReview owns blank-safe
cells, captured units/versions/reserved quantities, completeness and variance.
EN/TA/SI strings are shared; this does not change Super Admin's English-only policy.

Current SKU/name labels and activity metadata are joined in existing private read
projections; historical quantities/units and original creation receipts remain
immutable. Version-only observation/submission/cancellation uncertainty requires
read/review; UUID-backed creation/review retains the exact manual retry. No durable
business cache, auto-save, reservation release or forced overwrite is introduced.
Stale intent offers a new count. Creator/counter self apply/reject is hidden; applied
receipts retain exact command links and UTC attribution. A zero-variance command
honestly explains the absence of movements. UX-041 associates missing and invalid
observations with the affected cells, explains stale versions and reviewer restrictions,
and reports recording, submission and stock application as separate outcomes.
Elevated Super Admin UI inventory
capabilities now mirror existing live-elevation backend policy without changing
registry defaults or support authority. The 506 PG/1,841 backend-unit/100 Admin and
6 access-hook test evidence plus real synthetic browser checks and limits are in
IMPLEMENTATION-CHECKLIST.md. Local T025 is complete; T026 returns and whole-wave
activation/production acceptance remain pending.

Physical returns (§22/§24 supplement, T026; locally staged persistence only):
orders/return_models.py owns six new 065 tables with same-order approved-claim/line/
product binding, known immutable unit/quantity snapshots and finite return states.
Unique actor/hash/UUID identities and command links retain append-only receipt/
inspection/terminal-operation facts. Creation transaction markers seal line sets;
received/disposed projections match retained events and cannot exceed authorization
or receipt totals. Existing orders/claims/invoices and report adjustments are
unchanged, and no historical claim is converted into receipt evidence.
return_schemas.py uses only inventory public input primitives, with no private
cross-module import. T026 itself mounted no route; T027 now supplies authorization/read services,
T028 now supplies quarantine posting; independent inspection/closure/cancellation
are supplied by T029 below. T027 verifies the two-claim authorization race.
The migration is additive with storage-preserving no-op downgrade and idempotent
re-upgrade, not a tested older binary or true schema rollback. Local tests and exact
limits are in IMPLEMENTATION-CHECKLIST.md. The inventory wave remains Partial and
production activation is held.

Return authorization/read (§22/§24 supplement, T027; locally staged):
orders/return_service.py owns authorize_return/read_return/read_returns and the
return_router.py mounts three capability-classified methods on order collection
and exact return detail. List paging is stable/bounded with batched line counts;
detail is one joined current snapshot. Authorization locks the delivered order root
before the approved same-order claim, sorted products and then item rows, with
cumulative capacity checks.
Unknown shipped units and incompatible full historical unit tuples are rejected;
only then is current inventory-unit version captured. No stock/financial write is
introduced. Original UUID replay is distinct from current GET and checks current
role/session/OTP/elevation first; support writes remain denied.

Inventory's existing physical-operation fence now covers return authorization and
terminal receipts through a fixed relational read contract; count/correction/stock
writers share that ownership check without importing order-module models. New
router classifications and generated contracts add two paths/three methods, leaving
existing path/schema projections unchanged. Tests prove actual order-lock waiting,
one-winner over-authorization refusal, no stock/commercial effects, actor/body replay,
read/write separation, support denial and audit/commit rollback. The local 564 PG,
59 later focused return and 1,841-unit evidence is in IMPLEMENTATION-CHECKLIST.md.
T027 is locally complete and T028 now supplies actual quarantine receiving below;
T029 now adds inspection/close/cancel below; T030 now adds operator UI below. Activation/production
acceptance remain held.

Physical return receiving (§22/§24 supplement, T028; locally staged):
return_service.receive_return and POST /api/v1/admin/returns/{return_id}/receipts
record actual partial or complete receipts with immutable operator/reference/unit/
quantity/command evidence. Both required capabilities and fresh session/elevation
are checked before exact actor/body UUID replay; support writes stay denied. The
order/return header serialize remaining authorization and actual shipped capacity.
C03 resolves the task's local line-lock wording through nonlocking sealed scope reads
and late projection updates, after inventory-owned location/product/balance locks.
The actual quarantine post remains in post_inventory_command via the narrow
post_return_receipt facade, not a second stock writer.

On-hand and non-sellable rise together; available/reserved/picked/other-order
allocations stay conserved. Active physical bins, initialized products, captured
unit versions and explicit balance versions are required. Receipt/command/movement/
state/audits commit together or all roll back. Original immutable receipt replay
survives later receipts and tracking disable; new disabled or stale/invalid/excess
work is refused. Parent delivery, claims, financial and sales-report snapshots do
not change. Local evidence (595 final broader PG, 89 focused return, 1,841 units,
API/types/static gates) is recorded in IMPLEMENTATION-CHECKLIST.md. Current OpenAPI
was 171 paths at T028. T029 adds independent inspection/closure and the T007
unfinished-return archive guard below. T030 now adds operator UI below; whole-wave
production activation remains held.

Physical return disposition (§22/§24 supplement, T029; locally staged):
return_service.inspect_return/close_return/cancel_return and three private classified
POST routes implement independent inspection, explicit short-close waiver and
pre-receipt cancellation. Inspection requires orders.manage plus inventory.approve,
not inventory.adjust; terminal actions require orders.manage only. All preserve
current session/OTP/elevation, support denial and exact actor/body UUID ownership.
The shared order/return header serializes receipt/disposition capacity. C03 keeps
line updates after the physical location/product/balance locks. The narrow public
post_return_disposition facade uses the existing single posting writer. Mixed
restock/write-off is one command; no reservation, picked allocation, order, invoice,
claim or Group 2 financial/report fact changes.

Independent inspector applies even to Super Admin. Original action receipts remain
replayable after terminal state/tracking disable under fresh authority; new work is
versioned and terminal-protected. Stock/state/receipts/audits commit atomically.
Location archive now refuses a referenced unfinished return even after all local
quarantine was written off, and succeeds after explicit closure when otherwise
empty. The new 065 migration retains an index for that fixed cross-module read;
its additive/no-op-downgrade classification does not relax the earlier 063 barrier.
At the T029 checkpoint OpenAPI was 174 paths. Evidence: 140 focused physical-return PG, 646 wider
PG and 1,841 backend unit cases; exact logs and remaining whole-wave/device/UI/
activation limits are in IMPLEMENTATION-CHECKLIST.md. T030 operator UI follows below.

Physical-return operator interface (§22/§24 supplement, T030; locally staged):
AdminOrderDetailModal mounts orders/PhysicalReturnsPanel for delivered orders,
separately from the unchanged SalesAdjustmentsPanel. PhysicalReturnForm separates
Authorize, Receive, Inspect, Close and Cancel with current capability gates. Names
come from the order snapshot when available; original selling-unit composition,
authorized/received/unreceived/disposed quantities and frozen return versions are
visible. Native approved-claim choices show known maximum quantities and explain
unknown fulfillment or incompatible units; arbitrary claim IDs are not entered.
A single authorization may select several lines from one claim across bounded
pages, with a visible one-authorization-per-claim warning.

The admin api/physicalReturns.ts client uses generated DTOs and disables automatic
retry on every mutation. Bounded private options and flat receipt-line reads supply
validated IDs and current disposition totals without changing Buyer claim DTOs.
Receipt bin/unit/balance preview is read via the existing inventory API. Preview
and explicit confirmation precede posting; no disposition occurs automatically.
Independent inspector gating, close waiver and pre-receipt cancellation match the
server. The visible notice distinguishes physical goods from refunds/invoices and
Group 2 reporting; existing commercial adjustments are unchanged.
UX-042 identifies invalid quantities, bins, reasons and waiver requirements
before review. The action result distinguishes authorization, quarantine receipt,
inspection dispositions and terminal actions. Unknown results retain the exact
operation for explicit retry.

Uncertain UUID/body requests stay immutable in the identity-owned memory QueryClient
across dialog close/reopen, with manual exact retry only. A definitive rejection
requires an explicit return to current evidence before a new preview/UUID. Session,
identity, access loss or support restrictions clear/hide private data and drafts.
Frozen return versions never rebase a dirty form on a background read. Parent dirty
and unload protection, shared discard Dialog, stable focus return/result headings,
44px controls and EN/TA/SI copy are integrated; Super Admin remains English-only.
Evidence: 652 wider PG, 103 focused Admin and 33 backend contract tests, zero lint/
Pyright, types/build/budgets/i18n and actual synthetic browser workflow at 360px.
OpenAPI is 175 paths. Synthetic browser mocks do not establish a real authenticated
browser-to-database flow or production/device acceptance. Whole-wave activation
remains held; T031 commercial-category persistence follows below.

Commercial category persistence (§22/§24 supplement, T031; locally staged):
catalog/customer_pricing_models.py owns CustomerCategory, BuyerPriceCategory,
PricingRevision and PricingOperation, registered at the application composition
root and exported only through the catalog public facade. IDs use fixed FK names
for portal_users; catalog adds no buyers-module import. Categories have unique
normalized codes, bounded name/ta/si labels, immutable code/creation identity and
versioned editable state; inactive identities are retained. Assignment can be absent
or an explicit nullable mapping; stored versions begin at one and explicit clearing
retains the row. No legacy buyer is enrolled. Pricing revision has one seeded row;
operation receipts are append-only actor/buyer/hash/UUID JSON records.

The frozen 066 migration creates no business categories, price rules, assignments,
order price-provenance fields or auth roles. It changes no existing profile,
business_type, reporting snapshot or price resolver. Native identity/version/JSON/FK
constraints are storage controls; T032/T033 still own authorized active-buyer/category
eligibility, pricing fences, no-op/revision semantics and assignment services. The
current module is not an eligibility or pricing API. Additive storage-preserving
no-op downgrade and idempotent re-upgrade keep facts; this is not an older-binary
recovery drill and does not relax 063's recovery-controlled activation barrier.
T031 passes 14 focused/666 wider PostgreSQL cases and 59 architecture/migration/
capability checks, plus current static/API/docs gates. Exact execution evidence
and limits are in IMPLEMENTATION-CHECKLIST.md. T032 category management follows below.

Commercial category definitions (§22/§24 supplement, T032; locally staged):
administration/customer_category_router.py, customer_category_schemas.py and
customer_category_service.py own bounded private list/create/versioned patch.
Reads require buyers.read; writes require customer.categories.manage with its
prerequisite, current normal Admin or live elevated Super Admin and support denial.
Catalog Staff management stays closed. No capability default or buyer assignment
is added. Strict trimmed code/labels and private sanitized failures preserve C01.

Catalog/customer_pricing.py supplies a deliberate public UUID namespace and global
pricing fence/revision helpers. Key 6401042902 was absent from executable source
before introduction. Policy/UUID/pricing/category lock order is exercised with an
actual held pricing fence and NOWAIT category-row probe. One effective category
creation/edit bumps global revision; no-op/current-version patch and exact actor/
body creation replay do not. Label edits are category-state changes, not product
price mutations. Immutable original creation receipts are separate from current
GET state; version-only patch has no replay guarantee. Archive blocks retained
buyer assignments and active rule references; actual rule CRUD remains later work.
Definition/revision/old-new text audit commit together or roll back. No default
segment, eligibility score, identity/profile/reporting or numeric price changes.
Evidence: 41 focused commercial-category PG, 693 wider PG and 1,841 backend units;
static/types/API contracts are clean. OpenAPI is 177 paths. T033 assignment and its
active-approved-buyer validation follow below; whole-wave activation remains held.

Buyer commercial assignment (§22/§24 supplement, T033; locally staged):
administration/customer_category_service.py/get_buyer_price_category and
put_buyer_price_category coordinate buyer public models with catalog-owned storage
and pricing fences. Same owning router adds a classified Buyer GET/PUT pair. Reader
responses contain only current pricing category/status/version, last change IDs/time
and a consistent pricing revision, with no directory PII. GET has no repair/write
and uses a shared pricing fence; writes take its exclusive counterpart before buyer,
category and late mapping mutation. Authority is refreshed after waits without lock
order inversion. Current normal session/OTP/elevation, prerequisites, password gate
and support prohibition remain decisive; Catalog Staff assignment reads stay closed.

The amended D06/C08 version-zero absent/first-write contract supersedes the old T033
version-one paragraph: no phantom default row on GET. First actual assignment stores
version one; explicit clear retains its row/version. New writes require an actually
active buyer and active non-null category. Disabled history remains readable but
cannot be changed; original own successful receipts can still replay under current
authority. Same-value current-version PUT is a business no-op with a retained UUID
receipt; exact replay never duplicates the effect or changes to a later meaning.
No-op absence stays absent. Original results differ from current GET labels/state.

Assign/clear preserves profile/business_type/salesperson/role and stored commercial
order/report facts. Global revision/change audit/mapping/operation result commit
atomically; no actual price resolver change or implicit category enrollment occurs.
Evidence: 81 focused commercial PG, 733 wider PG and 59 architecture/migration/
capability checks; static/types/API contracts are clean (178 paths). Exact logs,
external-state wait-test limits and local-only acceptance are in the checklist.
T034 localized commercial controls follow below; full wave/production remain held.

Commercial controls (§22/§24 supplement, T034; locally staged):
Admin catalog has one native-link `catalogView=commercialPricing` subview; unknown
values read as products, default values are omitted, and unrelated URL state is
preserved. Readers with buyers.read may inspect categories/current assignments;
catalog-only staff never mount the private reader. Catalog product queries stay
disabled in Pricing. The new customerPricing.ts feature client and lazy
pricing/CustomerCategoriesPanel.tsx own the UI; there is no per-category main nav.
Category management requires customer.categories.manage and non-support authority.
The existing elevated, non-support Super Admin business facade exposes only this
finite added capability; ordinary grants/defaults are unchanged.

Buyer picker projects only ID/business name. Current category/version, inactive
history and explicit Unassigned/standard base-offer pricing are visible. Copy
separates commercial category from business_type/salesperson; assignment alone
sets no price. Create/edit/archive/assign/clear use review, shared Dialog controls,
44px targets, EN/TA/SI and existing parent dirty/unload guards. No existing label is
converted. Category choices are bounded to the displayed category page; cancel a
draft to search/browse another page before preparing it.

Version conflicts preserve choice/reason/name and require an explicit fresh read
before review. Version-only PATCH never blindly retries. UUID create/PUT requests
and their draft survive ordinary panel remount in identity/access-scoped volatile
query memory only; uncertainty offers exact manual retry, no replacement UUID or
automatic retries. Closing a review preserves a Resume control; access/identity
changes discard private cached context. No durable business-data cache is added.
Executed T034 evidence: 88 focused / 740 overlapping wider PostgreSQL cases,
20 dedicated Admin cases, 33 backend architecture/export/capability cases and 6
shared effective-access cases. Browser synthetic workflows cover keyboard review,
archive/create, conflict preservation, lost-response exact retry, close/resume,
read-only authority, EN/TA/SI at360px and desktop1280px. Real authenticated
browser-to-database and physical-device acceptance remain unverified; T035 is next.

Contextual band persistence (§22/§24 supplement, T035; locally staged):
CustomerPriceRule in catalog/customer_pricing_models.py is registered and explicitly
exported through catalog/public.py. The still-new, undeployed 066 now adds
customer_price_rules: one buyer/category target, positive quantity, finite positive
NUMERIC(14,2)/LKR, complete coherent selling-unit snapshot, creation actor/UUID/hash,
activity/version and timestamps. Partial unique target/product/threshold indexes
include inactive rows, so reactivation preserves identity. Native trigger forbids
delete or target/product/threshold/basis/creation rewrites; money/activity changes
require exactly the next version. Active candidate indexes sort greatest threshold
first. No rule is seeded, inferred or applied by persistence alone.

customer_pricing_schemas.py introduces strict C01/C08 create/versioned patch/output
contracts: decimal-string money only, no floats/nonfinite/subcent values, exact
canonical IDs/UUID, bounded reason, extra fields forbidden; wire prices have two
decimals. Unit snapshots are server-owned, not request-selectable. T036 still owns
authorized rule management/monotonic validation; T037–T040 own actual resolver,
catalog and checkout. Existing order-line prices/units, profile/report data and the
base/offer resolver stay unchanged. No order-source field is backfilled here.

Pricing fence key6401042902 is documented distinct from policy6401042901, shared
for readers and exclusive for writers before target/product rows. Its real held-lock
reader/writer test passes. Global revision remains the one retained singleton.
Rule creation UUIDs also reserve the pricing-operation namespace. Category archive
and product-unit guards now use real CustomerPriceRule storage; old prospective
schema creation/drop tests are removed. No provider or production operation.

Rule management (§22/§24 supplement, T036; locally staged):
administration/pricing_router.py and pricing_service.py own private manager
GET/POST/PATCH orchestration. Catalog public contracts, validate_price_bands and
6401042902 shared/exclusive fence preserve the owner boundary; no buyer module is
imported by catalog pricing. Price rules require the finite pricing.rules.manage
capability and existing prerequisite graph; no default grants are added. Catalog
Staff/Buyer cannot list rules; writes reject support, and Super Admin still needs
live elevation. Mutable reads and immutable original create replay stay separate.

Active target/product/unit validation and complete active-band monotonic validation
run under canonical locks. Exact creation UUID/actor/body semantics, optimistic PATCH,
no-op/stale behavior, inactive identity reuse and atomic revision/old-new audit are
verified with real PostgreSQL. No prices are applied by this management milestone;
T037 now supplies the separately verified deterministic resolver below; T038–T040
still own runtime catalog/checkout integration and UI.

Existing canonical/compat catalog writers join the exclusive pricing fence before
master/product locks. New-product opening first reserves its inventory UUIDs, then
pricing, then locations/products. Each effective create/edit/status/bulk commercial
command increments revision once; same values/metadata do not. Checkout resolves old
idempotent replay and effect UUID first, then shared pricing before buyer/order/product.
Fresh post-wait account/session/permission/elevation checks do not reacquire earlier
locks. Native tests force both writers and real signed checkout to wait, probe buyer/
product rows NOWAIT and verify logout during the wait denies writes without effects.

Executed T036 evidence:251 focused /846 overlapping wider PostgreSQL cases,1,841
backend unit tests and60 architecture/export/capability/migration checks. Types,
Pyright/Ruff/format and181-path API contract pass. No UI scenario or production
cutover is claimed by this backend slice. No new migration beyond still-new066.

Deterministic context-price owner (§22/§24 supplement, T037; locally staged):
`catalog/customer_pricing.py` owns frozen PricingContext, RuleSnapshot,
ContextPriceSnapshot and bounded ContextBands loading, explicitly exported through
catalog/public. A mandatory server-derived `context` argument supplements the
proposed pure resolver signature: actual revision and candidate ownership cannot
be inferred safely from a product or invented defaults. Effective authenticated
Buyer identity alone selects its nullable category; staff see base/public offers.
No browser buyer selector, profile rewrite, default category or new grant.

Aggregate selling quantities select the greatest eligible threshold independently
for Buyer and category. Exact Decimal prices never stack; lowest wins and equal
prices prefer Buyer, category, active public offer, then base. Only the winner's
rule/version and current unit/revision are projected; public-offer flags retain
their existing half-open meaning. Invalid price/unit state fails closed (SQL NULL
means unavailable, never zero). Shared request-owned context/revision and at most
two batch queries prevent cross-principal/revision or per-product read loops.
Valid each/12pc/box/custom bases and null staff/category SQL projections are tested.
At the T037 checkpoint runtime routes still used base/offer. T038 below applies
the owner to catalog reads; checkout application remains T039.

Contextual catalog projection (§22/§24 supplement, T038; locally staged):
All four Buyer catalog surfaces use one server-derived principal/category/revision
and at most two selected-rule batch reads. Listing prices are for current minimum
selling quantity; pricedForQuantity and quantityPricingAvailable are explicit.
Staff remain base/public-offer. No public contract/rule-management directory or
browser-supplied Buyer selector is introduced. Catalog results stay private/no-store;
metadata caches never hold principal-specific prices. Existing images, hidden-stock
semantics, categories, compatibility fields and public-offer filters are preserved.

Price order, ID tie-break, cursor seek/encoded value and price-range facets share
the same contextual expression. Principal/assignment/revision/query fingerprints
invalidate mismatched cursors with409 CATALOG_PRICE_CONTEXT_CHANGED; scheduled-offer
expiry preserves CATALOG_CURSOR_EXPIRED. Both require fresh pagination. Malformed/nonfinite cursor inputs return400 rather than database errors.
The backend adds no navigation destination: the existing Buyer catalog/detail and
compatibility bootstrap routes retain their owners. T039/T040 must still connect
quantity quotes, authoritative checkout and explicit localized cart review before
this commercial feature is complete or release-ready. No historical repricing.

Quantity-aware quote and submission (§22/§24 supplement, T039; locally staged):
A Buyer-session-scoped read quote resolves aggregated selling quantities with the
same fenced rules as catalog, returns exact LKR strings and real unit/revision
provenance, and does not reserve stock. New order lines independently revalidate
price, unit and optional context metadata under the shared pricing fence and record
immutable winning provenance. Existing idempotent receipts are checked only after
current session/role validation and before mutable pricing work. Historical lines
keep null provenance, and reorder explicitly reports its priced quantity and price
changes. T040 remains responsible for Buyer cart quote review and safe retry UX;
this backend milestone alone is not whole-feature or production acceptance.

Buyer quantity quote review (§22/§24 supplement, T040; locally staged):
The existing cart keeps its estimated pre-quote subtotal visibly labeled. Review
loads current product detail and a single server quantity quote, validates that
its Buyer/quantity key and required exact-money/unit/rule fields still match, and
renders the server's exact line totals, overall total, priced quantity and source.
Minimum-quantity product cards label when quantity pricing is available. Buyer
and Admin language dictionaries retain English/Tamil/Sinhala parity.

Changed price/unit is shown before deliberate confirmation. The original decimal
strings and optional source/rule/version, revision and unit-version expectations
reach submission unchanged. A late/aborted quote cannot replace a newer Buyer or
quantity state; identity transition hides the previous cart/receipt/pending intent
before reset. An ambiguous submitted order remains locked to its original payload
and idempotency key; retry does not request or apply a fresh quote. No offline
order replay, new route or persisted personalized quote is introduced.

Local workbook parser prerequisite (§22/§24 supplement, T041; locally staged):
The runtime and test hashed locks pin openpyxl3.1.5, defusedxml0.7.1 and
et-xmlfile2.0.0, with no other package version changes. Catalog's small parser
boundary refuses workbook use if defusedxml cannot be imported or openpyxl reports
its XML guard disabled. It does not yet parse, upload, preview or commit a workbook;
T042 onward own bounded decoding and the rest of the import workflow. No hosted
conversion provider, Office account, external service or production change is added.

Bounded local file decoding (§22/§24 supplement, T042; locally staged):
Catalog import_parser.py now decodes UTF-8/BOM CSV and a deliberately limited,
table-only XLSX profile without filesystem writes or network access. Explicit comma,
tab or semicolon selection is required; source row numbers survive quoted multiline
CSV. Header normalization rejects blanks, duplicates and hidden extra data. XLSX
requires hardened XML, allowed internal ZIP members/relationships, and explicit
selection when multiple nonempty sheets exist. Formulas, macros, links, drawings,
embedded objects, encryption, duplicate/traversal/symlink members and malformed
row/cell ordering fail closed. Upload, expanded size, compression ratio, entry,
sheet, row, column and cell caps apply before unbounded workbook decoding. The
existing bounded CPU executor is the async integration point. No upload, preview,
plan or commit route was available at the T042 checkpoint; T044–T046 add those outcomes locally.

### Local catalog plan persistence (T043)

Revision 067 adds bounded actor-owned reviewed-plan storage with immutable rows and retained committed evidence. This is local source only: preview and commit endpoints are not implemented by T043. Revision 067 does not remove the earlier inventory migration Recovery Point and writer-fencing requirements.

The local T044–T046 candidate adds an authorized, actor-owned import preview and paged plan read. Mapping is explicit; parsing and review do not mutate catalog or inventory. The Admin dialog presents the actual server preview, requires explicit confirmation, and retains an uncertain operation in the current authenticated session so its status can be checked and the same operation retried. Stock corrections and image changes remain in their respective workflows. Production rollout and full release validation remain pending.

The local T047–T049 candidate adds explicit selection and reviewed commit for sparse catalog edits or inventory adjustment proposals. It preserves omitted fields, reports only actual catalog differences, rechecks field permissions, and labels inventory submissions as pending approval. Inventory preview and submission share the owning service's version and conservation validation; submission creates one plan-linked proposal and does not change stock. An independent operator must approve it. The Admin editor retains exact uncertain-operation recovery within the current authenticated session and clears selection when authority changes. Production rollout remains pending.
