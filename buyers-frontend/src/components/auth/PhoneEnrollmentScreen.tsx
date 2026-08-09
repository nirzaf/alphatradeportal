import { useState } from "react";
import { BrandLogo, LanguageSwitcher, useLanguage } from "@alphatrade/shared";
import { sendPhoneOtp, useAuth, verifyPhoneOtp } from "@alphatrade/shared/auth";

export default function PhoneEnrollmentScreen() {
  const { t } = useLanguage();
  const { refreshUser, logout } = useAuth();
  const [phoneNumber, setPhoneNumber] = useState("");
  const [otp, setOtp] = useState("");
  const [sent, setSent] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setWorking(true);
    setError("");
    try {
      if (!sent) {
        await sendPhoneOtp(phoneNumber);
        setSent(true);
      } else {
        await verifyPhoneOtp(phoneNumber, otp, true);
        await refreshUser();
      }
    } catch {
      setError(sent ? t("invalidOtp") : t("invalidMobileNumber"));
    } finally {
      setWorking(false);
    }
  }

  return <main className="loginPage"><section className="loginPanel"><div className="loginBox">
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}><BrandLogo variant="white" /><LanguageSwitcher /></div>
    <span className="dashEyebrow">{t("mobileVerification")}</span>
    <h2>{t("verifyMobileNumber")}</h2>
    <p>{sent ? t("enterSmsOtp") : t("mobileRegistrationDesc")}</p>
    <form onSubmit={submit} aria-busy={working}>
      <label>{t("mobileNumber")}<div className="loginInput"><input required type="tel" value={phoneNumber} onChange={event => setPhoneNumber(event.target.value)} disabled={working || sent} placeholder="07XXXXXXXX" /></div></label>
      {sent && <label>{t("verificationCode")}<div className="loginInput"><input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={otp} onChange={event => setOtp(event.target.value.replace(/\D/g, ""))} /></div></label>}
      {error && <div className="loginError" role="alert">{error}</div>}
      <button className="loginSubmit" disabled={working}>{working ? t("submitting") : sent ? t("verifyAndContinue") : t("sendVerificationCode")}</button>
    </form>
    <div className="authLinks"><button type="button" onClick={() => void logout()} disabled={working}>{t("backToSignIn")}</button></div>
  </div></section></main>;
}
