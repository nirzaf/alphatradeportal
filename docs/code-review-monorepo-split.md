# Code Review: Monorepo Split (buyers-frontend / admin-frontend / packages/shared)

**Review date:** 2026-08-06
**Review scope:** Commit `9a9beed` ("refactor: restructure monorepo with shared package and admin console separation") — working tree was clean at review time.
**Perspectives:** completeness, correctness, impact (three independent passes, merged and deduplicated below).

---

## Critical Issues (MUST FIX)

### 1. Admin-only code remains in buyers-frontend: admin MFA gate + duplicated `MfaSetupScreen`

Locations: `buyers-frontend/src/App.tsx#L41`, `buyers-frontend/src/components/auth/MfaSetupScreen.tsx`

**Problem:** The buyer app still contains the admin branch `if (user.role === "admin" && !mfaEnabled) return <MfaSetupScreen />;` backed by a verbatim duplicate of the admin app's `admin-frontend/src/components/auth/MfaSetupScreen.tsx`. Consequences: (a) an admin signing in at the buyer portal completes admin MFA enrollment *inside the buyer app* and then falls through to the buyer catalog — the buyer app still services admin users, violating the isolation requirement; (b) the same screen now exists as two app-local copies guaranteed to drift, violating "code used by both apps lives in `packages/shared`".

**Fix:** Remove the admin branch and buyer-local screen; redirect admins to the admin console:

```tsx
// buyers-frontend/src/App.tsx — drop the MfaSetupScreen import, replace the admin gate with:
if (user.role === "admin") return <AdminRedirectScreen />; // "Continue at https://admin.ckc-solution.com" + logout
```

Then `git rm buyers-frontend/src/components/auth/MfaSetupScreen.tsx`.

## Warnings (SHOULD FIX)

### 2. Stale npm `package-lock.json` carried into buyers-frontend; README/npm path now broken

Locations: `buyers-frontend/package-lock.json`, `buyers-frontend/package.json#L12`, `README.md#L289-L294` *(raised by all three perspectives)*

**Problem:** The rename carried the old npm lockfile over, but the split added `"@alphatrade/shared": "workspace:*"` — a pnpm-only protocol. `npm install` fails with `EUNSUPPORTEDPROTOCOL` and `npm ci` fails on the missing entry, yet the README's updated dev section instructs `cd buyers-frontend && npm install`. The root scripts' `npm --prefix …` calls are a half-migrated toolchain for what is now a pnpm workspace (Dockerfile correctly uses `pnpm --frozen-lockfile`, and the root `pnpm-lock.yaml` was verified in sync with pnpm 10.28.0).

**Fix:**

```bash
git rm buyers-frontend/package-lock.json
```

Point the README at `pnpm install` from the root + `pnpm --filter alpha-trade-portal|alpha-trade-admin run dev`, and optionally switch root aggregate scripts to `pnpm --filter …` (and add `package-lock.json` to `.gitignore`).

### 3. Admin console has no `/api` fallback on its host; compose allows building a dead bundle

Locations: `nginx/snippets/admin-static.conf#L1-L18`, `docker-compose.prod.yml#L65-L67`

**Problem:** The new `admin.ckc-solution.com` server blocks include only security headers + the static snippet — no `/api` proxy locations. Both apps derive their API base from `VITE_API_URL || "/api"`, and compose permits an empty value (`VITE_API_URL: ${VITE_API_URL:-}` while other secrets use `:?`). If the image is built without `VITE_API_URL`, the admin bundle calls `https://admin.ckc-solution.com/api/*`, which hits the SPA fallback and returns `index.html` with 200 → `res.json()` throws → the entire admin console (login included) is silently dead.

**Fix:** Fail loudly at build time and/or add a proxy path:

```yaml
VITE_API_URL: ${VITE_API_URL:?VITE_API_URL is required (admin host has no same-origin /api fallback)}
```

or `include /etc/nginx/snippets/api.conf;` in the admin server blocks; also correct the misleading "leave empty" comment in `.env.example`.

## Suggestions (CONSIDER)

### 4. `resolveAuthBaseURL` doesn't strip trailing slash on a relative base

Location: `packages/shared/src/auth/auth-client.ts#L13-L20`

