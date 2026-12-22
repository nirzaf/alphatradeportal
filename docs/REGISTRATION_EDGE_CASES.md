# Buyer Registration and Duplicate-Account Handling

Use this document for buyer identity, normalization, duplicate-account, and OTP
guarantees during registration and onboarding. It does not cover the general
cross-domain snapshot ([Edge-case handling](./EDGE_CASE_ANALYSIS_AND_HANDLING.md))
or auth HTTP contracts ([API guide](./API.md)).

> Documentation map: [Documentation index](./README.md) · [API reference](./API.md) · [General edge-case snapshot](./EDGE_CASE_ANALYSIS_AND_HANDLING.md) · [Project features](./PROJECT_FEATURES.md)

## Purpose and authority

This is the canonical focused reference for buyer registration, phone
verification, duplicate identities, and onboarding. It was reconciled with the
current source on 2026-12-09. The auth-service and FastAPI route implementations
remain authoritative if this document drifts.

Buyer registration is an auth-service flow under `/api/auth`; buyer onboarding
is a FastAPI business flow under canonical `/api/v1` paths. See
[API.md](./API.md) for the route contract.

## 1. Registration contract

`POST /api/auth/buyer/register` accepts:

| Field         | Requirement | Current validation                                               |
| ------------- | ----------- | ---------------------------------------------------------------- |
| `name`        | Optional    | Legacy clients may supply a name, up to 120 characters           |
| `phoneNumber` | Required    | Normalized and validated as a supported Sri Lankan mobile number |
| `password`    | Required    | 8–20 characters                                                  |
| `email`       | Optional    | Trimmed, lowercased and syntax-validated                         |

The Buyer form requires nonblank personal and business names. It keeps them in memory through SMS verification and submits them to onboarding for the matching verified phone. The API still permits omitted names. Reloading before onboarding clears the in-memory entries.

Existing phone-only identities can still sign in and add a verified address.
Internal synthetic email addresses on these accounts are never contact addresses.

The phone number is the primary buyer authentication identity. Registration
stores a ten-minute, AES-GCM-encrypted pending record in the auth verification
store; the password is hashed before it is staged. No user, credential account,
or phone identity is created or attached before phone verification. Better Auth
creates the user only after a valid six-digit phone OTP (five-minute expiry,
three allowed attempts), then the auth service attaches the optional name, email,
and password hash. SMS delivery is mandatory. If the buyer supplied a real
email, the same OTP may also be sent there as a supplemental copy; a separate
email-verification link is requested after the phone is verified. Neither email
delivery path can turn a failed SMS delivery into a successful registration.

Authoritative sources:
[`auth-service/src/app.ts`](../auth-service/src/app.ts),
[`auth-service/src/auth-factory.ts`](../auth-service/src/auth-factory.ts),
[`auth-service/src/password-policy.ts`](../auth-service/src/password-policy.ts),
[`auth-service/src/otp-delivery.ts`](../auth-service/src/otp-delivery.ts), and
[`auth-service/src/phone.ts`](../auth-service/src/phone.ts).

## Group 1 onboarding compatibility

The local normal-session extension verifies owned, unexpired auth-session binding
before onboarding, without requiring a portal profile to exist. Own security
summary/profile fields are nullable when no portal profile exists; there is no
fabricated role or portal ID. Profile-dependent activity remains unavailable
until profile creation. Buyer ownership, verification and duplicate-identity
rules below retain their existing owners.

Staff provisioning separately assigns an approved Catalog Staff access role in
the auth-owned identity/credential/profile/audit transaction and rechecks current
sponsor authority there. Mail outcome is separate from creation. These Group 1
contracts remain Partially Verified; [Access control](./ACCESS_CONTROL.md) tracks
atomic-provisioning, invitation failure and onboarding regression acceptance.

## 2. Duplicate-account guarantees

### 2.1 Existing identity

Before staging a registration, the route checks for the normalized phone or
case-insensitive email. A match returns `409 ACCOUNT_ALREADY_EXISTS`. The Buyer
UI then presents the normal sign-in and recovery path; it does not submit the
registration credentials as an automatic login attempt and does not overwrite
the existing account. The email is checked again when the verified phone is
attached, so a conflict that appears while the OTP is pending fails closed.

The pre-check is not an atomic uniqueness guarantee. Concurrent requests can
both pass it. Database/plugin uniqueness remains the final authority. Better
Auth's verification-code consume fence allows only one successful consumer;
the verified callback checks the destination identity before attaching the
staged credentials. A conflict remains a rejection and never overwrites an
existing credential.

### 2.2 Portal profile identity

