import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { User } from "../types";
import { getMe } from "../api/auth";
import { API_BASE_URL } from "../api/base-url";
import {
  authClient,
  getLastAuthResponseMetadata,
  requestAdminOtp,
  requestSuperAdminOtp,
  verifyAdminOtp,
  verifySuperAdminOtp,
} from "../auth/auth-client";
import { isEmailIdentifier, normalizeSriLankanMobile } from "../auth/phone";
import {
  clearAccessToken,
  getAccessToken,
  getAccessTokenClaims,
  setAccessToken,
} from "../auth/token-manager";

type AuthContextType = {
  user: User | null;
  loading: boolean;
  mfaEnabled: boolean;
  twoFactorRequired: boolean;
  login: (email: string, password: string) => Promise<void>;
  verifyTwoFactor: (code: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: (options?: { requireSession?: boolean }) => Promise<void>;
  requestSuperAdminOtp: () => Promise<void>;
  verifySuperAdminOtp: (code: string) => Promise<void>;
  requestAdminOtp: () => Promise<void>;
  verifyAdminOtp: (code: string) => Promise<void>;
};

export class PhoneVerificationRequiredError extends Error {
  readonly phoneNumber: string;

  constructor(phoneNumber: string) {
    super("PHONE_NUMBER_NOT_VERIFIED");
    this.name = "PhoneVerificationRequiredError";
    this.phoneNumber = phoneNumber;
  }
}

export type SessionEstablishmentReason =
  "missing-session" | "missing-token" | "session-read-failed";

export class SessionEstablishmentError extends Error {
  readonly reason: SessionEstablishmentReason;

  constructor(reason: SessionEstablishmentReason) {
    super("SESSION_ESTABLISHMENT_FAILED");
    this.name = "SessionEstablishmentError";
    this.reason = reason;
  }
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);

  const hydrateAccessToken = useCallback((payload: unknown) => {
    if (!payload || typeof payload !== "object") return;
    const directToken = (payload as { token?: unknown }).token;
    if (typeof directToken === "string" && directToken.split(".").length === 3) {
      setAccessToken(directToken);
      return;
    }
    const session = (payload as { session?: { token?: unknown } }).session;
    if (session && typeof session.token === "string" && session.token.split(".").length === 3) {
      setAccessToken(session.token);
    }
  }, []);

  const refreshUser = useCallback(
    async ({ requireSession = false }: { requireSession?: boolean } = {}) => {
      const failSessionEstablishment = (reason: SessionEstablishmentReason): void => {
        clearAccessToken();
        setUser(null);
        setMfaEnabled(false);
        if (requireSession) {
          const metadata = getLastAuthResponseMetadata();
          console.warn(
            JSON.stringify({
              action: "auth.session.establishment_failed",
              reason,
              api_host: (() => {
                try {
                  return new URL(API_BASE_URL, window.location.origin).host;
                } catch {
                  return "unknown";
                }
              })(),
              path: metadata?.path ?? "/api/auth/get-session",
              status: metadata?.status ?? null,
              correlation_id: metadata?.correlationId ?? null,
            }),
          );
          throw new SessionEstablishmentError(reason);
        }
        return;
      };

      // Avoid probing the JWT endpoint before Better Auth has established a
      // session. During first-factor and MFA challenge screens, /token is
      // expected to return 401 and should not create a misleading console error.
      const session = await authClient.getSession();
      if (!session.data?.user) {
        failSessionEstablishment("missing-session");
        return;
      }
      const token = await getAccessToken(true);
      if (!token) {
        failSessionEstablishment("missing-token");
        return;
      }
      try {
        const currentUser = await getMe();
        setUser(currentUser);
      } catch {
        if (requireSession) failSessionEstablishment("session-read-failed");
        const sessionUser = session.data.user;
        if (!sessionUser) throw new Error("No portal session");
        setUser({
          id: 0,
          email: sessionUser.email?.endsWith("@phone.invalid") ? null : sessionUser.email,
          name: sessionUser.name,
          business_name: "",
          contact_name: sessionUser.name,
          phone: sessionUser.phoneNumber ?? null,
          phone_verified: sessionUser.phoneNumberVerified === true,
          email_verified: sessionUser.emailVerified === true,
          district: null,
          business_type: null,
          role: "buyer",
          status:
            sessionUser.phoneNumberVerified === true
              ? "profile_required"
              : "phone_verification_required",
          language_preference: "en",
        });
      }
      setMfaEnabled(getAccessTokenClaims().mfa === true);
    },
    [],
  );

  useEffect(() => {
    refreshUser()
      .catch(() => {
        clearAccessToken();
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, [refreshUser]);

  const login = useCallback(
    async (identifier: string, password: string) => {
      const trimmedIdentifier = identifier.trim();
      const phoneNumber = isEmailIdentifier(trimmedIdentifier)
        ? null
        : normalizeSriLankanMobile(trimmedIdentifier);
      if (!isEmailIdentifier(trimmedIdentifier) && !phoneNumber)
        throw new Error("INVALID_PHONE_NUMBER");
      clearAccessToken();
      const result = phoneNumber
        ? await authClient.signIn.phoneNumber({ phoneNumber, password })
        : await authClient.signIn.email({ email: trimmedIdentifier.toLowerCase(), password });
      if (result.error) {
        const code = result.error.code || result.error.message;
        if (phoneNumber && String(code).includes("PHONE_NUMBER_NOT_VERIFIED")) {
          throw new PhoneVerificationRequiredError(phoneNumber);
        }
        throw new Error(result.error.message || "Sign-in failed");
      }
      hydrateAccessToken(result.data);
      // Accounts with MFA enabled get a pending-verification response instead
      // of a session; the authenticator code completes sign-in via verifyTotp.
      if (result.data?.twoFactorRedirect) {
        setTwoFactorRequired(true);
        return;
      }
      await refreshUser({ requireSession: true });
    },
    [refreshUser],
  );

  const verifyTwoFactor = useCallback(
    async (code: string) => {
      setLoading(true);
      try {
        const result = await authClient.twoFactor.verifyTotp({ code });
        if (result.error) throw new Error(result.error.message || "Invalid authenticator code");
        hydrateAccessToken(result.data);
        setTwoFactorRequired(false);
        await refreshUser();
      } finally {
        setLoading(false);
      }
    },
    [refreshUser],
  );

  const logout = useCallback(async () => {
    await authClient.signOut().catch(() => undefined);
    clearAccessToken();
    setUser(null);
    setMfaEnabled(false);
    setTwoFactorRequired(false);
  }, []);

  const requestElevation = useCallback(async () => {
    await requestSuperAdminOtp();
  }, []);

  const verifyElevation = useCallback(
    async (code: string) => {
      await verifySuperAdminOtp(code);
      clearAccessToken();
      await refreshUser();
    },
    [refreshUser],
  );
  const requestAdminVerification = useCallback(async () => {
    await requestAdminOtp();
  }, []);
  const verifyAdminVerification = useCallback(
    async (code: string) => {
      await verifyAdminOtp(code);
      clearAccessToken();
      await refreshUser();
    },
    [refreshUser],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        mfaEnabled,
        twoFactorRequired,
        login,
        verifyTwoFactor,
        logout,
        refreshUser,
        requestSuperAdminOtp: requestElevation,
        verifySuperAdminOtp: verifyElevation,
        requestAdminOtp: requestAdminVerification,
        verifyAdminOtp: verifyAdminVerification,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

export function useOptionalAuth() {
  return useContext(AuthContext);
}
