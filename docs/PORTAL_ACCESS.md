# Cross-portal support access

> **Status:** Current access and browser-debugging contract
> **Last code audit:** 2026-09-03
> **Documentation map:** [Documentation handbook](./README.md)

ALPHA TRADE CENTRE has three browser applications that share the same
authenticated account session:

| Portal      | Production address                  | Local development address |
| ----------- | ----------------------------------- | ------------------------- |
| Buyer       | `https://${BASE_DOMAIN}`            | `http://localhost:5173`   |
| Admin       | `https://admin.${BASE_DOMAIN}`      | `http://localhost:5174`   |
| Super Admin | `https://superadmin.${BASE_DOMAIN}` | `http://localhost:5175`   |

## Super Admin support access

An active Super Admin may open the Admin portal through the existing Admin role
superset. The Super Admin must complete the email-OTP elevation flow before
opening the Super Admin control plane or the Buyer support dashboard. The Buyer
SPA exposes direct links to the Admin and Super Admin portals, the Admin SPA
exposes links to the Buyer and Super Admin portals, and the Super Admin rail
exposes links to the Buyer and Admin portals.

The Buyer support view is intentionally narrow:

- `GET /api/v1/buyer/dashboard` accepts an active Buyer or an elevated active
  Super Admin.
- A Super Admin sees the Buyer dashboard shape for the authenticated account;
  this is not Buyer impersonation and does not grant access to another buyer's
  private data.
- Buyer-only order writes, cancellations, feedback, catalog analytics, and
  other ownership-scoped operations remain protected by their existing Buyer
  role and ownership checks.
- Admin and Super Admin backend dependencies remain authoritative. A link in a
  navigation menu never grants permission by itself.

## Browser and AI-agent procedure

For an authorized support or debugging session:

1. Use the built-in Chrome/browser session and navigate to the Super Admin
   address.
2. Sign in and complete the Super Admin email-OTP elevation step. Confirm the
   visible elevated Super Admin state before continuing.
3. Use the portal links, or the addresses above, to open Buyer and Admin in the
   same browser session. Confirm the visible account identity and portal before
   diagnosing a symptom.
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

Cross-portal navigation is a support and diagnosis capability, not an
impersonation mechanism. Backend role, active-status, elevation, MFA, and
ownership checks continue to run on every request. Super Admin mutations still
require the existing fresh step-up, reason, confirmation, and audit controls.
Any change that broadens Buyer data access or adds cross-account operations
requires a separate authorization and data-privacy review.
