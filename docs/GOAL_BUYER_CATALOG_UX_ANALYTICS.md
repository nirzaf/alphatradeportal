# GOAL — Buyer Catalog UX, Merchandising, Analytics, and Grafana Implementation

## Mission

Implement the approved Buyer Trade Catalog improvements in `nirzaf/AlphaTradeBuyersPortal`, using the current `main` branch as the source of truth.

The implementation must improve the catalog UI/UX, replace ambiguous merchandising behavior with deterministic rules, clean up known temporary catalog records safely in pre-production, add first-party buyer catalog analytics backed by PostgreSQL and visualized in the existing self-hosted Grafana stack, and preserve the existing AWS monitoring architecture for operational monitoring only.

Do not stop at a design proposal. Make the code changes, migrations, tests, dashboards, docs, and safe operator tooling required to complete this goal. Do not deploy to production unless explicitly instructed.

At the time this prompt was written, `main` was:

```text
2d52fcf965fb24c0e058532320617ad1a2039151
fix(buyer-catalog): preserve catalog when opening product drawer
```

**Before making changes, fetch/re-read the latest `main` and rebase your understanding on the actual current code. Do not assume the SHA above is still current.**

Repository:

```text
https://github.com/nirzaf/AlphaTradeBuyersPortal.git
```

---

## Product/business decisions — treat these as requirements

The following decisions are approved. Do not reopen them unless the current code makes one technically impossible.

1. The products named:
   - `Testing`
   - `Bottle`
   - `Headphone`
   - `Biscuit`
   - `Table Clock`

   are temporary testing records. They are not legitimate production SKUs and should not remain in the release catalog.

2. `Pure Coconut Oil` is no longer required and should not remain active.

3. The hero does **not** need to display a category count. Remove the category statistic rather than redefining it.

4. The other configured catalog categories besides `GENERAL HOUSEHOLDS` are expected to be populated before release. **Do not invent products or product data.** Add validation/reporting that makes empty active categories visible to operators, but actual commercial SKU population remains a product-data task.

5. Buyer account status `active` means the buyer is verified and currently enabled. Admins can disable/suspend buyers for abuse. Therefore the existing `Verified Trade Buyer` concept is valid for an active buyer.

6. Change buyer-facing `Verified suppliers` wording to **`Supplier assurance`**. Do not imply a supplier registry/verification state that the current data model does not prove.

7. Merchandising badges should be deterministic rather than arbitrary/free-form for buyer-facing display. Rules are defined below.

8. A discount must not display both a percentage/discount badge and a generic `Special offer` badge. Show only one discount treatment.

9. Every product card must display the minimum order, including MOQ 1:

   ```text
   Minimum order: 1
   ```

   For other quantities:

   ```text
   Minimum order: 2
   Minimum order: 3
   ```

   Keep the purchase quantity rules themselves intact.

10. The promotional banner is mandatory **when enabled by Admin**. Admin must remain able to disable it. Never silently hide an enabled campaign as a UI optimization.

11. Prices remain decimal/currency values in the database, but the UI should omit redundant `.00`:

   ```text
   Rs. 12,850.00  -> Rs. 12,850
   Rs. 12,850.50  -> Rs. 12,850.50
   ```

12. Product/catalog analytics should use the existing **self-hosted Grafana + PostgreSQL** architecture. AWS may continue to be used for operational monitoring/alerts, but do not use CloudWatch custom metrics as the primary product-analytics event store and do not introduce Amazon Managed Grafana.

---

# Standing safety constraints

This project may be worked on autonomously, but preserve these boundaries:

- Do not touch or restart the co-located `l4l` project.
- Do not make changes to a real third-party production system.
- Do not expose or print secrets.
- Do not commit `.env`, passwords, API keys, DB passwords, private keys, auth tokens, SMTP credentials, AWS credentials, or other secret material.
- Do not run destructive production data cleanup based only on a product **name** without first confirming the exact target records.
- Prefer archive/deactivate semantics over hard deletion for catalog records that may be referenced by order history.
- Never claim a test pass rate, coverage percentage, runtime behavior, deployed state, or data state unless you actually generated that evidence.
- If the environment is clearly disposable pre-production/staging, approved cleanup of the test records above may be performed after a dry-run verifies IDs/SKUs and no unexpected matches.
- If environment identity is ambiguous or production, create the safe cleanup tooling and report what would be changed, but do not apply destructive/live data changes without explicit approval.

---

# Current architecture to preserve

Re-read these files before implementation because they are central to the work:

