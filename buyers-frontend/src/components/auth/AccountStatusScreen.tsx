import { useAuth } from "@alphatrade/shared/auth";
import { AsyncButton, BrandLogo, LanguageSwitcher, useLanguage } from "@alphatrade/shared";
import { useState } from "react";

export default function AccountStatusScreen({ status }: { status: string }) {
  const { t } = useLanguage();
  const { logout } = useAuth();
  const [loggingOut, setLoggingOut] = useState(false);
  const pending = status === "pending_approval" || status === "pending";
  return (
    <main className="loginPage"><section className="loginPanel"><div className="loginBox">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
        <a className="brand loginBrandCol" href="/" aria-label="ALPHA TRADE CENTRE" style={{ marginBottom: 0 }}><BrandLogo variant="white" /></a>
        <LanguageSwitcher />
      </div>
      <span className="dashEyebrow">{t("accountStatus")}</span>
      <h2>{pending ? t("approvalPendingTitle") : t("accessUnavailableTitle")}</h2>
      <p>{pending ? t("buyerApprovalPendingDesc") : t("accessUnavailableDesc")}</p>
      <AsyncButton className="loginSubmit" type="button" pending={loggingOut} pendingLabel={t("submitting")} onClick={() => { if (loggingOut) return; setLoggingOut(true); void logout().finally(() => setLoggingOut(false)); }}>{t("logout")}</AsyncButton>
    </div></section></main>
  );
}
