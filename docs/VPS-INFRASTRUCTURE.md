# VPS infrastructure and isolation model

> **Status:** Current source-controlled topology; live state requires observation
> **Last code audit:** 2026-10-30
> **Documentation map:** [Documentation handbook](./README.md)
> **Release procedure:** [Production deployment runbook](./DEPLOYMENT.md)

This document describes the infrastructure expected from repository
configuration. Container IDs, uptimes, host resources, firewall state,
certificate expiry, tunnel IDs, and deployed release values are runtime
observations and must be captured when needed; they are not made current by this
file. Production variables, providers and the service/health matrix are owned by
[Production configuration reference](./PRODUCTION_DEPLOYMENT.md), and the release,
verification, recovery and rollback procedure by
[Deployment](./DEPLOYMENT.md); this document names the host boundary those
documents act on.

## Host ownership boundary

Two production projects share the VPS:

| Project            | Repository-owned path | Host-port ownership                                        | Operator rule                                 |
| ------------------ | --------------------- | ---------------------------------------------------------- | --------------------------------------------- |
| AlphaTrade / `ckc` | `/opt/ckc`            | Nginx 8081/8443 and observability 3001/3100, loopback-only | In scope for this repository                  |
| `l4l`              | Outside `/opt/ckc`    | Public 80/443 through its Caddy service                    | Out of scope; do not mutate or deeply inspect |

Never use AlphaTrade release commands against the L4L project. Never restart
L4L, enter its containers, inspect its logs/files/configuration, or alter its
volumes, networks, routes, or host ports.

A narrow identity-only check is allowed before and after AlphaTrade operations:

```bash
docker ps --format '{{.ID}}\t{{.Names}}\t{{.Status}}' | awk '$2 ~ /^l4l-/'
```

Record and compare only IDs, names, and statuses. A mismatch is a stop condition
for the AlphaTrade change.

## Network and ports

| Host binding                 | Owner                | Purpose and exposure                                                            |
| ---------------------------- | -------------------- | ------------------------------------------------------------------------------- |
| `80`, `443`, `443/udp`       | L4L Caddy            | Existing public L4L ingress; unavailable to AlphaTrade                          |
| `127.0.0.1:8081→80`          | `alphatrade-nginx`   | Cloudflare Tunnel target for AlphaTrade                                         |
| `127.0.0.1:8443→443` TCP/UDP | `alphatrade-nginx`   | Loopback HTTPS and SSH-tunnel diagnostics, not the configured Cloudflare target |
| `127.0.0.1:3001→3000`        | `alphatrade-grafana` | Private operator UI                                                             |
| `127.0.0.1:3100→3100`        | `alphatrade-loki`    | Private log API                                                                 |

FastAPI, PostgreSQL, auth-service, workers, and RustFS are internal-only in the
merged production topology. Nginx reaches FastAPI at `app:8000` and auth at
`auth-service:3000` over the Compose network. The local-development base file
publishes FastAPI, PostgreSQL, and RustFS ports for developer access, but
`docker-compose.prod.yml` explicitly removes those host bindings.

Portal feedback is stored in the AlphaTrade PostgreSQL database and delivered
through the existing worker-owned email outbox. The worker also reconciles
private feedback artifacts using a complete paginated storage scan before any
bounded deletion attempts. The VPS exposes no feedback
files, message archives, or provider credentials through the Super Admin portal;
`FEEDBACK_NOTIFICATION_EMAIL` and `FEEDBACK_STORAGE_BUCKET` remain root-only
environment settings, and the feedback bucket is never exposed through the
RustFS public URL.

The `certificates` Compose profile publishes host port 80 for Certbot. It must
not be activated on this VPS while L4L Caddy owns port 80.

## Public request path

Expected traffic flow:

```text
Browser
  -> Cloudflare edge
  -> Cloudflare Tunnel to 127.0.0.1:8081
  -> alphatrade-nginx
       -> /api/auth/* to auth-service:3000
       -> other /api/* to app:8000
       -> static buyer, Admin, and Super Admin assets
```

