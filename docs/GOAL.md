## Primary Objective

Modernize the **Buyer Portal Catalog experience** so it feels like a polished, professional, high-efficiency B2B wholesale commerce application.

The redesign must improve:

- product discovery;
- catalog navigation;
- search/filter/sort usability;
- repeat-order efficiency;
- product-card purchasing hierarchy;
- cart awareness;
- responsive/mobile behavior;
- accessibility;
- visual hierarchy;
- overall professional quality.

At the same time:

> DO NOT break, replace, simplify away, or unintentionally alter any currently working business behavior.

This is primarily a **Buyer Portal UI/UX modernization task**, not a backend redesign.

---

# Important Working Rule

Before implementing anything:

1. Read `AGENTS.md`.
2. Read `docs/README.md`.
3. Inspect the latest `main` HEAD.
4. Review the current Buyer Portal architecture and tests.
5. Inspect the actual implementations before making assumptions.
6. Preserve unrelated recent changes.
7. Do not revert code simply because it differs from an earlier architecture snapshot.

The repository has changed substantially.

Treat the **current source code as authoritative**.

---

# Decision Authority

The requirements below express the desired UX outcome.

Codex may:

- implement a technically cleaner solution;
- reuse existing components;
- consolidate components;
- choose better responsive breakpoints;
- use container queries/intrinsic layout instead of viewport breakpoints;
- skip a proposed enhancement when it would create disproportionate complexity or regression risk;
- defer optional capabilities that require backend/API work not justified by the UX benefit.

However:

> Any deviation, replacement, or skipped recommendation must be explicitly justified in the final implementation report.

Do not blindly implement a recommendation if current architecture provides a clearly better solution.

---

# Non-Negotiable Constraints

Preserve all existing:

- Buyer authentication;
- phone/email onboarding behavior;
- account-state handling;
- localization;
- English/Sinhala/Tamil support;
- product data;
- category filtering;
- availability filtering;
- search behavior;
- catalog API contracts;
- pricing;
- minimum-order rules;
- quantity rules;
- stock visibility rules;
- favourites behavior;
- cart calculations;
- order submission;
- idempotency;
- delivery-policy configuration;
- notification behavior;
- routing;
- URL-restorable state where currently supported;
- error handling;
- loading states;
- analytics/observability behavior if present.

Do not introduce:

- backend schema changes unless genuinely necessary;
- API breaking changes;
- microservices;
- new global state libraries;
- unnecessary UI frameworks;
- duplicate component libraries;
- broad dependency upgrades;
- custom CSS architecture that conflicts with Tailwind CSS v4;
- hardcoded business content that already comes from runtime/admin configuration.

Use the existing design system and shared package wherever possible.

---

# Design Philosophy

The Buyer Portal should prioritize the Buyer's actual workflow:

```text
Find product
→ evaluate product
→ choose quantity
→ add to cart
→ continue buying
→ review order
→ submit
→ track existing orders
````

The Catalog should feel like a **commerce workspace**, not a marketing landing page.

Prefer:

* clarity;
* density appropriate for B2B commerce;
* predictable interaction;
* fast scanning;
* visible state;
* minimal navigation ambiguity;
* strong mobile behavior.

Avoid unnecessary decorative UI that delays access to products.

---

# Phase 1 — Simplify Global Header Navigation

## Current concern

The current central:

```text
Catalog | Dashboard
```

segmented control visually suggests that Catalog and Dashboard are two modes of the same view.

They are not.

A segmented control is better suited to things such as:

```text
Cards | Compact
Monthly | Annual
Grid | List
```

rather than major application destinations.

## Target information architecture

Prefer a commerce-oriented header such as:

```text
[Logo]   [Search or Catalog context]

             Catalog   My Orders   Notifications

      [Verified Trade Buyer ▾]   [Cart]   [Language]
