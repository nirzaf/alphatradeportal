# ALPHA TRADE CENTRE – Buyers Portal: Production Specification

A B2B wholesale ordering platform for the Sri Lankan market, built on a **React frontend**, **FastAPI backend**, **Better Auth service**, and **PostgreSQL database**.

> Documentation map: [README](./README.md). FastAPI paths in current sections
> use the canonical `/api/v1` boundary. See [API.md](./API.md) for routing and
> authentication exceptions.

> **Current backend migration head:** `045_image_queue_hardening`

This document is the authoritative specification for implementation, testing, and deployment. Every capability is marked with its current status:

| Status | Meaning |
|--------|---------|
| **Implemented** | Present in code and covered by at least one test or verified behavior |
| **Partial** | Present but incomplete; gaps noted inline |
| **Planned** | Specified here, scheduled for a named phase |
| **Deferred** | Specified but not scheduled for the current release |
| **Out of scope** | Explicitly excluded from this product |

---

## 1. Document Control & Revision History

The table below is historical. It records what earlier releases claimed or
introduced, including route names and test plans that were current at the time.
Sections 2–24 and the current status/navigation tables are authoritative for
the present checkout.

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 0.1 | 2026-08-03 | — | Initial feature inventory (`PROJECT_FEATURES.md`) |
| 1.0 | 2026-08-06 | — | Restructured into production specification: auth trust model, status separation, stock reservation, idempotency, order state machine, admin order operations, API contracts, NFRs, testing, DR, implementation-status matrix |
| 1.1 | 2026-08-06 | — | Simplified order lifecycle (`submitted → approved/rejected → processing → dispatched → delivered`, admin approve/reject endpoints); added §23 System Architecture and §24 Codebase Navigation Guide |
| 1.2 | 2026-08-06 | — | Monorepo split: Admin Console moved to a separate React app (`admin-frontend/`, served at `admin.alphatradecentre.com`); shared auth/API/i18n/UI code extracted to `packages/shared` (`@alphatrade/shared`); buyer portal (`buyers-frontend/`) stripped of admin code; nginx gains an admin static root, cert gains an admin SAN |
| 1.3 | 2026-08-06 | — | Workspace directories renamed for clarity: `frontend` → `buyers-frontend`, `admin` → `admin-frontend`; root aggregate scripts renamed to match (`dev/build/test:buyers-frontend`, `dev/build/test:admin-frontend`) |
| 1.4 | 2026-08-06 | — | Historical review fixes: buyer app's admin MFA gate replaced with an admin redirect screen (`AdminRedirectScreen.tsx`; buyer `MfaSetupScreen.tsx` removed); Admin-host Nginx blocks gained the API proxy snippet; stale npm lockfile removed and root aggregate scripts switched to `pnpm --filter`; shared grid/panel CSS classes renamed to neutral `list*` names |
| 1.5 | 2026-08-07 | — | Brand rebrand (blue → red `--brand-red: #ed1c24`); new shared components (`BrandLogo`, `Dialog`, `ResponsiveTable`); brand assets (`atc-logo-transparent.png`, `atc-logo-white.png`); admin dashboard URL-based state, buyer status Dialog (replaces `window.prompt`), catalog/buyer search+filter panels, mobile nav with scrim; all data tables migrated to `ResponsiveTable` with mobile card layout; accessibility: skip link, `aria-current`, `aria-hidden`, `aria-label`, reduced-motion media query; favicon + theme-color updated to red |
| 1.6 | 2026-08-07 | — | Historical Super Admin launch: third role (`super_admin`) with session-bound email OTP elevation; dedicated SPA at `superadmin.<BASE_DOMAIN>` (`super-admin-frontend/`); canonical backend endpoints now live under `/api/v1/super-admin/*`; auth-service OTP challenge endpoints use a 6-digit email OTP, seven-day elevation window, 5 max attempts, and 60s rate limit; internal auth-service endpoints support session revocation, MFA reset, and emergency password reset; `system_settings` and `auth_super_admin_challenges` tables; BASE_DOMAIN-driven Nginx and seed configuration |
| 1.7 | 2026-08-07 | — | Gemini product-image enhancement: explicit Admin/Super Admin queueing, server-side `gemini-3.1-flash-image` processing, durable PostgreSQL jobs, retry/pause behavior, immutable originals, candidate review with per-image/bulk approval, approved-only catalog activation, and Super Admin configuration/health/bulk reprocessing |
| 1.8 | 2026-08-09 | — | Production documentation sync: six-host Cloudflare Tunnel topology, Cloudflare Origin CA on the VPS origin, current Alembic head `009_image_enhancement_approval`, key-only SSH operations, and npm-root/pnpm-workspace command conventions |
| 1.9 | 2026-08-12 | — | Historical test-gate plan: isolated PostgreSQL/Mailpit stack, deterministic Better Auth-compatible fixtures, real-database race and rollback coverage, cross-service JWT/OTP and critical Playwright journeys, and coverage floors. Current hosted-versus-local evidence is defined in §20 and §22; this row is not evidence that every originally planned scheduled workflow exists. |
| 2.0 | 2026-08-12 | — | Buyer mobile-auth reliability: Text.lk SMS is mandatory for registration/resend, optional email is supplemental, provider diagnostics are masked and secret-safe, unverified login returns to a recoverable OTP screen, and browser coverage verifies registration through later mobile/password login |
| 2.1 | 2026-08-12 | — | Documentation sync: Alembic head updated to `011_catalog_performance_indexes` (migrations 010–011 added); backend structure in §23.2 updated with `system_logs.py`, `order_override.py`, `product_catalog.py`, `image_enhancement.py`, `runtime_secrets.py` services; §24 navigation guide migration reference updated |
| 2.2 | 2026-08-13 | — | Documentation sync against current code/config: production Resend mail transport with SMTP fallback; Admin and Super Admin email-OTP gates (no authenticator requirement in current portal flows); explicit Nginx auth/API routing and shared API-origin resolution; Catalog V2 SKU/facets/preferred-image contract; readiness/loopback observability behavior; migration head 011 and current aggregate test/build commands |
| 2.3 | 2026-08-13 | — | Professional transactional mail system: all 15 templates share the official ATC logo and red/black theme, responsive email-safe HTML and plain-text parity; SMTP and Resend embed the logo by CID; account/order messages include available decision reasons, order references, and statuses |
| 2.4 | 2026-08-13 | — | PostgreSQL 18.4 major upgrade: production, development, integration, restore-drill, and CI databases use the pinned stable image; PostgreSQL 18's version-specific data layout mounts `/var/lib/postgresql`; production migration uses a verified logical backup, a fresh `pgdata18` volume, and a retained PostgreSQL 16 rollback volume |
| 2.5 | 2026-08-13 | — | PostgreSQL 18 production profile: worker-based asynchronous I/O sized for four vCPUs, 2 GB database memory limit with 512 MB shared buffers, SSD-aware planner/I/O concurrency, WAL/checkpoint and proactive autovacuum tuning, checksum-preserving durability, bounded FastAPI pools, I/O timing, and migration-backed `pg_stat_statements` observability |
| 2.6 | 2026-08-13 | — | Super Admin operations console: allowlisted read-only database record inspection with secret redaction and audited domain-action routing; live Loki search, incremental monitoring, correlation tracing, and export UI; production startup now includes the loopback-only persistent observability profile |
| 2.7 | 2026-08-13 | — | Portal and operations refresh: shared Admin authentication shell and responsive header, localized dashboard controls, Buyer segmented OTP/account/cart/catalog/dashboard improvements, and a fail-safe non-interactive daily production log-maintenance runbook |
| 2.8 | 2026-08-14 | — | Production hardening: strict server-paginated Admin catalog CRUD, staged decoded-image uploads with cleanup, product optimistic locking, differentiated Nginx mutation limits, auth Origin/Referer checks and secure cookies, centralized secret redaction, reservation expiry, Resend-to-SMTP failover, outbox health signals, expanded Grafana/PostgreSQL diagnostics, and isolated provider-backed browser coverage |
| 2.9 | 2026-08-14 | — | Release candidate verification: Admin dashboard decomposition into modular section components, test OTP trace logging support with automated log ingestion (`E2E_OTP_RETRIEVAL=logs`), i18n locale formatting snapshot tests, and complete documentation synchronization across services |
| 3.0 | 2026-08-14 | — | Portal interaction update: shared Lucide `IconButton`/`Tooltip` controls, collapsible desktop side panels for Buyer filters, Admin navigation, and Super Admin navigation, persistent local panel preferences, mobile drawer behavior, and updated accessible labels in all three locales; migration 015 adds outbox correlation fields |
| 3.1 | 2026-08-15 | — | Centralized Admin Media Gallery: RustFS-backed `media_assets`, local/camera uploads, metadata and usage inspection, reusable product picker, Gemini queue with durable retries and approval, immutable originals, responsive grid/list views, and complete en/ta/si coverage |
| 3.2 | 2026-08-15 | — | Frontend styling architecture migration to Tailwind CSS 4: CSS-first theme tokens in `@alphatrade/shared`, Vite `@tailwindcss/vite` integration, modular reusable React UI components (`Button`, `TextInput`, `Select`, `StatusBadge`, `FilterChip`, `QuantityStepper`, `Skeleton`, `EmptyState`, `ProductCard`, `CatalogSidebar`, `CatalogHero`, `CatalogToolbar`), preserved typography, i18n, and complete test suites |
| 3.3 | 2026-08-16 | — | Documentation sync: Alembic head confirmed at `020_media_library` (chain `…→018→019_identity_normalization→020`); frontend styling documented as Tailwind CSS 4 (via `@tailwindcss/vite`) plus the custom CSS-variables/component layer; inventory reservation model documented as Implemented (gated by `ENABLE_INVENTORY`); deployment docs include the `worker`, `rustfs`, and `rustfs-init` services |
| 3.4 | 2026-08-16 | — | Admin Media Gallery streamlining: camera capture removed from admin dashboard and Media Gallery (local drag/drop upload retained); ProductDetailModal enhanced with image lightbox, improved stock status indicators, and SKU copy functionality; Super Admin login and password recovery layouts modernized; account dropdown menu and Logout button styling refined; shared CSS design system modernized with new UI component layer |
| 3.5 | 2026-08-16 | — | Buyer Favourites tab & Notification overhaul: Buyer Trade Catalog gains persistent Favourites category filtering with live badge and empty state; Admin sidebar scrollbar eliminated in collapsed mode; NotificationMenu upgraded with segmented tabs, live badges, and glassmorphism styling |
| 3.6 | 2026-08-18 | — | Historical orders-and-promotions milestone: initial buyer cancellation from `submitted` (later extended through `processing`), post-approval invoice metadata/assets plus 7-day signed links, structured Admin alterations, promotional hero banners with multi-channel broadcast, buyer stock-count privacy, and optional product stock; migration `021_invoices_and_sms_outbox`; email template catalog extended to 19 |
| 3.7 | 2026-08-18 | — | Historical onboarding-and-catalog milestone: buyer onboarding added business and billing-location capture (the current API field contract is in §6); product creation defaults stock to 0; catalog full-text search executes the migration-011 GIN index expression verbatim via raw SQL for index-backed search |
| 3.8 | 2026-08-19 | — | Requirement-gap completion: server-side Sri Lankan location integrity, authoritative cancellation-history refetch, buyer stock visibility, staff in-app order notifications, append-only order-item adjustment auditing, PostgreSQL `pg_trgm` substring search, and dedicated invoice-secret enforcement are implemented; migration `023_feature_improvements` carries the additive schema/index changes |
| 3.9 | 2026-08-19 | — | Super Admin cockpit read model, strict UTC period presets, provider-accepted communication delivery ledger with idempotent outbox keys, localized modular cockpit panels, generated API contracts, and migration `024_communication_ledger` |
| 4.0 | 2026-08-20 | — | Enterprise reliability hardening: database invariants and bounded pool/connect/command timeouts, cross-service release metadata, symmetric email/SMS recovery, accepted-delivery replay suppression plus Resend idempotency, frontend error isolation, graceful shutdown, staged deployment with automatic rollback, sanitized diagnostics, debugging/failure runbooks, and migration `025_reliability_invariants` |
| 4.1 | 2026-08-21 | — | Null-safe contextual email rendering: the full mail catalog (now 20 templates after lifecycle hardening) normalizes null-like runtime values, uses localized context-aware fallbacks, omits unavailable optional details, and never fabricates missing OTPs or secure links |
| 5.0 | 2026-08-21 | — | Canonical Buyer and Order lifecycle services; durable account/order communication; runtime-authoritative inventory and corrected fulfilment semantics; versioned/revocable invoices; category lifecycle protection; migration `030_business_lifecycle` |
| 5.1 | 2026-08-22 | — | Verified useSend mail lifecycle webhooks with replay protection and idempotency, privacy-bounded transaction storage, provider metadata correlation, and a searchable elevated Super Admin transaction log; migration `031_mail_transaction_events` |
| 5.2 | 2026-08-22 | — | Pre-production lifecycle hardening: non-null per-order reservation ownership, 15-minute Super Admin mutation step-up inside the seven-day read session, bounded streaming useSend ingress, configurable mail-event retention/query windows, and synchronized deployment contracts |
| 5.3 | 2026-08-22 | — | Final pre-production hardening: production app/database/RustFS host-port isolation, worker-owned per-batch mail retention commits, protected legacy useSend ingress, business-to-provider correlation preservation with worker parent IDs, strengthened Compose/Nginx/documentation drift gates, and explicit bounded cleanup settings |
| 5.4 | 2026-08-23 | — | Feedback artifact hardening: paginated private-object reconciliation scans to completion before deletion, selects globally oldest orphan candidates within a bounded batch, rejects incomplete continuation responses, and enforces the configured diagnostic byte limit after canonical serialization; focused authorization, storage, diagnostics, and cleanup tests added |
| 5.5 | 2026-08-23 | — | Optional sanitized production incident bridge: allowlisted CloudWatch/SNS transitions create one deduplicated private GitHub issue through an issue-only App; a separately gated workflow attaches bounded three-day metadata evidence from the deployed read-only diagnostic script; verified recovery closes the issue without starting remediation or deployment |
| 5.6 | 2026-08-25 | — | Buyer and Admin feedback screenshot capture moved to a Tailwind CSS 4-compatible engine with modern color-function support, bounded 1x rendering, preserved privacy masking, bounded cross-origin/media neutralization, and real-browser regression coverage for both portals |
| 5.7 | 2026-08-27 | — | Gemini image cost controls: Flash Lite Image is the default 1K editor; source inputs are bounded to 1024px WebP; non-urgent product and Media Gallery work uses durable Batch API submission/polling with restart-safe provider references; migration `042_gemini_batch_cost_controls` updates persisted defaults and queue metadata |
| 5.8 | 2026-08-28 | — | Microsoft Foundry MAI image editing: allowlisted `mai-image-2-5-flash` support uses the official bounded image-to-image edits endpoint, PNG/JPEG source normalization, safe provider error classification, immediate processing when selected, API-key deployment secrets, and optional refreshable Microsoft Entra ID authentication through `DefaultAzureCredential` |
| 5.9 | 2026-08-28 | — | MAI capacity-safe review workflow: product and Media Gallery jobs share a durable global one-request-per-minute throttle; jobs retain the requesting administrator; completion creates an in-app notification and a localized original-versus-enhanced review email whose approve/reject buttons open the authenticated Admin Console without mutating state from email |
| 5.10 | 2026-08-28 | — | Pluggable image-provider selection: Super Admin System Settings exposes credential-safe registered providers and models, including Gemini and Microsoft MAI Image 2.5 Flash; changing the default affects newly queued work only, while each existing job retains its original model. Provider capabilities such as Batch support and request-start throttling are declared in one registry so future Qwen, Grok, or other adapters can be added without changing queue semantics. |
| 5.11 | 2026-08-28 | — | Image model provenance audit: durable enhancement jobs persist requested/provider/executed model evidence, bounded provider response echoes are cross-checked against the registered provider, contradictory evidence fails closed, legacy jobs remain explicitly unverified, and Super Admin can review per-image provenance across product and Media Gallery enhancements |
| 5.12 | 2026-08-29 | — | Production-safe image-enhancement queue hardening: generation-aware claim tokens and leases, persisted execution specs and source checksums, candidate/approved integrity, immutable-key checks, durable cleanup fencing, separate worker heartbeats, and PostgreSQL-backed concurrent enqueue invariants; migration `045_image_queue_hardening` |
| 5.13 | 2026-08-29 | — | Media enhancement queue repair: immutable claims now reach the hardened processor without scalar reconstruction; uncertain dispatches cannot be replayed; Admin failures expose localized safe categories and retry controls; production images run dependency/import smoke checks; deployment and rollback require all three workers, zero restarts, and fresh post-activation heartbeats. |
| 4.2 | 2026-08-21 | — | Free self-hosted monitoring: Vector now captures the production worker and health-monitor events; a standard-library health monitor checks buyer/Admin/Super Admin, readiness, and JWKS surfaces every five minutes; Grafana exposes worker, outbox, backlog, HTTP, and health-failure signals without paid cloud services |
| 4.3 | 2026-08-21 | — | Optional off-host monitoring: a tagged CloudWatch/SNS foundation, critical-event Vector sink, outside-in Python Lambda, five-minute EventBridge Scheduler, least-privilege execution roles, and external-health alarm are provisioned separately from the application release; local Loki/Grafana remains the default path |

