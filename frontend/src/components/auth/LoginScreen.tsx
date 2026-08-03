import { useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { LanguageSwitcher, useLanguage } from "@/i18n";
import { ChevronRight, Eye, EyeOff, KeyRound, LockKeyhole, ShoppingBag, ShieldCheck } from "lucide-react";

export default function LoginScreen() {
  const { login, loading } = useAuth();
  const { t } = useLanguage();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await login(email, password);
    } catch {
      setError(t("invalidCredentials"));
    }
  }

  return (
    <main className="loginPage">
      <section className="loginStory">
        <a className="brand loginBrand" href="#"><span className="brandMark">A</span><span><b>ALPHA</b><small>TRADE CENTER</small></span></a>
        <div className="storyContent">
          <span>{t("wholesaleSimplified")}</span>
          <h1>{t("onePlatform")}<br /><em>{t("twoPowerfulViews")}</em></h1>
          <p>{t("loginStory")}</p>
          <div className="storyFeatures">
            <div><ShoppingBag aria-hidden="true" /><span><b>{t("buyerWorkspace")}</b><small>{t("buyerWorkspaceDesc")}</small></span></div>
            <div><ShieldCheck aria-hidden="true" /><span><b>{t("adminCommandCenter")}</b><small>{t("adminCommandCenterDesc")}</small></span></div>
          </div>
        </div>
        <small className="storyFoot">{t("secureTradePortal")}</small>
      </section>

      <section className="loginPanel">
        <div className="loginBox">
          <div className="loginToolbar"><LanguageSwitcher /></div>
          <div className="loginIcon"><LockKeyhole /></div>
          <span className="dashEyebrow">{t("securePortal")}</span>
          <h2>{t("welcomeBack")}</h2>
          <p>{t("signInContinue")}</p>
          <form onSubmit={submit}>
            <label>{t("businessEmail")}
              <div className="loginInput">
                <span>@</span>
                <input name="email" autoComplete="email" spellCheck={false} type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@company.lk" required />
              </div>
            </label>
            <label>{t("password")}
              <div className="loginInput">
                <KeyRound size={17} />
                <input name="password" autoComplete="current-password" type={showPassword ? "text" : "password"} value={password} onChange={e => setPassword(e.target.value)} placeholder={t("enterPassword")} required />
                <button type="button" aria-label={showPassword ? t("password") : t("password")} onClick={() => setShowPassword(v => !v)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button>
              </div>
            </label>
            {error && <div className="loginError">{error}</div>}
            <div className="loginOptions">
              <label><input name="remember" type="checkbox" /> {t("rememberMe")}</label>
              <button type="button">{t("forgotPassword")}</button>
            </div>
            <button className="loginSubmit" type="submit" disabled={loading}>
              {loading ? t("signingIn") : <>{t("signInToPortal")} <ChevronRight size={18} /></>}
            </button>
          </form>
          <p className="demoHint">{t("issuedCredentials")}</p>
        </div>
      </section>
    </main>
  );
}
