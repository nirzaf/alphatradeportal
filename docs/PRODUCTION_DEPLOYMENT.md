# ALPHA TRADE CENTRE production deployment

The production stack is a single VPS deployment at `/opt/ckc`, published through
the `ckc-portal` Cloudflare Tunnel:

`Internet → Cloudflare edge → cloudflared → Nginx → Better Auth/FastAPI → PostgreSQL`

All public names are variable-driven. Set `BASE_DOMAIN` in the protected
deployment environment; production Compose and the Nginx build derive the
buyer, `www`, Admin, Super Admin, API, CDN, auth, CORS, and frontend API names
from it. Do not replace those expressions with a hard-coded production domain.

The frontend is compiled into the production Nginx image. Better Auth owns authentication migrations; Alembic owns portal and audit tables. Production seeding creates the catalog and one administrator from deployment secrets; it does not create demo buyers or sample orders.

The Nginx image builds three independent SPAs from the pnpm workspace: the buyer portal (`buyers-frontend/`) is served from `/usr/share/nginx/html/`, the Admin Console (`admin-frontend/`) from `/usr/share/nginx/admin/`, and the Super Admin portal (`super-admin-frontend/`) from `/usr/share/nginx/super-admin/`. Route `${BASE_DOMAIN}`, `www.${BASE_DOMAIN}`, `admin.${BASE_DOMAIN}`, `superadmin.${BASE_DOMAIN}`, `api.${BASE_DOMAIN}`, and `cdn.${BASE_DOMAIN}` to `http://127.0.0.1:8081`; Super Admin remains an independent workspace and hostname.

## Production mail delivery

The auth service is the centralized mail gateway for authentication and
business messages. Production currently uses `MAIL_PROVIDER=resend`, the
verified sender `mail@alphatradecentre.com`, and display name `Alpha Trade
Centre`. `RESEND_API_KEY` is a VPS-only secret and must never be committed,
returned to a browser, or logged.

SMTP remains the rollback provider and can also be configured as the automatic
fallback with `MAIL_FALLBACK_PROVIDER=smtp`. Set `MAIL_PROVIDER=smtp` to use
`SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`, and
`SMTP_DISPLAY_NAME`; TLS verification remains enabled. Runtime validation is
provider-aware: Resend requires `RESEND_API_KEY`, while SMTP requires
`SMTP_PASSWORD`. The current `docker-compose.prod.yml` also interpolates
`SMTP_PASSWORD` as required before container startup, so retain a rotated SMTP
fallback secret even while Resend is active.

## Gemini product-image enhancement

The image enhancement worker is server-side only. Set `GEMINI_API_KEY` in the deployment secret environment after revoking any key shared during development. Do not place it in source control, Vite variables, runtime settings, browser responses, or logs. The safe production defaults are `GEMINI_MODEL=gemini-3.1-flash-image`, `GEMINI_OUTPUT_SIZE=1200`, and `GEMINI_OUTPUT_QUALITY=88`. The Super Admin portal can disable processing and adjust approved non-secret settings; it cannot read or change the API key.

Apply the Alembic migrations before starting the application workers. The current
backend head is `014_product_optimistic_lock`; migration 011 adds catalog
filter/sort and full-text indexes, migration 013 owns staged image uploads, and
migration 014 prevents silent overwrites from concurrent Admin edits. Product saves and uploads
never queue Gemini automatically: an Admin or Super Admin must explicitly
select and queue images. Generated WebP candidates remain separate from
immutable originals and any previously approved derivative. Buyers use a
candidate only after an Admin approves it; rejected, failed, queued, and
processing candidates never affect the catalog.

The Super Admin workspace includes two operational surfaces backed by FastAPI
rather than direct browser access to infrastructure:

- **Database Operations** lists an explicit allowlist of portal entities and
  returns read-only, paginated records. Search, filter, and sort fields are
  allowlisted per entity; PostgreSQL transactions are read-only with a
  two-second statement timeout. Sensitive values are redacted and oversized
  values are truncated.
- **Live Logs** queries Loki through bounded, audited endpoints, supports source,
  level, phrase, and time filters, polls new entries every five seconds in live
  mode, exports bounded CSV/JSON results, and reconstructs a request by
  correlation ID. Loki and Grafana remain inaccessible from the public network.

## Prerequisites

