# VPS Infrastructure Status — DEPLOYMENT_HOST_REDACTED

Snapshot taken **2026-08-06** after deploying the Alpha Trade Center portal
(`ckc-solution.com`) alongside the pre-existing `l4l` stack. Updated the same
day when the domain split (UI vs `api.` subdomain) went live via a Cloudflare
Tunnel — **without touching the l4l stack** (it is live production and must
stay untouched).

## 1. Host

| Item | Value |
|---|---|
| IP | `DEPLOYMENT_HOST_REDACTED` |
| OS | Ubuntu 24.04.4 LTS |
| Kernel | `6.8.0-134-generic` |
| CPU | 4 vCPU (AMD EPYC 9355P) |
| RAM | 15 GiB total, ~12 GiB available |
| Disk | 193 GB (`/dev/sda1`), 21% used (~154 GB free) |
| Docker Engine | 29.7.1 |
| Docker Compose | v5.3.1 |
| Firewall (ufw) | **Inactive** — ports are open by default |
| Access | SSH `root@DEPLOYMENT_HOST_REDACTED` (password auth) |

## 2. Port Map

| Port | Owner | Purpose |
|---|---|---|
| 22 | sshd | SSH |
| 80 / 443 (+443/udp) | `l4l-caddy-1` | Pre-existing L4L storefront (Caddy) — **do not touch** |
| 8081 | `alphatrade-nginx` | CKC portal HTTP; target of the Cloudflare Tunnel |
| 8443 | `alphatrade-nginx` | CKC portal HTTPS (direct access by IP only) |

80/443 were already claimed by the `l4l` stack when this portal was deployed,
so the CKC nginx publishes on 8081/8443 via `docker-compose.ports.yml`.

## 2a. Public Traffic Path (Cloudflare Tunnel)

Because l4l's Caddy owns 80/443 and must not be disturbed, public traffic
uses an **outbound-only** Cloudflare Tunnel — nothing inbound was opened:

```
Browser ─► Cloudflare edge (TLS terminated)
             └─► cloudflared (systemd, outbound QUIC dial)
                   └─► http://127.0.0.1:8081 (alphatrade-nginx)
                         ├─ ckc-solution.com / www  → static frontend (buyer portal)
                         ├─ admin.ckc-solution.com  → static admin console
                         └─ api.ckc-solution.com   → /api/auth/* (Better Auth)
                                                     /api/*      (FastAPI)
```

| Component | Value |
|---|---|
| Tunnel | `ckc-portal`, ID `43f8822b-974a-4d86-8cb7-951752e0ea94` (config managed in Cloudflare dashboard/API) |
| Ingress | `ckc-solution.com`, `www.ckc-solution.com`, `admin.ckc-solution.com`, `api.ckc-solution.com` → `http://127.0.0.1:8081`; catch-all → 404 |
| DNS | Proxied CNAMEs for `@`, `www`, `admin`, `api` → `<tunnel-id>.cfargotunnel.com` |
| Edge→origin TLS | Cloudflare Origin CA cert (ECC, expires **2041-08-02**) at `nginx/ssl/fullchain.pem` + `privkey.pem` |
| Host service | `cloudflared` (deb, systemd unit `cloudflared.service`, token-based) |

The nginx vhost split trusts `X-Forwarded-Proto` from the tunnel and only
301-redirects plain-HTTP *direct* visitors; edge-proxied requests are served
in place. Better Auth answers cross-origin traffic via a Hono `cors()`
middleware (Better Auth itself does not respond to OPTIONS preflights).

## 3. Container Inventory

### CKC portal — deployed from `/opt/ckc` (this repo, commit `75ad061`)

| Container | Image | Status | Notes |
|---|---|---|---|
| `alphatrade-db` | `postgres:16.4-alpine` | Up (healthy) | Volume `ckc_pgdata`; not published to host |
| `ckc-migrate-1` | `ckc-migrate` | Exited (0) | Alembic `upgrade head` |
| `ckc-auth-migrate-1` | `ckc-auth-migrate` | Exited (0) | Better Auth schema migration |
| `alphatrade-auth` | `ckc-auth-service` | Up (healthy) | Better Auth + Hono, internal port 3000 |
| `alphatrade-app` | `ckc-app` | Up (healthy) | FastAPI, 4 uvicorn workers, internal port 8000 |
| `alphatrade-nginx` | `alphatrade-nginx:production` | Up | Serves built frontend + reverse proxy, 8081/8443 |
| `ckc-seed-auth-1`, `ckc-seed-run-*` | `ckc-seed-auth` / `ckc-seed` | Exited (0) | One-shot seed jobs |

### L4L stack (pre-existing, untouched)

`l4l-caddy-1` (owns 80/443), `l4l-storefront-1`, `l4l-medusa-1`,
`l4l-postgres-1`, `l4l-redis-1`, `l4l-meilisearch-1` — all healthy.
Note: several dangling duplicate `l4l-*` images (~10 GB reclaimable via
`docker image prune` if ever needed).

## 4. CKC Deployment Layout (`/opt/ckc`)

```
/opt/ckc/
├── .env                      # secrets, mode 0600 (DB_PASSWORD, BETTER_AUTH_SECRET,
│                             #   INTERNAL_MAIL_TOKEN, SMTP_*, SEED_* — generated on host)
├── docker-compose.yml        # base stack (from repo)
├── docker-compose.prod.yml   # production overrides (from repo)
├── docker-compose.ports.yml  # host-only: nginx 8081/8443, unpublish app
├── nginx/ssl/                # Cloudflare Origin CA cert (ECC, expires 2041-08-02)
├── nginx/snippets/           # api.conf / static.conf / admin-static.conf / security-headers.conf
├── backend/ buyers-frontend/ admin-frontend/ packages/ auth-service/ nginx/ scripts/ docs/
└── build.log, up.log         # last build/up output
```

