# Living architecture checks

Use this document for the repeatable executable checks that detect drift between
the architecture model and the checkout. The model those checks guard is owned by
[architecture understanding](./ARCHITECTURE_UNDERSTANDING.md), and its evidence
mapping by [system model evidence](./SYSTEM_MODEL_EVIDENCE.md).

> **Status:** Current executable-check guide
>
> **Last code audit:** 2026-09-03
>
> **Backend migration head:** `080_buyer_optional_names`
>
> **Documentation authority:** [documentation handbook](../README.md) and
> [project README](../../README.md)

These checks prevent the architecture model from drifting away from executable
evidence. Run commands from the repository root. Do not replace a failed check
with a historical test count or a production screenshot.

## 1. Required checks by change type

| Change                                       | Minimum checks                                                   | Documents to review                                                                         |
| -------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Any tracked Markdown                         | `pnpm run check:docs`                                            | [Documentation handbook](../README.md) index and affected current/historical classification |
| FastAPI route or schema                      | OpenAPI export, `pnpm run check:api-contract`, backend tests     | [API guide](../API.md), [project features](../PROJECT_FEATURES.md), evidence index          |
| Migration or database invariant              | Derived-head check, backend reliability tests, integration tests | Reliability, deployment, architecture understanding/evidence                                |
| Module import or ownership                   | Architecture test file                                           | Architecture understanding, evidence, modular closeout if historical context changes        |
| Order transition or inventory effect         | Backend unit plus PostgreSQL integration                         | Project features, API guide, reliability, architecture model                                |
| Worker, queue, retry, lease, or cleanup      | Worker/unit plus integration tests                               | Reliability, debugging, architecture model, deployment                                      |
| Auth policy, OTP, JWT, provider, or shutdown | Auth typecheck/tests and backend auth tests                      | API, registration, reliability, architecture evidence                                       |
| Frontend root or shared API errors           | Shared and all affected SPA tests/builds                         | Project features, reliability, architecture understanding                                   |
| CI/CD, Compose, Nginx, or rollback           | Workflow/config review, build, Compose validation                | Deployment, runner operations, reliability, architecture model                              |

## 2. Documentation and migration baseline

```bash
pnpm run check:docs
test "$(python3 scripts/migration_head.py)" = "060_sales_reporting_targets"
```

The migration helper derives the single head from revision/down-revision
relationships. Do not hard-code an older revision in restore drills or release
scripts, and do not describe any revision other than the derived head as
current: `check:docs` now fails on that claim. Migration 025 remains a
historical reliability-invariant source;
migration 031 owns the mail transaction ledger, migration 032 adds sanitized
correlation metadata and search indexes. Migration 033 owns the catalog
category replacement and product reassignment; migration 034 adds
privacy-safe buyer catalog analytics.

`check:docs` derives its other facts from the checkout as well — supervised
worker loops from `backend/app/worker.py`, mail-template names from
`auth-service/src/templates.ts`, documented command names from the workspace
manifests, the workflow inventory from `.github/workflows/`, and the production
worker container set from `docker-compose.prod.yml` plus
`observability/vector/vector.toml`. The derivations live in
[documentation facts](../../scripts/documentation-facts.mjs) and are covered by
[gate fixtures](../../scripts/check-docs.test.mjs) through
`pnpm run test:docs-tooling`. See the
[documentation handbook](../README.md) §Validation for the full list.

Evidence: [migration-head helper](../../scripts/migration_head.py),
[migration 025](../../backend/app/migrations/versions/025_reliability_invariants.py),
and [diagnostic tests](../../backend/tests/test_diagnostics.py).

## 3. Modular-monolith boundary gate

```bash
PYTHONPATH=backend python3 -m pytest -q backend/tests/test_architecture.py
```

This suite is the executable architecture contract. It verifies:

- the dependency DAG over the nine enforced feature packages exactly
  (`analytics` is standalone, outside the enforced graph), not as a permissive subset;
- no feature cycles;
- cross-feature imports only through `public.py` or `worker.py`;
- stable public-facade exports;
- platform independence from feature modules;
- thin `app/main.py` and `app/worker.py` composition roots;
- model ownership and complete registry import;
- reporting cannot mutate commerce; only exact SalesTarget create/patch calls
  and target-create/target-update/export commits are allowlisted;
- legacy horizontal packages and active imports remain absent.