FastAPI onboarding obtains `sub`, verified phone, and optional contact email
from the verified EdDSA JWT. It does not accept client-supplied phone or email as
identity authority. A concurrent `portal_users` insertion rolls back, rereads
the profile, and returns it only when it belongs to the same auth identity.

Migration `019_identity_normalization` normalizes legacy portal emails and adds
case-insensitive email and phone uniqueness protections. Current writes also
trim and lowercase real email addresses.

Authoritative sources:
[`auth-service/src/app.ts`](../auth-service/src/app.ts),
[`buyers-frontend/src/components/auth/LoginScreen.tsx`](../buyers-frontend/src/components/auth/LoginScreen.tsx),
[`backend/app/modules/buyers/onboarding_router.py`](../backend/app/modules/buyers/onboarding_router.py), and
[`backend/app/migrations/versions/019_identity_normalization.py`](../backend/app/migrations/versions/019_identity_normalization.py).

## 3. Delivery failure and recovery

If SMS cannot be accepted during registration, the route returns
`503 OTP_DELIVERY_UNAVAILABLE` and attempts to remove the encrypted pending
record and OTP verification record. No user or credential has been created at
that point. Email success does not override the SMS failure.

If cleanup itself fails, the staged record is encrypted and expires after ten
minutes; a later registration attempt replaces it. Server logs and audit events
retain the failure classification without exposing the password, OTP, or full
recipient data. A phone OTP without a matching staged registration cannot
create a user.

The resend UI has a countdown, and auth-service rate limiting is enabled. These
controls reduce repeated-delivery abuse but do not replace provider-side limits
or telecom account-security controls.

## 4. Onboarding profile contract

After phone verification, `GET /api/v1/onboarding/status` returns
`profile_required` when no linked portal profile exists. The portal submits
`POST /api/v1/onboarding/profile` once with just the current language after
verification. A pending promotion privacy choice is resolved first. A confirmed
creation followed by a failed refresh retries the read. Existing profiles
remain authoritative. Only active accounts in normal sessions coordinate app updates through the API. Pending and restricted buyers can still update the local app without polling protected endpoints. The pending state confirms registration without claiming the delivery profile is complete. It has no purchase privileges. If a promoted image cannot load, a localized placeholder keeps the product context and approval check available.

| Field                 | API requirement | Behavior                                                     |
| --------------------- | --------------- | ------------------------------------------------------------ |
| `business_name`       | Optional        | Trimmed when supplied, maximum 160 characters                |
| `contact_name`        | Optional        | Trimmed when supplied, maximum 120 characters                |
| `district`            | Optional        | Must be one of the recognized Sri Lankan districts           |
| `city`                | Optional        | Must belong to the supplied district                         |
| `province`            | Optional        | Inferred from district when omitted; validated when supplied |
| `street_address`      | Optional        | Trimmed when supplied, maximum 255 characters                |
| `business_type`       | Optional        | Maximum 80 characters                                        |
| `language_preference` | Optional        | `en`, `ta`, or `si`; defaults to `en`                        |

The API creates the profile with `pending_approval`. Existing profiles are not
overwritten by a repeat onboarding request.

Business approval is a separate Buyers-module lifecycle decision. It may move a
phone-verified profile to `active` while email remains unverified; the
approval path never calls the internal `verify-email` action. Rejected,
suspended, and disabled screens receive the current `status_reason` and
`status_changed_at`. Real transitions enqueue localized notification/email/SMS
durably, and synthetic phone identities are never used as email recipients.

The service worker lets the server validate `/p/{revision}` share cards on repeat visits. Only the canonical storefront destination is used for shopping and subsequent navigation.

A referral retains one positive, safe integer `product` in the tab URL across
login, password reset and reload. An interrupted verification may need a new code.
No OTP, password or arbitrary redirect target is persisted for this purpose.
A pending buyer may see a limited preview of an eligible promoted product.
After approval a fresh status read opens the product under current pricing
permissions. Unavailable products have a safe way back to the catalog.
A new order requires a complete recipient and delivery address. The order
snapshot survives profile edits. Saving the new details to the profile requires
the buyer's explicit choice. The buyer can leave business information blank.

Authoritative sources:
[`backend/app/modules/buyers/user_schemas.py`](../backend/app/modules/buyers/user_schemas.py),
[`backend/app/modules/buyers/onboarding_router.py`](../backend/app/modules/buyers/onboarding_router.py),
[`backend/app/modules/buyers/locations.py`](../backend/app/modules/buyers/locations.py), and
[`buyers-frontend/src/components/auth/ProfileSetupScreen.tsx`](../buyers-frontend/src/components/auth/ProfileSetupScreen.tsx).

## 5. Edge-case matrix

