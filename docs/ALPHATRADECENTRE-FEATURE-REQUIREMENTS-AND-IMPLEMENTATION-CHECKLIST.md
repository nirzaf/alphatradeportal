# AlphaTradeCentre — Feature Requirements & Implementation Checklist

Product scope and evidence register | Groups 1 & 2 locally implemented | 29 October 2026

A checked requirement means the requested implementation is complete and its
stated local verification scope has supporting code and executed evidence. It
does not certify every acceptance variant, production deployment, physical device
or browser engine. This review read all 51 requirements and rechecked the owning
source for Groups 3–8; remaining gaps are named individually below.

**Earlier verified Group 1 snapshot (historical baseline):** existing `main`, baseline `fad70ddc`, application
fingerprint `f28870ef9388`; final source `b22df2c67492` differs only by a post-CI
rollback-guard test independently covered by 67 passing policy/migration tests.
`E2E_RETRIES=0 pnpm run test:ci` and `pnpm run check:phase` both EXIT 0: 1,469
backend units, 249 backend PG, 55 auth PG, 209 Chromium browser, 15 built PWA,
88% changed-line coverage. Native 21 zero-retry browser cases also passed.
All 60 tasks and exact test pointers are in [Access control](./ACCESS_CONTROL.md).

**Current review:** existing `main` at `028fd62c00b21744d53846d0798471d72ba1dc27`
plus the uncommitted Group 2 changes; no commit or deployment. Current regression
evidence is the passing full `pnpm run test:ci` v2 pre-recovery-patch snapshot
(`/tmp/atc-group2-ci-final-v2.log`): 1,581 backend units, 371 PG, 55 auth PG,
Buyer 178/Admin 231/Super Admin 102/shared 295, auth coverage 143, 210 zero-retry
browser cases and 15 built PWA scenarios; changed-line coverage 82%.

**Final frontend recovery patch:** current source retains the sealed target body
and operation ID across an ambiguous outcome and close/reopen. Source and regression
review confirms 28 focused passes, final Admin coverage 234 tests (84.96% lines,
75.39% branches), final phase/full build PASS and refreshed changed-line coverage
84% (3,583 lines, 539 missing; floor 80%). Logs: `/tmp/atc-group2-admin-coverage-final.log`,
`/tmp/atc-group2-final-ui-gates.log`, `/tmp/atc-group2-changed-coverage-final.log`.
The final fresh-image blocking cohort passed all 210 tests in 5.8m with zero
retries; built PWA passed 15 in 33s. Recovery test 81 passed 8.7s with real target
commit, aborted response and exact body/UUID retry returning replayed=true and the
same target ID. AC-G2-065/G2-037 are verified within that local scope.
These are composite snapshots; no same-source final full-CI claim is made. Backend
and API contracts are unchanged by the recovery patch.

Concurrent documentation/rule renames and tooling changes were preserved.
Current-tree agent/docs gates passed after normalization; application evidence is
scoped to the snapshots above. No commit or deployment was performed for this task.

**External/unverified:** production cutover/writer drain approval, production
DB/media Recovery Point and enforcement-compatible rollback release, physical
devices and non-Chromium acceptance. No deployment was performed.

**Current review totals:** 20 completed implementations in their stated local
scope, 20 Partial, 10 Missing and 1 Unverified (51 requirements). All six Group 1
and five Group 2 implementations are checked. The PWA update/data-protection item
is now checked from current source and 15 executed built scenarios; the remaining
Groups 3–8 gaps were rechecked rather than blanket carried forward.

## 1. User Management & Access Control (RBAC)

- [x] **Authentication & sessions** — Provide secure sign-in and sign-out, session expiry, session revocation, and appropriate additional authentication controls.
  - **Status: Verified locally** — Live JWT/session/cutoff, OTP/elevation, safe inventory, atomic revocation and failed logout/replay behavior pass unit, real-PG and two-session browser tests (G1-027–040, 052–055).
  - **Evidence:** `backend/app/platform/auth/normal_session.py`, `auth-service/src/session-management.ts`; AUTH native/session/audit tests; E2/E4 and shared session-boundary tests in the [task register](./ACCESS_CONTROL.md).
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

Local implementation follows [Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md),
which owns D01–D12, exact metrics, 51 task dispositions and 75 acceptance scenarios.
All five implementations below are complete locally. Their cited automated and
browser scopes passed on the snapshots above; final AC-G2-065 recovery E2E
also passed in the final 210-case blocking cohort. See the owning register for individual
partially verified/external scenarios. This is not production deployment evidence.

