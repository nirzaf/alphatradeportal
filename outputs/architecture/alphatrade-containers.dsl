// AlphaTrade Buyers Portal – C4 Container View
// Evidence: docker-compose.yml, AGENTS.md, README.md, pnpm-workspace.yaml
// Date: 2026-09-04
// Skills: system-modeler + c4model

workspace "AlphaTrade Buyers Portal – Containers" {

    model {

        // ── Actors ──────────────────────────────────────────────
        buyer = person "Buyer" "Wholesale buyer"
        admin = person "Admin" "Distributor staff"
        superAdmin = person "Super Admin" "Elevated operator"

        // ── External Systems ────────────────────────────────────
        usesend = softwareSystem "UseSend" "Primary email gateway"
        resend = softwareSystem "Resend" "Fallback email"
        textlk = softwareSystem "Text.lk" "SMS delivery"
        cloudflare = softwareSystem "Cloudflare" "CDN + Tunnel"
        gemini = softwareSystem "Gemini" "Image AI"

        // ── System Boundary ─────────────────────────────────────
        portal = softwareSystem "AlphaTrade Buyers Portal" "B2B wholesale ordering platform" {

            // ── Frontend Containers ─────────────────────────────
            buyerFE = container "Buyer Portal SPA" "React 19 + Vite 6 SPA; catalog, cart, orders, dashboard" "TypeScript/React"
            adminFE = container "Admin Console SPA" "React 19 + Vite 6 SPA; order management, buyer approval, catalog, KPIs" "TypeScript/React"
            superAdminFE = container "Super Admin SPA" "React 19 + Vite 6 SPA; cockpit, user mgmt, audit, health, logs" "TypeScript/React"
            shared = container "Shared Package" "@alphatrade/shared – auth client, API client, i18n, types, common UI" "TypeScript"

            // ── API / Auth ──────────────────────────────────────
            nginx = container "Nginx" "Reverse proxy; SSL termination, static serving, API routing" "Nginx 1.27"
            auth = container "Auth Service" "Better Auth + Hono; credentials, sessions, JWT/JWKS, email OTP, centralized mailer" "TypeScript/Hono"
            api = container "Backend API" "FastAPI REST; authorization, business logic, notification SSE" "Python/FastAPI"

            // ── Data Stores ─────────────────────────────────────
            db = container "PostgreSQL" "Primary data store; portal schema + auth tables" "PostgreSQL 18.4"
            rustfs = container "RustFS" "S3-compatible object storage for product images" "RustFS 1.0.0-beta.12"

            // ── Background ──────────────────────────────────────
            worker = container "Background Worker" "11 supervised loops: outboxes, image jobs, reservation expiry, analytics retention" "Python async"

            // ── Observability ───────────────────────────────────
            loki = container "Loki" "Log aggregation" "Grafana Loki 3.1"
            grafana = container "Grafana" "Dashboards and log exploration" "Grafana 11.2"
            vector = container "Vector" "Log shipping from Docker containers to Loki" "Vector 0.42"
        }

        // ── Relationships ───────────────────────────────────────
        buyer -> buyerFE "Browses, orders, tracks"
        admin -> adminFE "Manages orders, catalog, buyers"
        superAdmin -> superAdminFE "System oversight and support"

        buyerFE -> shared "Imports"
        adminFE -> shared "Imports"
        superAdminFE -> shared "Imports"

        buyerFE -> nginx "Static SPA served"
        adminFE -> nginx "Static SPA served"
        superAdminFE -> nginx "Static SPA served"

        nginx -> auth "Proxies /api/auth/* to :3000"
        nginx -> api "Proxies /api/* to :8000"
        nginx -> rustfs "Proxies cdn.<domain> to :9000"

        auth -> db "Reads/writes auth_users, auth_sessions, auth_accounts, etc."
        api -> db "Reads/writes portal tables (orders, products, notifications, etc.)"
        worker -> db "Reads/writes outbox, image jobs, analytics tables"
        worker -> rustfs "Uploads/deletes product images and variants"

        api -> auth "Verifies JWT via JWKS"
        api -> auth "Centralized mail delivery via /internal/mail/send"
        auth -> usesend "Primary email delivery"
        auth -> resend "Fallback email delivery"
        auth -> textlk "SMS delivery"

        api -> gemini "Image enhancement requests"
        api -> rustfs "Product image storage"

        vector -> loki "Ships container logs"
        grafana -> loki "Log queries"
        grafana -> db "PostgreSQL datasource"

        cloudflare -> nginx "Production traffic via Tunnel"
    }

    views {
        container portal "Containers" {
            include *
            autoLayout TB
            title "AlphaTrade Buyers Portal – Container View (L2)"
        }
    }
}