| ID  | Scenario                                                              | Current behavior                                                                                                                        | Classification              |
| --- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| R1  | National, `+94`, `94`, or `0094` mobile input with common separators  | Shared normalization produces canonical `+94…` when the number and operator prefix are valid                                            | Handled                     |
| R2  | Malformed, unsupported, landline, short, or foreign number            | Registration returns `422 INVALID_REGISTRATION`                                                                                         | Handled                     |
| R3  | Existing phone with different registration details                    | Returns `409 ACCOUNT_ALREADY_EXISTS`; no overwrite or silent login                                                                      | Handled                     |
| R4  | Existing email with different case                                    | Email is lowercased and compared case-insensitively; returns the same conflict                                                          | Handled                     |
| R5  | Two concurrent registrations for the same identity                    | One current phone challenge can be consumed; final phone/email uniqueness checks reject conflicts without changing existing credentials | Handled                     |
| R6  | New registration omits email                                          | Proceed with SMS verification only. No contact email is inferred                                                                        | Handled                     |
| R7  | SMS fails but the email copy succeeds                                 | Registration fails and cleanup removes pending stage/challenge because SMS is mandatory                                                 | Handled                     |
| R8  | Email OTP copy or verification-link delivery fails after SMS succeeds | Phone registration continues; optional OTP email is supplemental and the verification link is requested after phone proof               | Handled with channel caveat |
| R9  | Wrong OTP repeatedly submitted                                        | Three-attempt phone OTP limit and five-minute expiry apply                                                                              | Handled                     |
| R10 | Verified phone but onboarding abandoned                               | Status returns `profile_required` on the next authenticated visit                                                                       | Handled                     |
| R11 | Client forges phone/email in profile data                             | Profile identity is derived from JWT claims, not those client fields                                                                    | Handled                     |
| R12 | Two onboarding submissions race                                       | Unique collision is rolled back and the same identity's existing profile is returned                                                    | Handled                     |
| R13 | Province conflicts with district                                      | Profile request returns `422`                                                                                                           | Handled                     |
| R14 | City does not belong to district                                      | Profile request returns `422`                                                                                                           | Handled                     |
| R15 | Phone number is later recycled by the telecom provider                | OTP-to-SIM treats the current SIM holder as the phone owner; stronger identity proof requires an external eKYC policy                   | Accepted domain limitation  |
| R16 | Admin approves a phone-verified Buyer whose real email is unverified  | Business status becomes `active`; email remains unverified until the explicit email-verification flow succeeds                          | Handled                     |
| R17 | Restrictive Buyer transition while auth service is unavailable        | Portal status commits and blocks APIs; session-revocation failure is logged for defense-in-depth follow-up                              | Handled                     |

## 6. Related authentication policies

- Buyer OTP: six digits, five-minute expiry, three allowed attempts.
- Admin portal gate: email OTP; the JWT exposes the compatibility state as
  `mfa: true` and FastAPI retains `ADMIN_MFA_REQUIRED` as the failure code.
- Super Admin: email OTP elevation is bound to the session and remains valid for
  seven days from verification while the session and live role/status checks
  remain valid. A separate authenticator-code prompt is not the current portal
  gate.
- Protected FastAPI routes recheck the linked portal profile's live account
  status. A valid JWT alone does not authorize a suspended, disabled, or pending
  buyer.

Authoritative sources:
[`backend/app/platform/auth/access.py`](../backend/app/platform/auth/access.py),
[`auth-service/src/auth-factory.ts`](../auth-service/src/auth-factory.ts), and
[`auth-service/src/app.ts`](../auth-service/src/app.ts).

## 7. Test and evidence boundaries

Focused source coverage exists in:

- [`auth-service/test/buyer-auth.integration.test.ts`](../auth-service/test/buyer-auth.integration.test.ts)
  for registration, duplicate identities, delivery failures, OTP attempts, email behavior, and
  Super Admin seven-day claims;
- [`auth-service/test/phone.test.ts`](../auth-service/test/phone.test.ts) for phone normalization;
- [`buyers-frontend/src/test/LoginScreen.test.tsx`](../buyers-frontend/src/test/LoginScreen.test.tsx) for duplicate-registration and explicit sign-in behavior;
- [`backend/tests/test_onboarding_rules.py`](../backend/tests/test_onboarding_rules.py) and PostgreSQL integration tests for onboarding identity and persistence behavior.

Test presence is not proof of a current run. Self-hosted CI and local release
gates have different scopes: the repository's self-hosted `CI` workflow covers
its configured unit/typecheck, documentation/API-contract, build, and Compose
checks plus the `@navigation` Playwright regression suite, while
PostgreSQL integration, coverage, blocking E2E, and aggregate
`pnpm run test:ci` results
require current local or separately recorded evidence. Real SMS/email delivery
and production database behavior require live verification.
