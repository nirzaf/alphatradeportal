# Three-level category hierarchy

Status: implemented; production activation requires the controlled migration
procedure described below.
Baseline inspected: `aa4dddb38eee19aeeb280bb57d4dfb2bcbf49253`.

## Identity and migration

Migration `050_category_hierarchy` adds nullable indexed `parent_id` with a
self-referencing RESTRICT foreign key. No categories or products are rewritten.
All existing categories remain roots. Global case-insensitive name uniqueness
remains required because product assignment still uses category names.

Three levels means root, child, grandchild. The server derives depth, ancestor
IDs and paths. Create/reparent reject missing/inactive parents, self-parenting,
cycles, and moves whose descendant subtree would exceed three levels. No delete
route is added. Sibling order is sort order, name, then stable ID.

## Transactions and activity

PostgreSQL SHARE table locks fence product assignments before product row locks;
SHARE ROW EXCLUSIVE fences category mutations before category/product locks.
This protects ancestor state and insertion phantoms while permitting concurrent
product assignments. Category mutations serialize against assignments until
commit/rollback. This deliberately favors correctness for the small category
tree; monitor assignment latency if category mutation volume grows.

A node is effectively active only if it and every ancestor are active. New active
assignments and restores reject inactive ancestors. Archived compatibility stays
explicit. Deactivation rejects active products anywhere in the subtree with
`CATEGORY_HAS_ACTIVE_PRODUCTS`; it never changes children's own active flags.
Rename retains the ID and children and updates existing name-based product
references in the same transaction.

## Contracts and navigation

Existing routes and permission dependencies are retained. Create/PATCH accept
`parentId`; omitted create parent means root, omitted PATCH parent retains it,
and explicit null moves to root. Admin/public category metadata includes
`parentId`, `depth`, `path`, `ancestorIds`, `effectiveActive`. Buyer dashboard
retains category names/localized map and adds `categoryHierarchy`.

Buyer category filtering includes the selected node's direct products and all
effectively active descendants. Cursor/offset results, total counts and facets
use identical subtree semantics. Parent facet counts sum direct descendant
counts once. First-page metadata uses one additional bounded category query;
continuations retain the existing localization cache.

Admin category management exposes root/child creation, expansion, translated
rename, parent editing and activity controls. Level 3 has no add-child action.
Product selectors retain name payloads while displaying full localized paths.
Buyer desktop/mobile category trees expand selected ancestors and use separate
44px expansion/selection controls. Existing virtual filters and fixed 24-product
pagination remain unchanged.

## Rollout and rollback

This branch does not authorize production changes. Run migration and release
gates before any later authorized release. Migration 050 is classified high risk because the previous application does not
enforce ancestor activity. A later release must use the recovery-controlled
maintenance procedure with a verified recovery point. The schema change itself
is additive and reversible;
rolling back code after users have organized categories loses ancestor-aware
behavior. Fence writes and review topology before rolling back to old code.
Dropping `parent_id` loses the newly organized hierarchy, so capture a verified
backup and explicit operator approval before a production downgrade. Existing
product names and assignments remain unchanged by that downgrade.
