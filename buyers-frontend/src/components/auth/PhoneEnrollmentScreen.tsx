import { useEffect, useState } from "react";
import { BrandLogo, LanguageSwitcher, useLanguage, useUpdateBlocker } from "@alphatrade/shared";
import { otpFeedback, sendPhoneOtp, useAuth, verifyPhoneOtp } from "@alphatrade/shared/auth";
import SegmentedOtpInput from "./SegmentedOtpInput";

export default function PhoneEnrollmentScreen() {
  const { t } = useLanguage();
  const { refreshUser, logout } = useAuth();
  const [phoneNumber, setPhoneNumber] = useState("");
  const [otp, setOtp] = useState("");
  const [sent, setSent] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [resendSeconds, setResendSeconds] = useState(0);
  useUpdateBlocker(
    Boolean(phoneNumber || otp || working),
    "volatile_work",
    "buyer_phone_enrollment",
  );

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setTimeout(() => setResendSeconds((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendSeconds]);

  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working || (!sent && resendSeconds > 0)) return;
    setWorking(true);
    setError("");
    try {
      if (!sent) {
        const retryAfter = await sendPhoneOtp(phoneNumber);
        setSent(true);
        setResendSeconds(retryAfter ?? 60);
      } else {
        await verifyPhoneOtp(phoneNumber, otp, true);
        await refreshUser();
      }
    } catch (cause) {
      const feedback = otpFeedback(cause, sent ? "verify" : "send", true);
      setError(t(feedback.key));
      if (feedback.retryAfterSeconds !== null) setResendSeconds(feedback.retryAfterSeconds);
      if (feedback.key === "authOtpSessionExpired") void logout();
    } finally {
      setWorking(false);
    }
  }

  async function resendOtp() {
    if (working || !phoneNumber || resendSeconds > 0) return;
    setWorking(true);
    setError("");
    try {
      const retryAfter = await sendPhoneOtp(phoneNumber);
      setOtp("");
      setResendSeconds(retryAfter ?? 60);
    } catch (cause) {
      const feedback = otpFeedback(cause, "send", true);
      setResendSeconds(feedback.retryAfterSeconds ?? 0);
      setError(t(feedback.key));
      if (feedback.key === "authOtpSessionExpired") void logout();
    } finally {
      setWorking(false);
    }
  }

  function useAnotherNumber() {
    setSent(false);
    setOtp("");
    setError("");
  }

  return (
    <main className="min-h-dvh grid grid-cols-1 bg-white">
      <section className="grid place-items-center p-5 lg:p-10 min-h-dvh bg-[linear-gradient(145deg,#fff,#f7f9fc)]">
        <div className="w-[min(480px,100%)]">
          <div className="flex items-center justify-between gap-5 mb-[25px]">
            <a
              className="flex items-center gap-2.5 no-underline text-ink min-w-0"
              href="/"
              aria-label="ALPHA TRADE CENTRE"
            >
              <BrandLogo />
            </a>
            <LanguageSwitcher />
          </div>
          <ol
            className="flex items-start gap-0 m-0 mb-[30px] p-0 list-none"
            aria-label={t("buyerAuthProgress")}
          >
            {[t("buyerAuthStepSignIn"), t("buyerAuthStepVerify"), t("buyerAuthStepComplete")].map(
              (step, index) => (
                <li
                  key={step}
                  className={`relative flex-1 grid gap-1.5 text-[11px] font-extrabold text-center ${index <= (sent ? 1 : 0) ? "text-brand-dark" : "text-ink-muted"} not-last:after:content-[''] not-last:after:absolute not-last:after:top-[14px] not-last:after:left-[calc(50%+18px)] not-last:after:w-[calc(100%-36px)] not-last:after:h-0.5 not-last:after:bg-border ${index <= (sent ? 1 : 0) && index < 2 ? "not-last:after:bg-[linear-gradient(90deg,var(--color-brand),var(--color-border))]" : ""}`}
                  aria-current={index === (sent ? 1 : 0) ? "step" : undefined}
                >
                  <i
                    className={`relative z-10 size-[30px] mx-auto border rounded-full bg-white grid place-items-center not-italic ${index <= (sent ? 1 : 0) ? "border-brand bg-brand text-white shadow-[0_0_0_4px_var(--color-brand-soft)]" : "border-border text-ink-muted"}`}
                  >
                    {index + 1}
                  </i>
                  <span className="text-[10px]">{step}</span>
                </li>
              ),
            )}
          </ol>
          <span className="block mb-2.5 text-brand-dark font-extrabold text-[11px] tracking-[0.14em] uppercase">
            {t("mobileVerification")}
          </span>
          <h1 className="font-display font-extrabold text-[clamp(30px,4vw,42px)] tracking-[-0.035em] my-[7px] mb-[3px] text-balance">
            {t("verifyMobileNumber")}
          </h1>
          <p className="text-[15px] leading-relaxed text-ink-muted mb-[25px]">
            {sent ? t("enterSmsOtp") : t("mobileRegistrationDesc")}
          </p>
          <form onSubmit={submit} aria-busy={working}>
            <label className="block text-[13px] leading-snug font-bold text-ink-muted my-3.5 mb-1.5">
              {t("mobileNumber")}
              <div className="h-[50px] border border-border bg-white rounded-xl flex items-center px-3 gap-2.5 text-ink-subtle mt-1.5 focus-within:border-brand focus-within:shadow-[0_0_0_4px_rgba(237,28,36,.10)]">
                <input
                  required
                  type="tel"
                  name="phone"
                  value={phoneNumber}
                  onChange={(event) => setPhoneNumber(event.target.value)}
                  disabled={working || sent}
                  placeholder="07XXXXXXXX…"
                  autoComplete="tel"
                  className="min-w-0 flex-1 border-0 outline-none bg-transparent text-ink text-[13px]"
                />
              </div>
            </label>
            {sent && (
              <SegmentedOtpInput
                label={t("verificationCode")}
                value={otp}
                onChange={setOtp}
                autoComplete="one-time-code"
                disabled={working}
                invalid={!!error}
              />
            )}
            {error && (
              <div
                className="bg-error-soft text-error-text border border-error/20 rounded-md px-2.5 py-2 text-[13px] leading-snug mt-2"
                role="alert"
              >
                {error}
              </div>
            )}
            {sent && (
              <div className="flex flex-wrap justify-between gap-3 mt-3">
                <button
                  type="button"
                  onClick={() => void resendOtp()}
                  disabled={working || resendSeconds > 0}
                  className="min-h-11 border-0 bg-transparent text-brand text-[13px] font-bold px-1 hover:underline hover:text-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-md disabled:text-ink-subtle disabled:cursor-not-allowed cursor-pointer"
                >
                  {resendSeconds > 0 ? t("resendIn", { seconds: resendSeconds }) : t("resendCode")}
                </button>
                <button
                  type="button"
                  onClick={useAnotherNumber}
                  disabled={working}
                  className="min-h-11 border-0 bg-transparent text-brand text-[13px] font-bold px-1 hover:underline hover:text-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-md disabled:text-ink-subtle disabled:cursor-not-allowed cursor-pointer"
                >
                  {t("useAnotherMobileNumber")}
                </button>
              </div>
            )}
            {!sent && resendSeconds > 0 && (
              <p role="status" className="mt-3 text-sm text-ink-muted">
                {t("resendIn", { seconds: resendSeconds })}
              </p>
            )}
            <button
              className="w-full min-h-[50px] mt-3 border-0 bg-brand-btn text-white rounded-xl flex items-center justify-center gap-2 px-3.5 py-3 text-sm font-bold hover:bg-brand-btn-hover hover:shadow-[0_8px_20px_rgba(181,18,26,.2)] disabled:opacity-72 disabled:cursor-not-allowed cursor-pointer"
              disabled={working || (!sent && resendSeconds > 0)}
            >
              {working
                ? t("submitting")
                : sent
                  ? t("verifyAndContinue")
                  : t("sendVerificationCode")}
            </button>
          </form>
          <div className="flex justify-between gap-3 mt-[22px]">
            <button
              type="button"
              onClick={() => void logout()}
              disabled={working}
              className="min-h-11 border-0 bg-transparent text-brand text-[13px] font-bold px-1 hover:underline hover:text-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-md disabled:text-ink-subtle disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              {t("backToSignIn")}
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}
