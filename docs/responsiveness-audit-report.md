# Responsiveness Audit Report — ALPHA TRADE CENTRE

**Date:** 7 August 2026  
**Scope:** buyers-frontend, admin-frontend, super-admin-frontend, packages/shared  
**Auditor:** Automated Code Review

---

## 1. Executive Summary

The codebase demonstrates a **mature, well-structured responsive design** built entirely on custom CSS with no utility framework. A single shared stylesheet (`packages/shared/src/styles/globals.css`, 449 lines) serves all three frontend SPAs, ensuring visual consistency. The design employs **8 distinct breakpoints** and progressively transforms layouts from desktop grids to mobile-friendly single-column and card-based patterns. Key highlights include a dedicated mobile tab bar, slide-out navigation drawers, responsive table-to-card conversions, and strong accessibility foundations. Several areas could benefit from refinement, particularly around touch-target sizing consistency, font scaling at the smallest breakpoints, and super-admin mobile navigation UX.

**Overall Rating: 7.5 / 10 — Good, with targeted improvements needed.**

---

## 2. Breakpoint Inventory

All breakpoints are defined in `packages/shared/src/styles/globals.css` using `max-width` media queries (desktop-down approach):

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

---

## 5. Super-Admin-Frontend Responsiveness

### 5.1 Layout (`App.tsx` — all components inline)
| Aspect | Status | Details |
|---|---|---|
| Desktop shell | ✅ Good | 252px sidebar + fluid content area |
| Mobile (≤820px) | ⚠️ Concern | Sidebar becomes **horizontal scrollable nav** — no hamburger/drawer pattern like other frontends |
| Brand text | ✅ Good | Hidden at ≤820px to save space |
| Secure session badge | ✅ Good | Hidden at ≤820px |
| Content padding | ✅ Good | Reduces to `26px 14px 72px` on mobile |

### 5.2 Super-Admin Navigation (Mobile)
| Aspect | Status | Details |
|---|---|---|
| Pattern | ⚠️ Concern | Horizontal scrollable bar with `min-width:max-content` — users may not discover scrollable content |
| Active indicator | ✅ Good | Bottom border instead of left border at ≤820px |
| Nav label | ⚠️ Concern | Hidden at ≤820px — loses context about what the nav section is |
| Admin console link | ⚠️ Concern | Hidden at ≤820px — may be intentional but reduces discoverability |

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
| Small touch targets in tables | Medium | `.tableActions button` has `min-height:31px` — below WCAG 44px recommendation |
| ViewSwitch text removal | Low | At ≤420px, viewSwitch buttons have `font-size:0` (icons only) — loses text labels for screen readers if `aria-label` is missing |
| Dense font sizes | Low | Multiple elements at 8-10px (e.g., `.approval small` at 10px, `.funnelRow small` at 9px, `.healthStats small` at 10px) — difficult to read on small screens |
| No hover state on mobile | Info | `.productCard:hover` transforms and `.quickAdd` overlay rely on hover — acceptable since touch devices use the quick-add button overlay |

---

## 9. Issues & Recommendations

### 9.1 High Priority

| # | Issue | Project | Recommendation |
|---|---|---|---|
| H1 | Super-admin mobile navigation discoverability | super-admin-frontend | Replace horizontal scrollable nav with a hamburger + drawer pattern consistent with buyers/admin frontends, OR add a visual scroll indicator (gradient fade or arrow) |
| H2 | Table action button touch targets | All | Increase `.tableActions button` `min-height` from 31px to at least 40px (ideally 44px) |

### 9.2 Medium Priority

| # | Issue | Project | Recommendation |
|---|---|---|---|
| M1 | Very small font sizes (8-10px) | All | Audit and increase minimum font size to 11px for body text; consider hiding non-essential metadata on mobile rather than shrinking it |
| M2 | Search overlay at ≤520px | buyers-frontend | The `position:absolute` search bar may overlap page content; consider adding `margin-top` to content or using a search-expand-from-icon pattern |
| M3 | Super-admin nav label hidden on mobile | super-admin-frontend | Consider showing a compact section header or `aria-label` on the horizontal nav for context |
| M4 | `sectionMetrics` at 620px stays 3-col | All | At ≤620px, `sectionMetrics` remains `repeat(3,1fr)` with small padding — consider going single-column here (it does at ≤420px, but the 620px variant is cramped) |

### 9.3 Low Priority

| # | Issue | Project | Recommendation |
|---|---|---|---|
| L1 | No tablet-specific optimization (768px) | All | The 900px → 820px range covers tablet but iPad portrait at 768px falls between breakpoints; test on real devices |
| L2 | `dashWelcome > button` font-size:0 at ≤820px | All | Icon-only button loses its text label — ensure `aria-label` is present |
| L3 | Announcement bar text animation | All | `@keyframes cycleText` uses `content` property animation which has limited browser support and doesn't work in all contexts |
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
├── Super-admin: horizontal scroll nav
└── Toast: repositioned above tab bar

Small Phone (≤520px)
├── Search: absolute overlay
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

The responsive design implementation is **solid and well-considered**, with a clear breakpoint strategy and consistent patterns across all three frontends via the shared stylesheet. The major mobile breakpoint at 820px handles the most critical transformations effectively. The main areas for improvement are:

1. **Super-admin mobile UX** — the horizontal scrollable navigation is inconsistent with the drawer pattern used elsewhere and may confuse users
2. **Touch target sizing** — some interactive elements fall below the recommended 44px minimum
3. **Font size floor** — several elements use sub-11px fonts that are difficult to read on mobile devices

The accessibility foundations (skip links, focus indicators, reduced motion, safe areas) are commendable and exceed what is typical for a project of this scope.
