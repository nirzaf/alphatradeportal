# GitHub CI and production CD operations

Use this document for workflow triggers, the complete workflow inventory, and
which gate owns which release decision. Runner trust, images, labels, and caches
are owned by [Self-hosted runners](./CI_CD_SELF_HOSTED_RUNNERS.md), and the
release, verification, and rollback procedure by [Deployment](./DEPLOYMENT.md).

> **Status:** Current GitHub release-operations guide
> **Last code audit:** 2026-12-06
> **Documentation map:** [Documentation handbook](./README.md)
> **Canonical release procedure:** [Production deployment runbook](./DEPLOYMENT.md)

This page is the concise reference for workflow triggers, gate ownership, and
exact-SHA selection. It intentionally does not duplicate the deployment
runbook's staging, health, rollback, backup, or recovery commands.

## Provider ownership

GitHub-hosted runners execute public pull-request CI, the exact-SHA Release
Gate, and Production CD. A read-only `prepare-source` job stages the exact PR
commit and pinned Git fixture without executing repository code. Public test
jobs run that archive with `permissions: {}`. Release Gate jobs use fresh
`ubuntu-24.04` runners without production secrets. Production CD runs only
after a successful `main` Release Gate or a guarded manual dispatch, and reads
its deployment key and reviewed host-key pin from the `Production` environment.
Self-hosted runners remain for scheduled reliability and separately authorized
incident-evidence jobs.

## Public repository readiness

The repository is public. These controls remain current:

- Keep public pull-request CI on `ubuntu-latest`. Only the source-staging job
  has `contents: read`; it checks out the advertised PR ref without persisting
  credentials, fetches the pinned recovery fixture if required, verifies the
  exact SHA, and archives the source. It executes no repository code. Both test
  jobs use that archive with `permissions: {}` and no repository secrets. Never
  run public PR code on persistent runners or while a token is available.
- Keep Release Gate and Production CD manual dispatches restricted to `main`.
  Public PR code runs only in the tokenless GitHub-hosted CI jobs and never
  receives Production environment secrets.
- In GitHub Actions policy, explicitly allow `pull_request_target` for the
  public repository after reviewing the base-branch workflow. GitHub's default
  policy blocks this event for public repositories unless an applicable policy
  allows it. Do not replace it with an untrusted `pull_request` workflow that
  can select persistent runners.
- Verify main-branch rules externally: require review and both current PR CI
  jobs, block force pushes and deletion, and restrict bypass. The Release Gate
  runs after a push to `main`, then successful qualification can deploy through
  Production CD; it is not a pre-merge status check in the current design.
- Run current-working-tree and full-history secret scans. Review every finding;
  rotate and remove any real credential before publication. Review tracked
  audit archives and spreadsheets for private operational or customer data.
- Keep the verified VPS IPv4 address in the non-secret `DEPLOY_HOST` variable on the
  `Production` environment. Store `DEPLOY_SSH_PRIVATE_KEY` and
  `DEPLOY_SSH_KNOWN_HOSTS` as environment secrets. The workflow validates the
  key and a matching known-hosts entry, uses strict host-key checking, and
  removes temporary credential files after the job. Never generate trusted
  host keys from an unauthenticated `ssh-keyscan` result.
- The incident-evidence workflow deliberately requires a private repository.
  Making this repository public disables its issue-triggered production
  collector. Move incident intake to a private approved channel before changing
  visibility; do not weaken its privacy guard.

Remote visibility, Actions event policy, branch rules, and artifact approval
remain owner-operated GitHub settings. They are not changed by this local
preparation.

## Workflow inventory

### Dependency updates

Dependabot uses [`.github/dependabot.yml`](../.github/dependabot.yml) with the
`bun` ecosystem at `/` to resolve the complete Bun workspace and its root
`bun.lock`. Version-update checks run weekly, with at most five open
version-update pull requests; security updates retain GitHub's separate limits.
Do not add a workspace-local package-manager lockfile: all builds and CI
installs use the frozen root Bun lockfile. Dependency updates require the
ordinary checks and release authorization; Dependabot does not merge or deploy
them.

