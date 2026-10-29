# AlphaTrade Buyers Portal – Architecture Understanding

**Date:** 2026-09-04  
**Skills used:** `system-modeler` + `c4model` + `graphviz` + `flow-visualizer`  
**Evidence sources:** `README.md`, `AGENTS.md`, `docker-compose.yml`, `pnpm-workspace.yaml`, `docs/PROJECT_FEATURES.md`, `docs/BUSINESS_LIFECYCLES.md`, backend module structure

---

## 1. System Overview

AlphaTrade Buyers Portal is a **B2B wholesale ordering platform** for the Sri Lankan market. It allows approved wholesale buyers to browse a trade catalog, place orders, and track order history in three languages (English, Sinhala, Tamil). Distributor staff use a single console to approve buyers, manage the catalog, and process orders end to end.

**Non-goals:** marketplace multi-vendor selling, in-app payments, native mobile apps.

---

## 2. Business Actors

| Actor             | Role                                                                                                                                         | Evidence                       |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| **Buyer**         | Wholesale buyer; phone-first registration, browses catalog, places orders, tracks history                                                    | `docs/PROJECT_FEATURES.md` §4  |
| **Admin**         | Distributor staff; approves buyers, manages catalog, processes/fulfils orders; requires email OTP                                            | `docs/PROJECT_FEATURES.md` §4  |
| **Super Admin**   | Elevated operator; user management, system oversight, support access to Buyer dashboard; requires email OTP elevation + step-up confirmation | `docs/PROJECT_FEATURES.md` §4  |
| **System Worker** | Background async supervisor; drains outboxes, runs image jobs, expires reservations, retention cleanup                                       | `AGENTS.md` Architecture Notes |

---

## 3. Container Architecture (L2)

The system is a **multi-service Docker Compose monorepo** sharing one PostgreSQL database.

```
Internet → Cloudflare Tunnel → Nginx (SSL, HTTP/2, static caching)
                                    │
                  ┌─────────────────┼─────────────────────┐
                  │                 │                     │
          ${BASE_DOMAIN}    admin.${BASE}       superadmin.${BASE}
          Buyer SPA           Admin SPA           Super Admin SPA
                  │                 │                     │
                  └─────────────────┴─────────────────────┘
                                    │
                          api.${BASE_DOMAIN}
                      ┌─────────────┴──────────────┐
                      │                            │
               /api/auth/*                    /api/*
               Auth Service :3000          FastAPI :8000
               (Better Auth + Hono)        (Python/Uvicorn)
                      │                            │
                      └────────────┬───────────────┘
                                   │
                          PostgreSQL :5432
                                   │
                          Background Worker
                          (11 supervised loops)
```

### Container Inventory

| Container         | Technology           | Purpose                                                        | Evidence                 |
| ----------------- | -------------------- | -------------------------------------------------------------- | ------------------------ |
| Buyer Portal SPA  | React 19 + Vite 6    | Catalog, cart, orders, dashboard                               | `buyers-frontend/`       |
| Admin Console SPA | React 19 + Vite 6    | Order management, buyer approval, catalog, KPIs                | `admin-frontend/`        |
| Super Admin SPA   | React 19 + Vite 6    | Cockpit, user mgmt, audit, health, logs                        | `super-admin-frontend/`  |
| Shared Package    | TypeScript           | Auth client, API client, i18n, types, common UI                | `packages/shared/`       |
| Nginx             | Nginx 1.27 Alpine    | SSL termination, static serving, API proxy, CDN proxy          | `nginx/`                 |
| Auth Service      | Better Auth + Hono   | Credentials, sessions, JWT/JWKS, email OTP, centralized mailer | `auth-service/`          |
| Backend API       | FastAPI + Uvicorn    | REST API, authorization, business logic, SSE notifications     | `backend/app/`           |
| PostgreSQL        | PostgreSQL 18.4      | Primary data store; portal + auth tables                       | `docker-compose.yml`     |
| RustFS            | RustFS 1.0.0-beta.12 | S3-compatible product image storage                            | `docker-compose.yml`     |
| Background Worker | Python async         | 11 supervised loops across 3 worker groups                     | `backend/app/worker.py`  |
| Loki              | Grafana Loki 3.1     | Log aggregation                                                | `observability/loki/`    |
| Grafana           | Grafana 11.2         | Dashboards and log exploration                                 | `observability/grafana/` |
| Vector            | Vector 0.42          | Log shipping from Docker to Loki                               | `observability/vector/`  |

