# Buyer Registration & Duplicate-Account Handling — Edge-Case Review

> Status: verified against the current codebase on this working tree.
> Scope: every end-user-observable edge case in buyer registration, duplicate
> phone/email handling, phone verification, and identity binding.
> Method: each scenario below was traced through the actual implementation
> (auth-service → shared auth client → buyers-frontend → FastAPI → PostgreSQL)
> and classified as **handled**, **handled with caveat**, or **gap**.

---

## 1. Core guarantees — verified

The claims in the original architecture document were re-checked against code.
All four core principles hold; one mechanism description needed correction.

| # | Guarantee | Evidence | Verdict |
|---|-----------|----------|---------|
| G1 | Zero overwrite of existing accounts on duplicate registration | Register endpoint returns `409 ACCOUNT_ALREADY_EXISTS` before any write; no UPDATE path exists on that route (`auth-service/src/app.ts`, `POST /api/auth/buyer/register`). | ✅ Confirmed |
| G2 | Uniqueness gating | A pre-check SELECT (`phone_number=$1 OR lower(email)=lower($2)`) plus DB-level unique constraints: `auth_users.email` (Better Auth core schema) and `auth_users.phone_number` (`unique: true` in the phone-number plugin schema, `better-auth/dist/plugins/phone-number/schema.mjs`). **Correction to the original doc:** the SELECT is *not* atomic; the real atomicity comes from the unique indexes, which turn a race into a rejected INSERT (see E3). | ✅ Confirmed (with correction) |
| G3 | Backend never trusts client-supplied identity | Onboarding reads `sub` / `contact_email` / `phone_number` / `phone_number_verified` exclusively from the EdDSA JWT (`backend/app/routers/onboarding.py`; token verified with kid+JWKS+issuer+audience in `backend/app/security/jwt_verifier.py`). Profile update cannot change email/phone (allowlist in `backend/app/routers/users.py`). | ✅ Confirmed |
| G4 | Explicit sign-in for the original owner | `LoginScreen.tsx` catches 409 → switches to sign-in without submitting credentials; the user explicitly enters an identifier/password or chooses recovery. An unverified account reaches OTP only after explicit sign-in. Covered by `buyers-frontend/src/test/LoginScreen.test.tsx`. | ✅ Confirmed |

Also verified: phone-only accounts use a deterministic synthetic email
(`phone-<hmac>@phone.invalid`) so the `OR lower(email)=lower($2)` leg of the
conflict check fires for them too; SMS is **mandatory** and email is only a
supplemental copy — a failed SMS delivery raises `OtpDeliveryUnavailableError`
and rolls the registration back (`auth-service/src/otp-delivery.ts`,
`rollbackNewBuyerRegistration` in `app.ts`).

---

## 2. Edge-case matrix

