import { useState } from "react";
import QRCode from "react-qr-code";
import { AsyncButton, PasswordField, useLanguage } from "@alphatrade/shared";
import { authClient, clearAccessToken, useAuth } from "@alphatrade/shared/auth";
import AdminAuthShell from "./AdminAuthShell";

export default function MfaSetupScreen() {
  const { t } = useLanguage();
  const { refreshUser, logout } = useAuth();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [uri, setUri] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [showManualKey, setShowManualKey] = useState(false);
  const [working, setWorking] = useState(false);

  // Google Authenticator manual entry accepts only the base32 secret,
  // not the full otpauth:// URI, so extract it for the fallback display.
  const manualKey = (() => {
    try { return new URL(uri).searchParams.get("secret") ?? ""; } catch { return ""; }
  })();

  async function enable(event: React.FormEvent) {
    event.preventDefault();
    if (working) return;
    setError("");
    setWorking(true);
    try {
      const result = await authClient.twoFactor.enable({ password, issuer: "ALPHA TRADE CENTRE" });
      if (result.error) setError(result.error.message || t("mfaSetupFailed"));
      else { setUri(result.data.totpURI); setBackupCodes(result.data.backupCodes); }
    } catch { setError(t("mfaSetupFailed")); } finally { setWorking(false); }
  }

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    if (working) return;
    setError("");
    setWorking(true);
    try {
      const result = await authClient.twoFactor.verifyTotp({ code });
      if (result.error) setError(result.error.message || t("invalidAuthenticatorCode"));
      else { clearAccessToken(); await refreshUser(); }
    } catch { setError(t("invalidAuthenticatorCode")); } finally { setWorking(false); }
  }

  return (
    <AdminAuthShell eyebrow={t("mfaSetupEyebrow")} title={t("mfaSetupTitle")} description={t("mfaSetupDesc")} footer={<AsyncButton className="authFooterAction" type="button" pending={working} pendingLabel={t("signingOut")} onClick={() => { if (working) return; setWorking(true); void logout().finally(() => setWorking(false)); }}>{t("signOut")}</AsyncButton>}>
      {!uri ? <form className="adminAuthForm" onSubmit={enable}>
        <PasswordField id="admin-mfa-current-password" label={t("currentPassword")} required name="current-password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <AsyncButton className="loginSubmit" type="submit" pending={working} pendingLabel={t("generatingSetupCode")}>{t("generateSetupCode")}</AsyncButton>
      </form> : <form className="adminAuthForm" onSubmit={verify}>
        <p className="adminAuthFormHint">{t("mfaScanDesc")}</p>
        <div className="mfaQrCode"><QRCode value={uri} size={180} aria-label={t("mfaQrLabel")} /></div>
        <div className="authLinks"><button className="authLinkButton" type="button" onClick={() => setShowManualKey((v) => !v)}>{showManualKey ? t("hideSetupKey") : t("manualSetupKey")}</button></div>
        {showManualKey && manualKey && <div className="loginMessage"><b>{t("setupKey")}:</b> {manualKey}</div>}
        <div className="adminAuthField">
          <label htmlFor="admin-mfa-code">{t("authenticatorCode")}</label>
          <div className="loginInput"><input id="admin-mfa-code" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></div>
        </div>
        <AsyncButton className="loginSubmit" type="submit" pending={working} pendingLabel={t("verifyingCode")}>{t("verifyAndContinue")}</AsyncButton>
        <div className="loginMessage"><b>{t("saveBackupCodes")}:</b><br />{backupCodes.join(" · ")}</div>
      </form>}
      {error && <div className="loginError" role="alert">{error}</div>}
    </AdminAuthShell>
  );
}
