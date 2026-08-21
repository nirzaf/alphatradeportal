# GitHub CI and production CD operations

> **Status:** Current GitHub release-operations guide
> **Last code audit:** 2026-08-20
> **Documentation map:** [Documentation handbook](./README.md)
> **Detailed release procedure:** [Production deployment runbook](./DEPLOYMENT.md)

This guide explains the normal GitHub-triggered release and operator response.
Workflow files and
[`deploy-commit`](../infra/github-runners/deploy-commit) remain executable
authority.

## Release model

Production deploys an exact successful Release Gate commit; it does not deploy a branch
tip selected later and does not promote prebuilt CI images.

```text
push to main
  -> CI on alphatrade-ci for the push SHA
  -> successful completed Release Gate workflow_run
  -> Production CD on alphatrade-prod
  -> fetch and verify workflow_run.head_sha
  -> deploy-commit exact-SHA staged release
```

Pull-request CI never deploys. Production CD has no `workflow_dispatch` entry.

## Gate ownership

| Layer | What it proves | What it does not prove |
| --- | --- | --- |
| Fast GitHub CI | Unit/typecheck suites, docs/API contract, builds, Compose configuration | Docker-backed coverage, PostgreSQL integration, browser E2E, restore drill, live providers |
| `Release Gate` / local `npm run test:ci` | Documentation, build, coverage, integration, blocking E2E | Production state and restore drill |
| Local `npm run test:operational` | Isolated PostgreSQL dump/restore and current migration head; exercises the test RustFS bucket and database reference checks when Docker is available | Production backup, Neon, SharePoint credentials, provider recovery |
| Production CD | Exact source, production env validation, staged build, activation, migrations/startup, four health gates | Automatic DB backup/downgrade, worker/Loki/Grafana/L4L proof, complete business smoke test |

Run the local release gate before pushing:

```bash
npm run test:ci
```

Run the operational drill separately when database or recovery behavior
changes:

```bash
npm run test:operational
```

## Starting a release

1. Confirm the intended changes and local gates.
2. Confirm migrations are backward-compatible or obtain an approved database
   backup and recovery plan.
3. Record the current production `.deployed-commit` and narrow L4L identity
   snapshot.
4. Push the reviewed commit to `main`.
5. Observe `Release Gate` for that exact SHA.
6. After Release Gate succeeds, observe the `Production CD` workflow created by
   `workflow_run`.

Do not manually copy source to `/opt/ckc` for a routine release.

## CI workflow details

`CI` runs on `[self-hosted, linux, alphatrade-ci]` for pull requests and pushes
to `main`. It cleans its workspace, fetches only `GITHUB_SHA`, checks it out
detached, and verifies that `HEAD` equals `GITHUB_SHA` before any checks run.
The blocking and quarantine `Release Gate` jobs enforce the same identity
invariant, so a pull-request gate cannot accidentally validate the current
`main` checkout instead of the pull-request SHA.
For changed-line coverage, the full gate points `origin/main` at the verified
candidate's first parent; this supplies a deterministic merge base while the
worktree remains on `GITHUB_SHA`.

The fast workflow currently runs:

- backend non-integration tests;
- shared, buyer, Admin, Super Admin, and auth-service checks;
- `npm run check:docs` and `npm run check:api-contract`;
- all application builds; and
- test and production Compose configuration validation.

It does not call `npm run test:ci`; the separate `Release Gate` workflow executes
coverage, PostgreSQL integration, and blocking E2E before CD.

## CD selection and environment

`Production CD` starts only when all of these are true:

- the completed upstream workflow is named `Release Gate`;
- the upstream conclusion is `success`;
- `head_branch` is `main`;
- the upstream event is `push`; and
- the workflow run matches the configured `main` branch filter.

The deployment job:

- uses `[self-hosted, linux, alphatrade-prod]`;
- uses GitHub environment `production`;
- fetches `github.event.workflow_run.head_sha` with a depth-one exact-SHA fetch;
- verifies the detached checkout equals that SHA; and
- invokes the deployment wrapper with that SHA.

## Staged release and activation

The wrapper performs the following order:

1. Create, hash, upload, and verify the exact Git archive.
2. Extract to `/opt/ckc-deploy-staging/<sha>`.
3. Validate live `.env` with staged code.
4. Write staged `.release.env` and validate staged Compose.
5. Build staged source before any live mutation.
6. Snapshot the previous source to
   `/opt/ckc/deploy-backups/pre-<sha>.tar.gz`.
7. Activate through protected `rsync -a --delete`, excluding production
   secrets, backups, certificates, caches, and local data paths.