**Document owner:** Engineering lead. Changes to sections 5, 9, 13, 15 require review sign-off before merge.

**Maintenance rule:** this document is kept current with the codebase — every change that adds, moves, or removes a feature implementation must update §22 (status matrix) and §24 (navigation guide) in the same merge.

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

### In scope (current release)

- Email/password authentication with email verification and password reset; phone-only buyers can add a verified email from Profile; Admin and Super Admin portals use session-bound email OTP verification
- Buyer onboarding with business profile submission and admin approval
- Catalog browsing, search, filtering; cart and order submission
- Buyer dashboard with order history, spend stats, and retention metrics
- Admin console: KPI overview, buyer approval/management, catalog management
- Super Admin portal: user management, bulk actions, order decision overrides, curated database record inspection, live system-log monitoring, runtime system settings, audit export, system health checks, and image-enhancement operations
- Trilingual UI (English, Sinhala, Tamil) with Sri Lankan locale formatting
- Single-server Docker Compose production deployment behind Nginx with TLS
- **Inventory & stock management — optional module**, enabled per deployment via feature flag; the platform is fully functional without it (see §7)

### Out of scope

- Online payment collection (orders use negotiated/offline payment terms)
- Multi-warehouse / multi-location inventory
- Supplier/vendor portal
- Loyalty or promotional pricing engines beyond simple offer prices

---

## 4. User Roles & Permissions

| Role | Capabilities |
|------|--------------|
| **Buyer** | Sign in, complete onboarding, browse catalog, manage cart, submit own orders, view own order history and dashboard, update profile |
| **Admin** | All buyer-facing data is **not** accessible; instead: approve/reject buyer applications, suspend/restore buyers, manage products and prices, process and fulfill orders (§10), view platform analytics, export data |
| **Super Admin** | Everything an Admin can do (admin endpoints accept `super_admin` role), plus: email-OTP-elevated access to the Super Admin portal (`superadmin.<BASE_DOMAIN>`) for cross-cutting system operations — user status changes, role changes, bulk actions, MFA resets, emergency password resets, session revocation, order decision overrides, runtime system settings, audit log viewing/export, system health checks, outbox retry, and image-enhancement control (§10.3) |

Enforcement (Implemented):
- Frontend routes users by role; this is presentation only.
- Backend `require_role(...)` dependency rejects mismatched roles with `403 INSUFFICIENT_PERMISSION`. The admin role check accepts `super_admin` as a superset.
- `require_active_user` rejects non-`active` portal statuses with typed `403`
  details (`ACCOUNT_PENDING_APPROVAL`, `ACCOUNT_REJECTED`,
  `ACCOUNT_SUSPENDED`, `ACCOUNT_DISABLED`).
- Admin endpoints additionally require the current session's Admin email OTP verification. The session column/claim and legacy backend error retain `mfa` terminology for compatibility, but authenticator TOTP is not the current Admin Console gate.
- Super Admin endpoints require **two conditions**: (1) an active `super_admin` role and (2) email-OTP elevation within the current seven-day authenticated session (`SUPER_ADMIN_ELEVATION_REQUIRED` / `SUPER_ADMIN_ELEVATION_EXPIRED`). Privileged mutations additionally require a fresh 15-minute step-up timestamp. Authenticator MFA is not required for Super Admin access.

Role changes are admin-only and audited (§16). Super Admin can promote active admins to `super_admin` and demote `super_admin` back to `admin`. Self-action restrictions prevent a Super Admin from disabling or demoting themselves, and the last active Super Admin cannot be demoted or disabled (`LAST_SUPER_ADMIN_PROTECTED`).

---

## 5. Authentication Trust Model

### 5.1 Trust flow (Implemented, documented here for the first time)

1. React signs the user in through Better Auth (`/api/auth/*`).
2. Better Auth creates an **HttpOnly session cookie** (7-day expiry, refreshed if idle >1 day — `expiresIn: 7d`, `updateAge: 1d`).
3. The frontend obtains a **short-lived EdDSA API JWT (10 min)** from Better Auth's JWT plugin for API calls.
4. React sends the JWT to FastAPI via `Authorization: Bearer <token>`.
5. FastAPI validates: **EdDSA signature**, `kid` (via JWKS), `iss`, `aud`, `exp`, `iat`, and presence of `sub` (`backend/app/platform/auth/jwt_verifier.py`).
6. FastAPI then loads the user's **current role and status from PostgreSQL** (`portal_users`) — the token alone never grants access.
7. Suspended, disabled, or deleted users are rejected even while their JWT is unexpired.

> Design rule: role/status is never trusted from the token. The JWT carries identity plus session-verification/elevation hints (`mfa`, `super_admin_elevated*`); authority always comes from the database row read per request. The current `mfa` hint means that Admin email OTP was completed for the session.

### 5.2 Token & key management

| Concern | Value / behavior | Status |
|---------|------------------|--------|
| Access token lifetime | 10 minutes (`expirationTime: "10m"`) | Implemented |
| Refresh | Frontend re-issues JWT from the live Better Auth session on expiry; no long-lived API tokens exist | Implemented |
| JWKS cache TTL | 900 s (`JwksCache`); an unfamiliar `kid` triggers an immediate refresh before rejecting | Implemented |
| Key rotation | Better Auth manages `auth_jwks` rows; rotation is a manual admin procedure today | Partial |
| Logout | Better Auth revokes the session; the ≤10 min JWT expiry bounds residual risk | Implemented |
| Session revocation on password reset | `revokeSessionsOnPasswordReset: true` | Implemented |
| Session revocation on suspension | Portal status check rejects immediately; Better Auth sessions are revoked as part of the suspend operation | Partial — automate session revocation in the suspend endpoint |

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
gate. Authenticator TOTP is not required by the current Admin Console flow.

Super Admin access uses email/password followed by a session-bound email one-time code. Authenticator TOTP is not used for Super Admin portal access.

| Step | Detail | Status |
|------|--------|--------|
| 1. Sign-in | Email/password via Better Auth (same as admin) | Implemented |
| 2. Request OTP | `POST /api/auth/super-admin/request-otp` — validates the active Super Admin session, generates a 6-digit code, hashes with HMAC-SHA256, stores it, and sends email | Implemented |
| 3. Verify OTP | `POST /api/auth/super-admin/verify-otp` — compares the timing-safe hash, consumes the challenge, and sets `super_admin_verified_at` | Implemented |
| 4. Elevated session | JWT includes `super_admin_elevated`, `super_admin_elevated_at`, and `super_admin_elevated_until`; reads remain elevated for seven days, while mutations require the separate 15-minute step-up window | Implemented |

OTP constraints: 6-digit numeric, 5-minute expiry, max 5 verification attempts per code, 60-second cooldown between successful OTP requests per session. Delivery failure clears the client cooldown. On verify success the challenge is consumed and the session is stamped with `super_admin_verified_at`. Reads remain elevated for **seven days** without another OTP; mutations require a fresh 15-minute step-up timestamp, a 10–500 character reason, and endpoint-specific typed confirmation. An expired session requires sign-in and verification again.

Auth-service internal endpoints (called by the FastAPI backend via `x-internal-auth-admin-token`):

| Endpoint | Purpose |
|----------|---------|
| `POST /internal/auth/users/{authUserId}/revoke-sessions` | Delete all sessions for a user |
| `POST /internal/auth/users/{authUserId}/reset-mfa` | Clear 2FA enrollment + revoke sessions |
| `POST /internal/auth/users/{authUserId}/password-reset` | Trigger password reset email + revoke sessions |

All OTP and internal auth-service actions are recorded in `auth_audit_logs`.

---

## 6. Account & Onboarding Lifecycle

### 6.1 Identity and business status separation

Identity verification and business permission are separate. The current portal
uses one explicit business-account status column plus independent Better Auth
verification state:

| Dimension | Values | Owner |
|-----------|--------|-------|
| **Authentication status** | `unverified`, `verified`, `locked`, `disabled` | Better Auth (`emailVerified`, locks) |
| **Buyer business-account status** | `email_unverified`, `pending`, `pending_approval`, `active`, `rejected`, `suspended`, `disabled` | Buyers lifecycle service |
| **Profile completeness** | Derived boolean (business name, contact, phone, district present) | Computed |
| **Admin session verification** | `email_otp_required`, `email_otp_verified` | Auth service session (`mfaVerifiedAt`; JWT compatibility claim `mfa`) |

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
- `POST /api/v1/onboarding/profile` copies phone identity from the verified JWT
  and requires `business_name`, `contact_name`, `district`, and `city` in the
  backend schema. `province`, `street_address`, and `business_type` are
  API-optional. The current buyer form additionally requires a province so it
  can drive the Province → District → City selectors; street address and
  business type remain optional. A successful submission creates a
  `pending_approval` profile.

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

| Area | Fields | Status |
|------|--------|--------|
| Identity | id, **sku** (unique), slug | Implemented (sku); slug Planned |
| Classification | **category**, badge, featured_rank; brand, tags | Implemented (admin-configurable category, badge); canonical categories are `GLASSWARES`, `MELAMINEWARES`, `PLASTICWARES`, `TOYS`, `KITCHEN UTENSILS`, `CLEANING ITEMS`, and `GENERAL HOUSEHOLDS`; brand/tags Planned |
| Packaging | **pack** description; numeric pack size, case size | Partial |
| Ordering | **minimum_order** (MOQ); order increment; max quantity | Implemented (MOQ, `order_increment`, `max_quantity`) |
| Pricing | **price**, **old_price** (offer); scheduled offer start/end | Partial |
| Inventory *(optional module)* | **stock** (on-hand); reserved; available; low-stock threshold | Implemented (`reserved_stock`, `available_stock`, `low_stock_threshold`); logic uses the effective runtime `system_settings.enable_inventory` value — see §7.2 |
| Content | English name/description; Sinhala & Tamil names/descriptions | English name and Admin-editable description implemented; si/ta Planned |
| Media | centralized `media_assets`; ordered `product_images` gallery (max 12); authored alt text; approved AI candidate | Implemented with legacy fallback and usage-safe deletion |
| Lifecycle | `active` boolean; draft/discontinued states | Partial |
| Audit | created_at; created_by, updated_by, version | Partial |

**Quantity validation rule (Implemented — enforced at order submission):** quantity must be ≥ MOQ and a multiple of the order increment. Example: a product sold by the case of 24 with increment 24 accepts 24, 48, … and rejects 25.

### 7.2 Inventory model — reservation-based stock control *(applies only when the inventory module is enabled)*

The reservation model is **Implemented** and gated by the effective runtime
setting resolved by `backend/app/platform/settings/runtime_values.py`. When the module is
enabled, `POST /api/v1/orders` reserves stock inside a single `SELECT ... FOR
UPDATE` transaction and releases reserved stock when an order is rejected or
cancelled, deducting on-hand stock only when the order is dispatched (see
`backend/app/modules/orders/lifecycle.py`). This prevents inventory
corruption on rejection/cancellation.

Model:

```text
on_hand_stock          -- physical units counted
reserved_stock         -- units committed to open orders
available_stock = on_hand_stock - reserved_stock   -- what buyers can order
```

**Order submission (within one DB transaction):**
1. Lock affected product rows with `SELECT ... FOR UPDATE`, **ordered by ascending product ID** (deadlock prevention).
2. Re-check `available_stock ≥ requested quantity` per line.
3. Insert the order and lines.
4. Increase `reserved_stock` per line.
5. Commit.

**Order dispatched:** ship `fulfilled_quantity` when positive, otherwise ship
the full current quantity; deduct only shipped units from on-hand stock and
release the full current reservation. **Order rejected/cancelled:** release the
full current reservation without deducting stock. Fulfilment edits before
dispatch do not mutate either inventory value.

Additional requirements:

| Requirement | Status |
|-------------|--------|
| Reservation expiry policy (auto-release after N days unconfirmed; default 7 days) | Implemented (`backend/app/modules/orders/reservation_expiry.py`, `reservation_expiry_days` default 7 in `config.py`) |
| Stock adjustment history table (who, when, delta, reason code) | Implemented (`stock_adjustments` table; manual adjustment operation gated to admins) |
| Reason codes: `damaged`, `returned`, `count_correction`, `received`, `expired` | Implemented |
| Only admins may perform manual adjustments; adjustments > threshold trigger MFA step-up | Implemented |

### 7.3 Concurrency guarantee (Implemented today, inventory-enabled deployments)

The existing `POST /api/v1/orders` uses `SELECT ... FOR UPDATE` per line inside
one transaction when inventory is enabled, so concurrent checkouts cannot
oversell below zero. When the inventory module is disabled, no row locking for
stock is performed.

---

## 8. Cart & Ordering Workflows

### 8.1 Cart (Implemented)

- `CartContext` + `CartDrawer`: add/remove, quantities, live totals, mobile-friendly.
- Cart is client-side only; all validation is re-run server-side at submission.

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
resolved through the unique key record. The buyer SPA now sends a generated
`buyer-order-<uuid>` key per cart fingerprint (`buyers-frontend/src/api/orders.ts`,
`buyers-frontend/src/components/catalog/CartDrawer.tsx`): it deduplicates
concurrent Confirm clicks and retries ambiguous submissions with the same key
while the cart contents are unchanged; a changed cart generates a fresh key.

Contract:

| Condition | Response |
|-----------|----------|
| New key | Process; store key + buyer + request hash + order id + status + expiry (24 h) |
| Same key, same payload | Return the original response (200/201) |
| Same key, different payload | `409 IDEMPOTENCY_KEY_CONFLICT` |
| Key owned by another buyer | `422` |

#### Price-change handling

If a product's price changed while items sit in a client-side cart, submission uses the **current server price**; the response surfaces price changes (`PRICE_CHANGED` line-level warnings in `priceWarnings`) so the buyer can re-confirm.

### 8.3 Immutable order snapshots (Implemented)

An order must not depend on live product/buyer records for historical display. Each order line snapshots: sku, product name, pack size, unit price, original price, ordered quantity, fulfilled quantity, line total. The order header snapshots: business name, contact person, telephone, billing address, delivery address, currency, buyer PO reference, payment terms, requested delivery date, and buyer notes. Snapshot columns were introduced in migration `003_phase2_ordering.py`; description/discount/tax fields remain out of scope until pricing promotions exist.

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

| Status | Meaning |
|--------|---------|
| `submitted` | Buyer has submitted the order; awaiting administrative review |
| `approved` | Admin has accepted the order |
| `rejected` | Admin has rejected the order (final) |
| `processing` | Approved order is being prepared |
| `dispatched` | Order has been sent for delivery |
| `delivered` | Order has been completed (final) |
| `cancelled` | Order cancelled by the buyer before dispatch or by an authorized Admin transition (final) |

| Transition | Actor | Reason required | Stock effect | Notification |
|------------|-------|-----------------|--------------|--------------|
| Submit → `submitted` | Buyer | No | Reserve | Order confirmation email |
| `submitted` → `approved` | Admin | No | Keep reserved | In-app + buyer email; approval generates the PDF invoice and queues a Text.lk SMS with a 7-day download link |
| `submitted` → `rejected` | Admin | **Yes**; `custom_reason` is required for reason code `other` | Release | In-app + buyer email |
| `submitted` / `approved` / `processing` → `cancelled` | Buyer | Optional; defaults to `Cancelled by buyer` | Release | Buyer in-app confirmation + Admin in-app/email alert |
| `approved` / `processing` → `cancelled` | Admin | **Yes** | Release | In-app + buyer email |
| `approved` → `processing` → `dispatched` → `delivered` | Admin | No | Deduct on `dispatched` | In-app + email on `dispatched`/`delivered` |

> The **Stock effect** column applies only when the inventory module is enabled; with it disabled, transitions never touch stock.

- Rejected and delivered orders are final — no backward moves through normal portal operations.
- Every transition appends to `order_status_history` (order id, from, to, actor, reason, timestamp, request id). **Implemented.**

---

## 10. Administrative Operations

The Admin Console covers buyers, catalog, and order processing. **Order review and fulfilment is a core Admin Console feature**, while inventory remains optional.

### 10.1 Implemented

- KPI overview: active buyers, pending approvals, total orders, gross order value, product counts, 7/30/90-day retention bands, buyer activity matrix.
- Approval queue: approve/reject from an email-OTP-verified Admin session (`PATCH /api/v1/admin/buyers/{id}/status`).
- Buyer management: searchable list with spend, order count, status, last active.
- Catalog management: product list and add-product modal; bulk upsert endpoint.

### 10.2 Implemented — order processing suite

