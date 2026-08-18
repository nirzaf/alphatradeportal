# Phase 2 Architectural Audit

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

Passing checks include `npm run build`, `npm run test`, backend non-integration tests (189, including architecture regression checks), shared tests (30), Buyer tests (26), Admin tests (41), Super Admin tests (13), Auth tests (43), frontend typechecks, OpenAPI generation, and contract drift validation.

## Remaining risks

- Docker is unavailable in the current environment, so integration, E2E, and coverage runtime gates could not be executed.
- Admin retains a compatibility `popstate` hydration listener because removing it caused tested modal/deep-link teardown regressions; URL writes are router-owned.
- Some lower-priority Super Admin and frontend response envelopes remain handwritten and should be migrated incrementally.

## Backend modularization progress

The backend refactor is proceeding as a modular monolith. Notifications now own notification HTTP, schemas, models, and outbox processing; Orders own lifecycle/state, overrides, reservation expiry, and order models; Catalog owns catalog queries and staged uploads; Media owns enhancement services; Buyers own the portal-user model; and Administration owns audit, auth-admin, runtime-settings, database-inspection, retention, and system-setting concerns. Platform packages own database/session infrastructure, pagination, observability/redaction, object storage, email transport, and secret cryptography. `app/model_registry.py` is the explicit SQLAlchemy/Alembic model-discovery composition point.

The legacy horizontal packages have been removed. The tightly coupled mapped model unit now lives in `app/modules/catalog/models.py`; it retains media and inventory records because their SQLAlchemy relationships are inseparable without a schema/API change. Inventory has an explicit ownership boundary: Catalog owns stock quantities and Orders owns reservation mutations/expiry, all gated by `enable_inventory` (disabled by default).

Authorization policy now lives in `app/modules/administration/permissions.py`, including the intentional buyer-identity dependency required to enforce Admin and Super Admin session elevation. The legacy `app/security/` package has been fully removed; authorization policy is not part of platform infrastructure.

The dependency direction is `modules -> platform`; platform packages do not import business modules. Main and worker are composition roots, while each feature module owns its routes, schemas, models, and domain jobs.
