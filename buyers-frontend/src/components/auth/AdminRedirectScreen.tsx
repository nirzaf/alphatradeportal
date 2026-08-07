import { useAuth } from "@alphatrade/shared/auth";
import { AsyncButton, BrandLogo, LanguageSwitcher, useLanguage } from "@alphatrade/shared";
import { useState } from "react";

export default function AdminRedirectScreen() {
  const { t } = useLanguage();
  const baseDomain = import.meta.env.VITE_BASE_DOMAIN || window.location.hostname.replace(/^www\./, "");
  const { logout } = useAuth();
  const [loggingOut, setLoggingOut] = useState(false);
  return (
    <main className="loginPage"><section className="loginPanel"><div className="loginBox">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
        <a className="brand loginBrandCol" href="/" aria-label="ALPHA TRADE CENTRE" style={{ marginBottom: 0 }}><BrandLogo variant="white" /></a>
        <LanguageSwitcher />
      </div>
      <span className="dashEyebrow">{t("adminConsole")}</span>
      <h2>{t("adminPortalTitle")}</h2>
      <p>{t("adminPortalMessage")}</p>
      <a className="loginSubmit" href={`https://admin.${baseDomain}`} style={{ display: "block", textAlign: "center", textDecoration: "none" }}>{t("adminConsole")}</a>
      <AsyncButton className="logoutButton" type="button" pending={loggingOut} pendingLabel={t("submitting")} style={{ justifyContent: "center" }} onClick={() => { if (loggingOut) return; setLoggingOut(true); void logout().finally(() => setLoggingOut(false)); }}>{t("logout")}</AsyncButton>
    </div></section></main>
  );
}
