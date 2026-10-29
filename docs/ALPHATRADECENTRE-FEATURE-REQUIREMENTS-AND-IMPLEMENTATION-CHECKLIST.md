# AlphaTradeCentre — Feature Requirements & Implementation Checklist

Product scope and evidence register | Group 1 locally verified | 29 October 2026

A checked requirement means implementation and relevant behavior are verified
for the stated local snapshot; it does not claim production deployment. Groups
2–8 retain their earlier source-review classifications and were not expanded by
the Group 1 change.

**Current Group 1 snapshot:** existing `main`, baseline `fad70ddc`, application
fingerprint `f28870ef9388`; final source `b22df2c67492` differs only by a post-CI
rollback-guard test independently covered by 67 passing policy/migration tests.
`E2E_RETRIES=0 pnpm run test:ci` and `pnpm run check:phase` both EXIT 0: 1,469
backend units, 249 backend PG, 55 auth PG, 209 Chromium browser, 15 built PWA,
88% changed-line coverage. Native 21 zero-retry browser cases also passed.
All 60 tasks and exact test pointers are in [Access control](./ACCESS_CONTROL.md).

**External/unverified:** production cutover/writer drain approval, production
DB/media Recovery Point and enforcement-compatible rollback release, physical
devices and non-Chromium acceptance. No deployment was performed.

**Calculated totals:** 15 Complete in their stated scope, 21 Partial, 14 Missing,
1 Unverified (51 requirements). Six Group 1 entries are Verified locally;
remaining groups carry forward the earlier review, not new completion claims.

## 1. User Management & Access Control (RBAC)

- [x] **Authentication & sessions** — Provide secure sign-in and sign-out, session expiry, session revocation, and appropriate additional authentication controls.
  - **Status: Verified locally** — Live JWT/session/cutoff, OTP/elevation, safe inventory, atomic revocation and failed logout/replay behavior pass unit, real-PG and two-session browser tests (G1-027–040, 052–055).
  - **Evidence:** `platform/auth/normal_session.py`, `auth-service/src/session-management.ts`; AUTH native/session/audit tests; E2/E4 and shared session-boundary tests in the [task register](./ACCESS_CONTROL.md).
- [x] **Roles & permissions** — Define understandable role templates; allow granular permissions or per-user exceptions only where a clear business need exists.
  - **Status: Verified locally** — Finite prerequisites, explicit immutable defaults, current deny-wins evaluation, guarded assignments and role editor passed (G1-004–010, 018–025, 046–051).
  - **Evidence:** `backend/app/platform/auth/permissions.py`, `backend/app/modules/administration/access_service.py`; evaluator/SQL parity, archive/assignment and role-conflict browser tests.
- [x] **Server-side access enforcement** — Validate permissions and data scope in the backend for every sensitive operation—not only by hiding frontend controls.
  - **Status: Verified locally** — Exact method inventory, fields, aggregates, invoices, notification contents/streams and mutation/revocation order pass denied/no-effect and allowed tests (G1-002, 011–019, 033, 047).
  - **Evidence:** `backend/app/platform/auth/route_policy.py`, `backend/app/modules/catalog/access.py`; independent HTTP/real-PG review and E4/E5.
- [x] **User lifecycle** — Support user invitation or creation, activation, suspension, reassignment, and safe deactivation.
  - **Status: Verified locally** — Atomic sponsored provisioning/setup, truthful invitation/credential outcomes, versioned staff changes, compatible legacy SA versions and fresh-login reactivation passed (G1-025–032, 051).
  - **Evidence:** `backend/app/modules/administration/staff_service.py`, `auth-service/src/staff-management.ts`; AUTH sponsor/audit rollback, Q lifecycle/version races and E3/E4.
- [x] **User information panel** — Show assigned roles, relevant activity statistics, and active-session information to authorized users.
  - **Status: Verified locally** — Scoped nullable profile/security projection, independent session/audit permissions, actor-based recorded actions and mobile/Tamil panels passed (G1-018, 034–044, 050–054).
  - **Evidence:** `backend/app/modules/administration/user_security_service.py`, shared `UserSecurityDetails.tsx`/`AccountSecurityPanel.tsx`; projection/privacy tests and E2/E4/E5.
