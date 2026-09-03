# ALPHA TRADE CENTRE – Buyers Portal

A production-grade B2B wholesale ordering platform for the Sri Lankan market, built as a multi-service Docker stack with a shared package for cross-portal code.

> **Documentation status:** audited against the current codebase on 2026-08-30.
> **Backend migration head:** `045_image_queue_hardening`
> **Documentation map:** [`docs/README.md`](docs/README.md)

## Documentation

Use [`docs/README.md`](docs/README.md) to choose the authoritative current
document and distinguish it from dated audit evidence. The primary references
are:

- [`docs/PROJECT_FEATURES.md`](docs/PROJECT_FEATURES.md) — canonical product
  specification, status matrix, and feature-to-code map.
- [`docs/API.md`](docs/API.md) and `docs/openapi.json` — API guide and generated
  FastAPI contract.
- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — exact-commit production release,
  verification, preservation, and rollback runbook.
- [`docs/RELIABILITY.md`](docs/RELIABILITY.md) and
  [`docs/DEBUGGING.md`](docs/DEBUGGING.md) — invariants, failure recovery, and
  safe diagnosis.
- [`docs/PORTAL_ACCESS.md`](docs/PORTAL_ACCESS.md) — Super Admin cross-portal
  support access and authenticated browser-debugging procedure.

Run `pnpm run check:docs` after changing routes, behavior, migrations, commands,
or documentation. Historical test counts are evidence for their dated audit,
not a substitute for the current release gates.

## Architecture

```
Internet ──▶ Nginx (SSL, HTTP/2, Gzip, static caching)
               │
               ├── ${BASE_DOMAIN} ──▶ Buyer Portal SPA (React + Vite)
               ├── admin.${BASE_DOMAIN} ──▶ Admin Console SPA (React + Vite)
               ├── superadmin.${BASE_DOMAIN} ──▶ Super Admin SPA (React + Vite)
               ├── api.${BASE_DOMAIN}/api/auth/* ──▶ Better Auth :3000
               ├── api.${BASE_DOMAIN}/api/* ──▶ FastAPI (Uvicorn) :8000
               │                                        │
               │                                        └──▶ PostgreSQL :5432
               ├── cdn.${BASE_DOMAIN} ──▶ RustFS (S3-compatible object storage) :9000
               │
               └── /* ──▶ Static SPA builds (buyer + admin + super-admin)
```

| Layer              | Technology                                                                                   | Purpose                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------ | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reverse proxy      | Nginx 1.27 (Alpine)                                                                          | SSL termination, HTTP/2, Gzip, static asset caching, API proxy, CDN proxy, rate limiting                                                                                                                                                                                                                                                                                      |
| Buyer Portal       | React 19 + Vite 6                                                                            | Buyer SPA: catalog, cart, order history, dashboard                                                                                                                                                                                                                                                                                                                            |
| Admin Console      | React 19 + Vite 6                                                                            | Admin SPA: order management, buyer approval, catalog, KPIs; accessible to active Admins and elevated Super Admins                                                                                                                                                                                                                                                             |
| Super Admin Portal | React 19 + Vite 6                                                                            | Super Admin cockpit plus user management, bulk actions, order overrides, curated database inspection, live logs, settings, audit, communications, and health; email-OTP elevation required                                                                                                                                                                                    |
| Shared Package     | TypeScript (`@alphatrade/shared`)                                                            | Auth client, API client, i18n, types, common UI components                                                                                                                                                                                                                                                                                                                    |
| Authentication     | Better Auth + TypeScript                                                                     | Email/password, verified-mobile buyer auth, sessions, verification/reset, Admin email OTP, Super Admin email OTP, JWT/JWKS                                                                                                                                                                                                                                                    |
| Email delivery     | UseSend HTTPS API (production); Resend fallback                                              | Centralized auth and business mail through the auth service; high-priority delivery headers                                                                                                                                                                                                                                                                                   |
| SMS delivery       | Text.lk via `sms_outbox` queue                                                               | Mandatory buyer registration OTP, invoice download links, promotional campaign broadcasts                                                                                                                                                                                                                                                                                     |
| Background worker  | Python async supervisor                                                                      | Three production services partition eleven supervised loops by `WORKER_GROUP`: email/SMS outboxes, campaign fan-out, product-image and image-variant jobs, media enhancement, staged-upload cleanup, reservation expiry, invoice cache rendering/cleanup, mail-transaction retention, catalog analytics retention, and feedback-artifact cleanup, all with recoverable claims |
| Backend            | FastAPI + Uvicorn                                                                            | REST API, authorization, async SQLAlchemy, super-admin operations                                                                                                                                                                                                                                                                                                             |
| Object Storage     | RustFS (S3-compatible)                                                                       | Product image storage with CDN proxy at `cdn.<domain>`                                                                                                                                                                                                                                                                                                                        |
| Database           | PostgreSQL 18.4                                                                              | Primary data store                                                                                                                                                                                                                                                                                                                                                            |
| Migrations         | Alembic                                                                                      | Async schema management                                                                                                                                                                                                                                                                                                                                                       |
| Certificates       | Cloudflare Origin CA (production); Certbot available for direct-origin/reference deployments | TLS on the tunnel origin and optional ACME renewal                                                                                                                                                                                                                                                                                                                            |

## Tech Stack

### Backend

- **Python 3.12** with **FastAPI** (async web framework)
- **SQLAlchemy 2.0** with async session support
- **asyncpg** connection pooling
- **Alembic** for database migrations
- **Pydantic v2** + `pydantic-settings` for config/validation
- **PyJWT** with cryptographic verification of Better Auth EdDSA tokens
- **email-validator** for email format validation
- **boto3** for RustFS/S3-compatible product image uploads

### Frontend (Buyer, Admin, and Super Admin portals)

- **React 19** with TypeScript
- **Vite 6** for dev server and production builds
- **lucide-react** for icons
- **Tailwind CSS 4** (via `@tailwindcss/vite`) plus custom CSS with CSS variables (`packages/shared/src/styles/`)
- **@alphatrade/shared** for auth, API, i18n, types, and common UI

### Infrastructure

- **Docker Compose** for local dev and production
- **Nginx** with separate dev and production configs
- Multi-stage Docker builds (backend, nginx/frontend)
- Dependency-aware health checks on HTTP/database/storage services; the
  non-HTTP worker is verified through its process/import contract and logs
- Non-root container execution

## Project Structure

