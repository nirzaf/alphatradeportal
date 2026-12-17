import type { ReferralMilestone } from "@/analytics/useReferralJourney";
import { buyerProductIntent, productReturnPath } from "@/productIntent";
import { useEffect, useState } from "react";
import {
  BrandLogo,
  LanguageSwitcher,
  PasswordField,
  localizeErrorCode,
  useLanguage,
  useUpdateBlocker,
} from "@alphatrade/shared";
import {
  authClient,
  isEmailIdentifier,
  normalizeSriLankanMobile,
  otpFeedback,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PhoneVerificationRequiredError,
  SessionEstablishmentError,
  registerBuyer,
  requestPhonePasswordReset,
  resetPasswordByPhone,
  sendPhoneOtp,
  isAuthServiceUnavailable,
  useAuth,
  verifyPhoneOtp,
} from "@alphatrade/shared/auth";
import SegmentedOtpInput from "./SegmentedOtpInput";

type Mode = "login" | "register" | "verify-phone" | "forgot" | "reset-phone";
export type SignupNames = { phone: string; contact_name?: string; business_name?: string };
type LoginScreenProps = {
  onVerifiedSignup?: (names: SignupNames) => void;
  onModeChange?: (mode: "login" | "register") => void;
  onMilestone?: ReferralMilestone;
  initialMode?: "login" | "register";
};

function maskMobileNumber(value: string): string {
  const normalized = normalizeSriLankanMobile(value);
  if (!normalized) return value;
  return `${normalized.slice(0, 5)}****${normalized.slice(-2)}`;
}