- [x] **Security audit trail** — Record role changes, user administration, and sensitive access actions without storing secrets in logs.
  - **Status: Verified locally** — Transactional business/auth-owner audit, operator/target attribution, configured/inline secret redaction and safe partial/unknown outcomes passed (G1-010, 021–024, 031–044).
  - **Evidence:** central redactor and `backend/app/modules/administration/router.py`; actual PG audit-failure rollback, sponsored auth reset and configured-secret regression tests.

## 2. Reporting & Sales Targets

- [x] **Business reporting dashboard** — Provide a centralized view of orders, sales, revenue, and other consistently defined business KPIs.
  - **Evidence:** `backend/app/modules/reporting/portal_router.py`; `admin-frontend/src/components/dashboard/OverviewSection.tsx`; `backend/tests/integration/test_admin_overview_reporting.py`
- [ ] **User-based sales reports** — Report order volumes and attributed revenue by sales representative or staff member using an explicit attribution rule.
  - **Status: Missing** — The dashboard is organization-wide; no staff-attributed order volume or revenue report was found.
  - **Evidence:** `backend/app/modules/reporting/portal_router.py`; `admin-frontend/src/components/dashboard/OverviewSection.tsx`
- [ ] **Sales target configuration** — Allow authorized managers to set weekly or monthly targets by user, measured in value and/or quantity.
  - **Status: Missing** — No per-user weekly or monthly target model, route, or manager configuration UI was found.
  - **Evidence:** `backend/app/modules/reporting/`; `admin-frontend/src/components/dashboard/OverviewSection.tsx`
- [ ] **Target progress** — Show achieved versus remaining targets, reporting periods, and clear treatment of cancellations, returns, and adjustments.
  - **Status: Missing** — No achieved-versus-remaining target calculation or treatment of returns and adjustments was found.
  - **Evidence:** `backend/app/modules/reporting/`; `backend/app/modules/orders/claims_router.py`
- [ ] **Filters & controlled exports** — Filter by date, user, customer segment, and order status; enforce permission checks on exports.
  - **Status: Partial** — Order search/status filters and date-scoped KPIs exist, but user/customer-segment report filters and permission-checked exports are not implemented as one reporting flow.
  - **Evidence:** `admin-frontend/src/components/dashboard/OrdersSection.tsx`; `backend/app/modules/reporting/cockpit_router.py`

## 3. Inventory & Floor-Wise Stock Management

- [ ] **Inventory visibility** — Display on-hand, available, reserved, and non-sellable stock, alongside product and stock status.
  - **Status: Partial** — Admin stock and buyer availability/on-hand/reserved information exist, but non-sellable stock is not represented as a separate quantity.
  - **Evidence:** `backend/app/modules/catalog/models.py`; `backend/app/modules/catalog/products_router.py`; `buyers-frontend/src/components/catalog/ProductCard.tsx`
- [ ] **Physical location hierarchy** — Support configurable Warehouse → Zone → Floor → Bin locations, with quantities traceable to each location.
  - **Status: Missing** — Inventory is product-level; no warehouse, zone, floor, or bin entities and per-location quantities were found.
  - **Evidence:** `backend/app/modules/inventory/models.py`; `backend/app/modules/catalog/models.py`
- [ ] **Stock movement records** — Record receipts, transfers, picks, returns, and other movements in a traceable stock ledger.
  - **Status: Missing** — No append-only receipt/transfer/pick/return stock ledger or movement service was found.
  - **Evidence:** `backend/app/modules/inventory/`
- [ ] **Stock adjustment tool** — Require reason codes for corrections (damage, audit correction, restock, etc.), with approver controls where warranted.
  - **Status: Partial** — Admins can edit product stock and a StockAdjustment table is declared, but no write workflow records reason, approver, and actor through that table.
  - **Evidence:** `admin-frontend/src/components/dashboard/ProductFormFields.tsx`; `backend/app/modules/catalog/products_router.py`; `backend/app/modules/inventory/models.py`
