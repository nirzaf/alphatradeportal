# Modular Monolith Refactor — Final Report

> **Historical closeout snapshot — retained, not current release evidence.**
> This report proves the modular-monolith refactor at commit `c226e16b` on
> **2026-08-19**. Its API count, test totals, “unchanged” claims, rollback
> notes, and release verdict apply only to that checkout. Current authority is
> the [documentation handbook](../README.md), [project README](../../README.md),
> [architecture understanding](ARCHITECTURE_UNDERSTANDING.md),
> [system-model evidence](SYSTEM_MODEL_EVIDENCE.md), [living checks](LIVING_ARCHITECTURE_CHECKS.md),
> and [reliability contract](../RELIABILITY.md). The 2026-08-21 source audit
> confirms the enforced module DAG (now including `buyers → notifications`),
> migration head `030_business_lifecycle`, a dedicated worker, and an OpenAPI snapshot of
> **76 paths / 87 operations**; the latter is a dated generated-contract fact,
> not a permanent architecture invariant.

> **Date:** 2026-08-19 · **Refactor commits:** `f8941573`, `c226e16b` (and any
> subsequent enforcement commits) · **Verified at HEAD:** `c226e16b` +
> enforcement tests described in this report.
>
> Every statement below was verified by reading the current source tree and
> running the architecture suite in `backend/tests/test_architecture.py`
> (16 tests, all green) plus the full backend suite (287 passed, 30 deselected).

## 1. Purpose

Eliminate cross-cutting "horizontal" packages (`app/routers`, `app/services`,
`app/models`, `app/schemas`, `app/security`) in favor of vertical feature
modules, and make every cross-module dependency go through a reviewed public
facade so the dependency graph is an exact, enforced, cycle-free DAG.

## 2. Outcomes — what changed

- Legacy horizontal packages deleted: `app/{routers,schemas,models,services,security}`
  contain only `__pycache__` remnants.
- Feature modules created: `administration`, `buyers`, `catalog`, `inventory`,
  `media`, `notifications`, `orders`, `reporting` under `app/modules/`.
- Each module owns its ORM models, schemas, services, and routers; platform
  cross-cutting infrastructure lives in `app/platform/`.
- `app/main.py` is now a strict composition root wiring routers and public
  facades; `app/worker.py` is likewise a clean composition root.
- `docs/openapi.json` and `packages/shared/src/api/generated.ts` regenerate
  cleanly and the API contract gate is green.

## 3. Final module map and ownership

| Module           | Owns                                                                                                                                                                                      | Routers                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `administration` | `SuperAdmin`, `SystemSetting` (runtime settings), `audit_events`, `auth_audit_logs`, `retention_snapshots` read access, enhancement prompt defaults, database inspector, Loki-backed logs | `router.py` (super admin), `system_logs_router.py`, `business_content_router.py`        |
| `buyers`         | `User` (`portal_users`), buyer onboarding/approval/users flows, buyer list/status schemas                                                                                                 | `admin_router.py`, `onboarding_router.py`, `users_router.py`                            |
| `catalog`        | `Product`, `ProductCategory`, `ProductImage`, `ProductImageEnhancement`, `ProductImageJob`, `StagedProductUpload`, catalog V2, staged uploads, Gemini image enhancement                   | `products_router.py`, `router.py` (catalog), `uploads_router.py`                        |
| `inventory`      | `StockAdjustment`, reservation/deduction/release under `enable_inventory` flag                                                                                                            | (services only; no router)                                                              |
| `media`          | `MediaAsset`, `MediaAssetJob`, invoice-cache asset persistence, media asset enhancement                                                                                                   | `router.py`                                                                             |
| `notifications`  | `Notification`, `EmailOutbox`, `SmsOutbox`, provider-accepted `CommunicationDeliveryEvent` ledger, transactional outbox flush                                                             | `router.py`                                                                             |
| `orders`         | `Order`, `OrderItem`, `OrderStatusHistory`, `IdempotencyKey`, state machine, decision overrides                                                                                           | `router.py`, `admin_router.py`                                                          |
| `reporting`      | Buyer retention/portal analytics and the read-only Super Admin cockpit summary (no business writes)                                                                                       | `portal_router.py`, `admin_buyers_router.py`, `cockpit_router.py`, `cockpit_service.py` |

## 4. Final dependency DAG (enforced, exact)

```
administration → buyers, catalog, inventory, media, notifications, orders, reporting
buyers        → notifications
catalog       → (none)
inventory     → catalog
media         → catalog
notifications → (none)
orders        → buyers, inventory, media, notifications
reporting     → buyers, catalog, notifications, orders
```