- [x] **Business reporting dashboard** — Provide a centralized view of orders, sales, revenue, and other consistently defined business KPIs.
  - **Status: Verified locally** — Existing Overview remains organization-wide commercial order value and UTC ordering activity, with a separate UTC Super Admin cockpit (G2-003, G2-004).
  - **Evidence:** `backend/app/modules/reporting/portal_router.py`, `admin-frontend/src/components/dashboard/OverviewSection.tsx`; `backend/tests/integration/test_admin_overview_reporting.py`, `backend/tests/test_cockpit.py`.
- [x] **User-based sales reports** — Report order volumes and attributed revenue by sales representative or staff member using an explicit attribution rule.
  - **Status: Verified locally** — Explicit captured staff attribution at order submission with pre-delivery versioned corrections, buyer default-owner assignment, separate `order_activity` and `delivered_sales` bases, and known-subtotal/coverage semantics (G2-007, 012–016, 020–022, 031–036).
  - **Evidence:** `backend/app/modules/reporting/sales_service.py`, `backend/app/modules/reporting/sales_router.py`, `backend/app/modules/buyers/sales_assignment.py`, `backend/app/modules/orders/sales_attribution.py`, `admin-frontend/src/components/dashboard/sales/SalesSection.tsx`; `backend/tests/integration/test_sales_reporting.py`, `backend/tests/integration/test_sales_attribution.py`, `e2e/sales-targets.spec.ts`.
- [x] **Sales target configuration** — Allow authorized managers to set weekly or monthly targets by user, measured in value and/or quantity.
  - **Status: Verified locally** — Versioned weekly/monthly LKR targets for eligible staff, deliberate `sales.targets.manage` capability grants, idempotent creation, and reasoned amendments/cancellation; final recovery-component tests pass 28, with real-commit/aborted-response/close-reopen/exact-retry E2E passed (test 81,8.7s) (G2-005–006, 008, 023–025, 027, 037–038).
  - **Evidence:** `backend/app/modules/reporting/sales_models.py`, `backend/app/modules/reporting/target_service.py`, `backend/app/migrations/versions/060_sales_reporting_targets.py`, `admin-frontend/src/components/dashboard/sales/TargetsTab.tsx`; `backend/tests/integration/test_sales_targets.py`, `admin-frontend/src/test/sales-editors.test.tsx`, `e2e/sales-targets.spec.ts`.
- [x] **Target progress** — Show achieved versus remaining targets, reporting periods, and clear treatment of cancellations, returns, and adjustments.
  - **Status: Verified locally** — Full staff-period target scope independent of exploratory filters, exact value/base-piece progress arithmetic, append-only report adjustments/reversals restating the delivery cohort, and unknown-coverage states (G2-009, 017–019, 026, 039–040).
  - **Evidence:** `backend/app/modules/reporting/target_service.py`, `backend/app/modules/orders/sales_adjustments.py`, `backend/app/modules/orders/sales_router.py`, `admin-frontend/src/components/dashboard/sales/SalesAdjustmentsPanel.tsx`; `backend/tests/integration/test_sales_adjustments.py`, `admin-frontend/src/test/sales-ui.test.tsx`, `e2e/sales-targets.spec.ts`.
- [x] **Filters & controlled exports** — Filter by date, user, customer segment, and order status; enforce permission checks on exports.
  - **Status: Verified locally** — Bounded `Asia/Colombo` date ranges, staff/Unassigned and captured business-type segment filters, compatible status filtering, and transactional CSV export gated by `reports.export` with bounded text-cell neutralization and row/byte caps; actual Calc import retained 10 rows as text with 0 formula cells, while Excel/Google Sheets imports and CSV re-save protection remain unverified (G2-010–011, 028–030, 032, 041).
  - **Evidence:** `backend/app/modules/reporting/sales_periods.py`, `backend/app/modules/reporting/sales_export.py`, `admin-frontend/src/components/dashboard/sales/SalesControls.tsx`, `admin-frontend/src/api/sales.ts`; `backend/tests/integration/test_sales_security_review.py`, `admin-frontend/src/test/sales-api.test.ts`, `e2e/sales-targets.spec.ts`.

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
  - **Status: Partial** — Buyer profiles store free-text business_type and Group 2 captures it as an order-time reporting segment; approved Retail/Wholesale/VIP pricing categories and eligibility rules are still not modeled.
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
  - **Status: Partial** — Placement through delivery and cancellation are modeled with guarded transitions; claims and Group 2 report-only return/value reductions exist, but returns are not an order transition, refund or inventory-return lifecycle.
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
  - **Status: Partial** — The approved service worker intentionally caches the static app shell only and displays a Connection required boundary; no selected business-data read view is available offline. This is a deliberate privacy boundary, not a recommendation to cache private catalog/report data.
  - **Evidence:** `buyers-frontend/vite.config.ts`; `packages/shared/src/pwa/PwaBoundary.tsx`; `e2e/pwa.spec.ts`
