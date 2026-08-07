import { useAuth } from "@alphatrade/shared/auth";
import { BrandLogo, useLanguage } from "@alphatrade/shared";

export default function AdminRedirectScreen() {
  const { t } = useLanguage();
  const { logout } = useAuth();
  return (
    <main className="loginPage"><section className="loginPanel"><div className="loginBox">
      <a className="brand loginBrandCol" href="/" aria-label="ALPHA TRADE CENTRE"><BrandLogo variant="white" /></a>
      <span className="dashEyebrow">{t("adminConsole")}</span>
      <h2>{t("adminPortalTitle")}</h2>
      <p>{t("adminPortalMessage")}</p>
      <a className="loginSubmit" href="https://admin.ckc-solution.com" style={{ display: "block", textAlign: "center", textDecoration: "none" }}>{t("adminConsole")}</a>
      <button className="logoutButton" style={{ justifyContent: "center" }} onClick={() => void logout()}>{t("logout")}</button>
    </div></section></main>
  );
}
