# Phase 2 Architectural Audit

> **Historical snapshot — superseded.** The original audit did not record its
> capture date, source commit, or toolchain versions. Its test totals and
> “refactor in progress” language are retained as Phase 2 evidence, not as a
> description of the current repository. The modular-monolith refactor was
> subsequently completed and is now enforced by architecture tests. Use the
> [documentation handbook](README.md), [project README](../README.md),
> [current architecture understanding](architecture/ARCHITECTURE_UNDERSTANDING.md),
> [system-model evidence](architecture/SYSTEM_MODEL_EVIDENCE.md), and
> [reliability contract](RELIABILITY.md) for current decisions.

## Audit

The repository already had a shared PostgreSQL boundary, centralized Better Auth mail delivery, explicit FastAPI schemas for many core resources, SPA history fallbacks in Nginx, and hardened shared request transport. The main architectural gaps were browser-owned identity reconciliation, inconsistent `/api` routing, handwritten wire DTOs, and manual URL state in the portals.

## Implementation

- Better Auth verification callbacks now call the idempotent `syncPortalIdentity` abstraction. Synthetic `@phone.invalid` identities are excluded, buyer role scope is enforced, values are normalized, retries are observable, and session-boundary reconciliation provides self-healing.
- FastAPI application routes use `/api/v1`; Better Auth remains under `/api/auth`. A narrow legacy rewrite preserves existing callers during migration. No `/api/v2` boundary was introduced.
- OpenAPI is regenerated from FastAPI and TypeScript contracts are generated with pinned `openapi-typescript@7.13.0`. CI runs the contract drift check.
- Buyer, Admin, and Super Admin applications use React Router wrappers and router URL APIs for navigable state. Nginx history fallbacks cover direct nested-route reloads.
- The obsolete browser email synchronization endpoint and client function were removed.

## Contract migration

Generated contracts live at `packages/shared/src/api/generated.ts`. Buyer order responses and key Super Admin responses now use generated wire types with explicit wire-to-domain mappings. UI models remain handwritten where they intentionally transform or present server data.

## Validation

Passing checks include `pnpm run build`, `pnpm run test`, backend non-integration tests (189, including architecture regression checks), shared tests (30), Buyer tests (26), Admin tests (41), Super Admin tests (13), Auth tests (43), frontend typechecks, OpenAPI generation, and contract drift validation.

## Remaining risks

- Docker is unavailable in the current environment, so integration, E2E, and coverage runtime gates could not be executed.
- Admin retains a compatibility `popstate` hydration listener because removing it caused tested modal/deep-link teardown regressions; URL writes are router-owned.
- Some lower-priority Super Admin and frontend response envelopes remain handwritten and should be migrated incrementally.

## Backend modularization progress

At the audited snapshot, the backend refactor was still described as
“proceeding.” The durable conclusion was the intended direction: feature-owned
business behavior, platform-owned cross-cutting infrastructure, an explicit
model-discovery composition point, and thin application/worker roots.

The current implementation completes that direction. Media assets and jobs
are owned by `backend/app/modules/media/models.py`; stock adjustments and
inventory operations are owned by `backend/app/modules/inventory/`; the
catalog owns product and product-image records. Authorization policy is now
owned by `backend/app/platform/auth/access.py`, while buyer identity remains in
the buyers module. Cross-feature imports use reviewed `public.py` or
`worker.py` facades, and `backend/tests/test_architecture.py` enforces the exact
acyclic dependency graph, composition roots, model ownership, and removal of
legacy horizontal packages.
