import { X } from "lucide-react";
import { useLanguage } from "../../i18n";
import { authClient } from "../../auth/auth-client";
import { updateProfile, type ProfileFields } from "../../api/auth";
import type { User } from "../../types";
import { useState } from "react";

type Props = {
  user: User;
  onClose: () => void;
};

const EMPTY_FORM = { business_name: "", contact_name: "", phone: "", district: "", business_type: "" };

export default function ProfileModal({ user, onClose }: Props) {
  const { t } = useLanguage();
  const [message, setMessage] = useState("");
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);

  async function revokeOtherSessions() {
    const result = await authClient.revokeSessions();
    setMessage(result.error ? "Unable to revoke other sessions." : "Other sessions were revoked.");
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
      setMessage(t("profileSaved"));
      setForm({ ...EMPTY_FORM });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("unableLoad"));
    } finally {
      setSaving(false);
    }
  }

  const setField = (name: keyof typeof EMPTY_FORM) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm(current => ({ ...current, [name]: event.target.value }));

  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div className="productModal" style={{ maxWidth: 480 }}>
        <div className="drawerHead">
          <div><span>{t("account")}</span><h2>{user.name}</h2></div>
          <button aria-label={t("close")} onClick={onClose}><X /></button>
        </div>
        <div style={{ padding: 24 }}>
          <div style={{ background: "#f5f8fc", padding: 16, borderRadius: 10, marginBottom: 18 }}>
            <span className="dashEyebrow">{t("accountStatus")}</span>
            <h3 style={{ margin: "4px 0 2px", fontSize: 18 }}>
              {user.role === "admin" ? t("systemAdministrator") : t("verifiedBuyer")}
            </h3>
            <p style={{ fontSize: 12, color: "#687589", margin: 0 }}>{user.email}</p>
          </div>
          <div style={{ fontSize: 12, display: "grid", gap: 8, color: "#4a5668" }}>
            <div><b>{t("role")}:</b> {user.role}</div>
            <div><b>{t("status")}:</b> {user.status}</div>
            <div><b>{t("contact")}:</b> {user.email}</div>
          </div>

          {user.role === "buyer" && (
            <form onSubmit={saveProfile} style={{ marginTop: 20, display: "grid", gap: 10 }}>
              <span className="dashEyebrow">{t("businessProfile")}</span>
              <label>{t("businessName")} <input name="business-name" value={form.business_name} onChange={setField("business_name")} maxLength={160} /></label>
              <div className="formTwo">
                <label>{t("contactName")} <input name="contact-name" value={form.contact_name} onChange={setField("contact_name")} maxLength={120} /></label>
                <label>{t("phone")} <input name="phone" value={form.phone} onChange={setField("phone")} maxLength={40} /></label>
              </div>
              <div className="formTwo">
                <label>{t("district")} <input name="district" value={form.district} onChange={setField("district")} maxLength={80} /></label>
                <label>{t("businessType")} <input name="business-type" value={form.business_type} onChange={setField("business_type")} maxLength={80} /></label>
              </div>
              <div className="modalActions">
                <button type="submit" disabled={saving}>{saving ? t("saving") : t("saveProfile")}</button>
              </div>
            </form>
          )}

          <div className="modalActions" style={{ marginTop: 20 }}>
            <button type="button" onClick={() => void revokeOtherSessions()}>Sign out other sessions</button>
            <button type="button" onClick={onClose}>{t("closeProfile")}</button>
          </div>
          {message && <div className="loginMessage">{message}</div>}
        </div>
      </div>
    </>
  );
}
