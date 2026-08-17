# Deployment Guide — ALPHA TRADE CENTRE Portal

> Test-only OTP tracing: `OTP_TRACE_ENABLED=true` is permitted in non-production environments and can be queried with `npm run test:otp -- <recipient> [purpose]`. For AI/CI automation, enable autonomous mode with `E2E_AUTONOMOUS_OTP=true` (alias: `E2E_OTP_SOURCE=logs`, alias: `E2E_OTP_RETRIEVAL=logs`) so e2e helpers read structured OTP traces from auth logs instead of Mailpit. If logs are collected to a file, set `OTP_TRACE_LOG_PATH` in auth and `OTP_TRACE_LOG_FILE` on the test host/runner. Alternatively override `TEST_AUTH_COMPOSE_FILE` and `TEST_AUTH_CONTAINER_NAME` in `scripts/read-test-otp.sh`. In staging, set `ENVIRONMENT=staging` (or another non-production value) and `OTP_TRACE_ENABLED=true`. Production still rejects OTP tracing and forces `AUTH_RATE_LIMIT_ENABLED=true`.

Target: production VPS (`/opt/ckc`) behind a **Cloudflare Tunnel**.

Set the deployment domain once and derive every public hostname from it:

```bash
export BASE_DOMAIN="<production-domain>"
export BUYER_URL="https://${BASE_DOMAIN}"
export ADMIN_URL="https://admin.${BASE_DOMAIN}"
export SUPER_ADMIN_URL="https://superadmin.${BASE_DOMAIN}"
export API_URL="https://api.${BASE_DOMAIN}"
export CDN_URL="https://cdn.${BASE_DOMAIN}"
```

| Public hostname | Serves |
|---|---|
| `https://${BASE_DOMAIN}` (+ `www`) | Buyer portal SPA |
| `https://admin.${BASE_DOMAIN}` | Admin Console SPA |
| `https://superadmin.${BASE_DOMAIN}` | Super Admin SPA |
| `https://api.${BASE_DOMAIN}` | API (`/api/auth/*` → auth-service, `/api/*` → FastAPI) |
| `https://cdn.${BASE_DOMAIN}` | Product images via RustFS (S3-compatible object storage) |

> **Hard constraint:** the `l4l` stack on this VPS is live production. Never
> modify, restart, or route through anything l4l (Caddy owns ports 80/443).
> All portal traffic flows through the outbound-only Cloudflare Tunnel to
> `127.0.0.1:8081`. See `docs/VPS-INFRASTRUCTURE.md`.

---

## 1. Architecture at a glance

```
Browser ─► Cloudflare edge (TLS terminated)
             └─► cloudflared (systemd, outbound QUIC dial — nothing inbound)
                   └─► http://127.0.0.1:8081 (alphatrade-nginx)
                         ├─ ${BASE_DOMAIN} / www             → buyer SPA  (Vite build)
                         ├─ admin.${BASE_DOMAIN}             → admin SPA  (Vite build)
                         ├─ superadmin.${BASE_DOMAIN}        → super-admin SPA  (Vite build)
                         ├─ api.${BASE_DOMAIN}
                         │    ├─ /api/auth/* → alphatrade-auth  (Better Auth, :3000)
                         │    └─ /api/*      → alphatrade-app   (FastAPI, :8000)
                         └─ cdn.${BASE_DOMAIN}                → alphatrade-rustfs (:9000)
                                 (nginx rewrites URL → /<bucket>/<key> path-style)
```

| Component | Where |
|---|---|
| App root on VPS | `/opt/ckc` (canonical layout — see §3.2) |
| Compose files | `docker-compose.yml` + `docker-compose.prod.yml` (PostgreSQL and RustFS are unpublished; Nginx, Grafana, and Loki are loopback-only; FastAPI currently inherits host port 8000 from the base file) |
| Secrets | `/opt/ckc/.env` (mode `0600`, never committed) |
| Domain configuration | `BASE_DOMAIN`; Compose derives SPA, API, auth, CORS, CDN, and Nginx hostnames from it or the corresponding explicit variables |
| TLS (edge→origin) | Cloudflare Origin CA cert at `nginx/ssl/fullchain.pem` + `privkey.pem` (current certificate expires 2041-08-05) |
| Tunnel | `ckc-portal`, ID `43f8822b-974a-4d86-8cb7-951752e0ea94`, remote-managed config, systemd unit `cloudflared.service` |
| DNS | Proxied CNAMEs `@`, `www`, `api`, `admin`, `superadmin`, `cdn` → `<tunnel-id>.cfargotunnel.com` |
| Object storage | `alphatrade-rustfs` (RustFS, S3-compatible), data in `rustfs_data` volume, bucket `products` |
| Monorepo toolchain | `pnpm` workspaces: `buyers-frontend` (`alpha-trade-portal`), `admin-frontend` (`alpha-trade-admin`), `super-admin-frontend` (`alpha-trade-super-admin`), `packages/shared` (`@alphatrade/shared`), `auth-service` (`alpha-trade-auth-service`) |

