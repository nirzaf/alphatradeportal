import { useState } from "react";
import { authClient } from "@alphatrade/shared/auth";
import { BrandLogo, PasswordField } from "@alphatrade/shared";

export default function ResetPasswordScreen() {
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (!token) return setError("This reset link is missing its token.");
    if (password !== confirmation) return setError("Passwords do not match.");
    const result = await authClient.resetPassword({ newPassword: password, token });
    if (result.error) setError(result.error.message || "This reset link is invalid or expired.");
    else setMessage("Your password was changed. You can now return to sign in.");
  }

  return <main className="loginPage"><section className="loginPanel"><div className="loginBox">
    <a className="brand loginBrandCol" href="/" aria-label="ALPHA TRADE CENTRE"><BrandLogo variant="white" /></a>
    <span className="dashEyebrow">PASSWORD RECOVERY</span><h2>Choose a new password</h2><p>Use at least 12 characters and do not reuse an old password.</p>
    <form onSubmit={submit}><label>New password<PasswordField required minLength={12} name="new-password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label><label>Confirm password<PasswordField required minLength={12} name="confirm-password" autoComplete="new-password" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} /></label>{error && <div className="loginError">{error}</div>}{message && <div className="loginMessage">{message}</div>}<button className="loginSubmit">Update password</button></form>
    <div className="authLinks"><button type="button" onClick={() => { window.location.href = "/"; }}>Back to sign in</button></div>
  </div></section></main>;
}
