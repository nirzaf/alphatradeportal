# SKU Auto-Generation User Story

Use this document for the SKU auto-generation specification and its acceptance
criteria as implemented. It does not restate the product field list
([Project features](./PROJECT_FEATURES.md) §7.1) or the bulk-import contract
([API guide](./API.md)).

> Documentation map: [Documentation index](./README.md) · [API reference](./API.md) · [Project features](./PROJECT_FEATURES.md)

## 1. Status and scope

**Status:** Implemented. `sku` is optional on create/bulk-upsert input and is auto-generated
server-side when omitted or blank. The FastAPI implementation, generated OpenAPI, and tests are
authoritative if this document drifts.

**Current behavior:** `sku` is optional on input and always populated on output. The
`products.sku` column is still `String(60)`, non-nullable and unique
([models.py](../backend/app/modules/catalog/models.py)), so no migration was needed. The modern
`ProductCreate` ([products_router.py](../backend/app/modules/catalog/products_router.py)) and
the legacy `ProductCreate` ([schemas.py](../backend/app/modules/catalog/schemas.py)) both
declare `sku` as optional. The implemented rules are:

- An omitted key, or a blank or whitespace-only string, generates a SKU on create, bulk-upsert and legacy create. On PUT replace the same input keeps the stored SKU and never rotates it (D1).
- An explicit `sku` of `null` returns `422` on create, replace, legacy create and legacy bulk (D1, D6). Response schemas keep `sku` required.
- An explicit SKU is trimmed and capped at 60 characters; longer values return `422`. A collision with an existing SKU returns `409 SKU_ALREADY_EXISTS` and is never retried (D2).
  -A generated SKU has the form `ATC-{CAT}-{YYMMDD}-{RAND}` (see §9). Generation runs after
  category resolution, so `{CAT}` derives from the resolved category name, not the raw input (D7).
  A collision on a generated candidate is retried with a fresh candidate, up to 5 total attempts
  (`SKU_GENERATION_ATTEMPTS`). If every attempt collides, the response is `409 SKU_ALREADY_EXISTS`
  (D2).
- Within one bulk payload, generated SKUs never equal each other or any explicit SKU in that payload (D4). Per-row errors stay keyed by row index.
- Each generation emits a `product.sku_generated` log event with `component="products"`, `sku`, the resolved category name, `request_id`, and `actor_user_id` where one is available (D3).
  -Admin add-product form: the SKU field is optional and shows the hint "Leave blank to
  auto-generate." A blank value raises no `skuRequired` error and skips the live availability
  check. An explicit SKU still disables Save while availability reports a conflict. After a
  blank-SKU save, the "SKU auto-generated" notice is a `role="status"` success message, not an
  error. The generated SKU stays visible read-only in the dialog until it closes, and the form
  then resets to `sku: ""` (D5)
  ([AdminDashboard.tsx](../admin-frontend/src/components/dashboard/AdminDashboard.tsx),
  [ProductFormFields.tsx](../admin-frontend/src/components/dashboard/ProductFormFields.tsx),
  [catalog.ts](../admin-frontend/src/api/catalog.ts)).

**Goal:** make `sku` optional on input while keeping it always populated on output. When an
Admin omits it or sends a blank value, the backend generates a guaranteed-unique, human-readable
SKU. Explicit SKUs keep today's semantics.

## 2. User story

> **As an** Admin or Catalog Staff member (`require_catalog_manager`)
> **I want** to leave `SKU` blank when adding a single product or a bulk-upsert row
> **So that** the system assigns a guaranteed-unique SKU for me, while I can still supply my own SKU when I want to.

## 3. Acceptance criteria

### AC1 — Single create without SKU

```gherkin
Given I am authenticated as Admin with an active category "GENERAL HOUSEHOLDS"
When POST /api/v1/admin/products omits `sku` or sends "" / whitespace
  with an otherwise valid body
Then the response is 201 with a non-empty `product.sku` of at most 60 chars matching ^[A-Z0-9-]+$
And GET /api/v1/admin/products/{id} returns the same `sku`
And GET /api/v1/admin/products/sku-availability?sku={generated} returns { available: false }
```

### AC2 — Explicit SKU preserved

```gherkin
When POST /api/v1/admin/products sends "sku": "  TEA-100  "
Then the stored `sku` is the trimmed value "TEA-100"
And a duplicate yields 409 SKU_ALREADY_EXISTS with no retry
And an over-length (>60) or wrongly-typed value keeps the current 422 contract
And an explicit `"sku": null` returns 422 (D1); only an omitted key or a blank/whitespace string generates
```

