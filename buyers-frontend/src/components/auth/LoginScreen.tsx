import { useState } from "react";
import { BrandLogo, LanguageSwitcher, PasswordField, useLanguage } from "@alphatrade/shared";
import { authClient, useAuth } from "@alphatrade/shared/auth";

type Mode = "login" | "register" | "forgot";

export default function LoginScreen() {
  const { t } = useLanguage();
  const { login, loading } = useAuth();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  // Tracks register + forgot-password API calls. Login uses `loading` from useAuth.
  const [submitting, setSubmitting] = useState(false);
  const busy = loading || submitting;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setMessage("");
    try {
      if (mode === "login") {
        await login(email, password);
        return;
      }
      setSubmitting(true);
      if (mode === "register") {
        const result = await authClient.signUp.email({ name, email: email.trim().toLowerCase(), password, callbackURL: window.location.origin });
        if (result.error) throw new Error(result.error.message || "Unable to create account");
        setMessage(t("checkEmailVerifyNotice"));
      } else {
        const result = await authClient.requestPasswordReset({ email: email.trim().toLowerCase(), redirectTo: `${window.location.origin}/reset-password` });
        if (result.error) throw new Error(result.error.message || "Unable to request password reset");
        setMessage(t("passwordResetSentNotice"));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setSubmitting(false);
    }
  }

  const title = mode === "login" ? t("welcomeBack") : mode === "register" ? t("createBuyerAccount") : t("resetYourPassword");
  const submitLabel =
    busy
      ? mode === "login" ? t("signingIn") : mode === "register" ? t("creatingAccount") : t("sendingLink")
      : mode === "login" ? t("signInToPortal") : mode === "register" ? t("createAccount") : t("sendResetLink");
  return (
    <main className="loginPage">
      <section className="loginPanel">
        <div className="loginBox">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
            <a className="brand loginBrandCol" href="#" aria-label="ALPHA TRADE CENTRE" style={{ marginBottom: 0 }}>
              <BrandLogo variant="white" />
            </a>
            <LanguageSwitcher />
          </div>
          <span className="dashEyebrow">{t("securePortal")}</span>
          <h2>{title}</h2>
          <p>{mode === "login" ? t("signInDesc") : mode === "register" ? t("verifyEmailDesc") : t("resetEmailDesc")}</p>
          <form onSubmit={submit} aria-busy={busy}>
            {mode === "register" && <label>{t("contactName")}<div className="loginInput"><input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" disabled={busy} /></div></label>}
            <label>{t("businessEmail")}<div className="loginInput"><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" disabled={busy} /></div></label>
            {mode !== "forgot" && <label>{t("password")}<PasswordField required minLength={12} name="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} disabled={busy} /></label>}
            {error && <div className="loginError" role="alert">{error}</div>}
            {message && <div className="loginMessage" role="status">{message}</div>}
            <button className="loginSubmit" type="submit" disabled={busy}>
              {busy && <svg className="loginSpinner" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" /><path d="M22 12a10 10 0 0 1-10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>}
              {submitLabel}
            </button>
          </form>
          <div className="authLinks">
            {mode === "login" && <><button type="button" onClick={() => setMode("forgot")} disabled={busy}>{t("forgotPassword")}</button><button type="button" onClick={() => setMode("register")} disabled={busy}>{t("createBuyerAccount")}</button></>}
            {mode !== "login" && <button type="button" onClick={() => setMode("login")} disabled={busy}>{t("backToSignIn")}</button>}
          </div>
        </div>
      </section>
    </main>
  );
}