`test_feature_dependencies_match_expected_dag` asserts
`actual_dag == EXPECTED_MODULE_DEPENDENCIES` — the graph is the exact contract,
not a subset. `test_no_circular_feature_dependencies` proves acyclicity.

`reporting` reads order state through the `orders.public` facade and remains
read-only. The cockpit uses the canonical commercial statuses and explicitly
excludes rejected/cancelled orders from gross and average order value. It does
not import administration internals; auth/session security aggregates use
platform-neutral SQL, while communication delivery ownership remains in
`notifications.public`.

## 5. Composition roots

- `app/main.py` imports feature modules only via router entrypoints
  (`*_router`/`router`) or `public` facades; enforced by
  `test_root_main_is_clean_composition_root`.
- `app/worker.py` imports feature modules only via `public`/`worker` facades;
  enforced by `test_root_worker_is_clean_composition_root`.
- Both roots keep registration calls (user loader, settings provider, routing)
  thin and explicit.

## 6. Public facade pattern

Each module exposes `app/modules/<module>/public.py` with a reviewed `__all__`.
Cross-module imports may target `public` or `worker` only (plus entrypoint
imports at composition roots). `test_cross_module_imports_strictly_use_public_facade`
scans every module file and rejects internal imports; the per-module symbol
contract is pinned by `test_public_facades_expose_only_documented_symbols`
against `EXPECTED_PUBLIC_EXPORTS` (see section 9).

## 7. Platform boundary

`app/platform/` (auth, database, settings, http, observability, email) never
imports `app.modules.*`; enforced by `test_platform_never_imports_modules`.
Domain providers register into platform infrastructure (e.g.
`register_user_loader`, `register_settings_provider`) at the composition root.

## 8. Domain entity ownership

- `portal_users` → `app.modules.buyers.models.User` (platform auth model
  deleted).
- `system_settings` → `app.modules.administration.runtime_settings.SystemSetting`.
- Enforced by `test_domain_models_are_owned_by_feature_modules`; the full
  mapped-table registry is pinned by `test_model_registry_contains_all_mapped_tables`.

## 9. ORM exports intentionally retained and why

