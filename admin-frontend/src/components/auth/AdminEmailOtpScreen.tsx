import { useEffect, useState } from "react";
import { Mail, ShieldCheck } from "lucide-react";
import { AsyncButton, useLanguage } from "@alphatrade/shared";
import { useAuth } from "@alphatrade/shared/auth";
import AdminAuthShell from "./AdminAuthShell";

export default function AdminEmailOtpScreen({ email }: { email: string }) {
  const { t } = useLanguage();
  const { requestAdminOtp, verifyAdminOtp, logout } = useAuth();
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [working, setWorking] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => setCooldown(current => Math.max(0, current - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  async function sendCode() {
    if (working || cooldown > 0) return;
    setWorking(true); setCooldown(60); setError("");
    try { await requestAdminOtp(); setSent(true); } catch (cause) { setError(cause instanceof Error ? cause.message : t("otpSendFailed")); }
    finally { setWorking(false); }
  }

  async function verifyCode(event: React.FormEvent) {
    event.preventDefault(); setWorking(true); setError("");
    try { await verifyAdminOtp(code); } catch (cause) { setError(cause instanceof Error ? cause.message : t("otpInvalid")); }
    finally { setWorking(false); }
  }

  return (
    <AdminAuthShell
      eyebrow={t("adminMfaEyebrow")}
      title={sent ? t("checkYourEmail") : t("verifyYourIdentity")}
      description={sent ? t("otpSentDesc") : t("adminEmailOtpDesc")}
      footer={<AsyncButton className="authFooterAction" type="button" pending={loggingOut} pendingLabel={t("submitting")} onClick={() => { if (loggingOut) return; setLoggingOut(true); void logout().finally(() => setLoggingOut(false)); }}>{t("logout")}</AsyncButton>}
    >
      <div className="adminAuthDestination"><Mail size={16} aria-hidden="true" /><span>{email}</span></div>
      {!sent ? <AsyncButton className="loginSubmit" type="button" pending={working} pendingLabel={t("sendingCode")} disabled={cooldown > 0} onClick={() => void sendCode()}><ShieldCheck size={16} aria-hidden="true" />{cooldown > 0 ? t("resendIn", { seconds: cooldown }) : t("sendVerificationCode")}</AsyncButton> : <form className="adminAuthForm" onSubmit={verifyCode}>
        <div className="adminAuthField">
          <label htmlFor="admin-email-otp">{t("verificationCode")}</label>
          <div className="loginInput"><input id="admin-email-otp" name="admin-email-otp" autoFocus required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ""))} /></div>
        </div>
        <AsyncButton className="loginSubmit" type="submit" pending={working} pendingLabel={t("verifyingCode")}>{t("verifyAndContinue")}</AsyncButton>
        <div className="authLinks"><button className="authLinkButton" type="button" disabled={working || cooldown > 0} onClick={() => void sendCode()}>{cooldown > 0 ? t("resendIn", { seconds: cooldown }) : t("resendCode")}</button></div>
      </form>}
      {error && <div className="loginError" role="alert">{error}</div>}
    </AdminAuthShell>
  );
}
