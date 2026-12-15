import AccountSecurityPanel from "./AccountSecurityPanel";
import { isSupportSession } from "../../auth/support-session";
import Dialog from "./Dialog";
import { localizeErrorCode, useLanguage, type TranslationKey } from "../../i18n";
import {
  requestBuyerEmailVerification,
  sendPhoneOtp,
  verifyPhoneOtp,
} from "../../auth/auth-client";
import { updateProfile, type ProfileFields } from "../../api/auth";
import type { User } from "../../types";
import { useAuth } from "../../contexts/AuthContext";
import { useUpdateBlocker } from "../../pwa/useUpdateBlocker";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { otpFeedback } from "../../auth/otp-feedback";

type Props = {
  user: User;
  onClose: () => void;
  channelSettings?: ReactNode;
};

type ProfileField =
  | "business_name"
  | "contact_name"
  | "province"
  | "district"
  | "city"
  | "street_address"
  | "business_type";

type RequiredProfileField = "business_name" | "contact_name";

function getErrorCode(cause: unknown): string | null {
  if (!cause || typeof cause !== "object") return null;
  const code = (cause as { code?: unknown }).code;
  if (typeof code === "string" && code) return code;
  const message = cause instanceof Error ? cause.message : "";
  return /^[A-Z][A-Z0-9_]+$/.test(message) ? message : null;
}

function profileFormFromUser(user: User) {
  return {
    business_name: user.business_name ?? "",
    contact_name: user.contact_name ?? user.name ?? "",
    province: user.province ?? "",
    district: user.district ?? "",
    city: user.city ?? "",
    street_address: user.street_address ?? "",
    business_type: user.business_type ?? "",
  };
}

export default function ProfileModal(props: Props) {
  return <AccountProfileModal key={`${props.user.role}:${props.user.id}`} {...props} />;
}

