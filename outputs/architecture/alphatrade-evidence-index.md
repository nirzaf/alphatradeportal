# AlphaTrade Architecture – Evidence Index

**Date:** 2026-09-04  
**Confidence policy:** high = direct code/config/doc evidence; medium = partial signals; low = inferred

---

## Node Evidence

| Node ID                  | Label             | Type      | Confidence | Source References                                               |
| ------------------------ | ----------------- | --------- | ---------- | --------------------------------------------------------------- |
| actor.buyer              | Buyer             | actor     | high       | `docs/PROJECT_FEATURES.md` §4, `README.md` Authentication       |
| actor.admin              | Admin             | actor     | high       | `docs/PROJECT_FEATURES.md` §4                                   |
| actor.super-admin        | Super Admin       | actor     | high       | `docs/PROJECT_FEATURES.md` §4                                   |
| actor.worker             | System Worker     | actor     | high       | `AGENTS.md` Architecture Notes, `backend/app/worker.py`         |
| container.buyer-fe       | Buyer Portal SPA  | container | high       | `buyers-frontend/src/main.tsx`, `pnpm-workspace.yaml`           |
| container.admin-fe       | Admin Console SPA | container | high       | `admin-frontend/src/main.tsx`, `pnpm-workspace.yaml`            |
| container.super-admin-fe | Super Admin SPA   | container | high       | `super-admin-frontend/src/main.tsx`, `pnpm-workspace.yaml`      |
| container.shared         | Shared Package    | container | high       | `packages/shared/src/index.ts`, `pnpm-workspace.yaml`           |
| container.nginx          | Nginx             | container | high       | `nginx/nginx.conf`, `docker-compose.yml`                        |
| container.auth           | Auth Service      | container | high       | `auth-service/src/server.ts`, `docker-compose.yml`              |
| container.api            | Backend API       | container | high       | `backend/app/main.py`, `docker-compose.yml`                     |
| container.db             | PostgreSQL        | container | high       | `docker-compose.yml` (postgres:18.4-alpine)                     |
| container.rustfs         | RustFS            | container | high       | `docker-compose.yml` (rustfs/rustfs pinned digest)              |
| container.worker         | Background Worker | container | high       | `backend/app/worker.py`, `docker-compose.yml`                   |
| container.loki           | Loki              | container | high       | `observability/loki/`, `docker-compose.yml`                     |
| container.grafana        | Grafana           | container | high       | `observability/grafana/`, `docker-compose.yml`                  |
| container.vector         | Vector            | container | high       | `observability/vector/`, `docker-compose.yml`                   |
| module.buyers            | buyers/           | module    | high       | `backend/app/modules/buyers/lifecycle.py`                       |
| module.orders            | orders/           | module    | high       | `backend/app/modules/orders/state_machine.py`, `lifecycle.py`   |
| module.catalog           | catalog/          | module    | high       | `backend/app/modules/catalog/`                                  |
| module.inventory         | inventory/        | module    | high       | `backend/app/modules/inventory/`, `AGENTS.md` feature-flag note |
| module.notifications     | notifications/    | module    | high       | `backend/app/modules/notifications/outbox.py`                   |
| module.media             | media/            | module    | high       | `backend/app/modules/media/`                                    |
| module.analytics         | analytics/        | module    | high       | `backend/app/modules/analytics/`                                |
| module.feedback          | feedback/         | module    | high       | `backend/app/modules/feedback/`                                 |
| module.administration    | administration/   | module    | high       | `backend/app/modules/administration/runtime_settings.py`        |
| module.reporting         | reporting/        | module    | high       | `backend/app/modules/reporting/cockpit_router.py`               |
| platform.auth            | auth/             | platform  | high       | `backend/app/platform/auth/`                                    |
| platform.database        | database/         | platform  | high       | `backend/app/platform/database/`                                |
| platform.settings        | settings/         | platform  | high       | `backend/app/platform/settings/config.py`, `runtime_values.py`  |
| platform.email           | email/            | platform  | high       | `backend/app/platform/email/service.py`                         |
| platform.sms             | sms/              | platform  | high       | `backend/app/platform/sms/`                                     |
| platform.storage         | storage/          | platform  | high       | `backend/app/platform/storage/` (boto3)                         |
| platform.cache           | cache/            | platform  | high       | `backend/app/platform/cache/`                                   |
| platform.observability   | observability/    | platform  | high       | `backend/app/platform/observability/`                           |
| platform.http            | http/             | platform  | high       | `backend/app/platform/http/`                                    |
| platform.concurrency     | concurrency/      | platform  | high       | `backend/app/platform/concurrency/`                             |
| ext.usesend              | UseSend API       | external  | high       | `docker-compose.yml`, `.env.example`                            |
| ext.resend               | Resend            | external  | high       | `docker-compose.yml`, `.env.example`                            |
| ext.textlk               | Text.lk           | external  | high       | `docker-compose.yml`, `.env.example`                            |
| ext.cloudflare           | Cloudflare        | external  | high       | `docs/DEPLOYMENT.md`, `README.md`                               |
| ext.gemini               | Google Gemini     | external  | high       | `docker-compose.yml`, `AGENTS.md`                               |
| ext.azure-mai            | Azure MAI         | external  | high       | `docker-compose.yml`                                            |

