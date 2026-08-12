# System Model — Evidence Index

Current-state architecture model for ALPHA TRADE CENTRE. Each claim maps to
code, config, docs, or runtime evidence. Confidence: high / medium / low /
unknown (per `architecture-evidence-model.md`).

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
| TOTP 2FA plugin | high | `auth-service/src/auth-factory.ts` twoFactor plugin |
| Backend verifies JWTs, maps `sub` → `portal_users.auth_user_id` | high | AGENTS.md; migration `002_production_auth.py` (unique `auth_user_id`); `backend/app/dependencies.py` auth deps |
| `/api/admin/**` requires admin role + MFA | high | AGENTS.md; `backend/app/routers/admin_orders.py`, `buyers.py` |
| Outbox email queue: app writes `email_outbox`, flusher drains → internal mail endpoint | high | `backend/app/services/outbox_service.py`; `backend/app/main.py` lifespan; `backend/app/routers/orders.py` (`queue_email`) |
| Auth-service sends verification/reset mail **directly** via nodemailer (NOT via outbox) | high | `auth-service/src/mailer.ts` (nodemailer → SMTP); `auth-service/src/auth.ts` imports `sendTemplateMail` |
| App mail path: `email_outbox` → flusher → `POST /internal/mail/send` (x-internal-mail-token) → auth-service nodemailer → SMTP | high | `backend/app/services/mail_service.py` (httpx → auth_service_url); `auth-service/src/server.ts` `/internal/mail/send` |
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

## D. Runtime & deployment

| Claim | Confidence | Evidence |
|---|---|---|
| Outbound-only Cloudflare Tunnel `ckc-portal` → 127.0.0.1:8081 | high | DEPLOYMENT.md; VPS-INFRASTRUCTURE.md |
| 6 public hostnames proxied (buyer, www, admin, superadmin, api, cdn) | high | DEPLOYMENT.md §1; VPS-INFRASTRUCTURE.md §3; Cloudflare zone records |
| SMTP = Office365 `mail@quadrate.lk` | high | DEPLOYMENT.md §2.3; `.env` on VPS |
| Nightly pg_dump → Neon | high | DEPLOYMENT.md §8; `scripts/backup-to-neon.sh` |
| l4l stack isolated (never routed/restarted) | high | DEPLOYMENT.md hard constraint |
| Origin cert covers the apex and wildcard production hosts | high | VPS `nginx/ssl/fullchain.pem`; Cloudflare Origin CA certificate verified in deployment checks |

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
