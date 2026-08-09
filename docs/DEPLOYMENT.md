# Deployment Guide — ALPHA TRADE CENTRE Portal

Target: **VPS `DEPLOYMENT_HOST_REDACTED`** (`/opt/ckc`) behind a **Cloudflare Tunnel**.

| Public hostname | Serves |
|---|---|
| `https://alphatradecentre.com` (+ `www`) | Buyer portal SPA |
| `https://admin.alphatradecentre.com` | Admin Console SPA |
| `https://superadmin.alphatradecentre.com` | Super Admin SPA |
| `https://api.alphatradecentre.com` | API (`/api/auth/*` → auth-service, `/api/*` → FastAPI) |
| `https://cdn.alphatradecentre.com` | Product images via RustFS (S3-compatible object storage) |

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
                         ├─ alphatradecentre.com / www       → buyer SPA  (Vite build)
                         ├─ admin.alphatradecentre.com       → admin SPA  (Vite build)
                         ├─ superadmin.alphatradecentre.com  → super-admin SPA  (Vite build)
                         ├─ api.alphatradecentre.com
                         │    ├─ /api/auth/* → alphatrade-auth  (Better Auth, :3000)
                         │    └─ /api/*      → alphatrade-app   (FastAPI, :8000)
                         └─ cdn.alphatradecentre.com          → alphatrade-rustfs (:9000)
                                 (nginx rewrites URL → /<bucket>/<key> path-style)
```

| Component | Where |
|---|---|
| App root on VPS | `/opt/ckc` (canonical layout — see §3.2) |
| Compose files | `docker-compose.yml` + `docker-compose.prod.yml` + `docker-compose.ports.yml` (host-only, remaps nginx to `127.0.0.1:8081` / `127.0.0.1:8443`) |
| Secrets | `/opt/ckc/.env` (mode `0600`, never committed) |
| TLS (edge→origin) | Cloudflare Origin CA cert at `nginx/ssl/fullchain.pem` + `privkey.pem` (expires 2041-08-02) |
| Tunnel | `ckc-portal`, ID `43f8822b-974a-4d86-8cb7-951752e0ea94`, remote-managed config, systemd unit `cloudflared.service` |
| DNS | Proxied CNAMEs `@`, `www`, `api`, `admin`, `superadmin`, `cdn` → `<tunnel-id>.cfargotunnel.com` |
| Object storage | `alphatrade-rustfs` (RustFS, S3-compatible), data in `rustfs_data` volume, bucket `products` |
| Monorepo toolchain | `pnpm` workspaces: `buyers-frontend` (`alpha-trade-portal`), `admin-frontend` (`alpha-trade-admin`), `super-admin-frontend` (`alpha-trade-super-admin`), `packages/shared` (`@alphatrade/shared`), `auth-service` (`alpha-trade-auth-service`) |

---

## 2. Pre-deployment checklist

Run through **every** item before touching the VPS.

### 2.1 Local code health

```bash
# aggregate test (runs pytest + all three typechecks + auth build + Vitest)
pnpm test
# explicit per-app checks
pnpm run build:buyers-frontend     # tsc -b + vite build
pnpm run build:admin-frontend      # tsc -b + vite build
pnpm run build:super-admin-frontend  # tsc -b + vite build
pnpm --filter alpha-trade-admin run test
pnpm --filter alpha-trade-auth-service run build
```

- [ ] `pnpm test` green — pytest 26, Vitest 4, all three typechecks, auth build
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
| `AUTH_BASE_URL` | Public auth URL | `https://api.alphatradecentre.com` |
| `AUTH_JWT_ISSUER` | JWT `iss` claim | Must match backend expectation |
| `AUTH_JWT_AUDIENCE` | JWT `aud` claim | Default `alpha-trade-fastapi` |
| `AUTH_JWKS_URL` | Backend fetches JWKS | `https://api.alphatradecentre.com/api/auth/jwks` |
| `AUTH_TRUSTED_ORIGINS` | Better Auth CORS/CSRF allow-list | `https://alphatradecentre.com,https://www.alphatradecentre.com,https://admin.alphatradecentre.com,https://superadmin.alphatradecentre.com` |
| `CORS_ORIGINS` | FastAPI CORS allow-list | Same four UI origins |
| `VITE_API_URL` | Baked into frontend bundle | `https://api.alphatradecentre.com/api` |
| `SMTP_HOST/PORT/USERNAME/PASSWORD/FROM/DISPLAY_NAME` | Outbound mail | Office365 `mail@quadrate.lk` configured; display name `QTS Mail Service` |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | One-shot admin seed | Used by `seed-auth` only |
| `INTERNAL_AUTH_ADMIN_TOKEN` | Auth-service admin API token | Session revocation, MFA reset, password reset — used by backend |
| `SEED_SUPER_ADMIN_EMAIL` / `SEED_SUPER_ADMIN_PASSWORD` | One-shot super admin seed | Used by `seed-auth` only |
| `SEED_SUPER_ADMIN_NAME` | Super admin display name | Default `Super Administrator` |
| `SEED_SUPER_ADMIN_BUSINESS` | Super admin business name | Default `ALPHA TRADE CENTRE` |
| `RUSTFS_ACCESS_KEY` | RustFS S3 access key | `alphatrade` |
| `RUSTFS_SECRET_KEY` | RustFS S3 secret key | Must match across `rustfs`, `rustfs-init`, and `app` services |
| `RUSTFS_BUCKET` | Object storage bucket name | `products` |
| `RUSTFS_ENDPOINT` | Internal S3 API URL | `http://rustfs:9000` (Docker network) |
| `RUSTFS_PUBLIC_URL` | Public CDN base URL | `https://cdn.alphatradecentre.com` — baked into image URLs stored in DB |
| `GEMINI_API_KEY` | Server-side Gemini API secret for image enhancement | Required in production secrets; never expose to the browser or commit |
| `GEMINI_MODEL` | Approved Gemini image model | `gemini-3.1-flash-image` |
| `GEMINI_WORKER_ENABLED` | Enable the background enhancement worker | `true` |
| `GEMINI_OUTPUT_SIZE` | Square output size in pixels | `1200` |
| `GEMINI_OUTPUT_QUALITY` | WebP quality | `88` |

Before deploying, sanity-check the live file:

```bash
ssh root@<vps> "grep -E '^(AUTH_BASE_URL|AUTH_JWT_ISSUER|CORS_ORIGINS|AUTH_TRUSTED_ORIGINS|VITE_API_URL)=' /opt/ckc/.env"
```

> **If `.env` is ever lost** (rm, bad rsync, etc.) you can reconstruct it from the
> running containers: `docker inspect alphatrade-{db,app,auth}` exposes every
> variable compose interpolated. Seed password can't be recovered (hashed in DB)
> — use a placeholder and only set a real value before re-running `seed-auth`.

### 2.4 Infrastructure preconditions

- [ ] `cloudflared` service active: `systemctl is-active cloudflared` → `active`
- [ ] Tunnel ingress includes every public hostname (CF Zero Trust dashboard →
      `ckc-portal` → Public Hostnames): `alphatradecentre.com`, `www.alphatradecentre.com`,
      `api.alphatradecentre.com`, `admin.alphatradecentre.com`, `superadmin.alphatradecentre.com`, `cdn.alphatradecentre.com`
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
3. Create `docker-compose.ports.yml` (VPS-only; see §3.2)
4. Populate `nginx/ssl/fullchain.pem` + `privkey.pem` (Origin CA or placeholder)
5. `docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.ports.yml up -d --build`
6. Run seed services (§4)
7. Add every public hostname to the tunnel ingress (§3.4)

### 3.2 Routine redeploy

#### (a) Ship sources from the local repo

Use **per-directory rsync** with `--delete` so removed files (e.g. deleted
components) are cleaned up on the VPS. **Do NOT** pass multiple source
directories in one rsync invocation — rsync flattens them into the destination
root and corrupts the layout.

```bash
# from the repo root
export SSHPASS='<vps-root-password>'
RSYNC_RSH='sshpass -e ssh -o PreferredAuthentications=password -o PubkeyAuthentication=no'

for d in backend buyers-frontend admin-frontend super-admin-frontend packages auth-service scripts docs nginx; do
  RSYNC_RSH="$RSYNC_RSH" rsync -az --delete \
    --exclude node_modules --exclude dist --exclude .vite --exclude '*.tsbuildinfo' \
    --exclude '/ssl/' --exclude '/acme/' --exclude '/cache/' \
    "$d" root@DEPLOYMENT_HOST_REDACTED:/opt/ckc/
done

for f in docker-compose.yml docker-compose.prod.yml pnpm-workspace.yaml pnpm-lock.yaml package.json; do
  RSYNC_RSH="$RSYNC_RSH" rsync -az "$f" root@DEPLOYMENT_HOST_REDACTED:/opt/ckc/
done
```

> **Never sync `docker-compose.ports.yml` from the repo** — it does not exist in
> git. It is a VPS-only file that remaps nginx to `127.0.0.1:8081`/`127.0.0.1:8443`
> and unpublishes `app`. If it's ever lost, recreate it on the VPS:
>
> ```yaml
> services:
>   nginx:
>     ports: !override
>       - "127.0.0.1:8081:80"
>       - "127.0.0.1:8443:443"
>       - "127.0.0.1:8443:443/udp"
>   app:
>     ports: !override []
> ```

#### (b) Verify the VPS layout

```bash
ssh root@<vps> 'cd /opt/ckc && ls -A'
# expected (no stray files at root):
# .env  admin-frontend  auth-service  backend  buyers-frontend
# docker-compose.{yml,prod.yml,ports.yml}  docs  nginx
# package.json  packages  pnpm-{lock.yaml,workspace.yaml}  scripts
```

If you see stray files at root (`app/`, `src/`, `tests/`, `Dockerfile`,
`alembic.ini`, `*.md` at root, etc.) — they're leftovers from a previous bad
rsync. Remove them; they aren't referenced by compose.

#### (c) Rebuild and bring up

```bash
ssh root@<vps>
cd /opt/ckc
FILES="-f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.ports.yml"

# long builds — wrap with nohup and poll
nohup docker compose $FILES up -d --build app auth-service nginx > up.log 2>&1 &
tail -f up.log
# Ctrl-C once you see "Container alphatrade-nginx Started"
```

- Migrations run automatically as one-shot services (`ckc-migrate-1`,
  `ckc-auth-migrate-1`) **before** `app`/`auth-service` start; both must exit 0.
- Rebuild only what changed to cut downtime, e.g. `up -d --build auth-service`
  or `up -d --build nginx` (the frontend is built **inside** the nginx image).

### 3.3 Tunnel / DNS / cert (only when those change)

- Tunnel config: edit in Cloudflare Zero Trust dashboard, then
  `systemctl restart cloudflared`
- Origin cert renewal: issue a new cert from a fresh CSR (Origin CA API,
  `request_type: origin-ecc`), write to `nginx/ssl/fullchain.pem`, keep the
  matching private key as `privkey.pem`, rebuild/restart `nginx`

### 3.4 Adding a new public hostname

When a new subdomain (e.g. `partners.alphatradecentre.com`) needs to be served:

1. **DNS** — Cloudflare dashboard → `alphatradecentre.com` → DNS → Add record:
   - Type: `CNAME`, Name: `<sub>`, Target: `<tunnel-id>.cfargotunnel.com`,
     Proxy status: **Proxied** (orange cloud)
   - Or via API:
     ```bash
     curl -X POST "https://api.cloudflare.com/client/v4/zones/$ZONE_ID/dns_records" \
       -H "X-Auth-Email: $CF_EMAIL" -H "X-Auth-Key: $CF_KEY" \
       -H "Content-Type: application/json" \
       --data '{"type":"CNAME","name":"<sub>","content":"<tunnel-id>.cfargotunnel.com","proxied":true,"ttl":1}'
     ```
2. **Tunnel ingress** — Zero Trust → Tunnels → `ckc-portal` → Public Hostnames
   → Add: `<sub>.alphatradecentre.com` → `http://127.0.0.1:8081`. Insert **before**
   the `http_status:404` catch-all.
3. **nginx** — add a `server_name <sub>.alphatradecentre.com;` block in
   `nginx/nginx.conf`, rebuild nginx image, restart.
4. **CORS / auth origins** — if the new hostname is a UI origin, append it to
   both `AUTH_TRUSTED_ORIGINS` and `CORS_ORIGINS` in `.env`, restart
   `auth-service` + `app`.
5. **DNS propagation** — Cloudflare's authoritative DNS answers within seconds;
   your local resolver may take up to ~30 min. Verify with
   `dig @1.1.1.1 <sub>.alphatradecentre.com +short`.

---

## 4. Seeding (idempotent, run after schema changes or fresh DB)

```bash
cd /opt/ckc
FILES="-f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.ports.yml"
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
FILES="-f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.ports.yml"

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
so that a public URL like `https://cdn.alphatradecentre.com/products/abc-123.jpg`
correctly maps to `http://rustfs:9000/products/products/abc-123.jpg` internally.

| Layer | URL |
|---|---|
| Public CDN | `https://cdn.alphatradecentre.com/products/abc-123.jpg` |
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
- [ ] If SMTP changed: send a test mail via the internal endpoint and confirm
      no nodemailer errors in `docker logs alphatrade-auth`
- [ ] Confirm `SMS_PROVIDER=disabled` until the real gateway is configured; never use `console` in production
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

### 5.3 Local (origin) checks on the VPS

All origin requests must carry `X-Forwarded-Proto: https` — nginx returns `301`
to plain HTTP so direct visitors are redirected.

```bash
H='X-Forwarded-Proto: https'
curl -s -o /dev/null -w 'buyer  -> %{http_code}\n' -H "$H" http://127.0.0.1:8081/
curl -s -o /dev/null -w 'admin  -> %{http_code}\n' -H "$H" -H 'Host: admin.alphatradecentre.com' http://127.0.0.1:8081/
curl -s           -w 'api     -> %{http_code}\n' -H "$H" -H 'Host: api.alphatradecentre.com'  http://127.0.0.1:8081/api/health
```

- [ ] Buyer UI → `200`; Admin UI → `200`; API health → `{"status":"ok"}`
- [ ] Plain HTTP without the forwarded proto → `301` (redirect only for direct visitors)

### 5.4 Public checks through the tunnel

Use a **real browser User-Agent** — Cloudflare Browser Integrity Check
returns `403 error 1010` for `curl`/`urllib` defaults.

```bash
UA='Mozilla/5.0'
curl -s -A "$UA" -o /dev/null -w '%{http_code}\n' https://alphatradecentre.com/
curl -s -A "$UA" -o /dev/null -w '%{http_code}\n' https://www.alphatradecentre.com/
curl -s -A "$UA" -o /dev/null -w '%{http_code}\n' https://admin.alphatradecentre.com/
curl -s -A "$UA" -o /dev/null -w '%{http_code}\n' https://superadmin.alphatradecentre.com/
curl -s -A "$UA" https://api.alphatradecentre.com/api/health
curl -s -A "$UA" -o /dev/null -w '%{http_code}\n' https://cdn.alphatradecentre.com/products/test.jpg
```

- [ ] All three UI hosts → `200` with valid TLS
- [ ] API health → `{"status":"ok"}`
- [ ] Admin page contains `<title>ALPHA TRADE CENTRE | Admin Console</title>`
- [ ] CDN → `200` for a known image key (or `404` for a valid-but-missing key;
      `403` if the bucket policy wasn't applied; `501` at root `/` is normal —
      S3 API doesn't serve a webpage there)

### 5.5 Auth + CORS end-to-end

```bash
# preflight
curl -s -i -A "$UA" -X OPTIONS https://api.alphatradecentre.com/api/auth/sign-in/email \
  -H 'Origin: https://alphatradecentre.com' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type' | head -8
# admin login
curl -s -A "$UA" https://api.alphatradecentre.com/api/auth/sign-in/email \
  -H 'Content-Type: application/json' -H 'Origin: https://alphatradecentre.com' \
  -d '{"email":"<admin-email>","password":"<admin-password>"}'
```

- [ ] Preflight → `204` with `access-control-allow-origin: https://alphatradecentre.com`
      and `access-control-allow-credentials: true`
- [ ] Login → `200` returning `token` + `user`
- [ ] FastAPI side: `OPTIONS https://api.alphatradecentre.com/api/products/` → CORS headers echoed

### 5.6 Frontend bundle wiring

```bash
# buyer bundle must reference the API subdomain, not same-origin "/api"
curl -s -A "$UA" https://alphatradecentre.com/ | grep -o '/assets/index-[^"]*\.js'
curl -s -A "$UA" https://alphatradecentre.com/<that-file> | grep -o 'https://api.alphatradecentre.com/api'

# admin bundle — same check
curl -s -A "$UA" https://admin.alphatradecentre.com/ | grep -o '/assets/index-[^"]*\.js'
```

- [ ] Bundle contains `https://api.alphatradecentre.com/api`
      (if missing: `VITE_API_URL` absent from `.env` or nginx image not rebuilt)

### 5.7 l4l non-interference proof

```bash
docker ps --format '{{.Names}} {{.Status}}' | grep l4l
```

- [ ] All 6 l4l containers running with **unchanged** uptimes vs §2.4

### 5.8 Browser smoke test

- [ ] Load `https://alphatradecentre.com`, sign in with a real buyer account
- [ ] Load `https://admin.alphatradecentre.com`, sign in with the admin account
- [ ] Catalog renders, one authenticated API call succeeds (network tab shows
      requests to `api.alphatradecentre.com` with credentials)
- [ ] Admin dashboard loads orders/buyers/catalog sections without console errors

---

## 6. Rollback

1. `git checkout <last-known-good-commit>` locally, re-upload the file set (§3.2)
2. `docker compose $FILES up -d --build`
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
| Local POST to nginx gets `405` | request hit static location (wrong/no Host header) | test with `Host: api.alphatradecentre.com` or via the public domain |
| VPS root polluted with `app/`, `src/`, `tests/`, stray `*.md` at `/opt/ckc` | multi-source rsync flattened into destination | always use **per-directory** rsync (§3.2a); never `rsync -a d1 d2 d3 dest/` |
| `nginx: [emerg] cannot load certificate` on rebuild | `nginx/ssl/fullchain.pem` missing | recreate the Origin CA cert (or a placeholder) before rebuilding; nginx refuses to start without it |
| Admin sign-in gets `403` / CSRF error | `AUTH_TRUSTED_ORIGINS` missing the admin origin | append `https://admin.alphatradecentre.com` to both `AUTH_TRUSTED_ORIGINS` and `CORS_ORIGINS` |
| New subdomain returns `000` / NXDOMAIN | DNS or tunnel ingress missing | follow §3.4 step-by-step; verify with `dig @1.1.1.1 <host>` |
| `.env` wiped after rsync | `rsync --delete` on a wrong source dir | reconstruct from `docker inspect` of the running containers (§2.3) |
| `docker-compose.ports.yml` missing | never committed; deleted by bad rsync | recreate from the template in §3.2(a) |
| `rustfs-init`: `python: can't open file '…/init-rustfs-bucket.py'` | `backend/Dockerfile` didn't COPY the script | add `COPY scripts/init-rustfs-bucket.py ./scripts/init-rustfs-bucket.py` to the Dockerfile; `docker compose build --no-cache rustfs-init` |
| CDN returns `404` for uploaded objects | RustFS uses **path-style** URLs (`/<bucket>/<key>`) not virtual-hosted | nginx CDN location blocks need `rewrite ^ /products$uri break;` before `proxy_pass http://rustfs` |
| CDN returns `403 AccessDenied` | Bucket has no public-read policy | `scripts/init-rustfs-bucket.py` sets the policy automatically; for existing buckets run the policy snippet manually via `docker exec alphatrade-app python -c "…"` |
| CDN returns `501` at root `/` | Normal — S3 API doesn't serve a landing page | Only object paths (`/products/<key>`) return content; this is expected |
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
| ufw inactive | Published ports exposed | Enable ufw (22 + l4l's 80/443); CKC only needs 8081 from localhost |
| Origin cert is a placeholder (self-signed) | Edge TLS is fine (Cloudflare terminates), but the cert on disk doesn't match the Cloudflare Origin CA record | Re-issue via Cloudflare Origin CA API and replace `nginx/ssl/fullchain.pem` + `privkey.pem` |

---

## 10. Quick reference

```bash
# full stack status
ssh root@<vps> "docker ps -a --format '{{.Names}} | {{.Status}}'"

# tunnel
ssh root@<vps> "systemctl status cloudflared --no-pager | head -5"

# standard compose invocation (always all three files)
FILES="-f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.ports.yml"
docker compose $FILES up -d --build

# origin-side health (must carry X-Forwarded-Proto)
H='X-Forwarded-Proto: https'
ssh root@<vps> "curl -s -H '$H' -H 'Host: api.alphatradecentre.com' http://127.0.0.1:8081/api/health"
```

Related docs: [`VPS-INFRASTRUCTURE.md`](./VPS-INFRASTRUCTURE.md) — host specs,
container inventory, tunnel details, and the l4l isolation rule.