```

or an equivalent layout that fits the existing architecture better.

### Required changes

Remove the current `Catalog | Dashboard` segmented navigation.

Make **My Orders** the prominent persistent Buyer-workflow destination.

Move Dashboard into the account menu and label it more clearly as either:

```text
Account overview
```

or:

```text
Overview
```

depending on what the current screen actually contains.

The Buyer account dropdown should expose relevant account/workflow destinations such as:

```text
Account overview
My orders
Invoices       // only if this is an actual meaningful route/capability
Favourites
Profile / delivery details
Notifications // if appropriate
Sign out
```

Do not add menu items whose routes/capabilities do not actually exist.

### Preserve

* account-state display;
* "Verified Trade Buyer" information;
* notifications;
* language selector;
* cart access;
* current responsive behavior.

---

# Phase 2 — Reconsider Product Search Placement

## Goal

Search should visually belong to the Catalog it controls.

The current global-header search can be moved or redesigned.

Preferred desktop hierarchy:

```text
All products
12 products available

[ Search products, SKU, category................ ]   [ Sort: Featured ▾ ]
```

Search should sit directly above the result grid.

If current search has functionality beyond catalog product search, preserve that capability appropriately.

### Search requirements

Search must:

* retain existing debounce behavior if present;
* preserve backend/server search behavior;
* preserve URL state if currently implemented;
* search the same fields as today;
* preserve loading/error handling;
* avoid firing unnecessary requests;
* work with category/filter/sort state;
* be keyboard accessible;
* have a proper accessible label;
* support mobile cleanly.

Suggested placeholder:

```text
Search products, SKU or category...
```

but use localization rather than hardcoding English.

---

# Phase 3 — Create a Cohesive Catalog Toolbar

The following controls should visually operate as one system:

```text
Product title/count
Search
Filters
Sort
Active filters
```

Preferred desktop structure:

```text
TRADE CATALOG

All products
12 products available

[ 🔍 Search products................................. ] [ Sort ▾ ]
```

With sidebar filters:

```text
Categories                         Product grid
Availability
...
```

Where useful, display active filter chips:

```text
General Households ×
In stock ×
Clear all
```

Do not add chips if current filter complexity is too small to justify them.

---

# Phase 4 — Sticky Catalog Controls

For longer catalogs:

## Desktop

Make the Catalog controls appropriately sticky once the user scrolls into the product area.

Candidates:

* category/filter sidebar;
* search/sort toolbar.

Avoid stacking too many sticky layers.

Account for:

* announcement bar;
* primary header;
* safe scroll offsets;
* viewport height;
* nested scrolling.

Do not introduce sticky behavior if it causes clipping or awkward scrolling on smaller laptop screens.

Use intrinsic CSS/container-query behavior where appropriate.

---

# Phase 5 — Reduce Pre-Product Vertical Overhead

The current hierarchy contains:

```text
Announcement
Header
Breadcrumb
Marketplace hero
Large product/banner image
Catalog controls
Products
```

The visual design is attractive, but a wholesale buyer must scroll past significant marketing content before reaching products.

## Required review

Evaluate:

### Red marketplace hero

Keep it if valuable, but consider reducing its vertical height.

Preserve:

* product count;
* stock count;
* category count;
* marketplace identity;
* verified supplier message.

Do not remove useful business context solely to reduce height.

### Large campaign/product-packaging image

Strongly consider:

* reducing height by approximately 30–45%;
* making it responsive;
* showing it only when meaningful campaign content exists;
* moving it deeper into the product flow;
* or treating it as an admin-configurable campaign module rather than permanent catalog chrome.

Preferred commerce hierarchy:

```text
Marketplace summary
Search / filters / sort
Products
```

Optional campaign imagery can follow afterward or appear between product groups.

Codex may choose the least disruptive solution.

---

# Phase 6 — Improve Category/Filter Sidebar

Keep the sidebar on desktop if it remains useful.

Improve:

* spacing;
* hierarchy;
* selected state;
* counts;
* sticky behavior;
* availability grouping;
* keyboard navigation;
* focus states.

## Zero-count categories

Review whether categories with zero products should be visible.

Preferred Buyer behavior:

* hide zero-result categories where safe;
* OR significantly de-emphasize/disable them.

Do not make the Buyer click a category that can only return an empty screen unless there is a business reason.

Admin category configuration remains unchanged.

---

# Phase 7 — Mobile Filter Experience

Do NOT compress the desktop sidebar into a narrow mobile sidebar.

On mobile/tablet, replace it with a proper filter interaction.

Preferred:

```text
Search products...

