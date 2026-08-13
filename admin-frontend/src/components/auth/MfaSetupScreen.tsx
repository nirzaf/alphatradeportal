import { useState } from "react";
import QRCode from "react-qr-code";
import { AsyncButton, BrandLogo, PasswordField, useLanguage } from "@alphatrade/shared";
import { authClient, clearAccessToken, useAuth } from "@alphatrade/shared/auth";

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
      if (result.error) setError(result.error.message || "Unable to start MFA setup");
      else { setUri(result.data.totpURI); setBackupCodes(result.data.backupCodes); }
    } catch { setError("Unable to start MFA setup"); } finally { setWorking(false); }
  }

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    if (working) return;
    setError("");
    setWorking(true);
    try {
      const result = await authClient.twoFactor.verifyTotp({ code });
      if (result.error) setError(result.error.message || "Invalid authenticator code");
      else { clearAccessToken(); await refreshUser(); }
    } catch { setError("Invalid authenticator code"); } finally { setWorking(false); }
  }

  return (
    <main className="loginPage"><section className="loginPanel"><div className="loginBox">
      <a className="brand loginBrandCol" href="#" aria-label="ALPHA TRADE CENTRE"><BrandLogo variant="white" /></a>
      <span className="dashEyebrow">ADMINISTRATOR SECURITY</span>
      <h2>Set up authenticator MFA</h2>
      <p>Administrator access requires a TOTP authenticator and one-time backup codes.</p>
      {!uri ? <form onSubmit={enable}><PasswordField label={t("currentPassword")} required name="current-password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /><AsyncButton className="loginSubmit" type="submit" pending={working} pendingLabel="Generating…">Generate setup code</AsyncButton></form> : <form onSubmit={verify}>
        <p>Open Google Authenticator (or any TOTP app), scan the QR code below, then enter the six-digit code it shows.</p>
        <div style={{ background: "#fff", border: "1px solid #e4e8ef", borderRadius: 8, padding: 14, marginTop: 10, display: "flex", justifyContent: "center" }}>
          <QRCode value={uri} size={180} aria-label="Authenticator setup QR code" />
        </div>
        <div className="authLinks" style={{ marginTop: 8 }}><button type="button" onClick={() => setShowManualKey((v) => !v)}>{showManualKey ? "Hide setup key" : "Can't scan? Enter key manually"}</button></div>
        {showManualKey && manualKey && <div className="loginMessage"><b>Setup key:</b> {manualKey}</div>}
        <label>Authenticator code<div className="loginInput"><input required inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></div></label><AsyncButton className="loginSubmit" type="submit" pending={working} pendingLabel="Verifying…">Verify and continue</AsyncButton><div className="loginMessage"><b>Save these backup codes:</b><br />{backupCodes.join(" · ")}</div></form>}
      {error && <div className="loginError">{error}</div>}
      <div className="authLinks"><AsyncButton type="button" pending={working} pendingLabel="Signing out…" onClick={() => { if (working) return; setWorking(true); void logout().finally(() => setWorking(false)); }}>Sign out</AsyncButton></div>
    </div></section></main>
  );
}