8. Write `/opt/ckc/.deployed-commit`.
9. Start project `ckc` with observability and `--no-build`; migration services
   execute through dependency conditions.
10. Run the automated health gates.

CD rebuilds the exact source on the production host. It does not promote an
image artifact built by CI.

## Automated health gates

The wrapper accepts the release only when:

- public compatibility `/api/health/ready` succeeds;
- `alphatrade-app` Docker health is `healthy`;
- `alphatrade-auth` Docker health is `healthy`; and
- the public buyer root returns HTTP 200.

Canonical operator paths are under `/api/v1`, especially
`/api/v1/health/ready`.

The worker has no Docker healthcheck and is not an automated deployment gate.
Migration-head SQL, Admin/Super Admin behavior, JWKS, providers, RustFS,
observability, and L4L identities also require operator verification when
relevant.

## Successful release verification

On the VPS:

```bash
cd /opt/ckc
cat .deployed-commit
npm run diagnose -- --production
docker inspect -f 'status={{.State.Status}} restarts={{.RestartCount}}' ckc-worker-1
docker ps --format '{{.ID}}\t{{.Names}}\t{{.Status}}' | awk '$2 ~ /^l4l-/'
```

Set `BASE_DOMAIN` in the shell and verify the canonical route:

```bash
: "${BASE_DOMAIN:?set BASE_DOMAIN in the shell}"
curl -fsS "https://api.${BASE_DOMAIN}/api/v1/health/ready"
```

Confirm `.deployed-commit` equals the workflow's exact
`workflow_run.head_sha`. Do not use `git rev-parse` as production evidence.

## Failure handling

| Failure point | Current behavior | Operator action |
| --- | --- | --- |
| Local gate | Nothing pushed or deployed | Fix locally; rerun the failed gate |
| CI | CD condition is false | Inspect CI; do not bypass with manual copying |
| CD before activation | Live source is unchanged | Fix the cause; rerun the same reviewed SHA or a corrective SHA |
| CD after activation | Automatic previous-source restore, rebuild, restart, and public readiness check | Preserve job output; verify rollback and production state |
| Automatic rollback failure | Wrapper prints source-backup path; job fails | Treat as incident and follow manual source recovery in `DEPLOYMENT.md` |
| Migration incompatibility | Source rollback may leave old code against new schema | Stop writers/traffic as required and use the approved DB recovery plan |

Do not retry repeatedly without identifying whether the failure occurred before
or after activation.

## Rollback boundaries

Automatic rollback is source-level only. It does not:

- create or restore PostgreSQL backups;
- downgrade Alembic or Better Auth schema;
- restore RustFS;
- select previous image tags; or
- reverse provider side effects.

The source snapshot excludes secrets, certificates, database data, RustFS data,
and backup directories. Database rollback must be a separately approved restore
or compatible migration operation.

## Database and storage precautions

Production CD does not run `pg_dump`. A database-risk release requires a
verified, encrypted, off-host dump created before pushing. The isolated
`npm run test:operational` drill is not a production backup but does exercise
the test RustFS bucket and reference checks when Docker is available.

The Neon job is a fail-closed (`pipefail` + `ON_ERROR_STOP=1`) destructive
logical mirror rather than retained history; retained point-in-time recovery
comes from `scripts/backup-postgres-archive.sh`. Media objects are covered by
the append-preserving `scripts/backup-rustfs-to-sharepoint.sh` workflow
(15-minute recent + nightly full reconcile via `rclone copy`, verified by
`scripts/verify-rustfs-backup.sh` and `scripts/verify-media-references.py`);
RustFS still uses a floating image tag. Record these operational dependencies
and tenant-provisioning gaps in release risk acceptance.

## L4L proof

Before and after release, capture only:

```bash
docker ps --format '{{.ID}}\t{{.Names}}\t{{.Status}}' | awk '$2 ~ /^l4l-/'
```

Do not inspect L4L logs, files, container internals, Compose configuration, or
data. Any changed identity or status is an incident stop condition.

## Reruns and corrective releases

- A GitHub rerun must retain the same reviewed event SHA.
- If source changes are required, create a new commit, rerun the full local
  gate, and push that commit to `main`.
- Never alter the live source to make a failed workflow appear successful.
- Never rewrite `.deployed-commit` manually except as part of reviewed incident
  recovery that also restores the matching source.

## Release record

Record without secrets:

- commit SHA and upstream CI run;
- local gate results;
- CD run and GitHub environment outcome;
- staged build/config result;
- source-backup path;
- automatic rollback outcome, if any;
- `.deployed-commit` and migration head;
- health and focused smoke results;
- worker status/restarts;
- database and object-storage recovery coverage; and
- L4L identity comparison.