---

## 4. Backend Module Architecture (L3)

The FastAPI backend follows a **two-layer architecture**:

- **`app/modules/<domain>/`** — 9 feature packages with domain-specific business logic
- **`app/platform/`** — 10 cross-cutting infrastructure packages

### Feature Modules

| Module            | Responsibility                                                       | Key Files                          |
| ----------------- | -------------------------------------------------------------------- | ---------------------------------- |
| `buyers/`         | Buyer lifecycle (onboarding, status transitions, session revocation) | `lifecycle.py`                     |
| `orders/`         | Order state machine, lifecycle, idempotency, invoice hooks           | `state_machine.py`, `lifecycle.py` |
| `catalog/`        | Products, categories, search, facets                                 | —                                  |
| `inventory/`      | Stock checks, reservations (feature-flagged via `enable_inventory`)  | —                                  |
| `notifications/`  | Notification outbox, SSE stream                                      | `outbox.py`                        |
| `media/`          | Image enhancement (Gemini/MAI), upload jobs                          | —                                  |
| `analytics/`      | Catalog analytics, retention cleanup                                 | —                                  |
| `feedback/`       | Buyer/Admin feedback screenshots, artifact cleanup                   | —                                  |
| `administration/` | Runtime settings, audit events                                       | `runtime_settings.py`              |
| `reporting/`      | Super Admin cockpit read model (Overview)                            | `cockpit_router.py`                |

### Platform Layer

| Package          | Responsibility                                                   |
| ---------------- | ---------------------------------------------------------------- |
| `auth/`          | JWT verification (EdDSA via JWKS), role guards, session checks   |
| `database/`      | Async SQLAlchemy 2.0, connection pool                            |
| `settings/`      | Static config + runtime value resolution                         |
| `email/`         | Centralized mail delivery via auth-service `/internal/mail/send` |
| `sms/`           | SMS via `sms_outbox` → Text.lk                                   |
| `storage/`       | boto3/RustFS S3 operations                                       |
| `cache/`         | Invoice cache rendering/cleanup                                  |
| `observability/` | Correlation ID, structured logging                               |
| `http/`          | Middleware, CORS, error handling                                 |
| `concurrency/`   | Row locking, idempotency keys                                    |

---

## 5. Key Business Lifecycles

### 5.1 Order State Machine

```
submitted ──→ approved ──→ processing ──→ dispatched ──→ delivered
    │              │              │
    ├──→ rejected  ├──→ cancelled ├──→ cancelled
    │              │
    └──→ cancelled └──→ (Super Admin: approved ↔ rejected exception)
```

Terminal states: `rejected`, `cancelled`, `delivered`. No cancellation after dispatch.

**Evidence:** `docs/BUSINESS_LIFECYCLES.md` §6, `backend/app/modules/orders/state_machine.py`

### 5.2 Buyer Business Account Lifecycle

Canonical statuses: `active`, `disabled`, `email_unverified`, `pending`, `pending_approval`, `rejected`, `suspended`.

Restrictive states persist `status_reason`; transition to `active` clears it. After restrictive transitions, Better Auth sessions are revoked as defense in depth.

**Evidence:** `docs/BUSINESS_LIFECYCLES.md` §3, `backend/app/modules/buyers/lifecycle.py`

---

## 6. Authentication & Authorization Flow

```
Browser → Better Auth (auth-service:3000)
              │
              ├── Email/password + session cookie (HttpOnly)
              ├── Buyer: phone OTP (Text.lk SMS)
              ├── Admin: email OTP (6-digit, session-bound)
              └── Super Admin: email OTP + 7-day elevation
              │
              └── Issues EdDSA JWT (JWKS at /api/auth/jwks)
                        │
                        ▼
              FastAPI verifies JWT via JWKS
              → require_role(...) + require_active_user
              → Maps sub → portal_users row
```

**Evidence:** `README.md` Authentication section, `AGENTS.md` Architecture Notes

---

## 7. External Integrations

