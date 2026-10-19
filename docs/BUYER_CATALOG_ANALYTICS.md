# Buyer catalog analytics

Use this document for privacy-safe catalog event ingestion, retention, and
aggregate reporting. It does not cover Admin or Super Admin reporting surfaces
([Project features](./PROJECT_FEATURES.md) §10.3) or the category model
([Category hierarchy](./CATEGORY_HIERARCHY.md)).

> **Status:** Current implementation contract
> **Scope:** Authenticated buyer catalog behavior and privacy-safe aggregate reporting
> **Retention:** 400 days, cleaned by the backend worker in bounded batches

Buyer analytics is first-party operational telemetry for improving catalog
discoverability, merchandising, and promotional content. It is not an
advertising or recipient-tracking system. The browser sends at most 25 events
per request to `POST /api/v1/analytics/events`; the server derives the buyer
identity from the authenticated JWT and never accepts a buyer ID from the
client.

## Mobile catalog presentation

Below 640px, the catalog hero, promotional banner, delivery announcement and
breadcrumbs are hidden to prioritize products. The header and bottom navigation
use compact spacing while retaining 44px touch targets. Search stays full width,
filters and sorting share a row, and the toolbar scrolls with the page. Product
cards use two columns from 360px with smaller images and spacing; narrower
phones retain one column. Desktop banner, toolbar and card sizing are unchanged.
A hidden promotional banner does not generate a visible impression.

## Event contract

The allowlisted event types are:

`catalog_view`, `catalog_search`, `category_selected`, `filter_changed`,
`product_view`, `favourite_toggled`, `add_to_cart`, `remove_from_cart`,
`cart_opened`, `checkout_started`, `promo_impression`, and `promo_clicked`.

Each event contains a client-generated UUID event ID, a session UUID, and
bounded optional fields for product, category, quantity, search result count,
device class, and primitive metadata. Event IDs are unique and replay-safe.
Metadata is capped, rejects security and personal-data keys, and must not
contain email addresses, phone numbers, names, authorization values, IP
addresses, user-agent strings, or free-form customer payloads.

The browser batches events in memory and `sessionStorage`, flushes on a small
batch or timer, and attempts a final `pagehide` flush. Analytics failures are
best-effort and must never block catalog navigation, cart changes, checkout, or
promotion links.

## Storage and retention

Migration `034_catalog_analytics` owns `catalog_analytics_events` and its
privacy-safe aggregate views. The daily worker removes records older than
`ANALYTICS_RETENTION_DAYS` (default 400) in bounded transactions. The table is
not exposed through the Super Admin raw-record registry or downloadable data
exports.

The aggregate PostgreSQL views are:

- `catalog_analytics_daily_funnel`
- `catalog_analytics_product_performance`
- `catalog_analytics_category_performance`
- `catalog_analytics_search_performance`
- `catalog_analytics_promo_performance`

They contain counts, bounded terms/categories, and merchandising aggregates;
they do not expose buyer IDs, email addresses, phone numbers, event UUIDs, or
raw metadata to Grafana.

## Grafana and AWS boundary

The provisioned dashboard `AlphaTrade Buyer Catalog Analytics` reads only the
aggregate views through the dedicated `grafana_reader` PostgreSQL role. The
role is read-only, has no application credentials, and is provisioned by the
root/operator-only `scripts/provision-grafana-reader.sh` script after the
migration has run. Production requires `GRAFANA_POSTGRES_PASSWORD`; do not use
the application database password for Grafana.

Grafana and Loki remain the default local observability path. The optional AWS
CloudWatch/SNS monitoring layer remains separate and receives only the existing
sanitized critical-event boundary; catalog analytics does not add AWS resources
or send buyer-level data to AWS.

## Catalog hygiene

Use `python3 scripts/check_catalog_hygiene.py --json` for a read-only report of
empty active categories, suspicious fixture-like names, missing images, empty
pack values, invalid prices/order rules, and category references. Add
`--strict` in an operator check when issues should return a nonzero status.
Empty categories are a data-quality warning and are not a permanent CI failure.

`python3 scripts/cleanup_catalog_test_records.py` is a dry run by default. The
explicit `--apply` mode archives only exact known test names by setting
`active=false`; it never deletes rows, images, orders, or objects. Production
also requires `--allow-production`. Future seed runs no longer create the
retired Pure Coconut Oil fixture.

### Three-level categories

Subtree filtering and facet counting follow the category model rather than the
current page. The model, assignment, activity, and navigation rules — including
how each product is counted per matching subtree — are owned by
[Category hierarchy](./CATEGORY_HIERARCHY.md).
