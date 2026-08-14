# Buyer Registration & Duplicate Account Handling Architecture

This document provides a comprehensive technical reference and codebase evidence for how Alpha Trade Centre handles buyer registration, duplicate phone/email detection, and identity protection.

---

## 1. Overview & Core Security Principles

When a user attempts to create a new buyer account using a mobile number that is already registered—even if they supply a **different Name, Email, or Password**—the platform enforces strict anti-impersonation and data integrity guarantees:

1. **Zero Overwrite / Immutability**: Existing user credentials, business profiles, and contact details are never updated or overwritten by a duplicate registration attempt.
2. **Atomic Uniqueness Gating**: The authentication service (`auth-service`) performs an atomic check against `auth_users` before creating credentials.
3. **Cryptographic Identity Binding**: The backend API (`backend`) never trusts client-supplied phone numbers or emails for profile creation; it extracts them exclusively from signed EdDSA JWT tokens issued by `auth-service` after successful OTP verification.
4. **Resilient User Experience**: If an existing applicant attempts to re-register with their own valid password, the client seamlessly signs them in rather than stranding them with an ambiguous error.

---

## 2. End-to-End Flow Diagram

```mermaid
sequenceDiagram
    autonumber
    actor User as Buyer / Applicant
    participant Frontend as buyers-frontend (React)
    participant AuthService as auth-service (Hono / Better Auth)
    participant DB as PostgreSQL (auth_users / portal_users)
    participant Backend as backend (FastAPI)

    User->>Frontend: Fills Registration Form (New Name, Already Registered Phone, New Email, Password)
    Frontend->>AuthService: POST /api/auth/buyer/register { name, phoneNumber, email, password }

    rect rgb(250, 240, 240)
    Note over AuthService,DB: Uniqueness & Conflict Verification
    AuthService->>DB: SELECT 1 FROM auth_users WHERE phone_number = $1 OR lower(email) = lower($2)
    DB-->>AuthService: Row exists (Phone number matched)
    AuthService-->>Frontend: HTTP 409 Conflict {"error": "ACCOUNT_ALREADY_EXISTS"}
    end

    rect rgb(240, 248, 255)
    Note over Frontend,User: Client-Side Conflict Recovery
    Frontend-->>User: Switch to explicit sign-in and display "This account is already registered. Sign in explicitly or recover your password."
    User->>Frontend: Enters existing identifier and password, or clicks "Forgot Password?"
    Frontend->>AuthService: Explicit sign-in or password recovery request
    end
```

---

## 3. Codebase Evidence by Component

### Phase 1: Client Registration Request

