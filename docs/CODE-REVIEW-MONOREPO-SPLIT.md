# Code Review: Monorepo Split (buyers-frontend / admin-frontend / packages/shared)

**Review date:** 2026-08-06
**Review scope:** Commit `9a9beed` ("refactor: restructure monorepo with shared package and admin console separation") — working tree was clean at review time.
**Perspectives:** completeness, correctness, impact (three independent passes, merged and deduplicated below).

> **Snapshot notice:** This document records the split review at commit
> `9a9beed`. The repository now includes a dedicated Super Admin workspace and
> later product-image, mobile-auth, and production-hostname changes. Treat the
> findings as historical context; use the current package manifests,
> `docs/PROJECT_FEATURES.md`, and `npm run test` for present-state verification.

> **Current-status update (2026-08-13):** This review is superseded as a
> current-state assessment. The monorepo now has three independent frontend
> workspaces plus explicit shared-package subpath exports. Production API URLs
> derive from `VITE_BASE_DOMAIN` when `VITE_API_URL` is absent, and auth URL
> resolution normalizes trailing slashes and rejects non-browser relative
> resolution instead of falling back to the buyer dev port. Staff verification
> is session-bound email OTP: Admin verification sets the current session's
> `mfaVerifiedAt`, while Super Admin verification sets a separate 15-minute
> `superAdminVerifiedAt` elevation. Outbound mail is selected by
> `MAIL_PROVIDER`: Resend HTTPS API or STARTTLS SMTP fallback. Deployment is
> manual; Woodpecker and GitHub Actions are not deployment mechanisms.

> **2026-08-14 addendum:** The split remains intact after the
> PostgreSQL 18.4, operations, and portal-UI work. Alembic head is now
> `019_identity_normalization`; migration 012 enables `pg_stat_statements`,
> migration 013 adds staged image uploads, migration 014 rejects stale concurrent product edits, migration 015 adds outbox correlation fields, migration 016 adds the editable product description, migration 017 adds outbox processing state, migration 018 adds the outbox retry schedule, and migration 019 normalizes portal identity fields. Production
> Compose applies a four-worker database connection budget and a tuned
> PostgreSQL 18 profile. The separate Super Admin workspace now contains
> audited, allowlisted, read-only database inspection and bounded/redacted Loki
> log tooling. Admin and buyer visual refreshes remain scoped to their own
> shells/components plus shared design primitives; no frontend imports another
> portal's implementation. The original 2026-08-06 review findings below remain
> historical and are superseded where a current-status note says so.

---

## Critical Issues (MUST FIX)

### 1. ~~Admin-only code remains in buyers-frontend: admin MFA gate + duplicated `MfaSetupScreen`~~ ✅ RESOLVED

**Status:** Fixed. `buyers-frontend/src/App.tsx` uses `AdminRedirectScreen` for
staff identities. The Admin Console performs its own session-bound email OTP;
the buyer SPA does not host that gate.

---

## Warnings (SHOULD FIX)

### 2. ~~Stale npm `package-lock.json` carried into buyers-frontend~~ ✅ RESOLVED

**Status:** Fixed. `buyers-frontend/package-lock.json` has been removed.

### 3. ~~Admin console has no `/api` fallback on its host~~ ✅ RESOLVED

**Status:** Fixed. `nginx/nginx.conf` line 57 includes `api.conf` in the admin server block:
```nginx
server {
    server_name admin.alphatradecentre.com;
    include /etc/nginx/snippets/api.conf;
    include /etc/nginx/snippets/admin-static.conf;
}
```

---

## Suggestions (CONSIDER)

### 4. `resolveAuthBaseURL` doesn't strip trailing slash on a relative base

**Current status:** Resolved. The shared auth client strips trailing slashes
before resolving the `/auth` path.

Location: `packages/shared/src/auth/auth-client.ts`

**Problem:** The absolute branch strips a trailing slash, the relative branch doesn't — `VITE_API_URL="/api/"` yields `http://localhost:5173/api//auth`, which the dev proxy/FastAPI may not route identically.

**Fix:** Normalize once before branching: `const normalized = base.replace(/\/+$/, "");`.

### 5. Hardcoded `http://localhost:5173` fallback misroutes the admin app (latent)