- Admin order list with search/filters (status, buyer, date range, order number, PO reference) and pagination.
- Order detail with line items, snapshot data, buyer notes, and status timeline.
- Approve a submitted order (`POST /api/v1/admin/orders/{order_id}/approve`) — approval creates pending invoice-cache metadata and queues a Text.lk SMS with a seven-day secure download link; the worker renders/uploads the cache asynchronously after commit, while download routes can render the authoritative current invoice on demand.
- Reject a submitted order with a mandatory structured reason visible to the buyer (`POST /api/v1/admin/orders/{order_id}/reject`) — fixed `reason_code` set (`out_of_stock`, `customer_request`, `quality_issue`, `pricing_discrepancy`, `discontinued`, `logistics_limit`, `other`) plus optional `custom_reason`, except that `other` requires custom text.
- Alter a `submitted` order (`POST /api/v1/admin/orders/{order_id}/alter`) — quantity reduction/removal only; increases are rejected. Approval freezes quantities, prices, and totals, and later alteration returns `ORDER_ITEMS_FROZEN_AFTER_APPROVAL`. A meaningful overall reason is required, `custom_reason` is required for `other`, and optional per-item reasons override the request-level reason. Adjustment rows preserve original/final quantities and reasons. Removing every item causes `submitted → rejected`.
- Buyer self-cancellation (`POST /api/v1/orders/{order_number}/cancel`) is allowed through `processing`; the buyer reason is optional and defaults to `Cancelled by buyer`. Reservations are released according to the persisted `inventory_reservation_active` marker, which is `NOT NULL` and independent of later runtime setting changes. Admins receive in-app/email alerts.
- Update fulfilment status of approved orders — `processing` / `dispatched` / `delivered` / `cancelled` per §9 (`PATCH /api/v1/admin/orders/{order_id}/status`).
- Edit fulfillment quantities before dispatch (partial fulfillment supported).
- Record shipment and delivery information (carrier, tracking reference).
- All decisions are audited (§16) and buyers receive in-app + email notifications on approve, reject, dispatch, delivery, and cancellation.
- Persistent buyer dashboard access to eligible invoices, with separate View PDF and Download PDF actions in Recent Orders, My Orders, and order details. `GET /api/v1/orders` exposes `invoice_available` and `invoice_generated_at`; availability additionally requires an invoice-valid order state (`approved`, `processing`, `dispatched`, or `delivered`), current `invoice_version`, and no revocation. Cancellation/rejection revokes access and archives cached objects; reapproval issues a new version so old seven-day tokens never revive. Orders own and persist whether an inventory reservation is active so later terminal transitions close the correct reservation even after a runtime inventory-flag change.
- Promotional campaign broadcast (`POST /api/v1/admin/business-content/broadcast`) supports `new_products` and `promotional_offers`. It creates an unread in-app notification for every active buyer, queues Text.lk SMS for buyers with a phone, and queues supplemental email when the portal buyer profile has an email. The code does not perform a separate `email_verified` check in this route. An active banner URL is required.
- Planned: picking list, delivery note; CSV export (exports audited per §16).

---

## 11. Notifications & Email Ownership

### 11.1 Ownership split

| Sender | Messages |
|--------|----------|
| **Better Auth / auth-service routes** (central mailer) | Email verification, password reset, password-changed notice, Admin email OTP, Super Admin email OTP, security notices |
| **FastAPI business services** | Enqueue application approved/rejected, account suspended/restored, order confirmation, order status updates, and delivery notices with available business context |

Both groups use `auth-service/src/mailer.ts`: auth routes call it directly and
FastAPI calls the authenticated `/internal/mail/send` endpoint. Production
uses the UseSend HTTPS gateway (`MAIL_PROVIDER=usesend`) with the approved
`USESEND_FROM` mailbox; with `MAIL_FALLBACK_PROVIDER=resend`, failed UseSend
delivery is retried through Resend using the same durable idempotency key.
All 20 English templates use the official embedded ATC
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

- Transactional outbox table (`email_outbox`): order creation never fails because the configured mail provider is down. Records: email type, recipient, delivery status, retry count, last error, related entity id, sent timestamp.
- Retry policy: max 5 attempts, then flagged for manual review.
- Structured pending/failed backlog snapshots degrade Super Admin health at
  configured thresholds and feed the loopback Grafana dashboard.
- Text.lk SMS is queued in `sms_outbox` (status, next-attempt, correlation
  tracking) and flushed by the same worker — used for invoice download links
  (approval) and promotional broadcasts; provider acceptance is mandatory for
  buyer OTPs (§5).
- Instant admin email alerts `admin-order-submitted` and
  `admin-order-cancelled` notify staff on every new submission and buyer
  cancellation; promotional campaigns send `promo-new-products` /
  `promo-promotional-offers` to active buyer profiles that contain an email as
  the supplemental broadcast channel. The broadcast route itself does not read
  a separate email-verification field.

### 11.3 In-app notifications (Implemented)

- Implemented: header `NotificationMenu`, toast feedback, `GET /api/v1/notifications` (paginated), `PATCH /api/v1/notifications/{id}/read`, unread count in the portal bootstrap payload (§13.3), refresh-after-read behavior, staff notification routing, and buyer order-notification deep links that open the exact My Orders details drawer and survive a browser refresh.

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
- Super Admin remains intentionally English-only. Buyer onboarding and any
  unsupported dynamic content still use the documented English fallback.

### 12.2 Accessibility (Implemented)

- Implemented: skip-to-content link, semantic landmarks, ARIA labels, live regions for loading/error states, keyboard-visible focus states, responsive layout with mobile bottom tab bar/drawers, and semantic table-to-card rendering.
- Shared `IconButton` and `Tooltip` primitives provide 44px minimum targets, accessible names, keyboard-focus tooltips, disabled/loading states, contextual labels, and reduced-motion support. High-consequence actions such as save, submit, approve, reject, archive, restore, and security actions retain visible text.
- Desktop Buyer filters, Admin navigation, and Super Admin navigation can collapse to compact icon rails; the preference is persisted locally per portal. Mobile layouts reset to drawer behavior so controls remain discoverable and do not create horizontal overflow. Escape closes mobile drawers and focus-visible states remain available.
- Target: **WCAG 2.2 AA**. Remaining work is formal assistive-technology and contrast certification rather than missing control semantics.

---

## 13. API Contracts

FastAPI business routes are canonical under `/api/v1`. Most require a valid
EdDSA bearer JWT. Public exceptions are the health probes, `GET
/api/v1/business-content`, and signed-token invoice downloads. `GET
/api/v1/orders/{order_number}/invoice` accepts either an authenticated owner or
a valid signed query token. The checked-in OpenAPI security annotations are a
generated aid and may not yet model every mixed/public exception perfectly;
route dependencies remain authoritative. Responses are normally JSON; PDF and
export routes return their documented binary formats. Errors use a consistent
envelope:

```json
{ "detail": "ERROR_CODE", "message": "Human-readable detail", "request_id": "..." }
```

### 13.1 Endpoint inventory

| Method | Path | Role | Purpose | Status |
|--------|------|------|---------|--------|
| ANY | `/api/auth/*` | Public/session | Better Auth and custom auth-service routes: email/mobile sign-in, buyer registration/recovery, email verification, Admin/Super Admin email OTP, sessions, token issuance | Implemented |
| GET | `/api/v1/users/me` | Session | Current profile and statuses | Implemented |
| PATCH | `/api/v1/users/me/profile` | Session | Update own profile fields, including persisted language preference | Implemented |
| GET | `/api/v1/onboarding/status` | Session | Onboarding state | Implemented |
| POST | `/api/v1/onboarding/profile` | Verified | Submit buyer application | Implemented |
| GET | `/api/v1/portal` | Session | Lightweight bootstrap payload (§13.3) | Partial — see migration note |
| GET | `/api/v1/catalog` | Session | Paginated product catalog | Implemented (`backend/app/modules/catalog/products_router.py`) |
| GET | `/api/v1/catalog/v2` | Session | Cursor catalog with `sku`, facets, stable preferred images, approved enhancement selection, and legacy fallback | Implemented and deprecated as a resource variant |
| GET | `/api/v1/catalog/{product_id}` | Session | Product details | Implemented |
| POST | `/api/v1/orders` | Buyer | Submit order; optional `Idempotency-Key` enables replay/conflict protection; starts `submitted` | Implemented |
| GET | `/api/v1/orders` | Buyer | Own order history with `invoice_available` and `invoice_generated_at` | Implemented |
| GET | `/api/v1/orders/{order_number}` | Buyer | Own order detail, including adjustment history | Implemented |
| POST | `/api/v1/orders/{order_number}/cancel` | Buyer | Cancel own `submitted`, `approved`, or `processing` order; reason optional/defaulted; closes an explicitly owned reservation and alerts Admins; unknown legacy ownership fails closed | Implemented |
| GET | `/api/v1/orders/{order_number}/invoice` | Buyer/optional token | Render only a current-state, current-version, non-revoked invoice; optional shared token expires after 7 days | Implemented |
| GET | `/api/v1/invoices/{token}` | Public (token) | Time-limited (7-day, HS256) invoice download from SMS/email links | Implemented |
| GET | `/api/v1/business-content` | Public | Read the allowlisted buyer-facing business content and banner projection | Implemented |
| GET | `/api/v1/admin/buyers` | Admin | Buyer list with spend metrics | Implemented |
| PATCH | `/api/v1/admin/buyers/{id}/status` | Admin + email OTP | Approve/reject/suspend/restore buyer | Implemented |
| POST | `/api/v1/admin/products` | Admin + email OTP | Create product with optional stock and buyer-visibility toggle | Implemented |
| PATCH | `/api/v1/admin/products/{id}` | Admin + email OTP | Partial product update | Implemented |
| PUT | `/api/v1/admin/products/{id}` | Admin + email OTP | Full idempotent replace | Implemented |
| POST | `/api/v1/admin/products/bulk-upsert` | Admin + email OTP | Bulk import; validate-then-execute, per-row errors (§13.4) | Implemented |
| POST | `/api/v1/admin/products/{product_id}/image-enhancements` | Admin | Queue selected/all original images for asynchronous enhancement | Implemented |
| GET | `/api/v1/admin/products/{product_id}/image-enhancements` | Admin | Return original/approved/candidate URLs and processing/review state | Implemented |
| POST | `/api/v1/admin/products/{product_id}/image-enhancements/review` | Admin | Atomically approve or reject selected generated candidates | Implemented |
| GET | `/api/v1/admin/media` | Admin | List active image assets only; invoice PDFs and other non-images are excluded | Implemented |
| GET | `/api/v1/admin/orders` | Admin | Admin order list with search/filters | Implemented |
| GET | `/api/v1/admin/orders/{order_id}` | Admin | Admin order detail with timeline and adjustments | Implemented |
| POST | `/api/v1/admin/orders/{order_id}/approve` | Admin | Approve a submitted order; creates pending invoice-cache metadata/token, queues Text.lk SMS, and leaves asynchronous PDF render/upload to the worker | Implemented |
| POST | `/api/v1/admin/orders/{order_id}/reject` | Admin | Reject with structured reason; custom text required only for `other` | Implemented |
| POST | `/api/v1/admin/orders/{order_id}/alter` | Admin | Reduce/remove lines only while submitted; full removal rejects the order and approval freezes commercial state | Implemented |
| PATCH | `/api/v1/admin/orders/{order_id}/status` | Admin | Fulfilment status per §9 (processing/dispatched/delivered/cancelled) | Implemented |
| PUT | `/api/v1/admin/orders/{order_id}/items` | Admin | Update line fulfilment quantities | Implemented |
| POST | `/api/v1/admin/orders/{order_id}/shipment` | Admin | Record shipment (carrier, tracking reference) | Implemented |
| GET/PATCH | `/api/v1/admin/business-content` | Admin | Read/update audited business content including promotional banner settings | Implemented |
| POST | `/api/v1/admin/business-content/broadcast` | Admin | Broadcast one of two campaign types through in-app notifications plus eligible SMS/email queues; requires active banner URL | Implemented |
| GET | `/api/v1/notifications` | Session | Paginated notifications with unread count | Implemented |
| PATCH | `/api/v1/notifications/{id}/read` | Session | Mark read | Implemented |
| GET | `/api/v1/health/live` | Public | Process liveness only | Implemented |
| GET | `/api/v1/health/ready` | Public | PostgreSQL and auth-service dependency check; `503` when unavailable | Implemented |
| POST | `/api/auth/admin/request-otp` | Session (Admin) | Request Admin email OTP | Implemented |
| POST | `/api/auth/admin/verify-otp` | Session (Admin) | Verify Admin email OTP and stamp the session | Implemented |
| POST | `/api/auth/super-admin/request-otp` | Session (Super Admin) | Request OTP email for elevation | Implemented |
| POST | `/api/auth/super-admin/verify-otp` | Session (Super Admin) | Verify OTP, grant seven-day elevation | Implemented |
| GET | `/api/v1/super-admin/users` | Super Admin (elevated) | List users with search/filter/pagination | Implemented |
| PATCH | `/api/v1/super-admin/users/{user_id}/status` | Super Admin (elevated) | Change user status (active/suspended/disabled) | Implemented |
| POST | `/api/v1/super-admin/users/{user_id}/mfa-reset` | Super Admin (elevated) | Reset a user's MFA enrollment | Implemented |
| POST | `/api/v1/super-admin/users/{user_id}/password-reset` | Super Admin (elevated) | Trigger emergency password reset | Implemented |
| POST | `/api/v1/super-admin/users/{user_id}/sessions/revoke` | Super Admin (elevated) | Revoke all sessions for a user | Implemented |
| PATCH | `/api/v1/super-admin/users/{user_id}/role` | Super Admin (elevated) | Change user role (admin ↔ super_admin) | Implemented |
| POST | `/api/v1/super-admin/users/bulk-status` | Super Admin (elevated) | Bulk status change (up to 100 users) | Implemented |
| GET | `/api/v1/super-admin/orders` | Super Admin (elevated) | List all orders with search, status filtering, pagination, and override impact preview | Implemented |
| POST | `/api/v1/super-admin/orders/{order_id}/override-decision` | Super Admin (elevated) | Override approved/rejected order decision | Implemented |
| GET | `/api/v1/super-admin/settings` | Super Admin (elevated) | Get runtime system settings + defaults | Implemented |
| PATCH | `/api/v1/super-admin/settings` | Super Admin (elevated) | Update runtime system settings | Implemented |
| GET | `/api/v1/super-admin/database/entities` | Super Admin (elevated) | List the fixed operational entity registry and safe capabilities | Implemented |
| GET | `/api/v1/super-admin/database/entities/{entity}/records` | Super Admin (elevated) | Inspect bounded, filtered, sorted, redacted records in a read-only transaction | Implemented |
| GET | `/api/v1/super-admin/logs/sources` | Super Admin (elevated) | Discover Loki service labels | Implemented |
| GET | `/api/v1/super-admin/logs` | Super Admin (elevated) | Search and incrementally poll redacted Loki logs | Implemented |
| GET | `/api/v1/super-admin/logs/export` | Super Admin (elevated) | Export a bounded matching log slice as CSV/JSON | Implemented |
| GET | `/api/v1/super-admin/audit-logs` | Super Admin (elevated) | Combined business + auth audit logs | Implemented |
| GET | `/api/v1/super-admin/audit-logs/export` | Super Admin (elevated) | Export audit logs as CSV or JSON | Implemented |
| GET | `/api/v1/super-admin/system/health` | Super Admin (elevated) | System health (DB, auth, storage, outbox) | Implemented |
| POST | `/api/v1/super-admin/maintenance/outbox/retry` | Super Admin (elevated) | Retry terminal outbox entries | Implemented |
| POST | `/api/v1/super-admin/image-enhancements/reprocess` | Super Admin (elevated) | Force queue up to 100 products for reprocessing with confirmation reason | Implemented |
| GET | `/api/v1/super-admin/image-enhancements/audit` | Super Admin (elevated) | Review bounded per-image requested/executed/provider model provenance and verification evidence across product and Media Gallery jobs | Implemented |
| GET | `/api/v1/super-admin/communications/usage` | Super Admin | View successful provider-accepted Email and SMS delivery counts for a custom date range or month filter | Implemented |
| GET | `/api/v1/super-admin/communications/transactions` | Super Admin | Search and filter verified useSend mail lifecycle events | Implemented |
| POST | `/api/v1/webhooks/usesend` | Signed provider webhook | Receive idempotent useSend email lifecycle events | Implemented |

`GET /api/v1/health` is the process-liveness compatibility response. Docker,
Nginx, deployment checks, and production acceptance use
`/api/v1/health/ready`, which returns `503` if PostgreSQL or the auth service is
unavailable.

### 13.2 Method semantics

- `POST` = create, `PATCH` = partial update, `PUT` = full idempotent replace. The ambiguous "upsert via POST" semantics of the current catalog endpoint are retired with the endpoints above.
- `/api/auth/*` uses multiple HTTP methods and is documented as `ANY` here; individual Better Auth routes are authoritative.

### 13.3 Portal bootstrap scope

`GET /api/v1/portal` is limited to: current user summary, permissions, feature flags, small dashboard summary (counts + totals), notification **unread count**, localization preference. Full catalogs, order lists, notification lists, and analytics move to their own paginated endpoints.