```
AlphaTradeBuyersPortal/
├── admin-frontend/                 # Admin Console SPA (separate React app)
│   ├── src/
│   │   ├── App.tsx                 # Admin root: auth gating, onboarding routing
│   │   ├── api/                    # Admin API clients (adminOrders, buyers, catalog)
│   │   ├── components/
│   │   │   ├── auth/               # LoginScreen, AdminEmailOtpScreen, ResetPasswordScreen (legacy TOTP setup component retained but not used by App)
│   │   │   ├── dashboard/          # AdminDashboard, AdminOrderDetailModal, OverviewSection, OrdersSection, BuyersSection, CatalogSection, ProductFormFields, CategoryManagerDialog
│   │   │   └── layout/             # AdminHeader
│   │   └── test/                   # Vitest tests
│   ├── vite.config.ts
│   ├── vitest.config.ts
│   └── package.json
├── super-admin-frontend/           # Super Admin Portal SPA (dedicated React app)
│   ├── src/
│   │   ├── App.tsx                 # Super Admin root: login → role → email OTP elevation → portal
│   │   ├── main.tsx                # React root entry
│   │   ├── api/superAdmin.ts       # Typed client for users, operations, database, logs, audit, settings, and health
│   │   ├── components/DatabasePanel.tsx # Allowlisted, read-only operational record browser
│   │   ├── components/LogsPanel.tsx     # Redacted Loki search, live polling, trace, and export UI
│   │   └── vite-env.d.ts
│   ├── vite.config.ts
│   └── package.json
├── auth-service/                   # Authentication authority
│   ├── src/
│   │   ├── server.ts               # Production entrypoint composing the Hono app and Better Auth service
│   │   ├── server-lifecycle.ts     # Bounded graceful shutdown and pool cleanup
│   │   ├── app.ts                  # Testable Hono app factory: CORS, route handlers, /health, internal endpoints
│   │   ├── auth-factory.ts         # Better Auth factory: JWT, sessions, mobile auth, compatibility 2FA plugin, elevation claims
│   │   ├── auth.ts                 # Better Auth config (delegates to factory)
│   │   ├── auth-policy.ts          # Shared auth policy predicates
│   │   ├── identity-sync.ts        # Better Auth identity synchronization
│   │   ├── password-policy.ts      # Password strength policy
│   │   ├── config.ts               # Env-based config (required vars, production assertions)
│   │   ├── mailer.ts               # Central mailer: UseSend HTTPS API with Resend/SMTP fallback
│   │   ├── delivery-ledger.ts      # Provider-accepted replay protection
│   │   ├── communication-metrics.ts # Metadata-only delivery accounting
│   │   ├── templates.ts            # Email template definitions
│   │   ├── otp-delivery.ts         # Mandatory SMS + supplemental-email buyer OTP policy
│   │   ├── otp-trace.ts            # Test-only structured OTP logging and file sinks for automated test environments
│   │   ├── phone.ts                # Phone number masking and validation helpers
│   │   ├── sms.ts                  # Text.lk SMS provider client
│   │   ├── account-identity.ts      # Canonical Better Auth credential account identity
│   │   ├── migrate-account-identity.ts # Fail-closed Better Auth 1.7 account backfill
│   │   ├── seed-admin.ts           # Admin user seeding script
│   │   ├── seed-test.ts            # E2E test fixture seeding (buyer, admin, super-admin)
│   │   └── migrate-super-admin.ts  # Super Admin migration helper (run by auth:migrate)
│   ├── Dockerfile
│   └── package.json
├── backend/                        # FastAPI backend
│   ├── app/
│   │   ├── main.py                 # FastAPI application, CORS, lifespan, router registration, health endpoints
│   │   ├── worker.py               # Background worker: eleven loops partitioned by WORKER_GROUP (outboxes, campaign fan-out, image/variant/media jobs, cleanup and retention)
│   │   ├── modules/                # Feature-owned business logic (one package per domain)
│   │   │   ├── buyers/             # users, onboarding, profile/location validation, admin status operations, models, schemas
│   │   │   ├── catalog/            # products_router (catalog + admin CRUD + categories + image enhancement), router (legacy sync), uploads_router, service, uploads
│   │   │   ├── orders/             # router/admin_router, shared detail builder, canonical lifecycle/state machine, invoice generation/tokens/cache cleanup, reservation expiry, override
│   │   │   ├── notifications/      # router, realtime (LISTEN/SSE), outbox (email + SMS), provider-accepted delivery ledger, email_outbox, sms_outbox, worker
│   │   │   ├── media/              # media library CRUD/upload/enhance/sync, durable enhancement worker
│   │   │   ├── inventory/          # services (feature-flagged stock checks/reservations)
│   │   │   ├── reporting/          # portal/admin read models plus protected Super Admin cockpit summary
│   │   │   ├── analytics/           # privacy-safe catalog event retention worker
│   │   │   ├── feedback/            # authenticated feedback submissions, private artifacts, review, cleanup
│   │   │   └── administration/     # Super Admin, business content/broadcast, system logs, runtime settings, safe database inspection
│   │   ├── platform/               # Cross-cutting infrastructure shared by all modules
│   │   │   ├── auth/               # JWT/JWKS verification, identity mapping, role/elevation gates, auth-service admin client
│   │   │   ├── http/               # health, middleware (incl. /api → /api/v1 rewrite), exceptions
│   │   │   ├── database/           # database.py, pagination.py
│   │   │   ├── cache/              # bounded in-process caching helpers
│   │   │   ├── concurrency/        # CPU executor and concurrency limits
│   │   │   ├── email/              # service.py (internal mail client to auth-service)
│   │   │   ├── sms/                # service.py (Text.lk client)
│   │   │   ├── storage/            # object_storage.py (RustFS/S3), image_processing.py, image_provenance.py
│   │   │   ├── observability/      # structured events, audit helpers, context propagation, redaction, worker heartbeat
│   │   │   ├── settings/           # validated config, runtime values, secret helpers
│   │   │   ├── google_genai.py     # Gemini SDK re-export boundary
│   │   │   ├── notification_hooks.py # Registered in-app notification writer/notifier hooks
│   │   │   └── queueing.py         # Shared queue-claim helpers
│   │   └── migrations/versions/    # Alembic through revision 045_image_queue_hardening
│   ├── Dockerfile
│   ├── alembic.ini
│   └── requirements.txt
├── buyers-frontend/                # Buyer Portal SPA
│   ├── src/
│   │   ├── main.tsx                # React root: LanguageProvider -> AuthProvider -> App
│   │   ├── App.tsx                 # Root component: auth flow, view routing, layout
│   │   ├── api/orders.ts           # Order API client
│   │   ├── components/
│   │   │   ├── auth/               # LoginScreen, phone OTP, ProfileSetupScreen, AccountStatusScreen, ResetPasswordScreen
│   │   │   ├── catalog/            # CatalogView, CartDrawer, ProductDetailDrawer
│   │   │   ├── dashboard/buyer/    # BuyerDashboard
│   │   │   ├── layout/             # Header, MobileTabBar
│   │   │   └── common/             # DeliveryPolicyModal, SupplierAssuranceModal, TrackingDrawer
│   │   └── contexts/CartContext.tsx # Cart state management
│   ├── index.html
│   ├── vite.config.ts              # Dev proxy: /api/auth/* -> :3000, /api/* -> :8000
│   └── package.json
├── packages/shared/                # @alphatrade/shared workspace package
│   └── src/
│       ├── index.ts                # Barrel exports
│       ├── i18n.tsx                # LanguageProvider, useLanguage, locale runtime
│       ├── i18n/
│       │   └── translations.ts     # Static English/Tamil/Sinhala dictionaries
│       ├── auth/
│       │   ├── auth-client.ts      # Better Auth React client (JWT + 2FA plugins)
│       │   ├── token-manager.ts    # In-memory JWT access token management
│       │   └── phone.ts            # Phone number masking helpers
│       ├── api/
│       │   ├── client.ts           # Generic fetch wrapper with auth headers + 401 retry
│       │   ├── auth.ts             # Auth API functions
│       │   ├── base-url.ts         # Shared API base URL resolution
│       │   ├── catalog.ts          # Catalog API functions
│       │   ├── portal.ts           # Portal API functions
│       │   └── notifications.ts    # Notification API functions
│       ├── contexts/
│       │   └── AuthContext.tsx      # Shared authentication context provider
│       ├── hooks/
│       │   ├── useAsyncAction.ts   # Async action state management hook
│       │   ├── usePortalData.ts    # Portal data fetching hook
│       │   └── useToast.ts         # Toast notification hook
│       ├── components/common/      # Shared async states, dialogs, error boundary, navigation, notifications, profile, responsive table, toast, tooltip
│       ├── components/ui/          # Tailwind CSS 4 UI primitives: Button, TextInput, Select, StatusBadge, FilterChip, QuantityStepper, Skeleton, EmptyState
│       ├── types/index.ts          # Product, User, PortalStats, OrderRow, BuyerRow, Notification, AdminOrder
│       └── styles/                 # Tailwind CSS 4 modular styles (app.css, theme.css, base.css)
├── nginx/
│   ├── Dockerfile                  # Multi-stage: builds all three SPA frontends, serves via Nginx
│   ├── nginx.conf                  # Production config (SSL, caching, proxy, triple-domain)
│   ├── nginx.dev.conf              # Dev config (plain HTTP, proxy only)
│   ├── snippets/
│   │   ├── static.conf             # Buyer SPA static files
│   │   ├── admin-static.conf       # Admin SPA static files
│   │   ├── super-admin-static.conf # Super Admin SPA static files
│   │   ├── api.conf                # API proxy rules
│   │   └── security-headers.conf   # Security headers
│   ├── ssl/                        # Production origin certificate mount point (not committed)
│   └── letsencrypt/                # Optional Certbot output mount point
├── scripts/
│   ├── seed-db.py                  # Database seed script
│   ├── export_openapi.py           # OpenAPI spec export
│   ├── init-rustfs-bucket.py       # RustFS bucket + public-read policy setup
│   ├── issue-cert.sh               # TLS certificate issuance
│   ├── renew-cert.sh               # TLS certificate renewal
│   ├── verify-nginx-features.sh    # Nginx feature gate check
│   ├── validate_prod_env.py        # Production environment pre-flight validator
│   ├── diagnose.py                 # Read-only sanitized diagnostic snapshot
│   ├── migration_head.py           # Derive the single Alembic head from source
│   ├── check_migration_safety.py   # Deterministic migration-head and reversibility safety gate
│   ├── check-docs.mjs              # Documentation link/index/freshness gate
│   ├── check-api-contract.mjs      # Regenerate shared OpenAPI types and fail on drift
│   ├── check-agent.mjs             # Fast deterministic agent preflight gate
│   ├── check-navigation-architecture.mjs  # AST gate for URL-authoritative navigation state
│   ├── check-navigation-requirements.mjs  # NAV-* requirement-registry coverage gate
│   ├── navigation-requirements.mjs # The 40-entry NAV-* navigation requirement registry
│   ├── check-localization.mjs      # English/Tamil/Sinhala dictionary parity gate
│   ├── check-bundle-size.mjs       # Frontend bundle budget gate
│   ├── check-compose-topology.py   # Compose topology and E2E install-invariant gate
│   ├── check-quality-ratchet.mjs   # ESLint/Pyright warning ratchet against quality-baseline.json
│   ├── lint-ts.mjs                 # Central ESLint diagnostics plus the ratchet
│   ├── test-affected.mjs           # Conservative changed-path check selection
│   ├── run-e2e-tests.sh            # Compose-backed Playwright runner
│   ├── run-e2e-tests-native.sh     # Playwright against already-running local services
│   ├── backup-to-neon.sh           # Fail-closed warm Neon mirror
│   ├── backup-rustfs-to-sharepoint.sh # Append-preserving media backup
│   ├── backup-postgres-archive.sh  # Encrypted historical DB archive
│   └── verify-media-references.py  # DB-to-RustFS reference verification
├── products/                       # Product catalog assets and reference images
├── docs/README.md                   # Documentation ownership, authority, and maintenance map
├── docker-compose.yml              # Local development stack
├── docker-compose.prod.yml         # Production overrides
├── pnpm-workspace.yaml             # Monorepo: three frontends, packages/shared, auth-service
└── .env.example                    # Environment variable template
```

