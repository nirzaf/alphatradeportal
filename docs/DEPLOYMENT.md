# Production deployment runbook

Use this document to release, verify, preserve, and roll back one exact commit on
the production VPS, including migration and Recovery Point sequencing. It is not
the configuration reference ([Production deployment](./PRODUCTION_DEPLOYMENT.md))
and does not own workflow triggers ([GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md)).

> **Status:** Current production release runbook
> **Last code audit:** 2026-11-01
> **Backend migration head:** `080_buyer_optional_names`
> **Documentation map:** [Documentation handbook](./README.md)

This is the canonical release, verification, and rollback procedure for ALPHA
TRADE CENTRE. Executable authority remains in
[`release-gate.yml`](../.github/workflows/release-gate.yml),
[`cd.yml`](../.github/workflows/cd.yml),
[`deploy-commit`](../infra/github-runners/deploy-commit), the two Compose files,
and [`validate_prod_env.py`](../scripts/validate_prod_env.py).

## Safety boundaries

- Production application root: `/opt/ckc`.
- Compose project: `ckc` using `docker-compose.yml` and
  `docker-compose.prod.yml`.
- Public traffic enters the Cloudflare Tunnel at `127.0.0.1:8081` and reaches
  `alphatrade-nginx`.
- The unrelated `l4l` project owns host ports 80 and 443. Never run its Compose
  commands, inspect its logs or files, enter its containers, restart it, or
  change its routing, volumes, or configuration.
- A narrow, read-only `docker ps` identity snapshot of `l4l-*` containers is
  allowed before and after a release solely to prove non-interference.
- Never run `docker compose down --volumes`, a global Docker prune, or delete a
  database, RustFS, certificate, backup, or observability volume during a
  routine release.
- Never print `.env`, provider credentials, private keys, tokens, OTPs, or
  personal data into CI output, logs, issues, or release records.
- `FEEDBACK_NOTIFICATION_EMAIL` is a required production setting for the
  authenticated portal feedback outbox notification. Validate its presence
  without printing its value; feedback submission content remains in the
  protected database and Super Admin review surface only.
- `FEEDBACK_STORAGE_BUCKET` defaults to the dedicated `feedback-private`
  bucket, must differ from `RUSTFS_BUCKET`, and is initialized without a
  public-read policy. Initialization also applies the maximum 14-day artifact
  lifecycle. Application and worker startup wait for this one-shot initializer
  to complete successfully. Artifacts are retrieved only through authenticated
  Super Admin endpoints.
