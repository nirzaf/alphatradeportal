# System Model — Evidence Index

Current-state architecture model for ALPHA TRADE CENTRE. Each claim maps to
code, config, docs, or runtime evidence. Confidence: high / medium / low /
unknown (per `architecture-evidence-model.md`).

**Evidence refresh:** 2026-08-19. Historical TOTP/SMTP-only
and PostgreSQL 16/migration 011-head descriptions are
superseded by the rows below. The Better Auth two-factor plugin and table still
exist, but current staff authorization uses session-bound email OTP.

## A. Containers & routing

| Claim | Confidence | Evidence |
|---|---|---|
| nginx serves buyer SPA at `${BASE_DOMAIN}` + `www.${BASE_DOMAIN}` | high | `nginx/nginx.conf` server_name blocks; `nginx/snippets/static.conf` |
| nginx serves admin SPA at `admin.${BASE_DOMAIN}` | high | `nginx/nginx.conf` server_name block; `nginx/snippets/admin-static.conf` |
| nginx serves super-admin SPA at `superadmin.${BASE_DOMAIN}` | high | `nginx/nginx.conf` server_name block; `nginx/snippets/super-admin-static.conf` |
| `/api/auth/*` → auth-service :3000 | high | `nginx/snippets/api.conf` (`proxy_pass http://better_auth`) |
| `/api/*` → FastAPI :8000; `/health` → :8000/api/health/ready | high | `nginx/snippets/api.conf` |
| Rate limiting on `/api/` + `/api/auth/` | high | `nginx/snippets/api.conf` (`limit_req zone=api_limit`) |
| nginx listens on host 127.0.0.1:8081/8443 in production | high | `docker-compose.prod.yml` nginx ports override, DEPLOYMENT.md §1 |
| Auth-service: Better Auth 1.6 + Hono on :3000 | high | `auth-service/package.json`, `auth-service/src/server.ts`, `auth-service/src/auth-factory.ts` |
| App: FastAPI + Uvicorn :8000, SQLAlchemy async | high | `backend/Dockerfile`, `backend/app/main.py`, `backend/app/platform/database/database.py` |
| PostgreSQL 18.4 `alphatrade` single store on the dedicated `pgdata18` volume | high | `docker-compose.yml` db image/volume; `docker-compose.prod.yml` production override |
| Migrations run as one-shots before app/auth | high | `docker-compose.yml` migrate + auth-migrate services; DEPLOYMENT.md §5.1 |
| Frontends built **inside** nginx image | high | `nginx/Dockerfile` (apps-build stage) — buyer, admin, and super-admin builds |
| Production PostgreSQL profile is sized for the current 4-vCPU VPS and uses worker-based async I/O, a 2 GB limit, tuned WAL/autovacuum, statement timing, and `pg_stat_statements` preload | high | `docker-compose.prod.yml` db command/resources |
| FastAPI production connection budget is four workers × (5 pool + 5 overflow) | high | `docker-compose.prod.yml` app environment/command |

## B. Auth trust chain

| Claim | Confidence | Evidence |
|---|---|---|
| Better Auth owns identity tables (`auth_users`, `auth_sessions`, `auth_accounts`, `auth_jwks`, `auth_two_factor`) | high | `auth-service/src/auth-factory.ts` modelName/fields; migration `002_production_auth.py` |
| JWT EdDSA + JWKS, issuer/audience, 10-min expiry | high | `auth-service/src/auth-factory.ts` jwt plugin config |
| Better Auth TOTP plugin/schema remains available but is not the current staff gate | high | `auth-service/src/auth-factory.ts` plugin list; active OTP routes in `auth-service/src/app.ts` |
| Backend verifies JWTs, maps `sub` → `portal_users.auth_user_id` | high | AGENTS.md; migration `002_production_auth.py` (unique `auth_user_id`); `backend/app/dependencies.py` auth deps |
| Admin email OTP is bound to the current session and stamps `mfaVerifiedAt`; admin routes require the resulting JWT `mfa` claim | high | `auth-service/src/app.ts` admin OTP routes; `auth-factory.ts`; `backend/app/modules/administration/permissions.py` |
| Super Admin email OTP stamps `superAdminVerifiedAt` and grants 15-minute elevation; selected mutations require a five-minute-fresh elevation | high | `auth-service/src/app.ts`; `auth-factory.ts`; `backend/app/modules/administration/permissions.py` |
| Outbox email queue: app writes `email_outbox`, worker drains → internal mail endpoint | high | `backend/app/modules/notifications/outbox.py`; `backend/app/worker.py`; `backend/app/modules/orders/router.py` (`queue_email`) |
| Auth-service sends verification/reset/staff OTP mail directly through `sendTemplateMail` (not the app outbox) | high | `auth-service/src/auth.ts`, `app.ts`, `mailer.ts` |
| Mail provider is selectable: Resend HTTPS API or STARTTLS SMTP fallback | high | `auth-service/src/config.ts` `MAIL_PROVIDER`; `mailer.ts` provider branches; Compose environment |
| App mail path: `email_outbox` → flusher → authenticated `/internal/mail/send` → selected Resend/SMTP provider | high | `backend/app/platform/email/service.py`; `auth-service/src/app.ts`; `auth-service/src/mailer.ts` |
| Buyer approve/reject mail: `send_business_mail` called **directly** from buyers router (not outbox-queued) | high | `backend/app/modules/buyers/admin_router.py` (`send_business_mail` + status templates) |