## API Endpoints

The complete route contract is maintained in [`docs/API.md`](docs/API.md) and
the generated [`docs/openapi.json`](docs/openapi.json). FastAPI routes are
canonical under `/api/v1`; the older `/api/*` forms shown for compatibility are
rewritten by the backend middleware. The summary below calls out the primary
application flows.

| Method     | Path                                                      | Auth                          | Description                                                                                                                                                                                              |
| ---------- | --------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ANY        | `/api/auth/*`                                             | Public/session                | Better Auth email/mobile sign-in, buyer registration/recovery, email verification, Admin/Super Admin email OTP, JWT and sessions; Nginx routes this prefix to auth-service before `/api/*`               |
| GET        | `/api/v1/health`                                          | Public                        | Compatibility process-liveness check                                                                                                                                                                     |
| GET        | `/api/v1/health/live`                                     | Public                        | Process liveness only                                                                                                                                                                                    |
| GET        | `/api/v1/health/ready`                                    | Public                        | Bounded PostgreSQL + dependency-aware auth readiness and release identity                                                                                                                                |
| GET        | `/api/v1/users/me`                                        | Session                       | Current portal profile and status                                                                                                                                                                        |
| GET        | `/api/v1/users/active`                                    | Session                       | Whether the current account is active                                                                                                                                                                    |
| PATCH      | `/api/v1/users/me/profile`                                | Session                       | Update own profile fields                                                                                                                                                                                |
| GET        | `/api/v1/onboarding/status`                               | Session                       | Buyer onboarding state                                                                                                                                                                                   |
| POST       | `/api/v1/onboarding/profile`                              | Verified session              | Submit buyer profile for approval with server-side location validation                                                                                                                                   |
| GET        | `/api/v1/portal`                                          | Active session                | Aggregated portal data (products, stats, retention, orders, unread notifications)                                                                                                                        |
| GET        | `/api/v1/catalog`                                         | Session                       | Active product list (paginated)                                                                                                                                                                          |
| GET        | `/api/v1/catalog/v2`                                      | Session                       | Cursor-paginated catalog with SKU, facets, substring search, and preferred images                                                                                                                        |
| GET        | `/api/v1/catalog/{product_id}`                            | Session                       | Single product                                                                                                                                                                                           |
| POST       | `/api/v1/orders`                                          | Buyer                         | Submit an order; an optional `Idempotency-Key` enables 24-hour replay protection                                                                                                                         |
| GET        | `/api/v1/orders`                                          | Buyer                         | Current user's order history, including invoice availability metadata                                                                                                                                    |
| GET        | `/api/v1/orders/{order_number}`                           | Buyer                         | Single owned order detail                                                                                                                                                                                |
| POST       | `/api/v1/orders/{order_number}/cancel`                    | Buyer                         | Cancel an owned submitted, approved, or processing order before dispatch, with reason and admin notification                                                                                             |
| GET        | `/api/v1/orders/{order_number}/invoice`                   | Buyer                         | Indefinite authenticated access to an already-generated owned PDF invoice                                                                                                                                |
| GET        | `/api/v1/invoices/{token}`                                | Public (token)                | Time-limited seven-day invoice download used by SMS/email links                                                                                                                                          |
| GET        | `/api/v1/admin/buyers`                                    | Admin or elevated Super Admin | List buyers with spend metrics                                                                                                                                                                           |
| PATCH      | `/api/v1/admin/buyers/{id}/status`                        | Admin + email OTP             | Update buyer status (approve/suspend/disable/reject)                                                                                                                                                     |
| POST / PUT | `/api/v1/admin/catalog`                                   | Admin                         | Catalog sync (legacy bulk upsert)                                                                                                                                                                        |
| GET        | `/api/v1/admin/orders`                                    | Admin                         | All orders with search/filters                                                                                                                                                                           |
| GET        | `/api/v1/admin/orders/{order_id}`                         | Admin                         | Order detail with timeline                                                                                                                                                                               |
| POST       | `/api/v1/admin/orders/{order_id}/approve`                 | Admin                         | Approve a pending order, store invoice metadata/asset, and queue a signed Text.lk invoice link; download routes render a PDF from persisted order data                                                   |
| POST       | `/api/v1/admin/orders/{order_id}/reject`                  | Admin                         | Reject with structured reason code + custom reason                                                                                                                                                       |
| POST       | `/api/v1/admin/orders/{order_id}/alter`                   | Admin                         | Alter order items (quantity reduction/removal) with structured reason and append-only adjustment history                                                                                                 |
| PATCH      | `/api/v1/admin/orders/{order_id}/status`                  | Admin                         | Advance fulfilment state                                                                                                                                                                                 |
| PUT        | `/api/v1/admin/orders/{order_id}/items`                   | Admin                         | Update line fulfilment quantities                                                                                                                                                                        |
| POST       | `/api/v1/admin/orders/{order_id}/shipment`                | Admin                         | Record shipment                                                                                                                                                                                          |
| POST       | `/api/v1/admin/products`                                  | Admin                         | Create product; stock is optional and defaults to zero                                                                                                                                                   |
| PATCH      | `/api/v1/admin/products/{product_id}`                     | Admin                         | Partial product update                                                                                                                                                                                   |
| PUT        | `/api/v1/admin/products/{product_id}`                     | Admin                         | Full idempotent replace                                                                                                                                                                                  |
| POST       | `/api/v1/admin/products/bulk-upsert`                      | Admin                         | Spreadsheet bulk import (validate-then-execute)                                                                                                                                                          |
| GET        | `/api/v1/admin/products`                                  | Admin                         | Server-paginated product list with search/category/stock/activity filters                                                                                                                                |
| GET        | `/api/v1/admin/products/{product_id}`                     | Admin                         | Product detail with ordered original/enhanced image metadata                                                                                                                                             |
| PATCH      | `/api/v1/admin/products/{product_id}/status`              | Admin                         | Reversible archive/restore with confirmation and reason                                                                                                                                                  |
| POST       | `/api/v1/admin/upload/product-image`                      | Admin + email OTP             | Compatibility upload for one product image to RustFS (5 MB, JPEG/PNG/WebP/AVIF); new clients use `/product-images`                                                                                       |
| POST       | `/api/v1/admin/upload/product-images/release`             | Admin + email OTP             | Release abandoned staged image uploads                                                                                                                                                                   |
| GET        | `/api/v1/notifications`                                   | Session                       | Notifications for the current user, including unread count                                                                                                                                               |
| PATCH      | `/api/v1/notifications/{notification_id}/read`            | Session                       | Mark one as read                                                                                                                                                                                         |
| GET        | `/api/v1/notifications/stream`                            | Session                       | Authenticated SSE `notification.changed` wake-up stream. Declared `include_in_schema=False`, so it is intentionally absent from `docs/openapi.json`; `/api/notifications/stream` is the compatible alias |
| POST       | `/api/auth/admin/request-otp`                             | Session (Admin)               | Request the Admin Console email OTP                                                                                                                                                                      |
| POST       | `/api/auth/admin/verify-otp`                              | Session (Admin)               | Verify the Admin email OTP and stamp the current session                                                                                                                                                 |
| POST       | `/api/auth/super-admin/request-otp`                       | Session (Super Admin)         | Request OTP email for elevation                                                                                                                                                                          |
| POST       | `/api/auth/super-admin/verify-otp`                        | Session (Super Admin)         | Verify OTP and grant seven-day elevated session access                                                                                                                                                   |
| GET        | `/api/v1/super-admin/users`                               | Super Admin (elevated)        | List users with search/filter/pagination                                                                                                                                                                 |
| PATCH      | `/api/v1/super-admin/users/{user_id}/status`              | Super Admin (elevated)        | Change user status                                                                                                                                                                                       |
| POST       | `/api/v1/super-admin/users/{user_id}/mfa-reset`           | Super Admin (elevated)        | Reset a user's MFA                                                                                                                                                                                       |
| POST       | `/api/v1/super-admin/users/{user_id}/password-reset`      | Super Admin (elevated)        | Emergency password reset                                                                                                                                                                                 |
| POST       | `/api/v1/super-admin/users/{user_id}/sessions/revoke`     | Super Admin (elevated)        | Revoke all sessions                                                                                                                                                                                      |
| PATCH      | `/api/v1/super-admin/users/{user_id}/role`                | Super Admin (elevated)        | Change user role                                                                                                                                                                                         |
| POST       | `/api/v1/super-admin/users/bulk-status`                   | Super Admin (elevated)        | Bulk status change                                                                                                                                                                                       |
| GET        | `/api/v1/super-admin/orders`                              | Super Admin (elevated)        | List approved/rejected orders eligible for override                                                                                                                                                      |
| POST       | `/api/v1/super-admin/orders/{order_id}/override-decision` | Super Admin (elevated)        | Override approved/rejected order                                                                                                                                                                         |
| GET        | `/api/v1/super-admin/database/entities`                   | Super Admin (elevated)        | List the fixed registry of safely inspectable entities and capabilities                                                                                                                                  |
| GET        | `/api/v1/super-admin/database/entities/{entity}/records`  | Super Admin (elevated)        | Read a bounded, filtered, sorted, redacted record page                                                                                                                                                   |
| GET        | `/api/v1/super-admin/logs`                                | Super Admin (elevated)        | Query Loki logs by service/level/query                                                                                                                                                                   |
| GET        | `/api/v1/super-admin/logs/sources`                        | Super Admin (elevated)        | List indexed service labels from Loki                                                                                                                                                                    |
| GET        | `/api/v1/super-admin/logs/export`                         | Super Admin (elevated)        | Export log query results as JSON/CSV                                                                                                                                                                     |
| GET        | `/api/v1/super-admin/settings`                            | Super Admin (elevated)        | Get runtime system settings                                                                                                                                                                              |
| PATCH      | `/api/v1/super-admin/settings`                            | Super Admin (elevated)        | Update runtime system settings                                                                                                                                                                           |
| GET        | `/api/v1/super-admin/audit-logs`                          | Super Admin (elevated)        | Combined audit logs                                                                                                                                                                                      |
| GET        | `/api/v1/super-admin/audit-logs/export`                   | Super Admin (elevated)        | Export audit logs as CSV                                                                                                                                                                                 |
| GET        | `/api/v1/super-admin/system/health`                       | Super Admin (elevated)        | Independent bounded dependency checks                                                                                                                                                                    |
| GET        | `/api/v1/super-admin/cockpit/summary`                     | Super Admin (elevated)        | Bounded UTC-period cockpit summary for business, order flow, inventory, communications, operations, health, security, and recent activity; commercial averages are selected-period scoped                |
| POST       | `/api/v1/super-admin/maintenance/outbox/retry`            | Super Admin (elevated)        | Audited retry of terminal email and SMS outbox entries                                                                                                                                                   |
| GET        | `/api/v1/admin/media`                                     | Admin                         | Paginated image-only media library; invoice PDFs and other non-images are excluded                                                                                                                       |
| POST       | `/api/v1/admin/media/upload`                              | Admin                         | Upload up to 20 validated JPEG, PNG, WebP, or AVIF assets                                                                                                                                                |
| GET        | `/api/v1/admin/media/{id}`                                | Admin                         | Read media asset metadata, enhancement state, and catalog usage                                                                                                                                          |
| PATCH      | `/api/v1/admin/media/{id}`                                | Admin                         | Update media asset title and alt text                                                                                                                                                                    |
| DELETE     | `/api/v1/admin/media/{id}`                                | Admin                         | Delete an unused media asset and purge stored objects                                                                                                                                                    |
| POST       | `/api/v1/admin/media/{id}/enhance`                        | Admin                         | Queue a durable Gemini enhancement job for a media asset                                                                                                                                                 |
| POST       | `/api/v1/admin/media/{id}/enhance/apply`                  | Admin                         | Approve a ready enhancement candidate or revert to original                                                                                                                                              |
| GET        | `/api/v1/admin/categories`                                | Admin                         | List configurable product categories                                                                                                                                                                     |
| POST       | `/api/v1/admin/categories`                                | Admin                         | Create a configurable product category                                                                                                                                                                   |
| PATCH      | `/api/v1/admin/categories/{category_id}`                  | Admin                         | Rename, reorder, enable, or disable a category                                                                                                                                                           |
| GET        | `/api/v1/admin/products/sku-availability`                 | Admin                         | Debounced SKU uniqueness check                                                                                                                                                                           |
| GET        | `/api/v1/admin/business-content`                          | Admin                         | Read audited customer-facing business content, including promotional banner settings                                                                                                                     |
| PATCH      | `/api/v1/admin/business-content`                          | Admin                         | Update business content and promotional banner settings with an audited reason                                                                                                                           |
| POST       | `/api/v1/admin/business-content/broadcast`                | Admin                         | Create in-app notifications for all active buyers and enqueue the selected campaign channels                                                                                                             |
| GET        | `/api/v1/system/logs/{correlation_id}`                    | Super Admin (elevated)        | Reconstruct one request by correlation ID                                                                                                                                                                |