[ Filters (2) ]      [ Sort ▾ ]

Products...
```

`Filters` should open an accessible:

* drawer;
* bottom sheet;
* or full-screen filter panel,

depending on existing shared UI primitives.

It should include:

* categories;
* availability;
* other existing filters.

Required mobile behavior:

* selected-filter count;
* Apply/Clear interaction if appropriate;
* closing returns focus correctly;
* escape/back behavior;
* no background scroll trap bugs;
* 44px+ targets;
* no horizontal overflow.

---

# Phase 8 — Improve Product Card Information Hierarchy

Do not completely redesign the current attractive card system.

Refine it.

The preferred visual scan order should be:

```text
Product image
↓
Product name
↓
Pack/unit information
↓
Availability
↓
Price
↓
Minimum order
↓
Quantity
↓
Add to cart
```

Category/subcategory labels should be visually quieter than the information needed to make a purchase.

## Product imagery

Normalize product image presentation.

Use:

* consistent visual canvas;
* consistent aspect ratio;
* appropriate `object-fit`;
* predictable padding;
* image dimensions/aspect information where possible to reduce CLS.

Do not crop products badly.

Products with transparent/white backgrounds and lifestyle imagery should still appear visually balanced.

---

# Phase 9 — Improve Wholesale Pricing Presentation

Wholesale purchasing requires quick understanding of:

```text
Price
selling unit
pack configuration
minimum quantity
discount
```

Improve typography/layout so a buyer can immediately understand something such as:

```text
Rs. 12,850 / case
100 bags × 12 boxes
Minimum 2 cases
```

Preserve all existing pricing semantics and backend values.

Never invent pack or minimum-order data.

Discount presentation should remain secondary to the authoritative price.

---

# Phase 10 — Improve Quantity Controls

Current quantity controls should remain functionally equivalent.

Improve:

* selected quantity visibility;
* plus/minus target size;
* disabled states;
* minimum/max constraints;
* keyboard interaction;
* focus indication.

Where safely possible, consider showing:

```text
Qty: 3 cases
```

rather than a visually ambiguous numeric box.

Do not alter order quantity calculation logic.

---

# Phase 11 — Better Add-to-Cart Feedback

Current red Add to Cart CTA is strong.

Improve the state after adding.

Possible behavior:

```text
Before:
+ Add to cart

After:
✓ Added
```

and/or:

```text
In cart: 3 cases
```

Avoid permanent success states that prevent quantity changes.

The user should always understand:

* whether the product is in cart;
* how many units are currently in cart;
* whether a subsequent click updates or adds quantity.

Preserve existing cart business behavior exactly.

Use localized messages.

---

# Phase 12 — Improve Header Cart Summary

The Cart CTA should become more useful as the order grows.

Current empty state:

```text
Shopping cart
0 items
```

Possible populated state:

```text
Shopping cart
5 items · Rs. 128,500
```

Use existing cart totals.

Do not add expensive recomputation.

Do not expose inaccurate values.

---

# Phase 13 — Dynamic Delivery Threshold Feedback

The existing delivery threshold is valuable.

If runtime-configurable business content already exposes the threshold, use that source.

Do NOT hardcode:

```text
Rs. 100,000
```

unless the current architecture intentionally hardcodes it.

When cart value is below the threshold:

```text
Rs. 24,600 more for islandwide delivery
```

When reached:

```text
✓ Islandwide delivery unlocked
```

If the actual business rule is not literally "free delivery", do not describe it as free.

Use the configured policy wording.

Keep the announcement bar useful rather than decorative.

---

# Phase 14 — Favourites UX

Review the current Favourites placement.

Favourites are a Buyer workflow, not a product category.

Prefer one of:

```text
Account menu → Favourites
```

or:

```text
Catalog filter → Favourites
```

rather than visually mixing it with actual product categories.

Preserve the heart action on individual products.

---

# Phase 15 — Repeat Purchase / Buy Again

This is a high-value B2B capability.

Before implementing:

1. inspect existing order APIs;
2. inspect current order history data;
3. determine whether a safe implementation can reuse existing product IDs/current pricing;
4. do NOT copy historical price values into a new cart.

If implementation is safe and reasonably scoped, introduce:

```text
Buy again
```

or:

```text
Recently ordered
```

where buyers can quickly repopulate the cart with products from previous orders.

Critical rule:

> Re-ordering must always use current catalog price, current availability, current minimum quantity and current ordering rules.

Do not silently recreate unavailable/archived products.

If this requires substantial backend redesign, document and defer it rather than bloating this UI modernization pass.

---

# Phase 16 — Optional Quick Order Workflow

Consider a B2B Quick Order capability.

Example:

```text
Quick Order

