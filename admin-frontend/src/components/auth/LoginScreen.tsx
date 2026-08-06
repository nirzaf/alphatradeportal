import { useState } from "react";
import { useAuth } from "@alphatrade/shared/auth";
import { useLanguage } from "@alphatrade/shared";

export default function LoginScreen() {
  const { t } = useLanguage();
  const { login, loading } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await login(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("invalidCredentials"));
    }
  }

  return (
    <main className="loginPage">
      <section className="loginPanel"><div className="loginBox">
        <a className="brand loginBrandCol" href="#"><span className="brandMark">A</span><span><b>ALPHA</b><small>TRADE CENTER</small></span></a>
        <span className="dashEyebrow">{t("adminConsole")}</span>
        <h2>{t("welcomeBack")}</h2>
        <p>{t("issuedCredentials")}</p>
        <form onSubmit={submit}>
          <label>{t("businessEmail")}<div className="loginInput"><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></div></label>
          <label>{t("password")}<div className="loginInput"><input required type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></div></label>
          {error && <div className="loginError">{error}</div>}
          <button className="loginSubmit" disabled={loading}>{loading ? t("signingIn") : t("signInToPortal")}</button>
        </form>
      </div></section>
    </main>
  );
}
