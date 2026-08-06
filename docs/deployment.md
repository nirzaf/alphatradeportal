# Deployment Guide — Alpha Trade Center Portal

Target: **VPS `DEPLOYMENT_HOST_REDACTED`** (`/opt/ckc`) behind a **Cloudflare Tunnel**.
Domains: UI on `https://ckc-solution.com` (+ `www`), API on `https://api.ckc-solution.com`.

> **Hard constraint:** the `l4l` stack on this VPS is live production. Never
> modify, restart, or route through anything l4l (Caddy owns ports 80/443).
> All portal traffic flows through the outbound-only Cloudflare Tunnel to
> `127.0.0.1:8081`. See `docs/vps-infrastructure.md`.

---

## 1. Architecture at a glance

```
Browser ─► Cloudflare edge (TLS terminated)
             └─► cloudflared (systemd, outbound QUIC dial — nothing inbound)
                   └─► http://127.0.0.1:8081 (alphatrade-nginx)
                         ├─ ckc-solution.com / www → static frontend (Vite build)
                         └─ api.ckc-solution.com
                              ├─ /api/auth/* → alphatrade-auth  (Better Auth, :3000)
                              └─ /api/*      → alphatrade-app   (FastAPI, :8000)
```

| Component | Where |
|---|---|
| App root on VPS | `/opt/ckc` |
| Compose files | `docker-compose.yml` + `docker-compose.prod.yml` + `docker-compose.ports.yml` (host-only, remaps nginx to 8081/8443) |
| Secrets | `/opt/ckc/.env` (mode `0600`, never committed) |
| TLS (edge→origin) | Cloudflare Origin CA cert at `nginx/ssl/fullchain.pem` + `privkey.pem` (expires 2041-08-02) |
| Tunnel | `ckc-portal`, ID `43f8822b-974a-4d86-8cb7-951752e0ea94`, remote-managed config, systemd unit `cloudflared.service` |
| DNS | Proxied CNAMEs `@`, `www`, `api` → `<tunnel-id>.cfargotunnel.com` |

---

## 2. Pre-deployment checklist

Run through **every** item before touching the VPS.

### 2.1 Local code health