## Database Schema

### Portal tables (migrated via Alembic):

- **portal_users** – Buyer and admin business profiles linked to Better Auth identities, incl. business name and province/district/city/street billing address (migration 022)
- **portal_users lifecycle context** – canonical Buyer statuses plus current `status_reason` and `status_changed_at` (migration 030); business approval is independent of optional email verification
- **products** – Catalog items with SKU, category, price, stock, `show_stock_to_buyers`, images
- **order_item_adjustments** – Append-only per-line alteration snapshots, reasons, actors, and timestamps (migration 023)
- **orders** – Purchase orders with the enforced transition graph and versioned/revocable invoice metadata:
  `submitted → approved/rejected/cancelled`, `approved → processing/cancelled`,
  `processing → dispatched/cancelled`, and `dispatched → delivered`
- **order_items** – Line items with product/price snapshots; approved adjustments update quantity under append-only adjustment audit
- **order_status_history** – Append-only timeline of state transitions
- **idempotency_keys** – Order submission idempotency (24h TTL)
- **notifications** – In-app notifications per user
- **email_outbox** – Transactional email queue with retry (max 5 attempts)
- **sms_outbox** – Text.lk SMS delivery queue (invoice links, promo broadcasts; status/next-attempt/correlation tracking)
- **audit_events** – Append-only business audit trail
- **auth_audit_logs** – Security and authorization audit events
- **retention_snapshots** – Periodic buyer retention metrics (7/30/90-day)
- **stock_adjustments** – Manual/automatic stock change audit trail
- **system_settings** – Runtime-tunable configuration (buyer maintenance mode, inventory flag, outbox settings, promo banner keys)
- **staged_product_uploads** – Administrator-owned RustFS objects awaiting a successful product save
- **product_image_enhancements** / **product_image_jobs** – Gemini candidates, review state, retries, and processing metadata
- **product_categories** – Configurable product categories (ordering, visibility)
- **media_assets** – Centralized media library: uploaded images with metadata, alt text, enhancement state, and catalog usage tracking
- **media_asset_jobs** – Durable Gemini enhancement queue for media library assets (status, retry, approval)
- **communication_delivery_events** – Metadata-only, unique-key record of
  provider-accepted email/SMS delivery used for retry-safe communication totals

Canonical actor permissions and account/order/inventory/invoice side effects are
documented in [Business lifecycles](docs/BUSINESS_LIFECYCLES.md). All order
status writers—including shipment, reservation expiry, and Super Admin
override—use the Orders lifecycle service. The runtime `enable_inventory`
setting is resolved once per operation. Invoice revocation is authoritative in
PostgreSQL; a supervised worker retries archived cache-object deletion.

