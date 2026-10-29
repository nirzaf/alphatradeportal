# Architecture model regeneration procedure

Use this document as the procedure for refreshing the architecture artifacts and
their evidence index. It describes how to regenerate them, not what the system
is; the model itself is [architecture understanding](./ARCHITECTURE_UNDERSTANDING.md).

> **Status:** Current procedure
>
> **Last code audit:** 2026-09-03
>
> **Backend migration head:** `047_stock_reserved_invariant`
>
> **Documentation authority:** [documentation handbook](../README.md) and
> [project README](../../README.md)

Use this procedure after architecture-affecting changes. It refreshes the
evidence first and derives summaries and diagrams from that evidence. It does
not turn generated diagrams or historical audits into sources of truth.

## 1. Regeneration triggers

Regenerate the current architecture documents when any of these boundaries
change:

| Boundary                                                | Controlling sources                                                                   |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Feature ownership or dependency direction               | `backend/app/modules/`, `backend/app/platform/`, `backend/tests/test_architecture.py` |
| HTTP composition or route ownership                     | `backend/app/main.py`, feature routers, `docs/openapi.json`                           |
| Worker topology, queue, lease, or cleanup               | `backend/app/worker.py`, module `worker.py` facades, notification outbox              |
| Order state, idempotency, invoice, or inventory effects | order state machine/router/models, inventory service, migrations                      |
| Database constraints, pools, timeouts, or readiness     | migrations, platform settings/database/health                                         |
| Error envelope or correlation                           | platform HTTP middleware/exceptions and shared API client                             |
| Browser failure containment                             | shared `ErrorBoundary` and each SPA `main.tsx`                                        |
| Auth/JWT/OTP/provider/shutdown                          | auth-service app/factory/lifecycle and platform auth policy                           |
| Diagnostics or migration discovery                      | `scripts/diagnose.py`, `scripts/migration_head.py`, their tests                       |
| CI, CD, activation, or rollback                         | GitHub workflows, deploy wrapper, Compose, Nginx                                      |
| Test architecture                                       | root scripts, test runners, Playwright configuration, coverage and restore scripts    |

Documentation-only wording changes do not require diagram regeneration unless
they alter a relationship represented by a diagram.

## 2. Establish the source snapshot

From the repository root, record the current commit and derive the migration
head:

```bash
git rev-parse HEAD
git status --short
python3 scripts/migration_head.py
```

The expected head for this 2026-09-03 audit is
`047_stock_reserved_invariant`. If the helper reports another head, update all
current architecture and reliability documents from the new migration before
continuing. Preserve unrelated worktree changes; do not clean or reset them.

## 3. Rebuild the claim-to-source evidence

Update [SYSTEM_MODEL_EVIDENCE.md](SYSTEM_MODEL_EVIDENCE.md) first. For every
changed claim:

1. cite the owning current file or executable command;
2. state confidence as source-confirmed, generated-contract, runtime-only, or
   unresolved;
3. avoid line-number links and machine-specific absolute paths;
4. separate repository facts from deployed environment observations;
5. retain unresolved facts explicitly instead of filling gaps by inference.

At minimum, re-check:

- Nginx path precedence and Compose services;
- exact feature DAG and facade enforcement;
- FastAPI and worker composition roots;
- auth trust/elevation and lifecycle shutdown;
- order transitions and inventory timing;
- transaction/outbox semantics and retries;
- migration constraints and dependency timeouts;
- stable errors, request IDs, readiness, and frontend error boundaries;
- diagnostics safety;
- API contract and test topology;
- exact-SHA CI/CD and automatic source rollback.

## 4. Refresh generated API facts

For route or schema changes:

```bash
PYTHONPATH=backend python3 scripts/export_openapi.py
pnpm run check:api-contract
```

If a document quotes contract size, compute it from `docs/openapi.json` and
record the date and source commit. The 2026-08-20 file at `b93342edc0ed`
contained 76 paths and 87 HTTP operations; that number is a dated observation,
not a fixed gate.

Update the [API guide](../API.md) and `PROJECT_FEATURES.md` sections 22 and 24
with the same change when behavior or navigation changes.

## 5. Refresh the current documents in dependency order

Use this order so summaries never lead evidence:

1. [System-model evidence](SYSTEM_MODEL_EVIDENCE.md)
2. [Architecture understanding](ARCHITECTURE_UNDERSTANDING.md)
3. [Living architecture checks](LIVING_ARCHITECTURE_CHECKS.md)
4. This regeneration procedure
5. DOT/SVG assets, only when their edits are authorized

Keep each current document focused:

- evidence index: claim-to-source traceability;
- architecture understanding: complete current model, flows, confidence, and
  residual unknowns;
- living checks: executable anti-drift gates;
- regeneration procedure: maintenance workflow.

Do not copy old test totals or deployed SHAs forward. A fresh result needs its
own date, commit, command, and environment.

## 6. Historical-report policy

The code review, mobile audit, Phase 2 audit, architecture health report, and
modular-monolith final report are immutable historical evidence except for
prominent metadata or corrections that prevent unsafe current use.

Each historical report must state:

- snapshot date and commit when known;
- when metadata was not recorded;
- that scores, counts, paths, and release statements are historical;
- which current documents supersede it;
- that obsolete rollback or deployment instructions must not be executed.

Never rewrite a dated test result to look current.

## 7. Diagram regeneration

When DOT/SVG changes are authorized, reconcile all labels against the updated
evidence index before rendering. Current diagrams must show the dedicated
worker, auth-service provider boundary, correct order transitions, and current
service ownership.

```bash
for file in docs/architecture/*.dot; do
  dot -Tsvg "$file" -o "${file%.dot}.svg"
done
```

Open the rendered SVGs and check clipped labels, edge direction, legend text,
and stale migration/provider/deployment terms. If assets are outside the
change scope, leave them untouched and add a lag notice to the Markdown model.

## 8. Validation

Run the targeted architecture and documentation gates:

```bash
pnpm run check:docs
test "$(python3 scripts/migration_head.py)" = "047_stock_reserved_invariant"
PYTHONPATH=backend python3 -m pytest -q backend/tests/test_architecture.py
pnpm run check:api-contract
git diff --check
```

Add proportional behavior checks when code changed:

```bash
pnpm run test
pnpm run build
pnpm run test:integration
pnpm run test:e2e
```

Use `pnpm run test:ci` for the complete local release gate and
`pnpm run test:operational` for backup/restore verification. GitHub CI covers
unit/typecheck/build/documentation/API/Compose checks; it does not replace the
local Docker-backed integration, E2E, and full coverage gates.

## 9. Current unresolved items

Carry these as unknowns until direct evidence resolves them:

- deployed `enable_inventory` value;
- external provider delivery after acceptance;
- a runtime writer/cadence for `retention_snapshots` beyond seed data;
- any DOT/SVG lag when diagram edits were not part of the refresh.

Do not list outbox retry timing, worker ownership, migration-head derivation,
frontend render containment, auth shutdown, diagnostics redaction, or GitHub
deployment as unknown: those now have direct current source and test evidence.
