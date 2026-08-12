# VPS Infrastructure — 200.141.10.97

**Host:** `200.141.10.97` (Hostinger VPS)
**IPv6:** `2a02:4780:63:295e::1/48`
**Last updated:** 2026-08-12
**Status:** ALPHA TRADE CENTRE portal (`alphatradecentre.com`) deployed alongside pre-existing L4L stack.

---

## 1. Host

| Item | Value |
|---|---|
| IP | `200.141.10.97` |
| OS | Ubuntu 24.04.4 LTS (Noble Numbat) |
| Kernel | `6.8.0-137-generic` (PREEMPT_DYNAMIC) |
| Hostname | `srv1873734` |
| CPU | AMD EPYC 9355P 32-Core (QEMU virtualized) — 4 vCPUs @ 2.0 GHz |
| RAM | 16 GB + 4 GB swap (`/swapfile`, persisted in fstab) |
| Disk | 193 GB SSD (`/dev/sda1`), 54 GB used / 139 GB free (28% used) |
| Architecture | x86_64, KVM hypervisor |
| Docker Engine | 29.7.1 |
| Docker Compose | v5.3.1 |
| Firewall (ufw) | **Inactive** — ports are open by default |
| Auto-updates | Enabled (unattended-upgrades active) |
| Access | SSH `root@200.141.10.97` (key-only; password and keyboard-interactive auth disabled) |

---

## 2. Port Map

| Port | Owner | Purpose |
|---|---|---|
| 22 | sshd | SSH |
| 80 / 443 (+443/udp) | `l4l-caddy-1` | Pre-existing L4L storefront (Caddy) — **do not touch** |
| 8081 | `alphatrade-nginx` | CKC portal HTTP; target of the Cloudflare Tunnel |
| 8443 | `alphatrade-nginx` | CKC portal HTTPS (direct access by IP only) |
| 8000 | `alphatrade-app` | FastAPI host-published port (currently exposed on all host interfaces) |
| 5432 | `alphatrade-db` | PostgreSQL host-published port (currently exposed on all host interfaces) |

80/443 were already claimed by the `l4l` stack when this portal was deployed,
so the CKC nginx publishes on 8081/8443 via `docker-compose.ports.yml`.

---

## 3. Public Traffic Path (Cloudflare Tunnel)

Because l4l's Caddy owns 80/443 and must not be disturbed, public traffic
uses an **outbound-only** Cloudflare Tunnel — nothing inbound was opened:

```
Browser ─► Cloudflare edge (TLS terminated)
             └─► cloudflared (systemd, outbound QUIC dial)
                   └─► http://127.0.0.1:8081 (alphatrade-nginx)
                         ├─ alphatradecentre.com / www  → static frontend (buyer portal)
                         ├─ admin.alphatradecentre.com  → static admin console
                         ├─ superadmin.alphatradecentre.com → separate static Super Admin portal
                         └─ api.alphatradecentre.com   → /api/auth/* (Better Auth)
                                                     /api/*      (FastAPI)
```

| Component | Value |
|---|---|
| Tunnel | `ckc-portal`, ID `43f8822b-974a-4d86-8cb7-951752e0ea94` |
| Ingress | `alphatradecentre.com`, `www.alphatradecentre.com`, `admin.alphatradecentre.com`, `superadmin.alphatradecentre.com`, `api.alphatradecentre.com`, `cdn.alphatradecentre.com` → `http://127.0.0.1:8081`; catch-all → 404 |
| DNS | Proxied CNAMEs for `@`, `www`, `admin`, `superadmin`, `api`, `cdn` → `<tunnel-id>.cfargotunnel.com` |
| Edge→origin TLS | Cloudflare Origin CA cert (ECC, apex + wildcard, expires **2041-08-05**) at `nginx/ssl/fullchain.pem` + `privkey.pem` |
| Host service | `cloudflared` (deb, systemd unit `cloudflared.service`, token-based) |

---

## 4. Running Projects

### 4.1 CKC Portal (ALPHA TRADE CENTRE)

**Compose project:** `ckc`
**Location:** `/opt/ckc`
**Deployed:** 2026-08-06

#### Containers

