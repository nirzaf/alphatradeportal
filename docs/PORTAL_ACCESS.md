# Cross-portal support access

Use this document for Super Admin cross-portal support access, elevation policy,
and the authenticated browser and AI-agent debugging procedure. It does not define
the role capability matrix ([Project features](./PROJECT_FEATURES.md) §4) or HTTP
contracts ([API guide](./API.md)).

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

## Group 1 policy integration

The local Group 1 implementation adds current effective staff permissions on top
of existing role/status/OTP/first-password/ownership gates. The role descriptions
below are default ceilings; custom restrictions also apply during support access.
Support uses the target grants and cannot access role, credential, session or
security-summary/activity administration. It never inherits operator business
privileges or inflates target activity.

Normal JWTs now bind to their owned live auth session and profile cutoff, including
Buyer and profile-less onboarding sessions. Support keeps the separate validated
operator/grant/target chain. Own security/session APIs reject support context.
Normal sign-out is confirmed only when the signed session cookie identifies a
session and the auth database confirms that its row is absent. A deletion or
confirmation failure returns `SESSION_REVOCATION_UNCONFIRMED` and keeps the
cookie available for the existing retry action. A missing or invalid cookie also
returns an unconfirmed result: without it, that retry cannot identify the prior
session, so the user must manage any remaining session after signing in or wait
for it to expire.
Admin cross-user session and activity reads require independent grants absent from
the default Admin seed; `staff.read` alone is insufficient. New sensitive staff
security writes require Admin email OTP within 15 minutes; this does not change
the freshness requirement of every ordinary business request.

[Access control](./ACCESS_CONTROL.md) owns permission/delegation defaults,
nullable profile-less security summaries and the G1 acceptance gaps. These local
changes are Verified locally by the final 249 backend/55 auth PG and 209
Chromium browser suites, including support security denial and cross-portal
isolation. Production-origin, physical-device and non-Chromium proof is separate.

## Super Admin support access

The navigation rail keeps **Support access** reachable independently of its
scrolling destinations. Its launcher separates direct **Buyer Portal** and
**Admin Console** links, which open the selected portal in a new tab using the
current account, from **Start an audited support session**. The latter offers
the existing searchable, paginated **Open as Buyer**, **Open as Admin**, and
**Open as Catalog Staff** choices backed by the existing user-management API.
Select an existing account and choose **Open in new tab**; no reason entry or
typed confirmation is required. Catalog Staff opens in the Admin portal, with
the Catalog Staff role kept distinct from the destination portal. The original
dashboard, URL, and login remain open. Fresh Super Admin email-OTP verification
within 15 minutes is required; stale verification returns the operator to the
existing step-up flow. Signing out of the Super Admin portal ends its API access
immediately: every request re-checks that the elevated session still exists.

The new tab uses the selected user's live role, profile, language preference,
account status, and ownership checks. Business actions affect that real account;
this is not a sandbox or a preview. Inactive accounts can be selected to reproduce
their account-state screen, but existing active-account checks still block their
protected operations. Super Admin accounts and unlinked authentication identities
cannot be selected. Password, OTP, email/phone verification, and other account
security operations are blocked during support access. Catalog Staff support is
limited to the existing catalog, media, promotional-banner, and feedback
capabilities; Admin-only, Buyer-only, Super Admin, and staff-security routes
remain denied. Normal Catalog Staff sign-in still requires its own email OTP,
while a support grant may replace only that target-session proof after live grant
verification. The target's active-status and first-password requirements remain
enforced.

An always-visible localized banner identifies the target and explains that
actions affect real data. **End support session** and portal Logout revoke only
that support grant. If the revoke request fails, the local tab still closes its
support identity and displays that remote revocation was not confirmed; the
server grant expires within 15 minutes. Sessions expire after at most 15 minutes. An ended, expired,
or failed support tab never falls back to the operator's shared cookie, even on
reload; close it and start again from Super Admin. Pop-up blocking is reported
without issuing a grant. Multiple support tabs may target different users.

Direct portal URLs still support the existing Super Admin role superset and
Buyer-shaped dashboard for the operator's own account. That direct-URL mode
does not impersonate another Buyer. A navigation link never grants permission.

In-app notification destinations are resolved for the current portal and role
before navigation. Buyer targets remain owner-scoped, Catalog Staff receives
only catalog/media actions, and Super Admin business targets open the existing
Admin Console in a separate tab. These links carry entity identifiers only;
they do not carry support grants or credentials. Notification acknowledgement
is recorded independently from navigation and does not approve or complete the
underlying business task.

If an exact target read is interrupted by a terminal normal-session expiry,
the portal can retain a validated semantic target for ten minutes in guarded
tab-scoped storage and offer an explicit Continue action after sign-in. It is
available only to the same user and role, contains no message or credential,
and is cleared on logout or dismissal. Support-session expiry never falls back
to this continuation or to the operator's normal cookie.

## Handoff, validation, and audit

- `POST /api/auth/support/start` requires a live, active, recently elevated
  Super Admin cookie session and the Super Admin origin. It stores an expiring
  grant in the namespaced `auth_verifications` store and writes
  `support_session_started` atomically; audit failure prevents creation.
  The server records `Super Admin support access` as the default audit reason.
  API callers may still supply a 10–500 character reason; typed confirmation
  is not required for this support-start endpoint.
  Catalog Staff is accepted only as
  `{portal:"admin",targetRole:"catalog_staff"}`; the stored grant retains
  `role:"catalog_staff"`. Omitted `targetRole` keeps the existing Buyer/Admin
  role-to-portal mapping.
- A random 60-second, single-use handoff code is sent in a URL fragment, not a
  query string. Only its hash is stored. The receiving portal removes the
  credential fragment before mounting auth, routing, or diagnostics. If tab
  storage is blocked, it issues no token and retains only the non-secret
  `#support=unavailable` marker so reloads cannot restore the operator's login.
- `POST /api/auth/support/exchange` consumes the code atomically, requires the
  same operator cookie session and the intended portal origin, and returns an
  EdDSA token for the selected user without setting any login cookie. The
  atomic role mapping permits Buyer→Buyer and Admin/Catalog Staff→Admin only.
  The Catalog Staff token has `support_role:"catalog_staff"`, `mfa:true`,
  `super_admin_elevated:false`, and no target `session_id`. Approved loopback
  hostname aliases on the same local portal port are supported.
- The support token stays in that tab's `sessionStorage`; business requests
  omit cookies. The backend validates the live grant, operator role/status,
  originating session/elevation, and target role on every bearer verification.
  Parent logout/revocation, role changes, expiry, or grant revocation fail closed.
- `POST /api/auth/support/end` revokes the bearer grant and atomically records
  `support_session_ended`. Business audit events retain the operator as actor
  and record target ID/support-session ID in metadata. Support reads do not
  update the target's Last Active timestamp. No password or target OTP is used.
- The support handoff itself reuses existing auth tables. Group 1 separately adds
  staff policy and session cutoffs in migration 059; see [Access control](./ACCESS_CONTROL.md).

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

The Catalog Staff welcome mail, temporary-password completion route, resend and
credential-rotation behavior, and the `password_change_required` column are owned
by [API](./API.md) and [Email templates](./EMAIL_TEMPLATES.md); this document does
not restate them.
