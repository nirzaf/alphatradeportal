# Production configuration reference

Use this document for production configuration: variables and providers, the
service and health matrix, resource limits, and certificate strategy. It is not
the release procedure — [Deployment](./DEPLOYMENT.md) owns release, verification,
preservation, and rollback.

> **Status:** Current source-controlled production reference
> **Last code audit:** 2026-10-31
> **Backend migration head:** `077_facebook_publication_history`
> **Documentation map:** [Documentation handbook](./README.md)
> **Release procedure:** [Production deployment runbook](./DEPLOYMENT.md)

This document describes expected production configuration. It does not prove
the state of the live VPS. Host topology, ports, filesystem and preservation
boundaries are owned by [Deployment](./DEPLOYMENT.md), and the
release, verification and rollback procedure by
[Deployment](./DEPLOYMENT.md); this document links to them instead of restating
them. The authoritative configuration is
[`docker-compose.yml`](../docker-compose.yml),
[`docker-compose.prod.yml`](../docker-compose.prod.yml),
[`nginx.conf`](../nginx/nginx.conf), and the production environment validator.

## Production topology

The Compose project is `ckc`. All application services share PostgreSQL and
internal Docker networks. Nginx serves the three built SPAs and proxies API
traffic:

- `/api/auth/*` → `auth-service:3000`;
- all other `/api/*` → FastAPI `app:8000`;
- `/health` → FastAPI compatibility readiness endpoint.

Canonical FastAPI routes use `/api/v1/*`. `/api/*` remains a compatibility
rewrite except for auth-service routes.

## Services

| Compose service      | Runtime name               | Production role and health semantics                                                                                                                                                                                   |
| -------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `db`                 | `alphatrade-db`            | PostgreSQL 18.7; Docker healthcheck enabled                                                                                                                                                                            |
| `auth-migrate`       | `ckc-auth-migrate-1`       | Better Auth one-shot migration                                                                                                                                                                                         |
| `migrate`            | `ckc-migrate-1`            | Alembic one-shot migration                                                                                                                                                                                             |
| `auth-service`       | `alphatrade-auth`          | Better Auth/Hono; Docker health probes dependency-aware `/health/ready`                                                                                                                                                |
| `app`                | `alphatrade-app`           | FastAPI; Docker health probes dependency readiness                                                                                                                                                                     |
| `worker`             | `ckc-worker-1`             | `WORKER_GROUP=notification` supervisor for the email/SMS outbox, durable campaign fan-out, and back-in-stock alert delivery; Docker healthcheck intentionally disabled                                                 |
| `worker-media`       | `ckc-worker-media-1`       | `WORKER_GROUP=media` supervisor for product-image, image-variant, media-enhancement, and invoice-object cleanup; Docker healthcheck intentionally disabled                                                             |
| `worker-maintenance` | `ckc-worker-maintenance-1` | `WORKER_GROUP=maintenance` supervisor for staged-upload cleanup, reservation expiry, mail-transaction retention, catalog-analytics retention, and feedback-artifact cleanup; Docker healthcheck intentionally disabled |
| `rustfs`             | `alphatrade-rustfs`        | S3-compatible object storage; healthcheck enabled                                                                                                                                                                      |
| `nginx`              | `alphatrade-nginx`         | Static assets and reverse proxy; no Docker healthcheck                                                                                                                                                                 |
| `loki`               | `alphatrade-loki`          | Log store; observability profile                                                                                                                                                                                       |
| `vector`             | `alphatrade-vector`        | Selected Docker-log forwarding; observability profile                                                                                                                                                                  |
| `grafana`            | `alphatrade-grafana`       | Operator dashboards; observability profile                                                                                                                                                                             |

The worker must be assessed through process state, restart count, startup logs,
queue state, and lease progress—not a `healthy` label.

## Ports and ingress

| Host binding                 | Service | Policy                                                                            |
| ---------------------------- | ------- | --------------------------------------------------------------------------------- |
| `127.0.0.1:8081→80`          | Nginx   | Cloudflare Tunnel origin and approved public path                                 |
| `127.0.0.1:8443→443` TCP/UDP | Nginx   | Local HTTPS and SSH-tunnel diagnostics only; not the configured Cloudflare origin |
| `127.0.0.1:3001→3000`        | Grafana | Loopback only                                                                     |
| `127.0.0.1:3100→3100`        | Loki    | Loopback only                                                                     |