## C. Business domain

| Claim | Confidence | Evidence |
|---|---|---|
| Buyer lifecycle statuses: `email_unverified`, `pending_approval`, `pending`, `active`, `suspended`, `disabled` | high | `backend/app/modules/buyers/models.py` UserStatus |
| Roles: `buyer`, `admin`, `super_admin` | high | `backend/app/modules/buyers/models.py` UserRole |
| Order transitions: submitted → approved/rejected; approved → processing/cancelled; processing → dispatched/cancelled; dispatched → delivered/cancelled | high | `backend/app/modules/orders/state_machine.py` ORDER_TRANSITIONS |
| Reason required for reject/cancel | high | `order_state.py` REASON_REQUIRED + validate_transition |
| Order submission requires Idempotency-Key, 24h replay | high | AGENTS.md; `backend/app/modules/orders/models.py` IdempotencyKey; `backend/app/modules/orders/router.py` |
| Order history rows per transition | high | `OrderStatusHistory` model + `transition_order` |
| Stock reservation/deduction gated by `enable_inventory` | high | `order_state.py` `_apply_stock_effects` |
| Stock effects are optional in production; default is `enable_inventory=False` | medium | `backend/app/platform/settings/config.py` (default False); live VPS `.env` value not inspected |
| Notifications fan-out via outbox (order events) | high | `backend/app/modules/notifications/models.py`; `outbox_service.py` |
| Audit: `audit_events` + `auth_audit_logs` | high | models + `audit_service.py` |
| Admin approve/reject buyer via `PATCH /api/buyers/{id}/status` with reason | high | `backend/app/modules/buyers/admin_router.py` (VALID_BUYER_STATUSES, REASON_REQUIRED_STATUSES) |
| Buyer approval/rejection mail sent directly (not queued) | high | `buyers.py` `send_business_mail` + status templates |
| Retention snapshots are **read** by portal KPIs but no writer/scheduler was found in inspected code | medium | `portal.py` reads `RetentionSnapshot`; no producer in modules/main inspected |
| Catalog V2 uses cursor pagination and returns SKU plus ordered preferred image URLs | high | `backend/app/modules/catalog/products_router.py`; `backend/app/modules/catalog/service.py` |
| Preferred catalog images choose approved enhancements and preserve original/legacy fallbacks | high | `backend/app/modules/catalog/models.py` `preferred_image_urls`; `product_catalog.py` |
| Catalog search/sort indexes are defined by migration 011 and match the current query expression | high | `backend/app/migrations/versions/011_catalog_performance_indexes.py`; `product_catalog.py` |
| Migration 015 adds outbox correlation fields after product optimistic locking; migration 014 owns optimistic edits, migration 013 owns staged uploads, migration 012 enables `pg_stat_statements`, migration 011 remains the catalog-index migration, migrations 016–022 add editable description, outbox processing state, retry scheduling, identity normalization, media library, invoices/SMS outbox, and buyer billing address, migration 023 adds buyer stock visibility, order-item adjustment auditing, and pg_trgm search, and migration 024 adds the provider-accepted communication ledger; the chain now ends at `024_communication_ledger` | high | `backend/app/migrations/versions/024_communication_ledger.py` plus the preceding migration chain |
| Super Admin cockpit is a protected bounded reporting read model; provider-accepted communication totals use a unique-key metadata-only ledger | high | `backend/app/modules/reporting/cockpit_router.py`, `cockpit_service.py`, `backend/app/modules/notifications/models.py`, `auth-service/src/communication-metrics.ts` |
| Super Admin database inspection exposes only registered entities/fields and allowed search/filter/sort operations | high | `backend/app/modules/administration/database_inspector.py` `ENTITY_REGISTRY`; `backend/app/modules/administration/router.py` database endpoints |
| Database inspection is read-only, statement-timeout bounded, paginated, redacted/truncated, and audited | high | `database_inspector.py` transaction/value handling; `super_admin.py` validation and `super_admin_database_*` audit events |
| Super Admin database actions route to existing authorized workflows rather than editing records directly | high | `EntityDefinition.actions`; `super-admin-frontend/src/components/DatabasePanel.tsx` |

## D. Runtime & deployment