---

## 2. Pre-deployment checklist

Run through **every** item before touching the VPS.

### 2.1 Local code health

```bash
# Aggregate test: backend pytest, shared tests, all three frontend suites,
# and auth-service typecheck/tests.
npm run test
# Aggregate production build: all frontends, backend compile, auth service,
# and the E2E TypeScript project.
npm run build

# Run these when database, Compose, or browser-critical flows changed.
npm run test:integration
npm run test:e2e
docker compose -f docker-compose.yml -f docker-compose.prod.yml config --quiet
```

- [ ] `npm run test` green; do not rely on hard-coded test counts in this runbook
- [ ] `npm run build` green
- [ ] `git status` clean or changes committed; you know exactly which files will ship
- [ ] If you changed frontend env-dependent code, confirm `VITE_API_URL` handling
      (`packages/shared/src/auth/auth-client.ts` reads it; nginx Dockerfile bakes it
      in at build time via `ARG`/`ENV`)
- [ ] If you added a new public hostname (e.g. a new subdomain), plan the Cloudflare
      steps in §3.4 **before** you push the deploy
- [ ] If you changed `AUTH_TRUSTED_ORIGINS` or `CORS_ORIGINS`, make sure the new
      origin is in both lists in `.env` on the VPS (or add it during this deploy)

### 2.2 File set

The deployment ships **only** these paths:

```
backend/  buyers-frontend/  admin-frontend/  super-admin-frontend/  packages/  auth-service/
nginx/    scripts/          docs/
docker-compose.yml  docker-compose.prod.yml
pnpm-workspace.yaml  pnpm-lock.yaml  package.json
```

**Excluded** (rsync `--exclude`): `node_modules`, `dist`, `.vite`, `*.tsbuildinfo`,
and inside `nginx/` the mount directories `ssl/`, `acme/`, `cache/`.

### 2.3 Environment variables (VPS `/opt/ckc/.env`)

| Variable | Purpose | Notes |
|---|---|---|
| `DB_PASSWORD` | Postgres auth | Generated once; changing it breaks the existing volume |
| `BETTER_AUTH_SECRET` | Better Auth sessions | Rotate = all sessions invalidated |
| `INTERNAL_MAIL_TOKEN` | Guards `POST /internal/mail/send` | Shared by app + auth-service |
| `BASE_DOMAIN` | Base for every public hostname | Required by `docker-compose.prod.yml`; do not embed the current domain in source |
| `AUTH_BASE_URL` | Public auth URL | `https://api.${BASE_DOMAIN}` |
| `AUTH_JWT_ISSUER` | JWT `iss` claim | Must match backend expectation |
| `AUTH_JWT_AUDIENCE` | JWT `aud` claim | Default `alpha-trade-fastapi` |
| `AUTH_JWKS_URL` | Backend fetches JWKS | `https://api.${BASE_DOMAIN}/api/auth/jwks` |
| `AUTH_TRUSTED_ORIGINS` | Better Auth CORS/CSRF allow-list | Buyer, `www`, Admin, and Super Admin origins derived from `BASE_DOMAIN` |
| `CORS_ORIGINS` | FastAPI CORS allow-list | Same four UI origins |
| `VITE_API_URL` | Optional frontend build override | Production defaults to same-origin `/api` through Nginx; set an absolute URL only for a deliberate non-standard build |
| `MAIL_PROVIDER` | Centralized outbound provider | Production currently uses `resend`; supported values are `resend` and `smtp` |
| `RESEND_API_KEY` | Resend HTTPS API credential | Runtime-required when `MAIL_PROVIDER=resend`; never commit or expose it to a frontend |
| `RESEND_API_BASE_URL` | Resend API endpoint | Defaults to `https://api.resend.com` |
| `SMTP_HOST/PORT/USERNAME/PASSWORD` | SMTP fallback transport | Runtime-required only when `MAIL_PROVIDER=smtp`; current Compose interpolation still requires `SMTP_PASSWORD` in production so keep the fallback secret configured |
| `SMTP_FROM` / `SMTP_DISPLAY_NAME` | Shared sender identity | Used by both Resend and SMTP; production sender is `mail@alphatradecentre.com` with display name `Alpha Trade Centre` |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | One-shot admin seed | Used by `seed-auth` only |
| `INTERNAL_AUTH_ADMIN_TOKEN` | Auth-service admin API token | Session revocation, MFA reset, password reset — used by backend |
| `SEED_SUPER_ADMIN_EMAIL` / `SEED_SUPER_ADMIN_PASSWORD` | One-shot super admin seed | Used by `seed-auth` only |
| `SEED_SUPER_ADMIN_NAME` | Super admin display name | Default `Super Administrator` |
| `SEED_SUPER_ADMIN_BUSINESS` | Super admin business name | Default `ALPHA TRADE CENTRE` |
| `RUSTFS_ACCESS_KEY` | RustFS S3 access key | `alphatrade` |
| `RUSTFS_SECRET_KEY` | RustFS S3 secret key | Must match across `rustfs`, `rustfs-init`, and `app` services |
| `RUSTFS_BUCKET` | Object storage bucket name | `products` |
| `RUSTFS_ENDPOINT` | Internal S3 API URL | `http://rustfs:9000` (Docker network) |
| `RUSTFS_PUBLIC_URL` | Public CDN base URL | `https://cdn.${BASE_DOMAIN}` — baked into image URLs stored in DB |
| `PRODUCT_UPLOAD_TTL_HOURS` / `PRODUCT_UPLOAD_CLEANUP_INTERVAL_SECONDS` | Staged product-image retention and cleanup cadence | Defaults `1` hour / `900` seconds |
| `MIN_IMAGE_DIMENSION_PX` / `MAX_IMAGE_DIMENSION_PX` | Decoded image dimension validation | Defaults `200` / `6000` pixels |
| `RESERVATION_EXPIRY_DAYS` / `RESERVATION_EXPIRY_INTERVAL_SECONDS` / `RESERVATION_EXPIRY_BATCH_SIZE` | Expire abandoned submitted-order reservations | Defaults `7` / `3600` / `100` |
| `OUTBOX_PENDING_WARNING_THRESHOLD` / `OUTBOX_FAILED_WARNING_THRESHOLD` | Backlog health thresholds | Defaults `50` / `1` |
| `GEMINI_API_KEY` | Server-side Gemini API secret for image enhancement | Required in production secrets; never expose to the browser or commit |
| `GEMINI_MODEL` | Approved Gemini image model | `gemini-3.1-flash-image` |
| `GEMINI_WORKER_ENABLED` | Enable the background enhancement worker | `true` |
| `GEMINI_MAX_ATTEMPTS` / `GEMINI_REQUEST_TIMEOUT_SECONDS` | Per-image retry limit and bounded provider request time | Defaults `3` / `120` seconds |
| `GEMINI_OUTPUT_SIZE` | Square output size in pixels | `1200` |
| `GEMINI_OUTPUT_QUALITY` | WebP quality | `88` |
| `GRAFANA_ADMIN_PASSWORD` | Grafana administrator secret | Required by the production override; no production default |
| `LOKI_RETENTION_PERIOD` | Loki retention window | Defaults to `14d`; applies to the loopback-only observability profile |

