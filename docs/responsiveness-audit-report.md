# Responsiveness Audit Report — ALPHA TRADE CENTRE

**Date:** 9 August 2026
**Scope:** buyers-frontend, admin-frontend, super-admin-frontend, packages/shared  
**Auditor:** Automated Code Review

> **Current-status update (2026-08-13):** This is a historical source audit.
> The issues below remain evidence of the 2026-08-09 state, but the shared
> stylesheet has since added 44px table/icon actions, an accessible Super Admin
> drawer with scrim and focus return, single-column `sectionMetrics` below
> 620px, normal-flow search below 520px, localized announcement text, explicit
> transition properties, and 768px tablet rules. View-switch controls have
> accessible names. Read current CSS/component tests before reopening a
> finding; the original 7.5/10 score has not been recalculated.

> **HEAD `83c366b` UI addendum (2026-08-13):** Later portal refreshes supersede
> additional visual details in this report. Admin now uses a dedicated branded
> auth shell and a clearer responsive header/dashboard hierarchy. Buyer auth
> uses a desktop story/panel layout that collapses to the form on mobile,
> segmented six-digit OTP fields, stronger focus/error states, and responsive
> progress indicators. The buyer catalog adds skeleton loading, larger readable
> product controls, and mobile-safe filters; the account menu, spend chart,
> cart rows, confirmation dialog, badges, and bottom navigation were refined.
> Super Admin gained responsive Database and Logs workspaces. These updates
> preserve reduced-motion behavior and 44px targets; the historical breakpoint
> inventory and 7.5/10 score below were not recalculated.

> **Current-status update (2026-08-14):** The latest interaction pass adds
> shared Lucide `IconButton`/`Tooltip` primitives and collapsible desktop rails
> for Buyer catalog filters, Admin navigation, and Super Admin navigation. Each
> rail has a localized accessible name, 44px control target, persisted desktop
> preference, and mobile drawer reset. Use the current component/CSS sources for
> measurements; the breakpoint and score tables below remain historical audit
> evidence rather than an assertion that the old concerns are still open.

---

## 1. Executive Summary

The codebase demonstrates a **mature, well-structured responsive design** built on **Tailwind CSS 4** (via `@tailwindcss/vite`, `@import "tailwindcss"` in `packages/shared/src/styles/app.css`) together with a modular design-token, utility, and component layer in `packages/shared/src/styles/` (`theme.css`, `base.css`, `utilities.css`, `components.css`, `animations.css`). This combination serves all three frontend SPAs, ensuring visual consistency. The design employs **8 distinct breakpoints** and progressively transforms layouts from desktop grids to mobile-friendly single-column and card-based patterns. Key highlights include a dedicated mobile tab bar, slide-out navigation drawers, responsive table-to-card conversions, and strong accessibility foundations. The Super Admin mobile navigation now uses the same menu-button, drawer, and scrim pattern as the other portals.

**Overall Rating: 7.5 / 10 — Good, with targeted improvements needed.**

---

## 2. Breakpoint Inventory

Tailwind utility classes and the custom breakpoint/responsive rules live across `app.css`, `theme.css`, `base.css`, `utilities.css`, `components.css`, and `animations.css` under `packages/shared/src/styles/`, using `max-width` media queries (desktop-down approach):

| Breakpoint | Category | Key Transformations |
|---|---|---|
| **≤ 1150px** | Small desktop | Product grid 4→3 cols; header gap reduced; account name & cart text hidden; viewSwitch becomes icons-only |
| **≤ 1100px** | Narrow desktop | Header gutters via `clamp()`; nav gap reduced; language switcher capped at 112px |
| **≤ 900px** | Tablet landscape | Header wraps (flex-wrap); search goes full-width on row 2; catalog grid narrows to 210px sidebar; product grid stays 3 cols |
| **≤ 820px** | **Tablet portrait / Major** | Mobile tab bar appears (fixed bottom); dashboard shell collapses to single column; dashNav becomes slide-out drawer; catalog sidebar becomes fixed overlay; product grid 3→2 cols; tables convert to card layout; super-admin sidebar becomes horizontal scroll; toast repositions above tab bar |
| **≤ 620px** | Large phone | Announcement shrinks; catalog actions full-width; formTwo 2→1 col; product modal becomes scrollable; heroStats become CSS grid; dashWelcome stacks; metric cards shrink; notification menu repositions |
| **≤ 560px** | Phone | Login panel padding reduced; super-admin login card shrinks; OTP card adjustments |
| **≤ 520px** | Small phone | Search becomes absolute-positioned full-width overlay; hero margin adjusts for search; product grid gap reduced; product cards shrink; catalogHead stacks vertically; savedGrid/reorderGrid 2→1 col; sectionMetrics single column |
| **≤ 420px** | Extra-small phone | viewSwitch icons only (no text); languageSwitcher smallest (84px); productGrid & metricGrid 1 col; productImage height 190px; dashWelcome flex-direction column |

