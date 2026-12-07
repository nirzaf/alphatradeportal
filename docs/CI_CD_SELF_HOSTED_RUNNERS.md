# Self-hosted CI and production runners

Use this document for runner trust boundaries, images, labels, caches, and mounts,
and how a runner failure is diagnosed. Workflow triggers, the workflow inventory,
and gate ownership are owned by
[GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md), and the release procedure
by [Deployment](./DEPLOYMENT.md).

> **Status:** Current runner trust and release reference
> **Last code audit:** 2026-12-06
> **Documentation map:** [Documentation handbook](./README.md)
> **Release procedure:** [Production deployment runbook](./DEPLOYMENT.md)

GitHub Actions uses GitHub-hosted runners for pull-request CI, Release Gate,
and Production CD. Self-hosted runners remain for scheduled reliability checks
and the separately authorized incident-evidence collector. This guide is
authoritative for that remaining runner topology in
[`infra/github-runners`](../infra/github-runners/).
Registration state, runner version, online status, and host credentials must be
verified in GitHub and on the runner host.

## Runner separation

| Runner          | Exact labels                        | Purpose                                                                            | Production capability                               |
| --------------- | ----------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------- |
| Fast CI         | `ubuntu-latest`                     | Public pull-request checks and source staging; test jobs have no token permissions | None                                                |
| Release / CD    | `ubuntu-24.04`                      | Exact-SHA Release Gate and Production CD                                           | CD receives environment-scoped SSH credentials only |
| CI              | `self-hosted,linux,alphatrade-ci`   | Scheduled Quarantine E2E and cross-browser Navigation Stability checks             | None                                                |
| Incident worker | `self-hosted,linux,alphatrade-prod` | Separately authorized production incident-evidence collection                      | Existing incident-evidence access boundary          |

The legacy incident worker's key file is mounted read-only inside its runner
container; it remains separate from the cloud Production CD key stored in GitHub
environment secrets. Any key that authorizes root-level VPS access is a
production credential. Treat compromise of a runner that can use such a key as
production compromise.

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
- the source-controlled Bun version pinned by the root `packageManager` field
  (currently 1.4.5), installed and verified by the repository runtime action;
- matching runner and Node architecture build arguments (`x64` by default;
  use `RUNNER_ARCH=arm64 NODE_ARCH=arm64` on ARM64 runner hosts);
- short-lived CI and production registration tokens;
- an absolute key path for the incident worker on the runner host;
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

The CI runner persists only the Bun package download cache and the pip
download cache in dedicated named volumes. Workspaces, `node_modules`, Docker
credentials, and production files are never mounted into these caches. CI and
Release Gate installs use `--prefer-offline`, so a cache hit avoids repeated
downloads while a miss still resolves from the lockfile and requirements. The
workflows pass the mounted Bun cache explicitly as
`/home/runner/.bun/install/cache`, so the cache cannot be bypassed by a
runner-image default-path change.

Playwright keeps every stateful desktop project at one worker. In the Release
Gate, the desktop/PWA job selects only the desktop project; a separate
responsive-only job selects the existing read-only viewport matrix and runs it
with two workers without a desktop-project dependency. The normal all-project
suite still runs each device project after desktop when one engine is selected
and the suite is not `navigation`. Selecting multiple engines, or running the
navigation suite, keeps the global worker limit at one so stateful journeys that
share the test database remain serial.

Developer workspaces use the root `bun.lock` and Bun's workspace install
behavior. No job shares mutable `node_modules` directories across checkouts.
The package-download volumes may be removed deliberately during runner
maintenance when the host needs storage reclamation; they are disposable
acceleration only and are not a source of build correctness.

GitHub-hosted Release Gate jobs also cache only the pip download directory and
Bun package download cache. Keys include the operating system, Python version,
and dependency lock inputs; installs still use the repository's hash-checked
Python locks and frozen Bun lockfile. These caches run only on trusted `main`
Release Gate jobs; public PR jobs neither read nor write them. No source tree,
virtual environment, `node_modules`, build output, secret, or test evidence is
cached.

## CI workflow