Before deploying, sanity-check the live file:

```bash
ssh root@<vps> "grep -E '^(AUTH_BASE_URL|AUTH_JWT_ISSUER|CORS_ORIGINS|AUTH_TRUSTED_ORIGINS|VITE_API_URL)=' /opt/ckc/.env"
```

Mail secret validation is provider-aware inside `auth-service`: Resend requires
`RESEND_API_KEY`; SMTP requires `SMTP_PASSWORD`. `MAIL_FALLBACK_PROVIDER=smtp`
automatically retries a failed Resend request through SMTP without changing the
message template or exposing either provider secret. The current production
Compose override additionally requires the SMTP fallback secret even while
Resend is primary. Keep both provider secrets VPS-only and rotate them
independently.

> **If `.env` is ever lost** (rm, bad rsync, etc.) you can reconstruct it from the
> running containers: `docker inspect alphatrade-{db,app,auth}` exposes every
> variable compose interpolated. Seed password can't be recovered (hashed in DB)
> — use a placeholder and only set a real value before re-running `seed-auth`.

### 2.4 Infrastructure preconditions

- [ ] `cloudflared` service active: `systemctl is-active cloudflared` → `active`
- [ ] Tunnel ingress includes every public hostname (CF Zero Trust dashboard →
      `ckc-portal` → Public Hostnames): `${BASE_DOMAIN}`, `www.${BASE_DOMAIN}`,
      `api.${BASE_DOMAIN}`, `admin.${BASE_DOMAIN}`, `superadmin.${BASE_DOMAIN}`, `cdn.${BASE_DOMAIN}`
      — all → `http://127.0.0.1:8081`
- [ ] DNS for every hostname is a **proxied** CNAME to `<tunnel-id>.cfargotunnel.com`
- [ ] Origin CA cert present and unexpired:
      `openssl x509 -in /opt/ckc/nginx/ssl/fullchain.pem -noout -enddate`
      (nginx **refuses to start** if this file is missing — an empty `nginx/ssl/`
      directory will crash the rebuild)
- [ ] Free disk > 5 GB: `df -h /`
- [ ] l4l baseline snapshot (so you can prove it stayed untouched):
      `docker ps --format '{{.Names}} {{.Status}}' | grep l4l` — record uptimes
      before and after

---

## 3. Deploy

### 3.1 First-time bootstrap (reference only — already done)

