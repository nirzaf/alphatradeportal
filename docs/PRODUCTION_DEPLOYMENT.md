# ALPHA TRADE CENTRE production deployment

The production stack is a single VPS deployment:

`Internet → Nginx → Better Auth/FastAPI → PostgreSQL`

The frontend is compiled into the production Nginx image. Better Auth owns authentication migrations; Alembic owns portal and audit tables. Production seeding creates the catalog and one administrator from deployment secrets; it does not create demo buyers or sample orders.

The Nginx image builds three independent SPAs from the pnpm workspace: the buyer portal (`buyers-frontend/`) is served from `/usr/share/nginx/html/`, the Admin Console (`admin-frontend/`) from `/usr/share/nginx/admin/`, and the Super Admin portal (`super-admin-frontend/`) from `/usr/share/nginx/super-admin/`. Route both staff hostnames to the same Nginx container; Super Admin remains an independent workspace and hostname.

## Gemini product-image enhancement

The image enhancement worker is server-side only. Set `GEMINI_API_KEY` in the deployment secret environment after revoking any key shared during development. Do not place it in source control, Vite variables, runtime settings, browser responses, or logs. The safe production defaults are `GEMINI_MODEL=gemini-3.1-flash-image`, `GEMINI_OUTPUT_SIZE=1200`, and `GEMINI_OUTPUT_QUALITY=88`. The Super Admin portal can disable processing and adjust approved non-secret settings; it cannot read or change the API key.

Apply the Alembic migration before starting the application workers. Product saves and uploads never queue Gemini automatically: an Admin or Super Admin must explicitly select and queue images. Generated WebP candidates remain separate from immutable originals and any previously approved derivative. Buyers use a candidate only after an Admin approves it; rejected, failed, queued, and processing candidates never affect the catalog.

## Prerequisites

- A VPS with Docker Engine and Docker Compose v2.24.4 or newer (`!override` is used in the production override).
- DNS or Cloudflare Tunnel public-hostname routes for `PORTAL_DOMAIN`, `admin.alphatradecentre.com`, and `superadmin.alphatradecentre.com`, all routed to the same Nginx container.
- Ports 80 and 443 available for certificate issuance and HTTPS.
- A protected `.env` file created from `.env.example` with strong `DB_PASSWORD`, `BETTER_AUTH_SECRET`, `INTERNAL_MAIL_TOKEN`, `SMTP_PASSWORD`, `SEED_ADMIN_PASSWORD`, `PORTAL_DOMAIN`, and `CERTBOT_EMAIL` values.
- `SMS_PROVIDER=disabled` until a production SMS gateway adapter and credentials are configured. The `console` provider is development-only and the auth service rejects it in production.
- A verified Nginx base image if HTTP/3 and Brotli are mandatory. The default `nginx:1.27.4-alpine` image supports the HTTPS/HTTP2/gzip baseline but does not provide those optional modules.

## First deployment

```sh
cp .env.example .env
chmod 600 .env
# Edit .env with the real domain and secret values.

docker compose -f docker-compose.yml -f docker-compose.prod.yml build
sh scripts/verify-nginx-features.sh
# Issues a certificate for PORTAL_DOMAIN plus CERT_EXTRA_DOMAINS (default:
# admin.alphatradecentre.com and superadmin.alphatradecentre.com). Set AUTH_TRUSTED_ORIGINS/CORS_ORIGINS to include the
# admin origin before starting the stack.
sh scripts/issue-cert.sh

docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d db auth-migrate migrate auth-service app nginx
docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile seed run --rm seed
```

If the feature gate blocks the release, use a pinned custom Nginx image containing both `--with-http_v3_module` and Brotli, set `NGINX_BASE_IMAGE` to that image, rebuild, and rerun the gate. Set `REQUIRE_NGINX_EXTRAS=false` only when an HTTP/2+gzip deployment has been explicitly accepted.

## Verification

```sh
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
curl -fsS "https://${PORTAL_DOMAIN}/health"
curl -fsS "https://${PORTAL_DOMAIN}/api/health"
curl -fsS "https://${PORTAL_DOMAIN}/api/auth/jwks"
curl -fsS "https://admin.alphatradecentre.com/"   # Admin Console SPA
curl -fsS "https://superadmin.alphatradecentre.com/" # Super Admin SPA
```

Then verify in a browser: buyer mobile registration and SMS OTP verification, mobile/password login, optional email verification, SMS password reset, profile submission, admin password + TOTP login **on the Admin Console hostname**, buyer approval mail where an email exists, buyer catalog, buyer checkout, buyer order history, admin catalog update, session revocation, invalid-session rejection, and separation of buyer/admin portal data (a buyer account signed into the Admin Console must see the "Admin access only" screen). Restart the stack and confirm the database-backed records remain available.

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

## Certificate renewal

Run monthly or through a host timer:

```sh
PORTAL_DOMAIN=portal.example.com sh scripts/renew-cert.sh
```

The renewal script runs Certbot, copies the renewed certificate into the Nginx mount, and reloads Nginx without stopping the application.

## Rollback

Keep the previous image tags and database backup for every release. If an application image fails health checks, stop the new stack, restore the previous Compose/image version, and only restore the database when the release included a non-compatible migration. Never downgrade PostgreSQL schema without a verified backup and rollback migration.
