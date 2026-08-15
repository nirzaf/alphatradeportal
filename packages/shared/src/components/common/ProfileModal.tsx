import Dialog from "./Dialog";
import { useLanguage } from "../../i18n";
import { authClient, requestBuyerEmailVerification, sendPhoneOtp, verifyPhoneOtp } from "../../auth/auth-client";
import { updateProfile, type ProfileFields } from "../../api/auth";
import type { User } from "../../types";
import { useAuth } from "../../contexts/AuthContext";
import { useEffect, useState } from "react";

type Props = {
  user: User;
  onClose: () => void;
};

const EMPTY_FORM = { business_name: "", contact_name: "", district: "", business_type: "" };

function profileFormFromUser(user: User) {
  return {
    business_name: user.business_name ?? "",
    contact_name: user.contact_name ?? user.name ?? "",
    district: user.district ?? "",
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
      setMessage(result.error ? t("sessionsRevokeFailed") : t("sessionsRevoked"));
    } catch { setMessage(t("sessionsRevokeFailed")); }
    finally { setRevoking(false); }
  }

  async function saveProfile(event: React.FormEvent) {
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
      setMessage(code === "EMAIL_ALREADY_IN_USE" ? t("emailAlreadyInUse") : t("emailVerificationFailed"));
    } finally {
      setEmailSaving(false);
    }
  }

  const setField = (name: keyof typeof EMPTY_FORM) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm(current => ({ ...current, [name]: event.target.value }));

  return (
    <Dialog kicker={t("account")} title={user.name} closeLabel={t("close")} onClose={onClose} className="profileDialog">
          <div className="profileSummary">
            <span className="dashEyebrow">{t("accountStatus")}</span>
            <h3>
              {user.role === "admin" ? t("systemAdministrator") : t("verifiedBuyer")}
            </h3>
            <p>{user.email ?? user.phone}</p>
          </div>
          <div className="dialogSummary">
            <div><b>{t("role")}:</b> {user.role}</div>
            <div><b>{t("status")}:</b> {user.status}</div>
            <div><b>{t("contact")}:</b> {user.email ?? user.phone}</div>
            {user.role === "buyer" && <div><b>{t("mobileNumber")}:</b> {user.phone ?? t("notProvided")} {user.phone_verified ? `(${t("verified")})` : ""}</div>}
          </div>

          {user.role === "buyer" && (
            <form onSubmit={saveProfile} className="profileForm" aria-busy={saving}>
              <span className="dashEyebrow">{t("businessProfile")}</span>
              <label>{t("businessName")} <input name="business-name" autoComplete="organization" value={form.business_name} onChange={setField("business_name")} maxLength={160} /></label>
              <label>{t("contactName")} <input name="contact-name" autoComplete="name" value={form.contact_name} onChange={setField("contact_name")} maxLength={120} /></label>
              <div className="formTwo">
                <label>{t("district")} <input name="district" autoComplete="address-level2" value={form.district} onChange={setField("district")} maxLength={80} /></label>
                <label>{t("businessType")} <input name="business-type" autoComplete="off" value={form.business_type} onChange={setField("business_type")} maxLength={80} /></label>
              </div>
              <div className="modalActions">
                <button type="submit" disabled={saving}>{saving ? t("saving") : t("saveProfile")}</button>
              </div>
            </form>
          )}

          {user.role === "buyer" && (
            <div className="profileForm">
              <span className="dashEyebrow">{t("emailAddress")}</span>
              {user.email ? (
                <div className="dialogSummary">
                  <div>{user.email}</div>
                  <span className="statusPill">{user.email_verified ? t("emailVerified") : t("emailUnverified")}</span>
                </div>
              ) : (
                <>
                  <label>{t("addEmailAddress")} <input type="email" autoComplete="email" value={emailDraft} onChange={event => setEmailDraft(event.target.value)} disabled={emailSaving} /></label>
                  {emailPending && <p className="loginMessage">{t("emailVerificationPending")}</p>}
                  <div className="modalActions">
                    <button type="button" disabled={emailSaving || !emailDraft.trim()} onClick={() => void sendEmailVerification()}>{emailSaving ? t("submitting") : emailPending ? t("resendEmailVerification") : t("sendVerificationCode")}</button>
                  </div>
                </>
              )}
            </div>
          )}

          {user.role === "buyer" && (
            <div className="profileForm">
              <span className="dashEyebrow">{t("mobileVerification")}</span>
              <label>{t("newMobileNumber")} <input type="tel" autoComplete="tel" placeholder="07XXXXXXXX" value={phoneDraft} onChange={event => setPhoneDraft(event.target.value)} disabled={phoneSaving || phoneStep === "verify"} /></label>
              {phoneStep === "verify" && <label>{t("verificationCode")} <input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={phoneOtp} onChange={event => setPhoneOtp(event.target.value.replace(/\D/g, ""))} /></label>}
              <div className="modalActions">
                <button type="button" disabled={phoneSaving || !phoneDraft || (phoneStep === "verify" && phoneOtp.length !== 6)} onClick={() => void (phoneStep === "verify" ? completePhoneUpdate() : startPhoneUpdate())}>{phoneSaving ? t("submitting") : phoneStep === "verify" ? t("verifyAndContinue") : t("sendVerificationCode")}</button>
              </div>
            </div>
          )}

          <div className="modalActions">
            <button type="button" disabled={revoking} onClick={() => void revokeOtherSessions()}>{revoking ? t("submitting") : t("signOutOtherSessions")}</button>
            <button type="button" onClick={onClose}>{t("closeProfile")}</button>
          </div>
          {message && <div className="loginMessage" role="status" aria-live="polite">{message}</div>}
    </Dialog>
  );
}
