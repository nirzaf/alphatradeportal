import { useState } from "react";
import { authClient } from "@/auth/auth-client";
import { useAuth } from "@/contexts/AuthContext";
import { clearAccessToken } from "@/auth/token-manager";

export default function MfaSetupScreen() {
  const { refreshUser, logout } = useAuth();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [uri, setUri] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [error, setError] = useState("");

  async function enable(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    const result = await authClient.twoFactor.enable({ password, issuer: "Alpha Trade Center" });
    if (result.error) setError(result.error.message || "Unable to start MFA setup");
    else { setUri(result.data.totpURI); setBackupCodes(result.data.backupCodes); }
  }

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    const result = await authClient.twoFactor.verifyTotp({ code });
    if (result.error) setError(result.error.message || "Invalid authenticator code");
    else { clearAccessToken(); await refreshUser(); }
  }

  return (
    <main className="loginPage"><section className="loginPanel"><div className="loginBox">
      <span className="dashEyebrow">ADMINISTRATOR SECURITY</span>
      <h2>Set up authenticator MFA</h2>
      <p>Administrator access requires a TOTP authenticator and one-time backup codes.</p>
      {!uri ? <form onSubmit={enable}><label>Current password<div className="loginInput"><input required type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></div></label><button className="loginSubmit">Generate setup code</button></form> : <form onSubmit={verify}><p>Scan this URI in your authenticator app, then enter the six-digit code.</p><div className="loginMessage">{uri}</div><label>Authenticator code<div className="loginInput"><input required inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} /></div></label><button className="loginSubmit">Verify and continue</button><div className="loginMessage"><b>Save these backup codes:</b><br />{backupCodes.join(" · ")}</div></form>}
      {error && <div className="loginError">{error}</div>}
      <div className="authLinks"><button type="button" onClick={() => void logout()}>Sign out</button></div>
    </div></section></main>
  );
}
