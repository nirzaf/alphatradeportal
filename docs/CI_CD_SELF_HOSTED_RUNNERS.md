# Self-hosted CI and production runners

> **Status:** Current runner trust and release reference
> **Last code audit:** 2026-08-30
> **Documentation map:** [Documentation handbook](./README.md)
> **Release procedure:** [Production deployment runbook](./DEPLOYMENT.md)

GitHub Actions self-hosted runners are the active automatic CI/CD provider.
This guide is authoritative for the source-controlled runner model in
[`infra/github-runners`](../infra/github-runners/) and its two workflows.
Registration state, runner version, online status, and host credentials must be
verified in GitHub and on the runner host.

## Runner separation

| Runner     | Exact labels                        | Purpose                                                                                                    | Production capability                                                   |
| ---------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| CI         | `self-hosted,linux,alphatrade-ci`   | Fast PR checks plus parallel Release Gate quality, coverage, PostgreSQL integration, and blocking E2E jobs | Release-gate execution only                                             |
| Production | `self-hosted,linux,alphatrade-prod` | Deployment of one successful Release Gate push SHA                                                         | Root SSH deployment through read-only-mounted key and known-hosts files |

The production key file is mounted read-only inside the runner container. The
credential itself is not read-only: it authorizes root-level deployment on the
VPS. Treat compromise of the production runner as production compromise.

## Runner architecture

The runner Compose project defines:

- `ci-dind`: isolated privileged Docker-in-Docker daemon;
- `ci-runner`: no production SSH key, connected to the isolated CI daemon;
- `prod-runner`: no Docker socket, connected to the VPS through reviewed SSH
  host keys and the mounted deploy credential; and
- separate CI and production Docker networks.

The registration entrypoint applies `RUNNER_LABELS` exactly and registers
unattended with `--replace`. Registration tokens must be short-lived and
injected at runtime; never commit them.

## Expected runner configuration

The source-controlled runner Compose file requires:

- repository URL;
- GitHub Actions runner version 2.327.1 or newer (required by Node 24-based
  JavaScript actions);
- the source-controlled Node.js 24.19.0 runner runtime;
- the source-controlled pnpm 12.1.0 runtime. Workflows enable Corepack and
  verify the version from the repository `packageManager` field before use;
- matching runner and Node architecture build arguments (`x64` by default;
  use `RUNNER_ARCH=arm64 NODE_ARCH=arm64` on ARM64 runner hosts);
- short-lived CI and production registration tokens;
- an absolute deploy-key path on the runner host;
- an absolute reviewed `known_hosts` path; and
- restrictive host permissions on both production credential files.

Start or reconcile runners from the runner-infrastructure directory, not from
`/opt/ckc`:

```bash
cd infra/github-runners
docker compose -f docker-compose.runners.yml config --quiet
docker compose -f docker-compose.runners.yml up -d --build
docker compose -f docker-compose.runners.yml ps
```

On ARM64 hosts, export `RUNNER_ARCH=arm64` and `NODE_ARCH=arm64` for the
Compose commands above. The production runner remains x64 by default unless
its host is explicitly provisioned with matching ARM64 deployment tooling.

Do not print the runner environment or registration tokens. Do not mount the
production deploy credential into the CI runner.

## Capacity and safe scaling

The source topology intentionally has one CI runner connected to one dedicated
Docker-in-Docker daemon. Do not increase Compose replicas or register another
runner against the same workspace and daemon: concurrent jobs would contend for
the checkout, Docker cache, and cleanup ownership. Before adding capacity,
verify host CPU, memory, and disk headroom, then provision a distinct runner
workspace with its own registration lifecycle and an isolated Docker daemon
(or demonstrate equivalent cache and resource namespacing). Keep unique
Compose project names, workload sentinels, and the daily bounded maintenance
policy for every executor. Re-check GitHub online runner status after any
capacity change; it is operational state, not a source-controlled guarantee.

## Dependency download caches

The CI runner persists only the pnpm content-addressed store and the pip
download cache in dedicated named volumes. Workspaces, `node_modules`, Docker
credentials, and production files are never mounted into these caches. CI and
Release Gate installs use `--prefer-offline`, so a cache hit avoids repeated
downloads while a miss still resolves from the lockfile and requirements. The
workflows pass the mounted pnpm store explicitly as
`/home/runner/.local/share/pnpm/store`, so the cache cannot be bypassed by a
runner-image default-path change.

Developer workspaces use one pnpm virtual store for this monorepo with isolated
linking: all workspace packages share `node_modules/.pnpm`, while each package
retains safe dependency symlinks. The machine-level content-addressed store is
also reused across projects. A literal global virtual store is not enabled
because TypeScript/Vite bundler resolution can require package-local transitive
links; no job shares mutable `node_modules` directories across checkouts.
The volumes may be removed deliberately during runner maintenance when the
host needs storage reclamation; they are disposable acceleration only and are
not a source of build correctness.

## CI workflow