| Integration   | Purpose                                    | Protocol | Confidence               |
| ------------- | ------------------------------------------ | -------- | ------------------------ |
| UseSend API   | Primary transactional email                | HTTPS    | High (production config) |
| Resend        | Fallback email                             | HTTPS    | High (fallback config)   |
| Text.lk       | SMS (buyer OTP, invoice links, broadcasts) | HTTPS    | High                     |
| Cloudflare    | CDN, DDoS, Tunnel                          | HTTPS    | High (production)        |
| Google Gemini | Product image enhancement                  | HTTPS    | High                     |
| Azure MAI     | Alternative image editing                  | HTTPS    | High                     |
| RustFS        | S3-compatible object storage               | S3       | High                     |

---

## 8. Data Model Summary

### Portal Tables (FastAPI/Alembic owned)

`portal_users`, `products`, `product_categories`, `orders`, `order_items`, `order_item_adjustments`, `order_status_history`, `idempotency_keys`, `notifications`, `email_outbox`, `sms_outbox`, `audit_events`, `auth_audit_logs`, `retention_snapshots`, `stock_adjustments`, `system_settings`, `staged_product_uploads`, `product_image_enhancements`, `product_image_jobs`, `media_assets`, `media_asset_jobs`, `communication_delivery_events`

### Auth Tables (Better Auth owned)

`auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_jwks`, `auth_two_factor` (legacy), `auth_super_admin_challenges`

**Evidence:** `README.md` Database Schema section, `backend/app/migrations/versions/`

---

## 9. Deployment Topology

- **Single VPS** running Docker Compose
- **Cloudflare Tunnel** to `127.0.0.1:8081` for production traffic
- **Cloudflare Origin CA** certificate for `${BASE_DOMAIN}` and `*.${BASE_DOMAIN}`
- Nginx listens on `:8081` (production) / `:8080` (development)
- Subdomain routing: `${BASE_DOMAIN}`, `www.`, `admin.`, `superadmin.`, `api.`, `cdn.`
- Observability ports (Loki :3100, Grafana :3001) on loopback only

**Evidence:** `docker-compose.yml`, `docker-compose.prod.yml`, `docs/DEPLOYMENT.md`

---

## 10. Artifacts Produced

| Artifact           | Path                                                  | What it answers                                       |
| ------------------ | ----------------------------------------------------- | ----------------------------------------------------- |
| C4 System Context  | `outputs/architecture/alphatrade-system-context.dsl`  | L1: actors, external systems, system boundary         |
| C4 Container View  | `outputs/architecture/alphatrade-containers.dsl`      | L2: deployable containers, data stores, relationships |
| Backend Module Map | `outputs/architecture/alphatrade-backend-modules.dot` | L3: feature modules → platform dependencies           |
| Order Lifecycle    | `outputs/architecture/alphatrade-order-lifecycle.dot` | Business flow: order state machine                    |

---

## 11. Confidence & Gaps

| Area                     | Confidence | Notes                                                                                                |
| ------------------------ | ---------- | ---------------------------------------------------------------------------------------------------- |
| Container boundaries     | High       | Direct evidence from `docker-compose.yml`                                                            |
| Backend module structure | High       | Direct evidence from `backend/app/modules/`                                                          |
| Order state machine      | High       | Documented in `BUSINESS_LIFECYCLES.md`, implemented in `state_machine.py`                            |
| Buyer lifecycle          | High       | Documented in `BUSINESS_LIFECYCLES.md`, implemented in `buyers/lifecycle.py`                         |
| Auth flow                | High       | Documented in `README.md`, implemented in `auth-service/`                                            |
| External integrations    | High       | Configured in `docker-compose.yml` and `.env.example`                                                |
| Worker loop partitioning | Medium     | 11 loops across 3 groups documented in `AGENTS.md`; exact loop-to-group mapping not fully enumerated |
| Inventory module         | High       | Feature-flagged via `enable_inventory`; default disabled                                             |

---

## 12. How to View Diagrams

- **Structurizr DSL files** (`.dsl`): Open in Qoder's Structurizr DSL format viewer, or paste into [structurizr.com/dsl](https://structurizr.com/dsl)
- **Graphviz DOT files** (`.dot`): Open in Qoder's DOT format viewer, or render with `dot -Tsvg file.dot -o file.svg`