- [x] **Concurrency-safe stock allocation** — Reserve, release, and deduct inventory atomically so simultaneous orders cannot oversell stock.
  - **Evidence:** `backend/app/modules/inventory/services.py`; `backend/app/modules/orders/lifecycle.py`; `backend/tests/test_inventory_lifecycle.py`; `backend/tests/test_orders.py`
- [ ] **Live stock visibility** — Update connected screens via WebSockets, SSE, or efficient refresh; keep the backend authoritative if updates are delayed.
  - **Status: Partial** — Catalog responses expose backend-authoritative availability, but no stock-change SSE/WebSocket event or dedicated connected-screen refresh flow was found.
  - **Evidence:** `backend/app/modules/catalog/products_router.py`; `backend/app/modules/notifications/realtime.py`; `buyers-frontend/src/components/catalog/CatalogView.tsx`
- [ ] **Low-stock alerts** — Support configurable reorder thresholds and relevant alerts.
  - **Status: Partial** — A threshold and low-stock KPI count exist; no alerting worker or Admin notification for reorder thresholds was found. Buyer back-in-stock alerts are a different flow.
  - **Evidence:** `backend/app/modules/catalog/models.py`; `backend/app/modules/reporting/cockpit_service.py`; `backend/app/modules/notifications/stock_alerts_router.py`
- [ ] **Reconciliation & audit** — Provide cycle counts/reconciliation and a history of stock changes by user, time, quantity, and location.
  - **Status: Partial** — The adjustment table has actor/time/reason columns, but it has no active writer; cycle counts and location-level reconciliation are absent.
  - **Evidence:** `backend/app/modules/inventory/models.py`; `backend/app/modules/administration/database_inspector.py`

## 4. Catalog & Wholesale Ordering

- [x] **Categories & subcategories** — Maintain a multi-level product taxonomy with searchable, collapsible navigation that scales as categories grow.
  - **Evidence:** `backend/app/modules/catalog/hierarchy.py`; `buyers-frontend/src/components/catalog/CatalogSidebar.tsx`; `admin-frontend/src/components/dashboard/CategoryManagerDialog.tsx`
- [ ] **Customer categories** — Support Retail, Wholesale, VIP/Key Partner, or other approved segments with clear eligibility rules.
  - **Status: Partial** — Buyer profiles store free-text business_type; approved Retail/Wholesale/VIP segments and eligibility rules are not modeled.
  - **Evidence:** `backend/app/modules/buyers/models.py`; `backend/app/modules/buyers/profile_schemas.py`
- [ ] **Tiered pricing rules** — Apply customer-specific and quantity-based pricing, order minimums, and packaging rules consistently in the backend.
  - **Status: Partial** — Server-side base/scheduled offer pricing and quantity minimum/increment rules exist; per-customer and quantity-band prices are absent.
  - **Evidence:** `backend/app/modules/catalog/pricing.py`; `backend/app/modules/catalog/models.py`; `backend/app/modules/inventory/services.py`
- [x] **Rapid wholesale ordering** — Provide quantity controls and quick-add actions for efficiently adding multiple products from the catalog.
  - **Evidence:** `buyers-frontend/src/components/catalog/ProductCard.tsx`; `buyers-frontend/src/contexts/CartContext.tsx`; `backend/app/modules/inventory/services.py`
- [x] **Persistent floating cart** — Use an accessible, mobile-friendly sticky/slide-out cart that preserves catalog context and revalidates prices and quantities at checkout.
  - **Evidence:** `buyers-frontend/src/components/catalog/CartDrawer.tsx`; `buyers-frontend/src/contexts/CartContext.tsx`; `backend/app/modules/buyers/features_router.py`; `backend/app/modules/inventory/services.py`
