import { useState } from "react";
import { authClient, useAuth } from "@alphatrade/shared/auth";
import { BrandLogo, PasswordField, useLanguage } from "@alphatrade/shared";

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
    <main className="loginPage">
      <section className="loginPanel"><div className="loginBox">
        <a className="brand loginBrandCol" href="#" aria-label="ALPHA TRADE CENTRE"><BrandLogo variant="white" /></a>
        <span className="dashEyebrow">{t("adminConsole")}</span>
        <h2>{twoFactorRequired ? "Two-factor verification" : t("welcomeBack")}</h2>
        <p>{twoFactorRequired ? "Enter the 6-digit code from Google Authenticator." : t("issuedCredentials")}</p>
        {twoFactorRequired ? (
          <form onSubmit={submitCode}>
            <label>Authenticator code<div className="loginInput"><input required inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} /></div></label>
            {error && <div className="loginError">{error}</div>}
            <button className="loginSubmit" disabled={loading}>{loading ? t("signingIn") : "Verify and continue"}</button>
          </form>
        ) : (
          <form onSubmit={submit}>
          <label>{t("businessEmail")}<div className="loginInput"><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></div></label>
          <label>{t("password")}<PasswordField required name="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
          {error && <div className="loginError">{error}</div>}
          {resetSent && <div className="loginMessage">{t("passwordResetSentNotice")}</div>}
          <button className="loginSubmit" disabled={loading}>{loading ? t("signingIn") : t("signInToPortal")}</button>
          <div className="authLinks"><button type="button" disabled={resetting || loading} onClick={() => void requestPasswordReset()}>{resetting ? t("sendingLink") : t("forgotPassword")}</button></div>
          </form>
        )}
      </div></section>
    </main>
  );
}
