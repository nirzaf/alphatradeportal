# Self-hosted CI/CD runners

For the operator-facing GitHub trigger, release, verification, and recovery
procedure, see [`GITHUB_CI_CD_OPERATIONS.md`](./GITHUB_CI_CD_OPERATIONS.md).

This repository uses two separate GitHub Actions runner trust boundaries:

| Runner label | Workloads | Production access |
|---|---|---|
| `alphatrade-ci` | tests, builds, isolated Docker Compose, Playwright | none |
| `alphatrade-prod` | trusted `main` deployment only | SSH to `/opt/ckc` through a read-only key |

The runners may live on the same VPS only inside separate containers. The CI
runner connects to a dedicated Docker-in-Docker daemon (`ci-dind`) and never
mounts `/var/run/docker.sock`, `/opt/ckc`, production volumes, `.env`, or a
production key. The production runner has no Docker socket and can only reach
the host through its explicitly mounted deployment key and reviewed SSH
known-hosts file. This is a practical same-host boundary, not equivalent to a
separate physical CI host or a VM with a separate kernel; a compromised VPS
kernel or Docker daemon remains a residual risk. A separate CI VM is preferred
when available.

The self-hosted workflows use shell-based exact-SHA fetching with the runner's
`github.token` (tokenized `git fetch --no-tags --depth=1` URL) and the runner's
pre-provisioned toolchains, so they do not depend on GitHub action archive
downloads for checkout or runtime setup. If artifact upload is added later,
review and pin the action to an approved immutable commit SHA.

## One-time VPS setup

Perform these steps as root on the production VPS. Do not put registration
tokens, private keys, or production environment values in the repository.

1. Create a root-owned runner directory and a non-root runner container. Keep
   the runner process as the image's `runner` user; do not use `--privileged`
   for `ci-runner` or `prod-runner`.
2. Obtain the current runner version and short-lived registration tokens from
   GitHub Repository → Settings → Actions → Runners → New self-hosted runner.
   Do not assume an old runner version. Use the version GitHub currently shows.
3. Create a root-only environment file outside the repository, for example
   `/etc/alphatrade-runners/runners.env`, mode `0600`:

   ```dotenv
   RUNNER_VERSION=<version shown by GitHub>
   RUNNER_URL=https://github.com/nirzaf/AlphaTradeBuyersPortal
   CI_RUNNER_TOKEN=<short-lived CI registration token>
   PROD_RUNNER_TOKEN=<short-lived production registration token>
   PROD_DEPLOY_KEY=/etc/alphatrade-runners/alphatrade-vps-deploy
   PROD_KNOWN_HOSTS=/etc/alphatrade-runners/known_hosts
   ```

4. Install the deployment public key in the host account's
   `/root/.ssh/authorized_keys` by appending one reviewed line. Preserve all
   existing lines and keep the file mode restrictive. The corresponding
   private key must be mode `0600` and root-readable only.
5. Populate `known_hosts` with a reviewed fingerprint for the host SSH target.
   Never use `StrictHostKeyChecking=no`.
6. Copy this directory to the runner build context and start the runner stack:

   ```bash
   install -d -m 0700 /opt/alphatrade-runners
   cd /opt/alphatrade-runners/infra/github-runners
   set -a; . /etc/alphatrade-runners/runners.env; set +a
   docker compose -f docker-compose.runners.yml build --pull
   docker compose -f docker-compose.runners.yml up -d ci-dind ci-runner prod-runner
   ```

   `ci-dind` is the only privileged service. Its named volume is
   `alphatrade_ci_docker_data`; it must never be connected to the production
   Docker daemon. Do not add `/var/run/docker.sock` to either runner service.

7. In GitHub, place the runners in a restricted repository runner group. Allow
   the `alphatrade-ci` label for CI and allow `alphatrade-prod` only for this
   repository and trusted deployment workflows. Configure the `production`
   Environment to permit only the `main` branch and require the organization's
   normal approval rules.
8. Set the `BASE_DOMAIN` variable on the `production` Environment to the
   approved public domain. No production `.env` is copied into Actions.