```text
buyers-frontend/src/App.tsx
buyers-frontend/src/components/layout/Header.tsx
buyers-frontend/src/components/layout/MobileTabBar.tsx

buyers-frontend/src/components/catalog/CatalogView.tsx
buyers-frontend/src/components/catalog/CatalogHero.tsx
buyers-frontend/src/components/catalog/CatalogSidebar.tsx
buyers-frontend/src/components/catalog/CatalogToolbar.tsx
buyers-frontend/src/components/catalog/ProductCard.tsx
buyers-frontend/src/components/catalog/ProductDetailDrawer.tsx
buyers-frontend/src/components/catalog/CartDrawer.tsx
buyers-frontend/src/components/catalog/PromoBanner.tsx
buyers-frontend/src/components/catalog/productRules.ts
buyers-frontend/src/contexts/CartContext.tsx

packages/shared/src/i18n.tsx
packages/shared/src/api/catalog.ts
packages/shared/src/api/index.ts
packages/shared/src/hooks/useBusinessContent.ts
packages/shared/src/hooks/usePortalData.ts
packages/shared/src/types/**

backend/app/modules/catalog/models.py
backend/app/modules/catalog/products_router.py
backend/app/modules/catalog/service.py
backend/app/modules/orders/models.py
backend/app/modules/orders/lifecycle.py
backend/app/platform/observability/audit.py
backend/app/platform/observability/observability.py
backend/app/worker.py
backend/app/migrations/versions/**

scripts/seed-db.py

observability/grafana/provisioning/datasources/postgres.yml
observability/grafana/provisioning/datasources/loki.yml
observability/grafana/dashboards/system-overview.json

docker-compose.yml
docker-compose.prod.yml
.env.example
docs/AWS_MONITORING.md
docs/PROJECT_FEATURES.md
docs/openapi.json
package.json
```

Current monitoring intent must remain:

```text
Operational logs/errors:
containers -> Vector -> Loki -> Grafana

Optional off-host critical monitoring:
CloudWatch Logs / Lambda / EventBridge Scheduler -> CloudWatch alarms -> SNS

Product analytics:
Buyer SPA -> authenticated analytics API -> PostgreSQL -> self-hosted Grafana
```

Do not collapse these responsibilities into one system.

---

# Implementation work

## 1. Safe catalog cleanup and release hygiene

### 1.1 Remove `Pure Coconut Oil` from future seed state

The current seed contains `Pure Coconut Oil`.

Update:

```text
scripts/seed-db.py
```

so future seed runs do not reactivate/recreate that product.

Do not disturb the other legitimate seed records.

### 1.2 Add a safe catalog cleanup operator command

Create a script with a name consistent with repository conventions, for example:

```text
scripts/cleanup_catalog_test_records.py
```

The script must:

- connect using the normal environment-provided database configuration;
- default to **dry-run**;
- locate exact candidate records for:
  - `Testing`
  - `Bottle`
  - `Headphone`
  - `Biscuit`
  - `Table Clock`
  - `Pure Coconut Oil`
- print only safe identifying information:
  - product ID
  - SKU
  - name
  - category
  - active state
- never print the DB URL/password;
- check whether the product has order-history references;
- prefer `active = false` / archive behavior over hard deletion;
- require an explicit `--apply` (or equivalent) before changing data;
- be idempotent;
- refuse or require an additional explicit override if the detected environment is production;
- clearly distinguish:
  - found and active,
  - already archived,
  - missing,
  - ambiguous duplicate-name cases.

**Never update multiple ambiguous matches just because the names are equal.**

If staging/pre-production access is available and the environment is clearly confirmed, run the dry-run, record the evidence, then apply the approved archival cleanup. Otherwise leave the tool ready for an operator and report the dry-run instructions.

### 1.3 Add catalog hygiene validation

Do not invent commercial products for the six categories that still need data.

Instead, add a read-only diagnostic such as:

```text
scripts/check_catalog_hygiene.py
```

It should detect/report at least:

- active categories with zero active products;
- products with suspicious test-like names such as exact known temporary names;
- active products with missing primary image;
- active products with empty/invalid pack text where the current business rules require pack information;
- invalid/non-positive prices;
- MOQ/increment/max combinations that violate purchase rules;
- products referencing inactive/nonexistent categories.

The command should have a machine-readable nonzero exit mode suitable for a release checklist, but do **not** make CI permanently fail merely because the business has not yet populated the six categories unless the repository already has a release-data gate designed for this purpose.

Document how to run it before release.

---

# 2. Desktop navigation correctness

Current desktop Header styling visually favors `My Orders` even while the catalog is active, while mobile navigation already uses the current view.

Fix this.

### Requirements

- `Header` must receive enough state to know whether the current top-level view is:
  - catalog
  - buyer/orders area