| ID | Trigger (end user) | Observed behavior | Verdict |
|----|--------------------|-------------------|---------|
| E1 | Phone typed in different formats (`0771234567`, `+94 77 123 4567`, `9477...`, `(077) 123-4567`) | One shared normalizer strips separators and canonicalizes to `+94XXXXXXXXX` on register, login, OTP send, and reset (`auth-service/src/phone.ts` + `packages/shared/src/auth/phone.ts`) | ✅ Handled |
| E2 | Same phone + different name/email/password (the core scenario) | 409 → switches to explicit sign-in without attempting the registration credentials; the user can sign in or recover access | ✅ Handled (tested) |
| E3 | Two concurrent registrations with the same phone/email (double-click, two tabs) | SELECT passes for both; second INSERT violates the unique index → `signUpEmail` fails → `400 REGISTRATION_FAILED` (generic message) instead of a clean 409 | ⚠️ Data-safe, UX gap |
| E4 | Same email (any case) + different phone | Register → 409. Case is normalized everywhere: supplied email lowercased at register, conflict check uses `lower()`, login lowercases emails | ✅ Handled |
| E5 | Email collision but user has no phone account (typo'd/borrowed email) | 409 → switches to explicit sign-in without attempting either credential; the user can choose the existing email/mobile identifier or recover access | ✅ Handled |
| E6 | SMS provider fails during registration | Account + verification row are rolled back, 503 `OTP_DELIVERY_UNAVAILABLE`; UI shows localized `otpDeliveryUnavailable`. If rollback itself fails, an orphan unverified auth row can remain → next attempt gets 409 → OTP-continuation path re-verifies and recovers | ✅ Handled |
| E7 | SMS provider down later (recovery time) | Phone-only accounts have no email path (synthetic email, reset link skipped); phone password reset fails closed with `otpSendFailed`. User is locked out until SMS returns | ⚠️ Handled, no status notice |
| E8 | Imposter: victim's phone + wrong password | 409 → explicit sign-in is required; failed credentials show recovery guidance and do not send OTP. Account existence is inherently observable via 409 vs 422 — accepted trade-off | ✅ Handled |
| E9 | SMS bombing of an **unverified** abandoned account | Duplicate registration no longer attempts sign-in or sends OTP. OTP begins only after the user explicitly submits sign-in; Better Auth rate limiting remains enabled | ✅ Reduced risk |
| E10 | OTP brute force | 6-digit code, 5-min expiry, 3 allowed attempts (phone plugin), plus Better Auth rate limiting; admin/super-admin challenges cap at 5 attempts with `timingSafeEqual` | ✅ Handled |
| E11 | Unverified email + phone-verified buyer signs in | Buyer sign-in is phone+password (phone plugin), unaffected by `requireEmailVerification`; email-based reset is gated on `email_verified` | ✅ Handled (by design) |
| E12 | Forged/edited request claiming someone else's phone or email | Impossible: onboarding profile derives identity from signed JWT claims; client-supplied fields are only name/business/district/etc. | ✅ Handled |
| E13 | Admin pre-created portal profile (seed/legacy), buyer later registers with same email | Onboarding claims the row (`auth_user_id` NULL → bound to the new identity) and keeps its status. Case-variant emails are NOT matched (case-sensitive equality + case-sensitive unique index) and could duplicate | ✅ Handled with data caveat |
| E14 | Buyer wants to change phone number | PATCH profile cannot change phone; change goes through OTP verification of the new number; verified phone propagates to `portal_users.phone` via `callbackOnVerification`; unique index prevents claiming another user's verified number | ✅ Handled |
| E15 | Double-submit of the onboarding profile (two devices, retry after timeout) | Check-then-insert with **no `IntegrityError` handling** → second concurrent request returns HTTP 500 | ❌ Gap |
| E16 | Suspended/disabled account re-registers with own credentials | Auth-level sign-in succeeds; FastAPI rejects with `ACCOUNT_SUSPENDED`/etc.; SPA shows the account-status screen | ✅ Handled |
| E17 | Same phone, same email, different name | Name is never an identity key; no overwrite; first profile wins | ✅ Handled |
| E18 | Wrong-password attempts via registration consume the victim's login rate limit | Duplicate registration no longer submits a login attempt, so registration retries do not consume the victim's login failure budget | ✅ Handled |
| E19 | Phone number recycled by the telco to a new person | Registration/recovery are both OTP-to-SIM; the SIM holder is treated as the owner. No possible stronger guarantee without eKYC | ✅ Accepted limitation |
| E20 | Phone-only user later wants to add an email | No supported path (email only captured at registration; profile update excludes it) | ⚠️ Feature gap |

---

## 3. Gaps and recommended fixes (ranked)

### ❌ G3 — Onboarding double-submit returns HTTP 500 (fix first)
`backend/app/routers/onboarding.py` `POST /profile` does SELECT-then-INSERT
without catching the unique violation on `portal_users.auth_user_id`.

**Fix (small):** wrap `db.flush()` in `try/except IntegrityError` → re-SELECT
and return the existing profile as `200/201` (idempotent), or a clean `409`.
Do the same for the `user.auth_user_id = auth_user_id` claim path.

### ⚠️ E3 — Registration race surfaces as generic `400 REGISTRATION_FAILED`
When the DB unique index rejects the second concurrent INSERT, the endpoint's
catch-all returns `400 REGISTRATION_FAILED`, which the UI maps to a generic
"authentication failed" message.

**Fix (small):** detect the unique-violation error (`23505` /
Better Auth `USER_ALREADY_EXISTS`) inside the `signUpEmail` catch and return
`409 ACCOUNT_ALREADY_EXISTS` instead — the client then runs the same
recovery path as E2.

### ✅ E5 — Explicit guidance on email and phone collisions
Duplicate registration now switches to the normal sign-in screen without
attempting either the registration password or a phone-only login. The user can
choose the existing email/mobile identifier or use password recovery.

### ✅ E9 — Registration no longer triggers OTP sends
The client sends OTP only after an explicitly submitted sign-in raises
`PhoneVerificationRequiredError`. Duplicate registration attempts alone do not
send SMS messages to an unverified account.

### ⚠️ E13 — Case-variant email duplicates in `portal_users`
`portal_users.email` is unique with a case-sensitive index, while auth-side
emails are lowercased on write. Admin-created/seed profiles with mixed-case
emails are neither matched by onboarding's claim query nor blocked from
duplicating.

**Fix (later, data task):** normalize emails to lowercase on write everywhere
(including admin/seed paths) and add a case-insensitive unique index
(`lower(email)`) with a pre-migration dedupe pass.

### ⚠️ E20 — No way to add an email to a phone-only account
**Fix (later):** allow adding a verified email from the profile screen
(SMS-verified session + email verification link), mirroring the phone-change
flow.

### Note — normalizer is duplicated across two packages
`auth-service/src/phone.ts` and `packages/shared/src/auth/phone.ts` contain
identical implementations. Any future format change (e.g. landlines, 8-digit
mobiles) must land in both or registration/login will diverge. Consider
exporting the shared one from `@alphatrade/shared` and importing it in the
auth service, plus a parity test.

---

## 4. Reference map (all paths relative to repo root)

| Concern | File |
|---------|------|
| Registration endpoint, conflict check, rollback, audit | `auth-service/src/app.ts` (`POST /api/auth/buyer/register`) |
| Password reset gating (email verified, synthetic-email guard) | `auth-service/src/app.ts` (`/api/auth/request-password-reset`, `/internal/auth/users/:id/password-reset`) |
| Phone normalization, masking, synthetic email | `auth-service/src/phone.ts`, `packages/shared/src/auth/phone.ts` |
| Better Auth config: OTP 6-digit/5-min/3 attempts, SMS-first delivery, session fields | `auth-service/src/auth-factory.ts` |
| Mandatory-SMS OTP policy (email never replaces SMS) | `auth-service/src/otp-delivery.ts` |
| SMS provider selection + production guards | `auth-service/src/config.ts`, `auth-service/src/sms.ts` |
| Frontend register/409/explicit-sign-in/recovery state machine | `buyers-frontend/src/components/auth/LoginScreen.tsx` |
| Shared auth client + error (status/code) mapping | `packages/shared/src/auth/auth-client.ts` |
| Login normalization, phone-verification error type | `packages/shared/src/contexts/AuthContext.tsx` |
| Onboarding identity binding from JWT claims | `backend/app/routers/onboarding.py` |
| Profile update allowlist (no email/phone mutation) | `backend/app/routers/users.py` |
| JWT verification (EdDSA, kid, issuer, audience) | `backend/app/security/jwt_verifier.py`, `app/security/permissions.py` |
| Portal user model: email/auth_user_id unique, **phone not unique** | `backend/app/models/user.py` |
| Localized strings (en/ta/si) | `packages/shared/src/i18n.tsx` (`accountAlreadyExistsSignIn` at 119/810/1501) |
| Automated coverage of the duplicate-registration branches | `buyers-frontend/src/test/LoginScreen.test.tsx`, `auth-service/test/buyer-auth.integration.test.ts` |

---

## 5. Summary

The duplicate-account architecture is sound: identity binding is cryptographic,
conflicts are rejected before any write, DB unique indexes back the check,
and every failure branch ends in a recoverable, localized user message. Of the
twenty edge cases examined, **sixteen are fully handled**, **four carry
caveats**, and **one is a genuine bug** (E15/onboarding 500). The fix list is
small and front-loaded: handle the onboarding `IntegrityError`, map the
registration race to 409, and improve the email-collision guidance — the rest
are hardening items.