**Current status:** Resolved. Relative bases require a browser origin; a
non-browser caller must supply an absolute API URL. Production API routing is
derived from the configured base domain rather than a hardcoded hostname.

Location: `packages/shared/src/auth/auth-client.ts`

**Problem:** If ever evaluated without `window` (SSR, future Node tests), the shared client silently points the *admin* app at the buyer dev port. Today both apps are browser-only, so this is latent.

**Fix:** Throw when neither `VITE_API_URL` nor `window` exists, or derive the fallback per app.

### 6. `issue-cert.sh` aborts if `CERT_EXTRA_DOMAINS` duplicates `PORTAL_DOMAIN`

**Current status:** Resolved. The certificate loop skips an extra domain that
equals the primary domain.

Location: `scripts/issue-cert.sh`

**Problem:** Duplicate `-d` flags make certbot abort with a duplicate-SAN error, blocking issuance.

**Fix:** `[ "$extra" = "$domain" ] && continue` inside the extras loop.

### 7. Shared barrel executes auth-client init at module scope for every import

**Current status:** Substantially resolved. The package exposes `./auth`,
`./api`, `./i18n`, `./types`, component, and style subpaths so consumers can
import narrowly; the root barrel remains a common UI/type surface.

Location: `packages/shared/src/index.ts`

**Problem:** Importing anything from `@alphatrade/shared` instantiates `createAuthClient(...)` and links all API modules — implicit startup coupling and no tree-shaking for i18n/types-only consumers (this is what originally broke the Vitest run).

**Fix:** Add subpath exports (`./auth`, `./i18n`) and import narrowly where auth isn't needed.

### 8. `@types/react(-dom)` declared as runtime dependencies of `@alphatrade/shared`

**Current status:** Resolved. React type packages are development dependencies;
React and React DOM are peer dependencies.

Location: `packages/shared/package.json`

**Problem:** Type-only packages under `dependencies` cause pnpm to link separate type copies into `packages/shared/node_modules`, risking divergent React type identities later.

**Fix:** Move both to `devDependencies`.

### 9. ~~Cosmetic residue: `admin*` CSS classes in the buyer dashboard; empty `styles/` dir~~ ✅ RESOLVED

**Status:** Fixed. CSS classes renamed to buyer-neutral names.

---

## Summary of Changes

- **Isolation verified at the reviewed snapshot:** zero cross-app imports; the
  current staff flow is login → live role/status check → session-bound email
  OTP, with a separate Super Admin email-OTP elevation.
- **Sharing verified:** i18n, types, auth, API clients, and `globals.css` are single-sourced in `packages/shared` and consumed via `workspace:*` in both apps.
- **No buyer behavior drift:** moved buyer/auth files diff to import re-pointing only; token handling, CORS parsing, proxy targets, and the buyer SPA's nginx serving contract are preserved; the reviewed snapshot's builds, typechecks, pytest, and Vitest passed. Rerun `npm run build` and `npm run test` for the current tree.
- **Critical finding #1 resolved:** admin MFA gate replaced with redirect screen.
- **Deployment findings resolved:** stale npm lockfile removed, admin nginx includes api.conf, CSS classes renamed.
- **Later workspace evolution remains isolated:** Super Admin database/log
  consoles use typed API clients and dedicated components; Admin and Buyer UI
  refreshes are scoped by portal classes while reusable password, OTP, dialog,
  and accessibility behavior stays in `packages/shared`.

## Verified Clean (no findings)

- Buyer app drift: `buyers-frontend` App.tsx/Header.tsx/MobileTabBar.tsx rewrites drop only the `admin` view/branching; every buyer-facing view, prop, nav entry, modal and drawer is preserved.
- Auth flow: `AuthContext.tsx` and `token-manager.ts` are byte-identical modulo imports; the auth-client absolute-URL change resolves same-origin in dev and passes absolute `VITE_API_URL` through unchanged, preserving cookie/CORS/proxy behavior.
- Backend/config: `cors_origins` parsing is additive only, no origin dropped; dev compose defaults correctly gain `:5174`.
- Build/deploy: nginx prod image still serves the buyer SPA from `/usr/share/nginx/html` with the identical caching snippet; `.dockerignore`/`.gitignore` cover the new paths; no stale `frontend/` or `admin/` references remain in compose/nginx/scripts/docs.