- [ ] `buyers-frontend`: `npm run build` passes (runs `tsc -b` + `vite build`)
- [ ] `admin-frontend`: `npm run build` passes and `npm test` (Vitest) is green
- [ ] `backend`: `pytest` (or the repo's test command) green
- [ ] `auth-service`: `npm run build` (tsc) passes
- [ ] `git status` clean or changes committed; you know exactly which files will ship
- [ ] If you changed any frontend env-dependent code, confirm `VITE_API_URL`
      handling (`packages/shared/src/auth/auth-client.ts` reads it; nginx Dockerfile
      bakes it in at build time via `ARG`/`ENV`)

### 2.2 File set

The deployment ships only these paths (everything else — `node_modules`,
`dist`, `.git`, `tmp/` — is excluded):

```
backend/  buyers-frontend/  admin-frontend/  packages/  auth-service/  nginx/  scripts/  docs/
docker-compose.yml  docker-compose.prod.yml  pnpm-workspace.yaml  pnpm-lock.yaml  package.json
```

### 2.3 Environment variables (VPS `/opt/ckc/.env`)

| Variable | Purpose | Notes |
|---|---|---|
| `DB_PASSWORD` | Postgres auth | Generated once; changing it breaks the existing volume |
| `BETTER_AUTH_SECRET` | Better Auth sessions | Rotate = all sessions invalidated |
| `INTERNAL_MAIL_TOKEN` | Guards `POST /internal/mail/send` | Shared by app + auth-service |
| `AUTH_BASE_URL` | Public auth URL | `https://api.ckc-solution.com` |
| `AUTH_JWT_ISSUER` | JWT `iss` claim | Must match backend expectation |
| `AUTH_JWT_AUDIENCE` | JWT `aud` claim | Default `alpha-trade-fastapi` |
| `AUTH_JWKS_URL` | Backend fetches JWKS | `https://api.ckc-solution.com/api/auth/jwks` |
| `AUTH_TRUSTED_ORIGINS` | Better Auth CORS/CSRF allow-list | `https://ckc-solution.com,https://www.ckc-solution.com,https://admin.ckc-solution.com` |
| `CORS_ORIGINS` | FastAPI CORS allow-list | Same three UI origins |
| `VITE_API_URL` | Baked into frontend bundle | `https://api.ckc-solution.com/api` |
| `SMTP_HOST/PORT/USERNAME/PASSWORD/FROM` | Outbound mail | Office365 `mail@quadrate.lk` configured; display name `QTS Mail Service` |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | One-shot admin seed | Used by `seed-auth` only |

Before deploying, sanity-check the live file:

```bash
ssh root@<vps> "grep -E '^(AUTH_BASE_URL|AUTH_JWT_ISSUER|CORS_ORIGINS|AUTH_TRUSTED_ORIGINS|VITE_API_URL)=' /opt/ckc/.env"
```

### 2.4 Infrastructure preconditions

- [ ] `cloudflared` service active: `systemctl is-active cloudflared` → `active`
- [ ] Tunnel ingress still points at `http://127.0.0.1:8081` (CF Zero Trust dashboard)
- [ ] Origin CA cert present and unexpired:
      `openssl x509 -in /opt/ckc/nginx/ssl/fullchain.pem -noout -enddate`
- [ ] Free disk > 5 GB: `df -h /`
- [ ] l4l baseline snapshot (so you can prove it stayed untouched):
      `docker ps --format '{{.Names}} {{.Status}}' | grep l4l`
      — record uptimes before and after

---

## 3. Deploy

### 3.1 First-time bootstrap (already done once; reference only)

1. Upload the file set (§2.2) to `/opt/ckc`
2. Create `.env` with generated secrets (`chmod 600`)
3. Create `docker-compose.ports.yml` (remaps nginx `8081:80` / `8443:443`,
   unpublishes `app`)
4. `docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.ports.yml up -d --build`
5. Run seed services (§4)

### 3.2 Routine redeploy

```bash
# local: ship changed sources to the VPS (SFTP/rsync of the §2.2 file set)
# then on the VPS:
cd /opt/ckc
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  -f docker-compose.ports.yml up -d --build
```

Notes:

- Migrations run automatically as one-shot services (`ckc-migrate-1`,
  `ckc-auth-migrate-1`) **before** `app`/`auth-service` start; both must exit 0.
- Rebuild only what changed to cut downtime, e.g. `up -d --build auth-service`
  or `up -d --build nginx` (the frontend is built **inside** the nginx image).
- Long builds: wrap with `nohup ... > up.log 2>&1 &` and poll `tail up.log`.

### 3.3 Tunnel / DNS / cert (only when those change)

- Tunnel config: edit in Cloudflare Zero Trust dashboard, then
  `systemctl restart cloudflared`
- Origin cert renewal: issue a new cert from a fresh CSR (Origin CA API,
  `request_type: origin-ecc`), write to `nginx/ssl/fullchain.pem`, keep the
  matching private key as `privkey.pem`, rebuild/restart `nginx`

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

## 5. Post-deployment checks

Run in order; stop and roll back (§6) on any failure.

### 5.1 Containers

```bash
docker ps -a --format '{{.Names}} | {{.Status}}' | sort
```

- [ ] `alphatrade-db`, `alphatrade-app`, `alphatrade-auth` → `Up … (healthy)`
- [ ] `alphatrade-nginx` → `Up`
- [ ] `ckc-migrate-1`, `ckc-auth-migrate-1` → `Exited (0)`
- [ ] No restart loops: `docker ps -a` shows stable uptimes
- [ ] If SMTP changed: send a test mail via the internal endpoint and confirm
      no nodemailer errors in `docker logs alphatrade-auth`

### 5.2 Logs

```bash
docker logs alphatrade-app   --tail 30
docker logs alphatrade-auth  --tail 30
docker logs alphatrade-nginx --tail 30
```

- [ ] No `emerg`/`error`/tracebacks; uvicorn workers booted; auth "listening on 3000"

### 5.3 Local (origin) checks on the VPS

```bash
curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Forwarded-Proto: https' http://127.0.0.1:8081/
curl -s -H 'X-Forwarded-Proto: https' -H 'Host: api.ckc-solution.com' http://127.0.0.1:8081/api/health
```

- [ ] UI → `200`; API health → `{"status":"ok"}`
- [ ] Plain HTTP without the forwarded proto → `301` (redirect only for direct visitors)

### 5.4 Public checks through the tunnel

Use a **real browser User-Agent** — Cloudflare Browser Integrity Check
returns `403 error 1010` for `curl`/`urllib` defaults.

```bash
curl -s -A 'Mozilla/5.0' -o /dev/null -w '%{http_code}\n' https://ckc-solution.com/
curl -s -A 'Mozilla/5.0' -o /dev/null -w '%{http_code}\n' https://www.ckc-solution.com/
curl -s -A 'Mozilla/5.0' https://api.ckc-solution.com/api/health
```

- [ ] Both UI hosts → `200` with valid TLS
- [ ] API health → `{"status":"ok"}`

### 5.5 Auth + CORS end-to-end

```bash
# preflight
curl -s -i -A 'Mozilla/5.0' -X OPTIONS https://api.ckc-solution.com/api/auth/sign-in/email \
  -H 'Origin: https://ckc-solution.com' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type' | head -8
# admin login
curl -s -A 'Mozilla/5.0' https://api.ckc-solution.com/api/auth/sign-in/email \
  -H 'Content-Type: application/json' -H 'Origin: https://ckc-solution.com' \
  -d '{"email":"<admin-email>","password":"<admin-password>"}'
```

- [ ] Preflight → `204` with `access-control-allow-origin: https://ckc-solution.com`
      and `access-control-allow-credentials: true`
- [ ] Login → `200` returning `token` + `user`
- [ ] FastAPI side: `OPTIONS https://api.ckc-solution.com/api/products/` → CORS headers echoed

### 5.6 Frontend bundle wiring

```bash
# the JS bundle must reference the API subdomain, not same-origin "/api"
curl -s -A 'Mozilla/5.0' https://ckc-solution.com/ | grep -o '/assets/index-[^"]*\.js'
curl -s -A 'Mozilla/5.0' https://ckc-solution.com/<that-file> | grep -o 'https://api.ckc-solution.com/api'
```

- [ ] Bundle contains `https://api.ckc-solution.com/api`
      (if missing: `VITE_API_URL` absent from `.env` or nginx image not rebuilt)

### 5.7 l4l non-interference proof

```bash
docker ps --format '{{.Names}} {{.Status}}' | grep l4l
```

- [ ] All 6 l4l containers running with **unchanged** uptimes vs §2.4

### 5.8 Browser smoke test

- [ ] Load `https://ckc-solution.com`, sign in with a real account
- [ ] Catalog renders, one authenticated API call succeeds (network tab shows
      requests to `api.ckc-solution.com` with credentials)

---

## 6. Rollback

1. `git checkout <last-known-good-commit>` locally, re-upload the file set (§3.2)
2. `docker compose $FILES up -d --build`
3. Re-run post-checks §5.1–§5.5
4. Database migrations are forward-only (Alembic); if a migration itself is
   bad, restore from the latest `pg_dump` — which is why backups (§8 gap) matter

---

## 7. Known pitfalls (learned in production)

| Symptom | Cause | Fix |
|---|---|---|
| `TS2550 Array.at()` during docker build | tsconfig target too low | `target`/`lib` = `ES2022` in `buyers-frontend/tsconfig.json` |
| `npm ci` EUSAGE lockfile drift | package-lock out of sync | `npm install --package-lock-only`, commit the lockfile |
| migrate: `ModuleNotFoundError: No module named 'app'` | alembic env imports app package | `ENV PYTHONPATH=/code` in `backend/Dockerfile` |
| `INTERNAL_MAIL_TOKEN is required` | missing from auth-migrate env | declared in `docker-compose.prod.yml` |
| seed-auth: `tsx: not found` | image ships only `dist/` | command `node dist/seed-admin.js` |
| seed-admin: bind-param count mismatch / ON CONFLICT error | duplicate `$n` / no unique constraint | explicit delete-then-insert for the credential account |
| Preflight `404` from auth | Better Auth doesn't answer OPTIONS | Hono `cors()` middleware + OPTIONS route in `auth-service/src/server.ts` |
| Frontend calls same-origin `/api` | `VITE_API_URL` not baked in | `ARG`/`ENV VITE_API_URL` in `nginx/Dockerfile`, rebuild nginx |
| Public curls return `403 error 1010` | CF Browser Integrity Check | send a browser `User-Agent` |
| PowerShell mangles remote commands | quote escaping | put commands in a script file instead of inline SSH |
| Local POST to nginx gets `405` | request hit static location (wrong/no Host header) | test with `Host: api.ckc-solution.com` or via the public domain |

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

## 9. Outstanding gaps

| Gap | Impact | Fix |
|---|---|---|
| ufw inactive | Published ports exposed | Enable ufw (22 + l4l's 80/443); CKC only needs 8081 from localhost |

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
```

Related docs: [`vps-infrastructure.md`](./vps-infrastructure.md) — host specs,
container inventory, tunnel details, and the l4l isolation rule.