Cross-module ORM reads remain legal through the public facade (consistent with
the refactor's task-allowed exceptions and the read-model/analytics needs).
Justification per symbol:

| Export                                                                                                                  | Facade                                                         | Consumers                                 | Justification                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `Product`, `ProductCategory`, `ProductImage`                                                                            | `catalog/public.py`                                            | `reporting/portal_router.py`              | Read-model needs catalog dimensions for analytics                                                    |
| `Product`, `ProductImage`, `ProductImageEnhancement`                                                                    | `catalog/public.py`                                            | `media/router.py`                         | Media enhancement must correlate media assets with catalog images                                    |
| `Product`                                                                                                               | `catalog/public.py`                                            | `inventory/services.py`                   | Stock adjustments join products during order lifecycle                                               |
| `Product`, `ProductImageEnhancement`, `ProductImageJob`                                                                 | `catalog/public.py`                                            | `administration/router.py`                | Super Admin enhancement management panel                                                             |
| `Order`, `OrderItem`, `OrderStatusHistory`                                                                              | `orders/public.py`                                             | `administration/database_inspector.py`    | Super Admin allowlisted read-only DB inspection                                                      |
| `IdempotencyKey`, `Order`, `OrderItem`, `OrderStatusHistory`, `PriceWarning`, `OrderOverrideError`, `override_decision` | `orders/public.py`                                             | `administration` (overrides), `reporting` | Decision overrides and analytics operate on order state                                              |
| `Order`, `OrderItem`, `Product`, `InventoryLocation`                                                                    | `orders/public.py`, `catalog/public.py`, `inventory/public.py` | `tasks/service.py`                        | Task context validates referenced records and projects names only under the owning read permissions. |

`catalog/public.py` additionally exposes functional symbols (`enqueue_product_images`,
`claim_uploads`, `cleanup_expired_uploads`, `release_pending_uploads`,
`review_product_images`, `delete_derived_asset`, `enhancement_status`) used by
the worker and administration; `notifications/public.py` exposes
`flush_pending`/`try_deliver`/`try_deliver_sms` used by the worker outbox loop.

## 10. Retained compatibility shims

Root aliases `app/config.py`, `app/database.py`, `app/dependencies.py` remain
as pure re-export shims for test and script compatibility:

- `app.config` → `app.platform.settings.config`
- `app.database` → `app.platform.database.database`
- `app.dependencies` → `app.modules.buyers.dependencies`

Each is a docstring + `sys.modules[__name__] = _implementation` one-liner.
`test_root_compat_aliases_are_not_active_dependencies` proves (a) they still
resolve to the canonical module, and (b) **no active `app/` code imports them**
— only `backend/tests/` and scripts may. No other shims are retained.

## 11. Deleted legacy code

- `app/routers/*`, `app/services/*`, `app/models/*`, `app/schemas/*`,
  `app/security/*` — deleted.
- Cross-domain buyer analytics removed from `buyers`; relocated to
  `modules/reporting/admin_buyers_router.py`.
- `modules/administration/{audit,audit_event,auth_audit_log,auth_service,system_setting,permissions}.py`
  and `modules/buyers/access.py` shims — deleted; canonical implementations live
  in `administration/runtime_settings.py` + `administration/public.py` and
  `platform/auth/*`.
- Platform auth model file deleted; `User` owned by `buyers/models.py`.
- `KNOWN_EXISTING_CYCLES` list removed — no allowed cycles remain.

## 12. Dead code scan

No orphaned modules or unreferenced routers were found during the audit; every
file under `app/modules/` and `app/platform/` is reachable from
`app/main.py`, `app/worker.py`, or `app/model_registry.py`.

## 13. Transaction model

- Order submission is idempotency-keyed (24 h replay window); transitions
  write `order_status_history` in the same transaction as the status change.
- Notification rows and email/SMS outbox rows are written inside the owning
  business transaction; provider I/O occurs only after commit in the dedicated
  worker.
- Inventory effects run only when `enable_inventory` is true.
- Reporting and database inspection run in read-only transactions
  (`SET TRANSACTION READ ONLY`), never writes.

## 14. Backwards compatibility for consumers

- At commit `c226e16b`, all API paths, methods, and payloads were unchanged and
  the generated contract contained 74 paths. This is historical evidence; the
  dated 2026-08-20 generated contract contains 76 paths and 87 operations.
- `packages/shared/src/api/generated.ts` regenerates with zero diff.
- Root compatibility aliases (section 10) keep test/script imports working.

## 15. Test suite status

| Suite                                    | Result                                                         |
| ---------------------------------------- | -------------------------------------------------------------- |
| `backend/tests/test_architecture.py`     | 16 passed                                                      |
| Backend pytest (`pnpm run test:backend`) | 287 passed, 30 deselected                                      |
| Shared Vitest                            | 30 passed                                                      |
| Buyers-frontend (typecheck + Vitest)     | typecheck ✓, 32 passed                                         |
| Admin-frontend Vitest                    | 41 passed                                                      |
| Super-admin-frontend Vitest              | 13 passed                                                      |
| Auth-service (typecheck + Vitest)        | 45 passed                                                      |
| `pnpm run check:api-contract`            | 0 diff                                                         |
| `pnpm run build`                         | full pass                                                      |
| Integration / E2E                        | not executed in this session (no Docker on the verifying host) |

## 16. Enforcement recap (what keeps this from regressing)

| Guard                            | Test                                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Exact module DAG                 | `test_feature_dependencies_match_expected_dag`                                                                |
| No cycles                        | `test_no_circular_feature_dependencies`                                                                       |
| Facade-only cross-module imports | `test_cross_module_imports_strictly_use_public_facade`                                                        |
| Public symbol contracts          | `test_public_facades_expose_only_documented_symbols`                                                          |
| Main as composition root         | `test_root_main_is_clean_composition_root`                                                                    |
| Worker as composition root       | `test_root_worker_is_clean_composition_root`                                                                  |
| Platform never imports modules   | `test_platform_never_imports_modules`                                                                         |
| Reporting read-only              | `test_reporting_does_not_perform_business_writes`                                                             |
| Aliases inert + unused           | `test_root_compat_aliases_are_not_active_dependencies`                                                        |
| Legacy packages removed          | `test_legacy_horizontal_packages_are_removed`, `test_active_modules_do_not_import_legacy_horizontal_packages` |
| Model ownership                  | `test_domain_models_are_owned_by_feature_modules`, `test_model_registry_contains_all_mapped_tables`           |

## 17. Git history

- `f8941573` — complete modular monolith migration and eliminate dependency cycles.
- `c226e16b` — resolve remaining architectural debt in modular monolith
  (settings ownership, buyer analytics relocation, shim deletion, platform
  auth cleanup).
- Enforcement tests, doc refresh, and this report follow immediately after.

## 18. Re-run instructions

```bash
pnpm run test:backend                          # includes the architecture suite
pnpm run generate:api && pnpm run check:api-contract
pnpm run build
```

## 19. Rollback plan

The rollback advice from this closeout is obsolete and must not be executed
against a later checkout. The schema has advanced beyond the snapshot to
`025_reliability_invariants`. Current releases use the exact-SHA CD workflow,
which builds before activation, snapshots the previous source tree, and
automatically restores and rebuilds that snapshot if post-activation health
checks fail. Database rollback or downgrade remains an explicit operator
decision under the current deployment runbook.

## 20. Definition of Done (DoD) checklist

- [x] `app/{routers,services,models,schemas,security}` removed
- [x] All cross-module imports go through `public`/`worker` facades
- [x] Dependency graph is an exact, cycle-free DAG (enforced)
- [x] `KNOWN_EXISTING_CYCLES` removed
- [x] `portal_users` owned by `modules/buyers/models.py`
- [x] Business settings owned by `modules/administration/runtime_settings.py`
- [x] Domain-agnostic settings hook in `platform/settings/runtime_values.py`
- [x] Cross-domain buyer analytics in `modules/reporting/admin_buyers_router.py`
- [x] Shims deleted (audit/log/settings/permissions/access)
- [x] `main.py` and `worker.py` are clean composition roots (enforced)
- [x] Full `app.model_registry` import works
- [x] `app/main.py` imports via public facades for settings and user loader
- [x] ORM exports retained and justified (section 9)
- [x] Compatibility aliases documented and proven inert (section 10)
- [x] Architecture docs refreshed (this report + `ARCHITECTURE_UNDERSTANDING.md`)
- [x] `docs/openapi.json` regenerated; API contract gate green
- [x] Full test suite green; build green
- [x] All checks wired into the standard `pnpm run test:backend` flow

## 21. Test isolation

The architecture suite uses only static analysis and import-time checks; no
database is required, so it runs in every environment including CI.

## 22. Developer guidance

- New feature modules must declare `public.py` and `worker.py` facades and
  register their routers in `app/main.py` (and jobs in `app/worker.py`).
- Never import `app.modules.<other>.<internal>`; use
  `from app.modules.<other>.public import ...`.
- Any new public symbol must be added to `EXPECTED_PUBLIC_EXPORTS` in
  `backend/tests/test_architecture.py` with the same merge.
- Reporting stays read-only; business writes live in the owning module's
  services.

## 23. Observability

No observability changes were required; platform logging, readiness probes,
and Loki/Vector pipelines are untouched by the refactor.

## 24. Risks and follow-ups

- Integration/E2E suites were not executed on this verifying host (Docker
  unavailable); run `pnpm run test:integration` and `pnpm run test:e2e` on a
  Docker host before the next production push.
- `docs/openapi.json` annotation drift (bearer scheme naming, MFA description
  suffixes) exists between the committed spec and the live export; path sets
  are identical, and the contract gate passes. Regenerating the spec is safe.

## 25. Final verdict

**The modular monolith migration is complete.** All 16 architecture tests
pass; the backend suite is green (287 passed); the API contract is regenerated from the current OpenAPI document
and regenerate-clean; legacy packages, shims, and cycles are gone; ownership is
clear and enforced.

**Critical Modular Monolith architectural debt: none.**

## Scheduled pricing facade addendum (2026-10-15)

The catalog public facade exports `resolve_product_price` as a pure Decimal
pricing policy for inventory checkout/reorder and reporting portal projections.
The internal `pricing.py` implementation is shared through that facade; no new
ORM models or feature dependency edges are exposed.

## Group 1 facade/provider addendum (2026-10-29)

This addendum records local source reconciliation, not a replacement for the
historical closeout or its dated test results. Reusable actor authorization now
lives in `platform/auth/security.py`; generic security-user lock orchestration
lives in `platform/auth/policy.py`. Administration retains current-policy loading
and ordered profile ORM locking, exposed only as `load_effective_access` and
`lock_security_profile_rows` through `administration.public`. `main.py` registers
those providers without importing administration internals. Notifications exposes
`notification_predicate` through its public facade so reporting can share domain
content filtering.

The architecture whitelist intentionally adds these three exports only. The
feature dependency map is unchanged by this move; platform still cannot import
feature modules, and no cycle is introduced. The current
[facade/provider map](./ARCHITECTURE_UNDERSTANDING.md#group-1-facade-and-provider-map-2026-10-29)
and [evidence index](./SYSTEM_MODEL_EVIDENCE.md) own current rationale; functional
and release evidence remains in [Access control](../ACCESS_CONTROL.md).