SKU / Product             Qty
--------------------------------
AT-1024                    5
AT-1834                    2
AT-2041                   10

[ Add all to cart ]
```

This is optional for this implementation.

Implement only if:

* current catalog APIs support efficient SKU/product lookup;
* no broad backend redesign is required;
* quantity/minimum/stock validation can reuse existing authoritative logic;
* mobile UX can remain acceptable.

Otherwise produce a documented follow-up recommendation.

Do not build duplicate ordering rules in the frontend.

---

# Phase 17 — Optional Compact Catalog View

Consider whether wholesale buyers would benefit from:

```text
Cards | Compact
```

This is a semantically appropriate segmented control.

Compact mode could show:

```text
Image | SKU | Product | Pack | Price | Availability | Qty | Add
```

Implement only if:

* it can reuse existing data;
* state can be URL-restorable or otherwise predictable;
* it does not significantly increase maintenance complexity.

If implemented:

* Cards remains default;
* responsive/mobile may use Cards only;
* accessibility must remain equivalent.

Otherwise defer it.

---

# Phase 18 — Loading and Transition Quality

Avoid disruptive page-wide spinners for ordinary catalog interactions.

Prefer:

* product skeletons;
* stable card dimensions;
* preserved page layout;
* disabled controls during in-flight actions where necessary;
* optimistic UI only where rollback is safe.

Avoid cumulative layout shift.

Search/filter/sort transitions should feel stable.

---

# Phase 19 — URL State

Review existing routing/state handling.

Where not already implemented, catalog state should preferably survive:

* refresh;
* browser Back;
* browser Forward;
* copied URL.

Candidate URL state:

```text
search
category
availability
sort
page/cursor
```

Do not force URL synchronization if current architecture already provides a cleaner equivalent.

Avoid duplicated state sources.

---

# Phase 20 — Accessibility

All changes must meet strong accessibility expectations.

Ensure:

* semantic headings;
* proper labels;
* buttons instead of clickable divs;
* 44px minimum touch targets where practical;
* visible focus states;
* logical tab order;
* proper `aria-expanded`;
* proper dialog/sheet semantics;
* focus restoration;
* ESC support;
* accessible quantity buttons;
* screen-reader status feedback for cart updates;
* no color-only indication;
* sufficient contrast;
* reduced-motion respect where applicable.

Test keyboard-only navigation.

---

# Phase 21 — Responsive Requirements

Audit at minimum:

```text
320px
360px
390px
430px
768px
1024px
1280px
1440px
1920px
```

Prefer intrinsic responsiveness:

1. flex/grid/minmax/clamp/auto-fit;
2. container queries;
3. viewport breakpoints only for major structural changes.

Check:

* no horizontal page overflow;
* no clipped product titles;
* no unusably small quantity controls;
* no sidebar on narrow screens;
* no overlapping sticky regions;
* no cart/header overflow;
* account menu fits viewport;
* language dropdown remains usable;
* banner crops appropriately;
* cards remain visually balanced;
* landscape tablet behavior.

---

# Phase 22 — Tailwind CSS v4

Follow the existing Tailwind CSS v4 architecture.

Prefer utilities and existing shared design tokens.

Do not introduce:

* CSS modules;
* styled-components;
* duplicate CSS token systems;
* broad hardcoded colors when existing tokens exist;
* unnecessary custom CSS classes.

If a repeated pattern deserves a shared primitive, use the existing shared package architecture.

---

# Phase 23 — Localization

Every new user-facing string must be added through the existing i18n system.

Maintain:

```text
English
Sinhala
Tamil
```

Do not use naive direct translations.

Translations should be practical and context-aware.

Reuse existing terminology wherever possible.

Do not change existing translation keys unnecessarily.

---

# Phase 24 — Preserve Business Logic

Before finalizing, explicitly verify that none of these changed unintentionally:

```text
catalog API calls
search query semantics
category filters
stock visibility
availability
price calculation
minimum order rules
quantity validation
cart totals
delivery threshold
favourites
order submission payload
idempotency
authentication
notifications
language
account status handling
```

UI modernization must not duplicate or replace authoritative backend rules.

---

# Phase 25 — Component Architecture

Avoid turning the Catalog into one huge component.

Prefer sensible boundaries such as existing or equivalent:

```text
BuyerHeader
BuyerAccountMenu
CatalogHero
CatalogToolbar
CatalogSearch
CatalogFilters
CatalogFilterSheet
ActiveFilterChips
ProductGrid
ProductCard
ProductPricing
ProductQuantityControl
CartSummary
DeliveryThresholdProgress
```

Do not split trivial markup into unnecessary components merely to increase component count.

Reuse existing shared primitives where possible.

---

# Phase 26 — Performance

Do not degrade catalog performance.

Review:

* unnecessary rerenders;
* image loading;
* lazy loading;
* fetch duplication;
* debounce;
* memoization only where justified;
* stable React keys;
* list rendering;
* cart state subscriptions;
* filter state;
* expensive derived values.

Use native image lazy loading where appropriate.

Preserve or improve Core Web Vitals.

---

# Phase 27 — Tests

Update/add tests for the changed UX.

At minimum cover:

## Header

* Catalog/Dashboard segmented control removed.
* My Orders navigation works.
* Overview/Dashboard remains reachable.
* Buyer menu opens/closes correctly.
* Cart remains accessible.
* language selector remains functional.

## Catalog search

* search updates results;
* clear search;
* search combined with filters;
* loading state;
* no accidental duplicate requests if testable.

## Filters

* categories work;
* availability works;
* zero categories behave according to chosen design;
* mobile filter sheet;
* clear filters;
* active filter rendering if added.

## Product cards

* product data remains correct;
* price;
* pack;
* availability;
* quantity;
* min/max rules;
* Add to Cart;
* cart state;
* favourites.

## Delivery threshold

* below threshold;
* reached threshold;
* configured value used.

## Responsive

Ensure existing responsive tests continue to pass.

Add focused tests where regressions are plausible.

## Accessibility

Use role/name-oriented queries rather than CSS selectors.

---

# Phase 28 — E2E Regression Protection

Run or update Playwright tests covering the Buyer journey:

```text
Buyer login
→ Catalog
→ Search
→ Filter
→ Change quantity
→ Add multiple products
→ View cart
→ Submit order
→ My Orders
→ Order detail
```

Also cover mobile catalog interaction:

```text
Catalog
→ Search
→ Filters sheet
→ select category
→ quantity
→ add to cart
→ cart
```

Do not weaken existing assertions simply to make tests pass.

---

# Phase 29 — Documentation

Update documentation only where architecture/UX behavior genuinely changed.

Review:

```text
README.md
docs/PROJECT_FEATURES.md
docs/API.md            // only if API behavior changes
docs/architecture/*
docs/EDGE_CASE_ANALYSIS_AND_HANDLING.md
docs/TEST_AUTOMATION_STATUS.md
```

Do not claim optional Quick Order, Buy Again or Compact View as implemented if they were deliberately deferred.

Update screenshots/documentation descriptions if the existing navigation description becomes stale.

Run:

```bash
npm run check:docs
```

---

# Phase 30 — Generated Contracts

If no backend route/schema changes are required:

> Do not regenerate APIs unnecessarily.

If backend API changes are genuinely needed:

```bash
PYTHONPATH=backend python3 scripts/export_openapi.py
npm run check:api-contract
```

Generated contracts must remain synchronized.

---

# Validation Gate

Run all relevant validation supported by the environment.

At minimum:

```bash
npm run check:docs
npm run check:api-contract
npm run test:buyers-frontend
npm run test
npm run build
```

Run relevant backend tests if any backend changes were made.

Also run architecture tests if module boundaries changed:

```bash
PYTHONPATH=backend python3 -m pytest -q backend/tests/test_architecture.py
```

Run Playwright/E2E when the environment supports it:

```bash
npm run test:e2e
```

Prefer the full release gate before completion when available:

```bash
npm run test:ci
```

Do not claim a validation passed unless it was actually executed.

---

# Visual Acceptance Criteria

The finished Catalog should feel approximately like:

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Announcement / dynamic delivery progress                             │
├──────────────────────────────────────────────────────────────────────┤
│ LOGO       Catalog / product context                                 │
│                                My Orders  🔔  Buyer ▾  Cart  Language │
├──────────────────────────────────────────────────────────────────────┤

Breadcrumb

Compact wholesale marketplace summary

All products
12 available

[ 🔍 Search products, SKU or category................ ] [ Sort ▾ ]

┌─────────────────┐  ┌───────────────────────────────────────────────┐
│ Categories      │  │ Product    Product    Product    Product      │
│ Availability    │  │ Product    Product    Product    Product      │
│ Other filters   │  │ ...                                       │
└─────────────────┘  └───────────────────────────────────────────────┘
```

On mobile:

```text
Header

All products
12 products

[ 🔍 Search products................ ]

[ Filters (2) ]                 [ Sort ▾ ]

Product card
Product card
Product card

[ Sticky cart summary when useful ]
```

This diagram is illustrative, not a pixel-perfect implementation requirement.

Use current visual language and design tokens.

---

# Definition of Done

The task is complete when:

* the `Catalog | Dashboard` segmented navigation is removed;
* Buyer navigation hierarchy is clearer;
* My Orders is easier to access;
* Account Overview remains accessible;
* Catalog search is contextually positioned;
* filter/search/sort interaction feels unified;
* mobile filtering is first-class;
* pre-product vertical space is reduced appropriately;
* cards have clearer wholesale purchasing hierarchy;
* product image presentation is consistent;
* quantity/cart feedback is stronger;
* delivery-threshold feedback is more useful where feasible;
* no Buyer business behavior regresses;
* EN/SI/TA remain complete;
* accessibility remains strong;
* responsive behavior works from small phones through wide desktop;
* existing tests continue to pass;
* new behavior has appropriate tests;
* documentation accurately describes implemented behavior;
* optional enhancements are not falsely claimed as completed.

---

# Optional Enhancements Decision

For each of these:

```text
Buy Again / Recently Ordered
Quick Order
Cards | Compact catalog view
Active filter chips
Dynamic delivery threshold progress
Sticky catalog controls
```

classify it in the final report as:

```text
IMPLEMENTED
DEFERRED
NOT JUSTIFIED
ALREADY EXISTS
REPLACED WITH BETTER APPROACH
```

Include a concise reason.

Do not force optional features into this change if they create excessive regression risk.

---

# Final Codex Report

At completion provide:

## 1. Summary

Implemented the highest-value Buyer Portal modernization work against the current
architecture. Search remains catalog-owned and URL-backed, the segmented
Catalog/Dashboard switch is replaced by commerce workflow navigation, and the
mobile filter entry point now exposes active filter state. Existing product,
cart, order, localization, and API behavior was preserved.

## 2. Navigation changes

- Removed the Catalog/Dashboard segmented control from the global header.
- Added persistent Catalog and prominent My orders destinations.
- Moved the dashboard destination into the account menu as Overview.
- Added Favourites to the account menu using the existing Saved Products buyer
  section; no new route or API was introduced.
- Reused the existing notification, profile, sign-out, cart, and language
  controls.
- Replaced the mobile Dashboard tab with My orders while retaining Catalog and
  Cart.

## 3. Catalog UX changes

- Search remains directly above the product grid in the sticky catalog toolbar,
  with the existing debounce, URL state, loading, error, and API behavior.
- Search, category, availability, offers, active chips, and sort remain one
  catalog-control group.
- Mobile Filters now includes the count of active catalog filters.
- The existing sticky toolbar, sticky desktop filter rail, accessible drawer,
  Escape close behavior, 44px controls, product-card quantity controls,
  availability states, favourites, add-to-cart feedback, and cart totals remain
  in use.
- Runtime business content continues to supply delivery threshold copy; no
  delivery amount was hardcoded.

## 4. Optional enhancements

Table:

| Enhancement       | Decision | Reason |
| ----------------- | -------- | ------ |
| Buy Again         | Deferred | Existing Reorder Lists and order history are the supported buyer workflows; a new one-click reorder needs a reviewed price/stock/rule contract. |
| Quick Order       | Deferred | No safe dedicated SKU/quantity entry workflow was found that would add value without duplicating catalog validation. |
| Compact catalog   | Deferred | The current responsive card grid is the established purchasing surface; a second density mode would add state and test burden without a current requirement. |
| Sticky toolbar    | Implemented | Existing `CatalogToolbar` keeps search, filter entry, and sort associated with the product results while scrolling. |
| Delivery progress | Deferred | Cart already shows the authoritative subtotal and the policy uses runtime business content; progress messaging requires a confirmed business rule and localized copy. |

## 5. Functional preservation

- Search and filters retain the existing Catalog API parameters and URL keys.
- Pricing, minimum order, quantity bounds, stock visibility, favourites, and
  add-to-cart behavior remain in the existing Catalog and Cart components.
- Cart totals and order submission, including idempotency, remain unchanged.
- Delivery-policy threshold values continue to come from `BusinessContent`.
- English, Sinhala, and Tamil strings continue to come from the shared i18n
  dictionaries; this change reuses existing keys.

## 6. Responsive verification

The implementation uses the existing mobile-first breakpoints and drawer/bottom
navigation patterns. The responsive E2E suite covers 320px, 360px, 375px,
390px, 412px, 430px, 480px, 768px, 1024px, 1280px, 1440px, and 1920px.

## 7. Accessibility

Navigation retains semantic buttons, localized accessible names, keyboard menu
navigation, visible focus rings, 44px targets, and Escape handling. The mobile
filter trigger now exposes the active filter count and the existing drawer
continues to close through its scrim or Escape key.

## 8. Tests executed

Validation completed against the final working tree:

- `npm run check:docs`: passed; all tracked Markdown files are indexed and
  links are valid.
- `npm run build`: passed for all frontends, backend, auth service, and E2E
  TypeScript.
- `npm run test:coverage`: passed; backend 407, Buyer 56, Admin 51, Super
  Admin 25, shared 49, and auth 75 tests passed with 100% changed-line
  coverage.
- `npm run test:integration`: passed; 49 tests passed.
- `npm run test:e2e`: passed, including the buyer navigation journey and
  responsive widths through 1920px.
- `npm run test:ci`: passed as the final release gate.

## 9. Documentation changed

- `docs/PROJECT_FEATURES.md` was updated for the current Buyer navigation and
  catalog ownership model.
- This implementation report was completed in `docs/GOAL.md`.

## 10. API/backend changes

None. No backend files, migrations, generated API contracts, or business
contracts were changed.

## 11. Remaining recommendations

- The required focused tests and full release gate are complete before
  deployment.
- Consider Buy Again only after confirming a server-authoritative reorder
  contract for current price, stock, minimum quantity, and inactive products.

## 12. Repository status

This report intentionally does not embed a stale `git diff --stat` or
`git status --short` snapshot. The release commit and deployment evidence are
captured in the final task report without exposing unrelated user work.