### AC3 — Uniqueness under concurrency

```gherkin
Given N concurrent creates without SKU
When all commit
Then every `sku` is distinct with no 500; a collision on a generated candidate retries with a fresh candidate, up to 5 total attempts (D2)
And if all 5 attempts collide the response is 409 SKU_ALREADY_EXISTS
And a race on the same explicit `sku` still yields one 201 plus 409 SKU_ALREADY_EXISTS for the rest, with no retry
```

### AC4 — Bulk-upsert rows without SKU

```gherkin
When POST /api/v1/admin/products/bulk-upsert or legacy PUT /api/v1/admin/catalog rows omit or blank `sku`
Then each such row receives its own generated SKU, distinct from every other generated SKU and every explicit SKU in the same payload (D4), and per-row errors stay keyed by row index
And rows with an explicit `sku` upsert by SKU exactly as today; an explicit `null` returns 422
```

### AC5 — Update paths

`PATCH /{id}` may change `sku` when the caller has catalog-write permission and supplies the
required optimistic version. The edit SKU is trimmed, required, limited to 60 characters, and
must be unique; duplicate conflicts, including a database uniqueness race, return `409
SKU_ALREADY_EXISTS` without changing the product or its audit history. An omitted SKU is
unchanged and explicit `null` or blank input returns `422`. `PUT` replace still treats an
omitted or blank `sku` as "keep the existing value". The restore gate
`PRODUCT_NOT_READY_FOR_RESTORE` is unchanged.

### AC6 — Admin UI

With an empty SKU field there is no `skuRequired` error, the live availability check is skipped,
and Save stays enabled (all other validations still apply). The field carries an `Optional`
badge and the hint "Leave blank to auto-generate." After a blank-SKU save, the "SKU
auto-generated: {sku}" notice uses a `role="status"` success state, not the error channel (D5).
The generated SKU stays visible read-only in the Add dialog until the dialog closes, and the
form then resets to `sku: ""`. Editing an existing product makes SKU editable and required;
the debounced uniqueness check excludes that product's own ID and the PATCH database constraint
remains authoritative. The editor explains the 60-character SKU limit and keeps a duplicate-SKU conflict distinct from a length error; the API contract is unchanged and the entered value remains available for correction.

### AC7 — Contract, docs, and i18n

`docs/openapi.json` is regenerated from the app, `ProductCreate.sku`, `ProductPatch.sku` and bulk rows are marked
optional on the wire (PATCH omission leaves the value unchanged), and the API guide plus `PROJECT_FEATURES.md` §7.1/§22/§24 are updated in the same
merge. New strings (`skuOptionalHint`, `skuAutoGenerated`) ship with English/Tamil/Sinhala
parity. The `pnpm run check:api-contract`, `pnpm run check:i18n`, and `pnpm run check:docs`
gates pass.

## 4. Scope and touch list

Backend owns generation; the frontend must never invent SKUs.

1.New `backend/app/modules/catalog/sku.py` with `build_sku_candidate(category)` and
`generate_unique_sku(db, category)` using `secrets.choice` over an unambiguous uppercase
alphabet (no `I`/`L`/`O`/`0`/`1`), at most 60 chars, matching `^[A-Z0-9-]+$`. Format:
`ATC-{CATCODE}-{YYMMDD}-{RAND}` (for example `ATC-GH-261013-A7K9Q2`; see §9); category codes
derive from the resolved category name (`GENERAL HOUSEHOLDS` → `GH`, fallback `GN`). 2.`ProductCreate` in both `products_router.py` and legacy `schemas.py`: `sku: str | None = None`
with a `before` validator normalizing blank/whitespace-only to `None`. An explicit `null` is
rejected with `422` (D1). The same optionality applies to bulk-upsert row projections. 3.`create_product()` and `execute_bulk_upsert()`: resolve
`sku = supplied-trimmed or await generate_unique_sku(...)` before category resolution and
duplicate checks, with a bounded retry (5 attempts) that continues on `is_sku_collision()`;
exhaustion returns `409 SKU_ALREADY_EXISTS`. Each generation logs `product.sku_generated` with
`component="products"`, `sku`, the resolved category name, `request_id`, and `actor_user_id`
where available. No database migration: the column stays non-nullable and unique.
4.Admin frontend: `ProductFormFields.tsx` marks SKU not-required with placeholder and hint;
`AdminDashboard.tsx` skips availability checks and the `skuRequired` error for blank values;
`api/catalog.ts` types `sku?: string` in `upsertProduct` and `bulkImportProducts`.

