# Code Review Report — Alpha Trade Buyers Portal

- **Date:** 2026-07-29
- **Scope:** Entire prototype at `HEAD` (commit `79acef2`, clean working tree)
- **Perspectives:** Completeness, Correctness, Impact (three independent review passes, merged)

---

## Critical Issues (MUST FIX)

### 1. `/api/portal` is completely unauthenticated and exposes buyer/business data

**Location:** `app/api/portal/route.ts` (L6–L38)

**Problem:** The `GET` handler has no auth check. Anyone who can reach the deployed site (a Vercel link exists) can fetch the full catalog, per-buyer retention/activity, order history, and gross-order-value stats.

**Fix:** Gate the handler — even a minimal prototype token — and return `401` otherwise:

```ts
function isAuthorized(req: NextRequest) {
  return req.headers.get("x-alpha-demo-token") === process.env.PORTAL_READ_TOKEN;
}
export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // ...existing queries...
}
```

### 2. Admin role is fully client-controlled via `sessionStorage`

**Location:** `app/page.tsx` (L34–L36, L90–L99)

**Problem:** `auth` is restored from `JSON.parse(sessionStorage.getItem("alpha-demo-user"))` with no validation, and `auth.role` alone unlocks the admin console. Setting `{"role":"admin",...}` in DevTools grants admin UI access — combined with issue 1, a full client-side privilege escalation.

**Fix:** Validate the stored value against the known demo accounts only, and remove anything else; for any non-demo use, move role checks server-side.

### 3. The client throws away almost the entire `/api/portal` payload — analytics, orders, and stats are all hardcoded

**Location:** `app/page.tsx` (L47–L68, L371–L387, L441–L448) — also flagged by the impact review

**Problem:** The fetch only calls `setProducts(...)`; `retention`, `userRetention`, `orders`, and `stats` are ignored. Admin metric cards use literals (`"Rs. 8.42M"`, `"486"`), the retention chart is a fixed SVG path, the "Retention by user" table is a static array (and expects `"72.8%"` strings while the API returns numbers), and both buyer and admin order tables are hardcoded — despite the seed script and API fully implementing this data. The commit "Add per-user retention analytics" is therefore only half-delivered.

**Fix:** Store the full payload in a `portalData` state at `Home` level, pass it into `BuyerDashboard`/`AdminDashboard`, and derive metric cards from `stats`, retention views from `retention`/`userRetention` (normalizing number → percent string), and order tables from `orders`.

### 4. Approve/Reject buttons are inert; approvals aren't backed by the seeded `users` table

**Location:** `app/page.tsx` (L388–L391, L419–L426); `scripts/seed-db.mjs` (L26–L33)

**Problem:** The DB already models approvals (`users.status ENUM('pending','active','suspended')` with seeded pending buyers), but the admin Buyers section filters a static array, and the Approve/Reject buttons have no handlers at all — "approval tabs and admin notifications" is a front-end mock.

**Fix:** Add `app/api/admin/buyers/route.ts` with `GET` (list buyers) and `PATCH` (update status), load buyers from it in `AdminSection`, and wire the buttons to update status then refresh local state.

### 5. Product creation and spreadsheet import never persist and never reach the buyer catalog

**Location:** `app/page.tsx` (L449–L481, L482–L490)

**Problem:** `addProduct` and `importCatalog` only prepend rows to local `catalogRows`. Nothing writes to the `products` table, so new/imported products vanish on reload and never appear in the buyer catalog served by `/api/portal`.

**Fix:** Add `app/api/admin/catalog/route.ts` with an upsert `POST` (and a bulk route for imports), call it from `addProduct`/`importCatalog`, then refetch the catalog so both admin and buyer views update.

---

## Warnings (SHOULD FIX)

### 6. Catalog never refreshes when DB products load — `products` missing from `useMemo` deps

**Location:** `app/page.tsx` (L70–L76)

**Problem:** `visible` is derived from `products` but the dependency array is `[query, category, sort]`, so the UI stays on `defaultProducts` after the API responds until the user changes a filter.

**Fix:**

```ts
}, [products, query, category, sort]);
```

### 7. Cart drawer can crash on orphaned cart entries (non-null assertion)

**Location:** `app/page.tsx` (L194–L207)

**Problem:** `products.find(x => x.id === +id)!` — if items were added from `defaultProducts` (IDs 1–8) and the DB returns different IDs, `find` returns `undefined` and accessing `p.image` throws at render.

**Fix:** Drop the `!`, `return null` (and optionally prune the cart entry) when the product is missing.

### 8. The "Review all new approvals" CTA's tab restore never works (SSR initializer), and the key is an undocumented contract

**Location:** `app/page.tsx` (L413–L417, L129–L135) — correctness + impact

**Problem:** The `useState` initializer reading `sessionStorage.getItem("admin-buyer-tab")` runs during the server render (`window` undefined) and is never re-run on the client, so the stored `"approvals"` value is dead code — the CTA lands on the "All buyers" tab. The string key is also an implicit cross-component contract.

**Fix:** Initialize to `"all"` and read the key in a client-only `useEffect` (`setBuyerTab("approvals")`); encapsulate the key + event in a small helper module.

### 9. New per-user retention query has no supporting indexes

**Location:** `app/api/portal/route.ts` (L12–L33); `scripts/seed-db.mjs` (L6–L12)

**Problem:** The `LEFT JOIN orders ... GROUP BY u.id` aggregation with three windowed `COUNT(DISTINCT CASE ...)` expressions runs on every `/api/portal` request; the schema only has PKs and the FK.

**Fix:** Add `INDEX (buyer_id, created_at)` on `orders` and `INDEX (role, status)` on `users` in the seed/migration script; longer-term, split analytics into its own endpoint or precompute snapshots.

---

## Suggestions (CONSIDER)

### 10. High-contrast CSS override erases semantic status colors

**Location:** `app/uat.css` (L6–L18)

**Problem:** `.dataStatus,.goodPill,.trend,.stock{color:#080b10!important}` removes the green "In stock" and per-status text colors introduced earlier, leaving only background tint to convey state.

**Fix:** Exempt `.dataStatus`/`.stock` from the blanket override and use darker, still-semantic high-contrast colors (e.g. `#0f6b44` for stock).

### 11. Don't fetch `/api/portal` before auth is known

**Location:** `app/page.tsx` (L47–L67)

**Problem:** The fetch fires on mount for anonymous visitors too; once issue 1 is fixed you'll want it tied to a session anyway.

**Fix:** Trigger the fetch only after `authReady && auth`.

### 12. Label which admin flows are UAT-only

**Location:** `app/page.tsx` (L475–L476)

**Problem:** Only some notices mention "UAT mode"; testers can easily assume all admin actions persist.

**Fix:** Consistently badge non-persistent actions as UAT-only — or remove the labels once issues 3–5 are wired for real.

---

## Summary of Changes

- The prototype's recent commits delivered polished UI for retention analytics, approvals/notifications, product creation, and spreadsheet import — but the data layer behind them (seed schema + `/api/portal`) is largely disconnected from the UI, which still renders hardcoded arrays.
- The two security-critical gaps are an unauthenticated data API and purely client-side role checks, which together allow full data access and admin escalation on the deployed site.
- Two concrete React bugs (stale `useMemo`, cart non-null assertion) and one dead code path (SSR sessionStorage initializer) affect user-visible behavior today.
- Scaling and styling risks are minor: missing indexes for the new analytics query and a blanket contrast override that removes semantic status colors.

**Recommended fix order:** security issues (1–2) → real data wiring (3–5) → small bugs (6–8) → suggestions (9–12).
