import { useState } from "react";
import { authClient } from "@/auth/auth-client";
import { useAuth } from "@/contexts/AuthContext";

type Mode = "login" | "register" | "forgot";

export default function LoginScreen() {
  const { login, loading } = useAuth();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");
    try {
      if (mode === "login") {
        await login(email, password);
        return;
      }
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
    }
  }

  const title = mode === "login" ? "Welcome back" : mode === "register" ? "Create a buyer account" : "Reset your password";
  return (
    <main className="loginPage">
      <section className="loginStory">
        <a className="brand loginBrand" href="#"><span className="brandMark">A</span><span><b>ALPHA</b><small>TRADE CENTER</small></span></a>
        <div className="storyContent"><span>WHOLESALE, SIMPLIFIED</span><h1>One platform.<br /><em>Two powerful views.</em></h1><p>Manage purchasing as a verified trade buyer or oversee the marketplace as an administrator.</p></div>
        <small className="storyFoot">Secure trade portal</small>
      </section>
      <section className="loginPanel"><div className="loginBox">
        <span className="dashEyebrow">SECURE PORTAL</span>
        <h2>{title}</h2>
        <p>{mode === "login" ? "Sign in with your business email and password." : mode === "register" ? "Verify your email before submitting your buyer profile." : "We will send a secure, single-use link if the account exists."}</p>
        <form onSubmit={submit}>
          {mode === "register" && <label>Contact name<div className="loginInput"><input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></div></label>}
          <label>Business email<div className="loginInput"><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></div></label>
          {mode !== "forgot" && <label>Password<div className="loginInput"><input required minLength={12} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} /></div></label>}
          {error && <div className="loginError">{error}</div>}
          {message && <div className="loginMessage">{message}</div>}
          <button className="loginSubmit" disabled={loading}>{mode === "login" ? "Sign in to portal" : mode === "register" ? "Create account" : "Send reset link"}</button>
        </form>
        <div className="authLinks">
          {mode === "login" && <><button type="button" onClick={() => setMode("forgot")}>Forgot password?</button><button type="button" onClick={() => setMode("register")}>Create buyer account</button></>}
          {mode !== "login" && <button type="button" onClick={() => setMode("login")}>Back to sign in</button>}
        </div>
      </div></section>
    </main>
  );
}
