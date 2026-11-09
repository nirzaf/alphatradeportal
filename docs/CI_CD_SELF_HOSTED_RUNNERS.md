# Self-hosted CI and production runners

Use this document for runner trust boundaries, images, labels, caches, and mounts,
and how a runner failure is diagnosed. Workflow triggers, the workflow inventory,
and gate ownership are owned by
[GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md), and the release procedure
by [Deployment](./DEPLOYMENT.md).

> **Status:** Current runner trust and release reference
> **Last code audit:** 2026-09-03
> **Documentation map:** [Documentation handbook](./README.md)
> **Release procedure:** [Production deployment runbook](./DEPLOYMENT.md)

GitHub Actions self-hosted runners are the active automatic CI/CD provider.
This guide is authoritative for the source-controlled runner model in
[`infra/github-runners`](../infra/github-runners/) and its two workflows.
Registration state, runner version, online status, and host credentials must be
verified in GitHub and on the runner host.

## Runner separation

| Runner     | Exact labels                        | Purpose                                                                                                  | Production capability                                                   |
| ---------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| CI         | `self-hosted,linux,alphatrade-ci`   | Fast PR checks plus required Release Gate quality, coverage, integration-evidence, and blocking E2E jobs | Release-gate execution only                                             |
| Production | `self-hosted,linux,alphatrade-prod` | Deployment of one successful Release Gate push SHA                                                       | Root SSH deployment through read-only-mounted key and known-hosts files |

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
- the source-controlled Node.js 26.13.0 runner runtime;
- the source-controlled pnpm 12.1.0 runtime. Workflows install pinned
  Corepack 0.36.0, then verify pnpm against the repository `packageManager`
  field before use;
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

Playwright keeps every stateful desktop project at one worker. When a single
browser engine is selected with the mobile viewport matrix included — and the
suite is not `navigation` — each device project depends on its desktop project,
then runs the viewport-only journeys with `fullyParallel` and two workers, and the
global worker limit rises to two. Selecting multiple engines, or running the
navigation suite, keeps the global limit at one so the stateful suites continue to
share the test database serially.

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

The runner-trust facts are the job set and the source-identity rule: the jobs
are `Repository checks` (45-minute timeout) and `Navigation regression gate`
(60-minute timeout, `needs: quality`), both on
`[self-hosted, linux, alphatrade-ci]`. Each cleans the workspace, fetches the
exact `GITHUB_SHA`, checks it out detached, and fails before running tests
if `HEAD` does not match that SHA. Repository checks and Release Gate coverage
also fetch the exact commit named in `backend/tests/recovery_073_fallback.sha`
when their shallow checkout does not already contain that recovery-test fixture;
they do not check it out. Every job in the separate `Release Gate`
enforces the same source-identity check, and the full gate pins `origin/main`
to the checked-out commit's first parent so changed-line coverage compares the
candidate with its actual base without checking out or testing that revision.

What each workflow proves, the complete six-workflow inventory, and the split
between fast CI, Release Gate, quarantine, and navigation stability are owned by
[GITHUB_CI_CD_OPERATIONS.md](./GITHUB_CI_CD_OPERATIONS.md). The fast `CI`
workflow runs neither coverage nor PostgreSQL integration tests, and the
operational restore drill remains manual and warn-only.

## Docker dependency-install contract

The self-hosted runner must build dependencies in the relevant image layer and
reuse them at container startup; `test-e2e` must never run a second
`pnpm install` after the image starts. The full rationale — the Alpine
`better-sqlite3` lifecycle failure, script-free frozen installs for
PostgreSQL-backed auth and static frontend images, and pnpm 12's
`verify-deps-before-run` auto-install being disabled after that explicit frozen
install — is owned by
[GITHUB_CI_CD_OPERATIONS.md](./GITHUB_CI_CD_OPERATIONS.md) §Dependency
installation guard. A pnpm version update alone is not a diagnosis; read the
failed step output to distinguish resolver, lifecycle, network, and runner
architecture failures.

`pnpm run check:compose` fails if the E2E command contains a runtime dependency
installation. Before changing dependency or Docker configuration, run:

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
and Playwright E2E. The local CI command includes PostgreSQL integration
coverage in its changed-line gate, matching the hosted Release Gate; the
separate integration stage also exercises the auth database cases. It does not
include the restore drill. Run that separately
for migration, database, backup, or restore changes:

```bash
pnpm run test:operational
```

The source-controlled `Release Gate` workflow runs on pushes to `main` and
manual dispatch. Its quality/build, coverage, PostgreSQL integration evidence,
and blocking Playwright E2E jobs are all required. Coverage executes the backend
and auth PostgreSQL cohorts once; the integration job validates the coverage
job's same-run exact-SHA JUnit and Cobertura evidence. Docker-backed jobs use
isolated Compose project names, and every blocking check must succeed.
Production CD still waits for the successful push-triggered workflow. Browser
E2E is also the documented local pre-release check; the local command is
`pnpm run test:e2e:blocking`.

The coverage job runs backend integration coverage on its Compose service
network and copies the measured coverage and JUnit reports back with `docker cp`;
it does not depend on a host-published database port. The integration evidence
job validates source SHA, checksums, passing tests, and measured coverage without
starting a second database suite. Auth coverage uses
`scripts/run-auth-coverage.sh` with its own disposable project and DB/migration
services, and retrieves reports the same way. Report roots are validated and
rebased without rewriting measured hits; failures remain blocking. Cleanup is
limited to each test project/container. Production topology and coverage
thresholds are unchanged. Local `test:auth` keeps optional-PG behavior. See
[Test automation](./TEST_AUTOMATION_STATUS.md#coverage-policy).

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

[`cd.yml`](../.github/workflows/cd.yml) uses `workflow_run` with upstream
workflow `Release Gate`, type `completed`, branch `main`, required conclusion
`success`, required upstream event `push`, and required upstream head branch
`main`. The job runs on `[self-hosted, linux, alphatrade-prod]` in the GitHub
`production` environment, fetches and verifies
`github.event.workflow_run.head_sha`, then calls
`bash infra/github-runners/deploy-commit "$RELEASE_SHA"`.

These conditions are the only way the production runner can be reached
automatically. The workflow's release role is owned by
[GITHUB_CI_CD_OPERATIONS.md](./GITHUB_CI_CD_OPERATIONS.md), and its context,
SSH-key boundary, and exact-SHA hand-off by
[DEPLOYMENT.md](./DEPLOYMENT.md). Re-running the gate or deployment must
continue to use the same reviewed SHA.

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

## Runtime image reproducibility

The application images are built on the production host from the exact staged
commit and fully pinned inputs: every Dockerfile `FROM` and pulled Compose image
names an `@sha256` digest, and the backend installs only the hashed
`backend/requirements.txt` lock with `--require-hashes`. Building on a separate
host and deploying by digest waits on moving CI off the production host, because
today's only other Docker daemon also runs Dependabot pull-request code.

RustFS is
pinned by repository digest to the healthy `1.0.0-beta.12` production identity
observed on 2026-08-31; [Production
configuration](./PRODUCTION_DEPLOYMENT.md) records the pinned value. The Compose
topology gate requires the base, merged production, and disposable-test models to
use one matching immutable digest.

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