The edge sends `X-Forwarded-Proto: https`. Direct local HTTP requests to 8081
without that header are redirected.

## AlphaTrade containers

| Compose service      | Expected container          | Lifecycle                                                                   |
| -------------------- | --------------------------- | --------------------------------------------------------------------------- |
| `db`                 | `alphatrade-db`             | Long-running, healthcheck enabled                                           |
| `auth-migrate`       | `ckc-auth-migrate-1`        | Successful one-shot migration                                               |
| `migrate`            | `ckc-migrate-1`             | Successful one-shot migration                                               |
| `auth-service`       | `alphatrade-auth`           | Long-running, dependency-aware readiness healthcheck                        |
| `app`                | `alphatrade-app`            | Long-running, readiness healthcheck                                         |
| `worker`             | `ckc-worker-1`              | Long-running, no Docker healthcheck                                         |
| `worker-media`       | `ckc-worker-media-1`        | Long-running media/PDF work, no Docker healthcheck                          |
| `worker-maintenance` | `ckc-worker-maintenance-1`  | Long-running cleanup/lifecycle work, no Docker healthcheck                  |
| `rustfs`             | `alphatrade-rustfs`         | Long-running, healthcheck enabled                                           |
| `nginx`              | `alphatrade-nginx`          | Long-running, no Docker healthcheck                                         |
| `loki-init`          | `alphatrade-loki-init`      | Successful one-shot ownership setup                                         |
| `loki`               | `alphatrade-loki`           | Long-running when observability profile is active                           |
| `vector`             | `alphatrade-vector`         | Long-running when observability profile is active                           |
| `health-monitor`     | `alphatrade-health-monitor` | Long-running five-minute health probes when observability profile is active |
| `grafana`            | `alphatrade-grafana`        | Long-running when observability profile is active                           |

Service state is authoritative only when observed:

```bash
cd /opt/ckc
docker compose --env-file .env --env-file .release.env -p ckc \
  -f docker-compose.yml -f docker-compose.prod.yml \
  --profile observability ps
```

Worker verification requires process and progress evidence:

```bash
cd /opt/ckc
COMPOSE=(docker compose --env-file .env --env-file .release.env -p ckc \
  -f docker-compose.yml -f docker-compose.prod.yml)
for service in worker worker-media worker-maintenance; do
  id="$("${COMPOSE[@]}" ps -q "$service")"
  docker inspect -f 'status={{.State.Status}} restarts={{.RestartCount}}' "$id"
done
"${COMPOSE[@]}" logs --no-color --tail=200 worker worker-media worker-maintenance
```

Do not assign a synthetic health status to the worker.

## Production filesystem

Expected persistent paths under `/opt/ckc`:

| Path                                                              | Purpose                                                         | Release behavior                                                                                             |
| ----------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `.env`                                                            | Root-only production secrets, mode `0600`                       | Preserved; never archived or replaced                                                                        |
| `.release.env`                                                    | Non-secret release SHA/version/time metadata                    | Written by staged release and activated                                                                      |
| `.deployed-commit`                                                | Deployed exact SHA                                              | Written on activation; use instead of `git rev-parse`                                                        |
| `deploy-backups/`                                                 | Same-host source rollback snapshots                             | Preserved; not a DB or RustFS backup                                                                         |
| `backups/`                                                        | Approved local DB dump staging                                  | Preserved; must also be copied off-host                                                                      |
| `backups/grafana/pre-<sha>-<timestamp>-<pid>.tar.gz` + `.sha256`  | Verified Grafana SQLite/data-volume snapshot on an image change | Same-host rollback material only; preserve through the rollback window and do not treat as disaster recovery |
| `nginx/ssl/`, `nginx/acme/`, `nginx/cache/`, `nginx/letsencrypt/` | TLS/runtime material                                            | Preserved                                                                                                    |
| `db-data/`, `rustfs-data/`                                        | Bind-data compatibility paths when present                      | Preserved                                                                                                    |

Production source is delivered from `git archive` and synchronized with
protected `rsync --delete`. `.git`, build caches, test artifacts, and unrelated
untracked output are not part of the release contract.