- Catalog is visually active only when the catalog view is active.
- My Orders is visually active only when the buyer/orders workflow is active.
- Apply `aria-current="page"` to the active top-level navigation item.
- Preserve keyboard focus styles.
- Preserve current navigation behavior and URL state.
- Do not regress the latest product drawer deep-link behavior in `App.tsx`.

Likely files:

```text
buyers-frontend/src/App.tsx
buyers-frontend/src/components/layout/Header.tsx
buyers-frontend/src/components/layout/MobileTabBar.tsx
buyers-frontend/src/test/App.test.tsx
buyers-frontend/src/test/Header*.test.tsx
```

Add or update tests for both active states.

---

# 3. Hero and promotional content

## 3.1 Remove category count from hero

Update:

```text
buyers-frontend/src/components/catalog/CatalogHero.tsx
buyers-frontend/src/components/catalog/CatalogView.tsx
```

Remove the category-count stat and the unnecessary `categoriesCount` prop.

Keep useful buyer-facing stats such as:

- products
- in stock

Rebalance the layout so the hero still looks intentional with two stats.

## 3.2 Rename supplier CTA

Change:

```text
Verified suppliers
```

to:

```text
Supplier assurance
```

Use existing localization infrastructure. If a `supplierAssurance` translation key already exists, reuse it instead of adding a duplicate.

The CTA must continue to open:

```text
buyers-frontend/src/components/common/SupplierAssuranceModal.tsx
```

Do not claim per-product supplier verification.

## 3.3 Reduce above-the-fold catalog obstruction

The current catalog can stack:

1. marketplace hero
2. enabled promo banner
3. catalog controls
4. products

The promo remains mandatory when Admin enables it, so **do not suppress enabled promos**.

Instead:

- reduce unnecessary hero vertical padding/height;
- make the promo banner more compact/responsive while preserving content legibility;
- keep responsive image behavior;
- preserve current Admin toggle and URL configuration;
- do not remove the promo CTA/link when configured.

The enabled state remains controlled by current business-content fields such as:

```text
promo_banner_active
promo_banner_url / promoBannerUrl
promo_banner_link_url
```

Add tests proving:

- disabled promo -> not rendered;
- enabled with valid URL -> rendered;
- enabled promo remains clickable when link configured.

---

# 4. Category discoverability

Category filtering already exists. Do not replace the backend filter architecture.

The problem to fix is discoverability when the desktop filter sidebar is collapsed and on smaller screens.

Implement a compact category navigation treatment in or near the catalog toolbar.

Preferred behavior:

- When desktop filters are expanded, the existing full sidebar remains the primary category navigation.
- When desktop filters are collapsed, expose a clearly labeled category selector/chip row without requiring the buyer to first understand the collapsed rail.
- On mobile/tablet, make categories easy to reach from the toolbar/filter flow.
- Support horizontal scrolling if necessary rather than wrapping into a huge block.
- Include:
  - All products
  - Favourites
  - actual catalog categories
- Preserve category counts where useful.
- Preserve URL state:
  ```text
  ?category=...
  ```
- Selecting a category must continue to use the existing backend filtering, not client-only filtering.
- Use accessible buttons/pressed/current states.
- Avoid duplicate visible category UI on large desktop when the full sidebar is already open.

Likely files:

```text
buyers-frontend/src/components/catalog/CatalogView.tsx
buyers-frontend/src/components/catalog/CatalogToolbar.tsx
buyers-frontend/src/components/catalog/CatalogSidebar.tsx
```

---

# 5. Product-card density and missing-image state

## 5.1 Reduce unnecessary empty vertical space

Keep equal-height cards and aligned purchase controls, but make cards visually denser.

Review:

```text
buyers-frontend/src/components/catalog/ProductCard.tsx
buyers-frontend/src/components/catalog/CatalogView.tsx
```

Goals:

- reduce oversized desktop product-image region if it is the main source of wasted space;
- tighten safe vertical spacing;
- keep product name/pack readable;
- maintain aligned:
  - price
  - MOQ
  - quantity controls
  - Add to cart
- preserve responsive 1/2/3/4-column layout unless actual viewport testing proves a better breakpoint.

Do not sacrifice touch target sizes.

## 5.2 Implement an explicit image fallback

The current empty gradient is too ambiguous.

When no image exists, or when an image fails to load:

- show a neutral product/package/image icon;
- show localized text such as:
  ```text
  Image unavailable
  ```
- preserve the card aspect ratio;
- avoid layout shift;
- ensure the fallback is accessible without duplicating the surrounding product button name.

Use the same fallback behavior in `ProductDetailDrawer` where appropriate.

Add broken-image and no-image tests.

---

# 6. Minimum order display

Purchase enforcement in:

