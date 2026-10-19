# Catalog robustness

Use this document for catalog write integrity: validation, authorization,
concurrency, and the security decisions behind catalog mutations. It does not
define the category model ([Category hierarchy](./CATEGORY_HIERARCHY.md)).

Status: implemented and locally verified as the 2026-10-13 candidate (Epic
CATALOG-ROBUST-01). This document does not record commit or release state; check
git history and the [Deployment runbook](./DEPLOYMENT.md) for that. Passing
evidence is recorded only after execution, and production data and storage are
not changed by this work.

| Story | Candidate implementation                                                                                                                                          | Verification ownership                                      |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| RB-01 | Shared projected validation, DB numeric bounds, localized bounds, explicit-null semantics, precise SKU constraint classification                                  | Backend request/unit and PostgreSQL tests                   |
| RB-02 | Required aware edit tokens, refreshed row locks, full replacement including localized content, clock timestamp advancement, before-response commit and safe audit | PostgreSQL editor/reservation races and commit-failure test |
| RB-03 | Field-preserving legacy feed and authoritative atomic canonical bulk, all-row preflight, ordered locks and row errors                                             | PostgreSQL preservation/rollback and bulk measurements      |
| RB-04 | Unique lower(name), fail-closed preflight and reversible migration, category-before-product locking                                                               | Migration safety and PostgreSQL category races              |
| RB-05 | Header checks before pixel decoding, exact gallery projection, locked stage inspection and durable original cleanup                                               | Upload tests, cleanup worker tests and claim/release race   |
| RB-06 | Typed Admin response models/generated DTOs and additive normalized field errors                                                                                   | OpenAPI drift, API/shared-client and frontend tests         |
| RB-07 | Commercial fields, decimal strings, localized errors/focus, explicit conflict reload/reapply, dirty-exit guard and authoritative cache                            | Admin tests and built-in browser flows                      |
| RB-08 | Inventory-aware filter, literal limit 10, post-commit completion telemetry and measured bulk sizes                                                                | Full gates, PostgreSQL, Playwright and browser review       |

## Operational contract

Use exact server `updatedAt`, including all fractional precision and timezone,
as the next edit token. Reload discards the draft after releasing pending staged
uploads. Reapply explicitly preserves the draft and adopts the freshly fetched
version for user review; it does not save automatically. A network/commit failure
must leave the draft visible so the user can refresh and inspect the result.

Migration 049 cannot be rolled out independently of compatibility review. It
rejects ambiguous existing categories rather than repairing data. Read-only
production preflight on 2026-10-13 found zero category case collisions, whitespace
names, orphan/active-inactive references, unsupported locale keys and invalid
MOQ/max combinations. This snapshot is not permission to migrate production.
A recovery point and the user's explicit release approval remain required.

## CATALOG-SEC-01 companion decision register

These risks remain open and are not claimed as fixed by this epic. Owners below
are accountable roles; the release owner must assign named people before closure.

| Item                                                 | Accountable owner                       | Required decision / acceptance evidence                                                                                                               | State                                 |
| ---------------------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| External image URL validation and DNS-rebinding SSRF | Security owner + catalog API owner      | Define compatible allowed hosts/schemes and connection-address enforcement; verify redirects, rebinding and RustFS paths without exposing credentials | Open, security review required        |
| Per-actor staged-upload quotas/rate limits           | Platform/security owner + product owner | Agree limits, expiry/storage budgets and user-facing retry semantics; load and abuse tests                                                            | Open, policy required                 |
| Missing legacy create audit event                    | Catalog API owner + compliance owner    | Decide event parity/compatibility and add append-only actor/target audit coverage without sensitive content                                           | Open, compatibility decision required |

No new URL restriction, invented quota or legacy auditing policy is introduced
here. Existing authorization and storage deletion allowlists remain in force.

## Read-only migration preflight and recovery

Run these against the proposed target database before approving migration 049:

```sql
SELECT lower(name) AS normalized_name, array_agg(id ORDER BY id) AS category_ids
FROM product_categories GROUP BY lower(name) HAVING count(*) > 1;
SELECT id, name FROM product_categories WHERE name <> btrim(name) OR name = '';
SELECT p.id, p.category, c.active
FROM products p LEFT JOIN product_categories c ON c.name = p.category
WHERE c.id IS NULL OR (p.active AND NOT c.active);
```

Every result must be empty. If conflicts exist, stop the release and have the
catalog owner approve the canonical category identities and each affected
product's mapping/status. Record that repair separately with a recovery point;
this migration does not make those decisions. Downgrade removes only the new
functional index. Do not downgrade an active deployment without checking
application compatibility and the recovery-controlled release procedure in
[Deployment](./DEPLOYMENT.md).

## Verification snapshot — 2026-10-13

The candidate passed `pnpm run test:ci` and `pnpm run check:phase`: 849 backend unit tests, 111
PostgreSQL tests and 194 Playwright journeys. Admin has 144 passing tests, shared has 198,
changed-line coverage is 85%, and ESLint/Pyright have zero warnings. This is local candidate
evidence, not a production deployment claim.

The built-in browser verified saved descriptions, commercial fields, translation retention,
immediate reopen, invalid-quantity focus and image decoding. The media reference verifier passed
against seeded local RustFS objects with no missing or unresolved references.

| Bulk rows | Request duration (ms) | SQL statements | Lock statements (ms) | Peak pool checkouts |
| --------- | --------------------- | -------------- | -------------------- | ------------------- |
| 1         | 7.57                  | 8              | 0.52                 | 1                   |
| 100       | 79.15                 | 206            | 0.72                 | 1                   |
| 1000      | 631.8                 | 2006           | 1.83                 | 1                   |
| 5000      | 3236.54               | 10006          | 7.72                 | 1                   |

These are single-run local measurements for new products in one category with no images or
competing load. Lock timings include SQL execution and transport, not just waiting. They are not
production capacity or an SLA. Read locks are batched under the PostgreSQL parameter limit
without splitting the atomic write transaction.

[Machine-readable verification](./CATALOG_ROBUSTNESS_VERIFICATION.json) records the modified
executable-file digest, checks and benchmark scope. Any later source change requires fresh
applicable verification. CATALOG-SEC-01 remains open with the owners and decisions above.

### Three-level categories

Category writes follow the same authorization and validation contract as the rest
of the catalog. The model, activity rules, assignment semantics, and navigation
behavior are owned by [Category hierarchy](./CATEGORY_HIERARCHY.md).

## Scheduled offers

The shared `catalog/pricing.py` policy uses Decimal and a half-open UTC window.
Database checks require an empty or complete schedule, a positive discounted
price below regular, an increasing period and no legacy comparison price.
All writes validate the projected state after existing locks; omitted fields
preserve schedules, explicit null triples cancel, and invalid batches roll
back. Audit records include schedule snapshots. SQL filters, sorting, buckets
and cursor values share one request time; boundary aggregates are bounded
queries rather than per-product reads. Shared caches discard continuation
cursors and refetch at server boundaries and after tab resume.
Migration 052 retains offer columns/data through downgrade/re-upgrade and
requires a controlled integrated release because old binaries ignore offers.
See [scheduled offers](./SCHEDULED_PRODUCT_OFFERS.md).
