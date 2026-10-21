# Three-level category hierarchy

Use this document for the category model, migration and identity rules,
assignment semantics, and buyer/Admin category navigation behavior. It does not
cover catalog write integrity or authorization
([Catalog robustness](./CATALOG_ROBUSTNESS.md)) or the migration release
procedure ([Deployment](./DEPLOYMENT.md)).

Status: implemented; production activation requires the controlled migration
procedure described below.
Baseline inspected: `aa4dddb38eee19aeeb280bb57d4dfb2bcbf49253`.

> **Last code audit:** 2026-10-19

## Identity and migration

Migration `050_category_hierarchy` adds nullable indexed `parent_id` with a
self-referencing RESTRICT foreign key. No categories or products are rewritten.
All existing categories remain roots. Global case-insensitive name uniqueness
remains required because the primary `products.category` assignment still uses
category names, so every existing name-based product/category link stays valid
without backfill. Migration `051_product_extra_categories` adds the normalized
`product_additional_categories` table, keyed by stable product/category IDs.
Its composite primary key prevents duplicate links, product deletion cascades
links, and category deletion is restricted. Existing products start with no
optional links and are not rewritten.

Three levels means root, child, grandchild. The server derives depth, ancestor
IDs and paths. Create/reparent reject missing/inactive parents, self-parenting,
cycles, and moves whose descendant subtree would exceed three levels. Admins may
delete an unassigned leaf subcategory; roots cannot be deleted, categories with
children return `CATEGORY_HAS_CHILDREN`, and any primary or optional product
assignment—including archived products—returns `CATEGORY_HAS_PRODUCTS`. Sibling
order is sort order, name, then stable ID.

## Transactions and activity

PostgreSQL SHARE table locks fence product assignments before product row locks;
SHARE ROW EXCLUSIVE fences category mutations before category/product locks.
This protects ancestor state and insertion phantoms while permitting concurrent
product assignments. Category mutations serialize against assignments until
commit/rollback. Deletion uses the same fence, so assignment writes cannot race
the product-reference check. This deliberately favors correctness for the
small category tree; monitor assignment latency if category mutation volume
grows.

A node is effectively active only if it and every ancestor are active. New active
assignments and restores reject inactive ancestors. Archived compatibility stays
explicit. Deactivation rejects active products anywhere in the subtree with
`CATEGORY_HAS_ACTIVE_PRODUCTS` whether the assignment is primary or optional;
it never changes children's own active flags. Rename retains the ID and
children, updates existing name-based primary product references in the same
transaction, and leaves optional links attached to the same category ID.

An active product may retain optional links while archived, including when a
linked category later becomes inactive. Restore validates every assignment and
returns `CATEGORY_INACTIVE` until that category and its ancestors are active or
an Admin removes the optional link while the product is archived. New inactive
assignments are always rejected.

## Contracts and navigation

Existing route permission dependencies are retained. Create/PATCH accept
`parentId`; omitted create parent means root, omitted PATCH parent retains it,
and explicit null moves to root. Admin/public category metadata includes
`parentId`, `depth`, `path`, `ancestorIds`, `effectiveActive`. Buyer dashboard
retains category names/localized map and adds `categoryHierarchy`.

Buyer category filtering includes products whose primary or optional assignment
is the selected node or one of its descendants. Correlated `EXISTS` predicates
preserve one row per product, so cursor/offset results and totals do not
duplicate products. Facets count each product once per matching subtree even
when its primary and optional assignments overlap; the same product can count
once in each different subtree it matches. Inactive optional categories are
excluded from public search and facets. First-page metadata uses bounded
category queries; continuations retain the existing localization cache.