```text
buyers-frontend/src/components/catalog/productRules.ts
buyers-frontend/src/contexts/CartContext.tsx
```

is already important and should remain authoritative.

Change only the visible MOQ treatment unless a test reveals a real rule bug.

Every product card must show:

```text
Minimum order: {N}
```

including `N = 1`.

Do not add the `case/cases` suffix unless the existing localization/design makes it clearly superior; the approved wording is quantity-first and simple.

Also show the same consistent MOQ information in product details where appropriate.

Acceptance examples:

```text
min = 1 -> Minimum order: 1
min = 2 -> Minimum order: 2
min = 3 -> Minimum order: 3
```

The quantity control must still:

- never persist an invalid below-MOQ quantity;
- respect `increment`;
- respect stock/max quantity;
- remove a cart line if decrementing an existing cart quantity below minimum according to current cart semantics.

---

# 7. Buyer-facing merchandising badge rules

The current free-form `Product.badge` behavior must no longer control buyer-facing merchandising labels.

Do not break the database column merely for cleanup; preserve backward compatibility if other Admin/API code still expects it. But the Buyer Catalog should use controlled state.

## 7.1 Allowed visible merchandising states

Use:

```text
best_seller
new
discount
none
```

Do **not** use `popular` for now.

## 7.2 Discount rule

A product is discounted only when:

```text
oldPrice is not null
AND oldPrice > price
```

Compute percentage from price data:

```text
round((oldPrice - price) / oldPrice * 100)
```

Render **one** discount badge/treatment only, e.g.:

```text
10% off
```

Do not also render `Special offers`.

Continue to show the old price and savings amount if useful, but avoid redundant badges.

## 7.3 Best seller rule

Define a buyer-visible Best Seller using **real delivered sales**, not clicks.

Use a trailing 90-day window.

A product qualifies only if it is:

- among the top 3 products by total delivered case quantity in that window;
- present in at least 3 distinct delivered orders;
- sold in at least 10 total cases in that window.

Only orders with canonical status:

```text
delivered
```

count toward Best Seller.

Use deterministic tie-breaking.

If there is insufficient sales history, no product should be artificially labeled Best Seller.

Avoid an N+1 aggregate query when returning a catalog page.

## 7.4 New rule

A product qualifies as New when its product creation timestamp is within the last 30 days.

Do not reset “New” merely because the record was edited.

## 7.5 Visible precedence

Show at most **one** top-of-card merchandising badge.

Priority:

```text
discount > best_seller > new > none
```

This prevents badge clutter.

Examples:

- discounted + best seller -> show discount badge
- best seller + new -> show Best seller
- new only -> show New

## 7.6 API shape

Prefer a typed machine-readable field instead of buyer UI parsing arbitrary text, for example:

```ts
merchandisingBadge?: "best_seller" | "new" | null
discountPercent?: number | null
```

The exact field names may follow current API conventions.

Update:

```text
backend catalog schemas/service
docs/openapi.json
packages/shared/src/api/generated.ts
packages/shared Product types
buyer card/detail UI
tests
```

Do not expose raw SQL aggregation details to the client.

---

# 8. Currency presentation

Keep database price precision unchanged.

Update the shared UI currency formatter so zero decimals are not rendered unnecessarily.

Expected behavior:

```text
12850.00 -> Rs. 12,850
12850.50 -> Rs. 12,850.50
12850.25 -> Rs. 12,850.25
```

Likely file:

```text
packages/shared/src/i18n.tsx
```

Use `Intl.NumberFormat`.

A likely correct approach is:

```text
minimumFractionDigits: 0
maximumFractionDigits: 2
```

but verify locale behavior for English, Sinhala and Tamil.

Add formatter tests.

Do not convert DB columns from `NUMERIC/DECIMAL` to integers.

---

# 9. First-party catalog analytics

## 9.1 Architecture

Implement:

```text
Buyer React SPA
    ->
authenticated analytics API
    ->
PostgreSQL analytics event table
    ->
privacy-safe aggregate SQL views
    ->
existing Grafana PostgreSQL datasource
    ->
Buyer Catalog Analytics dashboard
```

Analytics failures must **never block or fail** the buyer's normal catalog/cart/order action.

Do not use Loki as the canonical product-analytics database.

Do not send each buyer/product/category combination as CloudWatch custom metrics.

Do not add Amazon Managed Grafana.

---

## 9.2 New analytics backend module

Follow the repository's modular architecture and public-boundary rules.

Create a module consistent with current conventions, e.g.:

```text
backend/app/modules/analytics/
```

Possible files:

```text
models.py
router.py
service.py
schemas.py
public.py
```

Use the project's actual module layout conventions after inspection.