FastAPI, PostgreSQL, RustFS, auth-service, and workers have no production host
ports. Their service ports are reachable only inside the Compose network;
Nginx is the AlphaTrade ingress owner.

Because `cloudflared` reaches the loopback binding from the host, Nginx sees
its Docker default-route gateway. `nginx/19-trusted-ingress.sh` generates an
exact gateway trust entry at startup; other containers and private subnets are
not trusted to assert `CF-Connecting-IP`. Cloudflare supplies the visitor header.
API upstream forwarding replaces incoming `X-Forwarded-For` with the restored
visitor IP. Logs retain both `remote_addr` (visitor) and `proxy_addr` (peer).

An internal `proxy_identity` network (`172.31.254.0/29`) joins only Nginx,
FastAPI and auth-service. Unique upstream aliases force API traffic onto that
network. FastAPI and auth-service trust only Nginx's fixed `172.31.254.2`
address; no wildcard or private-range trust is used. Check for subnet conflicts
before deployment. Local development and test networks retain their own config.
`pnpm run check:compose` enforces the membership, trust and loopback bindings.
Host administrators remain trusted: root can already control the application.

These are the bindings produced by merging `docker-compose.yml` with
`docker-compose.prod.yml`. The base file alone is the local-development
topology and publishes FastAPI `8000`, PostgreSQL `5432`, RustFS `9000/9001`,
and Nginx `8080`; those local bindings are not production exposure evidence.

The optional `certificates` profile publishes `80:80` for Certbot. Do not start
that profile on the production VPS while the unrelated L4L Caddy instance owns
host ports 80 and 443.

## Security headers

Every response carries Content-Security-Policy, HSTS (`max-age=31536000`,
without `includeSubDomains` or `preload`), X-Frame-Options, nosniff,
Referrer-Policy, and Permissions-Policy. The policies are per-host maps in
`nginx/nginx.conf`:

- the Buyer, Admin, and Super Admin portals allow only same-origin scripts,
  Google Fonts, and images from `https://cdn.${BASE_DOMAIN}`, `data:`, and
  `blob:`;
- `api.${BASE_DOMAIN}` serves JSON only, under `default-src 'none'`;
- `cdn.${BASE_DOMAIN}` serves objects under a sandboxed policy, so an SVG
  cannot run script, and accepts only GET and HEAD without query strings;
- only the Admin host may use the camera, for product photography.

Because product images must come from the CDN origin, the production
validator requires `RUSTFS_PUBLIC_URL=https://cdn.${BASE_DOMAIN}`. Cloudflare
features that inject inline scripts, such as Rocket Loader or automatic Web
Analytics, are blocked by the portal policy; leave them off or extend the
policy in the same change.

## Environment and secrets policy

`/opt/ckc/.env` is a root-owned, mode-`0600` production secret file. It is not
tracked, archived, printed, or replaced by deployment. Run validation without
displaying its contents:

```bash
python3 /opt/ckc/scripts/validate_prod_env.py /opt/ckc/.env
```

Core required values include:

- `DB_PASSWORD`;
- `BETTER_AUTH_SECRET`;
- `INTERNAL_MAIL_TOKEN`;
- `INTERNAL_AUTH_ADMIN_TOKEN`;
- `INVOICE_SIGNING_SECRET`, dedicated and at least 32 characters;
- `USESEND_API_BASE_URL`, an HTTPS useSend API endpoint when useSend is active;
- `USESEND_WEBHOOK_SECRET`, dedicated and at least 32 characters when useSend is active;
- `BASE_DOMAIN`;
- `AUTH_JWT_ISSUER`; and
- `AUTH_TRUSTED_ORIGINS`.

`NGINX_BASE_IMAGE` is optional. Leave it unset to build Nginx on the
repository's digest-pinned base; an override, such as a Brotli and HTTP/3
image, must be pinned as `image@sha256:<digest>` or the validator blocks the
release before any build.

Keep all frontend build variables non-secret. Never expose database, auth,
mail, SMS, object-storage, invoice-signing, or Gemini credentials through
`VITE_*`, responses, runtime settings, or logs.

### Mail