### Auth tables (managed by Better Auth):

- **auth_users** – Auth identities (email, password, verified status)
- **auth_sessions** – Browser sessions (7-day expiry, Admin email-OTP verification and Super Admin elevation timestamps)
- **auth_accounts** – Credential account links keyed by the Better Auth 1.7
  issuer/account ID identity (`local:credential`, linked auth-user ID)
- **auth_verifications** – Email verification tokens
- **auth_jwks** – EdDSA key pairs for JWT signing
- **auth_two_factor** – Legacy/compatibility TOTP enrollment data retained by the Better Auth plugin; not the current Admin or Super Admin login gate
- **auth_super_admin_challenges** – Session-bound Admin and Super Admin email-OTP challenge state (hash, expiry, attempts)

## Getting Started

### Prerequisites

- Docker and Docker Compose v2
- Node.js 24.19.0 and pnpm 12.1.0. pnpm is the repository package manager;
  it uses one shared workspace virtual store and a machine-level
  content-addressable cache while keeping workspace `node_modules` isolated
  through symlinks.
- Python 3.12+

`pnpm run auth:migrate` runs the repository-owned, fail-closed Better Auth 1.7
credential-account backfill before the version-matched `auth` CLI schema
migration. It refuses unexpected provider IDs, duplicate credential accounts,
or issuer/account-ID collisions instead of guessing identity ownership. The
Admin/Super Admin migration helper runs only after that schema migration
succeeds.

### 1. Configure environment

```bash
cp .env.example .env
```

Edit `.env` and set all required values. At minimum you need:

- `DB_PASSWORD` – PostgreSQL password
- `BETTER_AUTH_SECRET` – Auth-service encryption/signing secret
- `AUTH_BASE_URL` / `AUTH_JWT_ISSUER` – Public `https://api.${BASE_DOMAIN}` URL used by auth links and JWT validation in production
- `AUTH_JWKS_URL` – Internal Better Auth JWKS endpoint in local Compose; public API hostname in production
- `INTERNAL_MAIL_TOKEN` – FastAPI-to-auth-service mail token
- `MAIL_PROVIDER` – Selects the centralized mail transport (`usesend`, `resend`, or `smtp`); production uses `usesend`
- `RESEND_API_KEY` – Resend HTTPS API credential, stored only in deployment secrets when `MAIL_PROVIDER=resend`
- `USESEND_API_KEY` – UseSend gateway API credential, stored only in deployment secrets when `MAIL_PROVIDER=usesend`
- `USESEND_API_BASE_URL` – UseSend gateway API origin, defaulting to `https://mailserver.quadrate.lk/api/v1`
- `USESEND_FROM` – Approved Microsoft 365 mailbox or alias, defaulting to `mail@alphatradecentre.com`
- `SMTP_PASSWORD` – Fallback SMTP credential, required only by the SMTP transport (the current production Compose interpolation still expects it)
- `CORS_ORIGINS` – Comma-separated allowed origins
- `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` – Initial admin account

### 2. Start the development stack

```bash
docker compose up -d
```

This starts PostgreSQL, runs Alembic migrations, starts the FastAPI backend with hot-reload, starts RustFS for product image storage, and serves the frontend via Nginx on port **8080**.

### 3. Seed the database

```bash
docker compose --profile seed run --rm seed
```

Creates the admin account and (optionally) demo buyer data. Set `SEED_INCLUDE_DEMO_DATA=true` in `.env` to include sample products and a buyer account.

### 4. Access the application

| Service               | URL                                                       |
| --------------------- | --------------------------------------------------------- |
| Buyer Portal (Nginx)  | http://localhost:8080                                     |
| Admin Console (Nginx) | http://localhost:8080 (with Host header: admin.localhost) |
| Backend API           | http://localhost:8000                                     |
| API docs (Swagger)    | http://localhost:8000/docs                                |

### Observability stack

Start Grafana, Loki, and Vector for end-to-end request tracing across `backend`, `auth-service`, `nginx`, PostgreSQL, the background worker, and the health monitor. Vector includes `ckc-worker-1` and `alphatrade-health-monitor`; the production `pnpm start` workflow enables this profile automatically so the Super Admin live-log console remains available:

```bash
# local-only: Loki and Grafana bind to 127.0.0.1 on ports 3100 and 3001
docker compose --profile observability up -d
```

After startup, capture `x-correlation-id` from API responses (`x-request-id` alias is also accepted).

For one request trace, use:

```bash
curl -H "Authorization: Bearer <super-admin-jwt>" \
  "http://localhost:8000/api/v1/system/logs/<correlation_id>"
```

To search wider ranges from Super Admin, prefer the log proxy endpoints:

```bash
curl -H "Authorization: Bearer <super-admin-jwt>" \
  "http://localhost:8000/api/v1/super-admin/logs?service=alphatrade-app&level=error&q=correlation_id&limit=200"
```

AI agents can query Grafana/Loki directly when scripted:

```bash
# Query range helper in raw Loki:
curl "http://127.0.0.1:3100/loki/api/v1/query_range?query=%7Bservice%3D~%22alphatrade-(app%7Cauth%7Cnginx)%22%7D%20%7C~%20%22correlation_id%22&limit=200"
```

```bash
# Export matching rows for handoff
curl -H "Authorization: Bearer <super-admin-jwt>" \
  "http://localhost:8000/api/v1/super-admin/logs/export?service=alphatrade-app&format=csv" \
  -o system-logs.csv
```

Use Grafana UI for trend dashboards, and the API endpoints above for reproducible, machine-readable incident investigation. Production keeps both observability ports on loopback; use an SSH tunnel or the authenticated Super Admin APIs instead of exposing them publicly. Production Compose also requires an explicit `GRAFANA_ADMIN_PASSWORD`.

### Local frontend development

For faster iteration, run the Vite dev servers separately from the pnpm workspace (commands run from the repo root):

```bash
pnpm install

# Buyer portal (port 5173)
pnpm run dev:buyers-frontend   # → http://localhost:5173 (proxies /api to :8000)

# Admin console (port 5174)
pnpm run dev:admin-frontend    # → http://localhost:5174 (proxies /api to :8000)

# Super Admin portal (port 5175)
pnpm run dev:super-admin-frontend  # → http://localhost:5175 (proxies /api to :8000)
```

## Testing

Install the versioned JavaScript and Python test dependencies from a clean checkout:

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements-test.txt
```

Run `pnpm run test` for the fast unit, component, typecheck, and backend suite. The production gate commands are:

| Command                                      | Purpose                                                                                                                                                                                                          |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm run check:docs`                        | Validate every tracked Markdown file, links, documentation-index coverage, portable paths, and migration-head references                                                                                         |
| `pnpm run check:api-contract`                | Regenerate the shared OpenAPI client and fail if committed types drift                                                                                                                                           |
| `pnpm run check:agent`                       | Run fast agent safety checks, intentional lint-violation tests, syntax checks, and E2E TypeScript compilation                                                                                                    |
| `pnpm run check:phase`                       | Run the full modernization quality gate: formatting, ESLint, Ruff, Pyright, warning ratchet, workspace typechecks, docs, API contract, and localization checks                                                   |
| `pnpm run format:check`                      | Verify the repository-owned Prettier policy                                                                                                                                                                      |
| `pnpm run lint:ts` / `pnpm run lint:py`      | Run central TypeScript ESLint (with the canonical warning ratchet) and Python Ruff checks                                                                                                                        |
| `pnpm run typecheck:py`                      | Run the gradual repository Pyright profile                                                                                                                                                                       |
| `pnpm run test:integration`                  | Build an isolated PostgreSQL test stack, apply every Alembic migration, and run transactional/concurrency tests                                                                                                  |
| `pnpm run test:e2e`                          | Start PostgreSQL, Mailpit, Better Auth, and FastAPI test services and run all Playwright journeys                                                                                                                |
| `pnpm run test:e2e:blocking`                 | Run blocking smoke/regression Playwright journeys, excluding quarantine-tagged tests                                                                                                                             |
| `pnpm run test:e2e:critical:stability`       | Run fixed critical Admin/Buyer journeys for at least 10 isolated, consecutive no-retry iterations; a retry is never accepted as stability evidence                                                               |
| `pnpm run test:e2e:quarantine`               | Run quarantine-tagged Playwright tests as a warn-only diagnostic suite                                                                                                                                           |
| `pnpm run test:affected -- --base <git-ref>` | Print and optionally run conservative checks mapped from changed paths; this is advisory and never replaces `pnpm run test:ci`                                                                                   |
| `pnpm run check:quality-ratchet`             | Compare ESLint/Pyright warning category/file counts with the checked-in non-increasing baseline                                                                                                                  |
| `pnpm run test:coverage`                     | Enforce global service floors plus 80% executable changed-line coverage against `origin/main`                                                                                                                    |
| `pnpm run test:ci`                           | Run documentation checks, build, coverage, PostgreSQL integration, and the blocking Chromium browser gate                                                                                                        |
| `pnpm run test:operational`                  | Dump and restore the seeded PostgreSQL database into a fresh database and verify critical records                                                                                                                |
| `pnpm run diagnose -- --correlation-id <id>` | Print a read-only sanitized health, Compose, migration, entity, and focused-log diagnostic snapshot; trusted automation may use the production-only fixed-schema incident mode documented in `docs/DEBUGGING.md` |