### 13.4 List endpoint contract

Offset-paginated buyer order history and Admin buyer, product, and order lists
use a fixed page size of 10 and return `items`, `page`, `limit`, `totalCount`,
and `nextPage`. Admin and Buyer SPA filters, sort state, active section, and
page are restored through `URLSearchParams`; changing a search/filter resets
the page to 1. Empty states are explicit and scoped to the affected list.

Catalog V2 remains cursor-paginated for the Buyer product grid with a default
page size of 24, stable `nextCursor`/`hasMore` metadata, and preferred image
resolution. Super Admin users, orders, and audit logs use their endpoint
specific limits: users/orders/audit UI requests are 10 rows, while the
allowlisted database record browser defaults to 25 and Loki log queries use a
bounded cursor window for live polling/export. Summary widgets intentionally
remain bounded previews rather than full list endpoints.

### 13.5 Bulk import semantics

Bulk product upsert is **validate-before-execute**: all rows are validated first; any invalid row aborts with per-row error details and no writes. This makes imports predictable and reversible via audit (§16).

---

## 14. Database Ownership & Entities

| Schema area | Owner service | Tables |
|-------------|---------------|--------|
| Identity & sessions | Better Auth | `auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_jwks`, `auth_two_factor`, `auth_super_admin_challenges` |
| Portal domain | FastAPI | `portal_users`, `products`, `product_categories`, `orders`, `order_items`, `order_status_history`, `idempotency_keys`, `notifications`, `email_outbox`, `sms_outbox`, `media_assets`, `media_asset_jobs`, `audit_events`, `retention_snapshots`, `stock_adjustments`, `system_settings` |