| Claim | Confidence | Evidence |
|---|---|---|
| Outbound-only Cloudflare Tunnel `ckc-portal` → 127.0.0.1:8081 | high | DEPLOYMENT.md; VPS-INFRASTRUCTURE.md |
| 6 public hostnames proxied (buyer, www, admin, superadmin, api, cdn) | high | DEPLOYMENT.md §1; VPS-INFRASTRUCTURE.md §3; Cloudflare zone records |
| Outbound email is provider-selectable (`resend` HTTPS or `smtp` STARTTLS); credentials remain deployment secrets | high | `auth-service/src/config.ts`, `mailer.ts`; `docker-compose*.yml`; `.env.example` |
| pg_dump every 2 hours → Neon (email audit report per run) | high | DEPLOYMENT.md §8; `scripts/backup-to-neon.sh` |
| l4l stack isolated (never routed/restarted) | high | DEPLOYMENT.md hard constraint |
| Origin cert covers the apex and wildcard production hosts | high | VPS `nginx/ssl/fullchain.pem`; Cloudflare Origin CA certificate verified in deployment checks |
| `/api/health` and `/api/health/live` are liveness; `/api/health/ready` checks PostgreSQL and auth-service and returns 503 when unavailable | high | `backend/app/main.py` |
| Nginx `/health` and the app healthcheck use readiness | high | `nginx/snippets/api.conf`; `docker-compose.yml` |
| Loki and Grafana bind to `127.0.0.1:3100` and `127.0.0.1:3001`; production requires `GRAFANA_ADMIN_PASSWORD` | high | `docker-compose.yml`; `docker-compose.prod.yml` |
| Loki startup initializes persistent volume ownership, enables WAL and configurable 14-day retention; Vector stores checkpoints in `vector-state` | high | `docker-compose.yml` `loki-init`/volumes; `observability/loki/loki-config.yaml`; `observability/vector/vector.toml` |
| Vector ingests only app/auth/nginx/database container logs and enriches JSON with service, level, stream, and correlation metadata | high | `observability/vector/vector.toml` |
| Super Admin logs discover sources and provide bounded/redacted service/level/text/time queries, cursor polling, correlation traces, and CSV/JSON export without accepting raw LogQL | high | `backend/app/modules/administration/router.py`; `super-admin-frontend/src/components/LogsPanel.tsx` |
| Operator-initiated database/log queries and exports write audit records; five-second cursor polls do not recursively audit every refresh | high | `backend/app/modules/administration/router.py` `_audit_endpoint_query`, database/log endpoints |
| Daily maintenance is specified as a non-interactive, fail-safe runbook; no repository-hosted deployment scheduler is introduced | high | `docs/MAINTAINER_LOG_OPERATIONS.md`; current deployment policy |
| Production unpublishes PostgreSQL and RustFS, but FastAPI currently inherits host port `8000:8000` from the base Compose file | high | `docker-compose.yml`; `docker-compose.prod.yml` (`db`/`rustfs` use `ports: !override []`, while `app` has no ports override) |
| Production deployment is manual; Woodpecker was removed and GitHub Actions is not the deployment mechanism | high | Current repository deployment configuration and operator policy |

## E. Assumptions (low confidence)

| Assumption | Why low | Validation |
|---|---|---|
| "Verification email → buyer returns → profile form" sequence | UI-flow inference; exact routing between auth and onboarding screens not traced end-to-end | Trace `AccountStatusScreen`/`ProfileSetupScreen` flows |
| Buyer notification surface (which events email vs in-app) | Only table + outbox evidence | Notifications router + templates |
| Suspension/disable triggers | Status enum only | users/buyers routers + tests |
| Retention snapshot cadence | Table + service exist; scheduler evidence not checked | retention service + cron |
| Production tuning benefit | Configuration and instrumentation exist, but workload improvement is a runtime claim | Review `pg_stat_statements`, I/O timing, connections, WAL/checkpoint, and slow-query evidence |

## F. Known unknowns

- U1 buyer approval UI flow details (endpoint + mail confirmed; exact admin UI interaction still unverified) — validate admin-frontend buyer screens
- U2 outbox retry/backoff: partially resolved — `MAX_ATTEMPTS`, `retry_count`, `status=pending/failed` confirmed in `outbox_service.py`; delivery timing (15s interval, batch 20) in `config.py`
- U3 production `enable_inventory` value — default `False` in code; VPS `.env` not inspected
- U4 notification delivery surface (which events email vs in-app)
- U5 suspended/disabled buyer semantics (PATCH status exists with reason; side effects unverified)
- U6 retention snapshot **writer/cadence unknown** — `portal.py` reads `RetentionSnapshot` for KPIs, but no producer or scheduler was found in the inspected modules/main code
- U7 PostgreSQL 18.4 tuning effectiveness — runtime settings and
  `pg_stat_statements` are present; representative production measurements have
  not been captured in this source-only refresh
