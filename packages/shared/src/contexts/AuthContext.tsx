import { hasLogoutIntent, setLogoutIntent, clearLogoutIntent } from "../auth/logout-intent";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { User } from "../types";
import { getMe, getOnboardingStatus } from "../api/auth";
import { RequestError } from "../api/client";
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
  clearEstablishedAccessTokenPrincipal,
  establishAccessTokenPrincipal,
  getAccessToken,
  getAccessTokenClaims,
  isAccessTokenPrincipalTransitionPending,
  resetAccessTokenPrincipalState,
  setAccessToken,
  subscribeToAccessTokenPrincipalChange,
} from "../auth/token-manager";
import { resetSessionQueryCache } from "../query/session-cache";
import { endSupportSession, isSupportSession } from "../auth/support-session";
import { clearPendingNotificationIntent } from "../auth/notification-intent";

type AuthContextType = {
  user: User | null;
  loading: boolean;
  authReadState: "ready" | "unavailable" | "denied";
  mfaEnabled: boolean;
  twoFactorRequired: boolean;
  login: (email: string, password: string) => Promise<void>;
  verifyTwoFactor: (code: string) => Promise<void>;
  logout: () => Promise<void>;
  logoutUnconfirmed: boolean;
  refreshUser: (options?: { requireSession?: boolean }) => Promise<void>;
  requestSuperAdminOtp: () => Promise<{ expiresIn: number; resendAfterSeconds: number }>;
  verifySuperAdminOtp: (code: string) => Promise<void>;
  requestAdminOtp: () => Promise<{ expiresIn: number; resendAfterSeconds: number }>;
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
  const identityReadGeneration = useRef(0);
  const [logoutUnconfirmed, setLogoutUnconfirmed] = useState(hasLogoutIntent);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authReadState, setAuthReadState] = useState<"ready" | "unavailable" | "denied">("ready");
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

  const resetSessionState = useCallback(
    async (expectedReadGeneration?: number) => {
      sessionGeneration.current += 1;
      const resetGeneration = sessionGeneration.current;
      await resetSessionQueryCache(queryClient);
      if (
        resetGeneration !== sessionGeneration.current ||
        (expectedReadGeneration !== undefined &&
          expectedReadGeneration !== identityReadGeneration.current)
      )
        return false;
      clearAccessToken();
      resetAccessTokenPrincipalState();
      setUser(null);
      setMfaEnabled(false);
      setTwoFactorRequired(false);
      setAuthReadState("ready");
      return true;
    },
    [queryClient],
  );

  const resetQueriesForIdentityChange = useCallback(async () => {
    sessionGeneration.current += 1;
    await resetSessionQueryCache(queryClient);
  }, [queryClient]);

  const refreshUser = useCallback(
    async ({ requireSession = false }: { requireSession?: boolean } = {}) => {
      if (hasLogoutIntent() && !isSupportSession()) {
        await resetSessionState();
        return;
      }
      const requestGeneration = sessionGeneration.current;
      const readGeneration = ++identityReadGeneration.current;
      const isCurrentRead = () =>
        requestGeneration === sessionGeneration.current &&
        readGeneration === identityReadGeneration.current;
      const failSessionEstablishment = async (
        reason: SessionEstablishmentReason,
      ): Promise<void> => {
        if (!isCurrentRead()) return;
        const reset = await resetSessionState(readGeneration);
        if (!reset) return;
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

      const failAuthRead = async (error: unknown): Promise<void> => {
        if (!isCurrentRead()) return;
        const metadata = getLastAuthResponseMetadata();
        const errorStatus =
          error instanceof RequestError
            ? error.status
            : typeof error === "object" && error !== null && "status" in error
              ? Number((error as { status?: unknown }).status)
              : metadata?.status;
        if (errorStatus === 401) {
          const reset = await resetSessionState(readGeneration);
          if (!reset) return;
          if (requireSession) throw new SessionEstablishmentError("session-read-failed");
          return;
        }
        if (requireSession) {
          const reset = await resetSessionState(readGeneration);
          if (!reset) return;
          throw new SessionEstablishmentError("session-read-failed");
        }
        const failureGeneration = ++sessionGeneration.current;
        await resetSessionQueryCache(queryClient);
        if (
          failureGeneration !== sessionGeneration.current ||
          readGeneration !== identityReadGeneration.current
        )
          return;
        clearAccessToken();
        setUser(null);
        setMfaEnabled(false);
        setTwoFactorRequired(false);
        setAuthReadState(
          errorStatus === 403 ||
            (errorStatus !== undefined && errorStatus >= 400 && errorStatus < 500)
            ? "denied"
            : "unavailable",
        );
      };

      // Avoid probing the JWT endpoint before Better Auth has established a
      // session. During first-factor and MFA challenge screens, /token is
      // expected to return 401 and should not create a misleading console error.
      if (isSupportSession()) {
        try {
          const currentUser = await getMe();
          if (!isCurrentRead()) return;
          setUser(currentUser);
          void queryClient.invalidateQueries({ queryKey: ["effective-access"] });
          setMfaEnabled(getAccessTokenClaims().mfa === true);
          setAuthReadState("ready");
        } catch (error) {
          await failAuthRead(error);
        }
        return;
      }
      let session: Awaited<ReturnType<typeof authClient.getSession>>;
      try {
        session = await authClient.getSession();
      } catch (error) {
        await failAuthRead(error);
        return;
      }
      if (!isCurrentRead()) return;
      if (session.error) {
        await failAuthRead(session.error);
        return;
      }
      if (!session.data?.user) {
        await failSessionEstablishment("missing-session");
        return;
      }
      let token: string | null;
      const allowPrincipalTransition = isAccessTokenPrincipalTransitionPending();
      try {
        token = await getAccessToken(true, allowPrincipalTransition);
      } catch (error) {
        await failAuthRead(error);
        return;
      }
      if (!isCurrentRead()) return;
      if (!token) {
        const tokenStatus = getLastAuthResponseMetadata()?.status;
        if (tokenStatus !== undefined && tokenStatus !== 401) {
          await failAuthRead({ status: tokenStatus });
          return;
        }
        await failSessionEstablishment("missing-token");
        return;
      }
      try {
        const currentUser = await getMe(allowPrincipalTransition);
        if (!isCurrentRead()) return;
        if (!token || !establishAccessTokenPrincipal(token)) {
          await failAuthRead(new RequestError("Unable to verify token identity", 503));
          return;
        }
        setUser(currentUser);
        void queryClient.invalidateQueries({ queryKey: ["effective-access"] });
        setAuthReadState("ready");
      } catch (error) {
        const sessionUser = session.data.user;
        const phoneNumber = sessionUser.phoneNumber;
        const missingProfile =
          error instanceof RequestError &&
          error.status === 403 &&
          error.code === "PORTAL_PROFILE_REQUIRED";
        if (
          missingProfile &&
          sessionUser.phoneNumberVerified === true &&
          typeof phoneNumber === "string" &&
          normalizeSriLankanMobile(phoneNumber)
        ) {
          let onboardingStatus: Awaited<ReturnType<typeof getOnboardingStatus>>;
          try {
            onboardingStatus = await getOnboardingStatus();
          } catch (onboardingError) {
            await failAuthRead(onboardingError);
            return;
          }
          if (!isCurrentRead()) return;
          if (
            !onboardingStatus.profile_required ||
            onboardingStatus.status !== "profile_required"
          ) {
            await failAuthRead(error);
            return;
          }
          if (!isCurrentRead()) return;
          if (!token || !establishAccessTokenPrincipal(token)) {
            await failAuthRead(new RequestError("Unable to verify token identity", 503));
            return;
          }
          setUser({
            id: 0,
            email:
              typeof sessionUser.email === "string" && !sessionUser.email.endsWith("@phone.invalid")
                ? sessionUser.email
                : null,
            name: sessionUser.name,
            business_name: "",
            contact_name: sessionUser.name,
            phone: phoneNumber,
            phone_verified: true,
            email_verified: sessionUser.emailVerified === true,
            district: null,
            business_type: null,
            role: "buyer",
            status: "profile_required",
            language_preference: "en",
          });
          setAuthReadState("ready");
          return;
        }
        await failAuthRead(error);
        return;
      }
      if (!isCurrentRead()) return;
      setMfaEnabled(getAccessTokenClaims().mfa === true);
    },
    [queryClient, resetSessionState],
  );

  const recoverChangedPrincipal = useCallback(() => {
    const transitionGeneration = ++sessionGeneration.current;
    clearPendingNotificationIntent();
    setUser(null);
    setMfaEnabled(false);
    setTwoFactorRequired(false);
    setAuthReadState("unavailable");
    void resetSessionQueryCache(queryClient)
      .then(async () => {
        if (transitionGeneration !== sessionGeneration.current) return;
        clearAccessToken();
        clearEstablishedAccessTokenPrincipal();
        await refreshUser();
      })
      .catch(() => {
        if (transitionGeneration === sessionGeneration.current) setAuthReadState("unavailable");
      });
  }, [queryClient, refreshUser]);

  useEffect(
    () => subscribeToAccessTokenPrincipalChange(recoverChangedPrincipal),
    [recoverChangedPrincipal],
  );

  useEffect(() => {
    let mounted = true;
    const initialRefresh = refreshUser();
    const readGeneration = identityReadGeneration.current;
    initialRefresh
      .catch(() => {
        if (!mounted || readGeneration !== identityReadGeneration.current) return;
        setUser(null);
        setAuthReadState("unavailable");
      })
      .finally(() => {
        if (mounted && readGeneration === identityReadGeneration.current) setLoading(false);
      });
    return () => {
      mounted = false;
      sessionGeneration.current += 1;
      identityReadGeneration.current += 1;
    };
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
      clearLogoutIntent();
      setLogoutUnconfirmed(false);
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
      try {
        await endSupportSession();
      } finally {
        await resetSessionState();
      }
      return;
    }
    setLogoutIntent();
    // Fence in-flight identity and token reads before waiting for the remote endpoint.
    await resetSessionState();
    setLogoutUnconfirmed(true);
    const logoutGeneration = sessionGeneration.current;
    try {
      const result = await authClient.signOut();
      if (logoutGeneration !== sessionGeneration.current || result?.error) return;
      clearLogoutIntent();
      setLogoutUnconfirmed(false);
    } catch {
      // Keep the non-sensitive intent marker until an explicit retry or new login.
    } finally {
      if (logoutGeneration === sessionGeneration.current) await resetSessionState();
    }
  }, [resetSessionState]);

  const requestElevation = useCallback(() => {
    return requestSuperAdminOtp();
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
  const requestAdminVerification = useCallback(() => {
    return requestAdminOtp();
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
        authReadState,
        mfaEnabled,
        twoFactorRequired,
        login,
        verifyTwoFactor,
        logout,
        logoutUnconfirmed,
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
