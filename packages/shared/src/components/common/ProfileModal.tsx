import Dialog from "./Dialog";
import { useLanguage } from "../../i18n";
import {
  authClient,
  requestBuyerEmailVerification,
  sendPhoneOtp,
  verifyPhoneOtp,
} from "../../auth/auth-client";
import { updateProfile, type ProfileFields } from "../../api/auth";
import type { User } from "../../types";
import { useAuth } from "../../contexts/AuthContext";
import { useEffect, useState } from "react";

type Props = {
  user: User;
  onClose: () => void;
};

const EMPTY_FORM = {
  business_name: "",
  contact_name: "",
  province: "",
  district: "",
  city: "",
  street_address: "",
  business_type: "",
};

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

export default function ProfileModal({ user, onClose }: Props) {
  const { t } = useLanguage();
  const { refreshUser } = useAuth();
  const [message, setMessage] = useState("");
  const [form, setForm] = useState(() => profileFormFromUser(user));
  const [saving, setSaving] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [phoneDraft, setPhoneDraft] = useState("");
  const [phoneOtp, setPhoneOtp] = useState("");
  const [phoneStep, setPhoneStep] = useState<"idle" | "verify">("idle");
  const [phoneSaving, setPhoneSaving] = useState(false);
  const [emailDraft, setEmailDraft] = useState("");
  const [emailPending, setEmailPending] = useState(false);
  const [emailSaving, setEmailSaving] = useState(false);

  useEffect(() => {
    setForm(profileFormFromUser(user));
  }, [user]);

  async function revokeOtherSessions() {
    if (revoking) return;
    setRevoking(true);
    try {
      const result = await authClient.revokeSessions();
      setMessage(
        result.error ? t("sessionsRevokeFailed") : t("sessionsRevoked"),
      );
    } catch {
      setMessage(t("sessionsRevokeFailed"));
    } finally {
      setRevoking(false);
    }
  }

  async function saveProfile(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(
      Object.entries(form).filter(([, value]) => value.trim() !== ""),
    ) as ProfileFields;
    if (!Object.keys(fields).length) return;
    setSaving(true);
    setMessage("");
    try {
      await updateProfile(fields);
      await refreshUser();
      setMessage(t("profileSaved"));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("unableLoad"));
    } finally {
      setSaving(false);
    }
  }

  async function startPhoneUpdate() {
    if (phoneSaving) return;
    setPhoneSaving(true);
    setMessage("");
    try {
      await sendPhoneOtp(phoneDraft);
      setPhoneStep("verify");
      setMessage(t("otpSent"));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("otpSendFailed"));
    } finally {
      setPhoneSaving(false);
    }
  }

  async function completePhoneUpdate() {
    if (phoneSaving) return;
    setPhoneSaving(true);
    setMessage("");
    try {
      await verifyPhoneOtp(phoneDraft, phoneOtp, true);
      await refreshUser();
      setPhoneStep("idle");
      setPhoneDraft("");
      setPhoneOtp("");
      setMessage(t("mobileUpdated"));
    } catch {
      setMessage(t("invalidOtp"));
    } finally {
      setPhoneSaving(false);
    }
  }

  async function sendEmailVerification() {
    if (emailSaving || !emailDraft.trim()) return;
    setEmailSaving(true);
    setMessage("");
    try {
      await requestBuyerEmailVerification(emailDraft);
      setEmailPending(true);
      setMessage(t("emailVerificationSent"));
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      setMessage(
        code === "EMAIL_ALREADY_IN_USE"
          ? t("emailAlreadyInUse")
          : t("emailVerificationFailed"),
      );
    } finally {
      setEmailSaving(false);
    }
  }

  const setField =
    (name: keyof typeof EMPTY_FORM) =>
    (event: React.ChangeEvent<HTMLInputElement>) =>
      setForm((current) => ({ ...current, [name]: event.target.value }));

  return (
    <Dialog
      kicker={t("account")}
      title={user.name}
      closeLabel={t("close")}
      onClose={onClose}
      className="w-[min(520px,calc(100%-28px))]"
    >
      <div className="p-4 rounded-[10px] bg-surface-muted">
        <span className="block mb-2.5 text-brand-dark font-extrabold text-[11px] tracking-[0.14em] uppercase">
          {t("accountStatus")}
        </span>
        <h3 className="font-display text-xl font-bold mt-1 mb-0.5">
          {user.role === "admin"
            ? t("systemAdministrator")
            : t("verifiedBuyer")}
        </h3>
        <p className="m-0 text-ink-muted text-[13px] break-words">
          {user.email ?? user.phone}
        </p>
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
            <b className="text-ink">{t("mobileNumber")}:</b>{" "}
            {user.phone ?? t("notProvided")}{" "}
            {user.phone_verified ? `(${t("verified")})` : ""}
          </div>
        )}
      </div>

      {user.role === "buyer" && (
        <form onSubmit={saveProfile} className="mt-1" aria-busy={saving}>
          <span className="block mb-2.5 text-brand-dark font-extrabold text-[11px] tracking-[0.14em] uppercase">
            {t("businessProfile")}
          </span>
          <label className="block font-bold text-ink-muted text-xs mb-3.5">
            {t("businessName")}{" "}
            <input
              name="business-name"
              autoComplete="organization"
              value={form.business_name}
              onChange={setField("business_name")}
              maxLength={160}
              className="mt-1.5 block w-full h-11 border border-border rounded-md px-2.5 outline-none bg-white text-ink text-[13px] focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/15"
            />
          </label>
          <label className="block font-bold text-ink-muted text-xs mb-3.5">
            {t("contactName")}{" "}
            <input
              name="contact-name"
              autoComplete="name"
              value={form.contact_name}
              onChange={setField("contact_name")}
              maxLength={120}
              className="mt-1.5 block w-full h-11 border border-border rounded-md px-2.5 outline-none bg-white text-ink text-[13px] focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/15"
            />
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
              className="border-0 bg-brand text-white rounded-md px-3.5 py-2.5 text-xs font-bold disabled:opacity-60 cursor-pointer"
            >
              {saving ? t("saving") : t("saveProfile")}
            </button>
          </div>
        </form>
      )}

      {user.role === "buyer" && (
        <div className="mt-1">
          <span className="block mb-2.5 text-brand-dark font-extrabold text-[11px] tracking-[0.14em] uppercase">
            {t("emailAddress")}
          </span>
          {user.email ? (
            <div className="grid gap-2 text-ink-muted text-[13px] leading-relaxed">
              <div>{user.email}</div>
              <span className="w-max px-2 py-1 rounded-full text-[11px] font-bold bg-success-soft text-success-text">
                {user.email_verified
                  ? t("emailVerified")
                  : t("emailUnverified")}
              </span>
            </div>
          ) : (
            <>
              <label className="block font-bold text-ink-muted text-xs mb-3.5">
                {t("addEmailAddress")}{" "}
                <input
                  type="email"
                  name="email"
                  autoComplete="email"
                  spellCheck={false}
                  value={emailDraft}
                  onChange={(event) => setEmailDraft(event.target.value)}
                  disabled={emailSaving}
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
                  type="button"
                  disabled={emailSaving || !emailDraft.trim()}
                  onClick={() => void sendEmailVerification()}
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
        </div>
      )}

      {user.role === "buyer" && (
        <div className="mt-1">
          <span className="block mb-2.5 text-brand-dark font-extrabold text-[11px] tracking-[0.14em] uppercase">
            {t("mobileVerification")}
          </span>
          <label className="block font-bold text-ink-muted text-xs mb-3.5">
            {t("newMobileNumber")}{" "}
            <input
              type="tel"
              name="phone"
              autoComplete="tel"
              placeholder="07XXXXXXXX…"
              value={phoneDraft}
              onChange={(event) => setPhoneDraft(event.target.value)}
              disabled={phoneSaving || phoneStep === "verify"}
              className="mt-1.5 block w-full h-11 border border-border rounded-md px-2.5 outline-none bg-white text-ink text-[13px] focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/15 disabled:opacity-60"
            />
          </label>
          {phoneStep === "verify" && (
            <label className="block font-bold text-ink-muted text-xs mb-3.5">
              {t("verificationCode")}{" "}
              <input
                name="phone-otp"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                value={phoneOtp}
                onChange={(event) =>
                  setPhoneOtp(event.target.value.replace(/\D/g, ""))
                }
              className="mt-1.5 block w-full h-11 border border-border rounded-md px-2.5 outline-none bg-white text-ink text-[13px] focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/15"
              />
            </label>
          )}
          <div className="flex justify-end gap-2 border-t border-border pt-[15px]">
            <button
              type="button"
              disabled={
                phoneSaving ||
                !phoneDraft ||
                (phoneStep === "verify" && phoneOtp.length !== 6)
              }
              onClick={() =>
                void (phoneStep === "verify"
                  ? completePhoneUpdate()
                  : startPhoneUpdate())
              }
              className="border border-border bg-white text-ink-muted rounded-md px-3.5 py-2.5 text-xs disabled:opacity-60 cursor-pointer"
            >
              {phoneSaving
                ? t("submitting")
                : phoneStep === "verify"
                  ? t("verifyAndContinue")
                  : t("sendVerificationCode")}
            </button>
          </div>
        </div>
      )}

      <div className="flex justify-end gap-2 border-t border-border pt-[15px]">
        <button
          type="button"
          disabled={revoking}
          onClick={() => void revokeOtherSessions()}
          className="border border-border bg-white text-ink-muted rounded-md px-3.5 py-2.5 text-xs disabled:opacity-60 cursor-pointer"
        >
          {revoking ? t("submitting") : t("signOutOtherSessions")}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="border border-border bg-white text-ink-muted rounded-md px-3.5 py-2.5 text-xs cursor-pointer"
        >
          {t("closeProfile")}
        </button>
      </div>
      {message && (
        <div
          className="rounded-md bg-blue-50 text-blue-800 border border-blue-200 px-2.5 py-2 text-xs leading-relaxed mt-2.5 break-words"
          role="status"
          aria-live="polite"
        >
          {message}
        </div>
      )}
    </Dialog>
  );
}