**Key rule:** FastAPI never writes to `auth_*` tables; Better Auth never writes to portal tables. Linking is by `portal_users.auth_user_id → auth_users.id` (read-only from FastAPI's perspective).

Portal domain tables are managed by Alembic migrations (`backend/app/migrations/versions/`). Auth tables are managed by Better Auth schema migrations (`auth:migrate`).

Buyer billing address is captured during onboarding (`POST /api/v1/onboarding/profile`): mandatory business name plus `province`, `district`, `city`, and `street_address` (migration `022_buyer_billing_address`).

---

## 15. Security Requirements

| Requirement | Status |
|-------------|--------|
| TLS 1.2/1.3 termination at Nginx; HTTP/2 | Implemented |
| Security headers (X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy) | Implemented |
| API rate limiting | Implemented: independent Nginx zones for auth, buyer order submission, Super Admin mutations, and general API traffic; safe methods do not consume mutation-only quotas |
| CORS restricted to configured origins | Implemented |
| Password policy: 8–20 chars | Implemented | Auth-service and all password creation/reset forms enforce the shared 8–20 character range |
| Mandatory Admin email OTP — session-bound and enforced by the backend through the compatibility JWT `mfa` claim | Implemented |
| Authenticator TOTP as an Admin or Super Admin portal gate | Not used by current portal flows; compatibility plugin/data and Super Admin reset controls remain |
| **Admin step-up freshness** beyond the current session email OTP | Planned; the present Admin gate checks only the session-derived `mfa` claim |
| Secrets only via environment injection; Resend/SMTP credentials never reach the browser | Implemented |
| No credentials, tokens, OTPs, provider keys, or MFA secrets in logs/audit/outbox diagnostics | Implemented with recursive configured-secret redaction and backend/auth tests |
| fail2ban / host hardening on the VPS | Implemented at host level (see VPS report) |

---

## 16. Audit Requirements

Two audit tables exist:

| Table | Owner | Scope |
|-------|-------|-------|
| `auth_audit_logs` | Better Auth | Security-scoped: sign-in success/failure, password reset, email verification, MFA enable/disable/recovery |
| `audit_events` | FastAPI | Business-scoped: buyer approval/rejection/suspension, product creation/modification, order status changes |

**Business audit trail (Implemented):** `audit_events` is an append-only table recording business mutations via `backend/app/platform/observability/audit.py`. It is called from the owning order, buyer, catalog, and administration workflows.

**Record schema:** event type, actor id, target type, target id, previous values (JSON), new values (JSON), reason, IP address, user agent, correlation id, timestamp.

**Retention:** audit records retained ≥ 2 years, then archived (proposed; pending compliance sign-off). Records are append-only; no UPDATE/DELETE grants for application roles.

---

## 17. Non-Functional Requirements

Proposed initial targets — **pending sign-off against expected traffic and hosting capacity**:

| Area | Target |
|------|--------|
| Availability | 99.5% monthly (single-server constraint acknowledged) |
| API latency | P95 < 300 ms for reads; P95 < 800 ms for `POST /api/v1/orders` |
| Capacity planning basis | 500 active buyers, 5,000 products, 200 orders/day |
| Backup RPO | ≤ 24 hours (Phase 2: ≤ 1 hour with WAL archiving) |
| Recovery RTO | ≤ 4 hours |
| Audit retention | ≥ 24 months |
| Accessibility | WCAG 2.2 AA |
| Browser support | Latest 2 versions of Chrome, Safari, Firefox, Edge; Android WebView for common retail devices |
| Mobile support | Minimum viewport 360 px; touch targets ≥ 44 px |
| Upload limits | Product images JPEG/WebP/PNG, max 5 MB each, max 12 images per product |
| Localization | English fallback for any missing si/ta string |
| Timezone/currency | All storage UTC; display Asia/Colombo; amounts LKR, Decimal end-to-end |

---

## 18. Deployment & Operations

**Deployment assumption (explicit):** single-server Docker Compose behind Nginx. Horizontal scaling of FastAPI workers is supported (stateless services); scaling beyond one host requires externalizing PostgreSQL and is out of scope for the current release.

Implemented:
- Docker Compose stack: PostgreSQL 18.4, auth service, FastAPI (Uvicorn), Nginx (static build + reverse proxy), Alembic migrate step, optional seed profile.
- Three SPA builds served by one Nginx container: buyer portal from `/usr/share/nginx/html/` (`${BASE_DOMAIN}`) and Admin Console from `/usr/share/nginx/admin/` (`admin.${BASE_DOMAIN}`), Super Admin portal from `/usr/share/nginx/super-admin/` (`superadmin.${BASE_DOMAIN}`), all built in a single pnpm workspace stage (`nginx/Dockerfile`).
- Production TLS uses a Cloudflare Tunnel at the edge and a Cloudflare Origin CA certificate on the VPS for the apex and wildcard hostnames; HTTP/2, gzip, immutable caching for hashed static assets, and an optional ACME challenge path remain available for direct-origin/reference deployments.
- Health check endpoint used by Nginx/Docker monitoring.

Operational controls:

| Control | Detail |
|---------|--------|
| Liveness vs readiness | Implemented: `GET /api/v1/health/live` is process liveness; `/api/v1/health/ready` requires PostgreSQL and auth service and drives Docker/Nginx/deployment probes |
| PostgreSQL backups | Automated `pg_dump` every 2 hours to the Neon backup target + off-server storage; email audit report per run (§19) |
| Migration safety | Alembic migrations backed up; documented rollback procedure (downgrade script per release) |
| Log aggregation | Centralized structured JSON logs with correlation IDs across FastAPI, auth-service, and Nginx; per-request reconstruction at `/api/v1/system/logs/{correlation_id}`; and Super Admin wide-query/export at `/api/v1/super-admin/logs` + `/api/v1/super-admin/logs/export`. For AI-debug runs, prefer scripted log APIs over UI clicks. |
| Structured observability workflow | Implemented | Standardized JSON event fields (`action`, `status`, `status_code`, `duration_ms`, `error_type`, `error_message`), bounded Loki labels (`service`, `environment`, `level`, `component`, `log_type`), cross-service correlation propagation, production worker capture, free self-hosted health-monitor signals, and an optional critical-event CloudWatch/SNS path |
| Metrics & alerts | Grafana panels cover request volume/errors/latency, order submission rate, auth failures, mail outbox backlog, log-pipeline errors, and top `pg_stat_statements`; disk/TLS alerts remain host-provider responsibilities |
| Error tracking | No separate third-party error-tracking SDK is configured; structured logs, request IDs, Loki, Grafana, audited diagnostics, and frontend error boundaries are the implemented evidence surfaces |
| Graceful shutdown | Uvicorn lifespan drain, auth HTTP/pool drain, SIGTERM-aware supervised worker cancellation, persisted stale-claim recovery, and 30-second production Compose grace periods |
| Dependency timeouts | DB pool/connect/command defaults 10 s/10 s/30 s; readiness DB/auth 3 s; JWKS 5 s; object storage connect/read 5 s/15 s with two total attempts; mail/SMS 10 s; Gemini 120 s |
| Deployment failure recovery | Exact CI commit is validated and built in staging before activation; live source is snapshotted and automatically restored/rebuilt if post-activation health gates fail; persistent secrets/certificates/backups/data are excluded |
| Safe diagnostics | Human mode: `npm run diagnose -- [--production] [--correlation-id ID] [--order-id ID] [--job-id ID]`; incident mode: production-only, fixed-schema `--incident-json --incident-id ID --since-seconds 60..1800 --output-file .../incident.json`, capped at 100 typed events and 256 KiB; documented in `docs/DEBUGGING.md` |
| Auth-service degradation | If auth-service is down: existing valid JWTs continue to work for read endpoints; sign-in and token issuance fail closed with a clear maintenance message |

Runbook note:

- For incident correlation, first use response header `x-correlation-id` and the
  direct trace endpoint (`/api/v1/system/logs/{correlation_id}`), then use
  `/api/v1/super-admin/logs*` for wider slices.
- For deterministic incident handoffs, use Loki locally on `127.0.0.1:3100`
  (Grafana dashboards remain on `127.0.0.1:3001`) or use the authenticated
  Super Admin APIs. Production does not expose either port publicly and
  requires an explicit Grafana administrator password.

---

## 19. Backup & Disaster Recovery

| Item | Current | Target |
|------|---------|--------|
| Database warm copy | Implemented | Fail-closed `pg_dump` every 2 hours (`0 */2 * * *`, `scripts/backup-to-neon.sh` with `set -Eeuo pipefail` and `ON_ERROR_STOP=1`) to Neon; not retained history |
| Historical DB archive | Implemented | Hourly encrypted custom-format archive (`scripts/backup-postgres-archive.sh`: `age` + SHA-256, `rclone copy` to `RCLONE_DB_DEST`, hourly/daily/weekly/monthly promotion and tiered retention) |
| Object-storage backup | Implemented | Append-preserving RustFS → SharePoint `rclone copy` (`scripts/backup-rustfs-to-sharepoint.sh`: 15-min recent with `--max-age 48h --no-traverse` + nightly full reconcile; verified by `scripts/verify-rustfs-backup.sh` and `scripts/verify-media-references.py`; systemd timers in `infra/systemd/`) |
| Restore testing | Partial | Local `npm run test:operational` now exercises both the PostgreSQL restore and the test RustFS bucket with reference checks when Docker is available; production media/Neon recovery still requires separate operator verification |
| RPO / RTO | Undefined | ≤ 24 h / ≤ 4 h (§17) |
| Migration rollback | Alembic downgrades available per migration | Rollback runbook per release |
| Config/secrets recovery | `.env` in deployment docs | Encrypted off-server copy of deployment env |

---

## 20. Testing Strategy

The fast suite covers backend units, frontend components/typechecks, and auth-service behavior. Docker-backed suites add migrated PostgreSQL integration tests, a real Better Auth → JWKS → FastAPI chain, Mailpit OTP delivery, critical browser journeys, and a backup/restore drill. The isolated stack may temporarily emit machine-readable `test_otp_trace` events for autonomous agents; `npm run test:otp -- <recipient> [purpose]` reads the latest matching code. This facility is disabled by default and the auth service rejects it in production. The following tests remain the production sign-off checklist — **Planned where not yet present**:

| # | Test | Status |
|---|------|--------|
| 1 | Cookie + JWT end-to-end authentication flow | Implemented |
| 2 | Expired JWT rejected | Implemented |
| 3 | Invalid issuer/audience rejected | Implemented |
| 4 | JWKS rotation: unknown `kid` triggers refresh then verifies | Implemented |
| 5 | Suspended/disabled user rejected despite valid JWT | Implemented |
| 6 | Buyer cannot access another buyer's order | Implemented |
| 7 | Admin endpoints rejected without MFA | Implemented |
| 8 | Concurrent orders competing for final stock units — no oversell *(inventory module enabled)* | Implemented (real PostgreSQL concurrency test) |
| 9 | Duplicate submission with same idempotency key returns original order | Implemented (real uniqueness race and replay) |
| 10 | Cancellation releases reserved stock exactly *(inventory module enabled)* | Implemented (real PostgreSQL, repeated cancellation checked) |
| 11 | Price change while item in cart surfaces `PRICE_CHANGED` | Implemented |
| 12 | Invalid order-state transitions rejected | Implemented |
| 13 | Bulk product import partial-failure reporting | Implemented (validate-before-write/all-or-nothing test) |
| 14 | Sinhala/Tamil input round-trips correctly | Implemented (real PostgreSQL profile and catalog data) |
| 15 | Currency/date formatting in `si-LK`, `ta-LK`, `en-LK` | Implemented (snapshot and formatting test suites in `packages/shared/test/i18n.test.ts`) |
| 16 | Keyboard-only navigation through checkout | Implemented (Chromium Playwright journey with visible focus assertions) |
| 17 | Database backup restoration drill | Implemented as the local/manual `npm run test:operational` command; no scheduled hosted restore workflow is checked in |
| 18 | Buyer registration → SMS OTP → profile → logout → mobile/password login | Implemented (fake SMS plus Mailpit code retrieval in Chromium Playwright) |
| 19 | Super Admin mutation freshness, confirmation, last-operator concurrency, atomic override and CSV safety | Implemented (real PostgreSQL endpoint tests) |
| 20 | Super Admin recovery, elevation retry, filters, settings payload and privileged controls | Implemented (Vitest component coverage; Chromium journey in production gate) |
| 21 | Post-approval PDF invoice generation, official-logo branding, 7-day token download, and Text.lk SMS queue | Implemented (`backend/tests/test_invoices.py`, `auth-service/test/sms.test.ts`) |
| 22 | Buyer cancellation through processing releases stock and alerts Admins | Implemented (`backend/tests/test_orders.py`, `auth-service/test/templates.test.ts`); dispatched cancellation is rejected |
| 23 | Promo broadcast creates unread in-app notifications for all active buyers, queues SMS for buyers with a phone, and queues email when the portal profile has an email | Implemented — backend coverage verifies per-buyer notification creation and channel counts; the route does not separately test email verification |
| 24 | Database/provider/worker failure bounds, transaction rollback, stale recovery, duplicate suppression, and terminal retry | Implemented — unit and PostgreSQL integration suites cover timeouts/configuration, rollback, concurrency, retry budgets, leases, and operator recovery |
| 25 | Frontend render failure isolation and server request-ID retention | Implemented — shared Vitest coverage plus all three SPA root integration points |
| 26 | Buyer account transition matrix, reasons, no-op idempotency, phone-only SMS, and session-revocation failure | Implemented (`backend/tests/test_buyer_lifecycle.py`, authorization and mail-context suites) |
| 27 | Full/partial dispatch, full pre-dispatch release, runtime flag authority, override re-reservation | Implemented (`backend/tests/test_inventory_lifecycle.py` plus PostgreSQL integration suite) |
| 28 | Invoice state/version/revocation and stale-token rejection | Implemented (`backend/tests/test_invoices.py`) |
| 29 | Category deactivation and inactive-category product guards | Implemented (`backend/tests/test_product_routes.py` plus catalog query coverage) |

---

## 21. Acceptance Criteria

The release is production-ready when:

1. All **Planned (high priority)** items — idempotency, order state machine with history, admin order processing — are Implemented and covered by tests 9 and 12; where the deployment enables the inventory module, stock reservation (test 8) and cancellation stock release (test 10) additionally pass.
2. Hosted CI passes its unit/typecheck, documentation/API-contract, build, and
   Compose-validation jobs. Before release, the active self-hosted GitHub
   Release Gate runs documentation/localization, API contract, build, coverage,
   migrated PostgreSQL integration, and blocking E2E. The developer or operator
   also runs local `npm run test:e2e:blocking`; local `npm run test:ci` remains
   comprehensive. A status row must not imply that quarantine or operational
   restore checks authorize deployment.
3. §17 NFR targets signed off by stakeholders and measured in staging.
4. One successful backup-restore drill documented.
5. Security checklist §15 has no open items; VPS hardening (fail2ban, firewall, key-only SSH) closed per the infrastructure report.
6. This document's status matrix (§22) contains no row marked Implemented without evidence (test or verified behavior).

---

## 22. Implementation-Status Matrix

Offset-paginated buyer order and Admin catalog/order/buyer screens use a fixed
10-row page size. Super Admin users, orders, and audit UI requests use 10 rows;
the allowlisted database record browser defaults to 25 and Loki logs use a
bounded cursor window. Catalog V2 remains cursor based (default 24, maximum
100) and returns `nextCursor`/`hasMore`. Offset responses expose `page`,
`limit`, `totalCount`, and `nextPage`; portal controls preserve applicable
filters and page state in the URL. Dashboard summary widgets remain
intentionally bounded previews.

| Feature | Status | Evidence / Notes |
|---------|--------|------------------|
| Email/password sign-in + session cookie | Implemented | Better Auth config (`auth-service/src/auth-factory.ts`) keeps secure parent-domain cookies; production SPAs use same-origin API requests through Nginx, explicitly include credentials, and raise a localized session-establishment error instead of looping when the immediate session read is empty; shared/auth integration and frontend regression tests cover the round trip and failure path |
| Email verification enforced | Implemented | `requireEmailVerification: true` |
| Buyer mobile registration, OTP verification, sign-in, and recovery | Implemented | Text.lk SMS acceptance is mandatory and optional email is supplemental; failed SMS registration rolls back the new identity; Sri Lankan E.164 normalization; masked provider diagnostics; recoverable unverified-login OTP UI; SQLite route integration, auth/SMS, buyer component, and Playwright registration-to-login coverage |
| Phone-only buyer email enrollment | Implemented | Active phone-verified Profile flow sends a single-use `verify-email` link; auth-service updates `auth_users.email`/`email_verified` and server-side identity synchronization updates the linked buyer profile; localized status/resend UI |
| Password reset + session revocation | Implemented | Buyers use SMS OTP recovery; verified-email administrators can request a self-service reset link from the Admin Console, complete it at `/reset-password`, and revoke existing sessions via `revokeSessionsOnPasswordReset: true`; covered by auth integration and admin component tests |
| Admin email OTP enforcement | Implemented | Successful Admin sign-in automatically calls `/api/auth/admin/request-otp` and opens the OTP input; `/verify-otp` stamps `mfaVerifiedAt`; JWT compatibility claim `mfa` is checked by `require_role` |
| Authenticator TOTP / backup-code recovery workflow | Retained but inactive as a portal gate | Better Auth plugin/schema and reset endpoint remain for compatibility; Admin and Super Admin portals use email OTP |
| JWT/JWKS validation (EdDSA, kid, iss, aud, exp) | Implemented | `backend/app/platform/auth/jwt_verifier.py`; unit claim/refresh tests and `e2e/cross-service-auth.spec.ts` exercise the live auth-service JWKS chain |
| Live DB status enforcement on every request | Implemented | `backend/app/platform/auth/dependencies.py` maps the JWT identity and `backend/app/platform/auth/access.py` enforces active status, role, Admin OTP compatibility state, and seven-day Super Admin elevation |
| Buyer onboarding & profile submission | Implemented | `backend/app/modules/buyers/onboarding_router.py` performs server-side trimming, required-field validation, and Province → District → City hierarchy validation using `backend/app/modules/buyers/locations.py`; profile updates apply equivalent validation |
| Buyer approval/suspend/disable | Implemented | `backend/app/modules/buyers/lifecycle.py` is shared by Admin and Super Admin; persists reason/timestamp, queues localized notification/email/SMS, and never marks email verified |
| Catalog browse/search/filter/sort | Implemented | Frontend `CatalogView`; canonical cursor `GET /api/v1/catalog/v2` includes SKU, optional first-page facets/totals, ordered preferred images, approved enhancements, and legacy fallback; deprecated offset `GET /api/v1/catalog` remains for one compatibility release; Catalog V2 search combines the existing GIN FTS expression with the migration-023 `pg_trgm` substring index across name, SKU, category, badge, and pack |
| End-to-end performance controls | Implemented; production measurement pending | Migrations 038–041 add hot-path indexes, outbox claim ownership, durable campaign fan-out, and responsive-image derivatives; explicit API/notification/media/maintenance/auth connection budgets cap normal runtime demand at 49; Buyer startup uses `/api/v1/buyer/dashboard`; continuation catalog pages omit repeated facets by default; N+1 worker reads are batched; provider HTTP clients are reused; outbox delivery is bounded and concurrent; navigation panels are lazy-loaded and bundle budgets are enforced. See `docs/PERFORMANCE.md`; latency acceptance remains measurement-dependent. |
| Buyer catalog merchandising and analytics | Implemented | Controlled API merchandising fields (`discountPercent`, `merchandisingBadge`) use discount precedence, deterministic trailing-90-day best-seller qualification, and a 30-day new-product window; `ProductCard.tsx`/`ProductDetailDrawer.tsx` provide equal-height controls and image fallbacks; `POST /api/v1/analytics/events`, migration 034, bounded retention worker, aggregate views, and the read-only Grafana dashboard record catalog engagement without buyer-level analytics exposure |
| Cart & order submission with locking | Implemented | `backend/app/modules/orders/router.py`; row locking ordered by product id (§7.2) |
| **Stock reservation model** *(optional module)* | Implemented | Runtime-authoritative `enable_inventory`; submission reserves only, fulfilment edits do not mutate inventory, dispatch deducts shipped quantity and clears the full reservation; lifecycle/integration tests (§7.2) |
| **Abandoned reservation expiry** *(optional inventory module)* | Implemented | PostgreSQL worker selects only stale submitted orders marked `inventory_reservation_active=true`, independent of the current runtime flag, locks with `SKIP LOCKED`, and delegates system cancellation to the canonical lifecycle, producing one inventory/history/audit/notification/outbox effect set; false markers are inert and NULL ownership is rejected by the database; configured by `RESERVATION_EXPIRY_*` |
| **Optional idempotent order creation** | Implemented | When supplied, `Idempotency-Key` + SHA-256 payload hash provide TTL-bound replay/conflict protection; the buyer SPA sends `buyer-order-<uuid>` per cart fingerprint, deduplicating concurrent clicks and retaining the key for retries (§8.2); test_orders.py |
| **Reliability, diagnostics, and recoverability contract** | Implemented | `docs/RELIABILITY.md` classifies existing/partial/missing/incorrect/not-justified mechanisms and defines invariants/failure matrix; migration `033_catalog_category_refresh`; `npm run diagnose`; bounded DB/storage/provider boundaries; symmetric outbox recovery; graceful shutdown; staged automatic deployment rollback; deterministic unit/integration coverage |
| **Sanitized production incident bridge** | Implemented, optional provisioning | Existing external-health SNS `ALARM`/`OK` transitions feed an issue-only GitHub App Lambda with exact topic/alarm allowlists, one-at-a-time deduplication, status-only public probes, and independent recovery verification; `.github/workflows/incident-remediation.yml` gates the production runner by private-repository/App identity/labels/marker, invokes only deployed read-only diagnostics, and retains bounded `incident.json` evidence for three days without starting remediation |
| **Immutable order snapshots** | Implemented | Buyer + product snapshots on Order/OrderItem at submission (§8.3); test_orders.py |
| **Order state machine + history** | Implemented | `submitted → approved/rejected/cancelled`, `approved → processing/cancelled`, `processing → dispatched/cancelled`, `dispatched → delivered`; buyer cancellation is allowed through processing and blocked after dispatch; `backend/app/modules/orders/state_machine.py` + `order_status_history` (§9); test_orders.py |
| **Admin order processing suite** | Implemented | `backend/app/modules/orders/admin_router.py`: list/detail, approve, reject, alter, fulfilment, and shipment. Alteration supports reduction/removal only while submitted; approval freezes quantity/price/total, while fulfilment remains editable on approved/processing orders; custom text is required for reason code `other`; full removal rejects submitted (§10.2) |
| **Admin order alterations & structured rejection reasons** | Implemented | `POST /api/v1/admin/orders/{order_id}/alter` validates every line before mutation, locks Order then deterministically ordered lines, records append-only per-line snapshots/reasons, preserves full-removal audit data, and follows submitted full removal to rejection; non-submitted requests return `409 ORDER_ITEMS_FROZEN_AFTER_APPROVAL` without revising invoice state; rollback/concurrency coverage is included |
| **Versioned PDF invoice lifecycle** | Implemented | Approval increments `invoice_version`, stores asset metadata, and queues a seven-day token; generated PDFs include the bundled official ATC logo, `No.32 MAIN STREET KURUNEGALA`, and `contact@alphatradecentre.com`; retired mailboxes are sanitized from legacy overrides; cancel/reject sets `invoice_revoked_at`, clears stale URLs, and queues archived-object cleanup; authenticated/token routes enforce current version, state, and revocation; delivered invoices remain valid |
| **Buyer Order Cancellation & Admin Email Alerts** | Implemented | `POST /api/v1/orders/{order_number}/cancel` allowing buyers to cancel before dispatch, automated stock reservation release, immediate admin email alerts upon new order submission (`admin-order-submitted`) and buyer order cancellation (`admin-order-cancelled`), and Buyer Tracking Drawer cancellation dialog that refetches authoritative order detail/history after success (§9, §10.2, §11); test_orders.py |
| Buyer order history | Implemented | `GET /api/v1/orders` with pagination and invoice-availability metadata |
| Admin order cancellation | Implemented | `PATCH /api/v1/admin/orders/{id}/status` with reason; closes reserved stock when the order marker is true and fails closed for unknown legacy ownership; test_orders.py |
| Admin KPI dashboard & retention analytics | Implemented | `retention_snapshots` + portal endpoint |
| Product management (strict create, edit, archive/restore + bulk upsert) | Implemented | `backend/app/modules/catalog/products_router.py`: active-category and positive-price validation, optional pack size and optional stock (defaults to 0), duplicate-SKU conflict/availability checks, server-paginated Admin list/detail, optimistic `expected_updated_at` conflict detection, server-timestamp refresh before async response serialization, audited reversible archival, and validate-before-execute bulk-upsert (§13) |
| Multi-image product gallery | Implemented | Ordered `product_images`, decoded JPEG/PNG/WebP/AVIF validation (5 MB each, maximum 12), centralized Media Gallery uploads plus legacy staged-upload compatibility, approved-only enhanced URLs without replacing originals, buyer gallery/slider, and legacy `image_url` fallback; Nginx permits a 64 MB multipart request |
| Centralized Admin Media Gallery | Implemented | `media_assets` and durable `media_asset_jobs`; `GET /api/v1/admin/media` lists active image MIME types only, excluding invoice PDFs and other non-images; paginated search/filter/sort, metadata/usage inspector, safe deletion, local upload, product picker, before/after provider review, approval/revert, localized safe failure categories, uncertain-dispatch blocking, and retry polling |
| Configurable product categories | Implemented | Canonical active set is `GLASSWARES`, `MELAMINEWARES`, `PLASTICWARES`, `TOYS`, `KITCHEN UTENSILS`, `CLEANING ITEMS`, and `GENERAL HOUSEHOLDS`; migration `033_catalog_category_refresh` replaces legacy categories and assigns unmapped existing products to `GENERAL HOUSEHOLDS`; deactivation refuses active-product orphans, product create/move/restore locks and requires an active category, and Buyer catalog queries defensively hide legacy inconsistent rows |
| Buyer stock-count privacy & optional stock | Implemented | Product-level `show_stock_to_buyers` is persisted by migration `023_feature_improvements`; Catalog V2, catalog detail, portal bootstrap, legacy admin compatibility writes, and buyer UI contracts keep hidden quantities nullable while exposing `inStock`/`availability`; Admin responses retain exact stock and forms default the visibility toggle off |
| Extended product model (barcode, MOQ increment, si/ta content) | Partial | `order_increment`, `max_quantity`, `low_stock_threshold` done; barcode + si/ta fields planned (§7.1) |
| Localization shell | Implemented | Shared en/si/ta dictionaries, Buyer/Admin locale selection, runtime normalization, critical wording fixtures, and English fallback; Super Admin remains fixed to English (§12.1) |
| si/ta product content & emails | Implemented | Catalog localized JSON fields, Admin translation editors, Buyer field-level fallback, locale-aware outbox payloads, and all 21 auth-service mail templates (§12.1) |
| In-app notifications (API-backed) | Implemented | `backend/app/modules/notifications/router.py` + unread count in `/api/v1/portal`; order submission and buyer cancellation create individual active-admin/super-admin rows in the same transaction. Shared menus fetch, mark read, refresh the portal badge, route staff to the order workspace, and deep-link buyers to the exact order details drawer. |
| Portal feedback | Implemented | Authenticated Buyer `/api/v1/feedback` and Admin `/api/v1/admin/feedback` share Tailwind CSS 4-compatible, privacy-masked screenshot capture with bounded font/image readiness, cross-origin/background/media neutralization, and a safe all-image fallback; they submit multipart feedback with server-side identity snapshots, required redacted diagnostics bounded after canonical serialization, optional private screenshot artifacts, and one transactional `feedback-notification` outbox row whose email carries the redacted diagnostic JSON attachment. Super Admin `/api/v1/super-admin/feedback` provides bounded filters, detail review, combined status/internal-note updates, protected artifact downloads, sanitized audit events, and `feedbackId` deep links. The private bucket and worker enforce a maximum 14-day artifact retention window, while paginated orphan reconciliation remains bounded. See `docs/PORTAL_FEEDBACK.md`. |
| Transactional email transport (UseSend production, Resend fallback) | Implemented | FastAPI internal mail client + centralized `auth-service/src/mailer.ts`; UseSend JSON/Base64 delivery, approved sender enforcement, durable idempotency, and automatic Resend fallback selected by `MAIL_FALLBACK_PROVIDER` |
| Professional branded transactional templates | Implemented | 21 templates in `auth-service/src/templates.ts` (English/Sinhala/Tamil definitions), including feedback notification, distinct suspended and disabled account communication; official CID logo, responsive HTML/plain-text parity, contextual fallbacks, and no fabricated OTPs/links |
| Email outbox for reliability | Implemented | `backend/app/modules/notifications/outbox.py`; retry tracking, max 5 attempts (§11.2) |
| SMS outbox for Text.lk delivery | Implemented | `backend/app/modules/notifications/sms_outbox.py`; durable queue with status/next-attempt/correlation tracking, flushed by the outbox worker (`modules/notifications/worker.py`); used by invoice links and promo broadcasts |
| Business audit trail | Implemented | `backend/app/platform/observability/audit.py` + append-only `audit_events` (§16), alongside `auth_audit_logs` |
| Health endpoint | Implemented | Canonical `/api/v1/health` and `/api/v1/health/live` provide process liveness; `/api/v1/health/ready` probes PostgreSQL and auth service and is used by Docker/Nginx/acceptance checks |
| Canonical API boundary | Implemented | FastAPI business routes and generated OpenAPI use `/api/v1`; Better Auth remains under `/api/auth`; see `docs/API.md` for the route contract |
| Generated TypeScript API contracts | Partial | `docs/openapi.json` generates `packages/shared/src/api/generated.ts`; CI runs `npm run check:api-contract`; broader handwritten DTO replacement remains in progress |
| Server-side identity synchronization | Implemented | `auth-service/src/identity-sync.ts` reconciles verified Better Auth email/phone into buyer portal profiles idempotently; browser-side email reconciliation was removed |
| Curated Super Admin database operations | Implemented | Fixed SQLAlchemy entity registry exposes bounded read-only operational records with allowlisted search/filter/sort fields, nested secret redaction, two-second PostgreSQL read-only transactions, query auditing, and links to existing validated management workflows; raw auth/session/OTP/JWK/idempotency tables and all hard deletes are excluded |
| Super Admin live-log console | Implemented | Service/level/text/time filtering, five-second incremental cursor polling, pause/resume, bounded deduplication, correlation tracing, structured metadata, and CSV/JSON export over the redacting Loki proxy APIs |
| Observability stack | Implemented | Production startup enables persistent Loki, Vector, and Grafana; ports remain loopback-only, Grafana requires an explicit password, and provisioned Loki/PostgreSQL dashboards cover order/auth/mail/pipeline/query health |
| End-to-end correlation and job lifecycle logging | Implemented | Nginx/auth-service/backend correlation propagation across HTTP hops plus standardized `job_started`/`job_completed`/`job_failed`/`job_retrying` observability in background workflows (workers, reservation expiry, image enhancement) |
| Pagination contract | Implemented | Endpoint-specific offset limits plus cursor-based Catalog V2; portal list pages cap buyer/Admin rows at 10 (§13.4) |
| CSRF + cookie hardening | Implemented | State-changing Better Auth browser requests validate trusted origins; production cookies are `HttpOnly`, `Secure`, `SameSite=Lax`, and base-domain scoped (§5.3); auth responses record only safe path/status/correlation diagnostics |
| Automated backups + restore drills | Implemented (V1 control plane) | Existing host jobs remain authoritative. `alphatrade-recovery-controller.service` exposes sanitized health, paired Recovery Points, bounded job history, fixed backup operations, and metadata-only staged restore validation through the Super Admin portal. `scripts/record-recovery-point.py` pairs database/media checksums and verification metadata; live production cutover and rollback remain deliberately unavailable in V1 (§19) |
| PostgreSQL 18.4 runtime and major-upgrade safety | Implemented | Runtime/CI images are pinned to `postgres:18.4-alpine`; PostgreSQL 18's `/var/lib/postgresql` mount is used; §18 and `docs/PRODUCTION_DEPLOYMENT.md` require a verified logical restore into a fresh volume while retaining the PostgreSQL 16 rollback volume |
| PostgreSQL 18 production performance profile | Implemented | Four-worker AIO (the VPS blocks `io_uring`), 512 MB shared buffers within a 2 GB limit, SSD planner/I/O concurrency, compressed WAL, smoother checkpoints, lower autovacuum thresholds, data/WAL I/O timing, `pg_stat_statements`, and bounded per-worker FastAPI pools; fsync, full-page writes, synchronous commit, and checksums remain enabled |
| Release testing gates | Implemented with evidence split | Pull-request CI runs fast unit/typecheck, documentation/API-contract, builds, and Compose validation. Push-to-main self-hosted GitHub Release Gate runs quality/build, coverage, PostgreSQL integration, and blocking E2E as independent blocking jobs; local `npm run test:ci` remains the comprehensive local gate. Scheduled/manual quarantine and restore verification remain warn-only gates |
| Shared `BrandLogo` component | Implemented | `packages/shared/src/components/common/BrandLogo.tsx`; SVG logo with `variant` prop ("white" or default); used across all auth screens and headers |
| Shared `Dialog` component | Implemented | `packages/shared/src/components/common/Dialog.tsx`; accessible modal with kicker/title/close label; replaces ad-hoc product modal and buyer status `window.prompt` |
| Shared `ResponsiveTable` component | Implemented | `packages/shared/src/components/common/ResponsiveTable.tsx`; type-safe columns, mobile card layout via `data-label`, empty/loading states |
| Brand assets (logo PNGs) | Implemented | `packages/shared/src/assets/atc-logo-transparent.png`, `atc-logo-white.png`; `assets.d.ts` for module resolution |
| Brand color rebrand (blue → red) | Implemented | CSS variables `--brand-red: #ed1c24`, `--brand-red-dark`, `--brand-red-soft`, `--brand-black` in `theme.css` / `@theme`; hero, metric cards, charts, focus rings, active states, skip link, badges |
| Favicon + theme-color | Implemented | Both `index.html` files: `theme-color` → `#ed1c24`, `<link rel="icon">` → `atc-logo-transparent.png` |
| Buyer status Dialog (replaces prompt) | Implemented | `AdminDashboard.tsx`: rejection/suspension reason captured via `Dialog` component with `textarea` + form validation; replaces `window.prompt` |
| Admin catalog filters | Implemented | `AdminDashboard.tsx`: server-backed 10-row pagination with URL-restorable search, category, stock, and active/archive filters; obsolete requests are aborted and stale results ignored |
| Admin buyer status filter | Implemented | `AdminDashboard.tsx`: server-backed 10-row pagination with URL-restorable search and active/pending/suspended/disabled/rejected filters |
| Admin mobile nav | Implemented | `AdminDashboard.tsx` + `AdminHeader.tsx`: hamburger `Menu` trigger, `.adminNavScrim` overlay, `.dashNav.show` slide-in; `onCloseNav` callback on section change |
| Admin portal UX refresh | Implemented | Shared `AdminAuthShell` for login, email OTP, reset, and access-denied states; branded responsive header with localized controls and profile/notification affordances; localized retention labels and explicit dashboard refresh feedback |
| Admin portal user manual | Implemented | `admin-frontend/src/components/manual/AdminUserManual.tsx` adds a trilingual, task-based guide with responsive screenshot-style visual references, quick-start actions, safe-operation guidance, and deep-linked `?section=manual` navigation |
| Accessible responsive UI foundation | Implemented | Shared dialog focus management, keyboard-visible focus, localized async states, semantic tables with mobile card rendering, 44px action targets, reduced-motion support, responsive search flow, safe-area handling, and trilingual responsive navigation |
| Shared password visibility control | Implemented | `PasswordField` provides exact label association, localized Eye/EyeOff toggle state, 44px target, disabled-state parity, and pointer focus/caret preservation across Buyer, Admin, and Super Admin auth flows; covered by shared component and Playwright tests |
| Buyer portal UX redesign | Implemented | Buyer-only design tokens and responsive CSS preserve the Admin/Super Admin appearance while improving auth hierarchy, contrast, 44px controls, safe-area navigation, catalog skeletons, equal-height responsive product cards with aligned purchasing controls, cart review/removal, and dashboard data accessibility. Catalog search lives in the URL-backed catalog toolbar; the header exposes Catalog and a prominent My orders destination, while Overview and Favourites remain in the account menu. Buyer OTP entry is six segmented numeric fields with paste, keyboard navigation, auto-advance, disabled/error semantics, and screen-reader labels. |
| Daily maintenance observation loop | Implemented as an operational runbook | `docs/MAINTAINER_LOG_OPERATIONS.md` defines the 08:00 Asia/Colombo non-interactive sequence: read-only health/log observation, smallest scoped fix, focused/full validation, exact-commit deployment, post-deployment observation, and fail-safe stop rules when credentials or checks are unavailable |
| URL-synchronized portal navigation and filters | Implemented | Admin and buyer SPA query state for sections, search, filters, sorting, stock state, and order pagination |
| Super Admin OTP elevation flow | Implemented | 6-digit email OTP, HMAC-SHA256 hashed, 5-min challenge expiry, 5 attempts, 60s cooldown, and seven-day session elevation for reads; privileged mutations additionally require a fresh 15-minute step-up timestamp; JWT includes elevation start/end. The responsive verification card provides explicit delivery state, masked destination, associated numeric input, auto-focus, inline recovery, localized loading/error feedback, 44px actions, expiry guidance, and session-security context. |
| Super Admin backend endpoints | Implemented | Complete user lifecycle/bulk operations, eligible-order listing and transactional override, allowlisted database inspection, redacted Loki query/export, settings, filtered formula-safe audit export, independent health probes, and locked outbox retry; mutations use `RecentSuperAdmin`, reason and typed confirmation; migration `010_super_admin_history_role` permits the full role name in order history |
| AI product-image enhancement | Implemented | Existing product-image workflow plus Media Gallery queue in `backend/app/modules/media/media_enhancement.py`: manual queueing, server-side Gemini editing, bounded input, discounted asynchronous Gemini Batch API where supported, durable provider-job polling across worker restarts, candidate storage, approved-only catalog activation, retry behavior, Admin review APIs, and Super Admin bulk reprocessing/settings/health controls. Super Admin selects the default from the credential-safe provider registry; newly queued jobs persist that model. Microsoft Foundry `mai-image-2-5-flash` uses PNG normalization and a durable one-request-per-minute throttle. API keys remain deployment-only, optional Entra ID authentication uses `DefaultAzureCredential`, and future providers are added through the registry plus a bounded transport adapter. |
| Super Admin AI enhancement usage reporting | Implemented | `GET /api/v1/super-admin/image-enhancements/usage` combines product-image and Media Gallery queue history with bounded inclusive date filters and audit logging | `super-admin-frontend/src/components/ImageEnhancementUsagePanel.tsx` provides month/date-range filters, totals, provider-attempt counts, status metrics, and an accessible daily activity chart |
| Super Admin image enhancement provenance audit | Implemented | Product and Media Gallery jobs persist the selected model/provider before execution; provider adapters record request-boundary evidence and bounded response model echoes; contradictory provider/model evidence is rejected and shown as mismatch; legacy rows remain unverified. `GET /api/v1/super-admin/image-enhancements/audit` is bounded, audited, and metadata-only | `super-admin-frontend/src/components/ImageEnhancementAuditPanel.tsx` provides per-image original/candidate previews, requested/executed/provider model fields, verification status, evidence methods, filters, and pagination |
| Super Admin Communication usage reporting | Implemented | `GET /api/v1/super-admin/communications/usage` is compatibility-backed by the provider-accepted `communication_delivery_events` ledger; custom inclusive date range or month filtering remains supported | `super-admin-frontend/src/components/CommunicationUsagePanel.tsx` provides date range and month filters, Emails Sent, SMS Sent, Total Messages Sent cards, and responsive layout |
| Super Admin mail transaction log | Implemented | Signed useSend events are stored idempotently in `mail_transaction_events`; sensitive bodies, OTPs, attachments, secrets, tracking IPs, user agents, and click-query parameters are excluded; exact/prefix correlation search is available and retention cleanup is worker-owned with one transaction per bounded batch | `super-admin-frontend/src/components/MailTransactionsPanel.tsx` provides event counters, search, event filtering, pagination, and failure/bounce detail |
| Super Admin cockpit overview | Implemented | `GET /api/v1/super-admin/cockpit/summary` is a protected, bounded reporting read model with strict UTC periods, commercial-order exclusions, period-scoped order average, authoritative buyer registration timestamps, inventory-flag awareness, queue/health/security signals, bounded Loki observations, merged business/auth activity, and sanitized activity; reporting depends on feature public facades only | `super-admin-frontend/src/components/cockpit/` provides localized period presets with explicit Apply behavior, needs-attention links, dedicated business/order/inventory/communication panels, recent buyer registrations, operations queues, security signals, health states, and recent activity while preserving existing sections/URLs |
| Super Admin frontend (dedicated SPA) | Implemented | English-only operator UI; login/recovery → role check → email OTP elevation → cockpit sections for Overview, Users, Orders, Database, Logs, Audit, Image enhancement, Communications, Settings, Health, and Backup & Recovery; curated record inspection, live-log monitoring, role/status filters, lifecycle controls, staged recovery-point validation, impact confirmation, exports, and diagnostics |
| Scoped storage maintenance and alerts | Implemented | Per-job CI Compose isolation and always-run teardown now fully prune the job's isolated Docker daemon when idle; concurrent work is fenced. Successful Production CD runs best-effort post-health cleanup for the VPS's dedicated CI daemon, five-release source-backup retention, exited `ckc` one-shot helpers, and unreferenced dangling `ckc` images. The daily fallback retains stale-workload recovery, 24-hour aging, and a 10 GiB BuildKit floor; 15-minute root-disk/CI-cache health metadata and transition/recovery email alerts remain visible in Backup & Recovery. No global host Docker prune or L4L access. |
| Super Admin nginx routing | Implemented | `superadmin.<BASE_DOMAIN>` server blocks generated from `nginx/nginx.conf` (HTTP + HTTPS), `snippets/super-admin-static.conf` serving `/usr/share/nginx/super-admin/` |
| Base-domain portability | Implemented | Runtime hostnames are generated from `BASE_DOMAIN`; frontend cross-portal links use build-time `VITE_BASE_DOMAIN`; no production base domain is embedded in executable source or Nginx configuration |
| Super Admin docker-compose service | Implemented | `super-admin-frontend` service in `docker-compose.prod.yml` (build + static serve), exposed via nginx |
| Runtime system settings | Implemented | `system_settings` table; `backend/app/modules/administration/runtime_settings.py` (`SETTING_DEFAULTS`, `SETTING_VALIDATORS`, `get_values`); `GET/PATCH /api/v1/super-admin/settings` for buyer maintenance, inventory, outbox, idempotency TTL, and promo banner settings |
| Admin-managed business content | Implemented | `backend/app/modules/administration/business_content_router.py` exposes an allowlisted, audited Admin editor for delivery, warehouse, supplier-assurance, support-mobile, payment, finance, and banner content; public buyer reads use `/api/v1/business-content` with safe defaults |
| **Promotional hero banner & multi-channel broadcast** | Implemented | Runtime settings `promo_banner_url`, `promo_banner_link_url`, `campaign_type` (`new_products` / `promotional_offers`), and `promo_banner_active`; hero banner on the Buyer catalog with a Media Library picker in the Admin editor; `POST /api/v1/admin/business-content/broadcast` creates an unread campaign notification for every active buyer, queues Text.lk SMS for buyers with a phone, and queues email when the portal profile has an email; audited as `admin_promo_broadcast` (§10.2, §11) |
| Auth-service internal admin endpoints | Implemented | Single and batch session revocation plus MFA/password reset; guarded by `x-internal-auth-admin-token`; bulk changes use one atomic auth-service operation |
| Super Admin seed profiles | Implemented | `SEED_SUPER_ADMIN_EMAIL`, `SEED_SUPER_ADMIN_PASSWORD`, `SEED_SUPER_ADMIN_NAME`, `SEED_SUPER_ADMIN_BUSINESS` in `.env.example`; seed scripts create super-admin identity |
| JWT extended payload (Super Admin elevation) | Implemented | `auth-service/src/auth-factory.ts` adds `super_admin_elevated`, `super_admin_elevated_at`, and `super_admin_elevated_until` from the session verification timestamp |
| Permissions: SuperAdmin dependencies | Implemented | `require_super_admin` enforces active role + seven-day session elevation; `require_recent_super_admin` requires the separate 15-minute step-up window for mutations; Admin endpoints accept elevated Super Admin as a superset |

---

## 23. System Architecture

### 23.1 Component overview

Single-server Docker Compose deployment (`docker-compose.prod.yml`) behind Nginx TLS termination.

| Component | Technology | Role | Source |
|-----------|------------|------|--------|
| **nginx** | Nginx 1.27-alpine | Cloudflare Origin CA origin TLS, static SPA hosting (buyer + admin + super-admin roots), auth-service and FastAPI reverse proxies, CDN proxy, caching | `nginx/nginx.conf`, `nginx/snippets/`, `nginx/ssl/` |
| **buyers-frontend** | React 19 + Vite + TypeScript | Buyer portal SPA (catalog, cart, buyer dashboard); trilingual (en/si/ta) | `buyers-frontend/src/` |
| **admin-frontend** | React 19 + Vite + Vitest + TypeScript | Admin Console SPA (orders, buyers, catalog management, KPI overview); served at `admin.${BASE_DOMAIN}`; unit-tested with Vitest | `admin-frontend/src/` |
| **super-admin-frontend** | React 19 + Vite + TypeScript | Super Admin portal SPA (users, bulk actions, order overrides, curated database records, live logs, settings, audit, image operations, and health); served at `superadmin.${BASE_DOMAIN}`; email-OTP elevation required | `super-admin-frontend/src/` |
| **packages/shared** | TypeScript source package (`@alphatrade/shared`) | Shared auth client/token manager, API client, types, i18n dictionary, common UI (BrandLogo, Dialog, ResponsiveTable, Toast, NotificationMenu, ProfileModal, Pagination, IconButton, Tooltip), brand assets (logo PNGs), globals stylesheet; consumed by all three SPAs via pnpm `workspace:*`. Subpath exports (`./auth`, `./api`, `./i18n`, `./types`, `./styles`) keep auth-client init out of i18n/types-only imports | `packages/shared/src/` |
| **auth-service** | Hono + Better Auth (TypeScript) | Authentication authority: sign-in/up, email verification, password reset, Admin/Super Admin email OTP, compatibility TOTP data, EdDSA JWT issuance via JWKS, internal admin endpoints (session revocation, MFA reset, password reset), and centralized branded mail | `auth-service/src/` |
| **app** | FastAPI + async SQLAlchemy 2 + asyncpg | Business API: onboarding, catalog, orders, admin operations, notifications, audit, and **super-admin operations** (users, database/log inspection, overrides, settings, audit, and health) | `backend/app/` |
| **db** | PostgreSQL 18.4 | Shared database; Better Auth tables and portal tables coexist with distinct ownership (§14); includes `auth_super_admin_challenges` and `system_settings` | `backend/app/migrations/` |
| **migrate / auth-migrate** | Alembic / Better Auth migrate | One-shot migration jobs that run before `app` / `auth-service` start | `docker-compose.prod.yml` |
| **TLS tooling** | Cloudflare Origin CA in production; certbot for reference deployments | Edge-to-origin certificate management; optional ACME issuance/renewal | Cloudflare dashboard; `scripts/issue-cert.sh`, `scripts/renew-cert.sh` |

### 23.2 Backend internal structure (`backend/app/`)

Feature-owned modules with a shared platform layer; routers stay thin and delegate business logic to their module:

```
main.py (FastAPI app, router registration, health endpoints)
  ├── dependencies.py          JWT identity lookup and portal-user resolution
  ├── modules/                 feature-owned business logic (one package per domain)
  │     ├── buyers/            users_router.py, onboarding_router.py, admin_router.py (approve/suspend/reject), schemas
  │     ├── catalog/           products_router.py (catalog + admin CRUD + categories), router.py (legacy bulk sync), uploads_router.py, image_enhancement.py, service.py, uploads.py, worker.py
  │     ├── orders/            router.py (submit/list/detail/cancel/invoice), admin_router.py (approve/reject/alter/status/items/shipment), state_machine.py, lifecycle.py, invoice_generator.py, invoice_tokens.py, reservation_expiry.py, override.py, worker.py
  │     ├── notifications/     router.py, outbox.py (email + SMS outbox), webhook_router.py + usesend_webhook.py (signed provider events), sms_outbox.py, email_outbox.py, worker.py
  │     ├── media/             router.py (media library CRUD/upload/enhance/sync), media_enhancement.py, worker.py
  │     ├── inventory/         services.py (feature-flagged stock checks/reservations)
  │     ├── reporting/         portal_router.py (buyer read model), cockpit_router.py + cockpit_service.py (Super Admin read model), models.py (RetentionSnapshot), schemas.py, public.py
  │     └── administration/    router.py (super-admin), business_content_router.py, system_logs_router.py, database_inspector.py
  ├── platform/                cross-cutting infrastructure shared by all modules
  │     ├── auth/              identity.py (AuthenticatedUser), dependencies.py, access.py (roles/guards), admin_client.py (AuthAuditLog/invoke), jwt_verifier.py (EdDSA/JWKS), jwks_cache.py
  │     ├── http/              health.py, middleware.py (request context and HTTP middleware), exceptions.py
  │     ├── database/          database.py, pagination.py
  │     ├── email/             service.py (internal mail client)
  │     ├── sms/               service.py (Text.lk client)
  │     ├── storage/           object_storage.py (RustFS / S3 operations), image_processing.py (Gemini & WebP processing), image_provenance.py
  │     ├── observability/     audit.py (AuditEvent & audit logging), observability.py, redaction.py, worker_heartbeat.py
  │     └── settings/          runtime_values.py (dynamic-value projection), config.py (validated/static settings), secrets.py
  └── migrations/              Alembic head 045_image_queue_hardening
                              (033 canonical catalog categories and product reassignment; 031 useSend mail transaction event ledger; 030 Buyer status context/check + invoice version/revocation; 025 core catalog/order/outbox checks; 024 provider-accepted communication ledger; 023 stock visibility, order-item adjustments, and pg_trgm search; 022 buyer billing address;
                               021 invoices + SMS outbox;
                               014 optimistic locking; 013 staged uploads;
                               012 pg_stat_statements; 020 media library)
```

Configuration is centralized in `platform/settings/config.py` (feature flags: `enable_inventory`, `idempotency_ttl_hours`, `reservation_expiry_days`, `outbox_flush_*`) and runtime-editable values in `modules/administration/runtime_settings.py` (`SETTING_DEFAULTS`).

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
  `audit_events`, `retention_snapshots`, `stock_adjustments`, and
  `system_settings`, `mail_transaction_events`, `derived_asset_cleanup_jobs`,
  and `worker_heartbeats` (managed by Alembic; current head
  `045_image_queue_hardening`).
- Cross-service joins are by `portal_users.auth_user_id → user.id`; the FastAPI app never writes to Better Auth tables.

---

## 24. Codebase Navigation Guide

List screens share the accessible pagination pattern: localized previous/next and numbered controls, disabled boundary states, live “showing X–Y of Z” feedback, and responsive wrapping for narrow screens.

Locate any feature by domain. Paths are relative to the repository root. When a feature changes, update this table in the same merge (see §1 maintenance rule).

### 24.1 Entry points

| Start here | What you'll find |
|------------|------------------|
| `backend/app/main.py` | FastAPI app, router registration order, `/api/v1/health`, `/api/v1/health/live`, `/api/v1/health/ready` |
| `backend/app/modules/` | Feature-owned business routers and application logic |
| `buyers-frontend/src/App.tsx` | Buyer SPA root: auth gating, onboarding routing, catalog + buyer dashboard |
| `admin-frontend/src/App.tsx` | Admin SPA root: shared branded auth shell → role check → session-bound Admin email OTP → Admin Console shell |
| `super-admin-frontend/src/App.tsx` | Super Admin SPA shell: login/reset-link recovery → role check → email OTP step-up → cockpit sections for Overview, Users, Orders, Feedback, Database, Logs, Audit, Image enhancement, Communications, Settings, Health, and Backup & Recovery |
| `packages/shared/src/index.ts` | Barrel of shared auth/API/i18n/UI building blocks consumed by all three SPAs |
| `packages/shared/src/components/common/` | Shared accessible UI primitives including `PasswordField`, `Dialog`, `ResponsiveTable`, `BrandLogo`, profile/session UI, and localized feedback patterns |
| `auth-service/src/server.ts` | Production entrypoint composing the injected Hono app and Better Auth service |
| `auth-service/src/app.ts`, `auth-service/src/auth-factory.ts` | Testable Hono and Better Auth factories; buyer registration rollback, mandatory mobile verification, auth routes, and internal admin endpoints |
| `auth-service/src/otp-delivery.ts`, `auth-service/src/templates.ts`, `auth-service/src/mailer.ts`, `auth-service/src/otp-trace.ts` | Mandatory SMS plus supplemental-email buyer OTP policy; 22 professional mail definitions, shared official branding, null-safe localized contextual rendering, storage-transition alerts, safe missing-credential recovery copy, UseSend/Resend/SMTP delivery, and test-only OTP tracing |
| `docker-compose.prod.yml` | Production topology: PostgreSQL 18.4 → migrate/auth-migrate → app/auth-service → nginx; persistent observability profile (Loki/Vector/Grafana plus health monitor) starts with `npm start`, with optional disabled-by-default CloudWatch critical-event forwarding; image workers default to Gemini Flash Lite plus Batch API cost controls and can select Microsoft Foundry MAI 2.5 Flash immediate edits; Super Admin frontend is served via nginx |
| `infra/aws/deploy-monitoring.sh` | Explicit operator provisioning for the optional CloudWatch/SNS/Lambda/EventBridge monitoring layer; separate from application CD |
| `scripts/check-storage-health.py`, `scripts/cleanup-ci-run.sh`, `scripts/cleanup-ci-storage.sh`, `scripts/cleanup-post-deploy-storage.sh`, `infra/systemd/alphatrade-storage-*.{service,timer}` | Bounded root-disk/CI-cache status, transition-only operational email alerts, idle-only per-job and post-deploy cleanup inside dedicated CI daemons, scoped `ckc` deployment-leftover cleanup, active-workload-aware daily fallback, and fixed systemd schedules; status is surfaced through Backup & Recovery |
| `docker-compose.test.yml` | Isolated ephemeral PostgreSQL and Mailpit topology used by integration, browser, and restore tests; production services are not contacted |
| `nginx/nginx.conf` | Routing rules for buyer, Admin, and Super Admin static roots plus auth-service and FastAPI API proxies |

### 24.2 Feature → files

| Feature | Spec | Backend | Frontend / Other |
|---------|------|---------|------------------|
| Sign-in, sessions, email/mobile verification, password reset, and staff email OTP | §5 | — (owned by auth authority) | `auth-service/src/auth-factory.ts`, `auth-service/src/app.ts`, `auth-service/src/otp-delivery.ts`, `auth-service/src/sms.ts`, `auth-service/src/templates.ts`; `admin-frontend/src/components/auth/AdminEmailOtpScreen.tsx`; shared auth helpers and tests; `packages/shared/src/contexts/AuthContext.tsx` handles strict post-login session establishment; production SPA builds use same-origin API requests; Better Auth TOTP plugin/schema remains compatibility-only for portal access |
| Admin and Super Admin OTP flows | §5.4 | `auth-service/src/app.ts` (Admin/Super Admin request and verify routes), `auth-service/src/templates.ts` | Admin UI: `AdminEmailOtpScreen.tsx` automatically requests the code and opens the input; Super Admin responsive verification card: `super-admin-frontend/src/App.tsx` with presentation/accessibility rules in `packages/shared/src/styles/`; shared methods in `packages/shared/src/auth/auth-client.ts` |
| Super Admin backend endpoints (users, database inspection, logs, overrides, settings, audit, health) | §10.3 | `backend/app/modules/administration/router.py`, `backend/app/modules/administration/database_inspector.py`, `backend/app/platform/auth/admin_client.py` | `super-admin-frontend/src/api/superAdmin.ts`, `components/DatabasePanel.tsx`, `components/LogsPanel.tsx`; PostgreSQL coverage in `backend/tests/integration/test_super_admin_postgres.py` |
| Super Admin cockpit summary | §10.3, §11.3 | `backend/app/modules/reporting/cockpit_router.py`, `cockpit_service.py`, `cockpit_schemas.py`; reporting imports cross-feature contracts through `public.py` facades and records only a safe view audit event | `super-admin-frontend/src/components/cockpit/`, `super-admin-frontend/src/api/superAdmin.ts`, `backend/tests/test_cockpit.py` |
| Super Admin frontend (dedicated SPA) | — | — | `super-admin-frontend/src/App.tsx` (login/recovery → OTP step-up → complete control plane), `super-admin-frontend/src/main.tsx`, `super-admin-frontend/src/api/superAdmin.ts` |
| Super Admin frontend language policy | — | The Super Admin shell currently mounts the shared provider with a fixed `en` locale, while all Cockpit strings are defined in the shared English/Tamil/Sinhala dictionaries for future locale selection | `super-admin-frontend/src/main.tsx`, `super-admin-frontend/src/App.tsx` |
| Super Admin AI enhancement usage reporting | §10.3, §11.3 | `backend/app/modules/administration/router.py` and `backend/app/modules/administration/schemas.py` expose read-only, audited usage totals and daily aggregation across both enhancement queues | `super-admin-frontend/src/components/ImageEnhancementUsagePanel.tsx`, `super-admin-frontend/src/api/superAdmin.ts` |
| Super Admin image enhancement provenance audit | §10.3, §11.3 | `GET /api/v1/super-admin/image-enhancements/audit` returns bounded, audited, metadata-only per-image provenance for product and Media Gallery jobs; provider identity, queued model, executed model, and bounded response echo are cross-checked, while legacy records remain unverified | `super-admin-frontend/src/components/ImageEnhancementAuditPanel.tsx`, `super-admin-frontend/src/api/superAdmin.ts`; `backend/app/platform/storage/image_provenance.py` |
| Image enhancement queue hardening | §7, §10.3, §11.3 | Product and Media Gallery work uses durable generation/claim fencing, persisted execution specs, source-content checksums, immutable candidate/approved projections, safe derived/original cleanup, and worker heartbeat telemetry; concurrent enqueue is protected by PostgreSQL locks and partial uniqueness, provider I/O remains outside claim transactions, and late completions cannot publish into newer work | `backend/app/modules/catalog/image_enhancement.py`, `backend/app/modules/media/media_enhancement.py`, `backend/app/platform/queueing.py`, `backend/app/platform/observability/worker_heartbeat.py`, `backend/app/migrations/versions/045_image_queue_hardening.py`, `backend/tests/integration/test_image_queue_concurrency.py` |
| Super Admin Communication usage reporting | §10.3, §11.3 | `backend/app/modules/notifications/models.py` owns the metadata-only `communication_delivery_events` ledger; auth-service records provider-accepted sends with unique delivery keys; the compatibility route reads the ledger first | `super-admin-frontend/src/components/CommunicationUsagePanel.tsx`, `super-admin-frontend/src/api/superAdmin.ts` |
| Super Admin mail transaction log | §10.3, §11.3 | `backend/app/modules/notifications/webhook_router.py` streams and verifies signed useSend callbacks, while `usesend_webhook.py` stores an idempotent, privacy-bounded ledger in `mail_transaction_events`; `backend/app/modules/administration/router.py` exposes audited date-bounded filtering, exact/prefix filtering, correlation metadata, and pagination; the worker retains events for configurable 30–730 days with a bounded batch-count-per-cycle and independent commits | `super-admin-frontend/src/components/MailTransactionsPanel.tsx`, `super-admin-frontend/src/api/superAdmin.ts`; English/Tamil/Sinhala copy in `packages/shared/src/i18n.tsx`; migrations `031_mail_transaction_events` and `032_mail_transaction_correlation` |
| AI product-image enhancement | §7, §10.3 | `backend/app/modules/catalog/image_enhancement.py`, `backend/app/platform/storage/gemini_image.py`, `backend/app/platform/storage/mai_image.py`, `backend/app/platform/storage/image_provider_rate_limit.py`, `backend/app/platform/storage/image_provenance.py`, `backend/app/modules/catalog/models.py`, migrations `006_image_enhancement.py`, `009_image_enhancement_approval.py`, `042_gemini_batch_cost_controls.py`, `043_mai_queue_notifications.py`, `044_image_model_provenance.py`, and `045_image_queue_hardening.py`, `backend/app/modules/catalog/products_router.py`, `backend/app/modules/administration/router.py`; Media Gallery enhancement is separately owned by `backend/app/modules/media/media_enhancement.py` and shares the durable provider throttle | `admin-frontend/src/components/dashboard/AdminDashboard.tsx`, `admin-frontend/src/components/dashboard/MediaSection.tsx`, `packages/shared/src/components/common/NotificationMenu.tsx`, `auth-service/src/templates.ts`, `super-admin-frontend/src/App.tsx`, `super-admin-frontend/src/components/ImageEnhancementAuditPanel.tsx` |
| Super Admin nginx + deployment | — | — | `nginx/nginx.conf` (superadmin server blocks), `nginx/snippets/super-admin-static.conf`, `docker-compose.prod.yml` (super-admin-frontend service), `.env.example` (SEED_SUPER_ADMIN_* vars) |
| JWT/JWKS validation & permission gates | §5 | `backend/app/platform/auth/jwt_verifier.py`, `backend/app/platform/auth/jwks_cache.py`, `backend/app/platform/auth/dependencies.py`, `backend/app/platform/auth/access.py`, and compatibility exports in `backend/app/dependencies.py` | `packages/shared/src/auth/token-manager.ts`, `packages/shared/src/api/client.ts`; tests: `backend/tests/test_security.py` |
| Onboarding & profile submission | §6 | `backend/app/modules/buyers/onboarding_router.py`, `backend/app/modules/buyers/user_schemas.py`, `users_router.py`, and `locations.py` require the verified JWT phone and backend fields business/contact/district/city; province/street/business type are API-optional; direct phone mutation is blocked | `ProfileSetupScreen.tsx` additionally requires province for its selectors; street and business type are optional; shared `ProfileModal` owns later profile edits |
| Buyer portal UI/UX refresh | §6–§9, §12.2 | — | Buyer-only shell in `buyers-frontend/src/App.tsx`; auth layout and `SegmentedOtpInput.tsx`; catalog skeleton/virtualization in `CatalogView.tsx`; accessible spend chart and empty actions in `BuyerDashboard.tsx`; cart removal/review confirmation in `CartDrawer.tsx` and `CartContext.tsx`; modular design tokens in `packages/shared/src/styles/theme.css` |
| Admin portal UI/UX refresh & modular sections | §10, §12.2 | — | `AdminAuthShell.tsx` shared by staff authentication states; `AdminHeader.tsx` responsive brand/status/account controls; `AdminDashboard.tsx` decomposed into `OverviewSection.tsx`, `OrdersSection.tsx`, `BuyersSection.tsx`, `CatalogSection.tsx`, `ProductFormFields.tsx`, and `CategoryManagerDialog.tsx`; shared presentation rules in `packages/shared/src/styles/` |
| Admin portal user manual | §10, §12.1, §12.2 | — | `admin-frontend/src/components/manual/AdminUserManual.tsx` provides localized task guidance, responsive screen references, quick-start steps, and links back into Overview, Orders, Buyers, and Catalog; `AdminDashboard.tsx` preserves the manual in URL query state |
| Customer-facing business content & promotional banner | §10, §12.1 | `backend/app/modules/administration/business_content_router.py` (incl. `POST .../broadcast`), `backend/app/modules/administration/runtime_settings.py` (`promo_banner_*`, `campaign_type`), `backend/app/modules/administration/content_schemas.py`, notification/SMS outbox models, and `auth-service/src/templates.ts` (promo templates) | Admin `BusinessContentSection.tsx` edits audited delivery, warehouse, payment, and finance copy plus the banner URL (Media Library picker), landing URL, campaign type, and active toggle with broadcast confirmation and per-channel result counts; buyer `PromoBanner.tsx` renders the hero banner in `CatalogView.tsx`; broadcast creates unread campaign notifications for all active buyers while buyer `useBusinessContent` projects the values into delivery policy, supplier assurance, dashboard, and cart views |
| Buyer approval / suspend / reject | §6, §10.1 | `backend/app/modules/buyers/lifecycle.py`, `public.py`, Admin router and Administration router; migration 030 account context | Admin `BuyersSection.tsx`, Buyer `AccountStatusScreen.tsx`, and Super Admin action matrix; business approval is independent of auth-service email verification |
| Catalog browse, categories & product gallery | §7, §13 | `backend/app/modules/catalog/models.py` (`ProductImage`, `ProductCategory`, `StagedProductUpload`), `backend/app/modules/media/models.py` (`MediaAsset`), `backend/app/modules/catalog/service.py`, `uploads.py`, `products_router.py`, `uploads_router.py`, `backend/app/modules/reporting/portal_router.py`, `backend/app/modules/media/router.py`, migrations `013_staged_product_uploads.py`, `020_media_library.py`, `023_feature_improvements.py`, and `033_catalog_category_refresh.py` | Buyer `Header.tsx` provides Catalog and My orders workflow navigation; `CatalogView.tsx`, `CatalogToolbar.tsx`, `ProductCard.tsx`, `ProductDetailDrawer.tsx`, and `CartContext.tsx` render/filter results; search remains URL-backed in the catalog toolbar, mobile filters report selected state, and the grid uses equal-height implicit rows and full-height card wrappers so purchasing controls align despite optional promotional content; the canonical category set is maintained by migration 033; Admin stock visibility: `CatalogSection.tsx`, `ProductFormFields.tsx`, `ProductDetailModal.tsx`; Media Gallery/picker: `MediaSection.tsx`, `MediaPickerModal.tsx` |
| Admin Media Gallery | §10, §12.2 | `backend/app/modules/media/router.py`, `backend/app/modules/media/media_enhancement.py`, `backend/app/modules/media/models.py`, migration `020_media_library.py`, RustFS object storage (`backend/app/platform/storage/object_storage.py`); list query enforces `image/%` MIME types | `admin-frontend/src/components/dashboard/MediaSection.tsx`, `MediaPickerModal.tsx`, `ProductFormFields.tsx`, `admin-frontend/src/api/media.ts`; invoice PDFs do not appear in the gallery |
| Admin product detail modal and descriptions | §7, §12.2, §13 | `backend/app/modules/catalog/models.py`, `backend/app/modules/catalog/products_router.py`, migration `016_product_description.py` | `admin-frontend/src/components/dashboard/ProductDetailModal.tsx`, `CatalogSection.tsx`, `ProductFormFields.tsx`, and `admin-frontend/src/api/catalog.ts`; view-only modal, ordered image gallery, operational metadata, description editing, URL-restorable `productId`, and existing editor reuse |
| Cart | §8.1 | — (client-side only) | `buyers-frontend/src/contexts/CartContext.tsx`, `buyers-frontend/src/components/catalog/CartDrawer.tsx` |
| Order submission: idempotency, locking, snapshots, price warnings | §8.2, §8.3 | `backend/app/modules/orders/router.py` (`create_order`, `_payload_hash`, `_lookup_idempotency`), `backend/app/modules/orders/schemas.py` (`OrderCreate`) | `buyers-frontend/src/api/orders.ts`; tests: `backend/tests/test_orders.py` (creation + idempotency blocks) |
| Order state machine & stock effects | §9, §7.2 | `backend/app/modules/orders/state_machine.py` owns pure policy; `orders/lifecycle.py` coordinates inventory, history, audit, communication, and invoices; routes, expiry, shipment, and override delegate to it | tests: `test_orders.py`, `test_inventory_lifecycle.py`, `test_invoices.py`, `test_reservation_expiry.py` |
| Buyer order history & detail | §9 | `backend/app/modules/orders/router.py` (`list_orders`, `order_detail`, `_get_owned_order`) | `buyers-frontend/src/components/dashboard/buyer/BuyerDashboard.tsx`, `buyers-frontend/src/components/common/TrackingDrawer.tsx` |
| Buyer order cancellation | §9, §10.2 | `backend/app/modules/orders/router.py` (`cancel_order`), `backend/app/modules/orders/state_machine.py` (cancellation from submitted/approved/processing), `backend/app/modules/inventory/services.py` (stock release), `auth-service/src/templates.ts` (`admin-order-cancelled`) | `TrackingDrawer.tsx` cancellation dialog accepts an optional reason; `buyers-frontend/src/api/orders.ts` supplies the default; tests cover approved/processing success and dispatched rejection |
| Admin order review: list, detail, approve, reject, alter, fulfilment, shipment | §10.2 | `backend/app/modules/orders/admin_router.py` (`POST .../approve`, `POST .../reject`, `POST .../alter`, `PATCH .../status`, `PUT .../items`, `POST .../shipment`) | `admin-frontend/src/components/dashboard/OrdersSection.tsx`, `AdminOrderDetailModal.tsx` (modification UI with reason-code select + custom reason), `admin-frontend/src/api/adminOrders.ts` |
| Versioned buyer PDF invoices & Text.lk SMS | §9, §10.2 | `orders/lifecycle.py`, `invoice_tokens.py`, `invoice_cleanup.py`, `router.py`, `invoice_generator.py`, bundled `backend/app/assets/atc-logo-transparent.png`, SMS outbox, migrations 021 and 030 | Buyer invoice actions; official-logo PDF branding with current Alpha Trade Centre contact details; current-state/version/revocation enforcement and retryable archived-object cleanup; invoice and inventory lifecycle tests |
| Buyer Order Cancellation & Admin Email Alerts | §9, §10.2, §11 | `backend/app/modules/orders/router.py`, `backend/app/modules/orders/state_machine.py`, `backend/app/modules/inventory/services.py`, `auth-service/src/templates.ts` | `buyers-frontend/src/components/common/TrackingDrawer.tsx`, `buyers-frontend/src/api/orders.ts`, `packages/shared/src/i18n.tsx`; tests: `backend/tests/test_orders.py`, `auth-service/test/templates.test.ts` |
| Admin product management, categories & bulk upsert | §13 | `backend/app/modules/catalog/products_router.py` (strict create/detail/list/SKU/status plus bulk; stock optional), `backend/app/modules/catalog/uploads_router.py` (validated staged single/multi upload and release), `backend/app/modules/catalog/uploads.py` (claim and cleanup worker), migrations `013_staged_product_uploads.py`, `014_product_optimistic_lock.py`, and `033_catalog_category_refresh.py`; pack size is optional, and product mutation responses refresh the server timestamp before serialization | `admin-frontend/src/components/dashboard/CatalogSection.tsx`, `ProductFormFields.tsx` (approved enhancement previews with original URL preservation), `CategoryManagerDialog.tsx`, `admin-frontend/src/api/catalog.ts` |
| In-app notifications | §11.3 | `backend/app/modules/notifications/router.py`, `backend/app/modules/notifications/models.py`, unread count in `backend/app/modules/reporting/portal_router.py`, and order/campaign producers in the owning routers | `NotificationMenu.tsx` fetches buyer/staff rows, marks them read, and routes order entities; buyer links restore the exact tracking/details drawer; Admin and Super Admin headers expose the menu |
| Transactional email & SMS outboxes | §11 | `backend/app/modules/notifications/outbox.py`, `backend/app/modules/notifications/email_outbox.py`, `backend/app/modules/notifications/sms_outbox.py`, `backend/app/platform/email/service.py`; order/account producers pass contextual status, reason, and reference data; invoice and promo SMS queue through `sms_outbox` | `auth-service/src/mailer.ts`, `auth-service/src/templates.ts`, `auth-service/src/sms.ts`, `auth-service/assets/atc-logo-email.png`; tests: `auth-service/test/templates.test.ts`, `auth-service/test/mailer.test.ts`, `auth-service/test/sms.test.ts`, `backend/tests/test_mail_context.py`, `backend/tests/test_orders.py`, `backend/tests/test_invoices.py` |
| Business audit trail | §16 | `backend/app/platform/observability/audit.py` (`AuditEvent`, `record_audit_event`) | auth audit: Better Auth `auth_audit_logs` (§14) |
| KPI dashboard & retention analytics | §10.1 | `backend/app/modules/reporting/portal_router.py`, `backend/app/modules/reporting/models.py` | `admin-frontend/src/components/dashboard/OverviewSection.tsx`, `packages/shared/src/hooks/usePortalData.ts` |
| Pagination contract | §13.4 | `backend/app/platform/database/pagination.py` plus Catalog V2 cursor helpers in `backend/app/modules/catalog/service.py` | fixed 10-row buyer order/Admin list requests, endpoint-specific Super Admin/database/log limits, and cursor state in buyer `CatalogView.tsx`; shared `Pagination.tsx` provides accessible numbered controls |
| Localization (en/si/ta) | §12.1 | — | `packages/shared/src/i18n.tsx`, catalog/business-content/notification locale resolvers, `auth-service/src/templates.ts`; tests: `packages/shared/test/i18n.test.ts`, backend locale/outbox tests, and `docs/localization/TRANSLATION_UAT_CHECKLIST.md` |
| Password visibility across auth flows | §5, §12.2 | — | `packages/shared/src/components/common/PasswordField.tsx` and shared `packages/shared/src/styles/`; consumed by Buyer, Admin, and Super Admin sign-in, registration, recovery, and MFA password inputs; component coverage in `packages/shared/test/PasswordField.test.tsx` and cross-portal coverage in `e2e/critical-journeys.spec.ts` |
| Responsive portal navigation and accessible list patterns | Implemented | — | `AdminDashboard.tsx`, `CatalogView.tsx`, `BuyerDashboard.tsx`, `super-admin-frontend/src/App.tsx`, `packages/shared/src/components/common/Dialog.tsx`, `ResponsiveTable.tsx`, and shared `packages/shared/src/styles/`; mobile navigation uses drawers, tables become labeled cards, action targets are at least 44px, search remains in document flow, and migrated sections/filters use React Router URL APIs |
| Icon-led responsive controls and tooltips | Implemented | — | Shared `IconButton` and `Tooltip` primitives use Lucide icons, 44px touch targets, keyboard-focus tooltips, accessible names, loading/disabled states, contextual action copy, and reduced-motion behavior across buyer, Admin, and Super Admin controls; primary and destructive actions retain visible labels |
| Collapsible portal side panels | Implemented | — | Buyer `CatalogView.tsx` filter rail, Admin `AdminDashboard.tsx` navigation rail, and Super Admin `SuperAdminNavigation.tsx` expose localized collapse/expand controls; `localStorage` restores desktop preferences, while mobile layouts use drawer/scrim behavior and preserve keyboard access |
| Shared brand logo & assets | — | — | `packages/shared/src/components/common/BrandLogo.tsx` (SVG, `variant` prop), `packages/shared/src/assets/atc-logo-transparent.png`, `atc-logo-white.png`, `packages/shared/src/assets.d.ts` |
| Brand color and theme system (Tailwind CSS 4) | — | — | `packages/shared/src/styles/app.css` & `theme.css`: `@theme` tokens `--color-brand`, `--color-brand-dark`, `--color-brand-soft`, `--color-ink`, `--color-success`, `--color-warning`, `--color-error`, typography (`DM Sans`, `Manrope`); modular UI primitives in `packages/shared/src/components/ui/` |
| Admin mobile navigation | — | — | `admin-frontend/src/components/layout/AdminHeader.tsx` (hamburger `Menu` trigger), `admin-frontend/src/components/dashboard/AdminDashboard.tsx` (`.adminNavScrim`, `.dashNav.show`), `admin-frontend/src/App.tsx` (`adminNavOpen` state); responsive toolbars and touch-sized actions are shared through `packages/shared/src/styles/` |
| Icon-led actions and compact mobile controls | §12.2 | — | `packages/shared/src/components/common/IconButton.tsx` and `Tooltip.tsx` are the shared source for compact edit, view, close, refresh, filter, pagination, image, cart, and navigation controls; tooltips appear on hover/focus, labels remain available to screen readers and touch users, and high-consequence actions keep visible text |
| Admin catalog search, category, stock & archive filters | — | `GET /api/v1/admin/products` | `CatalogSection.tsx`: URL-restorable server filters and fixed 10-row pagination; catalog loading/errors are isolated from orders and buyers |
| Admin product detail modal | §12.2, §13 | `GET/PATCH /api/v1/admin/products/{product_id}` | Catalog rows open an accessible, view-only modal with ordered image gallery with lightbox viewer, approved enhancement previews, stock status indicators, SKU copy button, description, operational metadata, timestamps, and an Edit action that reuses the existing product editor; `productId` is preserved in the URL alongside catalog filters |
| Admin buyer status filter | — | `GET /api/v1/admin/buyers` | `BuyersSection.tsx`: URL-restorable server search/status/page with active/pending/suspended/disabled/rejected options |
| Super Admin control plane | §5.4, §10.3 | `backend/app/modules/administration/router.py`, `backend/app/modules/administration/database_inspector.py`, `backend/app/platform/auth/admin_client.py`, `backend/app/modules/administration/runtime_settings.py` | Separate `super-admin-frontend/` workspace with Database and Logs panels; not part of `admin-frontend`; `nginx/snippets/super-admin-static.conf` |
| Monorepo workspace & shared package | — | — | `pnpm-workspace.yaml` (`buyers-frontend`, `admin-frontend`, `super-admin-frontend`, `packages/shared`, `auth-service`), `packages/shared/package.json` (source-only exports), root `package.json` aggregate scripts |
| Portal feedback and private artifacts | §10.3, §11 | `backend/app/modules/feedback/` owns authenticated submissions, canonical diagnostics/screenshot artifacts, private storage access, 14-day expiry, and paginated orphan cleanup; migrations `035_portal_feedback.py`, `036_feedback_artifacts.py`, and `037_feedback_artifact_retention.py` | `packages/shared/src/components/common/FeedbackDialog.tsx` and `packages/shared/src/diagnostics/screenshot.ts` provide the shared modern-CSS-compatible Buyer/Admin capture flow; `super-admin-frontend/src/components/FeedbackPanel.tsx` provides protected review; see `docs/PORTAL_FEEDBACK.md` |
| Database schema & migrations | §14 | Feature-owned SQLAlchemy models under `backend/app/modules/`, head `045_image_queue_hardening`; bounded engine configuration in `backend/app/platform/database/database.py` | PostgreSQL 18.4 runtime/CI; migrations 031–037 retain the communication/catalog/feedback lifecycle history; migration 038 adds concurrent hot-path indexes, 039 adds outbox claim tokens, 040 adds durable campaign jobs, 041 adds responsive-image metadata and cleanup, 042 adds durable Gemini Batch API references plus cost-optimized persisted defaults, 043 adds the global MAI request throttle and enhancement requester ownership, 044 adds requested/provider/executed image model provenance with verification status, and 045 adds generation-aware queue fencing, immutable source/approval projections, cleanup guards, and worker heartbeats |
| Tests | §20 | Fast backend tests in `backend/tests/`; real PostgreSQL cases in `backend/tests/integration/`; `pytest.ini`; `backend/requirements-test.txt` | Hosted `.github/workflows/ci.yml` runs fast checks; `.github/workflows/release-gate.yml` runs coverage, integration, and blocking E2E; restore drills remain manual, with `npm run test:ci` as the complete local release gate |
| Deployment & operations | §18, §19 | — | `docker-compose.prod.yml`, `nginx/` (`nginx.conf`, `snippets/static.conf`, `snippets/admin-static.conf`, `snippets/super-admin-static.conf`), `scripts/issue-cert.sh` (`CERT_EXTRA_DOMAINS`), `scripts/renew-cert.sh`, `docs/PRODUCTION_DEPLOYMENT.md`, `VPS-INFRASTRUCTURE.md` |
| Reliability and debugging | §17–§20 | `backend/app/platform/http/`, `database/`, `observability/`, `storage/`; durable feature jobs under `backend/app/modules/*`; `scripts/diagnose.py`; `infra/github-runners/deploy-commit` | Shared `ErrorBoundary`, request-ID-aware `RequestError`, `docs/RELIABILITY.md`, `docs/DEBUGGING.md`, and AI maps in `AGENTS.md` |
| Sanitized production incident bridge | §18, §20 | `infra/aws/incident-bridge/handler.mjs`, `infra/aws/deploy-monitoring.sh`, `infra/aws/deploy-incident-bridge.sh`, and `scripts/diagnose.py` incident mode | `.github/workflows/incident-remediation.yml` performs hosted trust validation before bounded read-only collection on `alphatrade-prod`; `docs/AWS_MONITORING.md` owns GitHub App, SSM, smoke-test, recovery, and removal operations |
| Daily production maintenance loop | §19 | — | `docs/MAINTAINER_LOG_OPERATIONS.md`: non-interactive credential policy, loopback Loki/Grafana observation, authenticated redacted API fallback, correlation tracing, validation/deployment gates, and post-deployment checks |
| Base-domain configuration | §18, §19 | — | `.env` `BASE_DOMAIN` is the single hostname root; `nginx/Dockerfile` generates host routing; Vite receives `VITE_BASE_DOMAIN`; certificate SAN defaults derive from the same value |

### 24.3 Conventions for navigating

- **Routers** are thin: validation via the owning module's `schemas`, business rules in the module's services, persistence via the module's models. Search router files for endpoint paths (`@router.get/post/patch/put`); `backend/app/platform/` holds cross-cutting infrastructure (auth, http, database, email, sms, storage, observability, settings).
- **Cross-cutting effects** of order transitions (history, stock, audit, notification, email, invoice issuance/revocation) are centralized: pure policy in `backend/app/modules/orders/state_machine.py`, side effects in `backend/app/modules/orders/lifecycle.py`; routes and workers delegate to that lifecycle service.
- **Feature flags** live in `backend/app/platform/settings/config.py`; new reservation behavior uses the effective runtime `enable_inventory` value, while existing order-owned reservation effects follow `inventory_reservation_active` so later flag changes cannot strand stock. Runtime-editable settings live in `backend/app/modules/administration/runtime_settings.py`.
- **Tests mirror endpoints**: fast unit tests use `conftest.py`'s queued `FakeSession`; `backend/tests/integration/` uses migrated PostgreSQL for concurrency and transaction behavior; `e2e/` owns cross-service and browser journeys without public test routes.
- **Status vocabulary**: order statuses appear only in `backend/app/modules/orders/state_machine.py` (`ORDER_STATUSES`); UI rendering of delivery progress is in `BuyerDashboard.tsx`.
