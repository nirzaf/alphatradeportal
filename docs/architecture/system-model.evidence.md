# System Model — Evidence Index

Current-state architecture model for ALPHA TRADE CENTRE. Each claim maps to
code, config, docs, or runtime evidence. Confidence: high / medium / low /
unknown (per `architecture-evidence-model.md`).

**Evidence refresh:** 2026-08-13. Historical TOTP/SMTP-only descriptions are
superseded by the rows below. The Better Auth two-factor plugin and table still
exist, but current staff authorization uses session-bound email OTP.

## A. Containers & routing

| Claim | Confidence | Evidence |
|---|---|---|
| nginx serves buyer SPA at `alphatradecentre.com` + `www` | high | `nginx/nginx.conf` server_name blocks; `nginx/snippets/static.conf` |
| nginx serves admin SPA at `admin.alphatradecentre.com` | high | `nginx/nginx.conf` server_name block; `nginx/snippets/admin-static.conf` |
| nginx serves super-admin SPA at `superadmin.alphatradecentre.com` | high | `nginx/nginx.conf` server_name block; `nginx/snippets/super-admin-static.conf` |
| `/api/auth/*` → auth-service :3000 | high | `nginx/snippets/api.conf` (`proxy_pass http://better_auth`) |
| `/api/*` → FastAPI :8000; `/health` → :8000/api/health/ready | high | `nginx/snippets/api.conf` |
| Rate limiting on `/api/` + `/api/auth/` | high | `nginx/snippets/api.conf` (`limit_req zone=api_limit`) |
| nginx listens on host 127.0.0.1:8081/8443 in production | high | `docker-compose.prod.yml` nginx ports override, DEPLOYMENT.md §1 |
| Auth-service: Better Auth 1.6 + Hono on :3000 | high | `auth-service/package.json`, `auth-service/src/server.ts`, `auth-service/src/auth-factory.ts` |
| App: FastAPI + Uvicorn :8000, SQLAlchemy async | high | `backend/Dockerfile`, `backend/app/main.py`, `backend/app/database.py` |
| Postgres 16 `alphatrade` single store | high | `docker-compose.yml` db service; DEPLOYMENT.md §1 |
| Migrations run as one-shots before app/auth | high | `docker-compose.yml` migrate + auth-migrate services; DEPLOYMENT.md §5.1 |
| Frontends built **inside** nginx image | high | `nginx/Dockerfile` (apps-build stage) — buyer, admin, and super-admin builds |

## B. Auth trust chain

| Claim | Confidence | Evidence |
|---|---|---|
| Better Auth owns identity tables (`auth_users`, `auth_sessions`, `auth_accounts`, `auth_jwks`, `auth_two_factor`) | high | `auth-service/src/auth-factory.ts` modelName/fields; migration `002_production_auth.py` |
| JWT EdDSA + JWKS, issuer/audience, 10-min expiry | high | `auth-service/src/auth-factory.ts` jwt plugin config |
| Better Auth TOTP plugin/schema remains available but is not the current staff gate | high | `auth-service/src/auth-factory.ts` plugin list; active OTP routes in `auth-service/src/app.ts` |
| Backend verifies JWTs, maps `sub` → `portal_users.auth_user_id` | high | AGENTS.md; migration `002_production_auth.py` (unique `auth_user_id`); `backend/app/dependencies.py` auth deps |
| Admin email OTP is bound to the current session and stamps `mfaVerifiedAt`; admin routes require the resulting JWT `mfa` claim | high | `auth-service/src/app.ts` admin OTP routes; `auth-factory.ts`; `backend/app/security/permissions.py` |
| Super Admin email OTP stamps `superAdminVerifiedAt` and grants 15-minute elevation; selected mutations require a five-minute-fresh elevation | high | `auth-service/src/app.ts`; `auth-factory.ts`; `backend/app/security/permissions.py` |
| Outbox email queue: app writes `email_outbox`, flusher drains → internal mail endpoint | high | `backend/app/services/outbox_service.py`; `backend/app/main.py` lifespan; `backend/app/routers/orders.py` (`queue_email`) |
| Auth-service sends verification/reset/staff OTP mail directly through `sendTemplateMail` (not the app outbox) | high | `auth-service/src/auth.ts`, `app.ts`, `mailer.ts` |
| Mail provider is selectable: Resend HTTPS API or STARTTLS SMTP fallback | high | `auth-service/src/config.ts` `MAIL_PROVIDER`; `mailer.ts` provider branches; Compose environment |
| App mail path: `email_outbox` → flusher → authenticated `/internal/mail/send` → selected Resend/SMTP provider | high | `backend/app/services/mail_service.py`; `auth-service/src/app.ts`; `auth-service/src/mailer.ts` |
| Buyer approve/reject mail: `send_business_mail` called **directly** from buyers router (not outbox-queued) | high | `backend/app/routers/buyers.py` (`send_business_mail` + status templates) |

## C. Business domain