1. Upload the file set (§3.2) to `/opt/ckc`
2. Create `.env` with generated secrets (`chmod 600`)
3. Populate `nginx/ssl/fullchain.pem` + `privkey.pem` with a valid Cloudflare Origin CA certificate (never use a placeholder in production)
4. `docker compose -f docker-compose.yml -f docker-compose.prod.yml build`, then `--profile observability up -d`
6. Run seed services (§4)
7. Add every public hostname to the tunnel ingress (§3.4)

### 3.2 Routine redeploy

#### (a) Ship sources from the local repo

Use **per-directory rsync** with `--delete` so removed files (e.g. deleted
components) are cleaned up on the VPS. **Do NOT** pass multiple source
directories in one rsync invocation — rsync flattens them into the destination
root and corrupts the layout.

```bash
# from the repo root; use a protected deployment key, not password auth
export DEPLOY_KEY="$HOME/.ssh/alphatrade-vps"
RSYNC_RSH="ssh -i $DEPLOY_KEY -o IdentitiesOnly=yes"

for d in backend buyers-frontend admin-frontend super-admin-frontend packages auth-service scripts docs nginx; do
  RSYNC_RSH="$RSYNC_RSH" rsync -az --delete \
    --exclude node_modules --exclude dist --exclude .vite --exclude '*.tsbuildinfo' \
    --filter 'protect ssl/***' --filter 'protect acme/***' --filter 'protect cache/***' \
    --exclude ssl --exclude acme --exclude cache \
    "$d" root@DEPLOYMENT_HOST_REDACTED:/opt/ckc/
done

for f in docker-compose.yml docker-compose.prod.yml pnpm-workspace.yaml pnpm-lock.yaml package.json; do
  RSYNC_RSH="$RSYNC_RSH" rsync -az "$f" root@DEPLOYMENT_HOST_REDACTED:/opt/ckc/
done
```

Verify the host fingerprint before first use. Never put an SSH password,
Cloudflare credential, or API key in this runbook or shell history.
The `protect` filters are mandatory: an exclusion alone is not a sufficient
guarantee that a remote-only certificate directory survives `--delete` across
all rsync invocation styles.

> Port overrides (Nginx localhost binding, db/rustfs unpublish) are in
> `docker-compose.prod.yml`. FastAPI currently retains the base file's
> `8000:8000` publication; do not route public traffic to it. No separate ports
> file is needed.

#### (b) Verify the VPS layout

```bash
ssh root@<vps> 'cd /opt/ckc && ls -A'
# expected (no stray files at root):
# .env  admin-frontend  auth-service  backend  buyers-frontend
# docker-compose.{yml,prod.yml}  docs  nginx
# package.json  packages  pnpm-{lock.yaml,workspace.yaml}  scripts
```

If you see stray files at root (`app/`, `src/`, `tests/`, `Dockerfile`,
`alembic.ini`, `*.md` at root, etc.) — they're leftovers from a previous bad
rsync. Remove them; they aren't referenced by compose.

#### (c) Rebuild and bring up

```bash
ssh root@<vps>
cd /opt/ckc
FILES="-f docker-compose.yml -f docker-compose.prod.yml"

# long builds — wrap with nohup and poll; this VPS Compose version requires
# build and up as separate commands
nohup sh -c "docker compose $FILES build app auth-service nginx worker && docker compose $FILES up -d app auth-service nginx worker" > up.log 2>&1 &
tail -f up.log
# Ctrl-C once you see "Container alphatrade-nginx Started"
```

- Migrations run automatically as one-shot services (`ckc-migrate-1`,
  `ckc-auth-migrate-1`) **before** `app`/`auth-service` start; both must exit 0.
- The current Alembic head is `020_media_library`. Confirm it
  after deployment with `docker compose $FILES exec -T db psql -U alphatrade
  -d alphatrade -Atc 'select version_num from alembic_version'`.
- Rebuild only what changed to cut downtime, e.g. `docker compose $FILES build
  auth-service && docker compose $FILES up -d auth-service`, or the equivalent
  for `nginx` (the frontend is built **inside** the nginx image).

When a release changes PostgreSQL, a migration, or observability configuration,
do not use the application-only command above. Validate the merged model, take a
backup, and reconcile the affected services explicitly:

```bash
docker compose $FILES config --quiet
mkdir -p backups
docker compose $FILES exec -T db pg_dump -U alphatrade -d alphatrade -Fc \
  > "backups/alphatrade-$(date +%Y%m%d-%H%M%S).dump"
docker compose $FILES --profile observability up -d db loki vector grafana
docker compose $FILES up --build migrate auth-migrate
docker compose $FILES up -d app auth-service nginx worker
```