| Container | Image | Status | Notes |
|---|---|---|---|
| `alphatrade-db` | `postgres:16.4-alpine` | Up (healthy) | Volume `ckc_pgdata`; currently published on host port 5432 |
| `ckc-migrate-1` | `ckc-migrate` | Exited (0) | Alembic `upgrade head` |
| `ckc-auth-migrate-1` | `ckc-auth-migrate` | Exited (0) | Better Auth schema migration |
| `alphatrade-auth` | `ckc-auth-service` | Up (healthy) | Better Auth + Hono, internal port 3000 |
| `alphatrade-app` | `ckc-app` | Up (healthy) | FastAPI, 4 uvicorn workers; currently published on host port 8000 |
| `alphatrade-nginx` | `alphatrade-nginx:production` | Up | Serves built frontend + reverse proxy, 8081/8443 |
| `alphatrade-rustfs` | `rustfs/rustfs:latest` | Up (healthy) | S3-compatible product image storage; internal ports 9000/9001 |
| `ckc-seed-auth-1`, `ckc-seed-run-*` | `ckc-seed-auth` / `ckc-seed` | Exited (0) | One-shot seed jobs |

#### Deployment Layout (`/opt/ckc`)

```
/opt/ckc/
├── .env                      # secrets, mode 0600
├── docker-compose.yml        # base stack (from repo)
├── docker-compose.prod.yml   # production overrides (from repo)
├── docker-compose.ports.yml  # host-only: nginx 8081/8443, unpublish app ports
├── nginx/ssl/                # Cloudflare Origin CA cert (ECC, expires 2041-08-05)
├── nginx/snippets/           # api.conf / static.conf / admin-static.conf / super-admin-static.conf / security-headers.conf
├── backend/ buyers-frontend/ admin-frontend/ super-admin-frontend/ packages/ auth-service/ nginx/ scripts/ docs/
└── build.log, up.log         # last build/up output
```

The live checkout also contains deployment artifacts and tool caches (for
example `.git/`, `.next/`, `.pytest_cache/`, `output/`, `tmp/`, and
`deploy-backups/`). They are not runtime services. Separate host-level paths
include `/opt/backups`, `/opt/containerd`, and the isolated `/opt/l4l` project.

### Runtime snapshot (2026-08-12)

The host currently reports `alphatrade-app` published as `0.0.0.0:8000` and
`alphatrade-db` published as `0.0.0.0:5432`, despite the VPS-only ports overlay
declaring the app ports empty and the production override declaring the database
ports empty. Treat this as deployment drift and remove those public bindings on
the next controlled Compose recreation; do not restart the live stack casually.

Key `.env` values for the domain split:
- `AUTH_BASE_URL` / `AUTH_JWT_ISSUER` = `https://api.alphatradecentre.com`
- `AUTH_TRUSTED_ORIGINS` / `CORS_ORIGINS` = `https://alphatradecentre.com,https://www.alphatradecentre.com,https://admin.alphatradecentre.com,https://superadmin.alphatradecentre.com`
- `VITE_API_URL=https://api.alphatradecentre.com/api` (baked into both SPA bundles at nginx image build time)

#### Compose Invocation

```bash
cd /opt/ckc
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  -f docker-compose.ports.yml build
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  -f docker-compose.ports.yml up -d
```

#### Re-seeding (idempotent)

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  -f docker-compose.ports.yml --profile seed build seed-auth seed
docker compose ... --profile seed run --rm seed-auth   # Better Auth identity
docker compose ... --profile seed run --rm seed        # catalog + portal_users
```

> **Note:** `docker compose run` does **not** rebuild images — always `build` the seed services after changing their source.

#### Backups (nightly, to Neon Postgres)

A cron job (`30 2 * * *`, root crontab) runs `/opt/ckc/scripts/backup-to-neon.sh`:
`pg_dump --clean --if-exists --no-owner --no-privileges` of the `alphatrade`
database is piped into the external Neon target (`neondb`, us-east-2) in a
single transaction — each run is a full idempotent restore. Log:
`/var/log/ckc-backup.log`.

Operational notes:
- The Neon URL is embedded in the script (mode `750`, root-only)
- Neon's pooler can return an empty `search_path` between sessions — when verifying restored data, qualify tables: `SELECT count(*) FROM public.products`
- Restore drill: point `psql` at a fresh database and pipe the same dump

#### Verified Working (2026-08-06)

- **`https://alphatradecentre.com`** and **`https://www.alphatradecentre.com`** serve the frontend (200, valid Cloudflare TLS)
- **`https://api.alphatradecentre.com/api/health/ready`** → `{"status":"ready", ...}`

The optional Grafana and Loki services bind only to VPS loopback
(`127.0.0.1:3001` and `127.0.0.1:3100`). Reach them through an SSH tunnel or
the authenticated Super Admin APIs. Production Compose requires
`GRAFANA_ADMIN_PASSWORD`; neither observability port belongs on the public
firewall or Cloudflare Tunnel.
- CORS preflight from the UI origin → 204 with `access-control-allow-origin`, `allow-credentials: true`
- Admin login succeeds via `POST https://api.alphatradecentre.com/api/auth/sign-in/email`
- Frontend bundle references `https://api.alphatradecentre.com/api`
- `/api/*` → FastAPI (auth-gated, 401 without token), `/api/auth/*` → Better Auth
- Catalog seeded (8 products); admin portal user linked

