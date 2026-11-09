# Scheduled product offers

Use this document for the one-window scheduled offer policy, the UTC time
contract, checkout safety, and verification evidence. It does not cover general
pricing or merchandising rules ([Project features](./PROJECT_FEATURES.md) §7) or
the migration release procedure ([Deployment](./DEPLOYMENT.md)).

> **Last code audit:** 2026-10-15

## Scope

The owner requested implementation of the supplied nine micro-specs in a new
branch on 2026-10-15. This records the narrow interpretation of simple offer
pricing: one optional discounted price per product with one non-recurring
start/end interval. Coupons, customer tiers, campaigns and price-mutating
workers are excluded.

## Policy and experience

Regular `Product.price` stays unchanged. A complete nullable triple stores
`offer_price`, `offer_starts_at`, `offer_ends_at`; all null means no schedule.
An offer cannot coexist with legacy `old_price`, which must be cleared explicitly.
Dates are aware UTC; the Admin/Catalog Staff editor always interprets local
input as Asia/Colombo (UTC+05:30). Start is inclusive and end exclusive.
Future amounts are never returned to Buyers. Archive retains the schedule.

The Admin editor validates amounts to at most 12 integer digits and 2 decimal
places. Regular and scheduled offer prices must be positive; the optional
previous price may be zero. A scheduled offer must be below the regular price,
cannot coexist with a previous price, and requires both dates. The end must
follow the start and, for a changed schedule, remain in the future. Saving an
unchanged stored offer preserves compatibility, including an expired schedule.
Validation messages identify the affected amount or date and describe date
rules in Asia/Colombo time; server validation remains authoritative.

Buyer listings, details, portal, filters, sort, facets and checkout share the
same pricing policy. Server boundary hints refresh catalog/detail/favourites
and reset URL pagination. Cart review refreshes every line, sends expected
prices and requires another confirmation after a server price conflict.
Existing order/invoice snapshots and successful idempotency replay are immutable.

## Release and rollback

Migration 052 adds columns and a coherent constraint without rewriting rows.
Downgrade retains data, and re-upgrade recognizes retained columns. Previous
code ignores schedules, so migration metadata requires the existing controlled
release process. Resolve all live/future windows before application rollback.
See [deployment](./DEPLOYMENT.md), [API](./API.md),
[catalog robustness](./CATALOG_ROBUSTNESS.md) and
[business lifecycles](./BUSINESS_LIFECYCLES.md).

## Verification

Implemented on `codex/scheduled-product-offers`, based on main commit
`9cb34a71aee9dea28e43565edb18a363a841bc28`. Changes remain local and uncommitted;
no production merge, migration or deployment has been performed.

| Micro-spec | Delivered responsibility                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 01         | Nullable schedule columns, coherent checks, indexed boundaries, Decimal pricing policy, data-preserving downgrade/re-upgrade |
| 02         | Canonical create/edit/replace/bulk projections, explicit legacy comparison clearing, schedule audit snapshots                |
| 03         | Legacy create/bulk adapters, omission preservation, explicit cancellation, row-specific errors                               |
| 04         | Buyer v1/v2/detail/portal effective prices, SQL filtering/sorting/buckets, global hints and expiring cursors                 |
| 05         | Single post-lock checkout time, expected-price checks, immutable order amounts and idempotent replay                         |
| 06         | Shared API mapping, stable boundary timers across pagination, detail/favourite refresh and cursor reset                      |
| 07         | Colombo date conversion, accessible mobile/desktop editor, stored-value hydration, EN/TA/SI copy                             |
| 08         | Bounded quote refresh, expected prices on every line, explicit reconfirmation, retry keys, cancellable quote loading         |
| 09         | End-to-end journey, canonical docs/contracts, architecture facade and release verification                                   |

Verified on 2026-10-15 in disposable local test environments:

| Check                                                  | Observed result                                                                                                |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Full local release gate (`pnpm run test:ci`)           | PASS; backend unit suites 918 passed, PostgreSQL 125 passed, browser suite 196 passed without retries          |
| Coverage gate                                          | PASS; affected-code coverage 94%                                                                               |
| Modernization gate (`pnpm run check:phase`)            | PASS; formatting, lint, types, docs, contracts, localization and migration safety                              |
| Focused backend contracts after final refinements      | 67 passed, including canonical/legacy bulk offer error rows and audit paths                                    |
| Focused Buyer cart regressions after final refinements | 37 passed, including cancellation of a pending quote, expected prices, reconfirmation and retry keys           |
| Built-in browser                                       | Desktop/mobile editor inspected; expired schedule survived an unrelated saved edit; no browser errors observed |

The full browser run includes the scheduled-offer activation/expiry/checkout
journey. The earlier control-plane regression now restores its maintenance
setting before subsequent Buyer checkouts. These results establish local
verification, not deployment or live production readiness.
