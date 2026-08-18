# GitHub CI/CD operations

This document is the operator guide for the Alpha Trade Centre GitHub Actions
pipeline. It describes the supported release path, evidence to collect, and
safe recovery actions. Production deployments are intentionally driven by a
successful `main` release and are never started from an unreviewed pull
request.

Related references:

- [`CI_CD_SELF_HOSTED_RUNNERS.md`](./CI_CD_SELF_HOSTED_RUNNERS.md) — runner
  isolation and one-time infrastructure setup.
- [`DEPLOYMENT.md`](./DEPLOYMENT.md) — VPS preservation rules, preflight,
  rollback, and post-deployment checks.
- [`PRODUCTION_DEPLOYMENT.md`](./PRODUCTION_DEPLOYMENT.md) — production
  topology and service-specific verification.

## Pipeline policy

| Event | Workflow | Result |
|---|---|---|
| Pull request targeting `main` | `CI` | Tests, builds, and Compose validation; never deploys |
| Push to `main` | `CI` | Same quality gate for the exact pushed SHA |
| Successful `CI` for a `main` push | `Production CD` | Deploys that exact SHA through the production environment |

The E2E suite is deliberately excluded from CI/CD by project policy. It remains
available for an explicit, isolated run (`npm run test:e2e` or the documented
OTP-log variant), but it is not a release gate. Treat this as a known risk and
run it before high-risk browser or authentication releases.

## GitHub prerequisites

Verify these settings before relying on an automated release:

1. The repository has online self-hosted runners with labels
   `alphatrade-ci` and `alphatrade-prod`.
2. The `production` Environment allows only the `main` branch and applies the
   organization’s required approval rules.
3. The `production` Environment variable `BASE_DOMAIN` is set to the approved
   public domain. Runtime secrets remain on the VPS; do not add `.env`, database
   passwords, JWT secrets, Cloudflare credentials, or deployment private keys
   to GitHub Actions.
4. The production runner has only the reviewed SSH key and `known_hosts` mount
   described in [`CI_CD_SELF_HOSTED_RUNNERS.md`](./CI_CD_SELF_HOSTED_RUNNERS.md).
5. Branch protection requires the CI check before merging to `main`.

Use GitHub’s Settings → Actions → Runners page to verify runner status. A
registration token is short-lived and is needed only to recreate a runner; it
must never be committed or printed.

## Normal release: trigger through GitHub

### 1. Open and review a pull request

Push a feature branch and open a pull request targeting `main`. GitHub starts
`CI / Repository checks` on the pull request. Review the changed-file scope,
test output, security-sensitive changes, and the generated deployment artifact
set. Do not manually invoke production SSH from a pull-request job.

### 2. Merge to `main`

After review and a green pull-request check, merge the approved pull request.
The push to `main` automatically starts a second `CI` run for the merge commit.
The workflow fetches and tests the exact `GITHUB_SHA`; it does not test a moving
branch tip.

### 3. Wait for Production CD

When the `main` CI run completes successfully, GitHub emits the `workflow_run`
event that starts `Production CD`. CD verifies the source SHA and branch, waits
for the `production` Environment controls, then runs
`infra/github-runners/deploy-commit` on the `alphatrade-prod` runner.

The deployment wrapper creates a pre-release backup, preserves `/opt/ckc/.env`,
database and RustFS volumes, runs the production environment pre-flight
validator (`scripts/validate_prod_env.py` — env presence/parse, required
secrets, domain format, `OTP_TRACE_ENABLED` forbidden, SMS and mail provider
rules), validates Compose, runs the configured migration services, starts only
the CKC stack, and performs bounded health checks. The deployed commit is
recorded at `/opt/ckc/.deployed-commit`. The unrelated `l4l` Compose project is
never touched.

### 4. Observe the result in GitHub

In the repository’s Actions tab:

1. Open the `CI` run for the merge SHA and confirm every required job step is
   green.
2. Open the corresponding `Production CD` run and confirm the displayed
   `head_sha` matches the merge SHA.
3. Confirm the `production` Environment approval and deployment record.
4. Open the deploy step logs and check only non-secret evidence: source SHA,
   Compose validation, migration result, readiness checks, and final health.

