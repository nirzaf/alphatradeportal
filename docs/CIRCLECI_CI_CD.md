# CircleCI CI and production CD

> **Status:** Current CircleCI release-operations guide
> **Last code audit:** 2026-08-26
> **Documentation map:** [Documentation handbook](./README.md)
> **Canonical release procedure:** [Production deployment runbook](./DEPLOYMENT.md)

CircleCI is the active automatic CI/CD provider for this repository. The
CircleCI cloud machine executor runs the automated release gates, and only a
successful `main` workflow can invoke the existing exact-SHA deployment
wrapper. Blocking browser E2E is an operator responsibility before the release
is pushed or merged to `main`. The VPS-hosted GitHub Actions runners remain
provisioned but idle.

## Pipeline contract

```text
CircleCI checkout at CIRCLE_SHA1
  -> documentation/localization gate
  -> API contract gate
  -> build gate
  -> coverage gate
  -> PostgreSQL integration gate
  -> deploy job only on main
  -> exact SHA to infra/github-runners/deploy-commit
  -> staged VPS release and existing health gates
```

The deploy job does not rebuild a branch tip, access the VPS Docker socket, or
read production `.env` data. It reuses the reviewed host wrapper, which keeps
production-only secrets, databases, RustFS data, certificates, backups, and the
unrelated `l4l` Compose project outside the CircleCI workspace.

The release checks are separate CircleCI steps so a slow stage remains visible
and cannot hide later diagnostics behind the provider's per-step log limit. The
PostgreSQL integration gate starts only the disposable database container and
uses the repository's direct-host integration path, avoiding redundant backend
image builds while preserving the same migrations and tests. CircleCI does not
install browser binaries, run Playwright, or upload Playwright reports.

## Local pre-release browser check

Before pushing or merging a change that will trigger a production deployment,
the developer or operator must run the blocking browser suite locally and
confirm that it succeeds:

```bash
npm run test:e2e:blocking
```

Playwright, its tests, and the local E2E Compose services remain part of the
repository. CircleCI intentionally does not run browser E2E or the local
quarantine suite; documentation/localization, API contract, build, coverage,
and PostgreSQL integration remain automated blocking release gates.

## CircleCI project setup

The repository configuration is [`.circleci/config.yml`](../.circleci/config.yml).
In the CircleCI organization, follow the `AlphaTradeBuyersPortal` project and
choose the option to use the repository's `.circleci/config.yml`. CircleCI
cannot activate the project until that file exists on the selected remote
branch.

Create a restricted context named `alphatrade-production` for the deploy job.
It must contain only these non-secret connection values:

| Variable | Value policy |
| --- | --- |
| `DEPLOY_HOST` | Reviewed production VPS host or address |
| `DEPLOY_USER` | Reviewed deployment account, currently `root` for the existing wrapper |
| `DEPLOY_BASE_DOMAIN` | Production `BASE_DOMAIN` value |

In Project Settings → SSH Keys → Additional SSH Keys, add exactly one
passphrase-free deployment key whose public half is authorized on the
production VPS. Associate it with the reviewed production host so CircleCI
maintains the host entry. The deploy job uses `add_ssh_keys`, refuses to run
unless exactly one additional key is present, and requires a non-empty
CircleCI-managed `known_hosts` file. Never place the private key in the
repository, a config file, a chat message, or a normal log variable.

Restrict the context to this project and keep the deployment key separate from
any source-control checkout key. Rotate the key and review the VPS authorized
key after suspected exposure.

## Release and rollback evidence

Before relying on CircleCI branch protection, configure the repository's
required status check to the successful CircleCI release workflow and verify a
non-deploy branch cannot reach the deploy job. A `main` deployment must record:

- CircleCI workflow and job URLs;
- `CIRCLE_SHA1`;
- the deployed `.deployed-commit` value;
- the existing public readiness, app/auth health, migration, worker, and L4L
  non-interference evidence.

Use [DEPLOYMENT.md](./DEPLOYMENT.md) for release verification and rollback. A
failed CircleCI deploy is handled by the wrapper's existing source rollback;
CircleCI does not add database downgrade, RustFS bucket swapping, or arbitrary
remote shell access.

## GitHub self-hosted runner state

`.github/workflows/ci.yml` and `release-gate.yml` now expose only guarded
manual workflows. Their jobs require `LEGACY_GITHUB_CI_ENABLED=true`, which is
unset by default. `cd.yml` additionally requires
`LEGACY_GITHUB_CD_ENABLED=true` and a successful push-triggered Release Gate.
This keeps the self-hosted `alphatrade-ci` and `alphatrade-prod` runners idle
without deleting their source-controlled infrastructure or emergency fallback
definition.

Do not enable the legacy variables while CircleCI is the active provider. If a
provider migration is required later, first update branch protection, run a
full gate on the replacement provider, and verify exact-SHA deployment
evidence before changing the variables.

## Validation

Validate the configuration locally before committing:

```bash
circleci config validate .circleci/config.yml
npm run check:docs
bash -n infra/github-runners/deploy-commit
```

The CircleCI deploy job requires the `alphatrade-production` context and the
project SSH key setup; configuration validation alone does not prove those
external settings or a production release.