[`ci.yml`](../.github/workflows/ci.yml) uses `pull_request_target` for pull
requests to `main`, with a manual dispatch option. A trusted `prepare-source`
job stages the exact source and required Git fixture on `ubuntu-latest` with a
read-only token and no persisted checkout credentials. It does not execute
repository code. The `Repository checks` and `Navigation regression gate` jobs
download that archive and run it on separate GitHub-hosted runners with
`permissions: {}`. This applies to both PRs and manual dispatches. Pushes to
`main` are owned by Release Gate so fast checks are not repeated on the release
critical path.

The runner-trust facts are the job set and source-identity rule: the jobs are
`Repository checks` (45-minute timeout) and `Navigation regression gate`
(60-minute timeout, `needs: quality`). The source job checks out the PR head
through the advertised `refs/pull/<number>/head` ref, verifies its exact SHA,
and fetches the pinned recovery-test commit if needed. It uploads a source
archive with Git objects; checkout credentials are not persisted. No repository
code or local action is run while the read-only token is available. Both test
jobs run on `ubuntu-latest` with `permissions: {}` and verify the extracted
archive's source SHA before executing it. No CI job uses a persistent runner.
Repository checks and Release Gate coverage also fetch the exact commit named in
`backend/tests/recovery_073_fallback.sha` when their shallow checkout does not
already contain that recovery-test fixture; they do not check it out. Every job in the separate `Release Gate`
enforces the same source-identity check, and the full gate pins `origin/main`
to the checked-out commit's first parent so changed-line coverage compares the
candidate with its actual base without checking out or testing that revision.

What each workflow proves, the complete six-workflow inventory, and the split
between fast CI, Release Gate, quarantine, and navigation stability are owned by
[GITHUB_CI_CD_OPERATIONS.md](./GITHUB_CI_CD_OPERATIONS.md). The fast `CI`
workflow runs neither coverage nor PostgreSQL integration tests, and the
operational restore drill remains manual and warn-only.

## Docker dependency-install contract

The runner and images must build dependencies in the relevant image layer and
reuse them at container startup; `test-e2e` must never run a second
`bun install` after the image starts. Auth and E2E images use a frozen
`bun.lock` install with lifecycle scripts disabled where they are not needed.
The exact image behavior is owned by
[GITHUB_CI_CD_OPERATIONS.md](./GITHUB_CI_CD_OPERATIONS.md) §Dependency
installation guard. Read the failed step output to distinguish resolver,
lifecycle, network, and runner architecture failures.

`bun run check:compose` fails if the E2E command contains a runtime dependency
installation. Before changing dependency or Docker configuration, run:

```bash
bun run check:compose
docker build --target runtime -f auth-service/Dockerfile .
docker build --target apps-build -f nginx/Dockerfile .
docker build -f e2e/Dockerfile .
```

## Required local gates

Before pushing a production candidate:

```bash
bun run test:ci
```

This runs documentation validation, builds, coverage, PostgreSQL integration,
and Playwright E2E. The local CI command includes PostgreSQL integration
coverage in its changed-line gate, matching the hosted Release Gate; the
separate integration stage also exercises the auth database cases. It does not
include the restore drill. Run that separately
for migration, database, backup, or restore changes:

```bash
bun run test:operational
```

The source-controlled `Release Gate` workflow runs on pushes to `main` and
manual dispatch. Its quality/build, coverage, desktop/PWA E2E, and responsive
E2E jobs are required. Coverage executes the backend PostgreSQL cohort once
across four duration-weighted, isolated database shards and executes the auth
PostgreSQL cohort once. It validates the same-run exact-SHA JUnit and Cobertura
evidence before archiving the reports. Docker-backed jobs use isolated Compose project names
on separate ephemeral GitHub-hosted runners, and every blocking check must
succeed. Production CD still waits for the successful push-triggered workflow. Browser
E2E is also the documented local pre-release check; the local command is
`bun run test:e2e:blocking`.

The coverage job runs backend integration coverage on its Compose service
network and copies the measured coverage and JUnit reports back with `docker cp`;
it does not depend on a host-published database port. The coverage job validates
source SHA, checksums, passing tests, and measured coverage in the same workspace.
The shard planner collects the current Pytest inventory, uses the pinned
historical per-module duration profile, and compares every shard's passing JUnit
case count to its same-run plan before evidence is accepted.
Auth coverage uses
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
with a 90-minute timeout for scheduled and main-branch manual runs. Non-main
manual dispatches are skipped before runner assignment. It executes
`bun run test:e2e:navigation:cross-browser` (Chromium, Firefox, and WebKit
with two retries). It is a stability signal for the URL-authoritative
navigation contract and is not a Release Gate job, so it cannot authorize
production deployment.

