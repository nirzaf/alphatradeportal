# Cross-portal support access

> **Status:** Current access and browser-debugging contract
> **Last code audit:** 2026-09-09
> **Documentation map:** [Documentation handbook](./README.md)

ALPHA TRADE CENTRE has three browser applications. Normal sign-in uses a shared
account cookie; explicit **Open as** support sessions use a separate tab-scoped
identity and leave that cookie unchanged.

| Portal      | Production address                  | Local development address |
| ----------- | ----------------------------------- | ------------------------- |
| Buyer       | `https://${BASE_DOMAIN}`            | `http://localhost:5173`   |
| Admin       | `https://admin.${BASE_DOMAIN}`      | `http://localhost:5174`   |
| Super Admin | `https://superadmin.${BASE_DOMAIN}` | `http://localhost:5175`   |

## Super Admin support access

The Super Admin rail's Buyer Portal and Admin Console actions open a searchable,
paginated **Open as** picker backed by the existing user-management API. Select
an existing Buyer or Admin and choose **Open in new tab**; no reason entry or
typed confirmation is required. The original dashboard, URL, and login
remain open. Fresh Super Admin email-OTP verification within 15 minutes is
required; stale verification returns the operator to the existing step-up flow.

The new tab uses the selected user's live role, profile, language preference,
account status, and ownership checks. Business actions affect that real account;
this is not a sandbox or a preview. Inactive accounts can be selected to reproduce
their account-state screen, but existing active-account checks still block their
protected operations. Super Admin accounts and unlinked authentication identities
cannot be selected. Password, OTP, email/phone verification, and other account
security operations are blocked during support access.

An always-visible localized banner identifies the target and explains that
actions affect real data. **End support session** and portal Logout revoke only
that support grant. Sessions expire after at most 15 minutes. An ended, expired,
or failed support tab never falls back to the operator's shared cookie, even on
reload; close it and start again from Super Admin. Pop-up blocking is reported
without issuing a grant. Multiple support tabs may target different users.

Direct portal URLs still support the existing Super Admin role superset and
Buyer-shaped dashboard for the operator's own account. That direct-URL mode
does not impersonate another Buyer. A navigation link never grants permission.

## Handoff, validation, and audit

- `POST /api/auth/support/start` requires a live, active, recently elevated
  Super Admin cookie session and the Super Admin origin. It stores an expiring
  grant in the namespaced `auth_verifications` store and writes
  `support_session_started` atomically; audit failure prevents creation.
  The server records `Super Admin support access` as the default audit reason.
  API callers may still supply a 10–500 character reason; typed confirmation
  is not required for this support-start endpoint.
- A random 60-second, single-use handoff code is sent in a URL fragment, not a
  query string. Only its hash is stored. The receiving portal removes the
  credential fragment before mounting auth, routing, or diagnostics. If tab
  storage is blocked, it issues no token and retains only the non-secret
  `#support=unavailable` marker so reloads cannot restore the operator's login.
- `POST /api/auth/support/exchange` consumes the code atomically, requires the
  same operator cookie session and the intended portal origin, and returns an
  EdDSA token for the selected user without setting any login cookie. Approved
  loopback hostname aliases on the same local portal port are supported.
- The support token stays in that tab's `sessionStorage`; business requests
  omit cookies. The backend validates the live grant, operator role/status,
  originating session/elevation, and target role on every bearer verification.
  Parent logout/revocation, role changes, expiry, or grant revocation fail closed.
- `POST /api/auth/support/end` revokes the bearer grant and atomically records
  `support_session_ended`. Business audit events retain the operator as actor
  and record target ID/support-session ID in metadata. Support reads do not
  update the target's Last Active timestamp. No password or target OTP is used.
- Existing auth tables are reused; there is no database-schema migration.

## Browser and AI-agent procedure

For an authorized support or debugging session:

1. Use the built-in Chrome/browser session and navigate to the Super Admin
   address.
2. Sign in and complete the Super Admin email-OTP elevation step. Confirm the
   visible elevated Super Admin state before continuing.
3. Use the portal picker to open the reported account in a new tab. Confirm the
   banner's user identity and portal before diagnosing a symptom. Do not make
   real-account changes without the relevant support authorization.
4. For server-side diagnosis, use the authenticated Super Admin log, trace,
   health, audit, and bounded database-inspection features. Preserve request or
   correlation IDs from the failing browser request.
5. Keep access tokens, OTPs, cookies, and credentials in the browser/session
   boundary. Do not copy them into notes, source files, prompts, screenshots,
   or diagnostic artifacts.

Local development uses the three Vite ports shown above. Production links are
derived from `VITE_BASE_DOMAIN`/`BASE_DOMAIN`; executable frontend code must
not hard-code the production hostname.

## Security and audit boundary

Open as is an explicit, privileged impersonation capability. It does not grant
Super Admin permissions to the selected user or alter their own sessions.
The operator's email-OTP elevation authorizes Admin support access; the target's
normal OTP/MFA configuration remains unchanged. User-owned device state, browser
extensions, and another device's local-only cart state are not reproduced.

The browser contract lives in `e2e/support-access.spec.ts`; auth, shared-client,
picker, and backend tests cover handoff rejection, tab isolation, permissions,
audit attribution, and revocation. Real SQL tests accept an isolated
`SUPPORT_TEST_DATABASE_URL` and use temporary tables only. These native checks
supplement, not replace, the full production release gate.

## Catalog Staff access

Admins create Catalog Staff accounts from the Admin console's **Catalog Staff**
section. Staff sign in through the Admin origin with their issued password and
email OTP. Their navigation exposes catalog, media and promotional banner editing.
The Buyer portal directs this role to the Admin Console using the shared portal
URL resolver, including local development ports. Super Admin user lists label
and filter Catalog Staff separately from Buyers and Admins.
The backend checks the current profile role/status on each request; hidden
navigation is not the authorization boundary. Admins may edit names, disable or
reactivate accounts, and send password-reset mail, but cannot promote staff to
Admin through this workflow. Initial staff identities are administratively
provisioned like other staff accounts; the session's email OTP gate proves mailbox
access before any catalog or banner action.

Catalog Staff onboarding sends `catalog-staff-welcome` to the account email with a temporary password and Admin portal link. Staff must verify email OTP and replace the temporary password through `/api/auth/catalog-staff/complete-password` before catalog access. Admins can resend through `POST /api/v1/admin/staff/{staff_id}/invitation`; this rotates credentials and revokes sessions. Creation reports `invitation_sent`; a failed email is never presented as a successful invitation. Migration 048 adds `portal_users.password_change_required` without changing existing accounts.