## 5. Non-goals

No migration of existing SKUs, no `slug` implementation (still Planned in §7.1), no editable SKU on `PATCH`, no SKU reuse after archive, and no frontend-side generation.

## 6. Edge cases to cover

`null` keeps the current required-null 422 via `normalize_optional_sku_input`; only
missing/blank generates. Whitespace-only generates rather than raising `SKU_REQUIRED`.
Sixty-character explicit SKUs remain valid; sixty-one still fails. Audit targets retain
short/generated SKUs. SKUs longer than the existing 40-character audit target column use the
immutable product ID as the target and preserve the complete SKU in the event values, without a
schema migration. Bulk payloads with many blank rows must still produce distinct values
atomically. Generation uses the resolved category name, not the raw input, so inactive/renamed
category inputs cannot leak into the SKU.

## 7. Test plan

Backend (`backend/tests/test_product_routes.py` plus a new `test_sku_autogeneration.py`): create
without `sku`, blank/whitespace input, explicit trim plus duplicate `409`, concurrent blank
creates yielding distinct values, and mixed blank/explicit bulk rows. Frontend
(`admin-frontend/src/test/App.test.tsx`, `catalog-api.test.ts`, `ProductFormFields.test.tsx`):
blank SKU no longer shows `SKU is required`, blank save surfaces the generated SKU, and the
payload client omits empty SKUs. Run at least `pnpm run check:agent`,
`pnpm run check:api-contract`, `pnpm run check:i18n`, `pnpm run check:docs`, plus the affected
backend tests and `pnpm --filter alpha-trade-admin run typecheck` before merge.

## 8. Definition of done

- [x] AC1–AC7 demonstrated locally against Compose (`db` plus backend plus admin frontend).
- [x] `docs/openapi.json`, `docs/API.md`, `docs/PROJECT_FEATURES.md` §7.1/§22/§24, and this handbook's index entry updated.
- [x] English/Tamil/Sinhala strings added with no hard-coded buyer/admin copy.
- [x] Audit log `product_created` still records `target_id=product.sku` (the generated value).
- [x] Proportional checks green; `pnpm run test:ci` before release.

## 9. Resolution

**Decision (closed):** the date-prefixed format `ATC-{CAT}-{YYMMDD}-{RAND6}` is adopted and implemented. The short `ATC-{RAND8}` alternative is rejected because it carries no sortable date prefix.

- `{CAT}`: category code derived from the resolved `ProductCategory.name` (`GENERAL HOUSEHOLDS` → `GH`; `GN` when the name has no letters or digits). At most three characters.
- `{YYMMDD}`: UTC creation date.
- `{RAND6}`: six characters chosen with `secrets.choice` from a 31-character unambiguous uppercase
  alphabet (A to Z without I, L and O, plus 2 to 9). This is not strict Crockford base32: it omits
  0 and 1 and keeps U.
- Length: at most 21 characters, well inside the 60-character column limit.
- Uniqueness is enforced by the database `UNIQUE` constraint and the bounded retry in §1. No migration is required.

Implemented in [`sku.py`](../backend/app/modules/catalog/sku.py).

## 10. Verification and release boundary

Verified locally on 2026-10-14 (Asia/Qatar): `pnpm run check:phase` and
`pnpm run test:ci` pass. The full release gate passed 865 backend unit tests,
114 PostgreSQL integration tests and 194 Playwright browser journeys, with
97% changed-line coverage. The built-in browser also verified blank-SKU
creation, the generated-SKU success notice, form reset and a valid
60-character explicit SKU. Database tests verify generated SKU persistence,
availability, concurrent creation, collision retries, mixed canonical/legacy
bulk rows and long-SKU create/edit/replace/archive audit writes.

The SKU feature adds no migration. Production release nevertheless includes
the previously committed migration 049, which is blocked from automatic CD
against the currently deployed migration tree. Production deployment requires
the separately operated [recovery-controlled high-risk release procedure](./DEPLOYMENT.md#recovery-controlled-high-risk-release-procedure).
Local implementation completion is not evidence of production deployment.