For manual Production CD recovery, use `--ref main` and the exact SHA selected
by that dispatch. The job accepts an existing successful Release Gate for that
SHA on `main`. See [GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md#reruns-and-release-records)
for dispatch and recovery commands.

## Production CD trigger

[`cd.yml`](../.github/workflows/cd.yml) uses `workflow_run` with upstream
workflow `Release Gate`, type `completed`, branch `main`, required conclusion
`success`, required upstream event `push`, and required upstream head branch
`main`. The job runs on `ubuntu-24.04` in the GitHub `Production` environment,
checks out and verifies `github.event.workflow_run.head_sha`, validates the
environment's SSH key and pinned `known_hosts` entry, then calls
`bash infra/github-runners/deploy-commit "$RELEASE_SHA"`.

These conditions gate the cloud deployment job. Its `DEPLOY_HOST` and
`BASE_DOMAIN` variables and `DEPLOY_SSH_PRIVATE_KEY` and
`DEPLOY_SSH_KNOWN_HOSTS` secrets are owned by the GitHub `Production`
environment. The workflow's release role is owned by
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
- Never execute public or otherwise untrusted pull-request code on a persistent
  self-hosted runner. Keep CI source staging separate from code execution, and
  run PR code only on ephemeral GitHub-hosted runners without token permissions
  or repository secrets.
- Keep the incident worker's mounted production key and `known_hosts`
  read-only and host files permission-restricted. Cloud CD credentials belong
  only in the protected GitHub `Production` environment; never expose them to
  PR CI or Release Gate jobs.
- Review the SSH server-side authorization separately; a read-only mount does
  not constrain what the key can do remotely.
- Rotate runner registration and deploy credentials after suspected exposure.
- Never expose the Docker-in-Docker daemon outside the isolated CI network.
- Never mount the VPS Docker socket or `/opt/ckc/.env` into either runner.
- Do not use global Docker cleanup on the shared production VPS.

Each scheduled Docker-backed job on the dedicated `ci-dind` daemon sets a unique
`alphatrade-ci-<run>-<job>` Compose project and keeps a labeled workload
sentinel running while Docker-backed work is active. Ephemeral hosted CI jobs,
including Release Gate, use isolated runner Docker engines outside that
daemon's scheduled cleanup. The
always-run teardown calls `scripts/cleanup-ci-run.sh`, which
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
requests idle-only bounded cleanup of the VPS's dedicated CI daemon, retains
one source rollback snapshot, removes only exited `ckc` one-shot helper
containers, and removes only unreferenced dangling images labeled for the
`ckc` Compose project. It does not globally prune the shared production Docker
daemon and cannot roll back an already healthy release if cleanup fails.

## Runtime image reproducibility

The application images are built on the production host from the exact staged
commit and fully pinned inputs: every Dockerfile `FROM` and pulled Compose image
names an `@sha256` digest, and the backend installs only the hashed
`backend/requirements.txt` lock with `--require-hashes`. Building on a separate
host and deploying by digest remains a separate release architecture change.
The dedicated `ci-dind` daemon serves scheduled reliability jobs; public
pull-request checks, Release Gate, and Production CD use GitHub-hosted runners.

RustFS is
pinned by repository digest to the healthy `1.0.0-beta.12` production identity
observed on 2026-08-31; [Production
configuration](./PRODUCTION_DEPLOYMENT.md) records the pinned value. The Compose
topology gate requires the base, merged production, and disposable-test models to
use one matching immutable digest.

## Verification checklist

- GitHub-hosted CI executes pull-request checks, Release Gate, and Production
  CD; self-hosted runners handle scheduled reliability and separately
  authorized evidence collection.
- Production CD uses `ubuntu-24.04` and GitHub `Production` environment secrets.
- A pull request runs on GitHub-hosted runners and cannot start production CD.
- A failed `main` Release Gate cannot start deployment.
- A successful `main` push deploys the verified `GITHUB_SHA` exactly.
- `/opt/ckc/.deployed-commit` equals that SHA after successful gates.
- A controlled post-activation failure exercises automatic source rollback in
  an approved non-production or maintenance test.
- No procedure claims automatic database rollback or backup.
- L4L identities remain unchanged.