**Problem:** The absolute branch strips a trailing slash, the relative branch doesn't — `VITE_API_URL="/api/"` yields `http://localhost:5173/api//auth`, which the dev proxy/FastAPI may not route identically.

**Fix:** Normalize once before branching: `const normalized = base.replace(/\/+$/, "");`.

### 5. Hardcoded `http://localhost:5173` fallback misroutes the admin app (latent)

Location: `packages/shared/src/auth/auth-client.ts#L15-L18`

**Problem:** If ever evaluated without `window` (SSR, future Node tests), the shared client silently points the *admin* app at the buyer dev port. Today both apps are browser-only, so this is latent.

**Fix:** Throw when neither `VITE_API_URL` nor `window` exists, or derive the fallback per app.

### 6. `issue-cert.sh` aborts if `CERT_EXTRA_DOMAINS` duplicates `PORTAL_DOMAIN`

Location: `scripts/issue-cert.sh#L7-L13`

**Problem:** Duplicate `-d` flags make certbot abort with a duplicate-SAN error, blocking issuance.

**Fix:** `[ "$extra" = "$domain" ] && continue` inside the extras loop.

### 7. Shared barrel executes auth-client init at module scope for every import

Location: `packages/shared/src/index.ts#L13-L20`

**Problem:** Importing anything from `@alphatrade/shared` instantiates `createAuthClient(...)` and links all API modules — implicit startup coupling and no tree-shaking for i18n/types-only consumers (this is what originally broke the Vitest run).

**Fix:** Add subpath exports (`./auth`, `./i18n`) and import narrowly where auth isn't needed.

### 8. `@types/react(-dom)` declared as runtime dependencies of `@alphatrade/shared`

Location: `packages/shared/package.json#L12-L17`

**Problem:** Type-only packages under `dependencies` cause pnpm to link separate type copies into `packages/shared/node_modules`, risking divergent React type identities later.

**Fix:** Move both to `devDependencies`.

### 9. Cosmetic residue: `admin*` CSS classes in the buyer dashboard; empty `styles/` dir

Location: `buyers-frontend/src/components/dashboard/buyer/BuyerDashboard.tsx#L146-L157`

**Problem:** `BuyerDashboard` uses `adminPage`/`adminToolbar`/… class names inherited pre-split; an empty `buyers-frontend/src/styles/` directory also remains after `globals.css` moved to shared.

**Fix:** Rename to buyer-neutral classes in both the component and `globals.css`; `rmdir buyers-frontend/src/styles`.

---

## Summary of Changes

- **Isolation verified:** zero cross-app imports; no admin dashboard/API/nav code in `buyers-frontend`, no cart/catalog/buyer-dashboard in `admin-frontend`; admin flow correctly implements login → role check → MFA gate.
- **Sharing verified:** i18n, types, auth, API clients, and `globals.css` are single-sourced in `packages/shared` and consumed via `workspace:*` in both apps.
- **No buyer behavior drift:** moved buyer/auth files diff to import re-pointing only; token handling, CORS parsing, proxy targets, and the buyer SPA's nginx serving contract are preserved; builds, typechecks, pytest (26), and Vitest (4) all pass.
- **One genuine isolation violation:** the admin MFA-enrollment branch and duplicated screen still live in the buyer app (Critical #1).
- **Deployment/toolchain hardening needed:** stale npm lockfile in `buyers-frontend` and the empty-`VITE_API_URL` admin build path are the two substantive should-fix risks before the next production deploy.

## Verified Clean (no findings)

- Buyer app drift: `buyers-frontend` App.tsx/Header.tsx/MobileTabBar.tsx rewrites drop only the `admin` view/branching; every buyer-facing view, prop, nav entry, modal and drawer is preserved.
- Auth flow: `AuthContext.tsx` and `token-manager.ts` are byte-identical modulo imports; the auth-client absolute-URL change resolves same-origin in dev and passes absolute `VITE_API_URL` through unchanged, preserving cookie/CORS/proxy behavior.
- Backend/config: `cors_origins` parsing is additive only, no origin dropped; dev compose defaults correctly gain `:5174`.
- Build/deploy: nginx prod image still serves the buyer SPA from `/usr/share/nginx/html` with the identical caching snippet; `.dockerignore`/`.gitignore` cover the new paths; no stale `frontend/` or `admin/` references remain in compose/nginx/scripts/docs.