There is no `workflow_dispatch` production deploy entry point. If GitHub marks
a transient job failure as retryable, use **Re-run failed jobs** on the same
workflow run after identifying the failure. Do not re-run a deployment after a
partial release without checking the VPS state and rollback evidence first.

## Optional manual checks

Run these from a trusted workstation or the isolated CI runner when the change
is browser-sensitive. They do not change production:

```bash
npm run test:e2e
npm run test:e2e:logs-otp
```

The autonomous E2E mode must use an isolated test stack and test-only OTP
tracing. Never enable OTP tracing in production and never copy OTPs, cookies,
JWTs, or provider credentials into an issue or workflow log.

## Post-deployment verification

Complete the checklist in [`DEPLOYMENT.md`](./DEPLOYMENT.md), including the
following evidence:

```bash
ssh -o IdentitiesOnly=yes -i "$DEPLOY_KEY" root@<vps> \
  'cd /opt/ckc && cat .deployed-commit && \
   docker compose -f docker-compose.yml -f docker-compose.prod.yml ps && \
   docker ps --format "{{.Names}} {{.Status}}" | sort'
```

Do not print `.env` or any secret-bearing container environment. Also verify:

- API readiness and the buyer, Admin, and Super Admin SPA responses through
  their public HTTPS hostnames.
- Auth JWKS and the relevant health endpoints.
- Nginx configuration and local Host-based routing when the release changes
  proxy behavior.
- Loki, Vector, and Grafana health; observability ports remain loopback-only.
- PostgreSQL and RustFS health, expected volume identity, and preservation of
  critical records.
- The `l4l` container IDs and uptimes are unchanged from the preflight record.
- Recent Docker/Loki logs contain no new startup, migration, readiness, or
  error pattern. Use the authenticated Super Admin log APIs for application
  correlation tracing; never expose raw LogQL or secret payloads.

Record the exact SHA, UTC timestamps, health results, correlation IDs for any
incident, and rollback decision in the protected release record—not in source
control.

## Failure and recovery matrix

| Symptom | Action | Release decision |
|---|---|---|
| CI fails | Fix the branch, push a new commit, and wait for a new exact-SHA CI run | No deploy |
| CI runner offline | Stop; restore the isolated runner using the runner operations guide | No deploy |
| CD is skipped | Confirm CI conclusion, event type, `main` branch, and Environment rules | Do not bypass the gate |
| SSH/host-key failure | Stop and repair the protected runner key or reviewed `known_hosts` | No deploy |
| Compose/migration failure | Preserve logs and VPS state; do not retry blindly | Roll back or remediate through the release procedure |
| Readiness/health failure | Stop public verification, inspect bounded logs and correlation IDs | Roll back to the recorded previous release |
| Partial release or repeated failure | Follow the rollback section in `DEPLOYMENT.md`; never downgrade PostgreSQL without a verified plan | Escalate as an incident |

Rollback must use a known release/backup and must not use `docker compose down
-v`, volume deletion, global Docker prune, or changes to `/opt/ckc/.env`.
Database schema rollback is never inferred from an application rollback; use a
tested backward migration or restore procedure only after confirming the backup.

## Enterprise release acceptance checklist

Before declaring a release complete, the operator or automation must be able
to answer “yes” to every applicable item:

- [ ] The tested commit and deployed commit are identical.
- [ ] CI passed on the exact SHA; no unreviewed workspace files were shipped.
- [ ] Production Environment restrictions and approvals were satisfied.
- [ ] The deployment key and host identity came from the protected store; no
      secret was printed or persisted in the repository.
- [ ] `/opt/ckc/.env` was preserved with its expected owner and mode.
- [ ] PostgreSQL, RustFS, and application data volumes were preserved.
- [ ] Migrations and service health checks completed successfully.
- [ ] Public host routing, auth readiness, and frontend bundles were verified.
- [ ] Loki/Vector/Grafana are healthy and remain private.
- [ ] `l4l` was proven untouched.
- [ ] Release evidence and rollback target were recorded.

If any mandatory item is unknown, the release is not complete. Stop, preserve
evidence, and investigate before committing another change or retrying a
production deployment.