- A VPS with Docker Engine and Docker Compose v2.24.4 or newer (`!override` is used in the production override).
- Cloudflare Tunnel public-hostname routes for `${BASE_DOMAIN}`, `www.${BASE_DOMAIN}`, `admin.${BASE_DOMAIN}`, `superadmin.${BASE_DOMAIN}`, `api.${BASE_DOMAIN}`, and `cdn.${BASE_DOMAIN}`, all routed to the same Nginx container.
- A valid Cloudflare Origin CA certificate for the apex and wildcard hostnames installed in `nginx/ssl/`; edge DNS stays proxied through Cloudflare.
- A protected `.env` file created from `.env.example` with `BASE_DOMAIN`, strong database/auth/internal tokens, RustFS and Gemini secrets, seed credentials, `GRAFANA_ADMIN_PASSWORD`, and mail secrets appropriate to `MAIL_PROVIDER`. For current Resend production configure `RESEND_API_KEY` and retain the SMTP fallback secret required by Compose interpolation.
- `SMS_PROVIDER=textlk`, `TEXTLK_API_TOKEN`, and an approved `TEXTLK_SENDER_ID` enable buyer phone verification and password-recovery OTPs through Text.lk's OAuth API. Keep the token only in the VPS environment. The `console` provider is development-only and is rejected in production; Text.lk's demo sender must not be used for production OTPs.
- A verified Nginx base image if HTTP/3 and Brotli are mandatory. The default `nginx:1.27.4-alpine` image supports the HTTPS/HTTP2/gzip baseline but does not provide those optional modules.

The merged production Compose model publishes only these host ports for the CKC
stack: FastAPI `0.0.0.0:8000` (inherited from the base file), Nginx
`127.0.0.1:8081` and `127.0.0.1:8443` TCP plus `8443/udp`, Grafana
`127.0.0.1:3001`, and Loki `127.0.0.1:3100`. PostgreSQL, Better Auth, and RustFS
remain Docker-network-only. Public traffic must use Cloudflare Tunnel to Nginx;
port 8000 is not an approved ingress path and should be blocked by the host
firewall until the production override removes that inherited publication.

## First deployment

```sh
cp .env.example .env
chmod 600 .env
# Edit .env with BASE_DOMAIN and real secret values.

docker compose -f docker-compose.yml -f docker-compose.prod.yml config >/dev/null
docker compose -f docker-compose.yml -f docker-compose.prod.yml build
sh scripts/verify-nginx-features.sh
# Install a Cloudflare Origin CA certificate for the apex and wildcard names in
# nginx/ssl/ before starting the stack. The Certbot script is for direct-origin
# deployments only.

docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile observability up -d db auth-migrate migrate auth-service app nginx loki vector grafana
docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile seed build seed-auth seed
docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile seed run --rm seed-auth
docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile seed run --rm seed
```

Confirm the migrated backend revision:

```sh
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec -T db \
  psql -U alphatrade -d alphatrade -Atc 'select version_num from alembic_version'
# expected: 014_product_optimistic_lock
```

If the feature gate blocks the release, use a pinned custom Nginx image containing both `--with-http_v3_module` and Brotli, set `NGINX_BASE_IMAGE` to that image, rebuild, and rerun the gate. Set `REQUIRE_NGINX_EXTRAS=false` only when an HTTP/2+gzip deployment has been explicitly accepted.

## Verification

```sh
BASE_DOMAIN="<production-domain>"
BUYER_URL="https://${BASE_DOMAIN}"
ADMIN_URL="https://admin.${BASE_DOMAIN}"
SUPER_ADMIN_URL="https://superadmin.${BASE_DOMAIN}"
API_URL="https://api.${BASE_DOMAIN}"

docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
curl -fsS "${BUYER_URL}/health"
curl -fsS "${API_URL}/api/health/ready"
curl -fsS "${API_URL}/api/auth/jwks"
curl -fsS "${ADMIN_URL}/"       # Admin Console SPA
curl -fsS "${SUPER_ADMIN_URL}/" # Super Admin SPA
```

`/api/health` and `/api/health/live` establish process liveness only. Deployment
gates, Nginx `/health`, and container health checks use `/api/health/ready`,
which returns HTTP `503` when PostgreSQL or the auth service is unavailable.

Then verify in a browser: buyer mobile registration and SMS OTP verification,
mobile/password login, optional email verification, SMS password reset, profile
submission, Admin email/password plus session-bound email OTP **on the Admin
Console hostname**, Super Admin email/password plus email-OTP elevation, buyer
approval mail where an email exists, buyer catalog, buyer checkout, buyer order
history, admin catalog update, session revocation, invalid-session rejection,
and separation of buyer/admin portal data (a buyer account signed into the
Admin Console must see the "Admin access only" screen). Restart the stack and
confirm the database-backed records remain available.

The production startup workflow always enables the observability profile so the
Super Admin live-log console remains available. Verify all three services:

```sh
curl -sSf http://127.0.0.1:3001/api/health
curl -sSf http://127.0.0.1:3100/ready
```

Grafana and Loki are bound only to `127.0.0.1`; access them with an SSH tunnel or through the authenticated Super Admin log APIs. Set a non-default `GRAFANA_ADMIN_PASSWORD` before validating or starting the production Compose configuration.

For incident replay with a Super Admin bearer session:

```sh
curl -H "Authorization: Bearer <super-admin-jwt>" \
  "${API_URL}/api/v1/system/logs/<correlation-id>"
curl -H "Authorization: Bearer <super-admin-jwt>" \
  "${API_URL}/api/super-admin/logs?service=alphatrade-app&limit=200"
```