- [x] **Safe offline restrictions** — Do not silently place orders, adjust stock, or assume current prices while offline; require fresh server validation.
  - **Evidence:** `packages/shared/src/pwa/PwaBoundary.tsx`; `buyers-frontend/vite.config.ts`; `e2e/pwa.spec.ts`
- [x] **Updates & data protection** — Handle service-worker updates and cache expiry, clear sensitive data when required, and test low-connectivity behavior.
  - **Status: Verified locally (built Chromium fixtures)** — Inspected prompted registration and the static-cache allowlist; the executed 15-case built PWA cohort covers three portals × five scenarios: manifest/static-cache/offline cold launch/no API mutation replay; dirty-form/Later update deferral; cross-tab deferral plus explicit upgrade/rollback; responsive keyboard/connection controls; and same-path worker removal/cache clearing. This supersedes the earlier “not run in this audit” limitation for this local scope. Physical install/device and non-Chromium acceptance remain unverified.
  - **Evidence:** `packages/shared/src/pwa/PwaBoundary.tsx`; `packages/shared/src/pwa/registration.ts`; `e2e/pwa.spec.ts` (the five named tests, once per portal); all three Vite PWA configs (`runtimeCaching: []`, cleanupOutdatedCaches and selfDestroying); pre-patch full-CI log and final fresh-image 15-PWA result.

## 9. Cross-Cutting Implementation & Release Checks

- [ ] **Scope & acceptance** — Assign an owner, priority, and measurable acceptance criteria to each selected feature before implementation.
  - **Status: Partial** — Groups 1 and 2 have explicit task and measurable acceptance registers, while Groups 3–8 remain planning backlog items without assigned owners, priority, or acceptance criteria.
  - **Evidence:** `docs/ALPHATRADECENTRE-FEATURE-REQUIREMENTS-AND-IMPLEMENTATION-CHECKLIST.md`; `docs/ACCESS_CONTROL.md`; `docs/REPORTING_SALES_TARGETS.md`
- [ ] **Security & correctness** — Verify permission boundaries, customer-specific prices, audit history, transaction safety, and failure recovery end to end.
  - **Status: Partial** — Security, permission boundaries, audit history and transaction safety have executed local Group 1/2 evidence; final target recovery browser checks passed, while customer-specific pricing/remaining group workflows are not yet implemented.
  - **Evidence:** `backend/app/platform/auth/`; `backend/app/modules/catalog/pricing.py`; `backend/app/modules/inventory/services.py`; `backend/tests/integration/test_group1_security_review.py`; `backend/tests/integration/test_sales_security_review.py`
- [ ] **Accessibility & localization** — Verify keyboard/mobile usability and required language parity on buyer and admin experiences.
  - **Status: Partial** — Shared English/Tamil/Sinhala dictionaries, accessible shared controls, and Group 1/2 mobile/keyboard checks exist; full cross-feature device and assistive-technology qualification across remaining backlog items is pending.
  - **Evidence:** `packages/shared/src/i18n/translations.ts`; `packages/shared/src/components/`; `packages/shared/src/i18n.tsx`
- [ ] **Regression verification** — Run focused automated tests and relevant integration/end-to-end checks before declaring an item complete.
  - **Status: Partial** — The historical Group 1 and pre-recovery-patch Group 2 full-CI snapshots passed; final frontend phase/build/coverage passed, with the current 210-case blocking-browser and 15-case built-PWA cohorts passed. Remaining backlog workflows are not thereby implemented or verified.
  - **Evidence:** `docs/ACCESS_CONTROL.md`; `docs/REPORTING_SALES_TARGETS.md`; `backend/tests/test_inventory_lifecycle.py`; `backend/tests/test_admin_notifications.py`
- [ ] **Controlled rollout** — Update relevant documentation/contracts and monitor the release; use reversible rollout or rollback measures where appropriate.
  - **Status: Unverified** — Repository release/rollback workflows and high-risk migration procedures are documented, but live production rollout, monitoring, and Recovery Point verification were not performed in this local check.
  - **Evidence:** `.github/workflows/release-gate.yml`; `.github/workflows/cd.yml`; `docs/DEPLOYMENT.md`

## Suggested Implementation Sequence

Foundation: secure access, transactional inventory, catalog pricing, and order lifecycle. Operations: reporting, targets, task delegation, and reliable notifications. Growth: campaign tooling and further PWA/offline enhancements. Reprioritize after reviewing the current codebase and business needs.

## Implementation Safety Notes