Register the router through the normal application composition path.

### Endpoint

Prefer an authenticated batch endpoint:

```text
POST /api/v1/analytics/events
```

Request:

```json
{
  "events": [
    {
      "eventId": "uuid",
      "sessionId": "uuid",
      "eventType": "product_view",
      "productId": 123,
      "category": "GENERAL HOUSEHOLDS",
      "quantity": null,
      "searchTerm": null,
      "resultCount": null,
      "deviceClass": "desktop",
      "metadata": {}
    }
  ]
}
```

This is illustrative; conform names to generated API conventions.

### Critical trust rule

**Never accept `buyer_id` from the frontend.**

Derive the authenticated buyer ID server-side from the active session/user.

### Event whitelist

Support at least:

```text
catalog_view
catalog_search
category_selected
filter_changed
product_view
favourite_toggled
add_to_cart
remove_from_cart
cart_opened
checkout_started
promo_impression
promo_clicked
```

If `order_submitted` is tracked as a UX event, do not use it as the authoritative order count. The existing Orders domain remains authoritative for submitted/delivered orders.

### Validation

- max 25 events per batch;
- reject unknown event types;
- UUID validation for event/session IDs;
- validate product IDs where supplied;
- cap category/search strings;
- cap metadata size and keys;
- do not accept arbitrary nested payloads;
- no raw auth token, email, phone, password, business contact data, or full user-agent strings;
- no client-provided IP address;
- return quickly;
- duplicate retries must be idempotent.

---

## 9.3 Analytics table

Create the next sequential Alembic migration based on the **actual current migration head**.

A suitable table design is:

```text
catalog_analytics_events
```

Suggested fields:

```text
id                  BIGINT PK
event_id            UUID UNIQUE NOT NULL
buyer_id            BIGINT NOT NULL
session_id          UUID NOT NULL
event_type          VARCHAR(...) NOT NULL
product_id          BIGINT NULL
category            VARCHAR(...) NULL
quantity            INTEGER NULL
search_term         VARCHAR(...) NULL
result_count        INTEGER NULL
device_class        VARCHAR(...) NULL
metadata            JSONB NOT NULL DEFAULT '{}'
created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
```

Use the repository's real buyer/product foreign-key conventions if safe.

Consider `ON DELETE SET NULL` for product references if deletion is possible, but catalog products normally should be archived rather than deleted.

Add indexes appropriate for Grafana queries, including:

```text
(event_type, created_at)
(product_id, created_at)
(buyer_id, created_at)
(session_id, created_at)
(created_at)
```

Do not index every metadata key.

---

## 9.4 Idempotency

Each client event gets a `crypto.randomUUID()` event ID.

The server must make retrying a batch safe using a unique constraint or equivalent.

Duplicate event IDs must not inflate metrics.

---

## 9.5 Retention

Analytics data should not grow without bound.

Add:

```text
ANALYTICS_RETENTION_DAYS
```

Default:

```text
400
```

Implement a lightweight periodic cleanup using the repository's existing worker/background-cleanup pattern.

Requirements:

- run no more frequently than daily unless the current scheduler design makes another safe interval preferable;
- delete old analytics events in bounded batches;
- emit an operational log on cleanup failure;
- do not block application startup or requests.

Add configuration to:

```text
.env.example
docker-compose.yml
docker-compose.prod.yml
```

where appropriate.

---

# 10. Analytics frontend client

Create a small buyer-specific analytics client, while reusing the shared request/API infrastructure where appropriate.

Potential layout:

```text
packages/shared/src/api/analytics.ts
buyers-frontend/src/analytics/catalogAnalytics.ts
```

or an equivalent layout consistent with the repo.

### Requirements

- generate one analytics session UUID and keep it in `sessionStorage`;
- generate a unique event UUID per event;
- queue events in memory;
- batch requests;
- flush periodically and/or after a small batch threshold;
- best-effort flush during `pagehide` using a safe same-origin mechanism;
- silently degrade if analytics is unavailable;
- never throw an analytics error into the normal buyer workflow;
- never store secrets or PII in local/session storage;
- avoid duplicate instrumentation caused by React Strict Mode/effect re-runs.

---

# 11. Required buyer analytics instrumentation

Instrument meaningful actions, not every mouse movement.

## Catalog

### `catalog_view`

Record when the catalog view is meaningfully opened.

Include:

```text
current category
active filter count
device class
```

Avoid duplicate immediate mount events from React development behavior.

### `catalog_search`

Fire after the existing debounced catalog search actually produces a response.

Include:

```text
sanitized/truncated search term
result count
zero-result boolean in metadata if useful
```

Do not fire on every keystroke.

### `category_selected`

Record actual category changes.