The `pip` ecosystem at `/backend` maintains the Python locks:
`requirements.in` and `requirements-test.in` hold the top-level ranges, and
`requirements.txt` and `requirements-test.txt` are universal, hashed
`uv pip compile` locks that every image and CI install consumes with
`--require-hashes`. After editing an input, regenerate both locks with
`bun run lock:py`. The `docker` and `docker-compose` ecosystems refresh the
digest-pinned base and service images, each grouped into one pull request.
`bun run check:compose` fails if a pulled image loses its `@sha256` digest or
one tag is pinned to two digests, for example when only one ecosystem's pull
request has moved `nginx:1.31.10-alpine`.

### Application workflows

All seven workflows live in [`.github/workflows/`](../.github/workflows). Public
pull-request checks, Release Gate, and Production CD use GitHub-hosted runners.
Self-hosted runners remain only for scheduled reliability checks and the
separately authorized production incident-evidence collector.

| Workflow file                                                               | `name:`                        | Trigger                                                                            | Runner                                                          | Release role                                                                  |
| --------------------------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [`ci.yml`](../.github/workflows/ci.yml)                                     | `CI`                           | `pull_request_target` → `main`; `workflow_dispatch`                                | `ubuntu-latest` (read-only source staging; tokenless test jobs) | Fast PR gate: `Repository checks` then `Navigation regression gate`           |
| [`release-gate.yml`](../.github/workflows/release-gate.yml)                 | `Release Gate`                 | `push` → `main`; `workflow_dispatch` on `main` only                                | Four isolated `ubuntu-24.04` runners                            | Blocking quality, coverage, desktop/PWA E2E, and responsive E2E jobs          |
| [`cd.yml`](../.github/workflows/cd.yml)                                     | `Production CD`                | `workflow_run` on `Release Gate`; `workflow_dispatch` with `release_sha` on `main` | `ubuntu-24.04` in `Production`                                  | Exact-SHA staged production deployment                                        |
| [`quarantine.yml`](../.github/workflows/quarantine.yml)                     | `Quarantine E2E`               | `schedule` 02:17 UTC; `workflow_dispatch` on `main` only                           | `alphatrade-ci`                                                 | Warn-only quarantined Playwright; cannot authorize deployment                 |
| [`navigation-stability.yml`](../.github/workflows/navigation-stability.yml) | `Navigation Stability`         | `schedule` 02:17 UTC; `workflow_dispatch` on `main` only                           | `alphatrade-ci`                                                 | Cross-browser navigation stability signal; cannot authorize deployment        |
| [`incident-remediation.yml`](../.github/workflows/incident-remediation.yml) | `Production Incident Evidence` | `issues` opened/reopened by the monitoring bot                                     | `ubuntu-latest` (authorize), `alphatrade-prod` (collect)        | Sanitized incident evidence bridge; see [AWS monitoring](./AWS_MONITORING.md) |
| [`security.yml`](../.github/workflows/security.yml)                         | `Security Checks`              | `push` → `main`; `pull_request` → `main`; weekly `schedule`                        | `ubuntu-latest`                                                 | Secret scanning (`gitleaks`) and CodeQL (`python`, `javascript-typescript`)   |

## Release model

Production deploys an exact successful Release Gate commit; it does not deploy
a branch tip selected later and does not promote prebuilt CI images.

```text
push to main
  -> all required Release Gate checks pass on isolated GitHub-hosted runners
  -> completed Release Gate workflow_run
  -> Production CD in the GitHub Production environment
  -> fetch and verify workflow_run.head_sha
  -> deploy-commit exact-SHA staged release
```

Pull-request CI never deploys. The runner trust boundary is documented separately in
[Self-hosted CI and production runners](./CI_CD_SELF_HOSTED_RUNNERS.md).

## Gate ownership

| Layer                                    | What it proves                                                                                                                          | What it does not prove                                                                              |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Fast GitHub CI                           | Pull-request unit tests/typechecks, docs/API contract, builds, Compose configuration, and the `@navigation` Playwright regression suite | Docker-backed coverage, PostgreSQL integration, blocking browser E2E, restore drill, live providers |
| `Release Gate` / local `bun run test:ci` | Push-to-main documentation, API contract, build, coverage, PostgreSQL integration, and blocking Playwright E2E in blocking jobs         | Production state and restore drill                                                                  |
| Local `bun run test:operational`         | Isolated PostgreSQL dump/restore and current migration head; test RustFS/reference checks when Docker is available                      | Production backup, Neon, SharePoint credentials, provider recovery                                  |
| Production CD                            | Exact-source validation, staged build, activation, migration/startup, and bounded health gates                                          | Automatic database backup/downgrade, worker progress, complete business smoke test                  |

