# Alpha Trade Center – Buyers Portal

A production-grade B2B wholesale ordering platform for the Sri Lankan market, built as a multi-service Docker stack.

## Architecture

```
Internet ──▶ Nginx (SSL, HTTP/2, Gzip, static caching)
               │
               ├── /api/auth/* ──▶ Better Auth :3000
               ├── /api/*  ──▶  FastAPI (Uvicorn) :8000
               │                    │
               │                    └──▶ PostgreSQL :5432
               │
               └── /*      ──▶  React + Vite static build
```

| Layer | Technology | Purpose |
|-------|-----------|---------|
| Reverse proxy | Nginx 1.27 (Alpine) | SSL termination, HTTP/2, Gzip, static asset caching, API proxy, rate limiting |
| Authentication | Better Auth + TypeScript | Email/password, sessions, verification, reset, TOTP, JWT/JWKS |
| Backend | FastAPI + Uvicorn | REST API, authorization, async SQLAlchemy |
| Database | PostgreSQL 16.4 | Primary data store |
| Frontend | React 19 + Vite 6 | SPA with TypeScript, content-hashed assets |
| Migrations | Alembic | Async schema management |
| Certificates | Certbot (Let's Encrypt) | Automated TLS via ACME |

## Tech Stack

### Backend
- **Python 3.12** with **FastAPI** (async web framework)
- **SQLAlchemy 2.0** with async session support
- **asyncpg** connection pooling
- **Alembic** for database migrations
- **Pydantic v2** + `pydantic-settings` for config/validation
- **PyJWT** with cryptographic verification of Better Auth EdDSA tokens
- **email-validator** for email format validation

### Frontend
- **React 19** with TypeScript
- **Vite 6** for dev server and production builds
- **React Router 7** for client-side routing
- **lucide-react** for icons
- Custom CSS with CSS variables (no framework dependency)

### Infrastructure
- **Docker Compose** for local dev and production
- **Nginx** with separate dev and production configs
- Multi-stage Docker builds (backend, nginx/frontend)
- Health checks on all services
- Non-root container execution

## Project Structure

```
AlphaTradeBuyersPortal/
├── auth-service/
│   ├── src/                   # Better Auth, SMTP mailer, templates, admin seed
│   ├── Dockerfile
│   └── package.json
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI application, CORS, lifespan
│   │   ├── config.py            # Pydantic Settings (env-based)
│   │   ├── database.py          # SQLAlchemy async engine + session
│   │   ├── dependencies.py      # Portal identity lookup
│   │   ├── security/             # JWKS cache, token validation, permissions
│   │   ├── models/              # SQLAlchemy ORM models
│   │   │   ├── user.py
│   │   │   ├── product.py
│   │   │   ├── order.py
│   │   │   └── retention.py
│   │   ├── schemas/             # Pydantic request/response schemas
│   │   │   ├── auth.py
│   │   │   ├── product.py
│   │   │   ├── order.py
│   │   │   ├── buyer.py
│   │   │   └── portal.py
│   │   ├── routers/             # API route handlers
│   │   │   ├── users.py         # GET /api/users/me
│   │   │   ├── onboarding.py    # Buyer profile and approval state
│   │   │   ├── portal.py        # GET /api/portal
│   │   │   ├── buyers.py        # GET/PATCH /api/admin/buyers
│   │   │   ├── catalog.py       # POST/PUT /api/admin/catalog
│   │   │   └── orders.py        # POST/GET /api/orders
│   │   ├── services/
│   │   │   └── mail_service.py  # Internal centralized mailer client
│   │   └── migrations/          # Alembic migration environment
│   │       └── versions/
│   ├── Dockerfile
│   ├── alembic.ini
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── main.tsx             # React entry point
│   │   ├── App.tsx              # Root component, view routing
│   │   ├── api/                 # API client modules
│   │   ├── components/
│   │   │   ├── auth/            # LoginScreen
│   │   │   ├── layout/          # Header, MobileTabBar
│   │   │   ├── catalog/         # CatalogView, CartDrawer, ProductDetailDrawer
│   │   │   ├── dashboard/       # BuyerDashboard, AdminDashboard
│   │   │   └── common/          # Toast, NotificationMenu, modals
│   │   ├── contexts/            # AuthContext, CartContext
│   │   ├── hooks/               # useToast, usePortalData
│   │   ├── types/               # TypeScript type definitions
│   │   └── styles/              # Merged globals.css
│   ├── index.html
│   ├── vite.config.ts
│   ├── tsconfig.json
│   └── package.json
├── nginx/
│   ├── Dockerfile               # Builds frontend + serves via Nginx
│   ├── nginx.conf               # Production config (SSL, caching, proxy)
│   ├── nginx.dev.conf           # Dev config (plain HTTP, proxy only)
│   ├── ssl/                     # TLS certificate mount point
│   └── letsencrypt/             # Certbot output mount point
├── scripts/
│   └── seed-db.py               # Database seed script
├── docker-compose.yml           # Local development stack
├── docker-compose.prod.yml      # Production overrides
└── .env.example                 # Environment variable template
```

## API Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `/api/auth/*` | Public/session | Better Auth sign-in, sign-up, verification, reset, JWT, MFA, sessions |
| GET | `/api/users/me` | Session | Current portal profile and status |
| GET | `/api/onboarding/status` | Session | Buyer onboarding state |
| POST | `/api/onboarding/profile` | Verified session | Submit buyer profile for approval |
| GET | `/api/portal` | Active session | Aggregated portal data (products, stats, retention, orders) |
| GET | `/api/admin/buyers` | Admin | List buyers with spend metrics |
| PATCH | `/api/admin/buyers/{id}/status` | Admin + MFA | Update buyer status (approve/suspend/disable) |
| POST | `/api/admin/catalog` | Admin | Upsert a single product |
| PUT | `/api/admin/catalog` | Admin | Bulk upsert products |
| POST | `/api/orders` | Buyer | Submit an order from cart |
| GET | `/api/orders` | Buyer | Current user's order history |
| GET | `/api/health` | Public | Health check (used by Docker and Nginx) |

## Database Schema

Five core tables migrated via Alembic:

- **portal_users** – Buyer and admin business profiles linked to Better Auth identities
- **auth_audit_logs** – Security and authorization audit events
- **products** – Catalog items with SKU, category, price, stock, images
- **orders** – Purchase orders with status tracking (pending → processing → shipped → delivered)
- **order_items** – Line items linking orders to products with quantities and prices
- **retention_snapshots** – Periodic buyer retention metrics (7/30/90-day)

## Getting Started

### Prerequisites

- Docker and Docker Compose v2
- Node.js 22+ and npm (for local frontend development only)
- Python 3.12+ (for local backend development only)

### 1. Configure environment

```bash
cp .env.example .env
```

Edit `.env` and set all required values. At minimum you need:
- `DB_PASSWORD` – PostgreSQL password
- `BETTER_AUTH_SECRET` – Auth-service encryption/signing secret
- `AUTH_BASE_URL` / `AUTH_JWT_ISSUER` – Public HTTPS portal URL used by auth links and JWT validation
- `AUTH_JWKS_URL` – Internal Better Auth JWKS endpoint
- `INTERNAL_MAIL_TOKEN` – FastAPI-to-auth-service mail token
- `SMTP_PASSWORD` – Office 365 SMTP credential, stored only in deployment secrets
- `CORS_ORIGINS` – Comma-separated allowed origins
- `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` – Initial admin account

### 2. Start the development stack

```bash
docker compose up -d
```

This starts PostgreSQL, runs Alembic migrations, starts the FastAPI backend with hot-reload, and serves the frontend via Nginx on port **8080**.

### 3. Seed the database

```bash
docker compose --profile seed run --rm seed
```

Creates the admin account and (optionally) demo buyer data. Set `SEED_INCLUDE_DEMO_DATA=true` in `.env` to include sample products and a buyer account.

### 4. Access the application

| Service | URL |
|---------|-----|
| Frontend (Nginx) | http://localhost:8080 |
| Backend API | http://localhost:8000 |
| API docs (Swagger) | http://localhost:8000/docs |

### Local frontend development

For faster iteration, run the Vite dev server separately:

```bash
cd frontend
npm install
npm run dev     # → http://localhost:5173 (proxies /api to :8000)
```

## Production Deployment

### 1. Configure TLS certificates

Use the certbot profile to obtain Let's Encrypt certificates:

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
- Nginx builds the frontend in a multi-stage build and serves it with SSL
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
- **API reverse proxy** with rate limiting (30 req/s, burst 50)
- **Security headers** – X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy
- **ACME challenge** serving for Let's Encrypt renewal
- **Health check** endpoint at `/health`

## Authentication

Better Auth owns credentials and browser sessions. React keeps the Better Auth session in a secure HttpOnly cookie and requests a short-lived in-memory JWT for FastAPI calls. FastAPI validates the JWT through Better Auth JWKS, loads the current `portal_users` row, and enforces status, role, MFA, and ownership.

All verification, password, approval, suspension, and future business mail is sent through the auth service's Office 365 STARTTLS mailer. Never commit the SMTP password or expose it to the browser.

## Scripts

| Command | Description |
|---------|-------------|
| `docker compose --profile seed run --rm seed` | Seed database with admin + optional demo data |
| `docker compose exec app alembic upgrade head` | Run pending database migrations |
| `docker compose exec app alembic downgrade -1` | Roll back the last migration |
| `cd frontend && npm run build` | Build frontend for production |

## Environment Variables

See [`.env.example`](.env.example) for the full list. Key variables:

| Variable | Description | Default |
|----------|-------------|---------|
| `ENVIRONMENT` | Runtime environment | `development` |
| `DB_PASSWORD` | PostgreSQL password | `alphatrade` (dev) |
| `DATABASE_URL` | Async connection string | Auto-constructed |
| `BETTER_AUTH_SECRET` | Better Auth secret | – |
| `AUTH_BASE_URL` | Public auth/link URL | – |
| `AUTH_JWKS_URL` | Internal JWKS URL | `http://auth-service:3000/api/auth/jwks` |
| `INTERNAL_MAIL_TOKEN` | Internal mail API token | – |
| `SMTP_PASSWORD` | Office 365 SMTP secret | – |
| `CORS_ORIGINS` | Allowed CORS origins | `http://localhost:5173,http://localhost:8080` |
| `PORTAL_DOMAIN` | Production domain | – |
| `SEED_ADMIN_EMAIL` | Initial admin email | – |
| `SEED_ADMIN_PASSWORD` | Initial admin password | – |
| `SEED_INCLUDE_DEMO_DATA` | Seed demo products/buyers | `false` |
