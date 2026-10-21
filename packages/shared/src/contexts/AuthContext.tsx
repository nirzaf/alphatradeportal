import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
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
import { resetSessionQueryCache } from "../query/session-cache";
import { endSupportSession, isSupportSession } from "../auth/support-session";
import { clearPendingNotificationIntent } from "../auth/notification-intent";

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

function isTwoFactorRedirect(data: unknown): data is { twoFactorRedirect: true } {
  return (
    typeof data === "object" &&
    data !== null &&
    "twoFactorRedirect" in data &&
    data.twoFactorRedirect === true
  );
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const sessionGeneration = useRef(0);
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

  const resetSessionState = useCallback(async () => {
    sessionGeneration.current += 1;
    await resetSessionQueryCache(queryClient);
    clearAccessToken();
    setUser(null);
    setMfaEnabled(false);
    setTwoFactorRequired(false);
  }, [queryClient]);

  const resetQueriesForIdentityChange = useCallback(async () => {
    sessionGeneration.current += 1;
    await resetSessionQueryCache(queryClient);
  }, [queryClient]);

  const refreshUser = useCallback(
    async ({ requireSession = false }: { requireSession?: boolean } = {}) => {
      const requestGeneration = sessionGeneration.current;
      const failSessionEstablishment = async (
        reason: SessionEstablishmentReason,
      ): Promise<void> => {
        if (requestGeneration !== sessionGeneration.current) return;
        await resetSessionState();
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
      if (isSupportSession()) {
        const currentUser = await getMe();
        if (requestGeneration !== sessionGeneration.current) return;
        setUser(currentUser);
        setMfaEnabled(getAccessTokenClaims().mfa === true);
        return;
      }
      const session = await authClient.getSession();
      if (requestGeneration !== sessionGeneration.current) return;
      if (!session.data?.user) {
        await failSessionEstablishment("missing-session");
        return;
      }
      const token = await getAccessToken(true);
      if (requestGeneration !== sessionGeneration.current) return;
      if (!token) {
        await failSessionEstablishment("missing-token");
        return;
      }
      try {
        const currentUser = await getMe();
        if (requestGeneration !== sessionGeneration.current) return;
        setUser(currentUser);
      } catch {
        if (requireSession) {
          await failSessionEstablishment("session-read-failed");
          return;
        }
        const sessionUser = session.data.user;
        if (!sessionUser) throw new Error("No portal session");
        if (requestGeneration !== sessionGeneration.current) return;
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
      if (requestGeneration !== sessionGeneration.current) return;
      setMfaEnabled(getAccessTokenClaims().mfa === true);
    },
    [resetSessionState],
  );

  useEffect(() => {
    refreshUser()
      .catch(() => {
        void resetSessionState();
      })
      .finally(() => setLoading(false));
  }, [refreshUser, resetSessionState]);

  const login = useCallback(
    async (identifier: string, password: string) => {
      await resetSessionState();
      const trimmedIdentifier = identifier.trim();
      const phoneNumber = isEmailIdentifier(trimmedIdentifier)
        ? null
        : normalizeSriLankanMobile(trimmedIdentifier);
      if (!isEmailIdentifier(trimmedIdentifier) && !phoneNumber)
        throw new Error("INVALID_PHONE_NUMBER");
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
      if (isTwoFactorRedirect(result.data)) {
        setTwoFactorRequired(true);
        return;
      }
      await refreshUser({ requireSession: true });
    },
    [hydrateAccessToken, refreshUser, resetSessionState],
  );

  const verifyTwoFactor = useCallback(
    async (code: string) => {
      setLoading(true);
      try {
        const result = await authClient.twoFactor.verifyTotp({ code });
        if (result.error) throw new Error(result.error.message || "Invalid authenticator code");
        hydrateAccessToken(result.data);
        await resetSessionQueryCache(queryClient);
        setTwoFactorRequired(false);
        await refreshUser();
      } finally {
        setLoading(false);
      }
    },
    [hydrateAccessToken, queryClient, refreshUser],
  );

  const logout = useCallback(async () => {
    clearPendingNotificationIntent();
    if (isSupportSession()) {
      await endSupportSession();
      await resetSessionState();
      return;
    }
    try {
      await authClient.signOut();
    } catch {
      // Local cleanup is still authoritative if the remote session endpoint
      // is unavailable. Do not leave the user in an authenticated UI state.
    } finally {
      await resetSessionState();
    }
  }, [resetSessionState]);

  const requestElevation = useCallback(async () => {
    await requestSuperAdminOtp();
  }, []);

  const verifyElevation = useCallback(
    async (code: string) => {
      await verifySuperAdminOtp(code);
      await resetQueriesForIdentityChange();
      clearAccessToken();
      await refreshUser();
    },
    [refreshUser, resetQueriesForIdentityChange],
  );
  const requestAdminVerification = useCallback(async () => {
    await requestAdminOtp();
  }, []);
  const verifyAdminVerification = useCallback(
    async (code: string) => {
      await verifyAdminOtp(code);
      await resetQueriesForIdentityChange();
      clearAccessToken();
      await refreshUser();
    },
    [refreshUser, resetQueriesForIdentityChange],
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