The coverage job runs the complete backend and auth PostgreSQL integration
cohorts while collecting coverage. Backend tests run on the Compose service
network and retrieve measured coverage and JUnit reports with `docker cp`,
avoiding dependence on host-published database ports. The integration launcher
migrates one disposable database, collects the exact current test inventory,
and assigns whole test modules to four duration-weighted shards. Each shard
uses an isolated database cloned from that migrated template; all measured
coverage reports contribute to source verification and the unchanged 80%
changed-line gate. A same-run plan and checksums bind every passing JUnit and
Cobertura report to the candidate SHA and verify that all collected cases ran.
Auth coverage remains a separate, complete PostgreSQL cohort. Auth coverage uses
`scripts/run-auth-coverage.sh` with its own disposable project and existing
DB/migration services, then validates reports for host source/diff checks. The
80% changed-line policy and package floors remain unchanged; local `test:auth`
still has optional-PG behavior. Production topology is unchanged. The Release
Gate's pip and Bun caches retain downloaded packages only; their keys include
the operating system, runtime, and dependency lock inputs, and they are used
only by trusted `main` Release Gate runs. Public PR jobs do not read or write
these caches. See
[Test automation](./TEST_AUTOMATION_STATUS.md#coverage-policy) for the execution
and evidence boundary.

Blocking Playwright is split across two isolated runners. The desktop job retains
all stateful journeys at one worker and runs the PWA suite. The responsive job
contains only the existing read-only `mobile-responsive.spec.ts` projects and
runs those viewport checks in parallel. The baseline project/test inventory
must equal the union of both job inventories; do not shard stateful desktop
journeys without proving their data isolation and idempotency.

The release gate is mandatory before pushing a production candidate:

```bash
bun run test:ci
```

Run the operational drill separately when database, migration, backup, or
restore behavior changes:

```bash
bun run test:operational
```

## Fast CI workflow

If local Docker has exhausted automatic network pools, set `TEST_NETWORK_SUBNET`
to an unused private CIDR per concurrent run. The disposable Compose projects
use that subnet sequentially for integration, auth coverage and browser tests.
Leave it unset for automatic allocation. Existing networks stay untouched.

`CI` uses `pull_request_target` for pull requests to `main`. Its `prepare-source`
job uses `contents: read` to check out the advertised PR-head ref and its parent
for manual-dispatch UI comparisons, fetch the
required recovery fixture, verify the exact source SHA, and upload a short-lived
source archive. Checkout credentials are not persisted; this job executes no
repository code. The `Repository checks` and `Navigation regression gate` jobs
run on `ubuntu-latest` with `permissions: {}` for PRs and manual dispatches.
They download the archive, verify the same exact SHA, and then execute it. No
CI test code receives a repository token or secret. The separate Release Gate
applies the same source-identity rule. For changed-line coverage, it points
`origin/main` at the verified candidate's first parent while keeping the
worktree on the candidate SHA.

The fast workflow runs both jobs on GitHub-hosted runners:

- `Repository checks` — `bun run check:phase` for the repository-owned agent
  quality gate; backend non-integration tests; shared, Buyer, Admin, Super
  Admin, and auth-service checks; `bun run check:docs` and
  `bun run check:api-contract`; all application builds; and test and
  production Compose configuration validation.
- `Navigation regression gate` (`needs: quality`) — `bun run test:e2e:navigation`,
  the `@navigation` Playwright suite against `e2e/navigation-regressions.spec.ts`
  on Chromium with `failOnFlakyTests`, so a pass on retry still fails.

Coverage, PostgreSQL integration, and blocking E2E run in the separate Release
Gate workflow on pushes to `main`. The backend integration cohort is collected
once and run across four isolated database shards inside coverage; the auth
PostgreSQL tests execute once. Coverage also verifies all same-run, exact-SHA
evidence. Quality/build, coverage with integration evidence, and both E2E jobs must all succeed
before the workflow can trigger CD. Quarantine E2E runs
from `quarantine.yml` on a schedule or manual dispatch
and is warn-only. Cross-browser navigation stability runs from
`navigation-stability.yml` daily at 02:17 UTC and is also not a Release Gate
job. The operational restore drill is manual and cannot
authorize deployment.

The Release Gate quality job runs the same `bun run check:phase` command before
its documentation, contract, and build checks. This keeps toolchain failures
visible on pull requests and on the exact SHA that can trigger production CD;
the gate does not rely on a developer's global ESLint, Ruff, Pyright, or
formatter installation.

## Release Gate parallelism

The blocking Release Gate contains four mandatory jobs.

- `quality` runs `bun run check:phase` and `bun run build`. The quality ratchet
  runs ESLint and Pyright once, checks their exits, and enforces warning ceilings.
- `coverage` enforces package and changed-line coverage floors, runs four
  duration-weighted backend PostgreSQL shards and the auth PostgreSQL cohort,
  and validates the same-run, exact-SHA reports.
- `blocking-e2e` runs the desktop/stateful Playwright project and PWA suite.
- `blocking-e2e-responsive` runs the read-only mobile viewport project matrix.

The integration tests used to run twice: once with coverage and again in the
standalone integration job. In [run 42509931596](https://github.com/nirzaf/alphatradeportal/actions/runs/42509931596),
both backend executions reported 1,608 passing tests. The coverage job's auth
suite passed 153 tests, including the two integration files (59 tests) also
invoked by the standalone job. A later release replaced the duplicate execution
with a separate evidence verifier. The coverage job now verifies the same
checksum-bound reports directly in its workspace, before archiving them.

Every Docker-backed job uses a unique Compose project name on its own ephemeral
GitHub-hosted VM and Docker daemon. Teardown removes only that project's
resources; the VM is discarded after the job. A failed job still fails the
Release Gate. Coverage tests, integration-evidence validation, and Playwright
tests remain strict.
Failure diagnostics and copies of already verified integration reports upload
on a best-effort basis. Incident evidence uploads retain their strict contract
as part of the incident workflow's privacy and recovery handoff.

The coverage job runs frontend workspaces in sequence. Each workspace writes
its own report and enforces its coverage floors before the aggregate
changed-line check.
Backend and auth PostgreSQL coverage continue to run in separate disposable
projects, in sequence.

The parallel jobs are safe because each runs on a separate ephemeral hosted
VM with isolated workspace and Docker ownership. The Compose-based self-hosted
runner topology remains for scheduled reliability and incident evidence; it is
not on the Release Gate or Production CD path.

### Measured Release Gate baseline — 2026-11-12

Five successful releases before the evidence-verification change had a median
38m49s Release Gate and 48m43s from workflow creation through Production CD.
The jobs ran serially on the same `alphatrade-ci` runner. The latest sample was
[run 43201758458](https://github.com/nirzaf/alphatradeportal/actions/runs/43201758458).

| Job                                   | Five-run median |
| ------------------------------------- | --------------: |
| Coverage and changed-line gate        |          22m38s |
| Blocking Playwright                   |          12m21s |
| Release quality and build             |           3m56s |
| Separate PostgreSQL evidence verifier |             14s |
| Production CD                         |           7m39s |

### Measured Release Gate baseline — 2026-11-08

GitHub job timestamps for five consecutive successful exact-SHA runs show a
50m24s median from the first job start to the final job completion (range
49m49s–50m59s). Each job ran on the same runner, `7ec52ec07d27`; the four
blocking jobs did not overlap. The first job started 2–3 seconds after run
creation, so runner execution capacity—not initial workflow queueing—was the
measured bottleneck.

| Job                                                         | Five-run median | Observed range |
| ----------------------------------------------------------- | --------------: | -------------: |
| Coverage, including backend PostgreSQL integration coverage |          20m02s |  19m46s–21m04s |
| Standalone PostgreSQL integration                           |          15m29s |  14m56s–15m42s |
| Release quality and build                                   |           3m27s |    3m25s–3m35s |
| Blocking Playwright                                         |          11m05s |  10m40s–12m04s |

Runs: [42509931596](https://github.com/nirzaf/alphatradeportal/actions/runs/42509931596),
[42500488953](https://github.com/nirzaf/alphatradeportal/actions/runs/42500488953),
[42488818694](https://github.com/nirzaf/alphatradeportal/actions/runs/42488818694),
[42473688322](https://github.com/nirzaf/alphatradeportal/actions/runs/42473688322),
and [42463834457](https://github.com/nirzaf/alphatradeportal/actions/runs/42463834457).

The latest pre-optimization sample, [run 42564739549](https://github.com/nirzaf/alphatradeportal/actions/runs/42564739549),
took 52m28s from first job start to final job completion: PostgreSQL integration
16m11s, coverage 20m36s, quality/build 3m36s, and blocking Playwright 11m59s.
Removing the repeated integration execution is expected to save approximately
the historical standalone-job median of 15m29s; a hosted run using the optimized
workflow must confirm the actual result. The remaining runner-capacity
opportunity requires a second isolated executor with its own workspace and
Docker daemon; no such CI runner is registered currently.

## Agent feedback and quality policy

The fast local loop is intentionally separate from release qualification:

```bash
bun run check:agent
bun run test:affected -- --base origin/main --dry-run
```

`test:affected` prints the reason for every selected check and uses a
conservative full-gate selection for authentication, shared API/query state,
migrations, workflows, Compose, infrastructure, root manifests, and unknown
paths. It is advisory only; `bun run check:phase` and `bun run test:ci` remain
mandatory before release.

The phase gate runs `check:quality-ratchet`, which compares normalized
ESLint/Pyright JSON snapshots with `scripts/quality-baseline.json`. Errors,
new warning category/file pairs, and warning increases fail the gate. The
checked-in snapshot is a ceiling, so reductions are accepted without a
baseline-only change; a baseline increase is not an accepted way to make a
release green. This keeps the gate stable when dependency type information
removes existing warnings on one runner but not another.

Blocking Playwright uses native `failOnFlakyTests`. A test that passes only
after a retry fails the blocking command even though the retry can preserve
diagnostic evidence. `E2E_RETRIES` is bounded to 0–2, quarantine remains a
separate warn-only suite, and the repository-owned stability command runs the
fixed critical journeys for at least ten isolated zero-retry iterations.

Ordinary Release Gate and quarantine artifacts are uploaded only on job
failure, with three-day retention. Failure screenshots, traces, videos, and
service logs remain available; successful runs do not create duplicate stored
artifacts. Incident evidence keeps its stricter independent privacy contract.

## Main-branch governance

The repository owns critical-path review coverage in [`.github/CODEOWNERS`](../.github/CODEOWNERS)
and requires the [pull-request template](../.github/PULL_REQUEST_TEMPLATE.md)
for problem scope, affected domains, tests, commands, API/migration/
localization impact, rollback, phase evidence, and production-data disclosure.
The intended GitHub rules are:

- require a pull request before merging to `main`;
- require both current PR `CI` jobs (`Repository checks` and
  `Navigation regression gate`) and an up-to-date branch;
- require CODEOWNERS review for protected operational/data paths where the
  repository plan permits it;
- block force-push and branch deletion; and
- retain an explicit, auditable repository-owner emergency bypass.

The current repository API does not expose branch-protection/ruleset details on
the available plan (HTTP 403). Therefore these remote settings are
`EXTERNAL ACTION REQUIRED`; the code-owned files and local contract tests do
not pretend that GitHub enforcement is already active. The post-merge
`Release Gate` → exact-SHA `Production CD` dependency remains unchanged.

## Dependency installation guard

All CI and image builds use the repository-pinned Node.js and Bun versions.
When a dependency-install failure occurs, inspect the failing step rather than
assuming the package manager is the cause. The release containers previously
exposed a native-module failure because workspace installs executed the
optional `better-sqlite3` lifecycle path inside Node-on-Alpine images. The
prebuild request timed out, then the fallback compiler path failed when
Python/build tools were unavailable. The E2E service also repeated a full
dependency install when it started, turning the same avoidable failure into a
blocking browser gate failure.

The release invariant is now:

- PostgreSQL-backed auth and static frontend images install with
  `--frozen-lockfile --ignore-scripts` when their dependency scripts are not
  needed.
- The Auth image uses Bun's frozen lockfile install with lifecycle scripts
  disabled, so the optional SQLite peer cannot trigger a native build.
- The E2E image installs dependencies once during image construction.
- The E2E runtime command only invokes Playwright; it never reinstalls the
  workspace or dependencies.
- `bun run check:compose` fails if the E2E command contains a runtime
  dependency installation.

The root [`.dockerignore`](../.dockerignore) excludes host virtual environments,
runner caches, coverage reports, and generated test artifacts from image build
contexts. These are not image inputs; keep required source and tracked assets
included. Recheck the E2E image build after changing these exclusions. On
2026-11-08, the local E2E build context fell from 718 MB to 63.39 MB (about 91%);
this is a local measurement, not a hosted-runner timing claim.

When this failure signature appears, inspect the actual Dockerfile and Compose
command first. Keep native compilation out of production images unless the
service truly needs it and the toolchain/build is deliberately provisioned.
Validate with `bun run check:compose`, the three affected Docker builds, and
then the complete `bun run test:ci`/Release Gate. Do not add a redundant install
at container startup.

## Production CD selection

`Production CD` starts automatically when the completed upstream workflow is
named `Release Gate`, its conclusion is `success`, its event is a `push`, its
branch and `head_branch` are `main`, and the configured branch filter matches.
If automatic CD is unavailable, an operator may manually dispatch Production CD
on `main` for the exact commit selected by that dispatch. The job validates the
40-character SHA and checks GitHub for a successful Release Gate for that SHA
on `main`, accepting either a push-triggered or manually dispatched run.

The deployment job runs on `ubuntu-24.04` in the GitHub `Production`
environment. It checks out the selected exact SHA, verifies the checkout, and
invokes:

```bash
bash infra/github-runners/deploy-commit "$RELEASE_SHA"
```

The `Production` environment must provide the non-secret `DEPLOY_HOST` and
`BASE_DOMAIN` variables, plus `DEPLOY_SSH_PRIVATE_KEY` and
`DEPLOY_SSH_KNOWN_HOSTS` secrets. The job validates the key and a matching
host-key entry, writes both to runner-temporary files with restrictive
permissions, and removes those files after the deployment job. The noninteractive
SSH key is unencrypted and grants root access required by the existing VPS
wrapper; protect it as a production credential inside the `Production`
environment. Populate the host-key secret from a trusted existing host-key
record or another independently verified source, not an unverified
`ssh-keyscan` result.

The exact staged sequence, four automated health gates, source-only rollback
boundary, and post-release evidence are maintained only in
[DEPLOYMENT.md](./DEPLOYMENT.md). Do not manually copy source to `/opt/ckc`
for a routine release.

Once the health gates pass and rollback handling is disarmed, Production CD
runs scoped best-effort storage maintenance. It cleans the idle dedicated CI
Docker daemon and AlphaTrade-owned deployment leftovers only; it never performs
a global prune on the shared VPS. Cleanup warnings remain visible in the CD log
without turning an already healthy deployment into a rollback.

## Production incident evidence workflow

`Production Incident Evidence` is independent of release authorization. It is
triggered by an opened/reopened private-repository issue, but the production job
runs only after a hosted authorization job verifies the dedicated monitoring
App's exact bot login and numeric user ID, both fixed incident labels, one valid
bridge marker, and a numeric issue number.

The production job does not check out repository source. It invokes only the
deployed `/opt/ckc/scripts/diagnose.py` in read-only incident mode, uploads the
bounded JSON for three days, posts a sanitized summary, and cleans its private
temporary directory. Issue title/body/comment text is not executable input.
Workflow permissions are limited to `contents: read` and `issues: write`.

This workflow cannot authorize Release Gate or Production CD and does not start
an agent, branch, pull request, or deployment. A fix still follows the exact
release model above. AWS ingestion and recovery closure are documented in
[AWS monitoring](./AWS_MONITORING.md).

## Reruns and release records

- A workflow rerun must retain the same reviewed event SHA.
- For manual CD recovery, run `gh workflow run cd.yml --ref main -f
release_sha=<exact-sha>` with the current `main` SHA. If that SHA has no
  successful Release Gate run, qualify it with `gh workflow run release-gate.yml --ref main`
  first and wait for the exact SHA to pass.
- If source changes are required, create a new commit, rerun the local release
  gate, and push the new commit to `main`.
- Never rewrite `.deployed-commit` or modify live source to bypass CD.
- Record the commit SHA, upstream runs, local gate results, CD outcome, health
  evidence, migration head, worker state, recovery coverage, and L4L identity
  comparison without recording secrets or personal payloads.

Use [DEPLOYMENT.md](./DEPLOYMENT.md) for failure handling and rollback, and
[MAINTAINER_LOG_OPERATIONS.md](./MAINTAINER_LOG_OPERATIONS.md) for the safe
read-only observation loop.
