import { useEffect, useState } from "react";
import { BrandLogo, LanguageSwitcher, PasswordField, useLanguage } from "@alphatrade/shared";
import {
  authClient,
  isEmailIdentifier,
  normalizeSriLankanMobile,
  PhoneVerificationRequiredError,
  registerBuyer,
  requestPhonePasswordReset,
  resetPasswordByPhone,
  sendPhoneOtp,
  useAuth,
  verifyPhoneOtp,
} from "@alphatrade/shared/auth";

type Mode = "login" | "register" | "verify-phone" | "forgot" | "reset-phone";

function maskMobileNumber(value: string): string {
  const normalized = normalizeSriLankanMobile(value);
  if (!normalized) return value;
  return `${normalized.slice(0, 5)}****${normalized.slice(-2)}`;
}

export default function LoginScreen() {
  const { t } = useLanguage();
  const { login, loading, refreshUser } = useAuth();
  const [mode, setMode] = useState<Mode>("login");
  const [identifier, setIdentifier] = useState("");
  const [email, setEmail] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [name, setName] = useState("");
  const [otp, setOtp] = useState("");
  const [maskedOtpDestination, setMaskedOtpDestination] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);
  const busy = loading || submitting;

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setInterval(() => setResendSeconds(current => Math.max(0, current - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [resendSeconds]);

  function changeMode(nextMode: Mode) {
    setMode(nextMode);
    setError("");
    setMessage("");
    setOtp("");
    if (nextMode !== "verify-phone" && nextMode !== "reset-phone") setMaskedOtpDestination("");
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setMessage("");
    setSubmitting(true);
    try {
      if (mode === "login") {
        await login(identifier, password);
      } else if (mode === "register") {
        const normalizedPhone = normalizeSriLankanMobile(phoneNumber);
        if (!normalizedPhone) throw new Error("INVALID_PHONE_NUMBER");
        const result = await registerBuyer({ name, phoneNumber: normalizedPhone, password, email });
        setPhoneNumber(normalizedPhone);
        setMaskedOtpDestination(result.maskedPhoneNumber);
        setMessage(t("otpSentTo", { destination: result.maskedPhoneNumber }));
        setResendSeconds(60);
        setMode("verify-phone");
      } else if (mode === "verify-phone") {
        await verifyPhoneOtp(phoneNumber, otp);
        await refreshUser();
      } else if (mode === "forgot") {
        if (isEmailIdentifier(identifier)) {
          const result = await authClient.requestPasswordReset({
            email: identifier.trim().toLowerCase(),
            redirectTo: `${window.location.origin}/reset-password`,
          });
          if (result.error) throw new Error(result.error.message || "Unable to request password reset");
          setMessage(t("passwordResetSentNotice"));
        } else {
          const normalizedPhone = normalizeSriLankanMobile(identifier);
          if (!normalizedPhone) throw new Error("INVALID_PHONE_NUMBER");
          await requestPhonePasswordReset(normalizedPhone);
          setPhoneNumber(normalizedPhone);
          setMaskedOtpDestination(maskMobileNumber(normalizedPhone));
          setResendSeconds(60);
          setMode("reset-phone");
          setMessage(t("otpSentTo", { destination: maskMobileNumber(normalizedPhone) }));
        }
      } else {
        if (newPassword !== confirmPassword) throw new Error("PASSWORDS_DO_NOT_MATCH");
        await resetPasswordByPhone(phoneNumber, otp, newPassword);
        changeMode("login");
        setMessage(t("passwordChangedSuccess"));
      }
    } catch (caught) {
      let authenticationFailure = caught;
      const registrationError = caught as Error & { status?: number; code?: string };
      const isExistingRegistration = mode === "register"
        && (registrationError.status === 409 || registrationError.code === "ACCOUNT_ALREADY_EXISTS");

      if (isExistingRegistration) {
        try {
          await login(phoneNumber, password);
          return;
        } catch (existingAccountError) {
          authenticationFailure = existingAccountError;
          if (!(existingAccountError instanceof PhoneVerificationRequiredError)) {
            setError(t("accountAlreadyExistsSignIn"));
            return;
          }
        }
      }

      if (authenticationFailure instanceof PhoneVerificationRequiredError) {
        setPhoneNumber(authenticationFailure.phoneNumber);
        const maskedPhoneNumber = maskMobileNumber(authenticationFailure.phoneNumber);
        setMaskedOtpDestination(maskedPhoneNumber);
        setMode("verify-phone");
        try {
          await sendPhoneOtp(authenticationFailure.phoneNumber);
          setResendSeconds(60);
          setMessage(t("otpSentTo", { destination: maskedPhoneNumber }));
        } catch {
          setResendSeconds(0);
          setError(t("otpSendFailed"));
        }
      } else {
        const detail = authenticationFailure instanceof Error ? authenticationFailure.message : "AUTHENTICATION_FAILED";
        const key = detail === "INVALID_PHONE_NUMBER"
          ? "invalidMobileNumber"
          : detail === "PASSWORDS_DO_NOT_MATCH"
            ? "passwordsDoNotMatch"
            : registrationError.code === "OTP_DELIVERY_UNAVAILABLE" || detail === "OTP_DELIVERY_UNAVAILABLE"
              ? "otpDeliveryUnavailable"
              : mode === "verify-phone"
                ? "invalidOtp"
              : "authenticationFailed";
        setError(t(key));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function resendOtp() {
    if (busy || resendSeconds > 0) return;
    setSubmitting(true);
    setError("");
    try {
      if (mode === "reset-phone") await requestPhonePasswordReset(phoneNumber);
      else await sendPhoneOtp(phoneNumber);
      const destination = maskedOtpDestination || maskMobileNumber(phoneNumber);
      setMaskedOtpDestination(destination);
      setMessage(t("otpSentTo", { destination }));
      setResendSeconds(60);
    } catch {
      setError(t("otpSendFailed"));
    } finally {
      setSubmitting(false);
    }
  }

  const title = mode === "login" ? t("welcomeBack")
    : mode === "register" ? t("createBuyerAccount")
      : mode === "forgot" ? t("resetYourPassword")
        : mode === "reset-phone" ? t("chooseNewPassword") : t("verifyMobileNumber");

  return (
    <main className="loginPage">
      <section className="loginPanel">
        <div className="loginBox">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
            <a className="brand loginBrandCol" href="#" aria-label="ALPHA TRADE CENTRE" style={{ marginBottom: 0 }}><BrandLogo variant="white" /></a>
            <LanguageSwitcher />
          </div>
          <span className="dashEyebrow">{mode === "verify-phone" || mode === "reset-phone" ? t("mobileVerification") : t("securePortal")}</span>
          <h2>{title}</h2>
          <p>{mode === "register" ? t("mobileRegistrationDesc") : mode === "verify-phone" ? t("enterSmsOtp") : mode === "reset-phone" ? t("smsResetDesc") : mode === "forgot" ? t("resetIdentifierDesc") : t("mobileSignInDesc")}</p>
          <form onSubmit={submit} aria-busy={busy}>
            {mode === "register" && <>
              <label>{t("contactName")}<div className="loginInput"><input required value={name} onChange={event => setName(event.target.value)} autoComplete="name" disabled={busy} /></div></label>
              <label>{t("mobileNumber")}<div className="loginInput"><input required type="tel" value={phoneNumber} onChange={event => setPhoneNumber(event.target.value)} autoComplete="tel" placeholder="07XXXXXXXX" disabled={busy} /></div></label>
              <label>{t("optionalEmail")}<div className="loginInput"><input type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" disabled={busy} /></div></label>
            </>}
            {(mode === "login" || mode === "forgot") && <label>{t("emailOrMobile")}<div className="loginInput"><input required value={identifier} onChange={event => setIdentifier(event.target.value)} autoComplete="username" disabled={busy} /></div></label>}
            {(mode === "login" || mode === "register") && <label>{t("password")}<PasswordField required minLength={12} name="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} disabled={busy} /></label>}
            {(mode === "verify-phone" || mode === "reset-phone") && <label>{t("verificationCode")}<div className="loginInput"><input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={otp} onChange={event => setOtp(event.target.value.replace(/\D/g, ""))} autoComplete="one-time-code" disabled={busy} /></div></label>}
            {mode === "reset-phone" && <>
              <label>{t("newPassword")}<PasswordField required minLength={12} name="new-password" value={newPassword} onChange={event => setNewPassword(event.target.value)} autoComplete="new-password" disabled={busy} /></label>
              <label>{t("confirmPassword")}<PasswordField required minLength={12} name="confirm-password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} autoComplete="new-password" disabled={busy} /></label>
            </>}
            {error && <div className="loginError" role="alert">{error}</div>}
            {message && <div className="loginMessage" role="status">{message}</div>}
            <button className="loginSubmit" type="submit" disabled={busy}>{busy ? t("submitting") : mode === "login" ? t("signInToPortal") : mode === "register" ? t("sendVerificationCode") : mode === "forgot" ? t("continue") : mode === "reset-phone" ? t("updatePassword") : t("verifyAndContinue")}</button>
          </form>
          <div className="authLinks">
            {mode === "login" && <><button type="button" onClick={() => changeMode("forgot")} disabled={busy}>{t("forgotPassword")}</button><button type="button" onClick={() => changeMode("register")} disabled={busy}>{t("createBuyerAccount")}</button></>}
            {(mode === "verify-phone" || mode === "reset-phone") && <button type="button" onClick={() => void resendOtp()} disabled={busy || resendSeconds > 0}>{resendSeconds > 0 ? t("resendIn", { seconds: resendSeconds }) : t("resendCode")}</button>}
            {mode === "verify-phone" && <button type="button" onClick={() => changeMode("register")} disabled={busy}>{t("newMobileNumber")}</button>}
            {mode !== "login" && <button type="button" onClick={() => changeMode("login")} disabled={busy}>{t("backToSignIn")}</button>}
          </div>
        </div>
      </section>
    </main>
  );
}