These are implementation cautions, not new acceptance evidence or a promise of
zero regressions. The earlier checklist audit was source/focused-test only. This
2026-10-29 update incorporates current code review and the executed local
PostgreSQL/Playwright/PWA evidence above, preserving the pre-patch versus final
frontend snapshot boundary. The documentation owner did not rerun those suites.

### Safe dependency order and acceptance gates

1. **Establish an accepted baseline first.** Group 1 local acceptance is recorded above; refresh the actual candidate and deployed compatibility before layering on more permission-sensitive behavior. Enforce permissions on backend routes, exports, and workers; hiding controls is only a UI safeguard. Role/status changes must invalidate existing sessions, with stale-token tests proving revoked sessions cannot continue. Migrations `059_staff_access_policy` and `060_sales_reporting_targets` are high-risk: follow its verified Recovery Point, compatibility, and writer-drain requirements in `AGENTS.md` and `docs/ACCESS_CONTROL.md`. A focused local policy test does not establish release readiness. **Gate:** the access matrix, session invalidation, migration review, and required CI evidence pass on a stable baseline.
2. **Agree business rules before schema work.** Decide sales-credit ownership and target math (including cancellation, returns, and adjustments); customer segments and customer/quantity-price precedence; warehouse hierarchy, opening-stock allocation, non-sellable states, adjustment approvals, and return-restocking rules; and what campaign events may be measured. Define which offline views may contain account-specific data. **Gate:** owners approve testable acceptance criteria for these choices.
3. **Expand schema and contracts compatibly.** Prefer additive tables/nullable fields and optional API additions. Keep existing product stock fields and order price/unit snapshots readable while new paths are introduced. Run bounded, restartable, idempotent backfills; compare row counts and business invariants before switching reads or writes. Update OpenAPI/generated types and documentation with route changes. Delay destructive cleanup until the new path is proven and old application versions are out of service. **Gate:** migration safety, compatibility, backfill reconciliation, and API contract checks pass.
4. **Preserve transactional inventory and order invariants.** If locations and a ledger are added, define one authoritative write path and ensure product totals equal location balances while reservations remain tied to open orders. Use a consistent lock order and commit stock movements, reservations, order transitions, and audit records together; do not turn bulk catalog edits into an alternate stock writer. Preserve historical order snapshots. Define return authorization and restocking before changing lifecycle effects. **Gate:** tests cover opening-balance reconciliation, transfers, cancellation/rejection releases, shipped-quantity deductions, returns, and simultaneous orders without overselling.
5. **Make imports and delivery retries safe.** Stage imports for preview, validate all rows with row-level errors, define duplicate behavior, and make retries idempotent before applying writes. Queue notification and outbound-webhook work transactionally; use unique event/delivery keys, signatures, replay protection, bounded retries, and observable failures. Keep provider network calls outside business transactions. **Gate:** partial/invalid imports write no unintended rows, and retry/replay tests prove no duplicate business effects or notifications.
6. **Resolve external prerequisites before integration work.** Obtain the selected provider's credentials, account access, approval, and test environment; verify its current API terms and consent requirements when the integration is scoped. Confirm who owns destination endpoints and signing secrets for outbound webhooks. Do not assume platform permissions or commit secrets. **Gate:** a test integration succeeds with approved test credentials and opt-in/opt-out behavior is verified.
7. **Add offline data only with identity isolation.** Keep the current static-shell cache policy until specific read views are approved. Any account-specific cache must be partitioned by identity and cleared on sign-out/session revocation; never replay writes offline, and visibly mark stale data. **Gate:** separate browser contexts prove no cross-account data leak, and offline-to-online tests require fresh server validation before mutation.
8. **Roll out gradually with evidence.** Use existing approved activation controls and deliberate permission assignment (Group 2 adds ungranted capabilities, not a new flag subsystem), then enable in stages while watching stock/price invariants, permission denials, outbox failures, and relevant business metrics. Before release, run focused tests plus PostgreSQL integration/migration, API-contract, and relevant browser/PWA E2E checks; use the repository release gate. **Gate:** rollback steps and monitoring owners are documented, and production evidence is reviewed before wider enablement.

### Stop conditions and rollback

Stop the rollout if access checks fail closed incorrectly, a migration/backfill count or stock balance differs unexpectedly, historical price snapshots change, imports or webhook retries create duplicates, notification failures accumulate, a user-specific cache crosses identities, or required provider approval/consent is missing. Keep feature flags off while investigating. Separate application rollback from database/media recovery: retain the last successful production release as the code rollback target and a separately verified Recovery Point for data recovery. Do not roll old code onto a schema it cannot safely read; use the approved recovery plan for data-changing failures.