---

## Edge Evidence (selected)

| From   | To        | Type         | Protocol    | Confidence | Source                                                                  |
| ------ | --------- | ------------ | ----------- | ---------- | ----------------------------------------------------------------------- |
| nginx  | auth      | calls        | HTTP        | high       | `nginx/nginx.conf` — `/api/auth/*` → auth-service:3000                  |
| nginx  | api       | calls        | HTTP        | high       | `nginx/nginx.conf` — `/api/*` → app:8000                                |
| nginx  | rustfs    | calls        | HTTP        | high       | `nginx/nginx.conf` — `cdn.*` → rustfs:9000                              |
| api    | db        | reads/writes | SQL (async) | high       | `backend/app/platform/database/`, async SQLAlchemy                      |
| auth   | db        | reads/writes | SQL         | high       | `auth-service/` — Better Auth tables                                    |
| worker | db        | reads/writes | SQL (async) | high       | `backend/app/worker.py`                                                 |
| worker | rustfs    | reads/writes | S3          | high       | `backend/app/platform/storage/`                                         |
| api    | auth      | calls        | HTTP        | high       | JWKS verification, `/internal/mail/send`                                |
| auth   | usesend   | calls        | HTTPS       | high       | `auth-service/src/mailer.ts`, `MAIL_PROVIDER=usesend`                   |
| auth   | resend    | calls        | HTTPS       | high       | `auth-service/src/mailer.ts`, fallback                                  |
| auth   | textlk    | calls        | HTTPS       | high       | `auth-service/src/sms.ts`                                               |
| api    | gemini    | calls        | HTTPS       | high       | `backend/app/modules/media/`                                            |
| buyers | orders    | depends-on   | in-process  | medium     | Both share lifecycle patterns; orders delegate to buyers lifecycle      |
| orders | inventory | depends-on   | in-process  | high       | `AGENTS.md` — stock checks/reservations when `enable_inventory` is true |

---

## Assumptions & Unknowns

| Area                                    | Status                                                                                                                   | Validation Step                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| Worker loop-to-group partitioning       | 11 loops across 3 `WORKER_GROUP` values documented in `AGENTS.md`; exact mapping not fully enumerated in a single source | Read `backend/app/worker.py` loop registration          |
| Inventory module runtime behavior       | Feature-flagged; default disabled                                                                                        | Check `backend/app/platform/settings/runtime_values.py` |
| Super Admin cross-portal support access | Documented as scoped read-only, not Buyer impersonation                                                                  | Verified in `docs/PORTAL_ACCESS.md`                     |