Staging uses `/opt/ckc-deploy-staging/<release-sha>` and is removed by the
deployment wrapper when it exits.

## Volumes and data ownership

The Compose model declares persistent volumes for PostgreSQL 18, RustFS data and
logs, Loki, Grafana, and Vector state. Never remove or reattach these casually.
PostgreSQL major-version upgrades require logical dump/restore into a compatible
new volume; do not attach an older major-version data directory directly.

The source rollback archive excludes persistent data. It cannot recover:

- PostgreSQL rows or schema;
- Better Auth data;
- RustFS objects;
- Loki/Vector state, or Grafana state unless the separate
  `backups/grafana/pre-*.tar.gz` recovery snapshot is available; or
- secrets and certificates.

Current image queues are database-backed and generation/claim fenced. The
notification, media, and maintenance workers persist bounded service-group heartbeats in
`worker_heartbeats`; the Super Admin cockpit exposes queue and heartbeat status,
missing heartbeat evidence is degraded and a stale heartbeat is critical, while
provider I/O remains outside claim transactions. Migration
`049_category_name_case_unique` owns this operational state.

## Database configuration

The production override configures PostgreSQL 18 for the current four-vCPU
profile, including 512 MB shared buffers, worker asynchronous I/O, WAL and
autovacuum tuning, I/O timing, and `pg_stat_statements`. These values are
configuration expectations, not proof that the live container is using them.