## Operations

```bash
cd /opt/alphatrade-runners/infra/github-runners
docker compose -f docker-compose.runners.yml ps
docker compose -f docker-compose.runners.yml logs --tail=100 ci-runner prod-runner
docker compose -f docker-compose.runners.yml restart ci-runner prod-runner
```

Runner tokens are needed only when a container is first registered or its
container filesystem is recreated. Registration state is retained while the
container remains intact. On removal, unregister it from GitHub and remove the
container; never reuse a token in logs or source files. Upgrade by selecting
the current GitHub-provided runner version, rebuilding the image, and
re-registering one runner at a time while keeping the other trust boundary
available.

## CI flow

`CI` runs on pull requests and pushes to `main`. Each isolated job fetches the
exact workflow SHA with a shallow tokenized HTTPS Git fetch (`x-access-token:${{ github.token }}`); this avoids
depending on the GitHub Actions checkout archive endpoint or runner-host
credentials. The quality job runs all
existing backend, auth, shared, frontend, build, and Compose checks. The E2E
suite remains available through the repository's explicit E2E scripts, but is
not run by the push/PR workflow or used as the production release gate.

The CI Docker daemon is isolated in `ci-dind`. Because a self-hosted runner
workspace persists, each job cleans Git state before checkout and removes
generated state after completion. CI must not run arbitrary fork code on the
production runner.

## Production flow and rollback

`Production CD` is triggered by a successful `CI` `workflow_run` for a push to
exactly `main`. It checks out `workflow_run.head_sha`, verifies that exact SHA,
and uses `infra/github-runners/deploy-commit` to archive and transfer only that
commit. The host wrapper:

1. verifies `/opt/ckc/.env` exists with mode `0600`;
2. creates a backup excluding `.env`, TLS material, and database/RustFS data;
3. runs the production environment pre-flight validator (`python3 scripts/validate_prod_env.py /opt/ckc/.env`);
4. validates Compose configuration;
5. builds the exact source archive;
6. runs migrations before serving the new containers;
7. starts only the `ckc` Compose project and performs bounded health checks.

It does not use `down --volumes`, global Docker prune, `latest` image tags, or
any command against `l4l`. The deployed SHA is recorded in
`/opt/ckc/.deployed-commit`. If health checks fail, the workflow fails and the
previous backup/release SHA is used with the documented rollback procedure in
[`DEPLOYMENT.md`](DEPLOYMENT.md); database downgrades are never automated.

## Required secrets and variables

Only these external values are required for runner infrastructure:

- `CI_RUNNER_TOKEN`: short-lived registration token for `alphatrade-ci`.
- `PROD_RUNNER_TOKEN`: short-lived registration token for `alphatrade-prod`.
- `PROD_DEPLOY_KEY`: host path to the root deployment private key, not its
  contents in GitHub or the repository.
- `PROD_KNOWN_HOSTS`: host path to reviewed SSH host keys.
- `BASE_DOMAIN`: GitHub production Environment variable used for post-deploy
  public health verification.

The deployment workflow pins `DEPLOY_HOST` to the reviewed VPS address whose
host key is mounted in `PROD_KNOWN_HOSTS`; it does not rely on Docker's host
alias for SSH identity verification.

Production runtime secrets remain in `/opt/ckc/.env` and are never exposed to
PR CI or written by the workflow. No super-admin password, database password,
JWT secret, Cloudflare credential, or API token is required by these workflows.

## Validation checklist

- [ ] Both runners are online with the correct labels and restricted group.
- [ ] CI runner has no host Docker socket, production mounts, or production
      environment variables.
- [ ] Production runner cannot receive PR jobs and its deployment key is
      read-only inside the container.
- [ ] `docker compose -f docker-compose.runners.yml config` succeeds using the
      root-only environment file.
- [ ] An explicit E2E run reaches `alphatrade-ci` and completes isolated cleanup.
- [ ] A successful `main` CI run deploys its exact SHA through the `production`
      Environment and records health evidence.
- [ ] A deliberately failed health check exercises the documented rollback
      path in a non-production test or staging environment.