PostgreSQL is `postgres:18.4-alpine`, uses the `pgdata18` volume mounted at
`/var/lib/postgresql`, and has a 2 GB production memory limit. The current
four-vCPU profile sets 512 MB `shared_buffers`, worker asynchronous I/O
(`io_method=worker`, four I/O workers), SSD planner/concurrency values, WAL
compression, 15-minute checkpoints, proactive autovacuum thresholds, I/O/WAL
timing, and `pg_stat_statements`. It intentionally retains PostgreSQL durability
defaults. Never attach the retired PostgreSQL 16 data volume to PostgreSQL 18.

### 3.3 Tunnel / DNS / cert (only when those change)

- Tunnel config: edit in Cloudflare Zero Trust dashboard, then
  `systemctl restart cloudflared`
- Origin cert renewal: issue a new certificate from the authenticated Cloudflare
  dashboard for the apex and wildcard hostnames, install the matching files in
  `nginx/ssl/`, validate with `openssl x509`, then rebuild/restart `nginx`.
  Global Cloudflare API-key automation is intentionally not documented here;
  rotate that credential separately when the owner is ready.

### 3.4 Adding a new public hostname

When a new subdomain (for example `partners.${BASE_DOMAIN}`) needs to be served:

1. **DNS** — Cloudflare dashboard → the `BASE_DOMAIN` zone → DNS → Add record:
   - Type: `CNAME`, Name: `<sub>`, Target: `<tunnel-id>.cfargotunnel.com`,
     Proxy status: **Proxied** (orange cloud)
   - Use the authenticated Cloudflare dashboard for DNS changes; do not copy a
     global API key into shell history or deployment files. A scoped API token
     can be introduced later if DNS automation is required.
2. **Tunnel ingress** — Zero Trust → Tunnels → `ckc-portal` → Public Hostnames
   → Add: `<sub>.${BASE_DOMAIN}` → `http://127.0.0.1:8081`. Insert **before**
   the `http_status:404` catch-all.
3. **nginx** — add the derived hostname to `nginx/nginx.conf`; production
   substitutes `__BASE_DOMAIN__` from the `BASE_DOMAIN` build argument. Rebuild
   Nginx after changing routing.
4. **CORS / auth origins** — if the new hostname is a UI origin, append it to
   both `AUTH_TRUSTED_ORIGINS` and `CORS_ORIGINS` in `.env`, restart
   `auth-service` + `app`.
5. **DNS propagation** — Cloudflare's authoritative DNS answers within seconds;
   your local resolver may take up to ~30 min. Verify with
   `dig @1.1.1.1 <sub>.${BASE_DOMAIN} +short`.

---

## 4. Seeding (idempotent, run after schema changes or fresh DB)

```bash
cd /opt/ckc
FILES="-f docker-compose.yml -f docker-compose.prod.yml"
docker compose $FILES --profile seed build seed-auth seed   # REQUIRED: run does not rebuild
docker compose $FILES --profile seed run --rm seed-auth     # Better Auth admin identity
docker compose $FILES --profile seed run --rm seed          # catalog + portal_users
```

> **Pitfall:** `docker compose run` reuses the existing image — always `build`
> the seed services after changing their source.

---

## 4b. RustFS / CDN bootstrap (one-time; re-run if bucket or policy is lost)

The `rustfs-init` one-shot service creates the `products` bucket and applies a
public-read policy so the CDN can serve objects without signed URLs. It depends
on `alphatrade-rustfs` being healthy.

```bash
cd /opt/ckc
FILES="-f docker-compose.yml -f docker-compose.prod.yml"

# Build (the init script lives in backend/Dockerfile — must be COPYed there)
docker compose $FILES build --no-cache rustfs-init

# Run — idempotent; safe to re-execute
docker compose $FILES run --rm rustfs-init
# expect: Bucket 'products' created successfully  (or 'already exists')
#         Public-read bucket policy set
```

> **Pitfall:** after editing `backend/Dockerfile` (e.g. adding a new `COPY`
> line), `docker compose run` will silently reuse the **old** image. Always
> `build --no-cache` first.

If the init service can't be used, apply the bucket policy manually:

```bash
docker exec alphatrade-app python -c "
import boto3, json
s3 = boto3.client('s3', endpoint_url='http://rustfs:9000',
    aws_access_key_id='alphatrade', aws_secret_access_key='<RUSTFS_SECRET_KEY>')
policy = {'Version':'2012-10-17','Statement':[{'Sid':'PublicRead','Effect':'Allow',
    'Principal':'*','Action':['s3:GetObject'],'Resource':['arn:aws:s3:::products/*']}]}
s3.put_bucket_policy(Bucket='products', Policy=json.dumps(policy))
print('done')
"
```

### CDN URL anatomy

RustFS uses **path-style** S3 addressing: `http://rustfs:9000/<bucket>/<key>`.
The nginx CDN proxy prepends the bucket name via `rewrite ^ /products$uri break;`
so that a public URL like `${CDN_URL}/products/abc-123.jpg`
correctly maps to `http://rustfs:9000/products/products/abc-123.jpg` internally.