Super Admin release checks are part of the same local gate. They cover the
seven-day elevated session, typed confirmations, last-operator concurrency
protection, atomic order overrides, batch session revocation, read-only and
redacted database inspection, filtered log/audit exports, password recovery,
and the Super Admin browser journey. Run `pnpm run test:ci` locally before
pushing; deploy only the exact commit that passed. Apply Alembic through the
current head, `045_image_queue_hardening`, before recreating the API service.
Migration 033 replaces the legacy product categories and moves existing
products without a supplied mapping into `GENERAL HOUSEHOLDS`.

The Docker-backed commands use only [`docker-compose.test.yml`](docker-compose.test.yml) under the fixed `alphatrade-test` project name and generate fresh database/service credentials for each run. PostgreSQL, Mailpit, and RustFS use disposable storage and test-only credentials. A deterministic failing Resend endpoint proves automatic SMTP fallback through Mailpit, and Gemini workers do not start. The isolated stack enables the temporary `OTP_TRACE_ENABLED` agent aid: Buyer, Admin, and Super Admin codes are emitted as structured `test_otp_trace` events in `test-auth` logs and may be read with `pnpm run test:otp -- <recipient> [purpose]`. For automation, set `OTP_TRACE_LOG_FILE` to a mounted file, or override `TEST_AUTH_COMPOSE_FILE` and `TEST_AUTH_CONTAINER_NAME` when reading compose logs. It also disables Better Auth's per-IP limiter because every browser reaches auth from one disposable Docker gateway. The auth service rejects OTP tracing or a disabled limiter when `ENVIRONMENT=production`; ordinary and production SMS diagnostics remain masked and never contain OTP values. Browser coverage includes administrator image upload through staged RustFS storage and buyer catalog rendering. On a host where Docker networking is unavailable, `TEST_DATABASE_URL` lets the integration suite use an already-isolated PostgreSQL database, while `TEST_DATABASE_PSQL_URL` enables the same local backup/restore drill. Browser diagnostics and service logs are retained under `.test-artifacts/` when a run fails, while the restore drill always writes its compact report there.

For AI/automation runs, set either:

```bash
E2E_AUTONOMOUS_OTP=true pnpm run test:e2e
```

to pull OTP values from structured `test_otp_trace` logs instead of Mailpit. This path is intended only for disposable test stacks and does not affect production behavior.

```bash
BUYER_URL="https://staging.example.com" \
ADMIN_URL="https://admin.staging.example.com" \
TEST_AUTH_URL="https://api-staging.example.com" \
TEST_APP_URL="https://api-staging.example.com/api" \
E2E_OTP_SOURCE=logs \
pnpm run test:e2e
```

Or use the dedicated scripts:

```bash
pnpm run test:e2e:agent
```

Equivalent to:

```bash
pnpm run test:e2e:logs-otp
```

to do the same with one command.

## Production Deployment

### 1. Configure production TLS

The live deployment uses a Cloudflare Tunnel and a Cloudflare Origin CA
certificate for `${BASE_DOMAIN}` and `*.${BASE_DOMAIN}`. Keep the
certificate and private key in the VPS-only `nginx/ssl/` mount; never commit
them. Issue or renew the certificate from the authenticated Cloudflare
dashboard, then rebuild/restart Nginx after replacing the files. See
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for the tunnel-aware runbook.

For a direct-origin deployment outside the current tunnel topology, the
repository also includes a Certbot profile:

```bash
docker compose --profile certificates run --rm certbot certonly \
  --webroot --webroot-path /var/www/certbot \
  -d your-domain.com --email ops@your-domain.com --agree-tos
```

Place certificates in `nginx/ssl/`:

```bash
cp nginx/letsencrypt/live/your-domain.com/fullchain.pem nginx/ssl/
cp nginx/letsencrypt/live/your-domain.com/privkey.pem nginx/ssl/
```

### 2. Start production stack

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

Production overrides:

- PostgreSQL port hidden from external access
- Backend runs with 4 Uvicorn workers via `fastapi run`
- Nginx builds all three SPA frontends in a multi-stage build and serves them with SSL
- RustFS provides S3-compatible object storage for product images via CDN
- All services set to `restart: always`
- Resource limits on all containers

### 3. Seed production data

```bash
docker compose --profile seed run --rm seed
```

## Nginx Features

The production Nginx configuration provides:

- **SSL termination** with TLS 1.2/1.3
- **HTTP/2** for multiplexed connections
- **Gzip compression** for text, CSS, JS, JSON, SVG, and fonts
- **Static asset caching** – 1 year for content-hashed `/assets/`, 1 hour for HTML
- **Multi-host routing** – buyer portal at `${BASE_DOMAIN}`/`www`, Admin Console at `admin.${BASE_DOMAIN}`, Super Admin portal at `superadmin.${BASE_DOMAIN}`, API/auth at `api.${BASE_DOMAIN}`, and CDN at `cdn.${BASE_DOMAIN}`
- **CDN proxy** – product images served from `cdn.${BASE_DOMAIN}` via RustFS (S3-compatible object storage) with 30-day image caching
- **API reverse proxy** with rate limiting (30 req/s, burst 50)
- **Security headers** – X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy
- **ACME challenge** serving for optional Certbot renewal; production edge routing uses Cloudflare Tunnel
- **Health check** endpoint at `/health`
- **Unknown host dropping** – returns 444 for unrecognized Host headers

## Authentication

Better Auth owns credentials and browser sessions. The shared package (`@alphatrade/shared`) provides the auth client, token manager, and API client that all three buyer, admin, and super-admin SPAs import. React keeps the Better Auth session in a secure HttpOnly cookie and requests a short-lived in-memory JWT for FastAPI calls. FastAPI validates the JWT through Better Auth JWKS, loads the current `portal_users` row, and enforces status, role, session verification/elevation, and ownership. Nginx sends `/api/auth/*` to the auth service and the broader `/api/*` namespace to FastAPI; production Compose builds set `VITE_API_URL=/api` so browser session/auth requests remain same-origin, while the direct `api.<VITE_BASE_DOMAIN>` host remains available for health, JWKS, and documented API operations.

Auth-service `/health` remains the compatibility process endpoint and
`/health/live` is process-only. Its internal `/health/ready` route performs
bounded database and session-schema probes, then exercises the pre-provisioned
EdDSA key through Better Auth sign/verify without creating users or sessions.
`auth:migrate` provisions that key at its explicit migration boundary so
recurring health checks remain read-only.

Buyer registration requires a successful Text.lk SMS delivery before the account is retained. The optional email receives the same code as a supplemental copy but cannot replace SMS. After the one-time mobile verification, normal buyer sign-in uses mobile number and password; an unverified sign-in returns to the OTP screen and requests a fresh code.

Admin access uses email/password followed by a required 6-digit **email OTP** bound to the current session. Successful verification stamps `mfaVerifiedAt`; the JWT represents that compatibility field as `mfa: true`, which satisfies FastAPI's existing Admin permission gate. Authenticator TOTP is not required by the current Admin Console flow.

Super Admin access uses email/password followed by a required six-digit email
OTP. Successful verification grants a seven-day elevated session for reads and
mutations. Privileged mutations still require a 10–500 character reason and the
endpoint-specific typed confirmation phrase. JWTs carry
`super_admin_elevated`, `super_admin_elevated_at`, and
`super_admin_elevated_until`; absent or expired elevation fails closed and the
SPA reopens OTP verification. Super Admin passwords can be recovered through
the verified-email, one-time reset-link flow, which revokes existing sessions.

After elevation, a Super Admin can open the Buyer dashboard/catalog and the
Admin Console from the cross-portal links in the shared browser session. This
support path is for reproducing and diagnosing issues: it is scoped to the
authenticated account, is not Buyer impersonation, and does not relax Buyer
ownership or Buyer-only write checks. The authenticated browser and AI-agent
procedure is documented in [`docs/PORTAL_ACCESS.md`](docs/PORTAL_ACCESS.md).