For Group 2, the exact facade additions are Buyers'
`authorize_sales_write`, `capture_sales_snapshot`, `normalize_business_type`, `require_sales_owner`, and
Orders' `SalesPerformanceAdjustment`. Reporting adds no export or DAG edge.
Reporting owns goals, so its write invariant narrowly permits SalesTarget
create/patch ORM calls and exact sales-router target-create/update/export commits;
all commerce DML and other writes remain prohibited. The
[owned-goal boundary](./ARCHITECTURE_UNDERSTANDING.md#group-2-facade-and-owned-goal-boundary-2026-10-29)
lists the exact functions/calls. Group 2 composition/policy/architecture units
and full backend units passed; the parent also confirmed current-tree agent/docs
checks after concurrent peer path normalization. The 17-test Group 1 result below
remains historical for that earlier slice. Peer normalization was preserved, not
authored by this Group 2 documentation owner.

For the 2026-10-29 Group 1 provider reconciliation, the reviewed facade whitelist
adds only administration's `load_effective_access` / `lock_security_profile_rows`
and notifications' `notification_predicate`. The exact dependency map remains
unchanged. Keep symbol-list equality, platform independence, root-import and
cycle checks intact; do not relax them to permit internal imports. The current
[facade/provider map](./ARCHITECTURE_UNDERSTANDING.md#group-1-facade-and-provider-map-2026-10-29)
explains why platform owns actor checks/generic lock orchestration while domain
providers retain ORM and notification-content ownership.

Focused local verification on 2026-10-29 executed the architecture command
above: **17 passed**, with one ReportLab `ast.NameConstant` deprecation warning.
Documentation, scoped Prettier and Markdown whitespace checks also passed.
This verifies the architecture contract slice, not full Group 1 acceptance.

When this suite changes, update the DAG and ownership tables in the current
architecture documents in the same change.

## 4. Lifecycle and reliability gate

```bash
PYTHONPATH=backend python3 -m pytest -q \
  backend/tests/test_worker.py \
  backend/tests/test_reliability_invariants.py \
  backend/tests/test_object_storage.py \
  backend/tests/test_diagnostics.py
pnpm run test:auth
```

The source invariants behind these checks are:

| Invariant                                                                                                                                                                                                              | Controlling source                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FastAPI root runs no queue workers; its lifespan starts and stops the notification LISTEN/SSE listener                                                                                                                 | [FastAPI composition root](../../backend/app/main.py), [notification realtime](../../backend/app/modules/notifications/realtime.py)                                         |
| Three production worker services partition fourteen supervised loops by `WORKER_GROUP` (`notification`, `media`, `maintenance`); `core` is a one-release local compatibility role — see [deployment](../DEPLOYMENT.md) | [Worker composition root](../../backend/app/worker.py), [production Compose](../../docker-compose.prod.yml)                                                                 |
| Outbox claims, stale recovery, exponential scheduling, and five-attempt terminal state are durable                                                                                                                     | [Notification outbox](../../backend/app/modules/notifications/outbox.py)                                                                                                    |
| Pool/connect/command/readiness timeouts are explicit                                                                                                                                                                   | [Settings](../../backend/app/platform/settings/config.py), [database](../../backend/app/platform/database/database.py), [health](../../backend/app/platform/http/health.py) |
| RustFS requests have bounded SDK timeouts and attempts                                                                                                                                                                 | [Object storage](../../backend/app/platform/storage/object_storage.py)                                                                                                      |
| FastAPI, worker, and auth service release resources on shutdown                                                                                                                                                        | [FastAPI root](../../backend/app/main.py), [worker root](../../backend/app/worker.py), [auth lifecycle](../../auth-service/src/server-lifecycle.ts)                         |
| Production grants 30 seconds for service shutdown                                                                                                                                                                      | [Production Compose](../../docker-compose.prod.yml)                                                                                                                         |

## 5. Order and transaction gate

The state-machine source must continue to encode exactly:

```text
submitted -> approved, rejected, cancelled
approved  -> processing, cancelled
processing -> dispatched, cancelled
dispatched -> delivered
```

Rejection and cancellation require reasons. Inventory reservation occurs on
order creation when runtime-enabled. Fulfilment edits do not mutate inventory;
dispatch deducts shipped quantity and clears the full reservation;
rejection/cancellation release the full current reservation. The persisted
`inventory_reservation_active` marker is `NOT NULL` and owns later release or
dispatch behavior; do not infer stock timing from UI labels or runtime settings.

Run the full backend and PostgreSQL integration layers after changing these
rules:

```bash
pnpm run test:backend
pnpm run test:integration
```

Evidence: [state machine](../../backend/app/modules/orders/state_machine.py),
[order lifecycle](../../backend/app/modules/orders/lifecycle.py), and
[inventory service](../../backend/app/modules/inventory/services.py).

## 6. Error, frontend, and diagnostics gate

The backend error contract retains compatible `detail` and adds `code`, safe
`message`, and `request_id`. Correlation headers must remain present.
All three frontend roots must remain wrapped by the shared localized
`ErrorBoundary`, and shared request errors must retain server request IDs.

```bash
pnpm run test
pnpm run build
pnpm run diagnose -- --help
```

`diagnose` is allowed to read release metadata, health, Compose status,
migration state, bounded order/job fields, and focused logs. It must not read
or print `.env`, arbitrary SQL results, personal payloads, credentials, OTPs,
or provider secrets.

Evidence: [exception handlers](../../backend/app/platform/http/exceptions.py),
[ErrorBoundary](../../packages/shared/src/components/common/ErrorBoundary.tsx),
[diagnostic script](../../scripts/diagnose.py), and
[debugging guide](../DEBUGGING.md).

## 7. Generated API contract gate

```bash
PYTHONPATH=backend python3 scripts/export_openapi.py
pnpm run check:api-contract
```

As a dated baseline only, `docs/openapi.json` contained **76 paths and 87 HTTP
operations** on 2026-08-20 at commit `b93342edc0ed`. Do not make that count a
failing invariant; routes legitimately evolve. Recompute it for architecture
evidence with:

```bash
python3 - <<'PY'
import json
from pathlib import Path

spec = json.loads(Path("docs/openapi.json").read_text())
methods = {"get", "post", "put", "patch", "delete", "options", "head", "trace"}
operations = sum(method in methods for item in spec["paths"].values() for method in item)
print(f"paths={len(spec['paths'])} operations={operations}")
PY
```

Record the source date and commit beside any count placed in a report.

## 8. Test-layer and release gate

| Gate                        | Scope                                                                             |
| --------------------------- | --------------------------------------------------------------------------------- |
| `pnpm run test`             | Backend non-integration, shared, three SPAs, auth typecheck/tests                 |
| `pnpm run test:coverage`    | Backend and package floors; changed-line coverage when `origin/main` is available |
| `pnpm run test:integration` | Disposable/current PostgreSQL schema, constraints, concurrency, durable queues    |
| `pnpm run test:e2e`         | Isolated Compose services and stateful browser journeys                           |
| `pnpm run test:operational` | Backup/restore and migrate-to-derived-head drill                                  |
| `pnpm run test:ci`          | Complete local documentation, build, coverage, integration, and E2E gate          |

Fast GitHub CI intentionally runs unit/typecheck/build/documentation/API/Compose
checks in `Repository checks` and the `@navigation` Playwright regression suite
in a second `Navigation regression gate` job, both on `alphatrade-ci`. The
separate `Release Gate` runs Docker-backed
integration, blocking E2E, and full coverage before deployment. Scheduled
`quarantine.yml` and `navigation-stability.yml` runs are non-blocking signals.
Production CD is
separate: it runs only after a successful `main` push Release Gate and deploys
that exact successful SHA.

Evidence: [root scripts](../../package.json), [CI workflow](../../.github/workflows/ci.yml),
[CD workflow](../../.github/workflows/cd.yml), and
[Playwright configuration](../../playwright.config.ts).

## 9. Exact-SHA deployment and rollback audit

Review these invariants whenever workflows or the deploy wrapper change:

1. CI checks out the event SHA detached.
2. CD consumes `workflow_run.head_sha` from a successful `main` push.
3. The production runner verifies its checkout equals that SHA.
4. The remote archive hash is verified.
5. Production configuration and image builds succeed in staging before live
   source mutation.
6. The previous source is snapshotted without secrets, certificates, backups,
   caches, or persistent data.
7. Activation uses `rsync` from the staged exact release.
8. Readiness, container health, and public route gates run after activation.
9. A failed post-activation gate attempts automatic previous-source restore
   and rebuild; database downgrade is not automatic.

Controlling source: [deploy wrapper](../../infra/github-runners/deploy-commit)
and the [deployment runbook](../DEPLOYMENT.md).

## 10. Diagram and model staleness

DOT/SVG files are supporting views, not authority. If diagram edits are in
scope, compare them with the current evidence index, regenerate the SVGs, and
validate syntax:

```bash
for file in docs/architecture/*.dot; do
  dot -Tsvg "$file" -o "${file%.dot}.svg"
done
```

If diagram edits are not authorized, leave the assets untouched and state that
they may lag the Markdown model. Never report an old diagram render as current
architecture evidence.

## 11. Completion record

For a release or architecture review, record:

- source commit and branch;
- migration head derived by the helper;
- generated-contract date and count, if quoted;
- commands actually run and their environment;
- skipped gates with the reason;
- whether production state was inspected separately;
- the exact documentation and generated artifacts changed.