| Layer | URL |
|---|---|
| Public CDN | `${CDN_URL}/products/abc-123.jpg` |
| nginx (inside container) | `GET /products/abc-123.jpg` → rewrite → `/products/products/abc-123.jpg` |
| RustFS S3 API | `GET /products/products/abc-123.jpg` → bucket=`products`, key=`products/abc-123.jpg` |

---

## 5. Post-deployment checks

Run in order; stop and roll back (§6) on any failure.

### 5.1 Containers

```bash
docker ps -a --format '{{.Names}} | {{.Status}}' | sort
```

- [ ] `alphatrade-db`, `alphatrade-app`, `alphatrade-auth`, `alphatrade-rustfs` → `Up … (healthy)`
- [ ] `alphatrade-nginx` → `Up`
- [ ] `ckc-migrate-1`, `ckc-auth-migrate-1` → `Exited (0)`
- [ ] No restart loops: `docker ps -a` shows stable uptimes
- [ ] Send a test OTP through the selected `MAIL_PROVIDER`; for Resend confirm
      successful API delivery, and for SMTP confirm no transport errors in
      `docker logs alphatrade-auth`. Do not log the OTP or provider secret.
- [ ] Configure `SMS_PROVIDER=textlk`, `TEXTLK_API_TOKEN`, and an approved `TEXTLK_SENDER_ID`; never use `console` or the Text.lk demo sender for production OTPs
- [ ] Review the `Buyer phone backfill` migrated/skipped summary from `auth-migrate`

### 5.2 Logs

```bash
docker logs alphatrade-app    --tail 30
docker logs alphatrade-auth   --tail 30
docker logs alphatrade-nginx  --tail 30
docker logs alphatrade-rustfs --tail 30
```

- [ ] No `emerg`/`error`/tracebacks; uvicorn workers booted; auth "listening on 3000"
- [ ] Outbox flusher ticked at least once (look for `flush_pending` activity in
      `alphatrade-app` logs after a few minutes; silent on idle is fine)
- [ ] RustFS reports `ready: true` in health endpoint
- [ ] Production observability health check:

  ```bash
  curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/health
  curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3100/ready
  ```

  Grafana and Loki are loopback-only in production. Use SSH tunnelling or the
  authenticated Super Admin log APIs; never publish ports `3001` or `3100`.

- [ ] Super Admin Database Operations lists only allowlisted entities and
      returns paginated, read-only, redacted records (25 per page in the UI).
- [ ] Super Admin Live Logs discovers Loki sources, supports bounded filters,
      five-second live polling, CSV/JSON export, and correlation-ID traces.

- [ ] Use correlation IDs for incident queries from a Super Admin token:

  ```bash
  curl -H "Authorization: Bearer <super-admin-jwt>" \
    "http://localhost:8000/api/v1/system/logs/<correlation-id>"
  curl -H "Authorization: Bearer <super-admin-jwt>" \
    "http://localhost:8000/api/super-admin/logs?service=alphatrade-app&level=error&limit=200"
  ```

### 5.3 Local (origin) checks on the VPS

All origin requests must carry `X-Forwarded-Proto: https` — nginx returns `301`
to plain HTTP so direct visitors are redirected.

```bash
H='X-Forwarded-Proto: https'
curl -s -o /dev/null -w 'buyer  -> %{http_code}\n' -H "$H" http://127.0.0.1:8081/
curl -s -o /dev/null -w 'admin  -> %{http_code}\n' -H "$H" -H "Host: admin.${BASE_DOMAIN}" http://127.0.0.1:8081/
curl -s           -w 'api     -> %{http_code}\n' -H "$H" -H "Host: api.${BASE_DOMAIN}" http://127.0.0.1:8081/api/health/ready
```

Confirm the PostgreSQL version, migration, extension, and selected tuning after
a database-affecting release:

```bash
docker compose $FILES exec -T db psql -U alphatrade -d alphatrade -Atc 'show server_version'
docker compose $FILES exec -T db psql -U alphatrade -d alphatrade -Atc 'select version_num from alembic_version'
docker compose $FILES exec -T db psql -U alphatrade -d alphatrade -Atc \
  "select extname from pg_extension where extname = 'pg_stat_statements'"
docker compose $FILES exec -T db psql -U alphatrade -d alphatrade -Atc \
  "show io_method; show shared_buffers; show track_io_timing; show track_wal_io_timing"
```

- [ ] Buyer UI → `200`; Admin UI → `200`; API readiness → `{"status":"ready", ...}`
- [ ] Plain HTTP without the forwarded proto → `301` (redirect only for direct visitors)

### 5.4 Public checks through the tunnel

Use a **real browser User-Agent** — Cloudflare Browser Integrity Check
returns `403 error 1010` for `curl`/`urllib` defaults.