[`ci.yml`](../.github/workflows/ci.yml) runs on pull requests to `main`, with a
manual dispatch option. Pushes to `main` are owned by the Release Gate so the
fast checks are not repeated on the release critical path.

When enabled, the jobs are `Repository checks` and `Navigation regression
gate`. Both run on `[self-hosted, linux, alphatrade-ci]`; `Repository checks`
has a 45-minute timeout and `Navigation regression gate` a 60-minute timeout
with `needs: quality`. Each cleans the
workspace, fetches only the exact `GITHUB_SHA`, checks it out detached, and
fails before running tests if `HEAD` does not match that SHA. Every job in the
separate `Release Gate` enforces the same source-identity check.
The full gate also pins `origin/main` to the checked-out commit's first parent,
so changed-line coverage compares the candidate with its actual base without
checking out or testing that base revision.

Current GitHub CI scope:

- backend non-integration tests;
- shared package tests;
- buyer typecheck and tests;
- Admin typecheck and tests;
- Super Admin tests;
- auth-service typecheck and tests;
- documentation and generated API-contract checks;
- backend, three frontend, auth-service, and E2E TypeScript builds;
- test and production Compose configuration validation; and
- the `@navigation` Playwright regression suite in the second job
  (`pnpm run test:e2e:navigation`, Chromium only, no retry tolerance for
  flaky passes).

The fast `CI` workflow does not run coverage or PostgreSQL integration tests,
and it runs only the navigation Playwright suite. The separate `Release Gate`
workflow runs the Docker-backed coverage, integration, and blocking Playwright
stages before CD. The
operational restore drill remains manual and warn-only.

## Docker dependency-install contract

The self-hosted runner must build dependencies in the relevant image layer and
reuse them at container startup. In particular, `test-e2e` must not run a
second `pnpm install` after the image starts. Reinstalling the
workspace can execute optional native lifecycle scripts such as
`better-sqlite3`; on an Alpine image, a prebuild timeout can fall back to a
missing Python/compiler/Node-header toolchain and make an otherwise healthy
browser suite fail before tests begin.

For PostgreSQL-backed auth and static frontend images, script-free frozen
installs are intentional when no package lifecycle output is required. If a
future package needs a build script, provision and validate its toolchain in
the image build rather than downloading headers or compiling during deployment
or test startup. Because pnpm 12 can automatically run an install before a
`pnpm run` command when it judges dependencies out of sync, the Auth image
disables `verify-deps-before-run` after its explicit frozen install. This keeps
the later TypeScript build and migration entrypoint non-mutating. A pnpm
version update alone is not a diagnosis; use the
failed step output to distinguish resolver, lifecycle, network, and runner
architecture failures.

The Compose topology contract checks the E2E startup command for this
regression. Before changing dependency or Docker configuration, run:

```bash
  pnpm run check:compose
docker build --target runtime -f auth-service/Dockerfile .
docker build --target apps-build -f nginx/Dockerfile .
docker build -f e2e/Dockerfile .
```

## Required local gates

Before pushing a production candidate:

```bash
  pnpm run test:ci
```

This runs documentation validation, builds, coverage, PostgreSQL integration,
and Playwright E2E. It does not include the restore drill. Run that separately
for migration, database, backup, or restore changes:

```bash
pnpm run test:operational
```

The source-controlled `Release Gate` workflow runs on pushes to `main` and
manual dispatch. Its quality/build, coverage, PostgreSQL integration, and
blocking Playwright E2E jobs run independently on isolated Compose project
names, then the workflow succeeds only when every blocking job succeeds.
Production CD still waits for the successful push-triggered workflow. Browser
E2E is also the documented local pre-release check; the local command is
`pnpm run test:e2e:blocking`.

The separate [`quarantine.yml`](../.github/workflows/quarantine.yml) workflow
is scheduled or manually dispatched and remains warn-only. It is deliberately
not part of the Release Gate workflow, so a quarantine run cannot delay or
authorize production deployment. No test is currently tagged `@quarantine`.

The separate
[`navigation-stability.yml`](../.github/workflows/navigation-stability.yml)
workflow is scheduled daily at 02:17 UTC or manually dispatched, runs
`Cross-browser navigation stability` on `[self-hosted, linux, alphatrade-ci]`
with a 90-minute timeout, and executes
`pnpm run test:e2e:navigation:cross-browser` (Chromium, Firefox, and WebKit
with two retries). It is a stability signal for the URL-authoritative
navigation contract and is not a Release Gate job, so it cannot authorize
production deployment.

If GitHub receives a `main` push but does not create the expected push
workflow run, an operator can dispatch Production CD manually with
`release_sha=<exact-sha>`. The production job validates the SHA format and
requires GitHub to report a successful manual Release Gate for that exact SHA
on `main`; no un-gated manual deployment is permitted.

## Legacy production CD trigger

[`cd.yml`](../.github/workflows/cd.yml) uses `workflow_run`:

- upstream workflow name: `Release Gate`;
- type: `completed`;
- branch: `main`;
- required conclusion: `success`;
- required upstream event: `push`; and
- required upstream head branch: `main`.

