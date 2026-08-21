# Web Interface Guidelines Review — All Portals

**Date:** 2026-08-21
**Scope:** buyers-frontend, admin-frontend, super-admin-frontend, packages/shared (88 TSX/CSS files)
**Source:** [vercel-labs/web-interface-guidelines](https://github.com/vercel-labs/web-interface-guidelines)

> Note: untracked audit artifact. Do not commit under `docs/` without indexing it in
> `docs/README.md` (`npm run check:docs` gate).

---

## buyers-frontend

### buyers-frontend/src/components/auth/SegmentedOtpInput.tsx
- buyers-frontend/src/components/auth/SegmentedOtpInput.tsx:30 - focus-stealing effect: `digits` new array every render → effect re-runs each parent render, yanks focus to first empty cell; also unconditioned mount autofocus on mobile
- buyers-frontend/src/components/auth/SegmentedOtpInput.tsx:84 - OTP cells missing `spellCheck={false}`/autocorrect suppression

### buyers-frontend/src/components/auth/LoginScreen.tsx
- buyers-frontend/src/components/auth/LoginScreen.tsx:233 - only `<h1>` is inside `aria-hidden` aside; AT outline starts at `<h2>`
- buyers-frontend/src/components/auth/LoginScreen.tsx:319 - inputs have `autoComplete` but no `name` (also 332, 347, 363)
- buyers-frontend/src/components/auth/LoginScreen.tsx:347 - email/identifier inputs missing `spellCheck={false}` (also 363)
- buyers-frontend/src/components/auth/LoginScreen.tsx:338 - placeholder shows pattern but no trailing `…`
- buyers-frontend/src/components/auth/LoginScreen.tsx:470 - mode-switch link-style buttons have no `hover:` state (also 478, 489, 501, 511)

### buyers-frontend/src/components/auth/ProfileSetupScreen.tsx
- buyers-frontend/src/components/auth/ProfileSetupScreen.tsx:79 - hardcoded English error strings bypass i18n (also 83–95, 114)
- buyers-frontend/src/components/auth/ProfileSetupScreen.tsx:200 - hardcoded English "Billing Address" heading
- buyers-frontend/src/components/auth/ProfileSetupScreen.tsx:169 - inputs/selects missing `name` (also 185, 207, 227, 248, 271, 287)
- buyers-frontend/src/components/auth/ProfileSetupScreen.tsx:176 - placeholders show pattern but no trailing `…` (also 192, 276, 292)
- buyers-frontend/src/components/auth/ProfileSetupScreen.tsx:298 - single detached error block; no focus move to first error on submit
- buyers-frontend/src/components/auth/ProfileSetupScreen.tsx:318 - submit button below 44px touch target
- buyers-frontend/src/components/auth/ProfileSetupScreen.tsx:151 - page heading starts at `<h2>`; no `<h1>`

### buyers-frontend/src/components/auth/AccountStatusScreen.tsx
- buyers-frontend/src/components/auth/AccountStatusScreen.tsx:32 - heading starts at `<h2>`; no `<h1>`

### buyers-frontend/src/components/auth/AdminRedirectScreen.tsx
- buyers-frontend/src/components/auth/AdminRedirectScreen.tsx:34 - heading starts at `<h2>`; no `<h1>`

### buyers-frontend/src/components/auth/PhoneEnrollmentScreen.tsx
- buyers-frontend/src/components/auth/PhoneEnrollmentScreen.tsx:74 - heading starts at `<h2>`; no `<h1>`
- buyers-frontend/src/components/auth/PhoneEnrollmentScreen.tsx:84 - tel input missing `name`
- buyers-frontend/src/components/auth/PhoneEnrollmentScreen.tsx:90 - placeholder doesn't end with `…`
- buyers-frontend/src/components/auth/PhoneEnrollmentScreen.tsx:130 - "Back to sign in" button has no `hover:` state

### buyers-frontend/src/components/auth/ResetPasswordScreen.tsx
- buyers-frontend/src/components/auth/ResetPasswordScreen.tsx:62 - heading starts at `<h2>`; no `<h1>`

### buyers-frontend/src/components/catalog/ProductCard.tsx
- buyers-frontend/src/components/catalog/ProductCard.tsx:106 - whole card clickable `<article tabIndex={0} role="group" onClick>` — `role="group"` hides clickability; use link/button semantics
- buyers-frontend/src/components/catalog/ProductCard.tsx:92 - add-to-cart success conveyed only by color/icon swap; no `aria-live` announcement (also 304)

### buyers-frontend/src/components/catalog/CatalogView.tsx
- buyers-frontend/src/components/catalog/CatalogView.tsx:517 - product grid grows unbounded via Load More with no virtualization (>50 items)
- buyers-frontend/src/components/catalog/CatalogView.tsx:499 - load-failure box lacks `role="alert"`/live region; raw untranslated `err.message` rendered as fallback

### buyers-frontend/src/components/catalog/CatalogSidebar.tsx
- buyers-frontend/src/components/catalog/CatalogSidebar.tsx:85 - animates `width,padding` layout properties; transform/opacity only
- buyers-frontend/src/components/catalog/CatalogSidebar.tsx:83 - mobile filter sheet missing Escape-to-close handling
- buyers-frontend/src/components/catalog/CatalogSidebar.tsx:89 - closed sheet leaves inner buttons keyboard-focusable off-screen (no `inert`)

### buyers-frontend/src/components/catalog/PromoBanner.tsx
- buyers-frontend/src/components/catalog/PromoBanner.tsx:84 - CTA `<button>` nested inside wrapping `<a>` — nested interactive elements

### buyers-frontend/src/components/catalog/ProductDetailDrawer.tsx
- buyers-frontend/src/components/catalog/ProductDetailDrawer.tsx:118 - thumbnail `<button>` given `role="listitem"`, stripping button semantics (also 281)

### buyers-frontend/src/components/catalog/CartDrawer.tsx
- buyers-frontend/src/components/catalog/CartDrawer.tsx:131 - remove-from-cart immediate; no confirmation/undo (destructive)
- buyers-frontend/src/components/catalog/CartDrawer.tsx:232 - review-dialog buttons below 44px touch target (also 240)

### buyers-frontend/src/components/catalog/CatalogHero.tsx
- buyers-frontend/src/components/catalog/CatalogHero.tsx:37 - hero `<h1>` missing `text-balance`

### buyers-frontend/src/components/common/TrackingDrawer.tsx
- buyers-frontend/src/components/common/TrackingDrawer.tsx:57 - hardcoded English fallback `"Cancelled by buyer"`
- buyers-frontend/src/components/common/TrackingDrawer.tsx:111 - cancel trigger below 44px (also 163, 171)

### buyers-frontend/src/components/common/InvoiceActions.tsx
- buyers-frontend/src/components/common/InvoiceActions.tsx:54 - icon-only buttons 40px, below 44px convention (also 55)

### buyers-frontend/src/components/common/DeliveryPolicyModal.tsx
- buyers-frontend/src/components/common/DeliveryPolicyModal.tsx:18 - "Got it" button below 44px convention

### buyers-frontend/src/components/common/SupplierAssuranceModal.tsx
- buyers-frontend/src/components/common/SupplierAssuranceModal.tsx:17 - close button below 44px convention

### buyers-frontend/src/components/dashboard/buyer/BuyerDashboard.tsx
- buyers-frontend/src/components/dashboard/buyer/BuyerDashboard.tsx:116 - status compared via `.toLowerCase()` on localized text — breaks in ta/si locales (also 152, 193)
- buyers-frontend/src/components/dashboard/buyer/BuyerDashboard.tsx:188 - hardcoded English `Order #` prefix
- buyers-frontend/src/components/dashboard/buyer/BuyerDashboard.tsx:219 - buttons below 44px (also 285, 293)
- buyers-frontend/src/components/dashboard/buyer/BuyerDashboard.tsx:38 - "View all orders" rendered as non-interactive `<span>` — false affordance

### buyers-frontend/src/components/layout/Header.tsx
- buyers-frontend/src/components/layout/Header.tsx:386 - cart count badge has no `aria-live`; cart updates not announced
- buyers-frontend/src/components/layout/Header.tsx:325 - `role="menu"` lacks arrow-key navigation and focus movement into menu on open
- buyers-frontend/src/components/layout/Header.tsx:239 - suggestion price missing `tabular-nums`

### buyers-frontend/src/components/layout/MobileTabBar.tsx
- buyers-frontend/src/components/layout/MobileTabBar.tsx:22 - active tab indicated by color only; no `aria-current="page"`

**✓ pass:** App.tsx, CatalogToolbar.tsx, CartContext.tsx, index.css, main.tsx

---

## admin-frontend

### admin-frontend/src/components/dashboard/AdminDashboard.tsx
- admin-frontend/src/components/dashboard/AdminDashboard.tsx:762 - edit/add-product dialogs discard unsaved edits with no warning (also 780)
- admin-frontend/src/components/dashboard/AdminDashboard.tsx:1549 - category enable/disable applies immediately, no confirmation (destructive toggle)
- admin-frontend/src/components/dashboard/AdminDashboard.tsx:1603 - sidebar animates `width` layout property
- admin-frontend/src/components/dashboard/AdminDashboard.tsx:1334 - enhancement review buttons below 44px (also 1344, 1363, 1376)
- admin-frontend/src/components/dashboard/AdminDashboard.tsx:1633 - collapsed nav items rely on `title` for accessible name; use `sr-only` label

### admin-frontend/src/components/dashboard/AdminOrderDetailModal.tsx
- admin-frontend/src/components/dashboard/AdminOrderDetailModal.tsx:412 - hardcoded English `"item(s) removed."` bypasses i18n (also 413)
- admin-frontend/src/components/dashboard/AdminOrderDetailModal.tsx:408 - decorative icons missing `aria-hidden` (also 501, 517, 567)
- admin-frontend/src/components/dashboard/AdminOrderDetailModal.tsx:322 - qty input `outline-none` without focus-visible replacement
- admin-frontend/src/components/dashboard/AdminOrderDetailModal.tsx:447 - notes input missing `name`
- admin-frontend/src/components/dashboard/AdminOrderDetailModal.tsx:696 - raw `actor_role` enum untranslated
- admin-frontend/src/components/dashboard/AdminOrderDetailModal.tsx:322 - qty/fulfilled inputs 32px, below 44px (also 362)

### admin-frontend/src/components/dashboard/BusinessContentSection.tsx
- admin-frontend/src/components/dashboard/BusinessContentSection.tsx:356 - hardcoded English `"Landing URL:"` label
- admin-frontend/src/components/dashboard/BusinessContentSection.tsx:133 - `role="tab"` buttons with no arrow-key handler / tabpanel association
- admin-frontend/src/components/dashboard/BusinessContentSection.tsx:338 - hand-rolled fixed dialog: no Escape, no focus trap, no overscroll containment

### admin-frontend/src/components/dashboard/BuyersSection.tsx
- admin-frontend/src/components/dashboard/BuyersSection.tsx:172 - approve/reject buttons ~26px tall, below 44px
- admin-frontend/src/components/dashboard/BuyersSection.tsx:201 - suspend/reactivate icon buttons 32px (also 222)
- admin-frontend/src/components/dashboard/BuyersSection.tsx:68 - KPI numerals missing `tabular-nums` (also 72, 78)

### admin-frontend/src/components/dashboard/CameraCaptureModal.tsx
- admin-frontend/src/components/dashboard/CameraCaptureModal.tsx:225 - icon-only upload control has `title` but no `aria-label`

### admin-frontend/src/components/dashboard/CatalogSection.tsx
- admin-frontend/src/components/dashboard/CatalogSection.tsx:160 - row action IconButtons 32px, below 44px (also 161)
- admin-frontend/src/components/dashboard/CatalogSection.tsx:58 - checkbox weak 1px `:focus` ring, not `:focus-visible`
- admin-frontend/src/components/dashboard/CatalogSection.tsx:69 - filter chips ~26px tall, below 44px (also 70–72)

### admin-frontend/src/components/dashboard/CategoryManagerDialog.tsx
- admin-frontend/src/components/dashboard/CategoryManagerDialog.tsx:190 - `<span onDoubleClick>` rename trigger, no keyboard access
- admin-frontend/src/components/dashboard/CategoryManagerDialog.tsx:116 - `role="tab"` buttons with no arrow-key handler / aria-controls
- admin-frontend/src/components/dashboard/CategoryManagerDialog.tsx:203 - edit button 28px, below 44px (also 164, 177, 217)
- admin-frontend/src/components/dashboard/CategoryManagerDialog.tsx:120 - localized-category input missing `name`

### admin-frontend/src/components/dashboard/MediaPickerModal.tsx
- admin-frontend/src/components/dashboard/MediaPickerModal.tsx:170 - media search input has placeholder only, no label/aria-label
- admin-frontend/src/components/dashboard/MediaPickerModal.tsx:255 - decorative `Check` icon missing `aria-hidden`
- admin-frontend/src/components/dashboard/MediaPickerModal.tsx:249 - "enhanced" badge state conveyed via `title` only, invisible to AT
- admin-frontend/src/components/dashboard/MediaPickerModal.tsx:140 - action buttons below 44px (also 154, 213, 273, 276)

### admin-frontend/src/components/dashboard/MediaSection.tsx
- admin-frontend/src/components/dashboard/MediaSection.tsx:259 - `formatBytes` hardcodes decimal formatting instead of `Intl.NumberFormat`
- admin-frontend/src/components/dashboard/MediaSection.tsx:627 - pagination icon buttons missing `aria-label`, icons not `aria-hidden` (also 638)
- admin-frontend/src/components/dashboard/MediaSection.tsx:701 - AI-enhance icon button `title` only, no `aria-label`; icon not `aria-hidden` (also 703)
- admin-frontend/src/components/dashboard/MediaSection.tsx:736 - decorative `Check` icons missing `aria-hidden` (also 834, 843)
- admin-frontend/src/components/dashboard/MediaSection.tsx:822 - inspector buttons below 44px (also 831, 840); view toggles 32px (409, 418); pagination 36px (623, 634)

### admin-frontend/src/components/dashboard/OrdersSection.tsx
- admin-frontend/src/components/dashboard/OrdersSection.tsx:93 - order amount column missing `tabular-nums` (also 92)
- admin-frontend/src/components/dashboard/OrdersSection.tsx:42 - KPI numerals missing `tabular-nums` (also 46)

### admin-frontend/src/components/dashboard/OverviewSection.tsx
- admin-frontend/src/components/dashboard/OverviewSection.tsx:89 - `.toFixed(1)` instead of `Intl.NumberFormat` (also 106)
- admin-frontend/src/components/dashboard/OverviewSection.tsx:176 - raw unformatted `{retention}%` numbers (also 177, 178)
- admin-frontend/src/components/dashboard/OverviewSection.tsx:121 - `.toLowerCase()` on translated string breaks ta/si locales
- admin-frontend/src/components/dashboard/OverviewSection.tsx:109 - progress bar animates `width` layout property
- admin-frontend/src/components/dashboard/OverviewSection.tsx:17 - `h3` skips `h2` level

### admin-frontend/src/components/dashboard/ProductDetailModal.tsx
- admin-frontend/src/components/dashboard/ProductDetailModal.tsx:215 - decorative icons missing `aria-hidden` (also 218–243, 366, 381, 441)
- admin-frontend/src/components/dashboard/ProductDetailModal.tsx:209 - copy-SKU button's accessible name is SKU text; action not conveyed
- admin-frontend/src/components/dashboard/ProductDetailModal.tsx:558 - custom lightbox: no scroll lock / overscroll containment behind modal

### admin-frontend/src/components/dashboard/ProductFormFields.tsx
- admin-frontend/src/components/dashboard/ProductFormFields.tsx:89 - `role="tablist"` language switcher with no arrow-key handler or aria-controls
- admin-frontend/src/components/dashboard/ProductFormFields.tsx:70 - SKU input missing `spellCheck={false}`
- admin-frontend/src/components/dashboard/ProductFormFields.tsx:203 - checkbox weak 1px `:focus` ring

### admin-frontend/src/components/auth/AdminEmailOtpScreen.tsx
- admin-frontend/src/components/auth/AdminEmailOtpScreen.tsx:53 - OTP input missing `spellCheck={false}`

### admin-frontend/src/components/auth/LoginScreen.tsx
- admin-frontend/src/components/auth/LoginScreen.tsx:71 - email input missing `name` and `spellCheck={false}`
- admin-frontend/src/components/auth/LoginScreen.tsx:60 - OTP input missing `spellCheck={false}`

### admin-frontend/src/components/auth/MfaSetupScreen.tsx
- admin-frontend/src/components/auth/MfaSetupScreen.tsx:55 - QR `<svg>` has `aria-label` but no `role="img"`; label not announced
- admin-frontend/src/components/auth/MfaSetupScreen.tsx:60 - OTP input missing `spellCheck={false}`

### admin-frontend/src/components/auth/ResetPasswordScreen.tsx
- admin-frontend/src/components/auth/ResetPasswordScreen.tsx:19 - password-mismatch error shown as form-level banner, not inline next to confirm field; no focus move

### admin-frontend/src/components/manual/AdminUserManual.tsx
- admin-frontend/src/components/manual/AdminUserManual.tsx:54 - hardcoded production domain in executable source
- admin-frontend/src/components/manual/AdminUserManual.tsx:142 - hardcoded locale-formatted mock numbers instead of `Intl.NumberFormat`

**✓ pass:** App.tsx, AdminAuthShell.tsx, CatalogMobileCard.tsx, AdminHeader.tsx, index.css, main.tsx

---

## super-admin-frontend

### super-admin-frontend/src/App.tsx
- super-admin-frontend/src/App.tsx:702 - Logout button has no `hover:` state (also 949, 1082, 1340, 1510)
- super-admin-frontend/src/App.tsx:1112 - bulk action buttons render raw lowercase enum as label (also 1207)
- super-admin-frontend/src/App.tsx:1147 - user identity cell no truncate/break-words/min-w-0; long emails overflow
- super-admin-frontend/src/App.tsx:1357 - order cells no truncation handling for long content
- super-admin-frontend/src/App.tsx:1323 - uses `:focus` replacement; prefer `:focus-visible` (also 1460–1508, 1785, 1795)
- super-admin-frontend/src/App.tsx:1046 - placeholders bare field names without `…` (also 1322, 1459, 1471, 1483)
- super-admin-frontend/src/App.tsx:727 - pagination/filter state not URL-reflected; only `section` deep-linked
- super-admin-frontend/src/App.tsx:1571 - settings form allows unsaved edits, no navigation warning
- super-admin-frontend/src/App.tsx:1778 - confirmation dialog inputs lack `name` (also 1790)

### super-admin-frontend/src/components/LogsPanel.tsx
- super-admin-frontend/src/components/LogsPanel.tsx:277 - up to 500 complex log entries via `.map()`, no virtualization
- super-admin-frontend/src/components/LogsPanel.tsx:272 - `aria-live="polite"` wraps entire 500-entry stream re-rendering every 5s; massive repeated SR announcements
- super-admin-frontend/src/components/LogsPanel.tsx:181 - decorative icons missing `aria-hidden` (also 233, 241, 249)
- super-admin-frontend/src/components/LogsPanel.tsx:298 - correlation-ID button no `hover:` state (also 340)
- super-admin-frontend/src/components/LogsPanel.tsx:190 - placeholder bare field name without `…` (also 336)

### super-admin-frontend/src/components/SuperAdminNavigation.tsx
- super-admin-frontend/src/components/SuperAdminNavigation.tsx:88 - drawer animates `width,padding`; mobile drawer lacks `overscroll-behavior: contain`
- super-admin-frontend/src/components/SuperAdminNavigation.tsx:94 - animates `max-width` (also 136, 151)
- super-admin-frontend/src/components/SuperAdminNavigation.tsx:144 - admin-console link animates `gap,padding`

### super-admin-frontend/src/components/CommunicationUsagePanel.tsx
- super-admin-frontend/src/components/CommunicationUsagePanel.tsx:119 - raw ISO date range displayed; use Intl formatting
- super-admin-frontend/src/components/CommunicationUsagePanel.tsx:130 - filter-mode toggles convey active state visually only; need `aria-pressed` (also 141)

### super-admin-frontend/src/components/ImageEnhancementUsagePanel.tsx
- super-admin-frontend/src/components/ImageEnhancementUsagePanel.tsx:114 - raw ISO date range displayed
- super-admin-frontend/src/components/ImageEnhancementUsagePanel.tsx:241 - chart bars animate `height`; use transform scaleY

### super-admin-frontend/src/components/DatabasePanel.tsx
- super-admin-frontend/src/components/DatabasePanel.tsx:158 - decorative icons missing `aria-hidden` (also 188, 197, 209)
- super-admin-frontend/src/components/DatabasePanel.tsx:210 - search/filter/sort controls lack `name` attributes
- super-admin-frontend/src/components/DatabasePanel.tsx:215 - placeholders bare field names without `…` (also 240)

### super-admin-frontend/src/components/cockpit/CockpitOverview.tsx
- super-admin-frontend/src/components/cockpit/CockpitOverview.tsx:52 - period preset buttons convey active state visually only; need `aria-pressed`
- super-admin-frontend/src/components/cockpit/CockpitOverview.tsx:71 - raw ISO dates rendered; use Intl formatting

### super-admin-frontend/src/components/cockpit/CockpitCommunicationsPanel.tsx
- super-admin-frontend/src/components/cockpit/CockpitCommunicationsPanel.tsx:9 - raw date string rendered; use Intl formatting

**✓ pass:** CockpitAttentionPanel, CockpitBusinessPanel, CockpitHealthPanel, CockpitInventoryPanel, CockpitOperationsPanel, CockpitOrdersPanel, CockpitRecentActivity, CockpitSecurityPanel, index.css, main.tsx

---

## packages/shared

### packages/shared/src/components/common/NotificationMenu.tsx
- packages/shared/src/components/common/NotificationMenu.tsx:192 - `aria-label="Unread"` on plain `<span>` (ignored without role); hardcoded English bypassing i18n (also 523)
- packages/shared/src/components/common/NotificationMenu.tsx:276 - `CheckCheck` icon not `aria-hidden`
- packages/shared/src/components/common/NotificationMenu.tsx:277 - mark-all-read label hidden on mobile → icon-only relying solely on `title`, no aria-label
- packages/shared/src/components/common/NotificationMenu.tsx:282 - close button 28px, below 44px
- packages/shared/src/components/common/NotificationMenu.tsx:292 - segmented control lacks `role="tablist"`/`aria-selected` semantics
- packages/shared/src/components/common/NotificationMenu.tsx:444 - hardcoded `Order #{id}` copy bypasses i18n
- packages/shared/src/components/common/NotificationMenu.tsx:573 - footer buttons 36px, below 44px (also 583)

### packages/shared/src/components/ui/QuantityStepper.tsx
- packages/shared/src/components/ui/QuantityStepper.tsx:93 - decrease button 36px, below 44px
- packages/shared/src/components/ui/QuantityStepper.tsx:107 - quantity input has no `name` prop support
- packages/shared/src/components/ui/QuantityStepper.tsx:115 - increase button 36px, below 44px

### packages/shared/src/components/ui/FilterChip.tsx
- packages/shared/src/components/ui/FilterChip.tsx:15 - default remove aria-label hardcoded English; existing i18n key unused
- packages/shared/src/components/ui/FilterChip.tsx:30 - remove button 18px, far below 44px

### packages/shared/src/components/common/ProfileModal.tsx
- packages/shared/src/components/common/ProfileModal.tsx:273 - email input missing `name` (also 313 phone)
- packages/shared/src/components/common/ProfileModal.tsx:316 - placeholder doesn't end with `…`
- packages/shared/src/components/common/ProfileModal.tsx:326 - OTP input missing `spellCheck={false}`

### packages/shared/src/components/common/AsyncButton.tsx
- packages/shared/src/components/common/AsyncButton.tsx:23 - 38px min-height below 44px convention; no explicit `focus-visible:` styles unlike sibling primitives

### packages/shared/src/components/common/AsyncState.tsx
- packages/shared/src/components/common/AsyncState.tsx:41 - retry button unstyled: no hover, no focus ring, no touch target

### packages/shared/src/components/common/ErrorBoundary.tsx
- packages/shared/src/components/common/ErrorBoundary.tsx:30 - reload button no `hover:` state

### packages/shared/src/components/common/Dialog.tsx
- packages/shared/src/components/common/Dialog.tsx:84 - fixed full-bleed drawer variant lacks `env(safe-area-inset-*)` padding; body-level safe-area vars don't apply to fixed elements

### packages/shared/src/i18n.tsx
- packages/shared/src/i18n.tsx:1198 - `customReasonPlaceholder` ends `...` not `…` (also 2485 ta, 3755 si)

### packages/shared/src/styles/theme.css
- packages/shared/src/styles/theme.css:77 - shimmer animations use `background-position`, not compositor-friendly (also 159)
- packages/shared/src/styles/theme.css:95 - `pulseGlow` animates `box-shadow` (also 148)

**✓ pass:** BrandLogo, IconButton, Pagination, PasswordField, ResponsiveTable, Toast, Tooltip, Button, EmptyState, Select, Skeleton, StatusBadge, TextInput, AuthContext, app.css, base.css

---

## Summary

88 files reviewed, ~120 findings. Top recurring themes:

1. **Touch targets < 44px** — pervasive across all portals (~25 instances), including shared primitives (`QuantityStepper`, `FilterChip`, `NotificationMenu`)
2. **Missing `spellCheck={false}` on OTP/email/SKU inputs** — every auth screen
3. **Hardcoded English copy bypassing i18n** — ProfileSetupScreen, AdminOrderDetailModal, NotificationMenu, TrackingDrawer
4. **Layout-property animations** (`width`, `padding`, `max-width`, `height`) — sidebars, drawers, progress bars, chart bars
5. **Raw ISO dates / non-Intl number formatting** — super-admin panels, OverviewSection, MediaSection
6. **Highest-severity UX bugs:**
   - SegmentedOtpInput focus-stealing effect (breaks typing in reset-phone mode)
   - BuyerDashboard locale-dependent status comparison (breaks ta/si)
   - LogsPanel aria-live announcing a 500-row stream every 5s
   - PromoBanner nested interactive elements