```bash
UA='Mozilla/5.0'
curl -s -A "$UA" -o /dev/null -w '%{http_code}\n' "$BUYER_URL/"
curl -s -A "$UA" -o /dev/null -w '%{http_code}\n' "https://www.${BASE_DOMAIN}/"
curl -s -A "$UA" -o /dev/null -w '%{http_code}\n' "$ADMIN_URL/"
curl -s -A "$UA" -o /dev/null -w '%{http_code}\n' "$SUPER_ADMIN_URL/"
curl -s -A "$UA" "$API_URL/api/health/ready"
curl -s -A "$UA" -o /dev/null -w '%{http_code}\n' "$CDN_URL/products/test.jpg"
```

- [ ] All three UI hosts → `200` with valid TLS
- [ ] API readiness → `{"status":"ready", ...}`
- [ ] Admin page contains `<title>ALPHA TRADE CENTRE | Admin Console</title>`
- [ ] CDN → `200` for a known image key (or `404` for a valid-but-missing key;
      `403` if the bucket policy wasn't applied; `501` at root `/` is normal —
      S3 API doesn't serve a webpage there)

### 5.5 Auth + CORS end-to-end

```bash
# preflight
curl -s -i -A "$UA" -X OPTIONS "$API_URL/api/auth/sign-in/email" \
  -H "Origin: $BUYER_URL" \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type' | head -8
# admin login
curl -s -A "$UA" "$API_URL/api/auth/sign-in/email" \
  -H 'Content-Type: application/json' -H "Origin: $BUYER_URL" \
  -d '{"email":"<admin-email>","password":"<admin-password>"}'
```

- [ ] Preflight → `204` with `access-control-allow-origin: ${BUYER_URL}`
      and `access-control-allow-credentials: true`
- [ ] Login → `200` returning `token` + `user`
- [ ] FastAPI side: `OPTIONS ${API_URL}/api/products/` → CORS headers echoed

### 5.6 Frontend bundle wiring

```bash
# buyer bundle must use same-origin "/api" for browser auth/session calls
curl -s -A "$UA" "$BUYER_URL/" | grep -o '/assets/index-[^"]*\.js'
curl -s -A "$UA" "$BUYER_URL/<that-file>" | grep -F '"/api"' | head

# admin bundle — same check
curl -s -A "$UA" "$ADMIN_URL/" | grep -o '/assets/index-[^"]*\.js'
```

- [ ] Bundle contains the `/api` base path and does not require the API host for
      browser auth/session requests (if missing: `VITE_API_URL` was not `/api`
      in `.env` or the nginx image was not rebuilt)

### 5.7 l4l non-interference proof

```bash
docker ps --format '{{.Names}} {{.Status}}' | grep l4l
```

- [ ] All 6 l4l containers running with **unchanged** uptimes vs §2.4

### 5.8 Browser smoke test

- [ ] Load `${BUYER_URL}`, sign in with a real buyer account
- [ ] Load `${ADMIN_URL}`, sign in with the admin account
- [ ] Catalog renders, one authenticated API call succeeds (network tab shows
      same-origin `/api` requests with credentials)
- [ ] Admin dashboard loads orders/buyers/catalog sections without console errors

---

## 6. Rollback

1. `git checkout <last-known-good-commit>` locally, re-upload the file set (§3.2)
2. `docker compose $FILES build`, then `docker compose $FILES --profile observability up -d`
3. Re-run post-checks §5.1–§5.5
4. Database migrations are forward-only (Alembic); if a migration itself is
   bad, restore from the latest `pg_dump` — which is why backups (§8) matter

---

## 7. Known pitfalls (learned in production)

| Symptom | Cause | Fix |
|---|---|---|
| `TS2550 Array.at()` during docker build | tsconfig target too low | `target`/`lib` = `ES2022` in `buyers-frontend/tsconfig.json` |
| `npm ci` EUSAGE lockfile drift | package-lock out of sync | `pnpm install --lockfile-only`, commit the lockfile |
| migrate: `ModuleNotFoundError: No module named 'app'` | alembic env imports app package | `ENV PYTHONPATH=/code` in `backend/Dockerfile` |
| `INTERNAL_MAIL_TOKEN is required` | missing from auth-migrate env | declared in `docker-compose.prod.yml` |
| seed-auth: `tsx: not found` | image ships only `dist/` | command `node dist/seed-admin.js` |
| seed-admin: bind-param count mismatch / ON CONFLICT error | duplicate `$n` / no unique constraint | explicit delete-then-insert for the credential account |
| Preflight `404` from auth | Better Auth doesn't answer OPTIONS | Hono `cors()` middleware + OPTIONS route in `auth-service/src/server.ts` |
| Frontend calls same-origin `/api` | `VITE_API_URL` not baked in | `ARG`/`ENV VITE_API_URL` in `nginx/Dockerfile`, rebuild nginx |
| Public curls return `403 error 1010` | CF Browser Integrity Check | send a browser `User-Agent` |
| PowerShell mangles remote commands | quote escaping | put commands in a script file instead of inline SSH |
| Local POST to nginx gets `405` | request hit static location (wrong/no Host header) | test with `Host: api.${BASE_DOMAIN}` or via the public domain |
| VPS root polluted with `app/`, `src/`, `tests/`, stray `*.md` at `/opt/ckc` | multi-source rsync flattened into destination | always use **per-directory** rsync (§3.2a); never `rsync -a d1 d2 d3 dest/` |
| `nginx: [emerg] cannot load certificate` on rebuild | `nginx/ssl/fullchain.pem` missing | install a valid Cloudflare Origin CA certificate before rebuilding; nginx refuses to start without it |
| Admin sign-in gets `403` / CSRF error | `AUTH_TRUSTED_ORIGINS` missing the admin origin | append `https://admin.${BASE_DOMAIN}` to both `AUTH_TRUSTED_ORIGINS` and `CORS_ORIGINS` |
| Compose requests `SMTP_PASSWORD` while Resend is active | Production override interpolates the SMTP fallback secret before startup | Keep a rotated SMTP fallback secret configured; runtime delivery still follows `MAIL_PROVIDER=resend` |
| Auth service rejects mail configuration | Selected provider secret is missing or `MAIL_PROVIDER` is invalid | Use `resend` with `RESEND_API_KEY`, or `smtp` with `SMTP_PASSWORD`; never use both as active providers |
| New subdomain returns `000` / NXDOMAIN | DNS or tunnel ingress missing | follow §3.4 step-by-step; verify with `dig @1.1.1.1 <host>` |
| `.env` wiped after rsync | `rsync --delete` on a wrong source dir | reconstruct from `docker inspect` of the running containers (§2.3) |
| `docker-compose.ports.yml` references in old commands | Consolidated into `docker-compose.prod.yml` | Use only `-f docker-compose.yml -f docker-compose.prod.yml` |
| `rustfs-init`: `python: can't open file '…/init-rustfs-bucket.py'` | `backend/Dockerfile` didn't COPY the script | add `COPY scripts/init-rustfs-bucket.py ./scripts/init-rustfs-bucket.py` to the Dockerfile; `docker compose build --no-cache rustfs-init` |
| CDN returns `404` for uploaded objects | RustFS uses **path-style** URLs (`/<bucket>/<key>`) not virtual-hosted | nginx CDN location blocks need `rewrite ^ /products$uri break;` before `proxy_pass http://rustfs` |
| CDN returns `403 AccessDenied` | Bucket has no public-read policy | `scripts/init-rustfs-bucket.py` sets the policy automatically; for existing buckets run the policy snippet manually via `docker exec alphatrade-app python -c "…"` |
| CDN returns `403 AccessDenied` at root `/` | Normal for the S3-compatible API surface | Test a known object path (`/products/<key>`), not the CDN root |
| `docker compose run` uses stale image | compose reuses the previously built image | always `docker compose build` (or `build --no-cache`) before `run` after Dockerfile changes |

---

## 8. Backups

Nightly cron (`30 2 * * *`) runs `scripts/backup-to-neon.sh`: full
`pg_dump --clean --if-exists` of `alphatrade` piped into the external Neon
Postgres in a single transaction (idempotent full restore each run). Log:
`/var/log/ckc-backup.log`. The Neon URL lives root-only in
`/etc/ckc-backup.env` on the VPS (never committed).

Post-backup check:

```bash
ssh root@<vps> "tail -2 /var/log/ckc-backup.log"
# expect: 'ckc backup done, neon public tables: 19'
```

> Neon's pooler may return an empty `search_path` between sessions — verify
> restored rows with schema-qualified names (`public.products`).

---

## 9. Outstanding gaps

| Gap | Impact | Fix |
|---|---|---|
| ufw inactive / FastAPI host binding | Port 8000 is inherited from the base Compose file and may be reachable directly | Add a production `ports: !override []` for `app` in a future config change; until then block port 8000 at the host firewall and use only the Cloudflare Tunnel through Nginx |
| Cloudflare API-key rotation is deferred | DNS/tunnel changes remain dashboard-managed until the owner rotates the exposed key | Rotate it separately, then prefer a scoped token for automation |

---

## 10. Quick reference

```bash
# full stack status
ssh root@<vps> "docker ps -a --format '{{.Names}} | {{.Status}}'"

# tunnel
ssh root@<vps> "systemctl status cloudflared --no-pager | head -5"

# standard compose invocation
FILES="-f docker-compose.yml -f docker-compose.prod.yml"
docker compose $FILES build
docker compose $FILES --profile observability up -d

# origin-side health (must carry X-Forwarded-Proto)
H='X-Forwarded-Proto: https'
ssh root@<vps> "curl -s -H '$H' -H 'Host: api.${BASE_DOMAIN}' http://127.0.0.1:8081/api/health/ready"
```

Related docs: [`VPS-INFRASTRUCTURE.md`](./VPS-INFRASTRUCTURE.md) — host specs,
container inventory, tunnel details, and the l4l isolation rule.