-`MAIL_PROVIDER=usesend` requires `USESEND_API_KEY`, an HTTPS `USESEND_API_BASE_URL`, a valid
`USESEND_FROM` mailbox or alias, and a matching `USESEND_WEBHOOK_SECRET` configured on the
provider webhook.

- `MAIL_FALLBACK_PROVIDER=resend` requires `RESEND_API_KEY`.
- `MAIL_PROVIDER=resend` requires `RESEND_API_KEY`.
- `MAIL_PROVIDER=smtp` requires `SMTP_PASSWORD`.
- `MAIL_FALLBACK_PROVIDER=smtp` is useful only when valid SMTP credentials are
  present. Compose accepts an empty fallback password.
- Explicitly set and review production TLS settings. Compose currently defaults
  `SMTP_REQUIRE_TLS` and `SMTP_REJECT_UNAUTHORIZED` to `false` when absent;
  documentation must not imply verification is guaranteed by default.

### SMS

- `SMS_PROVIDER=textlk` requires its API token and an accepted sender ID.
- `SMS_PROVIDER=disabled` disables buyer mobile OTP delivery.
- `SMS_PROVIDER=console` and `OTP_TRACE_ENABLED` are forbidden in production.

### Object storage and image processing

- RustFS credentials and `RUSTFS_PUBLIC_URL` remain server-side.
- `FEEDBACK_STORAGE_BUCKET` is a separate private bucket for feedback
  artifacts; cleanup scans paginated `feedback/` objects and deletes only old
  unreferenced objects within its configured batch limit.
- `FEEDBACK_DIAGNOSTICS_MAX_BYTES` bounds the canonical stored diagnostic JSON;
  `FEEDBACK_NOTIFICATION_EMAIL` remains an internal server-side setting.
- `GEMINI_API_KEY` remains server-side and may be absent when enhancement is
  disabled.
- `OPENAI_API_KEY` is an optional server-side secret for the OpenAI GPT Image
  enhancement models; it is not returned by runtime settings or sent to a
  browser.
- RustFS `1.0.0-beta.12` is pinned to
  `rustfs/rustfs@sha256:41fe89380f4120a337790c02af192c3fe7bb55c3edc2e6e9357b487b47c6ab21`,
  the healthy production identity observed on 2026-08-31. Base, merged
  production, and disposable-test Compose must retain digest parity.

## Migration ownership

