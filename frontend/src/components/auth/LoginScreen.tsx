import { useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import {
  ChevronRight, Eye, EyeOff, KeyRound, LockKeyhole,
  ShoppingBag, ShieldCheck,
} from "lucide-react";

export default function LoginScreen() {
  const { login, loading } = useAuth();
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
      setError("Email or password is incorrect. Try one of the demo accounts.");
    }
  }

  function useDemo(role: "admin" | "buyer") {
    setEmail(role === "admin" ? "admin@alphatrade.lk" : "buyer@alphatrade.lk");
    setPassword(role === "admin" ? "Admin123!" : "Buyer123!");
    setError("");
  }

  return (
    <main className="loginPage">
      <section className="loginStory">
        <a className="brand loginBrand" href="#"><span className="brandMark">A</span><span><b>ALPHA</b><small>TRADE CENTER</small></span></a>
        <div className="storyContent">
          <span>WHOLESALE, SIMPLIFIED</span>
          <h1>One platform.<br /><em>Two powerful views.</em></h1>
          <p>Manage purchasing as a verified trade buyer or oversee the entire marketplace as an administrator.</p>
          <div className="storyFeatures">
            <div><ShoppingBag /><span><b>Buyer workspace</b><small>Orders, deliveries, credit and purchasing history</small></span></div>
            <div><ShieldCheck /><span><b>Admin command center</b><small>Retention, approvals, catalog and operational insights</small></span></div>
          </div>
        </div>
        <small className="storyFoot">Alpha Trade Center - Secure Trade Portal</small>
      </section>

      <section className="loginPanel">
        <div className="loginBox">
          <div className="loginIcon"><LockKeyhole /></div>
          <span className="dashEyebrow">SECURE PORTAL</span>
          <h2>Welcome back</h2>
          <p>Sign in to continue to your workspace.</p>
          <form onSubmit={submit}>
            <label>Business email
              <div className="loginInput">
                <span>@</span>
                <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@company.lk" required />
              </div>
            </label>
            <label>Password
              <div className="loginInput">
                <KeyRound size={17} />
                <input type={showPassword ? "text" : "password"} value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter your password" required />
                <button type="button" onClick={() => setShowPassword(v => !v)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button>
              </div>
            </label>
            {error && <div className="loginError">{error}</div>}
            <div className="loginOptions">
              <label><input type="checkbox" /> Remember me</label>
              <button type="button">Forgot password?</button>
            </div>
            <button className="loginSubmit" type="submit" disabled={loading}>
              {loading ? "Signing in..." : <>Sign in to portal <ChevronRight size={18} /></>}
            </button>
          </form>
          <div className="demoDivider"><span>DEMO ACCOUNTS</span></div>
          <div className="demoAccounts">
            <button onClick={() => useDemo("buyer")}>
              <span className="demoAvatar buyer">MF</span>
              <span><b>Buyer account</b><small>buyer@alphatrade.lk</small></span>
              <ChevronRight size={15} />
            </button>
            <button onClick={() => useDemo("admin")}>
              <span className="demoAvatar admin">SA</span>
              <span><b>Admin account</b><small>admin@alphatrade.lk</small></span>
              <ChevronRight size={15} />
            </button>
          </div>
          <p className="demoHint">Choose an account to autofill its demo credentials.</p>
        </div>
      </section>
    </main>
  );
}
