# VPS Infrastructure — 200.141.10.97

**Host:** `200.141.10.97` (Hostinger VPS)
**IPv6:** `2a02:4780:63:295e::1/48`
**Last updated:** 2026-08-18
**Status:** ALPHA TRADE CENTRE portal deployed alongside the pre-existing L4L stack. Public portal names are derived from `BASE_DOMAIN` in `/opt/ckc/.env`.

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
| 8443 | `alphatrade-nginx` | CKC portal HTTPS (loopback-only; reachable only via SSH tunnel or the Cloudflare Tunnel, not directly by public IP) |
| 8000 | `alphatrade-app` | FastAPI host port inherited from the base Compose file; currently binds all interfaces and should not be used as public ingress |
| 3001 | `alphatrade-grafana` | Production observability UI, loopback-only |
| 3100 | `alphatrade-loki` | Production observability API, loopback-only |

80/443 were already claimed by the `l4l` stack when this portal was deployed,
so the CKC nginx publishes on 8081/8443 via `docker-compose.prod.yml` port overrides.

---

## 3. Public Traffic Path (Cloudflare Tunnel)

Because l4l's Caddy owns 80/443 and must not be disturbed, public traffic
uses an **outbound-only** Cloudflare Tunnel — nothing inbound was opened:

```
Browser ─► Cloudflare edge (TLS terminated)
             └─► cloudflared (systemd, outbound QUIC dial)
                   └─► http://127.0.0.1:8081 (alphatrade-nginx)
                         ├─ ${BASE_DOMAIN} / www        → static frontend (buyer portal)
                         ├─ admin.${BASE_DOMAIN}        → static admin console
                         ├─ superadmin.${BASE_DOMAIN}   → separate static Super Admin portal
                         └─ api.${BASE_DOMAIN}          → /api/auth/* (Better Auth)
                                                     /api/*      (FastAPI)
```

| Component | Value |
|---|---|
| Tunnel | `ckc-portal`, ID `43f8822b-974a-4d86-8cb7-951752e0ea94` |
| Ingress | `${BASE_DOMAIN}`, `www.${BASE_DOMAIN}`, `admin.${BASE_DOMAIN}`, `superadmin.${BASE_DOMAIN}`, `api.${BASE_DOMAIN}`, `cdn.${BASE_DOMAIN}` → `http://127.0.0.1:8081`; catch-all → 404 |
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
| `alphatrade-db` | `postgres:18.4-alpine` | Up (healthy) | 2 GB container limit; 512 MB shared buffers; PostgreSQL 18 worker AIO; SSD planner/I/O costs; compressed WAL; tuned checkpoints/autovacuum; I/O timing and `pg_stat_statements`; volume `ckc_pgdata18` mounted at `/var/lib/postgresql`; no production host port. The retired `ckc_pgdata` PostgreSQL 16 volume is retained temporarily for rollback. |
| `ckc-migrate-1` | `ckc-migrate` | Exited (0) | Alembic `upgrade head`; source head `021_invoices_and_sms_outbox` (verify live value after deployment) |
| `ckc-auth-migrate-1` | `ckc-auth-migrate` | Exited (0) | Better Auth schema migration |
| `alphatrade-auth` | `ckc-auth-service` | Up (healthy) | Better Auth + Hono, internal port 3000 |
| `alphatrade-app` | `ckc-app` | Up (healthy) | FastAPI, 4 workers; readiness includes PostgreSQL and auth-service checks |
| `ckc-worker-1` | `ckc-worker` | Up | Background worker: outbox emails, reservation expiry, staged upload cleanup, Gemini image/media jobs |
| `alphatrade-nginx` | `alphatrade-nginx:production` | Up | Serves built frontend + reverse proxy, 8081/8443 |
| `alphatrade-rustfs` | `rustfs/rustfs:latest` | Up (healthy) | S3-compatible product image storage; internal ports 9000/9001 |
| `alphatrade-loki` | `grafana/loki:3.1.0` | Up (healthy, observability profile) | Structured log store; 14-day default retention; loopback `127.0.0.1:3100` only |
| `alphatrade-vector` | `timberio/vector:0.42.0-alpine` | Up (healthy, observability profile) | Reads Docker logs through a read-only Docker socket and forwards normalized events to Loki |
| `alphatrade-grafana` | `grafana/grafana:11.2.0` | Up (observability profile) | Provisioned Loki dashboards; loopback `127.0.0.1:3001` only; anonymous access disabled |
| `ckc-seed-auth-1`, `ckc-seed-run-*` | `ckc-seed-auth` / `ckc-seed` | Exited (0) | One-shot seed jobs |

