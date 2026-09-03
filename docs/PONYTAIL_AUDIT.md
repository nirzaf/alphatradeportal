# Ponytail over-engineering audit

> **Snapshot:** 2026-08-30 at commit `641d3e3e1fbfde10806df4f330ad1e44690c33a4`  
> **Scope:** Whole tracked repository; complexity and bloat only  
> **Disposition:** Findings only; no application-code or dependency changes applied  
> **Estimate:** Conservative removable-line count; dependency count covers direct manifest declarations

## Ranked findings

1. `delete:` Remove the completed, unindexed implementation prompts in `docs/GOAL.MD` and `task/TO-DO.MD` (1,666 lines). Current behavior is already owned by `PROJECT_FEATURES.md`, the architecture set, and focused runbooks. [`docs/GOAL.MD`, `task/TO-DO.MD`]
2. `shrink:` Remove about 220 lines of hand-maintained API wire DTOs that duplicate generated OpenAPI schemas. Alias generated `components["schemas"]` types and retain only UI-specific filters and view models. [`super-admin-frontend/src/api/superAdmin.ts`, `admin-frontend/src/api/buyers.ts`, `admin-frontend/src/api/catalog.ts`]
3. `shrink:` Consolidate about 250 duplicated Markdown lines across deployment, CI/CD, maintenance, README, and feature documents. Keep one canonical command or procedure in its owning runbook and replace copies with links, as required by the documentation handbook. [`README.md`, `docs/PROJECT_FEATURES.md`, `docs/DEPLOYMENT.md`, `docs/PRODUCTION_DEPLOYMENT.md`, `docs/GITHUB_CI_CD_OPERATIONS.md`, `docs/MAINTAINER_LOG_OPERATIONS.md`]
4. `shrink:` Collapse about 90 repeated lines in the JSON, file, and multipart request paths. Use one internal authenticated-fetch function for token loading, abort handling, 401 retry/logout, and error parsing, with thin response decoders. [`packages/shared/src/api/client.ts`]
5. `delete:` Remove 13 unreferenced root-level browser screenshots totaling 3,098,154 bytes. Keep transient browser evidence in ignored test artifacts, or move a deliberately retained image under an indexed documentation asset directory. [`chrome-cli-*.png`, `chrome-final-*.png`, `chrome-fixed-*.png`, `chrome-flow-*.png`, `exec-1bc1aabf-1e23-45b0-b82d-49b569a4035a-transparent.png`]
6. `shrink:` Remove about 75 lines of duplicated image-format detection, generated-image extraction, and web-image preparation. Import the existing platform image-processing helpers from the catalog enhancement module. [`backend/app/modules/catalog/image_enhancement.py`, `backend/app/platform/storage/image_processing.py`]
7. `shrink:` Remove about 70 lines of duplicated order-detail loading and response assembly. Add one orders-owned detail builder used by both Buyer and Admin routers. [`backend/app/modules/orders/router.py`, `backend/app/modules/orders/admin_router.py`]
8. `shrink:` Remove about 50 lines duplicated between the Admin product create and edit image-upload handlers. Use one local upload helper or hook parameterized by the current image collection and setter. [`admin-frontend/src/components/dashboard/AdminDashboard.tsx`]
9. `delete:` Remove the three `sys.modules` compatibility aliases and update the remaining tests to import canonical platform modules directly (about 21 lines). The application already uses the canonical imports, so the aliases preserve only test-local legacy paths. [`backend/app/config.py`, `backend/app/database.py`, `backend/app/dependencies.py`, `backend/tests`]
10. `shrink:` Remove about 20 lines duplicated by Admin and Super Admin email-OTP verification. Use one internal challenge-verification function parameterized by the session timestamp field and audit event. [`auth-service/src/app.ts`]
11. `shrink:` Remove about 18 lines duplicated by JSON and multipart feedback submission. Keep the two route signatures for OpenAPI, but delegate their normalized inputs to one private submit helper. [`backend/app/modules/feedback/router.py`]
12. `delete:` Remove about 30 lines of unused configuration, API helpers, route parameters, imports, and test-only mocks: the unused Gemini prompt/deployment helpers, `getMyOrders`, `recoveryJob`, and unused `BackgroundTasks` parameters. Replacement: nothing. [`backend/app/platform/settings/config.py`, `buyers-frontend/src/api/orders.ts`, `super-admin-frontend/src/api/superAdmin.ts`, `backend/app/modules/media/router.py`]
13. `yagni:` Remove the 11-line Google Gen AI re-export module, which has one consumer and adds no behavior. Import `google.genai` and `google.genai.types` directly in the Gemini transport until a real shared boundary is needed. [`backend/app/platform/google_genai.py`, `backend/app/platform/storage/gemini_image.py`]
14. `delete:` Remove five unused direct dependency declarations: `better-auth` from all three frontend apps, `react-qr-code` from Super Admin, and `@tailwindcss/vite` from the shared package. Their actual consumers already declare them in the owning workspaces. [`admin-frontend/package.json`, `buyers-frontend/package.json`, `super-admin-frontend/package.json`, `packages/shared/package.json`]
15. `native:` Replace the sole `dotenv/config` side-effect import with Node 24's native environment-file loading, preserving optional local `.env` behavior. Remove the direct `dotenv` declaration. [`auth-service/src/config.ts`, `auth-service/package.json`]
16. `shrink:` Remove the five child-workspace `packageManager` copies. Corepack resolves the root pin for nested workspace commands. [`admin-frontend/package.json`, `buyers-frontend/package.json`, `super-admin-frontend/package.json`, `auth-service/package.json`, `packages/shared/package.json`]
17. `shrink:` Remove five duplicated release-check command lines. `check:phase` already owns documentation, API-contract, and localization checks, while `test:ci` already owns documentation and API-contract checks. [`package.json`, `.github/workflows/release-gate.yml`, `docs/DEPLOYMENT.md`]