| Claim | Confidence | Evidence |
|---|---|---|
| Buyer lifecycle statuses: `email_unverified`, `pending_approval`, `pending`, `active`, `suspended`, `disabled` | high | `backend/app/models/user.py` UserStatus |
| Roles: `buyer`, `admin`, `super_admin` | high | `backend/app/models/user.py` UserRole |
| Order transitions: submitted → approved/rejected; approved → processing/cancelled; processing → dispatched/cancelled; dispatched → delivered/cancelled | high | `backend/app/services/order_state.py` ORDER_TRANSITIONS |
| Reason required for reject/cancel | high | `order_state.py` REASON_REQUIRED + validate_transition |
| Order submission requires Idempotency-Key, 24h replay | high | AGENTS.md; `backend/app/models/order.py` IdempotencyKey; `backend/app/routers/orders.py` |
| Order history rows per transition | high | `OrderStatusHistory` model + `transition_order` |
| Stock reservation/deduction gated by `enable_inventory` | high | `order_state.py` `_apply_stock_effects` |
| Stock effects are optional in production; default is `enable_inventory=False` | medium | `backend/app/config.py` (default False); live VPS `.env` value not inspected |
| Notifications fan-out via outbox (order events) | high | `backend/app/models/notification.py`; `outbox_service.py` |
| Audit: `audit_events` + `auth_audit_logs` | high | models + `audit_service.py` |
| Admin approve/reject buyer via `PATCH /api/buyers/{id}/status` with reason | high | `backend/app/routers/buyers.py` (VALID_BUYER_STATUSES, REASON_REQUIRED_STATUSES) |
| Buyer approval/rejection mail sent directly (not queued) | high | `buyers.py` `send_business_mail` + status templates |
| Retention snapshots are **read** by portal KPIs but no writer/scheduler was found in inspected code | medium | `portal.py` reads `RetentionSnapshot`; no producer in services/main inspected |
| Catalog V2 uses cursor pagination and returns SKU plus ordered preferred image URLs | high | `backend/app/routers/products.py`; `backend/app/services/product_catalog.py` |
| Preferred catalog images choose approved enhancements and preserve original/legacy fallbacks | high | `backend/app/models/product.py` `preferred_image_urls`; `product_catalog.py` |
| Catalog search/sort indexes are migration head 011 and match the current query expression | high | `backend/app/migrations/versions/011_catalog_performance_indexes.py`; `product_catalog.py` |

## D. Runtime & deployment

| Claim | Confidence | Evidence |
|---|---|---|
| Outbound-only Cloudflare Tunnel `ckc-portal` → 127.0.0.1:8081 | high | DEPLOYMENT.md; VPS-INFRASTRUCTURE.md |
| 6 public hostnames proxied (buyer, www, admin, superadmin, api, cdn) | high | DEPLOYMENT.md §1; VPS-INFRASTRUCTURE.md §3; Cloudflare zone records |
| Outbound email is provider-selectable (`resend` HTTPS or `smtp` STARTTLS); credentials remain deployment secrets | high | `auth-service/src/config.ts`, `mailer.ts`; `docker-compose*.yml`; `.env.example` |
| Nightly pg_dump → Neon | high | DEPLOYMENT.md §8; `scripts/backup-to-neon.sh` |
| l4l stack isolated (never routed/restarted) | high | DEPLOYMENT.md hard constraint |
| Origin cert covers the apex and wildcard production hosts | high | VPS `nginx/ssl/fullchain.pem`; Cloudflare Origin CA certificate verified in deployment checks |
| `/api/health` and `/api/health/live` are liveness; `/api/health/ready` checks PostgreSQL and auth-service and returns 503 when unavailable | high | `backend/app/main.py` |
| Nginx `/health` and the app healthcheck use readiness | high | `nginx/snippets/api.conf`; `docker-compose.yml` |
| Loki and Grafana bind to `127.0.0.1:3100` and `127.0.0.1:3001`; production requires `GRAFANA_ADMIN_PASSWORD` | high | `docker-compose.yml`; `docker-compose.prod.yml` |
| Production unpublishes PostgreSQL and RustFS, but FastAPI currently inherits host port `8000:8000` from the base Compose file | high | `docker-compose.yml`; `docker-compose.prod.yml` (`db`/`rustfs` use `ports: !override []`, while `app` has no ports override) |
| Production deployment is manual; Woodpecker was removed and GitHub Actions is not the deployment mechanism | high | Current repository deployment configuration and operator policy |

## E. Assumptions (low confidence)

| Assumption | Why low | Validation |
|---|---|---|
| "Verification email → buyer returns → profile form" sequence | UI-flow inference; exact routing between auth and onboarding screens not traced end-to-end | Trace `AccountStatusScreen`/`ProfileSetupScreen` flows |
| Buyer notification surface (which events email vs in-app) | Only table + outbox evidence | Notifications router + templates |
| Suspension/disable triggers | Status enum only | users/buyers routers + tests |
| Retention snapshot cadence | Table + service exist; scheduler evidence not checked | retention service + cron |

## F. Known unknowns

- U1 buyer approval UI flow details (endpoint + mail confirmed; exact admin UI interaction still unverified) — validate admin-frontend buyer screens
- U2 outbox retry/backoff: partially resolved — `MAX_ATTEMPTS`, `retry_count`, `status=pending/failed` confirmed in `outbox_service.py`; delivery timing (15s interval, batch 20) in `config.py`
- U3 production `enable_inventory` value — default `False` in code; VPS `.env` not inspected
- U4 notification delivery surface (which events email vs in-app)
- U5 suspended/disabled buyer semantics (PATCH status exists with reason; side effects unverified)
- U6 retention snapshot **writer/cadence unknown** — `portal.py` reads `RetentionSnapshot` for KPIs, but no producer or scheduler was found in the inspected services/main code