export default function LoginScreen({
  onVerifiedSignup,
  onModeChange,
  onMilestone,
  initialMode = "login",
}: LoginScreenProps) {
  const { t, language } = useLanguage();
  const { login, loading, refreshUser } = useAuth();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [showNameErrors, setShowNameErrors] = useState(false);
  const [contactName, setContactName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [identifier, setIdentifier] = useState("");

  const [phoneNumber, setPhoneNumber] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [otp, setOtp] = useState("");
  const [maskedOtpDestination, setMaskedOtpDestination] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [existingAccountSignInRequired, setExistingAccountSignInRequired] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);
  useUpdateBlocker(
    Boolean(
      contactName ||
      businessName ||
      identifier ||
      phoneNumber ||
      password ||
      newPassword ||
      confirmPassword ||
      otp ||
      submitting,
    ),
    "volatile_work",
    "buyer_auth",
  );
  const busy = loading || submitting;
  const badMobile = !!phoneNumber && !normalizeSriLankanMobile(phoneNumber);
  const badPassword =
    mode === "register" &&
    !!password &&
    (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setInterval(
      () => setResendSeconds((current) => Math.max(0, current - 1)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [resendSeconds]);

  function changeMode(nextMode: Mode) {
    if (nextMode === "login" || nextMode === "register") onModeChange?.(nextMode);
    if (nextMode === "login") {
      setContactName("");
      setBusinessName("");
    }
    setShowNameErrors(false);
    setMode(nextMode);
    setExistingAccountSignInRequired(false);
    setError("");
    setMessage("");
    setOtp("");
    if (nextMode !== "verify-phone" && nextMode !== "reset-phone") setMaskedOtpDestination("");
  }

  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (mode === "register" && (!contactName.trim() || !businessName.trim())) {
      setShowNameErrors(true);
      const field = !contactName.trim() ? "name" : "organization";
      const input = event.currentTarget.elements.namedItem(field);
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }
    if (mode === "register" && (badMobile || badPassword)) {
      const input = event.currentTarget.elements.namedItem(badMobile ? "phone" : "password");
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }
    setError("");
    setMessage("");
    if ((mode === "login" || mode === "forgot") && !identifier.trim()) {
      setError(t("emailOrMobileRequired"));
      requestAnimationFrame(() => document.getElementById("buyer-auth-identifier")?.focus());
      return;
    }
    setSubmitting(true);
    try {
      if (mode === "login") {
        await login(identifier, password);
        setExistingAccountSignInRequired(false);
      } else if (mode === "register") {
        const normalizedPhone = normalizeSriLankanMobile(phoneNumber);
        if (!normalizedPhone) throw new Error("INVALID_PHONE_NUMBER");
        const result = await registerBuyer({
          phoneNumber: normalizedPhone,
          password,
        });
        setPhoneNumber(normalizedPhone);
        setMaskedOtpDestination(result.maskedPhoneNumber);
        setMessage(t("otpSentTo", { destination: result.maskedPhoneNumber }));
        setResendSeconds(60);
        setMode("verify-phone");
      } else if (mode === "verify-phone") {
        await verifyPhoneOtp(phoneNumber, otp);
        if (contactName.trim() || businessName.trim()) {
          onVerifiedSignup?.({
            phone: phoneNumber,
            ...(contactName.trim() && { contact_name: contactName.trim() }),
            ...(businessName.trim() && { business_name: businessName.trim() }),
          });
        }
        onMilestone?.("otp_completed");
        await refreshUser();
      } else if (mode === "forgot") {
        if (isEmailIdentifier(identifier)) {
          const result = await authClient.requestPasswordReset({
            email: identifier.trim().toLowerCase(),
            redirectTo: `${window.location.origin}${productReturnPath(true)}`,
          });
          if (result.error)
            throw new Error(result.error.message || "Unable to request password reset");
          setMessage(t("passwordResetSentNotice"));
        } else {
          const normalizedPhone = normalizeSriLankanMobile(identifier);
          if (!normalizedPhone) throw new Error("INVALID_PHONE_NUMBER");
          const retryAfter = await requestPhonePasswordReset(normalizedPhone);
          setPhoneNumber(normalizedPhone);
          setMaskedOtpDestination(maskMobileNumber(normalizedPhone));
          setResendSeconds(retryAfter ?? 60);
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
      const registrationError = caught as Error & {
        status?: number;
        code?: string;
      };
      const isExistingRegistration =
        mode === "register" &&
        (registrationError.status === 409 || registrationError.code === "ACCOUNT_ALREADY_EXISTS");

      if (isExistingRegistration) {
        changeMode("login");
        setIdentifier("");
        setPassword("");
        setExistingAccountSignInRequired(true);
        setError(t("accountAlreadyExistsSignIn"));
        return;
      }

      if (caught instanceof PhoneVerificationRequiredError) {
        setPhoneNumber(caught.phoneNumber);
        const maskedPhoneNumber = maskMobileNumber(caught.phoneNumber);
        setMaskedOtpDestination(maskedPhoneNumber);
        setMode("verify-phone");
        try {
          const retryAfter = await sendPhoneOtp(caught.phoneNumber);
          setResendSeconds(retryAfter ?? 60);
          setMessage(t("otpSentTo", { destination: maskedPhoneNumber }));
        } catch (sendError) {
          const feedback = otpFeedback(sendError, "send");
          setResendSeconds(feedback.retryAfterSeconds ?? 0);
          setError(t(feedback.key));
        }
      } else {
        const detail = caught instanceof Error ? caught.message : "AUTHENTICATION_FAILED";
        if (mode === "login") {
          if (caught instanceof SessionEstablishmentError) {
            setError(t("sessionEstablishmentFailed"));
            return;
          }
          if (detail === "INVALID_PHONE_NUMBER") {
            setError(t("invalidMobileNumber"));
            return;
          }
          const code = registrationError.code || detail;
          setError(
            existingAccountSignInRequired
              ? t("accountAlreadyExistsSignIn")
              : (localizeErrorCode(language, code) ??
                  t(
                    isAuthServiceUnavailable(caught)
                      ? "authServiceUnavailable"
                      : "invalidCredentials",
                  )),
          );
          return;
        }
        if (mode === "forgot" && isEmailIdentifier(identifier)) {
          setError(
            t(
              isAuthServiceUnavailable(caught)
                ? "authServiceUnavailable"
                : "passwordResetRequestFailed",
            ),
          );
          return;
        }
        if (mode === "forgot") {
          setError(t(otpFeedback(caught, "send").key));
          return;
        }
        if (mode === "verify-phone" || mode === "reset-phone") {
          setError(t(otpFeedback(caught, "verify").key));
          return;
        }
        const localizedStableError = localizeErrorCode(language, registrationError.code || detail);
        if (localizedStableError && !isExistingRegistration) {
          setError(localizedStableError);
          return;
        }
        const key =
          detail === "INVALID_PHONE_NUMBER"
            ? "invalidMobileNumber"
            : detail === "PASSWORDS_DO_NOT_MATCH"
              ? "passwordsDoNotMatch"
              : registrationError.code === "OTP_DELIVERY_UNAVAILABLE" ||
                  detail === "OTP_DELIVERY_UNAVAILABLE"
                ? "otpDeliveryUnavailable"
                : caught instanceof SessionEstablishmentError ||
                    detail === "SESSION_ESTABLISHMENT_FAILED"
                  ? "sessionEstablishmentFailed"
                  : "authenticationFailed";
        setError(t(existingAccountSignInRequired ? "accountAlreadyExistsSignIn" : key));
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
      const retryAfter =
        mode === "reset-phone"
          ? await requestPhonePasswordReset(phoneNumber)
          : await sendPhoneOtp(phoneNumber);
      const destination = maskedOtpDestination || maskMobileNumber(phoneNumber);
      setMaskedOtpDestination(destination);
      setOtp("");
      setMessage(t("otpSentTo", { destination }));
      setResendSeconds(retryAfter ?? 60);
    } catch (caught) {
      const feedback = otpFeedback(caught, "send");
      setResendSeconds(feedback.retryAfterSeconds ?? 0);
      setError(t(feedback.key));
    } finally {
      setSubmitting(false);
    }
  }

  const title =
    mode === "login"
      ? t("welcomeBack")
      : mode === "register"
        ? t("createBuyerAccount")
        : mode === "forgot"
          ? t("resetYourPassword")
          : mode === "reset-phone"
            ? t("chooseNewPassword")
            : t("verifyMobileNumber");
  const isVerificationStep = mode === "verify-phone" || mode === "reset-phone";
  const progressStep = isVerificationStep ? 1 : 0;
  const product = buyerProductIntent(new URLSearchParams(window.location.search));

  return (
    <main className="min-h-dvh grid grid-cols-1 min-[880px]:grid-cols-[minmax(280px,.8fr)_minmax(400px,1fr)] bg-white">
      <aside
        className="hidden min-[880px]:flex relative overflow-hidden p-[clamp(32px,5vw,72px)] flex-col justify-between bg-[linear-gradient(145deg,#14171c_0%,#421116_52%,#a6121a_100%)] text-white before:content-[''] before:absolute before:size-[520px] before:rounded-full before:border before:border-white/15 before:-right-[210px] before:-bottom-[250px] after:content-[''] after:absolute after:size-[280px] after:rounded-full after:border after:border-white/15 after:-left-[130px] after:top-[35%]"
        aria-hidden="true"
      >
        <div className="flex items-center gap-2.5 no-underline text-white min-w-[190px] relative z-10">
          <BrandLogo variant="white" className="h-16 xl:h-20" />
        </div>
        <div className="relative z-10 max-w-[460px] my-auto">
          <span className="block mb-4 text-brand-soft text-xs font-extrabold tracking-widest">
            {t("wholesaleMarketplace")}
          </span>
          <h1 className="m-0 font-display font-extrabold text-[clamp(36px,4vw,56px)] leading-[1.06] tracking-[-0.04em] text-balance">
            {t("buyerAuthTrustTitle")}
          </h1>
          <p className="max-w-[41ch] my-5 mb-[26px] text-brand-soft text-base leading-relaxed">
            {t("buyerAuthTrustCopy")}
          </p>
          <ul className="grid gap-[11px] m-0 p-0 list-none">
            <li className="flex items-center gap-2.5 text-white text-sm font-bold before:content-[''] before:size-2 before:rounded-full before:bg-brand-soft before:shadow-[0_0_0_5px_rgba(255,255,255,.12)]">
              {t("buyerAuthTrustPointOne")}
            </li>
            <li className="flex items-center gap-2.5 text-white text-sm font-bold before:content-[''] before:size-2 before:rounded-full before:bg-brand-soft before:shadow-[0_0_0_5px_rgba(255,255,255,.12)]">
              {t("buyerAuthTrustPointTwo")}
            </li>
          </ul>
        </div>
      </aside>
      <section className="grid place-items-center p-5 lg:p-10 min-h-dvh bg-[linear-gradient(145deg,#fff,#f7f9fc)] lg:bg-[radial-gradient(circle_at_90%_10%,rgba(237,28,36,.06),transparent_29%),#fff]">
        <div className="w-[min(480px,100%)]">
          <div className="flex items-center justify-between gap-5 mb-4">
            <div className="flex min-w-0 items-center gap-3">
              <a
                className="flex items-center gap-2.5 no-underline text-ink min-w-0 rounded-md focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-soft"
                href="/"
                aria-label={t("brandName")}
              >
                <BrandLogo />
              </a>
              <a
                href="/"
                className="hidden rounded-md text-xs font-bold text-ink-muted transition-colors hover:text-brand-dark focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-soft min-[520px]:inline"
              >
                {t("backToPortalOverview")}
              </a>
            </div>
            <LanguageSwitcher />
          </div>
          {product && (
            <div className="mb-4 flex items-center gap-2 bg-brand-soft text-brand-dark text-sm font-bold rounded-xl p-3">
              {t("registrationProductReturn", { id: product })}
            </div>
          )}
          {(mode === "register" || mode === "verify-phone") && (
            <ol
              className="hidden sm:flex items-start gap-0 m-0 mb-4 p-0 list-none"
              aria-label={t("buyerAuthProgress")}
            >
              {[t("createAccount"), t("buyerAuthStepVerify")].map((step, index) => (
                <li
                  key={step}
                  className={`relative flex-1 grid gap-1.5 text-[11px] font-extrabold text-center ${index <= progressStep ? "text-brand-dark" : "text-ink-muted"} not-last:after:content-[''] not-last:after:absolute not-last:after:top-[14px] not-last:after:left-[calc(50%+18px)] not-last:after:w-[calc(100%-36px)] not-last:after:h-0.5 not-last:after:bg-border ${index <= progressStep && index < 2 ? "not-last:after:bg-[linear-gradient(90deg,var(--color-brand),var(--color-border))]" : ""}`}
                  aria-current={index === progressStep ? "step" : undefined}
                >
                  <i
                    className={`relative z-10 size-[30px] mx-auto border rounded-full bg-white grid place-items-center not-italic ${index <= progressStep ? "border-brand bg-brand text-white shadow-[0_0_0_4px_var(--color-brand-soft)]" : "border-border text-ink-muted"}`}
                  >
                    {index + 1}
                  </i>
                  <span className="text-[10px]">{step}</span>
                </li>
              ))}
            </ol>
          )}
          <span className="hidden sm:block mb-2.5 text-brand-dark font-extrabold text-[11px] tracking-[0.14em] uppercase">
            {mode === "verify-phone" || mode === "reset-phone"
              ? t("mobileVerification")
              : t("securePortal")}
          </span>
          <h1 className="font-display font-extrabold text-[clamp(30px,4vw,42px)] tracking-[-0.035em] my-[7px] mb-[3px] text-balance">
            {title}
          </h1>
          <p className="m-0 text-ink-muted text-sm leading-relaxed mb-3">
            {mode === "verify-phone"
              ? t("enterSmsOtp")
              : mode === "reset-phone"
                ? t("smsResetDesc")
                : mode === "register"
                  ? t("mobileRegistrationDesc")
                  : mode === "forgot"
                    ? t("resetIdentifierDesc")
                    : t("mobileSignInDesc")}
          </p>
          <form
            onInput={mode === "register" ? () => onMilestone?.("registration_started") : undefined}
            onSubmit={submit}
            aria-busy={busy}
          >
            {mode === "register" && (
              <>
                <label className="block text-[13px] leading-snug font-bold text-ink-muted my-3.5 mb-1.5">
                  {t("mobileNumber")}
                  <div className="h-[50px] border border-border bg-white rounded-xl flex items-center px-3 gap-2.5 text-ink-subtle mt-1.5 focus-within:border-brand focus-within:shadow-[0_0_0_4px_rgba(237,28,36,.10)]">
                    <input
                      required
                      type="tel"
                      inputMode="tel"
                      aria-invalid={badMobile}
                      aria-describedby={badMobile ? "registration-badMobile" : undefined}
                      onBlur={() =>
                        setPhoneNumber(normalizeSriLankanMobile(phoneNumber) ?? phoneNumber)
                      }
                      name="phone"
                      value={phoneNumber}
                      onChange={(event) => setPhoneNumber(event.target.value)}
                      autoComplete="tel"
                      placeholder="07XXXXXXXX…"
                      disabled={busy}
                      className="min-w-0 flex-1 border-0 outline-none bg-transparent text-ink text-[13px]"
                    />
                  </div>
                </label>
                {badMobile && (
                  <p
                    className="text-xs font-semibold text-red-700"
                    role="status"
                    id="registration-badMobile"
                  >
                    {t("invalidMobileNumber")}
                  </p>
                )}
                <div className="grid gap-3 sm:grid-cols-2 mt-3">
                  {(
                    [
                      ["signupYourName", "name", contactName, setContactName, 120],
                      ["signupBusinessName", "organization", businessName, setBusinessName, 160],
                    ] as const
                  ).map(([label, field, value, setValue, limit]) => (
                    <label key={field} className="min-w-0 text-[13px] font-bold text-ink-muted">
                      {t(label)}
                      <input
                        type="text"
                        required
                        onInvalid={() => setShowNameErrors(true)}
                        aria-invalid={showNameErrors && !value.trim()}
                        aria-describedby={
                          showNameErrors && !value.trim() ? field + "-error" : undefined
                        }
                        name={field}
                        autoComplete={field}
                        value={value}
                        onChange={(event) => setValue(event.target.value)}
                        maxLength={limit}
                        disabled={busy}
                        className="block w-full h-[50px] mt-1.5 rounded-xl border border-border bg-white px-3 text-base font-normal text-ink focus:border-brand focus:ring-4 focus:ring-brand-soft"
                      />
                      {showNameErrors && !value.trim() && (
                        <span
                          id={field + "-error"}
                          role="alert"
                          className="block mt-1 text-xs text-red-700"
                        >
                          {t(field === "name" ? "contactNameRequired" : "businessNameRequired")}
                        </span>
                      )}
                    </label>
                  ))}
                </div>
              </>
            )}
            {(mode === "login" || mode === "forgot") && (
              <label className="block text-[13px] leading-snug font-bold text-ink-muted my-3.5 mb-1.5">
                {t("emailOrMobile")}
                <div className="h-[50px] border border-border bg-white rounded-xl flex items-center px-3 gap-2.5 text-ink-subtle mt-1.5 focus-within:border-brand focus-within:shadow-[0_0_0_4px_rgba(237,28,36,.10)]">
                  <input
                    required
                    id="buyer-auth-identifier"
                    name="identifier"
                    spellCheck={false}
                    value={identifier}
                    onChange={(event) => setIdentifier(event.target.value)}
                    autoComplete="username"
                    disabled={busy}
                    className="min-w-0 flex-1 border-0 outline-none bg-transparent text-ink text-[13px]"
                  />
                </div>
              </label>
            )}
            {(mode === "login" || mode === "register") && (
              <PasswordField
                label={t("password")}
                required
                minLength={mode === "register" ? PASSWORD_MIN_LENGTH : undefined}
                maxLength={mode === "register" ? PASSWORD_MAX_LENGTH : undefined}
                name="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                disabled={busy}
              />
            )}
            {badPassword && (
              <p className="text-xs font-semibold text-red-700" role="status">
                {t("registrationPasswordLength", {
                  min: PASSWORD_MIN_LENGTH,
                  max: PASSWORD_MAX_LENGTH,
                })}
              </p>
            )}
            {(mode === "verify-phone" || mode === "reset-phone") && (
              <SegmentedOtpInput
                label={t("verificationCode")}
                value={otp}
                onChange={setOtp}
                autoComplete="one-time-code"
                disabled={busy}
                invalid={!!error}
              />
            )}
            {mode === "reset-phone" && (
              <>
                <PasswordField
                  label={t("newPassword")}
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  maxLength={PASSWORD_MAX_LENGTH}
                  name="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  autoComplete="new-password"
                  disabled={busy}
                />
                <PasswordField
                  label={t("confirmPassword")}
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  maxLength={PASSWORD_MAX_LENGTH}
                  name="confirm-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  autoComplete="new-password"
                  disabled={busy}
                />
              </>
            )}
            {error && (
              <div
                className="bg-error-soft text-error-text border border-error/20 rounded-md px-2.5 py-2 text-[13px] leading-snug mt-0"
                role="alert"
              >
                {error}
              </div>
            )}
            {message && (
              <div
                className="bg-blue-50 text-blue-800 border border-blue-200 rounded-md px-2.5 py-2 text-[13px] leading-snug mt-0 break-words"
                role="status"
              >
                {message}
              </div>
            )}
            <button
              className="w-full min-h-[50px] mt-4 border-0 bg-brand text-white rounded-xl flex items-center justify-center gap-2 px-3.5 py-3 text-sm font-bold hover:bg-brand-dark hover:shadow-[0_8px_20px_rgba(181,18,26,.2)] disabled:opacity-72 disabled:cursor-not-allowed cursor-pointer"
              type="submit"
              disabled={busy}
            >
              {busy
                ? t("submitting")
                : mode === "login"
                  ? t("signInToPortal")
                  : mode === "register"
                    ? t("continue")
                    : mode === "forgot"
                      ? t("continue")
                      : mode === "reset-phone"
                        ? t("updatePassword")
                        : t("verifyAndContinue")}
            </button>
          </form>
          <div className="flex justify-between gap-3 mt-[22px]">
            {mode === "login" && (
              <>
                <button
                  type="button"
                  onClick={() => changeMode("forgot")}
                  disabled={busy}
                  className="min-h-11 border-0 bg-transparent text-brand text-[13px] font-bold px-1 hover:underline hover:text-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-md disabled:text-ink-subtle disabled:cursor-not-allowed cursor-pointer transition-colors"
                >
                  {t("forgotPassword")}
                </button>
                <button
                  type="button"
                  onClick={() => changeMode("register")}
                  disabled={busy}
                  className="min-h-11 border-0 bg-transparent text-brand text-[13px] font-bold px-1 hover:underline hover:text-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-md disabled:text-ink-subtle disabled:cursor-not-allowed cursor-pointer transition-colors"
                >
                  {t("createBuyerAccount")}
                </button>
              </>
            )}
            {(mode === "verify-phone" || mode === "reset-phone") && (
              <button
                type="button"
                onClick={() => void resendOtp()}
                disabled={busy || resendSeconds > 0}
                className="min-h-11 border-0 bg-transparent text-brand text-[13px] font-bold px-1 hover:underline hover:text-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-md disabled:text-ink-subtle disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                {resendSeconds > 0 ? t("resendIn", { seconds: resendSeconds }) : t("resendCode")}
              </button>
            )}
            {(mode === "verify-phone" || mode === "reset-phone") && (
              <button
                type="button"
                onClick={() => {
                  if (mode === "reset-phone") {
                    setNewPassword("");
                    setConfirmPassword("");
                    changeMode("forgot");
                  } else {
                    changeMode("register");
                  }
                }}
                disabled={busy}
                className="min-h-11 border-0 bg-transparent text-brand text-[13px] font-bold px-1 hover:underline hover:text-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-md disabled:text-ink-subtle disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                {t(mode === "reset-phone" ? "useAnotherMobileNumber" : "newMobileNumber")}
              </button>
            )}
            {mode !== "login" && (
              <button
                type="button"
                onClick={() => changeMode("login")}
                disabled={busy}
                className="min-h-11 border-0 bg-transparent text-brand text-[13px] font-bold px-1 hover:underline hover:text-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-md disabled:text-ink-subtle disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                {t("backToSignIn")}
              </button>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