---

## 3. Buyers-Frontend Responsiveness

### 3.1 Header (`Header.tsx`)
| Aspect | Status | Details |
|---|---|---|
| Desktop layout | ✅ Good | Flexbox with brand, search, viewSwitch, nav, LanguageSwitcher |
| Tablet (≤900px) | ✅ Good | Header wraps; search drops to full-width second row via `order:4` |
| Mobile (≤820px) | ✅ Good | Account button & iconButtons hidden; brand text hidden; search static |
| Small phone (≤520px) | ⚠️ Concern | Search becomes `position:absolute` overlay — may overlap content if header height changes |
| Touch targets | ✅ Good | Search button has `min-width:40px; min-height:40px` |

### 3.2 Mobile Tab Bar (`MobileTabBar.tsx`)
| Aspect | Status | Details |
|---|---|---|
| Visibility | ✅ Good | `display:none` by default, `display:flex` at ≤820px |
| Positioning | ✅ Good | Fixed bottom with `safe-area-inset-bottom` padding for notched devices |
| Touch targets | ✅ Good | Buttons have `min-width:64px; min-height:44px` (exceeds WCAG 44px minimum) |
| Safe area | ✅ Good | `padding:10px 8px calc(10px + env(safe-area-inset-bottom))` |

### 3.3 Catalog View (`CatalogView.tsx`)
| Aspect | Status | Details |
|---|---|---|
| Desktop | ✅ Good | 230px sidebar + fluid product grid |
| Tablet (≤900px) | ✅ Good | Sidebar narrows to 210px |
| Mobile (≤820px) | ✅ Good | Sidebar becomes fixed overlay drawer with `translateX` slide-in; filter button shown; width `min(330px, 88%)` |
| Phone (≤620px) | ✅ Good | Drawer width `min(340px, 88vw)` |
| Product grid | ✅ Good | 4 → 3 → 3 → 2 → 2 → 1 columns across breakpoints |
| Mobile filter close button | ✅ Good | `asideTitle button` shown only at ≤820px |

### 3.4 Buyer Dashboard (`BuyerDashboard.tsx`)
| Aspect | Status | Details |
|---|---|---|
| Desktop | ✅ Good | 218px sidebar + content area |
| Mobile (≤820px) | ✅ Good | Shell becomes `display:block`; sidebar hidden, becomes slide-out via hamburger trigger |
| Metric grid | ✅ Good | 4 → 2 → 1 columns |
| Order tables | ✅ Good | `ResponsiveTable` converts to card layout at ≤820px |
| Content padding | ✅ Good | Bottom padding accounts for mobile tab bar: `padding:24px 16px 96px` |

### 3.5 Cart Drawer
| Aspect | Status | Details |
|---|---|---|
| Width | ✅ Good | `min(440px, 100%)` — full-width on small screens |
| Height | ✅ Good | `max-height:100dvh; overflow:auto` |
| Overscroll | ✅ Good | `overscroll-behavior:contain` prevents scroll chaining |
| Current interaction | New at HEAD `83c366b` | Compact line items, independent remove controls, quantity controls, summary/payment notice, and a responsive order-review confirmation dialog |

### 3.6 Buyer Authentication and Catalog Feedback

| Aspect | Current status | Details |
|---|---|---|
| Desktop auth layout | ✅ Improved | Branded story panel plus focused form panel; the story panel is removed at ≤820px so mobile keeps a direct task path |
| OTP entry | ✅ Improved | Six separately labelled, auto-advancing inputs support paste, backspace navigation, tab flow, invalid state, and mobile numeric keyboards |
| Catalog loading | ✅ Improved | Responsive 4→3→2→1 skeleton grid prevents an empty or shifting catalog while data loads |
| Product controls | ✅ Improved | Favorite, filters, category controls, quantity actions, and add controls use visible focus states and mobile-safe targets |
| Account/cart feedback | ✅ Improved | Account dropdown, cart badges, mobile-tab badges, error feedback, and confirmation state are visually distinct and screen-reader compatible |

---

## 4. Admin-Frontend Responsiveness