- [ ] **Bulk product imports** — Import CSV/Excel with column mapping, validation preview, duplicate handling, row-level errors, and import summaries.
  - **Status: Partial** — The Admin API accepts validated JSON bulk upserts and records a bulk audit event; CSV/Excel parsing, column mapping, and preview are absent.
  - **Evidence:** `backend/app/modules/catalog/products_router.py`; `backend/app/modules/catalog/router.py`; `admin-frontend/src/components/dashboard/CatalogSection.tsx`
- [ ] **Controlled bulk edits** — Allow bulk changes to products, categories, and prices with preview and audit history; route stock quantity corrections through inventory controls.
  - **Status: Partial** — Bulk upsert validates rows and records audit events, but there is no preview workflow or change history per bulk row; stock is still editable in the product projection.
  - **Evidence:** `backend/app/modules/catalog/products_router.py`; `backend/app/modules/catalog/service.py`; `admin-frontend/src/components/dashboard/CatalogSection.tsx`

## 5. Order Management & Notifications

- [ ] **Order lifecycle** — Define permitted order transitions from placement through fulfillment, delivery, cancellation, and applicable returns.
  - **Status: Partial** — Placement through delivery and cancellation are modeled with guarded transitions; claims exist, but returns are not an order transition or inventory return lifecycle.
  - **Evidence:** `backend/app/modules/orders/state_machine.py`; `backend/app/modules/orders/lifecycle.py`; `backend/app/modules/orders/claims_router.py`
- [x] **Admin order notifications** — Show prompt in-app alerts for new orders, with deduplication, reliable delivery, and clear links to the order.
  - **Evidence:** `backend/app/modules/orders/router.py`; `backend/app/modules/notifications/realtime.py`; `backend/tests/test_admin_notifications.py`; `admin-frontend/src/components/layout/AdminHeader.tsx`
- [x] **Customer order updates** — Notify buyers about confirmation, fulfillment, dispatch, and delivery through appropriate in-app or push channels.
  - **Evidence:** `backend/app/modules/orders/lifecycle.py`; `backend/app/modules/notifications/outbox.py`; `backend/app/modules/notifications/localization.py`
- [ ] **Notification preferences** — Respect browser permission and customer opt-in, provide configurable preferences, and handle delivery failures gracefully.
  - **Status: Partial** — Persisted opt-in controls cover promotional and stock-alert in-app/email/SMS delivery; browser push permission and service-worker push are not implemented, and order-update preferences are not configurable.
  - **Evidence:** `backend/app/modules/buyers/features_router.py`; `backend/app/modules/buyers/models.py`; `backend/app/modules/notifications/stock_alerts_router.py`
- [ ] **Integration webhooks** — Where external systems need updates, use authenticated/signed webhooks, retry controls, and idempotent event processing.
  - **Status: Missing** — A signed inbound UseSend delivery/click webhook exists, but no outbound signed order-event integration with retry and idempotent consumer contract was found.
  - **Evidence:** `backend/app/modules/notifications/usesend_webhook.py`; `backend/app/modules/orders/`
- [ ] **Order traceability** — Maintain a visible history of status changes, responsible users, and relevant operational notes.
  - **Status: Partial** — Status history stores actor ID/role, reason, and timestamp and is shown in Admin order detail; the history does not provide a full named-actor and operational-notes audit view.
  - **Evidence:** `backend/app/modules/orders/models.py`; `backend/app/modules/orders/admin_router.py`; `admin-frontend/src/components/dashboard/AdminOrderDetailModal.tsx`

## 6. Internal Task System

- [ ] **Task delegation** — Allow authorized managers to assign tasks to staff with owner, description, priority, and due date.
  - **Status: Missing** — No task assignment model, API, or staff task UI was found.
  - **Evidence:** `backend/app/modules/`; `admin-frontend/src/components/dashboard/`