Verify runtime values only through read-only SQL and record the observation
time. Deriving the current Alembic head from source is part of the release
pre-flight sequence owned by
[`DEPLOYMENT.md`](./DEPLOYMENT.md#pre-release-checks).

## Health model

The canonical backend health routes (`/api/v1/health`, `/api/v1/health/live`,
`/api/v1/health/ready`), the auth-service `/health`, `/health/live`, and
`/health/ready` semantics, and the origin-check commands are owned by
[`DEBUGGING.md`](./DEBUGGING.md) §Health semantics; the production service and
healthcheck matrix is owned by
[`PRODUCTION_DEPLOYMENT.md`](./PRODUCTION_DEPLOYMENT.md).

The host-specific fact is the ingress path: production traffic reaches the
stack through the Cloudflare Tunnel at `127.0.0.1:8081`, so an origin readiness
check must send `Host: api.${BASE_DOMAIN}` and `X-Forwarded-Proto: https`.
Omitting the forwarded-proto header produces a redirect rather than a readiness
result.

## Logging topology

Vector reads the Docker socket read-only and forwards only the AlphaTrade
containers listed in
[`MAINTAINER_LOG_OPERATIONS.md`](./MAINTAINER_LOG_OPERATIONS.md) §Central
logging coverage; that document is the authoritative list and covers all three
production worker services plus `alphatrade-health-monitor`. RustFS and Grafana
logs are not sent to Loki by the current configuration, so use bounded Compose
logs for those services.

The health monitor uses only Python's standard library and emits JSON to
stdout; it checks the buyer, Admin, Super Admin, readiness, and JWKS surfaces
with a five-second timeout and one retry. Production defaults to public edge
URLs; local development uses the internal Compose routes. It is a
local/self-hosted signal, not independent proof that the VPS itself is
reachable.

The local monitoring path is the default and remains complete without cloud
credentials. The optional off-host path — the Vector critical-event cloud sink
gated on `AWS_CLOUDWATCH_ENABLED=true` and the external Lambda surface check
publishing to SNS — is provisioned separately and owned by
[`AWS_MONITORING.md`](./AWS_MONITORING.md).

Loki and Grafana host ports remain loopback-only. Super Admin log routes are
authenticated and canonical under `/api/v1/super-admin/logs`.

## Backup topology and gaps

There are distinct host mechanisms with separate recovery guarantees. Their guarantees and limitations are
owned by [`RELIABILITY.md`](./RELIABILITY.md) §Backup and restore guarantees and
the executable procedures by [`DEPLOYMENT.md`](./DEPLOYMENT.md); the table
records only what exists on this host:

| Mechanism                                                                       | What it protects                                                                                                                                                                                                                                                 | Limitation                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deploy-backups/pre-<sha>.tar.gz`                                               | Previous application source                                                                                                                                                                                                                                      | Same host; excludes DB, RustFS, secrets, and certificates                                                                                                                                                                              |
| Approved `pg_dump -Fc`                                                          | PostgreSQL and Better Auth tables in the shared database                                                                                                                                                                                                         | Must be copied off-host and restore-tested; not automatic in CD                                                                                                                                                                        |
| `scripts/backup-to-neon.sh`                                                     | Fail-closed destructive logical mirror to one Neon target                                                                                                                                                                                                        | Not retained history; historical recovery comes from the encrypted archive                                                                                                                                                             |
| `scripts/backup-rustfs-to-sharepoint.sh` + `scripts/backup-postgres-archive.sh` | Append-preserving product-media and private-feedback-artifact copies (15-min recent with `--max-age 48h --no-traverse` + nightly full reconcile) and encrypted historical DB archives (`age` + SHA-256, hourly/daily/weekly/monthly promotion via `rclone copy`) | Requires `/etc/ckc-backup.env`, root-only `rclone.conf`, `RCLONE_SOURCE`/`RCLONE_DEST`, `RCLONE_FEEDBACK_SOURCE`/`RCLONE_FEEDBACK_DEST`, and `AGE_RECIPIENT`; SharePoint version history and tenant provisioning remain operator-owned |

The legacy `backup-to-neon.sh` mirror is fail-closed (`set -Eeuo pipefail`, target `ON_ERROR_STOP=1`)
and is a warm copy, not retained history; validate the target and a restore
independently and use the encrypted archive for point-in-time recovery. Media
backups use `rclone copy` (not `sync`) so destination-only historical objects
survive source deletion; verify with `scripts/verify-rustfs-backup.sh` and
`scripts/verify-media-references.py` using the installed systemd units. Install
the full schedule with `scripts/install-backup-services.sh`: media copies run
every 15 minutes, reconciliation nightly, encrypted PostgreSQL archives
hourly, backup verification nightly, and freshness checks every 15 minutes.
The production reference check uses the app container's runtime credentials.

### Hourly incremental Neon query mirror

The optional native logical-replication mirror is separate from the legacy full
restore and encrypted recovery archives. Use an empty, isolated target database;
never replace an existing database or its Neon Auth/Data API configuration.
The mirror follows source inserts, updates, deletes and truncation. It is a
queryable operational copy, not retained history or an automatic promotion target.
DDL and sequence counters do not replicate.

- `scripts/neon-mirror-publisher.py` prepares a dedicated public-CA certificate
  through the existing ACME webroot and validates Neon's current regional NAT
  address list. Explicit activation requires a verified, fresh database/media
  Recovery Point for the deployed SHA. Only the `ckc` PostgreSQL service restarts.
  TLS/HBA files persist in its existing data volume; app connection paths remain
  private. A Docker-aware firewall permits the dedicated publisher port only
  from the documented regional addresses; SCRAM/HBA additionally restrict access
  to the replication account and source database.
- Activation installs a root-only publisher runtime and checksum outside the
  application checkout. Its Docker pre-start hook restores only the dedicated
  port's firewall policy before containers can publish ports, including after
  an application rollback. It uses cached evidence without network or Docker
  access; stale evidence yields DROP-only policy. Failure to install protection
  fails Docker startup closed and requires operator repair. Installation reloads
  systemd without restarting Docker or unrelated containers. Never flush shared
  firewall chains to recover the mirror.
- Root-owned `/etc/ckc-neon-mirror/compose.yml` and `compose.env` preserve the
  optional port mapping through staged builds, activation and application
  rollback. Both files must be mode 0600 inside a root-owned mode-0700 directory.
  `infra/github-runners/deploy-commit` rejects partial or unsafe configuration.
- `scripts/neon-mirror-source.py` explicitly provisions the SELECT-only publisher
  account, complete publication and bounded logical slot. It refuses existing
  objects, unsupported table policies or write capabilities. Password material
  is private COPY input, not an executable SQL literal, argument or log message.
- `infra/neon-mirror/bootstrap.mjs` uses the existing authenticated Neon CLI only
  for administrative setup, pinned to the supplied project/branch/endpoint. It
  imports a checksum-verified schema into an empty database, creates a restricted
  subscriber owner and prepares a disabled subscription. Initial publication
  refresh, all-table synchronization and applied-LSN validation are explicit
  activation steps. A narrowly scoped administrator-owned function returns only
  validated connection metadata to that owner; it never returns the password.
- `scripts/neon-mirror.py` is the scheduled root-only catch-up runner. Its
  `/etc/ckc-neon-mirror.env` and password file must be root-owned mode 0600. The
  Copy the qualified runner to root-only `/etc/ckc-neon-mirror/mirror-runtime.py`
  before installing its service, and record its SHA256. The service uses this
  stable copy so application rollback does not replace the hourly worker.
  Update it explicitly from a verified release while holding the mirror lock.
  The job uses direct PostgreSQL TLS with hostname validation, system CA roots and
  required channel binding; it never needs an API key, browser login, JWT or
  database-owner password. Neon terminates client TLS at its proxy, so backend
  `pg_stat_ssl` alone is not evidence of the external transport.
- Before initial copy, explicitly approve root-owned mode-0600
  `/etc/ckc-neon-mirror/schema-baseline.json` after the checksum-verified schema
  import and review of both catalogs. Version 1 binds `sourceSystemId`,
  `sourceDatabase`, `targetHost`, `targetDatabase`, `targetUser`,
  `sourceDumpSha256`, `sourceCatalogSha256` and `targetCatalogSha256`.
  Catalog digests use UTF-8 JSON with sorted keys and compact separators, excluding
  only the top-level ownership flag, which is checked independently. Each server
  must continue matching its own approved fingerprint; unexpected edits on either
  or both sides fail closed. This accounts for observed PostgreSQL 18.4/Neon 18.6
  differences in deparsed equivalent array casts without ignoring constraints,
  indexes or other schema fields. The runner never creates or updates approvals.
  Missing, unsafe or mismatched approval files block subscription activation.
  Review and replace fingerprints explicitly after coordinated schema changes.
- Activation evidence must be private. If an existing sanitized verification
  report is readable mode 0644, preserve its reporting permissions and copy the
  verified Recovery Point plus its four byte-identical reports into a root-only
  evidence directory, keeping the `recovery-points/<id>.json` layout. Validate the
  point/report checksums before copying and supply the copied point's SHA256.
  This does not create another canonical Recovery Point or alter retention.
- `alphatrade-neon-mirror.timer` starts at each UTC hour. The single-flight runner
  verifies source identity, catalog/publication/FK coverage, bounded WAL and
  slot validity, enables the subscription, waits for **applied** LSN feedback,
  disables it and checks postflight. Receipt LSN, an enabled flag or a running
  process is insufficient. Failure preserves last-success metadata and attempts
  to stop replication; there is no automatic reseeding or DDL repair.
- `alphatrade-neon-publisher-refresh.timer` renews/revalidates the dedicated
  certificate and regional allowlist daily under the same lock. It does not
  replace the nginx certificate or change application DNS records. libpq's
  separate `host` and `hostaddr` retain hostname verification while selecting the
  publisher's numeric network destination.

Inspect freshness using `pnpm run backup:neon:health`. A failed cycle or success
older than 90 minutes is unhealthy. Review `/var/lib/ckc-backup/neon-mirror.json`
and the dedicated systemd units without printing private configuration or SQL
connection strings. Apply target DDL and publication changes deliberately before
resuming after an application migration. An invalidated slot requires an
operator-controlled new baseline; never widen the firewall or skip records to
make a failed job appear healthy. Retain existing encrypted archives and the
three verified release Recovery Points independently of this mirror.

RustFS `1.0.0-beta.12` is pinned by repository digest in `docker-compose.yml`,
with the pinned identity recorded by
[Production configuration](./PRODUCTION_DEPLOYMENT.md); the release must retain
that identity unless an intentional update is validated.

The root-owned `alphatrade-recovery-controller.service` exposes a fixed,
newline-delimited JSON protocol through
`/run/alphatrade/recovery-controller.sock`. It validates Unix peer credentials,
accepts only allowlisted operation names and recovery-point/job identifiers,
uses bounded atomic metadata files under `/var/lib/ckc-backup`, and has no
network listener or Docker socket. The backend receives the socket through the
production Compose override using the configured client group/UID. Install the
controller and the fixed PostgreSQL archive, warm-copy, and restore-drill
service templates before enabling the Super Admin Backup & Recovery page.

The controller reuses the existing media timers and host backup scripts; the
PostgreSQL service templates are manual adapters for the existing jobs and do
not create a second scheduler. `scripts/record-recovery-point.py` writes a
recovery point only after database, media, backup-verification, and media-
reference reports are successful. A full media reconcile also writes a
deterministic RustFS manifest checksum. Missing checksums produce an incomplete
point that cannot be staged.

Every successful Production CD run also creates a checkpoint for the exact
deployed release after the health gates pass. The checkpoint serializes
Recovery Point writers so intermediate job reports cannot publish mixed
release records. It archives PostgreSQL, refreshes
the recent append-preserving media copy and its deterministic manifest, runs
backup and live media-reference verification, then records the Recovery Point
with the deployed commit SHA. After that verified record is written, only the
three newest verified Recovery Point metadata files are retained; incomplete
and older metadata files are pruned. This retention never deletes database
archives or SharePoint media objects. When fewer than three verified points
exist, all available verified points remain.

Storage accumulation prevention uses two additional root-owned timers:

| Unit                                   | Cadence                                  | Scope                                                                                                                       |
| -------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `alphatrade-storage-maintenance.timer` | Daily at 03:45 UTC with randomized delay | Dedicated `ci-dind` images/build cache older than 24 hours and AlphaTrade deployment source archives beyond the newest five |
| `alphatrade-storage-health.timer`      | Every 15 minutes                         | Root filesystem usage and dedicated CI cache size; writes bounded metadata and sends state-transition/recovery email alerts |

Root disk thresholds are warning at 70%, critical at 80%, and emergency at
90%. Dedicated CI cache thresholds are 20, 30, and 40 GiB. Fresh storage
metadata is added to the Super Admin Backup & Recovery summary. Cleanup uses a
global maintenance lock, skips active CI workloads, and never runs a host-wide
Docker prune or accesses the co-located L4L stack.

## Read-only operational snapshot

Run from `/opt/ckc` without shell tracing:

```bash
pnpm run diagnose -- --production
cat .deployed-commit
docker ps --format '{{.ID}}\t{{.Names}}\t{{.Status}}' | awk '$2 ~ /^l4l-/'
ss -lntup
```

The diagnostic Python code does not open or print `.env`; the Compose commands
it invokes may load environment files for variable interpolation. Never use
`set -x` around production diagnostics.

The optional AWS incident workflow uses this same deployed script through a
fixed `--incident-json` interface. The production runner supplies only a
validated numeric GitHub issue ID and fixed 15-minute window; output is written
to an owner-only temporary directory, uploaded for three days, and removed.
No AWS credential or GitHub App key is installed on the VPS, and the workflow
does not check out or execute issue-selected source. AWS/GitHub provisioning is
owned by [AWS monitoring](./AWS_MONITORING.md), outside host systemd scheduling.

## Current source-level risks

- The Certbot profile conflicts with L4L port 80.
- Media recovery still depends on the operator-provisioned SharePoint/rclone
  path and version-history policy.
- Neon mirror remains a destructive warm copy; retained recovery depends on the encrypted archive workflow.
- Worker lacks a Docker healthcheck; Vector/Loki centrally ingests
  `ckc-worker-1` and `alphatrade-health-monitor`, while process/restart and
  durable-queue checks remain separate operational evidence.
- Automatic application rollback does not roll back database changes.

Host firewall state, disk pressure, certificate validity, Cloudflare Tunnel
state, and L4L identity remain runtime checks and must be dated when reported.