---

### 4.2 L4L Qatar (E-commerce Platform) — **DO NOT TOUCH**

**Compose project:** `l4l`
**Location:** `/opt/l4l/releases/4d3de31/`
**Status:** Live production — must stay untouched.

#### Services

| Container | Image | Status | Memory |
|-----------|-------|--------|--------|
| `l4l-caddy-1` | caddy:2-alpine | Up | 13.8 MB |
| `l4l-storefront-1` | l4l-storefront:4d3de31 | Up (healthy) | 738.6 MB |
| `l4l-medusa-1` | l4l-medusa:4d3de31 | Up (healthy) | 402.5 MB |
| `l4l-postgres-1` | postgres:16-bookworm | Up (healthy) | 75.5 MB |
| `l4l-redis-1` | redis:7-alpine | Up (healthy) | 3.9 MB |
| `l4l-meilisearch-1` | meilisearch:v1.15.2 | Up (healthy) | 79.7 MB |

**Total running memory:** ~1.3 GB

#### Domains

| Domain | Backend | Purpose |
|--------|---------|---------|
| `l4lqatar.com` | storefront:8000 | Next.js storefront |
| `api.l4lqatar.com` | medusa:9000 | Medusa.js API |
| `admin.l4lqatar.com` | medusa:9000 | Admin dashboard |
| `search.l4lqatar.com` | meilisearch:7700 | Search engine |

#### Volumes

- `l4l_postgres_data`, `l4l_redis_data`, `l4l_meilisearch_data`
- `l4l_caddy_data`, `l4l_caddy_config`
- `l4l_postgres_backups` — local backup staging

> **Warning:** Never route CKC traffic through l4l's Caddy or modify anything under `/opt/l4l`.

---

## 5. Security Assessment

### Critical Issues

| Issue | Severity | Status |
|-------|----------|--------|
| **Root SSH with password** | HIGH | Resolved — key-only SSH; `passwordauthentication no`, `permitrootlogin without-password` |
| **No firewall** | HIGH | Open — UFW remains inactive; host-published PostgreSQL (5432) and FastAPI (8000) are currently exposed |

### Moderate Issues

| Issue | Severity | Status |
|-------|----------|--------|
| SSH on default port (22) | MEDIUM | Mitigated by fail2ban (installed 2026-08-05) |
| IPv6 reverse proxy filtering | LOW | `rp_filter = 2` (loose mode) — acceptable |

### Positive Findings

| Control | Status |
|---------|--------|
| ASLR | Enabled |
| SYN cookies | Enabled |
| Unattended security updates | Active |
| fail2ban (sshd jail) | Active — bans after 5 failures for 1 hour |
| Container logging | Configured (20 MB rotation, 5 files) |

---

## 6. Known Gaps / Pending

| Gap | Impact | Fix |
|---|---|---|
| ufw inactive and stale port bindings | PostgreSQL (5432) and FastAPI (8000) are exposed on all interfaces | Recreate the CKC stack with the production port overrides, verify bindings, then enable ufw for required host access |
| Cloudflare API-key rotation deferred | DNS/tunnel automation remains dashboard-managed | Owner will rotate the exposed key later; prefer a scoped token afterward |
| Tunnel token on host (`/etc/cloudflared/`) | Tunnel hijack if host compromised | Rotate via CF dashboard if suspected |

**Resolved:** DNS live, Cloudflare Origin CA cert installed, SMTP configured (`mail@quadrate.lk`), nightly backups to Neon Postgres.

---

## 7. Operational Notes

- **Restart tunnel:** `systemctl restart cloudflared`
- **Tunnel config:** edit in Cloudflare Zero Trust dashboard (remote-managed, no local `config.yml`)
- **Better Auth IP warning:** expected for direct (non-edge) requests; edge traffic carries `CF-Connecting-IP`/`X-Forwarded-For`
- **Never route CKC traffic through l4l's Caddy or modify `/opt/l4l`**

---

## 8. Redeploy Procedure

See [`DEPLOYMENT.md`](./DEPLOYMENT.md) for the full runbook.

1. Build archive of `backend/ buyers-frontend/ admin-frontend/ super-admin-frontend/ packages/ auth-service/ nginx/ scripts/ docs/` + compose files → upload to `/opt/ckc`
2. On the host: `docker compose ... build`, then `docker compose ... up -d`
3. Migrations run automatically as one-shot services before `app`/`auth-service` start