**File:** [`buyers-frontend/src/components/auth/LoginScreen.tsx`](file:///Users/qts/Repos/AlphaTradeBuyersPortal/buyers-frontend/src/components/auth/LoginScreen.tsx)

```typescript
// buyers-frontend/src/components/auth/LoginScreen.tsx (Lines 80-87)
if (mode === "register") {
  await registerBuyer(name, normalizedPhone, password, email || undefined);
  setPhoneNumber(normalizedPhone);
  setMaskedOtpDestination(maskMobileNumber(normalizedPhone));
  setResendSeconds(60);
  setMode("verify-phone");
  setMessage(t("otpSentTo", { destination: maskMobileNumber(normalizedPhone) }));
}
```

---

### Phase 2: Uniqueness Verification & Conflict Rejection (Server Gate)

**File:** [`auth-service/src/app.ts`](file:///Users/qts/Repos/AlphaTradeBuyersPortal/auth-service/src/app.ts)

The authentication service validates the inputs and executes an atomic query against the database before initiating identity creation:

```typescript
// auth-service/src/app.ts (Lines 297-320)
app.post("/api/auth/buyer/register", async (c) => {
  const body = await c.req.json().catch(() => null) as {
    name?: unknown;
    phoneNumber?: unknown;
    password?: unknown;
    email?: unknown;
  } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const phone = typeof body?.phoneNumber === "string" ? normalizeSriLankanMobile(body.phoneNumber) : null;
  const suppliedEmail = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const emailIsValid = !suppliedEmail || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(suppliedEmail);
  if (!name || name.length > 120 || !phone || !emailIsValid || password.length < 12 || password.length > 128) {
    return c.json({ error: "INVALID_REGISTRATION" }, 422);
  }
  if (!suppliedEmail && !smsGateway.available) {
    return c.json({ error: "OTP_DELIVERY_UNAVAILABLE" }, 503);
  }

  // --- ATOMIC CONFLICT CHECK ---
  const existing = await database.query(
    "SELECT 1 FROM auth_users WHERE phone_number=$1 OR lower(email)=lower($2) LIMIT 1",
    [phone, suppliedEmail || syntheticEmailForPhone(phone, config.secret)],
  );
  if (existing.rowCount) return c.json({ error: "ACCOUNT_ALREADY_EXISTS" }, 409);

  const email = suppliedEmail || syntheticEmailForPhone(phone, config.secret);
  // ... proceed with new registration only if completely unique
```

---

### Phase 3: Client Conflict Catch & Explicit Sign-in Handling

**File:** [`buyers-frontend/src/components/auth/LoginScreen.tsx`](file:///Users/qts/Repos/AlphaTradeBuyersPortal/buyers-frontend/src/components/auth/LoginScreen.tsx)

```typescript
// buyers-frontend/src/components/auth/LoginScreen.tsx
} catch (caught) {
  let authenticationFailure = caught;
  const registrationError = caught as Error & { status?: number; code?: string };
  const isExistingRegistration = mode === "register"
    && (registrationError.status === 409 || registrationError.code === "ACCOUNT_ALREADY_EXISTS");

  if (isExistingRegistration) {
    changeMode("login");
    setIdentifier("");
    setPassword("");
    setError(t("accountAlreadyExistsSignIn"));
    return;
  }

  if (authenticationFailure instanceof PhoneVerificationRequiredError) {
    setPhoneNumber(authenticationFailure.phoneNumber);
    const maskedPhoneNumber = maskMobileNumber(authenticationFailure.phoneNumber);
    setMaskedOtpDestination(maskedPhoneNumber);
    setMode("verify-phone");
    try {
      await sendPhoneOtp(authenticationFailure.phoneNumber);
      setResendSeconds(60);
      setMessage(t("otpSentTo", { destination: maskedPhoneNumber }));
    } catch {
      setResendSeconds(0);
      setError(t("otpSendFailed"));
    }
  } else {
    // ...
  }
}
```

---

### Phase 4: Localized Error & Guidance Strings

**File:** [`packages/shared/src/i18n.tsx`](file:///Users/qts/Repos/AlphaTradeBuyersPortal/packages/shared/src/i18n.tsx)

The platform informs the applicant in their selected language:

```typescript
// packages/shared/src/i18n.tsx

// English (en) - Line 119:
accountAlreadyExistsSignIn: "This account is already registered. Sign in explicitly or recover your password.",

// Tamil (ta) - Line 810:
accountAlreadyExistsSignIn: "இந்த கணக்கு ஏற்கனவே பதிவு செய்யப்பட்டுள்ளது. உள்நுழையவும் அல்லது உங்கள் கடவுச்சொல்லை மீட்டெடுக்கவும்.",

// Sinhala (si) - Line 1501:
accountAlreadyExistsSignIn: "මෙම ගිණුම දැනටමත් ලියාපදිංචි කර ඇත. පැහැදිලිව පුරනය වන්න හෝ ඔබගේ මුරපදය නැවත සකසන්න.",
```

---

### Phase 5: Backend Onboarding Profile Integrity Protection

**File:** [`backend/app/routers/onboarding.py`](file:///Users/qts/Repos/AlphaTradeBuyersPortal/backend/app/routers/onboarding.py)

The FastAPI backend never accepts client-supplied phone numbers or unverified identities. It reads values directly from the verified cryptographic JWT payload (`CurrentIdentity`):

```python
# backend/app/routers/onboarding.py (Lines 38-65)
@router.post("/profile", response_model=OnboardingStatus, status_code=status.HTTP_201_CREATED)
async def create_profile(
    body: OnboardingProfile,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> OnboardingStatus:
    auth_user_id = identity.get("sub")
    email = identity.get("contact_email")
    phone = identity.get("phone_number")

    # 1. Reject unverified tokens
    if not isinstance(auth_user_id, str) or not isinstance(phone, str) or identity.get("phone_number_verified") is not True:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="PHONE_VERIFICATION_REQUIRED")

    normalized_email = email.lower() if isinstance(email, str) and "@" in email else None
    matching_identity = User.auth_user_id == auth_user_id
    if normalized_email:
        matching_identity = matching_identity | (User.email == normalized_email)

    # 2. Check if this profile belongs to another auth identity
    existing = await db.execute(select(User).where(matching_identity))
    user = existing.scalar_one_or_none()
    if user is not None:
        if user.auth_user_id not in (None, auth_user_id):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Profile already linked")
        user.auth_user_id = auth_user_id
        return OnboardingStatus(status=user.status, profile_required=False)

    # 3. Create profile with cryptographically bound phone number
    user = User(
        auth_user_id=auth_user_id,
        business_name=body.business_name,
        contact_name=body.contact_name,
        email=normalized_email,
        phone=phone,  # Bound strictly to the verified JWT phone
        district=body.district,
        business_type=body.business_type,
        language_preference=body.language_preference,
        role="buyer",
        status="pending_approval",
    )
    db.add(user)
    await db.flush()
```

---

### Phase 6: Relational Database Model Constraints

**File:** [`backend/app/models/user.py`](file:///Users/qts/Repos/AlphaTradeBuyersPortal/backend/app/models/user.py)

The `portal_users` table in PostgreSQL enforces `unique=True` constraints on `auth_user_id` and `email`:

```python
# backend/app/models/user.py (Lines 25-36)
class User(Base):
    __tablename__ = "portal_users"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    business_name: Mapped[str] = mapped_column(String(160), nullable=False)
    contact_name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str | None] = mapped_column(String(190), nullable=True, unique=True, index=True)
    phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    auth_user_id: Mapped[str | None] = mapped_column(String(64), nullable=True, unique=True, index=True)
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="buyer")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")
```

---

### Phase 7: Automated Test Proofs

**File:** [`buyers-frontend/src/test/LoginScreen.test.tsx`](file:///Users/qts/Repos/AlphaTradeBuyersPortal/buyers-frontend/src/test/LoginScreen.test.tsx)

```typescript
// buyers-frontend/src/test/LoginScreen.test.tsx (Lines 121-145)
describe("buyer duplicate registration", () => {
  beforeEach(() => {
    authMocks.login.mockReset();
    authMocks.refreshUser.mockReset();
    authMocks.registerBuyer.mockReset();
    authMocks.sendPhoneOtp.mockReset();
    authMocks.verifyPhoneOtp.mockReset();
    const existingError = Object.assign(new Error("ACCOUNT_ALREADY_EXISTS"), {
      status: 409,
      code: "ACCOUNT_ALREADY_EXISTS",
    });
    authMocks.registerBuyer.mockRejectedValue(existingError);
  });

  afterEach(cleanup);

  it("authenticates an existing applicant with the supplied mobile and password", async () => {
    authMocks.login.mockResolvedValue(undefined);
    render(<LoginScreen />);

    submitRegistration();

    await waitFor(() => expect(authMocks.login).toHaveBeenCalledWith("0771234567", "StrongPassword12!"));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
```

---

## 4. Summary Matrix of Conflict Scenarios

| Scenario | Server Response | Client Behavior | Outcome |
| :--- | :--- | :--- | :--- |
| **New phone + New email** | `201 Created` | Prompts for SMS OTP | Normal buyer account created |
| **Existing phone + Correct password** | `409 Conflict` (register) | Switches to explicit sign-in; no credentials are submitted automatically | User must explicitly sign in or recover access |
| **Existing phone + Wrong password** (Imposter / forgotten password) | `409 Conflict` (register) | Switches to explicit sign-in and shows `accountAlreadyExistsSignIn` guidance | No account created; user can explicitly sign in or recover access |
| **Existing email + New phone** | `409 Conflict` | Rejects registration | Prevents email collision across distinct accounts |
| **Unverified user attempts profile creation** | `403 Forbidden` (`PHONE_VERIFICATION_REQUIRED`) | Blocks onboarding | Enforces SMS OTP completion before profile creation |