Key `.env` values for the domain split: `AUTH_BASE_URL` and `AUTH_JWT_ISSUER`
= `https://api.ckc-solution.com`; `AUTH_TRUSTED_ORIGINS` / `CORS_ORIGINS` =
`https://ckc-solution.com,https://www.ckc-solution.com,https://admin.ckc-solution.com`;
`VITE_API_URL=https://api.ckc-solution.com/api` (baked into both SPA bundles
at nginx image build time).

The Admin Console (`admin-frontend/`) is a separate Vite build served from
`/usr/share/nginx/admin/` under `admin.ckc-solution.com` (nginx vhost uses
`snippets/admin-static.conf`). Direct-access TLS needs a certificate SAN for
`admin.ckc-solution.com` (`CERT_EXTRA_DOMAINS` in `scripts/issue-cert.sh`); the
Cloudflare Tunnel edge covers it automatically once the `admin` hostname route
is added to the `ckc-portal` tunnel ingress.

Standard compose invocation:

```bash
cd /opt/ckc
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  -f docker-compose.ports.yml up -d --build
```

Re-seeding (idempotent):

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  -f docker-compose.ports.yml --profile seed build seed-auth seed
docker compose ... --profile seed run --rm seed-auth   # Better Auth identity
docker compose ... --profile seed run --rm seed        # catalog + portal_users
```

Note: `docker compose run` does **not** rebuild images — always `build` the
seed services after changing their source.

## 4a. Backups (nightly, to Neon Postgres)

A cron job (`30 2 * * *`, root crontab) runs `/opt/ckc/scripts/backup-to-neon.sh`:
`pg_dump --clean --if-exists --no-owner --no-privileges` of the `alphatrade`
database is piped into the external Neon target (`neondb`, us-east-2) in a
single transaction — each run is a full idempotent restore. Log:
`/var/log/ckc-backup.log`.

Operational notes:

- The Neon URL is embedded in the script (mode `750`, root-only)
- Neon's pooler can return an empty `search_path` between sessions — when
  verifying restored data, qualify tables: `SELECT count(*) FROM public.products`
- Restore drill: point `psql` at a fresh database and pipe the same dump

## 5. Verified Working (2026-08-06)

- **`https://ckc-solution.com`** and **`https://www.ckc-solution.com`** serve
  the frontend (200, valid Cloudflare TLS)
- **`https://api.ckc-solution.com/api/health`** → `{"status":"ok"}`
- CORS preflight from the UI origin → 204 with `access-control-allow-origin`,
  `allow-credentials: true` (both Better Auth and FastAPI sides)
- Admin login `admin@ckc-solution.com` succeeds via
  `POST https://api.ckc-solution.com/api/auth/sign-in/email`
- Frontend bundle references `https://api.ckc-solution.com/api`
- `/api/*` → FastAPI (auth-gated, 401 without token), `/api/auth/*` → Better Auth
- Catalog seeded (8 products); admin portal user linked

## 6. Known Gaps / Pending

| Gap | Impact | Fix |
|---|---|---|
| ufw inactive | All container-published ports exposed | Consider enabling ufw with 22/80/443 (+ 8081/8443); public CKC traffic only needs 8081 reachable from 127.0.0.1 (tunnel) |
| Tunnel token on host (`/etc/cloudflared/`) | Tunnel hijack if host compromised | Rotate via CF dashboard if ever suspected |

Resolved since the initial snapshot: DNS now live via proxied CNAMEs,
Cloudflare Origin CA cert installed (replaced the self-signed one),
80/443 l4l ownership is no longer a blocker (tunnel bypasses it entirely),
**SMTP configured** (`mail@quadrate.lk` via Office365:587, display name
"QTS Mail Service", test mail accepted), and **nightly backups** now run to
an external Neon Postgres (§4a).

## 7. Redeploy Procedure (from a local checkout)

See [`deployment.md`](./deployment.md) for the full runbook (pre-deployment
checklist, deploy steps, seeding, post-deployment verification, rollback,
known pitfalls). Summary:

1. Build archive of `backend/ buyers-frontend/ admin-frontend/ packages/ auth-service/ nginx/ scripts/ docs/`
   + compose files (exclude `node_modules`, `dist`, `.git`) → upload to `/opt/ckc`
2. On the host: the compose invocation from §4 (`up -d --build`)
3. Migrations run automatically as one-shot services before `app`/`auth-service` start

Deployment fixes that made this rollout possible are committed in `75ad061`
(ES2022 tsconfig, lockfile sync, `PYTHONPATH=/code`, seed env/command fixes).
The domain split (nginx vhosts + snippets, `VITE_API_URL` build arg, auth
CORS/OPTIONS, FastAPI CORS methods/headers) was deployed the same day.

## 8. Operational Notes

- Restart tunnel: `systemctl restart cloudflared`; check: `systemctl status cloudflared`
- Tunnel config changes: edit in Cloudflare Zero Trust dashboard (remote-managed;
  no local `config.yml`)
- Better Auth warns it cannot resolve client IPs for direct (non-edge) requests —
  expected; edge traffic carries `CF-Connecting-IP`/`X-Forwarded-For`
- **Never route CKC traffic through l4l's Caddy or modify anything under
  `/opt/l4l`** — it is live production
