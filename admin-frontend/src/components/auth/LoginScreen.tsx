import { useState } from "react";
import { authClient, useAuth } from "@alphatrade/shared/auth";
import { AsyncButton, PasswordField, useLanguage } from "@alphatrade/shared";
import AdminAuthShell from "./AdminAuthShell";

export default function LoginScreen() {
  const { t } = useLanguage();
  const { login, verifyTwoFactor, twoFactorRequired, loading } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [resetSent, setResetSent] = useState(false);
  const [resetting, setResetting] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await login(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("invalidCredentials"));
    }
  }

  async function submitCode(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await verifyTwoFactor(code.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : t("invalidCredentials"));
    }
  }

  async function requestPasswordReset() {
    if (resetting) return;
    setError("");
    if (!email.trim()) return setError(t("businessEmail"));
    setResetting(true);
    try {
      const result = await authClient.requestPasswordReset({ email: email.trim().toLowerCase(), redirectTo: `${window.location.origin}/reset-password` });
      if (result.error) setError(result.error.message || t("otpSendFailed"));
      else setResetSent(true);
    } catch { setError(t("otpSendFailed")); }
    finally { setResetting(false); }
  }

  return (
    <AdminAuthShell
      eyebrow={twoFactorRequired ? t("adminMfaEyebrow") : t("adminSignInEyebrow")}
      title={twoFactorRequired ? t("adminMfaTitle") : t("welcomeBack")}
      description={twoFactorRequired ? t("adminMfaDesc") : t("issuedCredentials")}
    >
      {twoFactorRequired ? (
        <form className="adminAuthForm" onSubmit={submitCode}>
          <div className="adminAuthField">
            <label htmlFor="admin-two-factor-code">{t("authenticatorCode")}</label>
            <div className="loginInput"><input id="admin-two-factor-code" required inputMode="numeric" autoComplete="one-time-code" autoFocus pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></div>
          </div>
          {error && <div className="loginError" role="alert">{error}</div>}
          <AsyncButton className="loginSubmit" type="submit" pending={loading} pendingLabel={t("verifyingCode")}>{t("verifyAndContinue")}</AsyncButton>
        </form>
      ) : (
        <form className="adminAuthForm" onSubmit={submit}>
          <div className="adminAuthField">
            <label htmlFor="admin-email">{t("businessEmail")}</label>
            <div className="loginInput"><input id="admin-email" required type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></div>
          </div>
          <PasswordField id="admin-password" label={t("password")} required name="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          {error && <div className="loginError" role="alert">{error}</div>}
          {resetSent && <div className="loginMessage" role="status">{t("passwordResetSentNotice")}</div>}
          <AsyncButton className="loginSubmit" type="submit" pending={loading} pendingLabel={t("signingIn")}>{t("signInToPortal")}</AsyncButton>
          <div className="authLinks"><button className="authLinkButton" type="button" disabled={resetting || loading} onClick={() => void requestPasswordReset()}>{resetting ? t("sendingLink") : t("forgotPassword")}</button></div>
        </form>
      )}
    </AdminAuthShell>
  );
}