### `filter_changed`

Record changes for:

```text
in-stock
special-offer filter
sort
```

Use bounded metadata values.

## Product

### `product_view`

Record when `ProductDetailDrawer` is opened.

Record each intentional open. Dashboard queries can distinguish total views from unique sessions.

### `favourite_toggled`

Include state:

```text
added | removed
```

### `add_to_cart`

Record only after the cart state accepts the operation.

Include quantity.

### `remove_from_cart`

Record explicit cart-line removal.

### `cart_opened`

Record when the cart drawer opens.

### `checkout_started`

Record when the buyer enters the review/confirm submission stage.

Do not replace the authoritative Orders backend records.

## Promo

### `promo_impression`

Only when:

- promo is enabled;
- promo exists;
- it becomes meaningfully visible.

Prefer an `IntersectionObserver` with a threshold such as 50%.

Record only once per campaign/session.

Do not send the full external URL as metadata.

### `promo_clicked`

Record configured promo CTA/banner activation.

---

# 12. Privacy-safe Grafana analytics views

Do not grant Grafana raw access to buyer-identifiable event rows if avoidable.

Create SQL views/materialized views as appropriate for dashboard queries.

At minimum provide privacy-safe aggregates equivalent to:

## Daily funnel

```text
date
catalog_sessions
product_view_sessions
add_to_cart_sessions
checkout_sessions
submitted_orders
```

Authoritative submitted order totals should come from Orders data where practical.

## Product performance

```text
date/range
product_id
product_name
category
views
unique_view_sessions
add_to_cart_events
add_to_cart_quantity
favourites_added
```

## Category performance

```text
category
sessions
product_views
add_to_cart_events
```

## Search performance

```text
normalized/truncated search term
search_count
zero_result_count
average_result_count
```

Do not include buyer email/name/phone.

## Promo performance

```text
campaign identity that is non-sensitive
impressions
clicks
click-through ratio
```

Handle divide-by-zero correctly.

---

# 13. Grafana least-privilege database access

The current Grafana PostgreSQL datasource uses the main `alphatrade` DB credentials. Harden this as part of the analytics work.

## Goal

Create a dedicated role such as:

```text
grafana_reader
```

with its own password:

```text
GRAFANA_POSTGRES_PASSWORD
```

### Requirements

- add the variable to `.env.example` with a placeholder, never a real secret;
- Grafana datasource must authenticate as `grafana_reader`;
- `grafana_reader` gets only what it needs:
  - CONNECT to the AlphaTrade DB;
  - USAGE on the required schema;
  - SELECT on approved analytics aggregate views;
  - read access needed for the existing `pg_stat_statements` system-overview panel, preferably through PostgreSQL's appropriate built-in stats role;
- do **not** give INSERT/UPDATE/DELETE;
- do **not** make it a superuser;
- do **not** let Grafana write to application tables.

Because passwords must not be embedded in Alembic migrations, implement an **idempotent deployment/operator provisioning step** consistent with this repo, for example a one-shot Compose provisioning service or root-only operator script.

It must work for an already-existing database, not only first-time PostgreSQL initialization.

Update:

```text
observability/grafana/provisioning/datasources/postgres.yml
docker-compose.yml
docker-compose.prod.yml
.env.example
docs
```

Do not break the existing `AlphaTrade Service Overview` dashboard.

---

# 14. New Grafana dashboard

Add a provisioned dashboard:

```text
observability/grafana/dashboards/buyer-catalog-analytics.json
```

Title:

```text
AlphaTrade Buyer Catalog Analytics
```

Use the PostgreSQL datasource.

Include useful panels such as:

1. Catalog sessions
2. Product detail views
3. Add-to-cart events
4. View -> add-to-cart rate
5. Checkout starts
6. Submitted orders
7. Catalog -> product -> cart -> checkout funnel
8. Top products by views
9. Top products by add-to-cart quantity
10. Category engagement
11. Search volume
12. Zero-result searches
13. Top search terms
14. Promo impressions
15. Promo clicks
16. Promo click-through rate
17. Mobile / tablet / desktop distribution
18. Daily/weekly trend

### Dashboard rules

- make empty/no-data state understandable;
- use safe aggregate views rather than raw PII rows;
- avoid misleading ratios when denominator is zero;
- clearly label the time range;
- do not call something “conversion rate” unless the numerator/denominator truly represent the stated funnel;
- authoritative order totals should use the Orders domain when practical;
- keep operational health panels in the existing system dashboard rather than duplicating them here.

---

# 15. AWS boundary

The repo already contains:

```text
docs/AWS_MONITORING.md
infra/aws/deploy-monitoring.sh
```

