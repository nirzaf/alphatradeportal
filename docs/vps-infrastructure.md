# VPS Infrastructure Status — DEPLOYMENT_HOST_REDACTED

Snapshot taken **2026-08-06** after deploying the Alpha Trade Center portal
(`ckc-solution.com`) alongside the pre-existing `l4l` stack.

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
| 80 / 443 (+443/udp) | `l4l-caddy-1` | Pre-existing L4L storefront (Caddy) |
| 8081 | `alphatrade-nginx` | CKC portal HTTP → 301 to HTTPS |
| 8443 (+443/udp) | `alphatrade-nginx` | CKC portal HTTPS (self-signed cert) |

80/443 were already claimed by the `l4l` stack when this portal was deployed,
so the CKC nginx publishes on 8081/8443 via `docker-compose.ports.yml`.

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
├── nginx/ssl/                # self-signed cert: CN=ckc-solution.com,
│                             #   expires 2027-08-06; swap for CF origin cert
├── backend/ frontend/ auth-service/ nginx/ scripts/ docs/
└── build.log, up.log         # last build/up output
```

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

## 5. Verified Working (2026-08-06)

- Frontend served at `https://DEPLOYMENT_HOST_REDACTED:8443/` (external access confirmed)
- HTTP 8081 → 301 to HTTPS
- `/api/*` → FastAPI (auth-gated, 401 without token), `/api/auth/*` → Better Auth
- Admin login `admin@ckc-solution.com` succeeds via `POST /api/auth/sign-in/email`
- Catalog seeded (8 products); admin portal user linked

## 6. Known Gaps / Pending

| Gap | Impact | Fix |
|---|---|---|
| `SMTP_PASSWORD` is a placeholder in `/opt/ckc/.env` | Outbound email (reset/verification) fails | Set the real `mail@quadrate.lk` secret, restart `alphatrade-auth` |
| DNS not configured for `ckc-solution.com` | Portal reachable only by IP:8443 | Cloudflare A records → `DEPLOYMENT_HOST_REDACTED`; the provided API token currently returns 403 on zone `34aa3d52…` — it needs `Zone:DNS:Edit` + `Zone:Zone:Read` |
| Self-signed TLS cert | Browser warnings | Issue a Cloudflare origin cert once zone access works; drop it into `nginx/ssl/{fullchain,privkey}.pem`, restart nginx |
| Ports 80/443 owned by l4l-caddy | CKC not on standard ports | After DNS goes live: repoint via caddy route or drop `docker-compose.ports.yml` and free 80/443 |
| ufw inactive | All container-published ports exposed | Consider enabling ufw with 22/80/443 (+ temp 8081/8443) once edge routing is final |
| No backups for `ckc_pgdata` | Data loss risk | Add a scheduled `pg_dump` (l4l has a backup image pattern to copy) |

## 7. Redeploy Procedure (from a local checkout)

1. Build archive of `backend/ frontend/ auth-service/ nginx/ scripts/ docs/`
   + compose files (exclude `node_modules`, `dist`, `.git`) → upload to `/opt/ckc`
2. On the host: the compose invocation from §4 (`up -d --build`)
3. Migrations run automatically as one-shot services before `app`/`auth-service` start

Deployment fixes that made this rollout possible are committed in `75ad061`
(ES2022 tsconfig, lockfile sync, `PYTHONPATH=/code`, seed env/command fixes).
