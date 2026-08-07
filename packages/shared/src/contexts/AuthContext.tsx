import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { User } from "../types";
import { getMe } from "../api/auth";
import { authClient, requestAdminOtp, requestSuperAdminOtp, verifyAdminOtp, verifySuperAdminOtp } from "../auth/auth-client";
import { clearAccessToken, getAccessToken, getAccessTokenClaims } from "../auth/token-manager";

type AuthContextType = {
  user: User | null;
  loading: boolean;
  mfaEnabled: boolean;
  twoFactorRequired: boolean;
  login: (email: string, password: string) => Promise<void>;
  verifyTwoFactor: (code: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  requestSuperAdminOtp: () => Promise<void>;
  verifySuperAdminOtp: (code: string) => Promise<void>;
  requestAdminOtp: () => Promise<void>;
  verifyAdminOtp: (code: string) => Promise<void>;
};

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);

  const refreshUser = useCallback(async () => {
    // Avoid probing the JWT endpoint before Better Auth has established a
    // session. During first-factor and MFA challenge screens, /token is
    // expected to return 401 and should not create a misleading console error.
    const session = await authClient.getSession();
    if (!session.data?.user) {
      clearAccessToken();
      setUser(null);
      setMfaEnabled(false);
      return;
    }
    const token = await getAccessToken();
    if (!token) {
      setUser(null);
      setMfaEnabled(false);
      return;
    }
    try {
      const currentUser = await getMe();
      setUser(currentUser);
    } catch {
      const sessionUser = session.data.user;
      if (!sessionUser) throw new Error("No portal session");
      setUser({
        id: 0,
        email: sessionUser.email,
        name: sessionUser.name,
        business_name: "",
        contact_name: sessionUser.name,
        phone: null,
        district: null,
        business_type: null,
        role: "buyer",
        status: "profile_required",
        language_preference: "en",
      });
    }
    setMfaEnabled(getAccessTokenClaims().mfa === true);
  }, []);

  useEffect(() => {
    refreshUser().catch(() => {
      clearAccessToken();
      setUser(null);
    }).finally(() => setLoading(false));
  }, [refreshUser]);

  const login = useCallback(async (email: string, password: string) => {
    setLoading(true);
    try {
      const result = await authClient.signIn.email({ email: email.trim().toLowerCase(), password });
      if (result.error) throw new Error(result.error.message || "Sign-in failed");
      // Accounts with MFA enabled get a pending-verification response instead
      // of a session; the authenticator code completes sign-in via verifyTotp.
      if (result.data?.twoFactorRedirect) {
        setTwoFactorRequired(true);
        return;
      }
      clearAccessToken();
      await refreshUser();
    } finally {
      setLoading(false);
    }
  }, [refreshUser]);

  const verifyTwoFactor = useCallback(async (code: string) => {
    setLoading(true);
    try {
      const result = await authClient.twoFactor.verifyTotp({ code });
      if (result.error) throw new Error(result.error.message || "Invalid authenticator code");
      setTwoFactorRequired(false);
      clearAccessToken();
      await refreshUser();
    } finally {
      setLoading(false);
    }
  }, [refreshUser]);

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

  const verifyElevation = useCallback(async (code: string) => {
    await verifySuperAdminOtp(code);
    clearAccessToken();
    await refreshUser();
  }, [refreshUser]);
  const requestAdminVerification = useCallback(async () => { await requestAdminOtp(); }, []);
  const verifyAdminVerification = useCallback(async (code: string) => {
    await verifyAdminOtp(code);
    clearAccessToken();
    await refreshUser();
  }, [refreshUser]);

  return (
    <AuthContext.Provider value={{ user, loading, mfaEnabled, twoFactorRequired, login, verifyTwoFactor, logout, refreshUser, requestSuperAdminOtp: requestElevation, verifySuperAdminOtp: verifyElevation, requestAdminOtp: requestAdminVerification, verifyAdminOtp: verifyAdminVerification }}>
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