Admin category management exposes root/child creation, expansion, translated
rename, parent editing and activity controls. Creation and parent editing use separate
Level 1 (main category) and Level 2 (direct subcategory) dropdowns. Selecting
neither places the category at Level 1; selecting only a main category places
it at Level 2; selecting its subcategory places it at Level 3. The form announces
the destination level and parent path. Changing the main category clears the
previous subcategory selection. Duplicate names show an actionable localized
message directing the Admin to edit the existing category or use another name.
Selecting a parent expands that
category and its ancestors. After a child is saved, the selected parent remains
active and only the editable name/localized drafts are cleared, so sibling
categories can be added consecutively. Add main category and Cancel clear the
parent selection; an unsuccessful create preserves the current parent and draft.
Level 3 has no add-child action.
Product Add/Edit uses a progressive, vertically stacked picker: the main
category is required; direct-child subcategory and specific-subcategory choices
appear only when available and remain optional. The deepest selected node is
saved as the existing primary category name, with no automatic child selection.
The editor derives the selected path from the saved category without changing
the draft on open. Loading, failed, missing, inactive, or malformed category
metadata is shown without silently changing the saved value; failed loads can be
retried. Category labels and the selected path follow the Admin locale.

Other category listings remain a separate optional, ID-based cross-listing
workflow with searchable options and removable selected chips. Collapsing the
choices does not hide or discard selected listings. Changing the primary removes
only an identical category ID from the optional set. Products also appear under
the ancestors of each selected category.
Create, PATCH, full PUT, canonical bulk-upsert, and legacy import accept the
additive field; omitted update fields preserve saved links and `[]` clears them.
Buyer desktop/mobile category trees expand selected ancestors and use separate
44px expansion/selection controls. Existing virtual filters and fixed 24-product
pagination remain unchanged.

Typing in the buyer category search replaces the tree with a flat result list.
`matchesCategorySearch` in `CatalogSidebar.tsx` builds each haystack from the
node's path parts plus every value in its localized name map and compares with
locale-aware lowercasing, so a Tamil or Sinhala name matches at any depth. Because
the list is flat, matches inside collapsed branches are reachable without expanding
anything; a result row shows its path context instead of a chevron. Expansion state
is component state that is only ever unioned with an ancestor path, so clearing the
query returns the tree with prior expansion intact, and the selected category is
kept in view without scrolling the document when no query is active. Selecting a visible
category does not issue a scroll; deep links, history restoration, and category-search
selection may reveal an offscreen row by adjusting only the category list's own scroll
position. Category counts and availability facets are retained as a bounded, in-memory
navigation snapshot while product results load. Missing facet metadata remains unknown
rather than displaying zero; when search, stock, or offer scope changes, prior counts are
hidden until matching facets arrive while the existing category order is held stable.
The desktop catalog hero keeps its product-total slot in place during result-query
transitions and displays an em dash while the active result total is unavailable, preventing
the category tree from moving vertically.
Product cards, result totals, and pagination always use the current product query.

`.catalog-sidebar-panel` in `buyers-frontend/src/index.css` is a sticky
`calc(100dvh - 7rem)` shell with `overflow: hidden`, and only
`.catalog-sidebar-category-list` scrolls, with `overscroll-behavior: contain`. A long
tree therefore cannot push the shortcuts or the availability controls out of reach.
Below a `max-height: 640px` viewport the panel returns to static layout with visible
overflow so nothing is clipped, and a collapsed desktop rail keeps its shortcuts.

## Rollout and rollback

This branch does not authorize production changes. Run migration and release
gates before any later authorized release. Migration 050 is classified high risk
because the previous application does not enforce ancestor activity; production
must follow the recovery-controlled maintenance procedure with a verified
recovery point. Migration 051 is an additive, previous-release-compatible
expansion. Its downgrade deliberately retains the optional assignment table and
rows so a code rollback cannot discard user-created links; re-upgrade reuses
that table. The previous application ignores the retained table. Rolling back
code after users organize categories loses hierarchy-aware behavior, and
dropping `parent_id` loses the hierarchy, so any downgrade still requires the
documented recovery safeguards.