Email verification, password reset, Admin OTP, Super Admin OTP, account notices, and business outbox mail all use the centralized auth-service mail endpoint. Production selects the UseSend HTTPS gateway with `MAIL_PROVIDER=usesend` and retries through Resend when `MAIL_FALLBACK_PROVIDER=resend`; SMTP remains a configurable development/rollback transport. Buyer mobile verification, phone changes, and mobile password recovery use Text.lk SMS. Never commit any provider secret or expose it to the browser.

Desktop side panels are collapsible: the Buyer catalog filter rail, Admin
navigation rail, and Super Admin navigation rail persist their compact/expanded
preference locally. On mobile these controls return to drawer behavior with a
scrim, keyboard Escape support, localized accessible labels, and no horizontal
page overflow. Compact repeated actions use shared Lucide icons with tooltips;
save, submit, approval, rejection, archive, restore, and security actions keep
visible text labels.

Transactional mail uses 23 branded templates, each defined for English, Sinhala, and Tamil, with an embedded official ATC logo, responsive email-safe HTML, matching plain text, safe CTA fallbacks, and available account/order context such as reason, order reference, and status. UseSend, Resend, and SMTP use the same rendering pipeline. The set includes Admin alerts (`admin-order-submitted`, `admin-order-cancelled`), staff OTP (`admin-otp`, `super-admin-otp`, `mfa-reset`), all canonical Buyer account outcomes, operational notices (`feedback-notification`, `image-enhancement-ready`, `system-alert`), and promotional campaign templates (`promo-new-products`, `promo-promotional-offers`). Business SMS (invoice download links, promo broadcasts) is delivered through Text.lk via the durable `sms_outbox` queue.

The current Buyer UI adds segmented six-digit OTP entry, responsive catalog skeletons and row sizing, a profile/account menu, explicit cart removal and order-review confirmation, accessible spend-chart data, and actionable empty states. The Admin UI uses a shared branded authentication shell, a clearer responsive header, localized retention labels, and an explicit dashboard refresh action. These refinements are scoped so the Super Admin control-plane styling and established red/black/white theme remain intact.

Daily production observation and remediation follow [`docs/MAINTAINER_LOG_OPERATIONS.md`](docs/MAINTAINER_LOG_OPERATIONS.md). The scheduled 08:00 Asia/Colombo loop is non-interactive, starts with read-only health/log inspection, uses only pre-provisioned credentials, validates the smallest fix before deployment, and stops before mutation, commit, or push whenever credentials or checks are unavailable.

## Scripts

| Command                                                | Description                                                                                                                 |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `docker compose --profile seed run --rm seed`          | Seed database with admin + optional demo data                                                                               |
| `docker compose exec app alembic upgrade head`         | Run pending database migrations                                                                                             |
| `docker compose exec app alembic downgrade -1`         | Roll back the last migration                                                                                                |
| `pnpm run build`                                       | Build all services (three frontends, backend, auth-service)                                                                 |
| `pnpm run check:docs`                                  | Validate the complete tracked Markdown set and current migration-head ownership                                             |
| `pnpm run check:api-contract`                          | Verify generated TypeScript API types match `docs/openapi.json`                                                             |
| `pnpm run check:agent`                                 | Run fast agent safety, syntax, compile, and intentional tooling-violation checks                                            |
| `pnpm run check:phase`                                 | Run the full modernization quality gate before a phase is accepted                                                          |
| `pnpm run format:check`                                | Verify repository-owned Prettier formatting                                                                                 |
| `pnpm run lint:ts` / `pnpm run lint:py`                | Run central ESLint diagnostics with the canonical warning ratchet and Ruff lint checks                                      |
| `pnpm run typecheck:py`                                | Run the gradual Pyright profile                                                                                             |
| `pnpm run test`                                        | Run backend pytest, buyer/admin/super-admin frontend checks, and auth checks                                                |
| `pnpm run test:integration`                            | Run real-PostgreSQL migration, race, rollback, import, and Unicode tests                                                    |
| `pnpm run test:e2e`                                    | Run isolated cross-service authentication and Playwright journeys                                                           |
| `pnpm run test:e2e:blocking`                           | Run blocking smoke/regression Playwright journeys                                                                           |
| `pnpm run test:e2e:quarantine`                         | Run warn-only quarantine-tagged Playwright tests                                                                            |
| `pnpm run test:coverage`                               | Enforce service and changed-line coverage floors                                                                            |
| `pnpm run test:ci`                                     | Run the complete local release gate, including documentation checks                                                         |
| `pnpm run test:operational`                            | Execute the PostgreSQL backup/restore drill; exercises the test RustFS bucket and reference checks when Docker is available |
| `pnpm run storage:health`                              | Record root-disk and dedicated CI-cache health and send a transition/recovery alert when configured                         |
| `pnpm run storage:cleanup`                             | Run the guarded cleanup limited to the dedicated AlphaTrade CI Docker daemon and deployment source-backup retention         |
| `pnpm run backup:postgres`                             | Create an encrypted historical PostgreSQL archive and `rclone copy` it off-host (`scripts/backup-postgres-archive.sh`)      |
| `pnpm run backup:media`                                | Recent append-preserving RustFS → SharePoint copy (`--max-age 48h --no-traverse`)                                           |
| `pnpm run backup:media:reconcile`                      | Full append-preserving RustFS → SharePoint reconcile without an age filter                                                  |
| `pnpm run backup:verify`                               | One-way `rclone check --one-way --size-only` for the media bucket                                                           |
| `pnpm run backup:verify:media-references`              | Verify database image references resolve to objects in RustFS (`scripts/verify-media-references.py`)                        |
| `pnpm run backup:health`                               | Fail when required backup status files are stale (`scripts/check-backup-health.py`)                                         |
| `pnpm run build:buyers-frontend`                       | Build the buyer SPA through the pnpm workspace                                                                              |
| `pnpm run build:admin-frontend`                        | Build the Admin Console SPA through the pnpm workspace                                                                      |
| `pnpm run build:super-admin-frontend`                  | Build the Super Admin SPA through the pnpm workspace                                                                        |
| `pnpm run db:seed`                                     | Seed PostgreSQL via `scripts/seed-db.py`                                                                                    |
| `PYTHONPATH=backend python3 scripts/export_openapi.py` | Regenerate OpenAPI spec                                                                                                     |
| `python3 scripts/sync_media_assets.py`                 | Synchronize media library assets with RustFS storage                                                                        |

## Environment Variables

See [`.env.example`](.env.example) for the full list. Key variables:

| Variable                                                                                                  | Description                                                                                                                                                             | Default                                                                                                                             |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `ENVIRONMENT`                                                                                             | Runtime environment                                                                                                                                                     | `development`                                                                                                                       |
| `BASE_DOMAIN`                                                                                             | Base domain for all subdomains                                                                                                                                          | `localhost`                                                                                                                         |
| `PORTAL_DOMAIN`                                                                                           | Primary portal domain                                                                                                                                                   | `${BASE_DOMAIN}`                                                                                                                    |
| `DB_PASSWORD`                                                                                             | PostgreSQL password                                                                                                                                                     | `alphatrade` (dev)                                                                                                                  |
| `DATABASE_URL`                                                                                            | Async connection string                                                                                                                                                 | Auto-constructed                                                                                                                    |
| `DATABASE_POOL_TIMEOUT_SECONDS` / `DATABASE_CONNECT_TIMEOUT_SECONDS` / `DATABASE_COMMAND_TIMEOUT_SECONDS` | Bounded database acquisition, connection, and command deadlines                                                                                                         | `10` / `10` / `30`                                                                                                                  |
| `HEALTH_DATABASE_TIMEOUT_SECONDS` / `HEALTH_AUTH_TIMEOUT_SECONDS`                                         | Readiness-probe dependency deadlines                                                                                                                                    | `3` / `3`                                                                                                                           |
| `BETTER_AUTH_SECRET`                                                                                      | Better Auth secret                                                                                                                                                      | –                                                                                                                                   |
| `AUTH_BASE_URL`                                                                                           | Public auth/link URL                                                                                                                                                    | –                                                                                                                                   |
| `AUTH_JWKS_URL`                                                                                           | JWKS URL used by FastAPI                                                                                                                                                | Internal `http://auth-service:3000/api/auth/jwks` in local Compose; public `https://api.${BASE_DOMAIN}/api/auth/jwks` in production |
| `AUTH_JWT_ISSUER`                                                                                         | JWT `iss` claim                                                                                                                                                         | `https://api.${BASE_DOMAIN}`                                                                                                        |
| `AUTH_JWT_AUDIENCE`                                                                                       | JWT `aud` claim                                                                                                                                                         | `alpha-trade-fastapi`                                                                                                               |
| `AUTH_TRUSTED_ORIGINS`                                                                                    | Better Auth CORS/CSRF allow-list                                                                                                                                        | `http://localhost:5173,http://localhost:8080`                                                                                       |
| `AUTH_SERVICE_URL`                                                                                        | Internal auth-service URL                                                                                                                                               | `http://auth-service:3000`                                                                                                          |
| `INTERNAL_MAIL_TOKEN`                                                                                     | Internal mail API token                                                                                                                                                 | –                                                                                                                                   |
| `INTERNAL_AUTH_ADMIN_TOKEN`                                                                               | Internal auth-service admin token (session revocation, MFA reset, password reset)                                                                                       | –                                                                                                                                   |
| `MAIL_PROVIDER`                                                                                           | Centralized auth-service mail transport (`usesend`, `resend`, or `smtp`)                                                                                                | `smtp` in source defaults; production sets `usesend`                                                                                |
| `RESEND_API_KEY`                                                                                          | Resend HTTPS API secret, required when `MAIL_PROVIDER=resend`                                                                                                           | –                                                                                                                                   |
| `RESEND_API_BASE_URL`                                                                                     | Resend API origin                                                                                                                                                       | `https://api.resend.com`                                                                                                            |
| `USESEND_API_KEY`                                                                                         | UseSend API secret, required when `MAIL_PROVIDER=usesend`                                                                                                               | –                                                                                                                                   |
| `USESEND_API_BASE_URL`                                                                                    | UseSend API origin                                                                                                                                                      | `https://mailserver.quadrate.lk/api/v1`                                                                                             |
| `USESEND_FROM`                                                                                            | Approved Microsoft 365 mailbox or alias                                                                                                                                 | `mail@alphatradecentre.com`                                                                                                         |
| `MAIL_FALLBACK_PROVIDER`                                                                                  | Fallback transport (`disabled`, `smtp`, or `resend`)                                                                                                                    | `smtp`                                                                                                                              |
| `MAIL_REQUEST_TIMEOUT_MS`                                                                                 | Outbound mail API timeout                                                                                                                                               | `10000`                                                                                                                             |
| `SMTP_PASSWORD`                                                                                           | SMTP fallback secret, used only when `MAIL_PROVIDER=smtp`                                                                                                               | –                                                                                                                                   |
| `SMS_PROVIDER`                                                                                            | SMS transport (`textlk` or `disabled`)                                                                                                                                  | `disabled`                                                                                                                          |
| `TEXTLK_API_TOKEN` / `TEXTLK_SENDER_ID`                                                                   | Server-only Text.lk credential and approved sender ID                                                                                                                   | –                                                                                                                                   |
| `SMS_REQUEST_TIMEOUT_MS`                                                                                  | Text.lk request deadline                                                                                                                                                | `10000`                                                                                                                             |
| `CORS_ORIGINS`                                                                                            | Allowed CORS origins                                                                                                                                                    | `http://localhost:5173,http://localhost:8080`                                                                                       |
| `SEED_ADMIN_EMAIL`                                                                                        | Initial admin email                                                                                                                                                     | –                                                                                                                                   |
| `SEED_ADMIN_PASSWORD`                                                                                     | Initial admin password                                                                                                                                                  | –                                                                                                                                   |
| `SEED_INCLUDE_DEMO_DATA`                                                                                  | Seed demo products/buyers                                                                                                                                               | `false`                                                                                                                             |
| `SEED_SUPER_ADMIN_EMAIL`                                                                                  | Initial super admin email                                                                                                                                               | –                                                                                                                                   |
| `SEED_SUPER_ADMIN_PASSWORD`                                                                               | Initial super admin password                                                                                                                                            | –                                                                                                                                   |
| `SEED_SUPER_ADMIN_NAME`                                                                                   | Initial super admin display name                                                                                                                                        | `Super Administrator`                                                                                                               |
| `SEED_SUPER_ADMIN_BUSINESS`                                                                               | Initial super admin business name                                                                                                                                       | `ALPHA TRADE CENTRE`                                                                                                                |
| `VITE_API_URL`                                                                                            | Frontend API override; production defaults to same-origin `/api`, while the direct API host remains available for operations                                            | `/api`                                                                                                                              |
| `VITE_BASE_DOMAIN`                                                                                        | Frontend base domain for cross-portal links                                                                                                                             | `${BASE_DOMAIN}`                                                                                                                    |
| `RUSTFS_ACCESS_KEY`                                                                                       | RustFS S3 access key                                                                                                                                                    | `alphatrade`                                                                                                                        |
| `RUSTFS_SECRET_KEY`                                                                                       | RustFS S3 secret key                                                                                                                                                    | –                                                                                                                                   |
| `RUSTFS_BUCKET`                                                                                           | Object storage bucket name                                                                                                                                              | `products`                                                                                                                          |
| `FEEDBACK_STORAGE_BUCKET`                                                                                 | Private object-storage bucket for feedback artifacts; must differ from `RUSTFS_BUCKET`                                                                                  | `feedback-private`                                                                                                                  |
| `FEEDBACK_NOTIFICATION_EMAIL`                                                                             | Internal mailbox for feedback outbox notifications                                                                                                                      | –                                                                                                                                   |
| `FEEDBACK_DIAGNOSTICS_MAX_BYTES`                                                                          | Maximum canonical diagnostics payload                                                                                                                                   | `262144`                                                                                                                            |
| `FEEDBACK_ARTIFACT_ORPHAN_AGE_HOURS` / `FEEDBACK_ARTIFACT_CLEANUP_BATCH_SIZE`                             | Age threshold and bounded deletion batch for unreferenced feedback artifacts                                                                                            | `24` / `100`                                                                                                                        |
| `FEEDBACK_ARTIFACT_CLEANUP_INTERVAL_SECONDS`                                                              | Feedback artifact reconciliation interval                                                                                                                               | `3600`                                                                                                                              |
| `FEEDBACK_ARTIFACT_RETENTION_DAYS`                                                                        | Maximum private feedback artifact retention                                                                                                                             | `14`                                                                                                                                |
| `RUSTFS_ENDPOINT`                                                                                         | Internal S3 API URL                                                                                                                                                     | `http://rustfs:9000`                                                                                                                |
| `RUSTFS_PUBLIC_URL`                                                                                       | Public CDN base URL                                                                                                                                                     | `http://localhost:9000`                                                                                                             |
| `OBJECT_STORAGE_CONNECT_TIMEOUT_SECONDS` / `OBJECT_STORAGE_READ_TIMEOUT_SECONDS`                          | RustFS/S3 connection and response deadlines                                                                                                                             | `5` / `15`                                                                                                                          |
| `OBJECT_STORAGE_MAX_ATTEMPTS`                                                                             | Bounded storage SDK attempts                                                                                                                                            | `2`                                                                                                                                 |
| `INVOICE_SIGNING_SECRET`                                                                                  | Dedicated secret for seven-day public invoice tokens; production requires at least 32 characters                                                                        | –                                                                                                                                   |
| `GEMINI_API_KEY`                                                                                          | Server-only image enhancement credential                                                                                                                                | –                                                                                                                                   |
| `GEMINI_MODEL` / `GEMINI_ALLOWED_MODELS`                                                                  | Default and allowlisted image-editing models; cost-optimized default is `gemini-3.1-flash-lite-image`, with standard Flash retained only as an explicit rollback option | Flash Lite / Flash Lite + Flash                                                                                                     |
| `GEMINI_BATCH_ENABLED`                                                                                    | Use the discounted asynchronous Batch API for queued product and Media Gallery enhancements                                                                             | `true`                                                                                                                              |
| `GEMINI_BATCH_POLL_INTERVAL_SECONDS` / `GEMINI_BATCH_MAX_AGE_HOURS`                                       | Restart-safe provider-job polling cadence and terminal age guard                                                                                                        | `30` / `26`                                                                                                                         |
| `GEMINI_INPUT_MAX_DIMENSION` / `GEMINI_OUTPUT_SIZE`                                                       | Maximum provider input dimension and stored square WebP dimension; Flash Lite output is explicitly 1K                                                                   | `1024` / `1024`                                                                                                                     |
| `RELEASE_SHA` / `DEPLOYED_AT`                                                                             | Immutable release identity written by deployment automation                                                                                                             | `unknown` outside deployment                                                                                                        |
