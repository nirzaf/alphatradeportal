import { useState } from "react";
import { BrandLogo, LanguageSwitcher, useLanguage } from "@alphatrade/shared";
import { sendPhoneOtp, useAuth, verifyPhoneOtp } from "@alphatrade/shared/auth";
import SegmentedOtpInput from "./SegmentedOtpInput";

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

  return <main className="loginPage buyerAuthPage"><section className="loginPanel buyerAuthPanel"><div className="loginBox">
    <div className="buyerAuthTopbar"><a className="brand loginBrandCol" href="#" aria-label="ALPHA TRADE CENTRE"><BrandLogo /></a><LanguageSwitcher /></div>
    <ol className="buyerAuthProgress" aria-label={t("buyerAuthProgress")}>
      {[t("buyerAuthStepSignIn"), t("buyerAuthStepVerify"), t("buyerAuthStepComplete")].map((step, index) => <li key={step} className={index <= (sent ? 1 : 0) ? "active" : ""} aria-current={index === (sent ? 1 : 0) ? "step" : undefined}><i>{index + 1}</i><span>{step}</span></li>)}
    </ol>
    <span className="dashEyebrow">{t("mobileVerification")}</span>
    <h2>{t("verifyMobileNumber")}</h2>
    <p>{sent ? t("enterSmsOtp") : t("mobileRegistrationDesc")}</p>
    <form onSubmit={submit} aria-busy={working}>
      <label>{t("mobileNumber")}<div className="loginInput"><input required type="tel" value={phoneNumber} onChange={event => setPhoneNumber(event.target.value)} disabled={working || sent} placeholder="07XXXXXXXX" autoComplete="tel" /></div></label>
      {sent && <SegmentedOtpInput label={t("verificationCode")} value={otp} onChange={setOtp} autoComplete="one-time-code" disabled={working} invalid={!!error} />}
      {error && <div className="loginError" role="alert">{error}</div>}
      <button className="loginSubmit" disabled={working}>{working ? t("submitting") : sent ? t("verifyAndContinue") : t("sendVerificationCode")}</button>
    </form>
    <div className="authLinks"><button type="button" onClick={() => void logout()} disabled={working}>{t("backToSignIn")}</button></div>
  </div></section></main>;
}