- [ ] **Business context links** — Link tasks to an order, product, or stock location where relevant (e.g., restock Floor 2 or pack Order #1042).
  - **Status: Missing** — No task records exist to link to orders, products, or stock locations.
  - **Evidence:** `backend/app/modules/orders/`; `backend/app/modules/catalog/`; `backend/app/modules/inventory/`
- [ ] **Task status tracking** — Provide Pending, In Progress, Completed, and optionally Blocked states with clear accountability.
  - **Status: Missing** — No task state machine for Pending/In Progress/Completed/Blocked was found.
  - **Evidence:** `backend/app/modules/`; `admin-frontend/src/components/dashboard/`
- [ ] **Task visibility & reminders** — Show assigned and overdue work with history, comments, and notifications without duplicating order/stock state.
  - **Status: Missing** — No assigned/overdue task view, comments, reminder job, or task notification flow was found.
  - **Evidence:** `backend/app/modules/notifications/`; `admin-frontend/src/components/dashboard/`

## 7. Omnichannel Marketing Hub

- [ ] **Product-based post creator** — Generate editable promotional copy and layouts from approved catalog products, pricing, and images.
  - **Status: Missing** — Business content supports banners and notification campaigns, but no editable product-based social post generator/layout flow was found.
  - **Evidence:** `admin-frontend/src/components/dashboard/BusinessContentSection.tsx`; `backend/app/modules/administration/business_content_router.py`
- [ ] **Scheduled banners** — Provide a calendar to preview, approve, schedule, publish, and retire promotional banners.
  - **Status: Partial** — A single active promotional banner can be configured; there is no banner calendar, start/end schedule, approval, or retirement workflow.
  - **Evidence:** `admin-frontend/src/components/dashboard/BusinessContentSection.tsx`; `backend/app/modules/administration/business_content_router.py`
- [ ] **Facebook & Instagram sharing** — Provide supported sharing flows and approved API integrations where platform permissions allow; keep a manual fallback.
  - **Status: Missing** — No Facebook/Instagram share flow or platform API integration was found.
  - **Evidence:** `admin-frontend/src/components/dashboard/BusinessContentSection.tsx`; `backend/app/modules/administration/`
- [ ] **WhatsApp sharing & campaigns** — Support direct catalog/product links and consent-based messaging through approved methods; honor opt-outs and platform limits.
  - **Status: Missing** — Promotional campaigns use email/SMS delivery; no WhatsApp share or messaging integration was found.
  - **Evidence:** `backend/app/modules/administration/campaigns.py`; `backend/app/modules/notifications/outbox.py`
- [ ] **Campaign approvals** — Control who can publish, which products/prices may be promoted, and how scheduled or failed posts are handled.
  - **Status: Partial** — Campaign audience preview, Admin capability checks, and durable delivery state exist, but there is no separate approval queue or scheduled-post failure workflow.
  - **Evidence:** `admin-frontend/src/components/dashboard/BusinessContentSection.tsx`; `backend/app/modules/administration/business_content_router.py`; `backend/app/modules/administration/campaigns.py`
- [ ] **Marketing measurements** — Track measurable campaign outcomes such as link clicks, registrations, and attributable orders without exposing restricted data.
  - **Status: Partial** — Provider email delivery/click events and campaign delivery counts exist; campaign registrations and attributable orders are not measured.
  - **Evidence:** `backend/app/modules/notifications/usesend_webhook.py`; `backend/app/modules/reporting/cockpit_service.py`; `backend/app/modules/administration/campaigns.py`

## 8. Progressive Web App (PWA)

- [x] **Installability** — Configure a valid web app manifest, icons, HTTPS, and service worker for supported browsers/devices.
  - **Evidence:** `buyers-frontend/vite.config.ts`; `admin-frontend/vite.config.ts`; `super-admin-frontend/vite.config.ts`; `packages/shared/src/pwa/registration.ts`; `e2e/pwa.spec.ts`
- [ ] **Offline-friendly read experience** — Cache approved static assets and selected non-sensitive read-only views; visibly indicate offline or stale data.
  - **Status: Partial** — The service worker caches the static app shell only; no selected read-only business data is cached and labeled stale/offline.
  - **Evidence:** `buyers-frontend/vite.config.ts`; `packages/shared/src/pwa/PwaBoundary.tsx`; `e2e/pwa.spec.ts`
- [x] **Safe offline restrictions** — Do not silently place orders, adjust stock, or assume current prices while offline; require fresh server validation.
  - **Evidence:** `packages/shared/src/pwa/PwaBoundary.tsx`; `buyers-frontend/vite.config.ts`; `e2e/pwa.spec.ts`
- [ ] **Updates & data protection** — Handle service-worker updates and cache expiry, clear sensitive data when required, and test low-connectivity behavior.
  - **Status: Partial** — Prompted worker updates are guarded around signed-in, dirty, or mutating sessions and API data is not cached; low-connectivity E2E coverage exists but was not run in this audit.
  - **Evidence:** `packages/shared/src/pwa/PwaBoundary.tsx`; `packages/shared/src/pwa/registration.ts`; `e2e/pwa.spec.ts`

## 9. Cross-Cutting Implementation & Release Checks

- [ ] **Scope & acceptance** — Assign an owner, priority, and measurable acceptance criteria to each selected feature before implementation.
  - **Status: Missing** — The checklist is a draft and does not assign owners, priority, or measurable acceptance criteria to each selected feature.
  - **Evidence:** `docs/ALPHATRADECENTRE-FEATURE-REQUIREMENTS-AND-IMPLEMENTATION-CHECKLIST.md`; `docs/ACCESS_CONTROL.md`
- [ ] **Security & correctness** — Verify permission boundaries, customer-specific prices, audit history, transaction safety, and failure recovery end to end.
  - **Status: Partial** — Security, pricing, transaction, and audit code/tests exist, but Group 1 access work is in flight and this review did not run full integration/E2E acceptance.
  - **Evidence:** `backend/app/platform/auth/`; `backend/app/modules/catalog/pricing.py`; `backend/app/modules/inventory/services.py`; `backend/tests/test_inventory_lifecycle.py`
- [ ] **Accessibility & localization** — Verify keyboard/mobile usability and required language parity on buyer and admin experiences.
  - **Status: Partial** — Shared English/Tamil/Sinhala dictionaries and accessible shared controls exist; this audit did not verify keyboard/mobile usability and language parity across every feature.
  - **Evidence:** `packages/shared/src/i18n/translations.ts`; `packages/shared/src/components/`; `packages/shared/src/i18n.tsx`
- [ ] **Regression verification** — Run focused automated tests and relevant integration/end-to-end checks before declaring an item complete.
  - **Status: Partial** — Focused unit/component suites passed in this review, but relevant PostgreSQL integration and Playwright end-to-end gates were not run.
  - **Evidence:** `backend/tests/test_inventory_lifecycle.py`; `backend/tests/test_admin_notifications.py`; `admin-frontend/src/test/OverviewSection.test.tsx`; `buyers-frontend/src/test/draft-persistence.test.tsx`
- [ ] **Controlled rollout** — Update relevant documentation/contracts and monitor the release; use reversible rollout or rollback measures where appropriate.
  - **Status: Unverified** — Repository release/rollback workflows are present, but this source-only review did not verify a live rollout, monitoring, or current rollback target.
  - **Evidence:** `.github/workflows/release-gate.yml`; `.github/workflows/cd.yml`; `docs/DEPLOYMENT.md`

## Suggested Implementation Sequence

Foundation: secure access, transactional inventory, catalog pricing, and order lifecycle. Operations: reporting, targets, task delegation, and reliable notifications. Growth: campaign tooling and further PWA/offline enhancements. Reprioritize after reviewing the current codebase and business needs.

## Implementation Safety Notes

These are implementation cautions, not new acceptance evidence or a promise of zero regressions. The checklist audit is a point-in-time source review; it ran focused unit/component checks, not the PostgreSQL integration or Playwright release suites.

### Safe dependency order and acceptance gates

1. **Establish an accepted baseline first.** The shared checkout contains in-flight Group 1 access-control changes. Finish their review and acceptance before layering on more permission-sensitive behavior. Enforce permissions on backend routes, exports, and workers; hiding controls is only a UI safeguard. Role/status changes must invalidate existing sessions, with stale-token tests proving revoked sessions cannot continue. Migration `059_staff_access_policy` is high-risk: follow its verified Recovery Point, compatibility, and writer-drain requirements in `AGENTS.md` and `docs/ACCESS_CONTROL.md`. A focused local policy test does not establish release readiness. **Gate:** the access matrix, session invalidation, migration review, and required CI evidence pass on a stable baseline.
2. **Agree business rules before schema work.** Decide sales-credit ownership and target math (including cancellation, returns, and adjustments); customer segments and customer/quantity-price precedence; warehouse hierarchy, opening-stock allocation, non-sellable states, adjustment approvals, and return-restocking rules; and what campaign events may be measured. Define which offline views may contain account-specific data. **Gate:** owners approve testable acceptance criteria for these choices.
3. **Expand schema and contracts compatibly.** Prefer additive tables/nullable fields and optional API additions. Keep existing product stock fields and order price/unit snapshots readable while new paths are introduced. Run bounded, restartable, idempotent backfills; compare row counts and business invariants before switching reads or writes. Update OpenAPI/generated types and documentation with route changes. Delay destructive cleanup until the new path is proven and old application versions are out of service. **Gate:** migration safety, compatibility, backfill reconciliation, and API contract checks pass.
4. **Preserve transactional inventory and order invariants.** If locations and a ledger are added, define one authoritative write path and ensure product totals equal location balances while reservations remain tied to open orders. Use a consistent lock order and commit stock movements, reservations, order transitions, and audit records together; do not turn bulk catalog edits into an alternate stock writer. Preserve historical order snapshots. Define return authorization and restocking before changing lifecycle effects. **Gate:** tests cover opening-balance reconciliation, transfers, cancellation/rejection releases, shipped-quantity deductions, returns, and simultaneous orders without overselling.
5. **Make imports and delivery retries safe.** Stage imports for preview, validate all rows with row-level errors, define duplicate behavior, and make retries idempotent before applying writes. Queue notification and outbound-webhook work transactionally; use unique event/delivery keys, signatures, replay protection, bounded retries, and observable failures. Keep provider network calls outside business transactions. **Gate:** partial/invalid imports write no unintended rows, and retry/replay tests prove no duplicate business effects or notifications.
6. **Resolve external prerequisites before integration work.** Obtain the selected provider's credentials, account access, approval, and test environment; verify its current API terms and consent requirements when the integration is scoped. Confirm who owns destination endpoints and signing secrets for outbound webhooks. Do not assume platform permissions or commit secrets. **Gate:** a test integration succeeds with approved test credentials and opt-in/opt-out behavior is verified.
7. **Add offline data only with identity isolation.** Keep the current static-shell cache policy until specific read views are approved. Any account-specific cache must be partitioned by identity and cleared on sign-out/session revocation; never replay writes offline, and visibly mark stale data. **Gate:** separate browser contexts prove no cross-account data leak, and offline-to-online tests require fresh server validation before mutation.
8. **Roll out gradually with evidence.** Use server-enforced, default-off flags for new behavior, then enable in stages while watching stock/price invariants, permission denials, outbox failures, and relevant business metrics. Before release, run focused tests plus PostgreSQL integration/migration, API-contract, and relevant browser/PWA E2E checks; use the repository release gate. **Gate:** rollback steps and monitoring owners are documented, and production evidence is reviewed before wider enablement.

### Stop conditions and rollback

Stop the rollout if access checks fail closed incorrectly, a migration/backfill count or stock balance differs unexpectedly, historical price snapshots change, imports or webhook retries create duplicates, notification failures accumulate, a user-specific cache crosses identities, or required provider approval/consent is missing. Keep feature flags off while investigating. Separate application rollback from database/media recovery: retain the last successful production release as the code rollback target and a separately verified Recovery Point for data recovery. Do not roll old code onto a schema it cannot safely read; use the approved recovery plan for data-changing failures.
