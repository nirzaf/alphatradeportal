import type { User } from "@/types";
import { X } from "lucide-react";
import { useLanguage } from "@/i18n";
import { authClient } from "@/auth/auth-client";
import { useState } from "react";

type Props = {
  user: User;
  onClose: () => void;
};

export default function ProfileModal({ user, onClose }: Props) {
  const { t } = useLanguage();
  const [message, setMessage] = useState("");
  async function revokeOtherSessions() {
    const result = await authClient.revokeSessions();
    setMessage(result.error ? "Unable to revoke other sessions." : "Other sessions were revoked.");
  }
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
