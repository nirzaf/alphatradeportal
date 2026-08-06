import { useState } from "react";
import { authClient } from "@alphatrade/shared/auth";
import { useAuth } from "@alphatrade/shared/auth";

type Mode = "login" | "register" | "forgot";

export default function LoginScreen() {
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
        setMessage("Check your email to verify your account, then return here to sign in.");
      } else {
        const result = await authClient.requestPasswordReset({ email: email.trim().toLowerCase(), redirectTo: `${window.location.origin}/reset-password` });
        if (result.error) throw new Error(result.error.message || "Unable to request password reset");
        setMessage("If that email is registered, a password reset link will arrive shortly.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setSubmitting(false);
    }
  }

  const title = mode === "login" ? "Welcome back" : mode === "register" ? "Create a buyer account" : "Reset your password";
  const submitLabel =
    busy
      ? mode === "login" ? "Signing in…" : mode === "register" ? "Creating account…" : "Sending link…"
      : mode === "login" ? "Sign in to portal" : mode === "register" ? "Create account" : "Send reset link";
  return (
    <main className="loginPage">
      <section className="loginPanel"><div className="loginBox">
        <a className="brand loginBrandCol" href="#"><span className="brandMark">A</span><span><b>ALPHA</b><small>TRADE CENTER</small></span></a>
        <span className="dashEyebrow">SECURE PORTAL</span>
        <h2>{title}</h2>
        <p>{mode === "login" ? "Sign in with your business email and password to access your trade account." : mode === "register" ? "Verify your email before submitting your buyer profile." : "We will send a secure, single-use link if the account exists."}</p>
        <form onSubmit={submit} aria-busy={busy}>
          {mode === "register" && <label>Contact name<div className="loginInput"><input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" disabled={busy} /></div></label>}
          <label>Business email<div className="loginInput"><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" disabled={busy} /></div></label>
          {mode !== "forgot" && <label>Password<div className="loginInput"><input required minLength={12} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} disabled={busy} /></div></label>}
          {error && <div className="loginError" role="alert">{error}</div>}
          {message && <div className="loginMessage" role="status">{message}</div>}
          <button className="loginSubmit" type="submit" disabled={busy}>
            {busy && <svg className="loginSpinner" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" /><path d="M22 12a10 10 0 0 1-10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>}
            {submitLabel}
          </button>
        </form>
        <div className="authLinks">
          {mode === "login" && <><button type="button" onClick={() => setMode("forgot")} disabled={busy}>Forgot password?</button><button type="button" onClick={() => setMode("register")} disabled={busy}>Create buyer account</button></>}
          {mode !== "login" && <button type="button" onClick={() => setMode("login")} disabled={busy}>Back to sign in</button>}
        </div>
      </div></section>
    </main>
  );
}