net: -2,536 lines, -6 deps possible.

## Addendum 2026-09-03 — disposition of each finding

The snapshot header above is unchanged and still describes the 2026-08-30 state.
This addendum records what has since happened, verified against the current
checkout rather than inferred from commit messages.

| Finding | Current disposition                                                                                                                                                                                                                     |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | **Applied** by the 2026-09-03 documentation sync: `docs/GOAL.MD` and `task/TO-DO.MD` deleted. They were tracked but invisible to `check:docs`, whose `*.md` pathspec is case-sensitive.                                                 |
| 2       | Not verified as applied; the handwritten wire DTOs in the named frontend API modules remain a candidate.                                                                                                                                |
| 3       | **Applied** by the 2026-09-03 documentation sync: duplicated deployment, CI/CD, maintenance, README, and feature content replaced with links to the owning document.                                                                    |
| 4       | **Applied** by `c0cceb1`, which rewrote `packages/shared/src/api/client.ts`.                                                                                                                                                            |
| 5       | **Applied** by `c0cceb1`, which deleted the 13 root-level browser screenshots.                                                                                                                                                          |
| 6       | **Applied** by `c0cceb1`, which slimmed `catalog/image_enhancement.py` to reuse the platform image-processing helpers.                                                                                                                  |
| 7       | **Applied** by `c0cceb1`, which added the orders-owned `modules/orders/detail.py` builder shared by the Buyer and Admin routers.                                                                                                        |
| 8       | Partially applied; `AdminDashboard.tsx` was restructured but the two image-upload handlers were not verified as merged.                                                                                                                 |
| 9       | **Applied** by `c0cceb1`: `backend/app/config.py`, `app/database.py`, and `app/dependencies.py` no longer exist, and `backend/tests/test_architecture.py:671` now asserts their absence.                                                |
| 10      | Not applied; the Admin and Super Admin email-OTP verification paths in `auth-service/src/app.ts` remain separate.                                                                                                                       |
| 11      | **Applied** by `c0cceb1`, which restructured `modules/feedback/router.py`.                                                                                                                                                              |
| 12      | Partially applied. The unused configuration and `BackgroundTasks` parameters were removed, but `getMyOrders` (`buyers-frontend/src/api/orders.ts:24`) and `recoveryJob` (`super-admin-frontend/src/api/superAdmin.ts:418`) still exist. |
| 13      | **Not applied**; `backend/app/platform/google_genai.py` is still a 13-line re-export with one consumer.                                                                                                                                 |
| 14      | **Applied**: `better-auth`, `react-qr-code`, and `@tailwindcss/vite` are no longer declared in the named workspace manifests.                                                                                                           |
| 15      | **Applied**: `dotenv` is gone from `auth-service`, replaced by Node 24 native environment-file loading with `auth-service/test/config-env-file.test.ts` coverage.                                                                       |
| 16      | **Applied**: no child workspace declares `packageManager`; corepack resolves the root pin.                                                                                                                                              |
| 17      | Partially applied; `release-gate.yml` was touched but the duplicated release-check lines were not verified as removed.                                                                                                                  |