- Facebook Page OAuth/publishing code and migration 075 are deployed. A public
  readiness probe on 2026-11-19 reported database and auth-service health as
  `ok` on release `6f75f2ca68a5b27836a7e820d524d05f64189715`; the Admin portal
  and configured policy URLs returned `200`. A callback request without OAuth
  state returned the expected `303 invalid_state` redirect. These probes verify
  reachability, not a completed Facebook authorization or publication.

  Meta's current App Domains are `alphatradecentre.com` and
  `api.alphatradecentre.com`; its only registered OAuth redirect is
  `https://api.alphatradecentre.com/api/v1/admin/facebook/callback`. Do not add
  `facebook.com` to App Domains. The app remains in development mode and its
  contact email is unverified. The app status API says App Review is
  `UNSUBMITTED`, but also returns a submission ID and `is_approved=true`; the
  history API returns no submissions, while the requirements API blocks a new
  submission because prior information is under review. Treat review state as
  unresolved. The requirements API reports business verification passing, but
  the App Dashboard previously showed it incomplete; reconcile these states in
  Meta before relying on verification.

  `pages_manage_posts` has no Standard or Advanced access, is not in the current
  review request, and requires Standard setup in the App Dashboard. The Ads
  permission reads report Standard access but no Advanced access; the privilege
  summary marks current requests rejected, so advanced eligibility remains
  unresolved. Instagram publishing permissions have no access. The `ADS_AGENTIC`
  use case is configured, but the Meta Ads MCP is not connected. The installed
  ChatGPT Ads Manager product is for OpenAI advertising, not Meta; its account
  lookup returned no accessible OpenAI ad accounts and says nothing about the
  user's Meta account. No ad-account data or campaign changes were made.

  The Codex Meta Ads MCP entry uses `https://mcp.facebook.com/ads`, reads a
  bearer token from `META_ADS_MCP_TOKEN`, and requires approval prompts. No token
  was present in the checked command environment and no Meta ad account has
  been verified. An earlier OAuth attempt used a temporary loopback callback;
  the Meta app currently registers only the production HTTPS Page callback
  above. Keep Meta Ads MCP authorization separate from the AlphaTrade
  Page-publishing OAuth flow. Meta documents Employee-role system-user tokens
  as a supported Ads MCP method, with `ads_mcp_management` plus `ads_read` or
  `ads_management`; the assigned system user must have access to the ad account.
  See Meta's [Ads MCP setup](https://developers.facebook.com/documentation/ads-commerce/ads-ai-connectors/ads-mcp-server/ads-mcp-server-get-started).
  Do not add `facebook.com` to App Domains or weaken HTTPS as a workaround.

  **Current Meta review snapshot (2026-11-20):** the app remains `dev_mode`,
  `is_live=false`, and its contact email is unverified. App Review reports
  `UNSUBMITTED` with an ID and `is_approved=true`, but no history; requirements
  still refuse submission because prior information is under review. For
  `pages_manage_posts`, Standard and Advanced access are both false, it is not
  in the current request, and Meta reports `standard_setup_required`. For
  `ADS_AGENTIC`, the use case exists; an earlier requirements read listed the
  use case, screencast, API precheck, and data-use checkup as incomplete. Production
  readiness and the three portal roots remain healthy on release
  `6f75f2ca68a5b27836a7e820d524d05f64189715`; this does not verify Meta OAuth.
  A fresh compliance status read reports `compliant` with no open violations,
  required actions, or recommendations. That does not resolve the conflicting
  App Review state or grant `pages_manage_posts` access.

  A first-party development test remains unverified until production
  credentials and Page authorization are checked. Direct SSH verification of
  the protected production environment was not performed because this machine
  has no trusted host key for the VPS; never bypass strict host-key checking.
  A newly authenticated Hostinger MCP read confirms VPS `1873734` is running
  KVM 4 on Ubuntu 24.04. Its Docker Manager API refuses project enumeration
  because that operating system is unsupported, so Compose services and
  production secret presence remain unverified through Hostinger. The provider
  lists backup points dated 6 and 13 November 2026; this confirms availability
  only, not backup integrity or restore readiness. No VPS settings, SSH keys,
  projects, or backups were changed.
  Meta describes Tech Provider
  as the path for apps serving clients or other business portfolios; the
  dashboard warns that this choice is irreversible. Do not select it for the
  current own-business scope. Before an owned-Page pilot, verify
  `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`, `FACEBOOK_OAUTH_REDIRECT_URI` (the
  exact callback above), and a stable `RUNTIME_SETTINGS_ENCRYPTION_KEY` in the
  protected production secret store. Do not expose secret values in logs.
  Broader access to non-owned Page data or non-role users requires the
  applicable Meta App Review/access level and business verification. See
  [Meta App Modes](https://developers.facebook.com/documentation/development/build-and-test/app-modes)
  and [Meta Marketing API use cases](https://developers.facebook.com/documentation/development/create-an-app/marketing-api-use-cases).

## Group 1 authorization cutover gate

At the 4 November release evidence snapshot, the source head was `076_coordinated_pwa_updates`; migration 073 prepared a disabled order-event outbox without a live sender or scheduled delivery, and migration 075 added encrypted Meta Page credentials and publication receipts. The API readiness response reported release `cc5ea9b3fc47c7c150619d30f8825c407ac78e02` with database and auth dependencies healthy; release evidence records migration 075 under Recovery Point `RP-20261104-221353`. Migrations 070–072 add task comments/reminders, Buyer order-update preferences, and recovery-controlled promotion approvals. The combined Group 1 candidate includes high-risk migrations 059–061 and 063, requires a verified Recovery Point, and rejects older role-only authorization behavior. The automatic release path must block newly staged high-risk revisions.
This documentation update authorizes no production operation.

Migration 069 independently adds opt-in staff low-stock alerts. It is
high-risk and irreversible, requires a verified Recovery Point, and must use
the controlled release procedure below; repository source head does not imply
production activation.

The unactivated migration 074 is also high-risk: an older application cannot
honor attribution withdrawal, observation deletion, or retention after the new
feature is used. Its no-op downgrade preserves facts; it does not establish a
safe older application rollback. A release requires a verified Recovery Point,
effective writer fencing and a separately demonstrated compatible recovery
path. The 074 profile validates complete isolated receipts and supports protected
069-to-074 continuation. This does not establish production activation: fresh
Recovery Point evidence, exact source/images, root review, original-record
continuity and the live writer fence remain mandatory.
Its planning checks can compare supplied original activation records, but do
not establish their provenance, live writer fence, product preservation or
fallback compatibility. The forward-only release does not perform a restore.
The non-authorizing 074 rehearsal tooling runs the existing 069 checks before
measuring the later migrations on a disposable database. Its synthetic Recovery
Point and local image results do not qualify the production plan or fallback.
The review runner additionally emits plan/image-bound measurements for migration
072 legacy campaign snapshots and for 074 consent epochs, selective deletion,
late-observation rejection, withdrawal and retention. The inspectors reject
changed bindings and inconsistent observations; their output remains synthetic
review evidence and never qualifies a release receipt.
After the 074 application probes, the runner requires the owned disposable
database to be the only running rehearsal process, with schema 074 and no other
database clients. This local measurement does not establish the production
writer, host-job, ingress, Neon or storage fence.
With `--review-plan` and `--service-domain` set to the image build domain, the
runner also starts each bound backend/auth/nginx set with disposable RustFS,
synthetic credentials and certificates on the internal fixture network. It
publishes no host ports. The probes cover readiness, all three portal asset
routes, auth JWKS routing and unauthenticated Admin denial. They do not exercise
authenticated portal workflows, production secrets or production worker jobs.
The isolated nginx fixture adds its owned internal-network gateway route before
the normal entrypoint, using `NET_ADMIN` only in that disposable container; the
Docker network remains internal. RustFS temporary directories belong to its
image UID, and auth reuses the owned migration fixture's synthetic encryption
secret so existing JWKS rows can be read. No production setting is changed.
The guarded 074 operator path executes the reviewed revision chain one target
at a time within one maintenance window. Each step checks the prior and committed
revision, the writer fence and the unchanged product-ID digest, then writes a
private checkpoint record. A failed migration, changed schema or product set,
lost fence or unwritable record stops subsequent revisions. This implementation
does not qualify profile 4 or permit replay of a partially committed attempt.
The 074 runner records all nine operator, runner and transitive helper hashes
and rejects code changes during execution. The operator's provenance review
requires the same complete set to match candidate, captured and installed code;
this check does not enable the guarded profile.
The optional `--original-marker`, `--original-prepared` and
`--original-runtime-state` inputs require a complete set with `--review-plan`.
Their exact bytes must match the plan, and original pre-change image IDs must
match its image set. Supplied files do not prove protected-host provenance.

Before any separately authorized rollout, complete the acceptance register in
[Access control](./ACCESS_CONTROL.md), drain old auth/backend/profile writers,
and prove policy-aware atomic provisioning/backfill with representative prior
data and concurrent creation. The read-only diagnostic is
`PYTHONPATH=backend python3 -m app.modules.administration.access_preflight`.
Both `--writers-confirmed` and `--rollback-enforcement-confirmed` default to
false and are required for a passed preflight. Supply the first only after
separate operator checks establish that all old writers are drained, and the
second only after proving a recovery-controlled rollback retains policy and
session-cutoff enforcement. Missing assertions return
`WRITER_COMPATIBILITY_UNVERIFIED` and `ROLLBACK_ENFORCEMENT_UNVERIFIED`,
respectively. The diagnostic cannot discover processes or rehearse recovery;
setting its flags is not that proof. A passed diagnostic alone is not activation
approval.

Identify and retain the last successful production source release for the rollback
window, separately from verified DB/media Recovery Point evidence. After
restrictive assignments, the retained role-only source may be unusable for
application rollback: schema compatibility does not retain enforcement. No
deployed enforcement-compatible rollback artifact has yet been demonstrated.
The automatic/manual source rollback procedures below apply only after proving
that the selected source retains policy and session-cutoff enforcement. Otherwise
keep traffic and writers fenced until compatible enforcement or an approved
recovery plan is available; never silently broaden access. Preserve the `l4l`
exclusion.

## Release authority and trigger

The production path is automatic and exact-commit based:

1. GitHub Release Gate checks out the exact `GITHUB_SHA` on a fresh
   GitHub-hosted `ubuntu-24.04` runner for each blocking job.
2. Before pushing or merging the deployment-triggering change, the developer
   or operator runs `bun run test:e2e:blocking` locally and confirms it passes.
3. The GitHub Release Gate runs documentation/localization, API contract, build,
   coverage, PostgreSQL integration evidence, and blocking Playwright checks.
   Every blocking job must succeed.
4. Production CD runs automatically after the successful push-triggered Release
   Gate on `main`. If GitHub does not materialize a push workflow run, the
   operator may use the guarded manual CD dispatch only after a successful
   manual Release Gate exists for the exact SHA.
5. GitHub Production CD checks out that exact 40-character SHA on
   `ubuntu-24.04` and passes it to `infra/github-runners/deploy-commit` using
   credentials scoped to the GitHub `Production` environment.
6. The VPS wrapper performs the same staged build, activation, rollback, and
   health checks documented below.

The GitHub-hosted workflows are the active release path. Pull requests never
deploy. Manual Production CD is an outage-recovery path: it requires a
40-character SHA and the workflow verifies a successful Release Gate for that
same SHA before deployment can proceed.

### Production CD SSH preflight

Set the GitHub `Production` environment's `DEPLOY_HOST` to the VPS's verified
public IPv4 address. The provider hostname resolved to both IPv4 and IPv6
during the December 11, 2026 incident. The hosted runner reported
`Network is unreachable` on port 22. Using the verified IPv4 address and a
matching pinned host key resolved the failure.

Set `DEPLOY_SSH_KNOWN_HOSTS` from an already trusted host key record for that
address, or verify the key independently through the provider console before
updating the secret. Keep the existing `DEPLOY_SSH_PRIVATE_KEY` scoped to
`Production`. When the VPS address or host key changes, update the address and
pin together after verification.

Before uploading the release archive, CD forces IPv4 and uses the deployment
key with strict host-key checking to confirm root access and readability of
`/opt/ckc/.deployed-commit`. The SSH connection has a ten-second connect timeout
and the step has a one-minute limit. A preflight failure blocks the deployment.
Check the configured address and port 22 routing for a timeout or unreachable
host, the trusted pin for a host-key error, and the deployment key and VPS
authorization for `Permission denied (publickey)`.

If the candidate changes only the CD workflow, SSH deployment wrapper, and
their two runbooks, Production CD stops after the successful preflight. It
compares the exact commit to its parent. Any change outside those paths, or a
missing parent, follows the normal deployment path.

This runbook owns release, verification, preservation and rollback. Production
variables, providers and the service/health matrix are owned by
[Production configuration reference](./PRODUCTION_DEPLOYMENT.md), host topology
and isolation by [Production deployment](./PRODUCTION_DEPLOYMENT.md), and workflow
triggers and the workflow inventory by
[GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md). Those documents link here
for the procedure instead of copying it.

## CI, local, and CD scope

| Gate                            | Current scope                                                                                                                                                           |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub-hosted CI (PR)           | `Repository checks`: docs/localization, API contract, builds, Compose validation, unit/typecheck suites. `Navigation regression gate`: `bun run test:e2e:navigation`    |
| GitHub-hosted Release Gate + CD | Coverage, PostgreSQL integration, blocking Playwright E2E, and exact-SHA `main` deployment                                                                              |
| Local pre-release check         | `bun run test:e2e:blocking`; blocking Playwright E2E is run locally before a deployment-triggering change is pushed or merged                                           |
| Agent phase quality             | `bun run check:phase`; deterministic formatting, lint, gradual type, workspace, documentation, API, and localization checks before release qualification                |
| Release gate                    | GitHub `Release Gate` / local `bun run test:ci`: documentation, API contract, build, coverage, PostgreSQL integration, and blocking Playwright E2E                      |
| Operational restore drill       | `bun run test:operational`; isolated test data only and separate from `test:ci`                                                                                         |
| Production CD                   | Exact-SHA archive, production environment validation, staged Compose validation/build, protected source activation, Compose migration/startup, and bounded health gates |

Production starts separate `worker` (`WORKER_GROUP=notification`),
`worker-media` (`WORKER_GROUP=media`), and `worker-maintenance`
(`WORKER_GROUP=maintenance`) services. The API uses a `5 + 3` pool budget;
workers use the bounded production pool values in `docker-compose.prod.yml`;
auth-service is capped at 10. Release acceptance includes all three worker
containers because provider delivery, media/PDF work, and cleanup isolation are
part of the reliability contract.

The GitHub-hosted Release Gate exposes documentation/localization, API
contract, build, Docker-backed coverage, PostgreSQL integration evidence, and
blocking Playwright E2E as visible blocking jobs before Production CD. The
coverage job runs backend PostgreSQL integration tests under coverage using its
own disposable Compose service network and retrieves the measured coverage
report from the test container. Quarantine E2E is scheduled/manual warn-only in
a separate workflow and does not delay CD. Run the
local gate before pushing a release candidate:

```bash
bun run check:phase
bun run check:docs
bun run check:api-contract
bun run test:ci
```

`check:phase` is also executed by pull-request CI and the GitHub-hosted Release
Gate quality job. It owns the repository's ESLint/Prettier/Ruff/Pyright
versions and must pass on the same source SHA that is later released. A
successful local check is evidence for the checkout only; the GitHub exact-SHA
Release Gate remains the production trigger.

Run the isolated restore drill when changing migrations, database startup,
backup logic, or restore logic:

```bash
bun run test:operational
```

## Container dependency-install invariant

Local and CI workflows pin Node.js `26.13.0` in `.nvmrc`; the root manifest
pins Bun `1.4.5`. Package engine ranges support Node.js `26.13.0` through `26.x`.
Container build/runtime images independently pin Node.js `26.13.0` by digest.
An upgrade is not by itself evidence of a package-manager failure. When a
release is slow or a container build fails, inspect the failing command and
dependency lifecycle output before changing versions.

The release-blocking rules are: locked image installs for the auth service,
static Nginx image, and E2E image use `bun install --frozen-lockfile`, with
lifecycle scripts disabled where required; the E2E image already contains its
test dependencies and its runtime Compose command must only run the test
runner — it must never run `bun install` after the image starts. `bun run
check:compose` enforces that E2E startup invariant. The full
rationale, including the Alpine `better-sqlite3` lifecycle failure and the
policy for a future service that genuinely needs a lifecycle script, is owned by
[GITHUB_CI_CD_OPERATIONS.md](./GITHUB_CI_CD_OPERATIONS.md) §Dependency
installation guard.

Use this bounded preflight for changes touching package manifests, Dockerfiles,
or CI dependency installation:

```bash
docker compose -f docker-compose.test.yml config --quiet
docker compose -f docker-compose.yml -f docker-compose.prod.yml config --quiet
bun run check:compose
docker build --target runtime -f auth-service/Dockerfile .
docker build --target apps-build -f nginx/Dockerfile .
docker build -f e2e/Dockerfile .
```

The characteristic failure signature is `better-sqlite3` followed by
`prebuild-install` timeout, `node-gyp`, missing Python/compiler, or a failed
Node-header download. Treat that as an image dependency/lifecycle problem,
not as an application or MAI-provider failure. Fix the image install path,
then run the full release gate; do not change the Bun version as the first
response.

## Pre-release checks

Before pushing to `main`:

- Confirm the worktree contains only the intended release.
- Confirm repository-owned agent gates and warning debt are green:

```bash
bun run check:agent
bun run check:phase
bun run check:docs
bun run check:api-contract
```

- Use `bun run test:affected -- --base origin/main --dry-run` only to shorten
  local feedback. Its output explains the selected checks, but it never
  replaces `bun run test:ci`, Release Gate, or the blocking E2E suite.
- For changes to authentication, shared API/query state, migrations,
  workflows, Compose, infrastructure, or root manifests, the affected-test
  selector deliberately chooses the complete phase and release gates.
- Blocking Playwright must pass without a retry-only success. The stability
  command is the required focused evidence for critical journey changes:

```bash
bun run test:e2e:critical:stability
```

- Ordinary Release Gate and quarantine diagnostic artifacts are failure-only
  with three-day retention. Incident evidence is governed separately and must
  not be weakened to reduce storage.
- Confirm the current source migration graph has one head:

```bash
PYTHONPATH=backend python3 scripts/migration_head.py
bun run check:migrations
```

The head must be `080_buyer_optional_names`, and the migration-safety command
must return a JSON result with `"status": "passed"`. Revisions 001–045 are
frozen by `backend/app/migrations/safety-baseline.json`; every later revision
must carry the literal safety declaration described below.

Revision 079 retains all 078 WhatsApp evidence and adds nullable review fields.
Like 078 it is high-risk and requires a verified Recovery Point and controlled
release. Application fallback keeps the advanced database and disables the
channel, including its workers: 078 writers cannot enforce link-instance,
payload-identity or campaign-review bindings. Do not rewind the schema, infer
missing consent or review, or enable delivery on the fallback source.

- Confirm production environment validation still passes without printing the
  file:

```bash
python3 scripts/validate_prod_env.py /opt/ckc/.env
```

- Record the current release and the narrow L4L identity baseline on the VPS:

```bash
cd /opt/ckc
cat .deployed-commit
docker ps --format '{{.ID}}\t{{.Names}}\t{{.Status}}' | awk '$2 ~ /^l4l-/'
```

Do not use `git rev-parse` under `/opt/ckc`; production is populated from a Git
archive and is not required to contain `.git`.

## Exact staged deployment sequence

The deployment wrapper performs these operations:

1. Verifies the checked-out SHA and the read-only-mounted SSH key and known-hosts
   files.
2. Creates a Git archive for the exact SHA, hashes it, uploads it, and verifies
   the hash on the VPS.
3. Extracts the archive to `/opt/ckc-deploy-staging/<release-sha>`.
4. Validates `/opt/ckc/.env` with the staged validator.
5. Creates staged `.release.env` metadata containing `APP_VERSION`,
   `RELEASE_SHA`, and `DEPLOYED_AT`.
6. Validates the staged production Compose model.
7. Compares the staged and currently deployed migration trees. It validates the
   safety metadata and graph, rejects changed/deleted existing revisions, and
   blocks high-risk revisions before any build or live mutation.
8. Builds the exact staged source before changing `/opt/ckc`, from
   digest-pinned base images and the hashed Python lock, then pulls every
   digest-pinned service image so a registry failure stops the deploy while the
   current release still runs.
9. Creates `/opt/ckc/deploy-backups/pre-<release-sha>.tar.gz` from the previous
   source tree. This is a source rollback snapshot, not a database or RustFS
   backup.
10. Acquires the configured media-backup lock before activating the staged tree,
    and holds it through service recreation and any automatic rollback. This
    lets an existing copy finish before RustFS is replaced and prevents a new
    copy from using the old container address. It releases the lock before the
    post-release reconciliation, which takes the same lock. Activates the staged
    tree using `rsync -a --delete` while protecting `.env`,
    `deploy-backups/`, `backups/`, certificate/cache directories, `db-data/`, and
    `rustfs-data/`.
11. Writes the release SHA to `/opt/ckc/.deployed-commit`.
12. Runs the `ckc` production stack with the observability profile and
    `--no-build`. Compose dependency conditions run `auth-migrate` and `migrate`
    before dependent services become available.
13. Performs the automated health gates below. In a bounded 90-second window,
    two consecutive samples must prove exact release readiness, public Buyer,
    Admin, and Super Admin HTTP 200 responses, healthy app/auth containers, all
    three workers running with zero restarts, and fresh post-activation
    `notification`, `media`, and `maintenance` heartbeats.
14. After health succeeds and automatic source rollback is no longer required,
    creates a verified Recovery Point for this exact release. It temporarily
    serializes Recovery Point writers, pauses the active database archive,
    media copy/reconcile, and backup verification timers, and waits for
    in-flight jobs, including oneshot services still in systemd's `activating`
    state; then writes a new encrypted
    PostgreSQL archive, performs a full append-preserving media reconciliation and
    manifest, and verifies both the off-host backups and database media
    references. Every report must complete after this checkpoint starts, and
    the Recovery Point must contain the deployed SHA plus database and media
    checksums. The timers that were active are restarted on success or failure.
    A successful write preserves every existing Recovery Point metadata record,
    including older and incomplete records; database and media backup artifacts
    remain managed independently. If the checkpoint fails, CD reports failure
    while the health-checked release stays
    active; the source rollback is not run after health has passed.
15. After the Recovery Point succeeds, runs scoped best-effort storage
    maintenance: it keeps the five newest valid `pre-<sha>.tar.gz` source
    snapshots, fully prunes the idle dedicated CI Docker daemon, and removes
    only exited `ckc` one-shot helpers and unreferenced dangling `ckc` images.
    A maintenance failure is reported but does not roll back a healthy release.
    Database, media, secrets, certificates, shared-host build cache, L4L
    resources, and unrelated files are never retention targets.

After a release that changes portal authorization or navigation, the
authenticated post-release browser check must also follow
[PORTAL_ACCESS.md](./PORTAL_ACCESS.md): elevate a Super Admin, open the Buyer
and Admin portal links in the same session, and confirm the visible portal
identity and expected read path. This supplements, but does not replace, the
public HTTP, exact-release, and Recovery Point gates.

The protected `rsync --delete` is intentional: it removes obsolete tracked
source while preserving production-only secrets, backups, certificates, and
data paths. Do not replace it with an unprotected sync or a tar overlay.

## Storage maintenance installation

After the release containing the storage controls is active, install the
root-owned timers once from `/opt/ckc`:

```bash
sudo /opt/ckc/scripts/install-storage-maintenance.sh
systemctl list-timers --all 'alphatrade-storage-*'
```

The daily maintenance job is scoped to the dedicated AlphaTrade CI
Docker-in-Docker daemon and deployment source archives. The 15-minute health
job records root-disk and CI-cache metadata in `/var/lib/ckc-backup` and sends
a transition/recovery email through the existing auth-service mail boundary.
Set `STORAGE_ALERT_EMAIL` in the root-only production `.env`, or the monitor
falls back to `FEEDBACK_NOTIFICATION_EMAIL`. No AWS credentials are installed
on the VPS and no custom CloudWatch metrics are emitted.

## Automated health gates

`infra/github-runners/deploy-commit` accepts a release only after every check
below succeeds **twice in a row** inside a 90-second deadline, polling every
five seconds. One passing sample is not acceptance.

1. `https://api.<base-domain>/api/health/ready` returns 2xx and the JSON `release`
   field equals the SHA being activated. This proves the serving container is the
   release under test and not the previously active one.
2. `alphatrade-app` reports Docker health `healthy`.
3. `alphatrade-auth` reports Docker health `healthy`.
4. The `worker`, `worker-media`, and `worker-maintenance` containers are each
   `running` with `RestartCount` zero.
5. The public buyer `<base-domain>`, `admin.<base-domain>`, and
   `superadmin.<base-domain>` roots each return HTTP 200.
6. One database query counts three distinct `worker_heartbeats` groups —
   `notification`, `media`, and `maintenance` — written at or after the
   activation epoch.

Health route shape: the readiness probe uses the compatibility alias, not the
canonical route. `RequestLoggingMiddleware` in
`backend/app/platform/http/middleware.py` rewrites any `/api/` path that is
neither `/api/v1/` nor `/api/auth/` onto `/api/v1`, so `/api/health/ready`
reaches the same handler as `/api/v1/health/ready`. Prefer the canonical route
for new operator tooling and probes. Canonical operator routes are:

- `/api/v1/health` — backend process metadata only.
- `/api/v1/health/live` — backend liveness only.
- `/api/v1/health/ready` — bounded PostgreSQL query plus auth-service
  dependency-readiness request.

Each readiness response carries `service`, `version`, `release`, and
`deployed_at`; the gate compares that `release` value before anything else.

Auth-service `/health` remains process compatibility and `/health/live` is
process-only. `/health/ready` checks database access, required session schema,
and the migration-provisioned EdDSA key through sign/verify. Real login, OTP,
mail/SMS, and provider behavior remain separate smoke tests.

Workers intentionally have no Docker healthcheck, which is why checks 4 and 6
combine process stability with a fresh heartbeat instead of an HTTP probe. This
is operational liveness evidence, not an HTTP health status. When any check fails
inside the deadline, the wrapper reports `Release acceptance failed` and restores
the previous source tree.

## Post-activation Recovery Point

Passing the probes above is not the end of the release. The wrapper then runs
`scripts/create-release-recovery-point.sh "$release_sha"` as root on the VPS and
treats its result as part of release acceptance.

The script takes an exclusive lock, pauses only the backup timers that were
already active — `alphatrade-postgres-archive.timer`,
`alphatrade-media-backup.timer`, `alphatrade-media-reconcile.timer`, and
`alphatrade-backup-verify.timer` — waits up to two hours for in-flight backup
jobs to drain, and then runs a fresh PostgreSQL archive, a full media reconcile,
a complete RustFS manifest, the off-host RustFS/SharePoint verifier, the
database media-reference verifier, and the backup-health gate in that order.
If off-host verification fails, the checkpoint performs one more full media
reconciliation, regenerates the manifest, and reruns that verifier. A second
failure still fails the checkpoint; no Recovery Point is recorded from it.
The two verifiers are invoked explicitly rather than through the host-installed
`alphatrade-backup-verify.service`, whose `ExecStart` may differ across deployed
releases. The recorder independently requires successful, timezone-aware,
non-future reports within the same freshness limits as the health gate: 90
minutes for PostgreSQL, 30 minutes for media, and 25 hours for each verifier.
Release checkpoints require both the exact `RELEASE_SHA` and a `not-before`
watermark set strictly after the checkpoint opens. Backup verification must
follow both the database archive and media copy; reference verification must
follow backup verification. Both verifier reports must identify the same RustFS
manifest recorded by the media report. Missing cutoff/SHA pairing, reordered
reports, or a changed/mismatched manifest is rejected. Routine backup records
remain available but are explicitly tagged `routine_backup`; they cannot be
used where a release-bound point is required. Timers that were active are
restored on every exit path.

The database media-reference verifier deduplicates bucket/key pairs and issues
up to eight concurrent read-only object `HEAD` checks through one Boto3 client.
It retains original reference ordering in its missing-object report and keeps
the existing unresolved/missing-object failure gate; it does not download or
modify media. This only shortens reference verification and does not alter
Recovery Point ordering or acceptance.

A release-bound point is accepted only when it is schema version 2, reports
`evidenceScope: release_checkpoint`, has `status: verified`, its
`recoveryPointId` matches `RP-YYYYMMDD-HHMMSS`, its
`applicationReleaseSha` equals the deployed SHA, it carries both a database
checksum and a media manifest checksum, and all four component reports are
independently fresh and correctly ordered. The recovery-controlled release
validator repeats the scope, ordering and manifest-lineage checks; a recent
record timestamp cannot make stale or unrelated reports acceptable. A
`routine_backup` point is not release-bound. Neither label proves that an
archive was restored or that independent recovery qualification passed. A
Recovery Point ID collision is rejected without replacing the existing record.
All Recovery Point metadata records—including verified, incomplete, malformed,
and older records—are preserved as operational evidence. Backup-artifact
retention is managed separately. The Recovery Point definition and restore
semantics belong to [Reliability](./RELIABILITY.md); this runbook only sequences
the step.

Failure behaviour here differs from the health gates. The wrapper marks the
deployment as no longer rollback-eligible the moment health is accepted, so a
Recovery Point failure leaves the new release active and serving traffic while
the deployment step still exits non-zero with `Release health passed, but its
verified Recovery Point was not recorded; the healthy release remains active.`
The release is healthy but not yet provably recoverable: an operator must record
a verified point for that SHA before a restore path exists. By contrast, a
`scripts/cleanup-post-deploy-storage.sh` failure is warn-only and never fails a
release.

## Optional Neon publisher configuration

The release wrapper preserves the optional root-owned `/etc/ckc-neon-mirror/compose.yml`
and `compose.env` pair through staged validation, deployment and application rollback.
The directory must be root-owned mode 0700 and both regular files mode 0600;
a partial pair, symlink or unsafe ownership fails closed. Without both files the
normal production topology is unchanged. This override publishes only the dedicated
PostgreSQL TLS endpoint; the publisher helper separately installs its regional firewall
and HBA restrictions before activation. See
hourly incremental Neon query mirror (`scripts/neon-mirror.py`)
for activation, credentials, certificate renewal, schema drift and recovery boundaries.
Manual Compose operations must also include these two files when the publisher is active.

## Production backend operator CLI

The deployed release includes a bounded terminal operator for read-only status,
sanitized request-focused logs, and an explicitly confirmed restart of only the
FastAPI app container:

    sudo python3 /opt/ckc/scripts/alphatrade-prodctl.py status
    sudo python3 /opt/ckc/scripts/alphatrade-prodctl.py logs --correlation-id corr-example-1234
    sudo python3 /opt/ckc/scripts/alphatrade-prodctl.py restart-backend

The restart prompts for the exact text RESTART BACKEND. Use --yes only for
an intentional non-interactive operator action. It acquires the same
/run/lock/alphatrade-deploy.lock as release and recovery operations, refuses
to run while activation-pending.json exists, targets only the existing app
container, and succeeds only after readiness reports the unchanged deployed
SHA. It does not build images, apply migrations, or restart the database,
auth-service, or workers. A backend restart briefly interrupts API requests;
if readiness does not recover within 90 seconds, the command fails and the
operator must inspect status and sanitized focused logs.

status delegates to the existing read-only scripts/diagnose.py report.
logs requires one correlation ID, order ID, or job ID and uses that
diagnostic's bounded sanitizer; it does not dump arbitrary production logs.
All commands require sudo on the VPS and reject execution from a developer
checkout.

## Post-release verification

On the VPS, prepare the production Compose command without displaying secrets:

```bash
cd /opt/ckc
COMPOSE=(docker compose --env-file .env)
if [[ -f .release.env ]]; then COMPOSE+=(--env-file .release.env); fi
if [[ -f /etc/ckc-neon-mirror/compose.env ]]; then
  COMPOSE+=(--env-file /etc/ckc-neon-mirror/compose.env)
fi
COMPOSE+=(-p ckc -f docker-compose.yml -f docker-compose.prod.yml)
if [[ -f /etc/ckc-neon-mirror/compose.yml ]]; then
  COMPOSE+=(-f /etc/ckc-neon-mirror/compose.yml)
fi
```

Verify release identity, Compose state, migration, and worker process:

```bash
cat .deployed-commit
"${COMPOSE[@]}" ps
"${COMPOSE[@]}" exec -T db psql -U alphatrade -d alphatrade -X -Atc \
  'SELECT version_num FROM alembic_version;'
for service in worker worker-media worker-maintenance; do
  id="$("${COMPOSE[@]}" ps -q "$service")"
  docker inspect -f 'status={{.State.Status}} restarts={{.RestartCount}}' "$id"
done
"${COMPOSE[@]}" logs --no-color --tail=100 worker worker-media worker-maintenance
```

The migration query must return the candidate's expected revision. The current
source migration head is `080_buyer_optional_names`; verify the exact live
revision against the release candidate and never replay an already-applied
migration.

The backend image installs only the hashed `backend/requirements.txt` lock with
`--require-hashes`, so it contains exactly the dependency versions the Release
Gate tested. The build then runs `pip check` and `python -m app.runtime_smoke`. The smoke imports the worker composition
root, invoice renderer, Pillow pipeline, and MAI/Gemini adapters, so a missing
runtime dependency fails before activation.

Microsoft Foundry MAI image editing is optional and deployment-secret owned.
Configure `AZURE_MAI_ENDPOINT`, `AZURE_MAI_DEPLOYMENT_NAME`, and either
`AZURE_MAI_API_KEY` or `AZURE_MAI_USE_ENTRA_ID=true`. API-key files must remain
mode `600` and outside source control. Entra mode uses `DefaultAzureCredential`
with the `https://cognitiveservices.azure.com/.default` scope, so the host must
provide a supported managed-identity or service-principal credential chain.
The allowlist must include the exact deployment name. MAI 2.5 Flash jobs use
`/mai/v1/images/edits`; they do not enter the Gemini Batch API lifecycle.
The Super Admin `image_enhancement_api_key` runtime secret is an encrypted
legacy override for Gemini and Microsoft MAI. It is not provider-tagged, so it
must never be sent to OpenAI. OpenAI editing uses only `OPENAI_API_KEY`; the
configured status ignores this legacy database override when an OpenAI model is
selected. Entra ID remains preferred whenever `AZURE_MAI_USE_ENTRA_ID=true`; no
credential is exposed to the browser or logs.

Migration 033 is a data migration: it replaces legacy categories and assigns
products without an approved mapping to `GENERAL HOUSEHOLDS`. Its downgrade is
intentionally blocked because previous product-category assignments are not
recoverable automatically.

Verify Nginx and canonical readiness through the loopback Cloudflare origin.
Set `BASE_DOMAIN` in the shell without printing `.env`:

```bash
: "${BASE_DOMAIN:?set BASE_DOMAIN in the shell}"
docker exec alphatrade-nginx nginx -t
curl -fsS \
  -H "Host: api.${BASE_DOMAIN}" \
  -H 'X-Forwarded-Proto: https' \
  http://127.0.0.1:8081/api/v1/health/ready
curl -fsS "https://api.${BASE_DOMAIN}/api/v1/health/ready"
curl -fsS -o /dev/null "https://${BASE_DOMAIN}/"
```

Without `X-Forwarded-Proto: https`, direct HTTP requests to port 8081 are
redirected and do not prove readiness.

Verify the remaining infrastructure:

```bash
docker inspect -f '{{.State.Health.Status}}' alphatrade-db
docker inspect -f '{{.State.Health.Status}}' alphatrade-rustfs
docker inspect -f '{{.State.Health.Status}}' alphatrade-loki
docker inspect -f '{{.State.Health.Status}}' alphatrade-vector
docker inspect -f 'status={{.State.Status}} restarts={{.RestartCount}}' alphatrade-health-monitor
docker logs --tail=20 alphatrade-health-monitor
curl -fsS -o /dev/null http://127.0.0.1:3001/api/health
docker ps --format '{{.ID}}\t{{.Names}}\t{{.Status}}' | awk '$2 ~ /^l4l-/'
```

The L4L IDs and statuses must match the pre-release identity snapshot. Do not
perform deeper L4L inspection.

If the optional AWS monitor is provisioned, verify it independently of the
VPS release:

```bash
aws lambda get-function \
  --function-name alphatrade-external-health-check \
  --region us-east-1 \
  --query 'Configuration.{state:State,lastUpdate:LastUpdateStatus}'
aws scheduler get-schedule \
  --name alphatrade-health-check \
  --group-name default \
  --region us-east-1 \
  --query '{state:State,expression:ScheduleExpression}'
aws cloudwatch describe-alarms \
  --alarm-names AlphaTrade-External-Health-Errors \
  --region us-east-1 \
  --query 'MetricAlarms[].{state:StateValue,actions:AlarmActions}'
```

These checks prove AWS resource configuration only; they do not prove the
SNS email endpoint has been confirmed or that the optional Vector sink is
enabled on the VPS.

When the sanitized incident bridge is enabled, verify its function,
single-invocation concurrency, and managed error alarm separately:

```bash
aws lambda get-function \
  --function-name alphatrade-incident-bridge \
  --region us-east-1 \
  --query 'Configuration.{state:State,lastUpdate:LastUpdateStatus}'
aws lambda get-function-concurrency \
  --function-name alphatrade-incident-bridge \
  --region us-east-1
aws cloudwatch describe-alarms \
  --alarm-names AlphaTrade-Incident-Bridge-Errors \
  --region us-east-1 \
  --query 'MetricAlarms[].{state:StateValue,actions:AlarmActions}'
```

Bridge provisioning remains separate from Production CD and requires current
AWS authentication plus the dedicated GitHub App/SSM setup. The release must
not install AWS credentials on the VPS. Use the explicit smoke test documented
in [AWS monitoring](./AWS_MONITORING.md) to verify create/comment/close without
starting production diagnostics.

## Realtime notification operation

FastAPI owns one dedicated PostgreSQL `LISTEN` connection per application
process. It is separate from the SQLAlchemy request pool, starts and stops with
the FastAPI lifespan, and retries PostgreSQL disconnects with bounded
exponential backoff. A listener outage does not make ordinary HTTP requests
unavailable: authenticated clients continue using the notification REST query,
its 60-second safety refresh, and reconnect refresh.

The production Nginx configuration has focused unbuffered locations for both
`/api/notifications/stream` and `/api/v1/notifications/stream`. Both preserve
the bearer and correlation/request headers, use HTTP/1.1, and allow 540 seconds
between upstream reads/sends. This is longer than the 25-second SSE heartbeat
and the server's JWT-bounded stream lifetime. Verify the effective proxy config
after a release without printing secrets:

```bash
docker exec alphatrade-nginx nginx -t
docker logs --since=10m alphatrade-app 2>&1 \
  | grep -E 'notifications\.listener\.(connected|unavailable)'
```

The listener log is connection-level evidence only. Do not use it as proof that
a particular notification was delivered; verify the authenticated REST state
and the browser stream/reconnect behavior instead. Never add a bearer token to
an SSE URL or log a PostgreSQL `NOTIFY` payload.

## API rate-limit routing

Production and development Nginx apply the existing specialized rate-limit
zones to both canonical `/api/v1/` routes and their supported legacy aliases:
order submission, Super Admin mutations, and Admin uploads. The order and
Super Admin zones use `$mutation_limit_key`, which is empty for safe methods;
the general `api_limit` also applies to these specialized locations so safe
reads retain the API-wide quota. Admin uploads remain keyed by source address.
The `/api/auth/` prefix and exact webhook and notification-stream locations
retain their dedicated routing.
In production every zone is keyed on the visitor address that Nginx restores
from `CF-Connecting-IP` (see
[Production deployment](./PRODUCTION_DEPLOYMENT.md#ports-and-ingress)); without
it all tunnel traffic would share the gateway address and one bucket.
After an Nginx change, validate the running production syntax with
`docker exec alphatrade-nginx nginx -t`; repository checks cover selector-to-zone
mapping for both configurations. After a release that touches this path,
confirm that recent public requests log varied `remote_addr` values rather than
only the Compose gateway, without copying the addresses anywhere:

```bash
docker logs --since=10m alphatrade-nginx 2>/dev/null \
  | grep -o '"remote_addr":"[^"]*"' | sort -u | wc -l
```

## Service and port expectations

| Service                                   | Expected production exposure                                                |
| ----------------------------------------- | --------------------------------------------------------------------------- |
| `alphatrade-nginx`                        | `127.0.0.1:8081→80`, `127.0.0.1:8443→443` TCP and UDP                       |
| `alphatrade-app`                          | No host port; Nginx reaches `app:8000` only on the internal Compose network |
| `alphatrade-grafana`                      | `127.0.0.1:3001→3000`                                                       |
| `alphatrade-loki`                         | `127.0.0.1:3100→3100`                                                       |
| PostgreSQL, auth-service, workers, RustFS | No production host ports                                                    |

The local-development base Compose file publishes FastAPI `8000`, PostgreSQL
`5432`, RustFS `9000/9001`, and Nginx `8080`. The production override removes
the application/data-service bindings and replaces Nginx ingress with the
loopback-only bindings above.

The `certificates` Compose profile publishes host port 80 for Certbot. Do not
activate that profile on this co-hosted VPS while L4L Caddy owns port 80. The
deployed origin-certificate strategy must be maintained without taking L4L's
ports.

## Automatic source rollback

If a failure occurs before activation, the live source remains unchanged.

If a failure occurs after activation, the wrapper automatically:

1. Restores the previous source snapshot with the same protected
   `rsync --delete` exclusions.
2. Rebuilds the previous source.
3. When the Grafana image changed, stops Grafana and restores its verified
   pre-upgrade SQLite/data-volume archive through an isolated staging volume.
   The failed post-upgrade volume is preserved as a separate archive before
   replacement.
4. Reads the live Alembic revision and decides, through
   `scripts/check_migration_safety.py --database-revision --previous-root`, how
   the previous release may start against it:
   - a revision the previous source already contains runs its normal `migrate`
     service;
   - a revision added by the failed release is kept when every added migration
     is `expand` or `compatible_data` and declared previous-release compatible.
     A Compose override replaces the previous `migrate` command with a no-op,
     because the previous source's Alembic cannot locate the newer revision and
     its failure would block every dependent service;
   - any other revision refuses the rollback.
5. Restarts the production stack with observability.
6. Confirms the public API readiness endpoint and the loopback Grafana health
   endpoint.

The deployment job still exits failed so the incident remains visible. Every
rollback step fails explicitly; if the automatic rollback fails, the wrapper
prints `AUTOMATIC ROLLBACK FAILED` with the exact source-backup path for manual
recovery.

Automatic rollback does not:

- create or restore a PostgreSQL dump;
- run an Alembic downgrade;
- reverse an auth-service schema migration;
- restore RustFS objects or Loki/Vector state; or
- prove Admin, Super Admin, JWKS, provider, worker, or Grafana dashboard workflows.

Production migrations must therefore be backward-compatible with the previous
application release, or the release needs a separately approved database
backup and recovery plan.

### Grafana persistent-volume snapshot and restore

Grafana uses its local SQLite database in the `grafana-data` Docker volume. A
Grafana image upgrade must keep a verified database snapshot for the rollback
window: Grafana v13 migrates dashboards and folders to unified storage, and a
previous Grafana version must start from the pre-upgrade database. The official
[Grafana v13.0 upgrade guide](https://grafana.com/docs/grafana/latest/upgrade-guide/upgrade-v13/upgrade-v13.0/)
requires restoring the pre-upgrade database to roll back that migration. The
[Grafana v13.2 guide](https://grafana.com/docs/grafana/latest/upgrade-guide/upgrade-v13/upgrade-v13.2/)
requires stopping Grafana before copying SQLite data to ensure integrity. The
[Grafana v12.0 guide](https://grafana.com/docs/grafana/latest/upgrade-guide/upgrade-v12/upgrade-v12.0/)
warns that SQLite upgrades from v11 rewrite the annotation table and recommends
2–3 times the table size in free space.

Before a Grafana image change, `infra/github-runners/deploy-commit` confirms
that the old and staged Compose configurations use the same named volume,
stops Grafana if it is running, refuses an unexpected live volume writer, and
runs `scripts/grafana-volume-recovery.sh backup` against the resolved volume.
The archive is written under `/opt/ckc/backups/grafana/` with mode 0600 and a
SHA-256 sidecar; the database is checked with SQLite `integrity_check`. A
digest-pinned Python helper is pulled before mutation and performs the archive
work offline. Before writing
the archive, a read-only capacity preflight requires four times the entire
SQLite database size free on the data filesystem and one database size free on
the archive filesystem. Grafana's v12 upgrade rewrites the annotation table;
using the complete database as its upper bound reserves space for the
recommended 3x rewrite margin plus the snapshot. If the preflight or snapshot
fails, the new source is not activated and the previous Grafana service is
restarted. The verified snapshot and recovery helper remain outside the source
rollback tree.

If a release health gate fails after a Grafana image change, automatic rollback first
preserves the failed Grafana volume, restores the pre-upgrade archive through a
temporary Docker volume, verifies SQLite integrity again, then starts the
previous Grafana image. The recovery check also requires Grafana's `/api/health`
endpoint to return HTTP 200. Backups are same-host rollback material, not an
off-host disaster-recovery archive; preserve them until the rollback window is
closed. Do not remove or reattach `ckc_grafana-data` manually.

For manual recovery after the source rollback wrapper reports
`AUTOMATIC ROLLBACK FAILED`, use the exact archive path printed by the deploy
log. Confirm Grafana is stopped; the helper refuses to mutate a volume mounted
by any running container. It keeps a failed-state archive before restoring:

```bash
cd /opt/ckc
docker compose --env-file .env --env-file .release.env -p ckc \
  -f docker-compose.yml -f docker-compose.prod.yml \
  --profile observability stop grafana
bash /opt/ckc/backups/grafana/grafana-volume-recovery.sh restore \
  ckc_grafana-data /opt/ckc/backups/grafana/pre-<release-sha>-<timestamp>-<pid>.tar.gz
docker compose --env-file .env --env-file .release.env -p ckc \
  -f docker-compose.yml -f docker-compose.prod.yml \
  --profile observability up -d --no-build grafana
curl --fail --silent --show-error http://127.0.0.1:3001/api/health
```

Run the isolated upgrade/rollback rehearsal after changing this procedure:

```bash
bun run test:grafana-volume-recovery
```

Before build, the wrapper also requires the staged release to contain the live
Alembic revision. After a rollback that kept a newer schema, fix forward: the
next release must still include that migration, and one that drops it is
refused before activation.

### Migration safety metadata and automatic-CD boundary

`scripts/check_migration_safety.py` enforces the migration policy without
importing or executing migration modules. It parses their literal Alembic graph
and `migration_safety` declarations, recognizes obvious destructive Alembic and
raw-SQL operations, requires a reversible downgrade for automatic-safe changes,
and emits bounded JSON evidence. `bun run check:phase` runs the tree check.

New migrations must declare all fields explicitly, for example:

```python
migration_safety = {
    "revision": "<revision_id>",
    "classification": "expand",
    "previous_release_compatible": True,
    "destructive_operations": [],
    "downgrade_strategy": "reversible",
    "requires_recovery_point": False,
    "recovery_strategy": "automatic",
}
```

An automatic migration may also drop an index that another index already
covers. It lists each such index in the optional `redundant_index_drops` field,
drops it only with a literal `DROP INDEX CONCURRENTLY IF EXISTS <name>`, and
recreates it in the downgrade with
`CREATE INDEX CONCURRENTLY IF NOT EXISTS <name> ON ...`. Any other index drop,
including an undeclared or blocking one, remains destructive. The checker
cannot see the live catalog, so the migration itself must refuse, before
dropping anything, an index that is unique, backs a constraint, or is not a
key prefix of another valid btree index; `057_index_hygiene` is the reference.

`expand` and `compatible_data` are the only automatic classifications. Existing
migration files are immutable: the production wrapper rejects any migration
already present in the deployed source that is changed, removed, or renamed.
The checked-in 001–045 baseline is bootstrapped only when the deployed and
staged migration sets are byte-identical.

A structurally valid `high_risk` declaration must state that the previous
release is incompatible, name the destructive/incompatible operations, require
a Recovery Point, and select `recovery_controlled_release`. That declaration
does not authorize deployment: the automatic wrapper always exits before build
or activation when such a revision is newly staged.

Migration 047 is the current example: it first fails closed if any product has
`stock < reserved_stock`, then adds the matching database check. The product
PATCH, PUT, and bulk writers reject that state before the migration is applied;
the migration never auto-corrects stock or reservations. After the approved
schema change, run the read-only queue-index checker
`PYTHONPATH=backend python3 -m app.platform.database.index_checks` against the
same database. A missing or structurally different queue index is a release
failure, not an instruction to repair indexes automatically.

### Recovery-controlled high-risk release procedure

High-risk migrations cannot use the normal Release Gate → Production CD path.
The automatic deployment wrapper must stop before building or activating a newly
staged high-risk revision. A separately authorized operator release requires the
following evidence before any writer is stopped or schema is changed:

1. The migration checker accepts the declaration, while its automatic-release
   mode proves the release is blocked as high risk.
2. The approved Recovery Point mode is explicitly
   `forward_only_no_database_restore`: it retains a current encrypted database
   archive and off-host media snapshot but does not restore or decrypt them.
   The point must be `verified`, fresh, have both checksums, match the current
   deployed application SHA and pre-change migration head, and pass metadata
   staging/validation in the recovery control plane. Metadata validation is not
   a restore test. The point ID and validation job ID belong in the release
   evidence.
3. The plan binds the exact candidate commit, image IDs, runner source hashes,
   pre-change source, target schema, and a distinct post-schema fallback. The
   schema-058-to-069 profile designates
   `77ad2fc4c3a4927ef4d3f8219cb8c866bdf61fd0` as the post-schema source fallback
   and requires permission registry v4. Relative to this fallback, the
   candidate also changes Buyer order-history pagination so cached results keep
   their page controls enabled during a same-page background refresh, with a
   focused regression test. The fallback may omit that UI-only correction; it
   does not affect migration or database-writer compatibility. The candidate
   also includes the corrected Admin claims API test call needed for its Nginx
   build. These are the only application-source exceptions in the reviewed
   diff; other runtime changes remain blocked. The exact candidate/fallback images must
   complete the disposable rehearsal on the same migrated database before that
   fallback is considered compatible.
4. The schema-058-to-069 rehearsal seeds synthetic pre-existing facts, compares
   their rows and table/column manifests across each migration 059–069, checks
   that existing PostgreSQL sequences do not regress, and then compares the
   low-stock records before and after candidate HTTP and fallback startup. This
   is bounded synthetic evidence; it is not a production-data scan or database
   restore rehearsal.
5. The operator must fence FastAPI, auth-service, every worker and one-off
   writer, host jobs, ingress, PostgreSQL/RustFS and Neon/storage mutation paths;
   verify zero remaining database clients and retain public maintenance. The
   read-only Compose observer is only one input: it cannot prove host-job,
   ingress, or root-operator exclusivity. The operator plan names the decision
   boundary and keeps writers fenced and maintenance enabled on failure.
6. A separately authorized root operator performs migration 059–069, starts
   only the exact candidate or rehearsed schema-069/registry-v4 fallback, and
   verifies the final health state. Database restore, downgrade, automatic
   source rollback, session/invoice invalidation and queue quarantine are not
   part of this approved forward-only plan. If neither application binary is
   healthy, leave maintenance on and writers stopped for a separately approved
   recovery decision.

A PR checkbox, same-host source archive, Neon warm copy, or unverified backup
statement is not Recovery Point evidence.

The 074 rehearsal accepts `--evidence-directory <new-directory>` to retain its
original synthetic 069 plan/receipt/artifact bytes alongside the measured 074
summary. It refuses existing paths, writes private files, and publishes a
checksum manifest only after both artifacts have been flushed. A missing
manifest denotes incomplete evidence. This archive remains non-authorizing;
it is not an activation receipt or a verified production Recovery Point. The
separate `--receipt-directory <new-directory>` option requires a bound review
plan and `--service-domain`. `--storage-image` accepts only an immutable local
fixture image ID when Docker daemons use different image-store identities; it
never selects an existing container or storage volume. The runner emits plan/image-bound isolated outputs only after
migration, preservation, consent/fallback, maintenance, final fixture fencing,
auth/storage initialization and all worker heartbeat checks pass. The output
still does not authorize production operations. The root operator refuses incomplete receipts and independently verifies the
protected continuation, source provenance, fresh Recovery Point and live fence.

For a directly operated release, protected `release-gate.json` may instead carry
`kind: local_exact_candidate`, the exact candidate SHA and source-archive checksum,
a clean-worktree result, completion time, and successful `check:phase` and
`test:ci` command records. Each record binds a private log by SHA-256 under
`input/verification-logs/`. The operator verifies both logs and requires the
source archive to match its prepared candidate. This is an alternative execution
location for the verification; it does not waive tests, receipt validation,
Recovery Point freshness, fencing, or explicit root review.

### Forward-only recovery-controlled operator tooling

The operator-selected mode `forward_only_no_database_restore` preserves current
production data. It does not decrypt or restore historical backups, downgrade
Alembic, or run an older role-only application after the authorization cutover.
A verified pre-change Recovery Point remains a safety asset; metadata validation
is not represented as an executed restore. This mode was explicitly selected
for the October 2026 release. Disaster restoration is a separate, unqualified
incident procedure.

The standalone `scripts/recovery-controlled-release.sh` is separate from
ordinary CD. Its schema-058-to-069 profile is version 3 and requires the exact
candidate CI result, profile-specific input checks, candidate/pre-change/fallback
image binding, the measured synthetic data-preservation rehearsal, protected
evidence, and fresh writer observations before activation. It verifies the
installed operator and rehearsal tool hashes against the reviewed candidate;
example JSON, self-asserted receipts and signatures alone do not prove that a
scenario ran. The old `fad70ddc` application is permitted only while the database
is still exactly schema 058. After a schema change, only the exact plan-bound
fallback that passed the same-schema rehearsal may write. The profile's fallback
SHA is not itself evidence of compatibility; the rehearsal and live gates must
pass for the exact candidate.

Before fencing and again before the Alembic migration, the operator checks the
plan-bound migration image's actual single head and complete revision chain in
a network-isolated container. It also requires the reviewed image working
directory, entrypoint and migration command. The 068/069 rehearsal runners
check their candidate application and migration images against the same profile.
Changing these scripts changes their reviewed hashes and requires a fresh
rehearsal; these checks do not create a recovery profile for schema 072 or 073.

#### Profile 7 for the WhatsApp release from 077 through 079

Leave `WHATSAPP_OWNER_APPROVAL` empty and the pilot allowlist empty. All
four WhatsApp switches must remain false on every writer. The root operator
rejects a pre-existing grant. After independent release verification follow
the [Super Admin commissioning procedure](./WHATSAPP_COMMERCE.md). Existing
settings are encrypted with the deployed runtime key. Preserve that key.
Never include channel credentials in a release plan or rehearsal report.

Use this profile only from deployed source
`22c69f44f0cf54a7e1503d929410282e7c3442ad` at
`077_facebook_publication_history`. The only approved chain passes through
`078_whatsapp_commerce` and ends at `079_whatsapp_completion`. Automatic CD
must continue to reject this change. Never use a 077 or 078 writer after
079 commits. Keep the original source and images for pre-change recovery.
After the change, use the exact qualified candidate or retain the fence.

1. Obtain the successful hosted Release Gate for the candidate SHA. Before
   maintenance, review and stage that exact source, the root operator, policy,
   writer collector, 077-to-079 probe and image runner. Under the standard
   root locks, run the operator's `build` phase with `profile_version: 7`.
   Retain the three pre-change image IDs. Bind all nine candidate IDs from
   the protected build manifest to both candidate and post-schema image sets.
   Verify linux/amd64 and source labels. Stage the pinned PostgreSQL and
   nginx bases before rehearsal. Do not overwrite existing evidence.
2. Obtain a new schema-2 release checkpoint for the observed release and
   schema. Verify the PostgreSQL archive, append-preserving media, size
   verification and media references against the same manifest. Bind the
   protected checkpoint file's SHA-256 and exact timestamps in the plan.
   Keep the 90-minute database and 30-minute media limits. Obtain a validated
   metadata job and record its restore limitation. Renew expired evidence
   with a new plan and receipt. Keep the Neon mirror separately fenced.
3. Run `prepare` and the following command with a private, new output
   directory. Use the same Docker daemon as the protected image build.
   The runner uses temporary synthetic PostgreSQL and media fixtures,
   an internal Docker network and no published ports. After Nginx configuration
   validation the rehearsal waits for its loopback listener only on connection
   refusal. An unexpected HTTP status fails immediately. The storefront, auth
   and catalogue probes must each return 503 at every maintenance checkpoint.

   ```bash
   python3 scripts/recovery-forward-images-077-to-079.py --plan "$PLAN" --output "$NEW_EVIDENCE"
   ```

4. Inspect the five measured outputs. Check the restored 077 rows, pre-change
   failure, direct upgrade to head, staged 078 receipts, constraints, auth
   outage, maintenance responses, disabled-channel restart and advancing
   worker heartbeats. Import the receipt, outputs and exact runner sources
   under root custody, with mode 0600. Run `validate`. Review the protected
   hosted Gate record and exact code, plan and receipt hashes. The review
   action is `RECOVERY_CONTROLLED_RELEASE_077_TO_079`. The rehearsal grants
   no authority and proves no production restore.
5. Only with the explicit forward-only authorization and root review, run
   `activate`. Verify the WhatsApp flags are false and the pilot list empty.
   Keep all existing host, publisher, storage, writer and ingress checks.
   On failure preserve the marker and original snapshot. A fenced 077 can
   resume before migration. A fenced 079 requires a new matching checkpoint,
   `resume_post_schema: true`, the same candidate and images, reviewed
   `RECOVERY_CONTROLLED_RELEASE_079_POST_SCHEMA_RESUME` and `resume`.
   Never resume at 078 or rerun the main upgrade on 079.
6. Verify exact live release and schema, worker heartbeats, health and
   private/public access, restored jobs, retained records and automatic
   marker clearance. Create the post-release checkpoint. Review Neon DDL
   and synchronization separately. Leave WhatsApp delivery disabled pending
   independent channel approval.

#### Profile 6: local rehearsal from schema 077 through 079

Profile 6 binds the reviewed schema chain from `077_facebook_publication_history`
through `078_whatsapp_commerce` to `079_whatsapp_completion`. It is limited
to local verification. The profile declares no post-schema fallback image, and
the operator script retains the high-risk production activation guard.

Run the rehearsal with the repository Python environment and PostgreSQL 18
client/server tools on the command path:

```bash
python3 scripts/recovery-forward-runtime-077-to-079.py
```

The runner creates a disposable socket-only PostgreSQL cluster, restores a
synthetic archive and separate media fixture, then checks preserved receipts,
the exact schema chain and candidate readiness. Record the emitted evidence
with the candidate revision. Before any separately authorized production
release, establish the live schema and qualified source/image identity, obtain
a fresh release-specific Recovery Point, and qualify the host resume and
forward recovery paths. Keep the channel disabled until those checks and
the independent Meta prerequisites pass.

#### Profile 5: schema 076 to 077

Migration `077_facebook_publication_history` is high-risk and incompatible
with the previous application after the schema change. A new profile-5
activation is bound to the currently deployed 076 source and requires an
exact-source Release Gate, the reviewed root operator/rehearsal hashes, and a
fresh schema-2 `release_checkpoint` for that release at schema 076. The point
must include the PostgreSQL archive and media manifest plus passing, ordered
backup and media-reference verification with matching manifest identity. A
routine backup or Neon mirror is not a substitute for this Recovery Point; the
Neon publisher is fenced and remains paused until its DDL is separately
reviewed.

During an active profile-5 continuation, the root build may reuse a prior
root-owned `build-<candidate>/build.json` pre-change image set only if a stopped
076 container's image is missing from the local Docker store. The active marker
must bind that prior candidate, the replacement must descend from it, the
profile and pre-change SHA/service set must match, and the prior protected
source archive checksum must match a newly archived copy of the exact 076
commit. Every reused immutable image ID is inspected again. Any missing,
changed, unrelated, or unverifiable input fails closed; other recovery profiles
never use this fallback. The old application is not started against schema 077.
Root subprocess failures report a bounded operation label, exit code, and
credential-redacted diagnostic without printing full arguments or environment
values.

If a prior activation already committed 077 but failed before the candidate
release became healthy, do not relabel or reuse a 076 point as fresh. Preserve
the original 076 Recovery Point as historical pre-change evidence, and create a
new verified checkpoint of the current database and media at schema 077. The
plan must explicitly set `resume_post_schema: true`; its Recovery Point remains
bound to the unchanged deployed 076 application SHA but its database migration
head is 077. This point protects the data that exists after the committed
migration and does not make the old application compatible with schema 077.
The isolated rehearsal still starts from synthetic schema 076 and verifies the
forward migration independently.

The isolated `scripts/recovery-forward-runtime-076-to-077.py` rehearsal starts
from 076 using the plan-bound immutable migration image, backfills synthetic
legacy publication rows, verifies the exact initial mapping, and checks that
the original rows and append-only attempt audit history survive downgrade and
re-upgrade. It uses no production rows and calls no Meta endpoint. This receipt
does not verify the live writer fence, production maintenance, ingress, or
application readiness; those are checked during root activation.
Alembic command success is determined by its exit status and the final
`alembic current` result; upgrade progress text may be written to stderr. A
failed subprocess reports a bounded operation label, exit code, and sanitized
diagnostic without echoing full arguments or credentials.

There is no old post-077 fallback. The exact reviewed candidate image set is
the only application source that may run after the migration. If it fails its
health checks, public traffic remains in 503 maintenance and every writer
stays fenced for root review. Do not downgrade Alembic, restore the database,
or start the previous 076 binary against 077. Preserve the previous successful
application source as a separate pre-change rollback reference, not as a
post-migration compatible binary. The post-activation release Recovery Point
and standard health/worker checks remain required after activation.

The `resume` phase is a controlled continuation for a failed activation and
reacquires both deployment locks. For a pre-schema retry it requires the
unchanged deployed SHA, original container identities, and database at schema 076. It accepts either an already established fence (loopback listener, stopped
application containers, public HTTP 503, and a fresh writer observation) or an
exact restoration of the saved pre-fence state (container running states and
restart policies plus the full original database listener configuration). For
that exact restored state, the locked activation path re-establishes maintenance
and writer fencing before migration.

For the 076-to-077 release, `resume_post_schema` applies only to profile 5's
guarded `resume` command, with the database already at 077, the original
deployment marker and service inventory intact, the same database container,
all application containers stopped, the PostgreSQL listener restricted to
loopback, and public maintenance returning 503. Normally, every container ID
must still match the original activation snapshot. A narrowly scoped exception
allows only recreated `app`, `auth-service`, `worker`, `worker-media`, or
`worker-maintenance` containers when their service set is unchanged, every
non-database container is stopped with restart disabled, and the same database
identity, schema, 503 response, and fresh exclusive writer-fence check pass.
The root operator records this exact inventory and fence evidence before it
rebinds the marker. Other identity changes, service-set changes, restartable
containers, or a changed database remain blocked for root review. It rejects
an exposed or running old application instead of trying to fence an
incompatible 076 binary. Under the locks it verifies 077, records the
activation-only decision, skips the main Alembic migration, runs only the exact
candidate's auth migration, and starts only the exact Release-Gate-qualified
candidate. It does not downgrade, restore, stamp, or rerun migration 077. A
replacement candidate must descend from the candidate in the preserved pending
marker and must pass the same exact candidate verification, image, fresh
target-schema Recovery Point, and isolated 076-to-077 rehearsal checks.
Resume preserves the original runtime snapshot and archives the superseded
marker before binding the new plan; it never clears a pending marker or starts
application services during preflight. Do not terminate a lock-holding failed
operator or edit its marker by hand. If any precondition differs, retain
maintenance and stop for root review.

A retry with the same plan validates the archived superseded marker before
reusing the container recreation review. The operator still checks the live
inventory and fence again. If the plan or Recovery Point has expired, prepare
fresh evidence through the documented procedure.

Complete the exact-image build, isolated rehearsal, and host-unit inventory
review before the planned maintenance window. Run manually supervised release
or resume commands in a durable root shell with a protected log. An ad hoc
AlphaTrade systemd unit can itself block the host-unit inventory check. Run
the post-activation checkpoint with customer traffic open and monitor the
public storefront and readiness endpoint through completion.

For a recovery tooling release, Production CD retains the running application
when the candidate only changes the standalone operator and its narrowly
allowlisted tests, runbook or CD plumbing. Under the deployment lock, CD
requires the live release to match the candidate's parent. After qualification,
install the reviewed operator separately into the root-owned recovery tooling
directory. The application SHA and the installed operator's source SHA are
separate records.

For a replacement plan, resume also verifies and carries the protected saved
host-unit definitions referenced by the original runtime snapshot. Missing,
modified or conflicting backups stop the continuation before marker rebinding.
The 074 continuation also checks the original protected marker, prepared
record and runtime snapshot against the plan, requires source ancestry, and
rejects changes to migrations through 069. Activation additionally requires the exact-image rehearsal and all live gates.

The 074 activation path additionally compares a bounded count and
SHA-256 digest of ordered product IDs before migration, after Alembic and after
auth migration, while maintenance and the writer fence remain in place. A
mismatch stops before writers resume. This does not establish equality of
product contents or detect deletion followed by reinsertion of the same ID;
it does not replace the other preservation and activation gates.

Host-job fencing skips only uninstantiated systemd template definitions. Every
concrete service, timer, path, or socket instance remains inspected. The Docker
daemon is accepted only when its vendor unit, effective start command, sole
Neon-publisher firewall pre-start guard, protected helper/configuration files,
and pinned helper digest match the reviewed host configuration; other effective
unit properties are checked for application or data access. Unknown host
references fail closed without stopping unrelated services.

Ordinary CD and the root operator share `/run/lock/alphatrade-deploy.lock`; the
automatic high-risk migration block is unchanged. The read-only
`scripts/recovery_writer_fence.py` checks the exact Compose project, unknown
services, foreign network peers and database clients. This observation alone is
not authorization to activate and does not prove host-job or ingress fencing.
Published PostgreSQL/Neon access and RustFS mutation paths also need explicit
fencing. Preserve unrelated projects, including `l4l`.

**Qualification is not complete until current evidence says otherwise:** exact
candidate and fallback source/image builds, successful hosted Release Gate on
the exact candidate, complete disposable migration/fallback rehearsal, staged
verified Recovery Point, fresh Neon mirror state, and proof for every writer,
host-job and ingress boundary. The release plan must keep old source rollback,
Recovery Point evidence and forward-only schema compatibility as separate facts.
Synthetic writer-observation probes and unit tests are supporting evidence, not
a completed production cutover. This forward-only release does not restore a
database or apply restore-only session/invoice invalidation or queue quarantine.

Recovery Point metadata records are operational evidence. Successful point
creation preserves all existing verified, incomplete, malformed, and otherwise
unverified records; database and media artifact retention remains independent.

`scripts/neon_mirror_schema_forward.py` emits reviewed schema-only DDL for a
mirror at 057 or 058 advancing to 060. It never connects, applies SQL, seeds
replicated tables, stamps revisions or approves drift. The operator must rehearse
the DDL, fence source writers, preserve the existing replication slot, expand the
explicit publication for the five new tables, complete their initial copy, and
verify all published data and reviewed schema differences before approving new
catalog fingerprints. Keep the original dump checksum as import provenance.
Normal hourly cycles cannot initialize unready subscription tables. Resume the
previous mirror schedule only after a successful bounded cycle and health check.

The current `auth:migrate` cutover is ordered and fail-closed. Its first pass
locks an existing `auth_accounts` table, inventories the credential-only
provider data, rejects duplicates or unexpected providers, and backfills the
legacy `local:credential` issuer and linked-user account ID atomically. The
version-matched 1.7 `auth` CLI reconciles the schema, then the same backfill
runs again so a fresh database receives the application-owned issuer column
after the CLI creates `auth_accounts`. The issuer column stays nullable because
Better Auth 1.7.3 and later no longer write it; a database default preserves
the value used by repository-owned credential lookups. The migration drops the
temporary issuer/account-ID unique index from 1.7.0-1.7.2 and keeps Better Auth's
provider/account identity. The Super Admin helper runs last. Retain a
restorable PostgreSQL backup through the rollback window because the source
rollback wrapper intentionally does not reverse this schema change.

## Manual source recovery

Use this only when the wrapper reports that automatic rollback failed. Set the
failed release SHA explicitly, verify the archive exists, and reuse the same
protected exclusions:

```bash
cd /opt/ckc
: "${FAILED_SHA:?set the failed 40-character release SHA}"
ROLLBACK_ARCHIVE="deploy-backups/pre-${FAILED_SHA}.tar.gz"
test -s "$ROLLBACK_ARCHIVE"
ROLLBACK_DIR="$(mktemp -d /opt/ckc/deploy-backups/manual.XXXXXX)"
tar -xzf "$ROLLBACK_ARCHIVE" -C "$ROLLBACK_DIR"
rsync -a --delete \
  --exclude='.env' --exclude='deploy-backups/' --exclude='backups/' \
  --exclude='nginx/ssl/' --exclude='nginx/acme/' --exclude='nginx/cache/' \
  --exclude='nginx/letsencrypt/' --exclude='db-data/' --exclude='rustfs-data/' \
  "$ROLLBACK_DIR/" /opt/ckc/
"${COMPOSE[@]}" build
"${COMPOSE[@]}" --profile observability up -d --no-build
```

Then repeat all post-release checks. Preserve the failed archive and logs until
the incident is closed.

## PostgreSQL backup and restore

Automated CD does not create a database dump. For an approved migration or
database-risk release, create and copy an off-host dump before pushing:

```bash
cd /opt/ckc
mkdir -p backups
BACKUP_FILE="backups/alphatrade-$(date -u +%Y%m%d-%H%M%S).dump"
"${COMPOSE[@]}" exec -T db pg_dump \
  -U alphatrade -d alphatrade -Fc > "$BACKUP_FILE"
test -s "$BACKUP_FILE"
chmod 600 "$BACKUP_FILE"
```

Do not treat the same-host file as sufficient recovery. Transfer it to the
approved encrypted off-host store and verify a restore separately.

Restore is an incident operation. Preserve existing products and related
catalog data. Do not run an in-place `pg_restore --clean` against the existing
application database: an older archive can overwrite or remove products added
after that archive was created. Stage a restore in an isolated database, compare
and reconcile its catalog against the current catalog, and verify product and
media references before any separately authorized cutover. Stop and fence every
writer before a cutover. A product-preserving cutover procedure has not yet been
qualified, so staging a restore alone does not authorize replacing live data.

Before restarting writers or reopening traffic, the approved promotion privacy
policy requires clearing all restored promotion-consent and attribution records,
including withdrawal fences, from the restored copy. Buyers must opt in again
and historical promotion totals are lost; other business data must be preserved.
No qualified, tested procedure for this purge exists yet. Keep writers fenced
and traffic closed until that procedure and its verification are available and
the incident's remaining recovery gates are satisfied. The procedure must also
invalidate pre-restore promotion proofs: deleting the rows alone can make an old
proof match an empty restored state. A local synthetic test rotated the candidate's
non-identifying proof generation atomically with that purge, but provides no
operator procedure or isolation proof for a restored copy. Reconcile restored
authentication sessions as well: a session revoked after the backup could
otherwise reappear. This policy authorizes no restore now.

After the recovery gates pass, re-run migration, readiness, authentication,
order, invoice, worker, and provider smoke checks before reopening the incident.

`bun run test:operational` is an isolated test-data restore drill. It validates
the PostgreSQL records and, when the test RustFS service is available, the
original/optimized media objects and their database references. It does not
validate a production dump, the Neon target, or SharePoint credentials.

Browser release checks use Playwright's full Chromium headless channel rather
than the separate headless shell, which has an intermittent native new-tab
[regression](https://github.com/microsoft/playwright/issues/42142). Firefox and
WebKit remain unchanged; no-retry stability and flaky-test rejection still apply.

## Neon mirror and object-storage recovery

The scheduled hourly query mirror uses `scripts/neon-mirror.py` and the
incremental mirror procedure (`scripts/neon-mirror.py`).
Its schema and WAL checks fail closed. Do not run the legacy full-mirror script
to repair an unhealthy incremental mirror: it replaces target data and needs a
separately reviewed destructive operation. Review both endpoint catalogs and
replication state before selecting a data-preserving repair.

`scripts/backup-to-neon.sh` streams a destructive full logical mirror to a Neon
target. It is not a retained point-in-time backup. The pipeline is now
fail-closed with Bash strict mode, `pipefail`, and target `ON_ERROR_STOP=1`.
Use `scripts/backup-postgres-archive.sh` for encrypted historical custom-format
archives and independently verify every restore. The archive job uploads the
ciphertext and checksum separately, compares the off-host ciphertext SHA-256,
and publishes its success report only after both uploads and verification
succeed. It records the Alembic revision read directly from the live database
before and after `pg_dump`, and refuses to publish backup status if the revision
is absent, malformed, or changes while the archive is produced. Plaintext dumps
are removed on success or failure.

Production media uses `scripts/backup-rustfs-to-sharepoint.sh`: a 15-minute
recent `rclone copy` with `--max-age 48h --no-traverse` and a nightly full
reconciliation. It backs up both the public `products` bucket and the private
`FEEDBACK_STORAGE_BUCKET` artifact bucket through separate
`RCLONE_SOURCE`/`RCLONE_DEST` and `RCLONE_FEEDBACK_SOURCE`/
`RCLONE_FEEDBACK_DEST` settings, plus `RCLONE_CLAIMS_SOURCE`/`RCLONE_CLAIMS_DEST`
for the private `claims-private` bucket. Configure these before activating the updated backup
scripts; missing claims configuration fails closed.
Shell configuration values are passed explicitly to the manifest helper, so
`RCLONE_CONFIG` and `RCLONE_DEST` do not need `export` declarations in the file.
Both recent and full copies regenerate the recursive product-destination
manifest after copying and atomically publish its SHA-256 and object count with
the success report. A failed listing or invalid manifest leaves the preceding
success report intact. `scripts/check-backup-health.py` rejects missing or
malformed manifest metadata, and `scripts/record-recovery-point.py` accepts only
64-character lowercase SHA-256 values for the database archive and media
manifest. The manifest is metadata evidence; the separate one-way size/download
verification remains required and metadata staging is not a restore test.
Media-reference checks use `RUSTFS_PUBLIC_URL` to distinguish CDN roots (whose
proxy adds the bucket) from direct bucket-prefixed storage URLs.
Set `RUSTFS_CONTAINER=alphatrade-rustfs` in that environment to resolve the current
`ckc_default` address for the `rustfs` rclone remote on every backup and verification
run. The scripts are executable for direct systemd invocation and fail closed
when the configured container has no address. Routine `sync` is prohibited so
destination-only historical objects survive source deletion. Install the
systemd jobs with `sudo /opt/ckc/scripts/install-backup-services.sh`. This
enables 15-minute media copies, nightly reconciliation, hourly encrypted
PostgreSQL archives, nightly backup verification, and 15-minute backup-health
checks. Configure root-only `/etc/ckc-backup.env` and `rclone.conf`; then run
the archive and verification services once to seed fresh reports:

```bash
sudo systemctl start alphatrade-postgres-archive.service
sudo systemctl start alphatrade-backup-verify.service
```

`BACKUP_LOCK_FILE` is reserved for media backup jobs. The PostgreSQL archive
uses its own `POSTGRES_BACKUP_LOCK_FILE` (default
`/run/lock/alphatrade-db-backup.lock`) so concurrent media copies do not skip
database archives.

The reference check runs inside the app container so it uses the database and
RustFS runtime credentials without duplicating them in the host backup
environment. SharePoint version history and tenant provisioning remain
operator-owned. RustFS `1.0.0-beta.12` is pinned by repository digest in
`docker-compose.yml` and `docker-compose.test.yml`, and
[Production configuration](./PRODUCTION_DEPLOYMENT.md) is the document that
records the pinned identity; release evidence must confirm that exact image
identity until an intentional, separately validated update changes the
repository pin.

## Secrets and persistent files

Production `.env` must remain root-owned, mode `0600`, outside Git and outside
release archives. The validator requires non-placeholder values for:

- `DB_PASSWORD`;
- `BETTER_AUTH_SECRET`;
- `INTERNAL_MAIL_TOKEN`;
- `INTERNAL_AUTH_ADMIN_TOKEN`;
- `INVOICE_SIGNING_SECRET` of at least 32 characters;
- `BASE_DOMAIN`;
- `AUTH_JWT_ISSUER`; and
- `AUTH_TRUSTED_ORIGINS`.

Provider requirements are conditional:

-`MAIL_PROVIDER=usesend` requires `USESEND_API_KEY`, an HTTPS `USESEND_API_BASE_URL`, a valid
`USESEND_FROM` mailbox or alias, and a dedicated `USESEND_WEBHOOK_SECRET` of at least 32
characters. Configure the same secret on the useSend webhook without printing or committing it.
Mail transaction retention is worker-owned and uses `MAIL_TRANSACTION_RETENTION_DAYS` (30–730,
default 180), `MAIL_TRANSACTION_CLEANUP_INTERVAL_SECONDS`,
`MAIL_TRANSACTION_CLEANUP_BATCH_SIZE`, and `MAIL_TRANSACTION_CLEANUP_MAX_BATCHES_PER_CYCLE`;
each bounded SQL batch commits independently.

The remaining provider requirements — `MAIL_FALLBACK_PROVIDER=resend`,
`MAIL_PROVIDER=resend`, `MAIL_PROVIDER=smtp`, the SMTP fallback credential rule
and the production TLS verification policy — are owned by the
[Production configuration reference](./PRODUCTION_DEPLOYMENT.md#mail); this
runbook does not restate them.

- `SMS_PROVIDER=textlk` requires its token and sender ID.
- `OTP_TRACE_ENABLED` is forbidden in production.

The release synchronizer preserves `.env`, `.release.env` through the staged
release, backups, certificate material, caches, and local data paths. Never add
secret values to `.release.env`; it is release metadata only.

## Release evidence

Record without secrets:

- exact CI workflow and release SHA;
- local gate results and whether the operational restore drill was required;
- `.deployed-commit` before and after;
- source backup path and automatic rollback result;
- migration head before and after;
- automated and manual health results;
- worker status and restart count;
- PostgreSQL, RustFS, Loki, Vector, and Grafana state;
- L4L identity snapshot before and after; and
- whether a separate database and RustFS recovery artifact existed.

Never claim deployment success from a source push alone. The exact deployed
commit, health gates, migration, worker, and non-interference evidence must all
agree.

## Facebook publication recovery

Publishing attempts are account-scoped, durable audit records. Use the Admin
Marketing Hub history or the authorized
`GET /api/v1/admin/facebook/publications?limit=25&offset=0` route. Retain the
sanitized `correlationId` when escalating; never include Page tokens, OAuth
credentials, raw provider responses, or private customer data in incident notes.

- **Publishing:** refresh history to read the current result. The server turns a
  dispatch still marked `publishing` after two minutes into
  **Publication unconfirmed**. A browser refresh or operation replay does not
  send another provider request.
- **Published:** treat the attempt as verified only when a provider post ID was
  persisted. Open the returned Facebook link to inspect the Page result.
- **Publication unconfirmed:** keep the attempt blocked. An authorized Admin
  should open the connected Page and check directly. A missing post in the
  recent-post list is not proof that publication failed. AlphaTrade does not
  currently use a reliable Meta lookup to reconcile an ambiguous response, and
  a manual observation does not rewrite the durable attempt record.
- **Not published:** retry only when the server marks the latest attempt
  `retryable`. The user must refresh the Page connection when requested, wait
  out the rate-limit delay, review a new preview of the current saved revision,
  and explicitly confirm. The system records the retry as a separate audited
  attempt; it never replaces the prior failure. History exposes the finite
  `retryAvailability` state and, during the existing rate-limit delay,
  `retryAvailableAt` derived from the attempt timestamp. Refreshing at that time
  only rechecks eligibility; it never starts a publish.
- **Media or non-retryable rejection:** review the image and saved promotion
  revision, then create a corrected revision through the normal workflow.
  Do not edit the publication receipt or force a retry.

### Facebook connection diagnostics

Keep the runtime encryption key stable across hosts and releases. Preserve the
existing Page connection table, including its ciphertext, on restore. Configure
the same Facebook app ID, secret and Graph version for the API and maintenance
worker. Use Super Admin → System settings → Facebook Page connections to inspect
the last check, last successful verification and separate token and data-access
deadlines. Check now uses the existing authorized Admin check. After a confirmed
revocation or lost grant, open Marketing Hub from that panel, choose the same
Page, and explicitly authorize it again. Investigate local encryption and app
configuration before replacing a working Page credential.

Meta's [long-lived Page token flow](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived/)
has no periodic server refresh grant for a saved Page token. Each authorized
connection exchanges the short-lived User token and discovers the Page token
again. No User token is retained. The worker never renews browser sessions.
Avoid outbound URL logging and TLS interception on Graph requests. The
[debug endpoint](https://developers.facebook.com/docs/graph-api/reference/debug_token/)
requires a sensitive input parameter. Leave HTTP diagnostics disabled. Never
paste tokens into a browser or ticket. A successful check cannot prove App
Review, Live mode or future publishing permission.

For the local Marketing Hub candidate, an unconfirmed OAuth completion
returns the operator to the Page connection view. Check the current authorized
Page list before starting another connection. Returning to a saved draft does
not schedule or submit a publication.

Migration `077_facebook_publication_history` adds a separate attempt ledger and
intentionally retains it on Alembic downgrade. The previous single-row
Page/revision publication remains the active-intent lock. This migration is
high-risk and recovery-controlled because a source rollback must not erase the
attempt audit. Never drop or manually rewrite this ledger during rollback.
An older application may not display the ledger; keep the schema and records,
and use the normal qualified forward release path to restore the history UI.

## Scheduled offer release boundary

Migration `052_product_scheduled_offers` is additive but declares incompatible
pricing semantics with the previous application. Use the existing recovery
controlled release process; the automatic-release block must remain intact.
Deploy the catalog, checkout and frontend changes as one integrated release.
Before rolling back application code, stop offer edits and resolve active or
future windows explicitly. Downgrade retains schedule data and constraints;
never drop populated offer columns to bypass a gate. Local feature tests do
not establish deployment or runtime readiness.

Retained constraints can reject an old application's price edits on products
with any persisted schedule, including expired windows. Keep catalog writes
paused during rollback until compatible code returns or an approved
data-preserving recovery strategy is selected.

## Product price-unit release boundary

Migration `053_product_price_unit` adds `products.price_unit` with a constant
`each` default and a nullable `order_items.price_unit` snapshot. Existing
product numeric prices, comparison/offer prices, pack text, stock, reservations,
and ordering limits are preserved. Historical order-line units stay unknown
(`NULL`). The migration downgrade intentionally retains columns, constraints,
and values for application rollback. It is declared `high_risk` because an
older application cannot represent non-Each price semantics after Admins start
using them. The automatic Release Gate/CD path must block it; use the
Recovery-Point-controlled release procedure above. Application rollback needs
an explicitly approved plan that preserves or converts every non-Each price
basis; retaining the columns alone does not make old code compatible.

Migration `054_expand_price_units` widens the product and order-item checks to `40pc` and `60pc`
without changing the `each` default or rewriting any rows. It is also `high_risk`: code from
revision 053 rejects these tokens, so the automatic Release Gate/CD path must block it. Its
downgrade first checks both tables and refuses to narrow the constraints while any product or
order item stores `40pc` or `60pc`. Preflight and post-change comparisons must include product
and order-item unit distributions, historical `NULL` snapshots, and unchanged price/stock
totals.

Migration `055_configurable_selling_units` adds configurable product unit types,
piece counts, optional custom names, and nullable order-line composition
snapshots. It backfills only product counts from the existing unit token; it
does not rewrite prices, stock, offers, pack text, quantities, or historical
order composition. Its downgrade refuses any unsupported unit/count/custom
label data and retains the added columns and values. It is `high_risk` and
recovery-controlled because the previous application cannot interpret the new
unit types or composition. Production migration and activation remain blocked
until the required Recovery Point and tested writer-fencing/rollback evidence
are verified.

Before an owner-approved production release, perform a read-only preflight of
the deployed SHA and migration head, product and order-item price-unit distributions (including archived products and historical `NULL` snapshots), counts and `pack` patterns, and
backup freshness/restore evidence. These facts are not available from local
repository checks. If the controlled sequence includes migration 053, verify its initial `each`
default before enabling unit edits. For migration 054, compare the before/after unit
distributions and product row counts; verify numeric price/stock invariants and historical order
snapshots without resetting stored units. Do not run a separate
production `UPDATE`; the Alembic migration owns the backfill. No production
preflight or migration execution is represented by this branch's local work.

### Isolated proxy-boundary verification

Before releasing proxy-trust changes, build the existing backend runtime and run
`python3 scripts/verify-proxy-boundary.py`. The script uses disposable Docker
networks, Nginx and PostgreSQL, and the real audit writer. It verifies independent
visitor rate buckets, persisted audit IPs and rejection of spoofed headers from
untrusted peers. It reserves `172.31.254.0/29` temporarily and removes all its
containers and networks afterward. Build command:

```bash
docker build --target runtime -f backend/Dockerfile -t atc-proxy-verification-backend .
```

This is a backend/proxy integration check; it does not exercise browser login or
perform load tests against production.

## Progressive Web App delivery and recovery

Each portal serves its own `/sw.js`, `/manifest.webmanifest` and icons. The
Nginx static snippets use exact file handling, `no-store` for the worker, and revalidation for
the manifest; missing worker/manifest variants return 404. The worker uses
`no-store` because CDN Browser Cache TTL settings can override a zero max-age.
Verify its public response after deployment, as well as the origin response. API locations retain
precedence. Workbox is inlined into the worker, with no runtime API/media caches.
The bundle gate validates emitted precaches and icons. Run `bun run test:pwa`
for isolated two-version production builds, offline/upgrade/rollback and worker
removal checks. The disposable all/blocking E2E container runs this suite before
its ordinary journeys; navigation and quarantine suites remain focused.

Retain the last successful application release and its static artifacts. After
an application rollback, serve its matching worker at the same `/sw.js` path;
clients discover it as an update and use the same safe activation flow. Active
windows retain their current worker until safe activation or all windows close.
Never delete the worker URL as a removal strategy. For an explicitly authorized
emergency decommission, build all affected portal assets with
`PWA_SELF_DESTROY=true` (or Nginx Docker build argument
`--build-arg PWA_SELF_DESTROY=true`); the pinned plugin emits a same-path worker that
unregisters and clears its origin caches. This path is exercised only in isolated
tests by default and requires separate production authorization because it can
reload clients. Restore ordinary builds with that variable unset. No database
change or data restore is involved in this feature.

Native install and standalone behavior must also be checked on physical Android
and iOS devices and supported desktop browsers. The automated Chromium suite
does not establish OS installation or all browser behavior. Install UI is
optional; unsupported or blocked workers leave the ordinary online site usable.

For a rollback to a release from before PWA support, its image has no worker.
Retain the generated emergency-removal `sw.js` alongside the rollback artifact
and serve it at `/sw.js` in each previous portal root (an image overlay or
read-only bind mount). Keep that file reachable for returning installed clients;
removing it immediately can strand old workers. The old application's normal
static route serves this real JS file without a SPA fallback. The isolated
removal fixture disables registration in its rebuilt app and verifies that the
worker unregisters, clears caches, and stays unregistered after another reload.
This proves the recovery mechanism, not an actual production rollback.

## Group 2 activation boundary

Repository head 060 is high risk, requires a verified Recovery Point, and marks
previous-release compatibility false. [Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md)
owns the Group 2 handoff: drain incompatible old order writers, align registry v2
Python/SQL/clients, validate restrictive policy and historical-data preservation,
and deliberately assign new capabilities only after compatible activation. Source
rollback must honor new permissions and preserve adjustment/target history; a
schema connection alone proves nothing about that compatibility. Local Group 2
work is not production approval or evidence of any deployed migration.

Local inventory ledger cutover boundary (T009): migration 063 now declares
previous_release_compatible=false and recovery-controlled forward-only recovery.
Its columns default legacy products/orders to uninitialized/zero effect while
preserving counters, reservation-owner flags and historical snapshots. A successful
schema upgrade is not activation: the posting primitive and opening tool are now
locally tested, while all order/catalog writer conversions, remaining archive guards
and whole-wave acceptance must land before any separately authorized release. Do not roll back initialized ledger
stock to a counter-only binary or treat the historical T006-only rollback rehearsal
as proof that the completed 063 is downgrade-safe. No production action is authorized.

Local staged opening workflow (T011; **not authorized for production execution**):
run `PYTHONPATH=backend python3 scripts/initialize_inventory_ledger.py` against an
explicitly configured isolated database to print a consistent read-only JSON plan.
Protect any saved plan as operational data. The plan contains IDs/quantities/unit
basis, its database/schema identity, exceptions and a review hash; no connection
string, credential or customer name is printed. Unknown active-line unit basis,
reserved-count mismatch, terminal reservation owners or pre-existing partial
balances block opening. There is no automatic repair or physical-bin inference.

Explicit apply syntax is `PYTHONPATH=backend python3 scripts/initialize_inventory_ledger.py --apply --plan-file <reviewed-plan.json> --expected-plan-hash <reviewed-hash> --writer-drain-confirmed`.
The flag is an operator assertion after **external** writer fencing; it does not
perform or prove the required Recovery Point, writer drain or compatible recovery.
Only use that path after the complete writer wave and separately authorized release
controls are verified. This implementation has been exercised only in disposable
local PostgreSQL. It never enables inventory or restarts any service.

The local candidate additionally supports `--reconcile --plan-file <reviewed-plan.json>
--expected-plan-hash <reviewed-hash>`. It reads a consistent database snapshot and
compares the original plan, product scope, balances, reservation allocations and
opening command identities. Its `writer_fence: not_checked` result deliberately
does not prove a production fence or authorize enabling inventory. Reconciliation
must run under a separately established and continuously verified fence; a
successful read on its own cannot exclude concurrent or later writers.
The backend runtime image includes the opening tool and checks its `--help`
entrypoint during the image build; the test stage inherits the same tool.

The local root-operator candidate also has an `inventory-preflight` observation.
It reads `/var/lib/ckc-recovery/input/inventory-activation.json` and the protected
`inventory-opening.json`; it compares the reviewed plan hash, database identity,
deployed release and fresh Recovery Point against current observations without
creating the pending marker or stopping services. It requires an explicit
disabled `enable_inventory` row, since activation updates that row rather than
creating it. Recovery Point freshness uses
the existing release validator, including each component report's age and its
ordering relative to the record. Its `preflight_incomplete`
result is not activation authority: compatible fallback and restore evidence,
exclusive locks, and an effective writer fence remain separate requirements.
The local operator also distinguishes inventory-opening markers from historical
schema-migration markers and includes ordered, immutable, operation-bound
checkpoint storage. A checkpoint is retained evidence, not proof that a fence
still exists; every continuation must re-establish the live fence. The inventory
coordinator now verifies a separately captured qualification bundle before any
fence operation; no positive host rehearsal bundle has been produced, so this
check currently rejects activation.
Local operator helpers now re-observe the marker, host-job scope and masks,
maintenance response, mirror, database listener and identity, and writer
collector before and after the immutable-image opening command. The local enable
helper re-runs reconciliation and atomically records a plan-bound audit event with
the setting change; replay requires the same audit evidence. These helpers do not
provide a production entrypoint or prove interruption-safe service restoration.
The local stage-plan helper binds private copies of the manifest and opening plan
to the operation; continuation reads those copies and rejects changed identities
or hashes instead of re-reading a mutable input. This helper is not an activation
entrypoint. A process kill or host restart during service restoration still needs
an independently enforced and rehearsed fencing procedure.
The local `inventory-prepare` command holds both operator and deployment locks,
repeats the read-only preflight, and stages the approved plan and exact Git source.
It checks the archived and extracted source against the deployed commit on retry,
does not create an activation marker, and does not authorize activation.
The candidate `inventory-emergency-refence` command holds those locks, checks the
pending inventory operation and original container identities, then attempts the
existing maintenance and writer fence while retaining the marker. It is a no-op
without a marker and refuses changed identities. It recognizes at most one
interrupted opening container only when its operation label, exact image,
database namespace and command match the protected operation. A local candidate
systemd unit invokes that refence command after the supervised activation exits;
the operator accepts only the exact reviewed unit and its own systemd main PID.
The unit is not installed or qualified for production. Boot-time recovery and an
end-to-end host-level interruption rehearsal remain incomplete.
The candidate `inventory-resume-preflight` reads the pending inventory marker and
its operation-bound stage, compares the deployed release, database cluster and
original container identities, and reports `refencing_required`. It performs no
refencing or activation and cannot establish that the saved fence is still live.
The local coordinator helper connects the existing deployment and operator locks,
host fence and opening sequence, with failures retaining maintenance. Its
qualification verifier binds the staged manifest and opening plan, Recovery Point,
operator/tool/systemd hashes, Docker/systemd/OS profile, all fifteen required
scenario logs, and a separate reviewer record. The verifier records the exact
report/review hashes once and requires the same evidence on resume. It checks the
active supervised systemd unit before fencing. The candidate supervised commands
are not installed or qualified for production and must not be used for activation.
The 6 November development-environment observation was Docker 29.1.3/API 1.52,
with no running LXD/Incus service, QEMU, or systemd-nspawn. On 7 November, an
isolated LXD project became available and a disposable Ubuntu 24.04 VM was used
for limited synthetic host-capability checks using Docker 29.7.1/API
1.55. Those checks exercised systemd child termination, synthetic PostgreSQL
interruption/rollback and restore, Docker restart, guest reboot recovery, and the
normal-CD prepared-plan/active-marker guard. They did not install or exercise the
candidate inventory operator/systemd unit, the compatible fallback release, or
the complete fifteen-scenario contract; they are not production qualification
evidence. The shared VM's unrelated Docker projects and production VPS were not
used for destructive rehearsal.

### Inventory qualification evidence contract

For a disposable host-equivalent rehearsal, install the exact candidate operator,
release-plan validator, writer-fence collector, opening tool and reviewed systemd
template. Capture the evidence under the operation's protected stage:

```text
/var/lib/ckc-recovery/inventory-<operation-sha256>/qualification/
  report.json                  root:root 0600
  review.json                  root:root 0600
  artifacts/                   root:root 0700
    <artifact-sha256>.log      root:root 0600
```

Both directories must be mode 0700. The version-1 report must bind the exact
operation/opening plan, deployed and fallback SHAs, schema/database/system ID,
Recovery Point ID and metadata hash, current operator/tool hashes, host profile,
executor identity, completion time, and these ordered scenarios: systemd
supervision; Docker writer fencing; unknown host-writer rejection; lock
contention; process termination; interrupted opening; resume; Recovery Point
restore; compatible fallback restore; database recovery; service restart;
service restoration; host reboot recovery; normal CD with a prepared plan; normal
CD with an active marker. Each
scenario needs exit code zero, `passed`, and a private log whose SHA-256 matches
its report entry. The report is rejected after 30 days or when the current host,
operator, tools, Recovery Point or staged plan differs. The Recovery Point must
also be fresh at rehearsal completion and, for a new start, at activation time.

The review record must bind the raw report SHA-256 and operation SHA-256, name
the same executor and a distinct reviewer, and be timestamped after the report.
Existing root-owned custody is the trust root; hashes bind artifacts and code but
do not prove that a rehearsal ran or authenticate a human. No signing key or
production proof was created. The reviewer record must come from a genuinely
independent review process; identity authenticity remains an external governance
check. Unit-test fixtures exercise only verifier behavior and are not qualification
evidence. Normal CD remains independent: a prepared plan has no activation marker;
the existing deployment guard still rejects an actual pending marker.
Host-job observation permits a release-checkpoint transient only when its name
matches the bounded checkpoint pattern, it is transient and inactive or failed,
and it has no queued job or systemd triggers. Active, linked, persistent or
unrecognized units continue to block fencing; observation does not reset them.
For inventory operations the fence now disables automatic restart on the saved
database container as well as the other saved containers, verifies that the
entire saved cohort remains restart-disabled, and restores the database's original
policy last after service checks and observed host-job restoration checks. The
intermediate `verified` checkpoint records that sequence but is not completion,
marker clearance, or a boot guard. A local candidate can recover a stopped database by
checking the saved scope, detaching it from its bridge, starting it without network
or published ports, restricting PostgreSQL to loopback, and reconnecting the saved
bridge. The operation accepts only the tested Docker Engine 29.7.1 / API 1.55;
unsupported versions or changed topology fail closed. This is not yet qualified
for production or a complete host reboot.
After restoring policies, the candidate rechecks the exact container identities,
running states and restart policies, plus host-job states, worker heartbeats and
public readiness before recording `restored` and clearing the marker.
Before fencing, the local candidate also records the database's single reviewed
Compose bridge identity, address and aliases; unsupported network topologies fail
before the marker and fence. Recording these values does not authorize detaching,
restarting or reconnecting the production database.

Plan reads use batches of 100 products. Apply preflights the whole reviewed plan,
including previously committed openings and their receipts before any new writes,
then rechecks each product under policy/UUID/order/location/product locks and commits
one product before acquiring another product's earlier locks. Successful products
remain durable if a later product fails; keep writers fenced, inspect a fresh plan
and resume with the original reviewed plan/UUIDs when appropriate. Do not resume an
old counter-only binary against any initialized product. Original opening receipts
remain readable even after legitimate later order-line deletion. Application source
rollback remains distinct from a database/media Recovery Point.

Opening-plan target hardening (locally verified with T013): format 2 binds the
PostgreSQL `system_identifier` from `pg_catalog.pg_control_system()`, database name
and Alembic revision into the reviewed hash. Apply rechecks all three before any
opening write; regenerate and review older plans rather than reusing format 1.
Unavailable cluster identity fails closed as OPENING_TARGET_IDENTITY_UNAVAILABLE.
Tests hold database name/revision/rows constant while changing the reported cluster
identifier and prove PLAN_DATABASE_MISMATCH with no writes; an injected SQL identity
read failure also produces no opening. A rolled-back local PostgreSQL 18 probe
confirmed an unprivileged role can read this identifier without a grant. The actual
production operator role/connection remains unverified; no production database was
contacted and no grant was added. A physical clone can retain its source cluster
identifier, so operators must still independently verify the intended connection;
this binding is not a universal clone or endpoint attestation. Reviewed identity is
separate from a Recovery Point, writer fencing and compatible recovery. None of
those whole-wave release gates is waived, and no production apply is authorized.

T013 locally converts order release, dispatch, reapproval and reduction/removal to
allocation-backed commands. Policy, stable per-order scope and effect UUID fences
precede order rows; expiry uses nonblocking scopes, SKIP LOCKED row rechecks and
whole-batch location/product/balance/allocation preparation. Session markers expire
with the transaction. These controls were exercised in disposable PostgreSQL,
including a real cross-warehouse receipt/expiry lock wait. T014 now adds receipt,
free-transfer and owned-picking HTTP writers with isolated PostgreSQL acceptance.
Catalog conversion and later quantity/count/return/UI acceptance are still pending;
keep the partial wave inactive until the complete writer/recovery gates pass.

T015 local catalog boundary: application composition must register the inventory
preparer, post-insert initializer and empty-unit validator together. Missing required
callbacks fail closed; there is no counter-only fallback. Preparation takes private
operation IDs and virtual location ancestry before catalog locks, including mixed
imports. All product/opening/audit effects share one commit. This does not run the
legacy opening CLI, enable tracking or qualify a production cutover. Availability,
read/UI, count/return/pricing and whole-wave recovery gates remain pending; never
resume an older counter-only binary against these initialized products.

Local T019 migration note: 064_inventory_workflows adds proposal-only persistence
and nullable legacy adjustment metadata; it preserves facts on application rollback
and has an idempotent re-upgrade. This is compatible with the immediately preceding
063 application and does not authorize releasing the incomplete inventory wave or
relax the still-pending high-risk 063 writer cutover/Recovery Point controls. No
production migration or proposal has been run as part of local verification.

Migration 065 is additive physical-return storage with explicit append-only evidence
and relational/quantity guards. Its downgrade executes SELECT 1, preserving schema
and facts for application rollback; idempotent re-upgrade is tested. This is not a
true schema rollback, a prior-binary test or production Recovery Point evidence.
The earlier high-risk inventory/authorization activation barriers remain in force.

Local 066 category/assignment/rule-storage revision is additive and leaves prior price/identity/report
behavior unchanged; no-op downgrade retains commercial facts and revision state for
idempotent re-upgrade. It seeds no assignment/rule and does not change the price resolver; T032–T034 separately add authorized definition/assignment APIs and UI. Rule management is still T036. This narrow
compatibility declaration does not remove the earlier 063 controlled activation,
writer fencing or compatible Recovery Point/recovery requirements for the wave.

### Updated 074 fallback source — pending exact-candidate qualification

The 074 profile pins `a52da3484f8b981711f2b26009f67c8c7d42cf32` as its
post-schema fallback so both candidate and fallback retain the coordinated
password-reset/session correction. Earlier receipts for a different source or
image set do not qualify this binding. Rebuild and rehearse both immutable
service sets, validate the exact candidate, and bind a fresh Recovery Point and
protected original activation records before requesting cutover authorization.
This pin is preparation, not production activation or fallback qualification.

### Release recovery corrections prepared after the 074 cutover

The production notification worker removes the development `/code/app` bind
mount and uses its immutable image. This avoids mixed source and host-directory
permission failures. The explicit controlled operator now retries gateway and
readiness probes for a bounded startup period; all three portals must return
200 and readiness must report the exact candidate before source synchronization,
job restoration and release-identity commit. Exhaustion retains maintenance.

The pinned Loki image is distroless, while its existing healthcheck invokes a
shell, wget and grep. Production therefore mounts the host static BusyBox at
those three executable paths read-only. Provision and verify a root-owned,
world-executable, statically linked `/usr/bin/busybox` on the Linux production
host before deployment; a dynamically linked binary is not suitable for this
image. Keep the actual HTTP `/ready` probe. The successful 074 recovery used
these read-only mounts; the repository correction prepares their persistence
for the next qualified deployment. Compose rendering validates the mounts but
cannot establish that a host binary exists or is static. The current VPS binary
and live Loki health were verified during recovery; other hosts need their own
preflight. This change does not authorize a production restart.

### Selected Admin low-stock email rollout boundary

The local `staff-low-stock` template extension requires matching backend,
notification-worker and auth-service releases. Qualify that exact service set
before enabling live delivery. Previous generic email workers do not implement
the new recipient revalidation guard. Do not run an old email worker against
pending `staff-low-stock` rows: retain the new guarded worker or fence delivery
and explicitly reconcile those rows under reviewed recovery before reverting.
Template compatibility alone is not a recipient-authorization guarantee. Keep
inventory opening and activation separately controlled; deploying this code does
not approve opening balances, locations, recipients or inventory enablement.

### Interactive forward release review

Ordinary application releases continue through automatic CD. A tooling-only
commit changing the recovery operator or CD transport, optionally with its
operator test and deployment runbooks, ends CD after SSH preflight. Install
the qualified operator separately under the deployment and operator locks.
The application SHA remains unchanged. For a fresh
Profile 7 or 8 cutover with the updated operator installed, arrange the
independent reviewer before starting the timed checkpoint. After staging
the validated receipt, hosted gate and all five captured runner files,
the reviewer runs one command in their own authenticated root terminal.

```sh
/opt/ckc-recovery-tooling/scripts/recovery-controlled-release.sh review
```

Check the displayed candidate, schema, checkpoint, gate and hashes against
the independent evidence and archived-image rehearsal. Type `APPROVE` at
the prompt to accept candidate-only recovery, or `CANCEL` to exit.
Blank lines are ignored. The command acquires both locks after the decision,
revalidates freshness and evidence, and exclusively creates the protected
review record. It cannot deploy. The executor still runs the documented
activation and post-release checks. Existing reviews and pending activations
require their normal operator handoff. Resume procedures remain separate.
Install the matching operator before building and rehearsing a new candidate.
Never replace tooling underneath an existing receipt.

### Buyer profile compatibility for revision 080

Treat 079 → 080 as recovery-controlled. The constraint still requires both names
for staff. Existing buyers retain their values and new buyers can have null
names. Qualify readers, exports, notifications and workers with both shapes
before allowing the new writer. Retain a separately qualified fallback that
accepts null names. The previous 079 image is unsafe after incomplete profiles
exist. Require a matching reviewed activation profile, fresh verified database
and media Recovery Point, isolated rehearsal, independent approval and verified
post-activation Recovery Point. Keep the writer fenced if compatibility is
unproven. Never backfill synthetic identity values or reuse the 079 profile.

Profile 8 starts at `957a8dcfc5e11f8ff1080a7e0df2258453d9aca1` on
`079_whatsapp_completion` and targets only `080_buyer_optional_names`.
Use the protected build, checkpoint, prepare, validate and root review sequence
above with `profile_version: 8`. The shared runner
`scripts/recovery-forward-images-077-to-079.py` selects its chain from the plan.
It must produce a new v8 receipt with the legacy buyer, incomplete buyer,
staff constraints, historical receipts and media checks. Profile 7 evidence
cannot authorize this transition. Review action
`RECOVERY_CONTROLLED_RELEASE_079_TO_080` requires the hosted gate and immutable
candidate images. After 080, only those same candidate images may resume behind
the fence. Require fresh evidence and `RECOVERY_CONTROLLED_RELEASE_080_POST_SCHEMA_RESUME`
for that path. If candidate health fails, retain the hold. This configuration
does not certify a second compatible binary or authorize activation.