The existing intended AWS scope includes CloudWatch Logs, SNS, Lambda and EventBridge Scheduler for operational/off-host monitoring.

Do not replace it.

Do not add per-product/per-buyer CloudWatch custom metrics.

Do not add Amazon Managed Grafana.

If docs need clarification, state:

```text
Product analytics -> PostgreSQL + self-hosted Grafana
Operational observability -> Loki + self-hosted Grafana
Off-host critical monitoring/alerting -> optional AWS CloudWatch/SNS/Lambda/EventBridge
```

No AWS infrastructure change is required for this catalog analytics goal unless a current test/documentation contract requires a small update.

---

# 16. Tests

Do not consider the task complete without automated tests.

## Frontend unit/component tests

Cover at least:

- desktop Header active Catalog state;
- desktop Header active My Orders state;
- `aria-current`;
- hero has no category-count stat;
- hero says Supplier assurance;
- Supplier assurance opens its modal;
- promo hidden when disabled;
- promo visible when enabled;
- category selection remains functional when sidebar collapsed/mobile;
- URL category state preserved;
- no-image fallback;
- broken-image fallback;
- MOQ 1 visible;
- MOQ >1 visible;
- quantity rules still enforced;
- exactly one top merchandising badge;
- discount precedence;
- best-seller precedence over New;
- currency hides `.00`;
- fractional currency remains visible;
- analytics client batches events;
- analytics failure never blocks Add to cart / navigation;
- product view event fires when drawer opens;
- search event fires after results, not every keystroke;
- promo impression fires once per session/visibility condition;
- no duplicate analytics events from effect rerenders.

## Backend tests

Cover at least:

- analytics endpoint requires active authenticated user;
- buyer ID comes from auth, never client payload;
- allowed event accepted;
- unknown event rejected;
- batch-size limit;
- invalid UUID rejected;
- oversized metadata rejected;
- duplicate `event_id` is idempotent;
- analytics DB rows contain no client-supplied identity;
- retention cleanup boundary;
- aggregate views return correct counts using fixtures;
- Best Seller:
  - only delivered orders count;
  - 90-day cutoff;
  - top-3;
  - >=3 distinct delivered orders;
  - >=10 total cases;
  - deterministic ties;
  - insufficient data -> no badge;
- New 30-day rule;
- discount percentage;
- badge precedence;
- catalog listing avoids obvious N+1 behavior;
- product detail returns the same controlled merchandising state as list view.

## Integration/API contract

Because API schemas change:

```text
docs/openapi.json
packages/shared/src/api/generated.ts
```

must be updated through the repository's normal generation flow.

Run contract checks.

## E2E

Add or extend blocking E2E coverage for:

1. catalog loads;
2. categories can be selected;
3. product drawer opens while preserving catalog state;
4. MOQ 1 visible;
5. add-to-cart works;
6. promo behavior follows Admin configuration where test fixture support exists;
7. analytics endpoint requests do not break the journey if they fail;
8. mobile/tablet category/filter flow remains usable.

Test representative viewport sizes, ideally at least:

```text
390px
768px
1440px
```

Check sticky-header/toolbar overlap.

---

# 17. Validation commands

Use the actual repository scripts.

Start with targeted tests during development, then run the strongest practical validation available.

Relevant root scripts currently include:

```bash
npm run check:docs
npm run check:compose
npm run check:i18n
npm run check:api-contract

npm run build

npm run test:backend
npm run test:shared
npm run test:buyers-frontend
npm run test:admin-frontend
npm run test:super-admin-frontend
npm run test:auth

npm run test:integration
npm run test:e2e:blocking
npm run test:coverage
npm run test:ci
```

Do not blindly rerun the most expensive suite after every small edit.

Before finalizing, run:

```text
targeted affected tests
+
build/type checks
+
API contract check
+
compose check if Compose changed
+
localization check if translations changed
+
backend integration tests for DB/migration behavior
+
blocking E2E if the environment supports it
```

If full `npm run test:ci` is feasible, run it.

If any test cannot run because of infrastructure/dependency constraints, report:

- exact command;
- exact failure;
- whether it is a code failure or environment failure;
- what remains unverified.

Never invent coverage/pass numbers.

---

# 18. Migration and rollback requirements

Any new migration must:

- be based on the actual current Alembic head;
- have a valid downgrade if the project conventions require one;
- avoid destructive changes to existing order/catalog records;
- preserve current catalog APIs during migration where practical;
- be tested on a disposable DB.

For the analytics event table:

- downgrade may drop only the analytics-specific table/views/indexes introduced by this goal;
- do not drop audit/order data.

For Grafana role provisioning:

- keep role/password management out of source-controlled migration secrets;
- document how to provision/update;
- document how to revoke if required.