#### Deployment Layout (`/opt/ckc`)

```
/opt/ckc/
├── .env                      # secrets, mode 0600
├── docker-compose.yml        # base stack (from repo)
├── docker-compose.prod.yml   # production overrides including port bindings (from repo)
├── nginx/ssl/                # Cloudflare Origin CA cert (ECC, expires 2041-08-05)
├── nginx/snippets/           # api.conf / static.conf / admin-static.conf / super-admin-static.conf / security-headers.conf
├── backend/ buyers-frontend/ admin-frontend/ super-admin-frontend/ packages/ auth-service/ nginx/ scripts/ docs/
└── build.log, up.log         # last build/up output
```

The live checkout also contains deployment artifacts and tool caches (for
example `.git/`, `.next/`, `.pytest_cache/`, `output/`, `tmp/`, and
`deploy-backups/`). They are not runtime services. Separate host-level paths
include `/opt/backups`, `/opt/containerd`, and the isolated `/opt/l4l` project.

### Production configuration

The merged production Compose configuration removes host ports from PostgreSQL
and RustFS and exposes Nginx at `127.0.0.1:8081` and `127.0.0.1:8443`. Better
Auth remains internal. FastAPI currently inherits `8000:8000` from the base
Compose file, so port 8000 remains host-published until a production override
removes it; it is not part of the Cloudflare ingress. Optional Grafana and Loki
ports are loopback-only. Validate the merged model before every release:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml config
```

Key `.env` values for the domain split:
- `BASE_DOMAIN=<production-domain>` is authoritative.
- `AUTH_BASE_URL` / `AUTH_JWT_ISSUER` = `https://api.${BASE_DOMAIN}`.
- `AUTH_TRUSTED_ORIGINS` / `CORS_ORIGINS` include buyer, `www`, Admin, and Super Admin origins derived from `BASE_DOMAIN`.
- `VITE_API_URL` defaults to same-origin `/api` for browser auth/session calls through Nginx; the public API host remains available for direct health/JWKS checks.
- `RUSTFS_PUBLIC_URL=https://cdn.${BASE_DOMAIN}`.

Mail delivery is centralized in `alphatrade-auth`. Production currently uses
`MAIL_PROVIDER=resend` with sender `mail@alphatradecentre.com`; the Resend API
key remains only in `/opt/ckc/.env`. SMTP remains the fallback transport.
Runtime secret requirements are conditional (`RESEND_API_KEY` for Resend,
`SMTP_PASSWORD` for SMTP), although the present production Compose interpolation
still requires the SMTP fallback password to be populated for either provider.

The Super Admin portal exposes audited operational views without publishing the
database or Loki. Database Operations is an allowlisted, read-only record
browser with field-level search/filter/sort controls, pagination, redaction,
truncation, a read-only PostgreSQL transaction, and a two-second query timeout.
Live Logs uses bounded FastAPI-to-Loki requests, five-second live polling,
CSV/JSON export, and correlation-ID traces. Neither surface provides arbitrary
SQL, raw public LogQL, or infrastructure credentials.

### PostgreSQL 18.4 profile

The production override is sized for this four-vCPU host and limits PostgreSQL
to 2 GB. It configures 512 MB shared buffers, 1.5 GB effective cache size,
worker asynchronous I/O with four workers, I/O concurrency 32, SSD planner
costs, WAL compression, smoother checkpoints, and proactive autovacuum. I/O and
WAL timing plus `pg_stat_statements` support query diagnosis; migration
`012_pg18_performance` owns extension creation; later migrations add staged
product uploads and optimistic edit locking. Durability defaults remain
enabled. Re-tune only after measuring a changed VPS size, container limit,
worker count, or workload.

#### Compose Invocation

```bash
cd /opt/ckc
docker compose -f docker-compose.yml -f docker-compose.prod.yml build
docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile observability up -d
```