The job runs on `[self-hosted, linux, alphatrade-prod]` in the GitHub
`production` environment. It fetches and verifies
`github.event.workflow_run.head_sha`, then calls:

```bash
bash infra/github-runners/deploy-commit "$RELEASE_SHA"
```

The job is part of the active release path. Its context, SSH-key boundary, and
exact-SHA hand-off are documented in [DEPLOYMENT.md](./DEPLOYMENT.md).
Re-running the gate or deployment must continue to use the same reviewed SHA.

## Deployment procedure ownership

The production runner's only application action is invoking the reviewed
exact-SHA deploy wrapper. The complete staged build, health gates, rollback
boundary, backup precautions, and post-release evidence are maintained once in
the [production deployment runbook](./DEPLOYMENT.md). Do not copy those steps
into runner documentation or manually overlay source on the VPS.

## Automated versus manual verification

Automated CD checks only:

- public compatibility readiness;
- `alphatrade-app` Docker health;
- `alphatrade-auth` Docker health; and
- buyer portal HTTP 200.

Operators must separately verify when relevant:

- `.deployed-commit` and live Alembic head;
- Admin and Super Admin routing;
- login, OTP, JWKS, invoice, and provider behavior;
- worker process, restart count, queue state, and logs;
- PostgreSQL, RustFS, Loki, Vector, and Grafana;
- Nginx configuration;
- absence of unexpected FastAPI host-port exposure; and
- unchanged L4L identities.

The worker has no Docker healthcheck. Vector/Loki includes `ckc-worker-1` and
`alphatrade-health-monitor`; also check the worker through Compose/Docker and
inspect durable queue progress because log ingestion is not a healthcheck.

## L4L isolation

The release wrapper uses only project `ckc`, files under `/opt/ckc`, and the
AlphaTrade Compose files. It contains no L4L operation.

The only permitted verification is an operator-captured identity snapshot:

```bash
docker ps --format '{{.ID}}\t{{.Names}}\t{{.Status}}' | awk '$2 ~ /^l4l-/'
```

Do not grant either runner access to L4L configuration or data merely to
automate this evidence.

## Runner security requirements

- Pin and review the runner and base-image versions during upgrades.
- Protect GitHub `production` with the required environment policy.
- Keep workflow permissions at `contents: read` unless a reviewed change needs
  more.
- Keep production key and `known_hosts` mounts read-only and host files
  permission-restricted.
- Review the SSH server-side authorization separately; a read-only mount does
  not constrain what the key can do remotely.
- Rotate runner registration and deploy credentials after suspected exposure.
- Never expose the Docker-in-Docker daemon outside the isolated CI network.
- Never mount the VPS Docker socket or `/opt/ckc/.env` into either runner.
- Do not use global Docker cleanup on the shared production VPS.

Each Docker-backed CI job sets a unique `alphatrade-ci-<run>-<job>` Compose
project and keeps a labeled workload sentinel running while Docker-backed work
is active. The always-run teardown calls `scripts/cleanup-ci-run.sh`, which
removes only that job's test stack, volumes, sentinel, and Compose-labeled
images. It never prunes the shared daemon cache; this prevents one concurrent
job from deleting another job's layers. The host's daily
`alphatrade-storage-maintenance.timer` is the fallback: it operates only inside
the dedicated `ci-dind` daemon, refuses to prune while a live workload is
present, removes stale sentinels and disposable test containers after three
hours, prunes unused dedicated-daemon resources older than 24 hours, and keeps
10 GiB of BuildKit cache. It never prunes the shared host Docker daemon.

After a production deployment passes all release and public health gates,
`scripts/cleanup-post-deploy-storage.sh` runs as best-effort maintenance. It
requests idle-only bounded cleanup of the VPS's dedicated CI daemon, applies
five-release source-backup retention, removes only exited `ckc` one-shot helper
containers, and removes only unreferenced dangling images labeled for the
`ckc` Compose project. It does not globally prune the shared production Docker
daemon and cannot roll back an already healthy release if cleanup fails.

## RustFS runtime reproducibility

The application images are built from the exact staged commit, and RustFS is
pinned to the healthy production identity observed on 2026-08-31:
`rustfs/rustfs@sha256:41fe89380f4120a337790c02af192c3fe7bb55c3edc2e6e9357b487b47c6ab21`
(`1.0.0-beta.12`). The Compose topology gate requires the base, merged
production, and disposable-test models to use one matching immutable digest.

## Verification checklist

- Self-hosted CI and production runners execute the active release path.
- GitHub Release Gate and Production CD use the `alphatrade-ci` and
  `alphatrade-prod` runners.
- A pull request runs CI and cannot start production CD.
- A failed `main` Release Gate cannot start deployment.
- A successful `main` push deploys the verified `GITHUB_SHA` exactly.
- `/opt/ckc/.deployed-commit` equals that SHA after successful gates.
- A controlled post-activation failure exercises automatic source rollback in
  an approved non-production or maintenance test.
- No procedure claims automatic database rollback or backup.
- L4L identities remain unchanged.
