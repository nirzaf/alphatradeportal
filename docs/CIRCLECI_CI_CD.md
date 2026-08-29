# CircleCI CI and production CD

> **Status:** Inactive CircleCI fallback configuration
> **Last code audit:** 2026-08-26
> **Documentation map:** [Documentation handbook](./README.md)
> **Canonical release procedure:** [Production deployment runbook](./DEPLOYMENT.md)

GitHub Actions self-hosted runners are the active automatic CI/CD provider for
this repository. The CircleCI configuration is retained for reference but has
no active workflows. See [Self-hosted CI and production runners](./CI_CD_SELF_HOSTED_RUNNERS.md)
for the active release path.

## Inactive pipeline contract

```text
CircleCI automatic release workflows: disabled
```

No CircleCI job can deploy production. The active GitHub workflows retain the
reviewed host wrapper, exact-SHA checks, production-only secrets, databases,
RustFS data, certificates, backups, and the unrelated `l4l` Compose project
outside the CI workspace.

## Local pre-release browser check

Before pushing or merging a change that will trigger a production deployment,
the developer or operator must run the blocking browser suite locally and
confirm that it succeeds:

```bash
npm run test:e2e:blocking
```

Playwright, its tests, and the local E2E Compose services remain part of the
repository. Browser E2E is run locally before the active GitHub release gate;
documentation/localization, API contract, build, coverage, PostgreSQL
integration, and blocking Playwright E2E remain automated blocking gates in the
self-hosted release workflow.

## CircleCI project setup

The repository configuration is [`.circleci/config.yml`](../.circleci/config.yml).
The CircleCI project is not part of the active automatic release path. Do not
enable an automatic CircleCI trigger while the self-hosted GitHub workflows own
production releases.

Create a restricted context named `alphatrade-production` for the deploy job.
It must contain only these non-secret connection values:

| Variable             | Value policy                                                           |
| -------------------- | ---------------------------------------------------------------------- |
| `DEPLOY_HOST`        | Reviewed production VPS host or address                                |
| `DEPLOY_USER`        | Reviewed deployment account, currently `root` for the existing wrapper |
| `DEPLOY_BASE_DOMAIN` | Production `BASE_DOMAIN` value                                         |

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

The CircleCI project is inactive. Branch protection should require the
successful GitHub Release Gate workflow and verify a non-deploy branch cannot
reach the deploy job. A `main` deployment must record:

- CircleCI workflow and job URLs;
- `CIRCLE_SHA1`;
- the deployed `.deployed-commit` value;
- the existing public readiness, app/auth health, migration, worker, and L4L
  non-interference evidence.

Use [DEPLOYMENT.md](./DEPLOYMENT.md) for release verification and rollback. The
active GitHub deploy is handled by the wrapper's existing source rollback; the
inactive CircleCI configuration does not add database downgrade, RustFS bucket
swapping, or arbitrary remote shell access.

## GitHub self-hosted runner state

`.github/workflows/ci.yml`, `release-gate.yml`, and `cd.yml` are the active
self-hosted workflows. The CircleCI project remains configured but has no
active workflows, preventing competing deployments.

If the provider changes again, first update branch protection, disable the
current provider, run a full gate on the replacement provider, and verify
exact-SHA deployment evidence before changing workflow ownership.

## Validation

Validate the configuration locally before committing:

```bash
circleci config validate .circleci/config.yml
npm run check:docs
bash -n infra/github-runners/deploy-commit
```

The inactive CircleCI deploy job is not part of production release validation.
The self-hosted workflow's runner labels, production environment, SSH controls,
and deployment wrapper remain the authoritative external settings.