#### Re-seeding (idempotent)

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  --profile seed build seed-auth seed
docker compose ... --profile seed run --rm seed-auth   # Better Auth identity
docker compose ... --profile seed run --rm seed        # catalog + portal_users
```

> **Note:** `docker compose run` does **not** rebuild images — always `build` the seed services after changing their source.

#### Backups (every 2 hours, to Neon Postgres)

A cron job (`0 */2 * * *`, root crontab) runs `/opt/ckc/scripts/backup-to-neon.sh`:
`pg_dump --clean --if-exists --no-owner --no-privileges` of the `alphatrade`
database is piped into the external Neon target (`neondb`, us-east-2) in a
single transaction — each run is a full idempotent restore. Log:
`/var/log/ckc-backup.log`.

Operational notes:
- The Neon URL is **not** embedded in the script; it is read from a root-only env file `/etc/ckc-backup.env` (the script sources it and fails if `NEON_URL` is unset)
- `/etc/ckc-backup.env` additionally carries optional SMTP delivery settings (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`) and `BACKUP_NOTIFY_EMAIL` (default `quadrate.lk@gmail.com`); when configured, every run emails an HTML audit report with status, duration, source-vs-target table/row counts, and per-table rows
- Neon's pooler can return an empty `search_path` between sessions — when verifying restored data, qualify tables: `SELECT count(*) FROM public.products`
- Restore drill: point `psql` at a fresh database and pipe the same dump

#### Operational verification

- **`https://${BASE_DOMAIN}`** and **`https://www.${BASE_DOMAIN}`** serve the frontend.
- **`https://api.${BASE_DOMAIN}/api/health/ready`** returns `{"status":"ready", ...}` only when PostgreSQL and Better Auth are usable; dependency failures return `503`.
- `/api/health` and `/api/health/live` are process-liveness checks and are not deployment gates.

The production Grafana and Loki services bind only to VPS loopback
(`127.0.0.1:3001` and `127.0.0.1:3100`). Reach them through an SSH tunnel or
the authenticated Super Admin APIs. Production Compose requires
`GRAFANA_ADMIN_PASSWORD`; neither observability port belongs on the public
firewall or Cloudflare Tunnel.
- CORS preflight from the UI origin → 204 with `access-control-allow-origin`, `allow-credentials: true`
- Admin login succeeds via `POST https://api.${BASE_DOMAIN}/api/auth/sign-in/email`.
- Frontend bundles use same-origin `/api` for browser auth/session and FastAPI calls; direct API checks continue to use `https://api.${BASE_DOMAIN}`.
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
| **No firewall** | HIGH | Open — UFW remains inactive and FastAPI port 8000 is inherited from the base Compose file |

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
| ufw inactive and FastAPI host binding | FastAPI port 8000 is published on all interfaces; PostgreSQL and RustFS are unpublished by the production override | Add a production app port override in a future config change; meanwhile block port 8000 with the host firewall and keep all public traffic on the tunnel/Nginx path |
| Cloudflare API-key rotation deferred | DNS/tunnel automation remains dashboard-managed | Owner will rotate the exposed key later; prefer a scoped token afterward |
| Tunnel token on host (`/etc/cloudflared/`) | Tunnel hijack if host compromised | Rotate via CF dashboard if suspected |

**Resolved baseline:** DNS is live, a Cloudflare Origin CA certificate is installed, Resend is the primary production mail provider with SMTP fallback retained, PostgreSQL 18.4 query observability is enabled, and backups every 2 hours target Neon Postgres with email audit reports. The repository now expects Alembic head `021_invoices_and_sms_outbox`; confirm the live migration job reports that value after the next deployment rather than treating this document as runtime evidence.

---

## 7. Operational Notes

- **Restart tunnel:** `systemctl restart cloudflared`
- **Tunnel config:** edit in Cloudflare Zero Trust dashboard (remote-managed, no local `config.yml`)
- **Better Auth IP warning:** expected for direct (non-edge) requests; edge traffic carries `CF-Connecting-IP`/`X-Forwarded-For`
- **Maintainer log loop:** scheduled externally for 08:00 Asia/Colombo; runs non-interactively with pre-provisioned SSH/Git access, prefers local Docker/Loki observation, and stops before mutation if required access or validation is unavailable
- **Never route CKC traffic through l4l's Caddy or modify `/opt/l4l`**

---

## 8. Redeploy Procedure

See [`DEPLOYMENT.md`](./DEPLOYMENT.md) for the full runbook.

1. Build archive of `backend/ buyers-frontend/ admin-frontend/ super-admin-frontend/ packages/ auth-service/ nginx/ scripts/ docs/` + compose files → upload to `/opt/ckc`
2. On the host: `docker compose ... build`, then `docker compose ... up -d`
3. Migrations run automatically as one-shot services before `app`/`auth-service` start