Database inspection endpoints are protected by the active Super Admin role and
fresh email-OTP elevation. They never provide arbitrary SQL or write access:

```sh
curl -H "Authorization: Bearer <super-admin-jwt>" \
  "${API_URL}/api/super-admin/database/entities"
curl -H "Authorization: Bearer <super-admin-jwt>" \
  "${API_URL}/api/super-admin/database/entities/products/records?page=1&limit=25&sort=created_at&direction=desc"
```

The `auth-migrate` job adds Better Auth phone identity fields and backfills valid unique buyer profile numbers as unverified. Review its migrated/skipped summary before enabling SMS. Missing, malformed, or duplicate legacy numbers remain email-only until the buyer verifies a number from profile settings.

## Staging fixtures

For an isolated staging environment, create and verify the staging buyer through Better Auth, then set `SEED_INCLUDE_DEMO_DATA=true` and provide `SEED_BUYER_EMAIL`. Never enable this mode in production.

## Backups and restore

Create a compressed PostgreSQL backup before migrations or releases:

```sh
mkdir -p backups
docker compose exec -T db pg_dump -U alphatrade -d alphatrade -Fc > "backups/alphatrade-$(date +%Y%m%d-%H%M%S).dump"
```

Restore into a stopped application stack only after confirming the backup and target database:

```sh
docker compose stop app nginx
cat backups/ALPHATRADE_BACKUP.dump | docker compose exec -T db pg_restore -U alphatrade -d alphatrade --clean --if-exists
docker compose start app nginx
```

Store backups outside the VPS as well and periodically perform a restore drill.

### PostgreSQL 18.4 production profile

The production override is sized for the current four-vCPU VPS and gives the
database a 2 GB memory ceiling with 512 MB of shared buffers. PostgreSQL 18's
asynchronous I/O runs with four worker processes; `io_uring` must not be selected
because the VPS container security profile rejects queue creation. SSD-aware
planner and I/O concurrency settings, WAL compression, smoother checkpoints,
and proactive autovacuum thresholds are enabled without weakening `fsync`,
`full_page_writes`, `synchronous_commit`, or data checksums.

Migration `012_pg18_performance` enables
`pg_stat_statements`; I/O and WAL timing are enabled because `pg_test_timing`
measured approximately 26 ns per timing call on this host. Review slow queries
using normalized statement statistics and `EXPLAIN (ANALYZE, BUFFERS)` before
adding indexes or changing memory settings. Re-audit the profile whenever the
VPS size, database container limit, Uvicorn worker count, or workload changes.

The exact production settings are owned by `docker-compose.prod.yml`: 512 MB
shared buffers, 1.5 GB effective cache size, 4 MB work memory, 256 MB maintenance
work memory, 128 MB autovacuum work memory, worker AIO with four workers,
I/O concurrency 32, SSD `random_page_cost=1.1`, 15-minute checkpoints, 256 MB to
2 GB WAL bounds with compression, lower autovacuum scale factors and thresholds,
statement logging at 500 ms, and autovacuum logging at 1000 ms. FastAPI runs
four workers, each configured for five persistent and five overflow database
connections, keeping its application pool below PostgreSQL's default
100-connection ceiling.

### PostgreSQL major-version upgrades

PostgreSQL major versions are not data-directory compatible. For PostgreSQL 18,
the official container image also changed its persistent mount to
`/var/lib/postgresql`, with `PGDATA` stored below a version-specific directory.
Never start PostgreSQL 18 against the former PostgreSQL 16 `pgdata` volume.

For a major upgrade, stop all database writers, create and validate a logical
backup with the destination version's `pg_dump`/`pg_restore` tools, restore into
a fresh `pgdata18` volume, and compare schemas and critical row counts before
reopening traffic. Retain the stopped PostgreSQL 16 container/volume and the
logical dump until the rollback window closes. Rollback means stopping writers,
switching the Compose definition back to the prior image and volume, and
restarting the retained cluster; never attach the newer volume to the older
server.

## Certificate renewal

Issue or renew the live certificate from the authenticated Cloudflare dashboard
for `${BASE_DOMAIN}` and `*.${BASE_DOMAIN}`. Copy the matching
certificate and private key to the VPS-only `nginx/ssl/` mount, validate them,
then rebuild/restart Nginx. The repository's Certbot script is retained only for
direct-origin/reference deployments; it is not the current tunnel renewal path.

```sh
openssl x509 -in nginx/ssl/fullchain.pem -noout -subject -issuer -enddate
docker compose -f docker-compose.yml -f docker-compose.prod.yml build nginx
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d nginx
```

## Rollback

Keep the previous image tags and database backup for every release. If an application image fails health checks, stop the new stack, restore the previous Compose/image version, and only restore the database when the release included a non-compatible migration. Never downgrade PostgreSQL schema without a verified backup and rollback migration.