---

# 19. Documentation

Update documentation to match reality.

At minimum inspect/update:

```text
docs/PROJECT_FEATURES.md
docs/AWS_MONITORING.md
README.md
.env.example
```

Add a concise analytics runbook if warranted, e.g.:

```text
docs/BUYER_CATALOG_ANALYTICS.md
```

Document:

- event architecture;
- event whitelist;
- privacy constraints;
- retention;
- Grafana dashboard;
- Grafana reader role;
- how to provision the reader;
- how to query/verify events safely;
- how to run catalog hygiene check;
- how to dry-run/apply temporary product archival in staging;
- explicit AWS vs Grafana responsibilities.

Do not document secrets.

---

# 20. UX acceptance criteria

The Buyer Trade Catalog is accepted when all of the following are true:

### Navigation

- Catalog is active in the desktop header while viewing catalog.
- My Orders is not falsely highlighted.
- My Orders is active in its workflow.
- Mobile behavior remains correct.

### Hero

- no category statistic;
- Products/In-stock stats remain;
- `Supplier assurance` replaces `Verified suppliers`;
- hero occupies less unnecessary height.

### Promo

- Admin enabled -> promo is shown.
- Admin disabled -> promo is hidden.
- Enabled promo remains functional.
- Responsive dimensions do not unnecessarily bury the first product controls.

### Categories

- category navigation is discoverable even when desktop sidebar is collapsed;
- mobile category/filter access is clear;
- URL filters remain functional.

### Product cards

- denser layout with no large unnecessary blank areas;
- missing/broken images show a real fallback;
- MOQ always visible;
- purchase controls still enforce min/increment/max/stock;
- at most one merchandising badge;
- discount labels are data-derived;
- no redundant `Special offer` badge;
- price `Rs. X.00` renders as `Rs. X`.

### Merchandising

- no free-form Buyer-facing badge taxonomy;
- `Best seller` is based on delivered 90-day sales and minimum thresholds;
- `New` is based on product age;
- no `Popular` status yet.

### Data hygiene

- temporary test products are safely archivable through operator tooling;
- Coconut Oil is not restored by seeds;
- empty active categories are visible in release hygiene diagnostics;
- no fake commercial products are invented.

### Analytics

- buyer behavior events are stored in PostgreSQL;
- Grafana displays aggregate catalog analytics;
- analytics failure never breaks buying;
- duplicate event retries do not inflate data;
- no buyer PII appears in aggregate Grafana views;
- data has bounded retention.

### Security

- Grafana uses a dedicated read-only DB identity;
- no DB application password is required by Grafana after migration to the reader account;
- no new secret committed;
- no AWS product-event metric explosion.

---

# 21. Non-goals

Do not expand this task into unrelated work.

Specifically, do not:

- redesign the entire Buyer Dashboard;
- replace React;
- replace FastAPI;
- replace PostgreSQL;
- replace Loki/Grafana;
- migrate to Amazon Managed Grafana;
- introduce a commercial analytics SaaS;
- build recommendations/personalization;
- invent commercial SKUs for empty categories;
- change buyer `active` semantics;
- remove the Admin promo toggle;
- redesign order lifecycle;
- touch the unrelated `l4l` project.

---

# 22. Final Codex report

At completion, provide a concise but evidence-based implementation report with:

## Summary

What changed and why.

## Files changed

Grouped by:

```text
Buyer frontend
Shared package
Backend/API
Migration
Analytics
Grafana/observability
Scripts/data hygiene
Docs/tests
```

## Data actions

State explicitly:

- whether the temporary staging products were only identified, dry-run, or actually archived;
- whether Pure Coconut Oil was archived;
- IDs/SKUs only — no secrets;
- whether any environment prevented cleanup.

## Tests actually run

For each command:

```text
command
result
```

Include exact failures.

## Remaining business dependency

The six non-`GENERAL HOUSEHOLDS` categories must be populated with real commercial product data before release. Do not report that requirement as completed unless actual data was provided and verified.

## Remaining technical limitations

List anything genuinely unverified.

---

# Definition of done

This goal is complete only when the repository contains a coherent, tested implementation of the catalog UX changes plus first-party PostgreSQL/Grafana analytics, with safe migration/operator paths and accurate documentation.

“Implemented” means code exists and affected tests were actually run.

“Production ready” must not be claimed merely because unit tests pass.

“Analytics works” must not be claimed without demonstrating at least one test/integration path that writes an event and returns correct aggregate data.

“Grafana dashboard works” must not be claimed unless the dashboard JSON/provisioning is validated and, where environment access permits, the datasource/query path is actually exercised.

Proceed autonomously within the safety constraints above.