function AccountProfileModal({ user, onClose, channelSettings }: Props) {
  const { t, language } = useLanguage();
  const { logout, refreshUser } = useAuth();
  const [requestError, setRequestError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<RequiredProfileField, string>>>({});
  const [form, setForm] = useState(() => profileFormFromUser(user));
  const [initialForm, setInitialForm] = useState(() => profileFormFromUser(user));
  const previousUser = useRef(user);
  const [saving, setSaving] = useState(false);

  const [phoneDraft, setPhoneDraft] = useState("");
  const [phoneOtp, setPhoneOtp] = useState("");
  const [phoneStep, setPhoneStep] = useState<"idle" | "verify">("idle");
  const [phoneSaving, setPhoneSaving] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [emailDraft, setEmailDraft] = useState("");
  const [emailPending, setEmailPending] = useState(false);
  const [emailSaving, setEmailSaving] = useState(false);
  const [discardPromptOpen, setDiscardPromptOpen] = useState(false);
  const businessNameRef = useRef<HTMLInputElement>(null);
  const contactNameRef = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);
  const phoneSavingRef = useRef(false);
  const emailSavingRef = useRef(false);
  const profileDirty =
    user.role === "buyer" &&
    (Object.entries(form).some(
      ([name, value]) => value.trim() !== initialForm[name as ProfileField].trim(),
    ) ||
      Boolean(emailDraft.trim()) ||
      Boolean(phoneDraft.trim()) ||
      Boolean(phoneOtp) ||
      phoneStep === "verify" ||
      emailPending);
  useUpdateBlocker(profileDirty, "dirty_form", "buyer_profile");

  useEffect(() => {
    if (profileDirty || previousUser.current === user) return;
    previousUser.current = user;
    const nextForm = profileFormFromUser(user);
    setForm(nextForm);
    setInitialForm(nextForm);
  }, [profileDirty, user]);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setTimeout(() => setResendSeconds((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendSeconds]);

  useEffect(() => {
    if (!profileDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [profileDirty]);

  function safeRequestError(cause: unknown, fallback: TranslationKey): string {
    const code = getErrorCode(cause);
    const localized = localizeErrorCode(language, code);
    if (localized) return localized;
    const fallbackByCode: Partial<Record<string, TranslationKey>> = {
      EMAIL_ALREADY_IN_USE: "emailAlreadyInUse",
      INVALID_PHONE_NUMBER: "invalidMobileNumber",
      OTP_SEND_FAILED: "otpSendFailed",
      INVALID_OTP: "invalidOtp",
      OTP_INVALID: "invalidOtp",
      OTP_EXPIRED: "invalidOtp",
    };
    return t(fallbackByCode[code ?? ""] ?? fallback);
  }

  function clearFeedback() {
    setRequestError("");
    setStatusMessage("");
  }

  async function saveProfile(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || savingRef.current) return;
    clearFeedback();
    const nextFieldErrors: Partial<Record<RequiredProfileField, string>> = {};
    if (initialForm.business_name.trim() && !form.business_name.trim())
      nextFieldErrors.business_name = t("businessNameRequired");
    if (initialForm.contact_name.trim() && !form.contact_name.trim())
      nextFieldErrors.contact_name = t("contactNameRequired");
    setFieldErrors(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length) {
      if (nextFieldErrors.business_name) businessNameRef.current?.focus();
      else contactNameRef.current?.focus();
      return;
    }
    const fields = Object.fromEntries(
      Object.entries(form)
        .filter(([name, value]) => value.trim() !== initialForm[name as ProfileField].trim())
        .map(([name, value]) => [name, value.trim() || null]),
    ) as ProfileFields;
    if (!Object.keys(fields).length) return;
    savingRef.current = true;
    setSaving(true);
    let profileSaved = false;
    try {
      const updatedUser = await updateProfile(fields);
      profileSaved = true;
      const nextForm = profileFormFromUser(updatedUser);
      setForm(nextForm);
      setInitialForm(nextForm);
      setFieldErrors({});
      await refreshUser();
      setStatusMessage(t("profileSaved"));
    } catch (error) {
      if (profileSaved) setStatusMessage(t("profileSavedRefreshPending"));
      else setRequestError(safeRequestError(error, "unableSubmitProfile"));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function startPhoneUpdate() {
    if (phoneSaving || phoneSavingRef.current || resendSeconds > 0) return;
    phoneSavingRef.current = true;
    setPhoneSaving(true);
    clearFeedback();
    try {
      const retryAfter = await sendPhoneOtp(phoneDraft);
      setResendSeconds(retryAfter ?? 60);
      setPhoneOtp("");
      setPhoneStep("verify");
      setStatusMessage(t("otpSent"));
    } catch (error) {
      const feedback = otpFeedback(error, "send", true);
      setResendSeconds(feedback.retryAfterSeconds ?? 0);
      setRequestError(t(feedback.key));
      if (feedback.key === "authOtpSessionExpired") void logout();
    } finally {
      phoneSavingRef.current = false;
      setPhoneSaving(false);
    }
  }

  async function completePhoneUpdate() {
    if (phoneSaving || phoneSavingRef.current) return;
    phoneSavingRef.current = true;
    setPhoneSaving(true);
    clearFeedback();
    try {
      await verifyPhoneOtp(phoneDraft, phoneOtp, true);
      await refreshUser();
      setPhoneStep("idle");
      setPhoneDraft("");
      setPhoneOtp("");
      setStatusMessage(t("mobileUpdated"));
    } catch (error) {
      const feedback = otpFeedback(error, "verify", true);
      if (feedback.key === "authOtpSessionExpired") void logout();
      setRequestError(t(feedback.key));
    } finally {
      phoneSavingRef.current = false;
      setPhoneSaving(false);
    }
  }

  function requestClose() {
    if (
      saving ||
      savingRef.current ||
      phoneSaving ||
      phoneSavingRef.current ||
      emailSaving ||
      emailSavingRef.current
    )
      return;
    if (profileDirty) {
      setDiscardPromptOpen(true);
      return;
    }
    onClose();
  }

  async function sendEmailVerification() {
    if (emailSaving || emailSavingRef.current) return;
    emailSavingRef.current = true;
    setEmailSaving(true);
    clearFeedback();
    try {
      await requestBuyerEmailVerification(emailDraft);
      setEmailPending(true);
      setStatusMessage(t("emailVerificationSent"));
    } catch (error) {
      setRequestError(safeRequestError(error, "emailVerificationFailed"));
    } finally {
      emailSavingRef.current = false;
      setEmailSaving(false);
    }
  }

  function handleEmailVerificationSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (emailSaving) return;
    if (!event.currentTarget.checkValidity()) {
      event.currentTarget.reportValidity();
      return;
    }
    void sendEmailVerification();
  }

  function handlePhoneSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (phoneSaving) return;
    if (!event.currentTarget.checkValidity()) {
      event.currentTarget.reportValidity();
      return;
    }
    void (phoneStep === "verify" ? completePhoneUpdate() : startPhoneUpdate());
  }

  const setField = (name: ProfileField) => (event: React.ChangeEvent<HTMLInputElement>) => {
    if (saving || savingRef.current) return;
    setForm((current) => ({ ...current, [name]: event.target.value }));
    if (name === "business_name" || name === "contact_name") {
      setFieldErrors((current) => ({ ...current, [name]: undefined }));
    }
    clearFeedback();
  };

  function discardChanges() {
    setDiscardPromptOpen(false);
    setForm(initialForm);
    setFieldErrors({});
    setEmailDraft("");
    setEmailPending(false);
    setPhoneDraft("");
    setPhoneOtp("");
    setPhoneStep("idle");
    setResendSeconds(0);
    clearFeedback();
    onClose();
  }

  return (
    <>
      <Dialog
        kicker={t("account")}
        title={user.name}
        closeLabel={t("close")}
        onClose={requestClose}
        className="w-[min(520px,calc(100%-28px))]"
      >
        <div className="p-4 rounded-[10px] bg-surface-muted">
          <span className="block mb-2.5 text-brand-dark font-extrabold text-[11px] tracking-[0.14em] uppercase">
            {t("accountStatus")}
          </span>
          <h3 className="font-display text-xl font-bold mt-1 mb-0.5">
            {user.role === "catalog_staff"
              ? t("catalogStaff")
              : user.role === "admin"
                ? t("systemAdministrator")
                : t("verifiedBuyer")}
          </h3>
          <p className="m-0 text-ink-muted text-[13px] break-words">{user.email ?? user.phone}</p>
        </div>
        <div className="grid gap-2 text-ink-muted text-[13px] leading-relaxed">
          <div>
            <b className="text-ink">{t("role")}:</b> {user.role}
          </div>
          <div>
            <b className="text-ink">{t("status")}:</b> {user.status}
          </div>
          <div>
            <b className="text-ink">{t("contact")}:</b> {user.email ?? user.phone}
          </div>
          {user.role === "buyer" && (
            <div>
              <b className="text-ink">{t("mobileNumber")}:</b> {user.phone ?? t("notProvided")}{" "}
              {user.phone_verified ? `(${t("verified")})` : ""}
            </div>
          )}
        </div>

        {channelSettings}
        {user.role === "buyer" && (
          <form onSubmit={saveProfile} className="mt-1" aria-busy={saving} noValidate>
            <fieldset disabled={saving} className="border-0 p-0 m-0 min-w-0">
              <legend className="block mb-2.5 text-brand-dark font-extrabold text-[11px] tracking-[0.14em] uppercase">
                {t("businessProfile")}
              </legend>
              <label className="block font-bold text-ink-muted text-xs mb-3.5">
                {t("businessName")}{" "}
                <input
                  name="business-name"
                  id="profile-business-name"
                  required={!!initialForm.business_name.trim()}
                  autoComplete="organization"
                  value={form.business_name}
                  onChange={setField("business_name")}
                  maxLength={160}
                  ref={businessNameRef}
                  aria-invalid={Boolean(fieldErrors.business_name)}
                  aria-describedby={
                    fieldErrors.business_name ? "profile-business-name-error" : undefined
                  }
                  className="mt-1.5 block w-full h-11 border border-border rounded-md px-2.5 outline-none bg-white text-ink text-[13px] focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/15"
                />
                {fieldErrors.business_name && (
                  <small
                    id="profile-business-name-error"
                    className="mt-1 block text-xs font-semibold text-error-text"
                    role="alert"
                  >
                    {fieldErrors.business_name}
                  </small>
                )}
              </label>
              <label className="block font-bold text-ink-muted text-xs mb-3.5">
                {t("contactName")}{" "}
                <input
                  name="contact-name"
                  id="profile-contact-name"
                  required={!!initialForm.contact_name.trim()}
                  autoComplete="name"
                  value={form.contact_name}
                  onChange={setField("contact_name")}
                  maxLength={120}
                  ref={contactNameRef}
                  aria-invalid={Boolean(fieldErrors.contact_name)}
                  aria-describedby={
                    fieldErrors.contact_name ? "profile-contact-name-error" : undefined
                  }
                  className="mt-1.5 block w-full h-11 border border-border rounded-md px-2.5 outline-none bg-white text-ink text-[13px] focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/15"
                />
                {fieldErrors.contact_name && (
                  <small
                    id="profile-contact-name-error"
                    className="mt-1 block text-xs font-semibold text-error-text"
                    role="alert"
                  >
                    {fieldErrors.contact_name}
                  </small>
                )}
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block font-bold text-ink-muted text-xs mb-3.5">
                  {t("district")}{" "}
                  <input
                    name="district"
                    autoComplete="address-level2"
                    value={form.district}
                    onChange={setField("district")}
                    maxLength={80}
                    className="mt-1.5 block w-full h-11 border border-border rounded-md px-2.5 outline-none bg-white text-ink text-[13px] focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/15"
                  />
                </label>
                <label className="block font-bold text-ink-muted text-xs mb-3.5">
                  {t("businessType")}{" "}
                  <input
                    name="business-type"
                    autoComplete="off"
                    value={form.business_type}
                    onChange={setField("business_type")}
                    maxLength={80}
                    className="mt-1.5 block w-full h-11 border border-border rounded-md px-2.5 outline-none bg-white text-ink text-[13px] focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/15"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2 border-t border-border pt-[15px]">
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-11 border-0 bg-brand-btn text-white rounded-md px-3.5 py-2.5 text-xs font-bold hover:bg-brand-btn-hover disabled:opacity-60 cursor-pointer"
                >
                  {saving ? t("saving") : t("saveProfile")}
                </button>
              </div>
              {saving && (
                <span className="sr-only" role="status" aria-live="polite">
                  {t("saving")}
                </span>
              )}
            </fieldset>
          </form>
        )}

        {user.role === "buyer" && (
          <form className="mt-1" onSubmit={handleEmailVerificationSubmit} aria-busy={emailSaving}>
            <span className="block mb-2.5 text-brand-dark font-extrabold text-[11px] tracking-[0.14em] uppercase">
              {t("emailAddress")}
            </span>
            {user.email ? (
              <div className="grid gap-2 text-ink-muted text-[13px] leading-relaxed">
                <div>{user.email}</div>
                <span className="w-max px-2 py-1 rounded-full text-[11px] font-bold bg-success-soft text-success-text">
                  {user.email_verified ? t("emailVerified") : t("emailUnverified")}
                </span>
              </div>
            ) : (
              <>
                <label className="block font-bold text-ink-muted text-xs mb-3.5">
                  {t("addEmailAddress")}{" "}
                  <input
                    type="email"
                    name="email"
                    id="profile-email"
                    autoComplete="email"
                    spellCheck={false}
                    value={emailDraft}
                    onChange={(event) => {
                      setEmailDraft(event.target.value);
                      clearFeedback();
                    }}
                    disabled={emailSaving}
                    required
                    className="mt-1.5 block w-full h-11 border border-border rounded-md px-2.5 outline-none bg-white text-ink text-[13px] focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/15 disabled:opacity-60"
                  />
                </label>
                {emailPending && (
                  <p className="rounded-md bg-blue-50 text-blue-800 border border-blue-200 px-2.5 py-2 text-xs leading-relaxed mt-2.5 break-words">
                    {t("emailVerificationPending")}
                  </p>
                )}
                <div className="flex justify-end gap-2 border-t border-border pt-[15px]">
                  <button
                    type="submit"
                    disabled={emailSaving}
                    className="border border-border bg-white text-ink-muted rounded-md px-3.5 py-2.5 text-xs disabled:opacity-60 cursor-pointer"
                  >
                    {emailSaving
                      ? t("submitting")
                      : emailPending
                        ? t("resendEmailVerification")
                        : t("sendVerificationCode")}
                  </button>
                </div>
              </>
            )}
          </form>
        )}

        {user.role === "buyer" && (
          <form className="mt-1" onSubmit={handlePhoneSubmit} aria-busy={phoneSaving}>
            <span className="block mb-2.5 text-brand-dark font-extrabold text-[11px] tracking-[0.14em] uppercase">
              {t("mobileVerification")}
            </span>
            <label className="block font-bold text-ink-muted text-xs mb-3.5">
              {t("newMobileNumber")}{" "}
              <input
                type="tel"
                name="phone"
                id="profile-phone"
                autoComplete="tel"
                placeholder="07XXXXXXXX…"
                value={phoneDraft}
                onChange={(event) => {
                  setPhoneDraft(event.target.value);
                  clearFeedback();
                }}
                disabled={phoneSaving || phoneStep === "verify"}
                required
                className="mt-1.5 block w-full h-11 border border-border rounded-md px-2.5 outline-none bg-white text-ink text-[13px] focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/15 disabled:opacity-60"
              />
            </label>
            {phoneStep === "verify" && (
              <label className="block font-bold text-ink-muted text-xs mb-3.5">
                {t("verificationCode")}{" "}
                <input
                  name="phone-otp"
                  id="profile-phone-otp"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  minLength={6}
                  maxLength={6}
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  value={phoneOtp}
                  onChange={(event) => {
                    setPhoneOtp(event.target.value.replace(/\D/g, ""));
                    clearFeedback();
                  }}
                  required
                  className="mt-1.5 block w-full h-11 border border-border rounded-md px-2.5 outline-none bg-white text-ink text-[13px] focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/15"
                />
              </label>
            )}
            {phoneStep === "verify" && (
              <div className="flex flex-wrap justify-end gap-2 mb-3.5">
                <button
                  type="button"
                  disabled={phoneSaving || resendSeconds > 0}
                  onClick={() => void startPhoneUpdate()}
                  className="min-h-11 border-0 bg-transparent text-brand text-xs font-bold px-1 hover:underline hover:text-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-md disabled:text-ink-subtle disabled:cursor-not-allowed"
                >
                  {resendSeconds > 0 ? t("resendIn", { seconds: resendSeconds }) : t("resendCode")}
                </button>
                <button
                  type="button"
                  disabled={phoneSaving}
                  onClick={() => {
                    setPhoneStep("idle");
                    setPhoneOtp("");
                    clearFeedback();
                  }}
                  className="min-h-11 border-0 bg-transparent text-brand text-xs font-bold px-1 hover:underline hover:text-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-md disabled:text-ink-subtle disabled:cursor-not-allowed"
                >
                  {t("useAnotherMobileNumber")}
                </button>
              </div>
            )}
            {phoneStep === "idle" && resendSeconds > 0 && (
              <p role="status" className="mb-3 text-sm text-ink-muted">
                {t("resendIn", { seconds: resendSeconds })}
              </p>
            )}
            <div className="flex justify-end gap-2 border-t border-border pt-[15px]">
              <button
                type="submit"
                disabled={phoneSaving || (phoneStep === "idle" && resendSeconds > 0)}
                className="border border-border bg-white text-ink-muted rounded-md px-3.5 py-2.5 text-xs disabled:opacity-60 cursor-pointer"
              >
                {phoneSaving
                  ? t("submitting")
                  : phoneStep === "verify"
                    ? t("verifyAndContinue")
                    : t("sendVerificationCode")}
              </button>
            </div>
          </form>
        )}

        {user.id > 0 && !isSupportSession() && <AccountSecurityPanel />}
        <div className="flex justify-end gap-2 border-t border-border pt-[15px]">
          <button
            type="button"
            disabled={saving || phoneSaving || emailSaving}
            onClick={requestClose}
            className="border border-border bg-white text-ink-muted rounded-md px-3.5 py-2.5 text-xs cursor-pointer disabled:opacity-60"
          >
            {t("closeProfile")}
          </button>
        </div>
        {requestError && (
          <div
            className="rounded-md bg-red-50 text-error-text border border-red-200 px-2.5 py-2 text-xs leading-relaxed mt-2.5 break-words"
            role="alert"
            aria-live="assertive"
          >
            {requestError}
          </div>
        )}
        {statusMessage && (
          <div
            className="rounded-md bg-blue-50 text-blue-800 border border-blue-200 px-2.5 py-2 text-xs leading-relaxed mt-2.5 break-words"
            role="status"
            aria-live="polite"
          >
            {statusMessage}
          </div>
        )}
      </Dialog>
      {discardPromptOpen && (
        <Dialog
          kicker={t("account")}
          title={t("unsavedProfileChanges")}
          closeLabel={t("close")}
          onClose={() => setDiscardPromptOpen(false)}
        >
          <div className="space-y-4">
            <p className="text-sm leading-6 text-ink-muted">{t("unsavedProfileChanges")}</p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                className="min-h-11 rounded-lg border border-border bg-white px-4 text-xs font-bold text-ink hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                onClick={() => setDiscardPromptOpen(false)}
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                className="min-h-11 rounded-lg border border-error/20 bg-error-soft px-4 text-xs font-bold text-error-text hover:bg-error-soft/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error"
                onClick={() => {
                  discardChanges();
                }}
              >
                {t("discardChanges")}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