### 4.1 Admin Header (`AdminHeader.tsx`)
| Aspect | Status | Details |
|---|---|---|
| Hamburger trigger | ✅ Good | `adminNavTrigger` hidden on desktop, `display:grid` at ≤820px |
| Responsive header | ✅ Good | Same breakpoint behavior as buyers-frontend header |

### 4.2 Admin Dashboard (`AdminDashboard.tsx`)
| Aspect | Status | Details |
|---|---|---|
| Navigation drawer | ✅ Good | Slide-out with scrim overlay at ≤820px; `width:min(320px, 88vw)` |
| Scrim | ✅ Good | `adminNavScrim` with semi-transparent backdrop |
| Page toolbar | ✅ Good | Stacks vertically at ≤820px via `flex-direction:column` |
| Section metrics | ✅ Good | 3 → 3 → 1 columns |
| Tables | ✅ Good | All use `ResponsiveTable` with card conversion |
| Panel layout | ✅ Good | `adminCols` and `buyerCols` go single-column at ≤820px |
| Three-column panels | ✅ Good | `dashThreeCol` goes single-column at ≤820px |

### 4.3 Admin Tabs
| Aspect | Status | Details |
|---|---|---|
| Mobile behavior | ✅ Good | Tabs get `flex:1; justify-content:center` at ≤820px for equal distribution |

### 4.4 Current Admin Visual Refresh

| Aspect | Current status | Details |
|---|---|---|
| Authentication shell | ✅ Improved | Dedicated branded header/body/footer with fluid headings, password visibility, clear recovery paths, and mobile-specific spacing |
| Portal header | ✅ Improved | Operational status, identity, notifications, language, and logout controls maintain hierarchy while collapsing safely below 820px |
| Dashboard hierarchy | ✅ Improved | Larger page headings, surfaced refresh action, consistent cards/tables, stronger hover/focus feedback, and single-column phone metrics |

---

## 5. Super-Admin-Frontend Responsiveness

### 5.1 Layout (`App.tsx` — all components inline)
| Aspect | Status | Details |
|---|---|---|
| Desktop shell | ✅ Good | 252px sidebar + fluid content area |
| Mobile (≤820px) | Historical concern — **resolved** | Current implementation uses a hamburger-triggered drawer, scrim, Escape handling, focus return, `aria-expanded`, and `aria-controls` |
| Brand text | ✅ Good | Hidden at ≤820px to save space |
| Secure session badge | ✅ Good | Hidden at ≤820px |
| Content padding | ✅ Good | Reduces to `26px 14px 72px` on mobile |

### 5.2 Super-Admin Navigation (Mobile)
| Aspect | Status | Details |
|---|---|---|
| Pattern | Historical concern — **resolved** | Current mobile navigation is a discoverable drawer rather than a horizontal scroller |
| Active indicator | ✅ Good | Bottom border instead of left border at ≤820px |
| Nav label | Historical concern — **resolved** | Localized navigation label is visible in the drawer |
| Admin console link | Historical concern — **resolved** | Admin Console link is available inside the drawer |

### 5.3 Super-Admin Metrics & Tables
| Aspect | Status | Details |
|---|---|---|
| Metrics grid | ✅ Good | 3 → 1 columns at ≤820px |
| Health grid | ✅ Good | 3 → 1 columns at ≤820px |
| Tables | ✅ Good | Card conversion with `data-label` at ≤820px |
| Search | ✅ Good | `min-width:0` at ≤820px allows shrinking |

### 5.4 Super-Admin Login & OTP
| Aspect | Status | Details |
|---|---|---|
| Login card | ✅ Good | `width:min(460px,100%)`; padding reduces at ≤560px |
| OTP card | ✅ Good | Responsive padding and border-radius at ≤560px |
| Fluid typography | ✅ Good | `clamp()` used for headings |
| Input sizing | ✅ Good | `min-height:48px` on login inputs; `min-height:50px` on OTP button |

### 5.5 Image Enhancement Workspace
| Aspect | Status | Details |
|---|---|---|
| Intro layout | ✅ Good | Becomes single-column grid at ≤820px |
| Summary cards | ✅ Good | 3 → 1 columns at ≤820px |
| Config grid | ✅ Good | 4 → 2 columns at ≤820px |
| Reprocess form | ✅ Good | Single column at ≤820px; button goes full-width |

### 5.6 Database and Logs Workspaces

| Aspect | Current status | Details |
|---|---|---|
| Database navigation | ✅ Good | Entity list and record workspace separate selection from details; filters and pagination remain keyboard-operable and responsive |
| Record details | ✅ Good | Collapsible records wrap long values and visibly identify redacted/truncated fields without exposing hidden content |
| Log controls | ✅ Good | Service, level, text, and date filters, live toggle, exports, and trace lookup use semantic controls and responsive wrapping |
| Live stream | ✅ Good | Status and errors are announced; the browser caps visible entries to avoid unbounded UI growth |

