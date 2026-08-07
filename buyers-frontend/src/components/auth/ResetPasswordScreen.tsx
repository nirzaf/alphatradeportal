import { useState } from "react";
import { authClient } from "@alphatrade/shared/auth";
import { AsyncButton, BrandLogo, LanguageSwitcher, PasswordField, useLanguage } from "@alphatrade/shared";

export default function ResetPasswordScreen() {
  const { t } = useLanguage();
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (!token) return setError(t("resetLinkMissingToken"));
    if (password !== confirmation) return setError(t("passwordsDoNotMatch"));
    setSaving(true);
    try {
      const result = await authClient.resetPassword({ newPassword: password, token });
      if (result.error) setError(result.error.message || t("resetLinkInvalid"));
      else setMessage(t("passwordChangedSuccess"));
    } catch { setError(t("resetLinkInvalid")); }
    finally { setSaving(false); }
  }

  return (
    <main className="loginPage">
      <section className="loginPanel">
        <div className="loginBox">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
            <a className="brand loginBrandCol" href="/" aria-label="ALPHA TRADE CENTRE" style={{ marginBottom: 0 }}>
              <BrandLogo variant="white" />
            </a>
            <LanguageSwitcher />
          </div>
          <span className="dashEyebrow">{t("passwordRecovery")}</span>
          <h2>{t("chooseNewPassword")}</h2>
          <p>{t("chooseNewPasswordDesc")}</p>
          <form onSubmit={submit}>
            <label>{t("newPassword")}<PasswordField required minLength={12} name="new-password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
            <label>{t("confirmPassword")}<PasswordField required minLength={12} name="confirm-password" autoComplete="new-password" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} /></label>
            {error && <div className="loginError">{error}</div>}
            {message && <div className="loginMessage">{message}</div>}
            <AsyncButton className="loginSubmit" type="submit" pending={saving} pendingLabel={t("saving")}>{t("updatePassword")}</AsyncButton>
          </form>
          <div className="authLinks"><button type="button" onClick={() => { window.location.href = "/"; }}>{t("backToSignIn")}</button></div>
        </div>
      </section>
    </main>
  );
}
