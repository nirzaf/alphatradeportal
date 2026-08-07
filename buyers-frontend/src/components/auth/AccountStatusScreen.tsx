import { useAuth } from "@alphatrade/shared/auth";
import { BrandLogo, LanguageSwitcher, useLanguage } from "@alphatrade/shared";

export default function AccountStatusScreen({ status }: { status: string }) {
  const { t } = useLanguage();
  const { logout } = useAuth();
  const pending = status === "pending_approval" || status === "pending";
  return (
    <main className="loginPage"><section className="loginPanel"><div className="loginBox">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
        <a className="brand loginBrandCol" href="/" aria-label="ALPHA TRADE CENTRE" style={{ marginBottom: 0 }}><BrandLogo variant="white" /></a>
        <LanguageSwitcher />
      </div>
      <span className="dashEyebrow">{t("accountStatus")}</span>
      <h2>{pending ? t("approvalPendingTitle") : t("accessUnavailableTitle")}</h2>
      <p>{pending ? t("approvalPendingDesc") : t("accessUnavailableDesc")}</p>
      <button className="loginSubmit" onClick={() => void logout()}>{t("logout")}</button>
    </div></section></main>
  );
}