---

## 6. Shared UI Components

### 6.1 ResponsiveTable (`ResponsiveTable.tsx`)
| Aspect | Status | Details |
|---|---|---|
| Desktop | ✅ Good | Standard `<table>` with `<thead>` and `<tbody>` |
| Mobile (≤820px) | ✅ Good | `thead` clipped; rows become cards with `::before` labels from `data-label` attributes |
| Overflow | ✅ Good | Wrapped in `responsiveTableWrap` with `overflow-x:auto` on desktop; `overflow:visible` on mobile (since cards don't need horizontal scroll) |
| Touch scroll | ✅ Good | `touch-action:manipulation` on all interactive elements |

### 6.2 Dialog (`Dialog.tsx`)
| Aspect | Status | Details |
|---|---|---|
| Modal variant | ✅ Good | `width:min(520px, calc(100% - 30px))`; `max-height:min(90dvh, 760px)` |
| Drawer variant | ✅ Good | `width:min(440px, 100%)`; full-width on small screens |
| Small phones (≤620px) | ✅ Good | Modal becomes `calc(100% - 24px)` |
| Focus management | ✅ Good | Focus trapping, Escape key handling, body scroll lock |
| Overscroll | ✅ Good | `overscroll-behavior:contain` on both variants |

### 6.3 NotificationMenu (`NotificationMenu.tsx`)
| Aspect | Status | Details |
|---|---|---|
| Positioning | ✅ Good | `right:5vw; top:70px` on desktop |
| Width | ✅ Good | `min(390px, calc(100vw - 24px))` — never overflows viewport |
| Mobile (≤820px) | ✅ Good | Repositioned to `right:12px; top:61px` |
| Small phone (≤620px) | ✅ Good | Further adjusted to `right:8px; top:72px` |

### 6.4 ProfileModal (`ProfileModal.tsx`)
| Aspect | Status | Details |
|---|---|---|
| Width | ✅ Good | `min(520px, calc(100% - 28px))` |
| Form layout | ✅ Good | `formTwo` grid goes single-column at ≤620px |

---

## 7. Global CSS & Responsive Patterns

### 7.1 Fluid / Adaptive Sizing
| Technique | Usage | Assessment |
|---|---|---|
| `clamp()` | Page gutters, hero padding, super-admin headings | ✅ Good use of fluid sizing |
| `min()` | Modal widths, drawer widths, sidebar widths | ✅ Prevents overflow elegantly |
| `max()` | Header padding `max(4vw, 28px)` | ✅ Good minimum gutter |
| `env(safe-area-inset-bottom)` | Mobile tab bar, dashboard shell, toast | ✅ Critical for iOS notched devices |

### 7.2 Overflow Protection
| Rule | Assessment |
|---|---|
| `body { overflow-x:hidden }` | ✅ Prevents horizontal page scroll |
| `min-width:0` on grid children | ✅ Prevents grid blowout from long content |
| `overflow-wrap:anywhere` on product titles, metric values | ✅ Prevents text overflow |
| `text-wrap:balance` on headings | ✅ Improves heading wrapping |
| `font-variant-numeric:tabular-nums` | ✅ Prevents layout shift from number width changes |

### 7.3 Font Scaling
| Context | Desktop | Smallest | Assessment |
|---|---|---|---|
| Body text | 14-16px | 11-13px | ⚠️ Some labels at 9-10px are very small |
| Metric values | 22-26px | 22px (≤620px), then no further scaling | ⚠️ Could scale down more at ≤420px |
| Headings | 27-38px | 23-27px | ✅ Good scaling |
| Table cells | 13px | 13px (card labels 10px) | ⚠️ 10px uppercase labels are borderline legible |
| i18n fonts | DM Sans | Noto Sans Tamil / Noto Sans Sinhala | ✅ Proper fallback stacking |

---

## 8. Accessibility & Responsive Design

### 8.1 Strengths
| Feature | Implementation |
|---|---|
| **Skip links** | `.skipLink` fixed top-left, slides in on focus — present in all 3 app shells |
| **Focus indicators** | `:focus-visible` with 3px brand-red outline at 3px offset |
| **Screen reader only** | `.srOnly` utility class properly implemented |
| **Reduced motion** | `@media(prefers-reduced-motion:reduce)` appears 3 times — disables animations |
| **Touch optimization** | `touch-action:manipulation` on all interactive elements; `-webkit-tap-highlight-color:transparent` |
| **Safe areas** | `env(safe-area-inset-bottom)` on bottom-fixed elements |
| **Overscroll containment** | On drawers, modals, notification menu |
| **Scroll padding** | `scroll-padding-top:96px` (desktop), `84px` (mobile) — accounts for sticky header |

### 8.2 Concerns
| Issue | Severity | Details |
|---|---|---|
| Small touch targets in tables | Historical concern — **resolved** | A final shared override enforces 44px table and icon action targets |
| ViewSwitch text removal | Historical concern — **resolved** | Compact icon presentation retains explicit accessible names and pressed state |
| Dense font sizes | Low | Multiple elements at 8-10px (e.g., `.approval small` at 10px, `.funnelRow small` at 9px, `.healthStats small` at 10px) — difficult to read on small screens |
| No hover state on mobile | Info | `.productCard:hover` transforms and `.quickAdd` overlay rely on hover — acceptable since touch devices use the quick-add button overlay |

---

## 9. Issues & Recommendations

### 9.1 High Priority

| # | Issue | Project | Recommendation |
|---|---|---|---|
| H1 | Super-admin mobile navigation discoverability | super-admin-frontend | **Resolved:** `SuperAdminNavigation.tsx` now provides a menu button, drawer, scrim, focus return, and localized labels |
| H2 | Table action button touch targets | All | **Resolved:** shared final-pass rules enforce a 44px minimum |

### 9.2 Medium Priority

| # | Issue | Project | Recommendation |
|---|---|---|---|
| M1 | Very small font sizes (8-10px) | All | Audit and increase minimum font size to 11px for body text; consider hiding non-essential metadata on mobile rather than shrinking it |
| M2 | Search overlay at ≤520px | buyers-frontend | **Resolved:** search stays `position:static` in normal responsive flow |
| M3 | Super-admin nav label hidden on mobile | super-admin-frontend | **Resolved:** the mobile drawer exposes the localized `superAdminMenu` label and semantic navigation landmark |
| M4 | `sectionMetrics` at 620px stays 3-col | All | **Resolved:** it becomes single-column at ≤620px |

### 9.3 Low Priority

| # | Issue | Project | Recommendation |
|---|---|---|---|
| L1 | No tablet-specific optimization (768px) | All | **Resolved in source:** explicit 768px toolbar/search/content refinements exist; real-device review remains advisable |
| L2 | `dashWelcome > button` font-size:0 at ≤820px | All | **Resolved:** readable visible labels are retained where space allows; icon-only controls require accessible names |
| L3 | Announcement bar text animation | All | **Resolved:** localized DOM text replaces unsupported `content` animation |
| L4 | Horizontal scroll on admin tables | admin-frontend | `listPanel` has `overflow-x:auto` but no visual indicator that content scrolls horizontally on mobile |

---

## 10. Responsive Design Pattern Summary

```
Desktop (>1150px)
├── Header: single row, full nav
├── Catalog: sidebar + 4-col grid
├── Dashboard: sidebar + full content
└── Tables: standard data tables

Tablet (900-1150px)
├── Header: wrapped or reduced gap
├── Catalog: narrower sidebar + 3-col grid
├── Dashboard: narrower sidebar + content
└── Tables: standard data tables (overflow-x:auto)

Mobile (≤820px) — MAJOR BREAKPOINT
├── Header: compact, elements hidden
├── Mobile Tab Bar: fixed bottom (buyers/admin)
├── Catalog: overlay drawer sidebar + 2-col grid
├── Dashboard: slide-out nav drawer + single column
├── Tables: card layout with data-label
├── Super-admin: menu button + slide-out drawer with scrim
└── Toast: repositioned above tab bar

Small Phone (≤520px)
├── Search: normal-flow full-width row
├── Catalog: 2-col grid, smaller cards
├── Dashboard: single-col metrics
└── Saved/Reorder grids: single column

Extra-Small (≤420px)
├── Product/Metric grids: single column
├── ViewSwitch: icons only
└── Language switcher: minimal width
```

---

## 11. Conclusion

The audited implementation was **solid and well-considered**. The specific
remediation items above were subsequently implemented. Remaining acceptance
work is runtime browser review at 390px, 430px, 768px, 1024px, and 1440px,
especially for translated labels and data-dependent table cards; static CSS
evidence alone does not prove every browser layout.

The accessibility foundations (skip links, focus indicators, reduced motion, safe areas) are commendable and exceed what is typical for a project of this scope.