Alembic owns portal tables and Better Auth owns auth-service schema changes.
Migration 059 is also `high_risk`: it preserves staff restrictions/session
cutoffs that older role-only code ignores. Automatic deployment must block newly
staged 059; use the separately authorized procedure in
[Deployment](./DEPLOYMENT.md#group-1-authorization-cutover-gate). No deployed
enforcement-compatible source rollback has yet been demonstrated.
The repository source head is `077_facebook_publication_history`. Migration 073 prepares an order-event outbox with no live sender or scheduled delivery; migration 075 adds encrypted Meta Page credentials and publication receipts under Recovery Point control; migration 077 adds the recovery-controlled Facebook publication-attempt history. Migrations 070–072 add task comments/reminders, Buyer order-update preferences, and reviewed promotion publication. Migration 072 is high-risk/irreversible and requires a verified Recovery Point and controlled release; no source head implies live activation. This source-controlled reference
does not prove the live database head; the live version must match the currently deployed
commit. Migrations 053–055 are high-risk because older application code cannot interpret the
expanded price-unit semantics or composition; automatic Release Gate/CD must block them and the
separately authorized Recovery-Point-controlled procedure applies. Migration 053 adds product
price units with a safe Each default and nullable order snapshots. Migration 055 adds
configurable types and order composition snapshots, backfills only product counts, and refuses
unsafe downgrade while retaining the metadata columns and values. Migration 031 adds the
idempotent, privacy-bounded useSend mail transaction event ledger; migration 032 adds sanitized
correlation metadata and search indexes; migration 033 replaces legacy catalog categories and
assigns unmapped products to `GENERAL HOUSEHOLDS`; migration 034 adds privacy-safe catalog
analytics; migration 035 adds portal feedback metadata; migration 036 adds private
feedback-artifact metadata/status constraints; migration 037 adds the expired-artifact state for
retention cleanup; migration 038 adds concurrent hot-path indexes; migration 039 adds outbox
claim ownership; migration 040 adds durable campaign fan-out; migration 041 adds
responsive-image metadata and durable derivative cleanup; migration 042 adds restart-safe Gemini
Batch API metadata plus cost-optimized persisted defaults; migration 043 adds the global MAI
request throttle and enhancement requester ownership; migration 044 adds durable
requested/provider/executed model provenance and verification status; migration 045 adds
generation/fencing fields, immutable-source and candidate cleanup state, durable worker
heartbeats, and hardened queue constraints/indexes; migration 046 adds Buyer saved products,
draft carts, notification preferences, claims, and stock alerts; migration 047 adds the
fail-closed product stock/reservation invariant; migration 048 adds Catalog Staff onboarding;
migration 049 adds case-insensitive category uniqueness with fail-closed preflight; migration
050 adds the category hierarchy; migration 051 adds optional product-category links; migration
052 adds scheduled offers; migration 054 expands the allowed values to 40pc and 60pc without
rewriting rows.

Verify source and live migration state:

```bash
cd /opt/ckc
PYTHONPATH=backend python3 scripts/migration_head.py
docker compose --env-file .env -p ckc \
  -f docker-compose.yml -f docker-compose.prod.yml \
  exec -T db psql -U alphatrade -d alphatrade -X -Atc \
  'SELECT version_num FROM alembic_version;'
```

The source command reports the migration head present in the deployed source tree; do not
hard-code a repository-wide revision in this procedure. Compare the database revision with that
deployed source head. A release candidate must be checked separately at its exact source SHA; the
current repository source head is `077_facebook_publication_history`, but this does not imply production
activation. Do not infer live state from this document.

Production CD starts the migration services through Compose dependency
conditions. It does not create a database dump or run a downgrade. Every
production migration must be backward-compatible with the previous
application release unless a separately approved restore plan exists.

## Starting the stack manually

Routine releases must use GitHub CD. This command is for approved incident
recovery after source and environment validation:

```bash
cd /opt/ckc
docker compose --env-file .env --env-file .release.env -p ckc \
  -f docker-compose.yml -f docker-compose.prod.yml \
  --profile observability up -d --no-build
```

Do not use `down --volumes`. Do not include the `certificates` profile.

## Health checks

| Route                        | Meaning                                                     |
| ---------------------------- | ----------------------------------------------------------- |
| `/api/v1/health`             | FastAPI process metadata; no dependency checks              |
| `/api/v1/health/live`        | FastAPI process liveness; no dependency checks              |
| `/api/v1/health/ready`       | Bounded PostgreSQL query and auth-service readiness request |
| auth-service `/health`       | Compatibility process and release metadata                  |
| auth-service `/health/live`  | Auth process liveness only                                  |
| auth-service `/health/ready` | Auth DB/session schema plus EdDSA sign/verify readiness     |

Set `BASE_DOMAIN` in the shell and use the canonical paths:

```bash
: "${BASE_DOMAIN:?set BASE_DOMAIN in the shell}"
curl -fsS "https://api.${BASE_DOMAIN}/api/v1/health/ready"
curl -fsS \
  -H "Host: api.${BASE_DOMAIN}" \
  -H 'X-Forwarded-Proto: https' \
  http://127.0.0.1:8081/api/v1/health/ready
```

A direct HTTP request to 8081 without `X-Forwarded-Proto: https` receives an
HTTPS redirect and does not prove application health.

Readiness does not prove the public JWKS retrieval path, login, OTP, Admin
elevation, object storage, provider delivery, worker progress, or frontend
behavior. Smoke-test those paths when affected by a release.

## Logging and observability

The always-free production observability profile uses the VPS-hosted
Vector → Loki → Grafana path. Vector ingests the application, auth, nginx, and
database containers, all three worker services (`ckc-worker-1`,
`ckc-worker-media-1`, `ckc-worker-maintenance-1`), `alphatrade-health-monitor`,
and the Loki/Vector containers themselves; RustFS and Grafana logs stay in
Compose. The authoritative container list and the daily observation loop are
owned by
[`MAINTAINER_LOG_OPERATIONS.md`](./MAINTAINER_LOG_OPERATIONS.md), and the
bounded Compose-log commands by the same document and
[`DEBUGGING.md`](./DEBUGGING.md).

The health monitor runs every five minutes, checks the buyer/Admin/Super Admin
surfaces plus readiness and JWKS, and emits structured success/failure events.
It is configured by `HEALTH_MONITOR_PUBLIC`, `HEALTH_MONITOR_INTERVAL_SECONDS`,
`HEALTH_MONITOR_TIMEOUT_SECONDS`, and `HEALTH_MONITOR_MAX_ATTEMPTS`, and
requires no cloud credentials. Use the Grafana dashboard panels for worker
supervision failures, outbox flush failures, backlog warnings, HTTP 5xx signals,
and health-monitor failures.

The optional off-host AWS path — the CloudWatch/SNS/Lambda monitoring layer and
the sanitized incident bridge, including its SSM `SecureString` App key and
256 KiB / three-day artifact limits — is provisioned separately and documented
in [`AWS_MONITORING.md`](./AWS_MONITORING.md). Its Vector sink is disabled
unless `AWS_CLOUDWATCH_ENABLED=true` is explicitly enabled with root-only
credentials during an authorized production release.

Use canonical authenticated Super Admin log endpoints under
`/api/v1/super-admin/logs`. Redaction is defense in depth, not permission to
include secrets or personal data in logs.

## Backup and recovery boundaries

The deployment source snapshot under `deploy-backups/` is not a database or
object-storage backup. Automated CD does not run `pg_dump`.

`pnpm run test:operational` validates an isolated PostgreSQL dump/restore and
checks the dynamically derived migration head. It also exercises the test
RustFS bucket when Docker is available, including original and optimized media
objects plus database-to-object reference checks. It does not validate
production data, Neon, or SharePoint credentials.

`scripts/backup-to-neon.sh` remains a destructive warm recovery mirror, not
retained point-in-time history. It is fail-closed (`pipefail` and
`ON_ERROR_STOP=1`); historical recovery comes from
`scripts/backup-postgres-archive.sh`, which creates encrypted custom-format
archives and uploads them to a restricted off-host destination.

Production media backup is append-preserving: `rclone copy` transfers the
entire `products` bucket, including `products/staged/` originals and
`products/optimized/` derivatives, and separately transfers the private
`FEEDBACK_STORAGE_BUCKET` artifact bucket to its restricted SharePoint
destination. Configure `RCLONE_SOURCE`/`RCLONE_DEST` and
`RCLONE_FEEDBACK_SOURCE`/`RCLONE_FEEDBACK_DEST` and
`RCLONE_CLAIMS_SOURCE`/`RCLONE_CLAIMS_DEST` for `claims-private`; never point a private
destination at a public media location.
Set `RUSTFS_CONTAINER=alphatrade-rustfs` in the root-only backup environment on
the production host. Both executable media scripts resolve its current
`ckc_default` address on each run and override the `rustfs` rclone endpoint;
an absent address fails closed instead of using a stale container IP.
The 15-minute recent job uses `--max-age 48h --no-traverse`; the nightly
reconciliation has no age filter. Routine `sync` is intentionally prohibited.
`scripts/verify-rustfs-backup.sh` runs one-way checks, and
`scripts/verify-media-references.py` confirms database image references still
resolve through RustFS. Configure `/etc/ckc-backup.env` and install the
templates under `infra/systemd/`; credentials and `rclone.conf` remain
root-only and outside Git. See the backup and restore procedure in
[DEPLOYMENT.md](./DEPLOYMENT.md).

## L4L boundary

The L4L stack is outside this repository and must remain untouched. The only
permitted routine observation is a before/after identity snapshot:

```bash
docker ps --format '{{.ID}}\t{{.Names}}\t{{.Status}}' | awk '$2 ~ /^l4l-/'
```

Do not run L4L Compose commands, inspect its logs or files, enter its
containers, or change host ports 80/443.

## Known production risks

- SharePoint/rclone tenant provisioning and version-history policy must still
  be completed and verified on the production tenant.
- Auth-service readiness checks its database, session schema, and current EdDSA
  sign/verify capability, but not public JWKS retrieval or a real login flow.
- Worker has no Docker healthcheck; centralized Vector/Loki logging includes
  `ckc-worker-1` and `alphatrade-health-monitor` but does not replace queue and
  restart-state checks.
- Automatic source rollback cannot reverse database migrations.
- Images are built on the production host. Every build input is pinned, but a
  separate build host and deploy-by-digest wait on moving CI off this host.
- The certificate profile conflicts with L4L's host-port ownership.
