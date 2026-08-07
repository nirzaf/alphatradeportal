import Dialog from "./Dialog";
import { useLanguage } from "../../i18n";
import { authClient } from "../../auth/auth-client";
import { updateProfile, type ProfileFields } from "../../api/auth";
import type { User } from "../../types";
import { useAuth } from "../../contexts/AuthContext";
import { useEffect, useState } from "react";

type Props = {
  user: User;
  onClose: () => void;
};

const EMPTY_FORM = { business_name: "", contact_name: "", phone: "", district: "", business_type: "" };

function profileFormFromUser(user: User) {
  return {
    business_name: user.business_name ?? "",
    contact_name: user.contact_name ?? user.name ?? "",
    phone: user.phone ?? "",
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

  const setField = (name: keyof typeof EMPTY_FORM) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm(current => ({ ...current, [name]: event.target.value }));

  return (
    <Dialog kicker={t("account")} title={user.name} closeLabel={t("close")} onClose={onClose} className="profileDialog">
          <div className="profileSummary">
            <span className="dashEyebrow">{t("accountStatus")}</span>
            <h3>
              {user.role === "admin" ? t("systemAdministrator") : t("verifiedBuyer")}
            </h3>
            <p>{user.email}</p>
          </div>
          <div className="dialogSummary">
            <div><b>{t("role")}:</b> {user.role}</div>
            <div><b>{t("status")}:</b> {user.status}</div>
            <div><b>{t("contact")}:</b> {user.email}</div>
          </div>

          {user.role === "buyer" && (
            <form onSubmit={saveProfile} className="profileForm" aria-busy={saving}>
              <span className="dashEyebrow">{t("businessProfile")}</span>
              <label>{t("businessName")} <input name="business-name" autoComplete="organization" value={form.business_name} onChange={setField("business_name")} maxLength={160} /></label>
              <div className="formTwo">
                <label>{t("contactName")} <input name="contact-name" autoComplete="name" value={form.contact_name} onChange={setField("contact_name")} maxLength={120} /></label>
                <label>{t("phone")} <input name="phone" type="tel" autoComplete="tel" value={form.phone} onChange={setField("phone")} maxLength={40} /></label>
              </div>
              <div className="formTwo">
                <label>{t("district")} <input name="district" autoComplete="address-level2" value={form.district} onChange={setField("district")} maxLength={80} /></label>
                <label>{t("businessType")} <input name="business-type" autoComplete="off" value={form.business_type} onChange={setField("business_type")} maxLength={80} /></label>
              </div>
              <div className="modalActions">
                <button type="submit" disabled={saving}>{saving ? t("saving") : t("saveProfile")}</button>
              </div>
            </form>
          )}

          <div className="modalActions">
            <button type="button" disabled={revoking} onClick={() => void revokeOtherSessions()}>{revoking ? t("submitting") : t("signOutOtherSessions")}</button>
            <button type="button" onClick={onClose}>{t("closeProfile")}</button>
          </div>
          {message && <div className="loginMessage" role="status" aria-live="polite">{message}</div>}
    </Dialog>
  );
}
